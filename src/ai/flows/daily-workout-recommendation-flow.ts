'use server';
/**
 * @fileOverview Proposes a single concrete workout for today, sized to the
 * time the athlete actually has available and adapted to their current form
 * (internal load governor, CTL/ATL/TSB, recent sessions, last night's
 * sleep/HRV/readiness) and Coach Memory (injuries, goals, lifestyle).
 * Output includes an Intervals.icu
 * workout-builder step script, ready to push to the calendar via
 * createPlannedWorkout() (see src/lib/intervals-api.ts).
 *
 * - dailyWorkoutRecommendation - Runs the flow.
 * - DailyWorkoutRecommendationInput / DailyWorkoutRecommendationOutput - Types for the above.
 */

import { z } from 'zod';
import { type FlowResult } from '@/ai/anthropic';
import { fetchWeatherForecast, degreesToCompass, isSevereWeather, SEVERE_WIND_THRESHOLD_KMH } from '@/ai/weather';
import { STRUCTURED_WORKOUT_SYNTAX } from './structured-workout-syntax';
import { HOME_TRAINER_ADAPTATION_GUIDANCE } from './home-trainer-adaptation';
import { ON_BIKE_FUELING_GUIDANCE } from './on-bike-fueling-guidance';
import { SESSION_TARGET_VOCABULARY_GUIDANCE } from './session-generation-guardrails';
import { RECOVERY_NOTES_GUIDANCE } from './recovery-notes-guidance';
import { invokeCoachJson } from '@/ai/coach/invokeCoach';
import { withCoachOutputContract } from '@/ai/coach/outputContract';

/** Below this, wind isn't worth routing around — asking the AI for advice on a light breeze would just invent filler. */
const WIND_ADVICE_THRESHOLD_KMH = 15;

