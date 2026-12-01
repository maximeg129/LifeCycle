"use client"

// Retour utilisateur : "l'utilisateur doit pouvoir modifier le plan a tout
// moment" — jusqu'ici un objectif ne pouvait être que créé ou supprimé,
// jamais corrigé (pas de distance/dénivelé/lien à l'ajout avant ce
// chantier, donc rien à éditer). Chantier "Gestion du plan — objectifs
// multi-saison", Phase A.

import React, { useState } from 'react'
import { CrudDialogShell } from '@/components/ui/crud-dialog-shell'
import { useToast } from '@/hooks/use-toast'
import { useUser, useFirestore } from '@/firebase'
import { doc, updateDoc } from 'firebase/firestore'
import { useCrudSubmit } from '@/hooks/use-crud-submit'
import type { CoachGoal, GoalKind, QualityFocus } from './coach-memory-types'
import { resolvedGoalKind } from './coach-memory-types'
import { CoachGoalFormFields, buildGoalUpdatePatch } from './coach-goal-form-fields'

interface Props {
  goal: CoachGoal & { id: string }
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function EditCoachGoalDialog({ goal, open, onOpenChange }: Props) {
  const { toast } = useToast()
  const { user } = useUser()
  const db = useFirestore()
  const { isSaving, submit } = useCrudSubmit()
  const [kind, setKind] = useState<GoalKind>(resolvedGoalKind(goal))
  const [qualityFocus, setQualityFocus] = useState<QualityFocus>(goal.qualityFocus ?? 'vo2max')
  const [priority, setPriority] = useState(String(goal.priority))

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!user || !db) return

    const fd = new FormData(e.currentTarget)
    const patch = buildGoalUpdatePatch(fd, kind, qualityFocus, priority)
    if (!patch) {
      toast({ variant: 'destructive', title: 'Champs requis manquants' })
      return
    }
    const ref = doc(db, `users/${user.uid}/coachGoals/${goal.id}`)

    const ok = await submit(
      () => updateDoc(ref, patch),
      { path: ref.path, operation: 'update', requestResourceData: patch }
    )
    if (ok) {
      onOpenChange(false)
      toast({ title: 'Objectif mis à jour', description: patch.eventName as string | undefined })
    }
  }

  return (
    <CrudDialogShell
      title="Modifier l'objectif"
      description="Les changements s'appliquent immédiatement à la mémoire coach — régénérez le plan ensuite pour qu'il en tienne compte."
      open={open}
      onOpenChange={onOpenChange}
      isSaving={isSaving}
      submitLabel="Enregistrer"
      onSubmit={handleSubmit}
    >
      <CoachGoalFormFields
        idPrefix={`goal-edit-${goal.id}`}
        kind={kind}
        onKindChange={setKind}
        qualityFocus={qualityFocus}
        onQualityFocusChange={setQualityFocus}
        priority={priority}
        onPriorityChange={setPriority}
        defaultValues={goal}
      />
    </CrudDialogShell>
  )
}
