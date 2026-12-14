"use client"

// ── "Proposition du jour" — glue between the AI flow, Coach Memory,
// Intervals.icu form data, and Firestore ──────────────────────────────
//
// One proposal per calendar day (users/{uid}/workoutProposals/{yyyy-MM-dd}),
// overwritten on regenerate. Generation reuses the same context sources as
// the recovery-insight flow (buildCoachContext, governor, kJ budget) plus
// fresh CTL/ATL/TSB, the last 7 days of completed sessions, and last
// night's sleep/HRV/readiness (useLifestyleData — same merged auto-synced
// Intervals.icu + manual series Vie & Santé shows), so the suggestion
// reflects the same "form" the rest of the app already computes — not a
// second, disconnected notion of readiness.

import { useCallback, useMemo, useState } from 'react'
import { collection, doc, query, setDoc, updateDoc, where, serverTimestamp } from 'firebase/firestore'
import { format, subDays } from 'date-fns'
import { useUser, useFirestore, useCollection, useDoc, useMemoFirebase } from '@/firebase'
import { useToast } from '@/hooks/use-toast'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import { useAthlete, useActivities } from '@/hooks/use-intervals'
import { useCoachMemory } from './use-coach-memory'
import { useGovernor } from './use-governor'
import { useKJBudget } from './use-kj-budget'
import { usePowerCurve } from './use-power-curve'
import { fitEnduranceCurve, type PowerRecord } from '@/domain/cycling/metrics/endurance'
import { fitCriticalPower } from '@/domain/cycling/metrics/criticalPower'
import { buildCoachContext } from './coach-context'
import { dailyWorkoutRecommendation, type DailyWorkoutRecommendationOutput } from '@/ai/flows/daily-workout-recommendation-flow'
import { dailyStrengthRecommendation, type DailyStrengthRecommendationOutput } from '@/ai/flows/daily-strength-recommendation-flow'
import { clampAvailableMinutes, summarizeRecentSessions, buildWorkoutEventPayload, signalToTrendLabel } from './daily-workout-types'
import { currentPlanWeek, planSessionExternalId, matchSessionCompletion, findWeekStrengthSession, withExerciseAdded, withExerciseSetsAdjusted, clampDateToWeek, type PlanWeek, type SessionCompletion, type PlanWeekSessionWithValidation } from './training-plan-types'
import type { StrengthExercise } from '@/ai/flows/strength-exercise-schema'
import { recentStrengthSessionPatterns } from './strength-session-plan-types'
import { validateStrengthSession, describeBlockedStrengthChecks, MAX_STRENGTH_GENERATION_ATTEMPTS } from '@/domain/cycling/validation/strengthSessionValidator'
import { useGenerateWeekSessions } from './use-generate-week-sessions'
import { useLifestyleData } from '@/components/lifestyle/use-lifestyle-data'
import { buildRecoveryNotes } from '@/components/lifestyle/lifestyle-types'
import { useWeatherPreferences } from './use-weather-preferences'
import { notifyGenerationReady } from './notify-generation-ready'
import { createBackgroundJob, completeBackgroundJob, failBackgroundJob } from './background-jobs'
import { describeActionDispatchError } from '@/lib/utils'

interface IntervalsCredentialsDoc {
  intervalsAthleteId?: string
  intervalsApiKey?: string
}

export interface StoredRide {
  location: string
  departureDateTime: string
}

/** Lien vers la séance du plan dont CETTE proposition est l'ajustement — voir todaysPlanSession ci-dessous. Absent quand la proposition a été générée librement (pas de séance planifiée aujourd'hui). */
interface PlanSessionRef {
  planId: string
  weekNumber: number
  sessionIndex: number
}

