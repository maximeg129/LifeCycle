// ── Constantes — trois catégories distinguées par le type ──────────────────
//
// sourced    : valeur réelle + Rxx qui la justifie.
// convention : valeur produit + justification (jamais une découverte
//              scientifique déguisée en constante — voir principle-9 dans
//              rules.ts, "toute constante affichée doit être traçable").
// pending    : PAS de valeur. `requireConstant()` lève une erreur explicite
//              nommant la source à consulter dès qu'un calcul en amont
//              essaie de la lire — jamais une valeur par défaut silencieuse.
//              "Je les remplirai moi-même depuis les papiers. Ne les invente
//              sous aucun prétexte, même approximativement, même en
//              commentaire « à vérifier »." — donc aucune des trois
//              constantes pending ci-dessous ne porte de valeur numérique,
//              pas même un exemple ou un ordre de grandeur.

import type { REFERENCES } from './references'

export type ConstantStatus = 'sourced' | 'convention' | 'pending'

export interface SourcedConstant<T> {
  status: 'sourced'
  value: T
  refs: Array<keyof typeof REFERENCES>
  note?: string
}

export interface ConventionConstant<T> {
  status: 'convention'
  value: T
  justification: string
}

export interface PendingConstant {
  status: 'pending'
  /** Où aller chercher la vraie valeur — jamais un TODO vague. */
  sourceToConsult: string
}

export type Constant<T> = SourcedConstant<T> | ConventionConstant<T> | PendingConstant

/**
 * Seul point d'accès à la valeur d'une constante. Lève une erreur explicite
 * — nommant la source à consulter — si la constante est encore `pending`,
 * plutôt que de laisser un appelant lire silencieusement `undefined` ou
 * inventer un repli. `name` sert uniquement au message d'erreur (le nom
 * lisible de la constante, pas sa clé dans CONSTANTS).
 */
export function requireConstant<T>(constant: Constant<T>, name: string): T {
  if (constant.status === 'pending') {
    throw new Error(
      `Constante "${name}" non disponible (pending) : à extraire de ${constant.sourceToConsult} avant tout calcul. ` +
        `Aucune valeur par défaut ne doit être utilisée à sa place — voir constants.ts.`
    )
  }
  return constant.value
}

// ── Fitness/Fatigue/Forme — fenêtres du modèle impulsion-réponse ──────────

export const IMPULSE_RESPONSE_WINDOWS: ConventionConstant<{ ctlDays: number; atlDays: number }> = {
  status: 'convention',
  value: { ctlDays: 42, atlDays: 7 },
  justification:
    "Fenêtres CTL/ATL du secteur (TrainingPeaks/Coggan, reprises par Intervals.icu) — pas une calibration individuelle validée. " +
    "R03 établit que la valeur d'un paramètre k de ce modèle n'a pas de signification univoque ni comparable d'un modèle à l'autre ; " +
    "à afficher comme une convention, jamais comme une mesure.",
}

// ── Gouverneur — fenêtre de baseline HRV/sommeil/bien-être ────────────────

export const GOVERNOR_BASELINE_WINDOW: ConventionConstant<{ recentDays: number; baselineDays: number }> = {
  status: 'convention',
  value: { recentDays: 7, baselineDays: 28 },
  justification:
    "Le principe 2 de la spécification demande une baseline « établie sur ≥ 4 semaines » ; aucun Rxx ne fixe un chiffre exact " +
    "au-delà de ce plancher, donc 28 jours (le plancher lui-même) est retenu plutôt qu'un nombre plus grand non justifié. " +
    "Décision utilisateur du 31 août 2026 (docs/OPEN_QUESTIONS.md, Q3) — remplace les 21 jours utilisés par l'ancien gouverneur.",
}

// ── Budget kJ — seuils de durabilité par palier de travail accumulé ───────

