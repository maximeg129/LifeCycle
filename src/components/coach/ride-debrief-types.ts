// ── Debrief Stella post-sortie — chantier "feedback cycliste après chaque
// sortie" (voir CLAUDE.md) ────────────────────────────────────────────────
//
// Retour utilisateur : "je me demandais si on pourrait pas avoir un
// mécanisme de feedback du cycliste avec Stella après chaque sortie pour lui
// poser les questions qu'un coach poserait." Ce fichier ne contient QUE le
// formatage pur du résumé injecté dans le prompt de Stella — jamais de
// logique Firestore/réseau (voir use-coach-chat.ts/webhook/route.ts pour les
// deux côtés qui consomment cette fonction : l'ouverture automatique côté
// serveur, et la continuation côté client).
//
// Toujours fondé sur de VRAIES données déjà calculées ailleurs (rideAnalysis,
// detectDataQualityFlags, computeIntervalAdherence...) — jamais une
// deuxième interprétation inventée pour l'occasion.

export interface RideDebriefSummaryInput {
  durationMinutes: number
  distanceKm?: number | null
  avgWatts?: number | null
  trainingLoad?: number | null
  /**
   * icu_intensity brut (Intervals.icu) — ⚠️ bug réel corrigé : c'est déjà un
   * %FTP sur une échelle ~0-150 (confirmé via des exemples réels indexés du
   * forum Intervals.icu), PAS une fraction 0-1 comme le commentaire
   * l'affirmait avant correctif. `buildDebriefSummaryForPrompt()` divise
   * désormais par 100 avant de le formater en "IF x.xx" — ne jamais
   * l'utiliser tel quel comme un IF.
   */
  intensity?: number | null
  /** RPE 1-10 déjà connu pour cette sortie (bestRpe()) — s'il est absent, Stella doit le redemander plutôt que d'en supposer un. */
  existingRpe?: number | null
  /** Feel 1-5 déjà connu pour cette sortie (icu_rpe/feel brut Intervals.icu, PAS feelToScore() qui est déjà une conversion -1..1) — même raison que existingRpe. */
  existingFeel?: number | null
  /** headline de rideAnalysis — 1 phrase déjà générée par l'IA sur cette sortie, jamais reformulée ici. */
  headline?: string | null
  /** Messages de detectDataQualityFlags (pro-ride-analysis.ts) — déjà rédigés, cités tels quels. */
  dataQualityFlagMessages?: string[]
  /** "N/M étapes dans la cible" déjà composé par l'appelant depuis computeIntervalAdherence — jamais recalculé ici. */
  intervalAdherenceSummary?: string | null
  /** 0-100, computePlanComplianceScore — null/undefined si aucune séance prévue à comparer. */
  planComplianceScore?: number | null
}

/**
 * Compose le bloc de contexte textuel injecté dans "SORTIE À DEBRIEFER" du
 * prompt de coachChat (voir coach-chat-flow.ts) — jamais affiché tel quel à
 * l'athlète, seulement lu par le modèle pour fonder ses questions/
 * observations sur de vrais chiffres plutôt que des généralités.
 */
export function buildDebriefSummaryForPrompt(input: RideDebriefSummaryInput): string {
  const lines: string[] = []

  const distancePart = input.distanceKm != null ? `${input.distanceKm} km` : null
  lines.push(`Durée : ${input.durationMinutes} min${distancePart ? ` · ${distancePart}` : ''}`)

  if (input.avgWatts != null) {
    lines.push(`Puissance moyenne : ${Math.round(input.avgWatts)}W${input.intensity != null ? ` (IF ${(input.intensity / 100).toFixed(2)})` : ''}`)
  }
  if (input.trainingLoad != null) {
    lines.push(`Charge (TSS) : ${Math.round(input.trainingLoad)}`)
  }

  if (input.existingRpe != null || input.existingFeel != null) {
    const parts: string[] = []
    if (input.existingRpe != null) parts.push(`RPE ${input.existingRpe}/10`)
    if (input.existingFeel != null) parts.push(`Feel ${input.existingFeel}/5`)
    lines.push(`Déjà noté par l'athlète : ${parts.join(', ')}.`)
  } else {
    lines.push("RPE et Feel pas encore renseignés pour cette sortie — à demander.")
  }

  if (input.headline) lines.push(`Analyse IA (déjà générée) : "${input.headline}"`)

  if (input.intervalAdherenceSummary) lines.push(`Respect des intervalles prévus : ${input.intervalAdherenceSummary}`)
  if (input.planComplianceScore != null) lines.push(`Score de respect du plan : ${input.planComplianceScore}/100`)

  if (input.dataQualityFlagMessages && input.dataQualityFlagMessages.length > 0) {
    lines.push(`Points relevés automatiquement : ${input.dataQualityFlagMessages.join(' ; ')}`)
  }

  return lines.join('\n')
}
