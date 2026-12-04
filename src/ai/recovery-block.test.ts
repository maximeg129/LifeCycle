// ── formatRecoveryBlock() — bloc de récupération partagé par les 3 flows
// qui en ont besoin (génération/recalibration du plan, ajustement quotidien
// de la fenêtre glissante) ──────────────────────────────────────────────
//
// Retour utilisateur : "l'agent devrait... récupérer les données de santé
// des dernières semaines... quand il construit le plan." Un seul
// formateur, jamais trois copies qui pourraient diverger — voir
// CLAUDE.md pour le détail du chantier.

import { describe, it, expect } from 'vitest'
import { formatRecoveryBlock } from './recovery-block'

describe('formatRecoveryBlock', () => {
  it('renders an honest "absent" message when no recovery block is provided', () => {
    expect(formatRecoveryBlock(undefined)).toBe(
      'RÉCUPÉRATION : non disponible (pas de wellness synchronisé/saisi).'
    )
  })

  it('renders an honest "no usable data" message when every field is absent', () => {
    expect(formatRecoveryBlock({})).toBe('RÉCUPÉRATION : aucune donnée exploitable.')
  })

  it('lists only the fields actually provided, never inventing a missing one', () => {
    const text = formatRecoveryBlock({ sleepHours: 7.5, hrv: 48, hrvTrend: 'favorable' })
    expect(text).toContain('Sommeil : 7.5h')
    expect(text).not.toContain('qualité')
    expect(text).toContain('HRV : 48ms (tendance 7j/28j : favorable)')
    expect(text).not.toContain('FC repos')
    expect(text).not.toContain('Readiness')
  })

  it('includes manual recovery notes (illness/soreness/alcohol) as free text, never a numeric score', () => {
    const text = formatRecoveryBlock({ recoveryNotes: ['Athlète malade aujourd\'hui.'] })
    expect(text).toContain('- Note : Athlète malade aujourd\'hui.')
  })

  it('renders "inconnue" for a trend field present without a known direction', () => {
    const text = formatRecoveryBlock({ restingHR: 52 })
    expect(text).toContain('FC repos : 52bpm (tendance : inconnue)')
  })

  it('uses the caller-provided title line when given', () => {
    const text = formatRecoveryBlock({ readiness: 70 }, 'RÉCUPÉRATION RÉCENTE (titre personnalisé)')
    expect(text.split('\n')[0]).toBe('RÉCUPÉRATION RÉCENTE (titre personnalisé) :')
  })
})
