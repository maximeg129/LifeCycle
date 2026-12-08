// ── Métriques additionnelles — chantier "Upgrade AI training-analysis" ────
//
// Fonctions pures nouvelles pour l'analyse de sortie "niveau coach pro"
// (retour utilisateur : lire une analyse comme un vrai coach WorldTour/
// Conti qui a regardé chaque donnée). Complète (ne duplique jamais) les
// modules déjà en place : NP/zones/pacing (ride-analysis-types.ts),
// durabilité (durability.ts), découplage simple (decoupling.ts), CP/W′
// (criticalPower.ts). Chaque seuil ci-dessous qui n'a pas de référence
// scientifique directe est explicitement documenté comme une CONVENTION
// produit (jamais présenté comme un fait sourcé) — même discipline que
// W_PRIME_MATCH_THRESHOLD_PCT (criticalPower.ts).

// ── Facteur d'efficience (NP/FC) + tendance 28 jours ──────────────────────

/** Facteur d'efficience classique (NP/FC moyenne) — `null` sans l'un des deux. */
export function computeEfficiencyFactor(normalizedWatts: number | null | undefined, avgHeartrate: number | null | undefined): number | null {
  if (normalizedWatts == null || avgHeartrate == null || avgHeartrate <= 0) return null
  return Math.round((normalizedWatts / avgHeartrate) * 100) / 100
}

export interface RideEfficiencyPoint {
  date: string
  efficiencyFactor: number | null
}

export type EfficiencyTrendDirection = 'improving' | 'declining' | 'stable'

export interface EfficiencyTrendSummary {
  direction: EfficiencyTrendDirection
  /** % d'écart entre la moyenne de la 2e moitié de la fenêtre et la 1ère — positif = EF en hausse (mieux). */
  deltaPct: number
  pointsUsed: number
}

const EFFICIENCY_TREND_STABLE_BAND_PCT = 3 // convention produit, pas sourcée — même ordre de grandeur que les autres bandes "stable" déjà en place dans l'app (ex. computeSplitAnalysis, ±5%).

/**
 * Tendance du facteur d'efficience sur une fenêtre (typiquement 28j,
 * historique déjà trié du plus ancien au plus récent) — 1ère moitié vs 2e
 * moitié des points disponibles (même technique que `volumeTrend` dans
 * training-history-types.ts, pas une deuxième heuristique). `null` si moins
 * de 2 points exploitables (EF non nul) dans la fenêtre.
 */
export function summarizeEfficiencyTrend(history: RideEfficiencyPoint[]): EfficiencyTrendSummary | null {
  const points = history.filter((p) => p.efficiencyFactor != null) as { date: string; efficiencyFactor: number }[]
  if (points.length < 2) return null
  const mid = Math.floor(points.length / 2)
  const firstHalf = points.slice(0, mid)
  const secondHalf = points.slice(mid)
  const avg = (arr: typeof points) => arr.reduce((sum, p) => sum + p.efficiencyFactor, 0) / arr.length
  const firstAvg = avg(firstHalf)
  const secondAvg = avg(secondHalf)
  if (firstAvg === 0) return null
  const deltaPct = Math.round(((secondAvg - firstAvg) / firstAvg) * 1000) / 10
  const direction: EfficiencyTrendDirection =
    deltaPct > EFFICIENCY_TREND_STABLE_BAND_PCT ? 'improving' : deltaPct < -EFFICIENCY_TREND_STABLE_BAND_PCT ? 'declining' : 'stable'
  return { direction, deltaPct, pointsUsed: points.length }
}

// ── Courbe de puissance vs meilleurs 28j/90j ──────────────────────────────

export interface PowerCurveBestsComparison {
  durationSeconds: number
  rideWatts: number
  bestWatts: number
  isNewBest: boolean
  /** % d'écart ride vs meilleur déjà connu — négatif = en dessous du record. */
  deltaPct: number
}

