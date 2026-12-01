"use client"

// ── Email best-effort "le nouveau plan est disponible" — chantier
// "Gestion du plan — objectifs multi-saison", Phase D ────────────────────
//
// Retour utilisateur : "A chaque changement, par une validation,
// l'utilisateur demande une nouvelle génération du plan, l'IA travaille en
// profondeur ces changements et envoie (pour l'instant un email) à
// l'utilisateur lorsque le nouveau plan est disponible." Appelé par les
// DEUX points de "validation explicite" qui régénèrent réellement du
// contenu de plan via l'IA : `generate()` (use-training-plan.ts — nouveau
// plan ou objectifs modifiés) et `handleValidateAvailability` (plan-tab.tsx
// — disponibilité modifiée, qui régénère la semaine en cours). Jamais la
// recalibration automatique/à la demande (`recalibrateNow`) — celle-ci a
// déjà son propre toast et reste un ajustement plus léger, pas la
// "nouvelle génération" que cette phrase décrit.
//
// Même discipline fire-and-forget que `notifyAnalysisReady`
// (use-strength-session-analysis.ts, notification push) : jamais attendu
// par l'appelant, jamais une erreur qui remonte — le plan est déjà
// persisté avant cet appel.

import type { User } from 'firebase/auth'

export async function notifyPlanReady(user: User, subject: string, body: string): Promise<void> {
  try {
    const idToken = await user.getIdToken()
    await fetch('/api/notifications/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ subject, body }),
    })
  } catch {
    // Best-effort — voir l'en-tête du fichier.
  }
}
