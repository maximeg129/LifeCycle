// ── Pure logic for the mid/long-term periodized training plan ──────────
//
// Design choice: the AI is asked for the *content* of each week (phase,
// focus, target weekly volume) but never for calendar dates — date
// arithmetic is exactly the kind of thing LLMs get subtly wrong, and it's
// fully deterministic anyway. buildPlanWeekSkeleton() computes the real
// Monday-aligned week boundaries; mergePlanWeeks() zips the AI's per-week
// content onto that skeleton by index. Same separation of concerns as
// daily-workout-types.ts (AI content vs. deterministic mechanics).

import { addDays, differenceInCalendarDays, format } from 'date-fns'
import { mondayOf } from './load-types'
import type { PlanWeekSession } from '@/ai/flows/plan-week-sessions-flow'
import type { StrengthExercise } from '@/ai/flows/strength-exercise-schema'
import type { StrengthSessionValidationSummary } from '@/domain/cycling/validation/strengthSessionValidator'
import type { RollingWindowAdjustmentEntry } from '@/ai/flows/rolling-window-adjustment-flow'
import { resolvedGoalKind, goalAnchorDate, GOAL_KIND_LABELS, type CoachGoal, type GoalKind, type QualityFocus } from './coach-memory-types'

export type PlanPhase = 'base' | 'build' | 'peak' | 'taper' | 'recovery'

/**
 * Libellé/couleur par phase — extraits de training-plan-tab.tsx (chantier
 * "vue calendrier v2", retour utilisateur : les semaines pas encore
 * générées par l'IA (sampleSessions lazy, voir plus bas) doivent quand même
 * afficher quelque chose de significatif dans la grille du plan entier
 * (plan-overview-grid.tsx), "comme c'était précédemment" avant la vue
 * calendrier — d'où le besoin de partager ces deux tables entre le badge de
 * repli de la grille et les usages déjà en place dans l'onglet Plan
 * (badge de la semaine sélectionnée, journal des recalibrations).
 */
export const PHASE_LABELS: Record<PlanPhase, string> = {
  base: 'Base',
  build: 'Développement',
  peak: 'Pic',
  taper: 'Affûtage',
  recovery: 'Récupération',
}

export const PHASE_BADGE_CLASS: Record<PlanPhase, string> = {
  base: 'bg-blue-500/10 text-blue-500',
  build: 'bg-orange-500/10 text-orange-500',
  peak: 'bg-red-500/10 text-red-500',
  taper: 'bg-purple-500/10 text-purple-500',
  recovery: 'bg-green-500/10 text-green-500',
}

/**
 * Une séance type, avec son verdict de validation musculation (S05) attaché
 * — calculé côté client après réception de la réponse du flow (voir
 * strength-session-plan-types.ts), jamais par le modèle lui-même. Absent
 * pour une séance "cycling", ou une séance mise en cache avant
 * l'introduction de ce champ (retour utilisateur : grille de validation
 * musculation, "une séance qui ne les respecte pas ne doit jamais être
 * proposée comme séance complète").
 */
export type PlanWeekSessionWithValidation = PlanWeekSession & {
  strengthValidation?: StrengthSessionValidationSummary
  /**
   * yyyy-MM-dd — retour utilisateur : "le plan d'entrainement ne devrais t
   * il pas etre figé avec les seances par jour ?". Assigné une seule fois à
   * la génération (assignSessionDates ci-dessous, JAMAIS par l'IA — même
   * principe que buildPlanWeekSkeleton pour les semaines : l'arithmétique de
   * dates est déterministe côté client), puis modifiable par l'athlète
   * (moveSessionDate dans use-training-plan.ts). Absent sur une semaine mise
   * en cache avant l'introduction de ce champ — le Plan retombe alors sur
   * l'ancien sélecteur de date libre par séance.
   */
  date?: string
  /**
   * Retour utilisateur : "tu dois clairement noter les jours de courses/
   * camp" — posé DÉTERMINISTIQUEMENT (jamais par l'IA, voir
   * goalDaysWithinWeek()/buildGoalDayFallbackSession() ci-dessous) sur la
   * séance qui représente le jour J d'un objectif daté, pour qu'elle reste
   * toujours identifiable dans l'UI même si le modèle n'a pas produit de
   * contenu enrichi pour ce jour.
   */
  isGoalDay?: boolean
  /** Nom de l'objectif représenté — présent seulement quand isGoalDay est vrai. */
  goalEventName?: string
  /**
   * Retour utilisateur : "develop le day by day camp... pour en tirer le
   * meilleur" — position de CETTE occurrence dans un camp multi-jours
   * (1-based). Absent pour une course/cyclosportive (un seul jour), pour
   * un camp d'un seul jour, ou pour toute séance qui n'est pas isGoalDay.
   */
  campDayIndex?: number
  /** Nombre total de jours du camp — présent ssi campDayIndex l'est. */
  campDayCount?: number
}

const MIN_WEEKLY_MINUTES = 60
const MAX_WEEKLY_MINUTES = 1500 // 25h/week

const MIN_PLAN_WEEKS = 2
const MAX_PLAN_WEEKS = 24 // ~6 months — beyond that, regenerating closer to the event is more accurate than a single long-range call.

/** Sanitizes the user-entered weekly-availability input (in minutes). */
export function clampWeeklyMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return MIN_WEEKLY_MINUTES
  const rounded = Math.round(minutes)
  return Math.min(MAX_WEEKLY_MINUTES, Math.max(MIN_WEEKLY_MINUTES, rounded))
}

/** Whole weeks between today and the event date (may be 0 or negative for a past/too-close event). */
export function weeksUntilEvent(todayIso: string, eventDateIso: string): number {
  const today = new Date(`${todayIso}T00:00:00`)
  const event = new Date(`${eventDateIso}T00:00:00`)
  const diffDays = Math.round((event.getTime() - today.getTime()) / 86400000)
  return Math.floor(diffDays / 7)
}

/** Clamps a raw week count to the range a single plan generation can sensibly cover. */
export function clampPlanWeeks(weeks: number): number {
  if (!Number.isFinite(weeks)) return MIN_PLAN_WEEKS
  return Math.min(MAX_PLAN_WEEKS, Math.max(MIN_PLAN_WEEKS, Math.round(weeks)))
}

/**
 * Nom de repli DÉTERMINISTE pour un plan — bug réel : `trainingPlanGeneration`
 * omettait parfois `planName` (string requis, top-level) même avec gabarit
 * JSON explicite et après le retry-once de generateJson (voir CLAUDE.md "Fix
 * réel : plan généré sans nom"). `planName` n'a aucun sens "null légitime"
 * (contrairement à `notes`/`targetStrengthMinutes`) — mais c'est un simple
 * libellé dérivable SANS inventer de donnée (contrairement à un chiffre),
 * donc jeter toute la génération (coûteuse, plusieurs semaines) pour ce seul
 * champ cosmétique serait disproportionné. Dérivé du nom de l'objectif
 * principal déjà choisi par l'athlète — jamais une donnée nouvelle.
 */
export function defaultPlanName(primaryGoalEventName: string): string {
  return `Préparation ${primaryGoalEventName}`
}

/**
 * Repli DÉTERMINISTE pour la "why" d'une semaine — retour utilisateur :
 * "le plan devrait donner un overview... des semaines planifiées avec les
 * whys." Le prompt (trainingPlanGeneration/trainingPlanRecalibration)
 * demande désormais toujours un court "pourquoi" dans `notes`, mais une
 * instruction de prompt seule reste une préférence que le modèle peut
 * ignorer (même discipline que `defaultPlanName`/`flagFtpTestWeek`) —
 * jamais une absence de `notes` affichée comme une case vide dans la
 * grille. Générique mais honnête (phase + volume réels), jamais une
 * donnée inventée.
 */
export function defaultWeekRationale(phase: PlanPhase, targetWeeklyMinutes: number): string {
  const hours = Math.round((targetWeeklyMinutes / 60) * 10) / 10
  return `Semaine ${PHASE_LABELS[phase].toLowerCase()} — volume visé : ${hours}h.`
}

export interface PlanWeekSkeleton {
  weekNumber: number
  startDate: string
  endDate: string
}

/** Deterministic Monday-aligned week boundaries for a plan starting on (the Monday of) startDateIso. */
export function buildPlanWeekSkeleton(startDateIso: string, numWeeks: number): PlanWeekSkeleton[] {
  const start = new Date(`${mondayOf(startDateIso)}T00:00:00`)
  const weeks: PlanWeekSkeleton[] = []
  for (let i = 0; i < numWeeks; i++) {
    const weekStart = addDays(start, i * 7)
    const weekEnd = addDays(weekStart, 6)
    weeks.push({
      weekNumber: i + 1,
      startDate: format(weekStart, 'yyyy-MM-dd'),
      endDate: format(weekEnd, 'yyyy-MM-dd'),
    })
  }
  return weeks
}

export interface PlanWeekContent {
  phase: PlanPhase
  focus: string
  targetWeeklyMinutes: number
  // `| null` : le schéma de sortie du flow (training-plan-generation-flow.ts)
  // accepte désormais `null` en plus d'absent — le modèle répond parfois
  // explicitement null plutôt que d'omettre la clé (même bug déjà corrigé
  // pour restSeconds/repsMin/repsMax ailleurs). mergePlanWeeks() traite déjà
  // les deux de façon identique (`if (c?.notes)`).
  notes?: string | null
  /**
   * Volume hebdo de musculation (minutes), séparé du volume vélo — retour
   * utilisateur : "inclus des seance de musculation dans le plan
   * d'entrainement", décision (question de clarification) : volume
   * additionnel, jamais grignoté sur targetWeeklyMinutes (dont la logique
   * budget kJ/TSS suppose un entraînement 100% vélo). Absent quand la
   * musculation n'a pas été demandée pour ce plan — jamais 0 par défaut
   * (0 voudrait dire "demandée mais nulle cette semaine", pas "non
   * demandée").
   */
  // `| null` — même raison que `notes` ci-dessus.
  targetStrengthMinutes?: number | null
  /**
   * The coach's example sessions for this week — generated lazily (on
   * first expand, see useTrainingPlan.generateWeekSessions) and cached
   * here so re-opening the week doesn't re-call the AI. Absent until
   * generated; never regenerated automatically once present.
   */
  sampleSessions?: PlanWeekSessionWithValidation[]
  /**
   * Posé déterministiquement par flagFtpTestWeek() après la génération —
   * JAMAIS un champ que le modèle renseigne lui-même (absent du schéma de
   * sortie de trainingPlanGeneration). Voir flagFtpTestWeek pour le
   * raisonnement complet (revue externe §1.8).
   */
  recommendedFtpTest?: boolean
}

export interface PlanWeek extends PlanWeekSkeleton, PlanWeekContent {}

/**
 * Zips the AI-generated per-week content onto the deterministic date
 * skeleton, by index. The skeleton's length is authoritative — if the
 * model returned a different number of weeks than asked, extra content is
 * dropped and any missing week falls back to a safe default rather than
 * crashing the UI.
 */
export function mergePlanWeeks(skeleton: PlanWeekSkeleton[], content: PlanWeekContent[]): PlanWeek[] {
  return skeleton.map((week, i) => {
    const c = content[i]
    const merged: PlanWeek = {
      ...week,
      phase: c?.phase ?? 'base',
      focus: c?.focus ?? '',
      targetWeeklyMinutes: c?.targetWeeklyMinutes ?? 0,
    }
    // Omit the key entirely rather than `notes: undefined` — most weeks have
    // no note (the AI is told to add one "only when something needs
    // flagging"), and Firestore's setDoc/updateDoc throws on an explicit
    // `undefined` field value anywhere in the payload, including nested
    // inside an array element. An explicit `notes: c?.notes` here used to
    // make the whole plan write (and any later week-sessions write, once it
    // spreads this object back) fail for any plan where at least one week
    // came back without a note — which is the common case, not the edge case.
    if (c?.notes) merged.notes = c.notes
    if (c?.targetStrengthMinutes != null) merged.targetStrengthMinutes = c.targetStrengthMinutes
    return merged
  })
}

/** The week containing todayIso, or null if today falls before the plan starts or after it ends. */
export function currentPlanWeek(weeks: PlanWeek[], todayIso: string): PlanWeek | null {
  return weeks.find((w) => todayIso >= w.startDate && todayIso <= w.endDate) ?? null
}