/**
 * Compare la MMP de CETTE sortie (déjà calculée pour la durabilité, voir
 * durability.ts/maxMeanPower) à une courbe de puissance de référence
 * (Intervals.icu, getPowerCurve('28d'|'90d')) — jamais recalculée depuis
 * l'historique brut de cette app (Intervals.icu l'a déjà fait sur toute la
 * vraie courbe de l'athlète). Seules les durées pour lesquelles la courbe
 * de référence a une valeur réelle sont comparées — jamais une durée
 * devinée par interpolation.
 */
export function comparePowerCurveToBests(
  rideMmp: { durationSeconds: number; watts: number }[],
  bestCurve: { secs: number[]; values: number[] } | null | undefined
): PowerCurveBestsComparison[] {
  if (!bestCurve) return []
  const bestByDuration = new Map<number, number>()
  bestCurve.secs.forEach((s, i) => {
    const v = bestCurve.values[i]
    if (v != null && v > 0) bestByDuration.set(s, v)
  })
  const comparisons: PowerCurveBestsComparison[] = []
  for (const point of rideMmp) {
    const bestWatts = bestByDuration.get(point.durationSeconds)
    if (bestWatts == null || bestWatts <= 0) continue
    const deltaPct = Math.round(((point.watts - bestWatts) / bestWatts) * 1000) / 10
    comparisons.push({
      durationSeconds: point.durationSeconds,
      rideWatts: Math.round(point.watts),
      bestWatts: Math.round(bestWatts),
      isNewBest: point.watts > bestWatts,
      deltaPct,
    })
  }
  return comparisons
}

// ── Distribution de cadence ───────────────────────────────────────────────

export interface CadenceBucket {
  label: string
  minRpm: number
  maxRpm: number | null
  seconds: number
}

// Paliers de cadence — convention descriptive courante dans l'outillage
// grand public (basse/normale/haute), jamais une borne physiologique
// sourcée : aucun Rxx de ce projet ne fixe une cadence "optimale" par
// zone — ce ne sont que des paliers lisibles pour décrire une distribution.
const CADENCE_BUCKETS = [
  { label: 'Basse (<70 rpm)', minRpm: 0, maxRpm: 70 },
  { label: 'Normale (70-90 rpm)', minRpm: 70, maxRpm: 90 },
  { label: 'Haute (90-110 rpm)', minRpm: 90, maxRpm: 110 },
  { label: 'Très haute (110+ rpm)', minRpm: 110, maxRpm: null as number | null },
]

/** `null` sans flux cadence ou si le flux ne contient que des zéros (capteur de cadence absent/débranché — distinct d'une vraie cadence nulle en roue libre, mais indiscernable depuis ce seul flux : traité honnêtement comme "pas de donnée exploitable"). */
export function computeCadenceDistribution(cadence: number[] | undefined): CadenceBucket[] | null {
  if (!cadence || cadence.length === 0) return null
  const nonZero = cadence.filter((c) => c > 0)
  if (nonZero.length === 0) return null
  const counts = CADENCE_BUCKETS.map(() => 0)
  for (const c of cadence) {
    if (c <= 0) continue
    const idx = CADENCE_BUCKETS.findIndex((b) => c >= b.minRpm && (b.maxRpm == null || c < b.maxRpm))
    if (idx >= 0) counts[idx]++
  }
  return CADENCE_BUCKETS.map((b, i) => ({ ...b, seconds: counts[i] }))
}

// ── Profil de couple (torque) — montées vs plat ───────────────────────────

export interface TorqueProfile {
  climbAvgTorqueNm: number | null
  climbAvgCadenceRpm: number | null
  climbSeconds: number
  flatAvgTorqueNm: number | null
  flatAvgCadenceRpm: number | null
  flatSeconds: number
}

// Seuils de pente montée/plat — convention produit (jamais sourcée) : 3%+
// est le seuil usuel "montée" dans l'outillage grand public (Strava/
// Intervals.icu segments), sous 1% classé "plat" ; entre les deux, ni
// l'un ni l'autre (zone grise ignorée plutôt que forcée dans une case).
const CLIMB_GRADIENT_THRESHOLD = 0.03
const FLAT_GRADIENT_THRESHOLD = 0.01
const GRADIENT_SMOOTHING_WINDOW_SECONDS = 30

