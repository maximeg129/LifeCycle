// ── Modèle Puissance Critique / W′ (R14/R15) ───────────────────────────────
//
// R14 (Jones et al. 2010) : relation hyperbolique puissance-durée,
// P = W′/t + CP — CP (asymptote) est la puissance théoriquement soutenable
// indéfiniment, W′ (constante de courbure) la réserve de travail finie
// disponible au-dessus de CP. L'interprétation classique "CP=aérobie,
// W′=anaérobie" est explicitement qualifiée de simpliste par R14 lui-même
// (les deux paramètres sont interdépendants) — ce module ne prétend donc
// jamais que CP soit un "seuil aérobie pur".
//
// riegel-prefer-critical-power-side-cycling (R14) : ce modèle est
// l'alternative à privilégier côté vélo par rapport au fit Riegel
// (endurance.ts) — physiologiquement fondé plutôt qu'un ajustement
// statistique pur.
//
// Trois volets, tous livrables aujourd'hui — R15 a été sourcée (chantier
// "Upgrade AI training-analysis", triangulation web, voir
// W_PRIME_RECONSTITUTION_CONSTANT) :
// 1. **Estimer CP/W′** (fitCriticalPower ci-dessous) — régression linéaire
//    de Travail (P×t) vs Durée sur les records personnels déjà disponibles
//    (settings/powerCurve), suivis dans le temps — c'est la source PRÉFÉRÉE,
//    voir use-ride-analysis.ts. ⚠️ `icu_pm_cp`/`icu_pm_w_prime` (le modèle de
//    puissance qu'Intervals.icu calcule sur UNE activité) ne servent plus
//    qu'en dernier repli depuis le correctif "confusion eFTP" (CLAUDE.md) :
//    confirmé via leur propre forum, ces champs viennent du meilleur effort
//    de CETTE seule sortie (modèle Morton), pas de toute la courbe de
//    l'athlète comme supposé ici à l'origine — moins robuste qu'un fit sur
//    plusieurs records réels, pas plus. fitCriticalPower() reste de l'algèbre
//    appliquée au modèle R14 lui-même (Travail = CP·t + W′, forme linéaire
//    de l'hyperbole puissance-durée).
// 2. **Déplétion de W′ pendant un effort au-dessus de CP** (Q6,
//    docs/OPEN_QUESTIONS.md, réponse utilisateur du 31 août 2026) — simple
//    reformulation de l'équation de R14 : W′ consommée = (P − CP) × t.
//    computeWPrimeBalanceDepletionOnly ci-dessous l'utilise seule (jamais de
//    remontée sous CP) — conservée pour qui veut explicitement un solde
//    "pire cas", sans reconstitution.
// 3. **Reconstitution de W′ sous CP** (computeWPrimeBalance ci-dessous) —
//    modèle intégral complet de Skiba et al. 2012 (R15,
//    wPrimeReconstitutionTauSeconds), désormais le solde W′bal RÉEL plutôt
//    qu'un plancher pessimiste. summarizeWPrimeMatches réduit ce solde à
//    "combien d'allumettes profondes" (W_PRIME_MATCH_THRESHOLD_PCT, une
//    convention produit — jamais un seuil sourcé par Skiba lui-même, voir
//    sa propre doc).

import { W_PRIME_RECONSTITUTION_CONSTANT, requireConstant, type ConventionConstant } from '../evidence/constants'

// ── "Matches burned" — seuil de dip profond, convention produit ──────────
//
// Skiba 2012 (R15) ne définit aucun seuil de "match" — c'est une convention
// répandue dans l'outillage grand public (TrainingPeaks/WKO "Matches
// Burned", quelques implémentations open-source) : une excursion sous un
// certain % du W′max compte comme UN effort anaérobie profond, pas chaque
// seconde passée en dessous. 25% est la valeur la plus couramment citée
// dans cet outillage — PAS une valeur sourcée dans la littérature CP/W′
// elle-même (aucun Rxx ne la fixe), donc explicitement une convention
// produit (principle-9-traceable-constants), jamais présentée comme un
// seuil physiologique établi.
export const W_PRIME_MATCH_THRESHOLD_PCT: ConventionConstant<number> = {
  status: 'convention',
  value: 25,
  justification:
    "Seuil répandu dans l'outillage grand public (TrainingPeaks/WKO 'Matches Burned') pour compter une excursion profonde " +
    "du W′bal comme UN effort anaérobie distinct — aucun Rxx (Skiba 2012 inclus) ne fixe ce seuil, ce n'est pas une valeur " +
    "physiologique établie, juste une convention de comptage héritée de l'outillage existant.",
}

