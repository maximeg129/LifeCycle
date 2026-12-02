"use client"

// Champs de formulaire partagés par AddCoachGoalDialog et EditCoachGoalDialog
// — même raison que recipe-form-fields.tsx : un seul jeu de champs/une
// seule validation, jamais deux formulaires qui pourraient diverger.
// Chantier "Gestion du plan — objectifs multi-saison", Phase A.

import React from 'react'
import { deleteField } from 'firebase/firestore'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { GOAL_KIND_LABELS, GOAL_PRIORITY_LABELS, QUALITY_FOCUS_LABELS, type GoalKind, type QualityFocus, type CoachGoal } from './coach-memory-types'

interface Props {
  idPrefix: string
  kind: GoalKind
  onKindChange: (kind: GoalKind) => void
  qualityFocus: QualityFocus
  onQualityFocusChange: (focus: QualityFocus) => void
  priority: string
  onPriorityChange: (priority: string) => void
  defaultValues?: Partial<CoachGoal>
}

/** Nom du champ "quand" selon le type d'objectif — un camp a un libellé "Début"/"Fin" plutôt qu'une "Date" unique. */
function dateFieldLabel(kind: GoalKind): string {
  return kind === 'camp' ? 'Début *' : 'Date *'
}

export function CoachGoalFormFields({ idPrefix, kind, onKindChange, qualityFocus, onQualityFocusChange, priority, onPriorityChange, defaultValues }: Props) {
  const isDatedKind = kind !== 'quality'
  const isCamp = kind === 'camp'

  return (
    <>
      <div className="space-y-2">
        <Label>Type d&apos;objectif</Label>
        <Select value={kind} onValueChange={(v) => onKindChange(v as GoalKind)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {Object.entries(GOAL_KIND_LABELS).map(([k, label]) => (
              <SelectItem key={k} value={k}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-event-name`}>
          {kind === 'quality' ? 'Nom du focus *' : "Nom de l'événement *"}
        </Label>
        <Input
          id={`${idPrefix}-event-name`}
          name="eventName"
          placeholder={kind === 'quality' ? 'ex: Devenir meilleur grimpeur' : 'ex: La Marmotte'}
          defaultValue={defaultValues?.eventName}
          required
        />
      </div>

      {kind === 'quality' ? (
        <div className="space-y-2">
          <Label>Qualité visée</Label>
          <Select value={qualityFocus} onValueChange={(v) => onQualityFocusChange(v as QualityFocus)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(QUALITY_FOCUS_LABELS).map(([k, label]) => (
                <SelectItem key={k} value={k}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-event-date`}>{dateFieldLabel(kind)}</Label>
            <Input id={`${idPrefix}-event-date`} name="eventDate" type="date" defaultValue={defaultValues?.eventDate} required />
          </div>
          {isCamp ? (
            <div className="space-y-2">
              <Label htmlFor={`${idPrefix}-end-date`}>Fin *</Label>
              <Input id={`${idPrefix}-end-date`} name="endDate" type="date" defaultValue={defaultValues?.endDate} required />
            </div>
          ) : (
            <div className="space-y-2">
              <Label>Priorité</Label>
              <Select value={priority} onValueChange={onPriorityChange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(GOAL_PRIORITY_LABELS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      )}

      {isDatedKind && (
        <>
          {isCamp && (
            <div className="space-y-2">
              <Label>Priorité</Label>
              <Select value={priority} onValueChange={onPriorityChange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(GOAL_PRIORITY_LABELS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor={`${idPrefix}-distance`}>Distance (km)</Label>
              <Input id={`${idPrefix}-distance`} name="distanceKm" type="number" min={0} step={0.1} placeholder="optionnel" defaultValue={defaultValues?.distanceKm} />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${idPrefix}-elevation`}>Dénivelé (m)</Label>
              <Input id={`${idPrefix}-elevation`} name="elevationM" type="number" min={0} placeholder="optionnel" defaultValue={defaultValues?.elevationM} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${idPrefix}-url`}>Lien du site (optionnel)</Label>
            <Input id={`${idPrefix}-url`} name="externalUrl" type="url" placeholder="https://..." defaultValue={defaultValues?.externalUrl} />
          </div>
        </>
      )}

      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-target-outcome`}>Résultat visé</Label>
        <Textarea
          id={`${idPrefix}-target-outcome`}
          name="targetOutcome"
          placeholder={kind === 'quality' ? 'ex: Tenir un seuil plus élevé en côte' : 'ex: Finir sous les 8h, top 10 catégorie…'}
          rows={2}
          defaultValue={defaultValues?.targetOutcome}
        />
      </div>
    </>
  )
}

/** Construit le patch Firestore depuis la FormData + les champs contrôlés — jamais de clé `undefined` (Firestore la refuse), les champs qui ne s'appliquent plus au kind choisi sont omis. */
export function buildGoalFormData(fd: FormData, kind: GoalKind, qualityFocus: QualityFocus, priority: string): Record<string, unknown> | null {
  const eventName = fd.get('eventName')?.toString().trim()
  if (!eventName) return null

  const num = (key: string) => {
    const v = fd.get(key)?.toString()
    return v ? Number(v) : undefined
  }

  const data: Record<string, unknown> = {
    kind,
    eventName,
    targetOutcome: fd.get('targetOutcome')?.toString().trim() || '',
    priority: Number(priority),
  }

  if (kind === 'quality') {
    data.qualityFocus = qualityFocus
  } else {
    const eventDate = fd.get('eventDate')?.toString()
    if (!eventDate) return null
    data.eventDate = eventDate
    if (kind === 'camp') {
      const endDate = fd.get('endDate')?.toString()
      if (!endDate) return null
      data.endDate = endDate
    }
    const distanceKm = num('distanceKm')
    if (distanceKm !== undefined) data.distanceKm = distanceKm
    const elevationM = num('elevationM')
    if (elevationM !== undefined) data.elevationM = elevationM
    const externalUrl = fd.get('externalUrl')?.toString().trim()
    if (externalUrl) data.externalUrl = externalUrl
  }

  return data
}

/** Tous les champs optionnels qu'un objectif peut porter, selon son kind — pour savoir lesquels effacer quand une édition change de kind (ex. camp → quality doit effacer endDate/distanceKm/elevationM/externalUrl, pas les laisser orphelins). */
const OPTIONAL_GOAL_FIELDS = ['eventDate', 'endDate', 'distanceKm', 'elevationM', 'externalUrl', 'qualityFocus'] as const

/**
 * Patch d'édition — même construction que buildGoalFormData, mais tout
 * champ optionnel qui ne s'applique plus au kind choisi est explicitement
 * effacé via deleteField() plutôt que laissé tel quel sur le document
 * (sinon éditer un camp en objectif de qualité laisserait endDate/
 * distanceKm orphelins, incohérents avec le nouveau kind).
 */
export function buildGoalUpdatePatch(fd: FormData, kind: GoalKind, qualityFocus: QualityFocus, priority: string): Record<string, any> | null {
  const base = buildGoalFormData(fd, kind, qualityFocus, priority)
  if (!base) return null
  // `any` plutôt que `unknown` ici délibérément : ce patch mélange des
  // valeurs réelles et des sentinelles deleteField() — Firestore's
  // UpdateData<T> type n'accepte `unknown` nulle part dans son mapping,
  // contrairement à setDoc/WithFieldValue (voir buildGoalFormData), donc
  // `any` est le seul moyen honnête de typer ce patch dynamique.
  const patch: Record<string, any> = { ...base }
  for (const field of OPTIONAL_GOAL_FIELDS) {
    if (!(field in base)) patch[field] = deleteField()
  }
  // Un résumé de recherche (Phase B) — et toute la "vision de coach" qui
  // l'accompagne (profil/difficulté/charge de travail/objectif final/
  // points d'attention, voir research-goal-link-flow.ts) — est toujours
  // liée à un externalUrl. Si le lien disparaît (ex. passage à un objectif
  // de qualité), tout ça devient orphelin et disparaît avec lui plutôt que
  // de rester affiché pour un lien qui n'existe plus.
  if (!('externalUrl' in base)) {
    patch.researchSummary = deleteField()
    patch.researchedAt = deleteField()
    patch.researchProfile = deleteField()
    patch.researchDifficulty = deleteField()
    patch.researchTrainingDemands = deleteField()
    patch.researchFinishDefinition = deleteField()
    patch.researchAttentionPoints = deleteField()
  }
  return patch
}
