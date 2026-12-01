import { describe, it, expect } from 'vitest'
import {
  resolvedGoalKind,
  isQualityGoal,
  goalAnchorDate,
  upcomingGoals,
  sortGoalsForDisplay,
  countActiveInjuries,
  hasLifestyleContent,
  type CoachGoal,
} from './coach-memory-types'

function goal(overrides: Partial<CoachGoal> = {}): CoachGoal {
  return {
    userId: 'u1',
    eventName: 'Test',
    targetOutcome: '',
    priority: 1,
    createdAt: null as unknown as CoachGoal['createdAt'],
    ...overrides,
  }
}

describe('resolvedGoalKind', () => {
  it('defaults an absent kind to race — any goal created before this field existed', () => {
    expect(resolvedGoalKind({ kind: undefined })).toBe('race')
  })

  it('returns the explicit kind otherwise', () => {
    expect(resolvedGoalKind({ kind: 'camp' })).toBe('camp')
    expect(resolvedGoalKind({ kind: 'quality' })).toBe('quality')
  })
})

describe('isQualityGoal', () => {
  it('is true only for the quality kind', () => {
    expect(isQualityGoal({ kind: 'quality' })).toBe(true)
    expect(isQualityGoal({ kind: 'race' })).toBe(false)
    expect(isQualityGoal({ kind: 'camp' })).toBe(false)
    expect(isQualityGoal({ kind: undefined })).toBe(false)
  })
})

describe('goalAnchorDate', () => {
  it('is the eventDate for a race/cyclosportive', () => {
    expect(goalAnchorDate({ kind: 'race', eventDate: '2026-06-01' })).toBe('2026-06-01')
    expect(goalAnchorDate({ kind: 'cyclosportive', eventDate: '2026-06-01' })).toBe('2026-06-01')
  })

  it('is the eventDate (start date) for a camp', () => {
    expect(goalAnchorDate({ kind: 'camp', eventDate: '2026-03-10' })).toBe('2026-03-10')
  })

  it('is null for a quality goal, even if eventDate is somehow set', () => {
    expect(goalAnchorDate({ kind: 'quality', eventDate: '2026-06-01' })).toBeNull()
  })

  it('is null when a dated kind has no eventDate — never a guessed date', () => {
    expect(goalAnchorDate({ kind: 'race', eventDate: undefined })).toBeNull()
  })

  it('defaults an absent kind to race', () => {
    expect(goalAnchorDate({ kind: undefined, eventDate: '2026-06-01' })).toBe('2026-06-01')
  })
})

describe('upcomingGoals', () => {
  const today = '2026-06-01'

  it('keeps only dated goals on or after today, soonest first', () => {
    const goals = [
      goal({ eventName: 'B', kind: 'race', eventDate: '2026-07-01' }),
      goal({ eventName: 'A', kind: 'cyclosportive', eventDate: '2026-06-15' }),
      goal({ eventName: 'Past', kind: 'race', eventDate: '2026-01-01' }),
    ]
    expect(upcomingGoals(goals, today).map((g) => g.eventName)).toEqual(['A', 'B'])
  })

  it('never includes a quality goal — it has no date to be "upcoming" against', () => {
    const goals = [goal({ eventName: 'Quality', kind: 'quality' })]
    expect(upcomingGoals(goals, today)).toEqual([])
  })

  it('is empty for an empty list', () => {
    expect(upcomingGoals([], today)).toEqual([])
  })
})

describe('sortGoalsForDisplay', () => {
  it('sorts dated goals soonest-first, quality goals last', () => {
    const goals = [
      goal({ eventName: 'Quality', kind: 'quality' }),
      goal({ eventName: 'Late', kind: 'race', eventDate: '2026-09-01' }),
      goal({ eventName: 'Early', kind: 'camp', eventDate: '2026-03-01' }),
    ]
    expect(sortGoalsForDisplay(goals).map((g) => g.eventName)).toEqual(['Early', 'Late', 'Quality'])
  })

  it('keeps multiple quality goals in their original relative order', () => {
    const goals = [goal({ eventName: 'Q1', kind: 'quality' }), goal({ eventName: 'Q2', kind: 'quality' })]
    expect(sortGoalsForDisplay(goals).map((g) => g.eventName)).toEqual(['Q1', 'Q2'])
  })

  it('does not mutate the input array', () => {
    const goals = [goal({ eventName: 'A', kind: 'race', eventDate: '2026-09-01' })]
    const sorted = sortGoalsForDisplay(goals)
    expect(sorted).not.toBe(goals)
  })
})

describe('countActiveInjuries', () => {
  it('counts only active injuries', () => {
    expect(countActiveInjuries([{ status: 'active' }, { status: 'resolved' }, { status: 'active' }])).toBe(2)
  })
})

describe('hasLifestyleContent', () => {
  it('is false for null/undefined/empty', () => {
    expect(hasLifestyleContent(undefined)).toBe(false)
    expect(hasLifestyleContent(null)).toBe(false)
    expect(hasLifestyleContent({})).toBe(false)
  })

  it('is true when any field is set', () => {
    expect(hasLifestyleContent({ stress: 'élevé' })).toBe(true)
  })
})
