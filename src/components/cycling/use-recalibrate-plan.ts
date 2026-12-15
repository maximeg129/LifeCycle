"use client"

// ── Recalibration automatique du plan — extrait de use-training-plan.ts
// pour être réutilisable ailleurs, même raison que use-generate-week-
// sessions.ts (extrait pour le même besoin) : "ajuster son plan simplement
// avec les discussions de Stella" (voir CLAUDE.md, chantier "Stella ajuste
// le plan") — Stella doit pouvoir déclencher CE MÊME chemin (le bilan réel
// vs cible, le même flow IA, la même écriture Firestore) depuis la
// conversation, sans dupliquer la logique ni refetcher ce que l'appelant a
// déjà en main.
//
// Prend en paramètre les données déjà chargées par l'appelant (plan actif,
// activités réelles sur sa durée, mémoire coach, budget kJ, gouverneur,
// indices de puissance, athlète) — use-training-plan.ts les a toutes déjà
// pour son propre appel IA (génération/recalibration), donc brancher un
// second appelant (use-coach-chat.ts) n'introduit aucune lecture Firestore/
// Intervals.icu qu'il n'aurait pas déjà pour ses propres besoins.

import { useCallback, useEffect, useRef, useState } from 'react'
import { doc, updateDoc, type Firestore } from 'firebase/firestore'
import type { User } from 'firebase/auth'
import { useToast } from '@/hooks/use-toast'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import { buildCoachContext } from './coach-context'
import { trainingPlanRecalibration } from '@/ai/flows/training-plan-recalibration-flow'
import { weekNeedsRecalibration, computeActualWeeklyMinutes, diffPlanWeeks, applyRecalibration, defaultWeekRationale, stripDateTokensFromPlanText, type PlanWeek, type PlanWeekChange } from './training-plan-types'
import { notifyGenerationReady } from './notify-generation-ready'
import { createBackgroundJob, completeBackgroundJob, failBackgroundJob } from './background-jobs'
import type { useCoachMemory } from './use-coach-memory'
import type { useKJBudget } from './use-kj-budget'
import type { useGovernor } from './use-governor'
import type { useAthlete } from '@/hooks/use-intervals'
import type { useLifestyleData } from '@/components/lifestyle/use-lifestyle-data'
import { buildRecoveryContext } from './recovery-context'
import type { CriticalPowerModel } from '@/domain/cycling/metrics/criticalPower'
import type { CoachReason } from '@/ai/coach/outputContract'

export interface PlanRecalibrationEntry {
  /** yyyy-MM-dd — quand cette recalibration a tourné. */
  date: string
  /** La semaine dont la fin a déclenché cette recalibration — jamais retouchée elle-même. */
  throughWeekNumber: number
  /** Explication (champ "summary" du contrat de sortie coach) — "pourquoi le plan a changé". */
  summary: string
  /** "Une action concrète et immédiate" (champ du contrat de sortie coach) — distinct de summary, utilisé pour le texte de la bannière verdict plutôt que de dupliquer le paragraphe d'explication. */
  recommendation: string
  reasons: CoachReason[]
  /** Uniquement les semaines dont le contenu a réellement changé — vide si la recalibration a confirmé le plan existant. */
  changes: PlanWeekChange[]
  /** Verdict du contrat de sortie coach à CETTE recalibration — la lecture la plus à jour de l'état du plan. */
  verdict: 'ok' | 'warn' | 'block'
  strengths: string[]
  risks: string[]
}

/** Sous-ensemble du plan actif requis ici — n'importe quel plan chargé par l'appelant (StoredPlan de use-training-plan.ts) satisfait cette forme. */
export interface RecalibratablePlan {
  id: string
  eventName: string
  eventDate: string
  targetOutcome?: string
  weeks: PlanWeek[]
  recalibrations?: PlanRecalibrationEntry[]
}

