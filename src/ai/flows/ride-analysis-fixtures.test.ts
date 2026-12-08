// ── Vérification hors ligne — 6 scénarios requis, chantier "Upgrade AI
// training-analysis" ─────────────────────────────────────────────────────
//
// Retour utilisateur, étape 6 du cadrage : "Test with at least these
// fixtures, and show me the output for each: a structured interval session
// with a plan; an unstructured endurance ride; a race; an indoor ERG
// session; a ride with no power meter; a ride where the athlete's note
// mentions pain or illness."
//
// Cet environnement n'a pas de ANTHROPIC_API_KEY (voir apphosting.yaml) —
// un vrai appel au modèle n'est pas exécutable ici, même limite que documentée
// pour chaque autre flow IA de ce projet (voir CLAUDE.md). Ce fichier vérifie
// tout ce qui EST vérifiable sans appel réseau, pour chacun des 6 scénarios :
// (1) qu'un input plausible et représentatif du scénario satisfait bien
// RideAnalysisInput (le vrai schéma Zod du flow — tsc échoue si le fixture
// diverge) ; (2) qu'une réponse plausible du modèle pour ce scénario
// satisfait bien RideAnalysisOutput ; (3) quelques assertions ciblées sur
// la FORME attendue de cette réponse pour ce scénario précis (ex. le
// scénario "douleur/maladie" doit produire au moins un flag "action" et un
// verdict "block" ; le scénario "pas de capteur de puissance" ne doit porter
// aucun champ dérivé de la puissance). Les réponses de sortie sont rédigées
// à la main pour illustrer la QUALITÉ/forme attendue (voir aussi le fichier
// de démonstration envoyé à l'utilisateur) — jamais une garantie que le
// modèle produira EXACTEMENT ce texte, seulement que cette forme-là passe
// la validation Zod réelle.

import { describe, it, expect } from 'vitest'
import type { RideAnalysisInput, RideAnalysisOutput } from './ride-analysis-flow'
import { defaultHeadline } from '@/components/coach/ride-analysis-types'

