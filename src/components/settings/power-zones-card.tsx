"use client"

import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Gauge, ExternalLink } from 'lucide-react'
import { useAthlete } from '@/hooks/use-intervals'
import { powerZoneWattRanges } from '@/domain/cycling/metrics/zones'

// Classes littérales (jamais `bg-z${n}` interpolé) — le scanner Tailwind ne
// détecte que des noms de classe écrits en toutes lettres dans le source,
// une classe construite dynamiquement à l'exécution ne serait simplement
// jamais générée au build.
const ZONE_BG_CLASS: Record<number, string> = {
  1: 'bg-z1',
  2: 'bg-z2',
  3: 'bg-z3',
  4: 'bg-z4',
  5: 'bg-z5',
  6: 'bg-z6',
  7: 'bg-z7',
}

// Retour utilisateur : "add under the user profile the power zones so this
// is done to ensure we are talking of same zone as per what is in
// intervals." L'app classe déjà chaque sortie/séance dans ce même modèle 7
// zones Coggan (POWER_ZONES_7/POWER_ZONES, voir CLAUDE.md "Indicateurs
// Cyclisme" et le correctif icu_intensity juste au-dessus dans ce même
// fichier) — ce qui manquait était un endroit où l'ATHLÈTE LUI-MÊME peut
// voir ces bornes en watts et les comparer visuellement à ce qu'Intervals.icu
// affiche sur sa propre page de zones.
//
// ⚠️ Décision consciente : ne PAS appeler le endpoint `/power-zones`
// d'Intervals.icu (IntervalsService.getPowerZones(), déjà présent dans
// intervals-api.ts mais jamais câblé nulle part — code mort, jamais vérifié
// contre une vraie réponse depuis ce sandbox network-blocked). Calculer les
// bornes ici depuis la FTP réelle de l'athlète (déjà fiable, lue partout
// ailleurs dans l'app) avec le MÊME modèle %FTP Coggan que le reste de
// l'app, plutôt que de dépendre d'un endpoint jamais exercé qui pourrait
// échouer silencieusement en prod. Intervals.icu utilise ce même modèle
// standard par défaut — la seule divergence possible est un athlète qui a
// personnalisé ses zones manuellement là-bas, explicitement signalé
// ci-dessous plutôt que caché.
export function PowerZonesCard() {
  const { data: athlete, isConfigured } = useAthlete()
  const ftp = athlete?.ftp ?? null
  const ranges = powerZoneWattRanges(ftp)

  return (
    <Card className="lc-card">
      <CardHeader className="pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-chart-2/10 rounded-lg flex items-center justify-center">
            <Gauge className="w-5 h-5 text-chart-2" />
          </div>
          <div>
            <CardTitle className="text-base font-semibold">Zones de puissance</CardTitle>
            <CardDescription className="text-sm">
              Les mêmes 7 zones (modèle Coggan) que l&apos;app utilise partout — calculées depuis votre FTP.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!isConfigured ? (
          <p className="text-sm text-muted-foreground">
            Connectez Intervals.icu (carte ci-dessus) pour calculer vos zones depuis votre FTP réglée là-bas.
          </p>
        ) : !ftp ? (
          <p className="text-sm text-muted-foreground">
            Aucune FTP réglée sur Intervals.icu pour l&apos;instant — réglez-la dans vos paramètres sportifs
            Intervals.icu pour voir vos zones ici.
          </p>
        ) : (
          <>
            <div className="divide-y divide-border/60 rounded-xl border border-border/60 overflow-hidden">
              {ranges.map((z) => (
                <div key={z.zone} className="flex items-center gap-3 px-4 py-2.5 bg-card/60">
                  <span
                    className={`w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-xs font-bold text-white ${ZONE_BG_CLASS[z.zone] ?? 'bg-z1'}`}
                  >
                    {z.zone}
                  </span>
                  <div className="flex-1">
                    <p className="text-sm font-medium">{z.label}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {z.minPct}–{z.maxPct ?? '∞'}% FTP
                    </p>
                  </div>
                  <p className="font-data text-sm tabular-nums">
                    {z.minWatts}{z.maxWatts != null ? `–${z.maxWatts}` : '+'} W
                  </p>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              FTP réglée : <span className="font-data">{ftp} W</span>. Mêmes bornes %FTP que celles utilisées pour le
              calendrier du plan et l&apos;analyse de sortie (voir{' '}
              <Link href="/methodology" className="text-primary hover:underline">
                Méthodologie &amp; sources
              </Link>
              ). Si vous avez personnalisé vos zones manuellement sur Intervals.icu, les vôtres peuvent différer de ces
              valeurs standard — comparez avec{' '}
              <a
                href="https://intervals.icu/settings"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center text-primary hover:underline gap-0.5"
              >
                vos réglages Intervals.icu <ExternalLink className="w-3 h-3" />
              </a>
              .
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
