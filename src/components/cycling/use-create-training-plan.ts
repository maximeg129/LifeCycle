"use client"

// ── Génère un nouveau plan de saison — extrait de use-training-plan.ts pour
// être réutilisable ailleurs, même raison que use-generate-week-sessions.ts/
// use-recalibrate-plan.ts (extraits pour le même besoin) : "Stella crée un
// plan / régénère une semaine" (voir CLAUDE.md, chantier "Stella plan").
// Stella doit pouvoir déclencher ce MÊME chemin (le même flow IA, les mêmes
// garde-fous déterministes, la même écriture Firestore, le même email de
// confirmation) depuis la conversation, sans dupliquer la logique ni
// refetcher ce que l'appelant a déjà en main.
//
// Prend en paramètre les données déjà chargées par l'appelant (mémoire
// coach, budget kJ, gouverneur, indices de puissance, athlète, récupération,
// historique d'activités 90j) — use-training-plan.ts les a toutes déjà pour
// son propre appel IA, donc brancher un second appelant (use-coach-chat.ts)
// n'introduit aucune lecture Firestore/Intervals.icu qu'il n'aurait pas déjà
// pour ses propres besoins.

import { useCallback, useState } from 'react'
import { collection, doc, getDocs, query, setDoc, updateDoc, where, serverTimestamp, type Firestore } from 'firebase/firestore'
import type { User } from 'firebase/auth'
import { format } from 'date-fns'
import { useToast } from '@/hooks/use-toast'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import { useAthlete } from '@/hooks/use-intervals'
import { buildCoachContext } from './coach-context'
import { trainingPlanGeneration } from '@/ai/flows/training-plan-generation-flow'
import {
  clampWeeklyMinutes,
  clampPlanWeeks,
  defaultPlanName,
  weeksUntilEvent,
  buildPlanWeekSkeleton,
  mergePlanWeeks,
  flagFtpTestWeek,
  checkGoalTapering,
  enforceGoalWeekPhase,
  stripDateTokensFromPlanText,
  buildGoalSnapshots,
  defaultWeekRationale,
} from './training-plan-types'
import { resolvedGoalKind, goalAnchorDate, sortGoalsForDisplay, type CoachGoal } from './coach-memory-types'
import { notifyPlanReady } from './notify-plan-ready'
import { notifyGenerationReady } from './notify-generation-ready'
import { createBackgroundJob, completeBackgroundJob, failBackgroundJob } from './background-jobs'
import { buildTrainingHistorySummary, formatTrainingHistoryForPrompt, currentWeekTrainingSummary, formatCurrentWeekForPrompt } from './training-history-types'
import { buildRecoveryContext } from './recovery-context'
import { describeActionDispatchError } from '@/lib/utils'
import type { useCoachMemory } from './use-coach-memory'
import type { useKJBudget } from './use-kj-budget'
import type { useGovernor } from './use-governor'
import type { useLifestyleData } from '@/components/lifestyle/use-lifestyle-data'
import type { CriticalPowerModel } from '@/domain/cycling/metrics/criticalPower'
import type { IntervalsActivity } from '@/lib/intervals-api'

interface CreateTrainingPlanDeps {
  user: User | null | undefined
  db: Firestore | null | undefined
  memory: ReturnType<typeof useCoachMemory>
  budget: ReturnType<typeof useKJBudget>
  governor: ReturnType<typeof useGovernor>
  enduranceIndex: number | null
  criticalPowerModel: CriticalPowerModel | null
  athlete: ReturnType<typeof useAthlete>
  lifestyle: ReturnType<typeof useLifestyleData>
  /** Activités réelles des 90 derniers jours — pour l'analyse d'historique récent injectée dans le prompt (voir buildTrainingHistorySummary). Même fenêtre que use-training-plan.ts, zéro fetch supplémentaire (IntervalsProvider déduplique déjà l'appel réseau sous-jacent). */
  recentHistoryActivities: { data: IntervalsActivity[] }
}

