"use client"

// ── Connexion WHOOP (OAuth + lecture directe) ────────────────────────────
//
// Retour utilisateur : "je pense que d'abord nous devons mettre en place
// l'api whoop ou autre pour récupérer les health data automatiquement
// aujourd'hui c'est derrière le refresh d'intervals ce qui est
// inefficace." Phase 1 (décision utilisateur, AskUserQuestion) : OAuth +
// lecture directe SEULEMENT, jamais de webhook temps réel ici (Phase 2,
// chantier séparé).
//
// ADDITIONNELLE à Intervals.icu — cette connexion ne sert QU'À lire HRV/
// FC repos/sommeil DIRECTEMENT depuis WHOOP, en plus (jamais à la place)
// de ce qu'Intervals.icu relaie déjà de son propre côté (voir
// mergeDailyWellness/buildMergedDailySeries dans lifestyle-types.ts, qui
// préfère désormais cette lecture directe quand disponible — manuel >
// WHOOP direct > Intervals.icu). Jamais le score "Recovery" propriétaire
// de WHOOP lui-même (voir whoop-api.ts, parseWhoopRecovery) — seulement
// HRV/FC repos/sommeil bruts.
//
// Jetons stockés dans users/{uid}/settings/whoop (même patron "un doc par
// intégration" que settings/strava/settings/intervalsOAuth) — jamais lus/
// écrits par une route serveur (voir Authentification, CLAUDE.md), donc
// toujours via ce hook côté client.

import { useCallback, useEffect, useRef, useState } from 'react'
import { doc, deleteDoc, setDoc, getDoc } from 'firebase/firestore'
import { useUser, useFirestore, useDoc, useMemoFirebase } from '@/firebase'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import type { ParsedWhoopWellness } from '@/lib/whoop-api'

export interface WhoopSettingsDoc {
  accessToken: string
  refreshToken: string | null
  expiresAt: number // unix seconds
  scope?: string
  connectedAt?: string
}

/** Marge de sécurité avant expiration réelle (secondes) — même valeur que use-strava.ts, rafraîchit un peu à l'avance plutôt que de risquer un appel avec un jeton tout juste expiré. */
const REFRESH_MARGIN_SECONDS = 120

export function useWhoop() {
  const { user } = useUser()
  const db = useFirestore()

  const settingsRef = useMemoFirebase(() => {
    if (!user || !db) return null
    return doc(db, `users/${user.uid}/settings/whoop`)
  }, [db, user])
  const { data: settings, isLoading } = useDoc<WhoopSettingsDoc>(settingsRef)

  const isConnected = !!settings?.accessToken

  /**
   * Renvoie un access_token forcément valide — le rafraîchit d'abord via
   * /api/whoop/refresh si expiré/proche d'expirer. `null` si jamais
   * connecté, si aucun refresh_token n'a été obtenu (scope `offline`
   * refusé côté WHOOP) ou si le rafraîchissement échoue (jeton révoqué) —
   * jamais un jeton périmé renvoyé tel quel.
   */
  const getValidAccessToken = useCallback(async (): Promise<string | null> => {
    if (!user || !db) return null
    const ref = doc(db, `users/${user.uid}/settings/whoop`)
    const snap = await getDoc(ref)
    const current = snap.data() as WhoopSettingsDoc | undefined
    if (!current?.accessToken) return null

    const nowSeconds = Math.floor(Date.now() / 1000)
    if (current.expiresAt - nowSeconds > REFRESH_MARGIN_SECONDS) {
      return current.accessToken
    }
    if (!current.refreshToken) return null

    const res = await fetch('/api/whoop/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: current.refreshToken }),
    })
    if (!res.ok) return null
    const refreshed = await res.json() as { accessToken: string; refreshToken: string | null; expiresAt: number }
    const patch: Partial<WhoopSettingsDoc> = {
      accessToken: refreshed.accessToken,
      expiresAt: refreshed.expiresAt,
      // WHOOP ne renvoie pas toujours un nouveau refresh_token — garder
      // l'ancien plutôt que de l'écraser avec null (voir /api/whoop/refresh).
      ...(refreshed.refreshToken ? { refreshToken: refreshed.refreshToken } : {}),
    }
    await setDoc(ref, patch, { merge: true }).catch(() => {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: patch }))
    })
    return refreshed.accessToken
  }, [user, db])

  const disconnect = useCallback(async () => {
    if (!user || !db || !settings?.accessToken) return
    // Best-effort — révoquer côté WHOOP est une politesse, pas une
    // condition : le document Firestore local est supprimé même si
    // l'appel échoue (jeton déjà expiré/révoqué côté WHOOP, par exemple).
    await fetch('/api/whoop/deauthorize', {
      method: 'POST',
      headers: { 'x-whoop-access-token': settings.accessToken },
    }).catch(() => {})
    const ref = doc(db, `users/${user.uid}/settings/whoop`)
    await deleteDoc(ref).catch(() => {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'delete' }))
    })
  }, [user, db, settings])

  return { settings, isLoading, isConnected, getValidAccessToken, disconnect }
}

/**
 * Lecture directe HRV/FC repos/sommeil — une fois par session (même
 * discipline que `hasAutoSyncedRef` dans use-intervals.tsx : la raison
 * d'être de ce chantier est de sortir de la double latence WHOOP→
 * Intervals.icu→cette app, pas d'ajouter un troisième polling permanent).
 * `null` tant que non connecté/pas encore chargé — `use-lifestyle-data.ts`
 * dégrade alors proprement sur le seul relais Intervals.icu, comme avant
 * ce chantier.
 */
export function useWhoopWellness() {
  const { isConnected, isLoading: isLoadingSettings, getValidAccessToken } = useWhoop()
  const [data, setData] = useState<ParsedWhoopWellness | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hasFetchedRef = useRef(false)

  useEffect(() => {
    if (isLoadingSettings || hasFetchedRef.current) return
    if (!isConnected) return
    hasFetchedRef.current = true
    setIsLoading(true)
    void (async () => {
      try {
        const token = await getValidAccessToken()
        if (!token) {
          setError('Jeton WHOOP invalide ou révoqué.')
          return
        }
        const res = await fetch('/api/whoop/wellness', { headers: { 'x-whoop-access-token': token } })
        if (!res.ok) {
          const body = await res.json().catch(() => null) as { error?: string } | null
          setError(body?.error ?? `Erreur WHOOP ${res.status}`)
          return
        }
        const body = await res.json() as ParsedWhoopWellness
        setData(body)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Erreur WHOOP inconnue.')
      } finally {
        setIsLoading(false)
      }
    })()
  }, [isLoadingSettings, isConnected, getValidAccessToken])

  return { data, isLoading: isLoadingSettings || isLoading, error, isConfigured: isConnected }
}
