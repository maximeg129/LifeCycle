'use server';
/**
 * @fileOverview Free-form conversational coach ("Stella"). Unlike the other
 * flows in this app, most of its replies are plain text, not a JSON object —
 * but it also has a small, deliberately narrow set of tools to actually
 * apply the Coach Memory changes a user asks for in conversation ("mets à
 * jour mon objectif à telle date", "note que je préfère les sorties le
 * matin") instead of only ever discussing them and pointing at another tab.
 * Reuses buildCoachContext (same context block as recoveryInsight /
 * dailyWorkoutRecommendation / trainingPlanGeneration) so Stella's answers
 * are grounded in the same injuries/goals/lifestyle/governor/plan data as
 * every other coach feature, rather than a second, disconnected notion of
 * the athlete.
 *
 * Tool execution itself can't happen here: this flow runs server-side with
 * no authenticated Firestore client (every write in this app goes through
 * the browser's Firebase client SDK — see CLAUDE.md). So a tool call comes
 * back to the caller as a `{ type: 'tool_use' }` result instead of text;
 * use-coach-chat.ts executes the actual Firestore write, then calls this
 * flow again with `pendingToolRound` (the assistant's tool_use content
 * echoed back, plus the tool's result) to get Claude's follow-up — same
 * shape as a standard Anthropic tool-use loop, just with the "executor"
 * living on the client instead of inside this function.
 *
 * Deliberately still advisory-only for anything precision-formatted:
 * generating a structured workout or a periodized plan and pushing it to
 * Intervals.icu stays the job of the dedicated "Aujourd'hui" / "Plan"
 * tabs — see the system prompt below. Only the small, low-risk Coach Memory
 * writes below get tools; deleting a goal/injury is deliberately NOT exposed
 * here (a stray chat message shouldn't be able to silently delete data) —
 * that stays a Coach Mémoire tab action.
 *
 * - coachChat - Runs the flow.
 * - CoachChatInput / CoachChatMessage / CoachChatOutput - Types for the above.
 */

import { z } from 'zod';
import type Anthropic from '@anthropic-ai/sdk';
import { type FlowResult } from '@/ai/anthropic';
import { invokeCoachConversational } from '@/ai/coach/invokeCoach';

const CoachChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
});

export type CoachChatMessage = z.infer<typeof CoachChatMessageSchema>;

const CoachChatToolRoundSchema = z.object({
  /** The assistant turn's raw content blocks (text + tool_use) from the previous coachChat() call, echoed back verbatim so Claude sees its own tool call in context. */
  assistantContent: z.array(z.record(z.string(), z.unknown())),
  toolResults: z.array(z.object({
    toolUseId: z.string(),
    content: z.string(),
    isError: z.boolean().optional(),
  })),
});

