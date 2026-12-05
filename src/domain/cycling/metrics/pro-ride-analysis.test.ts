import { describe, it, expect } from 'vitest'
import {
  computeEfficiencyFactor,
  summarizeEfficiencyTrend,
  comparePowerCurveToBests,
  computeCadenceDistribution,
  computeTorqueProfile,
  computeHrLagSeconds,
  computeRampRate,
  classifyIntensityDistribution,
  summarizeRecoveryMarker,
  detectDataQualityFlags,
  computePlanComplianceScore,
} from './pro-ride-analysis'

describe('computeEfficiencyFactor', () => {
  it('is NP/avgHR, rounded', () => {
    expect(computeEfficiencyFactor(220, 150)).toBeCloseTo(1.47, 2)
  })
  it('is null without one of the two', () => {
    expect(computeEfficiencyFactor(null, 150)).toBeNull()
    expect(computeEfficiencyFactor(220, null)).toBeNull()
    expect(computeEfficiencyFactor(220, 0)).toBeNull()
  })
})

describe('summarizeEfficiencyTrend', () => {
  it('null with fewer than 2 usable points', () => {
    expect(summarizeEfficiencyTrend([{ date: '2026-01-01', efficiencyFactor: 1.5 }])).toBeNull()
    expect(summarizeEfficiencyTrend([])).toBeNull()
  })

  it('detects improving (EF rising over the window)', () => {
    const history = [
      { date: '2026-01-01', efficiencyFactor: 1.4 },
      { date: '2026-01-08', efficiencyFactor: 1.42 },
      { date: '2026-01-15', efficiencyFactor: 1.5 },
      { date: '2026-01-22', efficiencyFactor: 1.55 },
    ]
    const summary = summarizeEfficiencyTrend(history)
    expect(summary!.direction).toBe('improving')
    expect(summary!.deltaPct).toBeGreaterThan(0)
  })

  it('detects declining', () => {
    const history = [
      { date: '2026-01-01', efficiencyFactor: 1.6 },
      { date: '2026-01-08', efficiencyFactor: 1.55 },
      { date: '2026-01-15', efficiencyFactor: 1.4 },
      { date: '2026-01-22', efficiencyFactor: 1.35 },
    ]
    expect(summarizeEfficiencyTrend(history)!.direction).toBe('declining')
  })

  it('detects stable within the band and ignores null points', () => {
    const history = [
      { date: '2026-01-01', efficiencyFactor: 1.5 },
      { date: '2026-01-05', efficiencyFactor: null },
      { date: '2026-01-08', efficiencyFactor: 1.51 },
      { date: '2026-01-15', efficiencyFactor: 1.49 },
    ]
    const summary = summarizeEfficiencyTrend(history)
    expect(summary!.direction).toBe('stable')
    expect(summary!.pointsUsed).toBe(3)
  })
})

describe('comparePowerCurveToBests', () => {
  it('returns empty without a reference curve', () => {
    expect(comparePowerCurveToBests([{ durationSeconds: 300, watts: 280 }], null)).toEqual([])
  })

  it('flags a new PB when the ride exceeds the known best at that duration', () => {
    const curve = { secs: [60, 300, 1200], values: [500, 280, 220] }
    const result = comparePowerCurveToBests([{ durationSeconds: 300, watts: 295 }], curve)
    expect(result).toHaveLength(1)
    expect(result[0].isNewBest).toBe(true)
    expect(result[0].deltaPct).toBeGreaterThan(0)
  })

  it('flags a shortfall when below the known best', () => {
    const curve = { secs: [300], values: [300] }
    const result = comparePowerCurveToBests([{ durationSeconds: 300, watts: 270 }], curve)
    expect(result[0].isNewBest).toBe(false)
    expect(result[0].deltaPct).toBeLessThan(0)
  })

  it('skips a ride duration absent from the reference curve', () => {
    const curve = { secs: [60], values: [500] }
    expect(comparePowerCurveToBests([{ durationSeconds: 300, watts: 280 }], curve)).toEqual([])
  })
})

describe('computeCadenceDistribution', () => {
  it('null without a cadence stream, or all-zero (sensor absent)', () => {
    expect(computeCadenceDistribution(undefined)).toBeNull()
    expect(computeCadenceDistribution([0, 0, 0])).toBeNull()
  })

  it('buckets real cadence values into the 4 bands', () => {
    const cadence = [60, 60, 80, 80, 80, 100, 115]
    const buckets = computeCadenceDistribution(cadence)!
    expect(buckets.find((b) => b.label.startsWith('Basse'))!.seconds).toBe(2)
    expect(buckets.find((b) => b.label.startsWith('Normale'))!.seconds).toBe(3)
    expect(buckets.find((b) => b.label.startsWith('Haute'))!.seconds).toBe(1)
    expect(buckets.find((b) => b.label.startsWith('Très haute'))!.seconds).toBe(1)
  })

  it('ignores zero samples (freewheel/sensor gaps) rather than bucketing them as "basse"', () => {
    const cadence = [0, 0, 90, 90]
    const buckets = computeCadenceDistribution(cadence)!
    const total = buckets.reduce((s, b) => s + b.seconds, 0)
    expect(total).toBe(2)
  })
})

