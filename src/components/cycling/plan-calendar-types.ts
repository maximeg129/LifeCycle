// ── Vue calendrier du plan d'entraînement — logique pure ────────────────
//
// Retour utilisateur, capture d'écran (export PDF de l'app) à l'appui :
// "c'est pas idéal encore des long scroll beaucoup d'info et on peut se
// perdre, et si on faisait une calendar view? un peu à l'exemple de
// intervals... en donnant un visual de l'activité (avec zone de
// puissance/couleurs) etc pour que l'athlète sache ce qu'il a à faire."
// Remplace la longue liste verticale de cartes-semaine (12 semaines
// empilées, chacune développable) par une vue calendrier : une grille
// compacte du plan entier pour l'orientation + une vue semaine détaillée,
// chaque jour coloré selon l'intensité de sa séance.
//
// ⚠️ Décision consciente sur la source des couleurs : les vraies zones de
// puissance seconde-par-seconde (computePowerZoneDistribution,
// ride-analysis-types.ts) exigent le flux détaillé d'UNE activité — un
// fetch réseau à part entière (voir /api/intervals/activities/[id]),
// coûteux à répéter pour chaque jour d'un calendrier de plusieurs semaines.
// Cette vue reste donc sur des données déjà chargées en masse (liste
// d'activités, sans flux) : `icu_intensity` (Intensity Factor déjà calculé
// par Intervals.icu = NP/FTP) pour une sortie RÉALISÉE, ou le script
// structuré déjà généré par l'IA pour une séance PLANIFIÉE — jamais un flux
// re-téléchargé pour l'occasion. Le détail par seconde reste consultable en
// ouvrant la sortie (RideAnalysisDialog, déjà existant), pas dupliqué ici.

import { addDays, differenceInCalendarDays, format } from 'date-fns'
import { POWER_ZONES } from '@/components/coach/ride-analysis-types'
import { bestAverageWatts, type PowerFieldsLike, type IntervalsActivity } from '@/lib/intervals-api'
import type { PlanGoalForTapering, PlanWeekSessionWithValidation, SessionCompletion } from './training-plan-types'

export interface WorkoutProfileStep {
  durationSeconds: number
  /** Milieu de la fourchette cible %FTP de cette étape (ex. "95-105%" → 100). */
  pctFtp: number
  /**
   * Bornes réelles de la fourchette cible (ex. "95-105%" → 95/105 ; une
   * cible à valeur unique comme "55%" → 55/55) — retour utilisateur :
   * "est-ce que les intervalles sont bien respectés ?" (voir "Analyse de
   * sortie : respect des intervalles" dans CLAUDE.md). `pctFtp` (le
   * milieu) reste inchangé pour tous les usages existants (couleur de
   * zone, hauteur de barre) ; ces deux champs ne servent qu'au
   * rapprochement réalisé/prévu, qui a besoin du VRAI intervalle cible,
   * pas d'un point unique. Optionnels — toujours posés par
   * `parseStructuredWorkoutProfile` ci-dessous, mais un step construit à
   * la main ailleurs (tests, `workoutProfileBars`/`averageIntensityPct`
   * qui n'ont besoin que de `pctFtp`) n'a pas à les fournir ;
   * `computeIntervalAdherence` (interval-adherence-types.ts) retombe sur
   * `pctFtp` pour les deux bornes si absents.
   */
  pctFtpLow?: number
  pctFtpHigh?: number
}

const STEP_LINE_RE = /^-\s*(\d+(?:\.\d+)?)\s*(s|m|h)\b.*?(\d+(?:\.\d+)?)\s*(?:-\s*(\d+(?:\.\d+)?))?\s*%/i
const SECTION_REPEAT_RE = /(\d+)\s*x\s*$/i

function toSeconds(value: number, unit: string): number {
  const u = unit.toLowerCase()
  if (u === 'h') return value * 3600
  if (u === 'm') return value * 60
  return value
}

/**
 * Parse un script au format "workout builder" Intervals.icu (voir
 * STRUCTURED_WORKOUT_SYNTAX, structured-workout-syntax.ts) en une liste
 * plate d'étapes avec leur cible %FTP — pour dessiner une petite barre de
 * profil d'intensité par séance planifiée (plan-week-calendar.tsx). Ne
 * lève jamais d'exception : une ligne/section illisible (ex. une cible en
 * watts absolus plutôt qu'en %, cas rare documenté dans le prompt IA) est
 * simplement ignorée plutôt que de faire échouer tout le rendu du
 * calendrier — le script original envoyé à Intervals.icu reste la seule
 * source de vérité, ceci n'est qu'un aperçu visuel dégradable.
 */