// ⚠️ Revue externe (UX/engine) : avec seulement 2-3 records perso
// (settings/powerCurve), la régression linéaire ci-dessous est très sensible
// au bruit — un seul record légèrement décalé peut produire un W′
// statistiquement valide (positif) mais physiologiquement absurde (ex. CP
// 27% sous la FTP, W′ > 50 kJ, l'exemple concret relevé par la revue).
// `fitCriticalPower` dégradait jusqu'ici vers `null` seulement pour un fit
// DÉGÉNÉRÉ (CP/W′ négatifs) — jamais pour un fit simplement IMPLAUSIBLE.
// Plage plausible ci-dessous : une borne produit/UX, PAS une valeur sourcée
// de la littérature (même statut que SEVERE_WIND_THRESHOLD_KMH, ai/weather.ts,
// ou READINESS_TREND_FULL_SWING_PCT, lifestyle-types.ts) — W′ publié dans la
// littérature CP va typiquement de quelques kJ (endurance pure) à ~30 kJ
// (profil sprinter), une valeur hors de cette fourchette trahit presque
// toujours un fit mal conditionné plutôt qu'un vrai profil physiologique.
// Dégrade vers `null` (même traitement que les autres cas dégénérés —
// masque la tuile plutôt que d'afficher un chiffre invraisemblable).
const W_PRIME_PLAUSIBLE_RANGE_JOULES = { min: 3000, max: 40000 } as const

export interface PowerRecord {
  seconds: number
  watts: number
}

export interface CriticalPowerModel {
  cpWatts: number
  wPrimeJoules: number
}

/**
 * Régression linéaire aux moindres carrés de Travail (P×t, Joules) vs
 * Durée (t, secondes) sur les records personnels — forme linéaire de
 * l'hyperbole puissance-durée de R14 (Travail = CP·t + W′ : la pente EST
 * la CP, l'ordonnée à l'origine EST le W′). Nécessite ≥2 records valides.
 * `null` si dégénéré : CP ou W′ non positifs (interprétation physiologique
 * impossible), ou durées toutes identiques.
 */
export function fitCriticalPower(records: PowerRecord[]): CriticalPowerModel | null {
  const valid = records.filter((r) => r.seconds > 0 && r.watts > 0)
  if (valid.length < 2) return null

  const xs = valid.map((r) => r.seconds)
  const ys = valid.map((r) => r.watts * r.seconds) // travail, Joules
  const n = valid.length
  const sumX = xs.reduce((acc, x) => acc + x, 0)
  const sumY = ys.reduce((acc, y) => acc + y, 0)
  const sumXY = xs.reduce((acc, x, i) => acc + x * ys[i], 0)
  const sumXX = xs.reduce((acc, x) => acc + x * x, 0)

  const denom = n * sumXX - sumX * sumX
  if (denom === 0) return null // toutes les durées identiques, pas de pente calculable

  const cpWatts = (n * sumXY - sumX * sumY) / denom
  const wPrimeJoules = (sumY - cpWatts * sumX) / n
  if (cpWatts <= 0 || wPrimeJoules <= 0) return null // dégénéré, pas d'interprétation physiologique valide
  if (wPrimeJoules < W_PRIME_PLAUSIBLE_RANGE_JOULES.min || wPrimeJoules > W_PRIME_PLAUSIBLE_RANGE_JOULES.max) return null // implausible (voir le commentaire sur la plage ci-dessus) — jamais affiché tel quel

  return { cpWatts, wPrimeJoules }
}

/**
 * Taux de déplétion instantané de W′ (Joules/s) à une puissance donnée —
 * 0 en dessous ou à la CP (pas de dépense de la réserve anaérobie dans ce
 * modèle), sinon l'écart (P − CP) lui-même (R14/R15, voir Q6). Chaque watt
 * supplémentaire au-dessus de CP est un multiplicateur direct du taux de
 * déplétion — aucune constante empirique supplémentaire nécessaire.
 */
export function wPrimeDepletionRateWatts(instantWatts: number, cpWatts: number): number {
  return Math.max(0, instantWatts - cpWatts)
}

/**
 * Solde de W′ balance (Joules) échantillon par échantillon, en supposant
 * un flux 1Hz — **déplétion seule** : la réserve ne se reconstitue JAMAIS
 * sous CP dans cette fonction, par construction (pas faute de la constante
 * de temps τ — R15 est désormais sourcée, voir computeWPrimeBalance
 * ci-dessous pour le modèle complet). C'est donc un solde pessimiste/
 * plancher, utile pour une lecture "pire cas" de l'épuisement pendant un
 * effort soutenu au-dessus de CP, jamais pour représenter la récupération
 * réelle entre deux efforts (ride-analysis-4-w-prime-balance exige la
 * vraie reconstitution — computeWPrimeBalance, pas cette fonction).
 */
