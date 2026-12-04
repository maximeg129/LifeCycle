// ── Historique d'entraînement récent (90j) — contexte pour la génération du plan ──
//
// Retour utilisateur : "il sera valuable pour l'IA de d'abord faire une
// analyse coach détaillée des (3 mois?) d'activités stockées sur
// Intervals.icu — performance, intervalles, quantité, et toute autre
// donnée utile à la préparation du plan." `trainingPlanGeneration` ne
// recevait jusqu'ici que l'instantané du jour (CTL/ATL/TSB/FTP, voir
// `training` dans use-training-plan.ts) — jamais la TRAJECTOIRE réelle des
// 90 derniers jours (le volume a-t-il augmenté/diminué, quelle proportion
// de temps en zones intenses, quelle sortie la plus longue...).
//
// Portée volontairement MACRO, pas une analyse sortie par sortie : à ce
// niveau (périodisation de plusieurs mois), une analyse approfondie de
// CHAQUE sortie (flux watts/FC seconde par seconde, durabilité,
// découplage...) serait à la fois hors de portée (90 jours × un flux par
// sortie = potentiellement des centaines d'appels réseau) et hors sujet —
// c'est déjà le rôle de `rideAnalysis` (une sortie à la fois, depuis le
// Journal). Ici, seuls les champs DÉJÀ chargés en liste (jamais un flux,
// jamais un fetch supplémentaire — `useActivities()` lit un contexte déjà
// synchronisé sur `ACTIVITIES_WINDOW_DAYS = 90`, voir use-intervals.tsx)
// sont agrégés — même discipline que `summarizeRecentSessions`
// (daily-workout-types.ts, fenêtre de 7 jours) et `completedRideZone`
// (plan-calendar-types.ts), étendue à une fenêtre plus large et réduite à
// des agrégats plutôt qu'une liste brute (90 lignes dans un prompt serait
// illisible/coûteux — une liste de 7 reste la bonne granularité pour "qu'ai-
// je fait récemment", ce fichier répond à "comment ai-je globalement
// entraîné ces 3 derniers mois").
//
// Musculation (`isReimportedStrengthActivityType`) explicitement exclue de
// l'agrégat — même raison que use-governor.ts : ce résumé nourrit la
// périodisation CYCLISTE (%FTP, zones Coggan), une séance de force n'a pas
// sa place dans ce calcul.

import { subDays, format, differenceInCalendarDays } from 'date-fns'
import { bestRpe, isReimportedStrengthActivityType, type RpeFieldsLike, type SportTypeFieldsLike } from '@/lib/intervals-api'
import { completedRideZone, type CompletedRideIntensityInput } from './plan-calendar-types'
import { mondayOf } from './load-types'

export interface TrainingHistoryActivityLike extends CompletedRideIntensityInput, RpeFieldsLike, SportTypeFieldsLike {
  start_date_local?: string | null
  moving_time?: number | null
  feel?: number | null
}

export interface TrainingHistorySummary {
  windowDays: number
  activityCount: number
  totalHours: number
  avgWeeklyHours: number
  /** null si aucune sortie n'a de durée exploitable. */
  longestRideHours: number | null
  /** Nombre de sorties classées Seuil (Z4) ou au-dessus — completedRideZone(), jamais une deuxième échelle. */
  highIntensityCount: number
  /** % du temps total (des sorties classables) passé dans chaque zone 1-7 — null si aucune sortie n'a pu être classée (FTP ou puissance manquante). */
  zoneTimePct: Partial<Record<number, number>> | null
  /** 1ère vs 2e moitié de la fenêtre, par volume (minutes) — null si les deux moitiés sont vides. */
  volumeTrend: 'increasing' | 'decreasing' | 'stable' | null
  /** Moyenne du RPE (1-10) des sorties qui en portent un — null si aucune. */
  avgRpe: number | null
  /** % des sorties qui portent un RPE OU un Feel Intervals.icu — un signal de complétude des données, pas de performance. null sans aucune sortie. */
  ratedSessionsPct: number | null
}

// Seuil plat, convention produit/UX — pas une valeur sourcée (même statut
// que READINESS_TREND_FULL_SWING_PCT/SEVERE_WIND_THRESHOLD_KMH ailleurs
// dans ce projet) : en-dessous, le volume est jugé "stable" plutôt que de
// faire basculer le verdict sur un bruit normal de semaine à semaine.
const VOLUME_TREND_THRESHOLD_PCT = 15