const DailyWorkoutRecommendationInputSchema = z.object({
  date: z.string().describe('yyyy-MM-dd — the day this workout is planned for.'),
  availableMinutes: z.number().describe('Minutes the athlete actually has available today, including warmup/cooldown.'),
  sportType: z.string().optional().describe('Preferred Intervals.icu sport type (e.g. "Ride", "VirtualRide"). Defaults to "Ride".'),
  indoorRequested: z.boolean().optional().describe('Athlete explicitly chose to train indoors (home trainer) today, independent of the weather — forces the same home-trainer adaptation as severe weather, but the athlete\'s own choice rather than a weather alert.'),
  training: z.object({
    ctl: z.number().optional().describe('Chronic Training Load (fitness)'),
    atl: z.number().optional().describe('Acute Training Load (fatigue)'),
    tsb: z.number().optional().describe('Training Stress Balance (form) = ctl - atl'),
    rampRate: z.number().optional(),
    ftp: z.number().optional().describe('Functional Threshold Power (W), from Intervals.icu — the reference for intensity zones (e.g. seuil ≈ 90-105% FTP, VO2max ≈ 105-120% FTP).'),
    weightKg: z.number().optional().describe('Athlete weight (kg), from Intervals.icu — for W/kg context.'),
  }).optional().describe('Current Intervals.icu training load and physiological reference values, if connected.'),
  recentSessions: z.array(z.object({
    date: z.string().describe('yyyy-MM-dd'),
    type: z.string().optional(),
    durationMinutes: z.number().optional(),
    trainingLoad: z.number().optional(),
    intensityZone: z.object({
      zone: z.number().describe('1-7, échelle Coggan (1 Récupération → 7 Neuromusculaire).'),
      label: z.string().describe('Nom français de la zone, ex. "Seuil", "Endurance".'),
    }).nullable().optional().describe('Intensité RÉELLE de cette séance (IF/NP-FTP si disponible, sinon puissance moyenne/FTP) — null si aucune des deux n\'est calculable (pas de FTP connu, pas de puissance). Un chiffre BAS de trainingLoad ne dit rien sur l\'intensité (une longue sortie facile peut avoir une charge élevée) : c\'est CE champ, pas trainingLoad, qui dit si une séance récente était dure.'),
  })).describe('Last ~7 days of completed sessions, oldest first. Empty array if none.'),
  planWeek: z.object({
    weekNumber: z.number(),
    phase: z.enum(['base', 'build', 'peak', 'taper', 'recovery']),
    focus: z.string(),
    targetWeeklyMinutes: z.number(),
  }).optional().describe('The current week of the athlete\'s active mid/long-term training plan, if one exists — today\'s session should fit this week\'s phase and focus rather than being generated in a vacuum.'),
  plannedSession: z.object({
    title: z.string(),
    sportType: z.string(),
    durationMinutes: z.number(),
    structuredWorkout: z.string(),
  }).optional().describe('The CONCRETE cycling session the training plan already assigned to this exact date (see assignSessionDates/moveSessionDate, training-plan-types.ts) — present only when the plan has a dated "cycling" session for today. When present, the flow must ADJUST this specific session rather than compose a new one from scratch (see system prompt).'),
  recovery: z.object({
    sleepHours: z.number().optional(),
    sleepQuality: z.number().optional().describe('0-100'),
    hrv: z.number().optional().describe('ms — dernière valeur brute connue, ne permet PAS à lui seul de juger une tendance.'),
    hrvTrend: z.enum(['favorable', 'stable', 'defavorable']).nullable().optional().describe('Tendance HRV réelle, 7 derniers jours vs 28 jours de référence (même calcul que le gouverneur de charge interne, governor-types.ts/windowedTrendSignal) — jamais à deviner depuis la valeur brute ci-dessus. Absent/null si historique insuffisant pour statuer.'),
    restingHR: z.number().optional().describe('bpm — FC repos de la nuit dernière.'),
    restingHRTrend: z.enum(['favorable', 'stable', 'defavorable']).nullable().optional().describe('Tendance FC repos réelle, même fenêtre 7j vs 28j que hrvTrend — favorable = FC repos en baisse.'),
    readiness: z.number().optional().describe('0-100, score de récupération du device quand disponible (ex. WHOOP via Intervals.icu), sinon un heuristique local léger — un complément, jamais le seul signal à considérer : privilégie hrv/hrvTrend/restingHR/restingHRTrend, plus vérifiables.'),
    recoveryNotes: z.array(z.string()).optional().describe("0-3 notes contextuelles saisies manuellement par l'athlète (maladie, courbatures, alcool) — voir system prompt pour comment les traiter. Jamais déjà mélangées dans readiness ci-dessus sauf pour la maladie (readiness plafonné bas, voir computeReadiness/ILLNESS_READINESS_OVERRIDE)."),
  }).optional().describe('Last night\'s sleep/HRV/resting HR/readiness, auto-synced from Intervals.icu (or manually logged) — a bad night should measurably change today\'s proposal, not just training load.'),
  windLimitKmh: z.number().optional().describe("Seuil personnel de vent (km/h) au-delà duquel la sortie passe en home trainer — réglage athlète (/settings), remplace SEVERE_WIND_THRESHOLD_KMH quand fourni. Absent = valeur par défaut de l'app."),
  coachContext: z.string().optional().describe('Structured Coach Memory context block (injuries, lifestyle, goals, remembered facts, kJ budget, internal load governor) — prefixed to the system prompt when present.'),
  ride: z.object({
    location: z.string().describe('Departure location — city/place name, or "lat,lon".'),
    departureDateTime: z.string().describe('ISO date-time of departure — used to fetch the real forecast for wind-aware routing.'),
  }).optional().describe('When provided, the flow fetches the real weather forecast (temperature, wind speed/direction) via Open-Meteo and — if the wind is strong enough to matter — adds routing advice on which direction to head out first so it ends up as a tailwind on the way back.'),
}).describe('Input for the daily workout recommendation flow.');

export type DailyWorkoutRecommendationInput = z.infer<typeof DailyWorkoutRecommendationInputSchema>;