export function parseStructuredWorkoutProfile(script: string | undefined | null): WorkoutProfileStep[] {
  if (!script) return []
  const steps: WorkoutProfileStep[] = []
  const sections = script.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean)
  for (const section of sections) {
    const lines = section.split('\n').map((l) => l.trim()).filter(Boolean)
    if (lines.length === 0) continue
    const repeatMatch = lines[0].match(SECTION_REPEAT_RE)
    const repeatCount = repeatMatch ? Math.max(1, Number(repeatMatch[1])) : 1
    const blockSteps: WorkoutProfileStep[] = []
    for (const line of lines.slice(1)) {
      if (!line.startsWith('-')) continue
      const m = line.match(STEP_LINE_RE)
      if (!m) continue
      const durationSeconds = toSeconds(Number(m[1]), m[2])
      const lo = Number(m[3])
      const hi = m[4] != null ? Number(m[4]) : lo
      blockSteps.push({ durationSeconds, pctFtp: (lo + hi) / 2, pctFtpLow: lo, pctFtpHigh: hi })
    }
    for (let i = 0; i < repeatCount; i++) steps.push(...blockSteps)
  }
  return steps
}

/** Intensité moyenne (%FTP), pondérée par la durée de chaque étape — pour un badge/pastille à une seule couleur quand la place manque pour la barre de profil complète. Null pour une liste vide (jamais 0, qui laisserait croire à une séance de récupération). */
export function averageIntensityPct(steps: WorkoutProfileStep[]): number | null {
  const totalDuration = steps.reduce((sum, s) => sum + s.durationSeconds, 0)
  if (totalDuration === 0) return null
  const weighted = steps.reduce((sum, s) => sum + s.durationSeconds * s.pctFtp, 0)
  return weighted / totalDuration
}

/**
 * Une couleur réelle par zone Coggan (jamais une classe Tailwind — voir le
 * même piège documenté dans tsb-zones.ts pour une forme SVG peinte via
 * `fill`, ici utilisée aussi bien en CSS `background-color` qu'en `fill`
 * selon le contexte de rendu). Dégradé bleu→vert→jaune→orange→rouge→
 * violet, du plus facile au plus dur — même logique de gradient que les
 * autres échelles de sévérité déjà en place dans l'app (tsb-zones.ts), pas
 * une palette inventée pour l'occasion.
 *
 * ⚠️ Restructuration lifecycle-ui-reference.html, checklist §8 ("Zone
 * colours are identical in profiles, legends and the phase bar") : ces 7
 * hex sont désormais VOLONTAIREMENT IDENTIQUES aux tokens `--z1`..`--z7`
 * posés dans `globals.css` à l'étape 1 de cette restructuration (déjà
 * consommés tels quels, via `hsl(var(--z1))`..`hsl(var(--z7))`, par
 * `PlanPhaseBar` — voir "Plan : barre de phases" plus haut dans CLAUDE.md) —
 * avant ce correctif, les deux vivaient comme deux palettes hex proches
 * mais NUMÉRIQUEMENT différentes (#3b82f6 ici vs #3E8EDE côté token),
 * exactement le genre de "deux sources qui peuvent diverger" que la revue
 * externe dénonce comme principe général. Restent des hex LITTÉRAUX plutôt
 * que `hsl(var(--zN))` ici (pas un oubli) : `plan-week-calendar.tsx`/
 * `plan-next-sessions-list.tsx` composent `` `${zone.color}26` `` (syntaxe
 * CSS `#rrggbbaa`, une version translucide de la couleur) — une technique
 * qui exige un hex à 6 chiffres, `hsl(var(--z4))26` ne serait pas une
 * couleur CSS valide. Les tokens `--z1`..`--z7` ne sont d'ailleurs jamais
 * redéfinis dans `.dark` (vérifié dans `globals.css`) — une couleur de zone
 * reste la même quel que soit le thème, donc ce hex figé ne peut jamais
 * diverger du thème sombre.
 */
const ZONE_COLORS: Record<number, string> = {
  1: '#A3A79C', // Récupération
  2: '#3E8EDE', // Endurance
  3: '#2EAD5B', // Tempo
  4: '#E2B007', // Seuil
  5: '#F07A1A', // VO2max
  6: '#E5484D', // Anaérobie
  7: '#8E4EC6', // Neuromusculaire
}

export interface ZoneInfo {
  zone: number
  label: string
  color: string
}

