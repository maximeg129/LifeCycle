
/**
 * Service pour interagir avec l'API Intervals.icu
 * Documentation: https://forum.intervals.icu/t/intervals-icu-api-integration-cookbook/80090
 */

// ── Types ────────────────────────────────────────────────────────────

/** Gear/bike entry from the Intervals.icu athlete profile */
export interface IntervalsGear {
  id: string;
  name?: string;
  brand_name?: string;
  model_name?: string;
  distance?: number; // total meters
  primary?: boolean;
  retired?: boolean;
}

/** Raw athlete profile from GET /api/v1/athlete/{id} */
interface IntervalsAthleteRaw {
  id: string;
  firstname?: string;
  lastname?: string;
  name?: string;
  weight?: number;
  icu_weight?: number;
  icu_resting_hr?: number;
  bikes?: IntervalsGear[];
  sportSettings?: Array<{
    types?: string[];
    ftp?: number;
    // lthr/max_hr étaient déjà typés ici (jamais extraits jusqu'ici) —
    // confirmés via un exemple réel de sportSettings posté sur le forum
    // Intervals.icu ("lthr": 178, "max_hr": 192) et un client TypeScript
    // tiers qui type les mêmes deux champs — pas la doc officielle
    // elle-même (bloquée, voir plus haut dans ce fichier), mais deux
    // sources indépendantes qui s'accordent.
    lthr?: number;
    max_hr?: number;
  }>;
}

/** Wellness data point from GET /api/v1/athlete/{id}/wellness */
interface IntervalsWellnessEntry {
  id: string; // date string e.g. "2026-03-24"
  ctl?: number;
  atl?: number;
  ctlLoad?: number;
  atlLoad?: number;
  rampRate?: number;
}

/** Merged athlete + fitness data exposed to the UI */
export interface IntervalsAthlete {
  id: string;
  name?: string;
  ftp?: number;
  weight?: number;
  /** Lactate threshold heart rate (bpm) — cycling sportSettings entry, see IntervalsAthleteRaw for the sourcing note. Chantier "Upgrade AI training-analysis" : alimente le HR-zones calc et le sanity-check "zones qui semblent fausses" sans jamais être affiché comme un chiffre absolu seul. */
  lthr?: number;
  /** Max HR (bpm) — même sportSettings entry que lthr. */
  maxHr?: number;
  ctl?: number;
  atl?: number;
  tsb?: number;
  rampRate?: number;
  trainingLoad?: number;
  bikes?: IntervalsGear[];
}

export interface IntervalsActivity {
  id: string;
  name?: string;
  type?: string;
  source?: string;
  start_date_local?: string;
  moving_time?: number;
  elapsed_time?: number;
  distance?: number;
  // Confirmed via a live debug dump: the API has no top-level `gear_id`
  // field at all (requesting it via `fields=` is silently ignored) — the
  // bike/shoe ridden is nested under `gear.id` instead. Getting this
  // wrong made every gear-km computation see 0 activities for any gear,
  // regardless of date range.
  gear?: { id?: string; name?: string | null; distance?: number | null; primary?: boolean | null } | null;
  // Intervals.icu computes power fields itself (icu_-prefixed) — more
  // reliably populated than the Strava-mirrored average_watts/
  // weighted_average_watts, which the API doesn't always carry through.
  // Keep both and prefer the icu_ ones (see bestAverageWatts() below).
  icu_average_watts?: number | null;
  icu_weighted_avg_watts?: number | null;
  average_watts?: number | null;
  weighted_average_watts?: number | null;
  // Intensity Factor (NP/FTP) — ⚠️ déjà un %FTP sur une échelle ~0-150,
  // PAS une fraction 0-1 (bug réel trouvé et corrigé une fois dans ce
  // projet, voir completedRideZone/plan-calendar-types.ts et CLAUDE.md) :
  // confirmé via des exemples réels indexés du forum Intervals.icu
  // ("icu_intensity": 86.04798, un autre exemple à 65.5914 — deux chiffres
  // chacun, incompatibles avec une fraction qui plafonnerait vers 1.1-1.5).
  // Tout consommateur qui compare ce champ à un seuil IF conventionnel
  // (0.8, 1.0, 0.85...) doit comparer en %  (80, 100, 85...), jamais à la
  // fraction brute.
  icu_intensity?: number | null;
  icu_training_load?: number | null;
  icu_ftp?: number | null;
  icu_weight?: number | null;
  average_heartrate?: number | null;
  max_heartrate?: number | null;
  total_elevation_gain?: number;
  average_speed?: number;
  max_speed?: number;
  calories?: number | null;
  icu_ctl?: number | null;
  icu_atl?: number | null;
  icu_tsb?: number | null;
  // Per-session RPE/feel, entered directly on Intervals.icu's activity page
  // (its own "RPE" and "Feel" inputs — separately toggleable there via
  // showRPE/showFeel, confirmed against the platform's OpenAPI schema) —
  // the app's local sessionFeedback quick-entry is now a fallback for
  // activities not (yet) rated there, not the primary source. icu_rpe is
  // Intervals.icu's own field; perceived_exertion mirrors Strava's when an
  // activity syncs in from there without ever being edited on Intervals.icu.
  icu_rpe?: number | null;
  perceived_exertion?: number | null;
  feel?: number | null;
  // ⚠️ Champs ajoutés pour le chantier "Upgrade AI training-analysis" —
  // confiance variable, à confirmer via le dump réel de /api/intervals/debug
  // (voir ce fichier) avant de s'y fier à 100% :
  // - `description` : écrit déjà de façon confirmée (createManualActivity
  //   plus bas, kg_lifted/session_rpe cross-vérifiés via le schéma OpenAPI
  //   public d'Intervals.icu — même objet Activity) — supposé symétrique en
  //   lecture (même champ, mêmes deux sens), jamais vérifié en live.
  // - `icu_pm_cp`/`icu_pm_w_prime`/`icu_pm_p_max` : le modèle de puissance
  //   propre à Intervals.icu (CP/W′/puissance max théorique, "power model"),
  //   recalculé en continu depuis TOUTE la courbe de puissance de
  //   l'athlète — bien plus robuste que la régression à 2-3 points de ce
  //   projet (fitCriticalPower). Noms confirmés par un post du forum
  //   "Server side data model for scripts" (le même post indique qu'un
  //   package npm officiel les documente désormais plus formellement, non
  //   consulté depuis ce sandbox).
  icu_pm_cp?: number | null;
  icu_pm_w_prime?: number | null;
  icu_pm_p_max?: number | null;
  /**
   * ⚠️ eFTP du modèle de puissance Intervals.icu — distinct de icu_ftp (FTP
   * réglée par l'athlète). Documentation initiale de ce champ CORRIGÉE
   * (retour utilisateur, confirmé via le forum Intervals.icu — "Power model
   * now complete") : contrairement à ce qu'on supposait, PAS recalculé
   * depuis TOUTE la courbe de puissance de l'athlète — dérivé du seul
   * MEILLEUR EFFORT MAXIMAL de CETTE sortie (modèle Morton 3-paramètres,
   * effort qualifiant 180s-30min). Un effort court/isolé suffit à gonfler
   * cette valeur — jamais une estimation stable en soi, voir
   * detectDataQualityFlags (pro-ride-analysis.ts) qui ne la compare plus
   * qu'en moyenne sur plusieurs sorties récentes, jamais sur une seule.
   */
  icu_pm_ftp?: number | null;
  description?: string | null;
}