const DailyWorkoutRecommendationOutputSchema = withCoachOutputContract({
  title: z.string().describe('Short workout name, e.g. "Endurance 90min" or "Seuil 4x8min".'),
  sportType: z.string().describe('Intervals.icu sport type this workout is for, e.g. "Ride".'),
  durationMinutes: z.number().describe('Total planned duration including warmup/cooldown — must not exceed availableMinutes.'),
  intensityLabel: z.string().describe('One or two words describing the session, e.g. "Endurance", "Seuil", "Récupération active".'),
  rationale: z.string().describe('2-4 sentences in French explaining why this session fits today, grounded in the actual form/context data provided — not generic advice.'),
  structuredWorkout: z.string().describe('Intervals.icu workout-builder text script — section headers (optionally suffixed "Nx" for a repeat) each followed by "- " step lines. See system prompt for the exact syntax.'),
  warnings: z.array(z.string()).describe('0-3 short things the athlete should know before starting (injury caution, heavy week, etc). Empty array if nothing stands out.'),
  adjustedFromPlan: z.boolean().describe('true when plannedSession was provided and this proposal is an adjustment of it (even if nothing actually changed) — false when generated freely (no active plan, no session dated today, or a rest day).'),
  planAdjustmentNote: z.string().nullable().describe('ONLY when adjustedFromPlan is true — 1 short French sentence naming what changed from the planned session (e.g. "Durée réduite de 90 à 60min, mauvaise nuit de sommeil") or "Aucun ajustement nécessaire" if the planned session was kept as-is. Null when adjustedFromPlan is false.'),
  windAdvice: z.string().nullable().describe('1-2 French sentences of wind-aware routing advice (which general direction to head out first so the wind ends up at your back on the return leg) — null when no ride location/time was given, the forecast could not be fetched, the wind is too light to matter, or the weather was severe enough to switch the session indoors (no route to advise on).'),
  predictedWeather: z.object({
    temperatureCelsius: z.number().describe('Real temperature from the Open-Meteo forecast.'),
    windSpeedKmh: z.number().describe('Real wind speed from the Open-Meteo forecast.'),
    windDirectionCompass: z.string().describe('French 8-point compass label for the direction the wind is blowing FROM.'),
    conditions: z.string().describe('Real weather conditions from the forecast (e.g. "Pluie modérée", "Ciel dégagé").'),
  }).nullable().describe('The real weather fetched via Open-Meteo for the ride, same numbers and same "always a real pre-fetch, never invented" principle as Météo & Tenue (cyclingOutfitRecommendation) — null when no ride location/time was given or the forecast could not be fetched.'),
  weatherAlert: z.string().nullable().describe('Non-null ONLY when the real forecast is severe (heavy rain/snow, thunderstorm, or wind ≥ 40km/h) — 1-2 French sentences citing the real numbers, explaining that an outdoor ride is not advisable and that the session below has been adapted for a home trainer instead. Null when the weather is fine or no ride location/time was given.'),
  fueling: z.object({
    neededOnBike: z.boolean().describe("false quand la durée/intensité de CETTE séance ne justifie pas un apport glucidique pendant l'effort (recherche : sous ~60-75min à intensité modérée, bénéfice non démontré) — jamais un apport inventé pour une sortie courte."),
    carbGramsPerHourMin: z.number().nullable().describe('Borne basse de la fourchette de glucides recommandée (g/h) pour CETTE séance. Null si neededOnBike est false.'),
    carbGramsPerHourMax: z.number().nullable().describe('Borne haute — ne doit JAMAIS dépasser 120 (plafond sourcé R34). Null si neededOnBike est false.'),
    hydrationNote: z.string().nullable().describe("1 phrase de rappel hydratation/électrolytes si la durée le justifie (>60-70min), sinon null."),
    rationale: z.string().describe("1-2 phrases expliquant la fourchette choisie à partir de la durée/intensité RÉELLES de cette séance — jamais un chiffre générique."),
  }).describe("Alimentation à avoir sur le vélo pendant la séance — ancrée dans la recherche fournie (voir guidage ci-dessous et la règle nutrition-carb-intake-guidance/R34), jamais un chiffre au hasard."),
}).describe('Output of the daily workout recommendation flow.');

export type DailyWorkoutRecommendationOutput = z.infer<typeof DailyWorkoutRecommendationOutputSchema>;

function formatRecentSessions(sessions: DailyWorkoutRecommendationInput['recentSessions']): string {
  if (sessions.length === 0) return '- Aucune séance enregistrée récemment.';
  return sessions.map((s) => {
    const type = s.type || 'séance';
    const duration = s.durationMinutes != null ? `${s.durationMinutes}min` : 'durée inconnue';
    const load = s.trainingLoad != null ? `, charge ${Math.round(s.trainingLoad)}` : '';
    const zone = s.intensityZone ? `, intensité réelle Z${s.intensityZone.zone} (${s.intensityZone.label})` : '';
    return `- ${s.date}: ${type}, ${duration}${load}${zone}`;
  }).join('\n');
}

/**
 * Instruction météo/home-trainer/windAdvice — trois cas mutuellement
 * exclusifs (forceIndoor prime sur windIsSignificant, qui prime sur le cas
 * par défaut). Extrait en fonction plutôt que des ternaires imbriqués dans
 * le template littéral du system prompt — plus sûr (pas d'échappement de
 * guillemets à la main) et plus facile à relire.
 */
