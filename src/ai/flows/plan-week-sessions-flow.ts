'use server';
/**
 * @fileOverview Proposes 2-5 concrete example sessions for one week of an
 * active training plan — the "ideal" breakdown of that week's targetWeeklyMinutes
 * given its phase/focus, NOT adapted to any particular day's actual
 * available time or recovery state (that's dailyWorkoutRecommendation's
 * job). Same structuredWorkout syntax and push-to-Intervals.icu path as
 * the daily proposal, so any of these sessions can be sent as-is once the
 * athlete picks a real date for it.
 *
 * - planWeekSessions - Runs the flow.
 * - PlanWeekSessionsInput / PlanWeekSessionsOutput - Types for the above.
 */

import { z } from 'zod';
import { type FlowResult } from '@/ai/anthropic';
import { STRUCTURED_WORKOUT_SYNTAX } from './structured-workout-syntax';
import { ON_BIKE_FUELING_GUIDANCE } from './on-bike-fueling-guidance';
import { SESSION_TARGET_VOCABULARY_GUIDANCE, NO_WEEKDAY_IN_SESSION_TEXT_GUIDANCE } from './session-generation-guardrails';
import { STRENGTH_TRAINING_GUIDANCE } from './strength-training-guidance';
import { STRENGTH_SESSION_VALIDATION_GUIDANCE } from './strength-session-validation-guidance';
import { MovementPatternEnum, StrengthExerciseSchema } from './strength-exercise-schema';
import { PHASE_GUIDANCE } from './phase-guidance';
import { invokeCoachJson } from '@/ai/coach/invokeCoach';
import { withCoachOutputContract } from '@/ai/coach/outputContract';