/**
 * Retour utilisateur : "un petit toggle pour faire la proposition du jour
 * si l'athlète ne veut pas ou ne peut pas faire de vélo, mais pour aller
 * à la gym" — trouve la première séance "strength" de la semaine du plan
 * en cours, quel que soit le jour auquel elle est datée (pas forcément
 * aujourd'hui). Utilisée par daily-workout-tab.tsx quand l'athlète bascule
 * le toggle "Salle" : jamais une génération IA ad-hoc, toujours le contenu
 * déjà produit par planWeekSessions — même principe que le reste du "plan
 * figé par jour". La faire un autre jour que celui initialement assigné
 * reste correctement comptabilisée : matchSessionCompletion rapproche déjà
 * une séance strength par (weekNumber, sessionIndex), jamais par date.
 */
export function findWeekStrengthSession(week: PlanWeek | null): { session: PlanWeekSessionWithValidation; index: number; weekNumber: number } | null {
  if (!week?.sampleSessions) return null
  const index = week.sampleSessions.findIndex((s) => s.sessionKind === 'strength')
  if (index < 0) return null
  return { session: week.sampleSessions[index], index, weekNumber: week.weekNumber }
}

// ── Ajouter un exercice/une série AVANT de démarrer la séance ───────────
//
// Retour utilisateur : "il faudrait pouvoir rajouter des exercices, et des
// tour pour chaque exercice dans la musculation". Deux gestes distincts,
// décidés par AskUserQuestion : possible AVANT de démarrer (ici — édite la
// séance déjà persistée dans week.sampleSessions) ET pendant le suivi en
// direct (voir live-strength-session-view.tsx, qui édite un état local
// jamais réécrit dans le plan lui-même — les deux mécanismes sont
// volontairement indépendants). Explicitement PAS construit dans le
// formulaire de saisie rétroactive (LogStrengthSessionDialog), hors scope
// de cette demande.

/**
 * Ajoute un exercice (saisi manuellement par l'athlète) à UNE séance
 * strength déjà présente dans week.sampleSessions. Même patron
 * map-over-weeks que moveSessionDate/adjustSessionForLocation
 * (use-training-plan.ts) — jamais une deuxième structure de mutation pour
 * éditer une séance du plan.
 */
export function withExerciseAdded(
  weeks: PlanWeek[],
  weekNumber: number,
  sessionIndex: number,
  exercise: StrengthExercise
): PlanWeek[] {
  return weeks.map((w) => {
    if (w.weekNumber !== weekNumber || !w.sampleSessions) return w
    return {
      ...w,
      sampleSessions: w.sampleSessions.map((s, i) =>
        i === sessionIndex ? { ...s, strengthExercises: [...(s.strengthExercises ?? []), exercise] } : s
      ),
    }
  })
}

/**
 * Ajuste le nombre de séries prévues (`sets`) d'UN exercice déjà présent —
 * jamais sous 1 série (clamp). Retirer complètement un exercice reste un
 * geste distinct, non construit ici (pas demandé — l'athlète veut ajouter,
 * pas retirer).
 */
export function withExerciseSetsAdjusted(
  weeks: PlanWeek[],
  weekNumber: number,
  sessionIndex: number,
  exerciseIndex: number,
  delta: number
): PlanWeek[] {
  return weeks.map((w) => {
    if (w.weekNumber !== weekNumber || !w.sampleSessions) return w
    return {
      ...w,
      sampleSessions: w.sampleSessions.map((s, i) => {
        if (i !== sessionIndex || !s.strengthExercises) return s
        return {
          ...s,
          strengthExercises: s.strengthExercises.map((ex, j) =>
            j === exerciseIndex ? { ...ex, sets: Math.max(1, ex.sets + delta) } : ex
          ),
        }
      }),
    }
  })
}

// ── Séances figées par jour — retour utilisateur ────────────────────────
//
// "le plan d'entrainement ne devrais t il pas etre figé avec les seances
// par jour?" Avant ce chantier, une semaine type n'avait que son volume
// hebdomadaire — chaque séance n'obtenait une date qu'au moment de l'envoi
// vers Intervals.icu (sélecteur libre, jamais persisté). Distribution
// purement mécanique — jamais confiée à l'IA (même raisonnement que
// buildPlanWeekSkeleton pour les dates de semaine : de l'arithmétique de
// dates déterministe, pas un jugement à faire) — étalée sur les 7 jours de
// la semaine ; l'athlète peut ensuite déplacer n'importe quelle séance vers
// un autre jour (moveSessionDate).

/** Un décalage (0=lundi..6=dimanche) par séance, réparti aussi régulièrement que possible sur la semaine — ex. 3 séances → mardi/jeudi/samedi, jamais deux jours d'affilée quand le compte le permet. */
export function distributeWeekdayOffsets(sessionCount: number): number[] {
  const offsets: number[] = []
  for (let i = 0; i < sessionCount; i++) {
    const raw = ((i + 0.5) * 7) / sessionCount
    offsets.push(Math.min(6, Math.floor(raw)))
  }
  return offsets
}

/**
 * Même répartition que distributeWeekdayOffsets, mais seulement sur les
 * jours listés — jamais un jour RÉSERVÉ (voir goalDaysWithinWeek, utilisé
 * pour ne jamais placer une séance normale sur le jour J d'un objectif
 * daté). Jamais 0 jour disponible : si tous les jours de la semaine sont
 * réservés (cas dégénéré, ne devrait jamais arriver pour un simple jour de
 * course), retombe sur distributeWeekdayOffsets complet plutôt que de
 * refuser un placement — cette app ne bloque jamais une séance.
 */
function distributeOverAvailableDays(sessionCount: number, availableDayIndices: number[]): number[] {
  if (availableDayIndices.length === 0) return distributeWeekdayOffsets(sessionCount)
  const n = availableDayIndices.length
  return Array.from({ length: sessionCount }, (_, i) => {
    const raw = ((i + 0.5) * n) / sessionCount
    return availableDayIndices[Math.min(n - 1, Math.floor(raw))]
  })
}

/**
 * Attache une date (yyyy-MM-dd) à chaque séance type d'une semaine, via
 * distributeWeekdayOffsets — appelé une seule fois à la génération
 * (use-training-plan.ts, generateWeekSessions), jamais retouché
 * automatiquement ensuite. `reservedDates` (vide par défaut, rétrocompatible)
 * exclut les jours déjà occupés par un objectif daté (voir
 * goalDaysWithinWeek) — jamais une séance normale placée par-dessus.
 */
export function assignSessionDates(
  week: PlanWeekSkeleton,
  sessions: PlanWeekSessionWithValidation[],
  reservedDates: Set<string> = new Set()
): PlanWeekSessionWithValidation[] {
  const weekStart = new Date(`${week.startDate}T00:00:00`)
  const availableDayIndices = [0, 1, 2, 3, 4, 5, 6].filter(
    (d) => !reservedDates.has(format(addDays(weekStart, d), 'yyyy-MM-dd'))
  )
  const offsets = distributeOverAvailableDays(sessions.length, availableDayIndices)
  return sessions.map((s, i) => ({ ...s, date: format(addDays(weekStart, offsets[i]), 'yyyy-MM-dd') }))
}

// ── Disponibilité hebdomadaire par jour — chantier Frive/Join ────────────
//
// Retour utilisateur, capture d'écran Join à l'appui : "définir la
// disponibilité sur la semaine me paraît intéressant." Avant ce chantier,
// un seul champ "volume hebdo total" existait (training-plan-tab.tsx) et
// distributeWeekdayOffsets étalait mécaniquement les séances sur les 7
// jours sans savoir lesquels l'athlète peut réellement utiliser.
// weekdayAvailabilityMinutes (settings/trainingPreferences,
// use-training-preferences.ts) porte désormais 7 curseurs Lundi→Dimanche ;
// assignSessionDatesByAvailability() ci-dessous distribue les séances en
// fonction de cette disponibilité réelle plutôt qu'un étalement uniforme.

/** Minutes disponibles par jour, Lundi→Dimanche (même ordre que buildPlanWeekSkeleton, aligné sur lundi). */
export type WeekdayAvailabilityMinutes = [number, number, number, number, number, number, number]

/**
 * Variante de assignSessionDates() qui tient compte du temps réellement
 * disponible chaque jour plutôt que d'étaler mécaniquement les séances.
 * Heuristique de bin-packing "plus grosse séance d'abord" : les séances
 * les plus longues sont placées en premier, chacune sur le jour qui a
 * encore le plus de capacité restante (départage par index de jour —
 * Lundi d'abord — pour un résultat déterministe). Ne refuse jamais un
 * placement si la capacité est dépassée : cette app ne bloque jamais une
 * séance, elle équilibre juste au mieux avec ce qui est disponible.
 * Sans disponibilité renseignée (tous les jours à 0 — l'athlète n'a pas
 * encore touché les curseurs), le résultat converge naturellement vers un
 * simple round-robin Lundi→Dimanche — pas un cas particulier à gérer.
 */
export function assignSessionDatesByAvailability(
  week: PlanWeekSkeleton,
  sessions: PlanWeekSessionWithValidation[],
  weekdayAvailability: WeekdayAvailabilityMinutes,
  /** Mêmes jours réservés qu'assignSessionDates ci-dessus (voir goalDaysWithinWeek) — vide par défaut, rétrocompatible. */
  reservedDates: Set<string> = new Set()
): PlanWeekSessionWithValidation[] {
  const remaining = [...weekdayAvailability]
  const weekStart = new Date(`${week.startDate}T00:00:00`)
  const reservedOffsets = new Set(
    [0, 1, 2, 3, 4, 5, 6].filter((d) => reservedDates.has(format(addDays(weekStart, d), 'yyyy-MM-dd')))
  )
  // Jamais 0 jour disponible — si tous les jours de la semaine sont
  // réservés (dégénéré), ignore la réservation plutôt que de refuser un
  // placement.
  const ignoreReservation = reservedOffsets.size >= 7

  // Plus grosse séance d'abord — heuristique de bin-packing classique,
  // meilleure répartition globale que l'ordre d'arrivée.
  const order = sessions.map((_, i) => i).sort((a, b) => sessions[b].durationMinutes - sessions[a].durationMinutes)

  const dayIndexBySessionIndex = new Map<number, number>()
  for (const sessionIndex of order) {
    let bestDay = -1
    for (let day = 0; day < 7; day++) {
      if (!ignoreReservation && reservedOffsets.has(day)) continue
      if (bestDay === -1 || remaining[day] > remaining[bestDay]) bestDay = day
    }
    const chosenDay = bestDay === -1 ? 0 : bestDay
    dayIndexBySessionIndex.set(sessionIndex, chosenDay)
    remaining[chosenDay] -= sessions[sessionIndex].durationMinutes
  }

  return sessions.map((s, i) => ({
    ...s,
    date: format(addDays(weekStart, dayIndexBySessionIndex.get(i)!), 'yyyy-MM-dd'),
  }))
}

/** Garde une date choisie par l'athlète (moveSessionDate) à l'intérieur des bornes de la semaine — une séance de la semaine 3 ne doit jamais glisser dans la semaine 2 ou 4. */
export function clampDateToWeek(dateIso: string, week: PlanWeekSkeleton): string {
  if (dateIso < week.startDate) return week.startDate
  if (dateIso > week.endDate) return week.endDate
  return dateIso
}

/**
 * Retour utilisateur, sur une séance manquée : "il faudrait sûrement
 * pouvoir donner la possibilité de... remettre [la séance] quelque part
 * dans la semaine" — première date de la semaine, à partir de fromDateIso
 * (inclus), qui n'est pas déjà prise par une AUTRE séance de la même
 * semaine (sessions[].date, la séance qu'on déplace elle-même exclue via
 * excludeIndex). Pure arithmétique de dates — jamais confiée à l'IA, même
 * principe que distributeWeekdayOffsets/assignSessionDates. Null si la
 * semaine est déjà pleine à partir de cette date (chaque jour restant a
 * déjà sa propre séance) — l'athlète choisit alors manuellement via le
 * sélecteur de date existant, jamais un repli inventé (ex. pousser dans la
 * semaine suivante, qui violerait clampDateToWeek).
 */