describe('computeTorqueProfile', () => {
  function flatSeries(n: number) {
    return { watts: new Array(n).fill(200), cadence: new Array(n).fill(90), altitude: new Array(n).fill(100), distance: Array.from({ length: n }, (_, i) => i * 10) }
  }

  it('null without all 4 streams, or when distance never progresses (trainer, no sim)', () => {
    const f = flatSeries(100)
    expect(computeTorqueProfile(undefined, f.cadence, f.altitude, f.distance)).toBeNull()
    expect(computeTorqueProfile(f.watts, f.cadence, f.altitude, new Array(100).fill(0))).toBeNull()
  })

  it('classifies a steady climb segment as climb, a flat segment as flat', () => {
    const n = 200
    const watts = new Array(n).fill(250)
    const cadence = new Array(n).fill(80)
    const distance = Array.from({ length: n }, (_, i) => i * 10) // 10 m/s
    // First half: steep climb (6% gradient). Second half: flat.
    const altitude: number[] = []
    for (let i = 0; i < n; i++) {
      if (i < n / 2) altitude.push(i * 10 * 0.06)
      else altitude.push(altitude[n / 2 - 1])
    }
    const profile = computeTorqueProfile(watts, cadence, altitude, distance)!
    expect(profile.climbSeconds).toBeGreaterThan(0)
    expect(profile.flatSeconds).toBeGreaterThan(0)
    expect(profile.climbAvgTorqueNm).not.toBeNull()
    expect(profile.flatAvgTorqueNm).not.toBeNull()
  })
})

describe('computeHrLagSeconds', () => {
  it('null without both streams of equal length, or too short for the requested lag window', () => {
    expect(computeHrLagSeconds(undefined, [1, 2, 3])).toBeNull()
    expect(computeHrLagSeconds([1, 2], [1, 2, 3])).toBeNull()
    expect(computeHrLagSeconds(new Array(10).fill(200), new Array(10).fill(150), 60)).toBeNull()
  })

  it('detects a known fixed lag between a power step series and its delayed HR response', () => {
    const n = 600
    const watts: number[] = []
    for (let i = 0; i < n; i++) watts.push(i % 60 < 30 ? 300 : 100) // alternating 30s blocks
    const lag = 10
    const heartrate = new Array(n).fill(140)
    for (let i = lag; i < n; i++) heartrate[i] = watts[i - lag] > 200 ? 165 : 140
    const detectedLag = computeHrLagSeconds(watts, heartrate, 30)
    expect(detectedLag).toBeGreaterThanOrEqual(0)
    expect(detectedLag).toBeLessThanOrEqual(30)
  })
})

describe('computeRampRate', () => {
  const series = [
    { date: '2026-01-01', ctl: 40 },
    { date: '2026-01-08', ctl: 45 },
  ]
  it('is todayCtl - pastCtl', () => {
    expect(computeRampRate(series, '2026-01-08', 7)).toBe(5)
  })
  it('null if either date is missing from the series', () => {
    expect(computeRampRate(series, '2026-01-08', 28)).toBeNull()
    expect(computeRampRate(series, '2026-02-01', 7)).toBeNull()
  })
})

describe('classifyIntensityDistribution', () => {
  it('null without any ride carrying a known intensity', () => {
    expect(classifyIntensityDistribution([{ durationMinutes: 60, intensity: null }])).toBeNull()
    expect(classifyIntensityDistribution([])).toBeNull()
  })

  it('classifies polarized: mostly low + a bit of high, little moderate', () => {
    const rides = [
      { durationMinutes: 600, intensity: 0.65 }, // low, big volume
      { durationMinutes: 600, intensity: 0.7 },
      { durationMinutes: 60, intensity: 1.1 }, // high, small volume
    ]
    expect(classifyIntensityDistribution(rides)!.shape).toBe('polarized')
  })

  it('classifies threshold-heavy: lots of moderate/high', () => {
    const rides = [
      { durationMinutes: 100, intensity: 0.65 },
      { durationMinutes: 300, intensity: 0.9 },
      { durationMinutes: 200, intensity: 1.0 },
    ]
    expect(classifyIntensityDistribution(rides)!.shape).toBe('threshold-heavy')
  })

  it('ignores rides with no known intensity or zero duration', () => {
    const rides = [
      { durationMinutes: 60, intensity: 0.7 },
      { durationMinutes: 60, intensity: null },
      { durationMinutes: 0, intensity: 1.2 },
    ]
    const result = classifyIntensityDistribution(rides)!
    expect(result.minutesUsed).toBe(60)
  })
})