/** Classe un %FTP (réel ou cible) dans son échelle Coggan 7 zones (POWER_ZONES, ride-analysis-types.ts — même référentiel que l'analyse de sortie, pas une deuxième table). */
export function zoneForPct(pct: number): ZoneInfo {
  const found = POWER_ZONES.find((z) => pct >= z.minPct && (z.maxPct == null || pct < z.maxPct))
  const z = found ?? POWER_ZONES[POWER_ZONES.length - 1]
  return { zone: z.zone, label: z.label, color: ZONE_COLORS[z.zone] ?? ZONE_COLORS[1] }
}

export interface WorkoutProfileBar {
  /** Part de la durée totale de la séance (0-100). */
  widthPct: number
  /** %FTP de l'étape relatif au PIC de la séance (0-100, jamais un %FTP absolu — voir commentaire de workoutProfileBars). */
  heightPct: number
  color: string
}

/**
 * Convertit un profil de séance (parseStructuredWorkoutProfile) en barres
 * pour un mini graphique façon "workout builder" Intervals.icu — retour
 * utilisateur, sur la bande de jours du calendrier : "pourquoi là, on
 * n'utilise pas à la façon intervalles la vue avec les zones cible, le
 * temps... un peu comme un graphique... ça serait sûrement un petit peu
 * plus visuel" (que la simple pastille de couleur unique utilisée jusqu'ici).
 * `heightPct` est relatif au PIC de la séance (jamais une échelle %FTP
 * absolue) — sinon une sortie d'endurance (30-60%) et une séance VO2max
 * (110-120%) rendraient toutes les deux des barres "hautes" ou "basses" sans
 * repère commun ; relatif au pic, chaque séance reste lisible sur son propre
 * profil. Plancher à 4% pour qu'une étape de récupération à faible %FTP
 * reste visible plutôt que de s'aplatir à ~0px. [] pour une séance vide ou
 * dont le script n'a pas pu être parsé (jamais NaN) — l'appelant retombe
 * alors sur l'ancien traitement pastille de couleur unique.
 */
export function workoutProfileBars(steps: WorkoutProfileStep[]): WorkoutProfileBar[] {
  if (steps.length === 0) return []
  const totalDuration = steps.reduce((sum, s) => sum + s.durationSeconds, 0)
  if (totalDuration === 0) return []
  const peakPct = Math.max(...steps.map((s) => s.pctFtp), 1)
  return steps.map((s) => ({
    widthPct: (s.durationSeconds / totalDuration) * 100,
    heightPct: Math.max(4, Math.min(100, (s.pctFtp / peakPct) * 100)),
    color: zoneForPct(s.pctFtp).color,
  }))
}

export interface CompletedRideIntensityInput extends PowerFieldsLike {
  icu_intensity?: number | null
}

/**
 * Classification d'intensité pour une sortie RÉALISÉE, à partir de données
 * déjà chargées en liste (jamais un flux seconde-par-seconde — voir
 * l'avertissement en tête de fichier). Préfère `icu_intensity` (Intensity
 * Factor calculé par Intervals.icu lui-même = NP/FTP) ; à défaut,
 * `bestAverageWatts()/ftp` (même helper que le reste de l'app, jamais la
 * puissance normalisée en premier choix — voir son propre commentaire sur
 * ce piège). Null si aucune des deux n'est calculable (pas de FTP connu,
 * pas de puissance) — le calendrier affiche alors une marque "faite"
 * neutre plutôt qu'une couleur devinée.
 *
 * ⚠️ Bug réel corrigé : `icu_intensity` N'EST PAS une fraction 0-1 comme ce
 * fichier le supposait (`* 100` ci-dessous avant correctif) — c'est déjà un
 * %FTP sur une échelle ~0-150, confirmé via plusieurs exemples réels
 * indexés du forum Intervals.icu (une réponse d'API montrant
 * `"icu_intensity": 86.04798`, une fixture de test tierce avec
 * `icu_intensity: 65.5914` — tous deux des nombres à deux chiffres,
 * incompatibles avec une fraction qui plafonnerait autour de 1.1-1.5).
 * Avec l'ancien `* 100`, N'IMPORTE QUELLE sortie réelle (icu_intensity
 * typiquement 10-150) se retrouvait multipliée vers 1000-15000%, et
 * `zoneForPct()` (zone 7 = borne haute `null`, donc "tout ce qui dépasse")
 * classait alors SYSTÉMATIQUEMENT la sortie en Z7 — jamais une question de
 * vraie intensité. Retour utilisateur, sortie "Three Sisters" (6 déc.) :
 * attendu Z2-Z3 (endurance), obtenu Z7 — exactement ce bug, reproductible
 * sur CHAQUE sortie dès que le flux ne pouvait pas être fetché pour une
 * confirmation seconde-par-seconde indépendante (voir le garde-fou de
 * cohérence ajouté dans ride-analysis-types.ts/use-ride-analysis.ts, qui
 * compare désormais ce type de classification agrégée au RPE déclaré).
 * Ce bug touchait toute la chaîne qui s'appuie sur cette fonction : la
 * couleur du calendrier du plan (`sessionZone`), les "séances récentes"
 * résumées pour le coach (`summarizeRecentSessions`, daily-workout-
 * types.ts) ET l'historique d'entraînement 90j injecté dans la génération
 * du plan (`buildTrainingHistorySummary`, training-history-types.ts) —
 * chacune aurait affiché "100% du temps en Z7" pour n'importe quel
 * athlète ayant son FTP réglé, pas seulement pour cette sortie précise.
 */
