"use client"

// ── Génère les séances type d'une semaine du plan — extrait de
// use-training-plan.ts pour être réutilisable ailleurs.
//
// Jusqu'ici seul useTrainingPlan() (onglet Plan) savait générer
// week.sampleSessions, via un effect local à training-plan-tab.tsx qui
// déclenchait l'auto-génération de la semaine COURANTE à l'ouverture de
// l'onglet. Depuis la séparation Aujourd'hui/Plan en deux onglets (voir
// CLAUDE.md "Aujourd'hui et Plan redéfusionnés"), un athlète qui n'ouvre
// que "Aujourd'hui" ne déclenche plus jamais cette génération — sa
// "séance prévue" reste indéfiniment absente tant qu'il ne visite pas
// l'onglet Plan séparément, symptôme découvert en construisant l'aperçu
// de séance prévue de la page Cyclisme (voir performance-bento.tsx).
//
// Ce hook prend en paramètre les données déjà chargées par l'appelant
// (mémoire coach, budget kJ, gouverneur, indices de puissance, athlète)
// plutôt que de les refetch lui-même — use-training-plan.ts ET
// use-daily-workout.ts les ont chacun DÉJÀ pour leur propre appel IA
// (Plan/Proposition du jour), donc les brancher toutes les deux sur ce
// hook partagé n'introduit aucune lecture Firestore/Intervals.icu
// supplémentaire, seulement une génération réellement déclenchable depuis
// les deux onglets plutôt qu'un seul.

import { useCallback, useState } from 'react'
import { doc, updateDoc } from 'firebase/firestore'
import type { Firestore } from 'firebase/firestore'
import type { User } from 'firebase/auth'
import { format } from 'date-fns'
import { useToast } from '@/hooks/use-toast'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import { buildCoachContext } from './coach-context'
import { planWeekSessions } from '@/ai/flows/plan-week-sessions-flow'
import {
  assignSessionDates,
  assignSessionDatesByAvailability,
  stripWeekdayMentions,
  goalDaysWithinWeek,
  buildGoalDayFallbackSession,
  type PlanWeek,
  type PlanGoalForDayAnchor,
  type PlanWeekSessionWithValidation,
  type WeekdayAvailabilityMinutes,
} from './training-plan-types'
import { applyPreRaceIntensityGuard } from './plan-calendar-types'
import { goalAnchorDate, resolvedGoalKind, GOAL_KIND_LABELS } from './coach-memory-types'
import { recentStrengthSessionPatterns } from './strength-session-plan-types'
import { validateStrengthSession, describeBlockedStrengthChecks, MAX_STRENGTH_GENERATION_ATTEMPTS } from '@/domain/cycling/validation/strengthSessionValidator'
import { notifyGenerationReady } from './notify-generation-ready'
import { createBackgroundJob, completeBackgroundJob, failBackgroundJob } from './background-jobs'
import { describeActionDispatchError } from '@/lib/utils'
import { useTrainingPreferences } from './use-training-preferences'
import type { useCoachMemory } from './use-coach-memory'
import type { useKJBudget } from './use-kj-budget'
import type { useGovernor } from './use-governor'
import type { useAthlete } from '@/hooks/use-intervals'
import type { CriticalPowerModel } from '@/domain/cycling/metrics/criticalPower'

interface GenerateWeekSessionsDeps {
  user: User | null | undefined
  db: Firestore | null | undefined
  /** Seuls id/weeks sont lus ici — n'importe quel plan actif chargé par l'appelant (StoredPlan de use-training-plan.ts, ou la forme plus légère de use-daily-workout.ts) satisfait cette forme. */
  activePlan: { id: string; weeks: PlanWeek[] } | null | undefined
  memory: ReturnType<typeof useCoachMemory>
  budget: ReturnType<typeof useKJBudget>
  governor: ReturnType<typeof useGovernor>
  enduranceIndex: number | null
  criticalPowerModel: CriticalPowerModel | null
  athlete: ReturnType<typeof useAthlete>
}