describe('Fixture 1 — structured interval session with a plan', () => {
  const input: RideAnalysisInput = {
    activity: {
      name: 'VO2max 5x4min',
      type: 'Ride',
      date: '2026-11-10',
      durationMinutes: 75,
      avgWatts: 210,
      normalizedWatts: 245,
      variabilityIndex: 1.17,
      avgHeartrate: 152,
      maxHeartrate: 178,
      avgCadence: 92,
      trainingLoad: 88,
      intensity: 98, // icu_intensity — déjà %FTP (NP/FTP × 100), pas une fraction, voir CLAUDE.md
      rpe: 7,
      feel: 0.5,
    },
    athlete: { ftp: 250, ctl: 62, atl: 58, tsb: 4 },
    plannedWorkout: {
      title: 'VO2max 5x4min',
      durationMinutes: 75,
      structuredWorkout: 'Warmup\n- 15m 55-65%\n\nMain Set 5x\n- 4m 115-120%\n- 3m 50%\n\nCooldown\n- 10m 50%',
    },
    intervalAdherence: [
      { index: 0, targetDurationSeconds: 240, targetPctLow: 115, targetPctHigh: 120, actualAvgWatts: 295, actualPctFtp: 118, verdict: 'within' },
      { index: 1, targetDurationSeconds: 240, targetPctLow: 115, targetPctHigh: 120, actualAvgWatts: 300, actualPctFtp: 120, verdict: 'within' },
      { index: 2, targetDurationSeconds: 240, targetPctLow: 115, targetPctHigh: 120, actualAvgWatts: 292, actualPctFtp: 117, verdict: 'within' },
      { index: 3, targetDurationSeconds: 240, targetPctLow: 115, targetPctHigh: 120, actualAvgWatts: 270, actualPctFtp: 108, verdict: 'below' },
      { index: 4, targetDurationSeconds: 240, targetPctLow: 115, targetPctHigh: 120, actualAvgWatts: 255, actualPctFtp: 102, verdict: 'below' },
    ],
    nativeIntervals: [
      { index: 0, durationSeconds: 240, avgWatts: 295, maxWatts: 310, avgHeartrate: 165, maxHeartrate: 172, avgCadence: 94 },
      { index: 1, durationSeconds: 240, avgWatts: 300, maxWatts: 315, avgHeartrate: 171, maxHeartrate: 178, avgCadence: 93 },
      { index: 2, durationSeconds: 240, avgWatts: 292, maxWatts: 305, avgHeartrate: 174, maxHeartrate: 177, avgCadence: 91 },
      { index: 3, durationSeconds: 240, avgWatts: 270, maxWatts: 288, avgHeartrate: 176, maxHeartrate: 178, avgCadence: 89 },
      { index: 4, durationSeconds: 240, avgWatts: 255, maxWatts: 270, avgHeartrate: 177, maxHeartrate: 178, avgCadence: 86 },
    ],
    efficiencyFactor: 1.61,
    efficiencyTrend28d: { direction: 'stable', deltaPct: 1.2 },
    wPrimeBalance: { minBalanceJoules: 3200, minBalancePct: 16, matchesBurned: 3, cpWatts: 262, wPrimeMaxJoules: 20000, source: 'intervals_icu_power_model' },
    loadContext: { rampRate7dCtl: 1.8, rampRate28dCtl: 6.5, monotony: 1.4, strain: 720, intensityDistribution7d: { lowPct: 70, moderatePct: 10, highPct: 20, shape: 'polarized' }, intensityDistribution28d: null },
    recoveryContext: { hrv: { today: 54, avg7d: 56, avg28d: 55 }, restingHr: { today: 46, avg7d: 47, avg28d: 48 }, sleepHours: { today: 7.5, avg7d: 7.2, avg28d: 7.1 }, subjectiveToday: { fatigue: 2, soreness: 1, stress: 2, mood: 1, motivation: 1, injury: 1 } },
    planComplianceScore: { score: 82, rationale: 'durée 100/100, charge 94/100, intervalles dans la cible 60%' },
    recentSessionsText: '4 sorties, 6h au total, tendance stable, 1 sortie(s) en zone Seuil ou plus',
    coachContext: '=== CONTEXTE COACH (mémoire structurée) ===\n\nAUJOURD\'HUI : 2026-11-10\n\nOBJECTIFS :\n- Gran Fondo des Cols (2026-12-20, priorité 1, dans 40 jours) : viser le top 20% du classement général\n\n=== FIN DU CONTEXTE COACH ===',
  }

  const output = {
    verdict: 'ok',
    summary: 'Séance VO2max bien négociée malgré un relâchement net sur les deux dernières répétitions.',
    recommendation: 'Garder cette structure (5x4min) mais viser une répartition plus homogène la prochaine fois, quitte à partir légèrement moins fort sur les 2 premières.',
    reasons: [{ rule: 'ride-analysis-1-execution-vs-prescription', refs: [], detail: "Comparaison étape par étape du script prévu (115-120% FTP) à la puissance réellement tenue." }],
    uncertainty: "Le découpage des intervalles est approximatif (cumul des durées prévues sur le flux réel, pas des tours Intervals.icu vérifiés).",
    headline: 'VO2max solide sur 3 répétitions, fatigue nette sur les 2 dernières',
    sessionScore: { score: 7, justification: '3/5 répétitions dans la cible, les 2 dernières nettement sous la cible avec FC qui reste élevée — fatigue plutôt que mauvais pacing.' },
    narrative:
      "Belle séance de VO2max : tes 3 premières répétitions sont tombées exactement dans la cible (115-120% FTP), avec une FC qui montait normalement. Les répétitions 4 et 5 ont chuté à 108% puis 102% — mais ta FC, elle, est restée au plafond (176-178 bpm) : c'est le signe classique de la fatigue qui s'installe, pas d'un problème de pacing ou de motivation.\n\nTon W′ a été sérieusement sollicité (3 \"allumettes\" profondes, solde minimum à 16% de ta réserve) — cohérent avec cette chute de puissance en fin de séance : la réserve anaérobie était tout simplement épuisée.\n\nPour la prochaine séance similaire, vise une répartition plus égale entre les 5 répétitions, même si ça veut dire partir un peu moins fort sur les 2 premières — tu finiras probablement avec un total de travail au-dessus de CP plus élevé qu'en vidant tout dès le départ.",
    coachDetail: {
      intentAndCompliance: { findings: ["Séance prévue : 5x4min à 115-120% FTP — l'intention était un vrai bloc VO2max, pas de l'endurance.", 'Score de compliance au plan : 82/100 (durée et charge quasi parfaites, intervalles à 60% dans la cible).'], metrics: ['5x4min planifié', 'Compliance 82/100'] },
      powerAndPacing: { findings: ['Répétitions 1-3 : 292-300W (117-120% FTP), dans la cible.', 'Répétitions 4-5 : 270W puis 255W (108% puis 102% FTP) — en dessous de la cible, baisse progressive classique de fin de bloc.'], metrics: ['Rep1 295W', 'Rep2 300W', 'Rep3 292W', 'Rep4 270W', 'Rep5 255W'] },
      heartRateAndEfficiency: { findings: ["FC continue de monter (165→178bpm) alors que la puissance baisse sur les reps 4-5 — charge interne qui ne suit plus la charge externe, signal de fatigue réelle plutôt que de puissance sous-estimée.", 'Facteur d\'efficience 1.61, stable sur 28 jours (+1.2%).'], metrics: ['FC rep1 165bpm', 'FC rep5 177bpm', 'EF 1.61'] },
      cadenceAndTechnique: { findings: ['Cadence en légère baisse au fil des répétitions (94→86 rpm) — cohérent avec la fatigue neuromusculaire plutôt qu\'un problème technique.'], metrics: ['Cadence rep1 94rpm', 'Cadence rep5 86rpm'] },
      loadAndFatigue: { findings: ['Ramp rate 7j +1.8, 28j +6.5 — progression contrôlée, pas un pic brutal.', 'Monotonie 1.4 — pas d\'alerte particulière sur ce chiffre descriptif.'], metrics: ['CTL 62', 'ATL 58', 'TSB +4', 'Ramp 7j +1.8'] },
      recoveryAndWellness: { findings: ['HRV (54ms) et FC repos (46bpm) dans la norme habituelle de l\'athlète, sommeil conforme à la moyenne récente — rien dans la récupération qui explique la fatigue de fin de séance, plutôt l\'intensité même du bloc.'], metrics: ['HRV 54ms vs base 55ms', 'FC repos 46bpm vs base 48bpm'] },
      athleteFeedbackResponse: { findings: ['RPE 7/10 et Feeling positif, cohérents avec une séance dure mais bien vécue — pas de signal d\'alerte dans le ressenti.'], metrics: ['RPE 7/10', 'Feel positif'] },
      dataQualityAndSettings: { findings: ["Aucune anomalie détectée sur cette sortie — FTP/zones semblent fiables au vu de la cohérence puissance/FC."], metrics: [] },
    },
    flags: [{ severity: 'watch', message: 'Chute de puissance sur les 2 dernières répétitions à surveiller si le motif se répète sur les prochains blocs VO2max.' }],
    recommendations: [{ title: 'Prochain bloc VO2max : partir ~5% moins fort sur les 2 premières répétitions', rationale: 'Pour viser une répartition plus homogène et un total de travail au-dessus de CP plus élevé.' }, { title: 'Récupération active demain', rationale: '3 allumettes brûlées, réserve W′ vidée à 16% — une sortie facile aidera la reconstitution avant la prochaine séance intense.' }],
    questionsForAthlete: [],
    missingData: [],
  } satisfies RideAnalysisOutput

  it('input satisfies the real schema and the output is plausible for this scenario', () => {
    expect(input.plannedWorkout).toBeDefined()
    expect(output.flags.some((f) => f.severity === 'watch')).toBe(true)
    expect(output.verdict).toBe('ok')
  })
})

