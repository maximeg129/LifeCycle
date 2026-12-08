import { describe, it, expect } from 'vitest'
import { buildTrainingHistorySummary, formatTrainingHistoryForPrompt, type TrainingHistoryActivityLike } from './training-history-types'

const REF = '2026-01-29' // windowDays=28 -> oldest '2026-01-01', mid '2026-01-15'

describe('buildTrainingHistorySummary', () => {
  it('returns all-null/zero fields for an empty activity list', () => {
    const s = buildTrainingHistorySummary([], 200, REF, 28)
    expect(s.activityCount).toBe(0)
    expect(s.totalHours).toBe(0)
    expect(s.longestRideHours).toBeNull()
    expect(s.zoneTimePct).toBeNull()
    expect(s.volumeTrend).toBeNull()
    expect(s.avgRpe).toBeNull()
    expect(s.ratedSessionsPct).toBeNull()
  })

  it('aggregates volume/longest-ride/zone-distribution/RPE/rated% across a realistic window', () => {
    const activities: TrainingHistoryActivityLike[] = [
      { start_date_local: '2026-01-05T08:00:00', moving_time: 7200, icu_intensity: 60 }, // 2h, Z2 (icu_intensity already %FTP-scale, not a fraction)
      { start_date_local: '2026-01-10T08:00:00', moving_time: 3600, icu_intensity: 100, icu_rpe: 7 }, // 1h, Z4
      { start_date_local: '2026-01-20T08:00:00', moving_time: 10800, icu_intensity: 65 }, // 3h, Z2
      { start_date_local: '2026-01-25T08:00:00', moving_time: 9000, feel: 2 }, // 2.5h, no power -> unclassifiable
      { start_date_local: '2026-01-12T08:00:00', moving_time: 3600, type: 'WeightTraining' }, // excluded entirely
    ]
    const s = buildTrainingHistorySummary(activities, 200, REF, 28)

    expect(s.activityCount).toBe(4) // musculation excluded
    expect(s.totalHours).toBe(8.5)
    expect(s.avgWeeklyHours).toBe(2.1) // 8.5h / (28/7=4 weeks)
    expect(s.longestRideHours).toBe(3)
    expect(s.highIntensityCount).toBe(1) // only the icu_intensity=100 (IF 1.0) ride
    expect(s.zoneTimePct).toEqual({ 2: 83, 4: 17 }) // 300min/360 and 60min/360, the unclassifiable ride excluded from the base
    expect(s.volumeTrend).toBe('increasing') // first half 180min, second half 330min
    expect(s.avgRpe).toBe(7) // only one ride carries an RPE
    expect(s.ratedSessionsPct).toBe(50) // 2 of 4 rides carry RPE or feel
  })

  it('excludes a ride before the window and one after the reference date', () => {
    const activities: TrainingHistoryActivityLike[] = [
      { start_date_local: '2025-12-31T08:00:00', moving_time: 3600 }, // just before oldest (2026-01-01)
      { start_date_local: '2026-01-30T08:00:00', moving_time: 3600 }, // just after reference date
      { start_date_local: '2026-01-15T08:00:00', moving_time: 3600 }, // in range
    ]
    const s = buildTrainingHistorySummary(activities, 200, REF, 28)
    expect(s.activityCount).toBe(1)
  })

  it('classifies "decreasing" when the second half of the window has clearly less volume', () => {
    const activities: TrainingHistoryActivityLike[] = [
      { start_date_local: '2026-01-05T08:00:00', moving_time: 18000 }, // 5h, first half
      { start_date_local: '2026-01-20T08:00:00', moving_time: 6000 }, // first part of 100min, second half
    ]
    const s = buildTrainingHistorySummary(activities, null, REF, 28)
    expect(s.volumeTrend).toBe('decreasing')
  })

  it('classifies "stable" when the two halves are within the 15% threshold', () => {
    const activities: TrainingHistoryActivityLike[] = [
      { start_date_local: '2026-01-05T08:00:00', moving_time: 6000 }, // 100min, first half
      { start_date_local: '2026-01-20T08:00:00', moving_time: 6300 }, // 105min, second half (+5%)
    ]
    const s = buildTrainingHistorySummary(activities, null, REF, 28)
    expect(s.volumeTrend).toBe('stable')
  })

  it('zoneTimePct stays null when FTP is unknown and no ride carries real power', () => {
    const activities: TrainingHistoryActivityLike[] = [{ start_date_local: '2026-01-05T08:00:00', moving_time: 3600 }]
    const s = buildTrainingHistorySummary(activities, null, REF, 28)
    expect(s.zoneTimePct).toBeNull()
    expect(s.highIntensityCount).toBe(0)
  })
})

describe('formatTrainingHistoryForPrompt', () => {
  it('returns an explicit "no data" sentence for an empty window', () => {
    const s = buildTrainingHistorySummary([], 200, REF, 28)
    const text = formatTrainingHistoryForPrompt(s)
    expect(text).toContain('Aucune sortie vélo enregistrée')
    expect(text).toContain('28 derniers jours')
  })

  it('assembles every computable field, and names the ceiling honestly when zone distribution is missing', () => {
    const withZones = buildTrainingHistorySummary(
      [
        { start_date_local: '2026-01-05T08:00:00', moving_time: 7200, icu_intensity: 60 },
        { start_date_local: '2026-01-10T08:00:00', moving_time: 3600, icu_intensity: 100, icu_rpe: 7 },
      ],
      200,
      REF,
      28
    )
    const text = formatTrainingHistoryForPrompt(withZones)
    expect(text).toContain('2 sorties')
    expect(text).toContain('3h au total')
    expect(text).toContain('Sortie la plus longue : 2h')
    expect(text).toContain('Z2')
    expect(text).toContain('Z4')
    expect(text).toContain('1 sortie(s) en zone Seuil')
    expect(text).toContain('RPE moyen déclaré sur ces sorties : 7/10')

    const withoutPower = buildTrainingHistorySummary([{ start_date_local: '2026-01-05T08:00:00', moving_time: 3600 }], null, REF, 28)
    expect(formatTrainingHistoryForPrompt(withoutPower)).toContain('Répartition par zone non calculable')
  })
})