interface StoredWorkoutProposal {
  userId: string
  availableMinutes: number
  proposal: DailyWorkoutRecommendationOutput
  sentToIntervals?: boolean
  ride?: StoredRide | null
  /** Choix explicite intérieur/extérieur de l'athlète (retour utilisateur), indépendant de la météo — absent (undefined) sur une proposition générée avant cet ajout, traité comme "extérieur" par défaut. */
  indoorRequested?: boolean
  /**
   * Retour utilisateur : "le plan d'entrainement ne devrais t il pas etre
   * figé avec les seances par jour ?" — capturé au moment de la
   * génération (pas recalculé à l'envoi) pour que sendToIntervals utilise
   * le MÊME externalId que la séance du Plan (planSessionExternalId),
   * plutôt que dailyWorkoutExternalId : envoyer depuis "Aujourd'hui" et
   * envoyer depuis l'onglet Plan doivent mettre à jour le MÊME événement
   * calendrier, jamais en créer deux pour la même séance. Absent quand
   * proposal.adjustedFromPlan est false (génération libre).
   */
  planSessionRef?: PlanSessionRef
}

const SESSIONS_WINDOW_DAYS = 7

export function useDailyWorkout() {
  const { user } = useUser()
  const db = useFirestore()
  const { toast } = useToast()
  const athlete = useAthlete()
  const memory = useCoachMemory()
  const governor = useGovernor()
  const budget = useKJBudget(governor.status, athlete.data?.weight)
  // Same merged (auto-synced Intervals.icu + manual) daily series as Vie &
  // Santé — a bad night should measurably change today's proposal, not
  // just the training-load side of the decision.
  const lifestyle = useLifestyleData()
  // Seuil personnel de vent (/settings) — "a ride moves indoors when rain
  // or wind passes your own limit" (texte d'un ami, voir CLAUDE.md).
  const weatherPrefs = useWeatherPreferences()
  const powerCurve = usePowerCurve()
  const powerRecords = [powerCurve.data?.shortRecord, powerCurve.data?.mediumRecord, powerCurve.data?.longRecord].filter((r): r is PowerRecord => !!r)
  const enduranceIndex = fitEnduranceCurve(powerRecords)?.enduranceIndex ?? null
  const criticalPowerModel = fitCriticalPower(powerRecords)

  const todayId = useMemo(() => format(new Date(), 'yyyy-MM-dd'), [])
  const sessionsOldest = useMemo(() => format(subDays(new Date(), SESSIONS_WINDOW_DAYS), 'yyyy-MM-dd'), [])
  const recentActivities = useActivities(sessionsOldest, todayId)

  const proposalRef = useMemoFirebase(() => {
    if (!user || !db) return null
    return doc(db, `users/${user.uid}/workoutProposals/${todayId}`)
  }, [db, user, todayId])
  const { data: stored, isLoading: loadingStored } = useDoc<StoredWorkoutProposal>(proposalRef)

  // The active mid/long-term plan, if any — so today's proposal fits the
  // current phase/focus instead of being generated in a vacuum (see
  // training-plan-types.ts / training-plan-generation-flow.ts).
  const activePlanQuery = useMemoFirebase(() => {
    if (!user || !db) return null
    return query(collection(db, `users/${user.uid}/trainingPlans`), where('status', '==', 'active'))
  }, [db, user])
  const { data: activePlans } = useCollection<{ weeks: PlanWeek[] }>(activePlanQuery)
  const activePlan = activePlans?.[0]
  const planWeek = useMemo(() => {
    return activePlan ? currentPlanWeek(activePlan.weeks, todayId) : null
  }, [activePlan, todayId])

  // Retour utilisateur : "le plan d'entrainement ne devrais t il pas etre
  // figé avec les seances par jour ?" — une fois le plan daté
  // (assignSessionDates, training-plan-types.ts), la séance CONCRÈTE déjà
  // prévue aujourd'hui, si elle existe. `sessionKind` absent (semaine mise
  // en cache avant l'introduction de ce champ) traité comme "cycling" par
  // défaut, même convention que training-plan-tab.tsx.
  const todaysPlanSession = useMemo(() => {
    const index = planWeek?.sampleSessions?.findIndex((s) => s.date === todayId) ?? -1
    if (!planWeek?.sampleSessions || index < 0) return null
    return { session: planWeek.sampleSessions[index], index, weekNumber: planWeek.weekNumber, planId: activePlan?.id }
  }, [planWeek, todayId, activePlan?.id])
  const todaysPlanSessionIsStrength = todaysPlanSession?.session.sessionKind === 'strength'

  // Retour utilisateur : "avec le webhook on devrait pouvoir pousser les
  // activités réalisées sur la carte du jour" — rapproche la séance vélo
  // du plan datée aujourd'hui à une vraie activité Intervals.icu du même
  // jour (matchSessionCompletion, déjà utilisée par l'onglet Plan — même
  // heuristique par date, pas de logique dupliquée), à partir des
  // activités déjà fetchées ci-dessus pour summarizeRecentSessions (aucune
  // lecture supplémentaire). `null` (jamais deviné) sans séance vélo
  // prévue aujourd'hui — la musculation a son propre chemin de complétion
  // (strengthSessionLogs), sans équivalent ici.
  const todaysCompletion: SessionCompletion | null = useMemo(() => {
    if (!todaysPlanSession || todaysPlanSessionIsStrength) return null
    const cyclingActivities = recentActivities.data.map((a) => ({
      id: a.id,
      startDate: (a.start_date_local ?? '').slice(0, 10),
      durationMinutes: a.moving_time != null ? a.moving_time / 60 : 0,
    }))
    return matchSessionCompletion(todaysPlanSession.session, todaysPlanSession.weekNumber, todaysPlanSession.index, todayId, cyclingActivities, [])
  }, [todaysPlanSession, todaysPlanSessionIsStrength, recentActivities.data, todayId])

  // Retour utilisateur, indirect : découvert en construisant l'aperçu de
  // séance prévue de la page Cyclisme (performance-bento.tsx) — depuis la
  // séparation Aujourd'hui/Plan en deux onglets, la génération auto de la
  // semaine courante (voir CLAUDE.md "Génération automatique de la semaine
  // courante") ne se déclenchait plus que depuis l'onglet Plan, jamais
  // depuis "Aujourd'hui" (le nouvel onglet par défaut). generateWeekSessions
  // partagé avec use-training-plan.ts (voir use-generate-week-sessions.ts)
  // — aucune lecture supplémentaire, toutes les dépendances (mémoire,
  // budget, gouverneur, indices de puissance, athlète) sont déjà chargées
  // ci-dessus pour l'appel dailyWorkoutRecommendation de ce hook.
  const { generateWeekSessions, generatingSessionsForWeek } = useGenerateWeekSessions({
    user, db, activePlan, memory, budget, governor, enduranceIndex, criticalPowerModel, athlete,
  })

  // Intervals credentials — read directly rather than through IntervalsProvider,
  // which deliberately doesn't expose the raw athleteId/apiKey past its own
  // proxy-fetch boundary (see use-intervals.tsx's useIntervalsCredentials).
  const credsRef = useMemoFirebase(() => {
    if (!user || !db) return null
    return doc(db, `users/${user.uid}/settings/intervals`)
  }, [db, user])
  const { data: creds } = useDoc<IntervalsCredentialsDoc>(credsRef)
  const canSendToIntervals = !!creds?.intervalsAthleteId && !!creds?.intervalsApiKey

  const [isGenerating, setIsGenerating] = useState(false)
  const [isSending, setIsSending] = useState(false)
  const [isSendingPlanSession, setIsSendingPlanSession] = useState(false)
  const [isGeneratingStrength, setIsGeneratingStrength] = useState(false)

  const generate = useCallback(async (
    rawMinutes: number,
    ride?: StoredRide,
    indoorRequested?: boolean
  ): Promise<DailyWorkoutRecommendationOutput | null> => {
    if (!user || !db) return null
    const availableMinutes = clampAvailableMinutes(rawMinutes)
    setIsGenerating(true)
    // Chantier "ça peut tourner en arrière-plan ?" (background-job-types.ts).
    const jobId = await createBackgroundJob(db, user.uid, 'daily-workout', 'Proposition du jour')
    try {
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

      const result = await dailyWorkoutRecommendation({
        date: todayId,
        availableMinutes,
        training: athlete.isConfigured && athlete.data ? {
          ctl: athlete.data.ctl,
          atl: athlete.data.atl,
          tsb: athlete.data.tsb,
          rampRate: athlete.data.rampRate,
          ftp: athlete.data.ftp,
          weightKg: athlete.data.weight,
        } : undefined,
        recentSessions: summarizeRecentSessions(recentActivities.data, todayId, SESSIONS_WINDOW_DAYS, athlete.data?.ftp),
        planWeek: planWeek ? {
          weekNumber: planWeek.weekNumber,
          phase: planWeek.phase,
          focus: planWeek.focus,
          targetWeeklyMinutes: planWeek.targetWeeklyMinutes,
        } : undefined,
        // Retour utilisateur : "le plan d'entrainement ne devrais t il pas
        // etre figé avec les seances par jour ?" — la séance CONCRÈTE déjà
        // prévue aujourd'hui (voir todaysPlanSession ci-dessus), pour que
        // le flow l'ajuste plutôt que d'en composer une nouvelle. Une
        // séance strength (todaysPlanSessionIsStrength) n'a pas de sens
        // pour ce flow (cycling-only) — court-circuitée côté UI à la
        // place (daily-workout-tab.tsx), jamais envoyée ici. Un
        // structuredWorkout manquant (séance mise en cache avant ce champ)
        // dégrade silencieusement vers la génération libre habituelle.
        plannedSession: (!todaysPlanSessionIsStrength && todaysPlanSession?.session.structuredWorkout) ? {
          title: todaysPlanSession.session.title,
          sportType: todaysPlanSession.session.sportType,
          durationMinutes: todaysPlanSession.session.durationMinutes,
          structuredWorkout: todaysPlanSession.session.structuredWorkout,
        } : undefined,
        recovery: lifestyle.latest ? {
          sleepHours: lifestyle.latest.sleepHours,
          sleepQuality: lifestyle.latest.sleepQuality,
          hrv: lifestyle.latest.hrv,
          // Tendances réelles 7j vs 28j (même calcul que le gouverneur, voir
          // signalToTrendLabel) — retour utilisateur : ne pas laisser le
          // modèle deviner une "baisse" à partir d'une seule valeur brute.
          hrvTrend: signalToTrendLabel(governor.signals.hrvTrend),
          restingHR: lifestyle.latest.restingHR,
          restingHRTrend: signalToTrendLabel(governor.signals.restingHR),
          readiness: lifestyle.readiness ?? undefined,
          recoveryNotes: buildRecoveryNotes(lifestyle.latest),
        } : undefined,
        coachContext,
        // ride n'est jamais fourni quand indoorRequested est vrai (voir
        // daily-workout-tab.tsx : les champs lieu/heure sont masqués en
        // intérieur, aucune météo à aller chercher) — indoorRequested seul
        // suffit à déclencher l'adaptation home trainer côté flow.
        ride: indoorRequested ? undefined : ride,
        indoorRequested,
        windLimitKmh: weatherPrefs.data?.windLimitKmh,
      })
      if (!result.ok) {
        await failBackgroundJob(db, user.uid, jobId, result.error)
        toast({ variant: 'destructive', title: "L'IA n'a pas pu générer de séance", description: result.error })
        return null
      }
      const proposal = result.data

      const ref = doc(db, `users/${user.uid}/workoutProposals/${todayId}`)
      const data: StoredWorkoutProposal & { createdAt: unknown } = {
        userId: user.uid,
        availableMinutes,
        proposal,
        sentToIntervals: false,
        ride: indoorRequested ? null : (ride ?? null),
        indoorRequested: indoorRequested ?? false,
        createdAt: serverTimestamp(),
      }
      // Capturé ici (pas recalculé à l'envoi) — voir PlanSessionRef ci-dessus.
      if (proposal.adjustedFromPlan && todaysPlanSession?.planId) {
        data.planSessionRef = { planId: todaysPlanSession.planId, weekNumber: todaysPlanSession.weekNumber, sessionIndex: todaysPlanSession.index }
      }
      try {
        await setDoc(ref, data)
        await completeBackgroundJob(db, user.uid, jobId)
        void notifyGenerationReady(user, 'Proposition du jour prête', proposal.title, '/cycling')
      } catch {
        await failBackgroundJob(db, user.uid, jobId, 'Écriture Firestore refusée')
        errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'create', requestResourceData: data }))
      }

      return proposal
    } catch (e) {
      await failBackgroundJob(db, user.uid, jobId, describeActionDispatchError(e))
      toast({ variant: 'destructive', title: "L'IA n'a pas pu générer de séance", description: describeActionDispatchError(e) })
      return null
    } finally {
      setIsGenerating(false)
    }
  }, [user, db, memory.injuries, memory.lifestyle, memory.goals, memory.rememberedFacts, budget.realized, budget.target, budget.baseline, budget.trend, budget.exceedsThresholdKJPerKg, governor.status, governor.trainingLoad, governor.signals.hrvTrend, governor.signals.restingHR, enduranceIndex, criticalPowerModel, todayId, athlete.isConfigured, athlete.data, recentActivities.data, planWeek, todaysPlanSession, todaysPlanSessionIsStrength, lifestyle.latest, lifestyle.readiness, weatherPrefs.data, toast])

  const sendToIntervals = useCallback(async (proposal: DailyWorkoutRecommendationOutput): Promise<boolean> => {
    if (!creds?.intervalsAthleteId || !creds?.intervalsApiKey) {
      toast({ variant: 'destructive', title: 'Intervals.icu non connecté', description: 'Renseignez vos identifiants dans Réglages.' })
      return false
    }
    setIsSending(true)
    try {
      // Retour utilisateur : "lien entre plan et sorties" — quand cette
      // proposition est un ajustement d'une séance déjà prévue par le
      // plan (planSessionRef, capturé à la génération), on réutilise le
      // MÊME externalId que la séance du Plan (planSessionExternalId) —
      // l'envoi met à jour l'événement calendrier existant plutôt que
      // d'en créer un deuxième pour la même journée. Sinon, l'externalId
      // par défaut (dailyWorkoutExternalId, dans buildWorkoutEventPayload).
      const externalId = stored?.planSessionRef
        ? planSessionExternalId(stored.planSessionRef.planId, stored.planSessionRef.weekNumber, stored.planSessionRef.sessionIndex)
        : undefined
      const event = buildWorkoutEventPayload(proposal, todayId, externalId)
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

      if (user && db) {
        const ref = doc(db, `users/${user.uid}/workoutProposals/${todayId}`)
        await updateDoc(ref, { sentToIntervals: true, sentAt: serverTimestamp() }).catch(() => {
          errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { sentToIntervals: true } }))
        })
      }

      toast({ title: 'Envoyé sur Intervals.icu', description: `${proposal.title} — ${format(new Date(), 'dd/MM/yyyy')}` })
      return true
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Erreur inconnue'
      toast({ variant: 'destructive', title: "Échec de l'envoi", description: message })
      return false
    } finally {
      setIsSending(false)
    }
  }, [creds, user, db, todayId, stored?.planSessionRef, toast])

  // Retour utilisateur, capture d'écran à l'appui : "que le bouton soit
  // simplement envoi vers intervals ou proposer une alternative" — la
  // séance du plan est déjà entièrement définie (title/durée/
  // structuredWorkout), donc l'envoyer directement plutôt que de d'abord
  // passer par un aller-retour IA (generate()) pour la "recopier". Même
  // mécanisme que sendSessionToIntervals (use-training-plan.ts, bouton
  // "Envoyer" de l'onglet Plan) : le MÊME externalId (planSessionExternalId)
  // que la séance du Plan, pour que l'envoi depuis Aujourd'hui et depuis
  // l'onglet Plan mettent à jour LE MÊME événement calendrier, jamais deux
  // pour la même journée. "Proposer une séance alternative" reste le seul
  // chemin qui passe encore par l'IA (formulaire temps/lieu/heure).
  const sendPlanSessionDirectly = useCallback(async (): Promise<boolean> => {
    if (!todaysPlanSession?.planId) return false
    if (!creds?.intervalsAthleteId || !creds?.intervalsApiKey) {
      toast({ variant: 'destructive', title: 'Intervals.icu non connecté', description: 'Renseignez vos identifiants dans Réglages.' })
      return false
    }
    setIsSendingPlanSession(true)
    try {
      const externalId = planSessionExternalId(todaysPlanSession.planId, todaysPlanSession.weekNumber, todaysPlanSession.index)
      const event = buildWorkoutEventPayload(todaysPlanSession.session, todayId, externalId)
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
      toast({ title: 'Envoyé sur Intervals.icu', description: `${todaysPlanSession.session.title} — ${format(new Date(), 'dd/MM/yyyy')}` })
      return true
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Erreur inconnue'
      toast({ variant: 'destructive', title: "Échec de l'envoi", description: message })
      return false
    } finally {
      setIsSendingPlanSession(false)
    }
  }, [todaysPlanSession, creds, todayId, toast])

  // Retour utilisateur : "reintegrer la possibilité de... proposer une
  // seance de muscu (bien sur qui viendrais s'imbriquer dans le plan)" —
  // génère UNE séance de musculation pour aujourd'hui (dailyStrengthRecommendation,
  // distinct de planWeekSessions qui compose 1-3 séances pour toute une
  // semaine) et l'embarque directement dans sampleSessions de la semaine du
  // plan en cours — jamais une séance flottante en dehors du plan. Ajoutée
  // (pas insérée en tête) pour ne jamais perturber todaysPlanSession
  // ci-dessus (findIndex sur date === todayId) : la séance vélo déjà
  // présente reste la première trouvée à cette date, cette nouvelle séance
  // muscu devient une deuxième entrée du même jour — le modèle de données
  // du plan le permet déjà (voir sessionsForNext7Days, training-plan-
  // types.ts, qui .filter() par date plutôt que .find()).
  //
  // `existingIndex` (optionnel) : régénérer une séance déjà ajoutée cette
  // session (le "Régénérer" de daily-workout-tab.tsx) REMPLACE l'entrée à
  // cet index plutôt que d'en ajouter une deuxième.
  const generateStrengthSession = useCallback(async (
    existingIndex?: number
  ): Promise<{ session: PlanWeekSessionWithValidation; weekNumber: number; index: number } | null> => {
    if (!user || !db || !activePlan || !planWeek) return null
    setIsGeneratingStrength(true)
    // Chantier "ça peut tourner en arrière-plan ?" (background-job-types.ts)
    // — couvre toute la boucle de retry S05 ci-dessous, pas une seule tentative.
    const jobId = await createBackgroundJob(db, user.uid, 'daily-workout-strength', 'Proposition de séance de musculation')
    try {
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

      // Volume indicatif : reprend la séance muscu déjà prévue cette
      // semaine par le plan si une existe (findWeekStrengthSession, même
      // helper que le toggle Vélo/Salle) — sinon le modèle choisit une
      // durée raisonnable lui-même (voir le flow).
      const existingWeekStrength = findWeekStrengthSession(planWeek)
      // +1 pour inclure les séances déjà générées CETTE semaine (celle
      // qu'on ajoute vient s'ajouter à leur suite) — recentStrengthSessionPatterns
      // filtre strictement < beforeWeekNumber.
      const previousStrengthPatterns = recentStrengthSessionPatterns(activePlan.weeks, planWeek.weekNumber + 1)

      const existingSessions = planWeek.sampleSessions ?? []
      // Séances muscu déjà présentes cette semaine, celle qu'on régénère
      // (existingIndex) exclue de son propre décompte pour ne pas se
      // compter deux fois.
      const strengthSessionsThisWeek = existingSessions.filter((s, i) => s.sessionKind === 'strength' && i !== existingIndex).length + 1

      // Retour utilisateur, verbatim, capture d'écran à l'appui : "Toutes
      // les séances proposées doivent respecter les principes" — après une
      // séance "principale" générée à seulement 1/6 patterns couverts
      // malgré le renforcement du prompt (STRENGTH_SESSION_VALIDATION_GUIDANCE
      // règle 1, voir CLAUDE.md). Une instruction de prompt seule reste une
      // préférence que le modèle peut ignorer — jamais une garantie. Boucle
      // de retry côté code : tant que la vérification déterministe S05
      // (validateStrengthSession, jamais une auto-évaluation du modèle)
      // BLOQUE la séance, on rappelle le flow avec le détail exact de la
      // violation en feedback, jusqu'à MAX_STRENGTH_GENERATION_ATTEMPTS
      // tentatives. Si la dernière tentative reste bloquée malgré tout, on
      // le dit honnêtement (toast) plutôt que de présenter silencieusement
      // une séance non conforme comme si de rien n'était — le badge
      // "Séance incomplète" existant (plan-session-detail.tsx) reste visible
      // sur le résultat final.
      let output: DailyStrengthRecommendationOutput['session'] | null = null
      let strengthValidation: ReturnType<typeof validateStrengthSession> | null = null
      let retryFeedback: string | undefined
      for (let attempt = 1; attempt <= MAX_STRENGTH_GENERATION_ATTEMPTS; attempt++) {
        const result = await dailyStrengthRecommendation({
          date: todayId,
          weekNumber: planWeek.weekNumber,
          phase: planWeek.phase,
          focus: planWeek.focus,
          suggestedDurationMinutes: existingWeekStrength?.session.durationMinutes,
          recentStrengthPatterns: previousStrengthPatterns,
          training: athlete.isConfigured && athlete.data ? {
            ctl: athlete.data.ctl,
            atl: athlete.data.atl,
            tsb: athlete.data.tsb,
            ftp: athlete.data.ftp,
            weightKg: athlete.data.weight,
          } : undefined,
          recovery: lifestyle.latest ? {
            sleepHours: lifestyle.latest.sleepHours,
            sleepQuality: lifestyle.latest.sleepQuality,
            hrv: lifestyle.latest.hrv,
            hrvTrend: signalToTrendLabel(governor.signals.hrvTrend),
            restingHR: lifestyle.latest.restingHR,
            restingHRTrend: signalToTrendLabel(governor.signals.restingHR),
            readiness: lifestyle.readiness ?? undefined,
            recoveryNotes: buildRecoveryNotes(lifestyle.latest),
          } : undefined,
          coachContext,
          retryFeedback,
        })
        if (!result.ok) {
          await failBackgroundJob(db, user.uid, jobId, result.error)
          toast({ variant: 'destructive', title: "L'IA n'a pas pu proposer de séance de musculation", description: result.error })
          return null
        }
        output = result.data.session
        strengthValidation = validateStrengthSession({
          session: {
            sessionType: output.sessionType,
            strengthPhase: output.strengthPhase,
            durationMinutes: output.durationMinutes,
            exercises: output.strengthExercises,
          },
          previousSessionsPatterns: previousStrengthPatterns,
          weeklyCyclingHours: planWeek.targetWeeklyMinutes / 60,
          cyclingPhase: planWeek.phase,
          strengthSessionsThisWeek,
          hoursBeforeNextKeySession: null,
        })
        if (strengthValidation.overallVerdict !== 'blocked') break
        retryFeedback = describeBlockedStrengthChecks(strengthValidation)
        if (attempt === MAX_STRENGTH_GENERATION_ATTEMPTS) {
          toast({ variant: 'destructive', title: 'Séance de musculation générée mais incomplète', description: `Après ${MAX_STRENGTH_GENERATION_ATTEMPTS} tentatives, le coach IA n'a pas réussi à respecter entièrement la grille S05 (${retryFeedback}) — vérifiez le point de vigilance avant de l'utiliser.` })
        }
      }
      if (!output || !strengthValidation) {
        await failBackgroundJob(db, user.uid, jobId, 'Aucune proposition valide')
        return null
      }

      const newSession: PlanWeekSessionWithValidation = {
        sessionKind: 'strength',
        sportType: 'WeightTraining',
        title: output.title,
        durationMinutes: output.durationMinutes,
        intensityLabel: output.intensityLabel,
        rationale: output.rationale,
        sessionType: output.sessionType,
        strengthPhase: output.strengthPhase,
        strengthExercises: output.strengthExercises,
        strengthValidation,
        date: todayId,
      }

      const targetIndex = existingIndex ?? existingSessions.length
      const updatedSessions = existingIndex != null
        ? existingSessions.map((s, i) => (i === targetIndex ? newSession : s))
        : [...existingSessions, newSession]

      const weeks = activePlan.weeks.map((w) =>
        w.weekNumber === planWeek.weekNumber ? { ...w, sampleSessions: updatedSessions } : w
      )
      const ref = doc(db, `users/${user.uid}/trainingPlans/${activePlan.id}`)
      try {
        await updateDoc(ref, { weeks })
      } catch {
        await failBackgroundJob(db, user.uid, jobId, 'Écriture Firestore refusée')
        errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { weeks } }))
        return null
      }
      await completeBackgroundJob(db, user.uid, jobId)
      void notifyGenerationReady(user, 'Séance de musculation prête', output.title, '/cycling')
      return { session: newSession, weekNumber: planWeek.weekNumber, index: targetIndex }
    } catch (e) {
      await failBackgroundJob(db, user.uid, jobId, describeActionDispatchError(e))
      toast({ variant: 'destructive', title: "L'IA n'a pas pu proposer de séance de musculation", description: describeActionDispatchError(e) })
      return null
    } finally {
      setIsGeneratingStrength(false)
    }
  }, [user, db, activePlan, planWeek, todayId, memory.injuries, memory.lifestyle, memory.goals, memory.rememberedFacts, budget.realized, budget.target, budget.baseline, budget.trend, budget.exceedsThresholdKJPerKg, governor.status, governor.trainingLoad, governor.signals.hrvTrend, governor.signals.restingHR, enduranceIndex, criticalPowerModel, athlete.isConfigured, athlete.data, lifestyle.latest, lifestyle.readiness, toast])

  // Retour utilisateur : "il faudrait pouvoir rajouter des exercices, et
  // des tour pour chaque exercice dans la musculation" — AVANT de démarrer
  // le suivi en direct (le pendant EN DIRECT vit dans
  // live-strength-session-view.tsx, un état local jamais réécrit ici).
  // Mêmes deux mutateurs qu'use-training-plan.ts (moveSessionDate/
  // adjustSessionForLocation) : mapper sur weeks via les helpers purs de
  // training-plan-types.ts, updateDoc, jamais une deuxième structure de
  // mutation pour éditer une séance du plan.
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
   * "Déplacer" sur la carte séance muscu d'Aujourd'hui (StrengthSessionCard,
   * daily-workout-tab.tsx — restructuration lifecycle-ui-reference.html) —
   * même mécanique que moveSessionDate (use-training-plan.ts, onglet Plan),
   * jamais une deuxième logique de déplacement : clampDateToWeek borne la
   * nouvelle date aux limites de la semaine en cours, puis un simple
   * updateDoc sur sampleSessions[sessionIndex].date.
   */
  const moveStrengthSessionDate = useCallback(async (weekNumber: number, sessionIndex: number, newDate: string): Promise<boolean> => {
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

  return {
    stored: stored?.proposal ?? null,
    storedAvailableMinutes: stored?.availableMinutes ?? null,
    storedRide: stored?.ride ?? null,
    storedIndoorRequested: stored?.indoorRequested ?? false,
    sentToIntervals: stored?.sentToIntervals ?? false,
    planWeek,
    // Retour utilisateur : "le plan d'entrainement ne devrais t il pas
    // etre figé avec les seances par jour ?" — permet à daily-workout-tab.tsx
    // de court-circuiter la génération IA pour une séance strength (voir
    // todaysPlanSessionIsStrength ci-dessus) et d'ouvrir directement le
    // suivi en direct/la saisie rétroactive existants, plutôt que de
    // forcer cette séance à travers un flow pensé pour le vélo.
    todaysPlanSession,
    todaysPlanSessionIsStrength,
    todaysCompletion,
    recovery: lifestyle.latest ? { ...lifestyle.latest, readiness: lifestyle.readiness } : null,
    isLoadingStored: loadingStored,
    isGenerating,
    isSending,
    isSendingPlanSession,
    canSendToIntervals,
    generate,
    sendToIntervals,
    sendPlanSessionDirectly,
    generateStrengthSession,
    isGeneratingStrength,
    addStrengthExercise,
    addStrengthExerciseSet,
    moveStrengthSessionDate,
    generateWeekSessions,
    generatingSessionsForWeek,
  }
}
