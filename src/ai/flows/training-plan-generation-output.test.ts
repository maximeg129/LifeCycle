// ── Vérification hors ligne : génération du plan avec des champs omis/null ──
//
// Bug réel rapporté n°1 : "il y a un problème pour générer le plan" (capture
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
// Bug réel rapporté n°2 : "L'IA n'a pas pu générer de plan / La réponse de
// l'IA n'a pas le format attendu : Required (champ "planName")" — même
// après le retry-once de generateJson (voir CLAUDE.md), le modèle a omis ce
// champ top-level deux tentatives de suite en prod. `planName` est désormais
// `.nullable().optional()` (voir le commentaire sur le schéma) ; le fixture
// ci-dessous couvre explicitement ce cas (absent) en plus du précédent.
//
// Cet environnement n'a pas de ANTHROPIC_API_KEY (voir apphosting.yaml) —
// un vrai appel au modèle n'est pas exécutable ici ; ces tests vérifient
// tout ce qui EST vérifiable sans appel réseau : la forme du type, et que
// mergePlanWeeks()/le repli côté use-training-plan.ts traitent bien un champ
// manquant comme "absent" plutôt que de le laisser fuiter dans le plan
// persisté (Firestore refuse une valeur `undefined` imbriquée, mais une
// clé simplement omise est correcte) ou de faire échouer toute la génération.

import { describe, it, expect } from 'vitest'
import type { TrainingPlanGenerationOutput } from './training-plan-generation-flow'
import { buildPlanWeekSkeleton, mergePlanWeeks, defaultPlanName } from '@/components/cycling/training-plan-types'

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

// Le modèle a omis "planName" entièrement (pas null, absent) — exactement
// le bug réel : `planName?: string | null` accepte aussi `undefined`.
const modelOutputMissingPlanName: TrainingPlanGenerationOutput = {
  ...plausibleModelOutput,
  planName: undefined,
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

describe('training-plan-generation-flow — planName absent fixture', () => {
  it('a model response entirely missing planName satisfies the real TrainingPlanGenerationOutput type', () => {
    // La vérification a déjà eu lieu à la compilation (satisfies ci-dessus,
    // aurait échoué avant le correctif puisque planName était requis).
    expect(modelOutputMissingPlanName.planName).toBeUndefined()
  })

  it('the client-side fallback (defaultPlanName) produces an honest, derived name rather than failing the whole plan', () => {
    const fallback = modelOutputMissingPlanName.planName || defaultPlanName('Marmotte Granfondo')
    expect(fallback).toBe('Préparation Marmotte Granfondo')
  })
})