export interface KjDurabilityThresholds {
  /** R11 — première baisse mesurable du profil de puissance, mesurée aux deux sexes. */
  firstMeasurableDeclineKJPerKg: number
  /** R08 — dégradation nette chez le professionnel (CLM 20min, à froid vs après ~4h submaximales). */
  proDegradationKJPerKg: number
  /** R11 — au-delà de ce palier, la décroissance relative s'écarte entre sexes (4/4/2 % sur 1/5/20min chez les femmes). */
  womenDivergenceStartKJPerKg: number
  /** R11 — l'écart s'amplifie au-delà de ce palier (8/6/7 % sur 1/5/20min chez les femmes). */
  womenDivergenceAmplifiesKJPerKg: number
  /** R10 — U23, efforts ≤ 12min : baisses significatives de MMP dès ce total. */
  u23ShortEffortsThresholdKJ: number
  /** R10 — U23, autres durées : plage où les baisses deviennent significatives. */
  u23OtherDurationsRangeKJ: [number, number]
  /** R10 — professionnels, efforts 5 et 12min : baisses significatives dès ce total. */
  proShortEffortsThresholdKJ: number
  /** R10 — professionnels, autres durées : plage où les baisses deviennent significatives. */
  proOtherDurationsRangeKJ: [number, number]
}

export const KJ_DURABILITY_THRESHOLDS: SourcedConstant<KjDurabilityThresholds> = {
  status: 'sourced',
  refs: ['R08', 'R10', 'R11'],
  value: {
    firstMeasurableDeclineKJPerKg: 10,
    proDegradationKJPerKg: 40,
    womenDivergenceStartKJPerKg: 20,
    womenDivergenceAmplifiesKJPerKg: 30,
    u23ShortEffortsThresholdKJ: 1000,
    u23OtherDurationsRangeKJ: [1500, 2500],
    proShortEffortsThresholdKJ: 1000,
    proOtherDurationsRangeKJ: [2000, 3000],
  },
  note:
    "Ce sont des plafonds de référence, pas des cibles (principle 'kj-budget-thresholds-are-ceilings-not-targets' — un athlète " +
    'non professionnel se dégrade plus tôt que ces seuils).',
}

// ── Indice d'endurance (Riegel) — domaine de validité du fit ──────────────

export interface RiegelValidityDomain {
  minSeconds: number
  maxSeconds: number
}

export const RIEGEL_VALIDITY_DOMAIN: SourcedConstant<RiegelValidityDomain> = {
  status: 'sourced',
  refs: ['R12'],
  value: { minSeconds: 3.5 * 60, maxSeconds: 230 * 60 }, // ~3,5 à 230 minutes
  note:
    "Domaine de validité du fit Riegel (règle riegel-validity-domain) — au-delà, avertir plutôt que masquer la valeur " +
    '(le texte source dit "avertir", pas "refuser") : le fit reste calculable, mais moins fiable hors de cette plage.',
}

// ── Nutrition — apport glucidique à l'effort ───────────────────────────────

export interface CarbIntakeGuidance {
  maxGramsPerHour: number
  /** Ratio glucose:fructose — les deux transporteurs intestinaux distincts (glucose et fructose) permettent une absorption combinée supérieure à un seul sucre à haut débit. */
  glucoseFructoseRatio: [number, number]
}

export const CARB_INTAKE_GUIDANCE: SourcedConstant<CarbIntakeGuidance> = {
  status: 'sourced',
  refs: ['R34'],
  value: { maxGramsPerHour: 120, glucoseFructoseRatio: [1, 0.8] },
  note:
    "R34 (Podlogar & Wallis 2022) : apports jusqu'à 120g·h⁻¹ lors d'un effort intense, ratio glucose:fructose ~1:0,8, " +
    "introduction progressive recommandée (tolérance digestive). Le document ne donne pas de formule reliant durée/" +
    "intensité à un débit précis en g/h — cette constante reste donc le plafond de référence et le ratio, pas un " +
    'calculateur personnalisé (jamais un barème inventé par tranche de durée).',
}

// ── Budget kJ/kg — nudge de cible hebdomadaire selon le gouverneur ────────

export interface KjTargetNudge {
  /** % d'augmentation de la cible hebdomadaire quand le gouverneur est vert. */
  greenPct: number
  /** % de réduction de la cible hebdomadaire quand le gouverneur est rouge (négatif). */
  redPct: number
}

