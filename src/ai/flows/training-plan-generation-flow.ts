'use server';
/**
 * @fileOverview Generates a periodized mid/long-term training plan toward a
 * goal: a week-by-week breakdown (phase, focus, target weekly volume) from
 * today until the event date. Deliberately does NOT generate individual
 * daily sessions — that's `dailyWorkoutRecommendation`'s job, which can
 * consult "which week/phase am I in" (see training-plan-types.ts's
 * currentPlanWeek) to shape each day's specific proposal. Calendar dates
 * for each week are computed deterministically by the caller
 * (buildPlanWeekSkeleton) rather than asked of the model — see that file's
 * header comment for why.
 *
 * - trainingPlanGeneration - Runs the flow.
 * - TrainingPlanGenerationInput / TrainingPlanGenerationOutput - Types for the above.
 */

import { z } from 'zod';
import { type FlowResult } from '@/ai/anthropic';
import { invokeCoachJson } from '@/ai/coach/invokeCoach';
import { withCoachOutputContract } from '@/ai/coach/outputContract';
import { STRENGTH_TRAINING_GUIDANCE } from './strength-training-guidance';
import { QUALITY_FOCUS_LABELS } from '@/components/cycling/coach-memory-types';
import { RecoveryBlockSchema, formatRecoveryBlock } from '@/ai/recovery-block';
import { NO_DATES_IN_PLAN_NARRATIVE_GUIDANCE } from './session-generation-guardrails';

/**
 * UN objectif retenu pour ce plan — daté (course/cyclosportive/camp,
 * eventDate présent) ou de qualité (focus continu, eventDate absent). Voir
 * CLAUDE.md "Gestion du plan — objectifs multi-saison", Phase C : avant ce
 * chantier, ce flow ne pilotait la périodisation qu'autour d'UN objectif
 * daté unique — remplacé par un tableau pour que le plan puisse affûter
 * avant CHAQUE objectif daté de la saison plutôt qu'un seul pic en fin de
 * plan, les objectifs de qualité teintant le focus en continu.
 */
const PlanGoalInputSchema = z.object({
  kind: z.enum(['race', 'cyclosportive', 'camp', 'quality']),
  eventName: z.string(),
  eventDate: z.string().optional().describe('yyyy-MM-dd — début pour un camp ; ABSENT uniquement pour un objectif "quality" (focus continu, sans échéance).'),
  endDate: z.string().optional().describe('yyyy-MM-dd — fin, camp uniquement.'),
  distanceKm: z.number().optional(),
  elevationM: z.number().optional(),
  qualityFocus: z.enum(['vo2max', 'climbing', 'sprint', 'endurance', 'threshold']).optional().describe('Uniquement pour kind="quality".'),
  researchSummary: z.string().optional().describe("Résumé de la recherche IA du lien externe de cet objectif (voir Phase B), quand il existe — à citer si pertinent, jamais à compléter d'une donnée non mentionnée."),
  targetOutcome: z.string(),
  priority: z.number().describe('1 (prioritaire) à 3 (optionnel)'),
});

