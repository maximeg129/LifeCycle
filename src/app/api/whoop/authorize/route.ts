import { NextRequest, NextResponse } from 'next/server';
import { resolvePublicOrigin } from '@/lib/request-origin';

/**
 * Redirige vers l'écran d'autorisation WHOOP — étape 1 de l'OAuth
 * "Authorization Code" (endpoint triangulé via WebSearch, voir
 * src/lib/whoop-api.ts pour le détail des sources). Même mécanique que
 * /api/strava/authorize (voir son commentaire pour le bug `0.0.0.0:8080`
 * déjà corrigé et confirmé en prod pour Strava) : `redirect_uri`
 * reconstruit via `resolvePublicOrigin()` plutôt qu'une valeur figée —
 * c'est à l'athlète de renseigner CE domaine réel comme redirect URI côté
 * WHOOP Developer Dashboard.
 *
 * `state` porte l'uid Firebase — même limite de confiance déjà documentée
 * pour Strava/Intervals.icu OAuth (non signé, risque de CSRF théorique
 * documenté plutôt que corrigé, voir CLAUDE.md section sécurité).
 *
 * Scopes `read:recovery read:sleep offline` — `offline` est nécessaire
 * pour recevoir un refresh_token (sans lui, l'accès expire après ~1h sans
 * aucun moyen de le renouveler, confirmé via WebSearch). `read:profile`
 * délibérément omis : rien dans cette intégration n'affiche le nom WHOOP
 * de l'athlète, seulement ses données physiologiques brutes.
 */
export async function GET(request: NextRequest) {
  const clientId = process.env.WHOOP_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json({ error: 'WHOOP_CLIENT_ID non configuré côté serveur.' }, { status: 500 });
  }
  const uid = request.nextUrl.searchParams.get('uid');
  if (!uid) {
    return NextResponse.json({ error: 'Paramètre uid manquant.' }, { status: 400 });
  }

  const redirectUri = new URL('/api/whoop/callback', resolvePublicOrigin(request.headers, request.nextUrl.origin)).toString();
  const authorizeUrl = new URL('https://api.prod.whoop.com/oauth/oauth2/auth');
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('scope', 'read:recovery read:sleep offline');
  authorizeUrl.searchParams.set('state', uid);

  return NextResponse.redirect(authorizeUrl.toString());
}
