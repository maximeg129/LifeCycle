import { describe, it, expect } from 'vitest'
import {
  trimChatHistoryForPrompt, isSendableChatMessage, isDuplicateFact, normalizeFactForDedup,
  buildRecentActivitiesDigest, formatRecentActivitiesDigest,
  type ChatMessageLike, type RecentActivityDigestLike,
} from './coach-chat-types'

function msg(i: number): ChatMessageLike {
  return { role: i % 2 === 0 ? 'user' : 'assistant', content: `message ${i}` }
}

describe('trimChatHistoryForPrompt', () => {
  it('returns the history unchanged when within the limit', () => {
    const history = [msg(1), msg(2), msg(3)]
    expect(trimChatHistoryForPrompt(history, 20)).toEqual(history)
  })

  it('keeps only the trailing N messages when over the limit', () => {
    const history = Array.from({ length: 25 }, (_, i) => msg(i))
    const trimmed = trimChatHistoryForPrompt(history, 20)
    expect(trimmed).toHaveLength(20)
    expect(trimmed[0]).toEqual(msg(5))
    expect(trimmed[19]).toEqual(msg(24))
  })

  it('preserves oldest-first order', () => {
    const history = Array.from({ length: 22 }, (_, i) => msg(i))
    const trimmed = trimChatHistoryForPrompt(history, 20)
    const indices = trimmed.map((m) => Number(m.content.replace('message ', '')))
    expect(indices).toEqual([...indices].sort((a, b) => a - b))
  })

  it('uses the default limit when none is given', () => {
    const history = Array.from({ length: 30 }, (_, i) => msg(i))
    expect(trimChatHistoryForPrompt(history)).toHaveLength(20)
  })

  it('handles an empty history', () => {
    expect(trimChatHistoryForPrompt([])).toEqual([])
  })
})

describe('isSendableChatMessage', () => {
  it('accepts non-empty text', () => {
    expect(isSendableChatMessage('Salut Stella')).toBe(true)
  })

  it('rejects an empty string', () => {
    expect(isSendableChatMessage('')).toBe(false)
  })

  it('rejects whitespace-only text', () => {
    expect(isSendableChatMessage('   \n\t')).toBe(false)
  })
})

describe('normalizeFactForDedup', () => {
  it('lowercases, strips accents, and collapses whitespace', () => {
    expect(normalizeFactForDedup("  L'athlète  dort   en moyenne 7 Heures.")).toBe("l'athlete dort en moyenne 7 heures")
  })

  it('strips trailing punctuation only', () => {
    expect(normalizeFactForDedup('Dort 7h par nuit!!!')).toBe('dort 7h par nuit')
  })
})

describe('isDuplicateFact', () => {
  it('detects a near-duplicate differing only in case/accents/whitespace/punctuation', () => {
    const existing = ["L'athlète dort en moyenne 7 heures par nuit."]
    expect(isDuplicateFact('dort en moyenne 7 HEURES par nuit', existing)).toBe(false) // missing "l'athlète" — genuinely different wording
    expect(isDuplicateFact("l'athlete   dort en moyenne 7 heures par nuit", existing)).toBe(true)
  })

  it('returns false for a genuinely new fact', () => {
    expect(isDuplicateFact('Préfère les sorties le matin', ["L'athlète dort 7h par nuit"])).toBe(false)
  })

  it('returns false against an empty list', () => {
    expect(isDuplicateFact('Un fait quelconque', [])).toBe(false)
  })
})

function activity(overrides: Partial<RecentActivityDigestLike> & { start_date_local: string }): RecentActivityDigestLike {
  return { name: 'Sortie', type: 'Ride', moving_time: 3600, ...overrides }
}

describe('buildRecentActivitiesDigest', () => {
  const today = '2026-12-11'

  it('excludes an activity older than the window', () => {
    const activities = [
      activity({ start_date_local: '2026-11-20T08:00:00' }), // well before the 14-day window
      activity({ start_date_local: '2026-12-10T08:00:00' }),
    ]
    const entries = buildRecentActivitiesDigest(activities, 200, today)
    expect(entries).toHaveLength(1)
    expect(entries[0].date).toBe('2026-12-10')
  })

  it('excludes reimported strength activities (WeightTraining)', () => {
    const activities = [
      activity({ start_date_local: '2026-12-10T08:00:00', type: 'WeightTraining' }),
      activity({ start_date_local: '2026-12-09T08:00:00', type: 'Ride' }),
    ]
    const entries = buildRecentActivitiesDigest(activities, 200, today)
    expect(entries).toHaveLength(1)
    expect(entries[0].sportType).toBe('Ride')
  })

  it('sorts most-recent-first and caps at maxEntries', () => {
    const activities = Array.from({ length: 5 }, (_, i) =>
      activity({ start_date_local: `2026-12-0${i + 1}T08:00:00` })
    )
    const entries = buildRecentActivitiesDigest(activities, 200, today, { maxEntries: 3 })
    expect(entries.map((e) => e.date)).toEqual(['2026-12-05', '2026-12-04', '2026-12-03'])
  })

  it('classifies the zone from icu_intensity, never treating it as a 0-1 fraction', () => {
    const activities = [activity({ start_date_local: '2026-12-10T08:00:00', icu_intensity: 65 })]
    const entries = buildRecentActivitiesDigest(activities, 200, today)
    expect(entries[0].zoneLabel).toBe('Z2 (Endurance)')
  })

  it('returns null zoneLabel when neither icu_intensity nor FTP+watts are available', () => {
    const activities = [activity({ start_date_local: '2026-12-10T08:00:00' })]
    const entries = buildRecentActivitiesDigest(activities, null, today)
    expect(entries[0].zoneLabel).toBeNull()
  })

  it('reads RPE from icu_rpe and converts the Intervals.icu Feel scale (1=best) to the local 3-level scale', () => {
    const activities = [
      activity({ start_date_local: '2026-12-10T08:00:00', icu_rpe: 7, feel: 1 }),
      activity({ start_date_local: '2026-12-09T08:00:00', feel: 5 }),
    ]
    const entries = buildRecentActivitiesDigest(activities, 200, today)
    expect(entries[0]).toMatchObject({ rpe: 7, feelingLabel: 'bien' })
    expect(entries[1]).toMatchObject({ rpe: null, feelingLabel: 'mauvais' })
  })

  it('falls back to the activity type when the name is blank', () => {
    const activities = [activity({ start_date_local: '2026-12-10T08:00:00', name: '  ', type: 'VirtualRide' })]
    const entries = buildRecentActivitiesDigest(activities, 200, today)
    expect(entries[0].title).toBe('VirtualRide')
  })
})

describe('formatRecentActivitiesDigest', () => {
  it('reports an honest empty state', () => {
    expect(formatRecentActivitiesDigest([])).toBe('Aucune activité vélo récente enregistrée.')
  })

  it('renders one compact line per entry, omitting unknown fields', () => {
    const text = formatRecentActivitiesDigest([
      { date: '2026-12-10', title: 'Sortie seuil', sportType: 'Ride', durationMinutes: 90, zoneLabel: 'Z4 (Seuil)', rpe: 7, feelingLabel: 'bien' },
      { date: '2026-12-09', title: 'Récup', sportType: 'Ride', durationMinutes: null, zoneLabel: null, rpe: null, feelingLabel: null },
    ])
    expect(text).toBe(
      '- 2026-12-10 · Sortie seuil · Ride · 90 min · Z4 (Seuil) · RPE 7/10 · Ressenti Bien\n' +
      '- 2026-12-09 · Récup · Ride'
    )
  })
})