const TrainingPlanGenerationInputSchema = z.object({
  today: z.string().describe('yyyy-MM-dd'),
  goals: z.array(PlanGoalInputSchema).min(1).describe(
    'TOUS les objectifs retenus pour ce plan — datés (triés du plus proche au plus lointain) ET de qualité (sans date). Le plan doit périodiser en tenant compte de CHACUN, pas seulement du premier de la liste.'
  ),
  weekCount: z.number().describe('Exact number of weeks to plan for — the output MUST contain exactly this many week entries, in order from today to the furthest dated goal (clamped to a sane maximum — see the caller).'),
  weeklyAvailableMinutes: z.number().describe('Typical minutes per week the athlete can train, at a normal (non-taper) week.'),
  includeStrengthTraining: z.boolean().optional().describe("Athlete explicitly requested strength/resistance sessions ('musculation') as a complement to the cycling plan — see STRENGTH_TRAINING_GUIDANCE. When false/absent, never add targetStrengthMinutes to any week."),
  strengthWeeklyMinutes: z.number().optional().describe('Typical strength-training minutes per week the athlete can dedicate, at a normal (non-taper) week — separate budget from weeklyAvailableMinutes (cycling), never eating into it. Only meaningful when includeStrengthTraining is true.'),
  training: z.object({
    ctl: z.number().optional().describe('Chronic Training Load (fitness)'),
    atl: z.number().optional().describe('Acute Training Load (fatigue)'),
    tsb: z.number().optional().describe('Training Stress Balance (form) = ctl - atl'),
    ftp: z.number().optional().describe('Functional Threshold Power (W), from Intervals.icu — the current physiological reference for intensity, useful context for how aggressive a progression is realistic.'),
    weightKg: z.number().optional().describe('Athlete weight (kg), from Intervals.icu.'),
  }).optional().describe('Current Intervals.icu training load and physiological reference values, if connected.'),
  coachContext: z.string().optional().describe('Structured Coach Memory context block (injuries, lifestyle, goals, remembered facts, kJ budget, internal load governor) — prefixed to the system prompt when present.'),
  // Retour utilisateur : "il sera valuable pour l'IA de d'abord faire une
  // analyse coach détaillée des 3 derniers mois d'activités... performance,
  // intervalles, quantité." Un bloc de texte déjà formaté (même convention
  // que coachContext) plutôt qu'un objet structuré — buildTrainingHistorySummary()/
  // formatTrainingHistoryForPrompt() (training-history-types.ts) font tout
  // le calcul côté client, ce flow ne fait que le lire.
  recentTrainingHistory: z.string().optional().describe('Résumé agrégé (volume, tendance, répartition par zone, RPE) des ~90 derniers jours de sorties réelles — absent si aucune activité Intervals.icu connectée.'),
  // Retour utilisateur : "l'agent devrait aller chercher... la last
  // training, including those of the current week" — isole explicitement
  // "qu'ai-je fait depuis lundi" plutôt que de le laisser noyé dans
  // l'agrégat 90j ci-dessus (currentWeekTrainingSummary(), training-
  // history-types.ts — même calcul, fenêtre plus courte).
  currentWeekTrainingHistory: z.string().optional().describe("Résumé des sorties déjà réalisées cette semaine (depuis lundi, jusqu'à aujourd'hui) — absent si aucune activité Intervals.icu connectée."),
  // Retour utilisateur : "l'agent devrait aller chercher tous les points de
  // données de santé des dernières semaines... quand il construit le plan."
  // Même bloc (sommeil/HRV+tendance/FC repos+tendance/readiness/notes
  // manuelles) déjà utilisé par l'ajustement quotidien de la fenêtre
  // glissante (rolling-window-adjustment-flow.ts) — jamais une deuxième
  // définition, voir ai/recovery-block.ts.
  recovery: RecoveryBlockSchema.describe('Récupération récente (dernière nuit connue + tendances HRV/FC repos 7j vs 28j, sommeil, notes manuelles) — absent si aucune donnée wellness synchronisée/saisie.'),
}).describe('Input for the training plan generation flow.');

export type TrainingPlanGenerationInput = z.infer<typeof TrainingPlanGenerationInputSchema>;

const PlanPhaseEnum = z.enum(['base', 'build', 'peak', 'taper', 'recovery']);

