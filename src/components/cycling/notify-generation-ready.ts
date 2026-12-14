"use client"

// ── Notification push best-effort "ta génération est prête" — même chemin
// que notifyAnalysisReady (use-strength-session-analysis.ts), extrait ici
// en helper partagé pour éviter de le dupliquer une quatrième/cinquième
// fois (régénération de semaine, recalibration, proposition du jour,
// analyse de sortie manuelle — chantier "ça peut tourner en arrière-plan ?",
// voir background-job-types.ts). Jamais bloquant pour l'appelant : le
// résultat est déjà persisté avant cet appel, un échec d'envoi (jeton
// expiré, pas de jeton FCM enregistré, notifications push non configurées
// pour cet environnement...) ne doit jamais remonter.

import type { User } from 'firebase/auth'

export async function notifyGenerationReady(user: User, title: string, body: string, url?: string): Promise<void> {
  try {
    const idToken = await user.getIdToken()
    await fetch('/api/notifications/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify(url ? { title, body, url } : { title, body }),
    })
  } catch {
    // Best-effort — voir l'en-tête du fichier.
  }
}
