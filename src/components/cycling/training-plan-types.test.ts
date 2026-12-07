import { describe, it, expect } from 'vitest'
import {
  clampWeeklyMinutes,
  weeksUntilEvent,
  clampPlanWeeks,
  defaultPlanName,
  defaultWeekRationale,
  buildPlanWeekSkeleton,
  mergePlanWeeks,
  currentPlanWeek,
  findWeekStrengthSession,
  planSessionExternalId,
  weekNeedsRecalibration,
  computeActualWeeklyMinutes,
  diffPlanWeeks,
  applyRecalibration,
  distributeWeekdayOffsets,
  assignSessionDates,
  clampDateToWeek,
  nextAvailableWeekDate,
  matchSessionCompletion,
  planAutoRescheduleMoves,
  assignSessionDatesByAvailability,
  computePlanProgress,
  computeWeeklyAdherence,
  rollingWindowDates,
  weekdayAvailabilityForDate,
  recalibrateRollingWindow,
  sessionsForNext7Days,
  groupRollingDaysByWeek,
  pastPlanSessions,
  stripWeekdayMentions,
  stripDateTokensFromPlanText,
  flagFtpTestWeek,
  buildPhaseSegments,
  phaseSegmentLabel,
  weekAdherencePercent,
  summarizeWeekStripLoad,
  buildGoalSnapshots,
  checkGoalTapering,
  describeGoalProximity,
  nearestGoalProximityForWeek,
  goalsWithinWindow,
  buildRollingAdjustmentContext,
  applyRollingWindowAdjustments,
  goalDaysWithinWeek,
  goalDayOccurrences,
  buildGoalDayFallbackSession,
  enforceGoalWeekPhase,
  type PlanWeekContent,
  type PlanWeek,
  type PlanWeekAdjustment,
  type PlanWeekSessionWithValidation,
  type PlanWeekSkeleton,
  type SessionCompletion,
  type SessionCompletionStatus,
  type WeekdayAvailabilityMinutes,
  type RollingWeekInput,
  type WeeklyAdherence,
  type RollingDay,
  type PlanGoalForDayAnchor,
} from './training-plan-types'
import type { CoachGoal } from './coach-memory-types'
import type { RollingWindowAdjustmentEntry } from '@/ai/flows/rolling-window-adjustment-flow'

describe('clampWeeklyMinutes', () => {
  it('passes through a value already in range', () => {
    expect(clampWeeklyMinutes(600)).toBe(600)
  })

  it('floors to the minimum for a too-small value', () => {
    expect(clampWeeklyMinutes(10)).toBe(60)
  })

  it('caps at the maximum for a very large value', () => {
    expect(clampWeeklyMinutes(5000)).toBe(1500)
  })

  it('falls back to the minimum for NaN', () => {
    expect(clampWeeklyMinutes(NaN)).toBe(60)
  })
})

describe('weeksUntilEvent', () => {
  it('computes whole weeks for an exact multiple of 7 days', () => {
    expect(weeksUntilEvent('2026-08-28', '2026-10-23')).toBe(8)
  })

  it('floors a partial week', () => {
    expect(weeksUntilEvent('2026-08-28', '2026-10-27')).toBe(8)
  })

  it('returns 0 for an event this week', () => {
    expect(weeksUntilEvent('2026-08-28', '2026-08-30')).toBe(0)
  })

  it('returns a negative number for a past event', () => {
    expect(weeksUntilEvent('2026-08-28', '2026-08-01')).toBeLessThan(0)
  })
})

describe('clampPlanWeeks', () => {
  it('passes through a value already in range', () => {
    expect(clampPlanWeeks(12)).toBe(12)
  })

  it('floors to the minimum for a too-small or negative value', () => {
    expect(clampPlanWeeks(1)).toBe(2)
    expect(clampPlanWeeks(-3)).toBe(2)
  })

  it('caps at the maximum for a very large value', () => {
    expect(clampPlanWeeks(52)).toBe(24)
  })
})

describe('defaultPlanName', () => {
  it('derives a name from the primary goal, never inventing new data', () => {
    expect(defaultPlanName('Marmotte Granfondo')).toBe('Préparation Marmotte Granfondo')
  })
})

describe('defaultWeekRationale', () => {
  it('cites the real phase and rounded hours, never a guessed reason', () => {
    expect(defaultWeekRationale('build', 480)).toBe('Semaine développement — volume visé : 8h.')
  })

  it('rounds to one decimal rather than truncating', () => {
    expect(defaultWeekRationale('base', 320)).toBe('Semaine base — volume visé : 5.3h.')
  })
})

describe('buildPlanWeekSkeleton', () => {
  it('aligns the first week to the Monday containing the start date', () => {
    // 2026-08-28 is a Friday
    const weeks = buildPlanWeekSkeleton('2026-08-28', 3)
    expect(weeks[0]).toEqual({ weekNumber: 1, startDate: '2026-08-24', endDate: '2026-08-30' })
  })

  it('produces contiguous, non-overlapping 7-day weeks', () => {
    const weeks = buildPlanWeekSkeleton('2026-08-28', 3)
    expect(weeks).toEqual([
      { weekNumber: 1, startDate: '2026-08-24', endDate: '2026-08-30' },
      { weekNumber: 2, startDate: '2026-08-31', endDate: '2026-09-06' },
      { weekNumber: 3, startDate: '2026-09-07', endDate: '2026-09-13' },
    ])
  })

  it('returns an empty array for zero weeks', () => {
    expect(buildPlanWeekSkeleton('2026-08-28', 0)).toEqual([])
  })
})

describe('mergePlanWeeks', () => {
  const skeleton = buildPlanWeekSkeleton('2026-08-28', 2)
  const content: PlanWeekContent[] = [
    { phase: 'base', focus: 'Endurance', targetWeeklyMinutes: 300 },
    { phase: 'build', focus: 'Seuil', targetWeeklyMinutes: 360, notes: 'Semaine de charge' },
  ]

  it('zips content onto the skeleton by index', () => {
    const weeks = mergePlanWeeks(skeleton, content)
    expect(weeks[0]).toMatchObject({ weekNumber: 1, phase: 'base', focus: 'Endurance', targetWeeklyMinutes: 300 })
    expect(weeks[1]).toMatchObject({ weekNumber: 2, phase: 'build', notes: 'Semaine de charge' })
  })

  it('falls back to safe defaults for a missing week rather than crashing', () => {
    const weeks = mergePlanWeeks(skeleton, [content[0]])
    expect(weeks[1]).toMatchObject({ weekNumber: 2, phase: 'base', focus: '', targetWeeklyMinutes: 0 })
  })

  it('ignores extra content beyond the skeleton length', () => {
    const weeks = mergePlanWeeks(skeleton, [...content, { phase: 'peak', focus: 'extra', targetWeeklyMinutes: 999 }])
    expect(weeks).toHaveLength(2)
  })

  it('omits the notes key entirely rather than setting it to undefined — Firestore setDoc/updateDoc throws on an explicit undefined field value anywhere in the payload, including nested in an array element', () => {
    const weeks = mergePlanWeeks(skeleton, [content[0]]) // week without notes
    expect('notes' in weeks[0]).toBe(false)
    expect(JSON.stringify(weeks[0])).not.toContain('notes')
  })

  it('carries targetStrengthMinutes through when the AI content includes it (musculation requested)', () => {
    const withStrength: PlanWeekContent[] = [{ phase: 'base', focus: 'Endurance', targetWeeklyMinutes: 300, targetStrengthMinutes: 60 }]
    const weeks = mergePlanWeeks(skeleton, withStrength)
    expect(weeks[0].targetStrengthMinutes).toBe(60)
  })

  it('omits targetStrengthMinutes entirely (not 0/undefined) when musculation was not requested — same Firestore-undefined trap as notes', () => {
    const weeks = mergePlanWeeks(skeleton, [content[0]]) // no targetStrengthMinutes
    expect('targetStrengthMinutes' in weeks[0]).toBe(false)
    expect(JSON.stringify(weeks[0])).not.toContain('targetStrengthMinutes')
  })
})

describe('currentPlanWeek', () => {
  const weeks = mergePlanWeeks(buildPlanWeekSkeleton('2026-08-28', 3), [
    { phase: 'base', focus: 'A', targetWeeklyMinutes: 300 },
    { phase: 'build', focus: 'B', targetWeeklyMinutes: 360 },
    { phase: 'taper', focus: 'C', targetWeeklyMinutes: 180 },
  ])

  it('finds the week containing a given date', () => {
    expect(currentPlanWeek(weeks, '2026-09-01')?.weekNumber).toBe(2)
  })

  it('matches on the exact boundary dates', () => {
    expect(currentPlanWeek(weeks, '2026-08-24')?.weekNumber).toBe(1)
    expect(currentPlanWeek(weeks, '2026-09-13')?.weekNumber).toBe(3)
  })

  it('returns null before the plan starts', () => {
    expect(currentPlanWeek(weeks, '2026-08-01')).toBeNull()
  })

  it('returns null after the plan ends', () => {
    expect(currentPlanWeek(weeks, '2026-12-01')).toBeNull()
  })

  it('returns null for an empty plan', () => {
    expect(currentPlanWeek([], '2026-09-01')).toBeNull()
  })
})

describe('planSessionExternalId', () => {
  it('is deterministic for the same plan/week/session', () => {
    expect(planSessionExternalId('plan1', 3, 0)).toBe(planSessionExternalId('plan1', 3, 0))
  })

  it('differs across plans, weeks and session indices', () => {
    const base = planSessionExternalId('plan1', 3, 0)
    expect(planSessionExternalId('plan2', 3, 0)).not.toBe(base)
    expect(planSessionExternalId('plan1', 4, 0)).not.toBe(base)
    expect(planSessionExternalId('plan1', 3, 1)).not.toBe(base)
  })
})

// 4 semaines, lundi 2026-08-24 : S1 [24-30 août], S2 [31 août-6 sept],
// S3 [7-13 sept], S4 [14-20 sept].
const fourWeeks: PlanWeek[] = mergePlanWeeks(buildPlanWeekSkeleton('2026-08-24', 4), [
  { phase: 'base', focus: 'S1', targetWeeklyMinutes: 300 },
  { phase: 'base', focus: 'S2', targetWeeklyMinutes: 330 },
  { phase: 'build', focus: 'S3', targetWeeklyMinutes: 360 },
  { phase: 'taper', focus: 'S4', targetWeeklyMinutes: 180 },
])

describe('weekNeedsRecalibration', () => {
  it('flags the most recently completed week when nothing has been recalibrated yet', () => {
    // Week 1 ended 08-30, today 09-01 → week 1 completed, weeks 2-4 still ahead.
    expect(weekNeedsRecalibration(fourWeeks, undefined, '2026-09-01')).toBe(1)
  })

  it('returns null once already recalibrated through the only completed week', () => {
    expect(weekNeedsRecalibration(fourWeeks, 1, '2026-09-01')).toBeNull()
  })

  it('picks up the latest completed week when several have finished since the last recalibration', () => {
    // Weeks 1 and 2 both ended before 09-08.
    expect(weekNeedsRecalibration(fourWeeks, undefined, '2026-09-08')).toBe(2)
  })

  it('returns null when no week has completed yet', () => {
    expect(weekNeedsRecalibration(fourWeeks, undefined, '2026-08-25')).toBeNull()
  })

  it('returns null when every week is already completed — nothing left to adjust', () => {
    expect(weekNeedsRecalibration(fourWeeks, undefined, '2026-12-01')).toBeNull()
  })

  it('returns null for an empty plan', () => {
    expect(weekNeedsRecalibration([], undefined, '2026-09-01')).toBeNull()
  })
})

describe('computeActualWeeklyMinutes', () => {
  const week = fourWeeks[0] // 2026-08-24 to 2026-08-30

  it('sums only activities within the week window', () => {
    const activities = [
      { startDate: '2026-08-25', durationMinutes: 60 },
      { startDate: '2026-08-30', durationMinutes: 90 }, // last day, inclusive
      { startDate: '2026-08-31', durationMinutes: 120 }, // next week, excluded
      { startDate: '2026-08-23', durationMinutes: 45 }, // previous week, excluded
    ]
    expect(computeActualWeeklyMinutes(activities, week)).toBe(150)
  })

  it('returns 0 for no matching activities', () => {
    expect(computeActualWeeklyMinutes([{ startDate: '2026-01-01', durationMinutes: 60 }], week)).toBe(0)
  })

  it('returns 0 for an empty activity list', () => {
    expect(computeActualWeeklyMinutes([], week)).toBe(0)
  })
})

