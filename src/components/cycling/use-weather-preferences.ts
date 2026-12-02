"use client"

// Seuil personnel de vent au-delà duquel une sortie passe en home trainer —
// intégration du texte d'un ami décrivant un coach concurrent (CLAUDE.md,
// "Audit du texte d'un ami...") : "a ride moves indoors when rain or wind
// passes your own limit." Avant ce chantier, SEVERE_WIND_THRESHOLD_KMH
// (ai/weather.ts) était une constante plate unique pour tous les athlètes —
// ce doc le rend réglable, SEVERE_WIND_THRESHOLD_KMH restant le défaut tant
// que l'athlète n'a jamais touché ce réglage.
//
// Même patron "un doc singleton par préoccupation" que settings/biometrics,
// settings/powerCurve ou settings/trainingPreferences — aucune règle
// Firestore dédiée nécessaire, firestore.rules couvre déjà tout
// users/{uid}/settings/{id}.

import { doc, setDoc, serverTimestamp } from 'firebase/firestore'
import { useUser, useFirestore, useDoc, useMemoFirebase } from '@/firebase'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'

export interface WeatherPreferencesDoc {
  /** km/h — absent tant que l'athlète n'a jamais réglé ce champ, auquel cas SEVERE_WIND_THRESHOLD_KMH (ai/weather.ts) reste le défaut appliqué côté flow. */
  windLimitKmh?: number
  /**
   * Lieu habituel (ville/adresse) — signal nécessaire à l'ajustement
   * quotidien de la fenêtre glissante (rolling-window-adjustment-flow.ts) :
   * aucun lieu persisté n'existait nulle part dans l'app avant ce champ
   * (seulement un lieu ad hoc par sortie dans "Aujourd'hui", voir
   * `ride.location`) — sans lui, ce mécanisme n'a aucune météo réelle à
   * citer et saute silencieusement ce signal plutôt que d'en inventer un.
   * Absent = l'athlète n'a jamais renseigné ce réglage, jamais un lieu
   * deviné.
   */
  homeLocation?: string
  updatedAt?: unknown
}

export function useWeatherPreferences() {
  const { user } = useUser()
  const db = useFirestore()

  const ref = useMemoFirebase(() => {
    if (!user || !db) return null
    return doc(db, `users/${user.uid}/settings/weatherPreferences`)
  }, [db, user])
  const { data, isLoading } = useDoc<WeatherPreferencesDoc>(ref)

  const setPreferences = async (patch: Partial<Omit<WeatherPreferencesDoc, 'updatedAt'>>) => {
    if (!ref) return
    const payload = { ...patch, updatedAt: serverTimestamp() }
    try {
      await setDoc(ref, payload, { merge: true })
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: payload }))
    }
  }

  return { data: data ?? null, isLoading, setPreferences }
}
