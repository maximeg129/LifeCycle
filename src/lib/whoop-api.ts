// ── Client WHOOP (OAuth + lecture directe HRV/FC repos/sommeil) ─────────
//
// Retour utilisateur : "je pense que d'abord nous devons mettre en place
// l'api whoop ou autre pour récupérer les health data automatiquement
// aujourd'hui c'est derrière le refresh d'intervals ce qui est inefficace."
// Avant ce chantier, le seul chemin pour les données WHOOP de l'athlète
// était WHOOP → Intervals.icu (hors du contrôle de cette app, sur SON
// propre calendrier de sync) → `useWellness()` (re-lu une seule fois par
// session, voir use-intervals.tsx) — une double latence. Ce fichier ajoute
// une lecture DIRECTE de l'API WHOOP (HRV, FC repos, sommeil), en plus de
// la clé API Intervals.icu existante, jamais un remplacement.
//
// ⚠️ Portée Phase 1 (décision utilisateur, AskUserQuestion) : OAuth +
// lecture directe SEULEMENT — jamais de webhook temps réel ici (Phase 2,
// chantier séparé, même discipline "crawl-walk-run" déjà suivie pour les
// notifications push B1/B2/B3, voir CLAUDE.md).
//
// ⚠️ Accès réseau direct à developer.whoop.com/api.prod.whoop.com bloqué
// depuis ce sandbox (confirmé via curl — connect_rejected, HTTP 403 — même
// limite déjà documentée pour intervals.icu/join.cc/frive.io ailleurs dans
// CLAUDE.md). Chaque champ/endpoint ci-dessous est donc triangulé via
// WebSearch (plusieurs sources indépendantes qui se recoupent), PAS lu
// depuis la doc officielle ni deviné — à reconfirmer contre le vrai
// OpenAPI spec WHOOP une fois l'app approuvée et un vrai compte en main
// (même discipline que Ten-Haaf/R15/feelToScore, voir CLAUDE.md).
//
// Prérequis externe incontournable, jamais géré par ce fichier : une
// application développeur enregistrée par l'athlète sur son propre compte
// WHOOP (developer.whoop.com — nécessite un abonnement WHOOP actif),
// fournissant client_id/client_secret lus depuis WHOOP_CLIENT_ID/
// WHOOP_CLIENT_SECRET (voir apphosting.yaml) — jamais côté client,
// l'échange/rafraîchissement de jeton exige le client_secret.

const WHOOP_BASE = 'https://api.prod.whoop.com'
const WHOOP_API_BASE = `${WHOOP_BASE}/developer/v2`

export interface WhoopTokenResponse {
  token_type: string
  access_token: string
  /** Présent uniquement si le scope `offline` a été demandé à l'autorisation — voir authorize/route.ts. */
  refresh_token?: string
  expires_in: number // secondes
  scope: string
}

async function describeWhoopError(response: Response): Promise<string> {
  const text = await response.text().catch(() => '')
  return `WHOOP API Error ${response.status}: ${response.statusText}${text ? ` — ${text.slice(0, 300)}` : ''}`
}

/**
 * Échange le `code` reçu du callback OAuth contre un couple de jetons —
 * endpoint/forme du corps triangulés via WebSearch (developer.whoop.com/
 * docs/developing/oauth, plusieurs tutoriels officiels WHOOP reproduisant
 * la même forme) : form-encoded, `grant_type=authorization_code`.
 */
export async function exchangeWhoopCode(
  code: string,
  clientId: string,
  clientSecret: string,
  redirectUri: string
): Promise<WhoopTokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
  })
  const response = await fetch(`${WHOOP_BASE}/oauth/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  if (!response.ok) throw new Error(await describeWhoopError(response))
  return response.json()
}

/**
 * Rafraîchit un access_token expiré — même endpoint que l'échange,
 * `grant_type=refresh_token`. `scope: offline` redemandé explicitement à
 * chaque rafraîchissement (un tutoriel WHOOP officiel le fait pour obtenir
 * un NOUVEAU refresh_token en retour) — sans ça, certains fournisseurs
 * OAuth2 ne renvoient qu'un access_token, laissant le refresh_token
 * d'origine courir vers sa propre expiration sans jamais être renouvelé.
 */
export async function refreshWhoopToken(refreshToken: string, clientId: string, clientSecret: string): Promise<WhoopTokenResponse> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    scope: 'offline',
  })
  const response = await fetch(`${WHOOP_BASE}/oauth/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  if (!response.ok) throw new Error(await describeWhoopError(response))
  return response.json()
}

/**
 * Révoque l'accès (déconnexion) — `DELETE /v2/user/access`, triangulé via
 * WebSearch (le changelog WHOOP nomme l'opération `revokeUserOauthAccess`,
 * confirmé par un agrégateur tiers ET un serveur MCP tiers utilisant
 * exactement ce chemin). Sans corps, Bearer token.
 */
export async function revokeWhoopAccess(accessToken: string): Promise<void> {
  const response = await fetch(`${WHOOP_API_BASE}/user/access`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok && response.status !== 404) throw new Error(await describeWhoopError(response))
}

