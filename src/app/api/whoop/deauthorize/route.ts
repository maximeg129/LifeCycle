import { NextRequest, NextResponse } from 'next/server';
import { revokeWhoopAccess } from '@/lib/whoop-api';

/** Révoque l'accès WHOOP (déconnexion depuis Réglages) — voir use-whoop.ts (disconnect). Best-effort, même discipline que /api/strava/deauthorize. */
export async function POST(request: NextRequest) {
  const accessToken = request.headers.get('x-whoop-access-token');
  if (!accessToken) {
    return NextResponse.json({ error: 'Jeton WHOOP manquant.' }, { status: 401 });
  }
  try {
    await revokeWhoopAccess(accessToken);
    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Erreur inconnue';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
