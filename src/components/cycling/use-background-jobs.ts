"use client"

// ── Lecture temps réel des générations IA en arrière-plan — voir
// background-job-types.ts pour le raisonnement complet. Seul le WIDGET
// d'affichage (BackgroundJobsIndicator, mounté une fois dans
// AppNavigation) et les boutons de déclenchement (pour dériver leur
// `disabled` depuis un job réellement en cours plutôt qu'un simple état
// local qui se réinitialise en revenant sur l'écran) consomment ce hook —
// les 5 hooks de génération eux-mêmes n'ÉCRIVENT que via background-
// jobs.ts, sans souscrire à ce listener en plus.

import { useCallback } from 'react'
import { collection, deleteDoc, doc } from 'firebase/firestore'
import { useUser, useFirestore, useCollection, useMemoFirebase } from '@/firebase'
import type { BackgroundJob, BackgroundJobType } from './background-job-types'

export function useBackgroundJobs() {
  const { user } = useUser()
  const db = useFirestore()

  const jobsQuery = useMemoFirebase(() => {
    if (!user || !db) return null
    return collection(db, `users/${user.uid}/backgroundJobs`)
  }, [db, user])
  const { data, isLoading } = useCollection<BackgroundJob & { id: string }>(jobsQuery)

  const jobs = data ?? []
  const runningJobs = jobs.filter((j) => j.status === 'running')

  /** Un job précis d'un type donné est-il déjà en cours ? Pour dériver le `disabled` d'un bouton sans dépendre d'un état local qui se perd en changeant d'écran. */
  const isTypeRunning = useCallback((type: BackgroundJobType) => runningJobs.some((j) => j.type === type), [runningJobs])

  /** Ferme un job affiché (échec déjà vu, ou "en cours" périmé) — jamais appelé pour un job réellement en cours. */
  const dismissJob = useCallback(async (jobId: string) => {
    if (!user || !db) return
    try {
      await deleteDoc(doc(db, `users/${user.uid}/backgroundJobs/${jobId}`))
    } catch {
      // Fermer un simple indicateur n'a pas besoin du pattern errorEmitter —
      // rien de grave ne se passe si ce document traîne un peu plus longtemps.
    }
  }, [user, db])

  return { jobs, runningJobs, isLoading, isTypeRunning, dismissJob }
}
