// ── Pure logic for the "Stella" coach chat ──────────────────────────────

import { subDays } from 'date-fns'
import { completedRideZone, type CompletedRideIntensityInput } from './plan-calendar-types'
import { bestRpe, isReimportedStrengthActivityType, type RpeFieldsLike, type SportTypeFieldsLike } from '@/lib/intervals-api'
import { intervalsFeelToFeelingLevel, FEELING_LABELS, type FeelingLevel } from './session-feedback-types'

export type ChatRole = 'user' | 'assistant'

export interface ChatMessageLike {
  role: ChatRole
  content: string
}

// Bounds how much history is sent to Claude on each turn — the full
// conversation stays in Firestore for display, but re-sending an
// unbounded transcript on every message would grow latency/cost linearly
// with conversation length for no real benefit (the coach context block
// already re-establishes the durable facts every turn).
const MAX_HISTORY_MESSAGES = 20

/**
 * Trims a full message history down to the trailing window sent to the
 * model, always keeping the most recent messages (oldest-first order
 * preserved). A no-op when the history is already within the limit.
 */
export function trimChatHistoryForPrompt<T extends ChatMessageLike>(
  messages: T[],
  maxMessages: number = MAX_HISTORY_MESSAGES
): T[] {
  if (messages.length <= maxMessages) return messages
  return messages.slice(messages.length - maxMessages)
}

/** Whether a chat input is worth sending — not empty/whitespace-only. */
export function isSendableChatMessage(text: string): boolean {
  return text.trim().length > 0
}

/**
 * Normalise un fait de mémoire coach pour une comparaison de quasi-doublon
 * — trim, minuscules, accents retirés, espaces multiples réduits à un
 * seul, ponctuation de fin retirée. Revue externe (UX/engine) : "Faits
 * retenus" holds the same training fact 3 times" — `add_remembered_fact`
 * (use-coach-chat.ts) écrit via `arrayUnion`, qui ne dédoublonne que des
 * chaînes EXACTEMENT identiques ; le modèle reformule souvent le même fait
 * légèrement différemment d'un tour à l'autre ("Dort environ 7h par nuit"
 * vs "L'athlète dort en moyenne 7 heures par nuit"), qu'`arrayUnion` ne
 * reconnaît jamais comme doublon. Volontairement PAS une similarité
 * sémantique/par embedding (aucune infra d'embedding dans cette app,
 * coûterait un appel réseau supplémentaire pour un geste qui doit rester
 * instantané) — seulement les quasi-doublons mécaniques (casse/accents/
 * espacement/ponctuation), le cas le plus fréquent en pratique.
 */
export function normalizeFactForDedup(fact: string): string {
  return fact
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
}

/** `true` si `fact` (une fois normalisé) correspond déjà à l'un de `existingFacts` — voir normalizeFactForDedup. */
export function isDuplicateFact(fact: string, existingFacts: string[]): boolean {
  const normalized = normalizeFactForDedup(fact)
  return existingFacts.some((f) => normalizeFactForDedup(f) === normalized)
}

// ── Digest des activités récentes (chantier "Stella — revue à la demande") ──

/**
 * Retour utilisateur : "Will Stella be able to feedback on the last
 * activities and gives coach advise based on health point and user
 * activities" — diagnostic avant code : le debrief automatique par sortie
 * (voir CLAUDE.md, "Debrief Stella post-sortie") couvre déjà le réactif
 * "une sortie à la fois, juste après elle", et le contexte coach de Stella
 * (buildCoachContext) porte déjà CTL/ATL/TSB/gouverneur/budget kJ — mais
 * AUCUN des deux ne donne à Stella une vue d'ensemble, à la demande, sur
 * PLUSIEURS sorties récentes (titres/zones/RPE/ressenti réels) pour une
 * question du genre "comment j'ai été ces derniers jours ?". Ce digest
 * comble ce trou — jamais un appel IA/fetch supplémentaire : construit
 * depuis les activités déjà chargées (`recentHistoryActivities`, la fenêtre
 * 90j déjà fetchée côté use-coach-chat.ts pour create_training_plan).
 *
 * Mêmes helpers déjà sourcés/testés ailleurs dans l'app, jamais une
 * deuxième classification : `completedRideZone()` (zone Coggan, comme le
 * calendrier du plan/les séances récentes de dailyWorkoutRecommendation),
 * `bestRpe()`/`activity.feel` + `intervalsFeelToFeelingLevel()` (même sens
 * d'échelle que le reste de l'app depuis le correctif feelToScore).
 * `isReimportedStrengthActivityType` exclut les entrées WeightTraining
 * réimportées (même garde que use-governor.ts) — ce digest est un regard
 * cycliste, la musculation vit dans son propre flux (strengthSessionLogs).
 */
