// ── Coach context assembly — pure function, no Firebase deps ──────────────
//
// Instead of letting the LLM reconstruct context from raw logs on every call,
// this composes an explicit, human-readable text block from the structured
// Coach Memory documents plus the current load-model metrics (kJ budget,
// internal load governor, endurance index). The block is prefixed to the
// system prompt of any Claude call concerning training.
//
// ⚠️ Le bloc "BASE DE CONNAISSANCES" (sources ajoutées librement par
// l'athlète dans l'ancienne bibliothèque coach, coachLibrary Firestore) a
// été retiré ici — décision utilisateur du 31 août 2026 (docs/OPEN_QUESTIONS.md,
// Q4, réponse (c)) : coachLibrary est réorientée en lecture seule des 35
// références (evidence/references.ts), plus de CRUD utilisateur libre.
// Ces 6 flows (dailyWorkoutRecommendation, trainingPlanGeneration,
// planWeekSessions, coachChat, rideAnalysis, recoveryInsight) sont de
// toute façon déjà grounded dans RULES/REFERENCES via buildSystemPrompt
// (src/ai/coach/, PR 8) — bien plus rigoureux que le résumé libre que ce
// bloc injectait ici (une source pouvait être ajoutée sans revue, sans
// niveau de preuve, sans garantie qu'elle ne contredise pas les 35
// références). Voir coach-library-tab.tsx pour le nouvel affichage
// lecture-seule.

import { differenceInCalendarDays } from 'date-fns'
import type { GovernorStatus } from './load-types'
import type { InjuryStatus, GoalKind, QualityFocus } from './coach-memory-types'
import { resolvedGoalKind, goalAnchorDate, QUALITY_FOCUS_LABELS } from './coach-memory-types'
import type { KJTrendDirection } from '@/domain/cycling/metrics/kj'

export interface CoachContextInjury {
  bodyRegion: string
  severity: number
  status: InjuryStatus
  startDate: string
  description: string
  physioInstructions: string
}

export interface CoachContextGoal {
  /** Absent = 'race' — même repli que resolvedGoalKind() (coach-memory-types.ts), pour un objectif créé avant le chantier "Gestion du plan — objectifs multi-saison". */
  kind?: GoalKind
  eventName: string
  /** Absent pour un objectif de qualité (voir goalAnchorDate, coach-memory-types.ts) — jamais une date inventée. */
  eventDate?: string
  /** camp uniquement. */
  endDate?: string
  distanceKm?: number
  elevationM?: number
  researchSummary?: string
  /** Analyse de coach sur ce que l'épreuve demande à l'entraînement (voir research-goal-link-flow.ts) — cité si présent, jamais complété d'une donnée non fournie. */
  researchTrainingDemands?: string
  /** Points de vigilance spécifiques à cette épreuve, déduits de la recherche IA du lien. */
  researchAttentionPoints?: string[]
  qualityFocus?: QualityFocus
  targetOutcome: string
  priority: number
}

export interface CoachContextLifestyle {
  stress?: string
  sleepHabits?: string
  workConstraints?: string
  notes?: string
}