export const KJ_TARGET_NUDGE: ConventionConstant<KjTargetNudge> = {
  status: 'convention',
  value: { greenPct: 8, redPct: -12 },
  justification:
    "Heuristique produit héritée telle quelle de l'ancien budget kJ bruts (load-types.ts, computeTargetKJ) — aucun Rxx ne fixe " +
    "un taux de progression/repli hebdomadaire précis (R08/R09/R10/R11 documentent des seuils de dégradation, jamais une cadence " +
    "de nudge). Conservée par continuité produit, explicitement étiquetée convention plutôt que scientifique — voir principle-9-" +
    "traceable-constants.",
}

// ── Métabolisme de base — coefficients Ten-Haaf (R33) ──────────────────────
// Retour utilisateur, audit des indicateurs Cyclisme : "Sourcer les
// coefficients Ten-Haaf (BMR)" — un des trois chantiers explicitement
// choisis (AskUserQuestion) après l'audit "métriques jamais affichées".

export interface TenHaafBodyMassCoefficients {
  /** kJ/jour par kg de poids corporel. */
  weightKJPerKg: number
  /** kJ/jour par mètre de taille. */
  heightKJPerM: number
  /** kJ/jour par année d'âge (soustrait). */
  ageKJPerYear: number
  /** kJ/jour ajoutés si sexe masculin (0 pour féminin). */
  maleKJ: number
  constantKJ: number
}

export interface TenHaafFatFreeMassCoefficients {
  /** kJ/jour par kg de masse maigre. */
  fatFreeMassKJPerKg: number
  constantKJ: number
}

export interface TenHaafCoefficientsValue {
  bodyMass: TenHaafBodyMassCoefficients
  fatFreeMass: TenHaafFatFreeMassCoefficients
}

/**
 * Coefficients de l'équation Ten-Haaf (métabolisme de base), versions masse
 * corporelle ET masse maigre — R33.
 *
 * ⚠️ Exception documentée à la règle normale de ce fichier ("jamais
 * reconstitué de mémoire, toujours extrait du tableau du papier avant
 * codage") : l'accès direct au papier primaire (PLoS ONE, PMC, ResearchGate,
 * Frontiers, medicalalgorithms.com — même Wikipedia) est bloqué par le proxy
 * réseau de ce sandbox, comme documenté ailleurs dans CLAUDE.md pour
 * intervals.icu/Join/Frive/TrainerRoad. Valeurs triangulées via 3 recherches
 * web indépendantes reproduisant exactement les mêmes chiffres, avec une
 * conversion kJ→kcal interne cohérente sur les 5 coefficients de la variante
 * masse corporelle (49,940/4,184≈11,936 ; 2459,053/4,184≈587,728 ;
 * 34,014/4,184≈8,129 ; 799,257/4,184≈191,027 ; 122,502/4,184≈29,279 — signe
 * fort de fiabilité, pas une coïncidence sur 5 coefficients indépendants).
 * Override explicite demandé et approuvé par l'utilisateur (AskUserQuestion)
 * pour ce cas précis — à re-confirmer contre le tableau original du papier
 * si l'accès réseau direct devient possible un jour.
 */
export const TEN_HAAF_COEFFICIENTS: SourcedConstant<TenHaafCoefficientsValue> = {
  status: 'sourced',
  refs: ['R33'],
  value: {
    bodyMass: { weightKJPerKg: 49.94, heightKJPerM: 2459.053, ageKJPerYear: 34.014, maleKJ: 799.257, constantKJ: 122.502 },
    fatFreeMass: { fatFreeMassKJPerKg: 95.272, constantKJ: 2026.161 },
  },
  note:
    'Sourcing par triangulation web (accès primaire bloqué par le sandbox), pas une extraction directe du tableau — voir le ' +
    'commentaire ci-dessus pour le détail de la vérification et son approbation explicite.',
}

// ── Constantes PENDING — à extraire des sources primaires avant codage ────
// Annexe B de docs/01_Base_Scientifique_Cyclisme.md. Deux constantes
// restantes, obligatoires au démarrage de la Phase 2 (criticalPower.ts en
// dépend directement — lèvera via requireConstant() tant que la valeur
// réelle n'est pas fournie ici).

export interface WPrimeReconstitutionCoefficients {
  /** τ (secondes) = aSeconds · e^(bPerWatt · DCP) + cSeconds, DCP = CP − puissance de récupération (W). */
  aSeconds: number
  bPerWatt: number
  cSeconds: number
}