interface RecalibratePlanDeps {
  user: User | null | undefined
  db: Firestore | null | undefined
  activePlan: RecalibratablePlan | null | undefined
  isLoadingPlan: boolean
  /** Activités réelles sur toute la durée du plan — pour le volume réellement réalisé (computeActualWeeklyMinutes). */
  planActivities: { data: { start_date_local?: string; moving_time?: number }[]; isLoading: boolean }
  todayId: string
  memory: ReturnType<typeof useCoachMemory>
  budget: ReturnType<typeof useKJBudget>
  governor: ReturnType<typeof useGovernor>
  enduranceIndex: number | null
  criticalPowerModel: CriticalPowerModel | null
  athlete: ReturnType<typeof useAthlete>
  /** Récupération récente (sommeil/HRV/FC repos+tendances/readiness) — retour utilisateur : "l'agent devrait... coacher l'athlète en cas de problème", même bloc que la génération du plan (buildRecoveryContext). */
  lifestyle: ReturnType<typeof useLifestyleData>
  /**
   * `false` désactive le déclenchement AUTOMATIQUE à l'ouverture
   * (weekNeedsRecalibration, silencieux) — use-coach-chat.ts l'utilise
   * ainsi : la recalibration n'y tourne QUE sur demande explicite de
   * l'athlète via Stella (recalibrateNow), jamais silencieusement à
   * l'ouverture du chat (contrairement à l'onglet Plan, son seul autre
   * appelant, où le déclenchement automatique reste la règle établie).
   * `true` par défaut — comportement identique à avant cette extraction.
   */
  autoTrigger?: boolean
}

