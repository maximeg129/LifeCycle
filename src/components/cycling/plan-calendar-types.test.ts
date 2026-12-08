import { describe, it, expect } from 'vitest'
import { parseStructuredWorkoutProfile, averageIntensityPct, zoneForPct, completedRideZone, workoutProfileBars, applyPreRaceIntensityGuard } from './plan-calendar-types'
import type { PlanWeekSessionWithValidation } from './training-plan-types'

const EXAMPLE_SCRIPT = `Échauffement
- 15m ramp 55-65%

Corps de séance 4x
- 5m 95-105%
- 3m 50%

Retour au calme
- 10m 55%`

describe('parseStructuredWorkoutProfile', () => {
  it('parses the reference example from STRUCTURED_WORKOUT_SYNTAX', () => {
    const steps = parseStructuredWorkoutProfile(EXAMPLE_SCRIPT)
    // Échauffement (1) + Corps de séance 4x (2 steps × 4 = 8) + Retour au calme (1) = 10
    expect(steps).toHaveLength(10)
  })

  it('expands a repeated section per its "Nx" suffix', () => {
    const steps = parseStructuredWorkoutProfile(EXAMPLE_SCRIPT)
    const repeated = steps.filter((s) => s.durationSeconds === 300 && s.pctFtp === 100)
    expect(repeated).toHaveLength(4)
  })

  it('takes the midpoint of a ramp/range target, keeping the real bounds too', () => {
    const steps = parseStructuredWorkoutProfile(EXAMPLE_SCRIPT)
    expect(steps[0]).toEqual({ durationSeconds: 900, pctFtp: 60, pctFtpLow: 55, pctFtpHigh: 65 })
  })

  it('handles a single-value target (no range) — low/high collapse to the same value', () => {
    const steps = parseStructuredWorkoutProfile('Retour au calme\n- 10m 55%')
    expect(steps).toEqual([{ durationSeconds: 600, pctFtp: 55, pctFtpLow: 55, pctFtpHigh: 55 }])
  })

  it('converts hours and seconds correctly', () => {
    const steps = parseStructuredWorkoutProfile('Section\n- 1h 60%\n- 30s 150%')
    expect(steps).toEqual([
      { durationSeconds: 3600, pctFtp: 60, pctFtpLow: 60, pctFtpHigh: 60 },
      { durationSeconds: 30, pctFtp: 150, pctFtpLow: 150, pctFtpHigh: 150 },
    ])
  })

  it('skips a step line it cannot parse (e.g. an absolute-watts target) rather than throwing', () => {
    const steps = parseStructuredWorkoutProfile('Section\n- 5m 250w\n- 5m 100%')
    expect(steps).toEqual([{ durationSeconds: 300, pctFtp: 100, pctFtpLow: 100, pctFtpHigh: 100 }])
  })

  it('returns an empty array for missing/empty input', () => {
    expect(parseStructuredWorkoutProfile(undefined)).toEqual([])
    expect(parseStructuredWorkoutProfile(null)).toEqual([])
    expect(parseStructuredWorkoutProfile('')).toEqual([])
  })

  it('ignores a section with no valid step lines', () => {
    expect(parseStructuredWorkoutProfile('Notes\nJuste du texte libre, pas une étape.')).toEqual([])
  })
})

describe('averageIntensityPct', () => {
  it('computes a duration-weighted average', () => {
    // 10m@50% + 5m@100% -> (600*50 + 300*100) / 900 = 66.67
    const avg = averageIntensityPct([{ durationSeconds: 600, pctFtp: 50 }, { durationSeconds: 300, pctFtp: 100 }])
    expect(avg).toBeCloseTo(66.67, 1)
  })

  it('returns null for an empty list rather than 0', () => {
    expect(averageIntensityPct([])).toBeNull()
  })
})