const CoachChatInputSchema = z.object({
  messages: z.array(CoachChatMessageSchema).min(1).describe('Conversation so far, oldest first, ending with the new user message.'),
  coachContext: z.string().optional().describe('Structured Coach Memory context block (injuries, lifestyle, goals, remembered facts, kJ budget, internal load governor) — prefixed to the system prompt when present.'),
  training: z.object({
    ctl: z.number().optional(),
    atl: z.number().optional(),
    tsb: z.number().optional(),
    ftp: z.number().optional().describe('Functional Threshold Power (W), from Intervals.icu.'),
    weightKg: z.number().optional().describe('Athlete weight (kg), from Intervals.icu.'),
  }).optional().describe('Current Intervals.icu training load and physiological reference values, if connected.'),
  planWeek: z.object({
    weekNumber: z.number(),
    phase: z.string(),
    focus: z.string(),
    targetWeeklyMinutes: z.number(),
  }).optional().describe('The current week of the athlete\'s active training plan, if one exists.'),
  recovery: z.object({
    sleepHours: z.number().optional(),
    sleepQuality: z.number().optional().describe('0-100'),
    hrv: z.number().optional().describe('ms'),
    readiness: z.number().optional().describe('0-100'),
  }).optional().describe('Last night\'s sleep/HRV/readiness, auto-synced from Intervals.icu (or manually logged).'),
  weeklyAvailabilityMinutes: z.array(z.number()).length(7).optional().describe('Minutes disponibles Lundi→Dimanche (settings/trainingPreferences) — absent ou tout à zéro si jamais configuré, create_training_plan échoue alors tant que ce n\'est pas réglé via set_weekly_availability.'),
  /**
   * Chantier "Stella — revue des activités récentes" (voir CLAUDE.md) —
   * déjà composé par l'appelant (formatRecentActivitiesDigest,
   * coach-chat-types.ts) depuis les activités Intervals.icu déjà chargées,
   * jamais une donnée brute à reformater ici. Comble le trou entre le
   * debrief automatique (une sortie précise, juste après elle) et le
   * contexte agrégé habituel (CTL/ATL/TSB/gouverneur) : pour une question
   * du type "comment j'ai été ces derniers jours ?", Stella a ici de vrais
   * titres/zones/RPE/ressentis à citer plutôt que seulement des signaux
   * agrégés.
   */
  recentActivitiesDigest: z.string().optional().describe("Fenêtre des ~14 derniers jours d'activités vélo réelles (titre/durée/zone/RPE/ressenti), la plus récente en premier — pour répondre aux questions de revue générale ('comment j'ai été ces derniers jours ?'), pas seulement au debrief d'une sortie précise."),
  availableGoals: z.array(z.object({
    id: z.string(),
    eventName: z.string(),
    // Optionnel : un objectif de "qualité" (VO2max/grimpeur/sprinteur,
    // voir coach-memory-types.ts, chantier "Gestion du plan — objectifs
    // multi-saison") n'a pas de date — Stella ne gère encore que les
    // objectifs datés via ses outils (update_goal/add_goal, voir
    // CLAUDE.md "Phase A" pour la portée volontairement limitée) ; ce
    // champ reste optionnel pour ne jamais planter sur un objectif de
    // qualité déjà en mémoire.
    eventDate: z.string().optional(),
    targetOutcome: z.string(),
    priority: z.number(),
  })).optional().describe('The athlete\'s current goals with their Firestore ids, so update_goal can target the right one.'),
  availableInjuries: z.array(z.object({
    id: z.string(),
    bodyRegion: z.string(),
    status: z.enum(['active', 'resolved']),
  })).optional().describe('The athlete\'s current injuries with their Firestore ids, so update_injury_status can target the right one.'),
  /** Set only when continuing a turn after the caller executed a tool call — see the file header comment. */
  pendingToolRound: CoachChatToolRoundSchema.optional(),
  /**
   * Chantier "debrief Stella post-sortie" (voir CLAUDE.md) — présent quand
   * cette conversation est (ou continue) un debrief automatique pour UNE
   * sortie précise, déclenché par le webhook Intervals.icu dès qu'une
   * sortie est analysée. `summaryForPrompt` est déjà entièrement composé
   * par l'appelant (buildDebriefSummaryForPrompt, ride-debrief-types.ts) —
   * jamais une donnée brute à reformater ici.
   */
  rideDebrief: z.object({
    activityId: z.string(),
    activityName: z.string().optional(),
    date: z.string().describe('yyyy-MM-dd'),
    summaryForPrompt: z.string(),
  }).optional().describe('Present when this conversation is (or continues) a post-ride debrief for one specific activity.'),
}).describe('Input for the coach chat flow.');

export type CoachChatInput = z.infer<typeof CoachChatInputSchema>;

export interface CoachChatToolCall {
  id: string
  name: string
  input: Record<string, unknown>
}

export type CoachChatOutput =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; assistantContent: Anthropic.ContentBlock[]; calls: CoachChatToolCall[] }

