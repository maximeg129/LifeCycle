import { NextRequest, NextResponse } from 'next/server'
import { adminAuth } from '@/lib/firebase-admin'
import { sendPlanEmail } from '@/lib/email-notifications'

// ── Envoi d'email, déclenché côté CLIENT — chantier "Gestion du plan —
// objectifs multi-saison", Phase D ───────────────────────────────────────
//
// Même raisonnement que /api/notifications/send/route.ts (notification
// push) : sendPlanEmail() a besoin de RESEND_API_KEY, un secret qui ne doit
// jamais atteindre le navigateur — cette route est le seul pont entre un
// déclenchement client (plan généré/régénéré après validation explicite,
// voir notify-plan-ready.ts) et l'envoi réel.
//
// ⚠️ Même garde-fou de sécurité que la route push : le jeton Firebase Auth
// du client (`Authorization: Bearer <idToken>`) est vérifié via
// `adminAuth().verifyIdToken()`, et l'email destinataire est TOUJOURS celui
// porté par CE jeton (jamais une adresse prise dans le corps de la
// requête) — sans ça, n'importe qui connaissant un idToken valide (le
// sien) pourrait faire pointer un envoi vers l'adresse de son choix ; avec
// cette garde, la route ne peut structurellement jamais envoyer à
// quelqu'un d'autre que l'appelant lui-même.
export async function POST(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  const idToken = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : null
  if (!idToken) {
    return NextResponse.json({ error: 'Missing Authorization bearer token' }, { status: 401 })
  }

  let email: string | undefined
  try {
    const decoded = await adminAuth().verifyIdToken(idToken)
    email = decoded.email
  } catch {
    return NextResponse.json({ error: 'Invalid or expired token' }, { status: 401 })
  }
  if (!email) {
    // Compte sans email vérifié côté Firebase Auth (rare) — rien à
    // envoyer, pas une erreur bruyante : l'appelant traite déjà cet appel
    // comme fire-and-forget (voir notify-plan-ready.ts).
    return NextResponse.json({ ok: false, error: 'No email on this account' }, { status: 200 })
  }

  let body: { subject?: string; body?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  if (!body.subject || !body.body) {
    return NextResponse.json({ error: 'subject and body are required' }, { status: 400 })
  }

  try {
    await sendPlanEmail(email, { subject: body.subject, body: body.body })
    return NextResponse.json({ ok: true })
  } catch (e) {
    // Best-effort par construction (voir email-notifications.ts) — une
    // erreur ici (RESEND_API_KEY absente, domaine d'expédition non vérifié,
    // quota...) ne doit jamais remonter bruyamment : le plan lui-même est
    // déjà persisté avant cet appel, le client traite déjà cet appel comme
    // fire-and-forget.
    console.error('[api/notifications/email] failed:', e)
    return NextResponse.json({ error: 'Failed to send email' }, { status: 200 })
  }
}