export interface CoachContextInput {
  /**
   * yyyy-MM-dd — required, not optional: this used to be absent entirely
   * (the LLM had no idea what "today" was, only whatever date labels
   * happened to be embedded in individual records), which made any
   * date-relative reasoning ("dans combien de jours ?", "cette semaine")
   * unreliable across every flow that shares this context, Stella's chat
   * included. Every call site can trivially supply
   * `format(new Date(), 'yyyy-MM-dd')`.
   */
  today: string
  injuries: CoachContextInjury[]
  lifestyle: CoachContextLifestyle | null
  goals: CoachContextGoal[]
  rememberedFacts: string[]
  /**
   * Optionnel — voir governorStatus juste en dessous : les deux vont
   * ensemble, et sont omis ensemble par un appelant qui n'a pas ce
   * calcul en main (ex. /api/intervals/webhook, chantier B2, portée
   * volontairement réduite — voir CLAUDE.md). Tout appelant existant
   * continue de fournir les deux, comportement inchangé.
   */
  kjBudget?: {
    realized: number
    target: number
    baseline: number
    /** Tendance 8 semaines (kj.ts, computeKJPerKgTrend) — optionnel pour rester compatible avec un appelant qui ne l'a pas encore. */
    trend?: { direction: KJTrendDirection; pctChange: number }
    /** Palier de durabilité déjà sourcé (R08/R10/R11) dépassé cette semaine — plafond de référence, jamais une cible (kj.ts, checkAgainstDurabilityCeilings). `null` sous le premier seuil, absent si non calculé par l'appelant. */
    exceedsThresholdKJPerKg?: number | null
  }
  /**
   * Optionnel — calculer le statut du gouverneur exige plusieurs semaines
   * de wellness/activités/feedback déjà fetchées côté client (use-governor.ts);
   * un appelant qui n'a pas cette donnée en main omet ce champ (et kjBudget,
   * qui en dépend indirectement pour son propre calcul) plutôt que d'inventer
   * un statut — la section "CHARGE D'ENTRAÎNEMENT ACTUELLE" se réduit alors à
   * une ligne honnête plutôt que des zéros trompeurs.
   */
  governorStatus?: GovernorStatus
  /**
   * Session-RPE/monotonie/strain (R21, load.ts) sur les 7 derniers jours —
   * même champ que use-governor.ts's `trainingLoad`, purement descriptif
   * (aucun seuil sourcé ne qualifie une monotonie/un strain d'"élevé", voir
   * Q7 docs/OPEN_QUESTIONS.md) : jamais un verdict, juste un chiffre réel de
   * plus à croiser. `null`/absent si aucune séance qualifiante récente.
   */
  trainingLoad?: { weeklySessionRPE: number; monotony: number | null; strain: number | null } | null
  enduranceIndex?: number | null
  /** Modèle puissance critique/W′ (R14, criticalPower.ts, fitCriticalPower sur les mêmes 3 records perso que l'indice d'endurance) — alternative physiologiquement fondée à privilégier côté vélo (riegel-prefer-critical-power-side-cycling). `null`/absent si non calculable (moins de 2 records). */
  criticalPower?: { cpWatts: number; wPrimeKJ: number } | null
}

function governorStatusLabel(status: GovernorStatus): string {
  switch (status) {
    case 'vert': return '🟢 Favorable (marge pour une progression graduelle, jamais une cible à atteindre)'
    case 'orange': return '🟠 Stable (ne pas augmenter)'
    case 'rouge': return '🔴 Dégradé (stabiliser ou réduire la charge)'
    default: return '⚪ Données insuffisantes pour statuer'
  }
}

function kjTrendLabel(direction: KJTrendDirection): string {
  switch (direction) {
    case 'up': return 'en hausse'
    case 'down': return 'en baisse'
    default: return 'stable'
  }
}