describe('diffPlanWeeks', () => {
  it('reports only the weeks whose content actually changed', () => {
    const adjustments: PlanWeekAdjustment[] = [
      { weekNumber: 2, phase: 'base', focus: 'S2', targetWeeklyMinutes: 330 }, // unchanged
      { weekNumber: 3, phase: 'base', focus: 'S3 allégée', targetWeeklyMinutes: 300 }, // changed
    ]
    const changes = diffPlanWeeks(fourWeeks, adjustments)
    expect(changes).toHaveLength(1)
    expect(changes[0].weekNumber).toBe(3)
    expect(changes[0].before).toEqual({ phase: 'build', focus: 'S3', targetWeeklyMinutes: 360 })
    expect(changes[0].after).toEqual({ phase: 'base', focus: 'S3 allégée', targetWeeklyMinutes: 300 })
  })

  it('ignores an adjustment for a week that does not exist in `before`', () => {
    const adjustments: PlanWeekAdjustment[] = [{ weekNumber: 99, phase: 'base', focus: 'x', targetWeeklyMinutes: 100 }]
    expect(diffPlanWeeks(fourWeeks, adjustments)).toEqual([])
  })

  it('returns an empty array when nothing changed', () => {
    const adjustments: PlanWeekAdjustment[] = fourWeeks.map((w) => ({
      weekNumber: w.weekNumber,
      phase: w.phase,
      focus: w.focus,
      targetWeeklyMinutes: w.targetWeeklyMinutes,
    }))
    expect(diffPlanWeeks(fourWeeks, adjustments)).toEqual([])
  })

  it('flags a week whose only change is targetStrengthMinutes', () => {
    const withStrength: PlanWeek[] = fourWeeks.map((w, i) => (i === 2 ? { ...w, targetStrengthMinutes: 60 } : w))
    const adjustments: PlanWeekAdjustment[] = [{ weekNumber: 3, phase: 'build', focus: 'S3', targetWeeklyMinutes: 360, targetStrengthMinutes: 30 }]
    const changes = diffPlanWeeks(withStrength, adjustments)
    expect(changes).toHaveLength(1)
    expect(changes[0].before.targetStrengthMinutes).toBe(60)
    expect(changes[0].after.targetStrengthMinutes).toBe(30)
  })
})

describe('applyRecalibration', () => {
  it('updates only the adjusted weeks, leaving the rest untouched', () => {
    const adjustments: PlanWeekAdjustment[] = [{ weekNumber: 3, phase: 'base', focus: 'S3 allégée', targetWeeklyMinutes: 300 }]
    const result = applyRecalibration(fourWeeks, adjustments)
    expect(result[2].focus).toBe('S3 allégée')
    expect(result[2].targetWeeklyMinutes).toBe(300)
    expect(result[2].phase).toBe('base')
    // Untouched weeks keep their original content and identity of values.
    expect(result[0]).toEqual(fourWeeks[0])
    expect(result[3]).toEqual(fourWeeks[3])
  })

  it('never touches the week skeleton (dates/weekNumber)', () => {
    const adjustments: PlanWeekAdjustment[] = [{ weekNumber: 3, phase: 'base', focus: 'S3 allégée', targetWeeklyMinutes: 300 }]
    const result = applyRecalibration(fourWeeks, adjustments)
    expect(result[2].startDate).toBe(fourWeeks[2].startDate)
    expect(result[2].endDate).toBe(fourWeeks[2].endDate)
    expect(result[2].weekNumber).toBe(fourWeeks[2].weekNumber)
  })

  it('clears cached sampleSessions on a week whose content changed', () => {
    const withSessions: PlanWeek[] = fourWeeks.map((w, i) => (i === 2 ? { ...w, sampleSessions: [] } : w))
    const adjustments: PlanWeekAdjustment[] = [{ weekNumber: 3, phase: 'base', focus: 'S3 allégée', targetWeeklyMinutes: 300 }]
    const result = applyRecalibration(withSessions, adjustments)
    expect(result[2].sampleSessions).toBeUndefined()
  })

  it('keeps cached sampleSessions on a week whose content did not change', () => {
    const withSessions: PlanWeek[] = fourWeeks.map((w, i) => (i === 2 ? { ...w, sampleSessions: [] } : w))
    const adjustments: PlanWeekAdjustment[] = [{ weekNumber: 3, phase: 'build', focus: 'S3', targetWeeklyMinutes: 360 }]
    const result = applyRecalibration(withSessions, adjustments)
    expect(result[2].sampleSessions).toEqual([])
  })

  it('applies an optional note, and drops a previous note when none is given', () => {
    const withNote: PlanWeek[] = fourWeeks.map((w, i) => (i === 2 ? { ...w, notes: 'ancienne note' } : w))
    const adjustments: PlanWeekAdjustment[] = [{ weekNumber: 3, phase: 'base', focus: 'S3 allégée', targetWeeklyMinutes: 300, notes: 'nouvelle note' }]
    const result = applyRecalibration(withNote, adjustments)
    expect(result[2].notes).toBe('nouvelle note')

    const adjustmentsNoNote: PlanWeekAdjustment[] = [{ weekNumber: 3, phase: 'base', focus: 'S3 allégée', targetWeeklyMinutes: 300 }]
    const result2 = applyRecalibration(withNote, adjustmentsNoNote)
    expect(result2[2].notes).toBeUndefined()
  })

  it('leaves a week with no matching adjustment completely unchanged', () => {
    const result = applyRecalibration(fourWeeks, [])
    expect(result).toEqual(fourWeeks)
  })

  it('applies an adjusted targetStrengthMinutes, and drops a previous one when none is given', () => {
    const withStrength: PlanWeek[] = fourWeeks.map((w, i) => (i === 2 ? { ...w, targetStrengthMinutes: 60 } : w))
    const adjustments: PlanWeekAdjustment[] = [{ weekNumber: 3, phase: 'build', focus: 'S3', targetWeeklyMinutes: 360, targetStrengthMinutes: 30 }]
    const result = applyRecalibration(withStrength, adjustments)
    expect(result[2].targetStrengthMinutes).toBe(30)

    const adjustmentsNoStrength: PlanWeekAdjustment[] = [{ weekNumber: 3, phase: 'build', focus: 'S3 sans muscu', targetWeeklyMinutes: 360 }]
    const result2 = applyRecalibration(withStrength, adjustmentsNoStrength)
    expect(result2[2].targetStrengthMinutes).toBeUndefined()
  })
})

/** Séance minimale suffisante pour ces tests — seul le titre sert à distinguer les séances entre elles, les autres champs requis par le schéma AI sont juste renseignés pour satisfaire le type. */
function minimalSession(title: string): PlanWeekSessionWithValidation {
  return {
    sessionKind: 'cycling',
    title,
    sportType: 'Ride',
    durationMinutes: 60,
    intensityLabel: 'Endurance',
    rationale: 'test',
  }
}

describe('distributeWeekdayOffsets', () => {
  it('returns an empty array for zero sessions', () => {
    expect(distributeWeekdayOffsets(0)).toEqual([])
  })

  it('places a single session mid-week', () => {
    expect(distributeWeekdayOffsets(1)).toEqual([3])
  })

  it('spreads two sessions with rest days on both sides and in between', () => {
    expect(distributeWeekdayOffsets(2)).toEqual([1, 5])
  })

  it('spreads three sessions across the week, never on consecutive days', () => {
    const offsets = distributeWeekdayOffsets(3)
    expect(offsets).toEqual([1, 3, 5])
  })

  it('never returns an offset past Sunday (6), however many sessions are given', () => {
    const offsets = distributeWeekdayOffsets(8)
    expect(offsets.every((o) => o >= 0 && o <= 6)).toBe(true)
    expect(offsets).toHaveLength(8)
  })

  it('returns offsets in non-decreasing order (chronological within the week)', () => {
    const offsets = distributeWeekdayOffsets(5)
    for (let i = 1; i < offsets.length; i++) expect(offsets[i]).toBeGreaterThanOrEqual(offsets[i - 1])
  })
})

describe('assignSessionDates', () => {
  const week: PlanWeekSkeleton = { weekNumber: 1, startDate: '2026-09-07', endDate: '2026-09-13' } // a real Monday

  it('assigns a date within the week to each session', () => {
    const sessions = [minimalSession('A'), minimalSession('B'), minimalSession('C')]
    const dated = assignSessionDates(week, sessions)
    expect(dated.map((s) => s.date)).toEqual(['2026-09-08', '2026-09-10', '2026-09-12']) // Tue/Thu/Sat
  })

  it('preserves every other field of the session untouched', () => {
    const dated = assignSessionDates(week, [minimalSession('Séance seuil')])
    expect(dated[0].title).toBe('Séance seuil')
    expect(dated[0].sportType).toBe('Ride')
  })

  it('returns an empty array for an empty session list', () => {
    expect(assignSessionDates(week, [])).toEqual([])
  })

  it('never places a session on a reserved date (goal day)', () => {
    // Sans réservation, un seul jour (distributeWeekdayOffsets(1)) tombe
    // Jeudi (09-10) — voir le test de repli ci-dessous pour la preuve.
    const reserved = new Set(['2026-09-10'])
    const dated = assignSessionDates(week, [minimalSession('A')], reserved)
    expect(dated[0].date).not.toBe('2026-09-10')
  })

  it('falls back to the normal round-robin when every day is reserved', () => {
    const allDays = new Set(['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13'])
    const dated = assignSessionDates(week, [minimalSession('A')], allDays)
    expect(dated[0].date).toBe('2026-09-10') // jamais une erreur — repli sur distributeWeekdayOffsets(1)
  })
})

describe('clampDateToWeek', () => {
  const week: PlanWeekSkeleton = { weekNumber: 2, startDate: '2026-09-14', endDate: '2026-09-20' }

  it('passes through a date already inside the week', () => {
    expect(clampDateToWeek('2026-09-17', week)).toBe('2026-09-17')
  })

  it('clamps a date before the week to the week start', () => {
    expect(clampDateToWeek('2026-09-01', week)).toBe('2026-09-14')
  })

  it('clamps a date after the week to the week end', () => {
    expect(clampDateToWeek('2026-10-01', week)).toBe('2026-09-20')
  })

  it('accepts the exact boundary dates unchanged', () => {
    expect(clampDateToWeek(week.startDate, week)).toBe(week.startDate)
    expect(clampDateToWeek(week.endDate, week)).toBe(week.endDate)
  })
})

describe('nextAvailableWeekDate', () => {
  const week: PlanWeekSkeleton = { weekNumber: 2, startDate: '2026-09-14', endDate: '2026-09-20' }
  const sessions = [
    { sessionKind: 'cycling', date: '2026-09-14' },
    { sessionKind: 'cycling', date: '2026-09-16' },
    { sessionKind: 'strength', date: '2026-09-17' },
  ] as unknown as PlanWeekSessionWithValidation[]

  it('returns the from-date itself when it is free', () => {
    expect(nextAvailableWeekDate(week, sessions, 1, '2026-09-15')).toBe('2026-09-15')
  })

  it('skips days already taken by another session', () => {
    // 09-16 (this session, excluded) is free from itself; but starting from
    // 09-14 (taken), the next free day is 09-15
    expect(nextAvailableWeekDate(week, sessions, 1, '2026-09-14')).toBe('2026-09-15')
  })

  it('excludes the session being moved from the "taken" set', () => {
    // session index 1 owns 09-16 — searching from there should return 09-16 itself, not skip past it
    expect(nextAvailableWeekDate(week, sessions, 1, '2026-09-16')).toBe('2026-09-16')
  })

  it('clamps a from-date before the week to the week start', () => {
    expect(nextAvailableWeekDate(week, sessions, 1, '2026-09-01')).toBe('2026-09-15')
  })

  it('returns null when the from-date is already past the week end', () => {
    expect(nextAvailableWeekDate(week, sessions, 1, '2026-09-21')).toBeNull()
  })

  it('returns null when every remaining day in the week is already taken', () => {
    const fullWeek = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20']
      .map((date) => ({ sessionKind: 'cycling', date }) as unknown as PlanWeekSessionWithValidation)
    expect(nextAvailableWeekDate(week, fullWeek, -1, '2026-09-14')).toBeNull()
  })

  it('ignores sessions with no assigned date', () => {
    const withUndated = [...sessions, { sessionKind: 'cycling' } as unknown as PlanWeekSessionWithValidation]
    expect(nextAvailableWeekDate(week, withUndated, 1, '2026-09-14')).toBe('2026-09-15')
  })
})

