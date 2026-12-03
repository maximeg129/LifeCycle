import { describe, it, expect } from 'vitest'
import {
  fitCriticalPower,
  wPrimeDepletionRateWatts,
  computeWPrimeBalanceDepletionOnly,
  wPrimeReconstitutionTauSeconds,
  computeWPrimeBalance,
  summarizeWPrimeMatches,
} from './criticalPower'

// Points générés exactement depuis le modèle hyperbolique R14 avec
// CP=250W, W′=20000J (Travail = CP·t + W′) : le fit doit les retrouver.
const CP = 250
const W_PRIME = 20000
function recordAt(seconds: number) {
  const work = CP * seconds + W_PRIME
  return { seconds, watts: work / seconds }
}
const short = recordAt(180) // 3 min
const medium = recordAt(600) // 10 min
const long = recordAt(1200) // 20 min

describe('fitCriticalPower', () => {
  it('recovers CP and W′ from 3 records generated exactly by the model', () => {
    const model = fitCriticalPower([short, medium, long])
    expect(model).not.toBeNull()
    expect(model!.cpWatts).toBeCloseTo(CP, 3)
    expect(model!.wPrimeJoules).toBeCloseTo(W_PRIME, 1)
  })

  it('returns null with fewer than 2 valid records', () => {
    expect(fitCriticalPower([short])).toBeNull()
    expect(fitCriticalPower([])).toBeNull()
  })

  it('ignores zero/negative records', () => {
    const model = fitCriticalPower([short, medium, long, { seconds: 0, watts: 500 }, { seconds: 100, watts: 0 }])
    expect(model!.cpWatts).toBeCloseTo(CP, 3)
  })

  it('returns null when all durations are identical (no slope to fit)', () => {
    expect(fitCriticalPower([{ seconds: 300, watts: 250 }, { seconds: 300, watts: 260 }])).toBeNull()
  })

  it('returns null for a degenerate fit with non-positive CP or W′', () => {
    // Travail total qui DIMINUE avec la durée (100W à 60s = 6000J, puis
    // seulement 5W à 600s = 3000J) — physiologiquement impossible, pente
    // Travail/Durée négative, donc CP <= 0 sur ce fit.
    expect(fitCriticalPower([{ seconds: 60, watts: 100 }, { seconds: 600, watts: 5 }])).toBeNull()
  })

  it('returns null for an implausibly high W′ (bad fit from too few/noisy records)', () => {
    // Même méthode que la fixture générée exactement par le modèle
    // ci-dessus, mais avec un W′ de 60000J (> 40000J, hors de la plage
    // plausible) — l'exemple concret relevé par la revue externe (CP 27%
    // sous la FTP, W′ 55.6 kJ) : un fit mathématiquement valide (CP/W′ tous
    // deux positifs) mais physiologiquement absurde, que les gardes
    // dégénérées existantes ne détectaient pas.
    const wPrime = 60000
    const at = (seconds: number) => ({ seconds, watts: (CP * seconds + wPrime) / seconds })
    expect(fitCriticalPower([at(180), at(600), at(1200)])).toBeNull()
  })
})

describe('wPrimeDepletionRateWatts', () => {
  it('is zero at or below CP — no anaerobic reserve spent', () => {
    expect(wPrimeDepletionRateWatts(250, 300)).toBe(0)
    expect(wPrimeDepletionRateWatts(300, 300)).toBe(0)
  })

  it('is exactly the excess above CP — Q6, W = (P-CP)×t', () => {
    expect(wPrimeDepletionRateWatts(350, 300)).toBe(50)
    expect(wPrimeDepletionRateWatts(500, 300)).toBe(200)
  })

  it('scales faster than the power increase itself (the multiplier effect Q6 describes)', () => {
    // 350W vs 500W au-dessus de CP=300 : x1.43 en puissance, mais x4 en taux de déplétion.
    const rateAt350 = wPrimeDepletionRateWatts(350, 300)
    const rateAt500 = wPrimeDepletionRateWatts(500, 300)
    expect(rateAt500 / rateAt350).toBeCloseTo(4, 5)
  })
})

describe('computeWPrimeBalanceDepletionOnly', () => {
  it('depletes linearly at a constant power above CP', () => {
    // CP=300, W′max=20000J, effort constant à 500W → 200 J/s consommés.
    const watts = new Array(10).fill(500)
    const balance = computeWPrimeBalanceDepletionOnly(watts, 300, 20000)
    expect(balance).toEqual([19800, 19600, 19400, 19200, 19000, 18800, 18600, 18400, 18200, 18000])
  })

  it('never recovers below CP — holds flat rather than fabricating a reconstitution rate', () => {
    const watts = [500, 500, 100, 100, 100] // effort puis repos sous CP (300)
    const balance = computeWPrimeBalanceDepletionOnly(watts, 300, 20000)
    expect(balance[0]).toBe(19800)
    expect(balance[1]).toBe(19600)
    // Sous CP : aucune déplétion supplémentaire, mais pas de remontée non plus.
    expect(balance[2]).toBe(19600)
    expect(balance[3]).toBe(19600)
    expect(balance[4]).toBe(19600)
  })

  it('can reach and go below zero on a sustained effort exceeding W′ — a real exhaustion signal', () => {
    const watts = new Array(200).fill(500) // 200s x 200J/s = 40000J, > W′max de 20000J
    const balance = computeWPrimeBalanceDepletionOnly(watts, 300, 20000)
    expect(balance[balance.length - 1]).toBeLessThan(0)
  })
})

