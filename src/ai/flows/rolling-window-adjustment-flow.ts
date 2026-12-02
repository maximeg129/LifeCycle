'use server';
/**
 * @fileOverview Relit les séances vélo PAS ENCORE réalisées actuellement
 * prévues dans les 7 prochains jours glissants, et décide — pour chacune —
 * si elle doit rester telle quelle ou être réajustée (contenu ET/OU jour)
 * compte tenu de la récupération réelle, de la météo à venir et des
 * objectifs du plan qui tombent dans cette fenêtre.
 *
 * Retour utilisateur : "je veux que le plan entier soit préparé en avance...
 * et quotidiennement je veux que le plan ajuste les 7 prochains jours
 * d'exercice en fonction des données de santé collectées et de tout autre
 * indicateur." Distinct de `dailyWorkoutRecommendation` (qui n'ajuste QUE la
 * séance d'AUJOURD'HUI) et de `recalibrateRollingWindow` (training-plan-
 * types.ts, qui ne fait QUE déplacer des séances par bin-packing mécanique
 * quand la disponibilité change, sans jamais toucher au contenu ni regarder
 * la récupération) — ce flow est la version IA de ce même reséquencement,
 * déclenchée une fois par jour plutôt que sur un changement de disponibilité.
 *
 * Portée volontairement limitée au VÉLO : une séance de musculation dans la
 * fenêtre reste toujours fixe (voir `fixed` ci-dessous) — la reprogrammer
 * resterait un geste manuel ("Déplacer" existant), et régénérer son contenu
 * passerait par la boucle de retry S05 dédiée (dailyStrengthRecommendation/
 * planWeekSessions), pas par un ajustement automatique quotidien.
 *
 * - adjustRollingWindow - Runs the flow.
 * - RollingWindowAdjustmentInput / RollingWindowAdjustmentOutput - Types.
 */

import { z } from 'zod';
import { type FlowResult } from '@/ai/anthropic';
import { invokeCoachJson } from '@/ai/coach/invokeCoach';
import { withCoachOutputContract } from '@/ai/coach/outputContract';
import { STRUCTURED_WORKOUT_SYNTAX } from './structured-workout-syntax';
import { SESSION_TARGET_VOCABULARY_GUIDANCE } from './session-generation-guardrails';

const RollingWindowCandidateSchema = z.object({
  weekNumber: z.number(),
  sessionIndex: z.number().describe('Index de cette séance dans sampleSessions de sa semaine — à renvoyer EXACTEMENT tel quel, sert uniquement à identifier quelle séance ajuster.'),
  date: z.string().describe('yyyy-MM-dd — date actuellement prévue pour cette séance.'),
  title: z.string(),
  sportType: z.string(),
  durationMinutes: z.number(),
  intensityLabel: z.string(),
  structuredWorkout: z.string(),
  weekPhase: z.enum(['base', 'build', 'peak', 'taper', 'recovery']).describe('Phase de la semaine du PLAN à laquelle cette séance appartient — ne jamais la contredire (ex. jamais une séance à très haute intensité dans une semaine "recovery").'),
  weekFocus: z.string(),
  weekStartDate: z.string().describe("yyyy-MM-dd — borne basse : newDate ne doit JAMAIS sortir de [weekStartDate, weekEndDate], cette séance appartenant à CETTE semaine du plan."),
  weekEndDate: z.string(),
});

const RollingWindowFixedSessionSchema = z.object({
  date: z.string().describe('yyyy-MM-dd'),
  title: z.string(),
  durationMinutes: z.number().nullable(),
  reason: z.string().describe('Pourquoi cette séance est fixe — ex. "déjà réalisée", "manquée", "séance de musculation déjà prévue (hors scope de cet ajustement)". Ne JAMAIS la déplacer ni en inventer une variante.'),
});

