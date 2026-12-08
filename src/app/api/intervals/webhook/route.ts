import { NextRequest, NextResponse } from 'next/server';
import { format, subDays } from 'date-fns';
import { adminFirestore } from '@/lib/firebase-admin';
import { sendPushNotification } from '@/lib/push-notifications';
import { IntervalsService, bestAverageWatts, bestRpe, feelToScore, type IntervalsActivity } from '@/lib/intervals-api';
import { buildCoachContext, type CoachContextInjury, type CoachContextGoal, type CoachContextLifestyle } from '@/components/cycling/coach-context';
import { rideAnalysis, type RideAnalysisInput } from '@/ai/flows/ride-analysis-flow';
import { parseStructuredWorkoutProfile } from '@/components/cycling/plan-calendar-types';
import { computeIntervalAdherence, type IntervalAdherenceResult } from '@/components/coach/interval-adherence-types';
import type { PlanWeek } from '@/components/cycling/training-plan-types';
import { sessionsForNext7Days, currentPlanWeek } from '@/components/cycling/training-plan-types';
import { buildDebriefSummaryForPrompt } from '@/components/coach/ride-debrief-types';
import { coachChat } from '@/ai/flows/coach-chat-flow';
import { Timestamp } from 'firebase-admin/firestore';
import { computeNormalizedPower, average, defaultHeadline, type DurabilityRideEntry } from '@/components/coach/ride-analysis-types';
import { computeDurabilityProfile, DURABILITY_TEST_DURATIONS_SECONDS } from '@/domain/cycling/metrics/durability';
import { computeDecoupling, type DecouplingResult } from '@/domain/cycling/metrics/decoupling';
import { downsampleRideSeries, type RideChartSeries } from '@/components/coach/ride-chart-types';
import { fitCriticalPower, computeWPrimeBalance, summarizeWPrimeMatches, type PowerRecord } from '@/domain/cycling/metrics/criticalPower';
import { buildTrainingHistorySummary, formatTrainingHistoryForPrompt } from '@/components/cycling/training-history-types';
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
} from '@/domain/cycling/metrics/pro-ride-analysis';
import { computePowerZoneDistribution, computeHrZoneDistribution, computeSplitAnalysis, detectCorruptedZoneDistribution } from '@/components/coach/ride-analysis-types';
import { computePowerZoneDistribution3 } from '@/domain/cycling/metrics/zones';