/**
 * Un intervalle/répétition tel que détecté AUTOMATIQUEMENT par Intervals.icu
 * (son propre algorithme, distinct du découpage séquentiel synthétisé par
 * cette app depuis le script prévu — voir interval-adherence-types.ts) —
 * via `GET /activity/{id}?intervals=true`. ⚠️ Champs eux-mêmes
 * BEST-EFFORT : confirmés uniquement via un post de forum communautaire
 * décrivant un exemple de réponse (`average_watts` entier, `zone` entier,
 * bornes min/max de zone), jamais la doc officielle (bloquée depuis ce
 * sandbox) — à corriger contre un vrai dump avant de considérer ce type
 * figé. Les champs qui ne sont pas directement utilisés dans cette app sont
 * volontairement omis plutôt que deviné à l'aveugle.
 */
export interface IntervalsLap {
  id?: number;
  type?: string;
  start_index?: number;
  end_index?: number;
  elapsed_time?: number;
  moving_time?: number;
  distance?: number;
  average_watts?: number | null;
  max_watts?: number | null;
  average_heartrate?: number | null;
  max_heartrate?: number | null;
  average_cadence?: number | null;
  zone?: number | null;
  zone_min_watts?: number | null;
  zone_max_watts?: number | null;
  /** Vrai pour un intervalle de travail, faux pour une récupération — nom non confirmé, à vérifier contre un vrai dump. */
  intensity?: string | null;
}

/** Réponse de GET /activity/{id}?intervals=true — même objet Activity, avec les intervalles en plus sous cette clé (nom de clé lui-même best-effort, voir IntervalsLap). */
export interface IntervalsActivityWithLaps extends IntervalsActivity {
  icu_intervals?: IntervalsLap[] | null;
}

/**
 * Un événement du calendrier Intervals.icu (`GET /athlete/{id}/events`) —
 * couvre les séances planifiées QUE L'ATHLÈTE A POSÉES DIRECTEMENT SUR
 * INTERVALS.ICU (pas via cette app), invisibles jusqu'ici (cette app ne lit
 * que son propre Firestore pour "la séance prévue du jour", voir
 * use-ride-analysis.ts). Champs confirmés via la documentation communautaire
 * du endpoint d'écriture symétrique déjà utilisé par cette app
 * (createPlannedWorkout, même shape probable) + des posts de forum sur le
 * endpoint de lecture — `category`/`oldest`/`newest` confirmés avec une
 * bonne confiance (plusieurs sources indépendantes), le détail du script
 * structuré en lecture (`description`) est une extrapolation symétrique du
 * côté écriture, pas confirmée séparément.
 */
export interface IntervalsCalendarEvent {
  id: number;
  category?: string;
  type?: string;
  name?: string;
  start_date_local?: string;
  description?: string | null;
  moving_time?: number | null;
  /** Posé par Intervals.icu une fois l'événement rapproché d'une activité réelle — absent si jamais réalisé. */
  icu_training_load?: number | null;
}

