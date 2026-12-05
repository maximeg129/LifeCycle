import { describe, it, expect } from 'vitest'
import { escalateMaxTokens } from './anthropic'

describe('escalateMaxTokens', () => {
  // Regression: live screenshot — "La réponse de l'IA n'était pas un JSON
  // valide" on rideAnalysis, caused by a truncated response (max_tokens hit
  // before the JSON closed) rather than a malformed-field retry.

  it('doubles the current limit', () => {
    expect(escalateMaxTokens(8192)).toBe(16384)
  })

  it('never exceeds the ceiling, even when doubling would', () => {
    expect(escalateMaxTokens(20000, 32000)).toBe(32000)
  })

  it('uses the default 32000 ceiling when none is given', () => {
    expect(escalateMaxTokens(20000)).toBe(32000)
  })

  it('stays exactly at the ceiling if already there', () => {
    expect(escalateMaxTokens(32000, 32000)).toBe(32000)
  })
})