export function useGenerateWeekSessions(deps: GenerateWeekSessionsDeps) {
  const { user, db, activePlan, memory, budget, governor, enduranceIndex, criticalPowerModel, athlete } = deps
  const { toast } = useToast()
  const [generatingSessionsForWeek, setGeneratingSessionsForWeek] = useState<number | null>(null)
  // Disponibilité hebdomadaire par jour — chantier Frive/Join. Lu ici
  // (plutôt que threadé via `deps`) car ce hook est déjà le seul point
  // d'appel de l'assignation de date (assignSessionDates), donc le point
  // naturel où décider QUELLE stratégie d'assignation utiliser.
  const trainingPrefs = useTrainingPreferences()

  const generateWeekSessions = useCallback(async (week: PlanWeek): Promise<boolean> => {
    if (!user || !db || !activePlan) return false
    setGeneratingSessionsForWeek(week.weekNumber)
    // Chantier "ça peut tourner en arrière-plan ?" (background-job-types.ts)
    // — la plus lente des 5 générations couvertes (jusqu'à
    // MAX_STRENGTH_GENERATION_ATTEMPTS appels IA en cascade) : le job
    // couvre TOUTE la boucle de retry ci-dessous, pas une seule tentative.
    const jobId = await createBackgroundJob(db, user.uid, 'week-sessions', `Semaine ${week.weekNumber} — régénération`, '/plan')
    try {
      const coachContext = buildCoachContext({
        today: format(new Date(), 'yyyy-MM-dd'),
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

      // Historique musculation (S05, règle hip-hinge) — calculé une seule
      // fois, réutilisé à la fois pour informer le modèle (recentStrengthPatterns)
      // et pour la validation déterministe post-génération ci-dessous.
      const previousStrengthPatterns = recentStrengthSessionPatterns(activePlan.weeks, week.weekNumber)

      // Retour utilisateur : "tu dois avoir le pic le 14 mars avec si
      // possible meme une proposition de rythme / duree / effort... tu dois
      // clairement noter les jours de courses/camp." Les objectifs datés
      // dont le jour J tombe dans CETTE semaine sont calculés une seule
      // fois ici — réutilisés pour (a) informer l'IA, qui peut proposer un
      // rythme/effort fondé sur les vraies infos disponibles, et (b)
      // garantir déterministiquement, après génération, que ce jour est
      // réservé et clairement marqué même si l'IA échoue à le faire.
      const datedGoalsForDayAnchor: PlanGoalForDayAnchor[] = memory.goals
        .filter((g) => goalAnchorDate(g) != null)
        .map((g) => ({
          eventName: g.eventName,
          anchorDate: goalAnchorDate(g) as string,
          // Retour utilisateur, suite directe : "develop le day by day
          // camp... pour en tirer le meilleur" — endDate (camp uniquement)
          // permet à goalDaysWithinWeek() d'expanser un camp multi-jours en
          // une occurrence PAR JOUR (voir goalDayOccurrences,
          // training-plan-types.ts) plutôt que seulement son jour de
          // début ; absent/sans effet pour une course/cyclosportive.
          endDate: g.endDate,
          kind: resolvedGoalKind(g),
          distanceKm: g.distanceKm,
          elevationM: g.elevationM,
          researchProfile: g.researchProfile,
          researchDifficulty: g.researchDifficulty,
          researchTrainingDemands: g.researchTrainingDemands,
          researchFinishDefinition: g.researchFinishDefinition,
        }))
      const goalDaysThisWeek = goalDaysWithinWeek(week, datedGoalsForDayAnchor)

      // Retour utilisateur, verbatim, capture d'écran à l'appui : "Toutes
      // les séances proposées doivent respecter les principes" — après
      // qu'une séance "principale" à 1/6 patterns couverts (donc
      // `overallVerdict: 'blocked'`) a malgré tout été proposée telle
      // quelle, malgré le renforcement du prompt (STRENGTH_SESSION_
      // VALIDATION_GUIDANCE règle 1, voir CLAUDE.md). Une instruction de
      // prompt seule reste une préférence que le modèle peut ignorer —
      // jamais une garantie. Boucle de retry côté code, bornée à
      // MAX_STRENGTH_GENERATION_ATTEMPTS : tant que la vérification
      // déterministe S05 (validateStrengthSession, jamais une
      // auto-évaluation du modèle) BLOQUE la séance de musculation
      // générée, on rappelle le flow (semaine entière, cycling inclus —
      // pas de génération partielle possible) avec le détail exact de la
      // violation en feedback. Si la dernière tentative reste bloquée
      // malgré tout, on le dit honnêtement (toast) plutôt que de
      // présenter silencieusement une séance non conforme comme si de
      // rien n'était — le badge "Séance incomplète" existant
      // (plan-session-detail.tsx) reste visible sur le résultat final.
      let retryFeedback: string | undefined
      for (let attempt = 1; attempt <= MAX_STRENGTH_GENERATION_ATTEMPTS; attempt++) {
        const result = await planWeekSessions({
          weekNumber: week.weekNumber,
          phase: week.phase,
          focus: week.focus,
          targetWeeklyMinutes: week.targetWeeklyMinutes,
          // ?? undefined : PlanWeek.targetStrengthMinutes/notes admettent `null`
          // depuis le correctif du schéma de sortie de trainingPlanGeneration
          // (voir training-plan-types.ts) — jamais réellement stocké `null` en
          // pratique (mergePlanWeeks filtre déjà ce cas), juste un type plus
          // large à ce point. planWeekSessions n'accepte que `number|undefined`.
          targetStrengthMinutes: week.targetStrengthMinutes ?? undefined,
          recentStrengthPatterns: previousStrengthPatterns,
          notes: week.notes ?? undefined,
          goalDays: goalDaysThisWeek.length > 0
            ? goalDaysThisWeek.map((g) => ({
                eventName: g.eventName,
                kindLabel: GOAL_KIND_LABELS[g.kind],
                distanceKm: g.distanceKm,
                elevationM: g.elevationM,
                researchProfile: g.researchProfile,
                researchDifficulty: g.researchDifficulty,
                researchTrainingDemands: g.researchTrainingDemands,
                researchFinishDefinition: g.researchFinishDefinition,
                campDayIndex: g.campDayIndex,
                campDayCount: g.campDayCount,
              }))
            : undefined,
          training: athlete.isConfigured && athlete.data ? {
            ctl: athlete.data.ctl,
            atl: athlete.data.atl,
            tsb: athlete.data.tsb,
            ftp: athlete.data.ftp,
            weightKg: athlete.data.weight,
          } : undefined,
          coachContext,
          retryFeedback,
        })
        if (!result.ok) {
          await failBackgroundJob(db, user.uid, jobId, result.error)
          toast({ variant: 'destructive', title: "L'IA n'a pas pu générer les séances de la semaine", description: result.error })
          return false
        }

        // Retour utilisateur : "une séance qui ne les respecte pas ne doit
        // jamais être proposée comme séance 'complète'" — vérification
        // déterministe (S05, strengthSessionValidator.ts) attachée à chaque
        // séance de musculation générée, jamais une auto-évaluation du
        // modèle. hoursBeforeNextKeySession reste `null` : les séances de
        // CETTE semaine n'ont pas encore de date à ce stade (assignSessionDates
        // tourne juste après, voir plus bas) et croiser le timing avec une
        // séance clé d'une AUTRE semaine du plan n'est pas câblé — voir
        // checkTimingBeforeKeySession.
        const strengthSessionsThisWeek = result.data.sessions.filter((s) => s.sessionKind === 'strength').length
        // Capturé pendant le .map() plutôt que retrouvé après coup via
        // .find() : les séances "cycling" ne portent PAS du tout la clé
        // strengthValidation (jamais même `undefined` — Firestore
        // updateDoc rejette les valeurs undefined explicites), donc le
        // tableau résultant a un type union que .find() ne peut pas
        // sonder proprement pour cette clé.
        let blockedFeedback: string | undefined
        const sessionsWithValidation = result.data.sessions.map((rawSession) => {
          // Garde-fou déterministe contre un jour de semaine fictif dans le
          // titre (voir stripWeekdayMentions, training-plan-types.ts) — les
          // dates ne sont attribuées QU'APRÈS cette boucle, le modèle n'a
          // donc aucune information réelle sur le jour que cette séance
          // occupera.
          const session = { ...rawSession, title: stripWeekdayMentions(rawSession.title) }
          if (session.sessionKind !== 'strength' || !session.strengthPhase) return session
          const strengthValidation = validateStrengthSession({
            session: {
              sessionType: session.sessionType ?? 'principale',
              strengthPhase: session.strengthPhase,
              durationMinutes: session.durationMinutes,
              exercises: session.strengthExercises ?? [],
            },
            previousSessionsPatterns: previousStrengthPatterns,
            weeklyCyclingHours: week.targetWeeklyMinutes / 60,
            cyclingPhase: week.phase,
            strengthSessionsThisWeek,
            hoursBeforeNextKeySession: null,
          })
          if (strengthValidation.overallVerdict === 'blocked') {
            blockedFeedback = describeBlockedStrengthChecks(strengthValidation)
          }
          return { ...session, strengthValidation }
        })

        if (blockedFeedback) {
          retryFeedback = blockedFeedback
          if (attempt < MAX_STRENGTH_GENERATION_ATTEMPTS) continue
          toast({ variant: 'destructive', title: 'Séances de la semaine générées mais musculation incomplète', description: `Après ${MAX_STRENGTH_GENERATION_ATTEMPTS} tentatives, le coach IA n'a pas réussi à respecter entièrement la grille S05 pour la séance de musculation (${retryFeedback}) — vérifiez le point de vigilance avant de l'utiliser.` })
        }

        // Retour utilisateur : "le plan d'entrainement ne devrais t il pas
        // etre figé avec les seances par jour ?" — chaque séance type obtient
        // une date déterministe (jamais confiée à l'IA, voir
        // distributeWeekdayOffsets) dès sa génération, plutôt qu'un
        // sélecteur de date libre non persisté au moment de l'envoi.
        //
        // Retour utilisateur (chantier Frive/Join) : "définir la
        // disponibilité sur la semaine me paraît intéressant" — quand
        // l'athlète a configuré au moins un jour de disponibilité non-nul,
        // les séances sont distribuées selon cette vraie disponibilité
        // (assignSessionDatesByAvailability) plutôt que l'étalement
        // mécanique. Jamais l'inverse : un athlète qui n'a pas encore touché
        // les curseurs (tous à 0, ou champ absent) garde le comportement
        // existant à l'identique — pas de changement de comportement pour
        // qui n'a pas opté dans cette préférence.
        // Retour utilisateur : "tu dois clairement noter les jours de
        // courses/camp" — les séances marquées isGoalDay par l'IA (voir
        // goalDays plus haut) sont séparées des séances normales AVANT le
        // bin-packing ci-dessous, pour que leur date soit TOUJOURS celle
        // réelle de l'objectif (jamais choisie par l'algorithme de date) et
        // pour que les séances normales ne puissent jamais atterrir sur ce
        // même jour (reservedDates). Zip par INDEX contre goalDaysThisWeek
        // (même patron que mergePlanWeeks) — jamais par contenu/titre —
        // avec repli sur buildGoalDayFallbackSession() si l'IA en a produit
        // moins que d'objectifs réellement présents cette semaine : le jour
        // reste marqué et daté correctement même quand l'IA échoue à
        // produire une proposition de rythme/effort.
        const aiGoalDaySessions = sessionsWithValidation.filter((s) => s.isGoalDay)
        const regularSessions = sessionsWithValidation.filter((s) => !s.isGoalDay)
        const finalGoalDaySessions: PlanWeekSessionWithValidation[] = goalDaysThisWeek.map((goalDay, i) => {
          const aiSession = aiGoalDaySessions[i]
          if (!aiSession) return buildGoalDayFallbackSession(goalDay)
          return {
            ...aiSession,
            isGoalDay: true,
            goalEventName: goalDay.eventName,
            date: goalDay.anchorDate,
            // Même garde que buildGoalDayFallbackSession — jamais une clé
            // explicitement `undefined` écrite ensuite dans Firestore.
            ...(goalDay.campDayIndex != null ? { campDayIndex: goalDay.campDayIndex, campDayCount: goalDay.campDayCount } : {}),
          }
        })
        const reservedDates = new Set(goalDaysThisWeek.map((g) => g.anchorDate))

        const weeklyAvailability = trainingPrefs.data?.weeklyAvailabilityMinutes
        const hasConfiguredAvailability = !!weeklyAvailability && weeklyAvailability.length === 7 && weeklyAvailability.some((m) => m > 0)
        const datedRegularSessions = hasConfiguredAvailability
          ? assignSessionDatesByAvailability(week, regularSessions, weeklyAvailability as WeekdayAvailabilityMinutes, reservedDates)
          : assignSessionDates(week, regularSessions, reservedDates)
        const datedSessions = [...datedRegularSessions, ...finalGoalDaySessions]

        // Retour utilisateur, capture d'écran à l'appui : une séance
        // vélo très intense (classée Seuil/VO2max) tombait la veille d'un
        // objectif daté — aucune des étapes ci-dessus (planWeekSessions,
        // assignSessionDates[ByAvailability]) n'a jamais la date ET le
        // contenu d'un objectif en main au même moment, voir
        // plan-calendar-types.ts pour le détail. Garde-fou déterministe
        // APRÈS que les séances ont leur date réelle : tente une
        // permutation mécanique avec une séance plus facile de la même
        // semaine, sinon ajoute un avertissement honnête aux notes de la
        // semaine plutôt que de laisser passer silencieusement.
        const datedGoals = memory.goals
          .filter((g) => goalAnchorDate(g) != null)
          .map((g) => ({ eventName: g.eventName, anchorDate: goalAnchorDate(g) as string }))
        const intensityGuard = applyPreRaceIntensityGuard(datedSessions, datedGoals)

        if (intensityGuard.swaps.length > 0) {
          toast({
            title: 'Séance(s) replanifiée(s) pour respecter l\'affûtage',
            description: intensityGuard.swaps
              .map((s) => `"${s.hardTitle}" déplacée au ${s.newHardDate} (permutée avec "${s.easyTitle}", désormais le ${s.newEasyDate}) — avant ${s.eventName}.`)
              .join(' '),
          })
        }

        const weeks = activePlan.weeks.map((w) => {
          if (w.weekNumber !== week.weekNumber) return w
          const updated: PlanWeek = { ...w, sampleSessions: intensityGuard.sessions }
          if (intensityGuard.warnings.length > 0) {
            const warningText = intensityGuard.warnings
              .map((wn) => `⚠️ "${wn.title}" (${wn.date}) reste classée intense à J-${wn.daysBeforeGoal} de ${wn.eventName} — aucune séance plus facile disponible cette semaine pour permuter.`)
              .join(' ')
            updated.notes = w.notes ? `${w.notes} ${warningText}` : warningText
          }
          return updated
        })
        const ref = doc(db, `users/${user.uid}/trainingPlans/${activePlan.id}`)
        try {
          await updateDoc(ref, { weeks })
        } catch {
          await failBackgroundJob(db, user.uid, jobId, 'Écriture Firestore refusée')
          errorEmitter.emit('permission-error', new FirestorePermissionError({ path: ref.path, operation: 'update', requestResourceData: { weeks } }))
          return false
        }
        await completeBackgroundJob(db, user.uid, jobId)
        void notifyGenerationReady(user, 'Séances de la semaine prêtes', `Semaine ${week.weekNumber} — nouvelles séances générées`, '/plan')
        return true
      }
      await failBackgroundJob(db, user.uid, jobId, 'Aucune tentative valide')
      return false
    } catch (e) {
      await failBackgroundJob(db, user.uid, jobId, describeActionDispatchError(e))
      toast({ variant: 'destructive', title: "L'IA n'a pas pu générer les séances de la semaine", description: describeActionDispatchError(e) })
      return false
    } finally {
      setGeneratingSessionsForWeek(null)
    }
  }, [user, db, activePlan, memory.injuries, memory.lifestyle, memory.goals, memory.rememberedFacts, budget.realized, budget.target, budget.baseline, budget.trend, budget.exceedsThresholdKJPerKg, governor.status, governor.trainingLoad, enduranceIndex, criticalPowerModel, athlete.isConfigured, athlete.data, trainingPrefs.data, toast])

  return { generateWeekSessions, generatingSessionsForWeek }
}
