"use client"

import React, { useState } from 'react'
import { doc, deleteDoc, updateDoc, setDoc, arrayUnion, arrayRemove, serverTimestamp } from 'firebase/firestore'
import { useUser, useFirestore } from '@/firebase'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import { useToast } from '@/hooks/use-toast'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { Trash2, Pencil, CheckCircle2, Loader2, BrainCircuit, Link as LinkIcon, Mountain, Ruler, Sparkles, Route, ShieldAlert, Dumbbell, Target, AlertTriangle } from 'lucide-react'
import { format } from 'date-fns'
import { fr } from 'date-fns/locale'
import { useCoachMemory } from './use-coach-memory'
import { useKJBudget } from './use-kj-budget'
import { useResearchGoalLink } from './use-research-goal-link'
import { AddInjuryDialog } from './add-injury-dialog'
import { AddCoachGoalDialog } from './add-coach-goal-dialog'
import { EditCoachGoalDialog } from './edit-coach-goal-dialog'
import {
  INJURY_STATUS_LABELS, GOAL_PRIORITY_LABELS, GOAL_KIND_LABELS, QUALITY_FOCUS_LABELS,
  countActiveInjuries, resolvedGoalKind, isQualityGoal, sortGoalsForDisplay,
  type CoachLifestyle, type CoachGoal,
} from './coach-memory-types'
import type { GovernorStatus } from './load-types'
import { EmptyState } from '@/components/ui/empty-state'
import { useAthlete } from '@/hooks/use-intervals'

const GOVERNOR_BADGE: Record<GovernorStatus, { emoji: string; label: string }> = {
  vert: { emoji: '🟢', label: 'Favorable' },
  orange: { emoji: '🟠', label: 'Stable' },
  rouge: { emoji: '🔴', label: 'Dégradé' },
  insufficient_data: { emoji: '⚪', label: 'Données insuffisantes' },
}

export function CoachMemoryTab({ governorStatus }: { governorStatus: GovernorStatus }) {
  const memory = useCoachMemory()
  const athlete = useAthlete()
  const budget = useKJBudget(governorStatus, athlete.data?.weight)
  const activeInjuries = countActiveInjuries(memory.injuries)
  const gov = GOVERNOR_BADGE[governorStatus]

  return (
    <div className="space-y-6">
      {/* Summary badge — proves the coach context is actually loaded before the user asks anything */}
      <Card className="bg-primary/5 border-primary/20">
        <CardContent className="p-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <div className="flex items-center gap-2 font-medium">
            <BrainCircuit className="w-4 h-4 text-primary" /> Contexte coach
          </div>
          <span>Budget kJ/kg {budget.realized.toFixed(1)}/{budget.target ? budget.target.toFixed(1) : '—'}</span>
          <span>Charge interne {gov.emoji} {gov.label}</span>
          <span>{activeInjuries} blessure{activeInjuries > 1 ? 's' : ''} active{activeInjuries > 1 ? 's' : ''}</span>
          <span>{memory.goals.length} objectif{memory.goals.length > 1 ? 's' : ''}</span>
        </CardContent>
      </Card>

      <Tabs defaultValue="injuries" className="space-y-4">
        <TabsList className="bg-card/50 border border-border p-1 h-auto flex-wrap">
          <TabsTrigger value="injuries" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground px-4 py-2">Blessures</TabsTrigger>
          <TabsTrigger value="lifestyle" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground px-4 py-2">Style de vie</TabsTrigger>
          <TabsTrigger value="goals" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground px-4 py-2">Objectifs</TabsTrigger>
          <TabsTrigger value="facts" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground px-4 py-2">Faits retenus</TabsTrigger>
        </TabsList>

        <TabsContent value="injuries"><InjuriesPanel /></TabsContent>
        <TabsContent value="lifestyle"><LifestylePanel lifestyle={memory.lifestyle} isLoading={memory.isLoading} /></TabsContent>
        <TabsContent value="goals"><GoalsPanel /></TabsContent>
        <TabsContent value="facts"><FactsPanel facts={memory.rememberedFacts} isLoading={memory.isLoading} /></TabsContent>
      </Tabs>
    </div>
  )
}