export function nextAvailableWeekDate(
  week: PlanWeekSkeleton,
  sessions: PlanWeekSessionWithValidation[],
  excludeIndex: number,
  fromDateIso: string
): string | null {
  const used = new Set(
    sessions.filter((_, i) => i !== excludeIndex).map((s) => s.date).filter((d): d is string => !!d)
  )
  const clampedStart = fromDateIso < week.startDate ? week.startDate : fromDateIso
  if (clampedStart > week.endDate) return null
  let cursor = new Date(`${clampedStart}T00:00:00`)
  const end = new Date(`${week.endDate}T00:00:00`)
  while (cursor <= end) {
    const iso = format(cursor, 'yyyy-MM-dd')
    if (!used.has(iso)) return iso
    cursor = addDays(cursor, 1)
  }
  return null
}

// ── Auto-reprogrammation des séances manquées — audit Join Cycling ───────
//
// Retour utilisateur : "auto-ajustement en cas de séance ratée" — inspiré
// de Join ("if you miss a workout... Join will automatically adjust its
// schedule to compensate"). "Reprogrammer" (nextAvailableWeekDate ci-dessus)
// existait déjà comme geste MANUEL sur une séance déjà marquée 'missed' ;
// planAutoRescheduleMoves() calcule le même déplacement mais pour TOUTES
// les séances manquées de la semaine en cours, appelé automatiquement à
// l'ouverture de l'onglet Plan (voir use-training-plan.ts) — même patron
// "automatique mais documenté" que la recalibration hebdomadaire (toast
// explicatif, jamais silencieux comme le sync Intervals.icu).

export interface AutoRescheduleMove {
  sessionIndex: number
  title: string
  fromDate: string
  toDate: string
}

/**
 * Calcule, pour chaque séance de `sessions` dont le statut (déjà résolu par
 * matchSessionCompletion, un par index — même ordre que `sessions`) est
 * 'missed', son nouveau jour via nextAvailableWeekDate (jamais avant
 * demain, jamais hors de la semaine). Traite les séances dans l'ordre pour
 * qu'un déplacement déjà décidé dans cette même passe compte comme
 * "occupé" pour la suivante — sans ça, deux séances manquées la même
 * semaine pourraient se voir proposer le même jour. Une séance sans
 * créneau libre reste 'missed' (aucun repli inventé, comme le bouton
 * manuel) — pas de move produit pour elle.
 */
export function planAutoRescheduleMoves(
  week: PlanWeekSkeleton,
  sessions: PlanWeekSessionWithValidation[],
  completionStatuses: SessionCompletionStatus[],
  todayIso: string
): AutoRescheduleMove[] {
  const moves: AutoRescheduleMove[] = []
  const working = sessions.map((s) => ({ ...s }))
  const tomorrow = format(addDays(new Date(`${todayIso}T00:00:00`), 1), 'yyyy-MM-dd')

  completionStatuses.forEach((status, index) => {
    if (status !== 'missed') return
    const fromDate = working[index].date
    if (!fromDate) return
    const toDate = nextAvailableWeekDate(week, working, index, tomorrow)
    if (!toDate || toDate === fromDate) return
    working[index] = { ...working[index], date: toDate }
    moves.push({ sessionIndex: index, title: sessions[index].title, fromDate, toDate })
  })

  return moves
}

// ── Réalisé vs prévu — retour utilisateur ────────────────────────────────
//
// "comment lier les seances realisees aux seance prevues, lien entre plan
// et sorties". Une séance type "cycling" prévue à une date est rapprochée
// d'une VRAIE activité Intervals.icu synchronisée ce jour-là (heuristique
// par date — cette app n'a pas accès au "pairing" interne d'Intervals.icu
// entre événement planifié et activité réelle, juste ce que l'API renvoie).
// Une séance "strength" est rapprochée d'un strengthSessionLogs précis via
// planWeekNumber+planSessionIndex (voir strength-log-types.ts) — plus fiable
// qu'une date, qui peut avoir changé après coup (moveSessionDate).

export type SessionCompletionStatus = 'done' | 'missed' | 'upcoming' | 'unscheduled'

export interface SessionCompletion {
  status: SessionCompletionStatus
  /** yyyy-MM-dd de l'activité/log réellement rapproché — présent seulement quand status est 'done'. */
  actualDate?: string
  /** Durée réelle (minutes) — cycling uniquement (une activité Intervals.icu porte une durée ; un log muscu n'en porte pas de comparable). */
  actualDurationMinutes?: number
  /**
   * Id Intervals.icu de l'activité réellement rapprochée — cycling
   * uniquement (retour utilisateur : "est-il possible de voir l'activité
   * qui est liée à l'activité planifiée ?"). Permet à l'UI d'ouvrir la
   * même analyse IA / le même lien externe que le Journal
   * (RideAnalysisDialog, rides-journal-tab.tsx) directement depuis la
   * séance du plan, sans dupliquer cette logique. Absent pour une séance
   * "strength" (rapprochée d'un strengthSessionLogs, pas d'une activité
   * Intervals.icu) ou tant qu'aucune activité n'est rapprochée.
   */
  activityId?: string
}

export interface CyclingActivityLike {
  /** Id Intervals.icu de l'activité — voir SessionCompletion.activityId. */
  id: string
  /** yyyy-MM-dd */
  startDate: string
  durationMinutes: number
}

export interface StrengthLogLike {
  date: string
  planWeekNumber?: number
  planSessionIndex?: number
}

/**
 * Détermine si une séance type prévue (datée, voir assignSessionDates) a
 * réellement été faite. `session.date` absent (semaine mise en cache avant
 * le plan figé par jour) → 'unscheduled', rien à rapprocher. Sinon : une
 * séance déjà réalisée → 'done' ; une date déjà passée sans correspondance
 * → 'missed' ; une date future → 'upcoming'.
 */
export function matchSessionCompletion(
  session: { sessionKind?: 'cycling' | 'strength'; date?: string },
  weekNumber: number,
  sessionIndex: number,
  todayIso: string,
  cyclingActivities: CyclingActivityLike[],
  strengthLogs: StrengthLogLike[]
): SessionCompletion {
  if (!session.date) return { status: 'unscheduled' }

  if (session.sessionKind === 'strength') {
    const match = strengthLogs.find((l) => l.planWeekNumber === weekNumber && l.planSessionIndex === sessionIndex)
    if (match) return { status: 'done', actualDate: match.date }
  } else {
    const match = cyclingActivities.find((a) => a.startDate === session.date)
    if (match) return { status: 'done', actualDate: match.startDate, actualDurationMinutes: match.durationMinutes, activityId: match.id }
  }

  return { status: session.date < todayIso ? 'missed' : 'upcoming' }
}

/**
 * Deterministic per-session Intervals.icu external id — date-independent
 * (unlike dailyWorkoutExternalId, keyed on the calendar day) so that
 * re-picking a date for the same plan/week/session slot moves the
 * calendar entry instead of duplicating it.
 */
export function planSessionExternalId(planId: string, weekNumber: number, sessionIndex: number): string {
  return `lifecycle-plan-${planId}-w${weekNumber}-s${sessionIndex}`
}

// ── Recalibration automatique — retour utilisateur du 31 août 2026 ────────
//
// "Serais t il possible de penser à automatique mais documentée on pourrais
// expliquer à l'athlète pourquoi le plan a changé. Également on garderais
// un trace du plan d'origine pour pouvoir comprendre les impacts des
// changement." Trois pièces : (1) un déclenchement automatique — pas de
// cron serveur dans cette app (Server Actions uniquement, voir CLAUDE.md),
// donc le déclenchement se fait côté client quand l'athlète ouvre l'onglet
// Plan, même patron que "Auto-trigger full sync on app load" déjà en place
// ailleurs ; (2) une explication ("summary"/"reasons" du contrat de sortie
// coach, même patron que le reste de cette PR) ; (3) une trace immuable du
// plan d'origine (TrainingPlanDoc.originalWeeks, capturé une seule fois à
// la création, jamais retouché par une recalibration).

export interface PlanWeekChange {
  weekNumber: number
  before: { phase: PlanPhase; focus: string; targetWeeklyMinutes: number; targetStrengthMinutes?: number }
  after: { phase: PlanPhase; focus: string; targetWeeklyMinutes: number; targetStrengthMinutes?: number }
}

/**
 * Une semaine du plan est due pour recalibration dès qu'elle est terminée
 * (endDate < todayIso) et qu'aucune recalibration précédente ne l'a déjà
 * prise en compte (son numéro > le plus grand `throughWeekNumber` déjà
 * traité) — ET qu'il reste au moins une semaine future à ajuster (sinon
 * rien à recalibrer, pas la peine d'appeler l'IA). Retourne le numéro de
 * la semaine la plus récente qui déclenche la recalibration, ou `null` si
 * rien n'est dû.
 */
export function weekNeedsRecalibration(
  weeks: PlanWeek[],
  recalibratedThroughWeek: number | null | undefined,
  todayIso: string
): number | null {
  const alreadyThrough = recalibratedThroughWeek ?? 0
  const completedWeeks = weeks.filter((w) => w.endDate < todayIso && w.weekNumber > alreadyThrough)
  if (completedWeeks.length === 0) return null

  const dueThroughWeek = Math.max(...completedWeeks.map((w) => w.weekNumber))
  const hasFutureWeek = weeks.some((w) => w.weekNumber > dueThroughWeek)
  if (!hasFutureWeek) return null

  return dueThroughWeek
}

/**
 * Volume réellement réalisé (minutes) sur la fenêtre d'une semaine du plan
 * — à partir des activités réelles Intervals.icu déjà récupérées ailleurs
 * dans l'app (jamais recalculé depuis une source différente). Une activité
 * "startDate" (yyyy-MM-dd) est comptée dans la semaine si elle tombe entre
 * `week.startDate` et `week.endDate` inclus.
 */
export function computeActualWeeklyMinutes(
  activities: { startDate: string; durationMinutes: number }[],
  week: PlanWeekSkeleton
): number {
  return activities
    .filter((a) => a.startDate >= week.startDate && a.startDate <= week.endDate)
    .reduce((sum, a) => sum + a.durationMinutes, 0)
}

/** Contenu ajusté d'une semaine, tel que renvoyé par trainingPlanRecalibration — mêmes champs qu'une PlanWeekContent sans sampleSessions (jamais régénérées automatiquement par une recalibration). */
export interface PlanWeekAdjustment {
  weekNumber: number
  phase: PlanPhase
  focus: string
  targetWeeklyMinutes: number
  notes?: string
  targetStrengthMinutes?: number
}

/**
 * Ne retient que les semaines dont le contenu a réellement changé — une
 * recalibration qui confirme le plan existant sans rien modifier ne doit
 * pas produire un "changement" vide dans le journal.
 */
export function diffPlanWeeks(before: PlanWeek[], adjustments: PlanWeekAdjustment[]): PlanWeekChange[] {
  const changes: PlanWeekChange[] = []
  for (const adj of adjustments) {
    const prev = before.find((w) => w.weekNumber === adj.weekNumber)
    if (!prev) continue
    const changed = prev.phase !== adj.phase || prev.focus !== adj.focus || prev.targetWeeklyMinutes !== adj.targetWeeklyMinutes || prev.targetStrengthMinutes !== adj.targetStrengthMinutes
    if (!changed) continue
    const before_: PlanWeekChange['before'] = { phase: prev.phase, focus: prev.focus, targetWeeklyMinutes: prev.targetWeeklyMinutes }
    if (prev.targetStrengthMinutes != null) before_.targetStrengthMinutes = prev.targetStrengthMinutes
    const after_: PlanWeekChange['after'] = { phase: adj.phase, focus: adj.focus, targetWeeklyMinutes: adj.targetWeeklyMinutes }
    if (adj.targetStrengthMinutes != null) after_.targetStrengthMinutes = adj.targetStrengthMinutes
    changes.push({ weekNumber: adj.weekNumber, before: before_, after: after_ })
  }
  return changes
}

/**
 * Applique les ajustements aux semaines concernées — garde le squelette de
 * dates intact (jamais retouché par l'IA, voir buildPlanWeekSkeleton), et
 * vide `sampleSessions` sur toute semaine dont le contenu a changé : les
 * séances type déjà mises en cache l'ont été pour l'ANCIEN targetWeeklyMinutes/
 * phase, les laisser en place induirait en erreur plutôt que de simplement
 * les régénérer à la prochaine ouverture (même patron lazy que la première
 * génération, voir generateWeekSessions dans use-training-plan.ts). Les
 * semaines déjà passées (weekNumber <= throughWeekNumber) ne sont jamais
 * dans `adjustments` et donc jamais touchées.
 */
