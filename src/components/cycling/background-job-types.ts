// ── Générations IA en arrière-plan — chantier "pénible : l'IA prend du
// temps à générer, est-ce que ça peut tourner en arrière-plan ?" ─────────
//
// Retour utilisateur : les boutons lents (Générer le plan, Régénérer la
// semaine, Recalibrer, Proposition du jour/ajuster/alternative/muscu,
// Analyser une sortie) ne bloquaient déjà QUE leur propre bouton — jamais
// toute la page — et comme l'app est une SPA Next.js, l'appel continue déjà
// de tourner si l'athlète change d'onglet pendant la génération. Le vrai
// trou : l'indicateur "en cours" est un `useState` local au composant qui
// déclenche la génération — il disparaît dès que ce composant est démonté
// (navigation vers un autre écran) et REPART À ZÉRO si l'athlète revient
// avant la fin, laissant le bouton "disponible" alors qu'une génération
// tourne déjà en coulisses (risque réel de double-déclenchement). Décision
// utilisateur (`AskUserQuestion`) : persister cet état dans Firestore
// (survit aussi à un rechargement de page, pas seulement à une navigation
// SPA) plutôt qu'un simple état partagé en mémoire.
//
// Un seul document par génération en cours (`users/{uid}/backgroundJobs/
// {jobId}`), un seul hook de lecture (use-background-jobs.ts) et un seul
// widget d'affichage (BackgroundJobsIndicator) partagés par les 5 flows
// concernés — jamais cinq mécanismes de suivi différents. Écriture :
// `background-jobs.ts` (fonctions plates, voir ce fichier).
//
// Auto-nettoyant par construction : un job réussi est SUPPRIMÉ (le vrai
// résultat vit déjà dans son propre document — plan/proposition/analyse —
// et un toast/une notification push le confirme déjà) ; un job en échec
// reste visible (`status: 'error'`) jusqu'à ce que l'athlète le ferme,
// pour ne jamais laisser un échec silencieux si l'athlète avait déjà
// quitté l'écran. Un job resté `'running'` plus de STALE_AFTER_MS (l'onglet
// a été fermé avant que le `finally` de la génération n'ait pu écrire la
// fin) est traité comme probablement interrompu — jamais affiché comme
// "en cours" indéfiniment, jamais supprimé automatiquement non plus (pour
// ne pas faire disparaître silencieusement la preuve qu'une génération a
// été coupée) : l'athlète le ferme lui-même une fois informé.

export type BackgroundJobType =
  | 'plan-create'
  | 'week-sessions'
  | 'recalibration'
  | 'daily-workout'
  | 'daily-workout-strength'
  | 'ride-analysis'

export type BackgroundJobStatus = 'running' | 'error'

export interface BackgroundJob {
  userId: string
  type: BackgroundJobType
  /** Libellé affiché tel quel dans le widget — ex. "Semaine 7 — régénération". */
  label: string
  status: BackgroundJobStatus
  /** ISO 8601, posé côté client (pas serverTimestamp) — lu de façon synchrone pour le calcul de péremption, sans attendre un aller-retour serveur. */
  startedAt: string
  /** Où aller voir le résultat une fois prêt — ex. '/plan', '/coach?tab=rides'. Absent si l'écran courant suffit déjà. */
  resultHref?: string
  /** Détail de l'échec — absent tant que status === 'running'. */
  error?: string
}

/** Au-delà de ce délai, un job encore "running" est probablement un onglet fermé avant la fin plutôt qu'une génération réellement en cours — les plus lentes de l'app (régénération de semaine, jusqu'à 3 appels IA en cascade) prennent rarement plus de 2 minutes, cette marge reste large. */
export const BACKGROUND_JOB_STALE_AFTER_MS = 5 * 60 * 1000

/** `job.status === 'running'` mais `startedAt` dépasse déjà la marge de péremption — voir l'en-tête de ce fichier. */
export function isBackgroundJobStale(
  job: Pick<BackgroundJob, 'status' | 'startedAt'>,
  nowIso: string,
  staleAfterMs: number = BACKGROUND_JOB_STALE_AFTER_MS
): boolean {
  if (job.status !== 'running') return false
  const started = new Date(job.startedAt).getTime()
  const now = new Date(nowIso).getTime()
  if (Number.isNaN(started) || Number.isNaN(now)) return false
  return now - started > staleAfterMs
}
