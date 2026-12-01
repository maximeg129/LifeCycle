'use server'
/**
 * @fileOverview Recherche IA du lien d'un objectif (course/cyclosportive/
 * camp) — fetch réel de la page (jamais un contenu halluciné, voir
 * fetchPageText/ai/page-text.ts, même discipline que fetchWeatherForecast)
 * puis résumé par Claude, pour aider le coach IA à préparer le plan
 * (distance/dénivelé/terrain cités dans le contexte, voir buildCoachContext).
 * Chantier "Gestion du plan — objectifs multi-saison", Phase B.
 *
 * - researchGoalLink - Runs the flow.
 * - ResearchGoalLinkInput / ResearchGoalLinkOutput - Types for the above.
 */

import { z } from 'zod'
import { type FlowResult, generateJson } from '@/ai/anthropic'
import { fetchPageText } from '@/ai/page-text'

const ResearchGoalLinkInputSchema = z
  .object({
    url: z.string().describe("Lien externe vers le site de l'événement/du camp."),
    eventName: z.string().describe("Nom de l'objectif, pour confirmer que la bonne page est lue."),
  })
  .describe('Input for the goal link research flow.')

export type ResearchGoalLinkInput = z.infer<typeof ResearchGoalLinkInputSchema>

const ResearchGoalLinkOutputSchema = z
  .object({
    summary: z
      .string()
      .describe(
        '2-4 phrases en français résumant ce que dit RÉELLEMENT la page (distance, dénivelé, terrain, date, points notables) — dire explicitement "non précisé sur le site" pour ce qui manque, jamais une valeur inventée.'
      ),
    distanceKm: z.number().nullable().describe('Distance totale en km UNIQUEMENT si explicitement indiquée sur la page, sinon null.'),
    elevationM: z.number().nullable().describe('Dénivelé positif total en m UNIQUEMENT si explicitement indiqué, sinon null.'),
  })
  .describe('Output of the goal link research flow.')

export type ResearchGoalLinkOutput = z.infer<typeof ResearchGoalLinkOutputSchema>

export async function researchGoalLink(input: ResearchGoalLinkInput): Promise<FlowResult<ResearchGoalLinkOutput>> {
  try {
    const parsedInput = ResearchGoalLinkInputSchema.parse(input)

    const page = await fetchPageText(parsedInput.url)
    if (page.error || !page.text) {
      return { ok: false, error: `Impossible de lire la page (${page.error ?? 'contenu vide'}).` }
    }

    const system = `Tu analyses le contenu d'une page web (texte brut extrait, balises HTML retirées) décrivant un
événement cycliste (course, cyclosportive, camp d'entraînement) pour aider un coach IA à préparer le plan
d'entraînement d'un athlète.

Règles impératives :
- Ne cite QUE ce qui est explicitement écrit sur la page — jamais une distance/un dénivelé estimé ou déduit
  d'un nom d'événement connu. Si l'information n'apparaît pas clairement dans le texte fourni, dis "non
  précisé sur le site" dans summary et mets le champ correspondant (distanceKm/elevationM) à null.
- Le texte fourni peut être tronqué, en plusieurs langues, ou contenir du contenu de navigation/publicité
  sans rapport — ignore ce bruit, concentre-toi sur ce qui décrit réellement l'épreuve (distance, dénivelé,
  type de terrain, date si mentionnée, difficulté).
- N'invente jamais une date si elle n'est pas clairement indiquée.

Réponds en français, avec UNIQUEMENT un objet JSON (pas de balises markdown, pas d'autre texte) de cette
forme :
{
  "summary": "2-4 phrases résumant ce que dit réellement la page",
  "distanceKm": nombre ou null,
  "elevationM": nombre ou null
}`

    return generateJson(ResearchGoalLinkOutputSchema, {
      system,
      messages: [
        {
          role: 'user',
          content: `OBJECTIF RECHERCHÉ : ${parsedInput.eventName}\n\nCONTENU DE LA PAGE (${parsedInput.url}) :\n${page.text}`,
        },
      ],
    })
  } catch (e) {
    console.error('[researchGoalLink] failed:', e)
    return { ok: false, error: e instanceof Error ? e.message : 'Erreur inconnue.' }
  }
}
