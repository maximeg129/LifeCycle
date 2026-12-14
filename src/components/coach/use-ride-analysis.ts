"use client"

// ── "Analyse complète de la sortie" — glue between the single-activity
// Intervals.icu proxy route, the pure stream-crunching in
// ride-analysis-types.ts, the AI flow, and Firestore ────────────────────
//
// One analysis per activity (users/{uid}/rideAnalyses/{activityId}),
// overwritten on "Régénérer" — same overwrite-on-regenerate shape as
// workoutProposals. Lazy: nothing is fetched until generate() is called
// (activityId is passed as null while the dialog is closed), so opening
// the Sorties tab never triggers per-row Intervals.icu calls — only an
// explicit "Analyser" click does.
//
// Chantier "Upgrade AI training-analysis" (niveau coach pro) — étend ce
// hook pour assembler le contexte complet attendu par le nouveau schéma de
// ride-analysis-flow.ts : intervalles auto-détectés, cadence/couple, HR
// lag, courbe de puissance 28j/90j, W′ balance (préférant le modèle de
// puissance d'Intervals.icu quand disponible), contexte de charge (ramp
// rate/monotonie-strain/distribution d'intensité), récupération vs ligne
// de base, signaux de qualité de donnée, score de compliance au plan.
// `useActivities`/`useWellness`/`useFitnessChart` sont appelés avec une
// fenêtre large (97j) — déjà couverte par le contexte Intervals.icu global
// (90/180/180j, use-intervals.tsx) donc AUCUN fetch réseau supplémentaire —
// puis refiltrés ci-dessous relativement à la date DE LA SORTIE analysée
// (pas "aujourd'hui"), pour qu'une analyse régénérée des semaines après la
// sortie reste cohérente. Si la sortie est plus ancienne que cette fenêtre
// globale, ces contextes se réduisent simplement (moins de points, jamais
// une exception) — même discipline "dégrader proprement" que le reste de
// ce fichier.

import { useCallback, useState } from 'react'
import { doc, getDoc, getDocs, collection, query, where, setDoc, serverTimestamp } from 'firebase/firestore'
import { format, subDays } from 'date-fns'
import { useUser, useFirestore, useDoc, useMemoFirebase } from '@/firebase'
import { useToast } from '@/hooks/use-toast'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import { useAthlete, useActivities, useWellness, useFitnessChart } from '@/hooks/use-intervals'
import { useCoachMemory } from '@/components/cycling/use-coach-memory'
import { useGovernor } from '@/components/cycling/use-governor'
import { useKJBudget } from '@/components/cycling/use-kj-budget'
import { usePowerCurve } from '@/components/cycling/use-power-curve'
import { fitEnduranceCurve, type PowerRecord } from '@/domain/cycling/metrics/endurance'
import { fitCriticalPower, computeWPrimeBalance, summarizeWPrimeMatches } from '@/domain/cycling/metrics/criticalPower'
import { buildCoachContext } from '@/components/cycling/coach-context'
import { rideAnalysis, type RideAnalysisOutput, type RideAnalysisInput } from '@/ai/flows/ride-analysis-flow'
import { bestAverageWatts, bestRpe, feelToScore, type IntervalsActivityStream, type IntervalsActivityWithLaps, type IntervalsCalendarEvent } from '@/lib/intervals-api'
import { computeNormalizedPower, computePowerZoneDistribution, computeHrZoneDistribution, computeSplitAnalysis, average, defaultHeadline, detectCorruptedZoneDistribution, type PowerZoneBucket, type HrZoneBucket, type DurabilityRideEntry } from './ride-analysis-types'
import { computeDurabilityProfile, DURABILITY_TEST_DURATIONS_SECONDS } from '@/domain/cycling/metrics/durability'
import { computeDecoupling, type DecouplingResult } from '@/domain/cycling/metrics/decoupling'
import { computePowerZoneDistribution3, type ThreeZoneBucket } from '@/domain/cycling/metrics/zones'
import { computeIntervalAdherence, type IntervalAdherenceResult } from './interval-adherence-types'
import { downsampleRideSeries, type RideChartSeries } from './ride-chart-types'
import { parseStructuredWorkoutProfile } from '@/components/cycling/plan-calendar-types'
import type { PlanWeek } from '@/components/cycling/training-plan-types'
import { sessionsForNext7Days } from '@/components/cycling/training-plan-types'
import { buildTrainingHistorySummary, formatTrainingHistoryForPrompt } from '@/components/cycling/training-history-types'
import {
  computeEfficiencyFactor,
  summarizeEfficiencyTrend,
  comparePowerCurveToBests,
  computeCadenceDistribution,
  computeTorqueProfile,
  computeHrLagSeconds,
  computeRampRate,
  classifyIntensityDistribution,
  summarizeRecoveryMarker,
  detectDataQualityFlags,
  computePlanComplianceScore,
  type RideEfficiencyPoint,
} from '@/domain/cycling/metrics/pro-ride-analysis'
import { notifyGenerationReady } from '@/components/cycling/notify-generation-ready'
import { createBackgroundJob, completeBackgroundJob, failBackgroundJob } from '@/components/cycling/background-jobs'
import { describeActionDispatchError } from '@/lib/utils'

