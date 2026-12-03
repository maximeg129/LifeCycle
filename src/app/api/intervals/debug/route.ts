import { NextRequest, NextResponse } from 'next/server';
import { IntervalsService } from '@/lib/intervals-api';

/**
 * ⚠️ Route de débogage TEMPORAIRE — chantier "Upgrade AI training-analysis".
 * Même patron que les routes `/api/debug/anthropic`/`/debug-headers`/
 * l'ancienne `/api/intervals/debug` déjà documentées dans CLAUDE.md : ce
 * sandbox n'a aucun accès réseau direct à intervals.icu pour vérifier les
 * noms de champs/endpoints avant de coder — cette route dump les réponses
 * BRUTES des nouveaux endpoints ajoutés pour ce chantier (intervalles
 * auto-détectés, calendrier, wellness, sportSettings), pour qu'une fois
 * déployée, DÉCLENCHÉE UNE FOIS par l'utilisateur avec ses vrais
 * identifiants, le JSON réel confirme ou corrige chaque champ noté comme
 * "best-effort" dans intervals-api.ts (IntervalsLap, IntervalsCalendarEvent,
 * description, icu_pm_cp, icu_pm_w_prime, soreness, stress). À SUPPRIMER une fois ce chantier
 * confirmé en conditions réelles — jamais laissée en prod au-delà.
 *
 * Usage : GET /api/intervals/debug?activityId=<id> avec les en-têtes
 * x-intervals-athlete-id/x-intervals-api-key (mêmes que les autres routes
 * proxy de ce projet).
 */
export async function GET(request: NextRequest) {
  const athleteId = request.headers.get('x-intervals-athlete-id');
  const apiKey = request.headers.get('x-intervals-api-key');
  const activityId = request.nextUrl.searchParams.get('activityId');

  if (!athleteId || !apiKey) {
    return NextResponse.json({ error: 'Missing credentials (x-intervals-athlete-id/x-intervals-api-key headers)' }, { status: 401 });
  }
  if (!activityId) {
    return NextResponse.json({ error: 'Missing ?activityId=<a real recent activity id>' }, { status: 400 });
  }

  const service = new IntervalsService(athleteId, apiKey);
  const today = new Date().toISOString().slice(0, 10);
  const fortyTwoDaysAgo = new Date(Date.now() - 42 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const sevenDaysAhead = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const results: Record<string, unknown> = {};

  // Chaque appel isolé dans son propre try/catch — un endpoint qui échoue
  // (nom/forme incorrect) ne doit jamais empêcher de voir le résultat des
  // autres, exactement ce qu'on cherche à diagnostiquer ici.
  await Promise.all([
    service.getActivityWithLaps(activityId).then((r) => { results.activityWithLaps = r; }).catch((e) => { results.activityWithLaps_error = String(e); }),
    service.getEvents(fortyTwoDaysAgo, sevenDaysAhead).then((r) => { results.events = r; }).catch((e) => { results.events_error = String(e); }),
    service.getWellness(today).then((r) => { results.wellnessToday = r; }).catch((e) => { results.wellnessToday_error = String(e); }),
    service.getAthlete().then((r) => { results.athlete = r; }).catch((e) => { results.athlete_error = String(e); }),
  ]);

  return NextResponse.json(results);
}