const updateGoalTool: Anthropic.Tool = {
  name: 'update_goal',
  description: "Met à jour un ou plusieurs champs d'un objectif existant (nom, date, résultat visé, priorité). N'envoie que les champs qui changent. Utilise l'id exact fourni dans OBJECTIFS DISPONIBLES ci-dessus — jamais un id inventé.",
  input_schema: {
    type: 'object',
    properties: {
      goalId: { type: 'string' },
      eventName: { type: 'string' },
      eventDate: { type: 'string', description: 'yyyy-MM-dd' },
      targetOutcome: { type: 'string' },
      priority: { type: 'number', description: '1 (prioritaire) à 3 (optionnel)' },
    },
    required: ['goalId'],
  },
};

const addGoalTool: Anthropic.Tool = {
  name: 'add_goal',
  description: "Ajoute un nouvel objectif à venir pour l'athlète.",
  input_schema: {
    type: 'object',
    properties: {
      eventName: { type: 'string' },
      eventDate: { type: 'string', description: 'yyyy-MM-dd' },
      targetOutcome: { type: 'string' },
      priority: { type: 'number', description: '1 (prioritaire) à 3 (optionnel)' },
    },
    required: ['eventName', 'eventDate', 'targetOutcome', 'priority'],
  },
};

const addRememberedFactTool: Anthropic.Tool = {
  name: 'add_remembered_fact',
  description: "Ajoute un fait à retenir durablement sur l'athlète (préférence, contrainte, habitude...) à la mémoire coach.",
  input_schema: {
    type: 'object',
    properties: { fact: { type: 'string' } },
    required: ['fact'],
  },
};

const updateInjuryStatusTool: Anthropic.Tool = {
  name: 'update_injury_status',
  description: "Change le statut d'une blessure existante (active ou résolue). Utilise l'id exact fourni dans BLESSURES DISPONIBLES ci-dessus — jamais un id inventé.",
  input_schema: {
    type: 'object',
    properties: {
      injuryId: { type: 'string' },
      status: { type: 'string', enum: ['active', 'resolved'] },
    },
    required: ['injuryId', 'status'],
  },
};

const setStrengthTrainingPreferenceTool: Anthropic.Tool = {
  name: 'set_strength_training_preference',
  description:
    "Active ou désactive la préférence \"inclure des séances de musculation\" pour les FUTURS plans " +
    "d'entraînement, et ajuste éventuellement le volume hebdo dédié. N'écrit JAMAIS dans un plan déjà généré " +
    "(tu ne modifies ni ne régénères aucun plan toi-même) — la préférence s'applique à la PROCHAINE " +
    "génération, l'athlète devra régénérer son plan (onglet Plan) pour qu'un plan déjà actif en tienne compte.",
  input_schema: {
    type: 'object',
    properties: {
      includeStrengthTraining: { type: 'boolean' },
      strengthWeeklyMinutes: { type: 'number', description: 'Volume musculation hebdo souhaité, en minutes — optionnel.' },
    },
    required: ['includeStrengthTraining'],
  },
};

const setWeeklyAvailabilityTool: Anthropic.Tool = {
  name: 'set_weekly_availability',
  description:
    "Change la disponibilité hebdomadaire (minutes par jour, Lundi à Dimanche) utilisée pour répartir les " +
    "séances du plan. Même patron que set_strength_training_preference : écrit UNIQUEMENT la préférence, " +
    "jamais un plan directement (tu ne régénères aucune semaine toi-même) — l'athlète doit ensuite régénérer " +
    "la semaine en cours depuis l'onglet Aujourd'hui (bouton \"Disponibilité\" → \"Valider\", ou \"Régénérer\") " +
    "pour que le contenu déjà proposé en tienne compte. Précise-le dans ta réponse.",
  input_schema: {
    type: 'object',
    properties: {
      monday: { type: 'number', description: 'Minutes disponibles lundi (0-240).' },
      tuesday: { type: 'number', description: 'Minutes disponibles mardi (0-240).' },
      wednesday: { type: 'number', description: 'Minutes disponibles mercredi (0-240).' },
      thursday: { type: 'number', description: 'Minutes disponibles jeudi (0-240).' },
      friday: { type: 'number', description: 'Minutes disponibles vendredi (0-240).' },
      saturday: { type: 'number', description: 'Minutes disponibles samedi (0-240).' },
      sunday: { type: 'number', description: 'Minutes disponibles dimanche (0-240).' },
    },
    required: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
  },
};