describe('planAutoRescheduleMoves', () => {
  const week: PlanWeekSkeleton = { weekNumber: 2, startDate: '2026-09-14', endDate: '2026-09-20' }
  const todayIso = '2026-09-17' // Thursday

  it('moves a missed session to the next free day from tomorrow', () => {
    const sessions = [
      { title: 'Sortie tempo', sessionKind: 'cycling', date: '2026-09-15' }, // Tue, missed
      { title: 'Muscu', sessionKind: 'strength', date: '2026-09-19' },
    ] as unknown as PlanWeekSessionWithValidation[]
    const statuses: SessionCompletionStatus[] = ['missed', 'upcoming']
    const moves = planAutoRescheduleMoves(week, sessions, statuses, todayIso)
    expect(moves).toEqual([{ sessionIndex: 0, title: 'Sortie tempo', fromDate: '2026-09-15', toDate: '2026-09-18' }])
  })

  it('produces no move for a session that is not missed', () => {
    const sessions = [
      { title: 'Sortie tempo', sessionKind: 'cycling', date: '2026-09-19' },
    ] as unknown as PlanWeekSessionWithValidation[]
    const statuses: SessionCompletionStatus[] = ['upcoming']
    expect(planAutoRescheduleMoves(week, sessions, statuses, todayIso)).toEqual([])
  })

  it('never proposes a day already taken, and keeps a missed session in place if the week is full from tomorrow', () => {
    const sessions = [
      { title: 'Manquée', sessionKind: 'cycling', date: '2026-09-15' },
      { title: 'Vendredi', sessionKind: 'cycling', date: '2026-09-18' },
      { title: 'Samedi', sessionKind: 'cycling', date: '2026-09-19' },
      { title: 'Dimanche', sessionKind: 'cycling', date: '2026-09-20' },
    ] as unknown as PlanWeekSessionWithValidation[]
    const statuses: SessionCompletionStatus[] = ['missed', 'upcoming', 'upcoming', 'upcoming']
    expect(planAutoRescheduleMoves(week, sessions, statuses, todayIso)).toEqual([])
  })

  it('resolves two missed sessions the same week without colliding', () => {
    const sessions = [
      { title: 'Lundi manquée', sessionKind: 'cycling', date: '2026-09-14' },
      { title: 'Mardi manquée', sessionKind: 'cycling', date: '2026-09-15' },
    ] as unknown as PlanWeekSessionWithValidation[]
    const statuses: SessionCompletionStatus[] = ['missed', 'missed']
    const moves = planAutoRescheduleMoves(week, sessions, statuses, todayIso)
    expect(moves).toEqual([
      { sessionIndex: 0, title: 'Lundi manquée', fromDate: '2026-09-14', toDate: '2026-09-18' },
      { sessionIndex: 1, title: 'Mardi manquée', fromDate: '2026-09-15', toDate: '2026-09-19' },
    ])
  })

  it('leaves a missed session with no date untouched', () => {
    const sessions = [
      { title: 'Sans date', sessionKind: 'cycling' },
    ] as unknown as PlanWeekSessionWithValidation[]
    const statuses: SessionCompletionStatus[] = ['missed']
    expect(planAutoRescheduleMoves(week, sessions, statuses, todayIso)).toEqual([])
  })
})

describe('assignSessionDatesByAvailability', () => {
  const week: PlanWeekSkeleton = { weekNumber: 2, startDate: '2026-09-14', endDate: '2026-09-20' } // Lun 14 -> Dim 20

  const session = (title: string, durationMinutes: number) =>
    ({ title, durationMinutes } as unknown as PlanWeekSessionWithValidation)

  it('places the single session on the day with the most availability', () => {
    // Lun=30, Mar=90, Mer=0, Jeu=60, Ven=30, Sam=120, Dim=90
    const availability: WeekdayAvailabilityMinutes = [30, 90, 0, 60, 30, 120, 90]
    const result = assignSessionDatesByAvailability(week, [session('Sortie', 60)], availability)
    expect(result[0].date).toBe('2026-09-19') // Samedi, la plus grande capacité
  })

  it('places the largest session first, spreading across the highest-capacity days', () => {
    // Dimanche (100) unique 2e plus grande capacité — Mardi (90) écarté
    // volontairement de cette valeur pour ne pas créer d'égalité avec lui
    // (le départage par index de jour choisirait sinon Mardi, plus tôt
    // dans la semaine, avant Dimanche).
    const availability: WeekdayAvailabilityMinutes = [30, 90, 0, 60, 30, 120, 100]
    const sessions = [session('Longue sortie', 180), session('Séance courte', 45)]
    const result = assignSessionDatesByAvailability(week, sessions, availability)
    // La plus longue (180) va sur Samedi (120, la plus grande capacité) ;
    // la plus courte (45) va ensuite sur la 2e plus grande capacité restante
    // (Dimanche, 100, puisque Samedi est déjà entamé).
    expect(result[0].date).toBe('2026-09-19') // Samedi
    expect(result[1].date).toBe('2026-09-20') // Dimanche
  })

  it('degrades to a deterministic round-robin when no availability is set (all zero)', () => {
    const availability: WeekdayAvailabilityMinutes = [0, 0, 0, 0, 0, 0, 0]
    const sessions = [session('A', 60), session('B', 60), session('C', 60)]
    const result = assignSessionDatesByAvailability(week, sessions, availability)
    expect(result.map((s) => s.date)).toEqual(['2026-09-14', '2026-09-15', '2026-09-16']) // Lun, Mar, Mer
  })

  it('never refuses a placement even when every day is already saturated', () => {
    const availability: WeekdayAvailabilityMinutes = [30, 30, 30, 30, 30, 30, 30]
    const sessions = [session('A', 300), session('B', 300), session('C', 300), session('D', 300), session('E', 300), session('F', 300), session('G', 300), session('H', 300)]
    const result = assignSessionDatesByAvailability(week, sessions, availability)
    expect(result).toHaveLength(8)
    expect(result.every((s) => !!s.date)).toBe(true)
  })

  it('returns an empty array for no sessions', () => {
    const availability: WeekdayAvailabilityMinutes = [60, 60, 60, 60, 60, 60, 60]
    expect(assignSessionDatesByAvailability(week, [], availability)).toEqual([])
  })

  it('never places a session on a reserved date (goal day) even if it has the most availability', () => {
    const availability: WeekdayAvailabilityMinutes = [30, 90, 0, 60, 30, 120, 90]
    const reserved = new Set(['2026-09-19']) // Samedi — la plus grande capacité, voir premier test
    const result = assignSessionDatesByAvailability(week, [session('Sortie', 60)], availability, reserved)
    expect(result[0].date).not.toBe('2026-09-19')
    expect(result[0].date).toBe('2026-09-15') // Mardi (90) — la plus grande capacité restante une fois Samedi exclu
  })

  it('ignores the reservation entirely if every day of the week is reserved — never a crash, never a dropped session', () => {
    const availability: WeekdayAvailabilityMinutes = [30, 90, 0, 60, 30, 120, 90]
    const allDays = new Set(['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20'])
    const result = assignSessionDatesByAvailability(week, [session('Sortie', 60)], availability, allDays)
    expect(result[0].date).toBe('2026-09-19') // retombe sur le comportement normal (Samedi, la plus grande capacité)
  })
})

describe('matchSessionCompletion', () => {
  const today = '2026-09-10'

  it('returns unscheduled for a session with no assigned date (pre-dated-plan cache)', () => {
    expect(matchSessionCompletion({ sessionKind: 'cycling' }, 1, 0, today, [], [])).toEqual({ status: 'unscheduled' })
  })

  it('matches a cycling session to a real activity on the same date', () => {
    const activities = [{ id: 'act-1', startDate: '2026-09-08', durationMinutes: 95 }]
    const result = matchSessionCompletion({ sessionKind: 'cycling', date: '2026-09-08' }, 1, 0, today, activities, [])
    expect(result).toEqual({ status: 'done', actualDate: '2026-09-08', actualDurationMinutes: 95, activityId: 'act-1' })
  })

  it('marks a past cycling session with no matching activity as missed', () => {
    const result = matchSessionCompletion({ sessionKind: 'cycling', date: '2026-09-08' }, 1, 0, today, [], [])
    expect(result).toEqual({ status: 'missed' })
  })

  it('marks a future cycling session as upcoming, never missed', () => {
    const result = matchSessionCompletion({ sessionKind: 'cycling', date: '2026-09-12' }, 1, 0, today, [], [])
    expect(result).toEqual({ status: 'upcoming' })
  })

  it('treats a session dated today with no match yet as upcoming, not missed', () => {
    const result = matchSessionCompletion({ sessionKind: 'cycling', date: today }, 1, 0, today, [], [])
    expect(result.status).toBe('upcoming')
  })

  it('matches a strength session to its log via planWeekNumber+planSessionIndex, not date', () => {
    const logs = [{ date: '2026-09-09', planWeekNumber: 1, planSessionIndex: 2 }] // logged a day late — date alone would miss it
    const result = matchSessionCompletion({ sessionKind: 'strength', date: '2026-09-08' }, 1, 2, today, [], logs)
    expect(result).toEqual({ status: 'done', actualDate: '2026-09-09' })
  })

  it('does not cross-match a strength log from a different session index in the same week', () => {
    const logs = [{ date: '2026-09-08', planWeekNumber: 1, planSessionIndex: 0 }]
    const result = matchSessionCompletion({ sessionKind: 'strength', date: '2026-09-08' }, 1, 2, today, [], logs)
    expect(result.status).toBe('missed')
  })

  it('does not cross-match a strength log from the same session index in a different week', () => {
    const logs = [{ date: '2026-09-08', planWeekNumber: 2, planSessionIndex: 0 }]
    const result = matchSessionCompletion({ sessionKind: 'strength', date: '2026-09-08' }, 1, 0, today, [], logs)
    expect(result.status).toBe('missed')
  })

  it('never matches a cycling session against strength logs or vice versa', () => {
    const activities = [{ id: 'act-1', startDate: '2026-09-08', durationMinutes: 60 }]
    const result = matchSessionCompletion({ sessionKind: 'strength', date: '2026-09-08' }, 1, 0, today, activities, [])
    expect(result.status).toBe('missed')
  })

  it('defaults to cycling matching when sessionKind is absent (legacy cached session)', () => {
    const activities = [{ id: 'act-1', startDate: '2026-09-08', durationMinutes: 60 }]
    const result = matchSessionCompletion({ date: '2026-09-08' }, 1, 0, today, activities, [])
    expect(result.status).toBe('done')
  })

  it('carries the matched activity id for a done cycling session', () => {
    const activities = [{ id: 'act-42', startDate: '2026-09-08', durationMinutes: 60 }]
    const result = matchSessionCompletion({ sessionKind: 'cycling', date: '2026-09-08' }, 1, 0, today, activities, [])
    expect(result.activityId).toBe('act-42')
  })

  it('never sets an activityId for a done strength session', () => {
    const logs = [{ date: '2026-09-08', planWeekNumber: 1, planSessionIndex: 0 }]
    const result = matchSessionCompletion({ sessionKind: 'strength', date: '2026-09-08' }, 1, 0, today, [], logs)
    expect(result.activityId).toBeUndefined()
  })
})

function minimalStrengthSession(title: string): PlanWeekSessionWithValidation {
  return {
    sessionKind: 'strength',
    title,
    sportType: 'WeightTraining',
    durationMinutes: 45,
    intensityLabel: 'Force',
    rationale: 'test',
  }
}

describe('findWeekStrengthSession', () => {
  const baseWeek: PlanWeek = { weekNumber: 3, startDate: '2026-09-07', endDate: '2026-09-13', phase: 'build', focus: 'Volume', targetWeeklyMinutes: 360 }

  it('returns null for a null week', () => {
    expect(findWeekStrengthSession(null)).toBeNull()
  })

  it('returns null for a week with no sampleSessions yet', () => {
    expect(findWeekStrengthSession(baseWeek)).toBeNull()
  })

  it('returns null for a week whose sessions are all cycling', () => {
    const week = { ...baseWeek, sampleSessions: [minimalSession('Endurance'), minimalSession('Seuil')] }
    expect(findWeekStrengthSession(week)).toBeNull()
  })

  it('finds the first strength session among mixed cycling/strength sessions, with its index and weekNumber', () => {
    const week = { ...baseWeek, sampleSessions: [minimalSession('Endurance'), minimalStrengthSession('Force bas du corps'), minimalSession('Seuil')] }
    const result = findWeekStrengthSession(week)
    expect(result).toEqual({ session: week.sampleSessions[1], index: 1, weekNumber: 3 })
  })

  it('returns the first strength session when several exist', () => {
    const week = { ...baseWeek, sampleSessions: [minimalStrengthSession('Force A'), minimalStrengthSession('Force B')] }
    expect(findWeekStrengthSession(week)?.index).toBe(0)
  })
})