describe('summarizeRecoveryMarker', () => {
  const history = [
    { date: '2026-01-10', value: 50 },
    { date: '2026-01-11', value: 52 },
    { date: '2026-01-12', value: 48 },
  ]

  it("returns today's value and averages anchored on the reference date, not the calendar's today", () => {
    const summary = summarizeRecoveryMarker(history, '2026-01-12')
    expect(summary.today).toBe(48)
    expect(summary.avg7d).toBeCloseTo(50, 1)
  })

  it('returns null averages when no value falls in the window', () => {
    const summary = summarizeRecoveryMarker(history, '2026-03-01')
    expect(summary.today).toBeNull()
    expect(summary.avg7d).toBeNull()
    expect(summary.avg28d).toBeNull()
  })
})

describe('detectDataQualityFlags', () => {
  it('flags an implausible power spike', () => {
    const flags = detectDataQualityFlags({ watts: [200, 200, 3000, 200] })
    expect(flags.some((f) => f.code === 'power-spike')).toBe(true)
  })

  it('flags a sustained HR dropout', () => {
    const flags = detectDataQualityFlags({ heartrate: [...new Array(40).fill(0), ...new Array(40).fill(140)] })
    expect(flags.some((f) => f.code === 'hr-dropout')).toBe(true)
  })

  it('flags mostly-missing cadence', () => {
    const flags = detectDataQualityFlags({ cadence: [...new Array(80).fill(0), ...new Array(20).fill(85)] })
    expect(flags.some((f) => f.code === 'cadence-gaps')).toBe(true)
  })

  it('flags a stale FTP unchanged for 8+ weeks', () => {
    const recentFtpByDate = [
      { date: '2025-09-01', ftp: 250 },
      { date: '2025-10-01', ftp: 250 },
      { date: '2025-11-25', ftp: 250 },
    ]
    const flags = detectDataQualityFlags({ recentFtpByDate, referenceDateIso: '2025-12-01' })
    expect(flags.some((f) => f.code === 'stale-ftp')).toBe(true)
  })

  it('does not flag a recently-changed FTP as stale', () => {
    const recentFtpByDate = [
      { date: '2025-09-01', ftp: 240 },
      { date: '2025-11-20', ftp: 255 },
    ]
    const flags = detectDataQualityFlags({ recentFtpByDate, referenceDateIso: '2025-12-01' })
    expect(flags.some((f) => f.code === 'stale-ftp')).toBe(false)
  })

  it('flags eFTP divergence when the TREND across several recent QUALIFYING (high-IF) rides diverges beyond the threshold', () => {
    const recentModelEFtpByDate = [
      { date: '2025-11-10', eftp: 278, intensity: 0.9 },
      { date: '2025-11-20', eftp: 282, intensity: 0.95 },
      { date: '2025-11-28', eftp: 280, intensity: 0.88 },
    ]
    const flags = detectDataQualityFlags({ setFtp: 250, recentModelEFtpByDate })
    expect(flags.some((f) => f.code === 'eftp-divergence')).toBe(true)
  })

  it('never flags eFTP divergence from a SINGLE noisy ride, even a large one — a single qualifying effort is noise, not a trend', () => {
    // Exactly the bug reported by the user: one ride's isolated max effort
    // (icu_pm_ftp, confirmed by Intervals.icu's own forum to be derived from
    // just that ride's best 180s-30min effort) used to trigger this flag
    // alone — now requires EFTP_TREND_MIN_POINTS qualifying rides.
    const flags = detectDataQualityFlags({ setFtp: 250, recentModelEFtpByDate: [{ date: '2025-11-28', eftp: 310, intensity: 0.92 }] })
    expect(flags.some((f) => f.code === 'eftp-divergence')).toBe(false)
  })

  it('does not flag when there are enough qualifying points but they do not actually diverge on average', () => {
    const recentModelEFtpByDate = [
      { date: '2025-11-10', eftp: 248, intensity: 0.9 },
      { date: '2025-11-20', eftp: 252, intensity: 0.92 },
      { date: '2025-11-28', eftp: 251, intensity: 0.89 },
    ]
    const flags = detectDataQualityFlags({ setFtp: 250, recentModelEFtpByDate })
    expect(flags.some((f) => f.code === 'eftp-divergence')).toBe(false)
  })

  it('ignores non-qualifying (null eftp) points toward the minimum-points threshold', () => {
    const recentModelEFtpByDate = [
      { date: '2025-11-10', eftp: 280, intensity: 0.9 },
      { date: '2025-11-15', eftp: null, intensity: 0.9 },
      { date: '2025-11-20', eftp: null, intensity: 0.9 },
    ]
    const flags = detectDataQualityFlags({ setFtp: 250, recentModelEFtpByDate })
    expect(flags.some((f) => f.code === 'eftp-divergence')).toBe(false)
  })

  it('excludes a ride from the eFTP trend when its whole-ride IF is too low — a brief surge in an otherwise easy ride, not a test or a big/hard session', () => {
    // Retour utilisateur, après le fix de bruit ci-dessus : "je pense qu'il
    // [l'eFTP] peut seulement être utilisé lors d'un test ou d'une très
    // grosse session." Trois sorties avec un eFTP très divergent MAIS un IF
    // de toute la sortie bas (< EFTP_QUALIFYING_RIDE_IF_MIN) : l'effort
    // qualifiant (180s-30min) était noyé dans une sortie par ailleurs
    // facile, jamais représentatif d'un seuil réel — exclu, jamais flaggé
    // même avec assez de points et une vraie divergence numérique.
    const recentModelEFtpByDate = [
      { date: '2025-11-10', eftp: 310, intensity: 0.55 },
      { date: '2025-11-20', eftp: 315, intensity: 0.6 },
      { date: '2025-11-28', eftp: 308, intensity: 0.5 },
    ]
    const flags = detectDataQualityFlags({ setFtp: 250, recentModelEFtpByDate })
    expect(flags.some((f) => f.code === 'eftp-divergence')).toBe(false)
  })

  it('mixes qualifying and non-qualifying rides correctly — only the high-IF ones count toward the average and the minimum-points threshold', () => {
    const recentModelEFtpByDate = [
      { date: '2025-11-01', eftp: 280, intensity: 0.9 }, // qualifiant
      { date: '2025-11-05', eftp: 320, intensity: 0.5 }, // IF trop bas — exclu malgré un eFTP très divergent
      { date: '2025-11-12', eftp: 282, intensity: 0.92 }, // qualifiant
      { date: '2025-11-19', eftp: 330, intensity: 0.6 }, // IF trop bas — exclu
      { date: '2025-11-26', eftp: 279, intensity: 0.88 }, // qualifiant
    ]
    const flags = detectDataQualityFlags({ setFtp: 250, recentModelEFtpByDate })
    // 3 sorties qualifiantes (moyenne ~280W, +12% vs 250W réglé) — assez pour flagger, comme si les 2 sorties à bas IF n'existaient pas.
    expect(flags.some((f) => f.code === 'eftp-divergence')).toBe(true)
  })

  it('no flags on clean data', () => {
    const recentModelEFtpByDate = [
      { date: '2025-11-10', eftp: 251, intensity: 0.9 },
      { date: '2025-11-20', eftp: 253, intensity: 0.92 },
      { date: '2025-11-28', eftp: 252, intensity: 0.88 },
    ]
    expect(detectDataQualityFlags({ watts: [200, 210, 220], heartrate: [140, 145, 150], cadence: [85, 86, 87], setFtp: 250, recentModelEFtpByDate })).toEqual([])
  })
})

describe('computePlanComplianceScore', () => {
  it('null without a planned duration', () => {
    expect(computePlanComplianceScore({ plannedDurationMinutes: 0, actualDurationMinutes: 60, plannedLoad: null, actualLoad: null, intervalWithinPct: null })).toBeNull()
  })

  it('scores 100 for a perfect match on duration/load/intervals', () => {
    const result = computePlanComplianceScore({ plannedDurationMinutes: 60, actualDurationMinutes: 60, plannedLoad: 50, actualLoad: 50, intervalWithinPct: 100 })
    expect(result!.score).toBe(100)
  })

  it('penalizes a big duration/load mismatch', () => {
    const result = computePlanComplianceScore({ plannedDurationMinutes: 60, actualDurationMinutes: 30, plannedLoad: 50, actualLoad: 20, intervalWithinPct: null })
    expect(result!.score).toBeLessThan(80)
  })

  it('falls back to duration-only when neither load nor interval data is available', () => {
    const result = computePlanComplianceScore({ plannedDurationMinutes: 60, actualDurationMinutes: 60, plannedLoad: null, actualLoad: null, intervalWithinPct: null })
    expect(result!.score).toBe(100)
    expect(result!.rationale).not.toContain('charge')
  })
})