interface IntervalsCredentialsDoc {
  intervalsAthleteId?: string
  intervalsApiKey?: string
}

interface StoredRideAnalysis {
  userId: string
  analysis: RideAnalysisOutput
  // Retour utilisateur, audit des indicateurs Cyclisme : encarts chiffrés
  // "durabilité"/"découplage" dans RideAnalysisDialog, en plus du texte IA.
  // Déjà calculés ci-dessous pour le prompt de rideAnalysis — persistés ici
  // (plutôt que recalculés à chaque ouverture, ce qui exigerait de
  // refetcher les streams) pour que le dialogue les affiche sans re-générer.
  // `null` (jamais `undefined`, que Firestore refuse) si non calculables
  // sur cette sortie (pas de flux watts/FC, ou poids athlète inconnu pour
  // la durabilité).
  durability: DurabilityRideEntry[] | null
  decoupling: DecouplingResult | null
  // Retour utilisateur : "que le coach fasse l'analyse de l'activité par
  // rapport à l'activité prévue... est-ce que les intervalles sont bien
  // respectés". Même raison de persister que durability/decoupling
  // ci-dessus — recalculer exigerait de refetcher les streams ET de
  // relire la séance prévue de ce jour-là. `null` si aucune séance
  // prévue n'a pu être retrouvée pour cette date, ou si computeInterval-
  // Adherence a refusé de produire un résultat (voir sa propre doc).
  plannedWorkout: PlannedWorkoutLike | null
  intervalAdherence: IntervalAdherenceResult | null
  // Restructuration lifecycle-ui-reference.html, écran "Activité (detail)" :
  // graphique puissance/FC avec fenêtres cibles ombrées (RidePowerHrChart).
  // Même raison de persister que durability/decoupling/intervalAdherence
  // ci-dessus — les flux watts/heartrate bruts ne sont jamais conservés
  // (voir plus bas, `watts`/`heartrate`), seule cette version downsamplée
  // (ride-chart-types.ts) l'est. `null` si aucun des deux flux n'avait de
  // données (voir downsampleRideSeries).
  chartSeries: RideChartSeries | null
}

/** Le sous-ensemble d'une séance prévue (proposition IA du jour ou séance type du plan) dont rideAnalysis a besoin — jamais le document entier, qui porte des champs propres à sa propre collection (sentToIntervals, verdict du contrat coach...) sans rapport avec l'analyse d'une sortie. */
interface PlannedWorkoutLike {
  title: string
  durationMinutes: number
  structuredWorkout: string
  /** Numéro de semaine du plan dont cette séance est issue — pour l'eyebrow "PLAN Sn" de l'écran Activité détail (restructuration lifecycle-ui-reference.html). Absent si la proposition a été générée librement (pas de plan actif ce jour-là) ou si aucune des deux sources ci-dessous ne porte cette info. */
  planWeekNumber?: number
}

function toZoneInput(zones: (PowerZoneBucket | HrZoneBucket)[] | null, totalSeconds: number) {
  if (!zones) return undefined
  return zones.map((z) => ({
    zone: z.zone,
    label: z.label,
    minutes: Math.round((z.seconds / 60) * 10) / 10,
    pctOfRide: totalSeconds > 0 ? Math.round((z.seconds / totalSeconds) * 1000) / 10 : 0,
  }))
}

/** Même conversion que toZoneInput, pour le modèle 3 zones (id-based plutôt que zone-number-based). */
function toThreeZoneInput(zones: ThreeZoneBucket[] | null, totalSeconds: number) {
  if (!zones) return undefined
  return zones.map((z) => ({
    id: z.id,
    label: z.label,
    minutes: Math.round((z.seconds / 60) * 10) / 10,
    pctOfRide: totalSeconds > 0 ? Math.round((z.seconds / totalSeconds) * 1000) / 10 : 0,
  }))
}

interface PlannedWorkoutLookup {
  plannedWorkout: PlannedWorkoutLike | null
  /** Les semaines du plan actif, si un plan actif existe — réutilisées pour "prochains jours planifiés" sans deuxième lecture Firestore. */
  activePlanWeeks: PlanWeek[]
}

/**
 * Retrouve la séance PRÉVUE pour la date d'une activité — pour comparer
 * réalisé vs prévu (voir interval-adherence-types.ts). TROIS sources, dans
 * l'ordre de préférence, jamais un deuxième listener Firestore (une seule
 * lecture ponctuelle par source, appelée seulement au clic "Analyser" —
 * même discipline "lazy" que le reste de ce fichier) :
 *
 * 1. `workoutProposals/{date}` — la proposition IA du jour, qui peut avoir
 *    AJUSTÉ la séance type du plan (météo, récupération — voir
 *    "Proposition du jour ajuste le plan" dans CLAUDE.md) : c'est donc la
 *    référence la plus fidèle à ce qui était réellement visé ce jour-là,
 *    quand elle existe.
 * 2. À défaut, la séance type datée ce jour dans le plan actif
 *    (`trainingPlans` où `status == 'active'`, `weeks[].sampleSessions`) —
 *    couvre le cas où l'athlète a envoyé une séance directement depuis
 *    l'onglet Plan sans jamais passer par "Aujourd'hui".
 * 3. À défaut encore, le calendrier Intervals.icu lui-même
 *    (`GET /events`, chantier "Upgrade AI training-analysis") — couvre une
 *    séance planifiée DIRECTEMENT sur Intervals.icu par l'athlète ou un
 *    coach humain, jamais vue par cette app jusqu'ici.
 *
 * `null` si aucune des trois ne donne de script exploitable — jamais une
 * comparaison inventée. Best-effort : une erreur de lecture sur l'une des
 * sources n'interrompt jamais l'analyse elle-même (voir les `catch`
 * silencieux), exactement comme streamsError plus bas dans generate().
 */
