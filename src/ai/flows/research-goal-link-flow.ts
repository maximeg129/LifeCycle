'use server'
/**
 * @fileOverview Recherche IA du lien d'un objectif (course/cyclosportive/
 * camp) — fetch réel de la page (jamais un contenu halluciné, voir
 * fetchPageText/ai/page-text.ts, même discipline que fetchWeatherForecast)
 * puis analysée par Claude, pour aider le coach IA à préparer le plan
 * (distance/dénivelé/terrain cités dans le contexte, voir buildCoachContext).
 * Chantier "Gestion du plan — objectifs multi-saison", Phase B.
 *
 * Retour utilisateur, après un premier usage réel (juste le résumé +
 * distance/dénivelé) : "je pense qu'il faut en ressortir une vision de
 * coach, quel est cet objectif, les difficultés, le profile, la charge de
 * travail, l'objectif final, les points d'attention... une analyse
 * complète." L'output est donc une vraie décomposition en sections
 * (profil/difficulté/charge de travail demandée/ce que signifie réussir/
 * points de vigilance) plutôt qu'un seul résumé plat — chaque section
 * reste fondée sur les faits RÉELS extraits de la page (jamais un détail
 * de parcours inventé), sauf `trainingDemands`/`attentionPoints` qui sont
 * le vrai jugement de coach (une inférence légitime à partir de faits
 * réels, ex. "X m de D+ sur Y km implique un travail de force en côte
 * conséquent" — jamais une invention de détail non mentionné sur la page).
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
        '2-3 phrases en français : de quel événement s\'agit-il (lieu, format, date si connue) — dire explicitement "non précisé sur le site" pour ce qui manque, jamais une valeur inventée.'
      ),
    distanceKm: z.number().nullable().describe('Distance totale en km UNIQUEMENT si explicitement indiquée sur la page, sinon null.'),
    elevationM: z.number().nullable().describe('Dénivelé positif total en m UNIQUEMENT si explicitement indiqué, sinon null.'),
    profile: z
      .string()
      .nullable()
      .describe(
        'Profil du parcours (type de terrain, répartition du dénivelé, altitude, sections notables) UNIQUEMENT si la page en dit quelque chose de concret, sinon null.'
      ),
    difficulty: z
      .string()
      .nullable()
      .describe(
        'Principales difficultés de l\'épreuve, déductibles des faits réels ci-dessus (longueur, dénivelé, chaleur, altitude, navigation...) — sinon null, jamais une difficulté générique sans rapport avec cette épreuve précise.'
      ),
    trainingDemands: z
      .string()
      .min(1)
      .describe(
        'Évaluation de coach de ce que cette épreuve demande comme capacités à l\'entraînement (endurance, force en côte, gestion de l\'effort...), fondée UNIQUEMENT sur les faits réels extraits ci-dessus — jamais null : si la page ne donne presque rien, le dire honnêtement ("information insuffisante pour évaluer précisément la charge demandée") plutôt qu\'inventer un détail du parcours.'
      ),
    finishDefinition: z
      .string()
      .nullable()
      .describe(
        'Ce que signifie concrètement terminer/réussir cette épreuve (barrière horaire, sommet, catégorie, format) si la page le précise ou le rend clairement déductible, sinon null.'
      ),
    attentionPoints: z
      .array(z.string())
      .describe(
        'Points de vigilance concrets et spécifiques à CETTE épreuve (météo/altitude/logistique/ravitaillement/matériel...) déductibles des faits réels — tableau vide si rien de spécifique ne ressort, jamais un conseil générique qui s\'appliquerait à n\'importe quelle sortie.'
      ),
  })
  .describe('Output of the goal link research flow — une analyse complète façon coach, pas seulement un résumé factuel.')

export type ResearchGoalLinkOutput = z.infer<typeof ResearchGoalLinkOutputSchema>

export async function researchGoalLink(input: ResearchGoalLinkInput): Promise<FlowResult<ResearchGoalLinkOutput>> {
  try {
    const parsedInput = ResearchGoalLinkInputSchema.parse(input)

    const page = await fetchPageText(parsedInput.url)
    if (page.error || !page.text) {
      return { ok: false, error: `Impossible de lire la page (${page.error ?? 'contenu vide'}).` }
    }

    const system = `Tu es un coach cycliste qui analyse le contenu d'une page web (texte brut extrait, balises
HTML retirées) décrivant un événement (course, cyclosportive, camp d'entraînement) pour donner à l'athlète
une VRAIE vision de coach de cet objectif — pas seulement un résumé factuel : qu'est-ce que c'est, quelles
difficultés, quel profil, quelle charge de travail ça demande, qu'est-ce que "réussir" veut dire concrètement,
et quels points de vigilance.

Règles impératives :
- summary/distanceKm/elevationM/profile/difficulty/finishDefinition : ne cite QUE ce qui est explicitement
  écrit sur la page — jamais une valeur estimée ou déduite d'un nom d'événement connu. Si l'information
  n'apparaît pas clairement dans le texte fourni, dis "non précisé sur le site" (pour summary) ou mets le
  champ à null (pour les autres) plutôt que de deviner.
- trainingDemands/attentionPoints sont TON analyse de coach, fondée UNIQUEMENT sur les faits réels que tu
  viens d'extraire ci-dessus (distance, dénivelé, profil, difficulté) — jamais sur un détail du parcours
  non mentionné sur la page. Une inférence du type "X m de dénivelé sur Y km implique un travail de force
  en côte conséquent" est légitime ; inventer un détail non confirmé par le texte (ex. affirmer qu'il y a
  du single-track technique si rien ne le dit) ne l'est jamais.
- Le texte fourni peut être tronqué, en plusieurs langues, ou contenir du contenu de navigation/publicité
  sans rapport — ignore ce bruit, concentre-toi sur ce qui décrit réellement l'épreuve.
- N'invente jamais une date si elle n'est pas clairement indiquée.

Réponds en français, avec UNIQUEMENT un objet JSON (pas de balises markdown, pas d'autre texte) de cette
forme :
{
  "summary": "2-3 phrases : de quel événement s'agit-il (lieu, format, date si connue)",
  "distanceKm": nombre ou null,
  "elevationM": nombre ou null,
  "profile": "profil du parcours (terrain, répartition du dénivelé, altitude, sections notables) ou null",
  "difficulty": "principales difficultés de l'épreuve, déductibles des faits réels ci-dessus, ou null",
  "trainingDemands": "ce que cette épreuve demande comme capacités à l'entraînement, fondé sur les faits réels — jamais null",
  "finishDefinition": "ce que signifie concrètement terminer/réussir cette épreuve (barrière horaire, sommet, catégorie, format) ou null",
  "attentionPoints": ["point de vigilance concret et spécifique à CETTE épreuve", ...] (tableau vide si rien de spécifique)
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
