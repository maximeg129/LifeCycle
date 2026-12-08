'use server';
/**
 * @fileOverview Full narrative analysis of one completed ride, built from
 * real Intervals.icu activity + stream data (never guessed) — normalized
 * power, power/HR zone time, pacing, fitted against the athlete's current
 * CTL/ATL/TSB and Coach Memory context. See ride-analysis-types.ts
 * (components/coach/) for the pure stream-crunching that produces the
 * numbers this flow's prompt is built from — this file only formats them
 * and asks Claude for a narrative reading, exactly like every other flow's
 * split between deterministic data and the model's interpretation of it.
 *
 * - rideAnalysis - Runs the flow.
 * - RideAnalysisInput / RideAnalysisOutput - Types for the above.
 */

import { z } from 'zod';
import { type FlowResult } from '@/ai/anthropic';
import { invokeCoachJson } from '@/ai/coach/invokeCoach';
import { withCoachOutputContract } from '@/ai/coach/outputContract';
import { parseStructuredWorkoutProfile } from '@/components/cycling/plan-calendar-types';

const ZoneBucketSchema = z.object({
  zone: z.number(),
  label: z.string(),
  minutes: z.number(),
  pctOfRide: z.number(),
});
type ZoneBucketInput = z.infer<typeof ZoneBucketSchema>;

// Distribution 3 zones (R18, Seiler — domain/cycling/metrics/zones.ts),
// distincte du modèle 7 zones ci-dessus (power-zones-3-zone-distribution-
// required, evidence/rules.ts) : la cible ~80% basse intensité qu'elle
// permet de vérifier est descriptive (observation d'athlètes très
// entraînés), jamais une prescription — voir la garde-fou dans le prompt
// système plus bas.
const ThreeZoneBucketSchema = z.object({
  id: z.enum(['zone1', 'zone2', 'zone3']),
  label: z.string(),
  minutes: z.number(),
  pctOfRide: z.number(),
});
type ThreeZoneBucketInput = z.infer<typeof ThreeZoneBucketSchema>;

// Durabilité (R07/R08/R10, ride-analysis-2-power-profile-by-accumulated-tier,
// domain/cycling/metrics/durability.ts) — profil de puissance maximale
// moyenne (MMP) à chaque palier de travail accumulé (kJ/kg) franchi PENDANT
// cette sortie. Comparaison "à froid vs fatigué" DANS la même sortie (pas
// de comparaison à l'historique d'autres sorties — non câblée, voir le
// commentaire plus bas) mais déjà une vraie lecture de durabilité au sens
// de la règle : jamais un seuil labo, jamais un autre athlète.
const DurabilityTierSchema = z.object({
  tierKJPerKg: z.number().describe('Palier de travail accumulé (kJ/kg) — 0 = à froid, en début de sortie.'),
  reached: z.boolean().describe('Ce palier a-t-il été franchi pendant la sortie.'),
  mmp: z
    .array(z.object({ durationSeconds: z.number(), watts: z.number() }))
    .describe('MMP (W) par durée testée sur le segment de la sortie APRÈS ce palier — seulement les durées calculables (segment assez long).'),
});
type DurabilityTierInput = z.infer<typeof DurabilityTierSchema>;

// Réalisé vs prévu (interval-adherence-types.ts, components/coach/) — retour
// utilisateur : "que le coach fasse l'analyse de l'activité par rapport à
// l'activité prévue... est-ce que les intervalles sont bien respectés...
// il en découle soit des propositions du coach d'ajustement ou du
// questionnement par rapport à est-ce qu'on doit ajuster le plan." Les deux
// champs ci-dessous sont TOUS DEUX optionnels et indépendants l'un de
// l'autre côté schéma (le hook appelant les fournit ou les omet ensemble en
// pratique, mais rien ici ne le suppose) : `plannedWorkout` peut être fourni
// sans `intervalAdherence` (séance prévue trouvée mais pas de flux watts, ou
// durée réelle trop différente pour un découpage fiable — voir
// computeIntervalAdherence).
const IntervalAdherenceStepSchema = z.object({
  index: z.number(),
  targetDurationSeconds: z.number(),
  targetPctLow: z.number(),
  targetPctHigh: z.number(),
  actualAvgWatts: z.number(),
  actualPctFtp: z.number(),
  verdict: z.enum(['below', 'within', 'above']),
});
type IntervalAdherenceStepInput = z.infer<typeof IntervalAdherenceStepSchema>;