/**
 * Couple instantané (Nm) = puissance (W) / vitesse angulaire (rad/s),
 * vitesse angulaire = cadence (rpm) × 2π / 60 — algèbre pure, aucune
 * constante empirique. `null` pour un échantillon sans cadence positive
 * (division par zéro évitée).
 */
function instantTorqueNm(watts: number, cadenceRpm: number): number | null {
  if (cadenceRpm <= 0) return null
  const angularVelocity = (cadenceRpm * 2 * Math.PI) / 60
  return watts / angularVelocity
}

/**
 * Profil de couple montées vs plat — pente glissante sur
 * `GRADIENT_SMOOTHING_WINDOW_SECONDS` (Δaltitude/Δdistance, jamais
 * échantillon-par-échantillon qui serait beaucoup trop bruité sur un flux
 * GPS/baro réel). `null` sans flux watts+cadence+altitude+distance de même
 * longueur, ou si la distance ne progresse jamais (sortie home trainer sans
 * simulation de pente, ou flux distance absent en pratique) — jamais une
 * pente inventée.
 */
export function computeTorqueProfile(
  watts: number[] | undefined,
  cadence: number[] | undefined,
  altitude: number[] | undefined,
  distance: number[] | undefined
): TorqueProfile | null {
  if (!watts || !cadence || !altitude || !distance) return null
  const n = Math.min(watts.length, cadence.length, altitude.length, distance.length)
  if (n < GRADIENT_SMOOTHING_WINDOW_SECONDS * 2) return null
  if (distance[n - 1] - distance[0] < 50) return null // pas de vraie progression de distance — rien à classer

  const climbTorques: number[] = []
  const climbCadences: number[] = []
  const flatTorques: number[] = []
  const flatCadences: number[] = []
  const w = GRADIENT_SMOOTHING_WINDOW_SECONDS

  for (let i = 0; i + w < n; i++) {
    const dAlt = altitude[i + w] - altitude[i]
    const dDist = distance[i + w] - distance[i]
    if (dDist <= 0) continue
    const gradient = dAlt / dDist
    const torque = instantTorqueNm(watts[i], cadence[i])
    if (torque == null) continue
    if (gradient >= CLIMB_GRADIENT_THRESHOLD) {
      climbTorques.push(torque)
      climbCadences.push(cadence[i])
    } else if (gradient <= FLAT_GRADIENT_THRESHOLD) {
      flatTorques.push(torque)
      flatCadences.push(cadence[i])
    }
  }

  if (climbTorques.length === 0 && flatTorques.length === 0) return null
  const avg = (arr: number[]) => (arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : null)
  return {
    climbAvgTorqueNm: avg(climbTorques) != null ? Math.round(avg(climbTorques)! * 10) / 10 : null,
    climbAvgCadenceRpm: avg(climbCadences) != null ? Math.round(avg(climbCadences)!) : null,
    climbSeconds: climbTorques.length,
    flatAvgTorqueNm: avg(flatTorques) != null ? Math.round(avg(flatTorques)! * 10) / 10 : null,
    flatAvgCadenceRpm: avg(flatCadences) != null ? Math.round(avg(flatCadences)!) : null,
    flatSeconds: flatTorques.length,
  }
}

// ── HR lag (délai puissance → FC) ─────────────────────────────────────────

/**
 * Délai (secondes) entre un changement de puissance et la réponse FC —
 * cross-corrélation simple entre les deux flux (déjà centrés sur leur
 * moyenne) à des décalages croissants, on retient le décalage qui MAXIMISE
 * la corrélation. Calcul de traitement du signal pur, aucune affirmation
 * physiologique en soi (la lecture — "la FC répond avec N secondes de
 * retard" — reste descriptive). `null` si les séries n'ont pas la même
 * longueur, sont trop courtes pour tester `maxLagSeconds`, ou si l'une des
 * deux est parfaitement plate (corrélation non définie).
 */