export function completedRideZone(activity: CompletedRideIntensityInput, ftp: number | null | undefined): ZoneInfo | null {
  if (activity.icu_intensity != null && activity.icu_intensity > 0) return zoneForPct(activity.icu_intensity)
  if (ftp && ftp > 0) {
    const watts = bestAverageWatts(activity)
    if (watts != null) return zoneForPct((watts / ftp) * 100)
  }
  return null
}

/**
 * Zone d'intensité d'une séance planifiée — réelle une fois faite (activité
 * Intervals.icu rapprochée par date via `completion.actualDate`), cible
 * sinon (script structuré parsé, voir parseStructuredWorkoutProfile). Null
 * pour la musculation (pas de %FTP, un autre langage visuel — icône
 * haltère — s'applique côté UI) ou une séance sans script exploitable.
 * Partagée entre la vue semaine et la grille du plan entier
 * (plan-week-calendar.tsx / plan-overview-grid.tsx) pour ne jamais faire
 * diverger la couleur d'un même jour entre les deux vues.
 */
export function sessionZone(
  session: PlanWeekSessionWithValidation,
  completion: SessionCompletion,
  activities: IntervalsActivity[],
  athleteFtp: number | null | undefined
): ZoneInfo | null {
  if (session.sessionKind === 'strength') return null
  if (completion.status === 'done' && completion.actualDate) {
    const matched = activities.find((a) => a.start_date_local?.slice(0, 10) === completion.actualDate)
    if (matched) {
      const zone = completedRideZone(matched, athleteFtp)
      if (zone) return zone
    }
  }
  const avg = averageIntensityPct(parseStructuredWorkoutProfile(session.structuredWorkout))
  return avg != null ? zoneForPct(avg) : null
}

// ── Garde-fou pré-objectif : séance intense trop proche d'une échéance ──
//
// Retour utilisateur, capture d'écran à l'appui : une séance "Grimpeur
// raide très spécifique Millars" (classée Seuil/VO2max) programmée le
// jour AVANT l'objectif daté "Millars". Root cause structurelle : aucune
// des 3 étapes qui composent une semaine n'a JAMAIS à la fois le contenu
// ET la date réelle d'un objectif en main au même moment —
// trainingPlanGeneration ne connaît que phase/focus par semaine ;
// planWeekSessions compose le contenu des séances mais ne reçoit même pas
// la date de l'objectif en input ; assignSessionDates[ByAvailability] (ci-
// dessus) attribue les dates par bin-packing mécanique sur la durée, sans
// aucune connaissance des objectifs. Même discipline "une règle de prompt
// seule n'est jamais une garantie" déjà actée pour
// stripWeekdayMentions/flagFtpTestWeek (training-plan-types.ts) : ce
// garde-fou tourne APRÈS que les séances ont leur date réelle (voir
// use-generate-week-sessions.ts), jamais un appel IA.

/** Dernier jour avant l'objectif où une séance à haute intensité est à éviter — convention produit (taper minimal), pas une valeur sourcée. */
const PRE_RACE_PROTECTED_DAYS = 2
/** Seuil (Z4, ≥90% FTP) et au-dessus = "intense/spécifique" pour ce garde-fou. */
const PRE_RACE_HARD_ZONE_THRESHOLD = 4

export interface PreRaceSwap {
  hardTitle: string
  easyTitle: string
  eventName: string
  /** Nouvelle date de la séance intense — celle qu'occupait la séance facile avant permutation. */
  newHardDate: string
  /** Nouvelle date de la séance facile — celle qu'occupait la séance intense avant permutation, juste avant l'objectif. */
  newEasyDate: string
}