describe('computePlanProgress', () => {
  const plan = { eventDate: '2026-10-15' }
  const today = '2026-10-01'
  const week: PlanWeek = { weekNumber: 3, startDate: '2026-09-28', endDate: '2026-10-04', phase: 'build', focus: 'Volume', targetWeeklyMinutes: 360 }
  const completion = (status: SessionCompletionStatus): SessionCompletion => ({ status })

  it('computes days remaining until plan.eventDate, regardless of week state', () => {
    const result = computePlanProgress(plan, null, [], today)
    expect(result.daysRemaining).toBe(14)
  })

  it('returns a negative daysRemaining when the event has already passed — never hidden', () => {
    const result = computePlanProgress({ eventDate: '2026-09-20' }, null, [], today)
    expect(result.daysRemaining).toBe(-11)
  })

  it('returns null weekCompletionPercent when the current week has no sampleSessions yet — never a misleading 0%', () => {
    const result = computePlanProgress(plan, week, [], today)
    expect(result.weekCompletionPercent).toBeNull()
    expect(result.sessionsTotal).toBe(0)
  })

  it('computes the completion percent from the current week sessions only', () => {
    const withSessions = { ...week, sampleSessions: [minimalSession('A'), minimalSession('B'), minimalSession('C'), minimalSession('D')] }
    const completions = [completion('done'), completion('done'), completion('missed'), completion('upcoming')]
    const result = computePlanProgress(plan, withSessions, completions, today)
    expect(result).toEqual({ daysRemaining: 14, weekCompletionPercent: 50, sessionsDone: 2, sessionsTotal: 4 })
  })

  it('rounds a non-exact completion percent', () => {
    const withSessions = { ...week, sampleSessions: [minimalSession('A'), minimalSession('B'), minimalSession('C')] }
    const completions = [completion('done'), completion('missed'), completion('missed')]
    const result = computePlanProgress(plan, withSessions, completions, today)
    expect(result.weekCompletionPercent).toBe(33)
  })

  it('never counts a done status from a session outside the current week — caller passes only the relevant completions', () => {
    const withSessions = { ...week, sampleSessions: [minimalSession('A')] }
    const result = computePlanProgress(plan, withSessions, [completion('done')], today)
    expect(result).toEqual({ daysRemaining: 14, weekCompletionPercent: 100, sessionsDone: 1, sessionsTotal: 1 })
  })

  // Phase 0 (revue UX/engine §1.1) : "J-7 (badge de semaine) vs 13 jours
  // (en-tête)" — plan.eventDate est un instantané figé, memory.goals est
  // live. liveNearestGoalAnchorDate laisse l'appelant faire converger les
  // deux sur la même source.
  it('prefers the live nearest-goal anchor date over the stale plan.eventDate when provided', () => {
    const result = computePlanProgress(plan, null, [], today, '2026-10-08')
    expect(result.daysRemaining).toBe(7)
  })

  it('falls back to plan.eventDate when the live anchor date is null — unchanged behavior', () => {
    const result = computePlanProgress(plan, null, [], today, null)
    expect(result.daysRemaining).toBe(14)
  })

  it('falls back to plan.eventDate when the live anchor date is omitted entirely — backward compatible', () => {
    const result = computePlanProgress(plan, null, [], today)
    expect(result.daysRemaining).toBe(14)
  })
})

describe('computeWeeklyAdherence', () => {
  const today = '2026-10-05'
  const completionFor = (map: Record<string, SessionCompletion>) =>
    (week: PlanWeek, session: PlanWeekSessionWithValidation, index: number): SessionCompletion =>
      map[`${week.weekNumber}-${index}`] ?? { status: 'upcoming' }

  it('excludes weeks without sampleSessions — nothing to compare, never a fabricated 0%', () => {
    const noSessions: PlanWeek = { weekNumber: 1, startDate: '2026-09-01', endDate: '2026-09-07', phase: 'base', focus: 'Base', targetWeeklyMinutes: 300 }
    expect(computeWeeklyAdherence([noSessions], completionFor({}), today)).toEqual([])
  })

  it('excludes weeks that have not started yet, even if they somehow carry sampleSessions', () => {
    const future: PlanWeek = {
      weekNumber: 9, startDate: '2026-11-01', endDate: '2026-11-07', phase: 'build', focus: 'Volume', targetWeeklyMinutes: 300,
      sampleSessions: [minimalSession('A')],
    }
    expect(computeWeeklyAdherence([future], completionFor({}), today)).toEqual([])
  })

  it('sums planned minutes from every sample session, and completed minutes only from done ones', () => {
    const week: PlanWeek = {
      weekNumber: 2, startDate: '2026-09-28', endDate: '2026-10-04', phase: 'build', focus: 'Volume', targetWeeklyMinutes: 300,
      sampleSessions: [minimalSession('A'), minimalSession('B'), minimalSession('C')], // 60min each
    }
    const result = computeWeeklyAdherence(
      [week],
      completionFor({ '2-0': { status: 'done' }, '2-1': { status: 'missed' } }),
      today
    )
    expect(result).toEqual([{
      weekNumber: 2, startDate: '2026-09-28', plannedMinutes: 180, completedMinutes: 60,
      sessionsPlanned: 3, sessionsDone: 1, sessionsMissed: 1,
    }])
  })

  it('prefers the real activity duration over the planned one for a done cycling session', () => {
    const week: PlanWeek = {
      weekNumber: 2, startDate: '2026-09-28', endDate: '2026-10-04', phase: 'build', focus: 'Volume', targetWeeklyMinutes: 300,
      sampleSessions: [minimalSession('A')], // planned 60min
    }
    const result = computeWeeklyAdherence(
      [week],
      completionFor({ '2-0': { status: 'done', actualDurationMinutes: 75 } }),
      today
    )
    expect(result[0].completedMinutes).toBe(75)
  })

  it('sorts by week number ascending and caps to the most recent maxWeeks', () => {
    const weeks: PlanWeek[] = [1, 2, 3, 4].map((n) => ({
      weekNumber: n, startDate: `2026-09-0${n}`, endDate: `2026-09-0${n + 6}`, phase: 'build', focus: 'Volume', targetWeeklyMinutes: 60,
      sampleSessions: [minimalSession(`W${n}`)],
    }))
    const result = computeWeeklyAdherence(weeks, completionFor({}), today, 2)
    expect(result.map((w) => w.weekNumber)).toEqual([3, 4])
  })
})

describe('rollingWindowDates', () => {
  it('returns 7 consecutive calendar dates starting from today (inclusive)', () => {
    expect(rollingWindowDates('2026-09-16')).toEqual([
      '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20', '2026-09-21', '2026-09-22',
    ])
  })
})

describe('weekdayAvailabilityForDate', () => {
  // Lundi→Dimanche, même ordre que buildPlanWeekSkeleton.
  const availability: WeekdayAvailabilityMinutes = [10, 20, 30, 40, 50, 60, 70]

  it('maps a Monday to index 0', () => {
    expect(weekdayAvailabilityForDate('2026-09-14', availability)).toBe(10) // Lundi
  })

  it('maps a Sunday to index 6', () => {
    expect(weekdayAvailabilityForDate('2026-09-20', availability)).toBe(70) // Dimanche
  })

  it('maps a Wednesday to index 2', () => {
    expect(weekdayAvailabilityForDate('2026-09-16', availability)).toBe(30) // Mercredi
  })
})

describe('recalibrateRollingWindow', () => {
  const week: PlanWeek = { weekNumber: 2, startDate: '2026-09-14', endDate: '2026-09-20', phase: 'base', focus: 'Endurance', targetWeeklyMinutes: 300 } // Lun 14 -> Dim 20
  const session = (title: string, durationMinutes: number, date: string) =>
    ({ title, durationMinutes, date } as unknown as PlanWeekSessionWithValidation)

  it('rebalances upcoming sessions within the rolling window when availability changes, respecting the new per-day capacity', () => {
    const todayIso = '2026-09-16' // Mercredi
    // Lun=60, Mar=60, Mer=0, Jeu=120, Ven=30, Sam=90, Dim=45
    const availability: WeekdayAvailabilityMinutes = [60, 60, 0, 120, 30, 90, 45]
    const sessions = [
      session('Mercredi upcoming', 60, '2026-09-16'),
      session('Vendredi upcoming', 90, '2026-09-18'),
    ]
    const input: RollingWeekInput = { week, sessions, completionStatuses: ['upcoming', 'upcoming'] }
    const { updatedSessionsByWeek, moves, oversizedSessions } = recalibrateRollingWindow([input], availability, todayIso)

    // Le bin-packing traite la plus longue séance (90) en premier — elle
    // obtient le jour de plus grande capacité (Jeudi, 120) ; la plus courte
    // (60) obtient ensuite le prochain jour de plus grande capacité restante
    // (Samedi, 90). `moves` lui-même est produit dans l'ordre des séances
    // d'origine (index 0 puis 1), pas dans l'ordre de traitement du bin-packing.
    expect(moves).toEqual([
      { weekNumber: 2, sessionIndex: 0, title: 'Mercredi upcoming', fromDate: '2026-09-16', toDate: '2026-09-19' },
      { weekNumber: 2, sessionIndex: 1, title: 'Vendredi upcoming', fromDate: '2026-09-18', toDate: '2026-09-17' },
    ])
    expect(updatedSessionsByWeek.get(2)?.map((s) => s.date)).toEqual(['2026-09-19', '2026-09-17'])
    expect(oversizedSessions).toEqual([])
  })

  it('never moves a done or missed session — its day still counts as occupied for the sessions that do move', () => {
    const todayIso = '2026-09-16'
    // Mer=30 seulement, toutes les autres à 30 aussi.
    const availability: WeekdayAvailabilityMinutes = [60, 60, 30, 30, 30, 30, 30]
    const sessions = [
      session('Déjà faite', 30, '2026-09-16'), // Mercredi, done — sature déjà le jour
      session('À déplacer', 45, '2026-09-18'), // Vendredi, upcoming
    ]
    const input: RollingWeekInput = { week, sessions, completionStatuses: ['done', 'upcoming'] }
    const { moves, oversizedSessions } = recalibrateRollingWindow([input], availability, todayIso)

    // Mercredi déjà à 0 restant (30-30) — la séance à déplacer va sur le
    // prochain jour disponible (Jeudi, premier jour à égalité de capacité).
    expect(moves).toEqual([{ weekNumber: 2, sessionIndex: 1, title: 'À déplacer', fromDate: '2026-09-18', toDate: '2026-09-17' }])
    // 45 min sur un jour à 30 min de capacité — signalé, jamais résolu automatiquement.
    expect(oversizedSessions).toEqual([{ weekNumber: 2, sessionIndex: 1, title: 'À déplacer', date: '2026-09-17', durationMinutes: 45, availableMinutes: 30 }])
  })

  it('leaves a week entirely outside the rolling window untouched — absent from updatedSessionsByWeek', () => {
    const todayIso = '2026-09-16'
    const pastWeek: PlanWeek = { weekNumber: 1, startDate: '2026-09-07', endDate: '2026-09-13', phase: 'base', focus: 'Endurance', targetWeeklyMinutes: 300 }
    const sessions = [session('Semaine passée', 60, '2026-09-09')]
    const input: RollingWeekInput = { week: pastWeek, sessions, completionStatuses: ['missed'] }
    const availability: WeekdayAvailabilityMinutes = [60, 60, 60, 60, 60, 60, 60]
    const { updatedSessionsByWeek, moves, oversizedSessions } = recalibrateRollingWindow([input], availability, todayIso)
    expect(updatedSessionsByWeek.size).toBe(0)
    expect(moves).toEqual([])
    expect(oversizedSessions).toEqual([])
  })

  it('ignores a session with no assigned date, regardless of its status', () => {
    const todayIso = '2026-09-16'
    const sessions = [{ title: 'Sans date', durationMinutes: 60 } as unknown as PlanWeekSessionWithValidation]
    const input: RollingWeekInput = { week, sessions, completionStatuses: ['upcoming'] }
    const availability: WeekdayAvailabilityMinutes = [60, 60, 60, 60, 60, 60, 60]
    const { updatedSessionsByWeek, moves } = recalibrateRollingWindow([input], availability, todayIso)
    expect(updatedSessionsByWeek.size).toBe(0)
    expect(moves).toEqual([])
  })

  it('produces no move when the best available day is already the session\'s current day', () => {
    const todayIso = '2026-09-20' // Dimanche, dernier jour de la semaine — la fenêtre glissante n'y recoupe qu'un seul jour de cette semaine.
    const availability: WeekdayAvailabilityMinutes = [60, 60, 60, 60, 60, 60, 60]
    const sessions = [session('Dimanche', 60, '2026-09-20')]
    const input: RollingWeekInput = { week, sessions, completionStatuses: ['upcoming'] }
    const { updatedSessionsByWeek, moves } = recalibrateRollingWindow([input], availability, todayIso)
    expect(moves).toEqual([])
    expect(updatedSessionsByWeek.size).toBe(0)
  })
})

