import { describe, it, expect } from 'vitest'
import { describeActionDispatchError } from './utils'

describe('describeActionDispatchError', () => {
  it('replaces the redacted Next.js production error with an actionable message', () => {
    const e = new Error('An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.')
    expect(describeActionDispatchError(e)).toContain('rouvrez complètement')
  })

  it('passes through a genuine, informative error message unchanged', () => {
    const e = new Error('ANTHROPIC_API_KEY is not configured')
    expect(describeActionDispatchError(e)).toBe('ANTHROPIC_API_KEY is not configured')
  })

  it('falls back to the actionable message for a non-Error thrown value', () => {
    expect(describeActionDispatchError('oops')).toContain('rouvrez complètement')
  })

  it('falls back to the actionable message for an empty error message', () => {
    expect(describeActionDispatchError(new Error(''))).toContain('rouvrez complètement')
  })

  // Regression: hit live on ride-analysis "Régénérer" hours after a fresh
  // deploy — a stale-deploy Server Action error that is NOT redacted (so
  // the old check for "Server Components render" missed it entirely),
  // showing the user a cryptic action-id hash instead of an actionable
  // message.
  it('replaces a "Server Action ... was not found on the server" error with an actionable message', () => {
    const e = new Error('Server Action "40eb382bfee2b7bd9ba985b08a8cc5790018b2a3" was not found on the server. This request might be from an older or newer deployment.')
    expect(describeActionDispatchError(e)).toContain('rouvrez complètement')
  })

  it('replaces a "Failed to find Server Action" error with an actionable message', () => {
    const e = new Error('Failed to find Server Action "abc123". This request might be from an older or newer deployment.')
    expect(describeActionDispatchError(e)).toContain('rouvrez complètement')
  })

  // Regression: hit live as a toast reading exactly "Load failed" on a ride
  // analysis generation — WebKit/Safari's raw, uninformative TypeError
  // message for a fetch() that never reached the server (a dropped mobile
  // connection, or iOS suspending the request when the app backgrounds
  // mid-generation), not a stale deploy and not a FlowResult error.
  it('replaces WebKit/Safari\'s "Load failed" network error with an actionable message', () => {
    expect(describeActionDispatchError(new Error('Load failed'))).toContain('Connexion interrompue')
  })

  it('replaces Chrome/Blink\'s "Failed to fetch" network error with an actionable message', () => {
    expect(describeActionDispatchError(new Error('Failed to fetch'))).toContain('Connexion interrompue')
  })

  it('replaces Firefox/Gecko\'s "NetworkError when attempting to fetch resource" with an actionable message', () => {
    expect(describeActionDispatchError(new Error('NetworkError when attempting to fetch resource.'))).toContain('Connexion interrompue')
  })
})
