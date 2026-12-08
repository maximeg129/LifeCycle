import { describe, it, expect } from 'vitest'
import {
  clampAvailableMinutes,
  summarizeRecentSessions,
  buildRideDateTime,
  dailyWorkoutExternalId,
  buildWorkoutEventPayload,
  formatStrengthExercisesAsText,
  signalToTrendLabel,
  type ActivityLike,
} from './daily-workout-types'

describe('clampAvailableMinutes', () => {
  it('passes through a value already in range', () => {
    expect(clampAvailableMinutes(90)).toBe(90)
  })

  it('rounds to the nearest whole minute', () => {
    expect(clampAvailableMinutes(45.6)).toBe(46)
  })

  it('floors to the minimum for a too-small value', () => {
    expect(clampAvailableMinutes(5)).toBe(15)
  })

  it('floors to the minimum for a negative value', () => {
    expect(clampAvailableMinutes(-30)).toBe(15)
  })

  it('caps at the maximum for a very large value', () => {
    expect(clampAvailableMinutes(600)).toBe(360)
  })

  it('falls back to the minimum for NaN', () => {
    expect(clampAvailableMinutes(NaN)).toBe(15)
  })

  it('falls back to the minimum for Infinity', () => {
    expect(clampAvailableMinutes(Infinity)).toBe(15)
  })
})

describe('summarizeRecentSessions', () => {
  const activities: ActivityLike[] = [
    { start_date_local: '2026-08-20T09:00:00', type: 'Ride', moving_time: 3600, icu_training_load: 55 },
    { start_date_local: '2026-08-25T09:00:00', type: 'Ride', moving_time: 5400, icu_training_load: 90 },
    { start_date_local: '2026-08-28T09:00:00', type: 'VirtualRide', moving_time: 1800, icu_training_load: 30 },
    // Outside the 7-day window ending 2026-08-28 (window starts 2026-08-21)
    { start_date_local: '2026-08-10T09:00:00', type: 'Ride', moving_time: 3600, icu_training_load: 60 },
    // Missing date — must be dropped rather than crash
    { start_date_local: null, type: 'Ride', moving_time: 1000, icu_training_load: 20 },
  ]

  it('keeps only sessions within the window and sorts oldest first', () => {
    const result = summarizeRecentSessions(activities, '2026-08-28', 7)
    expect(result.map((s) => s.date)).toEqual(['2026-08-25', '2026-08-28'])
  })

  it('converts moving_time seconds to whole minutes', () => {
    const result = summarizeRecentSessions(activities, '2026-08-28', 7)
    expect(result[0].durationMinutes).toBe(90)
    expect(result[1].durationMinutes).toBe(30)
  })

  it('carries over type and training load', () => {
    const result = summarizeRecentSessions(activities, '2026-08-28', 7)
    expect(result[1]).toMatchObject({ type: 'VirtualRide', trainingLoad: 30 })
  })

  it('returns an empty array when nothing falls in the window', () => {
    expect(summarizeRecentSessions(activities, '2026-01-01', 7)).toEqual([])
  })

  it('returns an empty array for an empty input', () => {
    expect(summarizeRecentSessions([], '2026-08-28', 7)).toEqual([])
  })

  it('classifies each session\'s real intensity zone from icu_intensity, independent of trainingLoad', () => {
    // Retour utilisateur : "j'ai fait une course avec quand même assez de
    // haute intensité" — icu_intensity (NP/FTP) is the signal that should
    // catch this, even when trainingLoad alone wouldn't say much about how
    // hard the session actually was.
    // ⚠️ icu_intensity is Intervals.icu's raw field — already a %FTP on a
    // ~0-150 scale (confirmed via real API samples), not a 0-1 fraction —
    // 102 here means IF 1.02. See CLAUDE.md for the completedRideZone bug
    // this fixture would otherwise mask.
    const raceDay: ActivityLike[] = [
      { start_date_local: '2026-08-27T09:00:00', type: 'Race', moving_time: 5400, icu_training_load: 80, icu_intensity: 102 },
    ]
    const result = summarizeRecentSessions(raceDay, '2026-08-28', 7)
    expect(result[0].intensityZone).toEqual({ zone: 4, label: 'Seuil' })
  })

  it('falls back to average watts / FTP when icu_intensity is absent', () => {
    const activities: ActivityLike[] = [
      { start_date_local: '2026-08-27T09:00:00', type: 'Ride', moving_time: 3600, average_watts: 190 },
    ]
    expect(summarizeRecentSessions(activities, '2026-08-28', 7, 200)[0].intensityZone).toEqual({ zone: 4, label: 'Seuil' })
  })

  it('reports null intensityZone when neither icu_intensity nor FTP/watts is available', () => {
    const activities: ActivityLike[] = [
      { start_date_local: '2026-08-27T09:00:00', type: 'Ride', moving_time: 3600 },
    ]
    expect(summarizeRecentSessions(activities, '2026-08-28', 7)[0].intensityZone).toBeNull()
  })

  it('classifies an easy endurance session as low zone even with a high trainingLoad number (a long ride can rack up load without being intense)', () => {
    // icu_intensity 60 means IF 0.60 (already %FTP-scale, see above).
    const longEasyRide: ActivityLike[] = [
      { start_date_local: '2026-08-27T09:00:00', type: 'Ride', moving_time: 4 * 3600, icu_training_load: 150, icu_intensity: 60 },
    ]
    expect(summarizeRecentSessions(longEasyRide, '2026-08-28', 7)[0].intensityZone).toEqual({ zone: 2, label: 'Endurance' })
  })
})