/**
 * Webhook Intervals.icu — chantier "repenser planification/séances/
 * feedback" (pièce B2, voir CLAUDE.md). Déclenche l'analyse IA automatique
 * d'une sortie vélo dès qu'Intervals.icu la signale comme analysée, même
 * app fermée — pendant vélo de B3 (analyse muscu automatique côté client).
 *
 * ⚠️ URL à renseigner sur la page "Manage App" d'Intervals.icu (voir la
 * doc collée par l'utilisateur) une fois l'application approuvée — jamais
 * vérifiable depuis ce sandbox (accès réseau à intervals.icu bloqué, même
 * limite documentée partout ailleurs dans ce fichier).
 *
 * ⚠️ Chantier "Upgrade AI training-analysis" — décision utilisateur
 * explicite (AskUserQuestion, "Upgrade the webhook to the full analysis
 * too") : ce chemin automatique calcule désormais le MÊME niveau de détail
 * que le chemin client manuel (use-ride-analysis.ts) pour tout ce qui est
 * raisonnablement reproductible via l'Admin SDK/IntervalsService — flux
 * complet (watts/FC/cadence/altitude/distance), intervalles auto-détectés,
 * durabilité, découplage, cadence/couple, délai FC, efficience + tendance
 * 28j, courbe de puissance 28j/90j, W′ balance (CP/W′ du modèle Intervals.icu
 * en priorité, repli sur le fit interne via settings/powerCurve), ramp
 * rate, distribution d'intensité 7j/28j, récupération vs ligne de base,
 * signaux de qualité de donnée, score de compliance au plan, historique
 * 28j + 7 prochains jours planifiés.
 *
 * ⚠️ Bug réel corrigé : répartition par zones de puissance/FC (7 et 3
 * zones) et pacing (split 1ère/2e moitié) étaient absents de cette liste et
 * JAMAIS envoyés à `rideAnalysis` par ce chemin — un vrai oubli de ce
 * chantier, découvert via un retour utilisateur ("il me dit encore que je
 * suis tout le temps en zone 7 alors que pas du tout") : une sortie
 * analysée UNIQUEMENT par le webhook (jamais régénérée manuellement depuis
 * le Journal, le cas courant — voir plus haut) n'avait donc aucune donnée
 * de zone réelle, mais la règle "sanity-check zones/réglages" du prompt de
 * `rideAnalysis` pouvait quand même amener le modèle à affirmer une
 * répartition par zone sans aucun chiffre réel derrière. `powerZones`/
 * `hrZones`/`threeZoneDistribution`/`split` sont désormais calculés ici via
 * les MÊMES fonctions pures que `use-ride-analysis.ts`
 * (`computePowerZoneDistribution`/`computeHrZoneDistribution`/
 * `computePowerZoneDistribution3`/`computeSplitAnalysis`).
 *
 * **Portée encore volontairement réduite, documentée plutôt que silencieuse**
 * (buildCoachContext reçoit toujours `kjBudget`/`governorStatus` `undefined`,
 * et `loadContext.monotony`/`strain` restent `null`) : le gouverneur de
 * charge interne (use-governor.ts) et le budget kJ (use-kj-budget.ts)
 * combinent plusieurs semaines de wellness/activités ET le feedback RPE
 * local (`sessionFeedback`, une collection distincte, avec sa propre
 * logique de fusion feel/RPE Intervals.icu + saisie manuelle) — une
 * duplication de cette logique précise (pas seulement un fetch de plus,
 * un vrai algorithme à reproduire fidèlement) reste jugée trop risquée à
 * dupliquer sans supervision possible dans ce sandbox, pour un gain que
 * `missingData`/le reste du contexte déjà enrichi couvre largement. Même
 * discipline que le reste de cette route : une vraie analyse malgré tout,
 * jamais un texte générique — l'athlète garde "Régénérer" dans le Journal
 * pour la toute dernière miette (gouverneur/budget kJ) que seul le chemin
 * client peut encore apporter.
 *
 * ⚠️ "Webhook enrichi" — retour utilisateur : "l'IA... doit vérifier la
 * compliance entre le plan, les zones demandées et ce qui a été réalisé par
 * l'athlète." Avant ce correctif, `plannedWorkout`/`intervalAdherence`
 * étaient hardcodés `null` ici — une sortie jamais ouverte manuellement dans
 * le Journal (le cas courant : le webhook tourne précisément pour que
 * l'athlète n'ait PAS à ouvrir l'app) restait donc bloquée sur une analyse
 * qui ne compare jamais réalisé à prévu, jusqu'à un clic "Régénérer"
 * explicite. `findPlannedWorkoutForDateAdmin()` (ci-dessous) — même logique
 * à deux sources que `findPlannedWorkoutForDate` côté client
 * (use-ride-analysis.ts), juste réécrite en lectures Admin SDK plutôt que
 * `useDoc`/`getDoc` — retrouve la séance prévue pour la date de l'activité ;
 * si elle existe, `getActivityStreams()` (watts seul, jamais heartrate/
 * cadence ici — inutile à `computeIntervalAdherence`, éviter un appel API
 * plus lourd que nécessaire) et `computeIntervalAdherence()` (réutilisée
 * telle quelle, pas réimplémentée) donnent le même résultat que le chemin
 * client. Coût réseau additionnel gardé minimal : le fetch streams
 * n'intervient QUE si une séance prévue a bien été retrouvée — jamais
 * dépensé pour rien sur un jour de repos/sans plan actif. Best-effort comme
 * le reste de cette route (voir plus haut) : un échec de lecture du plan ou
 * de fetch des streams dégrade silencieusement vers `plannedWorkout: null,
 * intervalAdherence: null`, jamais une exception qui casserait l'analyse
 * entière.
 */

interface IntervalsWebhookEvent {
  athlete_id: string;
  type: string;
  timestamp: string;
  /** ⚠️ Forme non vérifiable depuis ce sandbox — la doc collée par
   * l'utilisateur ne montre que `{...}` pour ce champ. On assume un `id`
   * (comme partout ailleurs dans l'app, IntervalsActivity.id) ; si le champ
   * réel s'appelle différemment, cet événement sera simplement ignoré
   * (guard ci-dessous), jamais une exception qui casserait le batch. */
  activity?: { id?: string };
}

interface IntervalsWebhookPayload {
  secret?: string;
  events?: IntervalsWebhookEvent[];
}

interface IntervalsCredentialsDoc {
  intervalsAthleteId?: string;
  intervalsApiKey?: string;
}

interface PlannedWorkoutLike {
  title: string;
  durationMinutes: number;
  structuredWorkout: string;
}

/**
 * Équivalent Admin SDK de `findPlannedWorkoutForDate`
 * (src/components/coach/use-ride-analysis.ts) — même logique, mêmes deux
 * sources dans le même ordre de préférence, jamais réimplémentée
 * différemment : (1) `workoutProposals/{date}` (la proposition IA du jour,
 * potentiellement ajustée — la plus fidèle quand elle existe), (2) à défaut
 * la séance type datée ce jour dans le plan actif. `null` si aucune des
 * deux ne donne de script exploitable. Best-effort : une erreur de lecture
 * sur l'une des deux sources n'interrompt jamais le traitement de
 * l'événement (voir les `catch` silencieux, même discipline que le reste de
 * cette route).
 */