describe('goalsWithinWindow', () => {
  const goal = (kind: CoachGoal['kind'], eventDate?: string): CoachGoal => ({ kind, eventDate } as CoachGoal)
  const windowDates = rollingWindowDates('2026-09-16') // 2026-09-16 .. 2026-09-22

  it('includes a dated goal whose anchor date falls inside the window', () => {
    const g = goal('race', '2026-09-18')
    expect(goalsWithinWindow([g], windowDates)).toEqual([g])
  })

  it('excludes a dated goal whose anchor date falls outside the window', () => {
    expect(goalsWithinWindow([goal('race', '2026-10-01')], windowDates)).toEqual([])
  })

  it('never includes a quality-focus goal — goalAnchorDate is null for it, regardless of any date', () => {
    expect(goalsWithinWindow([goal('quality')], windowDates)).toEqual([])
  })
})

describe('buildRollingAdjustmentContext', () => {
  const week: PlanWeek = { weekNumber: 2, startDate: '2026-09-14', endDate: '2026-09-20', phase: 'build', focus: 'Seuil', targetWeeklyMinutes: 300 }
  const cyclingSession = (title: string, date: string, overrides: Partial<PlanWeekSessionWithValidation> = {}) =>
    ({
      sessionKind: 'cycling',
      title,
      sportType: 'Ride',
      durationMinutes: 60,
      intensityLabel: 'Seuil',
      structuredWorkout: 'Warm up\n- 10min 55%\nMain\n- 20min 90%',
      date,
      ...overrides,
    } as unknown as PlanWeekSessionWithValidation)
  const strengthSession = (title: string, date: string) =>
    ({ sessionKind: 'strength', title, sportType: 'Strength', durationMinutes: 45, intensityLabel: 'Force', date } as unknown as PlanWeekSessionWithValidation)

  it('turns an upcoming cycling session with a structured workout into a candidate', () => {
    const sessions = [cyclingSession('Seuil', '2026-09-16')]
    const { candidates, fixed } = buildRollingAdjustmentContext([{ week, sessions, completionStatuses: ['upcoming'] }], '2026-09-16')
    expect(fixed).toEqual([])
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({ weekNumber: 2, sessionIndex: 0, title: 'Seuil', weekPhase: 'build', weekFocus: 'Seuil' })
  })

  it('treats a done or missed cycling session as fixed, never a candidate', () => {
    const sessions = [cyclingSession('Faite', '2026-09-16'), cyclingSession('Manquée', '2026-09-17')]
    const { candidates, fixed } = buildRollingAdjustmentContext([{ week, sessions, completionStatuses: ['done', 'missed'] }], '2026-09-16')
    expect(candidates).toEqual([])
    expect(fixed.map((f) => f.reason)).toEqual(['déjà réalisée', 'manquée'])
  })

  it('treats a strength session as fixed regardless of its status, never a candidate', () => {
    const sessions = [strengthSession('Muscu', '2026-09-16')]
    const { candidates, fixed } = buildRollingAdjustmentContext([{ week, sessions, completionStatuses: ['upcoming'] }], '2026-09-16')
    expect(candidates).toEqual([])
    expect(fixed).toEqual([{ date: '2026-09-16', title: 'Muscu', durationMinutes: 45, reason: 'séance de musculation déjà prévue (hors scope de cet ajustement)' }])
  })

  it('excludes a session dated outside the rolling 7-day window entirely — neither candidate nor fixed', () => {
    const sessions = [cyclingSession('Trop loin', '2026-10-01')]
    const { candidates, fixed } = buildRollingAdjustmentContext([{ week, sessions, completionStatuses: ['upcoming'] }], '2026-09-16')
    expect(candidates).toEqual([])
    expect(fixed).toEqual([])
  })

  it('excludes an upcoming cycling session with no structured workout — nothing exploitable to adjust', () => {
    const sessions = [cyclingSession('Sans script', '2026-09-16', { structuredWorkout: undefined })]
    const { candidates, fixed } = buildRollingAdjustmentContext([{ week, sessions, completionStatuses: ['upcoming'] }], '2026-09-16')
    expect(candidates).toEqual([])
    expect(fixed).toEqual([])
  })
})

describe('applyRollingWindowAdjustments', () => {
  const week: PlanWeek = { weekNumber: 2, startDate: '2026-09-14', endDate: '2026-09-20', phase: 'build', focus: 'Seuil', targetWeeklyMinutes: 300 }
  const cyclingSession = (title: string, date: string) =>
    ({ sessionKind: 'cycling', title, sportType: 'Ride', durationMinutes: 60, intensityLabel: 'Seuil', structuredWorkout: 'Main\n- 20min 90%', date } as unknown as PlanWeekSessionWithValidation)
  const entry = (overrides: Partial<RollingWindowAdjustmentEntry>): RollingWindowAdjustmentEntry => ({
    weekNumber: 2,
    sessionIndex: 0,
    changed: true,
    newDate: '2026-09-16',
    title: 'Seuil ajusté',
    durationMinutes: 60,
    intensityLabel: 'Seuil',
    rationale: 'Récupération favorable.',
    structuredWorkout: 'Main\n- 20min 92%',
    ...overrides,
  })

  it('ignores an entry with changed: false — the session stays untouched', () => {
    const sessions = [cyclingSession('Seuil', '2026-09-16')]
    const { updatedSessionsByWeek, applied } = applyRollingWindowAdjustments(
      [{ week, sessions, completionStatuses: ['upcoming'] }],
      [entry({ changed: false })],
      '2026-09-16'
    )
    expect(updatedSessionsByWeek.size).toBe(0)
    expect(applied).toEqual([])
  })

  it('clamps a newDate outside the session\'s own week back into its bounds', () => {
    const sessions = [cyclingSession('Seuil', '2026-09-16')]
    const { updatedSessionsByWeek, applied } = applyRollingWindowAdjustments(
      [{ week, sessions, completionStatuses: ['upcoming'] }],
      [entry({ newDate: '2026-09-25' })], // bien après endDate (2026-09-20)
      '2026-09-16'
    )
    expect(applied[0].toDate).toBe('2026-09-20')
    expect(updatedSessionsByWeek.get(2)?.[0].date).toBe('2026-09-20')
  })

  it('falls back to today when the model proposes a date before today', () => {
    const sessions = [cyclingSession('Seuil', '2026-09-16')]
    const { applied } = applyRollingWindowAdjustments(
      [{ week, sessions, completionStatuses: ['upcoming'] }],
      [entry({ newDate: '2026-09-14' })], // avant todayIso
      '2026-09-16'
    )
    expect(applied[0].toDate).toBe('2026-09-16')
  })

  it('falls back to the original date on a collision with another session already on the target date — content still updates', () => {
    const sessions = [cyclingSession('Seuil', '2026-09-16'), cyclingSession('Autre séance', '2026-09-18')]
    const { applied, updatedSessionsByWeek } = applyRollingWindowAdjustments(
      [{ week, sessions, completionStatuses: ['upcoming', 'upcoming'] }],
      [entry({ sessionIndex: 0, newDate: '2026-09-18' })], // déjà occupé par l'autre séance
      '2026-09-16'
    )
    expect(applied[0]).toMatchObject({ fromDate: '2026-09-16', toDate: '2026-09-16', contentChanged: true })
    expect(updatedSessionsByWeek.get(2)?.[0].structuredWorkout).toBe('Main\n- 20min 92%')
  })

  it('ignores an entry whose (weekNumber, sessionIndex) does not reference a real upcoming cycling candidate (e.g. a fixed/strength session cited by mistake)', () => {
    const sessions = [{ sessionKind: 'strength', title: 'Muscu', durationMinutes: 45, date: '2026-09-16' } as unknown as PlanWeekSessionWithValidation]
    const { updatedSessionsByWeek, applied } = applyRollingWindowAdjustments(
      [{ week, sessions, completionStatuses: ['upcoming'] }],
      [entry({ sessionIndex: 0 })],
      '2026-09-16'
    )
    expect(updatedSessionsByWeek.size).toBe(0)
    expect(applied).toEqual([])
  })

  it('produces no updatedSessionsByWeek entry and no applied line for a week whose only entries become no-ops after reclamping', () => {
    const sessions = [cyclingSession('Seuil', '2026-09-16')]
    const { updatedSessionsByWeek, applied } = applyRollingWindowAdjustments(
      [{ week, sessions, completionStatuses: ['upcoming'] }],
      // Même date, même contenu que l'original — rien ne change réellement.
      [entry({ newDate: '2026-09-16', durationMinutes: 60, intensityLabel: 'Seuil', structuredWorkout: 'Main\n- 20min 90%' })],
      '2026-09-16'
    )
    expect(updatedSessionsByWeek.size).toBe(0)
    expect(applied).toEqual([])
  })
})

describe('sessionsForNext7Days', () => {
  // Lun 14 -> Dim 20, puis Lun 21 -> Dim 27 (semaine suivante).
  const weekA: PlanWeek = { weekNumber: 1, startDate: '2026-09-14', endDate: '2026-09-20', phase: 'base', focus: 'Base', targetWeeklyMinutes: 300 }
  const weekB: PlanWeek = { weekNumber: 2, startDate: '2026-09-21', endDate: '2026-09-27', phase: 'build', focus: 'Volume', targetWeeklyMinutes: 300 }

  it('returns exactly the 7 rolling calendar days, each tagged with the plan week that covers it', () => {
    const withSessions: PlanWeek = { ...weekA, sampleSessions: [minimalSession('A')] }
    const days = sessionsForNext7Days([withSessions, weekB], '2026-09-16') // Mercredi -> Mar 22 (chevauche weekA/weekB)
    expect(days.map((d) => d.date)).toEqual(['2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20', '2026-09-21', '2026-09-22'])
    expect(days.slice(0, 5).every((d) => d.week?.weekNumber === 1)).toBe(true)
    expect(days.slice(5).every((d) => d.week?.weekNumber === 2)).toBe(true)
  })

  it('attaches only the sessions actually dated on each given day, never a neighboring day\'s session', () => {
    const withSessions: PlanWeek = {
      ...weekA,
      sampleSessions: [
        { ...minimalSession('Mardi'), date: '2026-09-15' },
        { ...minimalSession('Jeudi'), date: '2026-09-17' },
      ],
    }
    const days = sessionsForNext7Days([withSessions], '2026-09-15')
    expect(days.find((d) => d.date === '2026-09-15')!.sessions.map((s) => s.session.title)).toEqual(['Mardi'])
    expect(days.find((d) => d.date === '2026-09-16')!.sessions).toEqual([])
    expect(days.find((d) => d.date === '2026-09-17')!.sessions.map((s) => s.session.title)).toEqual(['Jeudi'])
  })

  it('flags only the days of a not-yet-generated week — a generated week\'s day without a session stays un-flagged', () => {
    const generatedA: PlanWeek = { ...weekA, sampleSessions: [{ ...minimalSession('Samedi'), date: '2026-09-19' }] } // pas de séance le dimanche 20
    const days = sessionsForNext7Days([generatedA, weekB], '2026-09-20') // Dim -> couvre generatedA (1 jour) puis weekB (6 jours, pas générée)
    expect(days[0].weekNotGenerated).toBe(false)
    expect(days[0].sessions).toEqual([])
    expect(days.slice(1).every((d) => d.weekNotGenerated && d.week?.weekNumber === 2)).toBe(true)
  })

  it('flags a day as weekNotGenerated for its own week too, when that week has no sampleSessions', () => {
    const days = sessionsForNext7Days([weekA], '2026-09-20')
    expect(days[0].weekNotGenerated).toBe(true)
    expect(days[0].week?.weekNumber).toBe(1)
  })

  it('leaves week null and weekNotGenerated false for a day outside every plan week', () => {
    const shortPlan: PlanWeek = { ...weekA, sampleSessions: [minimalSession('A')] }
    const days = sessionsForNext7Days([shortPlan], '2026-09-19') // Sam 19 -> Ven 25, déborde après la fin du plan (20 sept)
    const outside = days.find((d) => d.date === '2026-09-22')!
    expect(outside.week).toBeNull()
    expect(outside.weekNotGenerated).toBe(false)
    expect(outside.sessions).toEqual([])
  })
})

