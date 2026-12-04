// ── Construction du bloc "récupération récente" — un seul point d'assemblage ──
//
// Retour utilisateur : "l'agent devrait aller chercher tous les points de
// données de santé des dernières semaines... quand il construit le plan."
// Cette construction (dernière nuit connue + tendance HRV/FC repos 7j vs
// 28j, déjà calculée par le gouverneur de charge interne — `use-governor.ts`
// — + notes manuelles maladie/courbatures/alcool) vivait jusqu'ici dupliquée
// en ligne dans l'effet d'ajustement quotidien de `use-training-plan.ts` —
// extraite ici pour que la génération/recalibration du plan (qui en avaient
// besoin aussi, voir CLAUDE.md) la réutilisent telle quelle plutôt que de la
// reconstruire une deuxième fois.

import { signalToTrendLabel } from './daily-workout-types'
import { buildRecoveryNotes, type HealthMetricLike } from '@/components/lifestyle/lifestyle-types'
import type { Signal } from './governor-types'
import type { RecoveryBlockInput } from '@/ai/recovery-block'

/**
 * `latest`/`hrvTrendSignal`/`restingHRTrendSignal`/`readiness` viennent
 * respectivement de `useLifestyleData()` (`.latest`/`.readiness`) et
 * `useGovernor()` (`.signals.hrvTrend`/`.signals.restingHR`) — déjà
 * fetchés/calculés par tout appelant de ce helper, jamais une deuxième
 * lecture. `undefined` (jamais un objet vide) si aucune donnée récente
 * n'existe — `formatRecoveryBlock` (ai/recovery-block.ts) l'affiche alors
 * honnêtement comme "non disponible".
 */
export function buildRecoveryContext(
  latest: HealthMetricLike | undefined,
  hrvTrendSignal: Signal,
  restingHRTrendSignal: Signal,
  readiness: number | null | undefined
): RecoveryBlockInput {
  if (!latest) return undefined
  return {
    sleepHours: latest.sleepHours,
    sleepQuality: latest.sleepQuality,
    hrv: latest.hrv,
    hrvTrend: signalToTrendLabel(hrvTrendSignal),
    restingHR: latest.restingHR,
    restingHRTrend: signalToTrendLabel(restingHRTrendSignal),
    readiness: readiness ?? undefined,
    recoveryNotes: buildRecoveryNotes(latest),
  }
}