export interface IntervalsWellness {
  id: string;
  weight?: number;
  restingHR?: number;
  hrv?: number;
  hrvSDNN?: number;
  sleepSecs?: number;
  /** The real 0-100 sleep score — see mergeDailyWellness() in lifestyle-types.ts, which is what actually reads this. */
  sleepScore?: number;
  /**
   * NOT a percentage, despite the type — Intervals.icu's own derived 1-4
   * band (1=Great 90-100, 2=Good 80-89, 3=Average 60-79, 4=Poor <60,
   * confirmed against their public Wellness Fields doc and a live
   * account). Caught live: this app's own `sleepQuality` field means
   * "0-100" everywhere (UI %, AI prompts, readiness computation) — code
   * reading a wellness entry's quality must use `sleepScore`, not this
   * field directly (sleepQualityBandToScore() in lifestyle-types.ts is
   * the only place this raw value should ever be converted, as a
   * last-resort fallback when sleepScore itself is absent).
   */
  sleepQuality?: number;
  readiness?: number;
  fatigue?: number;
  mood?: number;
  motivation?: number;
  injury?: number;
  // ⚠️ Nouveaux champs subjectifs — chantier "Upgrade AI training-analysis".
  // Confirmés comme existant par plusieurs posts de forum Intervals.icu
  // (un exemple de record wellness liste explicitement soreness/fatigue/
  // stress/mood/motivation côte à côte) — même échelle 1-4 (plus bas =
  // mieux) que fatigue/mood/motivation déjà typés ci-dessus d'après ces
  // mêmes sources, mais les sources elles-mêmes divergent sur 1-4 vs 1-5 :
  // jamais interprété comme un pourcentage ici (même piège déjà corrigé une
  // fois pour sleepQuality, voir son commentaire plus haut), juste un
  // chiffre brut relayé au modèle avec son échelle explicitée dans le
  // prompt plutôt que recalculé. "illness" n'apparaît dans aucune source
  // trouvée comme un champ SÉPARÉ — `injury` (déjà typé) semble couvrir ce
  // terrain côté Intervals.icu.
  soreness?: number;
  stress?: number;
  spO2?: number;
  systolic?: number;
  diastolic?: number;
  ctl?: number;
  atl?: number;
  ctlLoad?: number;
  atlLoad?: number;
  rampRate?: number;
  ctl2?: number;
  atl2?: number;
}

/**
 * One best-power-for-duration curve (mean-max power), computed by
 * Intervals.icu from the athlete's real ride files — not a manually
 * entered personal record. `secs`/`values` are parallel arrays: the best
 * average power (W) the athlete has ever held for that many seconds, over
 * whatever period the curve covers (see getPowerCurve()).
 */
export interface IntervalsPowerCurve {
  id: string;
  secs: number[];
  values: number[];
}

export interface IntervalsFitnessDay {
  date: string;
  ctl: number;
  atl: number;
  tsb: number;
  trainingLoad: number;
}

export interface IntervalsActivityStream {
  watts?: { data: number[] };
  heartrate?: { data: number[] };
  cadence?: { data: number[] };
  altitude?: { data: number[] };
  distance?: { data: number[] };
  time?: { data: number[] };
  latlng?: { data: [number, number][] };
}

export interface IntervalsPowerZone {
  id: number;
  name: string;
  min: number;
  max: number;
  color: string;
}

/**
 * A planned-workout event to push to the athlete's Intervals.icu calendar.
 * `externalId` drives upsertOnUid=true — sending the same id again (e.g. the
 * user edits and re-sends today's proposal) updates the existing calendar
 * entry instead of creating a duplicate, mirroring how `getActivitiesRaw`
 * already treats the API's own gotchas as things to design around rather
 * than trust blindly.
 */
export interface PlannedWorkoutEvent {
  externalId: string;
  name: string;
  /** Intervals.icu's own type vocabulary — "Ride", "VirtualRide", "Run"... */
  sportType: string;
  /** yyyy-MM-dd — Intervals.icu schedules the event on this local date. */
  startDateLocal: string;
  /**
   * Structured workout text in Intervals.icu's workout-builder syntax —
   * section header lines (plain text, optionally suffixed "Nx" for a
   * repeat), each followed by one or more "- <duration> <target>" step
   * lines, e.g.:
   *   Warmup
   *   - 15m ramp 55-65%
   *
   *   Main Set 4x
   *   - 5m 95-105%
   *   - 3m 50%
   * This is what Intervals.icu itself parses into structured steps when
   * the event is saved — an inline "4x (5m 95% / 3m 50%)" one-liner looks
   * plausible but is NOT recognized and silently produces a workout with
   * no steps (confirmed against community reports of the same failure —
   * see daily-workout-recommendation-flow.ts's system prompt for the
   * generation rules).
   */
  description: string;
  durationSeconds?: number;
}

export interface PlannedWorkoutResult {
  id: string;
}

/**
 * Une activité RÉALISÉE (pas une séance planifiée — voir PlannedWorkoutEvent
 * ci-dessus) créée manuellement, sans fichier FIT/GPX à uploader — retour
 * utilisateur : "seras t il possible d'exporter la séance de muscu vers...
 * intervals". Endpoint corroboré via la documentation communautaire
 * (forum Intervals.icu + spec OpenAPI tierce) plutôt que la doc officielle
 * elle-même (inaccessible depuis ce sandbox, proxy réseau) — à vérifier au
 * premier envoi réel ; l'erreur de l'API remonte telle quelle si le
 * endpoint/schéma s'avère légèrement différent (voir postIntervals).
 * Contrairement à /events (upsertOnUid), cette API n'a pas de notion
 * d'upsert par id externe — renvoyer la même séance créerait un doublon,
 * jamais une mise à jour ; c'est à l'appelant de ne jamais renvoyer une
 * activité déjà exportée (voir intervalsActivityId, strength-log-types.ts).
 */