describe('summarizeWeekStripLoad', () => {
  const weekA: PlanWeek = { weekNumber: 1, startDate: '2026-09-14', endDate: '2026-09-20', phase: 'base', focus: 'Base', targetWeeklyMinutes: 300 }

  it('returns zero for an empty window', () => {
    expect(summarizeWeekStripLoad([])).toEqual({ cyclingMinutes: 0, strengthMinutes: 0 })
  })

  it('sums cycling and strength durations separately, across multiple days', () => {
    const days: RollingDay[] = [
      { date: '2026-09-14', week: weekA, weekNotGenerated: false, sessions: [{ week: weekA, index: 0, session: { ...minimalSession('Sortie'), durationMinutes: 90 } }] },
      { date: '2026-09-15', week: weekA, weekNotGenerated: false, sessions: [{ week: weekA, index: 1, session: { ...minimalSession('Muscu'), sessionKind: 'strength', durationMinutes: 50 } }] },
      { date: '2026-09-16', week: weekA, weekNotGenerated: false, sessions: [] },
    ]
    expect(summarizeWeekStripLoad(days)).toEqual({ cyclingMinutes: 90, strengthMinutes: 50 })
  })

  it('accumulates multiple sessions of the same kind on different days', () => {
    const days: RollingDay[] = [
      { date: '2026-09-14', week: weekA, weekNotGenerated: false, sessions: [{ week: weekA, index: 0, session: { ...minimalSession('A'), durationMinutes: 60 } }] },
      { date: '2026-09-15', week: weekA, weekNotGenerated: false, sessions: [{ week: weekA, index: 1, session: { ...minimalSession('B'), durationMinutes: 120 } }] },
    ]
    expect(summarizeWeekStripLoad(days)).toEqual({ cyclingMinutes: 180, strengthMinutes: 0 })
  })

  it('ignores days flagged weekNotGenerated (no sessions to count there)', () => {
    const days: RollingDay[] = [{ date: '2026-09-21', week: null, weekNotGenerated: true, sessions: [] }]
    expect(summarizeWeekStripLoad(days)).toEqual({ cyclingMinutes: 0, strengthMinutes: 0 })
  })
})

describe('groupRollingDaysByWeek', () => {
  const dayOf = (date: string, weekNumber: number | null, weekNotGenerated: boolean) => ({
    date,
    week: weekNumber != null ? ({ weekNumber } as unknown as PlanWeek) : null,
    sessions: [],
    weekNotGenerated,
  })

  it('merges every day of the same generated week into a single segment', () => {
    const days = ['2026-09-14', '2026-09-15', '2026-09-16'].map((d) => dayOf(d, 1, false))
    const segments = groupRollingDaysByWeek(days)
    expect(segments).toEqual([{ weekNumber: 1, weekNotGenerated: false, days }])
  })

  it('splits into a new segment when the week number changes, even with the same weekNotGenerated status', () => {
    const days = [dayOf('2026-09-20', 1, false), dayOf('2026-09-21', 2, false)]
    const segments = groupRollingDaysByWeek(days)
    expect(segments.map((s) => s.weekNumber)).toEqual([1, 2])
  })

  it('splits into a new segment when weekNotGenerated changes, even within the same week number', () => {
    // Cas artificiel (n'arrive pas en pratique — une semaine passe de non générée à générée
    // en cours de route) mais la fonction reste correcte si ça se produisait.
    const days = [dayOf('2026-09-20', 1, true), dayOf('2026-09-21', 1, false)]
    const segments = groupRollingDaysByWeek(days)
    expect(segments).toEqual([
      { weekNumber: 1, weekNotGenerated: true, days: [days[0]] },
      { weekNumber: 1, weekNotGenerated: false, days: [days[1]] },
    ])
  })

  it('groups consecutive days outside every plan week (week: null) into their own segment', () => {
    const days = [dayOf('2026-09-14', 1, false), dayOf('2026-09-15', null, false), dayOf('2026-09-16', null, false)]
    const segments = groupRollingDaysByWeek(days)
    expect(segments.map((s) => ({ weekNumber: s.weekNumber, count: s.days.length }))).toEqual([
      { weekNumber: 1, count: 1 },
      { weekNumber: null, count: 2 },
    ])
  })
})

describe('pastPlanSessions', () => {
  it('returns only sessions dated strictly before today', () => {
    const week: PlanWeek = {
      weekNumber: 1, startDate: '2026-09-14', endDate: '2026-09-20', phase: 'base', focus: 'Base', targetWeeklyMinutes: 300,
      sampleSessions: [
        { ...minimalSession('Passée'), date: '2026-09-15' },
        { ...minimalSession('Aujourd\'hui'), date: '2026-09-16' },
        { ...minimalSession('Future'), date: '2026-09-17' },
      ],
    }
    const result = pastPlanSessions([week], '2026-09-16')
    expect(result.map((e) => e.session.title)).toEqual(['Passée'])
  })

  it('excludes weeks without sampleSessions — nothing generated to look at', () => {
    const week: PlanWeek = { weekNumber: 1, startDate: '2026-09-01', endDate: '2026-09-07', phase: 'base', focus: 'Base', targetWeeklyMinutes: 300 }
    expect(pastPlanSessions([week], '2026-09-16')).toEqual([])
  })

  it('ignores a session with no assigned date', () => {
    const week: PlanWeek = {
      weekNumber: 1, startDate: '2026-09-01', endDate: '2026-09-07', phase: 'base', focus: 'Base', targetWeeklyMinutes: 300,
      sampleSessions: [minimalSession('Sans date')],
    }
    expect(pastPlanSessions([week], '2026-09-16')).toEqual([])
  })

  it('sorts the most recent past session first, across multiple weeks', () => {
    const weekA: PlanWeek = {
      weekNumber: 1, startDate: '2026-09-01', endDate: '2026-09-07', phase: 'base', focus: 'Base', targetWeeklyMinutes: 300,
      sampleSessions: [{ ...minimalSession('S1'), date: '2026-09-02' }],
    }
    const weekB: PlanWeek = {
      weekNumber: 2, startDate: '2026-09-08', endDate: '2026-09-14', phase: 'base', focus: 'Base', targetWeeklyMinutes: 300,
      sampleSessions: [{ ...minimalSession('S2'), date: '2026-09-10' }],
    }
    const result = pastPlanSessions([weekA, weekB], '2026-09-16')
    expect(result.map((e) => e.session.title)).toEqual(['S2', 'S1'])
  })
})

describe('stripWeekdayMentions', () => {
  it('removes a weekday that is its own trailing segment, separated by an em dash', () => {
    expect(stripWeekdayMentions('Seuil aérobie — Jeudi')).toBe('Seuil aérobie')
  })

  it('removes a weekday that is its own leading segment', () => {
    expect(stripWeekdayMentions('Mercredi — VO2max')).toBe('VO2max')
  })

  it('is case-insensitive and accent-insensitive on the separator form', () => {
    expect(stripWeekdayMentions('Endurance facile - lundi')).toBe('Endurance facile')
    expect(stripWeekdayMentions('Endurance facile, Dimanche')).toBe('Endurance facile')
  })

  it('leaves a title with no weekday untouched', () => {
    expect(stripWeekdayMentions('Seuil aérobie')).toBe('Seuil aérobie')
  })

  it('leaves an inline weekday mention untouched (documented limitation, no separator to detect)', () => {
    expect(stripWeekdayMentions('Séance du jeudi')).toBe('Séance du jeudi')
  })

  it('never returns an empty string, even if the whole title was just a weekday', () => {
    expect(stripWeekdayMentions('Jeudi')).toBe('Jeudi')
  })
})

describe('stripDateTokensFromPlanText', () => {
  it('removes an ISO date token in the middle of a sentence', () => {
    expect(stripDateTokensFromPlanText('Semaine de reprise avant le 2026-03-14, volume réduit.')).toBe(
      'Semaine de reprise avant le , volume réduit.'
    )
  })

  it('removes an isolated weekday mention', () => {
    expect(stripDateTokensFromPlanText('Séance clé prévue mardi cette semaine.')).toBe(
      'Séance clé prévue cette semaine.'
    )
  })

  it('removes both an ISO date and a weekday when both are present', () => {
    expect(stripDateTokensFromPlanText('Objectif le 2026-03-14, lundi probablement.')).toBe('Objectif le , probablement.')
  })

  it('leaves text with no date/weekday token untouched', () => {
    expect(stripDateTokensFromPlanText('Montée de volume progressive après la phase base.')).toBe(
      'Montée de volume progressive après la phase base.'
    )
  })

  it('never invents a spelled-out date like "14 mars" or "mi-saison" (documented limitation)', () => {
    expect(stripDateTokensFromPlanText('Semaine de reprise, 14 mars approche.')).toBe('Semaine de reprise, 14 mars approche.')
  })

  it('passes through null/undefined/empty unchanged', () => {
    expect(stripDateTokensFromPlanText(null)).toBeNull()
    expect(stripDateTokensFromPlanText(undefined)).toBeUndefined()
    expect(stripDateTokensFromPlanText('')).toBe('')
  })

  it('never returns an empty string when the whole text was just a date token', () => {
    expect(stripDateTokensFromPlanText('2026-03-14')).toBe('2026-03-14')
  })
})

describe('flagFtpTestWeek', () => {
  function weeksOf(phases: PlanWeekContent['phase'][]): PlanWeek[] {
    const skeleton = buildPlanWeekSkeleton('2026-08-28', phases.length)
    const content: PlanWeekContent[] = phases.map((phase) => ({ phase, focus: 'x', targetWeeklyMinutes: 300 }))
    return mergePlanWeeks(skeleton, content)
  }

  it('flags the earliest base/build week with the structured flag and an appended note', () => {
    const weeks = flagFtpTestWeek(weeksOf(['base', 'base', 'build', 'taper']))
    expect(weeks[0].recommendedFtpTest).toBe(true)
    expect(weeks[0].notes).toContain('Test FTP')
    expect(weeks[1].recommendedFtpTest).toBeUndefined()
    expect(weeks[2].recommendedFtpTest).toBeUndefined()
  })

  it('prefers the first eligible week even when it is build rather than base', () => {
    const weeks = flagFtpTestWeek(weeksOf(['recovery', 'build', 'peak']))
    expect(weeks[0].recommendedFtpTest).toBeUndefined()
    expect(weeks[1].recommendedFtpTest).toBe(true)
    expect(weeks[2].recommendedFtpTest).toBeUndefined()
  })

  it('appends to an existing note rather than overwriting it', () => {
    const skeleton = buildPlanWeekSkeleton('2026-08-28', 1)
    const weeks = flagFtpTestWeek(mergePlanWeeks(skeleton, [{ phase: 'base', focus: 'x', targetWeeklyMinutes: 300, notes: 'Reprise prudente.' }]))
    expect(weeks[0].notes).toBe('Reprise prudente. Test FTP (ou effort maximal ~20 min) recommandé cette semaine — pour calibrer les % de la suite du plan sur une référence à jour.')
  })

  it('never flags any week when the whole plan is taper/recovery (too short for a real base/build phase)', () => {
    const weeks = flagFtpTestWeek(weeksOf(['recovery', 'taper']))
    expect(weeks.every((w) => w.recommendedFtpTest === undefined)).toBe(true)
    expect(weeks.every((w) => w.notes === undefined)).toBe(true)
  })

  it('flags exactly one week even across a long multi-phase plan', () => {
    const weeks = flagFtpTestWeek(weeksOf(['base', 'base', 'build', 'build', 'recovery', 'build', 'peak', 'taper']))
    expect(weeks.filter((w) => w.recommendedFtpTest).length).toBe(1)
    expect(weeks[0].recommendedFtpTest).toBe(true)
  })
})