export function useCreateTrainingPlan(deps: CreateTrainingPlanDeps) {
  const { user, db, memory, budget, governor, enduranceIndex, criticalPowerModel, athlete, lifestyle, recentHistoryActivities } = deps
  const { toast } = useToast()
  const [isGenerating, setIsGenerating] = useState(false)

  /**
   * Génère un plan de SAISON autour de TOUS les objectifs sélectionnés —
   * voir use-training-plan.ts (l'appelant d'origine) pour le détail complet
   * du raisonnement. `goals` doit déjà inclure les objectifs de qualité
   * (sans case à cocher, toujours inclus — voir plan-tab.tsx `NewPlanForm`)
   * en plus des objectifs datés sélectionnés par l'athlète.
   */
  const generate = useCallback(async (
    goals: (CoachGoal & { id: string })[],
    rawWeeklyMinutes: number,
    strength?: { include: boolean; weeklyMinutes?: number }
  ): Promise<boolean> => {
    if (!user || !db) return false
    const today = format(new Date(), 'yyyy-MM-dd')
    const weeklyAvailableMinutes = clampWeeklyMinutes(rawWeeklyMinutes)

    const datedGoals = sortGoalsForDisplay(goals.filter((g) => goalAnchorDate(g) != null))
    if (datedGoals.length === 0) return false
    const primaryGoal = datedGoals[0]
    const latestDate = datedGoals.reduce((max, g) => {
      const d = goalAnchorDate(g) as string
      return d > max ? d : max
    }, goalAnchorDate(primaryGoal) as string)
    const weekCount = clampPlanWeeks(weeksUntilEvent(today, latestDate))

    setIsGenerating(true)
    // Chantier "ça peut tourner en arrière-plan ?" (voir background-job-
    // types.ts) : un job persisté dans Firestore, pas seulement le `useState`
    // local ci-dessus — survit à une navigation vers un autre écran ET à un
    // rechargement de page, pour que le bouton "Générer le plan" reste
    // correctement désactivé si l'athlète revient avant la fin plutôt que
    // de paraître disponible et inviter un double-déclenchement.
    const jobId = await createBackgroundJob(db, user.uid, 'plan-create', `Génération du plan — ${primaryGoal.eventName}`, '/plan')
    try {
      const coachContext = buildCoachContext({
        today,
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

      const result = await trainingPlanGeneration({
        today,
        goals: goals.map((g) => {
          const input: Parameters<typeof trainingPlanGeneration>[0]['goals'][number] = {
            kind: resolvedGoalKind(g),
            eventName: g.eventName,
            targetOutcome: g.targetOutcome,
            priority: g.priority,
          }
          if (g.eventDate != null) input.eventDate = g.eventDate
          if (g.endDate != null) input.endDate = g.endDate
          if (g.distanceKm != null) input.distanceKm = g.distanceKm
          if (g.elevationM != null) input.elevationM = g.elevationM
          if (g.qualityFocus != null) input.qualityFocus = g.qualityFocus
          if (g.researchSummary != null) input.researchSummary = g.researchSummary
          return input
        }),
        weekCount,
        weeklyAvailableMinutes,
        includeStrengthTraining: strength?.include,
        strengthWeeklyMinutes: strength?.weeklyMinutes,
        training: athlete.isConfigured && athlete.data ? {
          ctl: athlete.data.ctl,
          atl: athlete.data.atl,
          tsb: athlete.data.tsb,
          ftp: athlete.data.ftp,
          weightKg: athlete.data.weight,
        } : undefined,
        coachContext,
        recentTrainingHistory: recentHistoryActivities.data.length > 0
          ? formatTrainingHistoryForPrompt(buildTrainingHistorySummary(recentHistoryActivities.data, athlete.data?.ftp, today, 90))
          : undefined,
        currentWeekTrainingHistory: recentHistoryActivities.data.length > 0
          ? formatCurrentWeekForPrompt(currentWeekTrainingSummary(recentHistoryActivities.data, athlete.data?.ftp, today))
          : undefined,
        recovery: buildRecoveryContext(lifestyle.latest, governor.signals.hrvTrend, governor.signals.restingHR, lifestyle.readiness),
      })
      if (!result.ok) {
        await failBackgroundJob(db, user.uid, jobId, result.error)
        toast({ variant: 'destructive', title: "L'IA n'a pas pu générer de plan", description: result.error })
        return false
      }
      const output = result.data
      const planName = output.planName || defaultPlanName(primaryGoal.eventName)

      const skeleton = buildPlanWeekSkeleton(today, weekCount)
      const sanitizedWeeks = mergePlanWeeks(skeleton, output.weeks).map((w) => ({
        ...w,
        focus: stripDateTokensFromPlanText(w.focus) ?? w.focus,
        notes: stripDateTokensFromPlanText(w.notes),
      }))
      const weeks = flagFtpTestWeek(sanitizedWeeks)
      const taperWarnings = checkGoalTapering(
        weeks,
        datedGoals.map((g) => ({ eventName: g.eventName, anchorDate: goalAnchorDate(g) as string }))
      )
      const forcedWeeksRaw = enforceGoalWeekPhase(
        weeks,
        datedGoals.map((g) => ({ eventName: g.eventName, anchorDate: goalAnchorDate(g) as string }))
      )
      const forcedWeeks = forcedWeeksRaw.map((w) => (w.notes ? w : { ...w, notes: defaultWeekRationale(w.phase, w.targetWeeklyMinutes) }))

      // Archive whatever was previously active — one active plan at a time.
      const existing = await getDocs(query(collection(db, `users/${user.uid}/trainingPlans`), where('status', '==', 'active')))
      await Promise.all(existing.docs.map((d) => updateDoc(d.ref, { status: 'archived' }).catch(() => {})))

      const ref = doc(collection(db, `users/${user.uid}/trainingPlans`))
      const data = {
        userId: user.uid,
        name: planName,
        status: 'active' as const,
        startDate: forcedWeeks[0]?.startDate ?? today,
        endDate: forcedWeeks[forcedWeeks.length - 1]?.endDate ?? latestDate,
        eventName: primaryGoal.eventName,
        eventDate: goalAnchorDate(primaryGoal) as string,
        targetOutcome: primaryGoal.targetOutcome,
        goals: buildGoalSnapshots(goals),
        weeklyAvailableMinutes,
        weeks: forcedWeeks,
        warnings: [...output.warnings.map((w) => stripDateTokensFromPlanText(w) ?? w), ...taperWarnings],
        summary: stripDateTokensFromPlanText(output.summary) ?? output.summary,
        reasons: output.reasons,
        verdict: output.verdict,
        recommendation: output.recommendation,
        originalWeeks: weeks,
        createdAt: serverTimestamp(),
      }
      try {
        await setDoc(ref, data)
      } catch {
        await failBackgroundJob(db, user.uid, jobId, 'Écriture Firestore refusée')
        errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'create', requestResourceData: data }))
        return false
      }

      await completeBackgroundJob(db, user.uid, jobId)
      toast({ title: 'Plan généré', description: `${planName} — ${weekCount} semaines` })
      void notifyPlanReady(
        user,
        'Votre plan LifeCycle est prêt',
        `${planName} a été généré — ${weekCount} semaines, du ${today} au ${weeks[weeks.length - 1]?.endDate ?? latestDate}.\n\n` +
          `Prochain objectif : ${primaryGoal.eventName} le ${goalAnchorDate(primaryGoal)}.\n\n` +
          `Ouvrez LifeCycle Pro pour consulter le détail du plan.`
      )
      void notifyGenerationReady(user, 'Votre plan LifeCycle est prêt', `${planName} — ${weekCount} semaines`, '/plan')
      return true
    } catch (e) {
      await failBackgroundJob(db, user.uid, jobId, describeActionDispatchError(e))
      toast({ variant: 'destructive', title: "L'IA n'a pas pu générer de plan", description: describeActionDispatchError(e) })
      return false
    } finally {
      setIsGenerating(false)
    }
  }, [user, db, memory.injuries, memory.lifestyle, memory.goals, memory.rememberedFacts, budget.realized, budget.target, budget.baseline, budget.trend, budget.exceedsThresholdKJPerKg, governor.status, governor.trainingLoad, governor.signals.hrvTrend, governor.signals.restingHR, enduranceIndex, criticalPowerModel, athlete.isConfigured, athlete.data, recentHistoryActivities.data, lifestyle.latest, lifestyle.readiness, toast])

  return { generate, isGenerating }
}
