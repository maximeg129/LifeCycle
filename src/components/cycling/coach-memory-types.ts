import { Timestamp } from 'firebase/firestore'

// ── Firestore document shapes (client-side, ids added by useCollection/useDoc) ──

export type InjuryStatus = 'active' | 'resolved'

export interface Injury {
  userId: string
  bodyRegion: string
  severity: number // 1 (légère) – 5 (sévère)
  status: InjuryStatus
  startDate: string // ISO date, yyyy-MM-dd
  description: string
  physioInstructions: string
  createdAt: Timestamp
}

export interface CoachLifestyle {
  stress?: string
  sleepHabits?: string
  workConstraints?: string
  notes?: string
  updatedAt?: unknown
}

// Retour utilisateur : "le plan peux avoir plusieurs objectif... camp
// d'entrainement [dates, longueur, dénivelé, lien]... course/cyclosportive
// [dates, dénivelé]... l'amelioration d'une qualité tel que VO2 max,
// grimpeur, sprinter." Chantier "Gestion du plan — objectifs multi-saison",
// Phase A (modèle de données + CRUD) — voir CLAUDE.md pour le détail des
// 4 phases. `kind`/les champs structurés ci-dessous sont tous optionnels
// pour rester rétrocompatibles avec tout objectif créé avant ce chantier.
export type GoalKind = 'race' | 'cyclosportive' | 'camp' | 'quality'

export const GOAL_KIND_LABELS: Record<GoalKind, string> = {
  race: 'Course',
  cyclosportive: 'Cyclosportive',
  camp: "Camp d'entraînement",
  quality: 'Objectif de qualité',
}

/** "Qualité à améliorer" plutôt qu'un événement daté — pas de date, un objectif continu qui doit se refléter dans le plan tant qu'il reste actif. */
export type QualityFocus = 'vo2max' | 'climbing' | 'sprint' | 'endurance' | 'threshold'

export const QUALITY_FOCUS_LABELS: Record<QualityFocus, string> = {
  vo2max: 'VO2max',
  climbing: 'Grimpeur',
  sprint: 'Sprinteur',
  endurance: 'Endurance',
  threshold: 'Seuil',
}

export interface CoachGoal {
  userId: string
  /** Absent = 'race' — tout objectif créé avant ce chantier. */
  kind?: GoalKind
  eventName: string
  /**
   * race/cyclosportive : la date de l'événement. camp : la date de DÉBUT
   * (voir endDate). quality : absent — un objectif de qualité n'a pas de
   * date, c'est un focus continu, jamais une échéance à atteindre.
   */
  eventDate?: string // ISO date, yyyy-MM-dd
  /** camp uniquement : date de fin du camp. */
  endDate?: string
  /** race/cyclosportive/camp : distance totale (km), optionnelle — jamais une estimation inventée si l'athlète ne la connaît pas. */
  distanceKm?: number
  /** race/cyclosportive/camp : dénivelé positif total (m), optionnel, même discipline. */
  elevationM?: number
  /** Lien vers le site de l'événement/du camp, pour que le coach IA aille s'y renseigner (voir researchSummary, Phase B du même chantier). */
  externalUrl?: string
  /** Résumé rédigé par l'IA à partir d'externalUrl (Phase B) — jamais généré sans un vrai fetch de la page, voir research-goal-link-flow.ts. */
  researchSummary?: string
  /** yyyy-MM-dd — quand researchSummary a été produit pour la dernière fois, pour que l'UI propose de le rafraîchir plutôt que de le considérer périmé silencieusement. */
  researchedAt?: string
  // ── "Vision de coach" — retour utilisateur : "difficultés, profil, charge
  // de travail, objectif final, points d'attention... une analyse complète"
  // (research-goal-link-flow.ts). Absents sur tout objectif analysé avant
  // ce chantier (seuls researchSummary/researchedAt existaient) — l'UI
  // (coach-memory-tab.tsx) garde chaque section masquée si absente.
  /** Profil du parcours (terrain, répartition du dénivelé, altitude...) — null/absent si la page n'en dit rien de concret. */
  researchProfile?: string
  /** Principales difficultés de l'épreuve, déductibles des faits réels de la page. */
  researchDifficulty?: string
  /** Analyse de coach : ce que cette épreuve demande comme capacités à l'entraînement — toujours renseigné dès qu'une recherche a tourné (jamais null côté flow), absent seulement sur une analyse antérieure à ce chantier. */
  researchTrainingDemands?: string
  /** Ce que signifie concrètement terminer/réussir cette épreuve (barrière horaire, sommet, catégorie...). */
  researchFinishDefinition?: string
  /** Points de vigilance concrets et spécifiques à cette épreuve précise — jamais un conseil générique. */
  researchAttentionPoints?: string[]
  /** quality uniquement : la qualité physique visée. */
  qualityFocus?: QualityFocus
  targetOutcome: string
  priority: number // 1 (prioritaire) – 3 (secondaire)
  createdAt: Timestamp
}