export interface ManualActivityInput {
  name: string;
  /** Intervals.icu's own type vocabulary — "WeightTraining" pour une séance de musculation. */
  type: string;
  /** yyyy-MM-dd — cette app ne suit pas d'heure de départ précise pour une séance muscu, seulement le jour ; l'heure est fixée à midi local plutôt que minuit pour éviter un horodatage trompeur. */
  startDateLocal: string;
  /**
   * Détail texte libre — Intervals.icu n'a pas de modèle structuré
   * séries/répétitions pour une activité créée via l'API (confirmé par les
   * retours de la communauté), donc c'est ici que le détail exercice par
   * exercice atterrit (voir formatStrengthLogDescription).
   */
  description: string;
  durationSeconds?: number;
  /**
   * Poids total soulevé (kg) — retour utilisateur : "on a la charge...
   * pourquoi ça ne le remonte pas". `kg_lifted` confirmé comme vrai champ de
   * l'Activity Intervals.icu via son schéma OpenAPI public (le seul dont
   * l'app dispose déjà les données sans rien demander de plus à
   * l'athlète — voir totalWeightLiftedKg, strength-log-types.ts). Absent
   * (jamais 0 envoyé) pour une séance purement au poids du corps — "?"
   * reste honnête plutôt qu'un zéro qui laisserait croire à une charge
   * réellement nulle.
   */
  weightLiftedKg?: number;
  /**
   * RPE de séance (1-10) — seul signal qu'Intervals.icu peut utiliser pour
   * calculer son "Load" sur une activité manuelle sans FC/puissance (`Load`
   * dépend normalement de la FC pendant l'effort, absente ici ; à défaut
   * `session_rpe` est le champ que la communauté confirme utiliser pour une
   * séance muscu). Jamais envoyé si l'athlète n'a pas réellement saisi de
   * RPE (voir StrengthSessionLog.sessionRpe) — Load reste "?" sur
   * Intervals.icu plutôt qu'un chiffre inventé côté app.
   */
  sessionRpe?: number;
}

export interface ManualActivityResult {
  id: string;
}

/** Explicit field list for GET /activities — see IntervalsActivity for why. */
const ACTIVITY_FIELDS = [
  'id', 'name', 'type', 'source', 'start_date_local', 'moving_time', 'elapsed_time',
  'distance', 'gear', 'icu_average_watts', 'icu_weighted_avg_watts',
  'average_watts', 'weighted_average_watts', 'icu_intensity', 'icu_training_load',
  'icu_ftp', 'icu_weight', 'average_heartrate', 'max_heartrate',
  'total_elevation_gain', 'average_speed', 'max_speed', 'calories',
  'icu_ctl', 'icu_atl', 'icu_tsb', 'icu_rpe', 'perceived_exertion', 'feel',
].join(',');

// ── Pure helpers ─────────────────────────────────────────────────────

export interface PowerFieldsLike {
  icu_average_watts?: number | null;
  icu_weighted_avg_watts?: number | null;
  average_watts?: number | null;
  weighted_average_watts?: number | null;
}

/**
 * Best available AVERAGE-power reading (arithmetic mean watts over moving
 * time) — deliberately never the weighted / normalized-power fields
 * (`icu_weighted_avg_watts`/`weighted_average_watts`, Intervals.icu's and
 * Strava's names for Normalized Power), which this used to prefer first.
 * That was a real bug, caught via user report ("vérifie les données de
 * cette tuile" on Fueling vs Workload): NP is computed to weight harder
 * efforts more heavily — by design HIGHER than plain average power on any
 * ride with variable intensity (intervals, hills, group-ride surges) — so
 * every "kJ ≈ kcal mechanical work" calculation built on this helper
 * (`load-types.ts` weekly kJ budget, `fueling-types.ts` burned-kcal) was
 * silently inflated, on exactly the rides where it matters most. Both of
 * those explicitly document "travail mécanique réel, pas un TSS pondéré
 * arbitrairement" as their whole reason to exist — the bug undermined that
 * on every call. The NP fields are kept as a last-resort fallback (still a
 * power-based estimate, better than nothing) only when no real average is
 * present at all — never silently swapped in ahead of it. Null if no power
 * field is present or positive.
 */
export interface SportTypeFieldsLike {
  type?: string | null;
}

/**
 * Exclut un type d'activité dont ce projet a une preuve DIRECTE qu'il
 * n'est jamais du vélo — volontairement une liste NOIRE minimale (un seul
 * type aujourd'hui), jamais une liste blanche par motif ("/ride/i" sur
 * `type`) : un premier essai de liste blanche a été abandonné après avoir
 * cassé un cas déjà couvert par ce projet — une COURSE cycliste peut
 * porter un type qui ne contient jamais "ride" dans son nom (voir
 * summarizeRecentSessions/daily-workout-types.test.ts, fixture
 * `type: 'Race'` avec icu_intensity réel). Sans accès réseau à
 * Intervals.icu depuis ce sandbox pour vérifier la vraie taxonomie de
 * types, un faux négatif (une activité non-vélo rare qui passe au
 * travers) est bien moins grave qu'un faux positif (une vraie sortie/
 * course vélo exclue à tort d'un calcul qui en dépend).
 *
 * "WeightTraining" est le seul type dont ce projet a une preuve directe,
 * lue dans son propre code (strava-api.ts, `buildStravaActivityBody` —
 * `sport_type: 'WeightTraining'` pour l'export d'une séance muscu vers
 * Strava) : le cas concret relevé par une revue externe — une séance
 * muscu exportée vers Strava puis réimportée dans Intervals.icu via la
 * synchro Strava→Intervals.icu de l'athlète (entièrement hors du
 * contrôle de cette app) — polluerait sinon le gouverneur de charge
 * interne (RPE/feelings/charge), un construct explicitement cycliste.
 */