export function computeHrLagSeconds(watts: number[] | undefined, heartrate: number[] | undefined, maxLagSeconds = 60): number | null {
  if (!watts || !heartrate || watts.length !== heartrate.length) return null
  const n = watts.length
  if (n < maxLagSeconds * 4) return null // besoin d'assez de signal pour que la corrélation ait un sens

  const mean = (arr: number[]) => arr.reduce((s, v) => s + v, 0) / arr.length
  const wattsMean = mean(watts)
  const hrMean = mean(heartrate)
  const wattsCentered = watts.map((v) => v - wattsMean)
  const hrCentered = heartrate.map((v) => v - hrMean)

  function correlationAtLag(lag: number): number {
    // FC retardée de `lag` secondes par rapport à la puissance : on compare
    // watts[i] à heartrate[i+lag].
    let sum = 0
    let count = 0
    for (let i = 0; i + lag < n && i < n - lag; i++) {
      if (i + lag >= n || i + lag < 0) continue
      sum += wattsCentered[i] * hrCentered[i + lag]
      count++
    }
    return count > 0 ? sum / count : 0
  }

  let bestLag = 0
  let bestCorrelation = -Infinity
  for (let lag = 0; lag <= maxLagSeconds; lag++) {
    const corr = correlationAtLag(lag)
    if (corr > bestCorrelation) {
      bestCorrelation = corr
      bestLag = lag
    }
  }
  if (bestCorrelation <= 0) return null // pas de relation positive détectable — ne pas inventer un délai
  return bestLag
}

// ── Ramp rate (CTL) 7j/28j ─────────────────────────────────────────────────

/** CTL aujourd'hui − CTL il y a `days` jours, depuis une série déjà triée par date croissante. `null` si l'une des deux dates manque dans la série. */
export function computeRampRate(fitnessSeries: { date: string; ctl: number }[], todayIso: string, days: number): number | null {
  const byDate = new Map(fitnessSeries.map((p) => [p.date, p.ctl]))
  const todayCtl = byDate.get(todayIso)
  if (todayCtl == null) return null
  const pastDate = new Date(`${todayIso}T00:00:00`)
  pastDate.setDate(pastDate.getDate() - days)
  const pastIso = pastDate.toISOString().slice(0, 10)
  const pastCtl = byDate.get(pastIso)
  if (pastCtl == null) return null
  return Math.round((todayCtl - pastCtl) * 10) / 10
}

// ── Distribution d'intensité 7j/28j (polarisée/pyramidale/seuil-lourde) ───

export type IntensityDistributionShape = 'polarized' | 'pyramidal' | 'threshold-heavy' | 'balanced'

export interface IntensityDistributionSummary {
  lowPct: number
  moderatePct: number
  highPct: number
  shape: IntensityDistributionShape
  minutesUsed: number
}

// Bornes IF (intensity factor, NP/FTP) pour classer une sortie ENTIÈRE dans
// un des 3 paliers — approximation volontaire à l'échelle de la sortie
// (pas seconde par seconde, qui exigerait de refetcher les streams de
// chaque sortie des 7/28 derniers jours, hors de portée pour un résumé de
// contexte) : mêmes bornes %FTP que le modèle 3-zones déjà sourcé (R18,
// domain/cycling/metrics/zones.ts, Zone1 <80%, Zone2 80-100%, Zone3 100%+)
// — pas une deuxième échelle inventée, juste appliquée à l'IF moyen de la
// sortie plutôt qu'à son flux watts seconde par seconde.
//
// ⚠️ Échelle corrigée (bug réel, voir completedRideZone, plan-calendar-
// types.ts, pour le diagnostic complet) : `icu_intensity` (la source de
// `r.intensity`/`p.intensity` ci-dessous) est déjà un %FTP sur une échelle
// ~0-150, PAS une fraction 0-1 — ces deux bornes sont donc exprimées en %
// (80/100), comme `icu_intensity` lui-même, jamais en fraction comparée
// directement à un champ qui ne l'est pas.
const INTENSITY_LOW_IF_MAX = 80
const INTENSITY_MODERATE_IF_MAX = 100