/**
 * Constante de temps de reconstitution du W′ au-dessus de la puissance
 * critique (R15, Skiba et al. 2012) — τ_W′ = 546·e^(−0,01·D_CP) + 316, D_CP
 * = CP − puissance de récupération (W). Chantier "Upgrade AI training-
 * analysis" : décision utilisateur explicite (AskUserQuestion, "Try to
 * source R15 first") de retenter le sourcing avant de se replier sur la
 * version dépletion-seule.
 *
 * ⚠️ Même exception documentée que TEN_HAAF_COEFFICIENTS ci-dessus — accès
 * direct au papier primaire (MSSE, doi 10.1249/MSS.0b013e3182517a80) bloqué
 * par le proxy réseau de ce sandbox, comme partout ailleurs dans CLAUDE.md.
 * Triangulé via 4 sources web indépendantes qui reproduisent exactement les
 * mêmes 3 constantes : une revue Sports Medicine (Jones/Vanhatalo-style sur
 * le concept CP), la documentation du package R `trackeR` (`Wprime()`,
 * forme littérale `546·exp(−0.01·(CP−P))+316`), un papier PMC 2025 sur la
 * modélisation bi-exponentielle de la reconstitution (citant Skiba et al.),
 * et — le signal le plus fort — Mark Liversedge, développeur principal de
 * GoldenCheetah (implémentation open-source de ce même modèle), confirmant
 * explicitement sur la liste de diffusion GoldenCheetah que "546, 316 and
 * 0.01 are all derived from experiment and test performed during the
 * research [...] the only moving part is DCP" — une confirmation directe
 * par quelqu'un qui a lu le papier pour l'implémenter, pas une simple
 * citation secondaire. Le document source lui-même ne donne par ailleurs
 * qu'un ordre de grandeur illustratif (τ≈377s pour une récupération precise)
 * — cohérent avec la formule triangulée pour un DCP dans la plage
 * plausible (~220W), sans être une preuve indépendante en soi.
 *
 * Forme recursive standard (celle de GoldenCheetah/trackeR, pas réinventée
 * ici) : au-dessus de CP, W′bal décroît de (P−CP) par seconde (dépletion
 * pure, déjà implémentée par computeWPrimeBalanceDepletionOnly) ; sous CP,
 * W′bal(t) = W′max − (W′max − W′bal(t−1))·e^(−1/τ) avec τ recalculé à
 * CHAQUE échantillon depuis le DCP de cet instant — jamais un τ unique figé
 * pour toute la sortie.
 */
export const W_PRIME_RECONSTITUTION_CONSTANT: SourcedConstant<WPrimeReconstitutionCoefficients> = {
  status: 'sourced',
  refs: ['R15'],
  value: { aSeconds: 546, bPerWatt: -0.01, cSeconds: 316 },
  note:
    'Sourcing par triangulation web (accès primaire bloqué par le sandbox, même méthode que TEN_HAAF_COEFFICIENTS) — voir le ' +
    'commentaire ci-dessus pour le détail des 4 sources indépendantes et leur convergence exacte sur les 3 constantes.',
}

/**
 * Exposant de fatigue Riegel spécifiquement calibré pour le cyclisme par
 * Riegel lui-même — distinct de l'exposant historique de la course à pied
 * (voir la règle forbidden-1-06-running-exponent-in-cycling dans rules.ts,
 * et le garde-fou CI qui bannit ce littéral du domaine cyclisme — ce
 * commentaire l'évite donc lui aussi, délibérément). L'app calibre déjà un
 * exposant individuel par athlète (endurance.ts, héritier de
 * riegel-types.ts) — cette constante ne sert que de repli théorique
 * documenté quand aucune calibration individuelle n'est possible (moins de
 * 2 records personnels), jamais de valeur utilisée par défaut tant qu'elle
 * n'est pas remplie.
 */
export const RIEGEL_CYCLING_FATIGUE_EXPONENT: PendingConstant = {
  status: 'pending',
  sourceToConsult:
    'R12 — Riegel PS (1981), "Athletic records and human endurance", American Scientist 69(3):285–290 — Riegel y donne des ' +
    "facteurs de fatigue distincts pour le cyclisme (et par groupe d'âge/sexe) ; à extraire du texte original, jamais l'exposant historique de la course à pied.",
}