const RideAnalysisInputSchema = z.object({
  activity: z.object({
    name: z.string().optional(),
    type: z.string().optional(),
    date: z.string().describe('yyyy-MM-dd'),
    distanceKm: z.number().optional(),
    durationMinutes: z.number(),
    avgWatts: z.number().optional(),
    normalizedWatts: z.number().optional(),
    variabilityIndex: z.number().optional().describe('NP/avg power — pacing smoothness, ~1.0 is very even, >1.1 is spiky/punchy'),
    avgHeartrate: z.number().optional(),
    maxHeartrate: z.number().optional(),
    avgCadence: z.number().optional(),
    elevationGainM: z.number().optional(),
    trainingLoad: z.number().optional(),
    // ⚠️ Bug réel corrigé : c'est le champ brut icu_intensity d'Intervals.icu,
    // déjà sur une échelle ~0-150 %FTP (confirmé via des exemples réels
    // indexés du forum Intervals.icu, "icu_intensity": 86.04798/65.5914) —
    // PAS une fraction 0-1 comme le laissait croire l'ancienne description
    // ("intensity factor") et comme le formatage du prompt le supposait
    // (voir plus bas, `.toFixed(2)` sans division). Diviser par 100 au
    // moment d'écrire "IF" dans le texte envoyé au modèle (voir plus bas) —
    // ne jamais utiliser cette valeur brute telle quelle comme un IF.
    intensity: z.number().optional().describe('Intervals.icu icu_intensity field, raw (~0-150 %FTP scale, NOT a 0-1 fraction) — divide by 100 for a conventional IF'),
    rpe: z.number().optional().describe('1-10, athlete-entered on Intervals.icu'),
    feel: z.number().optional().describe('-1..1, converted from the athlete-entered 1-5 Feel rating'),
  }),
  powerZones: z.array(ZoneBucketSchema).optional().describe('Coggan 7-zone power distribution, % of FTP'),
  hrZones: z.array(ZoneBucketSchema).optional().describe('5-zone heart-rate distribution, % of max HR'),
  threeZoneDistribution: z
    .array(ThreeZoneBucketSchema)
    .optional()
    .describe('3-zone intensity distribution (R18, Seiler bounds — 0-80/80-100/100%+ FTP), distinct from the 7-zone Coggan model above.'),
  split: z.object({
    firstHalfAvgWatts: z.number(),
    secondHalfAvgWatts: z.number(),
    fade: z.enum(['negative', 'positive', 'even']),
    fadePct: z.number(),
  }).optional(),
  decoupling: z
    .object({
      efficiencyFirstHalf: z.number().describe('Puissance/FC moyenne, 1ère moitié.'),
      efficiencySecondHalf: z.number().describe('Puissance/FC moyenne, 2e moitié.'),
      decouplingPct: z.number().describe('% de perte d\'efficience entre les deux moitiés — positif = dérive cardiaque, négatif = amélioration.'),
    })
    .optional()
    .describe('Découplage Pw:HR (R06, domain/cycling/metrics/decoupling.ts) — absent si pas de flux watts ET FC de même longueur.'),
  athlete: z.object({
    ftp: z.number().optional(),
    ctl: z.number().optional(),
    atl: z.number().optional(),
    tsb: z.number().optional(),
  }).optional().describe("Athlete's current fitness state, for context — not necessarily the FTP that produced the zones above (see intensity/normalizedWatts, which already reflect it)."),
  durability: z
    .array(DurabilityTierSchema)
    .optional()
    .describe(
      'Profil de durabilité (MMP par palier de travail accumulé kJ/kg franchi pendant cette sortie) — voir domain/cycling/metrics/durability.ts. Absent si pas de flux watts ou pas de poids athlète connu.'
    ),
  plannedWorkout: z
    .object({
      title: z.string(),
      durationMinutes: z.number(),
      structuredWorkout: z.string().describe('Script "workout builder" Intervals.icu de la séance qui était PRÉVUE ce jour-là (plan d\'entraînement ou proposition IA) — jamais généré par ce flow. Jamais envoyé tel quel au modèle (voir formatPlannedWorkout) : ses cibles %FTP sont résolues en watts réels avant d\'entrer dans le prompt, pour qu\'un pourcentage ne soit jamais confondu avec une valeur en watts dans le texte généré (revue externe §1.2).'),
    })
    .optional()
    .describe("La séance prévue ce jour-là, si elle a pu être retrouvée (plan actif daté ce jour, ou proposition IA du jour) — absente si aucun plan/proposition ne couvre cette date."),
  intervalAdherence: z
    .array(IntervalAdherenceStepSchema)
    .optional()
    .describe(
      'Comparaison étape par étape entre le script prévu et la puissance réellement tenue — découpage SÉQUENTIEL du flux watts réel selon les durées prévues (PAS des repères de tour vérifiés par Intervals.icu), donc approximatif si le rythme réel a dérivé du minutage prévu. Absent si aucune séance prévue trouvée, pas de flux watts/FTP, ou durée réelle trop éloignée de la durée prévue pour que ce découpage reste fiable.'
    ),
  coachContext: z.string().optional().describe('Structured Coach Memory context block (injuries, goals, lifestyle, kJ budget, internal load governor) — prefixed to the system prompt when present.'),

  // ── Chantier "Upgrade AI training-analysis" — niveau coach pro ─────────
  // Chaque champ ci-dessous est le résultat d'un calcul déterministe déjà
  // fait côté client/serveur (pro-ride-analysis.ts, interval-adherence-
  // types.ts, criticalPower.ts) — ce flow ne fait QUE les formater en texte
  // pour le prompt, jamais recalculer quoi que ce soit lui-même. Tous
  // optionnels et indépendants : chaque absence dégrade proprement vers une
  // section de prompt plus courte, jamais une exception.
  nativeIntervals: z
    .array(
      z.object({
        index: z.number(),
        durationSeconds: z.number(),
        avgWatts: z.number().nullable(),
        maxWatts: z.number().nullable(),
        avgHeartrate: z.number().nullable(),
        maxHeartrate: z.number().nullable(),
        avgCadence: z.number().nullable(),
      })
    )
    .optional()
    .describe('Intervalles/répétitions AUTO-DÉTECTÉS par Intervals.icu lui-même (son propre algorithme, pas le découpage séquentiel vs le script prévu — voir intervalAdherence) — utile même sans aucun plan (course, sortie libre avec de vraies relances).'),
  cadenceDistribution: z.array(z.object({ label: z.string(), minutes: z.number(), pctOfRide: z.number() })).optional(),
  torqueProfile: z
    .object({
      climbAvgTorqueNm: z.number().nullable(),
      climbAvgCadenceRpm: z.number().nullable(),
      climbMinutes: z.number(),
      flatAvgTorqueNm: z.number().nullable(),
      flatAvgCadenceRpm: z.number().nullable(),
      flatMinutes: z.number(),
    })
    .optional()
    .describe('Couple (Nm) et cadence moyens en montée (pente ≥3%) vs en plat (pente ≤1%, convention produit) — absent si aucun segment classable (sortie home trainer sans simulation de pente, par exemple).'),
  hrLagSeconds: z.number().nullable().optional().describe('Délai (s) entre un changement de puissance et la réponse FC, par cross-corrélation — purement descriptif, pas un jugement.'),
  efficiencyFactor: z.number().nullable().optional().describe('NP/FC moyenne de CETTE sortie.'),
  efficiencyTrend28d: z
    .object({ direction: z.enum(['improving', 'declining', 'stable']), deltaPct: z.number() })
    .optional()
    .describe('Tendance du facteur d\'efficience sur ~28 jours de sorties comparables.'),
  powerCurveComparison: z
    .array(
      z.object({
        durationSeconds: z.number(),
        rideWatts: z.number(),
        bestWatts: z.number(),
        isNewBest: z.boolean(),
        deltaPct: z.number(),
        window: z.enum(['28d', '90d']),
      })
    )
    .optional()
    .describe('MMP de cette sortie comparée aux meilleurs connus (courbe Intervals.icu) sur 28j et 90j, aux durées testées pour la durabilité.'),
  wPrimeBalance: z
    .object({
      minBalanceJoules: z.number(),
      minBalancePct: z.number(),
      matchesBurned: z.number(),
      cpWatts: z.number(),
      wPrimeMaxJoules: z.number(),
      source: z.enum(['intervals_icu_power_model', 'app_fit']).describe("D'où viennent CP/W′ : le fit interne de cette app sur les 2-3 records personnels de l'athlète, suivis dans le temps (app_fit — préféré) ou, à défaut, le modèle de puissance par-sortie d'Intervals.icu (icu_pm_cp/icu_pm_w_prime — repli, dérivé du meilleur effort de CETTE seule sortie, pas de toute la courbe de l'athlète)."),
    })
    .optional()
    .describe('Solde W′ balance (modèle intégral de Skiba 2012, R15) — minimum atteint et nombre de "matches" (excursions profondes) brûlés pendant cette sortie.'),
  loadContext: z
    .object({
      rampRate7dCtl: z.number().nullable(),
      rampRate28dCtl: z.number().nullable(),
      monotony: z.number().nullable(),
      strain: z.number().nullable(),
      intensityDistribution7d: z.object({ lowPct: z.number(), moderatePct: z.number(), highPct: z.number(), shape: z.enum(['polarized', 'pyramidal', 'threshold-heavy', 'balanced']) }).nullable(),
      intensityDistribution28d: z.object({ lowPct: z.number(), moderatePct: z.number(), highPct: z.number(), shape: z.enum(['polarized', 'pyramidal', 'threshold-heavy', 'balanced']) }).nullable(),
    })
    .optional()
    .describe("Contexte de charge au-delà de CTL/ATL/TSB (déjà dans `athlete`) : ramp rate, monotonie/strain (Foster, R21), distribution d'intensité 7j/28j."),
  recoveryContext: z
    .object({
      hrv: z.object({ today: z.number().nullable(), avg7d: z.number().nullable(), avg28d: z.number().nullable() }).nullable(),
      restingHr: z.object({ today: z.number().nullable(), avg7d: z.number().nullable(), avg28d: z.number().nullable() }).nullable(),
      sleepHours: z.object({ today: z.number().nullable(), avg7d: z.number().nullable(), avg28d: z.number().nullable() }).nullable(),
      subjectiveToday: z
        .object({
          fatigue: z.number().nullable(),
          soreness: z.number().nullable(),
          stress: z.number().nullable(),
          mood: z.number().nullable(),
          motivation: z.number().nullable(),
          injury: z.number().nullable(),
        })
        .nullable()
        .describe('Champs Intervals.icu 1-4/1-5 (plus bas = mieux selon la source communautaire) — citer le chiffre brut, jamais le convertir en %.'),
    })
    .optional()
    .describe('Marqueurs de récupération AU JOUR DE CETTE SORTIE vs leurs moyennes glissantes 7j/28j — jamais "aujourd\'hui" au sens calendaire si relu plus tard.'),
  dataQualityFlags: z.array(z.object({ code: z.string(), message: z.string() })).optional().describe('Anomalies de DONNÉE détectées (pic de puissance implausible, coupure FC, FTP figée...) — jamais une interprétation physiologique.'),
  planComplianceScore: z.object({ score: z.number(), rationale: z.string() }).optional().describe('Score 0-100 de respect du plan (durée/charge/intervalles) — CONVENTION produit, jamais un score sourcé scientifiquement : à relayer comme tel, pas comme une mesure objective.'),
  athleteNotes: z.string().nullable().optional().describe("Description/notes libres que l'athlète a saisies sur l'activité elle-même (Intervals.icu) — distinctes du RPE/Feel déjà structurés plus haut."),
  recentSessionsText: z.string().optional().describe('Résumé déjà formaté des ~28 derniers jours de séances (volume, tendance, répartition par zone) — voir training-history-types.ts.'),
  next7DaysPlannedText: z.string().optional().describe('Résumé déjà formaté des séances planifiées dans les 7 prochains jours, pour une recommandation qui tient compte de ce qui arrive.'),
}).describe('Input for the ride analysis flow.');