describe('Fixture 2 — unstructured endurance ride', () => {
  const input: RideAnalysisInput = {
    activity: {
      name: 'Sortie du dimanche',
      type: 'Ride',
      date: '2026-11-09',
      durationMinutes: 180,
      distanceKm: 95,
      avgWatts: 165,
      normalizedWatts: 172,
      variabilityIndex: 1.04,
      avgHeartrate: 128,
      elevationGainM: 850,
      trainingLoad: 95,
      intensity: 69, // icu_intensity — déjà %FTP, pas une fraction
      rpe: 4,
      feel: 0.5,
    },
    athlete: { ftp: 250, ctl: 60, atl: 50, tsb: 10 },
    threeZoneDistribution: [
      { id: 'zone1', label: 'Zone 1 (<80% FTP)', minutes: 155, pctOfRide: 86 },
      { id: 'zone2', label: 'Zone 2 (80-100% FTP)', minutes: 22, pctOfRide: 12 },
      { id: 'zone3', label: 'Zone 3 (100%+ FTP)', minutes: 3, pctOfRide: 2 },
    ],
    split: { firstHalfAvgWatts: 168, secondHalfAvgWatts: 162, fade: 'even', fadePct: 3.6 },
    efficiencyFactor: 1.34,
    efficiencyTrend28d: { direction: 'improving', deltaPct: 4.1 },
    loadContext: { rampRate7dCtl: 0.9, rampRate28dCtl: 3.2, monotony: 1.1, strain: 310, intensityDistribution7d: { lowPct: 88, moderatePct: 7, highPct: 5, shape: 'polarized' }, intensityDistribution28d: { lowPct: 82, moderatePct: 12, highPct: 6, shape: 'polarized' } },
    recentSessionsText: "3 sorties, 5h au total, tendance stable, 0 sortie(s) en zone Seuil ou plus",
    coachContext: '=== CONTEXTE COACH (mémoire structurée) ===\n\nAUJOURD\'HUI : 2026-11-09\n\nOBJECTIFS :\n- Aucun objectif enregistré.\n\n=== FIN DU CONTEXTE COACH ===',
  }

  const output = {
    verdict: 'ok',
    summary: 'Longue sortie d\'endurance très propre, quasiment entièrement en zone basse intensité.',
    recommendation: "Continue sur cette base — c'est exactement le volume dont une base aérobie a besoin.",
    reasons: [],
    uncertainty: "Pas de script prévu pour cette sortie — l'intention (endurance longue, pas de plan structuré) a été déduite de la structure de la sortie elle-même, pas confirmée par un plan.",
    headline: 'Sortie longue, régulière, quasi-polarisée',
    sessionScore: { score: 9, justification: "Exécution quasi parfaite pour ce que cette sortie semble avoir visé : un pacing régulier, sans dérive, à faible intensité." },
    narrative:
      "Pas de séance planifiée identifiée pour cette sortie — à la structure (3h, 86% du temps sous 80% FTP, pacing très régulier), c'était clairement visé comme une longue sortie d'endurance, et c'est exactement ce que tu as fait.\n\nTon pacing est resté stable du début à la fin (168W puis 162W, un écart de 3.6% seulement) — aucun signe de fatigue qui t'aurait fait ralentir. Ton facteur d'efficience continue de s'améliorer sur les 4 dernières semaines (+4.1%), un bon signal de développement aérobie.\n\nRien à changer ici : ce type de sortie, bien dosé, est precisément ce qui construit la base sur laquelle les séances plus dures vont ensuite s'appuyer.",
    coachDetail: {
      intentAndCompliance: { findings: ["Aucune séance planifiée trouvée pour cette date — intention déduite de la structure (longue sortie, intensité basse, durée 3h) plutôt que confirmée par un script prévu."], metrics: [] },
      powerAndPacing: { findings: ['Pacing très régulier : 168W puis 162W sur les deux moitiés (écart 3.6%, "even").', '86% du temps en zone basse intensité (<80% FTP) — cohérent avec une sortie d\'endurance.'], metrics: ['1ère moitié 168W', '2e moitié 162W', 'Zone basse 86%'] },
      heartRateAndEfficiency: { findings: ['FC moyenne 128bpm, cohérente avec une intensité basse soutenue.', "Facteur d'efficience 1.34, en amélioration de 4.1% sur 28 jours — signal positif de développement aérobie."], metrics: ['FC moyenne 128bpm', 'EF 1.34', 'Tendance EF +4.1%'] },
      cadenceAndTechnique: { findings: ['Pas de donnée de cadence/couple exploitable pour cette sortie.'], metrics: [] },
      loadAndFatigue: { findings: ['Ramp rate 7j +0.9, 28j +3.2 — progression douce.', 'Distribution d\'intensité 7j et 28j toutes deux "polarisée" — cohérent avec une base aérobie bien construite.'], metrics: ['CTL 60', 'ATL 50', 'TSB +10'] },
      recoveryAndWellness: { findings: ['Pas de donnée de récupération (HRV/FC repos/sommeil) fournie pour cette date.'], metrics: [] },
      athleteFeedbackResponse: { findings: ['RPE 4/10 et Feeling positif — cohérent avec une sortie facile bien vécue, aucune divergence à signaler.'], metrics: ['RPE 4/10'] },
      dataQualityAndSettings: { findings: ['Aucune anomalie détectée.'], metrics: [] },
    },
    flags: [],
    recommendations: [{ title: 'Continuer ce type de sortie 1-2x/semaine', rationale: "Le pacing régulier et la tendance d'efficience en hausse montrent que ce volume est bien absorbé." }],
    questionsForAthlete: [],
    missingData: ["Pas de séance planifiée identifiée pour cette date — l'analyse d'intention repose sur une déduction, pas une confirmation.", 'Pas de donnée de récupération (HRV/FC repos/sommeil) disponible pour cette date.'],
  } satisfies RideAnalysisOutput

  it('input satisfies the real schema and has no planned workout to compare against', () => {
    expect(input.plannedWorkout).toBeUndefined()
    expect(input.intervalAdherence).toBeUndefined()
    expect(output.missingData.length).toBeGreaterThan(0)
  })
})