describe('buildRideDateTime', () => {
  it('combines a date and time into an ISO-ish datetime string', () => {
    expect(buildRideDateTime(new Date(2026, 7, 28), '09:30')).toBe('2026-08-28T09:30:00')
  })
})

describe('dailyWorkoutExternalId', () => {
  it('is deterministic for a given date', () => {
    expect(dailyWorkoutExternalId('2026-08-28')).toBe('lifecycle-daily-2026-08-28')
    expect(dailyWorkoutExternalId('2026-08-28')).toBe(dailyWorkoutExternalId('2026-08-28'))
  })

  it('differs across dates', () => {
    expect(dailyWorkoutExternalId('2026-08-28')).not.toBe(dailyWorkoutExternalId('2026-08-29'))
  })
})

describe('signalToTrendLabel', () => {
  it('maps a favorable signal to "favorable"', () => {
    expect(signalToTrendLabel(1)).toBe('favorable')
  })

  it('maps an unfavorable signal to "defavorable"', () => {
    expect(signalToTrendLabel(-1)).toBe('defavorable')
  })

  it('maps a neutral signal to "stable"', () => {
    expect(signalToTrendLabel(0)).toBe('stable')
  })

  it('maps null (insufficient history) to null rather than guessing', () => {
    expect(signalToTrendLabel(null)).toBeNull()
  })
})

describe('buildWorkoutEventPayload', () => {
  const proposal = {
    title: 'Endurance 90min',
    sportType: 'Ride',
    durationMinutes: 90,
    structuredWorkout: '- 90m 60-70% Endurance',
  }

  it('maps the proposal fields onto the Intervals.icu event shape', () => {
    const event = buildWorkoutEventPayload(proposal, '2026-08-28')
    expect(event).toEqual({
      externalId: 'lifecycle-daily-2026-08-28',
      name: 'Endurance 90min',
      sportType: 'Ride',
      startDateLocal: '2026-08-28',
      description: '- 90m 60-70% Endurance',
      durationSeconds: 5400,
    })
  })

  it('falls back to Ride when sportType is empty', () => {
    const event = buildWorkoutEventPayload({ ...proposal, sportType: '' }, '2026-08-28')
    expect(event.sportType).toBe('Ride')
  })

  it('omits durationSeconds when durationMinutes is not positive', () => {
    const event = buildWorkoutEventPayload({ ...proposal, durationMinutes: 0 }, '2026-08-28')
    expect(event.durationSeconds).toBeUndefined()
  })

  it('uses the same externalId as dailyWorkoutExternalId for the same date, so re-sending upserts', () => {
    const event = buildWorkoutEventPayload(proposal, '2026-08-28')
    expect(event.externalId).toBe(dailyWorkoutExternalId('2026-08-28'))
  })

  it('falls back to a formatted exercise list when structuredWorkout is absent (a strength session)', () => {
    const strengthProposal = {
      title: 'Force bas du corps',
      sportType: 'WeightTraining',
      durationMinutes: 45,
      strengthExercises: [{ name: 'Squat', sets: 4, reps: '5', loadGuidance: 'charge lourde (RPE 8)' }],
    }
    const event = buildWorkoutEventPayload(strengthProposal, '2026-08-28')
    expect(event.description).toBe('Squat : 4x5 — charge lourde (RPE 8)')
  })

  it('produces an empty description when neither structuredWorkout nor strengthExercises is given', () => {
    const bareProposal = { title: 'x', sportType: 'Ride', durationMinutes: 30 }
    const event = buildWorkoutEventPayload(bareProposal, '2026-08-28')
    expect(event.description).toBe('')
  })
})

describe('formatStrengthExercisesAsText', () => {
  it('formats one exercise as "name : setsxreps — loadGuidance"', () => {
    expect(formatStrengthExercisesAsText([{ name: 'Squat', sets: 4, reps: '5', loadGuidance: 'charge lourde' }])).toBe('Squat : 4x5 — charge lourde')
  })

  it('appends rest time when given', () => {
    expect(formatStrengthExercisesAsText([{ name: 'Squat', sets: 4, reps: '5', loadGuidance: 'charge lourde', restSeconds: 120 }])).toBe('Squat : 4x5 — charge lourde (repos 120s)')
  })

  it('joins several exercises with newlines, in order', () => {
    const text = formatStrengthExercisesAsText([
      { name: 'Squat', sets: 4, reps: '5', loadGuidance: 'charge lourde' },
      { name: 'Fentes bulgares', sets: 3, reps: '8-10', loadGuidance: 'charge modérée' },
    ])
    expect(text).toBe('Squat : 4x5 — charge lourde\nFentes bulgares : 3x8-10 — charge modérée')
  })

  it('returns an empty string for an empty list', () => {
    expect(formatStrengthExercisesAsText([])).toBe('')
  })
})