// ── Blessures ────────────────────────────────────────────────────────────

function InjuriesPanel() {
  const { user } = useUser()
  const db = useFirestore()
  const memory = useCoachMemory()

  const toggleStatus = async (id: string, current: string) => {
    if (!user || !db) return
    const ref = doc(db, `users/${user.uid}/coachInjuries/${id}`)
    const nextStatus = current === 'active' ? 'resolved' : 'active'
    try {
      await updateDoc(ref, { status: nextStatus })
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { status: nextStatus } }))
    }
  }

  const remove = async (id: string) => {
    if (!user || !db) return
    const ref = doc(db, `users/${user.uid}/coachInjuries/${id}`)
    try {
      await deleteDoc(ref)
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'delete' }))
    }
  }

  return (
    <Card className="bg-card/40 border-border">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">Blessures</CardTitle>
        <AddInjuryDialog />
      </CardHeader>
      <CardContent className="space-y-3">
        {memory.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : memory.injuries.length === 0 ? (
          <EmptyState size="compact" title="Aucune blessure enregistrée." className="py-4" />
        ) : (
          memory.injuries.map((i) => (
            <div key={i.id} className="p-4 rounded-lg border border-border bg-background/40 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{i.bodyRegion}</span>
                  <Badge variant={i.status === 'active' ? 'destructive' : 'secondary'} className="text-xs">
                    {INJURY_STATUS_LABELS[i.status]} · sévérité {i.severity}/5
                  </Badge>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => toggleStatus(i.id, i.status)} title="Basculer le statut">
                    <CheckCircle2 className="w-4 h-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => remove(i.id)}>
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">Depuis le {i.startDate}</p>
              {i.description && <p className="text-sm">{i.description}</p>}
              {i.physioInstructions && <p className="text-xs text-primary">Kiné : {i.physioInstructions}</p>}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  )
}

// ── Style de vie ─────────────────────────────────────────────────────────

function LifestylePanel({ lifestyle, isLoading }: { lifestyle: CoachLifestyle | null; isLoading: boolean }) {
  const { toast } = useToast()
  const { user } = useUser()
  const db = useFirestore()
  const [isSaving, setIsSaving] = useState(false)

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!user || !db) return
    const fd = new FormData(e.currentTarget)
    const data = {
      stress: fd.get('stress')?.toString().trim() || '',
      sleepHabits: fd.get('sleepHabits')?.toString().trim() || '',
      workConstraints: fd.get('workConstraints')?.toString().trim() || '',
      notes: fd.get('notes')?.toString().trim() || '',
      updatedAt: serverTimestamp(),
    }
    const ref = doc(db, `users/${user.uid}/coachMemory/lifestyle`)
    setIsSaving(true)
    try {
      await setDoc(ref, data, { merge: true })
      toast({ title: 'Style de vie mis à jour' })
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: data }))
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) return <Skeleton className="h-48 w-full" />

  return (
    <Card className="bg-card/40 border-border">
      <CardHeader><CardTitle className="text-base">Style de vie</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm text-muted-foreground">Stress</label>
            <Textarea name="stress" defaultValue={lifestyle?.stress} placeholder="Niveau de stress habituel, sources principales…" rows={2} />
          </div>
          <div className="space-y-2">
            <label className="text-sm text-muted-foreground">Sommeil habituel</label>
            <Textarea name="sleepHabits" defaultValue={lifestyle?.sleepHabits} placeholder="Heures de coucher/lever, qualité générale…" rows={2} />
          </div>
          <div className="space-y-2">
            <label className="text-sm text-muted-foreground">Contraintes professionnelles</label>
            <Textarea name="workConstraints" defaultValue={lifestyle?.workConstraints} placeholder="Horaires, déplacements, périodes chargées…" rows={2} />
          </div>
          <div className="space-y-2">
            <label className="text-sm text-muted-foreground">Notes libres</label>
            <Textarea name="notes" defaultValue={lifestyle?.notes} placeholder="Tout autre élément utile au coach…" rows={2} />
          </div>
          <Button type="submit" disabled={isSaving} size="sm">
            {isSaving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Enregistrer
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

// ── Objectifs ────────────────────────────────────────────────────────────

/** Date(s)/qualité affichée sous le nom de l'objectif — selon son kind, voir coach-memory-types.ts. */
function formatGoalDates(g: CoachGoal): string {
  const kind = resolvedGoalKind(g)
  const fmt = (d: string) => format(new Date(`${d}T00:00:00`), 'dd MMM yyyy', { locale: fr })
  if (kind === 'quality') return QUALITY_FOCUS_LABELS[g.qualityFocus ?? 'vo2max']
  if (kind === 'camp' && g.eventDate && g.endDate) return `${fmt(g.eventDate)} → ${fmt(g.endDate)}`
  return g.eventDate ? fmt(g.eventDate) : ''
}

function GoalsPanel() {
  const { user } = useUser()
  const db = useFirestore()
  const memory = useCoachMemory()
  const [editingGoal, setEditingGoal] = useState<(CoachGoal & { id: string }) | null>(null)
  const { research, researchingId } = useResearchGoalLink()

  const remove = async (id: string) => {
    if (!user || !db) return
    const ref = doc(db, `users/${user.uid}/coachGoals/${id}`)
    try {
      await deleteDoc(ref)
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'delete' }))
    }
  }

  return (
    <Card className="bg-card/40 border-border">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">Objectifs</CardTitle>
        <AddCoachGoalDialog />
      </CardHeader>
      <CardContent className="space-y-3">
        {memory.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : memory.goals.length === 0 ? (
          <EmptyState size="compact" title="Aucun objectif enregistré." className="py-4" />
        ) : (
          sortGoalsForDisplay(memory.goals).map((g) => (
            <div key={g.id} className="p-4 rounded-lg border border-border bg-background/40 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium">{g.eventName}</span>
                  <Badge variant="outline" className="text-xs">{GOAL_KIND_LABELS[resolvedGoalKind(g)]}</Badge>
                  {!isQualityGoal(g) && <Badge variant="secondary" className="text-xs">{GOAL_PRIORITY_LABELS[g.priority] ?? g.priority}</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">{formatGoalDates(g)}</p>
                {(g.distanceKm != null || g.elevationM != null) && (
                  <p className="text-xs text-muted-foreground flex items-center gap-3 mt-0.5">
                    {g.distanceKm != null && <span className="flex items-center gap-1"><Ruler className="w-3 h-3" />{g.distanceKm} km</span>}
                    {g.elevationM != null && <span className="flex items-center gap-1"><Mountain className="w-3 h-3" />{g.elevationM} m D+</span>}
                  </p>
                )}
                {g.targetOutcome && <p className="text-sm mt-1">{g.targetOutcome}</p>}
                {g.externalUrl && (
                  <div className="flex items-center gap-3 mt-1 flex-wrap">
                    <a href={g.externalUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-primary flex items-center gap-1 hover:underline">
                      <LinkIcon className="w-3 h-3" /> Voir le site
                    </a>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs text-primary"
                      disabled={researchingId === g.id}
                      onClick={() => research(g)}
                    >
                      {researchingId === g.id ? (
                        <><Loader2 className="w-3 h-3 mr-1 animate-spin" /> Analyse en cours…</>
                      ) : (
                        <><Sparkles className="w-3 h-3 mr-1" /> {g.researchSummary ? 'Ré-analyser le lien' : 'Analyser le lien'}</>
                      )}
                    </Button>
                  </div>
                )}
                {g.researchSummary && (
                  // "Vision de coach" — retour utilisateur : "difficultés, profil, charge de
                  // travail, objectif final, points d'attention... une analyse complète" (voir
                  // research-goal-link-flow.ts). Chaque section est masquée si absente — un
                  // objectif analysé avant ce chantier n'a que researchSummary/researchedAt.
                  <div className="mt-2 p-3 rounded-md bg-primary/5 border border-primary/20 text-xs space-y-2.5">
                    <p className="flex items-center gap-1 text-primary font-medium">
                      <Sparkles className="w-3 h-3" /> Vision du coach IA{g.researchedAt ? ` · ${format(new Date(`${g.researchedAt}T00:00:00`), 'dd MMM yyyy', { locale: fr })}` : ''}
                    </p>
                    <p className="text-muted-foreground">{g.researchSummary}</p>
                    {g.researchProfile && (
                      <div className="space-y-0.5">
                        <p className="font-medium flex items-center gap-1"><Route className="w-3 h-3" /> Profil du parcours</p>
                        <p className="text-muted-foreground">{g.researchProfile}</p>
                      </div>
                    )}
                    {g.researchDifficulty && (
                      <div className="space-y-0.5">
                        <p className="font-medium flex items-center gap-1"><ShieldAlert className="w-3 h-3" /> Difficultés</p>
                        <p className="text-muted-foreground">{g.researchDifficulty}</p>
                      </div>
                    )}
                    {g.researchTrainingDemands && (
                      <div className="space-y-0.5">
                        <p className="font-medium flex items-center gap-1"><Dumbbell className="w-3 h-3" /> Charge de travail demandée</p>
                        <p className="text-muted-foreground">{g.researchTrainingDemands}</p>
                      </div>
                    )}
                    {g.researchFinishDefinition && (
                      <div className="space-y-0.5">
                        <p className="font-medium flex items-center gap-1"><Target className="w-3 h-3" /> Réussir cet objectif</p>
                        <p className="text-muted-foreground">{g.researchFinishDefinition}</p>
                      </div>
                    )}
                    {g.researchAttentionPoints && g.researchAttentionPoints.length > 0 && (
                      <div className="space-y-0.5">
                        <p className="font-medium flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Points d&apos;attention</p>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {g.researchAttentionPoints.map((point, i) => (
                            <li key={i} className="text-muted-foreground">{point}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditingGoal(g)}>
                  <Pencil className="w-4 h-4" />
                </Button>
                <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => remove(g.id)}>
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </div>
          ))
        )}
      </CardContent>
      {editingGoal && (
        <EditCoachGoalDialog goal={editingGoal} open={!!editingGoal} onOpenChange={(open) => !open && setEditingGoal(null)} />
      )}
    </Card>
  )
}

// ── Faits retenus ────────────────────────────────────────────────────────

function FactsPanel({ facts, isLoading }: { facts: string[]; isLoading: boolean }) {
  const { toast } = useToast()
  const { user } = useUser()
  const db = useFirestore()
  const [isSaving, setIsSaving] = useState(false)
  const [draft, setDraft] = useState('')

  const add = async () => {
    const text = draft.trim()
    if (!text || !user || !db) return
    const ref = doc(db, `users/${user.uid}/coachMemory/facts`)
    setIsSaving(true)
    try {
      await setDoc(ref, { items: arrayUnion(text), updatedAt: serverTimestamp() }, { merge: true })
      setDraft('')
      toast({ title: 'Retenu' })
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { items: text } }))
    } finally {
      setIsSaving(false)
    }
  }

  const remove = async (fact: string) => {
    if (!user || !db) return
    const ref = doc(db, `users/${user.uid}/coachMemory/facts`)
    try {
      await updateDoc(ref, { items: arrayRemove(fact) })
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update' }))
    }
  }

  return (
    <Card className="bg-card/40 border-border">
      <CardHeader><CardTitle className="text-base">Faits retenus</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Dis-moi ce que je dois retenir…"
            rows={1}
            className="min-h-0"
          />
          <Button onClick={add} disabled={isSaving || !draft.trim()} size="sm" className="shrink-0">
            {isSaving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Retenir
          </Button>
        </div>
        {isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : facts.length === 0 ? (
          <p className="text-sm text-muted-foreground py-2 text-center">Rien de retenu pour l&apos;instant.</p>
        ) : (
          <ul className="space-y-2">
            {facts.map((f, i) => (
              <li key={i} className="flex items-center justify-between gap-2 p-3 rounded-lg border border-border bg-background/40 text-sm">
                <span>{f}</span>
                <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive shrink-0" onClick={() => remove(f)}>
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