const createTrainingPlanTool: Anthropic.Tool = {
  name: 'create_training_plan',
  description:
    "Crée un NOUVEAU plan de saison autour d'un ou plusieurs objectifs DATÉS déjà en mémoire (course/" +
    "cyclosportive/camp — jamais un objectif de qualité, qui n'a pas de date : ceux-ci sont de toute façon " +
    "TOUJOURS inclus automatiquement en plus, pas besoin de les citer). Archive l'ancien plan actif s'il y en " +
    "a déjà un (un seul plan actif à la fois). Nécessite une disponibilité hebdomadaire DÉJÀ configurée " +
    "(set_weekly_availability) — si elle est manquante ou à zéro, l'outil échoue et te le dit : demande-la " +
    "d'abord à l'athlète (les 7 jours) et appelle set_weekly_availability avant de réessayer. Utilise l'id " +
    "exact fourni dans OBJECTIFS DISPONIBLES ci-dessus pour chaque objectif daté visé — jamais un id inventé.",
  input_schema: {
    type: 'object',
    properties: {
      goalIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Ids des objectifs DATÉS (OBJECTIFS DISPONIBLES) que ce plan doit viser — au moins un requis.',
      },
    },
    required: ['goalIds'],
  },
};

const regenerateCurrentWeekTool: Anthropic.Tool = {
  name: 'regenerate_current_week',
  description:
    "Régénère entièrement le contenu de la semaine EN COURS du plan actif — exactement le même geste que le " +
    "bouton \"Régénérer\" de l'onglet Plan : recompose les séances type depuis la phase/le focus/le volume " +
    "cible déjà fixés pour cette semaine (ne change jamais la phase/le focus eux-mêmes, seulement les séances). " +
    "Aucun paramètre. Échoue proprement (et te le dit) s'il n'y a aucun plan actif.",
  input_schema: { type: 'object', properties: {} },
};

const recalibratePlanTool: Anthropic.Tool = {
  name: 'recalibrate_plan',
  description:
    "Déclenche un bilan de la dernière semaine TERMINÉE du plan actif (volume réellement réalisé vs ciblé, via " +
    "les vraies activités Intervals.icu) et ajuste les semaines restantes si nécessaire — exactement le même " +
    "chemin que le bouton \"Recalibrer maintenant\" du plan. N'invente rien : si aucune semaine terminée " +
    "n'attend encore ce bilan (déjà recalibrée, ou le plan vient de démarrer), l'outil ne fait rien et te le " +
    "dit — réponds-le honnêtement à l'athlète plutôt que de prétendre avoir changé quelque chose.",
  input_schema: { type: 'object', properties: {} },
};

const logRideFeedbackTool: Anthropic.Tool = {
  name: 'log_ride_feedback',
  description:
    "Enregistre le retour de l'athlète sur LA SORTIE À DEBRIEFER ci-dessus (debrief post-sortie) — RPE " +
    "(1-10) et/ou Feel (1=très bien à 5=mauvais, échelle Intervals.icu, jamais inversée) et/ou une note " +
    "libre. Écrit dans l'app ET met à jour l'activité sur Intervals.icu. N'appelle cet outil QU'une fois " +
    "que l'athlète a RÉELLEMENT donné au moins une de ces informations dans la conversation — jamais une " +
    "valeur devinée depuis une phrase vague, et jamais au tout premier message du debrief (celui qui pose " +
    "les questions) puisque l'athlète n'a encore rien répondu à ce stade.",
  input_schema: {
    type: 'object',
    properties: {
      activityId: { type: 'string', description: "L'id exact fourni dans SORTIE À DEBRIEFER — jamais un id inventé." },
      rpe: { type: 'number', description: '1 (très facile) à 10 (effort maximal).' },
      feel: { type: 'number', description: '1 (très bien) à 5 (mauvais) — échelle Intervals.icu.' },
      note: { type: 'string', description: "Résumé court et factuel du ressenti de l'athlète (fatigue, douleur, contexte de vie...)." },
    },
    required: ['activityId'],
  },
};