export function applyRecalibration(weeks: PlanWeek[], adjustments: PlanWeekAdjustment[]): PlanWeek[] {
  const byWeekNumber = new Map(adjustments.map((a) => [a.weekNumber, a]))
  return weeks.map((w) => {
    const adj = byWeekNumber.get(w.weekNumber)
    if (!adj) return w
    const changed = w.phase !== adj.phase || w.focus !== adj.focus || w.targetWeeklyMinutes !== adj.targetWeeklyMinutes || w.targetStrengthMinutes !== adj.targetStrengthMinutes
    const updated: PlanWeek = { ...w, phase: adj.phase, focus: adj.focus, targetWeeklyMinutes: adj.targetWeeklyMinutes }
    if (adj.notes) updated.notes = adj.notes
    else delete updated.notes
    if (adj.targetStrengthMinutes != null) updated.targetStrengthMinutes = adj.targetStrengthMinutes
    else delete updated.targetStrengthMinutes
    if (changed) delete updated.sampleSessions
    return updated
  })
}

// ── Anneau de progression du plan — chantier Frive/Join ──────────────────
//
// Retour utilisateur, capture d'écran de l'écran de progression Join à
// l'appui : "les éléments visuels de réalisation/complétion du plan comme
// sur Join sont intéressants." Deux nombres honnêtes, jamais un seul score
// composite inventé (même discipline que le refus du "JOIN Level", voir
// CLAUDE.md "Audit Join Cycling") :
// - joursRestants : simple arithmétique de dates jusqu'à l'objectif
//   (plan.eventDate) — toujours disponible, quel que soit l'état du plan.
// - pourcentageComplet : % de séances RÉALISÉES parmi celles de la SEMAINE
//   COURANTE uniquement (getSessionCompletion(), déjà en place) — jamais
//   une moyenne sur tout le plan : seule la semaine courante a en pratique
//   des sampleSessions générées (les autres restent lazy, voir "vue
//   calendrier v2" plus haut dans CLAUDE.md — l'utilisateur a lui-même
//   tranché contre la génération anticipée de tout le plan). Calculer un
//   taux global inclurait donc silencieusement des semaines jamais
//   générées comme "0% fait", ce qui mentirait sur leur progression réelle
//   plutôt que de simplement ne rien savoir d'elles. `null` (jamais 0%
//   trompeur) si la semaine courante n'a pas encore de sampleSessions.
export interface PlanProgress {
  /** Jours jusqu'à plan.eventDate — négatif si l'objectif est déjà passé (jamais masqué, l'athlète doit pouvoir le voir). */
  daysRemaining: number
  /** 0-100, séances de la semaine COURANTE uniquement — null si la semaine courante n'a pas (encore) de sampleSessions. */
  weekCompletionPercent: number | null
  sessionsDone: number
  sessionsTotal: number
}

// Phase 0 (revue UX/engine §1.1, "J-7 vs 13 jours") : `plan.eventDate` est un
// INSTANTANÉ figé à la génération/recalibration du plan (voir le commentaire
// sur TrainingPlanDoc.eventDate — "reste single-goal... pour que tout code
// existant continue de fonctionner"), jamais mis à jour si l'athlète ajoute/
// modifie un objectif ensuite (Stella, l'éditeur d'objectifs). `describeGoalProximity`/
// `nearestGoalProximityForWeek` (plus bas) lisent eux déjà `memory.goals` EN
// DIRECT — donc deux sources qui peuvent légitimement diverger, exactement
// la contradiction observée par la revue. `liveNearestGoalAnchorDate`
// (optionnel, rétrocompatible — absent/`null`, comportement IDENTIQUE à
// avant ce correctif) laisse l'appelant passer `goalAnchorDate(upcomingGoals(memory.goals,
// todayIso)[0])` : quand fourni, PRÉFÉRÉ à `plan.eventDate` pour
// `daysRemaining` — jamais l'inverse, pour que l'en-tête affiche toujours la
// même distance que le badge "J-x" par semaine plutôt qu'un chiffre figé.
export function computePlanProgress(
  plan: { eventDate: string },
  currentWeek: PlanWeek | null,
  completions: SessionCompletion[],
  todayIso: string,
  liveNearestGoalAnchorDate?: string | null
): PlanProgress {
  const effectiveEventDate = liveNearestGoalAnchorDate ?? plan.eventDate
  const daysRemaining = differenceInCalendarDays(new Date(`${effectiveEventDate}T00:00:00`), new Date(`${todayIso}T00:00:00`))
  const sessions = currentWeek?.sampleSessions ?? []
  const sessionsTotal = sessions.length
  const sessionsDone = completions.filter((c) => c.status === 'done').length
  const weekCompletionPercent = sessionsTotal > 0 ? Math.round((sessionsDone / sessionsTotal) * 100) : null
  return { daysRemaining, weekCompletionPercent, sessionsDone, sessionsTotal }
}

// ── Adhérence prévu/réalisé — COACH_UX_AUDIT.md §4.C ─────────────────────
//
// "Pas de vue 'semaine : prévu vs réalisé' en un graphique. Le Calendrier
// TrainerRoad épingle prévu/réalisé sur le même graphique. LifeCycle a
// l'équivalent en DEUX affichages séparés (badges par séance + courbe PMC)
// — jamais une vue compacte au même endroit." Recommandation jamais
// construite jusqu'ici (chantier UX Frive/Join qui a suivi l'a fait
// construire) : un résumé semaine par semaine sur les dernières semaines
// du plan, prévu (fond) vs réalisé (avant-plan) — plan-adherence-chart.tsx.

export interface WeeklyAdherence {
  weekNumber: number
  startDate: string
  plannedMinutes: number
  completedMinutes: number
  sessionsPlanned: number
  sessionsDone: number
  sessionsMissed: number
}

/**
 * Ne couvre QUE les semaines déjà commencées (startDate <= today) qui ont
 * des sampleSessions générées — une semaine jamais composée (génération
 * paresseuse, voir "vue calendrier v2") n'a rien à comparer, jamais un 0%
 * inventé pour elle (même discipline que computePlanProgress). Bornée aux
 * `maxWeeks` semaines les plus récentes pour rester un coup d'œil compact,
 * pas la totalité d'un plan de 12+ semaines.
 */
export function computeWeeklyAdherence(
  weeks: PlanWeek[],
  getCompletion: (week: PlanWeek, session: PlanWeekSessionWithValidation, index: number) => SessionCompletion,
  todayIso: string,
  maxWeeks = 6
): WeeklyAdherence[] {
  const eligible = weeks
    .filter((w) => w.startDate <= todayIso && w.sampleSessions && w.sampleSessions.length > 0)
    .sort((a, b) => a.weekNumber - b.weekNumber)
    .slice(-maxWeeks)

  return eligible.map((w) => {
    const sessions = w.sampleSessions!
    let completedMinutes = 0
    let sessionsDone = 0
    let sessionsMissed = 0
    sessions.forEach((session, index) => {
      const completion = getCompletion(w, session, index)
      if (completion.status === 'done') {
        sessionsDone += 1
        // Durée réelle si connue (cycling, via l'activité Intervals.icu
        // rapprochée) — sinon la durée planifiée de la séance elle-même
        // (strength, qui ne porte pas de durée réelle comparable, voir
        // SessionCompletion.actualDurationMinutes).
        completedMinutes += completion.actualDurationMinutes ?? session.durationMinutes
      } else if (completion.status === 'missed') {
        sessionsMissed += 1
      }
    })
    return {
      weekNumber: w.weekNumber,
      startDate: w.startDate,
      plannedMinutes: sessions.reduce((sum, s) => sum + s.durationMinutes, 0),
      completedMinutes,
      sessionsPlanned: sessions.length,
      sessionsDone,
      sessionsMissed,
    }
  })
}

/**
 * % réalisé/prévu d'UNE semaine (restructuration lifecycle-ui-reference.
 * html — la ligne `.wk` de la carte "Phases" affiche une seule barre par
 * semaine, pas le graphique multi-semaines de PlanAdherenceChart). `null`
 * — jamais un 0% trompeur — quand `computeWeeklyAdherence` n'a rien à
 * comparer pour cette semaine (pas encore commencée, ou sampleSessions
 * jamais générées). Capé à 100 : un dépassement réel (séance plus longue
 * que prévu) reste visible dans le texte, jamais dans la largeur de la
 * barre.
 */
export function weekAdherencePercent(adherence: WeeklyAdherence | undefined): number | null {
  if (!adherence || adherence.plannedMinutes <= 0) return null
  return Math.min(100, Math.round((adherence.completedMinutes / adherence.plannedMinutes) * 100))
}

// ── Plan glissant sur 7 jours — chantier "repenser planification/séances/
// feedback" (pièce A), version légère ───────────────────────────────────
//
// Retour utilisateur : "si cela est modifié a tout moment, on part sur 7
// jours glissant de plan et disponibilité, a chaque changement on
// recalibre." Décision (AskUserQuestion, "version légère") : le stockage
// hebdomadaire lundi-dimanche (weeks[]/sampleSessions) reste la SEULE
// source de vérité — pas de deuxième structure de données "vue glissante".
// Ce qui suit ajoute juste un reséquencement MÉCANIQUE INSTANTANÉ (jamais un
// appel IA, même discipline que distributeWeekdayOffsets/
// assignSessionDatesByAvailability) des séances PAS ENCORE réalisées dans
// les 7 prochains jours calendaires glissants, déclenché côté client
// (use-training-plan.ts) chaque fois que weeklyAvailabilityMinutes change.
// Une séance déjà 'done'/'missed' n'est JAMAIS déplacée par ce mécanisme —
// l'auto-reprogrammation des séances manquées (planAutoRescheduleMoves
// ci-dessus) reste le seul geste pour celles-là. Ne bouge jamais une séance
// hors des bornes de SA PROPRE semaine (même contrainte que
// clampDateToWeek) — seulement entre les jours de cette semaine qui tombent
// dans la fenêtre glissante.

/** Les 7 dates calendaires à partir d'aujourd'hui (inclus), dans l'ordre. */
export function rollingWindowDates(todayIso: string): string[] {
  const start = new Date(`${todayIso}T00:00:00`)
  return Array.from({ length: 7 }, (_, i) => format(addDays(start, i), 'yyyy-MM-dd'))
}

/** Minutes disponibles pour une date donnée, d'après le jour de la semaine qu'elle représente (weeklyAvailabilityMinutes est indexé Lundi→Dimanche, même ordre que buildPlanWeekSkeleton). */
export function weekdayAvailabilityForDate(dateIso: string, weeklyAvailability: WeekdayAvailabilityMinutes): number {
  const jsDay = new Date(`${dateIso}T00:00:00`).getDay() // 0=dimanche..6=samedi (Date.getDay())
  const mondayIndexed = (jsDay + 6) % 7 // 0=lundi..6=dimanche
  return weeklyAvailability[mondayIndexed]
}

// ⚠️ `sessionsForRollingWindow`/`RollingDaySessions` (bande "prochains
// entraînements" ancrée sur aujourd'hui, chevauchant deux semaines
// calendaires) ont existé ici brièvement, ont été retirés au profit d'une
// liste Lundi-Dimanche façon Frive (voir CLAUDE.md "Refonte UX v2"), puis
// RÉINTRODUITS ci-dessous sous un nom différent — retour utilisateur :
// "j'aimerais que l'on voit la seance du jour et des 7 prochains jours...
// donc on ne verrait pas séance de la semaine mais séances des 7 prochains
// jours." Le motif Frive (liste Lundi-Dimanche) s'est avéré moins utile au
// quotidien qu'un simple horizon glissant ancré sur aujourd'hui — décision
// de l'utilisateur, pas un oubli du chantier précédent. `sessionsForNext7Days`
// ci-dessous n'est pas un retour à l'identique de l'ancienne fonction :
// elle porte en plus `week`/`weekNotGenerated` par jour (pour distinguer
// "aucune séance ce jour-là" de "la semaine qui couvre ce jour n'est pas
// encore composée", jamais confondus dans l'UI). Les séances déjà passées
// ne sont plus dans cette fenêtre de 7 jours — voir `pastPlanSessions`
// juste en dessous, révélées séparément sur demande plutôt que noyées ici.