export type RideAnalysisInput = z.infer<typeof RideAnalysisInputSchema>;

// ── Section détaillée du "coach_detail" — findings + métriques à l'appui ──
// Chaque section cite les métriques RÉELLES déjà fournies dans le prompt
// (jamais inventées) qui soutiennent chaque finding — c'est la discipline
// "cite the specific metric behind each claim" du cadrage, rendue
// STRUCTURELLEMENT obligatoire plutôt qu'une simple instruction de prompt.
const CoachDetailSectionSchema = z.object({
  findings: z.array(z.string().min(1)).min(1).describe('Constats précis, chacun citant un chiffre réel des données fournies — jamais une généralité sans métrique à l\'appui.'),
  metrics: z.array(z.string()).describe('Les métriques exactes citées dans les findings ci-dessus, isolées (ex. "NP 245W", "IF 0.97", "HRV 42ms vs base 52ms") — pour qu\'un lecteur retrouve instantanément le chiffre source de chaque affirmation.'),
})

const FlagSchema = z.object({
  severity: z.enum(['info', 'watch', 'action']).describe('"info" : à noter, sans urgence. "watch" : pattern à surveiller sur les prochaines séances. "action" : nécessite une action concrète maintenant (repos, avis médical, retest FTP...).'),
  message: z.string().min(1),
})

const RecommendationSchema = z.object({
  title: z.string().min(1).describe('Ex. "Prochaine séance : 2x20min Z3" ou "Retester la FTP".'),
  rationale: z.string().min(1).describe('Pourquoi, en citant les données qui motivent cette recommandation.'),
})

/**
 * Sortie du flow — retour utilisateur, cadrage explicite (schéma donné
 * textuellement) : headline/session_score/narrative/coach_detail/flags/
 * recommendations/questions_for_athlete/missing_data, composé avec le
 * socle obligatoire de la maison (verdict/summary/recommendation/reasons/
 * uncertainty, withCoachOutputContract) — ce socle n'est PAS redondant
 * avec les nouveaux champs : `summary`/`recommendation` (singulier, contrat)
 * restent l'aperçu ultra-compact déjà exigé par
 * ride-analysis-7-one-sentence-synthesis, tandis que `narrative` (plusieurs
 * paragraphes) et `recommendations` (pluriel, détaillé) sont la vraie
 * profondeur demandée par ce chantier. `verdict` sert aussi de premier
 * niveau d'alerte structurel : "block" si les notes/données suggèrent une
 * douleur/blessure/maladie/symptôme à prendre au sérieux (voir la règle
 * dédiée dans le prompt système), cohérent avec le reste de l'app qui
 * n'utilise jamais ce niveau à la légère.
 */
const RideAnalysisOutputSchema = withCoachOutputContract({
  headline: z.string().min(1).nullable().describe('Un verdict en une phrase sur cette séance, ou null si vraiment rien de plus concis que `summary` ne vient — un repli déterministe (defaultHeadline) prend le relais côté appelant, jamais un titre inventé ici.'),
  sessionScore: z.object({
    score: z.number().min(1).max(10),
    justification: z.string().min(1).describe('Une phrase expliquant ce score — jamais un chiffre sans justification.'),
  }).describe("Note d'EXÉCUTION (a-t-on bien fait ce qui était prévu/pertinent), pas une note de forme physique ni de progression — une séance facile parfaitement exécutée mérite un score élevé."),
  narrative: z.string().min(1).describe("2-4 courts paragraphes, voix d'un coach, POUR L'ATHLÈTE : ce qui a bien marché, ce qui n'a pas marché, ce que ça veut dire, la suite. Langage clair, jargon minimal — jamais un simple condensé du coach_detail en dessous."),
  coachDetail: z.object({
    intentAndCompliance: CoachDetailSectionSchema,
    powerAndPacing: CoachDetailSectionSchema,
    heartRateAndEfficiency: CoachDetailSectionSchema,
    cadenceAndTechnique: CoachDetailSectionSchema,
    loadAndFatigue: CoachDetailSectionSchema,
    recoveryAndWellness: CoachDetailSectionSchema,
    athleteFeedbackResponse: CoachDetailSectionSchema,
    dataQualityAndSettings: CoachDetailSectionSchema,
  }).describe('Les 8 sections structurées, pour la vue "coach" — chacune doit exister même avec un seul finding honnête ("pas de donnée exploitable pour cet axe") plutôt qu\'être omise.'),
  flags: z.array(FlagSchema).describe('Peut être vide si rien ne mérite un signalement — jamais un flag "info" forcé juste pour remplir le tableau.'),
  recommendations: z.array(RecommendationSchema).min(1).describe('Prochaines séances ET ajustements de plan éventuels — au moins une, toujours justifiée.'),
  questionsForAthlete: z.array(z.string().min(1)).max(3).describe('0-3 questions qu\'un coach poserait pour combler une incertitude — jamais pour poser une question dont la réponse est déjà dans les données fournies.'),
  missingData: z.array(z.string()).describe('Ce qui manquait et son impact sur l\'analyse — tableau vide seulement si vraiment aucune donnée utile n\'était absente.'),
}).describe('Output of the ride analysis flow.');

