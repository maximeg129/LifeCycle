"use client"

// Recherche IA du lien d'un objectif — chantier "Gestion du plan —
// objectifs multi-saison", Phase B. Appelle le flow `researchGoalLink`
// (fetch réel de la page + résumé par Claude, jamais une valeur inventée)
// puis écrit le résultat sur le document de l'objectif. "Manual wins" —
// même discipline que mergeDailyWellness() : une distance/un dénivelé déjà
// saisis manuellement par l'athlète ne sont jamais écrasés par le résultat
// de la recherche.

import { useState } from 'react'
import { doc, updateDoc, deleteField } from 'firebase/firestore'
import { format } from 'date-fns'
import { useUser, useFirestore } from '@/firebase'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import { useToast } from '@/hooks/use-toast'
import { researchGoalLink } from '@/ai/flows/research-goal-link-flow'
import type { CoachGoal } from './coach-memory-types'

export function useResearchGoalLink() {
  const { user } = useUser()
  const db = useFirestore()
  const { toast } = useToast()
  const [researchingId, setResearchingId] = useState<string | null>(null)

  const research = async (goal: CoachGoal & { id: string }) => {
    if (!user || !db || !goal.externalUrl) return
    setResearchingId(goal.id)
    try {
      const result = await researchGoalLink({ url: goal.externalUrl, eventName: goal.eventName })
      if (!result.ok) {
        toast({ variant: 'destructive', title: "L'IA n'a pas pu analyser le lien", description: result.error })
        return
      }

      // `any` plutôt que `unknown` — même raison que buildGoalUpdatePatch
      // (coach-goal-form-fields.tsx) : Firestore's UpdateData<T> n'accepte
      // `unknown` nulle part dans son mapping, contrairement à setDoc.
      const patch: Record<string, any> = {
        researchSummary: result.data.summary,
        researchedAt: format(new Date(), 'yyyy-MM-dd'),
        // "Vision de coach" — retour utilisateur : "difficultés, profil,
        // charge de travail, objectif final, points d'attention... une
        // analyse complète" (voir research-goal-link-flow.ts). Jamais de
        // "manual wins" ici, contrairement à distanceKm/elevationM
        // ci-dessous — ces champs n'ont pas d'équivalent de saisie
        // manuelle, une ré-analyse les remplace donc toujours entièrement.
        researchProfile: result.data.profile ?? deleteField(),
        researchDifficulty: result.data.difficulty ?? deleteField(),
        researchTrainingDemands: result.data.trainingDemands,
        researchFinishDefinition: result.data.finishDefinition ?? deleteField(),
        researchAttentionPoints: result.data.attentionPoints.length > 0 ? result.data.attentionPoints : deleteField(),
      }
      // Manual wins — une valeur déjà saisie par l'athlète n'est jamais écrasée.
      if (goal.distanceKm == null && result.data.distanceKm != null) patch.distanceKm = result.data.distanceKm
      if (goal.elevationM == null && result.data.elevationM != null) patch.elevationM = result.data.elevationM

      const ref = doc(db, `users/${user.uid}/coachGoals/${goal.id}`)
      try {
        await updateDoc(ref, patch)
        toast({ title: 'Analyse du lien terminée' })
      } catch {
        errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: patch }))
      }
    } finally {
      setResearchingId(null)
    }
  }

  return { research, researchingId }
}