/**
 * Classe la distribution de charge d'une fenêtre de sorties en polarisée
 * (beaucoup de bas + un peu de très haut, peu de milieu), pyramidale
 * (bas > milieu > haut, décroissant), seuil-lourde (trop de milieu/haut), ou
 * équilibrée (aucun des trois motifs ne domine clairement) — DESCRIPTIF
 * seulement, jamais une prescription ("tu devrais être polarisé") : la
 * règle ride-analysis-1 (evidence/rules.ts) traite déjà la cible ~80% basse
 * intensité comme une observation, pas une norme universelle. `null` si
 * aucune sortie n'a d'IF connu dans la fenêtre.
 */
export function classifyIntensityDistribution(
  rides: { durationMinutes: number; intensity: number | null | undefined }[]
): IntensityDistributionSummary | null {
  const withIntensity = rides.filter((r) => r.intensity != null && r.durationMinutes > 0)
  if (withIntensity.length === 0) return null

  let lowMin = 0
  let modMin = 0
  let highMin = 0
  for (const r of withIntensity) {
    const intensity = r.intensity!
    if (intensity < INTENSITY_LOW_IF_MAX) lowMin += r.durationMinutes
    else if (intensity < INTENSITY_MODERATE_IF_MAX) modMin += r.durationMinutes
    else highMin += r.durationMinutes
  }
  const total = lowMin + modMin + highMin
  if (total === 0) return null
  const lowPct = Math.round((lowMin / total) * 1000) / 10
  const moderatePct = Math.round((modMin / total) * 1000) / 10
  const highPct = Math.round((highMin / total) * 1000) / 10

  let shape: IntensityDistributionShape
  if (moderatePct <= 15 && lowPct >= 65 && highPct > 0) shape = 'polarized'
  else if (lowPct > moderatePct && moderatePct > highPct && highPct > 0) shape = 'pyramidal'
  else if (moderatePct + highPct > 40) shape = 'threshold-heavy'
  else shape = 'balanced'

  return { lowPct, moderatePct, highPct, shape, minutesUsed: total }
}

// ── Marqueurs de récupération vs ligne de base ────────────────────────────

export interface RecoveryMarkerSummary {
  today: number | null
  avg7d: number | null
  avg28d: number | null
}

/**
 * Valeur du jour + moyennes glissantes 7j/28j (fenêtres se terminant AU
 * jour de la sortie analysée, jamais "aujourd'hui" au sens calendaire —
 * une analyse régénérée des semaines plus tard doit comparer à la bonne
 * époque). `null` par champ si aucune valeur réelle dans la fenêtre
 * correspondante — jamais une moyenne sur un échantillon vide.
 */
export function summarizeRecoveryMarker(history: { date: string; value: number | null | undefined }[], referenceDateIso: string): RecoveryMarkerSummary {
  const byDate = new Map(history.map((p) => [p.date, p.value]))
  const today = byDate.get(referenceDateIso) ?? null

  function avgOverWindow(days: number): number | null {
    const ref = new Date(`${referenceDateIso}T00:00:00`)
    const values: number[] = []
    for (let i = 0; i < days; i++) {
      const d = new Date(ref)
      d.setDate(d.getDate() - i)
      const v = byDate.get(d.toISOString().slice(0, 10))
      if (v != null) values.push(v)
    }
    if (values.length === 0) return null
    return Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10
  }

  return { today, avg7d: avgOverWindow(7), avg28d: avgOverWindow(28) }
}

// ── Signaux de qualité de données ─────────────────────────────────────────

export interface DataQualityFlag {
  code: string
  message: string
}

// Seuil de pic de puissance implausible — convention produit (aucun humain
// ne soutient durablement >2500W, mais un pic bref (calage de pédale,
// glitch capteur) peut dépasser ça sur UN échantillon ; pas un seuil
// physiologique sourcé).
const IMPLAUSIBLE_POWER_SPIKE_WATTS = 2500
const STALE_FTP_WEEKS = 8

