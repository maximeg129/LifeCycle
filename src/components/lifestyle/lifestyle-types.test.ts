import { describe, it, expect } from 'vitest'
import {
  getDayId,
  getLastDayIds,
  dayIdToSeconds,
  average,
  trendPct,
  buildDailySeries,
  computeReadiness,
  readinessBaselineLookbackDays,
  computeGoalProgress,
  mergeDailyWellness,
  buildMergedDailySeries,
  pickLatestWithData,
  sleepQualityBand,
  previousValue,
  vitalTrend,
  formatSleepDuration,
  buildRecoveryNotes,
  type HealthMetricLike,
} from './lifestyle-types'

function ts(seconds: number) {
  return { seconds }
}

function dateSeconds(y: number, m: number, d: number) {
  return Math.floor(new Date(y, m - 1, d).getTime() / 1000)
}

describe('getDayId', () => {
  it('formats yyyy-MM-dd with zero-padding', () => {
    expect(getDayId(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

describe('getLastDayIds', () => {
  it('returns count days ending at `from`, oldest first', () => {
    const ids = getLastDayIds(3, new Date(2026, 2, 10))
    expect(ids).toEqual(['2026-03-08', '2026-03-09', '2026-03-10'])
  })

  it('handles month rollover', () => {
    const ids = getLastDayIds(3, new Date(2026, 2, 1))
    expect(ids).toEqual(['2026-02-27', '2026-02-28', '2026-03-01'])
  })
})

describe('average', () => {
  it('averages a list of numbers', () => {
    expect(average([1, 2, 3])).toBe(2)
  })
  it('returns 0 for an empty list', () => {
    expect(average([])).toBe(0)
  })
})

describe('trendPct', () => {
  it('computes percent change', () => {
    expect(trendPct(50, 60)).toBe(20)
    expect(trendPct(60, 50)).toBe(-17)
  })
  it('returns 0 when the starting value is 0', () => {
    expect(trendPct(0, 60)).toBe(0)
  })
})

describe('buildDailySeries', () => {
  it('maps entries onto the requested day ids, leaving gaps empty', () => {
    const metrics: HealthMetricLike[] = [
      { date: ts(dateSeconds(2026, 3, 1)), sleepHours: 7 },
      { date: ts(dateSeconds(2026, 3, 3)), sleepHours: 8 },
    ]
    const series = buildDailySeries(metrics, ['2026-03-01', '2026-03-02', '2026-03-03'])
    expect(series.map((s) => s.dayId)).toEqual(['2026-03-01', '2026-03-02', '2026-03-03'])
    expect(series[0].sleepHours).toBe(7)
    expect(series[1].sleepHours).toBeUndefined()
    expect(series[2].sleepHours).toBe(8)
  })
})

describe('computeReadiness', () => {
  it('returns null when there is no entry', () => {
    expect(computeReadiness(undefined)).toBeNull()
  })

  it('returns null when the entry has none of the relevant fields', () => {
    expect(computeReadiness({ date: null })).toBeNull()
  })

  it('averages sleepQuality, inverted stress, and mood*10', () => {
    // sleepQuality 80, stress 20 (-> 80), mood 8 (-> 80): average 80
    expect(computeReadiness({ date: null, sleepQuality: 80, stressScore: 20, mood: 8 })).toBe(80)
  })

  it('works with a partial entry', () => {
    expect(computeReadiness({ date: null, sleepQuality: 60 })).toBe(60)
  })

  // Intégration du texte d'un ami décrivant un coach concurrent (CLAUDE.md) :
  // "sickness... changing the plan" — une maladie plafonne le readiness,
  // elle ne se moyenne pas avec le reste.
  it('overrides to a low fixed value when the athlete is marked ill, regardless of other fields', () => {
    expect(computeReadiness({ date: null, isIll: true, sleepQuality: 95, mood: 10, stressScore: 0 })).toBe(15)
  })

  it('folds muscle soreness into the average, inverted like stress (0 = no soreness -> 100)', () => {
    expect(computeReadiness({ date: null, muscleSoreness: 0 })).toBe(100)
    expect(computeReadiness({ date: null, muscleSoreness: 10 })).toBe(0)
    // sleepQuality 80, soreness 4 (-> 60): average 70
    expect(computeReadiness({ date: null, sleepQuality: 80, muscleSoreness: 4 })).toBe(70)
  })
})

describe('buildRecoveryNotes', () => {
  it('is empty without an entry or with no relevant field set', () => {
    expect(buildRecoveryNotes(undefined)).toEqual([])
    expect(buildRecoveryNotes({ date: null })).toEqual([])
    expect(buildRecoveryNotes({ date: null, isIll: false, muscleSoreness: 2, alcoholUnits: 0 })).toEqual([])
  })

  it('notes illness', () => {
    expect(buildRecoveryNotes({ date: null, isIll: true })[0]).toContain('malade')
  })

  it('notes high soreness (>=7) but not a mild one', () => {
    expect(buildRecoveryNotes({ date: null, muscleSoreness: 7 })[0]).toContain('Courbatures élevées')
    expect(buildRecoveryNotes({ date: null, muscleSoreness: 6 })).toEqual([])
  })

  it('notes alcohol as a possible explanation, never a verdict', () => {
    const notes = buildRecoveryNotes({ date: null, alcoholUnits: 2 })
    expect(notes[0]).toContain('2 verre')
    expect(notes[0].toLowerCase()).toContain('possible')
  })

  it('combines all three when all are present', () => {
    expect(buildRecoveryNotes({ date: null, isIll: true, muscleSoreness: 8, alcoholUnits: 1 })).toHaveLength(3)
  })
})

/**
 * Builds 36 consecutive days of history for `field`, referenceDay's most
 * recent 8 days (the "recent" window splitRecentBaseline compares) set to
 * `recentValue`, the preceding 28 days ("baseline") set to `baselineValue` —
 * enough points in both windows for a real (non-null) trend score.
 */
function buildTrendHistory(
  field: 'hrv' | 'restingHR',
  baselineValue: number,
  recentValue: number,
  referenceDay = '2026-03-31'
): (HealthMetricLike & { dayId: string })[] {
  const ref = new Date(referenceDay + 'T00:00:00')
  const days: (HealthMetricLike & { dayId: string })[] = []
  for (let i = 35; i >= 0; i--) {
    const d = new Date(ref)
    d.setDate(d.getDate() - i)
    days.push({ date: null, dayId: getDayId(d), [field]: i <= 7 ? recentValue : baselineValue })
  }
  return days
}

describe('computeReadiness — HRV/FC repos (history)', () => {
  const referenceDay = '2026-03-31'

  // Un swing >= 20% (READINESS_TREND_FULL_SWING_PCT) sature l'échelle —
  // ces fixtures sont volontairement bien au-delà pour tester le plafond/
  // plancher plutôt que la zone intermédiaire (voir les tests "continu"
  // plus bas pour un swing partiel).
  it('adds a strongly favorable HRV trend (recent >> baseline) as a saturated 100 component', () => {
    const history = buildTrendHistory('hrv', 40, 60, referenceDay) // +50%
    expect(computeReadiness({ date: null, dayId: referenceDay }, history)).toBe(100)
  })

  it('adds a strongly unfavorable HRV trend (recent << baseline) as a saturated 0 component', () => {
    const history = buildTrendHistory('hrv', 60, 40, referenceDay) // -33%
    expect(computeReadiness({ date: null, dayId: referenceDay }, history)).toBe(0)
  })

  it('adds a strongly favorable resting-HR trend (recent MUCH lower than baseline) as a saturated 100 component', () => {
    const history = buildTrendHistory('restingHR', 80, 55, referenceDay) // -31%, lower-better
    expect(computeReadiness({ date: null, dayId: referenceDay }, history)).toBe(100)
  })

  it('adds a strongly unfavorable resting-HR trend (recent MUCH higher than baseline) as a saturated 0 component', () => {
    const history = buildTrendHistory('restingHR', 55, 80, referenceDay)
    expect(computeReadiness({ date: null, dayId: referenceDay }, history)).toBe(0)
  })

  // Le point même de ce correctif (retour utilisateur, écart persistant
  // avec WHOOP) : une tendance NETTEMENT favorable pèse plus qu'une
  // tendance à peine favorable, plutôt que les deux comptant pour le même
  // "+1" (ancien comportement 0/50/100). Valeurs exactes calculées à la
  // main : +10% -> 50+(10/20)*50=75 ; +5% -> 50+(5/20)*50=62.5 -> 63.
  it('scores a moderate favorable HRV trend proportionally, not saturated', () => {
    const history = buildTrendHistory('hrv', 100, 110, referenceDay) // +10%
    expect(computeReadiness({ date: null, dayId: referenceDay }, history)).toBe(75)
  })

  it('scores a mild favorable HRV trend closer to neutral than to 100', () => {
    const history = buildTrendHistory('hrv', 100, 105, referenceDay) // +5%
    expect(computeReadiness({ date: null, dayId: referenceDay }, history)).toBe(63)
  })

  it('blends a strongly favorable HRV trend with sleepQuality (average of the two)', () => {
    const history = buildTrendHistory('hrv', 40, 60, referenceDay) // saturates to 100
    expect(computeReadiness({ date: null, dayId: referenceDay, sleepQuality: 80 }, history)).toBe(90)
  })

  it('computes readiness purely from HRV+resting-HR trends when sleep/stress/mood are all absent', () => {
    const hrvHistory = buildTrendHistory('hrv', 40, 60, referenceDay) // saturates to 100
    const rhrHistory = buildTrendHistory('restingHR', 80, 55, referenceDay) // saturates to 100
    const history = hrvHistory.map((d, i) => ({ ...d, restingHR: rhrHistory[i].restingHR }))
    expect(computeReadiness({ date: null, dayId: referenceDay }, history)).toBe(100)
  })

  it('omits HRV/RHR (falls back to sleep/stress/mood only) when history is not supplied', () => {
    expect(computeReadiness({ date: null, dayId: referenceDay, sleepQuality: 80 })).toBe(80)
  })

  it('omits HRV/RHR when latest has no dayId, even if history is supplied', () => {
    const history = buildTrendHistory('hrv', 40, 60, referenceDay)
    expect(computeReadiness({ date: null, sleepQuality: 80 }, history)).toBe(80)
  })

  it('omits HRV/RHR when there is not enough baseline history yet', () => {
    // Only 5 days of history — splitRecentBaseline needs >=2 points in a
    // preceding baseline window it simply doesn't have here.
    const short: (HealthMetricLike & { dayId: string })[] = ['2026-03-27', '2026-03-28', '2026-03-29', '2026-03-30', '2026-03-31'].map((dayId) => ({
      date: null,
      dayId,
      hrv: 60,
    }))
    expect(computeReadiness({ date: null, dayId: referenceDay, sleepQuality: 80 }, short)).toBe(80)
  })

  it('returns null when only HRV/RHR were candidates and neither has a usable trend', () => {
    const short: (HealthMetricLike & { dayId: string })[] = [{ date: null, dayId: referenceDay, hrv: 60 }]
    expect(computeReadiness({ date: null, dayId: referenceDay }, short)).toBeNull()
  })
})

describe('readinessBaselineLookbackDays', () => {
  it('matches GOVERNOR_BASELINE_WINDOW (28 days, ≥4 semaines per principle-2)', () => {
    expect(readinessBaselineLookbackDays()).toBe(28)
  })
})

describe('computeGoalProgress', () => {
  it('caps at 100% for a "min" goal once the average meets the target', () => {
    const recent: HealthMetricLike[] = [{ date: null, sleepHours: 8 }, { date: null, sleepHours: 9 }]
    const progress = computeGoalProgress({ metric: 'sleepHours', target: 7, direction: 'min' }, recent)
    expect(progress.met).toBe(true)
    expect(progress.pct).toBe(100)
    expect(progress.currentAvg).toBeCloseTo(8.5)
  })

  it('scales proportionally below target for a "min" goal', () => {
    const recent: HealthMetricLike[] = [{ date: null, sleepHours: 3.5 }]
    const progress = computeGoalProgress({ metric: 'sleepHours', target: 7, direction: 'min' }, recent)
    expect(progress.met).toBe(false)
    expect(progress.pct).toBe(50)
  })

  it('treats being under target as 100% for a "max" goal', () => {
    const recent: HealthMetricLike[] = [{ date: null, stressScore: 20 }]
    const progress = computeGoalProgress({ metric: 'stressScore', target: 30, direction: 'max' }, recent)
    expect(progress.met).toBe(true)
    expect(progress.pct).toBe(100)
  })

  it('degrades the score when average exceeds a "max" target', () => {
    const recent: HealthMetricLike[] = [{ date: null, stressScore: 60 }]
    const progress = computeGoalProgress({ metric: 'stressScore', target: 30, direction: 'max' }, recent)
    expect(progress.met).toBe(false)
    expect(progress.pct).toBe(50)
  })

  it('returns 0/false when there is no data for the tracked metric', () => {
    const progress = computeGoalProgress({ metric: 'hrv', target: 60, direction: 'min' }, [{ date: null, sleepHours: 7 }])
    expect(progress.pct).toBe(0)
    expect(progress.met).toBe(false)
  })
})

describe('sleepQualityBand', () => {
  it('matches Intervals.icu\'s own boundaries (90/80/60)', () => {
    expect(sleepQualityBand(95)).toBe('great')
    expect(sleepQualityBand(90)).toBe('great')
    expect(sleepQualityBand(89)).toBe('good')
    expect(sleepQualityBand(82)).toBe('good') // the screenshot's own score, "Q2"/Good
    expect(sleepQualityBand(80)).toBe('good')
    expect(sleepQualityBand(79)).toBe('average')
    expect(sleepQualityBand(60)).toBe('average')
    expect(sleepQualityBand(59)).toBe('poor')
    expect(sleepQualityBand(0)).toBe('poor')
  })
})

describe('mergeDailyWellness', () => {
  it('fills every field from wellness when nothing was manually logged, using sleepScore (0-100) for sleepQuality', () => {
    const merged = mergeDailyWellness(undefined, { sleepSecs: 27000, sleepScore: 88, hrv: 62, mood: 7 })
    expect(merged).toEqual({ date: null, sleepHours: 7.5, sleepQuality: 88, hrv: 62, stressScore: undefined, mood: 7 })
  })

  // Regression: caught live via user feedback (a screenshot of their own
  // Intervals.icu day view showing "82 Q2" side by side) — Intervals.icu's
  // own `sleepQuality` field is a derived 1-4 band (Great/Good/Average/
  // Poor), NOT a percentage. Preferring it over sleepScore used to turn a
  // "Good" night (2) into "Qualité 2%".
  it('prefers sleepScore (real 0-100) over the raw 1-4 sleepQuality band when both are present', () => {
    const merged = mergeDailyWellness(undefined, { sleepSecs: 27060, sleepScore: 82, sleepQuality: 2 })
    expect(merged?.sleepQuality).toBe(82)
  })

  it('falls back to a band-derived estimate when only the raw 1-4 category is present (no score)', () => {
    const merged = mergeDailyWellness(undefined, { sleepSecs: 3600, sleepQuality: 2 })
    expect(merged?.sleepQuality).toBe(85) // midpoint of Good (80-89)
  })

  it('has no sleepQuality when wellness carries neither sleepScore nor sleepQuality', () => {
    const merged = mergeDailyWellness(undefined, { sleepSecs: 3600 })
    expect(merged?.sleepQuality).toBeUndefined()
  })

  it('carries restingHR through from wellness, manual winning when both are present', () => {
    expect(mergeDailyWellness(undefined, { restingHR: 48 })?.restingHR).toBe(48)
    expect(mergeDailyWellness({ date: null, restingHR: 45 }, { restingHR: 48 })?.restingHR).toBe(45)
  })

  it('lets a manual entry win field-by-field over the auto-synced reading', () => {
    const manual: HealthMetricLike = { date: ts(100), sleepHours: 6, stressScore: 40 }
    const merged = mergeDailyWellness(manual, { sleepSecs: 27000, hrv: 62, mood: 7 })
    expect(merged).toEqual({ date: ts(100), sleepHours: 6, sleepQuality: undefined, hrv: 62, stressScore: 40, mood: 7 })
  })

  it('returns the manual entry untouched when there is no wellness reading for that day', () => {
    const manual: HealthMetricLike = { date: ts(100), sleepHours: 6 }
    expect(mergeDailyWellness(manual, undefined)).toBe(manual)
  })

  it('is undefined when neither source has data for the day', () => {
    expect(mergeDailyWellness(undefined, undefined)).toBeUndefined()
  })

  it('carries isIll/muscleSoreness/alcoholUnits through from the manual entry only — no wellness equivalent exists', () => {
    const manual: HealthMetricLike = { date: ts(100), isIll: true, muscleSoreness: 6, alcoholUnits: 2 }
    const merged = mergeDailyWellness(manual, { hrv: 60 })
    expect(merged).toMatchObject({ isIll: true, muscleSoreness: 6, alcoholUnits: 2 })
  })

  // WHOOP direct read (third tier) — user feedback: Intervals.icu's own
  // relay of WHOOP data was too slow ("récupérer les health data
  // automatiquement... c'est derrière le refresh d'intervals ce qui est
  // inefficace"). Priority: manual > WHOOP direct > Intervals.icu.
  it('prefers a direct WHOOP reading over Intervals.icu when both are present', () => {
    const merged = mergeDailyWellness(undefined, { hrv: 50, restingHR: 55 }, { hrv: 62, restingHR: 48 })
    expect(merged).toMatchObject({ hrv: 62, restingHR: 48 })
  })

  it('still lets a manual entry win over a direct WHOOP reading', () => {
    const manual: HealthMetricLike = { date: ts(100), hrv: 70 }
    const merged = mergeDailyWellness(manual, undefined, { hrv: 62 })
    expect(merged?.hrv).toBe(70)
  })

  it('falls back to Intervals.icu when WHOOP has no value for a field, even with a WHOOP reading present', () => {
    const merged = mergeDailyWellness(undefined, { hrv: 50, mood: 6 }, { restingHR: 48 })
    expect(merged).toMatchObject({ hrv: 50, restingHR: 48, mood: 6 })
  })

  it("reads WHOOP's sleep score directly (already 0-100), never through the Intervals.icu 1-4 band fallback", () => {
    const merged = mergeDailyWellness(undefined, undefined, { sleepSecs: 27000, sleepScore: 91 })
    expect(merged).toMatchObject({ sleepHours: 7.5, sleepQuality: 91 })
  })

  it('is defined from a WHOOP reading alone, with no Intervals.icu wellness for that day', () => {
    expect(mergeDailyWellness(undefined, undefined, { hrv: 62 })).toMatchObject({ hrv: 62 })
  })
})

describe('buildMergedDailySeries', () => {
  it('matches wellness rows to manual entries by dayId, manual winning on overlap', () => {
    const manual: HealthMetricLike[] = [{ date: ts(dateSeconds(2026, 3, 9)), sleepHours: 6 }]
    const wellnessByDay = new Map([
      ['2026-03-08', { hrv: 55 }],
      ['2026-03-09', { sleepSecs: 30600, hrv: 60 }], // manual sleepHours should win here
    ])
    const series = buildMergedDailySeries(manual, wellnessByDay, ['2026-03-08', '2026-03-09'])
    expect(series[0]).toMatchObject({ dayId: '2026-03-08', hrv: 55 })
    expect(series[1]).toMatchObject({ dayId: '2026-03-09', sleepHours: 6, hrv: 60 })
    // Regression: a wellness-only day (no manual entry) must still carry a
    // real date, or the "last measured" badge wrongly reads "no data".
    expect(series[0].date?.seconds).toBe(dayIdToSeconds('2026-03-08'))
  })

  it('still dates an empty day from its dayId, even with no data from either source', () => {
    const series = buildMergedDailySeries([], new Map(), ['2026-03-08'])
    expect(series).toEqual([{ date: { seconds: dayIdToSeconds('2026-03-08') }, dayId: '2026-03-08' }])
  })

  it('matches a WHOOP reading to its own dayId, preferred over Intervals.icu wellness for that same day', () => {
    const wellnessByDay = new Map([['2026-03-09', { hrv: 50 }]])
    const whoopByDay = new Map([['2026-03-09', { hrv: 62 }]])
    const series = buildMergedDailySeries([], wellnessByDay, ['2026-03-08', '2026-03-09'], whoopByDay)
    expect(series[1]).toMatchObject({ dayId: '2026-03-09', hrv: 62 })
  })

  it('leaves days without a WHOOP entry untouched when whoopByDay is provided but sparse', () => {
    const wellnessByDay = new Map([['2026-03-08', { hrv: 55 }]])
    const whoopByDay = new Map([['2026-03-09', { hrv: 62 }]])
    const series = buildMergedDailySeries([], wellnessByDay, ['2026-03-08', '2026-03-09'], whoopByDay)
    expect(series[0]).toMatchObject({ dayId: '2026-03-08', hrv: 55 })
  })
})

describe('pickLatestWithData', () => {
  it('picks the most recent day (series is oldest-first) that has any field set', () => {
    const series = [
      { date: null, dayId: '2026-03-08' },
      { date: null, dayId: '2026-03-09', hrv: 60 },
      { date: null, dayId: '2026-03-10' }, // today, nothing logged yet
    ]
    expect(pickLatestWithData(series)?.dayId).toBe('2026-03-09')
  })

  it('is undefined when no day in the series has any data', () => {
    expect(pickLatestWithData([{ date: null, dayId: '2026-03-08' }])).toBeUndefined()
  })

  it('counts a day where only isIll/muscleSoreness/alcoholUnits was logged as having data', () => {
    const series = [
      { date: null, dayId: '2026-03-08' },
      { date: null, dayId: '2026-03-09', isIll: true },
    ]
    expect(pickLatestWithData(series)?.dayId).toBe('2026-03-09')
  })
})

describe('previousValue', () => {
  const series = [
    { date: null, dayId: '2026-03-07', restingHR: 50 },
    { date: null, dayId: '2026-03-08' }, // gap day, no restingHR
    { date: null, dayId: '2026-03-09', restingHR: 48 },
    { date: null, dayId: '2026-03-10', restingHR: 52 },
  ]

  it('finds the value on the day right before the reference day', () => {
    expect(previousValue(series, '2026-03-10', 'restingHR')).toBe(48)
  })

  it('walks back past a gap day missing that field', () => {
    expect(previousValue(series, '2026-03-09', 'restingHR')).toBe(50)
  })

  it('is undefined for the first day in the series (nothing before it)', () => {
    expect(previousValue(series, '2026-03-07', 'restingHR')).toBeUndefined()
  })

  it('is undefined when the reference day is not in the series', () => {
    expect(previousValue(series, '2099-01-01', 'restingHR')).toBeUndefined()
  })
})

describe('vitalTrend', () => {
  it('is null when either value is missing', () => {
    expect(vitalTrend(undefined, 50, 'lower-better')).toBeNull()
    expect(vitalTrend(50, undefined, 'lower-better')).toBeNull()
  })

  it('is neutral on an exact tie', () => {
    expect(vitalTrend(50, 50, 'lower-better')).toBe('neutral')
    expect(vitalTrend(60, 60, 'higher-better')).toBe('neutral')
  })

  it('is good when a lower-better metric decreased, bad when it increased (e.g. resting HR)', () => {
    expect(vitalTrend(48, 52, 'lower-better')).toBe('good')
    expect(vitalTrend(55, 52, 'lower-better')).toBe('bad')
  })

  it('is good when a higher-better metric increased, bad when it decreased (e.g. HRV)', () => {
    expect(vitalTrend(70, 65, 'higher-better')).toBe('good')
    expect(vitalTrend(60, 65, 'higher-better')).toBe('bad')
  })
})

describe('formatSleepDuration', () => {
  it('formats decimal hours as XhYY', () => {
    expect(formatSleepDuration(7.5)).toBe('7h30')
    expect(formatSleepDuration(7)).toBe('7h00')
    expect(formatSleepDuration(6.25)).toBe('6h15')
  })

  it('rounds to the nearest minute', () => {
    expect(formatSleepDuration(7.516)).toBe('7h31') // matches the screenshot's own "7h31m"
  })

  it('carries a minute rollover into the hour', () => {
    expect(formatSleepDuration(6.9933)).toBe('7h00') // 419.6min rounds to 420min = 7h00, not 6h60
  })
})
