// Fetch + extraction de texte brut d'une page web — utilisé par le flow
// researchGoalLink (recherche IA du lien d'un objectif, voir CLAUDE.md
// "Gestion du plan — objectifs multi-saison", Phase B). Même discipline que
// fetchWeatherForecast (ai/weather.ts) : un vrai fetch, jamais une
// supposition — échoue proprement (error) plutôt que de laisser le flow
// imaginer un contenu de page. Fichier plain (pas 'use server', pas de
// Zod/schéma) — importé par le flow, jamais appelé directement du client.

export interface PageTextResult {
  text: string
  error?: string
}

const MAX_PROMPT_CHARS = 6000

/**
 * Retire <script>/<style> (contenu inclus), les commentaires HTML, toutes
 * les autres balises, décode les entités les plus courantes, et compresse
 * les espaces — jamais une tentative de rendu fidèle de la page, juste
 * assez de texte visible pour qu'un modèle de langage puisse la lire.
 */
export function stripHtmlToText(html: string): string {
  const withoutNoise = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
  const decoded = withoutNoise
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
  return decoded.replace(/\s+/g, ' ').trim()
}

/**
 * Tronque à `maxChars`, en reculant jusqu'au dernier espace plutôt que de
 * couper au milieu d'un mot (un détail cosmétique, pas une garantie) — pour
 * que le texte envoyé au modèle ne se termine pas sur un fragment trompeur.
 */
export function truncateForPrompt(text: string, maxChars: number = MAX_PROMPT_CHARS): string {
  if (text.length <= maxChars) return text
  const cut = text.slice(0, maxChars)
  const lastSpace = cut.lastIndexOf(' ')
  const safe = lastSpace > maxChars * 0.8 ? cut.slice(0, lastSpace) : cut
  return `${safe}…`
}

/**
 * Fetch réel d'une page web + extraction de son texte — ne lève jamais,
 * dégrade vers { text: '', error } sur tout échec (lien invalide, timeout,
 * réponse non HTTP(S), contenu non textuel...) pour que l'appelant décide
 * quoi faire plutôt que de planter toute la génération.
 */
export async function fetchPageText(url: string): Promise<PageTextResult> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { text: '', error: 'Lien invalide.' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { text: '', error: 'Seuls les liens http(s) sont acceptés.' }
  }

  try {
    const res = await fetch(parsed.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LifeCycleProBot/1.0; +https://lifecycle.app)' },
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) return { text: '', error: `La page a répondu ${res.status}.` }

    const contentType = res.headers.get('content-type') ?? ''
    if (contentType && !contentType.includes('text')) {
      return { text: '', error: 'Le lien ne pointe pas vers une page web lisible.' }
    }

    const html = await res.text()
    const text = truncateForPrompt(stripHtmlToText(html))
    if (!text) return { text: '', error: 'Aucun texte exploitable trouvé sur la page.' }
    return { text }
  } catch (e) {
    return { text: '', error: e instanceof Error ? e.message : 'Erreur réseau.' }
  }
}
