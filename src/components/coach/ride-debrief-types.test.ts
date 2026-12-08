import { describe, it, expect } from 'vitest'
import { buildDebriefSummaryForPrompt } from './ride-debrief-types'

describe('buildDebriefSummaryForPrompt', () => {
  it('asks for RPE/Feel explicitly when neither is already known', () => {
    const text = buildDebriefSummaryForPrompt({ durationMinutes: 60 })
    expect(text).toContain("RPE et Feel pas encore renseignés pour cette sortie — à demander.")
  })

  it('cites known RPE/Feel instead of asking for them again', () => {
    const text = buildDebriefSummaryForPrompt({ durationMinutes: 60, existingRpe: 7, existingFeel: 2 })
    expect(text).toContain('Déjà noté par l\'athlète : RPE 7/10, Feel 2/5.')
    expect(text).not.toContain('à demander')
  })

  it('cites only the RPE when Feel is missing, never inventing the other', () => {
    const text = buildDebriefSummaryForPrompt({ durationMinutes: 60, existingRpe: 5 })
    expect(text).toContain('Déjà noté par l\'athlète : RPE 5/10.')
  })

  it('includes distance/watts/IF/load only when provided', () => {
    // intensity is the raw icu_intensity field — already a ~0-150 %FTP scale
    // (confirmed via real Intervals.icu samples), not a 0-1 fraction; 78
    // here means IF 0.78, formatted as such below.
    const text = buildDebriefSummaryForPrompt({ durationMinutes: 90, distanceKm: 45.2, avgWatts: 210, intensity: 78, trainingLoad: 85 })
    expect(text).toContain('Durée : 90 min · 45.2 km')
    expect(text).toContain('Puissance moyenne : 210W (IF 0.78)')
    expect(text).toContain('Charge (TSS) : 85')
  })

  it('never fabricates a headline/interval/compliance line when absent', () => {
    const text = buildDebriefSummaryForPrompt({ durationMinutes: 60 })
    expect(text).not.toContain('Analyse IA')
    expect(text).not.toContain('Respect des intervalles')
    expect(text).not.toContain('Score de respect du plan')
  })

  it('cites the headline, interval adherence, compliance score and data quality flags verbatim when given', () => {
    const text = buildDebriefSummaryForPrompt({
      durationMinutes: 120,
      headline: 'Sortie solide, bien dosée.',
      intervalAdherenceSummary: '4/6 étapes dans la cible',
      planComplianceScore: 82,
      dataQualityFlagMessages: ['FTP inchangée depuis au moins 8 semaines — envisager un retest si la forme a évolué.'],
    })
    expect(text).toContain('Analyse IA (déjà générée) : "Sortie solide, bien dosée."')
    expect(text).toContain('Respect des intervalles prévus : 4/6 étapes dans la cible')
    expect(text).toContain('Score de respect du plan : 82/100')
    expect(text).toContain('Points relevés automatiquement : FTP inchangée depuis au moins 8 semaines — envisager un retest si la forme a évolué.')
  })
})