/** Forme brute attendue d'un enregistrement `GET /v2/recovery` — champs triangulés via WebSearch (exemples officiels WHOOP + schéma tiers), jamais devinés. */
export interface WhoopRecoveryRecord {
  score_state?: string // 'SCORED' | 'PENDING_SCORE' | 'UNSCORABLE'
  score?: {
    recovery_score?: number // 0-100 — JAMAIS lu par ce fichier comme readiness, voir parseWhoopRecovery()
    resting_heart_rate?: number // bpm
    hrv_rmssd_milli?: number // HRV RMSSD, en millisecondes
    user_calibrating?: boolean
  }
}

interface WhoopPagedResponse<T> {
  records?: T[]
}

/** Forme brute attendue d'un enregistrement `GET /v2/activity/sleep` — champs triangulés via WebSearch, moins fermement confirmés que `recovery` (voir commentaire d'en-tête) : la structure exacte de `stage_summary` n'a pas pu être recoupée en détail, donc lue de façon défensive ci-dessous. */
export interface WhoopSleepRecord {
  score_state?: string
  score?: {
    sleep_performance_percentage?: number // 0-100
    stage_summary?: {
      total_in_bed_time_milli?: number
      total_awake_time_milli?: number
    }
  }
}

/**
 * Dernier enregistrement de récupération scoré — `GET /v2/recovery`
 * (nécessite `read:recovery`), trié du plus récent au plus ancien par
 * l'API elle-même (comportement par défaut documenté par WHOOP pour ses
 * collections paginées) ; on ne lit donc que la première page, premier
 * enregistrement `score_state === 'SCORED'`. `null` si aucun enregistrement
 * scoré n'est trouvé — jamais un enregistrement `PENDING_SCORE`/
 * `UNSCORABLE` traité comme une vraie valeur.
 */
export async function fetchLatestWhoopRecovery(accessToken: string): Promise<WhoopRecoveryRecord | null> {
  const response = await fetch(`${WHOOP_API_BASE}/recovery?limit=5`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) throw new Error(await describeWhoopError(response))
  const body = (await response.json()) as WhoopPagedResponse<WhoopRecoveryRecord>
  const records = body.records ?? []
  return records.find((r) => r.score_state === 'SCORED' && r.score) ?? null
}

/** Dernier enregistrement de sommeil scoré — `GET /v2/activity/sleep` (nécessite `read:sleep`), même discipline que fetchLatestWhoopRecovery(). */
export async function fetchLatestWhoopSleep(accessToken: string): Promise<WhoopSleepRecord | null> {
  const response = await fetch(`${WHOOP_API_BASE}/activity/sleep?limit=5`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) throw new Error(await describeWhoopError(response))
  const body = (await response.json()) as WhoopPagedResponse<WhoopSleepRecord>
  const records = body.records ?? []
  return records.find((r) => r.score_state === 'SCORED' && r.score) ?? null
}

export interface ParsedWhoopWellness {
  hrv?: number // ms — même unité que HealthMetric.hrv (WHOOP rapporte déjà en ms, pas de conversion)
  restingHR?: number // bpm
  sleepSecs?: number
  sleepScore?: number // 0-100
}

/**
 * Lecture défensive de `score.hrv_rmssd_milli`/`score.resting_heart_rate` —
 * `recovery_score` (le score composite WHOOP) n'est JAMAIS extrait ici : ce
 * fichier ne renvoie que des valeurs physiologiques brutes, jamais le score
 * propriétaire du capteur (voir readiness-composition-explicit-weighting,
 * evidence/rules.ts, déjà invoquée pour la suppression de resolveReadiness()
 * — un score de capteur en boîte noire ne doit jamais remplacer
 * computeReadiness()). `undefined` par champ si absent/calibration en cours
 * — jamais une valeur inventée.
 */
export function parseWhoopRecovery(record: WhoopRecoveryRecord | null): Pick<ParsedWhoopWellness, 'hrv' | 'restingHR'> {
  if (!record?.score || record.score.user_calibrating) return {}
  const hrv = record.score.hrv_rmssd_milli != null ? Math.round(record.score.hrv_rmssd_milli) : undefined
  const restingHR = record.score.resting_heart_rate != null ? Math.round(record.score.resting_heart_rate) : undefined
  return { hrv, restingHR }
}

/**
 * Lecture défensive de la durée de sommeil — `stage_summary.
 * total_in_bed_time_milli` moins `total_awake_time_milli` (temps RÉELLEMENT
 * endormi, pas le temps au lit) quand les deux sont présents ; `undefined`
 * (jamais un total_in_bed_time brut faussement présenté comme "dormi", et
 * jamais une estimation) si l'un des deux manque — la structure exacte de
 * `stage_summary` n'a pas pu être recoupée avec certitude depuis ce
 * sandbox (voir le commentaire de `WhoopSleepRecord`), donc ce calcul reste
 * volontairement minimal plutôt que de lire des champs non confirmés
 * (ex. des totaux par stade de sommeil).
 */
export function parseWhoopSleep(record: WhoopSleepRecord | null): Pick<ParsedWhoopWellness, 'sleepSecs' | 'sleepScore'> {
  if (!record?.score) return {}
  const sleepScore = record.score.sleep_performance_percentage != null ? Math.round(record.score.sleep_performance_percentage) : undefined
  const stage = record.score.stage_summary
  const sleepSecs = stage?.total_in_bed_time_milli != null && stage?.total_awake_time_milli != null
    ? Math.max(0, Math.round((stage.total_in_bed_time_milli - stage.total_awake_time_milli) / 1000))
    : undefined
  return { sleepSecs, sleepScore }
}