export function computeWPrimeBalanceDepletionOnly(watts: number[], cpWatts: number, wPrimeMaxJoules: number): number[] {
  let balance = wPrimeMaxJoules
  return watts.map((w) => {
    balance -= wPrimeDepletionRateWatts(w, cpWatts)
    return balance
  })
}

/**
 * Constante de temps τ (secondes) de reconstitution de W′ sous CP (Skiba et
 * al. 2012, R15, désormais sourcée — voir W_PRIME_RECONSTITUTION_CONSTANT,
 * evidence/constants.ts) : τ = a·e^(b·D_CP) + c, D_CP = écart CP − puissance
 * de récupération (W), clampé à 0 si la "récupération" est en fait au-dessus
 * de CP (pas de sens physique négatif — computeWPrimeBalance n'appelle de
 * toute façon cette fonction que pour un échantillon ≤ CP).
 */
export function wPrimeReconstitutionTauSeconds(cpWatts: number, recoveryWatts: number): number {
  const { aSeconds, bPerWatt, cSeconds } = requireConstant(W_PRIME_RECONSTITUTION_CONSTANT, 'W_PRIME_RECONSTITUTION_CONSTANT')
  const dcp = Math.max(0, cpWatts - recoveryWatts)
  return aSeconds * Math.exp(bPerWatt * dcp) + cSeconds
}

/**
 * Solde de W′ balance (Joules) échantillon par échantillon, en supposant un
 * flux 1Hz — modèle intégral complet de Skiba 2012 (R15), désormais possible
 * (constante de temps sourcée, voir wPrimeReconstitutionTauSeconds) : AU-
 * DESSUS de CP, dépletion pure ((P−CP) J perdus par seconde, identique à
 * computeWPrimeBalanceDepletionOnly) ; EN DESSOUS de CP, reconstitution
 * exponentielle vers W′max avec un τ recalculé à CHAQUE échantillon depuis
 * le D_CP de cet instant précis — jamais un τ unique figé pour toute la
 * sortie (une récupération à l'arrêt et une récupération en Z2 n'ont pas le
 * même τ). Forme recursive standard (celle de GoldenCheetah/trackeR, pas
 * réinventée ici). Jamais au-dessus de W′max (plafonné) ni en dessous de 0
 * affiché différemment — un solde négatif reste informatif (dépassement
 * théorique de la réserve) plutôt que tronqué.
 */
export function computeWPrimeBalance(watts: number[], cpWatts: number, wPrimeMaxJoules: number): number[] {
  let balance = wPrimeMaxJoules
  return watts.map((w) => {
    if (w > cpWatts) {
      balance -= wPrimeDepletionRateWatts(w, cpWatts)
    } else {
      const tau = wPrimeReconstitutionTauSeconds(cpWatts, w)
      balance = wPrimeMaxJoules - (wPrimeMaxJoules - balance) * Math.exp(-1 / tau)
    }
    if (balance > wPrimeMaxJoules) balance = wPrimeMaxJoules
    return balance
  })
}

export interface WPrimeMatchesSummary {
  /** Solde minimum atteint (Joules) — peut être négatif (dépassement théorique de la réserve). */
  minBalanceJoules: number
  /** % de W′max que représente ce minimum — peut être négatif. */
  minBalancePct: number
  /** Nombre d'excursions DISTINCTES sous le seuil (W_PRIME_MATCH_THRESHOLD_PCT, une convention produit — voir sa propre doc) — jamais un compte de secondes passées en dessous, un effort prolongé sous le seuil compte pour UNE "allumette". */
  matchesBurned: number
}

/**
 * Réduit un solde W′bal déjà calculé (computeWPrimeBalance) à "combien
 * d'allumettes brûlées" — détection de front descendant sous le seuil
 * conventionnel (W_PRIME_MATCH_THRESHOLD_PCT), jamais un comptage seconde
 * par seconde (qui gonflerait artificiellement le chiffre pour un effort
 * long et continu sous le seuil). `null` sur un tableau vide — rien à
 * résumer.
 */
export function summarizeWPrimeMatches(balance: number[], wPrimeMaxJoules: number): WPrimeMatchesSummary | null {
  if (balance.length === 0 || wPrimeMaxJoules <= 0) return null
  const thresholdJoules = (W_PRIME_MATCH_THRESHOLD_PCT.value / 100) * wPrimeMaxJoules
  let matchesBurned = 0
  let wasAbove = true
  for (const b of balance) {
    const isBelow = b < thresholdJoules
    if (isBelow && wasAbove) matchesBurned++
    wasAbove = !isBelow
  }
  const minBalanceJoules = Math.min(...balance)
  return {
    minBalanceJoules,
    minBalancePct: Math.round((minBalanceJoules / wPrimeMaxJoules) * 1000) / 10,
    matchesBurned,
  }
}
