// ── Bloc "récupération récente" partagé — un seul schéma/une seule mise en forme ──
//
// Retour utilisateur : "l'agent devrait aller chercher tous les points de
// données de santé des dernières semaines... quand il construit le plan."
// Ce bloc (sommeil/HRV+tendance/FC repos+tendance/readiness/notes manuelles)
// existait déjà, mais UNIQUEMENT dans `rolling-window-adjustment-flow.ts`
// (l'ajustement quotidien des 7 prochains jours d'un plan déjà actif) —
// jamais dans `trainingPlanGeneration` (construire le plan) ni
// `trainingPlanRecalibration` (le bilan hebdomadaire qui ajuste réellement
// le contenu des semaines restantes). Extrait ici en fichier PLAIN (pas
// `'use server'`, voir CLAUDE.md "Un fichier 'use server' ne peut exporter
// QUE des fonctions async") pour que les trois flows partagent EXACTEMENT
// le même schéma Zod et la même mise en texte — jamais une deuxième
// définition qui pourrait diverger.

import { z } from 'zod'

export const RecoveryBlockSchema = z
  .object({
    sleepHours: z.number().optional(),
    sleepQuality: z.number().optional().describe('0-100'),
    hrv: z.number().optional().describe('ms — dernière valeur brute, ne permet pas seule de juger une tendance.'),
    hrvTrend: z.enum(['favorable', 'stable', 'defavorable']).nullable().optional().describe('Tendance réelle 7j vs 28j — jamais à deviner depuis la valeur brute.'),
    restingHR: z.number().optional(),
    restingHRTrend: z.enum(['favorable', 'stable', 'defavorable']).nullable().optional(),
    readiness: z.number().optional().describe('0-100.'),
    recoveryNotes: z.array(z.string()).optional().describe('Notes manuelles (maladie, courbatures, alcool) — voir règle dédiée.'),
  })
  .optional()

export type RecoveryBlockInput = z.infer<typeof RecoveryBlockSchema>

/**
 * Même mise en texte pour les trois appelants (génération/recalibration/
 * ajustement quotidien) — seul `titleLine` varie pour rester fidèle à ce que
 * chaque flow regarde réellement (une nuit précise pour l'ajustement
 * quotidien, une tendance de plusieurs semaines pour la génération/
 * recalibration du plan).
 */
export function formatRecoveryBlock(
  recovery: RecoveryBlockInput,
  titleLine = 'RÉCUPÉRATION ACTUELLE (dernière nuit connue)'
): string {
  if (!recovery) return 'RÉCUPÉRATION : non disponible (pas de wellness synchronisé/saisi).'
  const lines = [
    recovery.sleepHours != null ? `Sommeil : ${recovery.sleepHours}h${recovery.sleepQuality != null ? ` (qualité ${recovery.sleepQuality}/100)` : ''}` : null,
    recovery.hrv != null ? `HRV : ${recovery.hrv}ms (tendance 7j/28j : ${recovery.hrvTrend ?? 'inconnue'})` : null,
    recovery.restingHR != null ? `FC repos : ${recovery.restingHR}bpm (tendance : ${recovery.restingHRTrend ?? 'inconnue'})` : null,
    recovery.readiness != null ? `Readiness : ${recovery.readiness}/100` : null,
    ...(recovery.recoveryNotes ?? []).map((n) => `Note : ${n}`),
  ].filter((l): l is string => !!l)
  return lines.length > 0 ? `${titleLine} :\n${lines.map((l) => `- ${l}`).join('\n')}` : 'RÉCUPÉRATION : aucune donnée exploitable.'
}