describe('buildGoalSnapshots', () => {
  function goal(overrides: Record<string, unknown> = {}) {
    return {
      id: 'g1',
      userId: 'u1',
      eventName: 'La Marmotte',
      targetOutcome: 'Finir sous les 8h',
      priority: 1,
      createdAt: null as unknown,
      ...overrides,
    } as Parameters<typeof buildGoalSnapshots>[0][number]
  }

  it('keeps required fields and omits unset optional ones entirely (never undefined)', () => {
    const [snapshot] = buildGoalSnapshots([goal({ kind: 'race', eventDate: '2026-07-05' })])
    expect(snapshot).toEqual({ id: 'g1', kind: 'race', eventName: 'La Marmotte', targetOutcome: 'Finir sous les 8h', priority: 1, eventDate: '2026-07-05' })
    expect('endDate' in snapshot).toBe(false)
    expect('distanceKm' in snapshot).toBe(false)
  })

  it('includes every optional field that is actually set', () => {
    const [snapshot] = buildGoalSnapshots([
      goal({ kind: 'camp', eventName: 'Camp Majorque', eventDate: '2026-03-10', endDate: '2026-03-17', distanceKm: 450, elevationM: 8000 }),
    ])
    expect(snapshot.endDate).toBe('2026-03-17')
    expect(snapshot.distanceKm).toBe(450)
    expect(snapshot.elevationM).toBe(8000)
  })

  it('defaults an absent kind to race, matching resolvedGoalKind', () => {
    const [snapshot] = buildGoalSnapshots([goal({ kind: undefined, eventDate: '2026-07-05' })])
    expect(snapshot.kind).toBe('race')
  })

  it('has no eventDate for a quality goal', () => {
    const [snapshot] = buildGoalSnapshots([goal({ kind: 'quality', eventName: 'Devenir grimpeur', qualityFocus: 'climbing' })])
    expect('eventDate' in snapshot).toBe(false)
    expect(snapshot.qualityFocus).toBe('climbing')
  })

  it('snapshots multiple goals in the given order', () => {
    const snapshots = buildGoalSnapshots([
      goal({ id: 'a', eventDate: '2026-07-05' }),
      goal({ id: 'b', kind: 'quality', qualityFocus: 'sprint' }),
    ])
    expect(snapshots.map((s) => s.id)).toEqual(['a', 'b'])
  })
})

describe('checkGoalTapering', () => {
  function weeksOf(phases: PlanWeekContent['phase'][], startDateIso = '2026-06-01'): PlanWeek[] {
    const skeleton = buildPlanWeekSkeleton(startDateIso, phases.length)
    const content: PlanWeekContent[] = phases.map((phase) => ({ phase, focus: 'x', targetWeeklyMinutes: 300 }))
    return mergePlanWeeks(skeleton, content)
  }

  it('is silent when the week containing the goal is itself taper/peak', () => {
    const weeks = weeksOf(['base', 'build', 'taper']) // week 3 covers the goal below
    const warnings = checkGoalTapering(weeks, [{ eventName: 'Course A', anchorDate: weeks[2].endDate }])
    expect(warnings).toEqual([])
  })

  it('is silent when the week immediately before the goal is taper/peak', () => {
    const weeks = weeksOf(['base', 'peak', 'recovery'])
    // The goal lands in week 3 (recovery), but week 2 (peak) already covered the taper.
    const warnings = checkGoalTapering(weeks, [{ eventName: 'Course A', anchorDate: weeks[2].startDate }])
    expect(warnings).toEqual([])
  })

  it('warns honestly when neither the goal week nor the one before it is taper/peak', () => {
    const weeks = weeksOf(['base', 'build', 'build'])
    const warnings = checkGoalTapering(weeks, [{ eventName: 'Course A', anchorDate: weeks[2].endDate }])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Course A')
    expect(warnings[0]).toContain('semaine 3')
  })

  it('silently skips a goal dated beyond the plan\'s last week — out of scope for this plan', () => {
    const weeks = weeksOf(['base', 'build'])
    const beyond = weeks[1].endDate.replace('2026', '2027')
    const warnings = checkGoalTapering(weeks, [{ eventName: 'Course future', anchorDate: beyond }])
    expect(warnings).toEqual([])
  })

  it('checks each dated goal independently, one warning per unprepared goal', () => {
    const weeks = weeksOf(['base', 'build', 'taper', 'build', 'build'])
    const warnings = checkGoalTapering(weeks, [
      { eventName: 'Course bien affûtée', anchorDate: weeks[2].endDate },
      { eventName: 'Course mal affûtée', anchorDate: weeks[4].endDate },
    ])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Course mal affûtée')
  })

  it('returns an empty array for an empty goal list or an empty plan', () => {
    const weeks = weeksOf(['base', 'taper'])
    expect(checkGoalTapering(weeks, [])).toEqual([])
    expect(checkGoalTapering([], [{ eventName: 'X', anchorDate: '2026-06-01' }])).toEqual([])
  })
})

describe('enforceGoalWeekPhase', () => {
  function weeksOf(phases: PlanWeekContent['phase'][], startDateIso = '2026-06-01'): PlanWeek[] {
    const skeleton = buildPlanWeekSkeleton(startDateIso, phases.length)
    const content: PlanWeekContent[] = phases.map((phase) => ({ phase, focus: 'x', targetWeeklyMinutes: 300 }))
    return mergePlanWeeks(skeleton, content)
  }

  it('forces the phase of the goal week to peak when it is not already taper/peak', () => {
    const weeks = weeksOf(['base', 'build', 'build'])
    const forced = enforceGoalWeekPhase(weeks, [{ eventName: '14 mars', anchorDate: weeks[2].endDate }])
    expect(forced[2].phase).toBe('peak')
    expect(forced[2].notes).toContain('14 mars')
    // Retour utilisateur, verbatim : "tu dois avoir le pic le 14 mars" —
    // reversal conscient face à checkGoalTapering (qui se contente
    // d'avertir sur ce même cas, voir le describe ci-dessus) : ce
    // garde-fou corrige réellement la phase plutôt que de se limiter à un
    // avertissement.
  })

  it('leaves the phase untouched when the goal week is already taper or peak', () => {
    const weeks = weeksOf(['base', 'build', 'taper'])
    const forced = enforceGoalWeekPhase(weeks, [{ eventName: 'Course A', anchorDate: weeks[2].endDate }])
    expect(forced[2].phase).toBe('taper')
    expect(forced[2].notes).toBeUndefined()
    // Phase 0 (revue UX/engine §1.1) : focus n'a pas non plus besoin d'être
    // réécrit — rien n'a été forcé, donc rien n'est potentiellement
    // contradictoire.
    expect(forced[2].focus).toBe('x')
  })

  // Phase 0 (revue UX/engine §1.1) : "Taper Calpe... 4.7h" auto-contradiction
  // — le focus généré pour la phase D'ORIGINE (ex. "Reprise progressive" en
  // phase 'build') ne doit jamais survivre intact une fois la phase forcée
  // à 'peak', sinon l'athlète voit un badge "Pic" au-dessus d'un texte qui
  // décrit encore la phase précédente.
  it('rewrites the stale focus text when the phase is forced, so it never contradicts the new "peak" badge', () => {
    const weeks = weeksOf(['base', 'build', 'build'])
    weeks[2] = { ...weeks[2], focus: 'Reprise progressive modérée après la phase de base.' }
    const forced = enforceGoalWeekPhase(weeks, [{ eventName: 'Millars', anchorDate: weeks[2].endDate }])
    expect(forced[2].phase).toBe('peak')
    expect(forced[2].focus).not.toBe('Reprise progressive modérée après la phase de base.')
    expect(forced[2].focus).toContain('Millars')
    expect(forced[2].focus.toLowerCase()).toContain('pic')
  })

  it('leaves every other week untouched', () => {
    const weeks = weeksOf(['base', 'build', 'build'])
    const forced = enforceGoalWeekPhase(weeks, [{ eventName: 'X', anchorDate: weeks[2].endDate }])
    expect(forced[0]).toEqual(weeks[0])
    expect(forced[1]).toEqual(weeks[1])
  })

  it('appends to an existing note rather than overwriting it', () => {
    const weeks = weeksOf(['base', 'build', 'build'])
    weeks[2] = { ...weeks[2], notes: 'Note existante.' }
    const forced = enforceGoalWeekPhase(weeks, [{ eventName: 'X', anchorDate: weeks[2].endDate }])
    expect(forced[2].notes).toContain('Note existante.')
    expect(forced[2].notes).toContain('X')
  })

  it('combines several goals landing in the same unprepared week into one note', () => {
    const weeks = weeksOf(['base', 'build', 'build'])
    const forced = enforceGoalWeekPhase(weeks, [
      { eventName: 'Course A', anchorDate: weeks[2].startDate },
      { eventName: 'Course B', anchorDate: weeks[2].endDate },
    ])
    expect(forced[2].phase).toBe('peak')
    expect(forced[2].notes).toContain('Course A')
    expect(forced[2].notes).toContain('Course B')
    expect(forced[2].focus).toContain('Course A')
    expect(forced[2].focus).toContain('Course B')
  })

  it('silently skips a goal dated beyond the plan — out of scope for this plan', () => {
    const weeks = weeksOf(['base', 'build'])
    const beyond = weeks[1].endDate.replace('2026', '2027')
    const forced = enforceGoalWeekPhase(weeks, [{ eventName: 'Future', anchorDate: beyond }])
    expect(forced).toEqual(weeks)
  })

  it('returns the same array for an empty goal list or an empty plan', () => {
    const weeks = weeksOf(['base', 'taper'])
    expect(enforceGoalWeekPhase(weeks, [])).toEqual(weeks)
    expect(enforceGoalWeekPhase([], [{ eventName: 'X', anchorDate: '2026-06-01' }])).toEqual([])
  })
})

describe('goalDayOccurrences', () => {
  function goalDay(overrides: Partial<PlanGoalForDayAnchor>): PlanGoalForDayAnchor {
    return { eventName: 'Course A', anchorDate: '2026-09-10', kind: 'race', ...overrides }
  }

  it('returns a single unchanged occurrence for a race/cyclosportive', () => {
    const goal = goalDay({ kind: 'cyclosportive' })
    expect(goalDayOccurrences(goal)).toEqual([goal])
  })

  it('returns a single unchanged occurrence for a camp missing endDate', () => {
    const goal = goalDay({ kind: 'camp' })
    expect(goalDayOccurrences(goal)).toEqual([goal])
  })

  it('returns a single unchanged occurrence for a camp whose endDate is not after its start', () => {
    const goal = goalDay({ kind: 'camp', endDate: '2026-09-10' }) // même jour
    expect(goalDayOccurrences(goal)).toEqual([goal])
    expect(goalDayOccurrences(goalDay({ kind: 'camp', endDate: '2026-09-09' }))).toEqual([goalDay({ kind: 'camp', endDate: '2026-09-09' })])
  })

  // Retour utilisateur : "develop le day by day camp, soit en definissant
  // un objectif d'entrainement potentiel sur chaque jour de camp pour en
  // tirer le meilleur."
  it('expands a multi-day camp into one occurrence per calendar day, inclusive of both bounds', () => {
    const goal = goalDay({ eventName: 'Camp Été 2026', kind: 'camp', anchorDate: '2026-07-01', endDate: '2026-07-04' })
    const occurrences = goalDayOccurrences(goal)
    expect(occurrences.map((o) => o.anchorDate)).toEqual(['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04'])
  })

  it('tags each camp occurrence with its 1-based position and the total day count', () => {
    const goal = goalDay({ kind: 'camp', anchorDate: '2026-07-01', endDate: '2026-07-03' })
    const occurrences = goalDayOccurrences(goal)
    expect(occurrences.map((o) => [o.campDayIndex, o.campDayCount])).toEqual([[1, 3], [2, 3], [3, 3]])
  })

  it('preserves every other field (eventName, distanceKm...) across every occurrence', () => {
    const goal = goalDay({ kind: 'camp', anchorDate: '2026-07-01', endDate: '2026-07-02', distanceKm: 300, elevationM: 4000 })
    const occurrences = goalDayOccurrences(goal)
    expect(occurrences.every((o) => o.eventName === goal.eventName && o.distanceKm === 300 && o.elevationM === 4000)).toBe(true)
  })
})