describe('wPrimeReconstitutionTauSeconds', () => {
  // R15 désormais sourcée (triangulation web) — τ = 546·e^(−0.01·DCP) + 316.
  it('matches the published formula for a given DCP', () => {
    // CP=300, récupération à 100W → DCP=200 → τ = 546·e^(-2) + 316 ≈ 389.9
    const tau = wPrimeReconstitutionTauSeconds(300, 100)
    expect(tau).toBeCloseTo(546 * Math.exp(-0.01 * 200) + 316, 5)
  })

  it('is shorter (faster reconstitution) the lower the recovery power — bigger DCP', () => {
    const tauAtRest = wPrimeReconstitutionTauSeconds(300, 0) // DCP=300
    const tauNearCp = wPrimeReconstitutionTauSeconds(300, 280) // DCP=20
    expect(tauAtRest).toBeLessThan(tauNearCp)
  })

  it('clamps DCP at 0 for a "recovery" power at or above CP — never a negative DCP', () => {
    const atCp = wPrimeReconstitutionTauSeconds(300, 300)
    const aboveCp = wPrimeReconstitutionTauSeconds(300, 350)
    expect(atCp).toBe(aboveCp)
    expect(atCp).toBeCloseTo(546 + 316, 5) // DCP=0 -> e^0=1
  })
})

describe('computeWPrimeBalance — full Skiba integral model', () => {
  it('depletes exactly like the depletion-only model while above CP', () => {
    const watts = new Array(5).fill(500)
    const balance = computeWPrimeBalance(watts, 300, 20000)
    const depletionOnly = computeWPrimeBalanceDepletionOnly(watts, 300, 20000)
    expect(balance).toEqual(depletionOnly)
  })

  it('actually recovers under CP, unlike the depletion-only model', () => {
    const watts = [500, 500, ...new Array(60).fill(100)] // effort puis 60s de récup à 100W (CP=300)
    const balanceFull = computeWPrimeBalance(watts, 300, 20000)
    const balanceDepletionOnly = computeWPrimeBalanceDepletionOnly(watts, 300, 20000)
    expect(balanceFull[balanceFull.length - 1]).toBeGreaterThan(balanceDepletionOnly[balanceDepletionOnly.length - 1])
    expect(balanceFull[balanceFull.length - 1]).toBeGreaterThan(balanceFull[1]) // remonté depuis le creux
  })

  it('never exceeds W′max even after a long rest', () => {
    const watts = new Array(600).fill(0) // 10 minutes à l'arrêt complet
    const balance = computeWPrimeBalance(watts, 300, 20000)
    expect(Math.max(...balance)).toBeLessThanOrEqual(20000)
    expect(balance[balance.length - 1]).toBeCloseTo(20000, 0)
  })

  it('a recovery near CP (small DCP) reconstitutes much slower than one at rest', () => {
    const effort = new Array(30).fill(500) // vide une bonne partie du W′
    const slowRecovery = computeWPrimeBalance([...effort, ...new Array(120).fill(280)], 300, 20000) // DCP=20
    const fastRecovery = computeWPrimeBalance([...effort, ...new Array(120).fill(0)], 300, 20000) // DCP=300
    expect(fastRecovery[fastRecovery.length - 1]).toBeGreaterThan(slowRecovery[slowRecovery.length - 1])
  })
})

describe('summarizeWPrimeMatches', () => {
  it('returns null for an empty balance series', () => {
    expect(summarizeWPrimeMatches([], 20000)).toBeNull()
  })

  it('counts zero matches when the balance never crosses the 25% threshold', () => {
    const balance = computeWPrimeBalance(new Array(10).fill(310), 300, 20000) // léger au-dessus de CP, jamais profond
    const summary = summarizeWPrimeMatches(balance, 20000)
    expect(summary!.matchesBurned).toBe(0)
  })

  it('counts exactly one match for one sustained deep effort, not one per second below the threshold', () => {
    // 500W pendant 60s au-dessus de CP=300 -> 200J/s x 60 = 12000J consommés,
    // solde min 8000J = 40% ... pousser plus loin pour franchir le seuil 25% (5000J).
    const watts = new Array(90).fill(500) // 90 x 200 = 18000J consommés, solde min 2000J = 10%, bien sous 25%
    const balance = computeWPrimeBalance(watts, 300, 20000)
    const summary = summarizeWPrimeMatches(balance, 20000)
    expect(summary!.matchesBurned).toBe(1)
    expect(summary!.minBalancePct).toBeLessThan(25)
  })

  it('counts two distinct matches for two efforts separated by a real recovery back above threshold', () => {
    const deepEffort = new Array(90).fill(500) // pousse sous 25%
    const longRecovery = new Array(600).fill(0) // 10 min à l'arrêt, largement de quoi remonter au-dessus de 25%
    const watts = [...deepEffort, ...longRecovery, ...deepEffort]
    const balance = computeWPrimeBalance(watts, 300, 20000)
    const summary = summarizeWPrimeMatches(balance, 20000)
    expect(summary!.matchesBurned).toBe(2)
  })
})