export type RideAnalysisOutput = z.infer<typeof RideAnalysisOutputSchema>;

function formatZones(zones: ZoneBucketInput[] | undefined, label: string): string {
  if (!zones || zones.length === 0) return '';
  const lines = zones.filter((z) => z.minutes > 0).map((z) => `  - Z${z.zone} ${z.label} : ${z.minutes} min (${z.pctOfRide}%)`);
  if (lines.length === 0) return '';
  return `${label} :\n${lines.join('\n')}`;
}

function formatThreeZones(buckets: ThreeZoneBucketInput[] | undefined): string {
  if (!buckets || buckets.length === 0) return '';
  const lines = buckets.filter((b) => b.minutes > 0).map((b) => `  - ${b.label} : ${b.minutes} min (${b.pctOfRide}%)`);
  if (lines.length === 0) return '';
  return `RÉPARTITION 3 ZONES D'INTENSITÉ (Seiler, R18, distincte du modèle 7 zones ci-dessus) :\n${lines.join('\n')}`;
}

function formatDurationLabel(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  return `${Math.round(seconds / 60)}min`;
}

/** Ne garde que les paliers réellement franchis avec au moins une durée de MMP calculable — un palier non atteint n'apporte rien au prompt. */
function formatDurability(tiers: DurabilityTierInput[] | undefined): string {
  if (!tiers || tiers.length === 0) return '';
  const reached = tiers.filter((t) => t.reached && t.mmp.length > 0);
  if (reached.length === 0) return '';
  const lines = reached.map((t) => {
    const mmpText = t.mmp.map((m) => `${formatDurationLabel(m.durationSeconds)} : ${Math.round(m.watts)}W`).join(', ');
    return `  - ${t.tierKJPerKg} kJ/kg franchi : ${mmpText}`;
  });
  return `DURABILITÉ — puissance maximale moyenne (MMP) par palier de travail accumulé déjà franchi pendant cette sortie (comparaison à froid vs fatigué, DANS cette même sortie) :\n${lines.join('\n')}`;
}

/**
 * Revue externe (UX/engine) §1.2 : "3×4 min à 135–145% CP" devenait
 * "Puissance moyenne tenue à 145 W dans la plage prescrite (135–145 W
 * cible)" dans l'analyse générée — le modèle recopiait le nombre d'un
 * pourcentage comme s'il s'agissait déjà de watts. Root cause : le script
 * "workout builder" brut (des lignes "- 4min 135-145%") était interpolé
 * TEL QUEL dans le prompt, laissant au modèle le soin de faire lui-même la
 * conversion %FTP→watts — jamais garanti correct, et jamais vérifiable
 * après coup puisque le texte final ne distingue plus "ce qui était un
 * pourcentage" de "ce qui est un vrai watt". Corrigé en résolvant CHAQUE
 * étape en watts réels AVANT que le prompt ne soit construit (même
 * discipline que `computeIntervalAdherence`/`formatIntervalAdherence` pour
 * le réalisé, voir plus bas) — le modèle ne voit plus jamais un chiffre de
 * pourcentage brut à côté du mot "séance prévue".
 *
 * Sans FTP connue (cas rare — `athlete.ftp` est optionnel), affiche le %
 * cible mais TOUJOURS explicitement suffixé "% FTP", jamais un nombre nu
 * qui pourrait être relu comme des watts par le modèle.
 */
function formatPlannedWorkout(
  planned: { title: string; durationMinutes: number; structuredWorkout: string } | undefined,
  ftpWatts: number | undefined
): string {
  if (!planned) return '';
  const header = `SÉANCE PRÉVUE CE JOUR-LÀ : "${planned.title}" (${planned.durationMinutes} min)`;
  const steps = parseStructuredWorkoutProfile(planned.structuredWorkout);
  if (steps.length === 0) {
    // Script illisible/vide (cas rare, voir parseStructuredWorkoutProfile) —
    // garder seulement titre/durée, jamais le texte brut ambigu en repli.
    return header;
  }
  const lines = steps.map((s, i) => {
    const lo = s.pctFtpLow ?? s.pctFtp;
    const hi = s.pctFtpHigh ?? s.pctFtp;
    const pctLabel = lo === hi ? `${lo}% FTP` : `${lo}-${hi}% FTP`;
    if (ftpWatts != null && ftpWatts > 0) {
      const lowW = Math.round((lo / 100) * ftpWatts);
      const highW = Math.round((hi / 100) * ftpWatts);
      const wattsLabel = lowW === highW ? `${lowW} W` : `${lowW}-${highW} W`;
      return `  - Étape ${i + 1} (${formatDurationLabel(s.durationSeconds)}) : cible ${wattsLabel} (${pctLabel})`;
    }
    return `  - Étape ${i + 1} (${formatDurationLabel(s.durationSeconds)}) : cible ${pctLabel} (FTP inconnue — pas de watts calculables)`;
  });
  return `${header}\n${lines.join('\n')}`;
}

const VERDICT_LABEL: Record<IntervalAdherenceStepInput['verdict'], string> = {
  below: 'en dessous de la cible',
  within: 'dans la cible',
  above: 'au-dessus de la cible',
};

/**
 * Réalisé vs prévu, étape par étape — retour utilisateur : "est-ce que les
 * intervalles sont bien respectés ?". Formatte tel quel le découpage déjà
 * calculé par computeIntervalAdherence (interval-adherence-types.ts,
 * components/coach/) — ce flow ne recalcule rien, juste narre.
 */
function formatIntervalAdherence(steps: IntervalAdherenceStepInput[] | undefined): string {
  if (!steps || steps.length === 0) return '';
  const lines = steps.map((s) =>
    `  - Étape ${s.index + 1} (${formatDurationLabel(s.targetDurationSeconds)}, cible ${s.targetPctLow}-${s.targetPctHigh}%FTP) : tenue à ${s.actualPctFtp}%FTP (${s.actualAvgWatts}W) — ${VERDICT_LABEL[s.verdict]}`
  );
  return `RESPECT DES INTERVALLES (découpage séquentiel du flux réel selon les durées du script prévu — PAS des repères de tour vérifiés, approximatif si le rythme réel a dérivé du minutage prévu) :\n${lines.join('\n')}`;
}