export function isReimportedStrengthActivityType(activity: SportTypeFieldsLike): boolean {
  return activity.type === 'WeightTraining';
}

export interface DedupableActivity {
  start_date_local?: string;
  moving_time?: number;
  distance?: number;
}

/** Plus de distance/durée réelle gagne — un doublon reconnu par la revue externe (§1.7) n'a typiquement que la date comme titre, rien d'autre. */
function activityCompletenessScore(a: DedupableActivity): number {
  let score = 0;
  if (a.distance != null && a.distance > 0) score += 2;
  if (a.moving_time != null && a.moving_time > 0) score += 1;
  return score;
}

const DEDUPE_START_WINDOW_MS = 5 * 60 * 1000;
const DEDUPE_DURATION_TOLERANCE = 0.1;

/**
 * Revue externe (UX/engine) §1.7 : "samedi 26 septembre (Strava) apparaît
 * deux fois" / "plusieurs entrées Strava n'ont qu'une date comme titre,
 * sans distance ni durée" — des doublons visibles dans la liste
 * d'activités elle-même, quelle qu'en soit la cause (réimport via la
 * synchro Strava→Intervals.icu de l'athlète d'une activité déjà exportée
 * par cette app, un double-sync côté Intervals.icu...). Plutôt que de
 * deviner la cause exacte (aucun champ `strava_id`/équivalent n'est
 * aujourd'hui exposé par ce projet pour tracer un réimport avec certitude
 * — même limite network-blocked que documentée partout ailleurs dans ce
 * fichier), ceci collabse ce qui est OBSERVABLEMENT redondant dans la
 * liste déjà reçue : deux activités dont le départ est à moins de 5
 * minutes d'écart ET dont la durée concorde à 10% près (ou dont l'une des
 * deux n'a carrément aucune durée — le cas exact "titre = juste une
 * date") sont fusionnées, en gardant celle qui porte le plus de données
 * réelles (distance/durée).
 *
 * Volontairement limité à la PROXIMITÉ TEMPORELLE DE DÉPART, jamais à la
 * seule proximité de durée : trois sorties DISTINCTES mais de durée
 * similaire (ex. "3 sorties de ~35min le même jour") ne partagent presque
 * jamais un départ à moins de 5 minutes d'écart si elles sont réellement
 * séquentielles — un faux positif qui fusionnerait de vraies séances
 * distinctes serait bien pire qu'un doublon affiché deux fois (perdre de
 * vraies données d'entraînement plutôt que de voir une ligne en trop).
 *
 * Appliqué une seule fois, à la source (IntervalsProvider.fetchReads) —
 * tous les consommateurs (Journal, recalibration/volume hebdo, séances
 * récentes, gouverneur...) héritent du même correctif sans changement de
 * leur propre code, même discipline que `bestAverageWatts`/`feelToScore`.
 */
export function dedupeActivities<T extends DedupableActivity>(activities: T[]): T[] {
  const kept: T[] = [];
  for (const a of activities) {
    const aStart = a.start_date_local ? new Date(a.start_date_local).getTime() : NaN;
    const dupIndex = !isNaN(aStart)
      ? kept.findIndex((k) => {
          const kStart = k.start_date_local ? new Date(k.start_date_local).getTime() : NaN;
          if (isNaN(kStart) || Math.abs(aStart - kStart) > DEDUPE_START_WINDOW_MS) return false;
          const aDur = a.moving_time ?? 0;
          const kDur = k.moving_time ?? 0;
          if (aDur === 0 || kDur === 0) return true;
          return Math.abs(aDur - kDur) <= DEDUPE_DURATION_TOLERANCE * Math.max(aDur, kDur);
        })
      : -1;
    if (dupIndex === -1) {
      kept.push(a);
    } else if (activityCompletenessScore(a) > activityCompletenessScore(kept[dupIndex])) {
      kept[dupIndex] = a;
    }
  }
  return kept;
}

export function bestAverageWatts(activity: PowerFieldsLike): number | null {
  const watts = activity.icu_average_watts ?? activity.average_watts ?? activity.icu_weighted_avg_watts ?? activity.weighted_average_watts;
  return watts != null && watts > 0 ? watts : null;
}

export interface RpeFieldsLike {
  icu_rpe?: number | null;
  perceived_exertion?: number | null;
}

/** Best available session RPE (1-10, entered on the activity's Intervals.icu page), preferring the icu_ field over the Strava-mirrored one — same preference order as bestAverageWatts. Null if neither is present. */
export function bestRpe(activity: RpeFieldsLike): number | null {
  const rpe = activity.icu_rpe ?? activity.perceived_exertion;
  return rpe != null ? rpe : null;
}

export interface FeelFieldLike {
  feel?: number | null;
}

/**
 * Converts Intervals.icu's 1-5 "Feel" rating onto the -1..1 scale this app's
 * own bien/neutre/mauvais feeling score already uses (see FEELING_SCORE in
 * session-feedback-types.ts), so the two sources can be trended together
 * and merged into the same series (see use-governor.ts, intervalsFeelSeries
 * + localFeelingSeries).
 *
 * ⚠️ Bug réel corrigé : ce champ est une échelle DESCENDANTE — 1 = "Strong"
 * (le meilleur ressenti), 5 = le pire — l'inverse de la convention
 * "plus haut = mieux" que ce commentaire supposait à tort avant ce
 * correctif (et qu'utilise `FEELING_SCORE` côté app). Retour utilisateur,
 * capture d'écran Intervals.icu à l'appui : une sortie avec Feel="Strong"
 * (positif) et RPE bas était décrite par l'analyse IA comme un "feeling
 * négatif" — `feelToScore` renvoyait -1 pour ce qui est en réalité le
 * MEILLEUR ressenti possible. Confirmé via le forum Intervals.icu ("API
 * returns inverted 'feel' for activities", résolu "not a bug" — c'est le
 * comportement voulu de leur API, pas une inversion accidentelle) — accès
 * direct à forum.intervals.icu bloqué depuis ce sandbox (même limite que
 * documentée partout ailleurs dans ce fichier pour intervals.icu), mais
 * `WebSearch` (contrairement à `WebFetch` sur le domaine lui-même) a pu
 * atteindre l'extrait indexé de ce fil, qui confirme explicitement
 * "strong activities receive a value of 1 (out of 5) and weak activities
 * receive a value of 5 (out of 5)". Null si l'activité n'a pas de note.
 */
