import { NextRequest, NextResponse } from 'next/server';
import { refreshWhoopToken } from '@/lib/whoop-api';

/**
 * Rafraîchit un access_token WHOOP expiré/proche d'expirer — le
 * refresh_token ne peut pas être échangé directement depuis le navigateur
 * (nécessite WHOOP_CLIENT_SECRET, jamais exposé côté client), d'où ce
 * proxy. Voir use-whoop.ts (getValidAccessToken) pour l'appelant — même
 * patron que /api/strava/refresh.
 */
export async function POST(request: NextRequest) {
  const clientId = process.env.WHOOP_CLIENT_ID;
  const clientSecret = process.env.WHOOP_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.json({ error: 'WHOOP_CLIENT_ID/WHOOP_CLIENT_SECRET non configurés côté serveur.' }, { status: 500 });
  }
  const body = await request.json().catch(() => null) as { refreshToken?: string } | null;
  if (!body?.refreshToken) {
    return NextResponse.json({ error: 'refreshToken manquant.' }, { status: 400 });
  }
  try {
    const tokens = await refreshWhoopToken(body.refreshToken, clientId, clientSecret);
    return NextResponse.json({
      accessToken: tokens.access_token,
      // WHOOP ne renvoie pas forcément un nouveau refresh_token à chaque
      // appel (contrairement à Strava) — garder l'ancien si absent plutôt
      // que d'écraser avec `null` et perdre la capacité de rafraîchir à
      // nouveau. use-whoop.ts ne persiste ce champ que s'il est présent.
      refreshToken: tokens.refresh_token ?? null,
      expiresAt: Math.floor(Date.now() / 1000) + tokens.expires_in,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Erreur inconnue';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