function formatNativeIntervals(intervals: RideAnalysisInput['nativeIntervals']): string {
  if (!intervals || intervals.length === 0) return '';
  const lines = intervals.map((iv) => {
    const parts = [
      iv.avgWatts != null ? `${iv.avgWatts}W` : '',
      iv.maxWatts != null ? `(max ${iv.maxWatts}W)` : '',
      iv.avgHeartrate != null ? `FC ${iv.avgHeartrate}bpm` : '',
      iv.avgCadence != null ? `${Math.round(iv.avgCadence)}rpm` : '',
    ].filter(Boolean).join(' ');
    return `  - Intervalle ${iv.index + 1} (${formatDurationLabel(iv.durationSeconds)}) : ${parts || 'données insuffisantes'}`;
  });
  return `INTERVALLES AUTO-DÉTECTÉS (par Intervals.icu lui-même, pas le découpage vs script prévu) :\n${lines.join('\n')}`;
}

function formatCadenceDistribution(buckets: RideAnalysisInput['cadenceDistribution']): string {
  if (!buckets || buckets.length === 0) return '';
  const lines = buckets.filter((b) => b.minutes > 0).map((b) => `  - ${b.label} : ${b.minutes} min (${b.pctOfRide}%)`);
  if (lines.length === 0) return '';
  return `DISTRIBUTION DE CADENCE :\n${lines.join('\n')}`;
}

function formatTorqueProfile(profile: RideAnalysisInput['torqueProfile']): string {
  if (!profile) return '';
  const parts: string[] = [];
  if (profile.climbAvgTorqueNm != null) parts.push(`  - Montées (${Math.round(profile.climbMinutes)} min) : couple moyen ${profile.climbAvgTorqueNm} Nm à ${profile.climbAvgCadenceRpm ?? '?'} rpm`);
  if (profile.flatAvgTorqueNm != null) parts.push(`  - Plat (${Math.round(profile.flatMinutes)} min) : couple moyen ${profile.flatAvgTorqueNm} Nm à ${profile.flatAvgCadenceRpm ?? '?'} rpm`);
  if (parts.length === 0) return '';
  return `PROFIL DE COUPLE (montées ≥3% vs plat ≤1%, convention produit) :\n${parts.join('\n')}`;
}

function formatEfficiency(ef: number | null | undefined, trend: RideAnalysisInput['efficiencyTrend28d'], hrLag: number | null | undefined): string {
  const parts: string[] = [];
  if (ef != null) parts.push(`Facteur d'efficience (NP/FC) de cette sortie : ${ef}`);
  if (trend) {
    const label = trend.direction === 'improving' ? 'en amélioration' : trend.direction === 'declining' ? 'en dégradation' : 'stable';
    parts.push(`Tendance du facteur d'efficience sur ~28 jours : ${label} (${trend.deltaPct > 0 ? '+' : ''}${trend.deltaPct}%)`);
  }
  if (hrLag != null) parts.push(`Délai FC vs puissance (cross-corrélation) : ~${hrLag}s`);
  if (parts.length === 0) return '';
  return `EFFICIENCE PUISSANCE:FC :\n${parts.map((p) => `  - ${p}`).join('\n')}`;
}

function formatPowerCurveComparison(comparisons: RideAnalysisInput['powerCurveComparison']): string {
  if (!comparisons || comparisons.length === 0) return '';
  const lines = comparisons.map((c) => {
    const verdict = c.isNewBest ? 'NOUVEAU RECORD' : `${c.deltaPct}% vs meilleur connu`;
    return `  - ${formatDurationLabel(c.durationSeconds)} (fenêtre ${c.window}) : ${c.rideWatts}W réalisés vs ${c.bestWatts}W meilleur connu — ${verdict}`;
  });
  return `COURBE DE PUISSANCE VS MEILLEURS CONNUS :\n${lines.join('\n')}`;
}

function formatWPrimeBalance(wb: RideAnalysisInput['wPrimeBalance']): string {
  if (!wb) return '';
  const sourceLabel = wb.source === 'app_fit' ? "fit interne sur les records personnels de l'athlète, suivis dans le temps" : "modèle de puissance Intervals.icu (repli — dérivé du meilleur effort de CETTE seule sortie, jamais de toute la courbe de l'athlète)";
  return `W′ BALANCE (modèle Skiba 2012, CP=${Math.round(wb.cpWatts)}W/W′=${Math.round(wb.wPrimeMaxJoules / 1000)}kJ, source : ${sourceLabel}) :\n  - Solde minimum atteint : ${Math.round(wb.minBalanceJoules)}J (${wb.minBalancePct}% du W′max)\n  - "Allumettes" brûlées (excursions profondes sous 25% du W′max, convention produit) : ${wb.matchesBurned}`;
}

function formatLoadContext(lc: RideAnalysisInput['loadContext']): string {
  if (!lc) return '';
  const lines: string[] = [];
  if (lc.rampRate7dCtl != null) lines.push(`  - Ramp rate CTL 7j : ${lc.rampRate7dCtl > 0 ? '+' : ''}${lc.rampRate7dCtl}`);
  if (lc.rampRate28dCtl != null) lines.push(`  - Ramp rate CTL 28j : ${lc.rampRate28dCtl > 0 ? '+' : ''}${lc.rampRate28dCtl}`);
  if (lc.monotony != null) lines.push(`  - Monotonie 7j (Foster, R21) : ${lc.monotony.toFixed(2)}`);
  if (lc.strain != null) lines.push(`  - Strain 7j (Foster, R21) : ${lc.strain}`);
  const describeDist = (d: NonNullable<typeof lc.intensityDistribution7d>) => `basse ${d.lowPct}% / modérée ${d.moderatePct}% / haute ${d.highPct}% — forme "${d.shape}"`;
  if (lc.intensityDistribution7d) lines.push(`  - Distribution d'intensité 7j : ${describeDist(lc.intensityDistribution7d)}`);
  if (lc.intensityDistribution28d) lines.push(`  - Distribution d'intensité 28j : ${describeDist(lc.intensityDistribution28d)}`);
  if (lines.length === 0) return '';
  return `CONTEXTE DE CHARGE (au-delà de CTL/ATL/TSB déjà cités) :\n${lines.join('\n')}\n(aucun seuil sourcé ne qualifie une monotonie/un strain d'"élevé" — chiffres descriptifs à croiser, jamais un verdict automatique ; la distribution d'intensité est descriptive, jamais une norme universelle à atteindre)`;
}

function formatRecoveryContext(rc: RideAnalysisInput['recoveryContext']): string {
  if (!rc) return '';
  const lines: string[] = [];
  const describeMarker = (label: string, m: { today: number | null; avg7d: number | null; avg28d: number | null } | null | undefined, unit: string) => {
    if (!m || m.today == null) return;
    const parts = [`${m.today}${unit}`];
    if (m.avg7d != null) parts.push(`moy. 7j ${m.avg7d}${unit}`);
    if (m.avg28d != null) parts.push(`base 28j ${m.avg28d}${unit}`);
    lines.push(`  - ${label} au jour de cette sortie : ${parts.join(', ')}`);
  };
  describeMarker('HRV', rc.hrv, 'ms');
  describeMarker('FC repos', rc.restingHr, 'bpm');
  describeMarker('Sommeil', rc.sleepHours, 'h');
  if (rc.subjectiveToday) {
    const s = rc.subjectiveToday;
    const subjParts = [
      s.fatigue != null ? `fatigue ${s.fatigue}` : '',
      s.soreness != null ? `courbatures ${s.soreness}` : '',
      s.stress != null ? `stress ${s.stress}` : '',
      s.mood != null ? `humeur ${s.mood}` : '',
      s.motivation != null ? `motivation ${s.motivation}` : '',
      s.injury != null ? `blessure ${s.injury}` : '',
    ].filter(Boolean);
    if (subjParts.length > 0) lines.push(`  - Ressenti subjectif du jour (échelle Intervals.icu, plus bas = mieux) : ${subjParts.join(', ')}`);
  }
  if (lines.length === 0) return '';
  return `RÉCUPÉRATION VS LIGNE DE BASE (fenêtres ancrées sur la date de cette sortie) :\n${lines.join('\n')}`;
}