interface PlannedWorkoutLookupAdmin {
  plannedWorkout: PlannedWorkoutLike | null;
  /** Les semaines du plan actif, si un plan actif existe — réutilisées pour "prochains jours planifiés" sans deuxième lecture Firestore (même patron que la version client, use-ride-analysis.ts). */
  activePlanWeeks: PlanWeek[];
}

async function findPlannedWorkoutForDateAdmin(
  db: ReturnType<typeof adminFirestore>,
  uid: string,
  activityDate: string
): Promise<PlannedWorkoutLookupAdmin> {
  try {
    const proposalSnap = await db.doc(`users/${uid}/workoutProposals/${activityDate}`).get();
    const proposal = (proposalSnap.data() as { proposal?: PlannedWorkoutLike } | undefined)?.proposal;
    if (proposal?.structuredWorkout) {
      return { plannedWorkout: { title: proposal.title, durationMinutes: proposal.durationMinutes, structuredWorkout: proposal.structuredWorkout }, activePlanWeeks: [] };
    }
  } catch (e) {
    console.error('[intervals-webhook] findPlannedWorkoutForDateAdmin: workoutProposals read failed:', e);
  }

  let activePlanWeeks: PlanWeek[] = [];
  try {
    const planSnap = await db.collection(`users/${uid}/trainingPlans`).where('status', '==', 'active').get();
    activePlanWeeks = (planSnap.docs[0]?.data() as { weeks?: PlanWeek[] } | undefined)?.weeks ?? [];
    const week = activePlanWeeks.find((w) => activityDate >= w.startDate && activityDate <= w.endDate);
    const session = week?.sampleSessions?.find((s) => s.date === activityDate && s.sessionKind !== 'strength');
    if (session?.structuredWorkout) {
      return { plannedWorkout: { title: session.title, durationMinutes: session.durationMinutes, structuredWorkout: session.structuredWorkout }, activePlanWeeks };
    }
  } catch (e) {
    console.error('[intervals-webhook] findPlannedWorkoutForDateAdmin: trainingPlans read failed:', e);
  }

  return { plannedWorkout: null, activePlanWeeks };
}