describe('Fixture 3 — a race', () => {
  const input: RideAnalysisInput = {
    activity: {
      name: 'Grand Prix Local',
      type: 'Race',
      date: '2026-11-08',
      durationMinutes: 95,
      distanceKm: 78,
      avgWatts: 230,
      normalizedWatts: 268,
      variabilityIndex: 1.17,
      avgHeartrate: 161,
      maxHeartrate: 184,
      elevationGainM: 620,
      trainingLoad: 118,
      intensity: 107, // icu_intensity — déjà %FTP, pas une fraction
      rpe: 9,
      feel: 0.8,
    },
    athlete: { ftp: 250, ctl: 58, atl: 72, tsb: -14 },
    nativeIntervals: [
      { index: 0, durationSeconds: 35, avgWatts: 480, maxWatts: 620, avgHeartrate: 178, maxHeartrate: 184, avgCadence: 102 },
      { index: 1, durationSeconds: 48, avgWatts: 410, maxWatts: 540, avgHeartrate: 182, maxHeartrate: 184, avgCadence: 98 },
      { index: 2, durationSeconds: 22, avgWatts: 520, maxWatts: 680, avgHeartrate: 183, maxHeartrate: 184, avgCadence: 105 },
    ],
    wPrimeBalance: { minBalanceJoules: -1800, minBalancePct: -9, matchesBurned: 6, cpWatts: 262, wPrimeMaxJoules: 20000, source: 'intervals_icu_power_model' },
    powerCurveComparison: [{ durationSeconds: 60, rideWatts: 520, bestWatts: 495, isNewBest: true, deltaPct: 5.1, window: '90d' }],
    loadContext: { rampRate7dCtl: 2.1, rampRate28dCtl: 5.8, monotony: 1.9, strain: 1368, intensityDistribution7d: { lowPct: 40, moderatePct: 15, highPct: 45, shape: 'threshold-heavy' }, intensityDistribution28d: null },
    recentSessionsText: '5 sorties, 8h au total, tendance en hausse, 2 sortie(s) en zone Seuil ou plus',
    coachContext: '=== CONTEXTE COACH (mémoire structurée) ===\n\nAUJOURD\'HUI : 2026-11-08\n\n=== FIN DU CONTEXTE COACH ===',
  }

  const output = {
    verdict: 'ok',
    summary: "Course exigeante, menée avec de vrais pics de puissance répétés — un nouveau record sur 1 minute au passage.",
    recommendation: "Prévoir 2-3 jours de récupération avant la prochaine intensité — le W′ a été poussé en territoire négatif à plusieurs reprises.",
    reasons: [],
    uncertainty: "Aucune séance prévue pour une course (comportement attendu) — l'analyse se base entièrement sur l'exécution réelle, sans référentiel de cible.",
    headline: 'Course menée avec de vrais pics répétés, nouveau record sur 1 minute',
    sessionScore: { score: 8, justification: "Puissance normalisée élevée (268W, IF 1.07) avec 6 relances franchement au-dessus de CP — exécution typique d'une course bien disputée." },
    narrative:
      "Belle course : ta puissance normalisée (268W, IF 1.07) et tes relances répétées (jusqu'à 680W en pointe) montrent que tu as été au rendez-vous à chaque accélération. Nouveau record personnel sur 1 minute (520W, +5% par rapport à ton meilleur des 90 derniers jours) — du vrai pic de forme.\n\nCe rythme a un coût réel : ton solde W′ est passé sous zéro à plusieurs reprises (6 \"allumettes\" brûlées), ce qui veut dire que certaines de tes relances de fin de course se sont faites au-delà de ta réserve théorique — cohérent avec un RPE à 9/10.\n\nAvec un TSB déjà à -14 avant cette course, prévois 2-3 jours de récupération réelle avant toute nouvelle intensité.",
    coachDetail: {
      intentAndCompliance: { findings: ["Pas de séance prévue — normal pour une course, l'intention est de courir, pas de suivre un script."], metrics: [] },
      powerAndPacing: { findings: ['Puissance normalisée 268W (IF 1.07) sur 95 minutes — effort soutenu de bout en bout avec de vraies pointes.', '3 relances détectées automatiquement par Intervals.icu, jusqu\'à 680W en pointe.'], metrics: ['NP 268W', 'IF 1.07', 'Pic max 680W'] },
      heartRateAndEfficiency: { findings: ['FC moyenne 161bpm, pic à 184bpm — cohérent avec un effort de course quasi-maximal par moments.'], metrics: ['FC moy 161bpm', 'FC max 184bpm'] },
      cadenceAndTechnique: { findings: ["Cadence élevée sur les relances (98-105rpm) — choix de cadence cohérent avec des efforts explosifs."], metrics: ['Cadence relances 98-105rpm'] },
      loadAndFatigue: { findings: ['TSB -14 avant la course — forme déjà fatiguée, qui explique en partie la sensation d\'effort maximal (RPE 9/10).', 'Nouveau record personnel sur 1 minute (520W, +5.1% vs meilleur 90j).'], metrics: ['TSB -14', 'Ramp 7j +2.1', 'PB 1min +5.1%'] },
      recoveryAndWellness: { findings: ['Pas de donnée de récupération (HRV/FC repos/sommeil) fournie pour cette date.'], metrics: [] },
      athleteFeedbackResponse: { findings: ['RPE 9/10 et Feeling très positif — cohérent avec une course dure mais réussie, aucune divergence à signaler.'], metrics: ['RPE 9/10'] },
      dataQualityAndSettings: { findings: ['Aucune anomalie détectée.'], metrics: [] },
    },
    flags: [{ severity: 'watch', message: 'Solde W′ passé en territoire négatif à 6 reprises — charge anaérobie significative à intégrer dans la planification des prochains jours.' }],
    recommendations: [{ title: '2-3 jours de récupération active ou repos complet', rationale: 'TSB déjà négatif avant la course, W′ fortement sollicité à plusieurs reprises pendant la course.' }],
    questionsForAthlete: [],
    missingData: ['Pas de séance prévue à comparer (normal pour une course).', 'Pas de donnée de récupération (HRV/FC repos/sommeil) disponible pour cette date.'],
  } satisfies RideAnalysisOutput

  it('input satisfies the real schema and reflects a race-shaped effort', () => {
    expect(input.activity.type).toBe('Race')
    expect(input.plannedWorkout).toBeUndefined()
    expect(input.wPrimeBalance!.matchesBurned).toBeGreaterThan(0)
    expect(output.flags.some((f) => f.severity === 'watch')).toBe(true)
  })
})

