"use client"

// ── Mid/long-term periodized training plan — glue between the AI flow,
// Coach Memory, Intervals.icu form data, and Firestore ──────────────────
//
// One active plan at a time per user. Generating a new plan archives
// whichever plan was previously active rather than deleting it — keeps a
// history without ambiguity about which plan is "the" plan.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { collection, doc, getDocs, query, setDoc, updateDoc, where, serverTimestamp } from 'firebase/firestore'
import { format, subDays } from 'date-fns'
import { useUser, useFirestore, useCollection, useDoc, useMemoFirebase } from '@/firebase'
import { useToast } from '@/hooks/use-toast'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import { useAthlete } from '@/hooks/use-intervals'
import { useCoachMemory } from './use-coach-memory'
import { useTrainingPreferences } from './use-training-preferences'
import { buildCoachContext } from './coach-context'
import { useGovernor } from './use-governor'
import { useKJBudget } from './use-kj-budget'
import { usePowerCurve } from './use-power-curve'
import { fitEnduranceCurve, type PowerRecord } from '@/domain/cycling/metrics/endurance'
import { fitCriticalPower } from '@/domain/cycling/metrics/criticalPower'
import { trainingPlanGeneration } from '@/ai/flows/training-plan-generation-flow'
import type { PlanWeekSession } from '@/ai/flows/plan-week-sessions-flow'
import { adjustSessionLocation } from '@/ai/flows/adjust-session-location-flow'
import { adjustRollingWindow } from '@/ai/flows/rolling-window-adjustment-flow'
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
  currentPlanWeek,
  planSessionExternalId,
  clampDateToWeek,
  matchSessionCompletion,
  planAutoRescheduleMoves,
  recalibrateRollingWindow,
  rollingWindowDates,
  goalsWithinWindow,
  buildRollingAdjustmentContext,
  applyRollingWindowAdjustments,
  withExerciseAdded,
  withExerciseSetsAdjusted,
  type PlanWeek,
  type PlanWeekSessionWithValidation,
  type PlanGoalSnapshot,
  type SessionCompletion,
  type RollingWeekInput,
  type WeekdayAvailabilityMinutes,
} from './training-plan-types'
import type { StrengthExercise } from '@/ai/flows/strength-exercise-schema'
import { buildWorkoutEventPayload, summarizeRecentSessions } from './daily-workout-types'
import { resolvedGoalKind, goalAnchorDate, sortGoalsForDisplay, type CoachGoal } from './coach-memory-types'
import { notifyPlanReady } from './notify-plan-ready'
import type { CoachReason } from '@/ai/coach/outputContract'
import { useActivities } from '@/hooks/use-intervals'
import { describeActionDispatchError } from '@/lib/utils'
import { useStrengthLogs } from './use-strength-logs'
import { useGenerateWeekSessions } from './use-generate-week-sessions'
import { useRecalibratePlan, type PlanRecalibrationEntry } from './use-recalibrate-plan'
import { useLifestyleData } from '@/components/lifestyle/use-lifestyle-data'
import { useWeatherPreferences } from './use-weather-preferences'
import { fetchWeatherForecastDays } from '@/ai/weather'
import { buildTrainingHistorySummary, formatTrainingHistoryForPrompt, currentWeekTrainingSummary, formatCurrentWeekForPrompt } from './training-history-types'
import { buildRecoveryContext } from './recovery-context'

interface IntervalsCredentialsDoc {
  intervalsAthleteId?: string
  intervalsApiKey?: string
}

export interface TrainingPlanDoc {
  userId: string
  name: string
  status: 'active' | 'archived'
  startDate: string
  endDate: string
  eventName: string
  eventDate: string
  /** Résultat visé, dans les mots de l'athlète (CoachGoal.targetOutcome) — capturé à la génération pour que la recalibration puisse juger si la trajectoire actuelle reste crédible pour CET objectif précis. Absent sur un plan créé avant cet ajout. */
  targetOutcome?: string
  weeklyAvailableMinutes: number
  weeks: PlanWeek[]
  warnings: string[]
  /**
   * Paragraphe expliquant la logique du plan (retour utilisateur : "quelle
   * base il prend pour proposer ce plan... quelles sont les attentes
   * physiologiques") — champ "summary" du contrat de sortie coach
   * (withCoachOutputContract), redéfini plus richement pour ce flow. Absent
   * sur un plan généré avant cet ajout (undefined, pas une chaîne vide).
   */
  summary?: string
  /** Règles citées derrière le plan (withCoachOutputContract) — même champ que daily-workout-tab.tsx, absent sur un plan ancien. */
  reasons?: CoachReason[]
  /** Verdict du contrat de sortie coach à la génération — jusqu'ici calculé mais jamais affiché (vrai oubli, corrigé ici). La bannière affichée à l'athlète utilise le verdict de la DERNIÈRE recalibration si elle existe (plus à jour), sinon celui-ci. */
  verdict?: 'ok' | 'warn' | 'block'
  /** "Une action concrète et immédiate" (champ du contrat de sortie coach) — distinct de summary, utilisé pour le texte de la bannière verdict plutôt que de dupliquer le paragraphe d'explication. */
  recommendation?: string
  /**
   * Trace du plan tel que généré à l'origine — capturé UNE SEULE FOIS à la
   * création, jamais retouché par une recalibration (retour utilisateur :
   * "on garderais un trace du plan d'origine pour pouvoir comprendre les
   * impacts des changement"). Absent sur un plan créé avant cet ajout.
   */
  originalWeeks?: PlanWeek[]
  /**
   * Journal des recalibrations automatiques (voir weekNeedsRecalibration/
   * runRecalibration ci-dessous) — append-only, jamais réécrit. Absent tant
   * qu'aucune recalibration n'a encore eu lieu.
   */
  recalibrations?: PlanRecalibrationEntry[]
  /**
   * Trace de TOUS les objectifs retenus à la génération (Phase C, "Gestion
   * du plan — objectifs multi-saison") — jamais retouchée par une
   * recalibration, même discipline que `originalWeeks`. `eventName`/
   * `eventDate`/`targetOutcome` ci-dessus restent l'objectif PRINCIPAL (le
   * plus proche parmi ceux-ci) pour tout code existant qui ne connaît qu'un
   * seul objectif (computePlanProgress, l'en-tête "Jj avant l'objectif",
   * la recalibration) — ce champ porte la liste complète, datés ET de
   * qualité, pour une future UI/narration plus riche. Absent sur un plan
   * créé avant cette phase.
   */
  goals?: PlanGoalSnapshot[]
  /**
   * yyyy-MM-dd — dernier jour où l'ajustement IA quotidien de la fenêtre
   * glissante (voir l'effet "rollingWindowAdjustment" plus bas) a tourné,
   * qu'il ait réellement changé quelque chose ou non. Posé même quand rien
   * n'a changé ("changed: false" partout, ou aucun candidat ce jour-là) —
   * sinon ce mécanisme redéclencherait un appel IA à chaque ouverture de
   * l'onglet le même jour. Absent tant qu'il n'a jamais tourné.
   */
  lastRollingAdjustmentDate?: string
  /**
   * Bilan coach du jour — retour utilisateur : "l'agent devrait coacher
   * l'utilisateur en lui disant s'il y a des problèmes avec son plan ou ses
   * activités actuelles." Posé par le MÊME appel IA que l'ajustement
   * quotidien de la fenêtre glissante ci-dessus (lastRollingAdjustmentDate)
   * — ce flow produit déjà verdict/summary/recommendation (contrat de
   * sortie coach), jamais un deuxième appel IA juste pour ce texte.
   * Uniquement posé si cet appel a réellement eu lieu ET réussi (jamais sur
   * `result.ok === false`, jamais quand aucun candidat n'a déclenché
   * d'appel ce jour-là — voir l'effet "rollingWindowAdjustment" plus bas).
   */
  dailyCoachNote?: { date: string; verdict: 'ok' | 'warn' | 'block'; summary: string; recommendation: string }
}