export function feelToScore(activity: FeelFieldLike): number | null {
  if (activity.feel == null) return null;
  return (3 - activity.feel) / 2;
}

/**
 * Formats a failed Intervals.icu response into an error message that
 * actually says something — status, the URL that was hit, and the
 * response body (Intervals.icu's 4xx responses often carry a JSON body
 * naming the invalid field/param, e.g. on a 422). Every prior version of
 * this file's error handling dropped the body entirely (just
 * "Error {status}: {statusText}"), which is exactly why the two real bugs
 * found via ride-analysis (wrong path → 404, wrong streams param shape →
 * 422) took two guess-and-check round trips each to pin down instead of
 * one look at the actual API response.
 */
async function describeIntervalsError(response: Response): Promise<string> {
  const body = await response.text().catch(() => '');
  const bodySuffix = body ? ` — ${body.slice(0, 500)}` : '';
  return `Intervals.icu API Error ${response.status} (${response.url}): ${response.statusText}${bodySuffix}`;
}

// ── Service ──────────────────────────────────────────────────────────

export class IntervalsService {
  private baseUrl = 'https://intervals.icu/api/v1/athlete';
  private authHeader: string;

  constructor(private athleteId: string, private apiKey: string) {
    this.authHeader = 'Basic ' + btoa(`API_KEY:${apiKey}`);
  }

  private async fetchIntervals<T = unknown>(endpoint: string): Promise<T> {
    const response = await fetch(`${this.baseUrl}/${this.athleteId}${endpoint}`, {
      headers: {
        'Authorization': this.authHeader,
      },
    });

    if (!response.ok) {
      throw new Error(await describeIntervalsError(response));
    }

    return response.json();
  }

  /**
   * Same auth/error handling as fetchIntervals(), but for the handful of
   * endpoints that are NOT nested under /athlete/{athleteId}/... — a single
   * activity's detail and streams are addressed by their own (globally
   * unique) activity id, not scoped to an athlete. Routing them through
   * fetchIntervals() (as getActivity()/getActivityStreams() originally did)
   * produced a URL Intervals.icu's API has never served, silently 404ing —
   * this went unnoticed because both methods were unused anywhere in the
   * app until the ride-analysis feature became their first real caller.
   */
  private async fetchIntervalsAbsolute<T = unknown>(path: string): Promise<T> {
    const response = await fetch(`https://intervals.icu/api/v1${path}`, {
      headers: {
        'Authorization': this.authHeader,
      },
    });

    if (!response.ok) {
      throw new Error(await describeIntervalsError(response));
    }

    return response.json();
  }

  /** Same shape as fetchIntervalsAbsolute(), for the PUT update-activity endpoint (see updateActivity() below). */
  private async putIntervalsAbsolute<T = unknown>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`https://intervals.icu/api/v1${path}`, {
      method: 'PUT',
      headers: {
        'Authorization': this.authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      throw new Error(await describeIntervalsError(response));
    }

    return response.json();
  }

  /** Profil athlète avec CTL/ATL/TSB/FTP actuels (fusionne /athlete et /wellness) */
  async getAthlete(): Promise<IntervalsAthlete> {
    const today = new Date().toISOString().slice(0, 10);
    const [profile, wellness] = await Promise.all([
      this.fetchIntervals<IntervalsAthleteRaw>(''),
      this.fetchIntervals<IntervalsWellnessEntry>(`/wellness/${today}`)
        .catch(() => null),
    ]);

    // Extract cycling FTP/LTHR/max HR from sportSettings (find the entry whose types include "Ride")
    const cyclingSport = profile.sportSettings?.find(s => s.types?.some(t => /ride/i.test(t)));
    const settings = cyclingSport ?? profile.sportSettings?.[0];
    const ftp = settings?.ftp;
    const lthr = settings?.lthr;
    const maxHr = settings?.max_hr;

    // Prefer icu_weight (Intervals-tracked) over weight (Strava-synced, often null)
    const weight = profile.icu_weight ?? profile.weight;

    return {
      id: profile.id,
      name: profile.name || [profile.firstname, profile.lastname].filter(Boolean).join(' ') || undefined,
      ftp,
      weight,
      lthr,
      maxHr,
      ctl: wellness?.ctl,
      atl: wellness?.atl,
      tsb: wellness?.ctl != null && wellness?.atl != null ? wellness.ctl - wellness.atl : undefined,
      rampRate: wellness?.rampRate,
      trainingLoad: wellness?.ctlLoad,
      bikes: profile.bikes,
    };
  }