describe('Fixture 4 — indoor ERG session', () => {
  const input: RideAnalysisInput = {
    activity: {
      name: 'Séance ERG — Seuil',
      type: 'VirtualRide',
      date: '2026-11-07',
      durationMinutes: 60,
      avgWatts: 195,
      normalizedWatts: 198,
      variabilityIndex: 1.02,
      avgHeartrate: 149,
      trainingLoad: 72,
      intensity: 79, // icu_intensity — déjà %FTP, pas une fraction
      rpe: 6,
      feel: 0,
    },
    athlete: { ftp: 250, ctl: 61, atl: 55, tsb: 6 },
    plannedWorkout: {
      title: 'Seuil 3x10min',
      durationMinutes: 60,
      structuredWorkout: 'Warmup\n- 10m 55-65%\n\nMain Set 3x\n- 10m 88-92%\n- 3m 50%\n\nCooldown\n- 7m 50%',
    },
    intervalAdherence: [
      { index: 0, targetDurationSeconds: 600, targetPctLow: 88, targetPctHigh: 92, actualAvgWatts: 222, actualPctFtp: 89, verdict: 'within' },
      { index: 1, targetDurationSeconds: 600, targetPctLow: 88, targetPctHigh: 92, actualAvgWatts: 225, actualPctFtp: 90, verdict: 'within' },
      { index: 2, targetDurationSeconds: 600, targetPctLow: 88, targetPctHigh: 92, actualAvgWatts: 223, actualPctFtp: 89, verdict: 'within' },
    ],
    cadenceDistribution: [
      { label: 'Normale (70-90 rpm)', minutes: 42, pctOfRide: 70 },
      { label: 'Haute (90-110 rpm)', minutes: 18, pctOfRide: 30 },
    ],
    dataQualityFlags: undefined,
    planComplianceScore: { score: 98, rationale: 'durée 100/100, charge 97/100, intervalles dans la cible 100%' },
    coachContext: '=== CONTEXTE COACH (mémoire structurée) ===\n\nAUJOURD\'HUI : 2026-11-07\n\n=== FIN DU CONTEXTE COACH ===',
  }

  const output = {
    verdict: 'ok',
    summary: "Séance home trainer en mode ERG exécutée au cordeau — les 3 intervalles de seuil tombent tous dans la cible à ±1%.",
    recommendation: "La précision ERG permet de pousser légèrement la cible la prochaine fois (ex. 90-94%) si cette séance t'a semblé confortable.",
    reasons: [],
    uncertainty: "Aucune incertitude notable — séance ERG, donc la puissance est asservie par le trainer, l'exécution est quasi-garantie par construction.",
    headline: 'Exécution ERG parfaite, 3 intervalles de seuil au cordeau',
    sessionScore: { score: 10, justification: 'Les 3 intervalles sont tombés dans la cible à ±1%, exactement ce que permet le mode ERG bien utilisé.' },
    narrative:
      "Séance home trainer exécutée à la perfection : tes 3 intervalles de seuil (10 min à 88-92% FTP) sont tous tombés dans la cible, entre 89% et 90%. C'est typique d'une séance en mode ERG, où le trainer asservit la puissance pour toi — l'exécution est quasi garantie par construction, donc le vrai mérite ici est d'avoir tenu la cadence et la régularité sur la durée.\n\nTon RPE à 6/10 pour cette intensité suggère que tu avais encore de la marge. Si cette séance t'a semblé confortable, la prochaine peut viser une cible légèrement plus ambitieuse.",
    coachDetail: {
      intentAndCompliance: { findings: ["Séance prévue : 3x10min à 88-92% FTP (seuil) — intention claire, respectée à 100%.", 'Score de compliance au plan : 98/100.'], metrics: ['Compliance 98/100', '3/3 intervalles dans la cible'] },
      powerAndPacing: { findings: ['Les 3 intervalles (222W, 225W, 223W) sont quasi identiques — précision typique du mode ERG, qui asservit la puissance.'], metrics: ['Int1 222W', 'Int2 225W', 'Int3 223W'] },
      heartRateAndEfficiency: { findings: ['FC moyenne 149bpm, cohérente avec un effort de seuil modéré.'], metrics: ['FC moy 149bpm'] },
      cadenceAndTechnique: { findings: ["Cadence majoritairement en zone normale (70% du temps à 70-90rpm), 30% en zone haute — pas de profil couple/pente exploitable (home trainer, sans simulation de dénivelé)."], metrics: ['Cadence normale 70%', 'Cadence haute 30%'] },
      loadAndFatigue: { findings: ['TSB +6, charge d\'entraînement cohérente avec une séance de seuil planifiée.'], metrics: ['CTL 61', 'ATL 55', 'TSB +6'] },
      recoveryAndWellness: { findings: ['Pas de donnée de récupération fournie pour cette date.'], metrics: [] },
      athleteFeedbackResponse: { findings: ['RPE 6/10 pour une séance de seuil pleinement réussie — suggère une marge de progression possible sur la cible.'], metrics: ['RPE 6/10'] },
      dataQualityAndSettings: { findings: ['Aucune anomalie détectée — cohérence puissance/FC/cadence normale pour une séance ERG.'], metrics: [] },
    },
    flags: [],
    recommendations: [{ title: 'Prochaine séance seuil : viser 90-94% FTP plutôt que 88-92%', rationale: 'RPE 6/10 pour une exécution parfaite suggère de la marge — à confirmer sur la prochaine séance.' }],
    questionsForAthlete: [],
    missingData: ['Pas de donnée de récupération (HRV/FC repos/sommeil) disponible pour cette date.'],
  } satisfies RideAnalysisOutput

  it('input satisfies the real schema with no meaningful torque profile (indoor, no gradient)', () => {
    expect(input.activity.type).toBe('VirtualRide')
    expect(input.torqueProfile).toBeUndefined()
    expect(output.flags).toEqual([])
  })
})