// PlanRecalibrationEntry est maintenant défini dans use-recalibrate-plan.ts
// (extrait de ce fichier — voir son commentaire d'en-tête) et réimporté
// ci-dessus, pour que use-coach-chat.ts partage exactement le même type
// sans devoir importer quoi que ce soit de CE fichier (aucune dépendance
// circulaire entre les deux hooks).

type StoredPlan = TrainingPlanDoc & { id: string }

export function useTrainingPlan() {
  const { user } = useUser()
  const db = useFirestore()
  const { toast } = useToast()
  const athlete = useAthlete()
  const memory = useCoachMemory()
  const governor = useGovernor()
  const budget = useKJBudget(governor.status, athlete.data?.weight)
  // Retour utilisateur : "on utilise tous les indicateurs qu'on a développé
  // précédemment... en croisant le plus de données disponibles" — mêmes
  // indices (endurance/CP-W′) que les autres flows coach, calculés une
  // seule fois ici et réutilisés par les 3 appels buildCoachContext de ce
  // hook (génération, recalibration, séances type d'une semaine).
  const powerCurve = usePowerCurve()
  const powerRecords = [powerCurve.data?.shortRecord, powerCurve.data?.mediumRecord, powerCurve.data?.longRecord].filter((r): r is PowerRecord => !!r)
  const enduranceIndex = fitEnduranceCurve(powerRecords)?.enduranceIndex ?? null
  const criticalPowerModel = fitCriticalPower(powerRecords)

  const plansQuery = useMemoFirebase(() => {
    if (!user || !db) return null
    return query(collection(db, `users/${user.uid}/trainingPlans`), where('status', '==', 'active'))
  }, [db, user])
  const { data: activePlans, isLoading: isLoadingPlan } = useCollection<StoredPlan>(plansQuery)
  const activePlan = useMemo(() => activePlans?.[0] ?? null, [activePlans])

  const todayId = useMemo(() => format(new Date(), 'yyyy-MM-dd'), [])
  // Activités réelles sur toute la durée du plan actif — servent uniquement
  // à calculer le volume réellement réalisé par semaine pour la
  // recalibration automatique (voir runRecalibration plus bas). Bornes
  // dégradées sur todayId si aucun plan actif (la query ne sert alors à
  // rien, mais useActivities exige des bornes non-optionnelles).
  const planActivities = useActivities(activePlan?.startDate ?? todayId, todayId)
  // Historique récent (90j, chantier "analyse coach des 3 derniers mois" —
  // voir generate() plus bas) — borne sur ACTIVITIES_WINDOW_DAYS
  // (use-intervals.tsx), déjà la fenêtre complète que le provider
  // synchronise : AUCUN fetch réseau supplémentaire, juste une deuxième
  // lecture filtrée du même contexte, indépendante de l'existence d'un
  // plan actif (nécessaire dès la création du tout premier plan).
  const historyOldestId = useMemo(() => format(subDays(new Date(), 90), 'yyyy-MM-dd'), [])
  const recentHistoryActivities = useActivities(historyOldestId, todayId)
  // Retour utilisateur : "comment lier les seances realisees aux seance
  // prevues" — même source que le journal muscu (Sorties/Journal), pas une
  // deuxième lecture de la collection.
  const strengthLogs = useStrengthLogs()
  // Plan glissant sur 7 jours (chantier "repenser planification/séances/
  // feedback", pièce A) — voir l'effet plus bas, déclenché quand
  // weeklyAvailabilityMinutes change.
  const trainingPreferences = useTrainingPreferences()
  // Signaux de l'ajustement IA quotidien de la fenêtre glissante (voir
  // l'effet plus bas) — mêmes sources déjà utilisées par
  // dailyWorkoutRecommendation (use-daily-workout.ts), aucune duplication
  // de logique : récupération fusionnée auto-sync+manuelle, lieu habituel
  // pour la météo réelle.
  const lifestyle = useLifestyleData()
  const weatherPrefs = useWeatherPreferences()

  // Intervals credentials — same direct-read pattern as use-daily-workout.ts
  // (IntervalsProvider deliberately doesn't expose the raw athleteId/apiKey).
  const credsRef = useMemoFirebase(() => {
    if (!user || !db) return null
    return doc(db, `users/${user.uid}/settings/intervals`)
  }, [db, user])
  const { data: creds } = useDoc<IntervalsCredentialsDoc>(credsRef)
  const canSendToIntervals = !!creds?.intervalsAthleteId && !!creds?.intervalsApiKey

  const [isGenerating, setIsGenerating] = useState(false)
  const [sendingSessionKey, setSendingSessionKey] = useState<string | null>(null)
  // Bascule intérieur/extérieur avec régénération réelle — chantier
  // Frive/Join. Même patron clé "weekNumber-sessionIndex" que
  // sendingSessionKey ci-dessus, pour désactiver UNIQUEMENT le bouton de
  // la séance en cours d'ajustement, pas toute la carte.
  const [adjustingLocationKey, setAdjustingLocationKey] = useState<string | null>(null)

  /**
   * Génère un plan de SAISON autour de TOUS les objectifs sélectionnés —
   * chantier "Gestion du plan — objectifs multi-saison", Phase C. `goals`
   * remplace l'ancien paramètre `goal` singulier : au moins un objectif
   * DATÉ (course/cyclosportive/camp) est requis pour piloter la durée du
   * plan (`weekCount`, calculé jusqu'au plus LOINTAIN d'entre eux, clampé
   * à ~6 mois — voir clampPlanWeeks) ; les objectifs de qualité (sans
   * date) peuvent être inclus en plus, pour teinter le focus en continu,
   * sans jamais influencer la durée. `plan-tab.tsx` (le formulaire "Nouveau
   * plan") passe désormais TOUS les objectifs datés sélectionnés par
   * l'athlète + TOUJOURS tous ses objectifs de qualité (ceux-ci n'ont pas
   * de case à cocher — ils s'appliquent par construction, voir son propre
   * commentaire).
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
    if (datedGoals.length === 0) return false // le formulaire exige déjà au moins un objectif daté sélectionné
    const primaryGoal = datedGoals[0] // le plus proche — pilote l'affichage existant "Jj avant l'objectif" (un seul objectif, voir computePlanProgress)
    const latestDate = datedGoals.reduce((max, g) => {
      const d = goalAnchorDate(g) as string
      return d > max ? d : max
    }, goalAnchorDate(primaryGoal) as string)
    const weekCount = clampPlanWeeks(weeksUntilEvent(today, latestDate))

    setIsGenerating(true)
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
        // Retour utilisateur : "analyse coach détaillée des 3 derniers mois
        // d'activités... performance, intervalles, quantité." Déjà en main
        // (recentHistoryActivities, 90j, zéro fetch supplémentaire) —
        // absent (undefined) si aucune activité réelle sur la fenêtre,
        // jamais un résumé vide forcé dans le prompt.
        recentTrainingHistory: recentHistoryActivities.data.length > 0
          ? formatTrainingHistoryForPrompt(buildTrainingHistorySummary(recentHistoryActivities.data, athlete.data?.ftp, today, 90))
          : undefined,
        // Retour utilisateur : "y compris celles de la semaine en cours" —
        // isole explicitement "qu'ai-je fait depuis lundi" (déjà couvert en
        // théorie par recentTrainingHistory, mais noyé dans 90 jours).
        currentWeekTrainingHistory: recentHistoryActivities.data.length > 0
          ? formatCurrentWeekForPrompt(currentWeekTrainingSummary(recentHistoryActivities.data, athlete.data?.ftp, today))
          : undefined,
        // Retour utilisateur : "l'agent devrait aller chercher tous les
        // points de données de santé des dernières semaines" — même bloc
        // (sommeil/HRV+tendance/FC repos+tendance/readiness/notes
        // manuelles) déjà construit pour l'ajustement quotidien ci-dessous
        // (voir buildRecoveryContext, recovery-context.ts), jamais un
        // deuxième calcul.
        recovery: buildRecoveryContext(lifestyle.latest, governor.signals.hrvTrend, governor.signals.restingHR, lifestyle.readiness),
      })
      if (!result.ok) {
        toast({ variant: 'destructive', title: "L'IA n'a pas pu générer de plan", description: result.error })
        return false
      }
      const output = result.data
      // Bug réel : le modèle omet parfois ce champ pourtant top-level/requis
      // en sortie, même après le retry-once de generateJson — voir le
      // commentaire sur le schéma (training-plan-generation-flow.ts) et
      // defaultPlanName (training-plan-types.ts) pour le détail complet.
      const planName = output.planName || defaultPlanName(primaryGoal.eventName)

      const skeleton = buildPlanWeekSkeleton(today, weekCount)
      // Phase 0 (revue UX/engine, §1.1) : une règle de prompt seule
      // (NO_DATES_IN_PLAN_NARRATIVE_GUIDANCE) n'est jamais une garantie —
      // filet de sécurité déterministe EN PLUS, voir stripDateTokensFromPlanText.
      const sanitizedWeeks = mergePlanWeeks(skeleton, output.weeks).map((w) => ({
        ...w,
        focus: stripDateTokensFromPlanText(w.focus) ?? w.focus,
        notes: stripDateTokensFromPlanText(w.notes),
      }))
      // Revue externe §1.8 : garantie déterministe d'un test FTP recommandé
      // — voir flagFtpTestWeek pour le raisonnement complet (jamais confiée
      // au modèle, qui n'a pas de champ structuré pour le décider).
      const weeks = flagFtpTestWeek(sanitizedWeeks)
      // Phase C : garde-fou déterministe EN PLUS de la règle de prompt
      // "affûte avant CHAQUE objectif daté" — voir checkGoalTapering pour
      // le raisonnement complet (même discipline que flagFtpTestWeek).
      const taperWarnings = checkGoalTapering(
        weeks,
        datedGoals.map((g) => ({ eventName: g.eventName, anchorDate: goalAnchorDate(g) as string }))
      )
      // Retour utilisateur, verbatim : "tu dois avoir le pic le 14 mars" —
      // reversal conscient de la décision prise pour checkGoalTapering
      // (avertir plutôt que corriger, "un second auteur qui contredit le
      // premier") : le langage impératif de cette nouvelle demande justifie
      // une correction déterministe de la phase elle-même plutôt qu'un
      // simple avertissement, voir enforceGoalWeekPhase pour le détail
      // complet. Appliqué APRÈS checkGoalTapering (qui lit encore les
      // phases d'origine pour ses avertissements existants sur les autres
      // garde-fous S05/plan), mais sur le MÊME tableau `weeks` final.
      const forcedWeeksRaw = enforceGoalWeekPhase(
        weeks,
        datedGoals.map((g) => ({ eventName: g.eventName, anchorDate: goalAnchorDate(g) as string }))
      )
      // Retour utilisateur : "le plan devrait donner un overview... des
      // semaines planifiées avec les whys" — le prompt demande déjà au
      // modèle de toujours remplir "notes" (voir training-plan-generation-
      // flow.ts), mais une instruction de prompt seule n'est jamais une
      // garantie (même discipline que defaultPlanName/flagFtpTestWeek) :
      // repli déterministe pour toute semaine qui en manquerait encore.
      const forcedWeeks = forcedWeeksRaw.map((w) => (w.notes ? w : { ...w, notes: defaultWeekRationale(w.phase, w.targetWeeklyMinutes) }))

      // Archive whatever was previously active — one active plan at a time.
      const existing = await getDocs(query(collection(db, `users/${user.uid}/trainingPlans`), where('status', '==', 'active')))
      await Promise.all(existing.docs.map((d) => updateDoc(d.ref, { status: 'archived' }).catch(() => {})))

      const ref = doc(collection(db, `users/${user.uid}/trainingPlans`))
      const data: TrainingPlanDoc & { createdAt: unknown } = {
        userId: user.uid,
        name: planName,
        status: 'active',
        startDate: forcedWeeks[0]?.startDate ?? today,
        endDate: forcedWeeks[forcedWeeks.length - 1]?.endDate ?? latestDate,
        // Objectif PRINCIPAL (le plus proche) — voir le commentaire sur
        // TrainingPlanDoc.goals plus haut pour pourquoi ces 3 champs
        // restent single-goal.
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
        // Capturé une seule fois, ici, à la création — jamais retouché par
        // une recalibration (voir runRecalibration plus bas), pour garder
        // une vraie trace du plan d'origine.
        originalWeeks: weeks,
        createdAt: serverTimestamp(),
      }
      try {
        await setDoc(ref, data)
      } catch {
        errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'create', requestResourceData: data }))
        return false
      }

      toast({ title: 'Plan généré', description: `${planName} — ${weekCount} semaines` })
      // Phase D — "l'utilisateur demande une nouvelle génération du plan...
      // et envoie (pour l'instant un email) lorsque le nouveau plan est
      // disponible." Best-effort, jamais attendu — voir notify-plan-ready.ts.
      void notifyPlanReady(
        user,
        'Votre plan LifeCycle est prêt',
        `${planName} a été généré — ${weekCount} semaines, du ${today} au ${weeks[weeks.length - 1]?.endDate ?? latestDate}.\n\n` +
          `Prochain objectif : ${primaryGoal.eventName} le ${goalAnchorDate(primaryGoal)}.\n\n` +
          `Ouvrez LifeCycle Pro pour consulter le détail du plan.`
      )
      return true
    } catch (e) {
      toast({ variant: 'destructive', title: "L'IA n'a pas pu générer de plan", description: describeActionDispatchError(e) })
      return false
    } finally {
      setIsGenerating(false)
    }
  }, [user, db, memory.injuries, memory.lifestyle, memory.goals, memory.rememberedFacts, budget.realized, budget.target, budget.baseline, budget.trend, budget.exceedsThresholdKJPerKg, governor.status, governor.trainingLoad, governor.signals.hrvTrend, governor.signals.restingHR, enduranceIndex, criticalPowerModel, athlete.isConfigured, athlete.data, recentHistoryActivities.data, lifestyle.latest, lifestyle.readiness, toast])

  // Recalibration automatique — extrait dans use-recalibrate-plan.ts pour
  // être réutilisable par use-coach-chat.ts aussi (voir son commentaire de
  // fichier pour le pourquoi — même besoin que generateWeekSessions
  // ci-dessous). autoTrigger reste à sa valeur par défaut (true) ici : ce
  // hook garde le déclenchement automatique et silencieux à l'ouverture de
  // l'onglet Plan, comportement identique à avant cette extraction.
  const { recalibrateNow, isRecalibrating } = useRecalibratePlan({
    user, db, activePlan, isLoadingPlan, planActivities, todayId, memory, budget, governor, enduranceIndex, criticalPowerModel, athlete, lifestyle,
  })

  const archivePlan = useCallback(async (planId: string) => {
    if (!user || !db) return
    const ref = doc(db, `users/${user.uid}/trainingPlans/${planId}`)
    try {
      await updateDoc(ref, { status: 'archived' })
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { status: 'archived' } }))
    }
  }, [user, db])

  /**
   * Lazily generates (once) and caches a week's example sessions. Firestore
   * has no way to patch a single array element, so this reads the plan's
   * current `weeks` array from state, replaces just the target week's
   * `sampleSessions`, and writes the whole array back.
   */
  // Extrait dans use-generate-week-sessions.ts pour être réutilisable par
  // use-daily-workout.ts aussi (voir son propre commentaire pour le
  // pourquoi — corrige une régression de la séparation Aujourd'hui/Plan).
  const { generateWeekSessions, generatingSessionsForWeek } = useGenerateWeekSessions({
    user, db, activePlan, memory, budget, governor, enduranceIndex, criticalPowerModel, athlete,
  })

  /**
   * Déplace une séance type vers un autre jour de SA semaine — retour
   * utilisateur : le plan est "figé" par jour (date assignée à la
   * génération, voir generateWeekSessions ci-dessus) mais reste modifiable,
   * l'athlète connaît sa vie mieux que la répartition mécanique par défaut.
   * clampDateToWeek empêche de faire glisser une séance dans une autre
   * semaine du plan (une semaine a ses propres bornes de dates).
   */
  const moveSessionDate = useCallback(async (weekNumber: number, sessionIndex: number, newDate: string): Promise<boolean> => {
    if (!user || !db || !activePlan) return false
    const week = activePlan.weeks.find((w) => w.weekNumber === weekNumber)
    if (!week || !week.sampleSessions) return false
    const clamped = clampDateToWeek(newDate, week)

    const weeks = activePlan.weeks.map((w) => {
      if (w.weekNumber !== weekNumber || !w.sampleSessions) return w
      return { ...w, sampleSessions: w.sampleSessions.map((s, i) => (i === sessionIndex ? { ...s, date: clamped } : s)) }
    })
    const ref = doc(db, `users/${user.uid}/trainingPlans/${activePlan.id}`)
    try {
      await updateDoc(ref, { weeks })
      return true
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { weeks } }))
      return false
    }
  }, [user, db, activePlan])

  /**
   * Bascule intérieur/extérieur AVEC régénération réelle du script —
   * chantier Frive/Join, retour utilisateur : "la possibilité de modifier
   * on the fly la séance si on veut la réaliser en intérieur ou en
   * extérieur (le contenu s'adapte réellement)". Un appel IA dédié
   * (adjustSessionLocation, réutilise la même adaptation home trainer que
   * dailyWorkoutRecommendation) plutôt qu'un simple changement de badge —
   * la durée/l'intensité cible ne changent jamais, seuls sportType et le
   * script structuré sont réellement adaptés. Cycling uniquement (une
   * séance muscu n'a pas de notion intérieur/extérieur) — l'appelant
   * (PlanSessionDetail) ne montre le bouton que pour sessionKind
   * 'cycling'.
   */
  const adjustSessionForLocation = useCallback(async (
    weekNumber: number,
    sessionIndex: number,
    targetLocation: 'indoor' | 'outdoor'
  ): Promise<boolean> => {
    if (!user || !db || !activePlan) return false
    const week = activePlan.weeks.find((w) => w.weekNumber === weekNumber)
    const session = week?.sampleSessions?.[sessionIndex]
    if (!week || !session || !session.structuredWorkout) return false

    const key = `${weekNumber}-${sessionIndex}`
    setAdjustingLocationKey(key)
    try {
      const result = await adjustSessionLocation({
        title: session.title,
        durationMinutes: session.durationMinutes,
        intensityLabel: session.intensityLabel,
        structuredWorkout: session.structuredWorkout,
        targetLocation,
      })
      if (!result.ok) {
        toast({ variant: 'destructive', title: "L'IA n'a pas pu adapter la séance", description: result.error })
        return false
      }

      const weeks = activePlan.weeks.map((w) => {
        if (w.weekNumber !== weekNumber || !w.sampleSessions) return w
        return {
          ...w,
          sampleSessions: w.sampleSessions.map((s, i) =>
            i === sessionIndex ? { ...s, sportType: result.data.sportType, structuredWorkout: result.data.structuredWorkout } : s
          ),
        }
      })
      const ref = doc(db, `users/${user.uid}/trainingPlans/${activePlan.id}`)
      try {
        await updateDoc(ref, { weeks })
        toast({ title: targetLocation === 'indoor' ? 'Séance adaptée pour home trainer' : 'Séance adaptée pour l\'extérieur', description: result.data.adaptationNote })
        return true
      } catch {
        errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { weeks } }))
        return false
      }
    } catch (e) {
      toast({ variant: 'destructive', title: "L'IA n'a pas pu adapter la séance", description: describeActionDispatchError(e) })
      return false
    } finally {
      setAdjustingLocationKey(null)
    }
  }, [user, db, activePlan, toast])

  // Retour utilisateur : "il faudrait pouvoir rajouter des exercices, et
  // des tour pour chaque exercice dans la musculation" — AVANT de démarrer
  // le suivi en direct (le pendant EN DIRECT vit dans
  // live-strength-session-view.tsx, un état local jamais réécrit ici).
  // Même patron map-over-weeks que moveSessionDate/adjustSessionForLocation
  // ci-dessus, via les helpers purs de training-plan-types.ts — jamais une
  // deuxième structure de mutation pour éditer une séance du plan.
  const addStrengthExercise = useCallback(async (weekNumber: number, sessionIndex: number, exercise: StrengthExercise): Promise<boolean> => {
    if (!user || !db || !activePlan) return false
    const weeks = withExerciseAdded(activePlan.weeks, weekNumber, sessionIndex, exercise)
    const ref = doc(db, `users/${user.uid}/trainingPlans/${activePlan.id}`)
    try {
      await updateDoc(ref, { weeks })
      return true
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { weeks } }))
      return false
    }
  }, [user, db, activePlan])

  /** Pendant "avant de démarrer" de l'ajout de série en direct — ajuste `sets` d'UN exercice déjà présent. */
  const addStrengthExerciseSet = useCallback(async (weekNumber: number, sessionIndex: number, exerciseIndex: number): Promise<boolean> => {
    if (!user || !db || !activePlan) return false
    const weeks = withExerciseSetsAdjusted(activePlan.weeks, weekNumber, sessionIndex, exerciseIndex, 1)
    const ref = doc(db, `users/${user.uid}/trainingPlans/${activePlan.id}`)
    try {
      await updateDoc(ref, { weeks })
      return true
    } catch {
      errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { weeks } }))
      return false
    }
  }, [user, db, activePlan])

  /**
   * Réalisé vs prévu — retour utilisateur : "comment lier les seances
   * realisees aux seance prevues". Réutilise planActivities (déjà fetché
   * pour la recalibration, fenêtre startDate..aujourd'hui) et strengthLogs
   * ci-dessus plutôt qu'une nouvelle lecture — voir matchSessionCompletion
   * (training-plan-types.ts) pour la logique de rapprochement elle-même.
   */
  const getSessionCompletion = useCallback((week: PlanWeek, session: PlanWeekSessionWithValidation, sessionIndex: number): SessionCompletion => {
    const cyclingActivities = planActivities.data
      .filter((a) => a.start_date_local)
      .map((a) => ({ id: a.id, startDate: (a.start_date_local as string).slice(0, 10), durationMinutes: (a.moving_time ?? 0) / 60 }))
    return matchSessionCompletion(session, week.weekNumber, sessionIndex, todayId, cyclingActivities, strengthLogs.logs)
  }, [planActivities.data, strengthLogs.logs, todayId])

  // ── Auto-reprogrammation des séances manquées — audit Join Cycling ──────
  //
  // Retour utilisateur : "auto-ajustement en cas de séance ratée", inspiré
  // de Join ("if you miss a workout... Join will automatically adjust its
  // schedule to compensate"). Même discipline "automatique mais documenté"
  // que la recalibration hebdomadaire ci-dessus (toast explicite, jamais
  // silencieux comme le sync Intervals.icu) — déclenché au même moment
  // (ouverture de l'onglet Plan, seul appelant de ce hook). Scopé à la
  // SEMAINE COURANTE (currentPlanWeek) : c'est la seule qui a des
  // sampleSessions en pratique (les autres restent lazy, voir "vue
  // calendrier v2"), donc la seule où une séance peut être 'missed'.
  const autoReschedulingRef = useRef(false)
  useEffect(() => {
    if (!activePlan || isLoadingPlan || planActivities.isLoading || autoReschedulingRef.current) return
    const week = currentPlanWeek(activePlan.weeks, todayId)
    if (!week?.sampleSessions?.length) return
    const statuses = week.sampleSessions.map((s, i) => getSessionCompletion(week, s, i).status)
    const moves = planAutoRescheduleMoves(week, week.sampleSessions, statuses, todayId)
    if (moves.length === 0) return

    autoReschedulingRef.current = true
    void (async () => {
      try {
        const byIndex = new Map(moves.map((m) => [m.sessionIndex, m.toDate]))
        const weeks = activePlan.weeks.map((w) => {
          if (w.weekNumber !== week.weekNumber || !w.sampleSessions) return w
          return { ...w, sampleSessions: w.sampleSessions.map((s, i) => (byIndex.has(i) ? { ...s, date: byIndex.get(i)! } : s)) }
        })
        const ref = doc(db!, `users/${user!.uid}/trainingPlans/${activePlan.id}`)
        try {
          await updateDoc(ref, { weeks })
          const describe = (m: typeof moves[number]) =>
            `${m.title} (${format(new Date(`${m.fromDate}T00:00:00`), 'dd/MM')} → ${format(new Date(`${m.toDate}T00:00:00`), 'dd/MM')})`
          toast({
            title: moves.length > 1 ? 'Séances manquées reprogrammées' : 'Séance manquée reprogrammée',
            description: moves.map(describe).join(' · '),
          })
        } catch {
          errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { weeks } }))
        }
      } finally {
        autoReschedulingRef.current = false
      }
    })()
    // Même discipline que l'effet de recalibration ci-dessus : activePlan
    // change d'identité à chaque snapshot Firestore (même un no-op) —
    // dépendre de l'objet complet redéclencherait cet effect en boucle.
    // autoReschedulingRef + le déplacement lui-même (qui fait disparaître le
    // statut 'missed' au prochain rendu, puisque la date change) sont les
    // vraies gardes, pas ce tableau de dépendances.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlan?.id, activePlan?.weeks.length, todayId, isLoadingPlan, planActivities.isLoading])

  // ── Plan glissant sur 7 jours — chantier "repenser planification/séances/
  // feedback" (pièce A), version légère ──────────────────────────────────
  //
  // Retour utilisateur : "si cela est modifié a tout moment, on part sur 7
  // jours glissant de plan et disponibilité, a chaque changement on
  // recalibre." Reséquencement MÉCANIQUE INSTANTANÉ (jamais un appel IA —
  // voir recalibrateRollingWindow, training-plan-types.ts), déclenché quand
  // weeklyAvailabilityMinutes change RÉELLEMENT (pas à chaque montage/
  // snapshot Firestore, sinon toute ouverture de l'onglet redéclencherait un
  // reséquencement sans qu'aucune disponibilité n'ait bougé) — prevAvailabilityRef
  // capture la valeur précédente pour ne comparer qu'un vrai changement, et
  // le premier rendu (ref encore `undefined`) sert seulement de référence,
  // sans jamais reséquencer sur un simple chargement de page.
  const prevAvailabilityRef = useRef<string | undefined>(undefined)
  const rollingRecalibratingRef = useRef(false)
  useEffect(() => {
    if (!activePlan || isLoadingPlan || planActivities.isLoading || trainingPreferences.isLoading) return
    const availability = trainingPreferences.data?.weeklyAvailabilityMinutes
    // Signature stable indépendante de l'identité de tableau (un nouveau
    // snapshot Firestore recrée un nouveau tableau à chaque lecture même à
    // contenu identique) — seul un vrai changement de valeurs doit déclencher.
    const signature = availability ? JSON.stringify(availability) : undefined
    const previous = prevAvailabilityRef.current
    prevAvailabilityRef.current = signature
    // Pas de disponibilité configurée (curseurs jamais touchés) — même garde
    // que useGenerateWeekSessions (hasConfiguredAvailability), rien à
    // recalibrer sur une préférence qui n'existe pas. Première lecture
    // (previous encore undefined) — capture la référence sans reséquencer,
    // voir le commentaire ci-dessus.
    const hasConfiguredAvailability = !!availability && availability.length === 7 && availability.some((m) => m > 0)
    if (!hasConfiguredAvailability || previous === undefined || previous === signature) return
    if (rollingRecalibratingRef.current) return

    const weeksInput: RollingWeekInput[] = activePlan.weeks
      .filter((w) => !!w.sampleSessions?.length)
      .map((w) => ({
        week: w,
        sessions: w.sampleSessions!,
        completionStatuses: w.sampleSessions!.map((s, i) => getSessionCompletion(w, s, i).status),
      }))
    if (weeksInput.length === 0) return

    const { updatedSessionsByWeek, moves, oversizedSessions } = recalibrateRollingWindow(
      weeksInput,
      availability as WeekdayAvailabilityMinutes,
      todayId
    )
    if (updatedSessionsByWeek.size === 0) return

    rollingRecalibratingRef.current = true
    void (async () => {
      try {
        const weeks = activePlan.weeks.map((w) => {
          const updated = updatedSessionsByWeek.get(w.weekNumber)
          return updated ? { ...w, sampleSessions: updated } : w
        })
        const ref = doc(db!, `users/${user!.uid}/trainingPlans/${activePlan.id}`)
        try {
          await updateDoc(ref, { weeks })
          const describe = (m: (typeof moves)[number]) =>
            `${m.title} (${format(new Date(`${m.fromDate}T00:00:00`), 'dd/MM')} → ${format(new Date(`${m.toDate}T00:00:00`), 'dd/MM')})`
          toast({
            title: 'Plan réajusté à la nouvelle disponibilité',
            description: moves.map(describe).join(' · '),
          })
          if (oversizedSessions.length > 0) {
            toast({
              title: oversizedSessions.length > 1 ? 'Certaines séances ne rentrent plus dans le temps disponible' : 'Une séance ne rentre plus dans le temps disponible',
              description: `${oversizedSessions.map((o) => o.title).join(', ')} — régénérez la semaine pour ajuster leur contenu.`,
            })
          }
        } catch {
          errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { weeks } }))
        }
      } finally {
        rollingRecalibratingRef.current = false
      }
    })()
    // Même discipline que les deux effets ci-dessus : ne dépendre que des
    // signaux qui font réellement foi (le signature de disponibilité captée
    // dans prevAvailabilityRef, pas l'identité de activePlan/planActivities
    // qui change à chaque snapshot Firestore même sans changement réel).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlan?.id, activePlan?.weeks.length, trainingPreferences.data?.weeklyAvailabilityMinutes, trainingPreferences.isLoading, todayId, isLoadingPlan, planActivities.isLoading])

  // ── Ajustement IA quotidien de la fenêtre glissante — chantier "plan
  // préparé d'avance + ajustement quotidien" (voir training-plan-types.ts/
  // rolling-window-adjustment-flow.ts pour le détail complet du mécanisme)
  // ────────────────────────────────────────────────────────────────────────
  //
  // Retour utilisateur : "quotidiennement je veux que le plan ajuste les 7
  // prochains jours d'exercice en fonction des données de santé collectées
  // et de tout autre indicateur." Déclenché UNE FOIS PAR JOUR à l'ouverture
  // de l'onglet (même discipline "automatique mais documenté" que les deux
  // effets ci-dessus) — jamais au clic, jamais une deuxième fois le même
  // jour : `lastRollingAdjustmentDate` est posé même quand rien n'a changé
  // (candidats vides, échec, ou "changed: false" partout), sinon ce
  // mécanisme redéclencherait un appel IA à chaque réouverture du même
  // jour. Distinct de l'effet mécanique ci-dessus (bin-packing pur, jamais
  // d'appel IA, déclenché par un changement de disponibilité) — les deux
  // coexistent, celui-ci tourne en plus, une fois par jour.
  const dailyAiAdjustmentRef = useRef(false)
  useEffect(() => {
    if (!user || !db || !activePlan || isLoadingPlan || planActivities.isLoading) return
    if (lifestyle.isLoading || weatherPrefs.isLoading || memory.isLoading) return
    if (activePlan.lastRollingAdjustmentDate === todayId) return
    if (dailyAiAdjustmentRef.current) return

    const weeksInput: RollingWeekInput[] = activePlan.weeks
      .filter((w) => !!w.sampleSessions?.length)
      .map((w) => ({
        week: w,
        sessions: w.sampleSessions!,
        completionStatuses: w.sampleSessions!.map((s, i) => getSessionCompletion(w, s, i).status),
      }))

    dailyAiAdjustmentRef.current = true
    void (async () => {
      try {
        const ref = doc(db, `users/${user.uid}/trainingPlans/${activePlan.id}`)
        const markRanToday = async (extra: Record<string, unknown> = {}) => {
          try {
            await updateDoc(ref, { lastRollingAdjustmentDate: todayId, ...extra })
          } catch {
            errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { lastRollingAdjustmentDate: todayId, ...extra } }))
          }
        }

        const { candidates, fixed } = buildRollingAdjustmentContext(weeksInput, todayId)
        if (candidates.length === 0) {
          // Rien à relire ce jour-là (aucune séance vélo pas-encore-
          // réalisée dans la fenêtre) — jamais un appel IA pour rien, mais
          // la date se pose quand même pour ne pas re-vérifier à chaque
          // réouverture de cette même journée.
          await markRanToday()
          return
        }

        const windowDates = rollingWindowDates(todayId)
        const goalsInWindow = goalsWithinWindow(memory.goals, windowDates).map((g) => {
          const anchor = goalAnchorDate(g) as string
          const daysUntil = Math.round((new Date(`${anchor}T00:00:00`).getTime() - new Date(`${todayId}T00:00:00`).getTime()) / 86_400_000)
          return { eventName: g.eventName, kind: resolvedGoalKind(g), daysUntil, targetOutcome: g.targetOutcome }
        })

        // Lieu habituel (Réglages) — absent = pas de météo réelle, le flow
        // raisonne alors sans ce signal plutôt que d'en inventer un.
        const homeLocation = weatherPrefs.data?.homeLocation
        const weatherByDate = homeLocation ? await fetchWeatherForecastDays(homeLocation, windowDates) : []

        const result = await adjustRollingWindow({
          today: todayId,
          candidates,
          fixed,
          training: athlete.isConfigured && athlete.data ? {
            ctl: athlete.data.ctl,
            atl: athlete.data.atl,
            tsb: athlete.data.tsb,
            ftp: athlete.data.ftp,
            weightKg: athlete.data.weight,
          } : undefined,
          // Même fenêtre/source que use-daily-workout.ts (summarizeRecentSessions,
          // 7 jours) — planActivities couvre déjà toute la durée du plan,
          // aucun nouveau fetch pour ce signal.
          recentSessions: summarizeRecentSessions(planActivities.data, todayId, 7, athlete.data?.ftp),
          // Même construction que generate() ci-dessus (buildRecoveryContext,
          // recovery-context.ts) — un seul calcul, pas une deuxième copie.
          recovery: buildRecoveryContext(lifestyle.latest, governor.signals.hrvTrend, governor.signals.restingHR, lifestyle.readiness),
          weatherByDate: weatherByDate.length > 0 ? weatherByDate.map((w) => ({ date: w.date, temperatureCelsius: w.temperatureCelsius, windSpeedKmh: w.windSpeedKmh, conditions: w.conditions })) : undefined,
          goalsInWindow: goalsInWindow.length > 0 ? goalsInWindow : undefined,
          weeklyAvailabilityMinutes: trainingPreferences.data?.weeklyAvailabilityMinutes as number[] | undefined,
        })

        if (!result.ok) {
          // Échec réseau/parsing — marque quand même la date : retenter à
          // chaque rendu de la même journée n'aiderait pas plus qu'attendre
          // demain, et éviterait de marteler l'appel IA en boucle sur une
          // clé invalide ou un service indisponible.
          await markRanToday()
          return
        }

        // Retour utilisateur : "l'agent devrait coacher l'utilisateur en lui
        // disant s'il y a des problèmes avec son plan ou ses activités
        // actuelles" — ce flow produit déjà verdict/summary/recommendation
        // (contrat de sortie coach) pour expliquer SON ajustement ; posé ici
        // comme bilan du jour, jamais un deuxième appel IA juste pour ça.
        const dailyCoachNote: TrainingPlanDoc['dailyCoachNote'] = {
          date: todayId,
          verdict: result.data.verdict,
          summary: result.data.summary,
          recommendation: result.data.recommendation,
        }

        const { updatedSessionsByWeek, applied } = applyRollingWindowAdjustments(weeksInput, result.data.adjustments, todayId)
        if (updatedSessionsByWeek.size === 0) {
          // "changed: false" partout — résultat NORMAL et ATTENDU la
          // plupart du temps (voir le prompt du flow), jamais un toast pour
          // rien. Le bilan coach reste posé : "rien à ajuster" n'empêche pas
          // d'avoir un avis à partager (ex. "la charge reste soutenable").
          await markRanToday({ dailyCoachNote })
          return
        }

        const weeks = activePlan.weeks.map((w) => {
          const updated = updatedSessionsByWeek.get(w.weekNumber)
          return updated ? { ...w, sampleSessions: updated } : w
        })
        await markRanToday({ weeks, dailyCoachNote })
        const describe = (a: (typeof applied)[number]) =>
          a.fromDate === a.toDate
            ? `${a.title} (contenu ajusté)`
            : `${a.title} (${format(new Date(`${a.fromDate}T00:00:00`), 'dd/MM')} → ${format(new Date(`${a.toDate}T00:00:00`), 'dd/MM')})`
        toast({
          title: applied.length > 1 ? 'Plan ajusté pour les prochains jours' : 'Séance ajustée pour les prochains jours',
          description: applied.map(describe).join(' · '),
        })
      } finally {
        dailyAiAdjustmentRef.current = false
      }
    })()
    // Même discipline que les deux effets ci-dessus : ne dépendre que des
    // signaux qui font réellement foi — lastRollingAdjustmentDate (posé au
    // premier run, succès ou échec) est la vraie garde contre un
    // redéclenchement, pas l'identité de activePlan qui change à chaque
    // snapshot Firestore même sans changement réel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlan?.id, activePlan?.lastRollingAdjustmentDate, activePlan?.weeks.length, todayId, isLoadingPlan, planActivities.isLoading, lifestyle.isLoading, weatherPrefs.isLoading, memory.isLoading])

  /** Pushes one plan-week sample session to Intervals.icu on a chosen date — same event path as "Proposition du jour", with a date-independent externalId so re-picking the date moves rather than duplicates the entry. */
  const sendSessionToIntervals = useCallback(async (
    session: PlanWeekSession,
    weekNumber: number,
    sessionIndex: number,
    dateId: string
  ): Promise<boolean> => {
    if (!activePlan) return false
    if (!creds?.intervalsAthleteId || !creds?.intervalsApiKey) {
      toast({ variant: 'destructive', title: 'Intervals.icu non connecté', description: 'Renseignez vos identifiants dans Réglages.' })
      return false
    }
    const key = `${weekNumber}-${sessionIndex}`
    setSendingSessionKey(key)
    try {
      const externalId = planSessionExternalId(activePlan.id, weekNumber, sessionIndex)
      const event = buildWorkoutEventPayload(session, dateId, externalId)
      const res = await fetch('/api/intervals/events', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-intervals-athlete-id': creds.intervalsAthleteId,
          'x-intervals-api-key': creds.intervalsApiKey,
        },
        body: JSON.stringify(event),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || `Erreur ${res.status}`)
      }
      toast({ title: 'Envoyé sur Intervals.icu', description: `${session.title} — ${format(new Date(`${dateId}T00:00:00`), 'dd/MM/yyyy')}` })
      return true
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Erreur inconnue'
      toast({ variant: 'destructive', title: "Échec de l'envoi", description: message })
      return false
    } finally {
      setSendingSessionKey(null)
    }
  }, [activePlan, creds, toast])

  return {
    activePlan,
    isLoadingPlan,
    isGenerating,
    goals: memory.goals,
    isLoadingGoals: memory.isLoading,
    generate,
    archivePlan,
    generateWeekSessions,
    generatingSessionsForWeek,
    moveSessionDate,
    adjustSessionForLocation,
    addStrengthExercise,
    addStrengthExerciseSet,
    adjustingLocationKey,
    getSessionCompletion,
    sendSessionToIntervals,
    sendingSessionKey,
    canSendToIntervals,
    recalibrateNow,
    isRecalibrating,
    // Retour utilisateur : "un visual de l'activité (avec zone de
    // puissance/couleurs)" — vue calendrier (plan-week-calendar.tsx).
    // Réexpose les activités déjà chargées pour la recalibration
    // (planActivities) plutôt que de les re-fetcher : IntervalsProvider
    // déduplique déjà l'appel réseau sous-jacent (voir CLAUDE.md), donc un
    // deuxième useActivities() sur la même fenêtre ne coûterait rien de
    // plus — mais autant réutiliser ce que ce hook a déjà en main.
    activities: planActivities.data,
    athleteFtp: athlete.data?.ftp,
  }
}