export interface RollingDaySessionEntry {
  week: PlanWeek
  session: PlanWeekSessionWithValidation
  index: number
}

export interface RollingDay {
  /** yyyy-MM-dd */
  date: string
  /** La semaine du plan qui couvre cette date — null si aucune semaine du plan ne la couvre (avant le début du plan, ou après sa fin). */
  week: PlanWeek | null
  /** Les séances de `week` datées ce jour précis — jamais plus d'une semaine mélangée pour un même jour. */
  sessions: RollingDaySessionEntry[]
  /** True quand `week` existe mais n'a pas encore de `sampleSessions` (génération paresseuse, voir "vue calendrier v2") — l'UI doit alors afficher "semaine pas encore composée", jamais "aucune séance" (ce ne serait pas vrai, on ne sait juste pas encore). */
  weekNotGenerated: boolean
}

/**
 * Les 7 dates calendaires à partir d'aujourd'hui (inclus), chacune associée
 * à la semaine du plan qui la couvre et à ses séances datées ce jour-là —
 * jamais un appel IA ici, pure lecture de ce qui est déjà en mémoire
 * (`weeks[].sampleSessions`, potentiellement absent pour une semaine
 * lazy — voir `weekNotGenerated`).
 */
export function sessionsForNext7Days(weeks: PlanWeek[], todayIso: string): RollingDay[] {
  return rollingWindowDates(todayIso).map((date) => {
    const week = weeks.find((w) => date >= w.startDate && date <= w.endDate) ?? null
    if (!week) return { date, week: null, sessions: [], weekNotGenerated: false }
    if (!week.sampleSessions) return { date, week, sessions: [], weekNotGenerated: true }
    const sessions = week.sampleSessions
      .map((session, index) => ({ week, session, index }))
      .filter((entry) => entry.session.date === date)
    return { date, week, sessions, weekNotGenerated: false }
  })
}

export interface RollingDaySegment {
  /** null pour un groupe de jours hors des bornes du plan (pas de semaine à générer/afficher pour eux). */
  weekNumber: number | null
  weekNotGenerated: boolean
  days: RollingDay[]
}

/**
 * Regroupe les jours consécutifs qui partagent la même semaine ET le même
 * statut `weekNotGenerated`, pour que l'UI n'affiche qu'UN SEUL bouton
 * "Proposer les séances" par semaine pas encore composée plutôt qu'un par
 * jour qu'elle couvre (jusqu'à 6 jours de la fenêtre glissante peuvent
 * appartenir à la même semaine suivante non générée). Une fenêtre de 7
 * jours ne peut chevaucher que 2 semaines au plus, donc au plus 2 segments
 * "réels" en pratique — mais la fonction reste générique plutôt que de
 * supposer ce nombre.
 */
export function groupRollingDaysByWeek(days: RollingDay[]): RollingDaySegment[] {
  const segments: RollingDaySegment[] = []
  for (const day of days) {
    const weekNumber = day.week?.weekNumber ?? null
    const last = segments.at(-1)
    if (last && last.weekNumber === weekNumber && last.weekNotGenerated === day.weekNotGenerated) {
      last.days.push(day)
    } else {
      segments.push({ weekNumber, weekNotGenerated: day.weekNotGenerated, days: [day] })
    }
  }
  return segments
}

export interface WeekStripLoad {
  cyclingMinutes: number
  strengthMinutes: number
}

/**
 * Somme des durationMinutes des séances déjà visibles dans la fenêtre
 * (RollingDay[], sessionsForNext7Days), par sessionKind — pour le résumé
 * "Xh vélo · Yh force" du WeekStrip (restructuration lifecycle-ui-
 * reference.html). Chaque séance comptée une seule fois (une entrée par
 * jour, jamais recomptée), jamais une deuxième lecture des sessions — juste
 * une agrégation de ce que l'appelant a déjà en main.
 */
export function summarizeWeekStripLoad(days: RollingDay[]): WeekStripLoad {
  let cyclingMinutes = 0
  let strengthMinutes = 0
  for (const day of days) {
    for (const { session } of day.sessions) {
      if (session.sessionKind === 'strength') strengthMinutes += session.durationMinutes
      else cyclingMinutes += session.durationMinutes
    }
  }
  return { cyclingMinutes, strengthMinutes }
}

// ── Séances passées — révélées sur demande ───────────────────────────────
//
// Retour utilisateur, même message que sessionsForNext7Days ci-dessus : "les
// séances passées devraient être accessibles en pull vers le bas qui ferait
// apparaître les séances passées." Pas un vrai geste tactile (décision
// utilisateur, AskUserQuestion) — un bouton qui déplie une liste, même
// mécanique que "Sorties depuis le montage" (Chaînes, Garage).

export interface PastSessionEntry {
  week: PlanWeek
  session: PlanWeekSessionWithValidation
  index: number
}

/**
 * Toutes les séances déjà datées avant aujourd'hui, dont la semaine a des
 * `sampleSessions` générées — en pratique presque toujours seulement la
 * semaine courante (les autres restent lazy), mais ne suppose pas cette
 * contrainte pour rester correct si une semaine passée a été générée puis
 * n'a jamais été vidée. Triées la plus récente d'abord — la plus
 * pertinente à relire en premier.
 */
export function pastPlanSessions(weeks: PlanWeek[], todayIso: string): PastSessionEntry[] {
  const entries: PastSessionEntry[] = []
  for (const week of weeks) {
    if (!week.sampleSessions) continue
    week.sampleSessions.forEach((session, index) => {
      if (session.date && session.date < todayIso) entries.push({ week, session, index })
    })
  }
  return entries.sort((a, b) => (b.session.date ?? '').localeCompare(a.session.date ?? ''))
}

export interface RollingWeekInput {
  // PlanWeek (pas seulement PlanWeekSkeleton) — buildRollingAdjustmentContext()
  // a besoin de phase/focus pour chaque semaine, en plus de ses bornes de
  // date. Le seul vrai appelant (use-training-plan.ts) passe déjà des
  // PlanWeek complets ; élargi ici pour ne pas obliger ce code à les
  // appauvrir artificiellement avant de les passer.
  week: PlanWeek
  sessions: PlanWeekSessionWithValidation[]
  /** Un statut par session, même ordre/index que `sessions` — voir matchSessionCompletion. */
  completionStatuses: SessionCompletionStatus[]
}

export interface RollingRescheduleMove {
  weekNumber: number
  sessionIndex: number
  title: string
  fromDate: string
  toDate: string
}

/**
 * Une séance dont la durée dépasse encore la capacité du jour où elle a
 * atterri, même après reséquencement au mieux — signal qu'un simple
 * déplacement de date ne suffit plus, il faudrait un vrai ajustement de
 * CONTENU (durée/script) pour que la séance rentre réellement dans le
 * nouveau budget du jour. Jamais résolu automatiquement ici (pure mécanique
 * de dates, aucun appel IA) : juste remonté pour que l'appelant informe
 * l'athlète, qui peut régénérer la semaine via le bouton existant
 * (planWeekSessions) s'il le souhaite.
 */
export interface RollingOversizedSession {
  weekNumber: number
  sessionIndex: number
  title: string
  date: string
  durationMinutes: number
  availableMinutes: number
}

export interface RollingRescheduleResult {
  /** Uniquement les semaines dont au moins une séance a effectivement bougé — jamais une semaine inchangée, pour que l'appelant sache exactement quoi réécrire. */
  updatedSessionsByWeek: Map<number, PlanWeekSessionWithValidation[]>
  moves: RollingRescheduleMove[]
  oversizedSessions: RollingOversizedSession[]
}

/**
 * Reséquence mécaniquement les séances PAS ENCORE réalisées ('upcoming'
 * uniquement — jamais 'done'/'missed'/'unscheduled') de chaque semaine
 * fournie, en tenant compte de la disponibilité qui vient de changer, mais
 * seulement sur les jours de CETTE semaine qui tombent dans la fenêtre
 * glissante des 7 prochains jours. En pratique, presque toujours seulement
 * la semaine courante (les suivantes restent lazy — voir "vue calendrier
 * v2" dans CLAUDE.md) ; les autres semaines fournies sans recoupement avec
 * la fenêtre ressortent simplement inchangées (absentes de
 * `updatedSessionsByWeek`). Même heuristique de bin-packing "plus grosse
 * séance d'abord, jour de plus grande capacité restante" que
 * assignSessionDatesByAvailability — une seule variante de cet algorithme
 * dans toute l'app, pas une deuxième.
 */
export function recalibrateRollingWindow(
  weeksInput: RollingWeekInput[],
  weeklyAvailability: WeekdayAvailabilityMinutes,
  todayIso: string
): RollingRescheduleResult {
  const windowDates = new Set(rollingWindowDates(todayIso))
  const moves: RollingRescheduleMove[] = []
  const oversizedSessions: RollingOversizedSession[] = []
  const updatedSessionsByWeek = new Map<number, PlanWeekSessionWithValidation[]>()

  for (const { week, sessions, completionStatuses } of weeksInput) {
    // Capacité restante par date de CETTE semaine qui tombe dans la fenêtre
    // glissante — initialisée depuis la disponibilité hebdo, puis réduite
    // par les séances FIXES (déjà faites/manquées) qui occupent déjà ce
    // jour, pour ne jamais faire déborder un jour en y replaçant une autre
    // séance par-dessus une séance déjà réelle.
    const remainingByDate = new Map<string, number>()
    for (let d = new Date(`${week.startDate}T00:00:00`); format(d, 'yyyy-MM-dd') <= week.endDate; d = addDays(d, 1)) {
      const iso = format(d, 'yyyy-MM-dd')
      if (windowDates.has(iso)) remainingByDate.set(iso, weekdayAvailabilityForDate(iso, weeklyAvailability))
    }
    if (remainingByDate.size === 0) continue // cette semaine ne recoupe pas la fenêtre glissante

    const movable: { index: number; durationMinutes: number }[] = []
    sessions.forEach((s, i) => {
      if (!s.date) return
      const status = completionStatuses[i]
      if (status === 'done' || status === 'missed') {
        if (remainingByDate.has(s.date)) remainingByDate.set(s.date, remainingByDate.get(s.date)! - s.durationMinutes)
        return
      }
      if (status !== 'upcoming') return
      if (!windowDates.has(s.date)) return // hors fenêtre glissante — inchangée pour l'instant
      movable.push({ index: i, durationMinutes: s.durationMinutes })
    })
    if (movable.length === 0) continue

    const order = [...movable].sort((a, b) => b.durationMinutes - a.durationMinutes)
    const dates = [...remainingByDate.keys()].sort()
    const newDateByIndex = new Map<number, string>()
    for (const { index, durationMinutes } of order) {
      let bestDate = dates[0]
      for (const d of dates) {
        if ((remainingByDate.get(d) ?? 0) > (remainingByDate.get(bestDate) ?? 0)) bestDate = d
      }
      newDateByIndex.set(index, bestDate)
      remainingByDate.set(bestDate, (remainingByDate.get(bestDate) ?? 0) - durationMinutes)
    }

    const updated = sessions.map((s, i) => {
      const newDate = newDateByIndex.get(i)
      if (!newDate || newDate === s.date) return s
      moves.push({ weekNumber: week.weekNumber, sessionIndex: i, title: s.title, fromDate: s.date!, toDate: newDate })
      return { ...s, date: newDate }
    })
    if (moves.some((m) => m.weekNumber === week.weekNumber)) updatedSessionsByWeek.set(week.weekNumber, updated)

    for (const { index, durationMinutes } of movable) {
      const newDate = newDateByIndex.get(index)!
      const cap = weekdayAvailabilityForDate(newDate, weeklyAvailability)
      if (cap > 0 && durationMinutes > cap) {
        oversizedSessions.push({ weekNumber: week.weekNumber, sessionIndex: index, title: sessions[index].title, date: newDate, durationMinutes, availableMinutes: cap })
      }
    }
  }

  return { updatedSessionsByWeek, moves, oversizedSessions }
}