const RollingWindowAdjustmentInputSchema = z.object({
  today: z.string().describe('yyyy-MM-dd'),
  candidates: z.array(RollingWindowCandidateSchema).min(1).describe('Les séances vélo pas encore réalisées, actuellement prévues dans les 7 prochains jours — à relire une par une.'),
  fixed: z.array(RollingWindowFixedSessionSchema).describe("Contexte en lecture seule (séances déjà réalisées/manquées, ou musculation) — occupent déjà leur jour, n'apparaissent jamais dans `adjustments`."),
  training: z.object({
    ctl: z.number().optional().describe('Chronic Training Load (fitness)'),
    atl: z.number().optional().describe('Acute Training Load (fatigue)'),
    tsb: z.number().optional().describe('Training Stress Balance (form) = ctl - atl'),
    ftp: z.number().optional().describe('Functional Threshold Power (W).'),
    weightKg: z.number().optional(),
  }).optional(),
  recentSessions: z.array(z.object({
    date: z.string(),
    type: z.string().optional(),
    durationMinutes: z.number().optional(),
    trainingLoad: z.number().optional(),
    intensityZone: z.object({ zone: z.number(), label: z.string() }).nullable().optional(),
  })).describe('Séances RÉELLEMENT réalisées les ~7 derniers jours, du plus ancien au plus récent.'),
  recovery: z.object({
    sleepHours: z.number().optional(),
    sleepQuality: z.number().optional().describe('0-100'),
    hrv: z.number().optional().describe('ms — dernière valeur brute, ne permet pas seule de juger une tendance.'),
    hrvTrend: z.enum(['favorable', 'stable', 'defavorable']).nullable().optional().describe('Tendance réelle 7j vs 28j — jamais à deviner depuis la valeur brute.'),
    restingHR: z.number().optional(),
    restingHRTrend: z.enum(['favorable', 'stable', 'defavorable']).nullable().optional(),
    readiness: z.number().optional().describe('0-100.'),
    recoveryNotes: z.array(z.string()).optional().describe('Notes manuelles (maladie, courbatures, alcool) — voir règle dédiée.'),
  }).optional().describe("État de récupération ACTUEL (dernière nuit connue + tendances) — le seul signal santé disponible ; il n'existe aucune donnée de récupération pour les jours FUTURS de la fenêtre, le raisonnement doit donc partir de l'état actuel et de la charge déjà accumulée, pas d'une récupération future devinée."),
  weatherByDate: z.array(z.object({
    date: z.string(),
    temperatureCelsius: z.number(),
    windSpeedKmh: z.number(),
    conditions: z.string(),
  })).optional().describe("Prévision RÉELLE par jour de la fenêtre, uniquement quand un lieu habituel est configuré (Réglages) — absent sinon, jamais une météo inventée pour un jour qui n'y figure pas."),
  goalsInWindow: z.array(z.object({
    eventName: z.string(),
    kind: z.string(),
    daysUntil: z.number(),
    targetOutcome: z.string(),
  })).optional().describe("Objectifs du plan dont l'échéance tombe dans cette fenêtre de 7 jours — jamais alourdir ou déplacer une séance la veille/le jour d'un tel objectif."),
  weeklyAvailabilityMinutes: z.array(z.number()).length(7).optional().describe('Minutes disponibles par jour, lundi→dimanche (préférence athlète) — à respecter si une séance change de jour.'),
  coachContext: z.string().optional().describe('Structured Coach Memory context block — prefixed to the system prompt when present.'),
}).describe('Input for the rolling 7-day window adjustment flow.');

export type RollingWindowAdjustmentInput = z.infer<typeof RollingWindowAdjustmentInputSchema>;

const RollingWindowAdjustmentEntrySchema = z.object({
  weekNumber: z.number(),
  sessionIndex: z.number(),
  changed: z.boolean().describe("false = cette séance reste inchangée (jour ET contenu) — l'application cliente ignore alors tous les champs suivants. true = au moins un des champs suivants diffère de l'original."),
  newDate: z.string().describe("yyyy-MM-dd — DOIT rester dans [weekStartDate, weekEndDate] de cette séance et ne jamais être avant aujourd'hui. Égale à la date actuelle si le jour ne change pas."),
  title: z.string(),
  durationMinutes: z.number(),
  intensityLabel: z.string(),
  rationale: z.string().describe('1-2 phrases en français expliquant ce changement (ou pourquoi aucun changement n\'était nécessaire) — ancrées dans les vraies données fournies.'),
  structuredWorkout: z.string(),
});

const RollingWindowAdjustmentOutputSchema = withCoachOutputContract({
  adjustments: z.array(RollingWindowAdjustmentEntrySchema).describe('EXACTEMENT une entrée par élément de `candidates`, dans le même ordre — jamais une entrée pour une séance de `fixed`, jamais plus d\'entrées que de candidats.'),
}).describe('Output of the rolling 7-day window adjustment flow.');

export type RollingWindowAdjustmentOutput = z.infer<typeof RollingWindowAdjustmentOutputSchema>;
export type RollingWindowAdjustmentEntry = z.infer<typeof RollingWindowAdjustmentEntrySchema>;