/**
 * Agrège les sorties vélo (musculation exclue) des `windowDays` derniers
 * jours avant `referenceDateStr` (yyyy-MM-dd, inclus) en un résumé macro —
 * voir le commentaire de fichier pour le raisonnement complet.
 */
export function buildTrainingHistorySummary(
  activities: TrainingHistoryActivityLike[],
  ftp: number | null | undefined,
  referenceDateStr: string,
  windowDays = 90
): TrainingHistorySummary {
  const referenceDate = new Date(`${referenceDateStr}T00:00:00`)
  const oldestIso = format(subDays(referenceDate, windowDays), 'yyyy-MM-dd')
  const midIso = format(subDays(referenceDate, Math.floor(windowDays / 2)), 'yyyy-MM-dd')

  const minutesOf = (a: TrainingHistoryActivityLike): number => (a.moving_time != null ? a.moving_time / 60 : 0)

  const rides = activities.filter((a) => {
    if (isReimportedStrengthActivityType(a)) return false
    const d = a.start_date_local?.slice(0, 10)
    return !!d && d >= oldestIso && d <= referenceDateStr
  })

  const activityCount = rides.length
  const totalMinutes = rides.reduce((sum, a) => sum + minutesOf(a), 0)
  const totalHours = Math.round((totalMinutes / 60) * 10) / 10
  const avgWeeklyHours = windowDays > 0 ? Math.round((totalHours / (windowDays / 7)) * 10) / 10 : 0

  const longestMinutes = rides.reduce((max, a) => Math.max(max, minutesOf(a)), 0)
  const longestRideHours = longestMinutes > 0 ? Math.round((longestMinutes / 60) * 10) / 10 : null

  const zoneMinutes = new Map<number, number>()
  let classifiedMinutes = 0
  let highIntensityCount = 0
  for (const a of rides) {
    const zone = completedRideZone(a, ftp)
    if (!zone) continue
    const minutes = minutesOf(a)
    zoneMinutes.set(zone.zone, (zoneMinutes.get(zone.zone) ?? 0) + minutes)
    classifiedMinutes += minutes
    if (zone.zone >= 4) highIntensityCount += 1
  }
  const zoneTimePct =
    classifiedMinutes > 0
      ? Object.fromEntries([...zoneMinutes.entries()].map(([zone, minutes]) => [zone, Math.round((minutes / classifiedMinutes) * 100)]))
      : null

  const firstHalfMinutes = rides
    .filter((a) => (a.start_date_local?.slice(0, 10) ?? '') < midIso)
    .reduce((sum, a) => sum + minutesOf(a), 0)
  const secondHalfMinutes = rides
    .filter((a) => (a.start_date_local?.slice(0, 10) ?? '') >= midIso)
    .reduce((sum, a) => sum + minutesOf(a), 0)
  let volumeTrend: TrainingHistorySummary['volumeTrend'] = null
  if (firstHalfMinutes > 0 || secondHalfMinutes > 0) {
    const base = Math.max(firstHalfMinutes, secondHalfMinutes, 1)
    const deltaPct = ((secondHalfMinutes - firstHalfMinutes) / base) * 100
    volumeTrend = deltaPct > VOLUME_TREND_THRESHOLD_PCT ? 'increasing' : deltaPct < -VOLUME_TREND_THRESHOLD_PCT ? 'decreasing' : 'stable'
  }

  const rpes = rides.map((a) => bestRpe(a)).filter((r): r is number => r != null)
  const avgRpe = rpes.length > 0 ? Math.round((rpes.reduce((s, r) => s + r, 0) / rpes.length) * 10) / 10 : null

  const ratedCount = rides.filter((a) => bestRpe(a) != null || a.feel != null).length
  const ratedSessionsPct = activityCount > 0 ? Math.round((ratedCount / activityCount) * 100) : null

  return {
    windowDays,
    activityCount,
    totalHours,
    avgWeeklyHours,
    longestRideHours,
    highIntensityCount,
    zoneTimePct,
    volumeTrend,
    avgRpe,
    ratedSessionsPct,
  }
}