async function findPlannedWorkoutForDate(
  db: NonNullable<ReturnType<typeof useFirestore>>,
  uid: string,
  activityDate: string,
  athleteId: string,
  apiKey: string
): Promise<PlannedWorkoutLookup> {
  try {
    const proposalSnap = await getDoc(doc(db, `users/${uid}/workoutProposals/${activityDate}`))
    if (proposalSnap.exists()) {
      const proposalData = proposalSnap.data() as { proposal?: PlannedWorkoutLike; planSessionRef?: { weekNumber: number } }
      const proposal = proposalData.proposal
      if (proposal?.structuredWorkout) {
        return {
          plannedWorkout: {
            title: proposal.title,
            durationMinutes: proposal.durationMinutes,
            structuredWorkout: proposal.structuredWorkout,
            planWeekNumber: proposalData.planSessionRef?.weekNumber,
          },
          activePlanWeeks: [],
        }
      }
    }
  } catch {
    // Best-effort — l'analyse tourne quand même sans comparaison prévu/réalisé.
  }

  let activePlanWeeks: PlanWeek[] = []
  try {
    const planSnap = await getDocs(query(collection(db, `users/${uid}/trainingPlans`), where('status', '==', 'active')))
    activePlanWeeks = (planSnap.docs[0]?.data() as { weeks?: PlanWeek[] } | undefined)?.weeks ?? []
    const week = activePlanWeeks.find((w) => activityDate >= w.startDate && activityDate <= w.endDate)
    const session = week?.sampleSessions?.find((s) => s.date === activityDate && s.sessionKind !== 'strength')
    if (session?.structuredWorkout) {
      return {
        plannedWorkout: { title: session.title, durationMinutes: session.durationMinutes, structuredWorkout: session.structuredWorkout, planWeekNumber: week?.weekNumber },
        activePlanWeeks,
      }
    }
  } catch {
    // Best-effort, même raisonnement que ci-dessus.
  }

  try {
    const res = await fetch(`/api/intervals/events?oldest=${activityDate}&newest=${activityDate}&category=WORKOUT`, {
      headers: { 'x-intervals-athlete-id': athleteId, 'x-intervals-api-key': apiKey },
    })
    if (res.ok) {
      const events: IntervalsCalendarEvent[] = await res.json()
      const event = events.find((e) => e.description && e.start_date_local?.slice(0, 10) === activityDate)
      if (event?.description) {
        return {
          plannedWorkout: { title: event.name || 'Séance planifiée (Intervals.icu)', durationMinutes: event.moving_time != null ? Math.round(event.moving_time / 60) : 0, structuredWorkout: event.description },
          activePlanWeeks,
        }
      }
    }
  } catch {
    // Best-effort — une forme d'endpoint inattendue ne doit jamais casser l'analyse.
  }

  return { plannedWorkout: null, activePlanWeeks }
}