const PlanWeekSessionsInputSchema = z.object({
  weekNumber: z.number(),
  phase: z.enum(['base', 'build', 'peak', 'taper', 'recovery']),
  focus: z.string().describe('The week\'s training focus, from the plan.'),
  targetWeeklyMinutes: z.number().describe('This week\'s target training volume — the example sessions\' durations should sum to approximately this.'),
  notes: z.string().optional().describe('Any plan note specific to this week.'),
  sportType: z.string().optional().describe('Preferred Intervals.icu sport type (e.g. "Ride"). Defaults to "Ride".'),
  targetStrengthMinutes: z.number().optional().describe('This week\'s target strength-training volume, from the plan (PlanWeek.targetStrengthMinutes) — present ONLY when the athlete requested musculation for this plan. When present, ALSO generate 1-3 strength sessions (sessionKind "strength") summing close to this, in ADDITION to the cycling sessions (never counted toward targetWeeklyMinutes). When absent, NEVER produce a strength session.'),
  recentStrengthPatterns: z.array(z.array(MovementPatternEnum)).optional().describe('Movement patterns of the ~2 most recently logged strength sessions, oldest first — for the S05 hip-hinge recency rule (see STRENGTH_SESSION_VALIDATION_GUIDANCE). Empty/absent if no history.'),
  // Retour utilisateur : "tu dois avoir le pic le 14 mars avec si possible
  // meme une proposition de rythme / duree / effort... tu dois clairement
  // noter les jours de courses/camp." Le jour exact (anchorDate) est TOUJOURS
  // déterminé côté client (goalDaysWithinWeek, jamais par l'IA) — ce champ ne
  // sert qu'à demander une PROPOSITION de rythme/effort pour cette échéance
  // précise, fondée sur les vraies infos disponibles (distance/dénivelé/
  // recherche IA du lien, voir CoachGoal) ; la date réelle de la séance
  // produite est réécrite déterministiquement après coup
  // (use-generate-week-sessions.ts), jamais celle que le modèle choisirait.
  goalDays: z.array(z.object({
    eventName: z.string(),
    kindLabel: z.string().describe('"Course"/"Cyclosportive"/"Camp d\'entraînement" — déjà résolu côté client.'),
    distanceKm: z.number().optional(),
    elevationM: z.number().optional(),
    researchProfile: z.string().optional().describe("Profil du parcours (terrain, dénivelé, altitude) si connu via la recherche IA du lien de l'objectif."),
    researchDifficulty: z.string().optional().describe("Principales difficultés de l'épreuve, si connues."),
    researchTrainingDemands: z.string().optional().describe("Ce que l'épreuve demande comme capacités à l'entraînement, si analysé."),
    researchFinishDefinition: z.string().optional().describe('Ce que signifie terminer/réussir cette épreuve, si connu.'),
    // Retour utilisateur, suite directe : "develop le day by day camp, soit
    // en definissant un objectif d'entrainement potentiel sur chaque jour
    // de camp pour en tirer le meilleur." Présent UNIQUEMENT pour un camp
    // multi-jours (goalDayOccurrences, training-plan-types.ts) — absent
    // pour une course/cyclosportive (un seul jour, rien à distinguer).
    // Position ABSOLUE dans le camp entier, même si seule une partie des
    // jours tombe dans CETTE semaine (un camp peut chevaucher deux
    // semaines du plan) — donne au modèle le contexte nécessaire pour
    // situer ce jour précis dans la progression globale du camp sans avoir
    // besoin de voir les autres jours.
    campDayIndex: z.number().optional().describe('Position (1-based) de ce jour dans le camp entier — présent UNIQUEMENT pour un camp multi-jours.'),
    campDayCount: z.number().optional().describe('Nombre total de jours du camp — présent ssi campDayIndex l\'est.'),
  })).optional().describe("Objectif(s) daté(s) dont au moins un jour tombe dans CETTE semaine (un camp multi-jours produit une entrée PAR JOUR, voir campDayIndex/campDayCount) — vide/absent si aucun. Pour CHAQUE entrée, produis EXACTEMENT UNE séance supplémentaire avec isGoalDay=true, dans le MÊME ORDRE que cette liste."),
  training: z.object({
    ctl: z.number().optional(),
    atl: z.number().optional(),
    tsb: z.number().optional(),
    ftp: z.number().optional().describe('Functional Threshold Power (W), from Intervals.icu.'),
    weightKg: z.number().optional().describe('Athlete weight (kg), from Intervals.icu.'),
  }).optional().describe('Current Intervals.icu training load and physiological reference values, if connected — general context, not a same-day snapshot.'),
  coachContext: z.string().optional().describe('Structured Coach Memory context block (injuries, lifestyle, goals, remembered facts, kJ budget, internal load governor) — prefixed to the system prompt when present.'),
  retryFeedback: z.string().optional().describe('Présent uniquement lors d\'un nouvel appel après qu\'une séance de musculation de la tentative précédente a été rejetée par la vérification déterministe S05 (voir strengthSessionValidator.ts) — décrit EXACTEMENT la violation bloquante à corriger cette fois. Absent au premier appel ; sans rapport avec les séances cycling, qui ne sont jamais concernées par ce mécanisme.'),
}).describe('Input for the plan week sample sessions flow.');

export type PlanWeekSessionsInput = z.infer<typeof PlanWeekSessionsInputSchema>;

