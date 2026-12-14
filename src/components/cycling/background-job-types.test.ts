import { describe, it, expect } from 'vitest'
import { isBackgroundJobStale, BACKGROUND_JOB_STALE_AFTER_MS } from './background-job-types'

describe('isBackgroundJobStale', () => {
  const now = '2026-12-14T12:00:00.000Z'

  it('is never stale for a non-running job, however old', () => {
    const started = new Date(new Date(now).getTime() - 10 * BACKGROUND_JOB_STALE_AFTER_MS).toISOString()
    expect(isBackgroundJobStale({ status: 'error', startedAt: started }, now)).toBe(false)
  })

  it('is not stale while still within the margin', () => {
    const started = new Date(new Date(now).getTime() - 60 * 1000).toISOString()
    expect(isBackgroundJobStale({ status: 'running', startedAt: started }, now)).toBe(false)
  })

  it('is not stale exactly at the margin (strict inequality)', () => {
    const started = new Date(new Date(now).getTime() - BACKGROUND_JOB_STALE_AFTER_MS).toISOString()
    expect(isBackgroundJobStale({ status: 'running', startedAt: started }, now)).toBe(false)
  })

  it('is stale once past the margin', () => {
    const started = new Date(new Date(now).getTime() - BACKGROUND_JOB_STALE_AFTER_MS - 1000).toISOString()
    expect(isBackgroundJobStale({ status: 'running', startedAt: started }, now)).toBe(true)
  })

  it('respects a custom staleAfterMs', () => {
    const started = new Date(new Date(now).getTime() - 2 * 60 * 1000).toISOString()
    expect(isBackgroundJobStale({ status: 'running', startedAt: started }, now, 60 * 1000)).toBe(true)
    expect(isBackgroundJobStale({ status: 'running', startedAt: started }, now, 5 * 60 * 1000)).toBe(false)
  })

  it('never throws on an unparseable date, and treats it as not stale', () => {
    expect(isBackgroundJobStale({ status: 'running', startedAt: 'not-a-date' }, now)).toBe(false)
    expect(isBackgroundJobStale({ status: 'running', startedAt: now }, 'not-a-date')).toBe(false)
  })
})