// ── Ajustement IA quotidien de la fenêtre glissante — chantier "plan
// préparé d'avance + ajustement quotidien" ──────────────────────────────
//
// Retour utilisateur : "je veux que le plan entier soit préparé en
// avance... et quotidiennement je veux que le plan ajuste les 7 prochains
// jours d'exercice en fonction des données de santé collectées et de tout
// autre indicateur." `recalibrateRollingWindow` ci-dessus ne fait QUE du
// bin-packing mécanique (jamais un appel IA, jamais la récupération) quand
// la DISPONIBILITÉ change ; ce qui suit est la version IA du même
// reséquencement — déclenchée une fois par JOUR (voir use-training-plan.ts),
// qui peut réajuster le CONTENU d'une séance en plus de son jour, à partir
// de la récupération/météo/objectifs proches (rolling-window-adjustment-
// flow.ts). Cycling uniquement : une séance de musculation dans la fenêtre
// reste toujours fixe, voir `buildRollingAdjustmentContext` ci-dessous.

/** Les objectifs du plan dont l'échéance (goalAnchorDate) tombe dans la fenêtre de dates donnée — jamais un objectif de qualité (sans date, goalAnchorDate renvoie null pour lui). */
export function goalsWithinWindow<T extends Pick<CoachGoal, 'kind' | 'eventDate'>>(goals: T[], windowDates: string[]): T[] {
  const dates = new Set(windowDates)
  return goals.filter((g) => {
    const anchor = goalAnchorDate(g)
    return anchor != null && dates.has(anchor)
  })
}

export interface RollingAdjustmentCandidate {
  weekNumber: number
  sessionIndex: number
  date: string
  title: string
  sportType: string
  durationMinutes: number
  intensityLabel: string
  structuredWorkout: string
  weekPhase: PlanPhase
  weekFocus: string
  weekStartDate: string
  weekEndDate: string
}

export interface RollingFixedSession {
  date: string
  title: string
  durationMinutes: number | null
  reason: string
}

export interface RollingAdjustmentContext {
  candidates: RollingAdjustmentCandidate[]
  fixed: RollingFixedSession[]
}

/**
 * Construit l'entrée du flow IA depuis ce qui est déjà en mémoire — même
 * discipline "jamais un appel IA pour construire le contexte" que
 * buildCoachContext. `candidates` = séances vélo 'upcoming' datées dans la
 * fenêtre glissante (modifiables) ; `fixed` = tout le reste qui occupe déjà
 * un jour de la fenêtre (déjà réalisé/manqué, OU musculation quel que soit
 * son statut — jamais modifiable par ce mécanisme, voir CLAUDE.md). Une
 * séance sans script structuré exploitable (cas rare, mise en cache avant
 * ce champ) est exclue des candidats plutôt que transmise avec un script
 * vide.
 */
export function buildRollingAdjustmentContext(weeksInput: RollingWeekInput[], todayIso: string): RollingAdjustmentContext {
  const windowDates = new Set(rollingWindowDates(todayIso))
  const candidates: RollingAdjustmentCandidate[] = []
  const fixed: RollingFixedSession[] = []

  for (const { week, sessions, completionStatuses } of weeksInput) {
    sessions.forEach((s, i) => {
      if (!s.date || !windowDates.has(s.date)) return
      const status = completionStatuses[i]
      if (s.sessionKind === 'strength') {
        fixed.push({ date: s.date, title: s.title, durationMinutes: s.durationMinutes, reason: 'séance de musculation déjà prévue (hors scope de cet ajustement)' })
        return
      }
      if (status === 'done') {
        fixed.push({ date: s.date, title: s.title, durationMinutes: s.durationMinutes, reason: 'déjà réalisée' })
        return
      }
      if (status === 'missed') {
        fixed.push({ date: s.date, title: s.title, durationMinutes: s.durationMinutes, reason: 'manquée' })
        return
      }
      if (status !== 'upcoming' || !s.structuredWorkout) return
      candidates.push({
        weekNumber: week.weekNumber,
        sessionIndex: i,
        date: s.date,
        title: s.title,
        sportType: s.sportType,
        durationMinutes: s.durationMinutes,
        intensityLabel: s.intensityLabel,
        structuredWorkout: s.structuredWorkout,
        weekPhase: week.phase,
        weekFocus: week.focus,
        weekStartDate: week.startDate,
        weekEndDate: week.endDate,
      })
    })
  }

  return { candidates, fixed }
}

export interface AppliedRollingAdjustment {
  weekNumber: number
  sessionIndex: number
  title: string
  fromDate: string
  toDate: string
  contentChanged: boolean
}

export interface RollingAdjustmentApplyResult {
  /** Uniquement les semaines réellement modifiées — jamais une semaine inchangée. */
  updatedSessionsByWeek: Map<number, PlanWeekSessionWithValidation[]>
  applied: AppliedRollingAdjustment[]
}

/**
 * Écrit le résultat du modèle sur les semaines, avec les mêmes garde-fous
 * déterministes qu'ailleurs dans ce fichier — une règle de prompt seule
 * n'est jamais une garantie (voir stripWeekdayMentions/flagFtpTestWeek) :
 * - `changed: false` → entrée ignorée (la séance reste inchangée).
 * - `newDate` est reclampée dans les bornes de SA PROPRE semaine
 *   (clampDateToWeek) et jamais avant aujourd'hui.
 * - Une collision avec une AUTRE séance déjà sur la date clampée (une autre
 *   séance de la même semaine, candidate ou fixe) fait retomber sur la date
 *   D'ORIGINE plutôt que d'écraser silencieusement un autre jour — le
 *   contenu peut quand même changer sur cette date d'origine.
 * - Une entrée dont (weekNumber, sessionIndex) ne correspond à AUCUN
 *   candidat réel (hallucination, séance fixe citée par erreur) est
 *   ignorée — jamais une séance strength/déjà réalisée touchée.
 */
export function applyRollingWindowAdjustments(
  weeksInput: RollingWeekInput[],
  adjustments: RollingWindowAdjustmentEntry[],
  todayIso: string
): RollingAdjustmentApplyResult {
  const updatedSessionsByWeek = new Map<number, PlanWeekSessionWithValidation[]>()
  const applied: AppliedRollingAdjustment[] = []

  for (const { week, sessions, completionStatuses } of weeksInput) {
    const candidateIndexes = new Set(
      sessions.map((_, i) => i).filter((i) => completionStatuses[i] === 'upcoming' && sessions[i].sessionKind !== 'strength' && !!sessions[i].structuredWorkout)
    )
    const entriesForWeek = adjustments.filter((a) => a.weekNumber === week.weekNumber && a.changed && candidateIndexes.has(a.sessionIndex))
    if (entriesForWeek.length === 0) continue

    const occupiedDates = new Set(sessions.map((s) => s.date).filter((d): d is string => !!d))
    const appliedBefore = applied.length
    const updated = sessions.map((s, i) => {
      const entry = entriesForWeek.find((e) => e.sessionIndex === i)
      if (!entry) return s

      const clamped = clampDateToWeek(entry.newDate, week)
      const newDate = clamped >= todayIso ? clamped : todayIso
      const dateChanged = newDate !== s.date
      // Collision avec une AUTRE séance déjà sur cette date — garde la date
      // d'origine plutôt qu'écraser silencieusement ce que cette autre
      // séance occupe déjà.
      const finalDate = dateChanged && occupiedDates.has(newDate) ? s.date! : newDate
      const contentChanged = entry.structuredWorkout !== s.structuredWorkout || entry.durationMinutes !== s.durationMinutes || entry.intensityLabel !== s.intensityLabel

      // Rien n'a réellement changé une fois reclampé (ex. collision qui
      // annule un déplacement, contenu par ailleurs identique) — jamais une
      // entrée fantôme dans le journal affiché à l'athlète.
      if (finalDate === s.date && !contentChanged) return s

      applied.push({
        weekNumber: week.weekNumber,
        sessionIndex: i,
        title: entry.title,
        fromDate: s.date!,
        toDate: finalDate,
        contentChanged,
      })

      return {
        ...s,
        date: finalDate,
        title: entry.title,
        durationMinutes: entry.durationMinutes,
        intensityLabel: entry.intensityLabel,
        structuredWorkout: entry.structuredWorkout,
      }
    })

    // Rien de réellement appliqué pour cette semaine (toutes les entrées
    // sont retombées en no-op après reclamping) — jamais une écriture
    // Firestore d'une semaine identique à elle-même.
    if (applied.length > appliedBefore) updatedSessionsByWeek.set(week.weekNumber, updated)
  }

  return { updatedSessionsByWeek, applied }
}

// ── Garde-fou déterministe : jour de semaine fictif dans un titre généré ──
//
// Revue externe (UX/engine) : "The day labels contradict the calendar" —
// `planWeekSessions` (plan-week-sessions-flow.ts) génère plusieurs séances
// pour une semaine entière AVANT que les dates ne soient attribuées
// (assignSessionDates/assignSessionDatesByAvailability, juste au-dessus,
// tournent APRÈS coup, par bin-packing sur la durée — jamais une décision
// du modèle). Le modèle ne sait donc PAS quel jour calendaire une séance
// occupera au moment où il rédige son titre — un jour nommé dans le titre
// est nécessairement une invention, presque toujours fausse une fois les
// dates réellement assignées. Une règle de prompt a été ajoutée
// (NO_WEEKDAY_IN_SESSION_TEXT_GUIDANCE, session-generation-guardrails.ts)
// mais, même leçon déjà tirée une fois pour la grille S05 (voir CLAUDE.md,
// "retry côté code quand la grille S05 est bloquée") : une instruction de
// prompt seule reste une préférence que le modèle peut ignorer, jamais une
// garantie. Filet de sécurité déterministe en plus.
const WEEKDAY_NAMES = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']
const WEEKDAY_WORD_PATTERN = new RegExp(`\\b(${WEEKDAY_NAMES.join('|')})\\b`, 'i')

/**
 * Retire un jour de semaine fictif d'un titre de séance généré par l'IA.
 * Gère le cas réellement observé (un segment séparé par un tiret/deux-
 * points/virgule qui N'EST QUE le nom du jour, ex. "Seuil aérobie — Jeudi")
 * — limite honnête : un jour mentionné EN LIGNE dans une phrase sans
 * séparateur ("Séance du jeudi") n'est pas détecté, pour ne jamais risquer
 * de mutiler une construction de phrase normale. Renvoie le titre
 * inchangé si aucun jour n'y apparaît.
 */
export function stripWeekdayMentions(title: string): string {
  if (!WEEKDAY_WORD_PATTERN.test(title)) return title
  const segments = title.split(/\s*[—–\-:,]\s*/)
  const kept = segments.filter((seg) => !WEEKDAY_NAMES.includes(seg.trim().toLowerCase()))
  if (kept.length > 0 && kept.length < segments.length) return kept.join(' — ').trim()
  if (kept.length === segments.length) return title // aucun segment n'était un jour isolé — rien à retirer
  return title.replace(WEEKDAY_WORD_PATTERN, '').replace(/\s{2,}/g, ' ').trim() || title
}

const ISO_DATE_TOKEN_PATTERN = /\b\d{4}-\d{2}-\d{2}\b/g

/**
 * Filet de sécurité déterministe pour le texte NARRATIF d'une semaine
 * (notes/focus/warnings/summary) — complète NO_DATES_IN_PLAN_NARRATIVE_GUIDANCE
 * (session-generation-guardrails.ts), même discipline que
 * stripWeekdayMentions/flagFtpTestWeek : une règle de prompt seule n'est
 * jamais une garantie. Contrairement à stripWeekdayMentions (une séance,
 * un titre court, segments bien délimités par des tirets), ce texte est une
 * phrase complète — retirer un segment entier casserait la grammaire plus
 * souvent qu'il ne la corrigerait. Retire donc uniquement les jetons SANS
 * AMBIGUÏTÉ, en place, sans toucher au reste de la phrase : une date ISO
 * explicite (yyyy-MM-dd — le modèle n'a structurellement aucune raison d'en
 * produire une, les bornes de semaine ne sont jamais données comme une
 * date à citer) et un jour de semaine isolé. Ne tente JAMAIS de deviner une
 * date en toutes lettres ("14 mars", "mi-saison") — un pari aussi fragile
 * que celui déjà abandonné pour §1.7 (isReimportedStrengthActivityType,
 * liste blanche écartée faute de données suffisantes) : un faux positif
 * (un mois cité dans un autre contexte) coûterait plus cher que le gain.
 */
