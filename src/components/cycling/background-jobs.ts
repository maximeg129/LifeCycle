"use client"

// ── Écriture Firestore pour le suivi des générations IA en arrière-plan —
// voir background-job-types.ts pour le raisonnement complet. Fonctions
// plates (pas un hook) : chaque hook de génération (use-create-training-
// plan.ts, use-generate-week-sessions.ts, use-recalibrate-plan.ts,
// use-daily-workout.ts, use-ride-analysis.ts) les appelle directement
// autour de son propre appel IA, sans souscrire à un listener Firestore
// supplémentaire pour ça (la LECTURE, elle, reste un seul hook partagé —
// voir use-background-jobs.ts — mounté une fois au niveau de l'app).
//
// Best-effort par construction, même discipline que notifyPlanReady/
// notifyAnalysisReady : le suivi lui-même ne doit JAMAIS faire échouer la
// vraie génération qu'il observe. Si createBackgroundJob échoue (règles
// Firestore, hors-ligne...), la génération continue sans job à compléter —
// completeBackgroundJob/failBackgroundJob sont alors des no-op (jobId null).

import { collection, deleteDoc, doc, setDoc, updateDoc, type Firestore } from 'firebase/firestore'
import type { BackgroundJobType } from './background-job-types'

export async function createBackgroundJob(
  db: Firestore,
  uid: string,
  type: BackgroundJobType,
  label: string,
  resultHref?: string
): Promise<string | null> {
  try {
    const ref = doc(collection(db, `users/${uid}/backgroundJobs`))
    const data: Record<string, unknown> = {
      userId: uid,
      type,
      label,
      status: 'running',
      startedAt: new Date().toISOString(),
    }
    if (resultHref) data.resultHref = resultHref
    await setDoc(ref, data)
    return ref.id
  } catch {
    return null
  }
}

/** Succès : le résultat vit déjà dans son propre document (plan/proposition/analyse) — le job n'a plus de raison d'exister. */
export async function completeBackgroundJob(db: Firestore, uid: string, jobId: string | null): Promise<void> {
  if (!jobId) return
  try {
    await deleteDoc(doc(db, `users/${uid}/backgroundJobs/${jobId}`))
  } catch {
    // Best-effort — voir l'en-tête du fichier.
  }
}

/** Échec : laisse une trace visible (status: 'error') plutôt que de disparaître silencieusement si l'athlète n'était pas là pour voir le toast. */
export async function failBackgroundJob(db: Firestore, uid: string, jobId: string | null, error: string): Promise<void> {
  if (!jobId) return
  try {
    await updateDoc(doc(db, `users/${uid}/backgroundJobs/${jobId}`), { status: 'error', error })
  } catch {
    // Best-effort — voir l'en-tête du fichier.
  }
}