function formatRecoveryBlock(recovery: RollingWindowAdjustmentInput['recovery']): string {
  if (!recovery) return 'RÉCUPÉRATION : non disponible (pas de wellness synchronisé/saisi).';
  const lines = [
    recovery.sleepHours != null ? `Sommeil : ${recovery.sleepHours}h${recovery.sleepQuality != null ? ` (qualité ${recovery.sleepQuality}/100)` : ''}` : null,
    recovery.hrv != null ? `HRV : ${recovery.hrv}ms (tendance 7j/28j : ${recovery.hrvTrend ?? 'inconnue'})` : null,
    recovery.restingHR != null ? `FC repos : ${recovery.restingHR}bpm (tendance : ${recovery.restingHRTrend ?? 'inconnue'})` : null,
    recovery.readiness != null ? `Readiness : ${recovery.readiness}/100` : null,
    ...(recovery.recoveryNotes ?? []).map((n) => `Note : ${n}`),
  ].filter((l): l is string => !!l);
  return lines.length > 0 ? `RÉCUPÉRATION ACTUELLE (dernière nuit connue) :\n${lines.map((l) => `- ${l}`).join('\n')}` : 'RÉCUPÉRATION : aucune donnée exploitable.';
}

export async function adjustRollingWindow(input: RollingWindowAdjustmentInput): Promise<FlowResult<RollingWindowAdjustmentOutput>> {
  try {
    const parsedInput = RollingWindowAdjustmentInputSchema.parse(input);

    const sections: string[] = [
      `AUJOURD'HUI : ${parsedInput.today}`,
      [
        'SÉANCES VÉLO À RELIRE (pas encore réalisées, prévues dans les 7 prochains jours) :',
        ...parsedInput.candidates.map((c, i) =>
          `${i + 1}. [S${c.weekNumber}, index ${c.sessionIndex}] ${c.date} — "${c.title}" (${c.sportType}, ${c.durationMinutes}min, ${c.intensityLabel}) — semaine ${c.weekStartDate}→${c.weekEndDate}, phase ${c.weekPhase} (${c.weekFocus})\nScript actuel :\n${c.structuredWorkout}`
        ),
      ].join('\n\n'),
    ];

    if (parsedInput.fixed.length > 0) {
      sections.push([
        'CONTEXTE FIXE (jamais à modifier, jamais dans `adjustments`) :',
        ...parsedInput.fixed.map((f) => `- ${f.date} — "${f.title}"${f.durationMinutes != null ? ` (${f.durationMinutes}min)` : ''} : ${f.reason}`),
      ].join('\n'));
    }

    sections.push(formatRecoveryBlock(parsedInput.recovery));

    sections.push([
      'SÉANCES RÉELLEMENT RÉALISÉES (7 derniers jours, du plus ancien au plus récent) :',
      parsedInput.recentSessions.length > 0
        ? parsedInput.recentSessions.map((s) => `- ${s.date} : ${s.type ?? 'séance'}${s.durationMinutes != null ? `, ${s.durationMinutes}min` : ''}${s.intensityZone ? `, Z${s.intensityZone.zone} (${s.intensityZone.label})` : ''}`).join('\n')
        : '- Aucune.',
    ].join('\n'));

    if (parsedInput.training) {
      const t = parsedInput.training;
      sections.push(`FORME ACTUELLE : CTL ${t.ctl ?? 'n/a'} · ATL ${t.atl ?? 'n/a'} · TSB ${t.tsb ?? 'n/a'} · FTP ${t.ftp != null ? `${t.ftp}W` : 'n/a'}`);
    }

    if (parsedInput.weatherByDate && parsedInput.weatherByDate.length > 0) {
      sections.push([
        'MÉTÉO RÉELLE PAR JOUR DE LA FENÊTRE (lieu habituel de l\'athlète) :',
        ...parsedInput.weatherByDate.map((w) => `- ${w.date} : ${w.temperatureCelsius}°C, vent ${w.windSpeedKmh}km/h, ${w.conditions}`),
      ].join('\n'));
    }

    if (parsedInput.goalsInWindow && parsedInput.goalsInWindow.length > 0) {
      sections.push([
        'OBJECTIFS DU PLAN DANS CETTE FENÊTRE :',
        ...parsedInput.goalsInWindow.map((g) => `- ${g.eventName} (${g.kind}, dans ${g.daysUntil} jour(s)) : ${g.targetOutcome}`),
      ].join('\n'));
    }

    if (parsedInput.weeklyAvailabilityMinutes) {
      const days = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];
      sections.push(`DISPONIBILITÉ HEBDO (préférence athlète) : ${days.map((d, i) => `${d} ${parsedInput.weeklyAvailabilityMinutes![i]}min`).join(', ')}`);
    }

    const coachContextBlock = parsedInput.coachContext ? `${parsedInput.coachContext}\n\n` : '';

    const system = `${coachContextBlock}Tu es un coach cycliste qui relit, une fois par jour, les séances vélo déjà planifiées pour les 7
prochains jours (fixées par le plan d'entraînement) à la lumière de la récupération réelle de l'athlète, de
la météo à venir et des objectifs proches — pour décider, séance par séance, si elle doit rester telle
quelle ou être réajustée.

Règles impératives :
- Pour CHAQUE séance de "SÉANCES VÉLO À RELIRE", réponds par UNE entrée dans "adjustments", dans le même
  ordre, avec le MÊME weekNumber/sessionIndex (recopiés tels quels, jamais inventés).
- Ne touche JAMAIS une séance listée dans "CONTEXTE FIXE" — elle n'apparaît jamais dans "adjustments".
- "changed: false" est le résultat NORMAL et ATTENDU la plupart du temps : ne réajuste une séance QUE si
  la récupération réelle, la météo prévue, ou un objectif proche le justifient concrètement — jamais un
  changement cosmétique ou "pour faire quelque chose".
- Une séance peut changer de JOUR (newDate) et/ou de CONTENU (durée/intensité/script) — mais newDate doit
  TOUJOURS rester dans [weekStartDate, weekEndDate] de CETTE séance (jamais la faire sortir de sa propre
  semaine du plan) et jamais avant aujourd'hui (${parsedInput.today}).
- Ne contredis jamais la phase de la semaine (weekPhase) à laquelle une séance appartient — ex. jamais une
  séance à très haute intensité dans une semaine "recovery"/"taper" juste avant un objectif.
- Une tendance de récupération DÉFAVORABLE (HRV/FC repos, voir RÉCUPÉRATION ACTUELLE) ou une charge récente
  déjà élevée (SÉANCES RÉELLEMENT RÉALISÉES) doit réduire l'intensité/le volume des prochains jours — une
  tendance favorable peut au contraire justifier de maintenir/avancer une séance plus exigeante, jamais de
  dépasser le volume déjà prévu par le plan.
- Il n'existe AUCUNE donnée de récupération pour les jours futurs — ne devine jamais un sommeil/HRV futur,
  raisonne uniquement depuis l'état actuel et la charge déjà accumulée.
- Météo : si un jour de la fenêtre est prévu avec un vent fort ou de la pluie/neige forte, tu peux proposer
  de rendre cette séance "VirtualRide" (home trainer) plutôt que de la déplacer, ou la déplacer sur un jour
  plus clément de la MÊME semaine si c'est possible sans sortir de ses bornes.
- Objectifs proches (OBJECTIFS DU PLAN DANS CETTE FENÊTRE) : jamais une séance exigeante la veille/le jour
  d'un objectif daté qui tombe dans la fenêtre.
- N'écris JAMAIS un jour de semaine (lundi, mardi...) dans title/rationale — reste générique, même quand
  c'est toi qui choisis le jour via newDate.
- ${SESSION_TARGET_VOCABULARY_GUIDANCE}
- ${STRUCTURED_WORKOUT_SYNTAX}
- Ne produis AUCUN champ d'alimentation/fueling — ce flow n'ajuste que le jour/la durée/l'intensité/le
  script d'une séance, jamais ses repères nutritionnels (laissés tels quels côté application, même
  principe que l'adaptation intérieur/extérieur d'une séance du plan).

Réponds en français, avec UNIQUEMENT un objet JSON (pas de balises markdown, pas d'autre texte) de cette
forme (plus les champs de contrat obligatoires décrits plus haut — "summary" résume en 1-2 phrases ce qui
a changé sur la fenêtre et pourquoi, "aucun ajustement nécessaire" si rien n'a changé) :
{
  "adjustments": [
    { "weekNumber": nombre, "sessionIndex": nombre, "changed": booléen, "newDate": "yyyy-MM-dd", "title": "...", "durationMinutes": nombre, "intensityLabel": "...", "rationale": "...", "structuredWorkout": "..." }
  ]
}`;

    return invokeCoachJson(RollingWindowAdjustmentOutputSchema, {
      flowId: 'rollingWindowAdjustment',
      taskSystemPrompt: system,
      messages: [{ role: 'user', content: sections.join('\n\n') }],
      maxTokens: 8192,
    });
  } catch (e) {
    console.error('[adjustRollingWindow] failed:', e);
    return { ok: false, error: e instanceof Error ? e.message : 'Erreur inconnue.' };
  }
}