export function stripDateTokensFromPlanText(text: string | null | undefined): string | null | undefined {
  if (!text) return text
  let result = text.replace(ISO_DATE_TOKEN_PATTERN, '').replace(/\s{2,}/g, ' ').trim()
  if (WEEKDAY_WORD_PATTERN.test(result)) {
    result = result.replace(WEEKDAY_WORD_PATTERN, '').replace(/\s{2,}/g, ' ').trim()
  }
  return result || text
}

const FTP_TEST_RECOMMENDATION_NOTE =
  'Test FTP (ou effort maximal ~20 min) recommandé cette semaine — pour calibrer les % de la suite du plan sur une référence à jour.'

/**
 * Revue externe (UX/engine) §1.8 : "no FTP test ever scheduled for an FTP
 * goal" — trainingPlanGeneration ne génère jamais le contenu d'une séance
 * (seulement phase/focus/volume par semaine, voir planWeekSessions pour le
 * détail des séances), donc il ne peut structurellement jamais composer
 * lui-même une "séance de test". Détecter côté prompt QUAND un test est
 * pertinent exigerait de deviner depuis targetOutcome (texte libre, aucun
 * champ structuré "type d'objectif") — exactement le genre de pari fragile
 * que ce projet évite déjà (voir la tentative de liste blanche abandonnée
 * pour §1.7, isReimportedStrengthActivityType). Règle déterministe
 * volontairement agnostique du type d'objectif à la place : CHAQUE plan
 * assez long pour avoir une vraie phase base/build bénéficie d'un repère
 * FTP à jour (les % prescrits dans structuredWorkout, planWeekSessions
 * comme dailyWorkoutRecommendation, sont TOUS calculés contre cette seule
 * référence) — recommandé que l'objectif soit explicitement un test de
 * seuil ou non. Un seul test par plan (semaine la plus précoce en base/
 * build), jamais répété — l'app ne suit de toute façon aucun historique de
 * date de test FTP (voir CLAUDE.md, page détail FTP : "pas encore
 * d'historique suivi"), donc il n'y a pas de moyen honnête de savoir si un
 * test a déjà eu lieu récemment pour en réclamer un second plus tard dans
 * le plan.
 *
 * Jamais posé sur une semaine 'taper'/'recovery' (un test maximal n'a pas
 * sa place dans une semaine pensée pour réduire la charge) ; absent du
 * plan entier si aucune semaine 'base'/'build' n'existe (plan très court,
 * tout en taper/peak — voir le prompt de trainingPlanGeneration).
 * Composé en texte libre dans `notes` (seul canal déjà affiché par l'UI,
 * voir training-plan-tab.tsx) ET en flag structuré `recommendedFtpTest`
 * (pour un futur affichage dédié, ex. un badge) — jamais seulement l'un ou
 * l'autre.
 */
export function flagFtpTestWeek(weeks: PlanWeek[]): PlanWeek[] {
  const index = weeks.findIndex((w) => w.phase === 'base' || w.phase === 'build')
  if (index === -1) return weeks
  return weeks.map((w, i) => {
    if (i !== index) return w
    return {
      ...w,
      recommendedFtpTest: true,
      notes: w.notes ? `${w.notes} ${FTP_TEST_RECOMMENDATION_NOTE}` : FTP_TEST_RECOMMENDATION_NOTE,
    }
  })
}

// ── Objectifs multi-saison — chantier "Gestion du plan — objectifs
// multi-saison", Phase C ────────────────────────────────────────────────
//
// Retour utilisateur : "l'objectif est de pouvoir... plannifier sa saison
// complete et du coup a l'IA de developper au mieux ce plan
// d'entrainement." Phase A avait déjà donné à CoachGoal un système de type
// (race/cyclosportive/camp/quality, voir coach-memory-types.ts) et Phase B
// la recherche IA du lien — cette phase est celle qui fait réellement
// périodiser trainingPlanGeneration autour de PLUSIEURS objectifs datés à
// la fois (affûtage avant chacun, reconstruction entre deux), les objectifs
// de qualité (sans date) ne faisant que teinter le "focus" en continu.

/**
 * Trace des objectifs retenus pour CE plan, capturée une seule fois à la
 * génération (même discipline que `originalWeeks`, use-training-plan.ts —
 * une trace figée, jamais retouchée par une recalibration) : si l'athlète
 * modifie/supprime un objectif après coup, ce plan continue de raconter
 * fidèlement pour quoi il avait été construit. Champs optionnels omis
 * (jamais `undefined`, que Firestore refuse) via buildGoalSnapshots().
 */
export interface PlanGoalSnapshot {
  id: string
  kind: GoalKind
  eventName: string
  eventDate?: string
  endDate?: string
  distanceKm?: number
  elevationM?: number
  qualityFocus?: QualityFocus
  targetOutcome: string
  priority: number
}

/** Construit la trace à committer sur TrainingPlanDoc.goals — jamais une clé `undefined`, voir PlanGoalSnapshot. */
export function buildGoalSnapshots(goals: (CoachGoal & { id: string })[]): PlanGoalSnapshot[] {
  return goals.map((g) => {
    const snapshot: PlanGoalSnapshot = {
      id: g.id,
      kind: resolvedGoalKind(g),
      eventName: g.eventName,
      targetOutcome: g.targetOutcome,
      priority: g.priority,
    }
    if (g.eventDate != null) snapshot.eventDate = g.eventDate
    if (g.endDate != null) snapshot.endDate = g.endDate
    if (g.distanceKm != null) snapshot.distanceKm = g.distanceKm
    if (g.elevationM != null) snapshot.elevationM = g.elevationM
    if (g.qualityFocus != null) snapshot.qualityFocus = g.qualityFocus
    return snapshot
  })
}

export interface PlanGoalForTapering {
  eventName: string
  /** goalAnchorDate() du goal — jamais null ici, seuls les objectifs DATÉS sont vérifiés. */
  anchorDate: string
}

// ── Jour(s) de l'objectif, clairement marqué(s) dans le plan ─────────────
//
// Retour utilisateur (chantier initial) : "si il y a une course
// specifique... tu dois avoir le pic le 14 mars avec si possible meme une
// proposition de rythme / duree / effort... tu dois clairement noter les
// jours de courses/camp." Suite directe, retour utilisateur : "develop le
// day by day camp, soit en definissant un objectif d'entrainement
// potentiel sur chaque jour de camp pour en tirer le meilleur" — un camp
// (CoachGoal.eventDate = début, endDate = fin) obtient désormais UNE
// occurrence par jour du camp (goalDayOccurrences ci-dessous), chacune
// portant sa position (campDayIndex/campDayCount) pour que l'IA compose
// une progression cohérente sur toute la durée plutôt que de traiter
// chaque jour isolément — une course/cyclosportive reste un seul jour
// (comportement du chantier précédent, inchangé).

/**
 * Un objectif daté, avec les informations réelles disponibles pour nourrir
 * une proposition de rythme/effort pour le jour lui-même (voir
 * buildGoalDayFallbackSession ci-dessous et planWeekSessions,
 * plan-week-sessions-flow.ts) — jamais un chiffre inventé si l'info
 * manque, ces champs restent alors simplement absents. Sert à la fois
 * d'INPUT (un objectif, avant expansion) et d'OUTPUT (une occurrence d'un
 * jour précis, après goalDayOccurrences) — `anchorDate` porte alors le
 * jour RÉEL de cette occurrence, jamais le jour de début du goal d'origine.
 */
export interface PlanGoalForDayAnchor extends PlanGoalForTapering {
  kind: GoalKind
  /** Camp uniquement (CoachGoal.endDate) — date de FIN. Absent pour une course/cyclosportive, ou pour un camp dont la durée n'est pas encore renseignée (dégrade alors sur un seul jour, voir goalDayOccurrences). */
  endDate?: string
  distanceKm?: number
  elevationM?: number
  researchProfile?: string
  researchDifficulty?: string
  researchTrainingDemands?: string
  researchFinishDefinition?: string
  /**
   * Position de CETTE occurrence dans un camp multi-jours (1-based) —
   * posée par goalDayOccurrences(), jamais par l'appelant initial. Absent
   * pour une course/cyclosportive, ou pour un camp d'un seul jour (rien à
   * distinguer d'une course dans ce cas).
   */
  campDayIndex?: number
  /** Nombre total de jours du camp — présent ssi campDayIndex l'est. */
  campDayCount?: number
}

/**
 * Expanse un objectif en une occurrence PAR JOUR réellement vécu : pour un
 * camp avec `endDate` > `anchorDate`, un jour par date du camp (inclusive),
 * chacun avec sa propre `anchorDate` (CE jour précis) + sa position
 * (campDayIndex/campDayCount) ; pour tout le reste (course/cyclosportive,
 * ou un camp dégénéré sans endDate exploitable), une seule occurrence
 * inchangée — jamais de régression pour le cas déjà construit.
 */
export function goalDayOccurrences(goal: PlanGoalForDayAnchor): PlanGoalForDayAnchor[] {
  if (goal.kind !== 'camp' || !goal.endDate || goal.endDate <= goal.anchorDate) return [goal]
  const start = new Date(`${goal.anchorDate}T00:00:00`)
  const end = new Date(`${goal.endDate}T00:00:00`)
  const dayCount = differenceInCalendarDays(end, start) + 1
  return Array.from({ length: dayCount }, (_, i) => ({
    ...goal,
    anchorDate: format(addDays(start, i), 'yyyy-MM-dd'),
    campDayIndex: i + 1,
    campDayCount: dayCount,
  }))
}

/** Les jours d'objectif (après expansion d'un camp multi-jours, voir goalDayOccurrences) dont la date tombe dans les bornes de CETTE semaine, triés par date. */
export function goalDaysWithinWeek(week: PlanWeekSkeleton, goals: PlanGoalForDayAnchor[]): PlanGoalForDayAnchor[] {
  return goals
    .flatMap((g) => goalDayOccurrences(g))
    .filter((g) => g.anchorDate >= week.startDate && g.anchorDate <= week.endDate)
    .sort((a, b) => a.anchorDate.localeCompare(b.anchorDate))
}

/**
 * Séance "jour de l'objectif" DÉTERMINISTE — jamais générée par l'IA,
 * jamais absente du plan : garantit que ce jour reste clairement marqué
 * même si le modèle n'a pas (ou mal) produit la proposition enrichie
 * correspondante (voir use-generate-week-sessions.ts, qui tente d'abord
 * d'enrichir avec la proposition de l'IA avant de retomber ici en cas
 * d'échec/d'omission). `durationMinutes: 0` est un sentinel honnête "non
 * estimé" — jamais une durée de course inventée depuis la distance (ça
 * supposerait une vitesse moyenne arbitraire). Titre suffixé "Jour N/T"
 * pour une occurrence de camp multi-jours (campDayCount > 1) — jamais pour
 * une course/cyclosportive, un seul jour n'a pas besoin d'être numéroté.
 */
export function buildGoalDayFallbackSession(goal: PlanGoalForDayAnchor): PlanWeekSessionWithValidation {
  const measures = [
    goal.distanceKm != null ? `${goal.distanceKm} km` : null,
    goal.elevationM != null ? `${goal.elevationM} m D+` : null,
  ].filter((v): v is string => v != null)
  const isMultiDayCamp = goal.campDayCount != null && goal.campDayCount > 1
  const dayLabel = isMultiDayCamp ? ` — Jour ${goal.campDayIndex}/${goal.campDayCount}` : ''
  const dayPhrase = isMultiDayCamp ? `Jour ${goal.campDayIndex}/${goal.campDayCount} du camp` : "Jour de l'objectif"
  return {
    sessionKind: 'cycling',
    title: `${goal.eventName}${dayLabel}`,
    sportType: 'Ride',
    durationMinutes: 0,
    intensityLabel: GOAL_KIND_LABELS[goal.kind],
    rationale:
      measures.length > 0
        ? `${dayPhrase} — ${measures.join(', ')}. Pas de proposition de rythme disponible pour cette édition.`
        : `${dayPhrase}. Pas de proposition de rythme disponible pour cette édition.`,
    isGoalDay: true,
    goalEventName: goal.eventName,
    // Jamais `campDayIndex: undefined` explicite — Firestore updateDoc
    // rejette les valeurs undefined explicites (même piège déjà documenté
    // pour strengthValidation plus haut dans ce fichier) ; spread
    // conditionnel plutôt qu'une clé toujours présente mais parfois vide.
    ...(goal.campDayIndex != null ? { campDayIndex: goal.campDayIndex, campDayCount: goal.campDayCount } : {}),
    date: goal.anchorDate,
  }
}