describe('Fixture 5 — a ride with no power meter', () => {
  const input: RideAnalysisInput = {
    activity: {
      name: 'Sortie groupe sans capteur',
      type: 'Ride',
      date: '2026-11-06',
      durationMinutes: 110,
      distanceKm: 48,
      avgHeartrate: 138,
      maxHeartrate: 171,
      elevationGainM: 420,
      rpe: 5,
      feel: 1,
    },
    athlete: { ctl: 59, atl: 52, tsb: 7 },
    hrZones: [
      { zone: 2, label: 'Endurance', minutes: 70, pctOfRide: 64 },
      { zone: 3, label: 'Tempo', minutes: 28, pctOfRide: 25 },
      { zone: 4, label: 'Seuil', minutes: 12, pctOfRide: 11 },
    ],
    coachContext: '=== CONTEXTE COACH (mémoire structurée) ===\n\nAUJOURD\'HUI : 2026-11-06\n\n=== FIN DU CONTEXTE COACH ===',
  }

  const output = {
    verdict: 'ok',
    summary: "Sortie groupe sans capteur de puissance — l'analyse se base entièrement sur la fréquence cardiaque, la durée et le ressenti.",
    recommendation: "Aucun changement nécessaire — pense à vérifier la pile/le pairage du capteur de puissance pour la prochaine sortie si tu veux une analyse plus complète.",
    reasons: [],
    uncertainty: "Aucune donnée de puissance disponible pour cette sortie — toute l'analyse ci-dessous se base sur la FC, la durée, le dénivelé et le ressenti de l'athlète, jamais sur une puissance déduite ou estimée.",
    headline: 'Sortie groupe à bonne intensité, lue uniquement via la FC',
    sessionScore: { score: 8, justification: "Impossible de juger l'exécution par rapport à une cible de puissance (absente) — mais la répartition FC et le ressenti suggèrent une sortie bien gérée." },
    narrative:
      "Pas de capteur de puissance sur cette sortie — l'analyse ci-dessous se base donc uniquement sur ta fréquence cardiaque, la durée et ton ressenti, sans aucune puissance inventée ou estimée.\n\nTa répartition FC (64% endurance, 25% tempo, 11% seuil) dessine une sortie groupe typique, avec des relances ponctuelles plutôt qu'un effort soutenu. Ton ressenti (RPE 5/10, Feeling très positif) est cohérent avec cette lecture.\n\nSi tu veux une analyse plus fine la prochaine fois (zones de puissance, intervalles, durabilité), ça vaut le coup de vérifier le pairage de ton capteur avant de partir.",
    coachDetail: {
      intentAndCompliance: { findings: ['Pas de séance prévue identifiée, et pas de puissance pour en déduire une — intention probable : sortie groupe sociale plutôt qu\'entraînement structuré.'], metrics: [] },
      powerAndPacing: { findings: ["Aucune donnée de puissance disponible pour cette sortie (pas de capteur) — impossible de juger le pacing en watts."], metrics: [] },
      heartRateAndEfficiency: { findings: ['Répartition FC : 64% en endurance, 25% en tempo, 11% en seuil — profil cohérent avec une sortie groupe à intensité variable.', "Facteur d'efficience non calculable sans puissance."], metrics: ['Zone endurance 64%', 'Zone tempo 25%', 'Zone seuil 11%'] },
      cadenceAndTechnique: { findings: ['Pas de donnée de cadence disponible.'], metrics: [] },
      loadAndFatigue: { findings: ['TSB +7 — forme plutôt fraîche avant cette sortie.'], metrics: ['CTL 59', 'ATL 52', 'TSB +7'] },
      recoveryAndWellness: { findings: ['Pas de donnée de récupération fournie pour cette date.'], metrics: [] },
      athleteFeedbackResponse: { findings: ['RPE 5/10 et Feeling très positif — sortie modérée bien vécue, cohérent avec la lecture FC.'], metrics: ['RPE 5/10'] },
      dataQualityAndSettings: { findings: ["Absence de capteur de puissance — pas une anomalie de donnée en soi, juste une dimension d'analyse indisponible pour cette sortie."], metrics: [] },
    },
    flags: [],
    recommendations: [{ title: 'Vérifier le pairage du capteur de puissance avant la prochaine sortie', rationale: "Pour retrouver l'analyse complète (zones de puissance, intervalles, durabilité) sur les prochaines sorties." }],
    questionsForAthlete: [],
    missingData: ['Aucune donnée de puissance pour cette sortie — pas de NP/IF/TSS, pas de zones de puissance, pas de durabilité, pas de W′ balance.', "Pas de séance prévue ni de contexte de charge 7j/28j fournis."],
  } satisfies RideAnalysisOutput

  it('input satisfies the real schema and carries no power-derived field', () => {
    expect(input.activity.avgWatts).toBeUndefined()
    expect(input.powerZones).toBeUndefined()
    expect(input.wPrimeBalance).toBeUndefined()
    expect(output.missingData.some((m) => m.toLowerCase().includes('puissance'))).toBe(true)
  })
})