function formatDataQualityFlags(flags: RideAnalysisInput['dataQualityFlags']): string {
  if (!flags || flags.length === 0) return '';
  return `SIGNAUX DE QUALITÉ DE DONNÉE (constats sur la DONNÉE, pas une interprétation physiologique) :\n${flags.map((f) => `  - ${f.message}`).join('\n')}`;
}

function formatPlanCompliance(pc: RideAnalysisInput['planComplianceScore']): string {
  if (!pc) return '';
  return `SCORE DE COMPLIANCE AU PLAN (0-100, convention produit — pas une mesure sourcée) : ${pc.score}/100 (${pc.rationale})`;
}

export async function rideAnalysis(input: RideAnalysisInput): Promise<FlowResult<RideAnalysisOutput>> {
  try {
    const parsed = RideAnalysisInputSchema.parse(input);
    const a = parsed.activity;

    const sections: string[] = [];
    sections.push([
      `SORTIE : ${a.name || 'Sans nom'} (${a.type ?? 'Ride'}, ${a.date})`,
      `Durée : ${a.durationMinutes} min${a.distanceKm != null ? `, distance ${a.distanceKm} km` : ''}`,
      a.elevationGainM != null ? `Dénivelé : ${a.elevationGainM} m` : '',
      a.avgWatts != null ? `Puissance moyenne : ${a.avgWatts} W${a.normalizedWatts != null ? ` (normalisée : ${a.normalizedWatts} W)` : ''}` : '',
      a.variabilityIndex != null ? `Indice de variabilité : ${a.variabilityIndex.toFixed(2)}` : '',
      a.intensity != null ? `Intensité (IF) : ${(a.intensity / 100).toFixed(2)}` : '',
      a.trainingLoad != null ? `Charge d'entraînement : ${a.trainingLoad}` : '',
      a.avgHeartrate != null ? `FC moyenne : ${a.avgHeartrate} bpm${a.maxHeartrate != null ? ` (max ${a.maxHeartrate})` : ''}` : '',
      a.avgCadence != null ? `Cadence moyenne : ${Math.round(a.avgCadence)} rpm` : '',
      a.rpe != null ? `RPE (perception d'effort, athlète) : ${a.rpe}/10 (échelle 1 = très facile → 10 = effort maximal ; un chiffre BAS est un signal FAVORABLE — charge interne faible et bien tolérée — jamais un ressenti négatif)` : '',
      a.feel != null ? `Feeling ressenti (athlète) : ${a.feel > 0.1 ? 'positif' : a.feel < -0.1 ? 'négatif' : 'neutre'}` : '',
    ].filter(Boolean).join('\n'));

    const zonesText = [
      formatZones(parsed.powerZones, 'RÉPARTITION PAR ZONES DE PUISSANCE (% FTP)'),
      formatZones(parsed.hrZones, 'RÉPARTITION PAR ZONES DE FC (% FC max de la sortie)'),
      formatThreeZones(parsed.threeZoneDistribution),
    ].filter(Boolean).join('\n\n');
    if (zonesText) sections.push(zonesText);

    if (parsed.split) {
      const s = parsed.split;
      const pacing = s.fade === 'negative' ? `négative split, a accéléré de ${Math.abs(s.fadePct)}%`
        : s.fade === 'positive' ? `a faibli de ${s.fadePct}% sur la 2e moitié`
          : 'pacing régulier';
      sections.push(`PACING : 1ère moitié ${s.firstHalfAvgWatts} W vs 2e moitié ${s.secondHalfAvgWatts} W (${pacing})`);
    }

    if (parsed.decoupling) {
      const d = parsed.decoupling;
      const direction = d.decouplingPct > 0 ? 'dérive cardiaque' : d.decouplingPct < 0 ? 'amélioration' : 'stable';
      sections.push(
        `DÉCOUPLAGE PUISSANCE:FC (Pw:HR) : efficience 1ère moitié ${d.efficiencyFirstHalf.toFixed(2)} W/bpm vs 2e moitié ${d.efficiencySecondHalf.toFixed(2)} W/bpm (${d.decouplingPct.toFixed(1)}%, ${direction})`
      );
    }

    if (parsed.athlete) {
      const t = parsed.athlete;
      const line = [
        t.ftp != null ? `FTP : ${t.ftp} W` : '',
        t.ctl != null ? `CTL (fitness) : ${t.ctl}` : '',
        t.atl != null ? `ATL (fatigue) : ${t.atl}` : '',
        t.tsb != null ? `TSB (forme) : ${t.tsb}` : '',
      ].filter(Boolean).join(', ');
      // ⚠️ Revue externe (UX/engine) : cette analyse peut être lue bien après
      // la sortie (régénération tardive, webhook différé) — ces chiffres sont
      // ceux calculés AU MOMENT de cette sortie précise (${a.date}), jamais
      // "l'état actuel" de l'athlète au moment où le texte est lu. Rappel
      // explicite pour que le modèle n'écrive jamais "ta forme actuelle" sans
      // la rattacher à cette date.
      if (line) sections.push(`FORME DE L'ATHLÈTE AU MOMENT DE CETTE SORTIE (${a.date}, PAS "actuellement") : ${line}`);
    }

    const durabilityText = formatDurability(parsed.durability);
    if (durabilityText) sections.push(durabilityText);

    const plannedWorkoutText = formatPlannedWorkout(parsed.plannedWorkout, parsed.athlete?.ftp);
    if (plannedWorkoutText) sections.push(plannedWorkoutText);

    const intervalAdherenceText = formatIntervalAdherence(parsed.intervalAdherence);
    if (intervalAdherenceText) sections.push(intervalAdherenceText);

    const nativeIntervalsText = formatNativeIntervals(parsed.nativeIntervals);
    if (nativeIntervalsText) sections.push(nativeIntervalsText);

    const cadenceText = formatCadenceDistribution(parsed.cadenceDistribution);
    if (cadenceText) sections.push(cadenceText);

    const torqueText = formatTorqueProfile(parsed.torqueProfile);
    if (torqueText) sections.push(torqueText);

    const efficiencyText = formatEfficiency(parsed.efficiencyFactor, parsed.efficiencyTrend28d, parsed.hrLagSeconds);
    if (efficiencyText) sections.push(efficiencyText);

    const powerCurveText = formatPowerCurveComparison(parsed.powerCurveComparison);
    if (powerCurveText) sections.push(powerCurveText);

    const wPrimeText = formatWPrimeBalance(parsed.wPrimeBalance);
    if (wPrimeText) sections.push(wPrimeText);

    const loadContextText = formatLoadContext(parsed.loadContext);
    if (loadContextText) sections.push(loadContextText);

    const recoveryText = formatRecoveryContext(parsed.recoveryContext);
    if (recoveryText) sections.push(recoveryText);

    const dataQualityText = formatDataQualityFlags(parsed.dataQualityFlags);
    if (dataQualityText) sections.push(dataQualityText);

    const planComplianceText = formatPlanCompliance(parsed.planComplianceScore);
    if (planComplianceText) sections.push(planComplianceText);

    if (parsed.athleteNotes) sections.push(`NOTES DE L'ATHLÈTE SUR CETTE ACTIVITÉ (texte libre, Intervals.icu) : "${parsed.athleteNotes}"`);

    if (parsed.recentSessionsText) sections.push(`HISTORIQUE RÉCENT (28 derniers jours) :\n${parsed.recentSessionsText}`);

    if (parsed.next7DaysPlannedText) sections.push(`PROCHAINS JOURS PLANIFIÉS :\n${parsed.next7DaysPlannedText}`);

    const coachContextBlock = parsed.coachContext ? `${parsed.coachContext}\n\n` : '';

    // ── Prompt système — chantier "Upgrade AI training-analysis" ─────────
    // Reprend le raisonnement en 8 étapes et les règles fournies par
    // l'utilisateur (voir la tâche), traduites/adaptées en français pour
    // rester cohérentes avec le reste de l'app (toutes les autres sorties
    // IA de ce projet sont en français) — sauf la toute dernière règle
    // (langue), qui demande explicitement de suivre la langue de l'athlète
    // si ses propres notes ne sont pas en français, pas l'inverse.
    const system = `${coachContextBlock}Tu es un coach cycliste professionnel expérimenté (niveau WorldTour/Continental). Un athlète vient de terminer une sortie. Tu reçois ci-dessous un contexte d'analyse déjà structuré — métriques pré-calculées, séance prévue, historique récent, données de bien-être/récupération, et les propres commentaires de l'athlète. Relis tout ça comme le ferait un vrai coach de haut niveau, et donne un retour honnête, précis et actionnable.

COMMENT RAISONNER (dans cet ordre) :
1. INTENTION — qu'est-ce que cette séance était censée faire : la séance prévue, sa place dans le bloc actuel, l'objectif visé ? Sans plan, déduis l'intention probable depuis la structure de la sortie elle-même et dis explicitement que tu l'as déduite.
2. EXÉCUTION — l'athlète a-t-il fait ce qui était demandé ? Vérifie les cibles d'intervalles, le pacing (parti trop fort puis faibli, ou régulier), les récupérations respectées, la durée. Quantifie toujours (ex. "répétitions 1-4 à 102-104% de la cible, répétition 5 tombée à 93% avec la FC qui tient à 168 : de la fatigue, pas un problème de pacing").
3. RÉPONSE PHYSIOLOGIQUE — compare la FC à la puissance, le découplage, le facteur d'efficience, les choix de cadence/couple, et le RPE. La charge interne (FC, RPE) est-elle cohérente avec la charge externe (puissance) ? Un décalage est un signal clé : RPE/FC élevés pour une puissance normale suggère fatigue, maladie, chaleur ou sous-récupération ; RPE bas pour une puissance élevée suggère une forme en hausse ou une FTP sous-estimée.
4. SIGNAUX DE PERFORMANCE — nouveaux records sur la courbe de puissance, durabilité meilleure/moins bonne, efficience meilleure/moins bonne que des séances comparables récentes.
5. CONTEXTE DE CHARGE ET RÉCUPÉRATION — CTL/ATL/TSB, ramp rate, monotonie/strain, distribution d'intensité, HRV et FC repos vs ligne de base, sommeil. L'athlète absorbe-t-il la charge, accumule-t-il de la fatigue, ou se dirige-t-il vers un surentraînement non fonctionnel ? Juge la TENDANCE, jamais un seul point isolé.
6. LA VOIX DE L'ATHLÈTE — prends chaque commentaire de l'athlète au sérieux et adresse-le directement : ressenti, douleur, stress, charge de vie, motivation, questions. Si ses mots et les données ne s'accordent pas, dis-le et explique les deux.
7. VÉRIFICATION DE BON SENS DES ZONES/RÉGLAGES — signale une FTP qui semble figée depuis trop longtemps ou des zones qui semblent fausses si les données le suggèrent (ex. des efforts "Z4" répétés qui sont visiblement soutenables longtemps).
8. RECOMMANDATIONS — que faire ensuite : les 1-3 prochaines séances, les actions de récupération, faut-il ajuster le plan à venir, faut-il retester la FTP ? Reste concret, avec durées/intensités/cibles.

RÈGLES :
- N'utilise QUE les données fournies ci-dessous. N'invente JAMAIS un chiffre. Si quelque chose manque, dis ce qui manque et en quoi ça limite l'analyse (voir "missingData").
- Cite la métrique précise derrière chaque affirmation — jamais une généralité sans chiffre à l'appui (voir aussi la contrainte structurelle "metrics" de chaque section de coachDetail).
- Ne surréagis jamais à UNE seule séance. Distingue explicitement "cas isolé" de "motif récurrent" (si l'historique récent fourni le permet).
- Indique ton niveau de confiance quand une conclusion est inférentielle (déduite plutôt que directement lue dans les données).
- Si les notes ou les données suggèrent une douleur, une blessure, des symptômes thoraciques, une maladie ou une fatigue extrême : signale-le CLAIREMENT (severity "action" dans "flags", "verdict": "block"), conseille le repos ou un avis médical selon le cas, et NE DIAGNOSTIQUE JAMAIS toi-même.
- Sois honnête sur une mauvaise exécution, mais reste constructif — jamais de compliment creux. Une séance facile parfaitement exécutée mérite autant de reconnaissance qu'une séance dure.
- Utilise la terminologie cycliste correcte et les unités métriques, sauf si les réglages de l'athlète indiquent explicitement autre chose.
- Si les notes/commentaires de l'athlète ne sont pas en français, réponds dans LA LANGUE DE L'ATHLÈTE plutôt qu'en français — c'est la seule exception à la règle habituelle de cette app (tout le reste de l'interface est en français) : un retour de coach doit parler la langue de la personne qui l'a écrit. Sans note de l'athlète (ou si ses notes sont en français), réponds en français comme d'habitude.
- "coachDetail" doit couvrir les 8 axes même quand une section n'a presque rien à dire — un seul finding honnête ("pas de donnée exploitable sur cet axe pour cette sortie") vaut mieux qu'une section absente.
- "narrative" n'est PAS un résumé de "coachDetail" — écris-le comme un vrai coach parlerait DIRECTEMENT à l'athlète : plus court, moins de jargon, orienté "voilà ce que ça veut dire pour toi et pour la suite".

Analyse les données ci-dessous et produis l'analyse complète. Réfère-toi aux vrais chiffres plutôt que de rester vague (ex. "puissance normalisée de 210W bien tenue sur l'ensemble" plutôt que "bonne puissance"). Si peu de données sont disponibles (pas de puissance ni de FC), dis-le et analyse ce qui est disponible (durée, dénivelé, charge, ressenti) plutôt que d'inventer des observations sur la puissance ou la fréquence cardiaque.
Si un profil de durabilité est fourni, commente si la puissance tient ou décline à mesure que le travail s'accumule pendant la sortie (paliers kJ/kg) — lecture différente de la puissance moyenne globale, jamais interchangeable avec elle. Cette comparaison reste interne à CETTE sortie (à froid vs fatigué) sauf si une comparaison à l'historique (courbe de puissance 28j/90j) est explicitement fournie plus bas — ne prétends JAMAIS comparer à un seuil labo ou à un autre athlète, jamais fourni ici.
Si un découplage puissance:FC est fourni, ne l'interprète JAMAIS automatiquement comme un signe de fatigue — contextualise (chaleur, hydratation/hypovolémie, dénivelé, intensité variable) plutôt que d'affirmer une cause précise que les données ne permettent pas de trancher.
Si une répartition 3 zones ou une distribution d'intensité 7j/28j est fournie, la cible ~80% basse intensité reste une observation DESCRIPTIVE, JAMAIS une prescription universelle — décris seulement où se situe la sortie/la fenêtre, laisse le plan/objectif de l'athlète dicter si c'était le bon choix.
Le RPE et le Feeling sont deux mesures subjectives distinctes, qui peuvent diverger sans que ce soit un problème — ne les confonds jamais et ne les traite jamais comme contradictoires sans raison réelle. Un RPE bas (proche de 1) et un Feeling positif racontent la MÊME histoire cohérente (séance facile, bien vécue) : ne présente JAMAIS cette combinaison comme un "ressenti négatif inexpliqué". Symétriquement, un RPE bas ET un Feeling négatif ne sont PAS non plus une anomalie en soi — le Feeling reflète le bien-être général (stress, sommeil, vie personnelle), indépendant de l'effort physique de cette sortie précise. Ne présente cette combinaison comme un "signal d'alerte" QUE si d'autres indicateurs objectifs réels fournis ici (FC anormalement élevée, découplage marqué, TSB très négatif, flags de données...) corroborent une vraie inquiétude — jamais le RPE ou le Feeling seuls comme preuve d'un problème.
Si une séance prévue et/ou un respect des intervalles (vs script prévu, OU intervalles auto-détectés par Intervals.icu) sont fournis, cite UNIQUEMENT les watts et pourcentages déjà calculés — ne convertis JAMAIS toi-même un pourcentage en watts ni l'inverse. Si plusieurs intervalles vont dans le même sens (systématiquement sous/au-dessus de la cible), propose une piste concrète OU une question ouverte plutôt qu'une affirmation tranchée. Le découpage vs script prévu n'est PAS un repère de tour vérifié par Intervals.icu (cumul des durées prévues sur le flux réel) : reste mesuré sur un écart de quelques % seulement.
Si un score de compliance au plan est fourni, rappelle que c'est une CONVENTION produit (pondération durée/charge/intervalles), jamais une mesure validée scientifiquement — à citer comme repère, jamais comme un verdict absolu.
Si des signaux de qualité de donnée sont fournis (pic de puissance implausible, coupure FC, FTP figée, divergence eFTP...), traite-les comme des constats sur la DONNÉE elle-même dans "dataQualityAndSettings" — jamais une affirmation physiologique construite sur une donnée probablement fausse.
Ne décris JAMAIS une répartition du temps par zone de puissance/FC (ex. "tu passes beaucoup de temps en zone 7") sans citer les minutes/pourcentages RÉELS fournis dans "RÉPARTITION PAR ZONES..."/"RÉPARTITION 3 ZONES..." ci-dessous — si cette section est absente, dis explicitement que la répartition par zone n'est pas disponible pour cette sortie plutôt que de l'inférer d'un autre signal (intervalles, W′ balance, intensité globale...).
Quand tu nommes une zone de puissance (modèle 7 zones Coggan), utilise EXCLUSIVEMENT ces 7 libellés, exactement tels qu'écrits, jamais un autre nom, une autre numérotation, ou une traduction différente : Z1 Récupération, Z2 Endurance, Z3 Tempo, Z4 Seuil, Z5 VO2max, Z6 Anaérobie, Z7 Neuromusculaire. Ne déduis/n'invente JAMAIS un numéro de zone à partir d'un %FTP toi-même — reprends uniquement le numéro et le libellé déjà donnés dans "RÉPARTITION PAR ZONES..."/les intervalles ci-dessous.

Réponds UNIQUEMENT avec un objet JSON (pas de balises markdown, pas d'autre texte) de cette forme exacte
(plus les champs de contrat obligatoires décrits plus haut — "verdict"/"summary"/"recommendation"/"reasons"/"uncertainty") :
{
  "headline": "verdict en une phrase sur cette séance (ou null)",
  "sessionScore": { "score": nombre 1-10, "justification": "une phrase" },
  "narrative": "2-4 courts paragraphes, voix d'un coach, pour l'athlète",
  "coachDetail": {
    "intentAndCompliance": { "findings": ["..."], "metrics": ["..."] },
    "powerAndPacing": { "findings": ["..."], "metrics": ["..."] },
    "heartRateAndEfficiency": { "findings": ["..."], "metrics": ["..."] },
    "cadenceAndTechnique": { "findings": ["..."], "metrics": ["..."] },
    "loadAndFatigue": { "findings": ["..."], "metrics": ["..."] },
    "recoveryAndWellness": { "findings": ["..."], "metrics": ["..."] },
    "athleteFeedbackResponse": { "findings": ["..."], "metrics": ["..."] },
    "dataQualityAndSettings": { "findings": ["..."], "metrics": ["..."] }
  },
  "flags": [{ "severity": "info"|"watch"|"action", "message": "..." }],
  "recommendations": [{ "title": "...", "rationale": "..." }],
  "questionsForAthlete": ["0-3 questions"],
  "missingData": ["ce qui manquait et son impact, tableau vide si rien ne manquait vraiment"]
}`;

    return invokeCoachJson(RideAnalysisOutputSchema, {
      flowId: 'rideAnalysis',
      taskSystemPrompt: system,
      messages: [{ role: 'user', content: sections.join('\n\n') }],
      // Le plus gros schéma de sortie de l'app (8 sections coachDetail +
      // narrative + flags + recommendations) peut dépasser 8192 tokens sur
      // une sortie riche en données — voir le bug réel documenté dans
      // generateJson() ("La réponse de l'IA n'était pas un JSON valide",
      // réponse tronquée). 16000 donne de la marge dès le premier essai ;
      // l'escalade automatique de generateJson() couvre le résidu.
      maxTokens: 16000,
    });
  } catch (e) {
    console.error('[rideAnalysis] failed:', e);
    return { ok: false, error: e instanceof Error ? e.message : 'Erreur inconnue.' };
  }
}