function buildRideGuidance(opts: { forceIndoor: boolean; weatherIsSevere: boolean; windIsSignificant: boolean; windLimitKmh: number }): string {
  const { forceIndoor, weatherIsSevere, windIsSignificant, windLimitKmh } = opts;

  if (forceIndoor) {
    const reason = weatherIsSevere
      ? `- ALERTE MÉTÉO : la météo prévue pour la sortie est jugée trop dégradée pour rouler dehors (vent ${windLimitKmh}+ km/h et/ou pluie/neige forte/orage — voir la météo fournie ci-dessus).`
      : "- L'athlète a choisi explicitement de rouler en intérieur aujourd'hui (aucune alerte météo, c'est un choix délibéré, pas une contrainte).";
    const alertInstruction = weatherIsSevere
      ? 'Remplis weatherAlert avec 1-2 phrases citant les chiffres réels et expliquant que la séance a été adaptée pour cette raison, et mentionne aussi ce changement dans warnings.'
      : "Mets weatherAlert à null (pas d'alerte météo, c'est un choix de l'athlète) — explique l'adaptation home trainer dans rationale à la place.";
    return [
      reason,
      '  Propose une séance ADAPTÉE EN HOME TRAINER : sportType doit être "VirtualRide", et le contenu (durée, intensité,',
      "  structuredWorkout) doit rester cohérent avec la forme du jour comme n'importe quelle autre proposition — ce",
      "  n'est pas une simple annulation, c'est une vraie séance indoor équivalente.",
      `  ${HOME_TRAINER_ADAPTATION_GUIDANCE}`,
      `  ${alertInstruction}`,
      '  Mets windAdvice à null (pas de sens pour une séance indoor).',
    ].join('\n');
  }

  if (windIsSignificant) {
    return `- Une météo de sortie avec du vent significatif (${WIND_ADVICE_THRESHOLD_KMH}+ km/h) est fournie ci-dessus : remplis
  windAdvice avec 1-2 phrases indiquant la direction générale à prendre AU DÉPART pour avoir le vent de face
  à l'aller et dans le dos au retour (ex. "Partez vers le Nord-Ouest à l'aller, vous aurez le vent dans le
  dos sur le retour"). C'est un conseil de direction générale, pas un itinéraire précis — tu ne connais pas
  les routes locales. Mets weatherAlert à null : la météo n'est pas dégradée.`;
  }

  return "- Mets windAdvice et weatherAlert à null : soit aucune météo de sortie n'a été fournie, soit le vent prévu est trop faible pour justifier un conseil d'itinéraire et la météo n'est pas dégradée.";
}

