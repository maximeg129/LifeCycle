# Verification of `LifeCycle_Pro_Review_and_Redesign_Spec.md`

Done against commit `b8a3d9c` — the exact build the external review was performed on, so this is an
apples-to-apples check, not a stale comparison. Each item: **Confirmed** (code reviewed, cites
file+line, root cause identified), **Partially confirmed** (the symptom is real but the review's
diagnosis is incomplete or slightly off), **Not reproducible from this sandbox** (needs a live
browser / live Intervals.icu data this sandbox doesn't have), or **Architecture conflict** (the
spec's §2 assumed design doesn't match what's actually there, noted so Phase 1+ scoping doesn't
build on a wrong premise).

## §1.1 — Plan calendar/narrative disagree with the real dates — **Confirmed, with precise root cause**

The spec's intuition ("the LLM owns the dates") is correct, but more specific than that: **the LLM
is never given per-week calendar dates at all**, by design (`training-plan-generation-flow.ts`,
header comment: "Calendar dates for each week are computed deterministically by the caller... rather
than asked of the model"). Only two absolute dates ever reach the prompt: `today` and the furthest
goal's `eventDate` (`training-plan-generation-flow.ts:178`). Per-week dates are computed
deterministically elsewhere (`buildPlanWeekSkeleton`) and zipped onto the AI's week-content by
index — this part is sound and matches the spec's own recommended design.

The bug is that **nothing stops the model from inventing its own calendar dates/weekdays inside its
free-text `notes`/`focus`/`warnings`/`summary`** when it tries to be helpful ("se termine dimanche
2026-12-19", "retour samedi 2026-12-25"). Two existing guardrails sound like they'd cover this but
don't:

- `stripWeekdayMentions()` (`training-plan-types.ts`) only strips a trailing weekday name from
  **session titles** (`planWeekSessions` output), applied in `use-generate-week-sessions.ts` — it
  never touches the **weekly plan's** `notes`/`focus`/`warnings`/`summary`.
- `SESSION_TARGET_VOCABULARY_GUIDANCE`/`NO_WEEKDAY_IN_SESSION_TEXT_GUIDANCE`
  (`session-generation-guardrails.ts`) are interpolated into exactly 3 flows — confirmed by grep:
  `plan-week-sessions-flow.ts`, `daily-workout-recommendation-flow.ts`,
  `rolling-window-adjustment-flow.ts`. **`training-plan-generation-flow.ts` and
  `training-plan-recalibration-flow.ts` — the two flows that actually produce the week-level
  narrative text the review quotes — are not in that list.** Zero vocabulary/date discipline is
  applied to the weekly plan overview text, despite the exact same guardrail already existing and
  being directly applicable.

**Camp handling confirms the spec's §2.5 proposal directly** — there is no `'camp'` phase.
`PlanPhase` (`training-plan-types.ts:19`) is `'base' | 'build' | 'peak' | 'taper' | 'recovery'` only.
`enforceGoalWeekPhase()` (`training-plan-types.ts:1694`) forces the week containing a camp's **start**
day to `phase: 'peak'` — the same mechanism used for a race/cyclosportive taper target. It appends a
note ("Phase forcée à 'Pic' pour correspondre au jour de...") but **never touches
`targetWeeklyMinutes` or `focus`**, which can still read whatever the model originally wrote when it
thought the week was a taper (hence the review's observed "Taper Calpe... 4.7h" self-contradiction:
the phase field says one thing after the forced correction, the volume/focus text says another, and
nothing reconciles them).

**Day-count discrepancy ("J-7" vs "13 jours") — confirmed as a real dual-source-of-truth bug**, same
family as the above but structurally distinct: `computePlanProgress()`
(`training-plan-types.ts:790`) computes `daysRemaining` from `plan.eventDate` — a **snapshot fixed
at plan generation/recalibration time** (per the Phase C design note: "reste single-goal... pour que
tout code existant... continue de fonctionner", i.e. never updated except by a full regen). Both
`/cycling`'s header (`training-plan-tab.tsx:85`) and `/plan`'s header (`plan-tab.tsx:469-471`) read
this same field, so those two agree with each other. But the per-week "J-x" badge
(`describeGoalProximity()`/`nearestGoalProximityForWeek()`, `training-plan-types.ts:1757-1760`)
computes **live** from the current `memory.goals` Firestore state. If goals are added/edited (Stella,
the goal editor) after the plan was last generated, `plan.eventDate` can point at a goal that's no
longer actually the nearest one — producing exactly the "13 jours (header) vs J-7 (week badge)"
contradiction the review observed.

## §1.2 — Daily state contradicts itself across pages — **Partially confirmed**

`computeReadiness()` (`lifestyle-types.ts`) is genuinely the single formula for the readiness score
everywhere it's rendered (confirmed by the earlier "audit propriétaire" chantier removing
`resolveReadiness()`) — that part of the spec's premise (§1.2's readiness-number claim) doesn't match
what's in the code: there's no second formula computing a different "readiness" number. The "39
(Today) vs 43 (Plan rationale)" discrepancy the review saw is far more likely the **same root cause
as §1.1**: a plan week's `notes` text was generated once, citing whatever readiness number was live
*that day* (the week-level prompt does receive a `RecoveryBlockSchema` including readiness-adjacent
fields), and is never regenerated when the live score changes later. Not a second formula — stale
free text again.

The **governor-vs-HRV-row "contradiction" is real but by design, not a bug**:
`computeInternalLoadStatus()` (`governor-types.ts:102`) sums six discrete `-1/0/+1` trend signals
(restingHR/hrvTrend/effortHrDrift/rpe/feelings/sleepRecovery) and only needs **2 of 6 known** to
render a verdict — a single unfavorable signal (HRV) can coexist with an overall "🟢 Favorable" if
other known signals are positive. This was already identified once before ("Revue externe UX/engine
— pièce 4", §1.4) and partially mitigated by exposing `knownSignalsCount`/`totalSignalsCount` next to
the verdict — but that mitigation explains the *count*, not *why a red signal didn't flip the
color*, which is still what a live user sees as self-contradictory.

## §1.3 — Activities and data quality — **Partially confirmed**

- Strava-stub duplicates: `dedupeActivities()` (`intervals-api.ts`) already exists and runs once in
  `IntervalsProvider.fetchReads()` for exactly this case (same-start-time, matching/missing duration).
  Whether it's actually catching the specific duplicates in the review's screenshots can't be
  confirmed without the reviewer's live Intervals.icu data — **not reproducible from this sandbox**.
- "IF shown as `80.00` instead of `0.80`" — not found as a formatting bug in the files this grep
  covered; needs a screen reference to track down a specific component, or it's already fixed by a
  later formatting pass. **Not independently located.**
- "Analyser is manual despite automatic analysis being Activée" — **confirmed as intentional, not a
  bug**: the webhook (`ACTIVITY_ANALYZED`) auto-generates a reduced-scope analysis
  (`/api/intervals/webhook/route.ts`, documented as "version légère"), and the manual
  "Analyser"/"Régénérer" button in the Journal always triggers the *fuller* client-path analysis
  (zones/pacing/durability/decoupling/plan comparison). Both exist on purpose; the spec reads this as
  an inconsistency, but it's a real functional difference the UI should probably *say* rather than
  silently let the athlete wonder about — a copy fix, not a logic fix.
- Triple naming — **confirmed exactly**: `strava-card.tsx:122` literally reads "le Journal (Coach)"
  while the route is `/coach` and its page-level label (post-restructuring) is "Activités".

## §1.4 — Information architecture — **Confirmed, multiple items exactly as described**

- "Plus menu with one item" — **confirmed verbatim**: `coach/page.tsx`'s `DropdownMenu` "Plus" has
  exactly one `DropdownMenuItem` (Bibliothèque) since Mémoire coach moved to `/plan`.
- "Settings is a dumping ground" — **confirmed**: `settings/page.tsx`'s "Autres modules" card links
  Garage/Nutrition/Maison/Vie & Santé/Finances/Méthodologie, on top of profile/language/theme/
  integrations/notifications/reminders/training-parameter cards on the same page.
- "Usual location is empty, with a non-obvious placeholder, silently gating weather adjustment" —
  **confirmed**: `weather-preferences-card.tsx` defaults `homeLocation` to `''`, placeholder
  `"Ex. Lyon, France"`; the daily rolling-window weather signal is simply omitted when empty, with no
  banner anywhere telling the athlete this is why weather adaptation "isn't doing anything."
- "Notifications push: non configurées côté serveur" shown as if a real feature — **confirmed
  verbatim**: that exact string is in `push-notifications-card.tsx`.
- Weather & Outfit under Activités rather than Today — **confirmed by routing** (lives in
  `weather-outfit-tab.tsx`, a sub-tab of `/coach`); whether it prefills from today's session wasn't
  checked line-by-line but nothing in `use-daily-workout.ts` threads today's duration/time/location
  into that tab, so the "doesn't prefill" claim is plausible and likely accurate.

## §1.5 — Performance — **Confirmed, with one important correction to the framing**

The full-history fetch is real and exact: `GEAR_HISTORY_OLDEST = '2000-01-01'`
(`use-intervals.tsx:104`), used in `/api/intervals/activities?oldest=2000-01-01&newest=...&raw=1`
(`use-intervals.tsx:226`) — **the literal URL the review quotes.**

**Correction**: this does not fire "on every visit" — it's gated by `hasAutoSyncedRef`
(`use-intervals.tsx:314`), a `useRef` that fires it **once per `IntervalsProvider` mount** (i.e. once
per app session/reload, not once per page navigation). To a reviewer doing a single fresh page load
per screen, this is indistinguishable from "every visit," but the actual behavior is "once per
session" — worth getting right before prioritizing a fix, since a once-per-session cost is a much
smaller problem than a once-per-navigation one.

The parallel wellness(6mo)/fitness-chart(6mo)/power-curve/athlete/activities(3mo) fetches are
real and architecturally explained: `IntervalsProvider` is mounted once at the app root and
unconditionally fetches all of this regardless of which route is currently active — it's not
scoped per-page. Moving PMC/budget/governor widgets off `/cycling` to `/plan` (already done) didn't
reduce this cost, because the provider was never fetching per-widget in the first place.

## §1.6 — UI/UX details — **Confirmed: the Muscu-button overflow is real and reproducible from code alone**

`daily-workout-tab.tsx:898-923`: the "séance du jour" (vélo) card's right-hand column is a **fixed
`200px`** (`grid-cols-[1fr_200px]`, not a fraction/minmax), containing a `flex gap-2` row with two
`flex-1` buttons ("Alternative"/"Muscu", each icon + text, `size="sm"`). At 200px minus card padding,
each button has roughly ~85px to work with; shadcn's `Button` is `whitespace-nowrap` by default, so
"Alternative" (the longer label) does not fit cleanly — this reproduces the review's exact
"overflows... at 885px" observation purely from the CSS, no live rendering needed.

Other 1.6 items (truncated metric-strip labels, missing % FTP axis on the workout graphic, 5-action
Plan header, wall-of-text Plan page, *tu*/*vous* inconsistency, Stella's self-reported lack of
context) are plausible given the code but need either a live screenshot or are already addressed by
since-shipped work (e.g. the old truncated `MetricTile` grid the review may be describing was removed
from `/cycling` entirely in "Pièce 11" — if the review's screenshot predates that, it's stale; if it
postdates it, it's describing `ReadinessStrip`'s 5-cell layout instead, which is a different
component with different failure modes) — **not independently confirmed without a screenshot**.

## §2 — Architecture conflicts with what exists

- **`AthleteDailyState`** (§2.3) does not exist in any form — no single per-day computed document.
  Readiness *is* already a single formula (`computeReadiness()`), but the governor verdict, the
  plan's "today's session," and the week's day-count are three genuinely separate reads with no
  single document tying them together. Building this is a real, large, net-new piece of
  infrastructure, not a refactor of something half-built.
- **Navigation** (§2.2: Aujourd'hui/Plan/Activités/Progrès/Vie/Réglages) is *mostly already* the
  shape the spec wants — the app went through exactly this IA chantier already (`/cycling` →
  "Aujourd'hui", `/plan`, `/coach` → "Activités"). The one real gap: there is no `/progress` route —
  PMC/kJ-budget/governor/power-curve currently live inside `/plan` (per "Pièce 11"), not in a
  dedicated Progress destination. The spec's call to extract them into `/progress` is new work, not
  a correction of a regression.
- **Camp as a first-class phase** (§2.5) genuinely doesn't exist (confirmed above) — this is new
  schema/prompt/guardrail work, not a bug fix.

---

# Proposed plan — Phase 0 + Phase 1 only

Scoped to what's actually broken in *this* codebase (not the spec's generic file layout), smallest
change that fixes each confirmed root cause, following this repo's established discipline: a prompt
instruction alone is never a guarantee, pair every prompt fix with a deterministic guard where one
is feasible.

## Phase 0 — Correctness hotfixes (no architecture change)

1. **Apply `SESSION_TARGET_VOCABULARY_GUIDANCE` + `NO_WEEKDAY_IN_SESSION_TEXT_GUIDANCE` to
   `training-plan-generation-flow.ts` and `training-plan-recalibration-flow.ts`** — the exact gap
   found above. Plus a **new guardrail rule in both prompts**: forbid citing any specific calendar
   date or "this week ends/starts on <date>" phrasing in `notes`/`focus`/`warnings`/`summary` — the
   model was never given per-week dates, so it has no business asserting one.
2. **Deterministic strip, not just a prompt ask**: extend `stripWeekdayMentions()` (or a sibling
   function) to also run over `notes`/`focus`/`warnings`/`summary` for the generated/recalibrated
   plan, stripping an explicit `yyyy-MM-dd`-shaped date token the same way it already strips a
   dangling weekday name. Wired in `use-training-plan.ts`'s `generate()` and
   `use-recalibrate-plan.ts`'s `runRecalibration()`, same place `enforceGoalWeekPhase`/
   `checkGoalTapering` already run.
3. **Reconcile `enforceGoalWeekPhase`'s forced-to-'peak' week with its own text** — when a camp/race
   week's phase is force-corrected, either (a) regenerate that week's content via `planWeekSessions`
   immediately rather than leaving stale `focus`/low `targetWeeklyMinutes`, or (b), smaller and
   safer for Phase 0, append an honest note explaining the volume figure doesn't reflect the forced
   phase and point the athlete at "Régénérer." Needs a decision — see questions below.
4. **Fix the `plan.eventDate` staleness** behind the "J-7 vs 13 jours" discrepancy: when goals change
   (add/edit/delete via Stella or the goal editor) such that the nearest dated goal differs from
   `plan.eventName`/`eventDate`, either auto-refresh those two snapshot fields (cheap, no
   regeneration) or surface a visible "this plan's primary goal may be out of date, recalibrate" nudge.
5. **One shared `daysUntil()`/goal-proximity formatter** — `computePlanProgress` and
   `describeGoalProximity` already independently compute correct calendar-day diffs; make sure every
   UI surface that shows a day count calls through the *same* one so a future third call site can't
   reintroduce a divergent number.
6. **`/settings`: name the "Analyser" vs automatic-analysis distinction** — one line of copy near
   the Intervals.icu/Strava-webhook status explaining that the automatic analysis is intentionally
   lighter than a manual "Analyser"/"Régénérer," rather than letting it read as a contradiction.
7. **Fix the Muscu-button overflow** (`daily-workout-tab.tsx:898-923`) — stop forcing a fixed 200px
   column for a 2-button row; either stack the buttons vertically on narrow desktop widths, drop to
   icon-only buttons with a tooltip (same pattern already used for the live-strength-session "Valider"/
   "Fait" buttons, see CLAUDE.md "Suivi en direct v3"), or widen the column.
8. **Rename "Journal (Coach)" → "Activités"** in `strava-card.tsx:122` for naming consistency.
9. **Hide/qualify the dead push-notifications card** until server-side FCM is actually configured in
   this environment, or change the copy so it doesn't read as a working toggle.

## Phase 1 — Plan engine: camp phase + narrative/calendar consistency

1. Add a 6th `PlanPhase` value — `'camp'` — to `training-plan-types.ts`, `PHASE_LABELS`,
   `PHASE_BADGE_CLASS`, `PlanPhaseBar`'s zone-color mapping, and the generation/recalibration
   prompts' enum.
2. `enforceGoalWeekPhase()`: for a `kind: 'camp'` goal, force the week(s) spanning
   `[eventDate, endDate]` to `'camp'` (not `'peak'`), and set a sane high-volume
   `targetWeeklyMinutes` floor appropriate to the camp's day count (never below what the already-
   existing `goalDayOccurrences()` per-day sessions alone would need) rather than leaving whatever
   the model guessed when it didn't know this was a forced week.
3. `checkGoalTapering()`: a `'camp'` goal doesn't need taper-before — it needs recovery-after;
   extend the check (or add a sibling) to flag a missing recovery week in the 1-2 weeks following a
   camp.
4. Tests: new fixtures for `enforceGoalWeekPhase`/`checkGoalTapering` covering a camp goal spanning
   2+ weeks, a camp goal whose week also contains an unrelated race goal (priority tie-break), and
   the day-token-stripping function's new date-format case.

## Questions before coding anything

1. **Camp week's `targetWeeklyMinutes`, Phase 0 item 3**: regenerate the week's content
   automatically the moment the phase is force-corrected (costs an AI call, same session), or just
   fix the narrative/badge and point the athlete at the existing manual "Régénérer" button?
2. **Phase 1's scope** — build the camp phase now (real schema/prompt change across 3 flows), or
   land Phase 0 first as its own PR and revisit Phase 1 after seeing it confirmed in prod (this
   repo's established pattern throughout CLAUDE.md: ship the deterministic hotfix, confirm, then
   decide if the larger schema change is still wanted)?
3. **`AthleteDailyState`/Progress route/Life hub (spec §2.2-2.4)** — explicitly out of scope for
   Phase 0+1 per the spec's own instructions; confirming you want the same deferral, not a hidden
   scope creep into Phase 2.

Nothing in this plan has been implemented — this is the exploration + proposal step. Waiting for
direction before writing any code.