export interface PreRaceWarning {
  title: string
  date: string
  eventName: string
  daysBeforeGoal: number
}

export interface PreRaceIntensityResult {
  sessions: PlanWeekSessionWithValidation[]
  swaps: PreRaceSwap[]
  warnings: PreRaceWarning[]
}

function plannedZone(structuredWorkout: string | undefined | null): ZoneInfo | null {
  const avg = averageIntensityPct(parseStructuredWorkoutProfile(structuredWorkout))
  return avg != null ? zoneForPct(avg) : null
}

/**
 * Pour chaque objectif daté, vérifie qu'aucune séance vélo classée Z4
 * (Seuil) ou au-dessus ne tombe dans les `PRE_RACE_PROTECTED_DAYS` derniers
 * jours avant son échéance. Si c'est le cas, tente une permutation
 * MÉCANIQUE (jamais un appel IA) avec une autre séance vélo de la MÊME
 * semaine, hors de toute fenêtre protégée et elle-même classée facile
 * (< Z4) — la séance intense recule, la séance facile prend sa place juste
 * avant l'objectif (le principe même de l'affûtage). Parmi les candidates
 * éligibles, priorise celle datée le plus tôt dans la semaine (recul
 * maximal) ; une candidate déjà utilisée comme remplaçante n'est jamais
 * réutilisée une deuxième fois. Sans candidate éligible (toutes les autres
 * séances vélo de la semaine sont elles aussi intenses, ou il n'y en a
 * qu'une), remonte un avertissement honnête plutôt que de forcer une
 * permutation qui déplacerait juste le problème ailleurs dans la semaine.
 */
export function applyPreRaceIntensityGuard(
  sessions: PlanWeekSessionWithValidation[],
  goals: PlanGoalForTapering[]
): PreRaceIntensityResult {
  const working = sessions.map((s) => ({ ...s }))
  const swaps: PreRaceSwap[] = []
  const warnings: PreRaceWarning[] = []
  const usedAsDonor = new Set<number>()

  for (const goal of goals) {
    // Fenêtre où une séance DURE est signalée (J-1..J-N, jamais le jour de
    // l'objectif lui-même — une séance CE jour-là est une autre question,
    // hors scope de ce garde-fou).
    const protectedDates = new Set<string>()
    for (let d = 1; d <= PRE_RACE_PROTECTED_DAYS; d++) {
      protectedDates.add(format(addDays(new Date(`${goal.anchorDate}T00:00:00`), -d), 'yyyy-MM-dd'))
    }
    // Fenêtre où on ne va JAMAIS chercher une séance "facile" à donner — en
    // plus de la fenêtre protégée, le jour de l'objectif lui-même (on ne
    // veut jamais déplacer la séance dure VERS le jour de la course).
    const donorExcludedDates = new Set([...protectedDates, goal.anchorDate])

    working.forEach((session, index) => {
      if (session.sessionKind === 'strength' || !session.date || !protectedDates.has(session.date)) return
      const zone = plannedZone(session.structuredWorkout)
      if (!zone || zone.zone < PRE_RACE_HARD_ZONE_THRESHOLD) return

      const daysBeforeGoal = differenceInCalendarDays(new Date(`${goal.anchorDate}T00:00:00`), new Date(`${session.date}T00:00:00`))

      const eligible = working
        .map((s, i) => ({ s, i }))
        .filter(({ s, i }) =>
          i !== index &&
          s.sessionKind !== 'strength' &&
          !s.isGoalDay && // jamais déplacer le jour de l'objectif lui-même (voir goalDaysWithinWeek)
          !!s.date &&
          !donorExcludedDates.has(s.date) &&
          !usedAsDonor.has(i) &&
          (plannedZone(s.structuredWorkout)?.zone ?? 1) < PRE_RACE_HARD_ZONE_THRESHOLD
        )
        .sort((a, b) => a.s.date!.localeCompare(b.s.date!))

      const donor = eligible[0]
      if (!donor) {
        warnings.push({ title: session.title, date: session.date, eventName: goal.eventName, daysBeforeGoal })
        return
      }

      const hardDate = session.date
      const easyDate = donor.s.date!
      working[index] = { ...working[index], date: easyDate }
      working[donor.i] = { ...working[donor.i], date: hardDate }
      usedAsDonor.add(donor.i)

      swaps.push({
        hardTitle: session.title,
        easyTitle: donor.s.title,
        eventName: goal.eventName,
        newHardDate: easyDate,
        newEasyDate: hardDate,
      })
    })
  }

  return { sessions: working, swaps, warnings }
}
