"use client"

// ── Carte "Connexion WHOOP" (Réglages) ────────────────────────────────────
//
// Retour utilisateur : "je pense que d'abord nous devons mettre en place
// l'api whoop ou autre pour récupérer les health data automatiquement
// aujourd'hui c'est derrière le refresh d'intervals ce qui est
// inefficace." Même patron visuel/mécanique que StravaCard/
// IntervalsOAuthCard (Card lc-card, badge, fragment d'URL) — un vrai flow
// OAuth (Connecter → redirige vers WHOOP → callback → jetons rapatriés
// via un fragment d'URL, voir src/app/api/whoop/callback/route.ts).

import { useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { doc, setDoc } from 'firebase/firestore'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Loader2, HeartPulse, Unlink } from 'lucide-react'
import { useUser, useFirestore } from '@/firebase'
import { useToast } from '@/hooks/use-toast'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import { useWhoop, type WhoopSettingsDoc } from '@/components/cycling/use-whoop'

export function WhoopCard() {
  const { user } = useUser()
  const db = useFirestore()
  const { toast } = useToast()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { settings, isConnected, disconnect } = useWhoop()
  const [disconnecting, setDisconnecting] = useState(false)
  const consumedHashRef = useRef(false)
  const consumedErrorRef = useRef(false)

  // Erreur renvoyée par /api/whoop/callback — même patron que StravaCard
  // (strava_error), affichée une fois puis nettoyée de l'URL.
  useEffect(() => {
    if (consumedErrorRef.current) return
    const error = searchParams.get('whoop_error')
    if (!error) return
    consumedErrorRef.current = true
    const description = error === 'access_denied' ? "Vous avez refusé l'autorisation côté WHOOP."
      : error === 'not_configured' ? "L'intégration WHOOP n'est pas encore configurée côté serveur."
        : error
    toast({ variant: 'destructive', title: 'Connexion WHOOP impossible', description })
    router.replace('/settings')
  }, [searchParams, router, toast])

  // Rapatrie les jetons livrés par /api/whoop/callback dans le fragment
  // d'URL (#whoop_tokens=...) — même mécanique que StravaCard, voir ce
  // fichier pour le raisonnement complet.
  useEffect(() => {
    if (consumedHashRef.current || !user || !db) return
    const hash = window.location.hash
    const match = hash.match(/whoop_tokens=([^&]+)/)
    if (!match) return
    consumedHashRef.current = true

    try {
      const decoded = JSON.parse(atob(match[1].replace(/-/g, '+').replace(/_/g, '/'))) as {
        accessToken: string; refreshToken: string | null; expiresAt: number; scope: string; uid: string
      }
      history.replaceState(null, '', window.location.pathname + window.location.search)
      if (decoded.uid !== user.uid) {
        toast({ variant: 'destructive', title: 'Connexion WHOOP annulée', description: "Le compte connecté ne correspond pas à l'utilisateur courant." })
        return
      }
      const data: WhoopSettingsDoc = {
        accessToken: decoded.accessToken,
        refreshToken: decoded.refreshToken,
        expiresAt: decoded.expiresAt,
        scope: decoded.scope,
        connectedAt: new Date().toISOString(),
      }
      const ref = doc(db, `users/${user.uid}/settings/whoop`)
      setDoc(ref, data)
        .then(() => toast({ title: 'WHOOP connecté', description: 'HRV, FC repos et sommeil se mettent à jour directement, sans attendre le relais Intervals.icu.' }))
        .catch(() => errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'create', requestResourceData: data })))
    } catch {
      history.replaceState(null, '', window.location.pathname + window.location.search)
      toast({ variant: 'destructive', title: 'Connexion WHOOP échouée', description: 'Réponse inattendue.' })
    }
  }, [user, db, toast])

  const handleDisconnect = async () => {
    setDisconnecting(true)
    await disconnect()
    setDisconnecting(false)
    toast({ title: 'WHOOP déconnecté' })
  }

  return (
    <Card className="lc-card">
      <CardHeader className="pb-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center">
              <HeartPulse className="w-5 h-5 text-primary" />
            </div>
            <div>
              <CardTitle className="text-base font-semibold">Connexion WHOOP</CardTitle>
              <CardDescription className="text-sm">HRV, FC repos et sommeil en lecture directe.</CardDescription>
            </div>
          </div>
          {isConnected && (
            <Badge className="rounded-full bg-green-500/10 text-green-600 border-none text-xs px-3">Connecté</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground leading-relaxed">
          Additionnelle à Intervals.icu (toujours nécessaire pour le reste de l&apos;app) — cette connexion lit
          HRV, FC repos et sommeil directement depuis WHOOP, sans attendre qu&apos;Intervals.icu les relaie
          sur son propre calendrier de synchronisation. Prend le pas sur Intervals.icu dès qu&apos;une donnée
          réelle est disponible, mais jamais sur une saisie manuelle.
        </p>
        <p className="text-xs text-muted-foreground/80 leading-relaxed">
          Jamais le score &quot;Recovery&quot; propriétaire de WHOOP lui-même — le readiness de cette app
          reste toujours calculé par sa propre formule transparente, à partir de vos données brutes.
        </p>
        {isConnected ? (
          <div className="flex items-center justify-between p-4 rounded-xl bg-muted/50">
            <div>
              <p className="text-sm font-medium">Compte WHOOP lié</p>
              {settings?.connectedAt && (
                <p className="text-xs text-muted-foreground">Connecté le {new Date(settings.connectedAt).toLocaleDateString('fr-FR')}</p>
              )}
            </div>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={handleDisconnect} disabled={disconnecting}>
              {disconnecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlink className="w-3.5 h-3.5" />}
              Déconnecter
            </Button>
          </div>
        ) : (
          <Button asChild className="gap-1.5 rounded-xl">
            <a href={`/api/whoop/authorize?uid=${user?.uid ?? ''}`}>
              <HeartPulse className="w-4 h-4" /> Connecter WHOOP
            </a>
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