describe('zoneForPct', () => {
  it('classifies recovery intensity', () => {
    expect(zoneForPct(40).label).toBe('Récupération')
  })

  it('classifies endurance intensity', () => {
    expect(zoneForPct(65).label).toBe('Endurance')
  })

  it('classifies threshold intensity at the exact lower bound', () => {
    expect(zoneForPct(90).label).toBe('Seuil')
  })

  it('classifies the boundary between Seuil and VO2max correctly (maxPct exclusive)', () => {
    expect(zoneForPct(104).label).toBe('Seuil')
    expect(zoneForPct(105).label).toBe('VO2max')
  })

  it('falls back to the top zone for an extreme value', () => {
    expect(zoneForPct(300).label).toBe('Neuromusculaire')
  })

  it('gives every zone a real color, never an empty string', () => {
    for (const pct of [10, 60, 80, 95, 110, 130, 200]) {
      expect(zoneForPct(pct).color).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })
})

describe('completedRideZone', () => {
  // ⚠️ icu_intensity is Intervals.icu's own raw field — already a %FTP on a
  // ~0-150 scale (confirmed via real API samples indexed on the Intervals.icu
  // forum, e.g. "icu_intensity": 86.04798), NOT a 0-1 fraction. These fixtures
  // use realistic percent-scale values on purpose — a previous version of
  // this test used a fraction (0.85) and still "passed" under the bug
  // (completedRideZone multiplied it by 100 again), which is exactly how
  // this double-scaling defect went unnoticed. See CLAUDE.md.
  it('prefers icu_intensity when present', () => {
    const zone = completedRideZone({ icu_intensity: 85 }, 250)
    expect(zone?.label).toBe('Tempo')
  })

  it('falls back to bestAverageWatts/ftp when icu_intensity is absent', () => {
    const zone = completedRideZone({ icu_average_watts: 225 }, 250)
    // 225/250 = 90% -> Seuil
    expect(zone?.label).toBe('Seuil')
  })

  it('returns null when neither icu_intensity nor a computable watts/ftp ratio is available', () => {
    expect(completedRideZone({}, 250)).toBeNull()
    expect(completedRideZone({ icu_average_watts: 200 }, null)).toBeNull()
  })

  // Bug réel corrigé — retour utilisateur, sortie "Three Sisters" (6 déc.) :
  // une longue sortie d'endurance (icu_intensity réel ~65, donc IF 0.65)
  // était classée Z7 "Neuromusculaire" au lieu de Z2 "Endurance"/Z3 "Tempo",
  // parce que `completedRideZone` multipliait ce %FTP déjà réel par 100 une
  // deuxième fois (85 * 100 = 8500% -> toujours Z7, quelle que soit la vraie
  // intensité). Ce test fige le comportement correct pour n'importe quelle
  // sortie d'endurance/tempo réaliste : jamais Z6/Z7 pour un IF modéré.
  it('never misclassifies a moderate-intensity ride into Z6/Z7 (regression — "Three Sisters" bug)', () => {
    // A long endurance ride: icu_intensity 65 means IF 0.65 — squarely Z2.
    const endurance = completedRideZone({ icu_intensity: 65 }, 250)
    expect(endurance?.zone).toBe(2)
    expect(endurance?.label).toBe('Endurance')

    // A tempo-leaning ride: icu_intensity 82 means IF 0.82 — Z3, not Z7.
    const tempo = completedRideZone({ icu_intensity: 82 }, 250)
    expect(tempo?.zone).toBe(3)
    expect(tempo?.label).toBe('Tempo')

    // Even a hard race-day IF (1.05 -> 105) stays in the plausible Z4/Z5
    // range — never the unbounded top zone just because a real-world value
    // happens to exceed 100.
    const race = completedRideZone({ icu_intensity: 105 }, 250)
    expect(race?.zone).toBeLessThanOrEqual(5)
  })
})

describe('workoutProfileBars', () => {
  it('returns [] for an empty step list', () => {
    expect(workoutProfileBars([])).toEqual([])
  })

  it('sizes bar width by share of total duration', () => {
    // 600s + 300s = 900s total -> 66.67% / 33.33%
    const bars = workoutProfileBars([{ durationSeconds: 600, pctFtp: 50 }, { durationSeconds: 300, pctFtp: 100 }])
    expect(bars[0].widthPct).toBeCloseTo(66.67, 1)
    expect(bars[1].widthPct).toBeCloseTo(33.33, 1)
  })

  it('sizes bar height relative to the session peak, not an absolute %FTP scale', () => {
    // peak = 100 -> heights 50% and 100%, regardless of how "hard" 100% is in absolute terms
    const bars = workoutProfileBars([{ durationSeconds: 300, pctFtp: 50 }, { durationSeconds: 300, pctFtp: 100 }])
    expect(bars[0].heightPct).toBeCloseTo(50, 1)
    expect(bars[1].heightPct).toBeCloseTo(100, 1)
  })

  it('floors height at 4% so a low-intensity recovery step stays visible', () => {
    const bars = workoutProfileBars([{ durationSeconds: 300, pctFtp: 1 }, { durationSeconds: 300, pctFtp: 100 }])
    expect(bars[0].heightPct).toBe(4)
  })

  it('gives every bar a real color', () => {
    const bars = workoutProfileBars([{ durationSeconds: 300, pctFtp: 60 }])
    expect(bars[0].color).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('returns [] rather than dividing by zero when total duration is 0', () => {
    expect(workoutProfileBars([{ durationSeconds: 0, pctFtp: 100 }])).toEqual([])
  })
})

describe('applyPreRaceIntensityGuard', () => {
  // ⚠️ Bug réel corrigé : une séance "Grimpeur raide très spécifique"
  // (Seuil/VO2max) programmée le jour AVANT un objectif daté — aucune des
  // 3 étapes qui composent une semaine (trainingPlanGeneration/
  // planWeekSessions/assignSessionDates[ByAvailability]) n'a jamais à la
  // fois le contenu ET la date d'un objectif en main. Ce describe vérifie
  // le garde-fou qui tourne APRÈS que les dates sont réelles.
  function cyclingSession(overrides: Partial<PlanWeekSessionWithValidation> & { date: string }): PlanWeekSessionWithValidation {
    return {
      sessionKind: 'cycling',
      title: 'Séance',
      sportType: 'Ride',
      durationMinutes: 60,
      intensityLabel: 'Endurance',
      rationale: 'x',
      structuredWorkout: 'Section\n- 60m 60%', // facile (Z2) par défaut
      ...overrides,
    }
  }

  const easyEarly = () => cyclingSession({ title: 'Endurance longue', date: '2026-03-02', structuredWorkout: 'Section\n- 90m 60%' })
  const tempoMidWeek = () => cyclingSession({ title: 'Tempo', date: '2026-03-04', structuredWorkout: 'Section\n- 40m 80%' })
  const hardDayBefore = () => cyclingSession({ title: 'Grimpeur raide très spécifique', date: '2026-03-07', structuredWorkout: 'Section\n- 20m 95-100%' })
  const GOAL = { eventName: 'Millars', anchorDate: '2026-03-08' } // dimanche

  it('swaps a hard session the day before the goal with the earliest easy session of the same week', () => {
    const result = applyPreRaceIntensityGuard([easyEarly(), tempoMidWeek(), hardDayBefore()], [GOAL])
    expect(result.warnings).toEqual([])
    expect(result.swaps).toHaveLength(1)
    expect(result.swaps[0]).toEqual({
      hardTitle: 'Grimpeur raide très spécifique',
      easyTitle: 'Endurance longue',
      eventName: 'Millars',
      newHardDate: '2026-03-02', // la dure recule à la date de la plus ancienne séance facile
      newEasyDate: '2026-03-07', // la facile prend sa place juste avant l'objectif
    })
    expect(result.sessions.find((s) => s.title === 'Grimpeur raide très spécifique')?.date).toBe('2026-03-02')
    expect(result.sessions.find((s) => s.title === 'Endurance longue')?.date).toBe('2026-03-07')
  })

  it('leaves an already-easy session the day before the goal untouched — nothing to fix', () => {
    const easyDayBefore = cyclingSession({ title: 'Récup', date: '2026-03-07', structuredWorkout: 'Section\n- 30m 55%' })
    const result = applyPreRaceIntensityGuard([easyEarly(), easyDayBefore], [GOAL])
    expect(result.swaps).toEqual([])
    expect(result.warnings).toEqual([])
  })

  it('warns honestly, without touching any date, when no easier same-week session is available to swap', () => {
    const result = applyPreRaceIntensityGuard([hardDayBefore()], [GOAL])
    expect(result.swaps).toEqual([])
    expect(result.warnings).toEqual([{ title: 'Grimpeur raide très spécifique', date: '2026-03-07', eventName: 'Millars', daysBeforeGoal: 1 }])
    expect(result.sessions[0].date).toBe('2026-03-07') // inchangée
  })

  it('never pulls a donor from the goal day itself, even if that session is easy', () => {
    const easyOnGoalDay = cyclingSession({ title: 'Jour J', date: '2026-03-08', structuredWorkout: 'Section\n- 30m 55%' })
    const result = applyPreRaceIntensityGuard([hardDayBefore(), easyOnGoalDay], [GOAL])
    // Aucune candidate hors de la fenêtre protégée + jour de l'objectif → avertissement, jamais une permutation qui enverrait la séance dure sur le jour de la course.
    expect(result.swaps).toEqual([])
    expect(result.warnings).toHaveLength(1)
  })

  it('never touches a strength session — neither flagged nor used as a donor', () => {
    const strengthDayBefore: PlanWeekSessionWithValidation = {
      sessionKind: 'strength', title: 'Force', sportType: 'WeightTraining', durationMinutes: 45, intensityLabel: 'Force', rationale: 'x', date: '2026-03-07',
    }
    const result = applyPreRaceIntensityGuard([easyEarly(), strengthDayBefore], [GOAL])
    expect(result.swaps).toEqual([])
    expect(result.warnings).toEqual([])
    expect(result.sessions.find((s) => s.sessionKind === 'strength')?.date).toBe('2026-03-07')
  })

  it('returns everything unchanged for an empty goal list or an empty session list', () => {
    expect(applyPreRaceIntensityGuard([hardDayBefore()], [])).toEqual({ sessions: [hardDayBefore()], swaps: [], warnings: [] })
    expect(applyPreRaceIntensityGuard([], [GOAL])).toEqual({ sessions: [], swaps: [], warnings: [] })
  })
})