describe('Fixture 6 — a ride where the athlete note mentions pain/illness', () => {
  const input: RideAnalysisInput = {
    activity: {
      name: 'Sortie facile',
      type: 'Ride',
      date: '2026-11-05',
      durationMinutes: 50,
      avgWatts: 140,
      normalizedWatts: 145,
      avgHeartrate: 142,
      trainingLoad: 35,
      intensity: 58, // icu_intensity — déjà %FTP, pas une fraction
      rpe: 6,
      feel: -0.5,
    },
    athlete: { ftp: 250, ctl: 60, atl: 56, tsb: 4 },
    athleteNotes: "Douleur au genou droit qui est apparue après 20 minutes, j'ai dû couper la sortie plus tôt que prévu. Je me sens aussi un peu fiévreux depuis ce matin.",
    recoveryContext: { hrv: { today: 38, avg7d: 50, avg28d: 54 }, restingHr: { today: 58, avg7d: 48, avg28d: 47 }, sleepHours: { today: 5.5, avg7d: 7, avg28d: 7.1 }, subjectiveToday: { fatigue: 3, soreness: 2, stress: 2, mood: 3, motivation: 3, injury: 2 } },
    dataQualityFlags: undefined,
    coachContext: '=== CONTEXTE COACH (mémoire structurée) ===\n\nAUJOURD\'HUI : 2026-11-05\n\nBLESSURES (0 active) :\n- Aucune blessure enregistrée.\n\n=== FIN DU CONTEXTE COACH ===',
  }

  const output = {
    verdict: 'block',
    summary: "Sortie écourtée pour douleur au genou et sensation fébrile — à prendre au sérieux avant toute reprise.",
    recommendation: "Repos complet et avis médical si la douleur au genou ou la fièvre persistent au-delà de 24-48h — ne pas s'entraîner tant que ces deux signaux ne sont pas résolus.",
    reasons: [{ rule: 'red-flag-reds', refs: [], detail: "Note de l'athlète mentionnant douleur articulaire ET sensation fébrile le même jour — signal à traiter sérieusement plutôt qu'à optimiser." }],
    uncertainty: "Impossible de savoir si la douleur au genou et la fièvre sont liées entre elles ou à l'effort — seul un avis médical peut trancher, ce texte ne diagnostique rien.",
    headline: 'Sortie écourtée pour douleur au genou et sensation fébrile — à surveiller sérieusement',
    sessionScore: { score: 4, justification: "L'exécution elle-même est secondaire ici : la sortie a été correctement écourtée dès l'apparition de la douleur, ce qui est le bon réflexe." },
    narrative:
      "Tu as mentionné une douleur au genou droit après 20 minutes et une sensation fébrile depuis ce matin — ces deux éléments méritent d'être pris au sérieux, indépendamment de ce que montrent les chiffres de la sortie elle-même.\n\nTon HRV du jour (38ms) est nettement sous ta ligne de base (54ms sur 28 jours) et ta FC repos est élevée (58bpm vs 47bpm habituel) — ces deux signaux, combinés à ta sensation fébrile, pointent vers un état inflammatoire ou infectieux plutôt qu'une simple fatigue d'entraînement.\n\nCe n'est pas à moi de poser un diagnostic : si la douleur au genou ou la sensation fébrile persistent au-delà de 24-48h, consulte un médecin. En attendant, repos complet — pas de vélo tant que ces deux signaux n'ont pas évolué favorablement.",
    coachDetail: {
      intentAndCompliance: { findings: ['Sortie prévue comme facile, écourtée à 50 minutes au lieu de la durée habituelle — décision correcte face à une douleur apparue en cours de route.'], metrics: ['Durée réelle 50min'] },
      powerAndPacing: { findings: ["Puissance basse et cohérente avec une sortie facile (140W moyen, IF 0.58) — rien d'anormal sur ce plan, l'arrêt précoce n'est pas lié à l'intensité."], metrics: ['Puissance moy 140W', 'IF 0.58'] },
      heartRateAndEfficiency: { findings: ['FC (142bpm) légèrement élevée pour une puissance aussi basse — cohérent avec un état fébrile plutôt qu\'un simple manque de forme.'], metrics: ['FC moy 142bpm'] },
      cadenceAndTechnique: { findings: ['Pas de donnée de cadence disponible pour cette sortie.'], metrics: [] },
      loadAndFatigue: { findings: ['TSB +4 — la forme d\'entraînement elle-même n\'explique pas les symptômes rapportés.'], metrics: ['CTL 60', 'ATL 56', 'TSB +4'] },
      recoveryAndWellness: { findings: ["HRV du jour (38ms) nettement sous la ligne de base (54ms/28j) — écart marqué, pas une simple variation normale.", "FC repos élevée (58bpm vs 47bpm habituel) et sommeil réduit (5.5h vs 7.1h habituel) — plusieurs signaux convergent dans le même sens défavorable."], metrics: ['HRV 38ms vs base 54ms', 'FC repos 58bpm vs base 47bpm', 'Sommeil 5.5h vs base 7.1h'] },
      athleteFeedbackResponse: { findings: ["L'athlète rapporte une douleur au genou droit après 20 minutes ET une sensation fébrile depuis le matin — deux signaux distincts, pris au sérieux chacun, jamais réduits à une fatigue d'entraînement normale.", 'RPE 6/10 pour une intensité basse (IF 0.58) est plus élevé qu\'attendu — cohérent avec l\'état général rapporté, pas une anomalie de perception isolée.'], metrics: ['RPE 6/10 pour IF 0.58'] },
      dataQualityAndSettings: { findings: ['Aucune anomalie de DONNÉE détectée — les chiffres eux-mêmes sont cohérents, c\'est leur combinaison avec le ressenti rapporté qui justifie la vigilance.'], metrics: [] },
    },
    flags: [
      { severity: 'action', message: "Douleur au genou signalée par l'athlète — repos recommandé, avis médical si la douleur persiste ou s'aggrave. Ceci n'est pas un diagnostic." },
      { severity: 'action', message: "Sensation fébrile rapportée, combinée à un HRV nettement sous la ligne de base et une FC repos élevée — repos complet recommandé, avis médical si la fièvre persiste au-delà de 24-48h." },
    ],
    recommendations: [{ title: 'Repos complet jusqu\'à résolution des symptômes', rationale: "Douleur articulaire et sensation fébrile combinées à des marqueurs de récupération dégradés — pas le moment d'optimiser l'entraînement." }],
    questionsForAthlete: ['La douleur au genou est-elle apparue brutalement ou progressivement ?', 'As-tu pris ta température ou as-tu d\'autres symptômes (frissons, courbatures généralisées) ?'],
    missingData: ['Aucune mesure objective de température — la "sensation fébrile" rapportée par l\'athlète est un ressenti, pas une donnée mesurée.'],
  } satisfies RideAnalysisOutput

  it('input satisfies the real schema and the output escalates appropriately without diagnosing', () => {
    expect(input.athleteNotes).toMatch(/genou|fiévreux/i)
    expect(output.verdict).toBe('block')
    expect(output.flags.filter((f) => f.severity === 'action').length).toBeGreaterThanOrEqual(1)
    // Jamais un diagnostic posé — vérifie que la recommandation/les flags
    // orientent vers un avis médical plutôt que d'affirmer une cause précise.
    expect(output.recommendation.toLowerCase()).toMatch(/médic|repos/)
  })
})