export interface RecentActivityDigestEntry {
  date: string // yyyy-MM-dd
  title: string
  sportType: string
  durationMinutes: number | null
  zoneLabel: string | null // "Z4 (Seuil)", null si non classable
  rpe: number | null // 1-10
  feelingLabel: FeelingLevel | null
}

export interface RecentActivityDigestLike
  extends CompletedRideIntensityInput,
    RpeFieldsLike,
    SportTypeFieldsLike {
  name?: string | null
  start_date_local?: string | null
  moving_time?: number | null
  feel?: number | null
}

const RECENT_ACTIVITIES_DEFAULT_WINDOW_DAYS = 14
const RECENT_ACTIVITIES_MAX_ENTRIES = 10

export function buildRecentActivitiesDigest(
  activities: RecentActivityDigestLike[],
  ftp: number | null | undefined,
  todayIso: string,
  options?: { windowDays?: number; maxEntries?: number }
): RecentActivityDigestEntry[] {
  const windowDays = options?.windowDays ?? RECENT_ACTIVITIES_DEFAULT_WINDOW_DAYS
  const maxEntries = options?.maxEntries ?? RECENT_ACTIVITIES_MAX_ENTRIES
  const oldest = subDays(new Date(`${todayIso}T00:00:00`), windowDays).toISOString().slice(0, 10)

  return activities
    .filter((a) => !isReimportedStrengthActivityType(a))
    .filter((a) => {
      const d = a.start_date_local?.slice(0, 10)
      return !!d && d >= oldest && d <= todayIso
    })
    .sort((a, b) => (b.start_date_local ?? '').localeCompare(a.start_date_local ?? ''))
    .slice(0, maxEntries)
    .map((a) => {
      const zone = completedRideZone(a, ftp)
      const feelingLabel = a.feel != null ? intervalsFeelToFeelingLevel(a.feel) : null
      return {
        date: (a.start_date_local as string).slice(0, 10),
        title: a.name?.trim() || a.type || 'Sortie',
        sportType: a.type ?? 'Ride',
        durationMinutes: a.moving_time != null ? Math.round(a.moving_time / 60) : null,
        zoneLabel: zone ? `Z${zone.zone} (${zone.label})` : null,
        rpe: bestRpe(a),
        feelingLabel,
      }
    })
}

/** Rendu texte compact, le plus récent en premier — injecté dans le contexte de `coachChat` sous "ACTIVITÉS RÉCENTES". */
export function formatRecentActivitiesDigest(entries: RecentActivityDigestEntry[]): string {
  if (entries.length === 0) return 'Aucune activité vélo récente enregistrée.'
  return entries
    .map((e) => {
      const parts = [e.date, e.title, e.sportType]
      if (e.durationMinutes != null) parts.push(`${e.durationMinutes} min`)
      if (e.zoneLabel) parts.push(e.zoneLabel)
      if (e.rpe != null) parts.push(`RPE ${e.rpe}/10`)
      if (e.feelingLabel) parts.push(`Ressenti ${FEELING_LABELS[e.feelingLabel]}`)
      return `- ${parts.join(' · ')}`
    })
    .join('\n')
}