export interface CoachFacts {
  items: string[]
  updatedAt?: unknown
}

export const INJURY_STATUS_LABELS: Record<InjuryStatus, string> = {
  active: 'Active',
  resolved: 'Résolue',
}

export const GOAL_PRIORITY_LABELS: Record<number, string> = {
  1: 'Prioritaire',
  2: 'Secondaire',
  3: 'Optionnel',
}

// ── Pure helpers (unit-tested, no Firebase deps) ─────────────────────────

export function countActiveInjuries(injuries: Pick<Injury, 'status'>[]): number {
  return injuries.filter((i) => i.status === 'active').length
}

/** Absent `kind` means a goal created before this field existed — toujours traité comme 'race' (un événement daté), jamais un objectif de qualité par défaut. */
export function resolvedGoalKind(goal: Pick<CoachGoal, 'kind'>): GoalKind {
  return goal.kind ?? 'race'
}

/** Un objectif de qualité (VO2max/grimpeur/sprinteur...) n'a jamais de date — un focus continu, pas une échéance. */
export function isQualityGoal(goal: Pick<CoachGoal, 'kind'>): boolean {
  return resolvedGoalKind(goal) === 'quality'
}

/**
 * Date d'ancrage pour la périodisation/le tri — la date de l'événement pour
 * une course/cyclosportive, la date de DÉBUT pour un camp, `null` pour un
 * objectif de qualité (jamais une date inventée pour en faire un
 * événement). Jamais déduite autrement que des deux champs eux-mêmes.
 */
export function goalAnchorDate(goal: Pick<CoachGoal, 'kind' | 'eventDate'>): string | null {
  if (isQualityGoal(goal)) return null
  return goal.eventDate ?? null
}

/** Upcoming DATED goals (eventDate >= todayIso), soonest first — un objectif de qualité n'a pas de date, il n'est donc jamais "à venir" au sens de cette fonction (voir goalAnchorDate). */
export function upcomingGoals<T extends Pick<CoachGoal, 'kind' | 'eventDate'>>(goals: T[], todayIso: string): T[] {
  return goals
    .filter((g) => {
      const anchor = goalAnchorDate(g)
      return anchor != null && anchor >= todayIso
    })
    .sort((a, b) => (goalAnchorDate(a) as string).localeCompare(goalAnchorDate(b) as string))
}

/**
 * Tous les objectifs pour affichage : les objectifs datés d'abord (du plus
 * proche au plus lointain, qu'ils soient passés ou futurs), puis les
 * objectifs de qualité (sans date) à la fin — jamais mélangés par hasard
 * d'ordre d'insertion.
 */
export function sortGoalsForDisplay<T extends Pick<CoachGoal, 'kind' | 'eventDate'>>(goals: T[]): T[] {
  return [...goals].sort((a, b) => {
    const da = goalAnchorDate(a)
    const dbAnchor = goalAnchorDate(b)
    if (da == null && dbAnchor == null) return 0
    if (da == null) return 1
    if (dbAnchor == null) return -1
    return da.localeCompare(dbAnchor)
  })
}

export function hasLifestyleContent(lifestyle: CoachLifestyle | null | undefined): boolean {
  if (!lifestyle) return false
  return !!(lifestyle.stress || lifestyle.sleepHabits || lifestyle.workConstraints || lifestyle.notes)
}