  /**
   * Activités entre deux dates (YYYY-MM-DD).
   * The list endpoint returns a lean default field set that silently
   * excludes power data unless requested explicitly via `fields` — without
   * it, average_watts/icu_average_watts/etc. come back undefined even on
   * activities that do have a power meter.
   */
  async getActivities(oldest: string, newest?: string): Promise<IntervalsActivity[]> {
    const params = new URLSearchParams({ oldest, fields: ACTIVITY_FIELDS });
    if (newest) params.set('newest', newest);
    return this.fetchIntervals<IntervalsActivity[]>(`/activities?${params}`);
  }

  /**
   * Same as getActivities, but WITHOUT the `fields=` sparse-fieldset param.
   * The `gear_id` mixup earlier proved this API silently drops any field
   * name it doesn't recognize from a `fields=` list rather than erroring —
   * so a nested field like `gear` may not survive that sparse-fieldset path
   * even under its correct name (unverified, and expensive to re-verify
   * live). This method sidesteps the guesswork entirely for the one caller
   * that actually needs `gear.id`: it requests the full, unfiltered
   * response shape, which is the exact shape a live debug dump already
   * confirmed does carry `gear: { id, ... }` correctly. Costs a heavier
   * payload — acceptable since it's only called once per explicit sync
   * click, not on every page load.
   */
  async getActivitiesRaw(oldest: string, newest?: string): Promise<IntervalsActivity[]> {
    const params = new URLSearchParams({ oldest });
    if (newest) params.set('newest', newest);
    return this.fetchIntervals<IntervalsActivity[]>(`/activities?${params}`);
  }



  /** Données wellness entre deux dates */
  async getWellnessRange(oldest: string, newest: string): Promise<IntervalsWellness[]> {
    const params = new URLSearchParams({ oldest, newest });
    return this.fetchIntervals<IntervalsWellness[]>(`/wellness?${params}`);
  }

  /** Données wellness pour un jour donné */
  async getWellness(date: string): Promise<IntervalsWellness> {
    return this.fetchIntervals<IntervalsWellness>(`/wellness/${date}`);
  }

  /** Courbe de fitness (CTL/ATL/TSB) entre deux dates via /wellness endpoint */
  async getFitnessChart(oldest: string, newest: string): Promise<IntervalsFitnessDay[]> {
    const params = new URLSearchParams({ oldest, newest });
    const entries = await this.fetchIntervals<IntervalsWellnessEntry[]>(`/wellness?${params}`);
    return entries
      .filter(e => e.id && (e.ctl != null || e.atl != null))
      .map(e => ({
        date: e.id,
        ctl: e.ctl ?? 0,
        atl: e.atl ?? 0,
        tsb: (e.ctl ?? 0) - (e.atl ?? 0),
        trainingLoad: e.ctlLoad ?? 0,
      }));
  }

  /**
   * Best-power-for-duration curve (mean-max power), computed by
   * Intervals.icu from the athlete's real ride history — the auto-sync
   * source for the Riegel power records, so the athlete doesn't have to
   * re-type personal bests the platform already knows (see
   * pickPowerRecordsFromCurve() in riegel-types.ts). `curves` follows
   * Intervals.icu's own shorthand ("all", "1y", "42d"...) — defaults to
   * "all" so a new athlete's whole ride history counts toward it, not just
   * the last year.
   */
  async getPowerCurve(curves = 'all'): Promise<IntervalsPowerCurve[]> {
    const params = new URLSearchParams({ type: 'Ride', curves });
    const data = await this.fetchIntervals<{ list?: IntervalsPowerCurve[] }>(`/power-curves.json?${params}`);
    return data.list ?? [];
  }

  /** Détail d'une activité — endpoint top-level (l'id d'activité est unique globalement, pas besoin de le scoper par athlète, contrairement à la liste). */
  async getActivity(activityId: string): Promise<IntervalsActivity> {
    return this.fetchIntervalsAbsolute<IntervalsActivity>(`/activity/${activityId}`);
  }

  /**
   * Streams d'une activité (puissance, FC, cadence…) — même remarque que
   * getActivity() sur le chemin top-level. Chemin/paramètres confirmés
   * corrects en prod (l'erreur restante n'est plus un rejet de requête
   * mais une vraie réponse 422 applicative — voir l'appelant dans
   * /api/intervals/activities/[id] pour le cas Strava) : le chemin prend
   * le suffixe `.json` (même convention que `/power-curves.json`
   * ci-dessus), et `types` est une seule valeur séparée par des virgules
   * plutôt qu'un paramètre répété une fois par type.
   */
  async getActivityStreams(activityId: string, types: string[] = ['watts', 'heartrate', 'cadence']): Promise<IntervalsActivityStream> {
    const params = new URLSearchParams({ types: types.join(',') });
    return this.fetchIntervalsAbsolute<IntervalsActivityStream>(`/activity/${activityId}/streams.json?${params}`);
  }

  /** Zones de puissance */
  async getPowerZones(): Promise<IntervalsPowerZone[]> {
    return this.fetchIntervals<IntervalsPowerZone[]>(`/power-zones`);
  }

  /**
   * Détail d'une activité AVEC les intervalles auto-détectés par
   * Intervals.icu (`icu_intervals`, voir IntervalsLap) — même endpoint que
   * getActivity() plus `?intervals=true` (confirmé via un guide communautaire,
   * pas la doc officielle — voir IntervalsActivityWithLaps). Distinct du
   * découpage séquentiel de interval-adherence-types.ts (qui compare au
   * script PRÉVU) : ceci donne de vrais intervalles détectés même sans
   * aucun plan — utile pour une course ou une sortie libre avec de vraies
   * relances, qu'aucune comparaison au prévu ne pourrait jamais couvrir.
   */
  async getActivityWithLaps(activityId: string): Promise<IntervalsActivityWithLaps> {
    return this.fetchIntervalsAbsolute<IntervalsActivityWithLaps>(`/activity/${activityId}?intervals=true`);
  }