const TrainingPlanGenerationOutputSchema = withCoachOutputContract({
  // .nullable().optional() — même famille de bug déjà rencontrée et corrigée
  // pour weeks[].notes/targetStrengthMinutes (voir CLAUDE.md "Fix réel :
  // génération du plan échouait..."), cette fois sur un champ TOP-LEVEL :
  // malgré un gabarit JSON explicite citant "planName" en premier ET le
  // retry-once déjà en place dans generateJson(), le modèle a omis ce champ
  // deux tentatives de suite en prod (voir "Fix réel : plan généré sans
  // nom" dans CLAUDE.md). planName n'a pas de sens "null légitime" comme
  // notes/targetStrengthMinutes — mais c'est un simple libellé, jamais une
  // donnée physiologique/chiffrée : un nom de repli déterministe
  // (defaultPlanName, training-plan-types.ts, dérivé de l'objectif
  // principal déjà choisi par l'athlète) est appliqué côté client plutôt
  // que de jeter toute une génération multi-semaines coûteuse pour ce seul
  // champ cosmétique.
  planName: z.string().nullable().optional().describe('Short plan name, e.g. "Préparation Marmotte 2026". Ne doit normalement jamais être absent — mais null/absent plutôt qu\'omis silencieusement si tu ne peux vraiment pas en proposer un.'),
  // Redéfinit "summary" du socle (withCoachOutputContract) avec un sens plus
  // précis pour ce flow — retour utilisateur : "un paragraphe qui explique
  // les raisons... quelle base il prend pour proposer ce plan... et quelles
  // sont les attentes physiologiques". Le socle décrit "un aperçu en une ou
  // deux phrases" (trop court pour ce besoin) ; garde `.min(1)` comme
  // l'exige outputContract.test.ts pour toute redéfinition.
  summary: z
    .string()
    .min(1)
    .describe(
      "Un vrai paragraphe (4-6 phrases) expliquant la logique du plan : sur quelles données réelles il s'appuie " +
        '(CTL/ATL/TSB, FTP, charge récente, objectif et sa date), quelle progression physiologique attendue ' +
        "(ex: pourquoi cette durée de phase base avant d'attaquer le build, pourquoi ce nombre de semaines " +
        "recovery) — pas un aperçu générique, une vraie justification que l'athlète peut lire pour comprendre " +
        "POURQUOI ce plan-là plutôt qu'un autre."
    ),
  weeks: z.array(z.object({
    phase: PlanPhaseEnum,
    focus: z.string().describe('One short sentence: the week\'s training focus.'),
    targetWeeklyMinutes: z.number().describe('Target training minutes for this week — must not exceed weeklyAvailableMinutes except is allowed to be lower (deload/taper weeks).'),
    // .nullable() en plus de .optional() — même bug déjà rencontré et
    // corrigé pour restSeconds/repsMin/repsMax (plan-week-sessions-flow.ts,
    // voir CLAUDE.md "Fix réel : planWeekSessions échouait sur 'Expected
    // number, received null'") : le modèle répond parfois explicitement
    // `null` pour dire "rien à signaler cette semaine" plutôt que
    // d'omettre la clé, ce qu'un `.optional()` seul refuse au parsing Zod
    // — faisant échouer la génération ENTIÈRE du plan pour un seul champ
    // mineur. mergePlanWeeks() gère déjà `null` correctement des deux
    // côtés (`if (c?.notes)`/`!= null`) — seul le parsing Zod en amont
    // bloquait.
    // Retour utilisateur : "le plan devrait donner un overview... des
    // semaines planifiées avec les whys." Redéfini pour TOUJOURS porter un
    // court "pourquoi" — pas seulement un point d'alerte comme avant ce
    // chantier — mais reste nullable/optional (jamais requis) : même
    // discipline que planName (defaultPlanName prend le relais côté
    // client si le modèle l'omet quand même, voir training-plan-types.ts).
    notes: z.string().nullable().optional().describe("Un court 'pourquoi' pour cette semaine (1 phrase) — pourquoi ce volume/cette phase MAINTENANT, ancré dans les vraies données fournies (forme actuelle, récupération, historique récent, proximité d'un objectif). Pas seulement un point d'alerte comme avant : à remplir même pour une semaine qui suit simplement la progression classique. null/absent seulement si vraiment rien à dire de plus que le focus déjà donné."),
    targetStrengthMinutes: z.number().nullable().optional().describe('Target strength-training minutes for this week — ONLY when includeStrengthTraining is true (never invent this field otherwise). Should reduce/reach 0 in taper/peak phases close to the event — see STRENGTH_TRAINING_GUIDANCE. null/absent when not applicable.'),
  })).describe('Exactly weekCount entries, in order, week 1 first.'),
  warnings: z.array(z.string()).describe('0-3 short things the athlete should know about this plan (e.g. injury-driven adaptation, aggressive timeline). Empty array if nothing stands out.'),
}).describe('Output of the training plan generation flow.');

export type TrainingPlanGenerationOutput = z.infer<typeof TrainingPlanGenerationOutputSchema>;