export interface DataQualityInput {
  watts?: number[]
  heartrate?: number[]
  cadence?: number[]
  /** Historique de icu_ftp sur les activités récentes (déjà chargées pour l'historique 28/90j) — pour détecter un FTP figé depuis trop longtemps. */
  recentFtpByDate?: { date: string; ftp: number | null | undefined }[]
  setFtp?: number | null
  /**
   * ⚠️ `icu_pm_ftp` sur UNE activité n'est PAS un eFTP athlète stable malgré
   * ce que ce fichier supposait avant un premier correctif — confirmé via le
   * forum Intervals.icu ("Power model now complete" : ces champs viennent du
   * MEILLEUR EFFORT MAXIMAL de CETTE sortie, jamais de la courbe de
   * puissance entière de l'athlète ; modèle Morton 3-paramètres, effort
   * qualifiant de 180s à 30min — un effort court suffit à gonfler
   * l'estimation). Un seul chiffre par sortie est donc du bruit, pas une
   * tendance — comparer UNE sortie au FTP réglé (comportement d'origine)
   * pouvait déclencher une fausse alerte "zones désajustées" depuis une
   * simple relance ponctuelle dans une sortie par ailleurs facile. Même
   * discipline que `windowedTrendSignal` (HRV/FC repos, governor-types.ts) :
   * seule une MOYENNE sur plusieurs sorties récentes compte, jamais un point
   * isolé.
   *
   * ⚠️ Deuxième correctif, retour utilisateur direct sur le premier : "je
   * pense qu'il [l'eFTP] peut seulement être utilisé lors d'un test ou
   * d'une très grosse session." Moyenner sur plusieurs sorties réduit le
   * BRUIT (une relance isolée ne domine plus la moyenne), mais ne règle pas
   * la PERTINENCE : un effort qualifiant de ~3min (bas de la fourchette
   * 180s-30min) dans une sortie par ailleurs facile reste un signal VO2max,
   * pas une approximation de seuil — l'inclure dans la moyenne, même
   * plusieurs fois, reste trompeur. `intensity` (IF = NP/FTP de TOUTE la
   * sortie, `icu_intensity`) sert de filtre d'ÉLIGIBILITÉ par sortie : un IF
   * élevé sur l'ensemble de la sortie signifie que l'effort qui a produit
   * cette estimation dominait réellement la sortie (un vrai test FTP ou une
   * sortie/course exigeante de bout en bout), pas un sprint isolé noyé dans
   * plusieurs heures de facile — exactement "un test ou une très grosse
   * session" demandé. `null`/absent exclut la sortie de la moyenne plutôt
   * que de la compter par défaut (même discipline "jamais une donnée
   * manquante traitée comme favorable" que le reste de ce fichier).
   */
  recentModelEFtpByDate?: { date: string; eftp: number | null | undefined; intensity: number | null | undefined }[]
  /** Date de référence (yyyy-MM-dd) pour le calcul "FTP figée depuis N semaines" — la date DE LA SORTIE analysée, jamais la date calendaire du jour où l'analyse est relue/régénérée. Défaut : aujourd'hui (comportement de repli seulement, un appelant réel doit toujours la fournir explicitement). */
  referenceDateIso?: string
}

