import { describe, it, expect } from 'vitest'
import { parseWhoopRecovery, parseWhoopSleep, type WhoopRecoveryRecord, type WhoopSleepRecord } from './whoop-api'

describe('parseWhoopRecovery', () => {
  it('reads hrv (rounded) and resting HR from a scored record', () => {
    const record: WhoopRecoveryRecord = { score_state: 'SCORED', score: { hrv_rmssd_milli: 61.8, resting_heart_rate: 47.3, recovery_score: 82 } }
    expect(parseWhoopRecovery(record)).toEqual({ hrv: 62, restingHR: 47 })
  })

  it('never extracts the proprietary recovery_score — only raw HRV/resting HR', () => {
    const record: WhoopRecoveryRecord = { score_state: 'SCORED', score: { recovery_score: 95, hrv_rmssd_milli: 60, resting_heart_rate: 50 } }
    const parsed = parseWhoopRecovery(record)
    expect(parsed).not.toHaveProperty('recoveryScore')
    expect(parsed).not.toHaveProperty('recovery_score')
    expect(Object.keys(parsed).sort()).toEqual(['hrv', 'restingHR'])
  })

  it('returns an empty object while the recovery is still calibrating', () => {
    const record: WhoopRecoveryRecord = { score_state: 'SCORED', score: { hrv_rmssd_milli: 60, resting_heart_rate: 50, user_calibrating: true } }
    expect(parseWhoopRecovery(record)).toEqual({})
  })

  it('returns an empty object for null or score-less records', () => {
    expect(parseWhoopRecovery(null)).toEqual({})
    expect(parseWhoopRecovery({ score_state: 'PENDING_SCORE' })).toEqual({})
  })

  it('omits a field entirely when absent rather than inventing a value', () => {
    expect(parseWhoopRecovery({ score_state: 'SCORED', score: { hrv_rmssd_milli: 60 } })).toEqual({ hrv: 60 })
  })
})

describe('parseWhoopSleep', () => {
  it('reads sleepScore directly and derives sleepSecs from in-bed minus awake time', () => {
    const record: WhoopSleepRecord = {
      score_state: 'SCORED',
      score: { sleep_performance_percentage: 88.4, stage_summary: { total_in_bed_time_milli: 28_800_000, total_awake_time_milli: 1_800_000 } },
    }
    expect(parseWhoopSleep(record)).toEqual({ sleepScore: 88, sleepSecs: 27000 })
  })

  it('omits sleepSecs when the stage breakdown is incomplete, never a guessed duration', () => {
    const record: WhoopSleepRecord = { score_state: 'SCORED', score: { sleep_performance_percentage: 70, stage_summary: { total_in_bed_time_milli: 28_800_000 } } }
    const parsed = parseWhoopSleep(record)
    expect(parsed.sleepSecs).toBeUndefined()
    expect(parsed.sleepScore).toBe(70)
  })

  it('returns an empty object for null or score-less records', () => {
    expect(parseWhoopSleep(null)).toEqual({})
    expect(parseWhoopSleep({ score_state: 'UNSCORABLE' })).toEqual({})
  })
})