/**
 * Garde-fou déterministe POUR la périodisation multi-objectifs — même
 * discipline que flagFtpTestWeek()/stripWeekdayMentions() : une instruction
 * de prompt seule ("affûte avant CHAQUE objectif") reste une préférence que
 * le modèle peut ignorer, jamais une garantie, donc un filet de sécurité
 * déterministe EN PLUS. Pour chaque objectif daté dont l'échéance tombe
 * dans la fenêtre du plan généré, vérifie que la semaine qui la contient OU
 * celle juste avant est en phase 'taper'/'peak' — sinon, une chaîne
 * d'avertissement honnête (jamais une correction automatique : retoucher la
 * périodisation choisie par l'IA serait un second auteur qui contredit le
 * premier, pas une correction d'un fait objectif comme une date). Un
 * objectif dont l'échéance tombe APRÈS la dernière semaine du plan est
 * silencieusement ignoré ici — hors de portée de CE plan, le prompt
 * instruit déjà le modèle de simplement le mentionner dans warnings plutôt
 * que d'y forcer un affûtage prématuré.
 */
export function checkGoalTapering(weeks: PlanWeek[], goals: PlanGoalForTapering[]): string[] {
  if (weeks.length === 0) return []
  const lastWeek = weeks[weeks.length - 1]
  const warnings: string[] = []
  for (const goal of goals) {
    if (goal.anchorDate > lastWeek.endDate) continue
    const weekIndex = weeks.findIndex((w) => goal.anchorDate >= w.startDate && goal.anchorDate <= w.endDate)
    if (weekIndex === -1) continue // avant le début du plan — ne devrait pas arriver, upcomingGoals() filtre déjà
    const week = weeks[weekIndex]
    const prevWeek = weekIndex > 0 ? weeks[weekIndex - 1] : null
    const isTaperish = (p: PlanPhase | undefined) => p === 'taper' || p === 'peak'
    if (!isTaperish(week.phase) && !isTaperish(prevWeek?.phase)) {
      warnings.push(
        `${goal.eventName} tombe en semaine ${week.weekNumber} (phase "${PHASE_LABELS[week.phase]}") — vérifiez que l'affûtage prévu avant cet objectif est suffisant.`
      )
    }
  }
  return warnings
}

/**
 * ⚠️ Reversal conscient du choix documenté ci-dessus pour checkGoalTapering
 * ("jamais une correction automatique") — retour utilisateur explicite :
 * "tu dois avoir le pic le 14 mars", pas seulement un avertissement si ce
 * n'est pas le cas. Pour chaque objectif daté, force la phase de la
 * semaine qui CONTIENT littéralement l'échéance à 'peak' si elle n'est pas
 * déjà 'taper'/'peak' — jamais retouchée si déjà correcte (une semaine
 * 'taper' reste 'taper', tout aussi légitime pour un jour J). Ne touche
 * JAMAIS les semaines précédentes : l'affûtage qui y mène reste piloté par
 * le prompt (trainingPlanGeneration) + checkGoalTapering ci-dessus, qui
 * continue de tourner en complément (son avertissement ne se déclenchera
 * simplement plus jamais pour LA semaine de l'objectif elle-même, cette
 * garantie l'ayant déjà rendue taper/peak par construction — il reste utile
 * pour la semaine PRÉCÉDENTE, non retouchée ici). Un objectif dont
 * l'échéance tombe après la dernière semaine du plan est ignoré, même
 * raison que checkGoalTapering.
 */
export function enforceGoalWeekPhase(weeks: PlanWeek[], goals: PlanGoalForTapering[]): PlanWeek[] {
  if (weeks.length === 0) return weeks
  const lastWeek = weeks[weeks.length - 1]
  const forcedEventNamesByWeekIndex = new Map<number, string[]>()

  for (const goal of goals) {
    if (goal.anchorDate > lastWeek.endDate) continue
    const weekIndex = weeks.findIndex((w) => goal.anchorDate >= w.startDate && goal.anchorDate <= w.endDate)
    if (weekIndex === -1) continue
    if (weeks[weekIndex].phase === 'taper' || weeks[weekIndex].phase === 'peak') continue
    const existing = forcedEventNamesByWeekIndex.get(weekIndex) ?? []
    forcedEventNamesByWeekIndex.set(weekIndex, [...existing, goal.eventName])
  }

  if (forcedEventNamesByWeekIndex.size === 0) return weeks

  return weeks.map((w, i) => {
    const eventNames = forcedEventNamesByWeekIndex.get(i)
    if (!eventNames) return w
    const note = `Phase forcée à "Pic" pour correspondre au jour de ${eventNames.join(' / ')}.`
    // Phase 0 (revue UX/engine §1.1) : `focus` a été écrit par l'IA pour la
    // phase D'ORIGINE de cette semaine (ex. "Reprise progressive modérée",
    // une phase 'build') — le laisser intact après avoir forcé `phase` à
    // 'peak' ci-dessus produirait exactement l'auto-contradiction observée
    // par la revue ("Taper Calpe... 4.7h" affiché sous un badge "Pic").
    // Réécrit déterministiquement (jamais un appel IA ici —
    // enforceGoalWeekPhase reste une fonction pure, sans effet de bord) pour
    // que le focus affiché corresponde toujours à la phase réellement
    // stockée. targetWeeklyMinutes n'est volontairement PAS retouché ici :
    // un plancher de volume propre à un CAMP (par opposition à un simple
    // jour de course/cyclosportive) a besoin de connaître sa durée
    // (`goalDayOccurrences`) pour être honnête — reste Phase 1 (nouvelle
    // valeur 'camp' de PlanPhase), pas glissé dans ce correctif Phase 0.
    const focus = `Semaine de ${eventNames.join(' / ')} — phase "Pic", priorité à l'objectif.`
    return { ...w, phase: 'peak', focus, notes: w.notes ? `${w.notes} ${note}` : note }
  })
}

// ── Distance réelle à l'objectif — garde-fou déterministe (notes
// incohérentes) ──────────────────────────────────────────────────────
//
// Retour utilisateur, capture d'écran à l'appui : la semaine CONTENANT
// l'objectif daté ("Millars", 14 mars) affichait dans ses `notes` générées
// par l'IA "(2-3 sem avant)" — alors que cette semaine EST la semaine de
// l'objectif (0 semaine avant) — et les semaines SUIVANTES
// (chronologiquement APRÈS la course) affichaient "1-2 sem avant"/"3-4
// jours avant 14 mar" — l'inverse de leur vraie position. `notes`
// (PlanWeekContent.notes) est du texte libre généré UNE SEULE FOIS à la
// création du plan (trainingPlanGeneration), jamais vérifié contre les
// vraies dates par aucun garde-fou — exactement le même défaut déjà
// corrigé une fois pour les jours de semaine dans les titres
// (stripWeekdayMentions), jamais étendu à ce cas-ci. Plutôt que de tenter
// de corriger/retirer ce texte libre (un pari fragile, deviner depuis du
// texte quel segment serait une framing de date erronée), une distance
// réelle est calculée séparément ET affichée à côté — l'UI n'a plus jamais
// besoin de faire confiance au phrasé du modèle pour ce point précis.

export interface GoalProximityBadge {
  eventName: string
  relation: 'before' | 'during' | 'after'
  /** Toujours positif — 0 pour 'during'. */
  days: number
  label: string
}

/**
 * Distance réelle (jours) entre une semaine et UN objectif daté. 'during'
 * si l'échéance tombe dans la semaine (jamais "X semaines avant" dans ce
 * cas, qui serait faux) ; sinon la distance depuis le bord de semaine le
 * plus proche de l'échéance (toujours positive).
 */
export function describeGoalProximity(week: PlanWeekSkeleton, goal: PlanGoalForTapering): GoalProximityBadge {
  const { eventName, anchorDate } = goal
  if (anchorDate >= week.startDate && anchorDate <= week.endDate) {
    return { eventName, relation: 'during', days: 0, label: `Semaine de ${eventName}` }
  }
  if (anchorDate > week.endDate) {
    const days = differenceInCalendarDays(new Date(`${anchorDate}T00:00:00`), new Date(`${week.endDate}T00:00:00`))
    return { eventName, relation: 'before', days, label: `J-${days} avant ${eventName}` }
  }
  const days = differenceInCalendarDays(new Date(`${week.startDate}T00:00:00`), new Date(`${anchorDate}T00:00:00`))
  return { eventName, relation: 'after', days, label: `J+${days} après ${eventName}` }
}

/** L'objectif daté le plus proche de cette semaine (distance minimale) parmi plusieurs — null sans objectif daté fourni. */
export function nearestGoalProximityForWeek(week: PlanWeekSkeleton, goals: PlanGoalForTapering[]): GoalProximityBadge | null {
  let best: GoalProximityBadge | null = null
  for (const goal of goals) {
    const candidate = describeGoalProximity(week, goal)
    if (!best || candidate.days < best.days) best = candidate
  }
  return best
}

// ── Barre de phases (restructuration lifecycle-ui-reference.html, voir
// CLAUDE.md "Refonte UI/IA... Work Package D") ──────────────────────────
//
// La référence montre une seule barre colorée pour tout le plan : des
// segments larges proportionnellement au nombre de semaines qu'ils
// couvrent (flex:N), un par RUN de semaines consécutives de même phase —
// jamais une pastille par semaine individuelle (déjà couvert ailleurs,
// voir plan-overview-grid.tsx/WeekRow). Une semaine marquée
// `recommendedFtpTest` (flagFtpTestWeek ci-dessus) casse toujours le run
// en cours et forme son propre segment "Test", même si sa vraie phase
// (base/build) serait identique à ses voisines — le test FTP est une
// semaine à part entière dans la narration du plan, jamais fondue dans
// sa phase sous-jacente.

export interface PlanPhaseSegment {
  phase: PlanPhase
  isTest: boolean
  weekCount: number
  startWeekNumber: number
  endWeekNumber: number
  /** Vrai si la semaine en cours (currentWeekNumber) tombe dans ce segment. */
  isCurrent: boolean
}

export function buildPhaseSegments(weeks: PlanWeek[], currentWeekNumber: number | null): PlanPhaseSegment[] {
  const segments: PlanPhaseSegment[] = []
  for (const w of weeks) {
    const isTest = w.recommendedFtpTest === true
    const isCurrentWeek = currentWeekNumber === w.weekNumber
    const last = segments.at(-1)
    if (last && !isTest && !last.isTest && last.phase === w.phase) {
      last.weekCount += 1
      last.endWeekNumber = w.weekNumber
      if (isCurrentWeek) last.isCurrent = true
    } else {
      segments.push({
        phase: w.phase,
        isTest,
        weekCount: 1,
        startWeekNumber: w.weekNumber,
        endWeekNumber: w.weekNumber,
        isCurrent: isCurrentWeek,
      })
    }
  }
  return segments
}

/**
 * Un segment d'une seule semaine est souvent trop étroit (flex:1 parmi
 * des segments de 2-3 semaines) pour afficher le libellé complet de
 * PHASE_LABELS sans déborder — Récupération/Développement abrégés en
 * "R"/"B" dans ce seul cas, exactement l'abréviation déjà observée dans
 * la référence pour une sliver d'une semaine. Base/Pic/Affûtage restent
 * déjà assez courts pour ne jamais avoir besoin d'abréviation.
 */
const SINGLE_WEEK_PHASE_ABBREVIATION: Partial<Record<PlanPhase, string>> = {
  recovery: 'R',
  build: 'B',
}

export function phaseSegmentLabel(segment: PlanPhaseSegment): string {
  if (segment.isTest) return 'Test'
  const abbreviation = segment.weekCount === 1 ? SINGLE_WEEK_PHASE_ABBREVIATION[segment.phase] : undefined
  return abbreviation ?? PHASE_LABELS[segment.phase]
}