  /**
   * Événements du calendrier (séances planifiées, objectifs...) entre deux
   * dates — `oldest`/`newest` obligatoires côté Intervals.icu (confirmé par
   * plusieurs sources communautaires indépendantes). Sert à retrouver une
   * séance planifiée DIRECTEMENT sur Intervals.icu par l'athlète ou un
   * coach humain — jamais vue par cette app jusqu'ici, qui ne lisait que
   * son propre Firestore (voir use-ride-analysis.ts, findPlannedWorkoutForDate).
   * `category` optionnel — "WORKOUT" filtre aux séances plutôt qu'aux notes/
   * objectifs calendaires.
   */
  async getEvents(oldest: string, newest: string, category?: string): Promise<IntervalsCalendarEvent[]> {
    const params = new URLSearchParams({ oldest, newest });
    if (category) params.set('category', category);
    return this.fetchIntervals<IntervalsCalendarEvent[]>(`/events?${params}`);
  }

  private async postIntervals<T = unknown>(endpoint: string, body: unknown): Promise<T> {
    const response = await fetch(`${this.baseUrl}/${this.athleteId}${endpoint}`, {
      method: 'POST',
      headers: {
        'Authorization': this.authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Intervals.icu API Error ${response.status}: ${response.statusText}${text ? ` — ${text.slice(0, 300)}` : ''}`);
    }

    return response.json();
  }

  /**
   * Pushes (or upserts, via `externalId`) a single planned workout onto the
   * athlete's calendar — see PlannedWorkoutEvent for why the upsert id
   * matters. `upsertOnUid=true` makes Intervals.icu update the existing
   * calendar entry instead of creating a duplicate when the same
   * externalId is sent again (e.g. the user edits and re-sends today's
   * proposal).
   */
  async createPlannedWorkout(event: PlannedWorkoutEvent): Promise<PlannedWorkoutResult> {
    const body = {
      category: 'WORKOUT',
      external_id: event.externalId,
      name: event.name,
      type: event.sportType,
      start_date_local: `${event.startDateLocal}T00:00:00`,
      description: event.description,
      ...(event.durationSeconds != null ? { moving_time: event.durationSeconds } : {}),
    };
    return this.postIntervals<PlannedWorkoutResult>('/events?upsertOnUid=true', body);
  }

  /** Voir ManualActivityInput pour le contexte (endpoint corroboré, pas d'upsert). */
  async createManualActivity(activity: ManualActivityInput): Promise<ManualActivityResult> {
    const body = {
      type: activity.type,
      name: activity.name,
      start_date_local: `${activity.startDateLocal}T12:00:00`,
      description: activity.description,
      manual: true,
      ...(activity.durationSeconds != null ? { moving_time: activity.durationSeconds } : {}),
      // kg_lifted/session_rpe : noms de champ confirmés via le schéma
      // OpenAPI public d'Intervals.icu (Activity) — voir ManualActivityInput
      // pour le détail de pourquoi chacun n'est envoyé que s'il porte une
      // vraie valeur.
      ...(activity.weightLiftedKg != null && activity.weightLiftedKg > 0 ? { kg_lifted: activity.weightLiftedKg } : {}),
      ...(activity.sessionRpe != null ? { session_rpe: activity.sessionRpe } : {}),
    };
    return this.postIntervals<ManualActivityResult>('/activities/manual', body);
  }

  /**
   * Met à jour une activité DÉJÀ existante — chantier "debrief Stella
   * post-sortie" (voir CLAUDE.md). PUT /api/v1/activity/{id}, endpoint
   * top-level comme getActivity()/getActivityStreams() (l'id d'activité est
   * unique globalement, pas scopé par athlète). Champs confirmés via
   * plusieurs sources indépendantes (clients MCP tiers/forum, pas la doc
   * officielle — même limite network-blocked que documentée partout
   * ailleurs dans ce fichier) : `icu_rpe` (1-10, le champ NATIF Intervals.icu
   * — jamais `perceived_exertion`, qui ne fait que relayer Strava en
   * lecture seule, voir bestRpe() plus bas) et `feel` (1-5, 1=Strong/meilleur
   * — même sens que feelToScore() déjà en place, confirmé une fois via le
   * forum "API returns inverted 'feel' for activities"). `description`
   * REMPLACE tout le texte existant côté Intervals.icu (aucun endpoint
   * d'ajout) — l'appelant doit déjà avoir concaténé au texte actuel
   * (getActivity().description) s'il veut préserver une note antérieure
   * plutôt que l'écraser.
   */
  async updateActivity(activityId: string, patch: ActivityUpdateInput): Promise<void> {
    const body: Record<string, unknown> = {};
    if (patch.icuRpe != null) body.icu_rpe = patch.icuRpe;
    if (patch.feel != null) body.feel = patch.feel;
    if (patch.description != null) body.description = patch.description;
    if (Object.keys(body).length === 0) return;
    await this.putIntervalsAbsolute(`/activity/${activityId}`, body);
  }
}

export interface ActivityUpdateInput {
  /** 1 (très facile) à 10 (effort maximal). */
  icuRpe?: number;
  /** 1 (Strong/meilleur) à 5 (mauvais) — échelle Intervals.icu, voir feelToScore(). */
  feel?: number;
  /** Remplace tout le texte existant — voir le commentaire de updateActivity(). */
  description?: string;
}