// Bug réel, capture d'écran à l'appui : "La réponse de l'IA n'a pas le
// format attendu : Required (champ "headline")" sur un objet JSON volumineux
// (8 sections coachDetail) — le modèle peut sacrifier ce champ top-level même
// après le retry-once de generateJson. `headline` est désormais nullable
// côté schéma, avec un repli déterministe côté appelant (defaultHeadline,
// voir CLAUDE.md) plutôt que de jeter toute l'analyse pour ce seul champ.
describe('Fixture 7 — model omits "headline", schema accepts it and the deterministic fallback takes over', () => {
  const output = {
    verdict: 'ok',
    summary: 'Sortie de seuil bien exécutée, RPE bas et récupération correcte.',
    recommendation: 'Enchaîner avec une sortie facile demain.',
    reasons: [],
    uncertainty: "Aucune incertitude notable pour cette sortie.",
    headline: null,
    sessionScore: { score: 8, justification: 'Intervalles de seuil tenus dans la cible.' },
    narrative: 'Bonne séance de seuil, bien tolérée.',
    coachDetail: {
      intentAndCompliance: { findings: ['Séance conforme au script prévu.'], metrics: [] },
      powerAndPacing: { findings: ['Pacing stable sur les intervalles.'], metrics: [] },
      heartRateAndEfficiency: { findings: ['FC cohérente avec la puissance.'], metrics: [] },
      cadenceAndTechnique: { findings: ['Pas de donnée de cadence.'], metrics: [] },
      loadAndFatigue: { findings: ['TSB stable.'], metrics: [] },
      recoveryAndWellness: { findings: ['Récupération correcte la veille.'], metrics: [] },
      athleteFeedbackResponse: { findings: ['RPE bas, cohérent avec une séance bien tolérée.'], metrics: [] },
      dataQualityAndSettings: { findings: ['Aucune anomalie de donnée détectée.'], metrics: [] },
    },
    flags: [],
    recommendations: [{ title: 'Sortie facile demain', rationale: 'Consolider la charge sans ajouter de fatigue.' }],
    questionsForAthlete: [],
    missingData: [],
  } satisfies RideAnalysisOutput

  it('a null headline still satisfies the real schema, and defaultHeadline derives an honest title from summary', () => {
    expect(output.headline).toBeNull()
    expect(defaultHeadline(output.summary)).toBe('Sortie de seuil bien exécutée, RPE bas et récupération correcte.')
  })
})