export async function dailyWorkoutRecommendation(input: DailyWorkoutRecommendationInput): Promise<FlowResult<DailyWorkoutRecommendationOutput>> {
  try {
  const parsedInput = DailyWorkoutRecommendationInputSchema.parse(input);

  const sections: string[] = [
    `DATE DE LA SÉANCE : ${parsedInput.date}`,
    `TEMPS DISPONIBLE : ${parsedInput.availableMinutes} minutes (échauffement et retour au calme inclus)`,
    `SPORT PRÉFÉRÉ : ${parsedInput.sportType || 'Ride'}`,
  ];

  if (parsedInput.training) {
    const t = parsedInput.training;
    sections.push([
      'CHARGE D\'ENTRAÎNEMENT (Intervals.icu) :',
      `CTL (fitness) : ${t.ctl ?? 'n/a'}`,
      `ATL (fatigue) : ${t.atl ?? 'n/a'}`,
      `TSB (forme) : ${t.tsb ?? 'n/a'}`,
      `Ramp rate : ${t.rampRate ?? 'n/a'}`,
      `FTP : ${t.ftp != null ? `${t.ftp} W` : 'n/a'}`,
      `Poids : ${t.weightKg != null ? `${t.weightKg} kg` : 'n/a'}`,
    ].join('\n'));
  }

  sections.push(`SÉANCES RÉCENTES (7 derniers jours, du plus ancien au plus récent) :\n${formatRecentSessions(parsedInput.recentSessions)}`);

  if (parsedInput.planWeek) {
    const w = parsedInput.planWeek;
    sections.push([
      `PLAN D'ENTRAÎNEMENT EN COURS — semaine ${w.weekNumber} (phase ${w.phase}) :`,
      `Focus de la semaine : ${w.focus}`,
      `Volume cible cette semaine : ${w.targetWeeklyMinutes} minutes`,
    ].join('\n'));
  }

  // Retour utilisateur : "le plan d'entrainement ne devrais t il pas etre
  // figé avec les seances par jour ?" — une fois le plan daté (voir
  // assignSessionDates, training-plan-types.ts), la Proposition du jour ne
  // doit plus inventer une séance dans le vide quand une séance CONCRÈTE
  // est déjà prévue aujourd'hui : elle doit l'ajuster (voir la règle
  // impérative correspondante dans le system prompt ci-dessous).
  if (parsedInput.plannedSession) {
    const p = parsedInput.plannedSession;
    sections.push([
      'SÉANCE PRÉVUE AUJOURD\'HUI PAR LE PLAN (à ajuster, pas à ignorer) :',
      `Titre : ${p.title}`,
      `Durée prévue : ${p.durationMinutes} minutes`,
      'Script structuré prévu :',
      p.structuredWorkout,
    ].join('\n'));
  }

  if (parsedInput.recovery) {
    const r = parsedInput.recovery;
    const trendLabel = (t: typeof r.hrvTrend) => t === 'favorable' ? 'favorable (7j vs 28j)' : t === 'defavorable' ? 'défavorable (7j vs 28j)' : t === 'stable' ? 'stable (7j vs 28j)' : 'non disponible (historique insuffisant)';
    sections.push([
      'RÉCUPÉRATION (nuit dernière + tendances réelles, jamais à déduire toi-même) :',
      `Sommeil : ${r.sleepHours != null ? `${r.sleepHours}h` : 'n/a'}${r.sleepQuality != null ? ` (qualité ${r.sleepQuality}%)` : ''}`,
      `HRV : ${r.hrv != null ? `${r.hrv}ms` : 'n/a'} — tendance : ${trendLabel(r.hrvTrend)}`,
      `FC repos : ${r.restingHR != null ? `${r.restingHR} bpm` : 'n/a'} — tendance : ${trendLabel(r.restingHRTrend)}`,
      `Readiness (complément, device/heuristique) : ${r.readiness != null ? `${r.readiness}/100` : 'n/a'}`,
      ...(r.recoveryNotes && r.recoveryNotes.length > 0 ? [`Notes saisies par l'athlète : ${r.recoveryNotes.join(' / ')}`] : []),
    ].join('\n'));
  }

  // Wind-aware routing + severe-weather → home-trainer: only fetched when
  // the athlete gave a departure location/time (Coach > Proposition du
  // jour, champs optionnels). Fails soft — a geocoding/forecast error just
  // means no weather section (and no windAdvice/weatherAlert) rather than
  // breaking the whole proposal — this flow's weather is additive context,
  // unlike cyclingOutfitRecommendation where it's the entire point (see
  // that flow's own fail-hard behavior).
  // Seuil personnel (réglage athlète, /settings — "a ride moves indoors
  // when rain or wind passes your own limit", intégration du texte d'un
  // ami décrivant un coach concurrent) — SEVERE_WIND_THRESHOLD_KMH reste le
  // défaut quand l'athlète n'a jamais réglé sa propre valeur.
  const windLimitKmh = parsedInput.windLimitKmh ?? SEVERE_WIND_THRESHOLD_KMH;
  let windIsSignificant = false;
  let weatherIsSevere = false;
  let predictedWeather: DailyWorkoutRecommendationOutput['predictedWeather'] = null;
  if (parsedInput.ride) {
    const forecast = await fetchWeatherForecast(parsedInput.ride.location, parsedInput.ride.departureDateTime);
    if (!forecast.error) {
      windIsSignificant = forecast.windSpeedKmh >= WIND_ADVICE_THRESHOLD_KMH;
      weatherIsSevere = isSevereWeather(forecast, windLimitKmh);
      const windDirectionCompass = degreesToCompass(forecast.windDirectionDeg);
      predictedWeather = {
        temperatureCelsius: forecast.temperatureCelsius,
        windSpeedKmh: forecast.windSpeedKmh,
        windDirectionCompass,
        conditions: forecast.conditions,
      };
      sections.push([
        `MÉTÉO PRÉVUE POUR LA SORTIE (${parsedInput.ride.location}, départ ${parsedInput.ride.departureDateTime}) :`,
        `Température : ${forecast.temperatureCelsius}°C`,
        `Vent : ${forecast.windSpeedKmh} km/h, venant du ${windDirectionCompass}`,
        `Conditions : ${forecast.conditions}`,
        weatherIsSevere ? `ALERTE : ces conditions sont jugées trop dégradées pour rouler dehors (seuil vent personnel ${windLimitKmh}+ km/h et/ou pluie/neige forte/orage).` : '',
      ].filter(Boolean).join('\n'));
    }
  }

  // Home trainer forcé soit par météo dégradée, soit par choix explicite de
  // l'athlète (retour utilisateur : "choisir si on veut faire la séance en
  // intérieur ou en extérieur") — même adaptation de contenu dans les deux
  // cas, seule la justification affichée diffère (weatherAlert cite la
  // météo réelle ; un choix délibéré n'a pas d'alerte météo à citer, voir
  // rationale à la place).
  const forceIndoor = weatherIsSevere || parsedInput.indoorRequested === true;

  const coachContextBlock = parsedInput.coachContext ? `${parsedInput.coachContext}\n\n` : '';

  const system = `${coachContextBlock}Tu es un coach cycliste expert. À partir du contexte fourni (forme actuelle, charge d'entraînement,
blessures, objectifs, style de vie, séances récentes), propose UNE séance concrète et réalisable aujourd'hui,
qui tienne dans le temps disponible.

Règles impératives :
- La durée totale proposée (durationMinutes) ne doit JAMAIS dépasser le temps disponible.
- Si le gouverneur de charge interne est dégradé (🔴) ou si le TSB est très négatif, propose une séance
  d'intensité réduite (endurance ou récupération active) plutôt qu'une séance à haute intensité, et dis-le
  explicitement dans rationale.
- Regarde l'intensité RÉELLE (intensityZone, PAS trainingLoad — un chiffre de charge élevé peut venir d'une
  longue sortie facile) des séances récentes ci-dessus, en particulier la PLUS RÉCENTE (hier, ou aujourd'hui
  si déjà faite). Si elle était en Z4 (Seuil) ou au-dessus (Z5 VO2max, Z6 Anaérobie, Z7 Neuromusculaire — une
  course avec des relances compte, même si sa durée totale semble modérée), NE PROPOSE PAS une nouvelle
  séance à haute intensité aujourd'hui : privilégie l'endurance ou la récupération active (Z1-Z2), même si
  CTL/ATL/TSB ne le signalent pas encore — un seul effort dur ne fait souvent pas bouger significativement
  ces indicateurs lissés sur plusieurs jours, donc ne pas s'y fier seuls pour ce jugement à court terme.
  Dis-le explicitement dans rationale en citant la séance de la veille (ex. "course d'hier en Z5 VO2max :
  séance d'endurance aujourd'hui pour la récupération"). Exception : si un plan d'entraînement en cours
  prescrit explicitement un enchaînement d'intensité sur plusieurs jours consécutifs (rare — bloc spécifique
  pré-objectif), respecte le plan plutôt que cette règle, et dis-le aussi dans rationale.
- S'il y a une blessure active, adapte ou évite ce qui pourrait l'aggraver, et mentionne l'adaptation dans warnings.
- S'il y a un objectif proche avec une priorité haute, oriente le contenu de la séance vers sa spécificité
  (ex: un objectif "grimpeur" appelle du travail en côte ou en seuil, pas uniquement de l'endurance plate).
- Si un plan d'entraînement en cours est fourni, la séance du jour DOIT correspondre à la phase et au focus
  de la semaine en cours (ex: en phase "base", privilégie l'endurance même si le temps disponible permettrait
  une séance plus intense ; en phase "taper", réduis délibérément l'intensité et le volume). Le plan prime
  sur une proposition générique.
- IMPÉRATIF si une SÉANCE PRÉVUE AUJOURD'HUI PAR LE PLAN est fournie ci-dessus : NE COMPOSE PAS une séance
  différente à partir de rien. Pars de CETTE séance précise et ajuste-la seulement si le contexte réel du
  jour le justifie (temps disponible différent, mauvaise récupération, météo dégradée/home trainer forcé) —
  raccourcis, réduis l'intensité ou adapte le contenu, mais garde le même titre/type de séance quand c'est
  raisonnable. Si le contexte ne justifie AUCUN changement, renvoie-la telle quelle (durationMinutes/
  structuredWorkout identiques). Mets alors adjustedFromPlan à true, et planAdjustmentNote à une phrase
  courte nommant ce qui a changé (ex: "Durée réduite de 90 à 60min, temps disponible plus court") ou
  "Aucun ajustement nécessaire" si rien n'a changé. Si AUCUNE séance prévue n'est fournie (jour de repos
  du plan, ou pas de plan actif), compose librement comme d'habitude et mets adjustedFromPlan à false et
  planAdjustmentNote à null.
- Si la récupération de la nuit dernière est mauvaise, RÉDUIS l'intensité prévue même si la charge
  d'entraînement et le plan suggéreraient autre chose, propose éventuellement une alternative (récupération
  active, endurance légère plutôt que seuil/VO2max), et dis-le explicitement dans rationale — la récupération
  prime sur la programmation quand les deux sont en tension. Base ce jugement sur les TENDANCES RÉELLES
  fournies (hrvTrend/restingHRTrend, déjà calculées sur 7j vs 28j — jamais à déduire toi-même d'une valeur
  brute isolée) plutôt que sur readiness seule : un hrvTrend/restingHRTrend "defavorable", ou un sommeil court/
  de faible qualité, sont des signaux plus fiables qu'un seul score composite. Si hrvTrend/restingHRTrend sont
  absents (historique insuffisant), rabats-toi sur readiness/sommeil sans l'inventer non plus.
- Si la FTP est fournie, utilise-la pour ancrer rationale dans des chiffres réels (ex: "séance de seuil à
  95% de la FTP, environ 260W" plutôt que "séance de seuil" tout court) — le script structuré lui-même reste
  en % de FTP (voir la syntaxe ci-dessous, que l'app convertit déjà en watts côté Intervals.icu). Si la FTP
  n'est pas fournie (n/a ci-dessus), reste en %/ressenti dans rationale, ne l'invente jamais.
- ${SESSION_TARGET_VOCABULARY_GUIDANCE}
- N'invente pas de données manquantes — travaille avec ce qui est fourni.
- ${ON_BIKE_FUELING_GUIDANCE}
- ${RECOVERY_NOTES_GUIDANCE}
${buildRideGuidance({ forceIndoor, weatherIsSevere, windIsSignificant, windLimitKmh })}

${STRUCTURED_WORKOUT_SYNTAX}

Réponds en français, avec UNIQUEMENT un objet JSON (pas de balises markdown, pas d'autre texte) de cette forme
(plus les champs de contrat obligatoires décrits plus haut — "summary" peut reprendre l'essentiel de
"rationale" en une phrase, "recommendation" peut simplement pointer vers la séance elle-même, ex. "Fais la
séance proposée : <title>") :
{
  "title": "nom court de la séance",
  "sportType": "type Intervals.icu, ex. Ride",
  "durationMinutes": nombre,
  "intensityLabel": "un ou deux mots",
  "rationale": "2 à 4 phrases justifiant ce choix à partir du contexte réel fourni",
  "structuredWorkout": "script structuré en sections + étapes, voir le format ci-dessus",
  "warnings": ["0 à 3 points d'attention courts, tableau vide si rien à signaler"],
  "adjustedFromPlan": ${parsedInput.plannedSession ? 'true' : 'false'},
  "planAdjustmentNote": "1 phrase courte sur ce qui a changé, ou \\"Aucun ajustement nécessaire\\", ou null si adjustedFromPlan est false",
  "windAdvice": "conseil de direction pour avoir le vent dans le dos au retour, ou null",
  "predictedWeather": ${predictedWeather ? JSON.stringify(predictedWeather) : 'null'},
  "weatherAlert": "1-2 phrases si la météo a forcé un passage en home trainer, sinon null",
  "fueling": {
    "neededOnBike": booléen,
    "carbGramsPerHourMin": nombre ou null,
    "carbGramsPerHourMax": nombre ou null,
    "hydrationNote": "rappel court ou null",
    "rationale": "1-2 phrases ancrées dans la durée/intensité réelles de cette séance"
  }
}`;

  return invokeCoachJson(DailyWorkoutRecommendationOutputSchema, {
    flowId: 'dailyWorkoutRecommendation',
    taskSystemPrompt: system,
    messages: [{ role: 'user', content: sections.join('\n\n') }],
  });
  } catch (e) {
    console.error('[dailyWorkoutRecommendation] failed:', e);
    return { ok: false, error: e instanceof Error ? e.message : 'Erreur inconnue.' };
  }
}