const PlanWeekSessionSchema = z.object({
  sessionKind: z.enum(['cycling', 'strength']).describe('"cycling" for a bike session (structuredWorkout/fueling apply), "strength" for a musculation session (strengthExercises applies instead) — see targetStrengthMinutes in the input.'),
  isGoalDay: z.boolean().optional().describe("true UNIQUEMENT pour la séance représentant le jour J d'une des entrées de l'input goalDays — jamais pour une séance d'entraînement normale, absent/false sinon."),
  title: z.string().describe('Short session name, e.g. "Endurance 90min" or "Force bas du corps".'),
  sportType: z.string().describe('Intervals.icu sport type — "Ride" (or similar) for cycling, "WeightTraining" for strength.'),
  durationMinutes: z.number().describe('Total planned duration including warmup/cooldown.'),
  intensityLabel: z.string().describe('One or two words, e.g. "Endurance", "Seuil", "Récupération active", "Force".'),
  rationale: z.string().describe('1-2 sentences in French: why this session fits the week\'s phase/focus.'),
  structuredWorkout: z.string().optional().describe('CYCLING ONLY (sessionKind "cycling") — Intervals.icu workout-builder text script, see system prompt for the exact syntax. Absent for a strength session.'),
  sessionType: z.enum(['principale', 'entretien', 'top-up']).optional().describe('STRENGTH ONLY — "principale" must satisfy the S05 pattern-coverage minimum (≥4/6 patterns incl. bilateral-heavy) ; "entretien"/"top-up" are exempt (1-2 exercises allowed) but must NEVER silently replace the week\'s real principal strength session — say so explicitly in warnings if that\'s the case.'),
  strengthPhase: z.enum(['base', 'force-max', 'transfert-puissance', 'entretien']).optional().describe('STRENGTH ONLY — determines the S05 charge/reps/repos matrix each exercise\'s sets/repsMin/repsMax/pct1RM/restSeconds must be consistent with.'),
  strengthExercises: z.array(StrengthExerciseSchema).optional().describe('STRENGTH ONLY (sessionKind "strength") — 3-6 exercises. Absent for a cycling session.'),
  fueling: z.object({
    neededOnBike: z.boolean().describe("false quand la durée/intensité de CETTE séance ne justifie pas un apport glucidique pendant l'effort (repères S03/S04 : sous ~60-75min à intensité modérée, bénéfice non démontré) — jamais un apport inventé pour une séance courte."),
    carbGramsPerHourMin: z.number().nullable().describe('Borne basse de la fourchette de glucides recommandée (g/h) pour CETTE séance. Null si neededOnBike est false.'),
    carbGramsPerHourMax: z.number().nullable().describe('Borne haute — ne doit JAMAIS dépasser 120 (plafond sourcé R34). Null si neededOnBike est false.'),
    hydrationNote: z.string().nullable().describe("1 phrase de rappel hydratation/électrolytes si la durée le justifie (>60-70min), sinon null."),
    rationale: z.string().describe("1-2 phrases expliquant la fourchette choisie à partir de la durée/intensité RÉELLES de cette séance — jamais un chiffre générique."),
  }).optional().describe("CYCLING ONLY (sessionKind \"cycling\") — alimentation à avoir sur le vélo, ancrée dans la recherche fournie (voir guidage ci-dessous et S03/S04, la règle nutrition-carb-intake-guidance/R34), jamais un chiffre au hasard. Absent pour une séance de musculation."),
});

const PlanWeekSessionsOutputSchema = withCoachOutputContract({
  sessions: z.array(PlanWeekSessionSchema).describe('2 to 5 cycling example sessions (sessionKind "cycling"), varied in type, whose durationMinutes sum to approximately targetWeeklyMinutes (±20%) — PLUS 1-3 strength sessions (sessionKind "strength") ONLY when targetStrengthMinutes was provided in the input — PLUS exactly one isGoalDay session per entry in goalDays, if any (own budget, never counted toward targetWeeklyMinutes).'),
}).describe('Output of the plan week sample sessions flow.');

export type PlanWeekSessionsOutput = z.infer<typeof PlanWeekSessionsOutputSchema>;
export type PlanWeekSession = z.infer<typeof PlanWeekSessionSchema>;