/** activityId: pass null while there's nothing to load yet (e.g. a closed dialog) — avoids an Intervals.icu fetch per row just from the Sorties list rendering. */
export function useRideAnalysis(activityId: string | null) {
  const { user } = useUser()
  const db = useFirestore()
  const { toast } = useToast()
  const athlete = useAthlete()
  const memory = useCoachMemory()
  const governor = useGovernor()
  const budget = useKJBudget(governor.status, athlete.data?.weight)
  // Retour utilisateur : "on utilise tous les indicateurs qu'on a
  // développé précédemment... en croisant le plus de données disponibles"
  // — mêmes 3 records perso déjà stockés (settings/powerCurve), aucun
  // nouveau fetch.
  const powerCurve = usePowerCurve()
  const powerRecords = [powerCurve.data?.shortRecord, powerCurve.data?.mediumRecord, powerCurve.data?.longRecord].filter((r): r is PowerRecord => !!r)
  const enduranceIndex = fitEnduranceCurve(powerRecords)?.enduranceIndex ?? null
  const criticalPowerModel = fitCriticalPower(powerRecords)

  // Fenêtre large (97j) — déjà couverte par le contexte Intervals.icu
  // global (use-intervals.tsx, 90/180/180j), donc AUCUN fetch réseau
  // supplémentaire : chacun de ces 3 hooks ne fait que filtrer des données
  // déjà en mémoire. Refiltrée ci-dessous relativement à la date DE LA
  // SORTIE analysée (voir le commentaire d'en-tête de ce fichier).
  const today = new Date()
  const broadOldest = format(subDays(today, 97), 'yyyy-MM-dd')
  const broadNewest = format(today, 'yyyy-MM-dd')
  const recentActivities = useActivities(broadOldest, broadNewest)
  const recentWellness = useWellness(broadOldest, broadNewest)
  const recentFitness = useFitnessChart(broadOldest, broadNewest)

  const credsRef = useMemoFirebase(() => {
    if (!user || !db) return null
    return doc(db, `users/${user.uid}/settings/intervals`)
  }, [db, user])
  const { data: creds } = useDoc<IntervalsCredentialsDoc>(credsRef)

  const analysisRef = useMemoFirebase(() => {
    if (!user || !db || !activityId) return null
    return doc(db, `users/${user.uid}/rideAnalyses/${activityId}`)
  }, [db, user, activityId])
  const { data: stored, isLoading: isLoadingStored } = useDoc<StoredRideAnalysis>(analysisRef)

  const [isGenerating, setIsGenerating] = useState(false)

  const generate = useCallback(async (): Promise<boolean> => {
    if (!user || !db || !activityId) return false
    if (!creds?.intervalsAthleteId || !creds?.intervalsApiKey) {
      toast({ variant: 'destructive', title: 'Intervals.icu non connecté', description: 'Renseignez vos identifiants dans Réglages.' })
      return false
    }
    setIsGenerating(true)
    // Chantier "ça peut tourner en arrière-plan ?" (background-job-types.ts)
    // — le plus gros schéma de sortie IA de l'app, jamais notifié jusqu'ici.
    const jobId = await createBackgroundJob(db, user.uid, 'ride-analysis', 'Analyse de sortie', '/coach?tab=rides')
    try {
      const res = await fetch(`/api/intervals/activities/${activityId}`, {
        headers: {
          'x-intervals-athlete-id': creds.intervalsAthleteId,
          'x-intervals-api-key': creds.intervalsApiKey,
        },
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || `Erreur ${res.status}`)
      }
      const { activity, streams, streamsError }: { activity: IntervalsActivityWithLaps; streams: IntervalsActivityStream | null; streamsError: string | null } = await res.json()

      // Streams failing is not fatal (the route degrades to `streams: null`
      // rather than failing the whole request) — most commonly a Strava-
      // synced activity whose second-by-second data Intervals.icu itself
      // couldn't pull ("Cannot read Strava activity API", confirmed live —
      // not something this app can work around). The analysis still runs
      // on the activity-level summary fetched above; this is a heads-up,
      // not an error, so it's a plain (non-destructive) toast.
      if (streams == null && streamsError) {
        toast({
          title: 'Détail seconde par seconde indisponible',
          description: activity.source === 'STRAVA'
            ? "Intervals.icu n'a pas pu récupérer le détail de cette sortie synchronisée depuis Strava — l'analyse se base sur les données globales (puissance moyenne, charge, durée...)."
            : "Intervals.icu n'a pas retourné le détail de cette sortie — l'analyse se base sur les données globales (puissance moyenne, charge, durée...).",
        })
      }

      const watts = streams?.watts?.data
      const heartrate = streams?.heartrate?.data
      const cadence = streams?.cadence?.data
      const altitude = streams?.altitude?.data
      const distance = streams?.distance?.data

      const ftp = athlete.data?.ftp ?? null
      // No physiological max HR is surfaced by useAthlete() today — this
      // ride's own recorded max_heartrate is a reasonable per-ride
      // reference for zone bucketing, and it's always available whenever
      // an HR stream is (both come off the same activity).
      const maxHr = activity.max_heartrate ?? null

      const normalizedWatts = watts ? computeNormalizedPower(watts) : null
      const avgWatts = bestAverageWatts(activity)
      const variabilityIndex = normalizedWatts != null && avgWatts != null && avgWatts > 0
        ? Math.round((normalizedWatts / avgWatts) * 100) / 100
        : undefined
      const powerZones = computePowerZoneDistribution(watts, ftp)
      const hrZones = computeHrZoneDistribution(heartrate, maxHr)
      // Distribution 3 zones (R18, Seiler, domain/cycling/metrics/zones.ts)
      // — même flux watts/FTP que powerZones (modèle 7 zones Coggan)
      // ci-dessus, mais un modèle distinct : la cible ~80% basse intensité
      // qu'il permet de vérifier n'a de sens que sur ce modèle-là, jamais
      // sur les 7 zones (voir power-zones-3-zone-distribution-required).
      const threeZoneBuckets = computePowerZoneDistribution3(watts, ftp)
      const split = computeSplitAnalysis(watts)
      const avgCadence = cadence ? average(cadence) ?? undefined : undefined

      // Durabilité (R07/R08/R10, ride-analysis-2-power-profile-by-accumulated-tier)
      // — MMP à chaque palier de travail accumulé franchi PENDANT cette
      // sortie. null sans flux watts ou sans poids athlète connu (le kJ/kg
      // n'est pas calculable sans poids) ; le flow gère déjà l'absence
      // proprement (aucune section durabilité dans le prompt).
      const durabilityProfile = computeDurabilityProfile(watts, athlete.data?.weight)
      const durability = durabilityProfile?.map((t) => ({
        tierKJPerKg: t.tierKJPerKg,
        reached: t.reachedAtSampleIndex != null,
        mmp: Object.entries(t.mmpByDurationSeconds)
          .filter((entry): entry is [string, number] => entry[1] != null)
          .map(([durationSeconds, mmpWatts]) => ({ durationSeconds: Number(durationSeconds), watts: mmpWatts })),
      }))

      // Découplage Pw:HR (R06, ride-analysis-3-decoupling-context) — même
      // flux watts/heartrate déjà récupérés ci-dessus, null si l'une des
      // deux séries manque ou si elles n'ont pas la même longueur.
      const decoupling = watts && heartrate ? computeDecoupling(watts, heartrate) ?? undefined : undefined

      // Graphique Puissance & FC (RidePowerHrChart) — même flux déjà
      // récupéré ci-dessus, réduit (downsampleRideSeries, ride-chart-
      // types.ts) à une série persistable plutôt que de garder les
      // milliers de points bruts.
      const chartSeries = downsampleRideSeries(watts, heartrate)

      const totalSeconds = activity.moving_time ?? watts?.length ?? heartrate?.length ?? 0

      const today = format(new Date(), 'yyyy-MM-dd')
      const activityDate = activity.start_date_local?.slice(0, 10) ?? today

      // ── Chantier "Upgrade AI training-analysis" — nouveau contexte ────

      // Intervalles auto-détectés par Intervals.icu lui-même (voir
      // getActivityWithLaps) — réduits aux champs réellement utiles au
      // prompt, jamais le détail brut (positions d'échantillon...).
      const nativeIntervals = (activity.icu_intervals ?? [])
        .filter((iv) => iv.moving_time != null || iv.elapsed_time != null)
        .map((iv, index) => ({
          index,
          durationSeconds: iv.moving_time ?? iv.elapsed_time ?? 0,
          avgWatts: iv.average_watts ?? null,
          maxWatts: iv.max_watts ?? null,
          avgHeartrate: iv.average_heartrate ?? null,
          maxHeartrate: iv.max_heartrate ?? null,
          avgCadence: iv.average_cadence ?? null,
        }))

      const cadenceDistributionBuckets = computeCadenceDistribution(cadence)
      const cadenceDistribution = cadenceDistributionBuckets
        ?.filter((b) => b.seconds > 0)
        .map((b) => ({ label: b.label, minutes: Math.round((b.seconds / 60) * 10) / 10, pctOfRide: totalSeconds > 0 ? Math.round((b.seconds / totalSeconds) * 1000) / 10 : 0 }))

      const torqueProfileRaw = computeTorqueProfile(watts, cadence, altitude, distance)
      const torqueProfile = torqueProfileRaw
        ? {
            climbAvgTorqueNm: torqueProfileRaw.climbAvgTorqueNm,
            climbAvgCadenceRpm: torqueProfileRaw.climbAvgCadenceRpm,
            climbMinutes: Math.round((torqueProfileRaw.climbSeconds / 60) * 10) / 10,
            flatAvgTorqueNm: torqueProfileRaw.flatAvgTorqueNm,
            flatAvgCadenceRpm: torqueProfileRaw.flatAvgCadenceRpm,
            flatMinutes: Math.round((torqueProfileRaw.flatSeconds / 60) * 10) / 10,
          }
        : undefined

      const hrLagSeconds = computeHrLagSeconds(watts, heartrate) ?? undefined

      const efficiencyFactor = computeEfficiencyFactor(normalizedWatts, activity.average_heartrate) ?? undefined
      const efficiencyHistory: RideEfficiencyPoint[] = recentActivities.data
        .filter((a) => a.start_date_local && a.start_date_local.slice(0, 10) <= activityDate && a.start_date_local.slice(0, 10) >= format(subDays(new Date(`${activityDate}T00:00:00`), 28), 'yyyy-MM-dd'))
        .sort((a, b) => (a.start_date_local ?? '').localeCompare(b.start_date_local ?? ''))
        .map((a) => ({ date: a.start_date_local!.slice(0, 10), efficiencyFactor: computeEfficiencyFactor(a.icu_weighted_avg_watts ?? a.weighted_average_watts, a.average_heartrate) }))
      const efficiencyTrend28d = summarizeEfficiencyTrend(efficiencyHistory) ?? undefined

      // Courbe de puissance 28j/90j vs les MMP "à froid" (palier 0) déjà
      // calculées pour la durabilité — jamais un deuxième calcul de MMP.
      const freshMmp = durabilityProfile?.[0]?.mmpByDurationSeconds
      const freshMmpEntries = freshMmp
        ? DURABILITY_TEST_DURATIONS_SECONDS.filter((d) => freshMmp[d] != null).map((d) => ({ durationSeconds: d, watts: freshMmp[d]! }))
        : []
      let powerCurveComparison: RideAnalysisInput['powerCurveComparison']
      if (freshMmpEntries.length > 0) {
        try {
          const [curve28dRes, curve90dRes] = await Promise.all([
            fetch(`/api/intervals/power-curve?curves=28d`, { headers: { 'x-intervals-athlete-id': creds.intervalsAthleteId, 'x-intervals-api-key': creds.intervalsApiKey } }),
            fetch(`/api/intervals/power-curve?curves=90d`, { headers: { 'x-intervals-athlete-id': creds.intervalsAthleteId, 'x-intervals-api-key': creds.intervalsApiKey } }),
          ])
          const curve28d = curve28dRes.ok ? (await curve28dRes.json())[0] ?? null : null
          const curve90d = curve90dRes.ok ? (await curve90dRes.json())[0] ?? null : null
          powerCurveComparison = [
            ...comparePowerCurveToBests(freshMmpEntries, curve28d).map((c) => ({ ...c, window: '28d' as const })),
            ...comparePowerCurveToBests(freshMmpEntries, curve90d).map((c) => ({ ...c, window: '90d' as const })),
          ]
        } catch {
          // Best-effort — l'analyse tourne sans comparaison à la courbe de référence.
        }
      }

      // W′ balance (R15, modèle intégral de Skiba) — retour utilisateur :
      // "la seule vérité est la FTP définie dans intervals", même soupçon déjà
      // confirmé pour icu_pm_ftp (voir "Fix réel : confusion eFTP" plus haut) —
      // `icu_pm_cp`/`icu_pm_w_prime` viennent du MÊME modèle de puissance
      // Intervals.icu (Morton 3-paramètres), donc du "meilleur effort de CETTE
      // sortie", jamais de toute la courbe de l'athlète comme l'ancien
      // commentaire ici l'affirmait à tort. Préfère désormais le fit STABLE de
      // l'app (`criticalPowerModel`, sur les 3 records personnels suivis dans
      // le temps, déjà borné en plausibilité — voir `fitCriticalPower`) ;
      // le modèle par-sortie Intervals.icu ne sert plus qu'en dernier repli,
      // quand aucun fit app n'est disponible. Null si aucune des deux sources
      // n'a de CP/W′ exploitable.
      let wPrimeBalance: RideAnalysisInput['wPrimeBalance']
      if (watts && watts.length > 0) {
        const cpWPrime = criticalPowerModel
          ? { cpWatts: criticalPowerModel.cpWatts, wPrimeJoules: criticalPowerModel.wPrimeJoules, source: 'app_fit' as const }
          : activity.icu_pm_cp != null && activity.icu_pm_cp > 0 && activity.icu_pm_w_prime != null && activity.icu_pm_w_prime > 0
            ? { cpWatts: activity.icu_pm_cp, wPrimeJoules: activity.icu_pm_w_prime, source: 'intervals_icu_power_model' as const }
            : null
        if (cpWPrime) {
          const balance = computeWPrimeBalance(watts, cpWPrime.cpWatts, cpWPrime.wPrimeJoules)
          const summary = summarizeWPrimeMatches(balance, cpWPrime.wPrimeJoules)
          if (summary) {
            wPrimeBalance = {
              minBalanceJoules: summary.minBalanceJoules,
              minBalancePct: summary.minBalancePct,
              matchesBurned: summary.matchesBurned,
              cpWatts: cpWPrime.cpWatts,
              wPrimeMaxJoules: cpWPrime.wPrimeJoules,
              source: cpWPrime.source,
            }
          }
        }
      }

      // Contexte de charge — ramp rate (fitness chart déjà en mémoire),
      // monotonie/strain (gouverneur, déjà calculé), distribution
      // d'intensité 7j/28j (activités déjà en mémoire, jamais un deuxième
      // fetch de streams historiques).
      const rampRate7dCtl = computeRampRate(recentFitness.data, activityDate, 7)
      const rampRate28dCtl = computeRampRate(recentFitness.data, activityDate, 28)
      const windowActivities = (days: number) => {
        const oldest = format(subDays(new Date(`${activityDate}T00:00:00`), days), 'yyyy-MM-dd')
        return recentActivities.data.filter((act) => act.start_date_local && act.start_date_local.slice(0, 10) >= oldest && act.start_date_local.slice(0, 10) <= activityDate)
      }
      const intensityDistribution7d = classifyIntensityDistribution(windowActivities(7).map((a) => ({ durationMinutes: (a.moving_time ?? 0) / 60, intensity: a.icu_intensity })))
      const intensityDistribution28d = classifyIntensityDistribution(windowActivities(28).map((a) => ({ durationMinutes: (a.moving_time ?? 0) / 60, intensity: a.icu_intensity })))
      const loadContext: RideAnalysisInput['loadContext'] = {
        rampRate7dCtl,
        rampRate28dCtl,
        monotony: governor.trainingLoad?.monotony ?? null,
        strain: governor.trainingLoad?.strain ?? null,
        intensityDistribution7d,
        intensityDistribution28d,
      }

      // Récupération vs ligne de base — wellness déjà en mémoire (contexte
      // global 180j), ancrée sur la date DE LA SORTIE.
      const hrvSeries = recentWellness.data.map((w) => ({ date: w.id, value: w.hrv ?? null }))
      const restingHrSeries = recentWellness.data.map((w) => ({ date: w.id, value: w.restingHR ?? null }))
      const sleepSeries = recentWellness.data.map((w) => ({ date: w.id, value: w.sleepSecs != null ? Math.round((w.sleepSecs / 3600) * 10) / 10 : null }))
      const wellnessToday = recentWellness.data.find((w) => w.id === activityDate)
      const recoveryContext: RideAnalysisInput['recoveryContext'] = {
        hrv: summarizeRecoveryMarker(hrvSeries, activityDate),
        restingHr: summarizeRecoveryMarker(restingHrSeries, activityDate),
        sleepHours: summarizeRecoveryMarker(sleepSeries, activityDate),
        subjectiveToday: wellnessToday
          ? {
              fatigue: wellnessToday.fatigue ?? null,
              soreness: wellnessToday.soreness ?? null,
              stress: wellnessToday.stress ?? null,
              mood: wellnessToday.mood ?? null,
              motivation: wellnessToday.motivation ?? null,
              injury: wellnessToday.injury ?? null,
            }
          : null,
      }

      // Signaux de qualité de donnée — constats sur la DONNÉE, jamais une
      // interprétation physiologique (voir sa propre doc).
      const recentFtpByDate = recentActivities.data
        .filter((a) => a.icu_ftp != null && a.start_date_local)
        .map((a) => ({ date: a.start_date_local!.slice(0, 10), ftp: a.icu_ftp }))
      const recentModelEFtpByDate = recentActivities.data
        .filter((a) => a.icu_pm_ftp != null && a.start_date_local)
        .map((a) => ({ date: a.start_date_local!.slice(0, 10), eftp: a.icu_pm_ftp, intensity: a.icu_intensity }))
      const dataQualityFlags = detectDataQualityFlags({
        watts,
        heartrate,
        cadence,
        recentFtpByDate,
        setFtp: ftp,
        recentModelEFtpByDate,
        referenceDateIso: activityDate,
      })

      // Réalisé vs prévu (interval-adherence-types.ts) — retour utilisateur :
      // "que le coach fasse l'analyse de l'activité par rapport à
      // l'activité prévue... est-ce que les intervalles sont bien
      // respectés". `plannedWorkout` null si aucune séance prévue n'a pu
      // être retrouvée pour cette date (pas de plan actif, jour de repos,
      // proposition non générée) — pas une erreur, juste rien à comparer.
      const { plannedWorkout, activePlanWeeks } = await findPlannedWorkoutForDate(db, user.uid, activityDate, creds.intervalsAthleteId, creds.intervalsApiKey)
      const plannedSteps = plannedWorkout ? parseStructuredWorkoutProfile(plannedWorkout.structuredWorkout) : []
      const intervalAdherence = plannedWorkout ? computeIntervalAdherence(watts, plannedSteps, ftp, heartrate) : null

      const planComplianceScore = plannedWorkout
        ? computePlanComplianceScore({
            plannedDurationMinutes: plannedWorkout.durationMinutes,
            actualDurationMinutes: Math.round((activity.moving_time ?? 0) / 60),
            plannedLoad: null,
            actualLoad: activity.icu_training_load ?? null,
            intervalWithinPct: intervalAdherence && intervalAdherence.steps.length > 0 ? Math.round((intervalAdherence.withinCount / intervalAdherence.steps.length) * 100) : null,
          }) ?? undefined
        : undefined

      // Historique récent (28j, déjà en mémoire) + prochains 7 jours
      // planifiés (même plan actif déjà fetché pour la comparaison prévu/
      // réalisé ci-dessus — jamais une deuxième lecture).
      const recentSessionsText = formatTrainingHistoryForPrompt(buildTrainingHistorySummary(recentActivities.data, ftp, activityDate, 28))
      const next7Days = activePlanWeeks.length > 0 ? sessionsForNext7Days(activePlanWeeks, activityDate) : []
      const next7DaysLines = next7Days.flatMap((day) =>
        day.sessions.map((s) => `  - ${day.date} : ${s.session.title} (${s.session.durationMinutes} min, ${s.session.sessionKind === 'strength' ? 'muscu' : 'vélo'})`)
      )
      const next7DaysPlannedText = next7DaysLines.length > 0 ? next7DaysLines.join('\n') : undefined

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

      // Garde-fou déterministe AVANT tout appel IA (voir ride-analysis-
      // types.ts pour le raisonnement complet) : une distribution
      // majoritairement Z6/Z7 combinée à un RPE bas n'est pas plausible —
      // probable bug de mapping de zone (comme le double-scaling
      // icu_intensity corrigé dans completedRideZone, voir CLAUDE.md)
      // plutôt qu'une vraie sortie extrême. Refuse l'appel plutôt que de
      // laisser le coach IA hériter de données déjà corrompues.
      const zoneSanity = detectCorruptedZoneDistribution(powerZones, bestRpe(activity))
      if (zoneSanity.corrupted) {
        await failBackgroundJob(db, user.uid, jobId, zoneSanity.reason ?? 'Données de zone incohérentes')
        toast({
          variant: 'destructive',
          title: 'Données de zone incohérentes',
          description: `${zoneSanity.reason} Analyse annulée — vérifiez votre FTP réglée et réessayez.`,
        })
        return false
      }

      const result = await rideAnalysis({
        activity: {
          name: activity.name ?? undefined,
          type: activity.type ?? undefined,
          date: activityDate,
          distanceKm: activity.distance != null ? Math.round(activity.distance / 100) / 10 : undefined,
          durationMinutes: activity.moving_time != null ? Math.round(activity.moving_time / 60) : 0,
          avgWatts: avgWatts ?? undefined,
          normalizedWatts: normalizedWatts ?? undefined,
          variabilityIndex,
          avgHeartrate: activity.average_heartrate ?? undefined,
          maxHeartrate: activity.max_heartrate ?? undefined,
          avgCadence,
          elevationGainM: activity.total_elevation_gain ?? undefined,
          trainingLoad: activity.icu_training_load ?? undefined,
          intensity: activity.icu_intensity ?? undefined,
          rpe: bestRpe(activity) ?? undefined,
          feel: feelToScore(activity) ?? undefined,
        },
        powerZones: toZoneInput(powerZones, totalSeconds),
        hrZones: toZoneInput(hrZones, totalSeconds),
        threeZoneDistribution: toThreeZoneInput(threeZoneBuckets, totalSeconds),
        split: split ?? undefined,
        decoupling,
        athlete: athlete.isConfigured && athlete.data ? {
          ftp: athlete.data.ftp,
          ctl: athlete.data.ctl,
          atl: athlete.data.atl,
          tsb: athlete.data.tsb,
        } : undefined,
        durability,
        plannedWorkout: plannedWorkout ?? undefined,
        intervalAdherence: intervalAdherence?.steps,
        coachContext,
        nativeIntervals: nativeIntervals.length > 0 ? nativeIntervals : undefined,
        cadenceDistribution: cadenceDistribution && cadenceDistribution.length > 0 ? cadenceDistribution : undefined,
        torqueProfile,
        hrLagSeconds,
        efficiencyFactor,
        efficiencyTrend28d,
        powerCurveComparison: powerCurveComparison && powerCurveComparison.length > 0 ? powerCurveComparison : undefined,
        wPrimeBalance,
        loadContext,
        recoveryContext,
        dataQualityFlags: dataQualityFlags.length > 0 ? dataQualityFlags : undefined,
        planComplianceScore,
        athleteNotes: activity.description ?? undefined,
        recentSessionsText,
        next7DaysPlannedText,
      })

      if (!result.ok) {
        await failBackgroundJob(db, user.uid, jobId, result.error)
        toast({ variant: 'destructive', title: "L'IA n'a pas pu analyser la sortie", description: result.error })
        return false
      }

      // `headline` est nullable côté schéma (bug réel : un objet JSON
      // volumineux à 8 sections coachDetail peut le sacrifier même après le
      // retry-once de generateJson, voir CLAUDE.md) — jamais stocké null,
      // `defaultHeadline` reprend `summary` (même socle de contrat, requis).
      const analysisWithHeadline = { ...result.data, headline: result.data.headline ?? defaultHeadline(result.data.summary) }

      const ref = doc(db, `users/${user.uid}/rideAnalyses/${activityId}`)
      const data = {
        userId: user.uid,
        analysis: analysisWithHeadline,
        durability: durability ?? null,
        decoupling: decoupling ?? null,
        plannedWorkout: plannedWorkout ?? null,
        intervalAdherence: intervalAdherence ?? null,
        chartSeries: chartSeries ?? null,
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
      void notifyGenerationReady(user, 'Analyse de sortie prête', analysisWithHeadline.headline, '/coach?tab=rides')
      return true
    } catch (e) {
      await failBackgroundJob(db, user.uid, jobId, describeActionDispatchError(e))
      toast({ variant: 'destructive', title: "L'IA n'a pas pu analyser la sortie", description: describeActionDispatchError(e) })
      return false
    } finally {
      setIsGenerating(false)
    }
  }, [user, db, activityId, creds, athlete.data, athlete.isConfigured, memory.injuries, memory.lifestyle, memory.goals, memory.rememberedFacts, budget.realized, budget.target, budget.baseline, budget.trend, budget.exceedsThresholdKJPerKg, governor.status, governor.trainingLoad, enduranceIndex, criticalPowerModel, recentActivities.data, recentWellness.data, recentFitness.data, toast])

  return {
    analysis: stored?.analysis ?? null,
    durability: stored?.durability ?? null,
    decoupling: stored?.decoupling ?? null,
    plannedWorkout: stored?.plannedWorkout ?? null,
    intervalAdherence: stored?.intervalAdherence ?? null,
    chartSeries: stored?.chartSeries ?? null,
    isLoadingStored,
    isGenerating,
    canAnalyze: !!creds?.intervalsAthleteId && !!creds?.intervalsApiKey,
    generate,
  }
}