const EFTP_DIVERGENCE_PCT_THRESHOLD = 5 // convention produit, pas sourcée.
// En dessous de ce nombre de sorties récentes qualifiantes, une seule
// relance ponctuelle peut encore dominer la moyenne — pas assez pour
// conclure à une vraie divergence plutôt qu'au bruit d'une sortie.
const EFTP_TREND_MIN_POINTS = 3
// IF (intensity factor, NP/FTP) minimum de la sortie ENTIÈRE pour que son
// icu_pm_ftp compte dans la moyenne — convention produit (pas sourcée),
// choisie dans la même fourchette que les bornes IF déjà en place juste
// au-dessus (INTENSITY_LOW_IF_MAX/INTENSITY_MODERATE_IF_MAX, 80/100) sans
// les réutiliser directement : celles-ci classent la répartition d'une
// SEMAINE de charge (un but différent), celle-ci décide si UNE sortie a été
// assez exigeante de bout en bout pour que son meilleur effort soit un
// vrai test de seuil plutôt qu'un sprint isolé. Un IF ≥ 85 (%FTP — voir
// l'avertissement d'échelle ci-dessus, même piège que completedRideZone)
// sur toute la sortie signifie qu'un effort proche du seuil a dominé une
// bonne partie de la sortie (test FTP dédié, course, sortie/intervalles
// exigeants) — distinct d'une sortie très majoritairement facile avec une
// seule relance brève qui gonflerait l'estimation sans la rendre
// représentative. ⚠️ Avant correctif, ce seuil était exprimé en fraction
// (0.85) et comparé directement à `icu_intensity` (déjà en %, ~10-150) :
// pratiquement TOUTE sortie passait ce filtre (même une sortie facile à IF
// 20%), ce qui rendait le garde-fou "eFTP qualifiant" muet depuis sa
// construction — jamais vérifié en conditions réelles, corrigé avec le
// reste de ce bug d'échelle.
const EFTP_QUALIFYING_RIDE_IF_MIN = 85

/**
 * Détecte les anomalies de données qu'un coach humain remarquerait avant de
 * se fier aux chiffres — jamais une interprétation physiologique, juste un
 * constat sur la DONNÉE elle-même. Chaque flag est indépendant ; plusieurs
 * peuvent se déclencher sur la même sortie.
 */
export function detectDataQualityFlags(input: DataQualityInput): DataQualityFlag[] {
  const flags: DataQualityFlag[] = []

  if (input.watts && input.watts.some((w) => w > IMPLAUSIBLE_POWER_SPIKE_WATTS)) {
    flags.push({ code: 'power-spike', message: `Pic(s) de puissance au-delà de ${IMPLAUSIBLE_POWER_SPIKE_WATTS}W détecté(s) — probable glitch capteur plutôt qu'un effort réel.` })
  }

  if (input.heartrate && input.heartrate.length > 30) {
    let longestZeroRun = 0
    let currentRun = 0
    for (const hr of input.heartrate) {
      if (hr <= 0) { currentRun++; longestZeroRun = Math.max(longestZeroRun, currentRun) } else currentRun = 0
    }
    if (longestZeroRun >= 30) {
      flags.push({ code: 'hr-dropout', message: `Coupure(s) du capteur FC détectée(s) (≥${longestZeroRun}s sans signal) — la FC moyenne/les zones FC peuvent être sous-estimées.` })
    }
  }

  if (input.cadence && input.cadence.length > 30) {
    const zeroCount = input.cadence.filter((c) => c <= 0).length
    const zeroPct = (zeroCount / input.cadence.length) * 100
    if (zeroPct > 40) {
      flags.push({ code: 'cadence-gaps', message: `Cadence absente sur ${Math.round(zeroPct)}% de la sortie — capteur de cadence probablement débranché/absent une bonne partie du temps.` })
    }
  }

  if (input.recentFtpByDate && input.recentFtpByDate.length > 0) {
    const sorted = [...input.recentFtpByDate].filter((p) => p.ftp != null).sort((a, b) => a.date.localeCompare(b.date))
    if (sorted.length > 0) {
      const latestFtp = sorted[sorted.length - 1].ftp
      // Remonte depuis la plus récente entrée tant que la FTP reste la
      // MÊME valeur — `sinceDate` est la date depuis laquelle cette valeur
      // est en place (jamais la date de la toute première mesure connue,
      // qui dirait "depuis toujours" même si la FTP a changé plusieurs
      // fois entre temps).
      let sinceIndex = sorted.length - 1
      while (sinceIndex > 0 && sorted[sinceIndex - 1].ftp === latestFtp) sinceIndex--
      const sinceDate = sorted[sinceIndex].date

      const cutoff = new Date(`${input.referenceDateIso ?? new Date().toISOString().slice(0, 10)}T00:00:00`)
      cutoff.setDate(cutoff.getDate() - STALE_FTP_WEEKS * 7)
      const cutoffIso = cutoff.toISOString().slice(0, 10)
      if (sinceDate < cutoffIso) {
        flags.push({ code: 'stale-ftp', message: `FTP inchangée depuis au moins ${STALE_FTP_WEEKS} semaines — envisager un retest si la forme a évolué.` })
      }
    }
  }

  if (input.setFtp != null && input.setFtp > 0 && input.recentModelEFtpByDate) {
    const qualifying = input.recentModelEFtpByDate.filter(
      (p) => p.eftp != null && p.eftp > 0 && p.intensity != null && p.intensity >= EFTP_QUALIFYING_RIDE_IF_MIN
    ) as { date: string; eftp: number; intensity: number }[]
    if (qualifying.length >= EFTP_TREND_MIN_POINTS) {
      const avgEFtp = qualifying.reduce((sum, p) => sum + p.eftp, 0) / qualifying.length
      const deltaPct = ((avgEFtp - input.setFtp) / input.setFtp) * 100
      if (Math.abs(deltaPct) > EFTP_DIVERGENCE_PCT_THRESHOLD) {
        flags.push({
          code: 'eftp-divergence',
          message: `Moyenne de l'eFTP du modèle de puissance Intervals.icu sur les ${qualifying.length} dernières sorties assez exigeantes pour être comparables à un test de seuil (IF ≥ ${(EFTP_QUALIFYING_RIDE_IF_MIN / 100).toFixed(2)}, ${Math.round(avgEFtp)}W) diverge de ${Math.round(deltaPct)}% de la FTP réglée (${Math.round(input.setFtp)}W) — un retest FTP pourrait être pertinent.`,
        })
      }
    }
  }

  return flags
}