/** Traite un seul événement — jamais laissé remonter une exception au batch appelant (voir POST). */
async function processActivityAnalyzed(event: IntervalsWebhookEvent): Promise<void> {
  const activityId = event.activity?.id;
  if (!activityId) {
    console.error('[intervals-webhook] ACTIVITY_ANALYZED event without activity.id, skipping', event);
    return;
  }

  const db = adminFirestore();

  const mappingSnap = await db.collection('intervalsOAuthAthletes').doc(event.athlete_id).get();
  const uid = (mappingSnap.data() as { uid?: string } | undefined)?.uid;
  if (!uid) {
    // Athlète non connecté via OAuth à cette app (ou jamais lié) — rien à faire.
    return;
  }

  // Déjà analysée (une régénération manuelle depuis le Journal, ou un
  // webhook redélivré par Intervals.icu) — jamais un deuxième appel IA
  // silencieux pour la même sortie. L'athlète garde "Régénérer" pour une
  // analyse volontairement rafraîchie.
  const analysisRef = db.doc(`users/${uid}/rideAnalyses/${activityId}`);
  const existing = await analysisRef.get();
  if (existing.exists) return;

  const credsSnap = await db.doc(`users/${uid}/settings/intervals`).get();
  const creds = credsSnap.data() as IntervalsCredentialsDoc | undefined;
  if (!creds?.intervalsAthleteId || !creds?.intervalsApiKey) {
    // Clé API personnelle absente/révoquée depuis la connexion OAuth —
    // rien à faire, aucun moyen d'appeler l'API pour cet athlète.
    return;
  }

  const service = new IntervalsService(creds.intervalsAthleteId, creds.intervalsApiKey);
  const [activity, athlete] = await Promise.all([
    service.getActivityWithLaps(activityId),
    service.getAthlete().catch(() => null),
  ]);

  const today = format(new Date(), 'yyyy-MM-dd');
  const activityDate = activity.start_date_local?.slice(0, 10) ?? today;
  const ftp = athlete?.ftp ?? null;

  const [injuriesSnap, goalsSnap, lifestyleSnap, factsSnap, powerCurveSettingsSnap] = await Promise.all([
    db.collection(`users/${uid}/coachInjuries`).get(),
    db.collection(`users/${uid}/coachGoals`).get(),
    db.doc(`users/${uid}/coachMemory/lifestyle`).get(),
    db.doc(`users/${uid}/coachMemory/facts`).get(),
    db.doc(`users/${uid}/settings/powerCurve`).get(),
  ]);
  const injuries = injuriesSnap.docs.map((d) => d.data() as CoachContextInjury);
  const goals = goalsSnap.docs.map((d) => d.data() as CoachContextGoal);
  const lifestyle = (lifestyleSnap.data() as CoachContextLifestyle | undefined) ?? null;
  const rememberedFacts = (factsSnap.data() as { items?: string[] } | undefined)?.items ?? [];

  // ⚠️ Portée volontairement réduite — voir le commentaire d'en-tête :
  // kjBudget/governorStatus restent omis (gouverneur/budget kJ non
  // reproduits ici), `loadContext.monotony`/`strain` restent `null` pour
  // la même raison.
  const coachContext = buildCoachContext({ today, injuries, lifestyle, goals, rememberedFacts });

  const avgWatts = bestAverageWatts(activity) ?? undefined;

  // Flux complet (jamais fatal — même discipline "best-effort" que le
  // reste de cette route, et que le chemin client, voir use-ride-
  // analysis.ts) : nécessaire à la quasi-totalité du nouveau contexte
  // (durabilité, découplage, cadence/couple, délai FC, W′ balance...).
  let watts: number[] | undefined;
  let heartrate: number[] | undefined;
  let cadence: number[] | undefined;
  let altitude: number[] | undefined;
  let distance: number[] | undefined;
  try {
    const streams = await service.getActivityStreams(activityId, ['watts', 'heartrate', 'cadence', 'altitude', 'distance']);
    watts = streams.watts?.data;
    heartrate = streams.heartrate?.data;
    cadence = streams.cadence?.data;
    altitude = streams.altitude?.data;
    distance = streams.distance?.data;
  } catch (e) {
    console.error('[intervals-webhook] getActivityStreams failed, degrading to activity-level fields only:', e);
  }

  const normalizedWatts = watts ? computeNormalizedPower(watts) : null;
  const variabilityIndex = normalizedWatts != null && avgWatts != null && avgWatts > 0 ? Math.round((normalizedWatts / avgWatts) * 100) / 100 : undefined;
  const avgCadence = cadence ? average(cadence) ?? undefined : undefined;

  const durabilityProfile = computeDurabilityProfile(watts, athlete?.weight);
  const durability: DurabilityRideEntry[] | undefined = durabilityProfile?.map((t) => ({
    tierKJPerKg: t.tierKJPerKg,
    reached: t.reachedAtSampleIndex != null,
    mmp: Object.entries(t.mmpByDurationSeconds).filter((e): e is [string, number] => e[1] != null).map(([d, w]) => ({ durationSeconds: Number(d), watts: w })),
  }));
  const decoupling: DecouplingResult | undefined = watts && heartrate ? computeDecoupling(watts, heartrate) ?? undefined : undefined;
  const chartSeries: RideChartSeries | null = downsampleRideSeries(watts, heartrate);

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
    }));

  const cadenceBuckets = computeCadenceDistribution(cadence);
  const totalSeconds = activity.moving_time ?? watts?.length ?? heartrate?.length ?? 0;
  const cadenceDistribution = cadenceBuckets
    ?.filter((b) => b.seconds > 0)
    .map((b) => ({ label: b.label, minutes: Math.round((b.seconds / 60) * 10) / 10, pctOfRide: totalSeconds > 0 ? Math.round((b.seconds / totalSeconds) * 1000) / 10 : 0 }));

  // ⚠️ Bug réel corrigé — répartition par zones de puissance/FC/3-zones et
  // pacing (split) n'étaient JAMAIS envoyés par ce chemin automatique
  // (webhook) malgré le commentaire de tête affirmant une parité complète
  // avec le chemin client (use-ride-analysis.ts) — un oubli de ce chantier,
  // pas une réduction de portée documentée comme les autres. Conséquence
  // concrète observée par l'utilisateur : une analyse auto-générée n'avait
  // ABSOLUMENT aucune donnée de zone réelle, mais la règle 7 du prompt
  // ("signale... des zones qui semblent fausses") pouvait quand même
  // pousser le modèle à affirmer une répartition par zone sans aucun
  // chiffre réel derrière (ex. "tu es tout le temps en zone 7" alors
  // qu'aucune zone n'avait jamais été calculée pour cette sortie) — une
  // affirmation non grounded plutôt qu'une lecture correcte de données
  // absentes. Même conversion secondes→minutes/%sortie que le chemin
  // client (toZoneInput/toThreeZoneInput, use-ride-analysis.ts) — pas de
  // filtre ici, `formatZones`/`formatCadenceDistribution` (ride-analysis-
  // flow.ts) filtrent déjà les entrées à 0 minute.
  const toZoneSeconds = <Z extends { label: string; seconds: number }>(zones: Z[] | null) =>
    zones?.map((z) => ({ ...z, minutes: Math.round((z.seconds / 60) * 10) / 10, pctOfRide: totalSeconds > 0 ? Math.round((z.seconds / totalSeconds) * 1000) / 10 : 0 }));
  // Capturé séparément (pas seulement via toZoneSeconds) pour le garde-fou
  // de cohérence RPE/zone juste avant l'appel IA plus bas — voir
  // detectCorruptedZoneDistribution, ride-analysis-types.ts.
  const rawPowerZones = computePowerZoneDistribution(watts, ftp);
  const powerZones = toZoneSeconds(rawPowerZones);
  const hrZones = toZoneSeconds(computeHrZoneDistribution(heartrate, activity.max_heartrate ?? null));
  const threeZoneDistribution = toZoneSeconds(computePowerZoneDistribution3(watts, ftp));
  const split = computeSplitAnalysis(watts) ?? undefined;

  const torqueProfileRaw = computeTorqueProfile(watts, cadence, altitude, distance);
  const torqueProfile = torqueProfileRaw
    ? {
        climbAvgTorqueNm: torqueProfileRaw.climbAvgTorqueNm,
        climbAvgCadenceRpm: torqueProfileRaw.climbAvgCadenceRpm,
        climbMinutes: Math.round((torqueProfileRaw.climbSeconds / 60) * 10) / 10,
        flatAvgTorqueNm: torqueProfileRaw.flatAvgTorqueNm,
        flatAvgCadenceRpm: torqueProfileRaw.flatAvgCadenceRpm,
        flatMinutes: Math.round((torqueProfileRaw.flatSeconds / 60) * 10) / 10,
      }
    : undefined;

  const hrLagSeconds = computeHrLagSeconds(watts, heartrate) ?? undefined;
  const efficiencyFactor = computeEfficiencyFactor(normalizedWatts, activity.average_heartrate) ?? undefined;

  // Historique 28/90j (une seule lecture, réutilisée pour : tendance
  // d'efficience, distribution d'intensité, FTP figée, historique texte).
  const historyOldest = format(subDays(new Date(`${activityDate}T00:00:00`), 90), 'yyyy-MM-dd');
  const [recentActivities, fitnessChart, wellnessRange] = await Promise.all([
    service.getActivities(historyOldest, activityDate).catch(() => [] as IntervalsActivity[]),
    service.getFitnessChart(historyOldest, activityDate).catch(() => []),
    service.getWellnessRange(historyOldest, activityDate).catch(() => []),
  ]);

  const efficiencyHistory: RideEfficiencyPoint[] = recentActivities
    .filter((a) => a.start_date_local && a.start_date_local.slice(0, 10) >= format(subDays(new Date(`${activityDate}T00:00:00`), 28), 'yyyy-MM-dd'))
    .sort((a, b) => (a.start_date_local ?? '').localeCompare(b.start_date_local ?? ''))
    .map((a) => ({ date: a.start_date_local!.slice(0, 10), efficiencyFactor: computeEfficiencyFactor(a.icu_weighted_avg_watts ?? a.weighted_average_watts, a.average_heartrate) }));
  const efficiencyTrend28d = summarizeEfficiencyTrend(efficiencyHistory) ?? undefined;

  const freshMmp = durabilityProfile?.[0]?.mmpByDurationSeconds;
  const freshMmpEntries = freshMmp ? DURABILITY_TEST_DURATIONS_SECONDS.filter((d) => freshMmp[d] != null).map((d) => ({ durationSeconds: d, watts: freshMmp[d]! })) : [];
  let powerCurveComparison: RideAnalysisInput['powerCurveComparison'];
  if (freshMmpEntries.length > 0) {
    try {
      const [curve28d, curve90d] = await Promise.all([service.getPowerCurve('28d'), service.getPowerCurve('90d')]);
      powerCurveComparison = [
        ...comparePowerCurveToBests(freshMmpEntries, curve28d[0] ?? null).map((c) => ({ ...c, window: '28d' as const })),
        ...comparePowerCurveToBests(freshMmpEntries, curve90d[0] ?? null).map((c) => ({ ...c, window: '90d' as const })),
      ];
    } catch (e) {
      console.error('[intervals-webhook] getPowerCurve failed, skipping PB comparison:', e);
    }
  }

  // W′ balance — préfère le fit STABLE de l'app (3 records personnels suivis
  // dans le temps, déjà borné en plausibilité), repli sur le modèle par-
  // sortie Intervals.icu seulement si aucun fit app n'est disponible — même
  // inversion que use-ride-analysis.ts (voir CLAUDE.md "la seule vérité est
  // la FTP définie dans intervals" : icu_pm_cp/icu_pm_w_prime viennent du
  // même modèle Morton par-sortie qu'icu_pm_ftp, jamais de toute la courbe
  // de l'athlète).
  let wPrimeBalance: RideAnalysisInput['wPrimeBalance'];
  if (watts && watts.length > 0) {
    const powerCurveSettings = powerCurveSettingsSnap.data() as { shortRecord?: PowerRecord; mediumRecord?: PowerRecord; longRecord?: PowerRecord } | undefined;
    const records = [powerCurveSettings?.shortRecord, powerCurveSettings?.mediumRecord, powerCurveSettings?.longRecord].filter((r): r is PowerRecord => !!r);
    const appFit = fitCriticalPower(records);
    const cpWPrime = appFit
      ? { cpWatts: appFit.cpWatts, wPrimeJoules: appFit.wPrimeJoules, source: 'app_fit' as const }
      : activity.icu_pm_cp != null && activity.icu_pm_cp > 0 && activity.icu_pm_w_prime != null && activity.icu_pm_w_prime > 0
        ? { cpWatts: activity.icu_pm_cp, wPrimeJoules: activity.icu_pm_w_prime, source: 'intervals_icu_power_model' as const }
        : null;
    if (cpWPrime) {
      const balance = computeWPrimeBalance(watts, cpWPrime.cpWatts, cpWPrime.wPrimeJoules);
      const summary = summarizeWPrimeMatches(balance, cpWPrime.wPrimeJoules);
      if (summary) {
        wPrimeBalance = { minBalanceJoules: summary.minBalanceJoules, minBalancePct: summary.minBalancePct, matchesBurned: summary.matchesBurned, cpWatts: cpWPrime.cpWatts, wPrimeMaxJoules: cpWPrime.wPrimeJoules, source: cpWPrime.source };
      }
    }
  }

  const rampRate7dCtl = computeRampRate(fitnessChart, activityDate, 7);
  const rampRate28dCtl = computeRampRate(fitnessChart, activityDate, 28);
  const windowActivities = (days: number) => {
    const oldest = format(subDays(new Date(`${activityDate}T00:00:00`), days), 'yyyy-MM-dd');
    return recentActivities.filter((a) => a.start_date_local && a.start_date_local.slice(0, 10) >= oldest && a.start_date_local.slice(0, 10) <= activityDate);
  };
  const loadContext: RideAnalysisInput['loadContext'] = {
    rampRate7dCtl,
    rampRate28dCtl,
    monotony: null,
    strain: null,
    intensityDistribution7d: classifyIntensityDistribution(windowActivities(7).map((a) => ({ durationMinutes: (a.moving_time ?? 0) / 60, intensity: a.icu_intensity }))),
    intensityDistribution28d: classifyIntensityDistribution(windowActivities(28).map((a) => ({ durationMinutes: (a.moving_time ?? 0) / 60, intensity: a.icu_intensity }))),
  };

  const hrvSeries = wellnessRange.map((w) => ({ date: w.id, value: w.hrv ?? null }));
  const restingHrSeries = wellnessRange.map((w) => ({ date: w.id, value: w.restingHR ?? null }));
  const sleepSeries = wellnessRange.map((w) => ({ date: w.id, value: w.sleepSecs != null ? Math.round((w.sleepSecs / 3600) * 10) / 10 : null }));
  const wellnessToday = wellnessRange.find((w) => w.id === activityDate);
  const recoveryContext: RideAnalysisInput['recoveryContext'] = {
    hrv: summarizeRecoveryMarker(hrvSeries, activityDate),
    restingHr: summarizeRecoveryMarker(restingHrSeries, activityDate),
    sleepHours: summarizeRecoveryMarker(sleepSeries, activityDate),
    subjectiveToday: wellnessToday
      ? { fatigue: wellnessToday.fatigue ?? null, soreness: wellnessToday.soreness ?? null, stress: wellnessToday.stress ?? null, mood: wellnessToday.mood ?? null, motivation: wellnessToday.motivation ?? null, injury: wellnessToday.injury ?? null }
      : null,
  };

  const recentFtpByDate = recentActivities.filter((a) => a.icu_ftp != null && a.start_date_local).map((a) => ({ date: a.start_date_local!.slice(0, 10), ftp: a.icu_ftp }));
  const recentModelEFtpByDate = recentActivities.filter((a) => a.icu_pm_ftp != null && a.start_date_local).map((a) => ({ date: a.start_date_local!.slice(0, 10), eftp: a.icu_pm_ftp, intensity: a.icu_intensity }));
  const dataQualityFlags = detectDataQualityFlags({ watts, heartrate, cadence, recentFtpByDate, setFtp: ftp, recentModelEFtpByDate, referenceDateIso: activityDate });

  // Compliance plan/zones/intervalles — le fetch streams est déjà fait
  // plus haut (flux complet), jamais un deuxième appel juste pour watts.
  const { plannedWorkout, activePlanWeeks } = await findPlannedWorkoutForDateAdmin(db, uid, activityDate);
  let intervalAdherence: IntervalAdherenceResult | null = null;
  if (plannedWorkout) {
    const plannedSteps = parseStructuredWorkoutProfile(plannedWorkout.structuredWorkout);
    intervalAdherence = computeIntervalAdherence(watts, plannedSteps, ftp, heartrate);
  }
  const planComplianceScore = plannedWorkout
    ? computePlanComplianceScore({
        plannedDurationMinutes: plannedWorkout.durationMinutes,
        actualDurationMinutes: Math.round((activity.moving_time ?? 0) / 60),
        plannedLoad: null,
        actualLoad: activity.icu_training_load ?? null,
        intervalWithinPct: intervalAdherence && intervalAdherence.steps.length > 0 ? Math.round((intervalAdherence.withinCount / intervalAdherence.steps.length) * 100) : null,
      }) ?? undefined
    : undefined;

  const recentSessionsText = formatTrainingHistoryForPrompt(buildTrainingHistorySummary(recentActivities, ftp, activityDate, 28));
  const next7Days = activePlanWeeks.length > 0 ? sessionsForNext7Days(activePlanWeeks, activityDate) : [];
  const next7DaysLines = next7Days.flatMap((day) => day.sessions.map((s) => `  - ${day.date} : ${s.session.title} (${s.session.durationMinutes} min, ${s.session.sessionKind === 'strength' ? 'muscu' : 'vélo'})`));
  const next7DaysPlannedText = next7DaysLines.length > 0 ? next7DaysLines.join('\n') : undefined;

  // Garde-fou déterministe AVANT tout appel IA (même discipline que le
  // chemin client, use-ride-analysis.ts — voir detectCorruptedZoneDistribution,
  // ride-analysis-types.ts, pour le raisonnement complet) : jamais laisser
  // le coach IA hériter silencieusement d'une distribution de zone
  // incohérente avec le RPE déclaré.
  const zoneSanity = detectCorruptedZoneDistribution(rawPowerZones, bestRpe(activity));
  if (zoneSanity.corrupted) {
    console.error(`[intervals-webhook] zone data sanity check failed for activity ${activityId}: ${zoneSanity.reason}`);
    return;
  }

  const result = await rideAnalysis({
    activity: {
      name: activity.name ?? undefined,
      type: activity.type ?? undefined,
      date: activityDate,
      distanceKm: activity.distance != null ? Math.round(activity.distance / 100) / 10 : undefined,
      durationMinutes: activity.moving_time != null ? Math.round(activity.moving_time / 60) : 0,
      avgWatts,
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
    powerZones,
    hrZones,
    threeZoneDistribution,
    split,
    athlete: athlete ? { ftp: athlete.ftp, ctl: athlete.ctl, atl: athlete.atl, tsb: athlete.tsb } : undefined,
    durability,
    decoupling,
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
  });

  if (!result.ok) {
    console.error('[intervals-webhook] rideAnalysis failed:', result.error);
    return;
  }

  // `headline` est nullable côté schéma (bug réel : un objet JSON volumineux
  // à 8 sections peut le sacrifier même après le retry-once de generateJson,
  // voir CLAUDE.md) — jamais stocké null, `defaultHeadline` reprend summary.
  const analysisWithHeadline = { ...result.data, headline: result.data.headline ?? defaultHeadline(result.data.summary) };

  await analysisRef.set({
    userId: uid,
    analysis: analysisWithHeadline,
    durability: durability ?? null,
    decoupling: decoupling ?? null,
    plannedWorkout: plannedWorkout ?? null,
    intervalAdherence: intervalAdherence ?? null,
    chartSeries: chartSeries ?? null,
    createdAt: new Date().toISOString(),
  });

  await sendPushNotification(uid, {
    title: 'Analyse de sortie prête',
    body: activity.name || 'Votre sortie a été analysée automatiquement.',
    url: '/coach?tab=rides',
  });

  // Chantier "debrief Stella post-sortie" (voir CLAUDE.md) : best-effort,
  // jamais fatal pour l'événement — l'analyse ci-dessus est déjà persistée,
  // un échec ici ne doit jamais faire regénérer la sortie au prochain
  // webhook (analysisRef.exists la bloque déjà, voir plus haut).
  try {
    await postRideDebriefOpening({
      db, uid, activityId, activityDate,
      activityName: activity.name ?? null,
      coachContext,
      athlete,
      activePlanWeeks,
      durationMinutes: activity.moving_time != null ? Math.round(activity.moving_time / 60) : 0,
      distanceKm: activity.distance != null ? Math.round(activity.distance / 100) / 10 : null,
      avgWatts: avgWatts ?? null,
      trainingLoad: activity.icu_training_load ?? null,
      intensity: activity.icu_intensity ?? null,
      existingRpe: bestRpe(activity),
      existingFeel: activity.icu_rpe ?? null, // échelle 1-5 brute Intervals.icu — jamais feelToScore() (déjà une conversion -1..1), voir ride-debrief-types.ts.
      headline: analysisWithHeadline.headline,
      dataQualityFlagMessages: dataQualityFlags.map((f) => f.message),
      intervalAdherenceSummary: intervalAdherence && intervalAdherence.steps.length > 0
        ? `${intervalAdherence.withinCount}/${intervalAdherence.steps.length} étapes dans la cible`
        : null,
      planComplianceScore: planComplianceScore?.score ?? null,
    });
  } catch (e) {
    console.error('[intervals-webhook] postRideDebriefOpening failed:', e);
  }
}