describe('goalDaysWithinWeek', () => {
  const week: PlanWeekSkeleton = { weekNumber: 1, startDate: '2026-09-07', endDate: '2026-09-13' }

  function goalDay(overrides: Partial<PlanGoalForDayAnchor>): PlanGoalForDayAnchor {
    return { eventName: 'Course A', anchorDate: '2026-09-10', kind: 'race', ...overrides }
  }

  it('includes a goal whose anchor date falls inside the week bounds', () => {
    expect(goalDaysWithinWeek(week, [goalDay({})])).toHaveLength(1)
  })

  it('includes a goal landing exactly on the week start or end', () => {
    expect(goalDaysWithinWeek(week, [goalDay({ anchorDate: week.startDate })])).toHaveLength(1)
    expect(goalDaysWithinWeek(week, [goalDay({ anchorDate: week.endDate })])).toHaveLength(1)
  })

  it('excludes a goal dated outside the week', () => {
    expect(goalDaysWithinWeek(week, [goalDay({ anchorDate: '2026-09-20' })])).toEqual([])
  })

  it('sorts multiple goal days within the same week by date', () => {
    const goals = [goalDay({ eventName: 'Second', anchorDate: '2026-09-12' }), goalDay({ eventName: 'First', anchorDate: '2026-09-08' })]
    const result = goalDaysWithinWeek(week, goals)
    expect(result.map((g) => g.eventName)).toEqual(['First', 'Second'])
  })

  it('expands a multi-day camp and keeps only the occurrences that fall within this week', () => {
    // Camp du 11 au 17 sept — seuls 11-13 tombent dans cette semaine (07-13), 14-17 dans la suivante.
    const goal = goalDay({ eventName: 'Camp', kind: 'camp', anchorDate: '2026-09-11', endDate: '2026-09-17' })
    const result = goalDaysWithinWeek(week, [goal])
    expect(result.map((o) => o.anchorDate)).toEqual(['2026-09-11', '2026-09-12', '2026-09-13'])
    expect(result.map((o) => o.campDayCount)).toEqual([7, 7, 7])
    expect(result.map((o) => o.campDayIndex)).toEqual([1, 2, 3])
  })

  it('interleaves camp-day occurrences with a plain race day, sorted by date', () => {
    const camp = goalDay({ eventName: 'Camp', kind: 'camp', anchorDate: '2026-09-07', endDate: '2026-09-09' })
    const race = goalDay({ eventName: 'Course B', anchorDate: '2026-09-08' })
    const result = goalDaysWithinWeek(week, [camp, race])
    expect(result.map((o) => [o.anchorDate, o.eventName])).toEqual([
      ['2026-09-07', 'Camp'],
      ['2026-09-08', 'Camp'],
      ['2026-09-08', 'Course B'],
      ['2026-09-09', 'Camp'],
    ])
  })
})

describe('buildGoalDayFallbackSession', () => {
  function goalDay(overrides: Partial<PlanGoalForDayAnchor>): PlanGoalForDayAnchor {
    return { eventName: 'Marmotte 2026', anchorDate: '2026-07-04', kind: 'race', ...overrides }
  }

  it('builds a session always dated on the goal\'s anchor date and marked isGoalDay', () => {
    const session = buildGoalDayFallbackSession(goalDay({}))
    expect(session.date).toBe('2026-07-04')
    expect(session.isGoalDay).toBe(true)
    expect(session.goalEventName).toBe('Marmotte 2026')
  })

  // Retour utilisateur : "jamais un chiffre inventé" — 0 min est un
  // sentinel explicite, jamais une estimation de durée bricolée depuis la
  // distance (qui supposerait une vitesse moyenne arbitraire).
  it('never invents a duration — durationMinutes is always the explicit 0 sentinel', () => {
    const session = buildGoalDayFallbackSession(goalDay({ distanceKm: 174, elevationM: 5000 }))
    expect(session.durationMinutes).toBe(0)
  })

  it('cites the real distance/elevation in the rationale when known', () => {
    const session = buildGoalDayFallbackSession(goalDay({ distanceKm: 174, elevationM: 5000 }))
    expect(session.rationale).toContain('174 km')
    expect(session.rationale).toContain('5000 m D+')
  })

  it('stays honest about the missing pacing proposal when no measures are known', () => {
    const session = buildGoalDayFallbackSession(goalDay({}))
    expect(session.rationale).not.toContain('km')
    expect(session.rationale).toContain("Pas de proposition de rythme disponible")
  })

  it('labels the session by the goal kind', () => {
    expect(buildGoalDayFallbackSession(goalDay({ kind: 'cyclosportive' })).intensityLabel).toBe('Cyclosportive')
    expect(buildGoalDayFallbackSession(goalDay({ kind: 'camp' })).intensityLabel).toBe("Camp d'entraînement")
  })

  // Retour utilisateur : "develop le day by day camp... pour en tirer le
  // meilleur" — une occurrence de camp multi-jours (campDayCount > 1) se
  // numérote dans le titre/la note, jamais pour une course/cyclosportive.
  it('suffixes the title with "Jour N/T" for a multi-day camp occurrence', () => {
    const session = buildGoalDayFallbackSession(goalDay({ kind: 'camp', eventName: 'Camp Été', campDayIndex: 2, campDayCount: 5 }))
    expect(session.title).toBe('Camp Été — Jour 2/5')
    expect(session.rationale).toContain('Jour 2/5 du camp')
    expect(session.campDayIndex).toBe(2)
    expect(session.campDayCount).toBe(5)
  })

  it('never suffixes the title for a single-day goal, camp or not', () => {
    expect(buildGoalDayFallbackSession(goalDay({})).title).toBe('Marmotte 2026')
    expect(buildGoalDayFallbackSession(goalDay({ kind: 'camp' })).title).toBe('Marmotte 2026')
  })

  it('never carries a campDayIndex/campDayCount key at all when the goal has none (never an explicit undefined — Firestore would reject it)', () => {
    const session = buildGoalDayFallbackSession(goalDay({}))
    expect('campDayIndex' in session).toBe(false)
    expect('campDayCount' in session).toBe(false)
  })
})

describe('describeGoalProximity / nearestGoalProximityForWeek', () => {
  // ⚠️ Bug réel corrigé : une semaine CONTENANT l'objectif affichait dans
  // ses notes générées par l'IA "(2-3 sem avant)" — ce describe vérifie
  // que la distance calculée ici ne peut jamais produire ce genre
  // d'incohérence, quelle que soit la position réelle de la semaine.
  const week = { weekNumber: 1, startDate: '2026-03-02', endDate: '2026-03-08' }

  it('returns "during" when the goal falls inside the week — never "before"/"after" in this case', () => {
    const badge = describeGoalProximity(week, { eventName: 'Millars', anchorDate: '2026-03-06' })
    expect(badge).toEqual({ eventName: 'Millars', relation: 'during', days: 0, label: 'Semaine de Millars' })
  })

  it('returns "during" when the goal falls exactly on the week boundaries', () => {
    expect(describeGoalProximity(week, { eventName: 'Millars', anchorDate: week.startDate }).relation).toBe('during')
    expect(describeGoalProximity(week, { eventName: 'Millars', anchorDate: week.endDate }).relation).toBe('during')
  })

  it('returns "before" with a positive day count when the goal is after the week ends', () => {
    const badge = describeGoalProximity(week, { eventName: 'Millars', anchorDate: '2026-03-14' })
    expect(badge).toEqual({ eventName: 'Millars', relation: 'before', days: 6, label: 'J-6 avant Millars' })
  })

  it('returns "after" with a positive day count when the goal is before the week starts — the exact symptom reported (a week chronologically AFTER the race must never say "avant")', () => {
    const badge = describeGoalProximity(week, { eventName: 'Millars', anchorDate: '2026-02-22' })
    expect(badge).toEqual({ eventName: 'Millars', relation: 'after', days: 8, label: 'J+8 après Millars' })
  })

  it('nearestGoalProximityForWeek picks the goal with the smallest real distance among several', () => {
    const badge = nearestGoalProximityForWeek(week, [
      { eventName: 'Objectif lointain', anchorDate: '2026-06-01' },
      { eventName: 'Millars', anchorDate: '2026-03-10' },
    ])
    expect(badge?.eventName).toBe('Millars')
    expect(badge?.days).toBe(2)
  })

  it('returns null without any dated goal', () => {
    expect(nearestGoalProximityForWeek(week, [])).toBeNull()
  })
})

describe('buildPhaseSegments / phaseSegmentLabel', () => {
  function weeksOf(phases: PlanWeekContent['phase'][]): PlanWeek[] {
    const skeleton = buildPlanWeekSkeleton('2026-08-28', phases.length)
    const content: PlanWeekContent[] = phases.map((phase) => ({ phase, focus: 'x', targetWeeklyMinutes: 300 }))
    return mergePlanWeeks(skeleton, content)
  }

  it('groups consecutive weeks of the same phase into one segment sized by week count', () => {
    const segments = buildPhaseSegments(weeksOf(['base', 'base', 'base', 'recovery', 'build', 'build', 'build']), null)
    expect(segments).toEqual([
      { phase: 'base', isTest: false, weekCount: 3, startWeekNumber: 1, endWeekNumber: 3, isCurrent: false },
      { phase: 'recovery', isTest: false, weekCount: 1, startWeekNumber: 4, endWeekNumber: 4, isCurrent: false },
      { phase: 'build', isTest: false, weekCount: 3, startWeekNumber: 5, endWeekNumber: 7, isCurrent: false },
    ])
  })

  it('breaks the run at a phase change even when the phases repeat later', () => {
    const segments = buildPhaseSegments(weeksOf(['build', 'recovery', 'build']), null)
    expect(segments.map((s) => s.phase)).toEqual(['build', 'recovery', 'build'])
    expect(segments.every((s) => s.weekCount === 1)).toBe(true)
  })

  it('marks the segment containing the current week number as current', () => {
    const segments = buildPhaseSegments(weeksOf(['base', 'base', 'build']), 2)
    expect(segments[0].isCurrent).toBe(true)
    expect(segments[1].isCurrent).toBe(false)
  })

  it('always isolates a week flagged recommendedFtpTest into its own segment, even mid-run of the same phase', () => {
    const weeks = weeksOf(['build', 'build', 'build'])
    weeks[1] = { ...weeks[1], recommendedFtpTest: true }
    const segments = buildPhaseSegments(weeks, null)
    expect(segments).toEqual([
      { phase: 'build', isTest: false, weekCount: 1, startWeekNumber: 1, endWeekNumber: 1, isCurrent: false },
      { phase: 'build', isTest: true, weekCount: 1, startWeekNumber: 2, endWeekNumber: 2, isCurrent: false },
      { phase: 'build', isTest: false, weekCount: 1, startWeekNumber: 3, endWeekNumber: 3, isCurrent: false },
    ])
  })

  it('returns an empty list for an empty plan', () => {
    expect(buildPhaseSegments([], null)).toEqual([])
  })

  it('labels a multi-week segment with the full phase label', () => {
    const segments = buildPhaseSegments(weeksOf(['build', 'build']), null)
    expect(phaseSegmentLabel(segments[0])).toBe('Développement')
  })

  it('abbreviates a single-week recovery/build segment, but never base/peak/taper', () => {
    const [recovery] = buildPhaseSegments(weeksOf(['recovery']), null)
    const [build] = buildPhaseSegments(weeksOf(['build']), null)
    const [base] = buildPhaseSegments(weeksOf(['base']), null)
    const [peak] = buildPhaseSegments(weeksOf(['peak']), null)
    expect(phaseSegmentLabel(recovery)).toBe('R')
    expect(phaseSegmentLabel(build)).toBe('B')
    expect(phaseSegmentLabel(base)).toBe('Base')
    expect(phaseSegmentLabel(peak)).toBe('Pic')
  })

  it('labels a test segment "Test" regardless of its underlying phase', () => {
    const weeks = weeksOf(['base'])
    weeks[0] = { ...weeks[0], recommendedFtpTest: true }
    const [segment] = buildPhaseSegments(weeks, null)
    expect(phaseSegmentLabel(segment)).toBe('Test')
  })
})

describe('weekAdherencePercent', () => {
  function adherenceOf(plannedMinutes: number, completedMinutes: number): WeeklyAdherence {
    return { weekNumber: 1, startDate: '2026-08-28', plannedMinutes, completedMinutes, sessionsPlanned: 3, sessionsDone: 2, sessionsMissed: 0 }
  }

  it('returns null when there is nothing to compare (no adherence entry for this week)', () => {
    expect(weekAdherencePercent(undefined)).toBeNull()
  })

  it('returns null rather than a division by zero when nothing was planned', () => {
    expect(weekAdherencePercent(adherenceOf(0, 0))).toBeNull()
  })

  it('computes a plain rounded percentage for a normal week', () => {
    expect(weekAdherencePercent(adherenceOf(300, 249))).toBe(83)
  })

  it('caps the percentage at 100 rather than showing a visual overshoot', () => {
    expect(weekAdherencePercent(adherenceOf(300, 420))).toBe(100)
  })
})