// ── Score de compliance au plan ───────────────────────────────────────────

export interface PlanComplianceInput {
  plannedDurationMinutes: number
  actualDurationMinutes: number
  plannedLoad: number | null
  actualLoad: number | null
  /** % d'étapes "within" sur le total d'étapes comparables (interval-adherence-types.ts) — null si aucune comparaison par intervalle n'a pu être faite. */
  intervalWithinPct: number | null
}

export interface PlanComplianceResult {
  /** 0-100 — CONVENTION produit (pondération ci-dessous), jamais un score sourcé scientifiquement. */
  score: number
  rationale: string
}

// Pondération du score — convention produit explicite, pas sourcée : durée
// 30%, charge 30%, respect des intervalles 40% (le plus direct reflet de
// "a-t-on fait ce qui était prévu", quand disponible) ; si aucun intervalle
// n'est comparable, durée/charge se repartagent 100% à parts égales.
export function computePlanComplianceScore(input: PlanComplianceInput): PlanComplianceResult | null {
  if (input.plannedDurationMinutes <= 0) return null
  const durationScore = Math.max(0, 100 - Math.abs(input.actualDurationMinutes - input.plannedDurationMinutes) / input.plannedDurationMinutes * 100)
  const loadScore =
    input.plannedLoad != null && input.plannedLoad > 0 && input.actualLoad != null
      ? Math.max(0, 100 - (Math.abs(input.actualLoad - input.plannedLoad) / input.plannedLoad) * 100)
      : null

  let score: number
  const parts: string[] = [`durée ${Math.round(durationScore)}/100`]
  if (input.intervalWithinPct != null) {
    const loadComponent = loadScore ?? durationScore
    score = durationScore * 0.3 + loadComponent * 0.3 + input.intervalWithinPct * 0.4
    parts.push(`charge ${Math.round(loadComponent)}/100`, `intervalles dans la cible ${Math.round(input.intervalWithinPct)}%`)
  } else if (loadScore != null) {
    score = durationScore * 0.5 + loadScore * 0.5
    parts.push(`charge ${Math.round(loadScore)}/100`)
  } else {
    score = durationScore
  }

  return { score: Math.round(Math.max(0, Math.min(100, score))), rationale: parts.join(', ') }
}