/**
 * Même agrégat que `buildTrainingHistorySummary`, mais borné à la semaine
 * calendaire EN COURS (lundi → aujourd'hui inclus, même convention que
 * `buildPlanWeekSkeleton`/`mondayOf`) — retour utilisateur : "l'agent...
 * pick up... la last training, including those of the current week."
 * `buildTrainingHistorySummary` (90j) couvre déjà techniquement la semaine
 * en cours dans son agrégat, mais la noie dans 3 mois de moyenne ; ce
 * helper isole EXACTEMENT "qu'ai-je fait depuis lundi" — même fonction,
 * juste une fenêtre plus courte, jamais un deuxième calcul.
 */
export function currentWeekTrainingSummary(
  activities: TrainingHistoryActivityLike[],
  ftp: number | null | undefined,
  todayIso: string
): TrainingHistorySummary {
  const monday = mondayOf(todayIso)
  const daysSinceMonday = differenceInCalendarDays(new Date(`${todayIso}T00:00:00`), new Date(`${monday}T00:00:00`)) + 1
  return buildTrainingHistorySummary(activities, ftp, todayIso, daysSinceMonday)
}

/**
 * Texte compact pour le prompt — omet volontairement `volumeTrend`
 * (1ère vs 2e moitié de 1-7 jours n'a pas de sens) et `ratedSessionsPct`
 * (peu utile sur si peu de sorties), contrairement à
 * `formatTrainingHistoryForPrompt` (fenêtre de 90j).
 */
export function formatCurrentWeekForPrompt(summary: TrainingHistorySummary): string {
  if (summary.activityCount === 0) {
    return "Aucune sortie vélo réalisée cette semaine (depuis lundi) pour l'instant."
  }
  const lines = [
    `${summary.activityCount} sortie(s) cette semaine (depuis lundi), ${summary.totalHours}h au total.`,
    summary.zoneTimePct != null
      ? `Répartition par zone : ${Object.entries(summary.zoneTimePct)
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([zone, pct]) => `Z${zone} ${pct}%`)
          .join(', ')} — ${summary.highIntensityCount} sortie(s) en zone Seuil (Z4) ou au-dessus.`
      : null,
    summary.avgRpe != null ? `RPE moyen : ${summary.avgRpe}/10.` : null,
  ].filter((l): l is string => l != null)
  return lines.join(' ')
}

const VOLUME_TREND_LABELS: Record<NonNullable<TrainingHistorySummary['volumeTrend']>, string> = {
  increasing: 'en hausse',
  decreasing: 'en baisse',
  stable: 'stable',
}

/**
 * Texte prêt pour le prompt de trainingPlanGeneration — un seul bloc
 * compact, jamais une métrique omise silencieusement remplacée par une
 * valeur devinée (voir chaque `null` géré explicitement ci-dessous).
 */
export function formatTrainingHistoryForPrompt(summary: TrainingHistorySummary): string {
  if (summary.activityCount === 0) {
    return `Aucune sortie vélo enregistrée sur les ${summary.windowDays} derniers jours — pas d'historique récent à prendre en compte, base la progression uniquement sur CTL/ATL/TSB/FTP fournis ci-dessous.`
  }
  const lines = [
    `${summary.activityCount} sorties sur les ${summary.windowDays} derniers jours, ${summary.totalHours}h au total (~${summary.avgWeeklyHours}h/semaine en moyenne réelle).`,
    summary.longestRideHours != null ? `Sortie la plus longue : ${summary.longestRideHours}h.` : null,
    summary.volumeTrend != null
      ? `Tendance de volume (2e moitié vs 1ère moitié de la fenêtre) : ${VOLUME_TREND_LABELS[summary.volumeTrend]}.`
      : null,
    summary.zoneTimePct != null
      ? `Répartition du temps par zone : ${Object.entries(summary.zoneTimePct)
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([zone, pct]) => `Z${zone} ${pct}%`)
          .join(', ')} — ${summary.highIntensityCount} sortie(s) en zone Seuil (Z4) ou au-dessus.`
      : 'Répartition par zone non calculable (FTP ou puissance manquante sur ces sorties).',
    summary.avgRpe != null ? `RPE moyen déclaré sur ces sorties : ${summary.avgRpe}/10.` : null,
    summary.ratedSessionsPct != null ? `${summary.ratedSessionsPct}% de ces sorties portent un RPE ou un ressenti renseigné.` : null,
  ].filter((l): l is string => l != null)
  return lines.join(' ')
}