/**
 * Ouvre le debrief Stella automatique pour une sortie tout juste analysée —
 * retour utilisateur : "un mécanisme de feedback du cycliste avec Stella
 * après chaque sortie pour lui poser les questions qu'un coach poserait."
 * Génère UN message d'ouverture (texte, jamais un tool_use — le prompt de
 * coachChat l'interdit explicitement à ce stade) via un unique message
 * "kickoff" synthétique, jamais persisté lui-même : seule la réponse de
 * Stella rejoint le vrai historique visible par l'athlète. Pose aussi le
 * marqueur `coachMemory/activeDebrief` (voir use-coach-chat.ts) pour que la
 * PROCHAINE réponse de l'athlète, envoyée depuis le client, continue de
 * porter ce même contexte structuré.
 */
async function postRideDebriefOpening(input: {
  db: ReturnType<typeof adminFirestore>;
  uid: string;
  activityId: string;
  activityDate: string;
  activityName: string | null;
  coachContext: string;
  athlete: Awaited<ReturnType<IntervalsService['getAthlete']>> | null;
  activePlanWeeks: PlanWeek[];
  durationMinutes: number;
  distanceKm: number | null;
  avgWatts: number | null;
  trainingLoad: number | null;
  intensity: number | null;
  existingRpe: number | null;
  existingFeel: number | null;
  headline: string | null;
  dataQualityFlagMessages: string[];
  intervalAdherenceSummary: string | null;
  planComplianceScore: number | null;
}): Promise<void> {
  const { db, uid, activityId, activityDate, activityName } = input;

  const summaryForPrompt = buildDebriefSummaryForPrompt({
    durationMinutes: input.durationMinutes,
    distanceKm: input.distanceKm,
    avgWatts: input.avgWatts,
    trainingLoad: input.trainingLoad,
    intensity: input.intensity,
    existingRpe: input.existingRpe,
    existingFeel: input.existingFeel,
    headline: input.headline,
    dataQualityFlagMessages: input.dataQualityFlagMessages,
    intervalAdherenceSummary: input.intervalAdherenceSummary,
    planComplianceScore: input.planComplianceScore,
  });

  const planWeek = input.activePlanWeeks.length > 0 ? currentPlanWeek(input.activePlanWeeks, activityDate) : null;

  const result = await coachChat({
    messages: [{ role: 'user', content: '[Système] Une nouvelle sortie vient d\'être analysée — ouvre le debrief (voir SORTIE À DEBRIEFER ci-dessus pour les données réelles).' }],
    coachContext: input.coachContext,
    training: input.athlete ? { ctl: input.athlete.ctl, atl: input.athlete.atl, tsb: input.athlete.tsb, ftp: input.athlete.ftp, weightKg: input.athlete.weight } : undefined,
    planWeek: planWeek ? { weekNumber: planWeek.weekNumber, phase: planWeek.phase, focus: planWeek.focus, targetWeeklyMinutes: planWeek.targetWeeklyMinutes } : undefined,
    rideDebrief: { activityId, activityName: activityName ?? undefined, date: activityDate, summaryForPrompt },
  });

  if (!result.ok || result.data.type !== 'text') {
    console.error('[intervals-webhook] postRideDebriefOpening: coachChat did not return text:', result.ok ? result.data.type : result.error);
    return;
  }

  const now = Timestamp.now();
  await db.collection(`users/${uid}/coachChatMessages`).add({
    role: 'assistant',
    content: result.data.text,
    userId: uid,
    createdAt: now,
  });
  await db.doc(`users/${uid}/coachMemory/activeDebrief`).set({
    activityId, activityName, date: activityDate, summaryForPrompt,
  });

  await sendPushNotification(uid, {
    title: 'Stella a une question sur ta sortie',
    body: activityName || 'Un petit debrief pour mieux ajuster la suite.',
    url: '/cycling?openStella=1',
  });
}

export async function POST(request: NextRequest) {
  let payload: IntervalsWebhookPayload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const expectedSecret = process.env.INTERVALS_WEBHOOK_SECRET;
  if (!expectedSecret || payload.secret !== expectedSecret) {
    console.error('[intervals-webhook] secret mismatch or not configured');
    return NextResponse.json({ error: 'Invalid secret' }, { status: 401 });
  }

  // Un événement qui échoue ne doit jamais empêcher les autres d'être
  // traités — chacun est isolé dans son propre try/catch, et la réponse
  // reste 200 dans tous les cas : c'est un accusé de réception pour
  // Intervals.icu, pas un verdict par événement.
  for (const event of payload.events ?? []) {
    if (event.type !== 'ACTIVITY_ANALYZED') continue;
    try {
      await processActivityAnalyzed(event);
    } catch (e) {
      console.error('[intervals-webhook] event processing failed:', e);
    }
  }

  return NextResponse.json({ ok: true });
}
