import { NextRequest, NextResponse } from 'next/server';
import { exchangeWhoopCode } from '@/lib/whoop-api';
import { resolvePublicOrigin } from '@/lib/request-origin';

/**
 * Étape 2 de l'OAuth WHOOP — échange le `code` contre les jetons (a
 * besoin de WHOOP_CLIENT_SECRET, donc côté serveur uniquement) puis
 * redirige vers /settings avec les jetons dans le FRAGMENT d'URL (`#...`),
 * jamais dans la query string — même raisonnement exact que
 * /api/strava/callback (voir son commentaire) : cette app n'a pas de
 * session serveur ni de store partagé pour un jeton d'échange à usage
 * unique, et un fragment n'est jamais transmis au serveur après cette
 * redirection. `whoop-card.tsx` lit ce fragment UNE SEULE FOIS au montage
 * et l'efface immédiatement (`history.replaceState`).
 *
 * `redirect_uri` DOIT être rigoureusement identique à celui envoyé à
 * /api/whoop/authorize (exigence standard OAuth2) — reconstruit de la même
 * façon via `resolvePublicOrigin()` (même correctif `0.0.0.0:8080` déjà
 * confirmé en prod pour Strava).
 */
export async function GET(request: NextRequest) {
  const origin = resolvePublicOrigin(request.headers, request.nextUrl.origin);
  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const error = request.nextUrl.searchParams.get('error');

  if (error) {
    return NextResponse.redirect(new URL(`/settings?whoop_error=${encodeURIComponent(error)}`, origin));
  }
  if (!code || !state) {
    return NextResponse.redirect(new URL('/settings?whoop_error=missing_code', origin));
  }

  const clientId = process.env.WHOOP_CLIENT_ID;
  const clientSecret = process.env.WHOOP_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(new URL('/settings?whoop_error=not_configured', origin));
  }

  try {
    const redirectUri = new URL('/api/whoop/callback', origin).toString();
    const tokens = await exchangeWhoopCode(code, clientId, clientSecret, redirectUri);
    const payload = Buffer.from(JSON.stringify({
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      expiresAt: Math.floor(Date.now() / 1000) + tokens.expires_in,
      scope: tokens.scope,
      uid: state,
    })).toString('base64url');
    return NextResponse.redirect(new URL(`/settings#whoop_tokens=${payload}`, origin));
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Erreur inconnue';
    return NextResponse.redirect(new URL(`/settings?whoop_error=${encodeURIComponent(message)}`, origin));
  }
}
