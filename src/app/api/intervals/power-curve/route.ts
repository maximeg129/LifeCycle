import { NextRequest, NextResponse } from 'next/server'
import { IntervalsService } from '@/lib/intervals-api'

export async function GET(request: NextRequest) {
  const athleteId = request.headers.get('x-intervals-athlete-id')
  const apiKey = request.headers.get('x-intervals-api-key')

  if (!athleteId || !apiKey) {
    return NextResponse.json({ error: 'Missing credentials' }, { status: 401 })
  }

  // `curves` optionnel — chantier "Upgrade AI training-analysis" : comparer
  // la MMP d'une sortie aux meilleurs 28j/90j exige une courbe scopée à
  // cette fenêtre (getPowerCurve('28d')/('90d')), pas seulement la courbe
  // 'all' par défaut déjà utilisée pour l'auto-remplissage Riegel.
  const curves = request.nextUrl.searchParams.get('curves') ?? undefined

  try {
    const service = new IntervalsService(athleteId, apiKey)
    const data = await service.getPowerCurve(curves)
    return NextResponse.json(data)
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