export function useRecalibratePlan(deps: RecalibratePlanDeps) {
  const { user, db, activePlan, isLoadingPlan, planActivities, todayId, memory, budget, governor, enduranceIndex, criticalPowerModel, athlete, lifestyle, autoTrigger = true } = deps
  const { toast } = useToast()
  const recalibratingRef = useRef(false)
  // Reflète recalibratingRef pour l'UI (le ref seul ne déclenche pas de
  // re-render) — utile pour recalibrateNow (déclenchement explicite),
  // l'automatique reste silencieux.
  const [isRecalibrating, setIsRecalibrating] = useState(false)

  /**
   * `trackAsJob` : chantier "ça peut tourner en arrière-plan ?"
   * (background-job-types.ts) — réservé à un déclenchement EXPLICITE
   * (recalibrateNow, bouton/Stella) : l'automatique (l'effet ci-dessous)
   * reste silencieux par design (voir son propre commentaire) et ne doit
   * donc jamais faire apparaître un job dans l'indicateur global, qui
   * signalerait à tort une action que l'athlète n'a pas demandée.
   */
  const runRecalibration = useCallback(async (plan: RecalibratablePlan, throughWeekNumber: number, trackAsJob = false): Promise<boolean> => {
    if (!user || !db || recalibratingRef.current) return false
    const completedWeek = plan.weeks.find((w) => w.weekNumber === throughWeekNumber)
    const remainingWeeks = plan.weeks.filter((w) => w.weekNumber > throughWeekNumber)
    if (!completedWeek || remainingWeeks.length === 0) return false

    recalibratingRef.current = true
    setIsRecalibrating(true)
    const jobId = trackAsJob ? await createBackgroundJob(db, user.uid, 'recalibration', `Recalibration — semaine ${throughWeekNumber}`, '/plan') : null
    try {
      const actualMinutes = computeActualWeeklyMinutes(
        planActivities.data
          .filter((a) => a.start_date_local)
          .map((a) => ({ startDate: (a.start_date_local as string).slice(0, 10), durationMinutes: (a.moving_time ?? 0) / 60 })),
        completedWeek
      )

      const coachContext = buildCoachContext({
        today: todayId,
        injuries: memory.injuries,
        lifestyle: memory.lifestyle,
        goals: memory.goals,
        rememberedFacts: memory.rememberedFacts,
        kjBudget: { realized: budget.realized, target: budget.target, baseline: budget.baseline, trend: budget.trend, exceedsThresholdKJPerKg: budget.exceedsThresholdKJPerKg },
        governorStatus: governor.status,
        trainingLoad: governor.trainingLoad,
        enduranceIndex,
        criticalPower: criticalPowerModel ? { cpWatts: criticalPowerModel.cpWatts, wPrimeKJ: criticalPowerModel.wPrimeJoules / 1000 } : null,
      })

      const result = await trainingPlanRecalibration({
        today: todayId,
        eventName: plan.eventName,
        eventDate: plan.eventDate,
        targetOutcome: plan.targetOutcome,
        throughWeekNumber,
        completedWeek: {
          phase: completedWeek.phase,
          focus: completedWeek.focus,
          targetWeeklyMinutes: completedWeek.targetWeeklyMinutes,
          actualMinutes: Math.round(actualMinutes),
        },
        remainingWeeks: remainingWeeks.map((w) => ({
          weekNumber: w.weekNumber,
          phase: w.phase,
          focus: w.focus,
          targetWeeklyMinutes: w.targetWeeklyMinutes,
          // ?? undefined — voir le même commentaire dans use-generate-week-sessions.ts
          notes: w.notes ?? undefined,
        })),
        training: athlete.isConfigured && athlete.data ? {
          ctl: athlete.data.ctl,
          atl: athlete.data.atl,
          tsb: athlete.data.tsb,
          ftp: athlete.data.ftp,
          weightKg: athlete.data.weight,
        } : undefined,
        coachContext,
        // Retour utilisateur : "l'agent devrait aller chercher les données
        // de santé des dernières semaines... puis coacher l'athlète en cas
        // de problème" — même bloc que la génération du plan
        // (buildRecoveryContext, recovery-context.ts), un seul calcul.
        recovery: buildRecoveryContext(lifestyle.latest, governor.signals.hrvTrend, governor.signals.restingHR, lifestyle.readiness),
      })
      // Échec silencieux — pas de toast quand c'est l'automatique qui a
      // déclenché : ce n'est pas une action que l'athlète a demandée. Un
      // appel explicite (recalibrateNow) reste informé via son propre
      // toast, posé par l'appelant après ce return.
      if (!result.ok) {
        await failBackgroundJob(db, user.uid, jobId, result.error)
        console.error('[useRecalibratePlan] recalibration failed:', result.error)
        return false
      }
      const output = result.data
      // Même repli déterministe que generate() (use-training-plan.ts) — le
      // prompt demande déjà un "pourquoi" pour CHAQUE semaine, mais une
      // instruction de prompt seule n'est jamais une garantie.
      // Phase 0 (revue UX/engine, §1.1) : même filet de sécurité
      // déterministe que generate() (use-training-plan.ts) — une règle de
      // prompt seule (NO_DATES_IN_PLAN_NARRATIVE_GUIDANCE) n'est jamais une
      // garantie.
      const adjustedWeeks = output.adjustedWeeks.map((w) => ({
        ...w,
        focus: stripDateTokensFromPlanText(w.focus) ?? w.focus,
        notes: stripDateTokensFromPlanText(w.notes) || defaultWeekRationale(w.phase, w.targetWeeklyMinutes),
        // null → undefined — même conversion que use-generate-week-sessions.ts
        // pour ce même champ, désormais nullable côté schéma (voir le
        // commentaire sur PlanWeekContentSchema.targetStrengthMinutes).
        targetStrengthMinutes: w.targetStrengthMinutes ?? undefined,
      }))

      const changes = diffPlanWeeks(plan.weeks, adjustedWeeks)
      const updatedWeeks = applyRecalibration(plan.weeks, adjustedWeeks)
      const entry: PlanRecalibrationEntry = {
        date: todayId,
        throughWeekNumber,
        summary: stripDateTokensFromPlanText(output.summary) ?? output.summary,
        recommendation: output.recommendation,
        reasons: output.reasons,
        changes,
        verdict: output.verdict,
        strengths: output.strengths,
        risks: output.risks,
      }

      const ref = doc(db, `users/${user.uid}/trainingPlans/${plan.id}`)
      const data = {
        weeks: updatedWeeks,
        recalibrations: [...(plan.recalibrations ?? []), entry],
      }
      try {
        await updateDoc(ref, data)
      } catch {
        await failBackgroundJob(db, user.uid, jobId, 'Écriture Firestore refusée')
        errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: data }))
        return false
      }
      await completeBackgroundJob(db, user.uid, jobId)
      if (trackAsJob) void notifyGenerationReady(user, 'Plan recalibré', `Semaines ajustées suite au bilan de la semaine ${throughWeekNumber}.`, '/plan')
      return true
    } finally {
      recalibratingRef.current = false
      setIsRecalibrating(false)
    }
  }, [user, db, planActivities.data, todayId, memory.injuries, memory.lifestyle, memory.goals, memory.rememberedFacts, budget.realized, budget.target, budget.baseline, budget.trend, budget.exceedsThresholdKJPerKg, governor.status, governor.trainingLoad, governor.signals.hrvTrend, governor.signals.restingHR, enduranceIndex, criticalPowerModel, athlete.isConfigured, athlete.data, lifestyle.latest, lifestyle.readiness])

  useEffect(() => {
    if (!autoTrigger) return
    if (!activePlan || isLoadingPlan || planActivities.isLoading) return
    const dueThroughWeek = weekNeedsRecalibration(activePlan.weeks, activePlan.recalibrations?.at(-1)?.throughWeekNumber, todayId)
    if (dueThroughWeek == null) return
    runRecalibration(activePlan, dueThroughWeek)
    // activePlan/planActivities change identity on every Firestore snapshot
    // (even a no-op one) — depending on the full objects would re-fire this
    // effect constantly. recalibratingRef + the recalibrations[] write
    // itself (which moves the due week forward) are the real guards against
    // duplicate/repeated runs, not this dependency array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTrigger, activePlan?.id, activePlan?.weeks.length, todayId, isLoadingPlan, planActivities.isLoading])

  /**
   * Déclenche immédiatement la vérification de recalibration plutôt que
   * d'attendre la prochaine ouverture de l'onglet — retour utilisateur :
   * "en gardant l'option peut-être via un bouton, de réajuster le plan
   * basé sur ce qui a été réalistiquement fait". Même chemin que le
   * déclenchement automatique (weekNeedsRecalibration + runRecalibration),
   * donc les mêmes garde-fous : si rien n'est dû, ne force RIEN et le dit
   * honnêtement plutôt que de re-recalibrer une semaine déjà traitée.
   * Renvoie l'issue (recalibré ou non) — Stella s'en sert pour composer sa
   * réponse.
   *
   * ⚠️ Bug réel corrigé (retour utilisateur : "ça ne se met pas à jour ou
   * prend beaucoup de temps") : ce toast affichait "Plan recalibré" de
   * façon INCONDITIONNELLE dès qu'une semaine était due, même si
   * `runRecalibration` échouait réellement (appel IA en erreur, ou
   * écriture Firestore refusée) — l'athlète voyait un message de succès
   * alors que rien n'avait changé à l'écran, sans jamais savoir qu'il
   * fallait réessayer. `runRecalibration` renvoie désormais un booléen
   * honnête, lu ici pour choisir le bon toast plutôt qu'ignoré.
   */
  const recalibrateNow = useCallback(async (): Promise<{ recalibrated: boolean; throughWeekNumber?: number }> => {
    if (!activePlan) return { recalibrated: false }
    const dueThroughWeek = weekNeedsRecalibration(activePlan.weeks, activePlan.recalibrations?.at(-1)?.throughWeekNumber, todayId)
    if (dueThroughWeek == null) {
      toast({ title: 'Rien à recalibrer', description: 'Le plan est déjà à jour par rapport aux semaines terminées.' })
      return { recalibrated: false }
    }
    const success = await runRecalibration(activePlan, dueThroughWeek, true)
    if (!success) {
      toast({
        title: 'La recalibration a échoué',
        description: "Le coach IA n'a pas pu recalibrer le plan (réponse invalide ou écriture refusée) — réessayez dans un instant.",
        variant: 'destructive',
      })
      return { recalibrated: false }
    }
    toast({ title: 'Plan recalibré', description: `Semaines ajustées suite au bilan de la semaine ${dueThroughWeek}.` })
    return { recalibrated: true, throughWeekNumber: dueThroughWeek }
  }, [activePlan, todayId, runRecalibration, toast])

  return { recalibrateNow, isRecalibrating }
}