/** Composes the structured coach-memory context block, in French, ready to prefix a system prompt. */
export function buildCoachContext(input: CoachContextInput): string {
  const lines: string[] = ['=== CONTEXTE COACH (mémoire structurée) ===']

  lines.push('', `AUJOURD'HUI : ${input.today}`)

  lines.push('', "CHARGE D'ENTRAÎNEMENT ACTUELLE :")
  if (!input.kjBudget && !input.governorStatus) {
    // Appelant sans ce calcul en main (voir le commentaire de
    // governorStatus/kjBudget ci-dessus) — jamais des zéros inventés à la
    // place d'une vraie donnée absente.
    lines.push('- Non disponible pour cette analyse.')
  } else {
    if (input.kjBudget) {
      // ⚠️ Corrigé au passage : ce champ est en kJ/kg depuis kj.ts (PR 11c,
      // "jamais des kJ bruts", règle kj-budget-unit-is-kj-per-kg-weighted) mais
      // le texte du prompt disait encore "kJ" — un vrai athlète peut brûler
      // plusieurs milliers de kJ bruts sur une semaine, donc l'étiquette
      // trompait potentiellement le raisonnement du modèle sur l'ordre de
      // grandeur réel (quelques dizaines de kJ/kg, pas des centaines/milliers).
      lines.push(`- Budget kJ/kg de la semaine : ${input.kjBudget.realized} kJ/kg réalisés / ${input.kjBudget.target || '?'} kJ/kg cible (base 8 semaines : ${input.kjBudget.baseline} kJ/kg)`)
      if (input.kjBudget.trend) {
        const t = input.kjBudget.trend
        lines.push(`- Tendance kJ/kg (8 semaines) : ${kjTrendLabel(t.direction)} (${t.pctChange > 0 ? '+' : ''}${t.pctChange}%)`)
      }
      if (input.kjBudget.exceedsThresholdKJPerKg != null) {
        lines.push(`- Palier de durabilité dépassé cette semaine : ${input.kjBudget.exceedsThresholdKJPerKg} kJ/kg (repère de référence R08/R10/R11 — jamais une cible, voir kj-budget-thresholds-are-ceilings-not-targets)`)
      }
    }
    if (input.governorStatus) {
      lines.push(`- Gouverneur de charge interne : ${governorStatusLabel(input.governorStatus)}`)
    }
    if (input.trainingLoad) {
      const tl = input.trainingLoad
      const parts = [`session-RPE hebdo ${tl.weeklySessionRPE}`]
      if (tl.monotony != null) parts.push(`monotonie ${tl.monotony.toFixed(2)}`)
      if (tl.strain != null) parts.push(`strain ${tl.strain}`)
      lines.push(`- Charge d'entraînement 7j (R21) : ${parts.join(', ')} — chiffres descriptifs, aucun seuil sourcé ne qualifie une valeur d'"élevée" (voir Q7)`)
    }
    if (input.enduranceIndex != null) {
      lines.push(`- Indice d'endurance (Riegel) : ${input.enduranceIndex.toFixed(2)}`)
    }
    if (input.criticalPower) {
      // ⚠️ Revue externe (UX/engine) : le modèle reformulait parfois une cible
      // de séance en "% de CP" en texte libre (titre/rationale) alors que le
      // script structuré lui-même reste toujours en %FTP (STRUCTURED_WORKOUT_
      // SYNTAX) — la CP n'est ici qu'un signal informatif sur la forme de
      // l'athlète (riegel-prefer-critical-power-side-cycling), jamais la
      // référence pour exprimer une intensité de séance. Rappel explicite pour
      // ne pas laisser le modèle mélanger les deux vocabulaires.
      lines.push(`- Puissance critique (CP/W′, R14) : ${Math.round(input.criticalPower.cpWatts)} W, réserve W′ ${input.criticalPower.wPrimeKJ.toFixed(1)} kJ (signal informatif sur la forme — jamais la référence pour exprimer une cible de séance, qui reste toujours en %FTP)`)
    }
  }

  const activeInjuries = input.injuries.filter((i) => i.status === 'active')
  lines.push('', `BLESSURES (${activeInjuries.length} active${activeInjuries.length > 1 ? 's' : ''}) :`)
  if (input.injuries.length === 0) {
    lines.push('- Aucune blessure enregistrée.')
  } else {
    for (const i of input.injuries) {
      const statusLabel = i.status === 'active' ? 'active' : 'résolue'
      const physio = i.physioInstructions ? ` — Consignes kiné : ${i.physioInstructions}` : ''
      lines.push(`- ${i.bodyRegion} (sévérité ${i.severity}/5, ${statusLabel}, depuis ${i.startDate}) : ${i.description}${physio}`)
    }
  }

  lines.push('', 'STYLE DE VIE :')
  if (!input.lifestyle || !(input.lifestyle.stress || input.lifestyle.sleepHabits || input.lifestyle.workConstraints || input.lifestyle.notes)) {
    lines.push('- Non renseigné.')
  } else {
    if (input.lifestyle.stress) lines.push(`- Stress : ${input.lifestyle.stress}`)
    if (input.lifestyle.sleepHabits) lines.push(`- Sommeil habituel : ${input.lifestyle.sleepHabits}`)
    if (input.lifestyle.workConstraints) lines.push(`- Contraintes pro : ${input.lifestyle.workConstraints}`)
    if (input.lifestyle.notes) lines.push(`- Notes : ${input.lifestyle.notes}`)
  }

  // Retour utilisateur : "le plan peux avoir plusieurs objectif... camp
  // d'entrainement... course/cyclosportive... amelioration d'une qualité
  // tel que VO2 max, grimpeur, sprinter" — chantier "Gestion du plan —
  // objectifs multi-saison", Phase A. Un objectif de qualité n'a pas de
  // date (goalAnchorDate renvoie null, coach-memory-types.ts) : rendu
  // séparément, jamais avec un "dans N jours" inventé.
  lines.push('', 'OBJECTIFS :')
  if (input.goals.length === 0) {
    lines.push('- Aucun objectif enregistré.')
  } else {
    const today = new Date(`${input.today}T00:00:00`)
    const dated = input.goals.filter((g) => goalAnchorDate(g) != null)
    const quality = input.goals.filter((g) => goalAnchorDate(g) == null)
    const sorted = [...dated].sort((a, b) => (goalAnchorDate(a) as string).localeCompare(goalAnchorDate(b) as string))
    for (const g of sorted) {
      const anchor = goalAnchorDate(g) as string
      const daysUntil = differenceInCalendarDays(new Date(`${anchor}T00:00:00`), today)
      const distance = daysUntil < 0 ? `il y a ${-daysUntil} jours` : daysUntil === 0 ? "aujourd'hui" : `dans ${daysUntil} jours`
      const kindLabel = resolvedGoalKind(g) === 'camp' && g.endDate ? ` → ${g.endDate}` : ''
      const course = g.distanceKm != null || g.elevationM != null
        ? ` [${g.distanceKm != null ? `${g.distanceKm} km` : ''}${g.distanceKm != null && g.elevationM != null ? ', ' : ''}${g.elevationM != null ? `${g.elevationM} m D+` : ''}]`
        : ''
      const research = g.researchSummary ? ` — recherche IA sur le site : ${g.researchSummary}` : ''
      lines.push(`- ${g.eventName} (${anchor}${kindLabel}, priorité ${g.priority}, ${distance})${course} : ${g.targetOutcome}${research}`)
      // "Vision de coach" (research-goal-link-flow.ts) — charge de travail/points
      // d'attention, déduits des faits réels de la page, jamais une donnée
      // inventée ici : simplement cités tels quels, en lignes indentées
      // séparées (plus riche qu'une simple clause ajoutée à la ligne ci-dessus).
      if (g.researchTrainingDemands) {
        lines.push(`  Charge de travail demandée (analyse IA du site) : ${g.researchTrainingDemands}`)
      }
      if (g.researchAttentionPoints && g.researchAttentionPoints.length > 0) {
        lines.push(`  Points d'attention (analyse IA du site) : ${g.researchAttentionPoints.join(' ; ')}`)
      }
    }
    for (const g of quality) {
      const focusLabel = g.qualityFocus ? QUALITY_FOCUS_LABELS[g.qualityFocus] : 'qualité non précisée'
      lines.push(`- ${g.eventName} (objectif de qualité continu, pas de date — ${focusLabel}, priorité ${g.priority}) : ${g.targetOutcome}`)
    }
  }

  lines.push('', 'FAITS À RETENIR :')
  if (input.rememberedFacts.length === 0) {
    lines.push('- Aucun.')
  } else {
    for (const f of input.rememberedFacts) lines.push(`- ${f}`)
  }

  lines.push('', '=== FIN DU CONTEXTE COACH ===')
  return lines.join('\n')
}
