// ── Envoi d'email — Resend, appelé UNIQUEMENT depuis des routes serveur ──
// (RESEND_API_KEY ne doit jamais atteindre le bundle client) ─────────────
//
// Chantier "Gestion du plan — objectifs multi-saison" (voir CLAUDE.md,
// Phase D) : retour utilisateur — "A chaque changement, par une
// validation, l'utilisateur demande une nouvelle génération du plan...
// envois (pour l'instant un email) à l'utilisateur lorsque le nouveau plan
// est disponible." "Pour l'instant" pris au sérieux : un seul canal
// minimal plutôt qu'un vrai système de notifications transactionnelles
// (templates HTML, préférences d'envoi...) — à faire évoluer plus tard si
// le besoin se confirme à l'usage.
//
// Fichier "plain" (pas `'use server'`) — même raison que push-
// notifications.ts : exporte une fonction appelée par UNE SEULE route
// serveur (/api/notifications/email/route.ts), jamais directement par du
// code client.

import { Resend } from 'resend'

/**
 * Adresse d'expédition — nécessite un domaine VÉRIFIÉ dans Resend avant de
 * fonctionner réellement en prod (geste opérationnel pour l'utilisateur,
 * non faisable depuis ce sandbox, voir CLAUDE.md). `pelotonadvisor.com`
 * est déjà l'adresse de contact établie ailleurs dans l'app (`/privacy`,
 * "Page `/privacy`" dans CLAUDE.md) — réutilisée ici plutôt qu'un nouveau
 * domaine inventé pour l'occasion, à ajuster si l'utilisateur préfère un
 * sous-domaine dédié une fois Resend configuré.
 */
const FROM_ADDRESS = 'LifeCycle Pro <plan@pelotonadvisor.com>'

export interface PlanEmailPayload {
  subject: string
  /** Texte brut — pas de template HTML pour ce canal minimal (voir l'en-tête). */
  body: string
}

/**
 * Envoie un email best-effort — ne lève jamais une erreur "normale" mais
 * PEUT lever si `RESEND_API_KEY` est absente ou si Resend refuse l'envoi :
 * c'est volontaire, l'appelant (/api/notifications/email/route.ts) a déjà
 * son propre try/catch qui dégrade toute erreur ici en un simple log —
 * même discipline que sendPushNotification (push-notifications.ts), un
 * email qui échoue ne doit jamais faire échouer l'appelant (le plan est
 * déjà généré/persisté avant cet appel). `to` doit TOUJOURS être l'email du
 * jeton Firebase Auth vérifié côté route, jamais une adresse arbitraire.
 */
export async function sendPlanEmail(to: string, payload: PlanEmailPayload): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    throw new Error('RESEND_API_KEY non configurée — voir CLAUDE.md pour la mise en place côté Secret Manager.')
  }
  const resend = new Resend(apiKey)
  const result = await resend.emails.send({
    from: FROM_ADDRESS,
    to,
    subject: payload.subject,
    text: payload.body,
  })
  if (result.error) {
    throw new Error(result.error.message)
  }
}