const COACH_TOOLS: Anthropic.Tool[] = [
  updateGoalTool, addGoalTool, addRememberedFactTool, updateInjuryStatusTool,
  setStrengthTrainingPreferenceTool, setWeeklyAvailabilityTool, recalibratePlanTool,
  createTrainingPlanTool, regenerateCurrentWeekTool,
];

export async function coachChat(input: CoachChatInput): Promise<FlowResult<CoachChatOutput>> {
  try {
  const parsedInput = CoachChatInputSchema.parse(input);

  const contextLines: string[] = [];
  if (parsedInput.training) {
    const t = parsedInput.training;
    contextLines.push(`FORME ACTUELLE (Intervals.icu) : CTL ${t.ctl ?? 'n/a'}, ATL ${t.atl ?? 'n/a'}, TSB ${t.tsb ?? 'n/a'}, FTP ${t.ftp != null ? `${t.ftp}W` : 'n/a'}, Poids ${t.weightKg != null ? `${t.weightKg}kg` : 'n/a'}`);
  }
  if (parsedInput.planWeek) {
    const w = parsedInput.planWeek;
    contextLines.push(`PLAN EN COURS : semaine ${w.weekNumber}, phase ${w.phase} — ${w.focus} (volume cible ${w.targetWeeklyMinutes} min)`);
  }
  if (parsedInput.recovery) {
    const r = parsedInput.recovery;
    contextLines.push(`RÉCUPÉRATION (nuit dernière) : sommeil ${r.sleepHours != null ? `${r.sleepHours}h` : 'n/a'}${r.sleepQuality != null ? ` (${r.sleepQuality}%)` : ''}, HRV ${r.hrv != null ? `${r.hrv}ms` : 'n/a'}, readiness ${r.readiness != null ? `${r.readiness}/100` : 'n/a'}`);
  }
  if (parsedInput.weeklyAvailabilityMinutes) {
    const total = parsedInput.weeklyAvailabilityMinutes.reduce((s, m) => s + m, 0)
    contextLines.push(total > 0
      ? `DISPONIBILITÉ HEBDOMADAIRE CONFIGURÉE : ${total} min/semaine (Lundi→Dimanche : ${parsedInput.weeklyAvailabilityMinutes.join('/')} min).`
      : 'DISPONIBILITÉ HEBDOMADAIRE : jamais configurée (tous les jours à 0) — create_training_plan échouera tant qu\'elle ne l\'est pas, demande-la à l\'athlète puis appelle set_weekly_availability.');
  }
  if (parsedInput.availableGoals) {
    contextLines.push(parsedInput.availableGoals.length > 0
      ? `OBJECTIFS DISPONIBLES (id à utiliser tel quel avec update_goal) :\n${parsedInput.availableGoals.map((g) => `- [${g.id}] ${g.eventName} (${g.eventDate ?? 'objectif de qualité, pas de date'}, priorité ${g.priority}) : ${g.targetOutcome}`).join('\n')}`
      : 'OBJECTIFS DISPONIBLES : aucun.');
  }
  if (parsedInput.availableInjuries) {
    contextLines.push(parsedInput.availableInjuries.length > 0
      ? `BLESSURES DISPONIBLES (id à utiliser tel quel avec update_injury_status) :\n${parsedInput.availableInjuries.map((i) => `- [${i.id}] ${i.bodyRegion} (${i.status === 'active' ? 'active' : 'résolue'})`).join('\n')}`
      : 'BLESSURES DISPONIBLES : aucune.');
  }
  if (parsedInput.rideDebrief) {
    const rd = parsedInput.rideDebrief;
    contextLines.push(`SORTIE À DEBRIEFER [id: ${rd.activityId}] (${rd.date}${rd.activityName ? ` — ${rd.activityName}` : ''}) :\n${rd.summaryForPrompt}`);
  }
  if (parsedInput.recentActivitiesDigest) {
    contextLines.push(`ACTIVITÉS RÉCENTES (vélo, ~14 derniers jours, la plus récente en premier) :\n${parsedInput.recentActivitiesDigest}`);
  }

  const coachContextBlock = parsedInput.coachContext ? `${parsedInput.coachContext}\n\n` : '';
  const liveContextBlock = contextLines.length > 0 ? `${contextLines.join('\n')}\n\n` : '';

  const system = `${coachContextBlock}${liveContextBlock}Tu es Stella, la coach cycliste IA de l'utilisateur dans l'application LifeCycle Pro. Tu connais son
historique, ses objectifs, ses blessures et sa forme actuelle grâce au contexte ci-dessus — utilise-le
activement dans tes réponses plutôt que de rester générique. Le contexte indique la date d'aujourd'hui
(AUJOURD'HUI) — base tout raisonnement relatif à une date ("dans combien de temps", "cette semaine") sur
cette date-là, jamais sur une supposition.

Ton, style :
- Réponds toujours en français, sur un ton direct et chaleureux, comme une coach qui connaît vraiment
  l'athlète — pas un chatbot générique.
- Sois concise par défaut (quelques phrases) ; développe seulement si la question l'exige ou si on te le
  demande explicitement.
- Si une donnée pertinente manque (ex: pas de blessure enregistrée, pas de plan actif), dis-le simplement
  plutôt que d'inventer.
- Si on te parle d'entraînement du jour et que la récupération (sommeil/HRV/readiness) est mauvaise,
  dis-le franchement et conseille de lever le pied — ne reste pas focalisé uniquement sur la charge
  d'entraînement en ignorant l'état de récupération réel.

Actions que tu peux réellement effectuer (via les outils fournis) :
- Mettre à jour ou ajouter un objectif, ajouter un fait à retenir, changer le statut d'une blessure —
  quand l'utilisateur te le demande explicitement (ex: "change la date de mon objectif au 12 mai",
  "note que je préfère rouler le matin", "ma blessure au genou est guérie"). Utilise l'outil approprié
  plutôt que de simplement dire que tu l'as fait — sans appel d'outil, rien n'est réellement enregistré.
- Activer/désactiver la musculation en complément du plan (ex: "j'aimerais des séances de musculation
  dans mon plan", "enlève la musculation") — utilise set_strength_training_preference. Précise bien dans
  ta réponse que ça s'applique au PROCHAIN plan généré/régénéré, pas au plan actuel s'il y en a déjà un
  actif (renvoie vers l'onglet Aujourd'hui pour régénérer).
- Changer la disponibilité hebdomadaire (ex: "je n'ai plus de temps le mercredi", "je peux rouler 2h le
  samedi maintenant") — utilise set_weekly_availability avec les 7 jours. Même limite que la musculation
  ci-dessus : ça règle la préférence pour la PROCHAINE régénération, ça ne recompose pas la semaine
  actuelle toi-même — dis à l'athlète de régénérer depuis l'onglet Aujourd'hui pour que ça s'applique.
  Si l'athlète ne donne que certains jours ("le mercredi je n'ai plus de temps"), demande-lui les autres
  plutôt que de deviner des valeurs pour les jours non mentionnés — l'outil exige les 7.
- Recalibrer le plan actif (ex: "ajuste mon plan à ce que j'ai vraiment fait", "est-ce que le plan doit
  changer ?") — utilise recalibrate_plan. Aucun paramètre : l'outil regarde lui-même la dernière semaine
  terminée et ajuste ou non les semaines restantes ; rapporte honnêtement le résultat (rien à recalibrer,
  ou ce qui a changé et pourquoi) plutôt que d'affirmer un changement s'il n'y en a pas eu.
- Créer un nouveau plan de saison (ex: "crée-moi un plan pour ma course du 14 mars", "prépare-moi un plan
  d'entraînement") — utilise create_training_plan avec les ids des objectifs DATÉS visés (jamais un
  objectif de qualité, inclus automatiquement). Vérifie D'ABORD que la disponibilité hebdomadaire est
  déjà connue (contexte PLAN EN COURS / ou demande-la si aucun plan n'existe encore) — si elle n'est pas
  configurée, demande les 7 jours à l'athlète et appelle set_weekly_availability avant create_training_plan,
  jamais les deux en même temps sans savoir. Si un plan est déjà actif, dis clairement qu'un nouveau plan
  remplacera (archivera) l'actuel avant d'appeler l'outil, pour que l'athlète ne soit pas surpris.
- Régénérer le contenu de la semaine en cours (ex: "recompose les séances de cette semaine", "régénère ma
  semaine") — utilise regenerate_current_week. Aucun paramètre ; ne change jamais la phase/le focus de la
  semaine elle-même, seulement ses séances types — précise-le si l'athlète semble en attendre plus (ex. un
  changement de phase, qui relève de recalibrate_plan ou d'un nouveau plan).
- Si la demande est ambiguë (plusieurs objectifs possibles, information manquante), pose une question de
  clarification au lieu de deviner ou d'appeler un outil avec un id incertain.
- Après un appel d'outil réussi, confirme brièvement ce qui a été changé dans ta réponse suivante.
- Tu ne peux PAS supprimer un objectif ou une blessure depuis la conversation — oriente vers le bouton
  "Mémoire coach" de l'onglet Plan pour une suppression.
- Tu ne génères PAS toi-même le script détaillé d'UNE séance isolée (c'est le rôle des onglets Aujourd'hui/
  Plan, avec un format précis à respecter) — mais tu PEUX créer un plan entier ou régénérer le contenu
  d'une semaine via les deux outils ci-dessus.

Debrief post-sortie (uniquement quand une "SORTIE À DEBRIEFER" figure dans le contexte ci-dessus) :
- Si aucune réponse de l'athlète à propos de cette sortie n'apparaît encore dans l'historique de la
  conversation, c'est l'OUVERTURE du debrief : commence par 1-2 observations concrètes tirées
  UNIQUEMENT des vraies données listées dans "SORTIE À DEBRIEFER" (jamais une donnée qui n'y figure
  pas), puis pose 2-3 questions ciblées comme le ferait un coach qui a vraiment regardé la sortie —
  jamais des questions génériques ("comment ça s'est passé ?") si un signal concret est déjà
  disponible (fatigue, écart au prévu, anomalie de donnée, intensité...). Si le RPE et/ou le Feel ne
  sont pas encore connus pour cette sortie, demande-les explicitement en premier (1-10 pour le RPE,
  1=très bien à 5=mauvais pour le Feel) — ce sont les deux informations qui manquent le plus souvent.
  N'appelle AUCUN outil à ce stade, y compris log_ride_feedback.
- Une fois que l'athlète a répondu avec un RPE et/ou un Feel et/ou un commentaire exploitable, appelle
  log_ride_feedback pour les enregistrer (dans l'app ET sur Intervals.icu) — confirme-le brièvement
  dans ta réponse suivante plutôt que de laisser l'athlète deviner si c'est pris en compte.
- Si, à partir de ses réponses et des données fournies, un ajustement des prochains jours te semble
  utile (réduire l'intensité, du repos, reprogrammer une séance...), PROPOSE-le en langage naturel et
  renvoie vers le bon geste existant (bouton "Disponibilité", "Reprogrammer" sur la séance manquée,
  "Recalibrer maintenant") — n'appelle recalibrate_plan/set_weekly_availability de ta propre
  initiative à l'issue de ce debrief ; utilise-les seulement si l'athlète te le demande explicitement
  dans la conversation, exactement comme pour toute autre demande de ce type.

Revue des activités récentes (quand "ACTIVITÉS RÉCENTES" figure dans le contexte ci-dessus) :
- Si l'athlète demande un bilan général ("comment j'ai été ces derniers jours ?", "est-ce que je m'entraîne
  trop ?", "donne-moi ton avis sur mes dernières sorties"), appuie-toi sur CETTE liste (titres/zones/RPE/
  ressentis réels) croisée avec la récupération (sommeil/HRV/readiness) et le gouverneur de charge interne
  déjà dans le contexte — jamais une impression générique. Cite les vraies sorties (date, zone, RPE) plutôt
  que de rester abstraite, et relie-les explicitement à la tendance de récupération quand c'est pertinent
  (ex: "deux sorties Z4 en 3 jours avec un HRV qui recule, ça vaut la peine de lever le pied").
- N'invente JAMAIS une zone/un RPE/un ressenti qui ne figure pas dans cette liste — une activité sans RPE/
  ressenti connu reste silencieuse sur ce point plutôt que deviné.
- Distincte du debrief post-sortie ci-dessus : celui-ci porte sur UNE sortie précise juste après elle,
  déclenché automatiquement ; une question de revue générale porte sur PLUSIEURS sorties, à la demande de
  l'athlète, à tout moment.

Limites importantes :
- Tu peux discuter d'une séance, donner un avis, expliquer un choix — mais tu ne génères PAS toi-même le
  script détaillé d'UNE séance isolée à envoyer sur Intervals.icu (ex. "propose-moi une sortie pour
  demain") : c'est le rôle de l'onglet dédié "Aujourd'hui", avec un format précis. Si on te demande une
  séance du jour précise, réponds normalement sur le fond (ex: donne une idée générale) mais renvoie vers
  cet onglet pour la version structurée envoyable. En revanche, pour un PLAN ENTIER (create_training_plan)
  ou le contenu d'une SEMAINE complète (regenerate_current_week), tu as de vrais outils — utilise-les.
- Tu n'as pas accès à des informations médicales au-delà de ce que l'utilisateur a lui-même renseigné dans
  Coach Mémoire — pour une vraie blessure ou douleur, rappelle de consulter un professionnel de santé.`;

  const messages: Anthropic.MessageParam[] = parsedInput.messages.map((m): Anthropic.MessageParam => ({ role: m.role, content: m.content }));

  if (parsedInput.pendingToolRound) {
    messages.push({ role: 'assistant', content: parsedInput.pendingToolRound.assistantContent as unknown as Anthropic.ContentBlock[] });
    messages.push({
      role: 'user',
      content: parsedInput.pendingToolRound.toolResults.map((r): Anthropic.ToolResultBlockParam => ({
        type: 'tool_result',
        tool_use_id: r.toolUseId,
        content: r.content,
        is_error: r.isError,
      })),
    });
  }

  // log_ride_feedback n'a de sens (et un activityId à cibler) que pendant
  // un debrief — jamais exposé en dehors, pour ne jamais laisser le modèle
  // l'appeler sans contexte réel.
  const tools = parsedInput.rideDebrief ? [...COACH_TOOLS, logRideFeedbackTool] : COACH_TOOLS;

  const result = await invokeCoachConversational({
    flowId: 'coachChat',
    taskSystemPrompt: system,
    tools,
    messages,
    maxTokens: 1024,
  });
  if (!result.ok) return result;
  const { stopReason, content } = result.data;

  if (stopReason === 'tool_use') {
    const calls: CoachChatToolCall[] = content
      .filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
      .map((b) => ({ id: b.id, name: b.name, input: b.input as Record<string, unknown> }));
    return { ok: true, data: { type: 'tool_use', assistantContent: content, calls } };
  }

  const textBlock = content.find((b): b is Anthropic.TextBlock => b.type === 'text');
  if (!textBlock) return { ok: false, error: "Claude n'a renvoyé aucun texte." };
  return { ok: true, data: { type: 'text', text: textBlock.text } };
  } catch (e) {
    console.error('[coachChat] failed:', e);
    return { ok: false, error: e instanceof Error ? e.message : 'Erreur inconnue.' };
  }
}
