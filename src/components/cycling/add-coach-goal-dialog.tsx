"use client"

import React, { useState } from 'react'
import { Button } from '@/components/ui/button'
import { CrudDialogShell } from '@/components/ui/crud-dialog-shell'
import { Plus } from 'lucide-react'
import { useToast } from '@/hooks/use-toast'
import { useUser, useFirestore } from '@/firebase'
import { collection, doc, setDoc, serverTimestamp } from 'firebase/firestore'
import { useCrudSubmit } from '@/hooks/use-crud-submit'
import type { GoalKind, QualityFocus } from './coach-memory-types'
import { CoachGoalFormFields, buildGoalFormData } from './coach-goal-form-fields'

export function AddCoachGoalDialog() {
  const { toast } = useToast()
  const { user } = useUser()
  const db = useFirestore()
  const [open, setOpen] = useState(false)
  const { isSaving, submit } = useCrudSubmit()
  const [kind, setKind] = useState<GoalKind>('race')
  const [qualityFocus, setQualityFocus] = useState<QualityFocus>('vo2max')
  const [priority, setPriority] = useState('1')

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!user || !db) return

    const fd = new FormData(e.currentTarget)
    const goalData = buildGoalFormData(fd, kind, qualityFocus, priority)
    if (!goalData) {
      toast({ variant: 'destructive', title: 'Champs requis manquants' })
      return
    }
    const fullData = { ...goalData, userId: user.uid, createdAt: serverTimestamp() }
    const ref = doc(collection(db, `users/${user.uid}/coachGoals`))

    const ok = await submit(
      () => setDoc(ref, fullData),
      { path: ref.path, operation: 'create', requestResourceData: fullData }
    )
    if (ok) {
      setOpen(false)
      setKind('race')
      setQualityFocus('vo2max')
      setPriority('1')
      toast({ title: 'Objectif créé', description: goalData.eventName as string })
    }
  }

  return (
    <CrudDialogShell
      title="Nouvel objectif"
      description="Course, cyclosportive, camp d'entraînement ou qualité à travailler — le coach IA en tient compte pour construire le plan."
      trigger={
        <Button size="sm" className="gap-2">
          <Plus className="w-4 h-4" /> Nouvel objectif
        </Button>
      }
      open={open}
      onOpenChange={setOpen}
      isSaving={isSaving}
      submitLabel="Créer"
      onSubmit={handleSubmit}
    >
      <CoachGoalFormFields
        idPrefix="goal-add"
        kind={kind}
        onKindChange={setKind}
        qualityFocus={qualityFocus}
        onQualityFocusChange={setQualityFocus}
        priority={priority}
        onPriorityChange={setPriority}
      />
    </CrudDialogShell>
  )
}
