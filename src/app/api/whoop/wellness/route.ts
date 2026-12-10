import { NextRequest, NextResponse } from 'next/server';
import { fetchLatestWhoopRecovery, fetchLatestWhoopSleep, parseWhoopRecovery, parseWhoopSleep } from '@/lib/whoop-api';

/**
 * Lecture directe HRV/FC repos/sommeil — le cœur de ce chantier (voir
 * CLAUDE.md : "récupérer les health data automatiquement... c'est derrière
 * le refresh d'intervals ce qui est inefficace"). Proxy simple, même
 * convention que /api/intervals/* : le jeton vit côté client (Firestore,
 * `settings/whoop` — voir use-whoop.ts), jamais côté serveur, porté ici
 * par un en-tête plutôt qu'un corps de requête (lecture, pas écriture).
 *
 * Les deux appels (récupération + sommeil) sont indépendants — un échec de
 * l'un n'empêche jamais l'autre : une sortie récente peut avoir une
 * récupération déjà scorée mais un sommeil pas encore traité, ou
 * inversement. Renvoie ce qui a pu être lu, jamais une erreur globale pour
 * un seul des deux manquant.
 */
export async function GET(request: NextRequest) {
  const accessToken = request.headers.get('x-whoop-access-token');
  if (!accessToken) {
    return NextResponse.json({ error: 'Jeton WHOOP manquant.' }, { status: 401 });
  }

  const [recoveryResult, sleepResult] = await Promise.allSettled([
    fetchLatestWhoopRecovery(accessToken),
    fetchLatestWhoopSleep(accessToken),
  ]);

  const recovery = recoveryResult.status === 'fulfilled' ? parseWhoopRecovery(recoveryResult.value) : {};
  const sleep = sleepResult.status === 'fulfilled' ? parseWhoopSleep(sleepResult.value) : {};
  const recoveryError = recoveryResult.status === 'rejected' ? String(recoveryResult.reason) : null;
  const sleepError = sleepResult.status === 'rejected' ? String(sleepResult.reason) : null;

  // Les deux échouent (ex. jeton révoqué côté WHOOP) — remonté comme une
  // vraie erreur 502 pour que le client sache distinguer "rien à afficher"
  // de "la connexion ne fonctionne plus" (voir use-whoop.ts).
  if (recoveryResult.status === 'rejected' && sleepResult.status === 'rejected') {
    return NextResponse.json({ error: recoveryError ?? sleepError ?? 'Erreur WHOOP inconnue.' }, { status: 502 });
  }

  return NextResponse.json({ ...recovery, ...sleep, recoveryError, sleepError });
}
