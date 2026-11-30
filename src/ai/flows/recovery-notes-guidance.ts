// Guidance partagée pour les "notes de récupération" (maladie, courbatures,
// alcool) saisies manuellement par l'athlète — voir buildRecoveryNotes()
// (lifestyle-types.ts). Fichier plain (PAS 'use server') pour être
// importable par les deux flows qui en ont besoin (dailyWorkoutRecommendation
// et dailyStrengthRecommendation), même raison que structured-workout-syntax.ts
// — voir CLAUDE.md, "Un fichier 'use server' ne peut exporter QUE des
// fonctions async".
//
// Intégration du texte d'un ami décrivant un coach concurrent (CLAUDE.md,
// "Audit du texte d'un ami...") : "sickness, muscle soreness and injuries
// changing the plan, and alcohol noted as a possible explanation." L'alcool
// est traité différemment des deux autres notes à dessein — jamais un
// verdict, seulement une explication plausible.
export const RECOVERY_NOTES_GUIDANCE =
  "Si des notes de récupération sont fournies ci-dessus : une maladie signalée prime sur tout (repos complet ou séance très légère, quel que soit le reste du contexte — dis-le explicitement dans rationale) ; des courbatures élevées doivent réduire le volume/l'intensité ou éviter les groupes musculaires déjà sollicités ; une note sur l'alcool est UNIQUEMENT une explication POSSIBLE d'un signal dégradé par ailleurs (HRV, sommeil) — ne la traite JAMAIS comme un verdict en soi ni comme une raison de réduire la séance à elle seule, et ne la mentionne dans rationale que si elle aide à expliquer un autre signal déjà dégradé."
