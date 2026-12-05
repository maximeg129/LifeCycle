import { NextRequest, NextResponse } from 'next/server'
import { IntervalsService } from '@/lib/intervals-api'

/**
 * Single-activity detail + streams (watts/HR/cadence) — powers "Analyse
 * complète de la sortie" (rides-journal-tab.tsx / use-ride-analysis.ts).
 * getActivity()/getActivityStreams() already existed on IntervalsService
 * but were unused anywhere in the app until this route.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const athleteId = request.headers.get('x-intervals-athlete-id')
  const apiKey = request.headers.get('x-intervals-api-key')

  if (!athleteId || !apiKey) {
    return NextResponse.json({ error: 'Missing credentials' }, { status: 401 })
  }

  const { id } = await params
  if (!id) {
    return NextResponse.json({ error: 'Missing activity id' }, { status: 400 })
  }

  const service = new IntervalsService(athleteId, apiKey)

  // getActivity() failing is fatal — without it there's nothing to analyze.
  // Chantier "Upgrade AI training-analysis" : demande directement la
  // variante avec intervalles auto-détectés (?intervals=true) plutôt que
  // getActivity() + un deuxième appel — même objet Activity, un seul
  // champ (icu_intervals) de plus.
  let activity
  try {
    activity = await service.getActivityWithLaps(id)
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unknown error'
    return NextResponse.json({ error: `getActivity: ${message}` }, { status: 502 })
  }

  // getActivityStreams() failing is NOT fatal — confirmed in production
  // that Intervals.icu itself can fail to pull second-by-second data for a
  // Strava-synced activity ("Cannot read Strava activity API", a limit on
  // their end, not this route's request shape — the request format below
  // is otherwise confirmed correct). The activity-level summary already
  // fetched above (avg power/HR, distance, load, RPE...) is still a
  // perfectly good basis for an analysis, just without the zone/pacing
  // detail — so this degrades to `streams: null` instead of failing the
  // whole request, and use-ride-analysis.ts tells the user why in a
  // non-alarming way rather than surfacing this as an error.
  let streams = null
  let streamsError: string | null = null
  try {
    // altitude/distance ajoutés pour le chantier "Upgrade AI training-
    // analysis" (profil de couple montées vs plat, voir
    // domain/cycling/metrics/pro-ride-analysis.ts) — même garde-fou
    // "non fatal" que watts/heartrate/cadence déjà en place.
    streams = await service.getActivityStreams(id, ['watts', 'heartrate', 'cadence', 'altitude', 'distance'])
  } catch (e) {
    streamsError = e instanceof Error ? e.message : 'Unknown error'
    console.error('[api/intervals/activities/[id]] getActivityStreams failed, degrading to activity-only:', streamsError)
  }

  return NextResponse.json({ activity, streams, streamsError })
}

/**
 * Écrit RPE/Feel/note sur une activité déjà existante — chantier "debrief
 * Stella post-sortie" (voir CLAUDE.md). Même convention de sécurité que le
 * reste de /api/intervals/* : identifiants fournis par l'appelant, jamais
 * vérifiés contre un compte LifeCycle (posture déjà acceptée et documentée,
 * voir l'audit sécurité dans CLAUDE.md) — cette route ne peut agir que sur
 * le compte Intervals.icu dont l'appelant possède déjà la clé API.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const athleteId = request.headers.get('x-intervals-athlete-id')
  const apiKey = request.headers.get('x-intervals-api-key')

  if (!athleteId || !apiKey) {
    return NextResponse.json({ error: 'Missing credentials' }, { status: 401 })
  }

  const { id } = await params
  if (!id) {
    return NextResponse.json({ error: 'Missing activity id' }, { status: 400 })
  }

  let patch: { icuRpe?: number; feel?: number; description?: string }
  try {
    patch = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const service = new IntervalsService(athleteId, apiKey)
  try {
    await service.updateActivity(id, patch)
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unknown error'
    return NextResponse.json({ error: `updateActivity: ${message}` }, { status: 502 })
  }

  return NextResponse.json({ ok: true })
}