export async function trainingPlanGeneration(input: TrainingPlanGenerationInput): Promise<FlowResult<TrainingPlanGenerationOutput>> {
  try {
  const parsedInput = TrainingPlanGenerationInputSchema.parse(input);

  // Objectifs multi-saison (Phase C) — datés, triés du plus proche au plus
  // lointain (défensif : le caller trie déjà, mais ce flow ne doit jamais
  // dépendre d'un ordre qu'il ne contrôle pas) ; de qualité, séparément.
  const datedGoals = [...parsedInput.goals.filter((g) => g.eventDate != null)].sort((a, b) => a.eventDate!.localeCompare(b.eventDate!));
  const qualityGoals = parsedInput.goals.filter((g) => g.eventDate == null);

  const describeDatedGoal = (g: (typeof datedGoals)[number], index: number): string => {
    const range = g.kind === 'camp' && g.endDate ? ` → ${g.endDate}` : '';
    const measures = [
      g.distanceKm != null ? `${g.distanceKm} km` : null,
      g.elevationM != null ? `${g.elevationM} m D+` : null,
    ].filter((v): v is string => v != null);
    const measuresText = measures.length > 0 ? ` [${measures.join(', ')}]` : '';
    const research = g.researchSummary ? ` (recherche IA sur le site : ${g.researchSummary})` : '';
    return `${index + 1}. ${g.eventName} le ${g.eventDate}${range} (priorité ${g.priority}/3)${measuresText} — ${g.targetOutcome}${research}`;
  };
  const describeQualityGoal = (g: (typeof qualityGoals)[number]): string =>
    `- ${g.eventName} (${QUALITY_FOCUS_LABELS[g.qualityFocus ?? 'vo2max']}, priorité ${g.priority}/3) — ${g.targetOutcome}`;

  const sections: string[] = [
    `AUJOURD'HUI : ${parsedInput.today}`,
    [
      'OBJECTIFS DATÉS DU PLAN (triés du plus proche au plus lointain) :',
      ...datedGoals.map(describeDatedGoal),
    ].join('\n'),
    `DURÉE DU PLAN : ${parsedInput.weekCount} semaines, du ${parsedInput.today} jusqu'au ${datedGoals.at(-1)?.eventDate ?? '(fin de la période couverte)'}`,
    `VOLUME HEBDOMADAIRE DISPONIBLE (semaine normale) : ${parsedInput.weeklyAvailableMinutes} minutes`,
  ];
  if (qualityGoals.length > 0) {
    sections.push(['OBJECTIFS DE QUALITÉ DU PLAN (focus continu, sans échéance) :', ...qualityGoals.map(describeQualityGoal)].join('\n'));
  }

  if (parsedInput.includeStrengthTraining) {
    sections.push(`MUSCULATION DEMANDÉE : INCLURE_MUSCULATION=true — volume hebdo disponible (semaine normale) : ${parsedInput.strengthWeeklyMinutes ?? 'n/a'} minutes, séparé du volume vélo ci-dessus.`);
  }

  if (parsedInput.training) {
    const t = parsedInput.training;
    sections.push([
      'CHARGE D\'ENTRAÎNEMENT ACTUELLE (Intervals.icu) :',
      `CTL (fitness) : ${t.ctl ?? 'n/a'}`,
      `ATL (fatigue) : ${t.atl ?? 'n/a'}`,
      `TSB (forme) : ${t.tsb ?? 'n/a'}`,
      `FTP : ${t.ftp != null ? `${t.ftp} W` : 'n/a'}`,
      `Poids : ${t.weightKg != null ? `${t.weightKg} kg` : 'n/a'}`,
    ].join('\n'));
  }

  if (parsedInput.recentTrainingHistory) {
    sections.push(`HISTORIQUE D'ENTRAÎNEMENT RÉCENT (résumé, voir principe dédié ci-dessous) :\n${parsedInput.recentTrainingHistory}`);
  }
  if (parsedInput.currentWeekTrainingHistory) {
    sections.push(`CETTE SEMAINE (depuis lundi) :\n${parsedInput.currentWeekTrainingHistory}`);
  }
  sections.push(formatRecoveryBlock(parsedInput.recovery, 'RÉCUPÉRATION RÉCENTE (tendances HRV/FC repos 7j vs 28j, sommeil, notes)'));

  const coachContextBlock = parsedInput.coachContext ? `${parsedInput.coachContext}\n\n` : '';

  const system = `${coachContextBlock}Tu es un coach cycliste expert en périodisation de l'entraînement. À partir du contexte fourni,
construis un plan d'entraînement semaine par semaine, du niveau actuel de l'athlète jusqu'à son objectif.

Principes de périodisation à respecter :
- Structure classique PAR CYCLE : phase "base" (endurance, volume) → "build" (intensité croissante,
  spécificité) → "peak" (pic de forme, séances les plus spécifiques/intenses) → "taper" (réduction du
  volume juste avant un objectif daté, la charge chute mais l'intensité reste). Une phase "recovery"
  (semaine allégée, ~50-60% du volume normal) doit apparaître environ toutes les 3-4 semaines pour
  éviter le surentraînement.
- PLUSIEURS objectifs datés peuvent tomber dans la période couverte par ce plan (voir OBJECTIFS DATÉS
  ci-dessus, déjà triés du plus proche au plus lointain) : prévois un "peak"/"taper" dans la semaine, ou
  les 1-2 semaines, précédant CHAQUE objectif daté qui tombe dans ce plan — JAMAIS un seul pic en fin de
  plan s'il y a plusieurs objectifs datés. Entre deux objectifs consécutifs, reprends une phase "build"/
  "base" (reconstruction) avant d'enchaîner le taper suivant, plutôt que de rester en "taper"/"peak" en
  continu entre les deux.
- Un objectif dont la date tombe APRÈS la dernière semaine de ce plan (${parsedInput.weekCount} semaines)
  n'a pas de taper à prévoir ICI — mentionne-le simplement dans "warnings" comme repère pour un futur
  plan, ne force jamais un affûtage prématuré pour lui dans ce plan.
- Si deux objectifs datés tombent la même semaine ou à quelques jours d'écart, traite-les comme UN seul
  bloc (même affûtage) plutôt que deux pics distincts, et donne la priorité à l'intensité/au contenu du
  plus prioritaire (le "priorité" le plus bas des deux).
- Les objectifs DE QUALITÉ (sans échéance, voir OBJECTIFS DE QUALITÉ ci-dessus si présents) n'ont pas de
  taper à prévoir — leur rôle est de teinter en CONTINU le "focus" des semaines "build"/"peak", même
  quand l'objectif daté principal n'y correspond pas naturellement (ex. un objectif "grimpeur" doit se
  refléter dans le focus même si l'objectif daté le plus proche est un contre-la-montre plat).
- targetWeeklyMinutes ne doit jamais dépasser weeklyAvailableMinutes, sauf dans le sens de la réduction
  (semaines recovery/taper, volontairement plus basses).
- Si le gouverneur de charge interne est dégradé (🔴) ou le TSB très négatif, commence le plan par une ou
  deux semaines de charge réduite plutôt que d'attaquer fort immédiatement, et dis-le dans warnings.
- Si RÉCUPÉRATION RÉCENTE (ci-dessus) montre une tendance HRV et/ou FC repos défavorable, un sommeil
  dégradé, ou des notes récentes de maladie/courbatures élevées, traite-le comme un signal de prudence
  au même titre que le gouverneur/TSB — même règle que ci-dessus (charge réduite en semaine 1) — et CITE
  ce signal précis (pas juste "le gouverneur est dégradé") dans le "notes" de la semaine 1 et/ou dans
  warnings, pour que l'athlète comprenne QUEL chiffre réel a motivé la prudence. À l'inverse, une
  tendance favorable n'autorise jamais un démarrage plus agressif que ce que weeklyAvailableMinutes/
  l'historique récent justifient déjà.
- S'il y a une blessure active, adapte le contenu des premières semaines en conséquence et mentionne
  l'adaptation dans warnings.
- Si le plan est très court (moins de 4 semaines), simplifie : pas de vraie phase "base", concentre-toi sur
  l'affûtage et la spécificité, et dis-le dans warnings plutôt que d'inventer une périodisation classique
  qui ne tient pas dans le temps disponible.
- Si la FTP et le CTL actuels sont fournis, utilise-les pour juger si la progression proposée est
  physiologiquement réaliste pour ce niveau de départ (un athlète avec un CTL bas ne peut pas absorber la
  même hausse hebdomadaire qu'un athlète avec un CTL déjà élevé) — mentionne-le dans warnings si le volume
  demandé (weeklyAvailableMinutes) semble agressif compte tenu du niveau actuel.
- Si un HISTORIQUE D'ENTRAÎNEMENT RÉCENT (ci-dessus) est fourni, calibre la semaine 1 sur le volume
  hebdomadaire RÉEL récent plutôt que sur weeklyAvailableMinutes directement : si l'athlète n'a roulé
  que peu d'heures récemment, la phase "base" doit reprendre progressivement depuis CE niveau réel
  (jamais un saut direct à la cible, qui serait une hausse de charge trop brutale), et dis-le dans
  warnings si l'écart est important. Si la tendance de volume est déjà "en hausse" récemment, n'empile
  pas une deuxième progression de plan par-dessus une progression déjà en cours (risque de surcharge) —
  une phase base plus courte ou une semaine recovery précoce peut être justifiée. Si peu ou aucune
  sortie récente n'est en zone Seuil ou au-dessus, ne prescris pas un démarrage à forte intensité en
  phase build — reconstruis l'intensité progressivement. Sans historique fourni (section absente),
  base-toi uniquement sur CTL/ATL/TSB/FTP comme avant.
- N'invente pas de données manquantes — travaille avec ce qui est fourni.
- Spécificité des objectifs : si un objectif (daté ou de qualité) mentionne des exigences concrètes
  (sprint, grimpe, rouler en groupe/peloton, un format d'épreuve particulier...), au moins les semaines
  "build"/"peak" qui le préparent doivent le refléter explicitement dans leur "focus" — jamais un
  vocabulaire générique de périodisation ("augmenter le volume", "intensité croissante") qui pourrait
  convenir à n'importe quel objectif. C'est ce "focus" que planWeekSessions lira ensuite pour composer
  les séances types de la semaine — une spécificité jamais mentionnée ici ne se traduira jamais en
  contenu concret plus tard.
- Cohérence arithmétique : si "summary"/"warnings" décrivent le plan en nombre de semaines par phase
  (ex. "X semaines de base puis Y de build..."), vérifie que X+Y+... correspond EXACTEMENT à
  ${parsedInput.weekCount} avant de répondre — jamais une description qui ne colle pas au tableau
  "weeks" réellement renvoyé.
- Honnêteté face aux données réelles : si le CTL fourni a visiblement baissé récemment, si le TSB est
  très négatif, si le gouverneur de charge interne est dégradé, ou si RÉCUPÉRATION RÉCENTE montre une
  tendance défavorable, "summary" doit le dire explicitement plutôt que de qualifier la progression de
  "réaliste"/"crédible" sans mentionner ce signal contraire — jamais une évaluation positive qui
  contredit silencieusement les chiffres fournis.
- "notes" de CHAQUE semaine doit toujours porter un court "pourquoi" (1 phrase), pas seulement en cas
  d'alerte — ancré dans les vraies données disponibles (CTL/ATL/TSB, RÉCUPÉRATION RÉCENTE, HISTORIQUE
  D'ENTRAÎNEMENT RÉCENT/CETTE SEMAINE, proximité d'un objectif). Pour une semaine qui suit simplement la
  progression classique base→build→peak→taper sans signal particulier, dis-le simplement (ex. "Montée
  de volume progressive après la phase base.") plutôt que de laisser le champ vide.
- ${NO_DATES_IN_PLAN_NARRATIVE_GUIDANCE}
${parsedInput.includeStrengthTraining ? `- ${STRENGTH_TRAINING_GUIDANCE}` : '- INCLURE_MUSCULATION=false (ou absent) : ne mets JAMAIS de champ targetStrengthMinutes sur aucune semaine.'}

Réponds en français, avec UNIQUEMENT un objet JSON (pas de balises markdown, pas d'autre texte) de cette forme
(plus les champs de contrat obligatoires décrits plus haut — "summary" résume le plan en une phrase,
"recommendation" donne un conseil pour bien démarrer), et le tableau "weeks" doit contenir EXACTEMENT
${parsedInput.weekCount} éléments, dans l'ordre (semaine 1 en premier) :
{
  "planName": "nom court du plan",
  "weeks": [
    { "phase": "base|build|peak|taper|recovery", "focus": "une phrase courte", "targetWeeklyMinutes": nombre, "notes": "un court pourquoi, presque toujours rempli"${parsedInput.includeStrengthTraining ? ', "targetStrengthMinutes": nombre ou null' : ''} }
  ],
  "warnings": ["0 à 3 points d'attention courts, tableau vide si rien à signaler"]
}`;

  return invokeCoachJson(TrainingPlanGenerationOutputSchema, {
    flowId: 'trainingPlanGeneration',
    taskSystemPrompt: system,
    messages: [{ role: 'user', content: sections.join('\n\n') }],
    maxTokens: 8192,
  });
  } catch (e) {
    console.error('[trainingPlanGeneration] failed:', e);
    return { ok: false, error: e instanceof Error ? e.message : 'Erreur inconnue.' };
  }
}