export async function planWeekSessions(input: PlanWeekSessionsInput): Promise<FlowResult<PlanWeekSessionsOutput>> {
  try {
  const parsedInput = PlanWeekSessionsInputSchema.parse(input);

  const sections: string[] = [
    `SEMAINE ${parsedInput.weekNumber} DU PLAN — PHASE : ${parsedInput.phase}`,
    PHASE_GUIDANCE[parsedInput.phase],
    `FOCUS DE LA SEMAINE : ${parsedInput.focus}`,
    `VOLUME CIBLE DE LA SEMAINE : ${parsedInput.targetWeeklyMinutes} minutes`,
    `SPORT PRÉFÉRÉ : ${parsedInput.sportType || 'Ride'}`,
  ];
  // Retour utilisateur : "Toutes les séances proposées doivent respecter
  // les principes" — renforcer le texte de STRENGTH_SESSION_VALIDATION_GUIDANCE
  // seul s'est avéré insuffisant. Ce bloc n'apparaît que sur un retry côté
  // code (voir use-generate-week-sessions.ts, MAX_STRENGTH_GENERATION_ATTEMPTS)
  // — placé en tête du message pour rester la toute première chose lue.
  if (parsedInput.retryFeedback) {
    sections.unshift(`⚠️ LA SÉANCE DE MUSCULATION DE TA PROPOSITION PRÉCÉDENTE A ÉTÉ REJETÉE PAR LA VÉRIFICATION AUTOMATIQUE S05 : ${parsedInput.retryFeedback} — corrige IMPÉRATIVEMENT ce point précis dans la nouvelle séance de musculation (quitte à changer plusieurs exercices) ; garde les séances cycling similaires, elles ne sont pas concernées.`);
  }
  if (parsedInput.notes) sections.push(`NOTE SPÉCIFIQUE À CETTE SEMAINE : ${parsedInput.notes}`);
  if (parsedInput.targetStrengthMinutes != null) {
    sections.push(`MUSCULATION DEMANDÉE POUR CE PLAN : INCLURE_MUSCULATION=true — volume cible cette semaine : ${parsedInput.targetStrengthMinutes} minutes, séparé du volume vélo ci-dessus.`);
    const recentPatterns = parsedInput.recentStrengthPatterns ?? [];
    sections.push(
      recentPatterns.length > 0
        ? `PATTERNS DES DERNIÈRES SÉANCES DE MUSCULATION (de la plus ancienne à la plus récente, pour la règle hip-hinge S05) :\n${recentPatterns.map((p, i) => `  - Séance -${recentPatterns.length - i} : ${p.join(', ') || 'aucun pattern enregistré'}`).join('\n')}`
        : 'PATTERNS DES DERNIÈRES SÉANCES DE MUSCULATION : aucun historique disponible.'
    );
  }

  const goalDays = parsedInput.goalDays ?? [];
  if (goalDays.length > 0) {
    sections.push(
      [
        "OBJECTIF(S) DONT AU MOINS UN JOUR TOMBE DANS CETTE SEMAINE (voir règle dédiée ci-dessous) :",
        ...goalDays.map((g, i) => {
          const measures = [
            g.distanceKm != null ? `${g.distanceKm} km` : null,
            g.elevationM != null ? `${g.elevationM} m D+` : null,
          ].filter((v): v is string => v != null);
          const details = [
            g.campDayCount != null ? `JOUR ${g.campDayIndex}/${g.campDayCount} DU CAMP` : null,
            measures.length > 0 ? `[${measures.join(', ')}]` : null,
            g.researchProfile ? `Profil : ${g.researchProfile}` : null,
            g.researchDifficulty ? `Difficultés : ${g.researchDifficulty}` : null,
            g.researchTrainingDemands ? `Exigences : ${g.researchTrainingDemands}` : null,
            g.researchFinishDefinition ? `Réussir : ${g.researchFinishDefinition}` : null,
          ].filter((v): v is string => v != null);
          return `${i + 1}. ${g.eventName} (${g.kindLabel})${details.length > 0 ? ` — ${details.join(' ; ')}` : ' — aucune information détaillée disponible'}`;
        }),
      ].join('\n')
    );
  }

  if (parsedInput.training) {
    const t = parsedInput.training;
    sections.push([
      'CHARGE D\'ENTRAÎNEMENT ACTUELLE (Intervals.icu, contexte général) :',
      `CTL (fitness) : ${t.ctl ?? 'n/a'}`,
      `ATL (fatigue) : ${t.atl ?? 'n/a'}`,
      `TSB (forme) : ${t.tsb ?? 'n/a'}`,
      `FTP : ${t.ftp != null ? `${t.ftp} W` : 'n/a'}`,
      `Poids : ${t.weightKg != null ? `${t.weightKg} kg` : 'n/a'}`,
    ].join('\n'));
  }

  const coachContextBlock = parsedInput.coachContext ? `${parsedInput.coachContext}\n\n` : '';

  const system = `${coachContextBlock}Tu es un coach cycliste expert. Propose entre 2 et 5 séances TYPE pour cette semaine
d'un plan d'entraînement — la répartition idéale du volume de la semaine étant donné sa phase et son focus.

Ce ne sont PAS des séances adaptées au temps réellement disponible un jour précis ni à une récupération
du moment — c'est la recommandation du coach pour "à quoi ressemblerait une semaine idéale ici", que
l'athlète pourra ensuite envoyer sur Intervals.icu s'il peut vraiment la faire tel quel.

Règles impératives :
- La somme des durationMinutes des séances "cycling" NORMALES (hors isGoalDay) doit être proche de VOLUME
  CIBLE DE LA SEMAINE (±20% maximum) — les séances "strength" ont leur propre budget (targetStrengthMinutes
  ci-dessus) et les séances "isGoalDay" (voir règle dédiée plus bas) ont elles aussi leur propre budget,
  jamais mélangés au calcul du volume vélo normal.
- Varie le type de séance (pas 3x la même chose) — un mélange cohérent avec la phase (voir guidance
  ci-dessus) : par exemple en phase base, 2-3 sorties d'endurance de durées différentes plutôt qu'une
  seule très longue ; en phase build/peak, mélange une séance d'intensité avec des séances d'endurance
  de soutien.
- S'il y a une blessure active, adapte le contenu et mentionne l'adaptation dans le rationale de la
  séance concernée.
- Si la FTP est fournie, utilise-la pour ancrer le rationale de chaque séance dans des chiffres réels
  (ex: "seuil à 95% FTP, environ 260W" plutôt que "seuil" tout court) — le script structuré reste en % de
  FTP. Si la FTP n'est pas fournie (n/a ci-dessus), reste en %/ressenti, ne l'invente jamais.
- ${SESSION_TARGET_VOCABULARY_GUIDANCE}
- ${NO_WEEKDAY_IN_SESSION_TEXT_GUIDANCE}
- N'invente pas de données manquantes — travaille avec ce qui est fourni.
${goalDays.length > 0 ? `- JOUR DE L'OBJECTIF : pour CHAQUE entrée listée dans "OBJECTIF(S) DONT AU MOINS UN JOUR TOMBE DANS CETTE SEMAINE", produis EXACTEMENT UNE séance supplémentaire avec "isGoalDay": true, dans le MÊME ORDRE que cette liste — c'est le jour de la course/du camp lui-même, PAS une séance d'entraînement normale. Propose un rythme/une durée/un effort réaliste pour CETTE épreuve précise, fondé UNIQUEMENT sur les informations réelles listées (distance/dénivelé/profil/difficulté/exigences) — si une information manque, dis-le honnêtement dans le rationale ("durée estimée non disponible faute de distance connue") plutôt que d'inventer un chiffre à l'aveugle. durationMinutes de CES séances ne compte PAS dans le volume cible de la semaine (budget séparé, comme la musculation). Ne mets JAMAIS "isGoalDay": true sur une autre séance.
- CAMP MULTI-JOURS (entrée portant "JOUR N/T DU CAMP") : chaque jour doit avoir un OBJECTIF D'ENTRAÎNEMENT DIFFÉRENT et COHÉRENT avec sa position dans le camp entier (N/T), pour en tirer le meilleur bénéfice — ne JAMAIS répéter le même contenu/intensité d'un jour à l'autre. Pense en progression sur l'ensemble du séjour : les 1-2 premiers jours servent à prendre ses repères/s'acclimater (intensité modérée, volume raisonnable) ; les jours intermédiaires portent le plus gros volume/la charge principale du camp (c'est là que la surcompensation attendue du séjour se construit) ; si le camp est assez long, consacre un jour vers son milieu/sa fin à l'effort le plus qualitatif (seuil/VO2max/une simulation de l'objectif réel si pertinent) ; le(s) dernier(s) jour(s) redescendent en charge (récupération active/volume réduit) pour repartir sans fatigue accumulée excessive. Si tu ne vois que QUELQUES jours du camp dans cette liste (le camp peut chevaucher deux semaines du plan), utilise QUAND MÊME l'indication "JOUR N/T DU CAMP" de chaque entrée pour situer correctement ces jours dans la progression globale, même sans voir les jours restants.` : ''}
- Chaque séance a un "sessionKind" ("cycling" ou "strength") : une séance "cycling" porte structuredWorkout et
  fueling (jamais strengthExercises) ; une séance "strength" porte strengthExercises (jamais structuredWorkout
  ni fueling — l'alimentation à l'effort ne s'applique pas à une séance de musculation).
- ${ON_BIKE_FUELING_GUIDANCE}
${parsedInput.targetStrengthMinutes != null ? `- ${STRENGTH_TRAINING_GUIDANCE}\n- ${STRENGTH_SESSION_VALIDATION_GUIDANCE}` : "- Musculation non demandée pour ce plan : ne produis JAMAIS de séance sessionKind=\"strength\"."}

${STRUCTURED_WORKOUT_SYNTAX}

Réponds en français, avec UNIQUEMENT un objet JSON (pas de balises markdown, pas d'autre texte) de cette forme
(plus les champs de contrat obligatoires décrits plus haut — "summary" résume la répartition de la semaine
en une phrase, "recommendation" indique quelle séance prioriser si le temps manque) :
{
  "sessions": [
    {
      "sessionKind": "cycling",
      "title": "nom court de la séance",
      "sportType": "type Intervals.icu, ex. Ride",
      "durationMinutes": nombre,
      "intensityLabel": "un ou deux mots",
      "rationale": "1 à 2 phrases expliquant pourquoi cette séance colle à la phase/au focus de la semaine",
      "structuredWorkout": "script structuré en sections + étapes, voir le format ci-dessus",
      "fueling": {
        "neededOnBike": booléen,
        "carbGramsPerHourMin": nombre ou null,
        "carbGramsPerHourMax": nombre ou null,
        "hydrationNote": "rappel court ou null",
        "rationale": "1-2 phrases ancrées sur la durée/intensité réelles de cette séance"
      }
    }${goalDays.length > 0 ? `,
    {
      "sessionKind": "cycling",
      "isGoalDay": true,
      "title": "nom de l'épreuve, ex. Marmotte 2026",
      "sportType": "Ride",
      "durationMinutes": nombre (estimation honnête, ou une valeur basse si non estimable),
      "intensityLabel": "ex. Course",
      "rationale": "proposition de rythme/effort fondée sur les infos réelles fournies, ou dis honnêtement que l'estimation n'est pas possible",
      "structuredWorkout": "optionnel — un repère de rythme par segment si le profil le permet, sinon omis"
    }` : ''}${parsedInput.targetStrengthMinutes != null ? `,
    {
      "sessionKind": "strength",
      "title": "nom court de la séance",
      "sportType": "WeightTraining",
      "durationMinutes": nombre,
      "intensityLabel": "ex. Force",
      "rationale": "1 à 2 phrases",
      "sessionType": "principale|entretien|top-up",
      "strengthPhase": "base|force-max|transfert-puissance|entretien",
      "strengthExercises": [
        { "name": "ex. Squat", "pattern": "bilateral-heavy|hip-hinge|unilateral|anti-extension|anti-rotation-lateral|ankle-calf", "sets": nombre, "reps": "ex. 5 ou 8-10 — DOIT correspondre à repsMin/repsMax", "repsMin": nombre ou null, "repsMax": nombre ou null, "pct1RMMin": nombre ou null, "pct1RMMax": nombre ou null, "loadGuidance": "ex. charge lourde (RPE 8-9)", "restSeconds": nombre ou null }
      ]
    }` : ''}
  ]
}`;

  return invokeCoachJson(PlanWeekSessionsOutputSchema, {
    flowId: 'planWeekSessions',
    taskSystemPrompt: system,
    messages: [{ role: 'user', content: sections.join('\n\n') }],
    maxTokens: 8192,
  });
  } catch (e) {
    console.error('[planWeekSessions] failed:', e);
    return { ok: false, error: e instanceof Error ? e.message : 'Erreur inconnue.' };
  }
}
