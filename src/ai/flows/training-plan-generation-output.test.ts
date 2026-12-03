// ── Vérification hors ligne : génération du plan avec notes/targetStrengthMinutes null ──
//
// Bug réel rapporté : "il y a un problème pour générer le plan" (capture
// d'écran du formulaire "Nouveau plan", musculation incluse). Diagnostic :
// `weeks[].notes`/`weeks[].targetStrengthMinutes` (training-plan-generation-flow.ts)
// étaient `z.string().optional()`/`z.number().optional()` — requis-ou-absent,
// jamais `null` — alors que le modèle répond parfois explicitement `null`
// pour dire "rien à signaler cette semaine" plutôt que d'omettre la clé,
// exactement le même bug déjà rencontré et corrigé deux fois pour
// restSeconds/repsMin/repsMax (plan-week-sessions-output.test.ts). Ce
// fixture — `null` sur ces deux champs — ne satisferait PAS
// `TrainingPlanGenerationOutput` avant le correctif (tsc échouerait sur le
// `satisfies` ci-dessous), donc ce test est la garde de non-régression.
//
// Cet environnement n'a pas de ANTHROPIC_API_KEY (voir apphosting.yaml) —
// un vrai appel au modèle n'est pas exécutable ici ; ce test vérifie tout
// ce qui EST vérifiable sans appel réseau : la forme du type, et que
// mergePlanWeeks() (le consommateur réel côté use-training-plan.ts) traite
// bien `null` comme "absent" plutôt que de le laisser fuiter dans le plan
// persisté (Firestore refuse une valeur `undefined` imbriquée, mais une
// clé simplement omise est correcte).

import { describe, it, expect } from 'vitest'
import type { TrainingPlanGenerationOutput } from './training-plan-generation-flow'
import { buildPlanWeekSkeleton, mergePlanWeeks } from '@/components/cycling/training-plan-types'

const plausibleModelOutput: TrainingPlanGenerationOutput = {
  verdict: 'ok',
  summary: "Plan de 3 semaines construit sur la base d'un CTL stable et d'un objectif proche — base courte, puis build, puis une semaine sans note ni musculation particulière.",
  recommendation: 'Démarrez par la semaine base pour poser le volume avant le build.',
  reasons: [],
  uncertainty: 'Aucune incertitude notable — FTP et CTL récents fournis.',
  planName: 'Préparation objectif test',
  weeks: [
    { phase: 'base', focus: 'Volume aérobie', targetWeeklyMinutes: 360, notes: null, targetStrengthMinutes: 60 },
    { phase: 'build', focus: 'Intensité seuil', targetWeeklyMinutes: 420, notes: 'Semaine chargée — surveillez la récupération.', targetStrengthMinutes: null },
    { phase: 'recovery', focus: 'Décharge', targetWeeklyMinutes: 240, notes: null, targetStrengthMinutes: null },
  ],
  warnings: [],
} satisfies TrainingPlanGenerationOutput

describe('training-plan-generation-flow — notes/targetStrengthMinutes: null fixture', () => {
  it('a plausible model response with null notes/targetStrengthMinutes satisfies the real TrainingPlanGenerationOutput type', () => {
    // La vérification a déjà eu lieu à la compilation (satisfies ci-dessus).
    expect(plausibleModelOutput.weeks).toHaveLength(3)
  })

  it('mergePlanWeeks() drops null notes/targetStrengthMinutes entirely rather than storing them', () => {
    const skeleton = buildPlanWeekSkeleton('2026-12-07', 3)
    const weeks = mergePlanWeeks(skeleton, plausibleModelOutput.weeks)

    expect('notes' in weeks[0]).toBe(false)
    expect(weeks[0].targetStrengthMinutes).toBe(60)

    expect(weeks[1].notes).toBe('Semaine chargée — surveillez la récupération.')
    expect('targetStrengthMinutes' in weeks[1]).toBe(false)

    expect('notes' in weeks[2]).toBe(false)
    expect('targetStrengthMinutes' in weeks[2]).toBe(false)

    // Jamais une valeur `null` imbriquée dans le JSON sérialisé — ce que
    // Firestore refuserait pour `undefined` (voir le commentaire de
    // mergePlanWeeks ; `null` lui-même est accepté mais serait honnêtement
    // faux ici puisque "absent" est le sens voulu, pas "note vide").
    expect(JSON.stringify(weeks)).not.toContain('null')
  })
})
