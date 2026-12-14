"use client"

import { useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Sparkles, Loader2, Target, Archive, ChevronDown, History, RefreshCw, ShieldAlert, TrendingUp, ShieldQuestion, CalendarClock, BrainCircuit } from 'lucide-react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { format, subDays } from 'date-fns'
import { fr } from 'date-fns/locale'
import { cn } from '@/lib/utils'
import { useToast } from '@/hooks/use-toast'
import { useUser } from '@/firebase'
import { useAthlete, useFitnessChart } from '@/hooks/use-intervals'
import { useTrainingPlan } from './use-training-plan'
import { notifyPlanReady } from './notify-plan-ready'
import { useBackgroundJobs } from './use-background-jobs'
import { useTrainingPreferences } from './use-training-preferences'
import { useGovernor } from './use-governor'
import { currentPlanWeek, computePlanProgress, nearestGoalProximityForWeek, PHASE_LABELS, PHASE_BADGE_CLASS } from './training-plan-types'
import { RingGauge } from './ring-gauge'
import { upcomingGoals, isQualityGoal, resolvedGoalKind, goalAnchorDate, GOAL_KIND_LABELS, QUALITY_FOCUS_LABELS } from './coach-memory-types'
import { EmptyState } from '@/components/ui/empty-state'
import { checkLoadProgressionWithoutDeload } from '@/domain/cycling/validation/planValidator'
import { SourceCitation } from '@/components/coach/source-citation'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { PlanOverviewGrid } from './plan-overview-grid'
import { PlanPhaseBar } from './plan-phase-bar'
import { PlanVolumeChart } from './plan-volume-chart'
import { PlanWeekCalendar } from './plan-week-calendar'
import { PlanAdherenceChart } from './plan-adherence-chart'
import { KJBudgetWidget } from './kj-budget-widget'
import { GovernorWidget } from './governor-widget'
import { PmcTab } from './pmc-tab'
import { buildPlanAttentionItems } from './plan-attention-types'
import { PlanAttentionBadge } from './plan-attention-badge'
import { IntervalsOnboardingNotice } from './intervals-onboarding-notice'
import { PlanAvailabilityDialog, DEFAULT_WEEKLY_AVAILABILITY, formatDayMinutes } from './plan-availability-dialog'

// Chargé à la demande — même discipline que son ancien hôte (coach/page.tsx,
// avant ce déménagement) : le contenu (4 sous-onglets, dialogues d'ajout/
// édition) ne doit jamais alourdir le chargement initial de /plan, qui
// affiche déjà la grille complète du plan — seulement nécessaire une fois
// le bouton "Mémoire coach" cliqué.
const CoachMemoryTab = dynamic(() => import('./coach-memory-tab').then((m) => m.CoachMemoryTab), {
  loading: () => <Skeleton className="h-[400px] w-full rounded-lg" />,
})

// kJ budget/gouverneur/PMC ont besoin de 12 semaines d'historique de
// fitness (même fenêtre que l'ancienne instance sur /cycling, voir
// CLAUDE.md "Restructuration complète... Indicateurs Cyclisme") — calculée
// une fois au chargement du module, pas à chaque rendu.
const PMC_NEWEST = format(new Date(), 'yyyy-MM-dd')
const PMC_OLDEST = format(subDays(new Date(), 84), 'yyyy-MM-dd')

// Badge de proximité d'objectif : affiché seulement quand il est vraiment
// utile (la semaine de l'objectif, ou à moins de 3 semaines) — pas sur
// chaque semaine d'un plan de 12+ semaines, qui serait du bruit.
const GOAL_PROXIMITY_DISPLAY_DAYS = 21

// ── Plan — écran de gestion complet (/plan) ─────────────────────────────
//
// Refonte UI/IA (LifeCycle_Pro_UX_Engine_Review.md §3.1/3.5) : extrait du
// Sheet qui vivait jusqu'ici dans training-plan-tab.tsx (voir CLAUDE.md,
// "Refonte UX v2... Plan derrière un bouton Plan comme sur join") — la
// revue externe demande explicitement que Plan devienne sa PROPRE PAGE
// top-level plutôt qu'un modal, donc le Sheet disparaît : ce composant EST
// maintenant le contenu de /app/plan/page.tsx directement. La séance du
// jour (PendingFeedbackBanner/DailyWorkoutTab/PlanNextSessionsList) reste
// sur Aujourd'hui (voir training-plan-tab.tsx, slimmé à cette seule
// responsabilité) — jamais dupliquée ici. Appelle sa PROPRE instance de
// useTrainingPlan() (deuxième listener Firestore indépendant sur
// trainingPlans, même donnée) plutôt que de la recevoir en props depuis un
// parent commun : les deux écrans sont maintenant des ROUTES séparées,
// sans ancêtre React partagé pour threader un seul appel de hook.
//
// ── Mémoire coach (Blessures/Style de vie/Objectifs/Faits retenus) ──────
// Retour utilisateur, capture d'écran du pill-switcher à l'appui : "je
// pense qu'il serait bien de bouger ces data sous Plan." Déménagée depuis
// Coach (menu "Plus", voir CLAUDE.md "Page Coach restructurée"/"Audit UX
// Coach") vers un bouton "Mémoire coach" ici — thématiquement plus proche
// de sa vraie place : Objectifs pilote directement la génération de plan
// (voir "Ajoutez d'abord un objectif..." dans NewPlanForm ci-dessous) et
// les 3 autres sous-onglets alimentent le même buildCoachContext que ce
// plan consomme. CoachMemoryTab est réutilisé tel quel (même composant,
// même logique) — seul son point d'entrée change, dans un Sheet plutôt
// qu'un onglet Coach, même patron que les feuilles de détail du plan
// (plan-week-calendar.tsx : side="bottom", max-h-[85vh]).
export function PlanTab() {
  const {
    activePlan, isLoadingPlan, isGenerating, goals, isLoadingGoals, generate, archivePlan,
    generateWeekSessions, generatingSessionsForWeek, moveSessionDate, adjustSessionForLocation, adjustingLocationKey,
    addStrengthExercise, addStrengthExerciseSet,
    getSessionCompletion, sendSessionToIntervals, sendingSessionKey, canSendToIntervals,
    recalibrateNow, isRecalibrating, activities, athleteFtp,
  } = useTrainingPlan()
  const { user } = useUser()
  // Chantier "ça peut tourner en arrière-plan ?" (background-job-types.ts) —
  // le `useState` local (isGenerating/isRecalibrating/generatingSessionsForWeek)
  // ci-dessus se réinitialise si l'athlète navigue puis revient avant la fin
  // d'une génération ; `isTypeRunning` reste correct dans ce cas puisqu'il
  // lit l'état persisté dans Firestore plutôt qu'un état de composant.
  const { isTypeRunning } = useBackgroundJobs()
  const today = format(new Date(), 'yyyy-MM-dd')
  const upcoming = upcomingGoals(goals, today)
  // Objectifs de qualité (VO2max/grimpeur/sprinteur...) — chantier "Gestion
  // du plan — objectifs multi-saison", Phase C. Jamais une case à cocher
  // (contrairement aux objectifs DATÉS ci-dessous) : ils n'ont pas de date
  // qui pourrait les rendre "hors de propos" pour ce plan précis — ils
  // teintent le focus en continu, donc toujours inclus par construction
  // dès qu'ils existent dans la mémoire du coach.
  const qualityGoals = useMemo(() => goals.filter(isQualityGoal), [goals])

  // Distance réelle à chaque objectif daté — garde-fou déterministe contre
  // le texte "X semaines avant" du modèle, potentiellement faux une fois
  // les vraies dates connues (voir training-plan-types.ts,
  // describeGoalProximity). Même construction que checkGoalTapering
  // (use-training-plan.ts).
  const datedGoalsForTapering = useMemo(
    () => goals.filter((g) => goalAnchorDate(g) != null).map((g) => ({ eventName: g.eventName, anchorDate: goalAnchorDate(g) as string })),
    [goals]
  )

  // Budget kJ / gouverneur de charge interne / PMC — déménagés ici depuis
  // Aujourd'hui (/cycling), voir CLAUDE.md "Restructuration complète...
  // retour utilisateur captures d'écran : en rouge le plan pour le semaine
  // (simplifié)". Lectures depuis le contexte Intervals.icu déjà partagé
  // (aucun nouveau fetch réseau) — même patron que les autres doubles
  // instances de hooks déjà en place entre training-plan-tab.tsx et ce
  // fichier (useTrainingPlan()).
  const athlete = useAthlete()
  const fitness = useFitnessChart(PMC_OLDEST, PMC_NEWEST)
  const governor = useGovernor()

  const trainingPrefs = useTrainingPreferences()
  // Objectifs DATÉS sélectionnés pour ce plan — chantier "Gestion du plan —
  // objectifs multi-saison", Phase C : remplace l'ancien sélecteur à choix
  // unique, pour que le plan puisse périodiser autour de PLUSIEURS objectifs
  // de la saison (voir checkGoalTapering/training-plan-types.ts). Tous les
  // objectifs à venir sont pré-sélectionnés par défaut dès qu'ils se
  // chargent — "planifier sa saison complète" plutôt qu'un objectif isolé —
  // l'athlète peut ensuite décocher un objectif devenu caduc sans le
  // supprimer de sa mémoire coach.
  const [selectedGoalIds, setSelectedGoalIds] = useState<Set<string>>(new Set())
  const goalSelectionInitRef = useRef(false)
  useEffect(() => {
    if (goalSelectionInitRef.current || upcoming.length === 0) return
    goalSelectionInitRef.current = true
    setSelectedGoalIds(new Set(upcoming.map((g) => g.id)))
  }, [upcoming])
  const toggleGoalSelection = (id: string) => {
    setSelectedGoalIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const [weeklyAvailability, setWeeklyAvailability] = useState<number[]>(DEFAULT_WEEKLY_AVAILABILITY)
  const weeklyMinutes = weeklyAvailability.reduce((sum, m) => sum + m, 0)
  const [includeStrength, setIncludeStrength] = useState(false)
  const [strengthMinutes, setStrengthMinutes] = useState(60)
  const [showNewPlanForm, setShowNewPlanForm] = useState(false)
  const [showPlanReasoning, setShowPlanReasoning] = useState(false)
  const [availabilityDialogOpen, setAvailabilityDialogOpen] = useState(false)
  const [isSavingAvailability, setIsSavingAvailability] = useState(false)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const { toast } = useToast()
  const [selectedWeekNumber, setSelectedWeekNumber] = useState<number | null>(null)

  const prefsAppliedRef = useRef(false)
  useEffect(() => {
    if (prefsAppliedRef.current || !trainingPrefs.data) return
    prefsAppliedRef.current = true
    if (trainingPrefs.data.includeStrengthTraining) setIncludeStrength(true)
    if (trainingPrefs.data.strengthWeeklyMinutes) setStrengthMinutes(trainingPrefs.data.strengthWeeklyMinutes)
    if (trainingPrefs.data.weeklyAvailabilityMinutes?.length === 7) setWeeklyAvailability(trainingPrefs.data.weeklyAvailabilityMinutes)
  }, [trainingPrefs.data])

  const handleGenerate = async () => {
    const selectedDatedGoals = upcoming.filter((g) => selectedGoalIds.has(g.id))
    if (selectedDatedGoals.length === 0) return
    // Chantier "ça peut tourner en arrière-plan ?" — la génération peut
    // prendre jusqu'à une minute (plusieurs semaines à composer) ; le dire
    // tout de suite plutôt que de laisser l'athlète fixer le spinner.
    toast({ title: 'Génération lancée', description: 'Vous pouvez naviguer ailleurs — on vous préviendra une fois le plan prêt.' })
    const ok = await generate([...selectedDatedGoals, ...qualityGoals], weeklyMinutes, { include: includeStrength, weeklyMinutes: strengthMinutes })
    if (ok) setShowNewPlanForm(false)
  }

  const handleToggleStrength = (checked: boolean) => {
    setIncludeStrength(checked)
    trainingPrefs.setPreferences({ includeStrengthTraining: checked })
  }
  const handleStrengthMinutesChange = (minutes: number) => {
    setStrengthMinutes(minutes)
    trainingPrefs.setPreferences({ strengthWeeklyMinutes: minutes })
  }
  const week = activePlan ? currentPlanWeek(activePlan.weeks, today) : null

  const handleValidateAvailability = async (next: number[]) => {
    setIsSavingAvailability(true)
    setWeeklyAvailability(next)
    await trainingPrefs.setPreferences({ weeklyAvailabilityMinutes: next })
    if (week) {
      const ok = await generateWeekSessions(week)
      if (ok) {
        toast({ title: 'Disponibilité mise à jour', description: 'Les séances de la semaine ont été recalculées avec cette nouvelle disponibilité.' })
        // Phase D (chantier "Gestion du plan — objectifs multi-saison") —
        // même "validation explicite → régénération → email" que la
        // création/édition d'un plan (use-training-plan.ts) ; jamais pour
        // la branche else ci-dessous (aucune régénération réelle à y
        // signaler). Best-effort, jamais attendu.
        if (user) {
          // `next` (pas `weeklyMinutes`, l'état local pas encore répercuté
          // dans CE rendu — setWeeklyAvailability(next) ci-dessus est
          // asynchrone) pour citer la VRAIE nouvelle disponibilité validée.
          const nextTotal = next.reduce((sum, m) => sum + m, 0)
          void notifyPlanReady(
            user,
            'Votre plan LifeCycle a été mis à jour',
            `La semaine en cours a été recalculée avec votre nouvelle disponibilité (${formatDayMinutes(nextTotal)}/semaine).\n\n` +
              `Ouvrez LifeCycle Pro pour consulter le détail.`
          )
        }
      }
    } else {
      toast({ title: 'Disponibilité mise à jour' })
    }
    setIsSavingAvailability(false)
    setAvailabilityDialogOpen(false)
  }

  const currentWeekCompletions = useMemo(
    () => (week && week.sampleSessions ? week.sampleSessions.map((s, i) => getSessionCompletion(week, s, i)) : []),
    [week, getSessionCompletion]
  )
  // Phase 0 (revue UX/engine §1.1) : préfère la date LIVE de l'objectif le
  // plus proche (déjà calculée ci-dessus pour les cases à cocher) à
  // `activePlan.eventDate` (instantané figé) — voir le commentaire sur
  // computePlanProgress pour le détail complet du bug "J-7 vs 13 jours".
  const planProgress = activePlan
    ? computePlanProgress(activePlan, week, currentWeekCompletions, today, upcoming[0] ? goalAnchorDate(upcoming[0]) : null)
    : null

  useEffect(() => {
    if (selectedWeekNumber != null || !activePlan) return
    setSelectedWeekNumber(week?.weekNumber ?? activePlan.weeks[0]?.weekNumber ?? null)
  }, [activePlan, week, selectedWeekNumber])

  const autoGeneratedRef = useRef<number | null>(null)
  useEffect(() => {
    if (!week || week.sampleSessions || generatingSessionsForWeek != null) return
    if (autoGeneratedRef.current === week.weekNumber) return
    autoGeneratedRef.current = week.weekNumber
    generateWeekSessions(week)
  }, [week, generatingSessionsForWeek, generateWeekSessions])

  const loadProgressionCheck = useMemo(
    () => (activePlan ? checkLoadProgressionWithoutDeload(activePlan.weeks) : null),
    [activePlan]
  )

  const adjustedWeekNumbers = useMemo(() => {
    const set = new Set<number>()
    if (!activePlan?.originalWeeks) return set
    const { weeks, originalWeeks } = activePlan
    for (const w of weeks) {
      const orig = originalWeeks.find((o) => o.weekNumber === w.weekNumber)
      if (orig && (orig.phase !== w.phase || orig.focus !== w.focus || orig.targetWeeklyMinutes !== w.targetWeeklyMinutes)) {
        set.add(w.weekNumber)
      }
    }
    return set
  }, [activePlan])

  const latestRecalibration = activePlan?.recalibrations?.at(-1)
  const currentVerdict = latestRecalibration?.verdict ?? activePlan?.verdict

  const attentionItems = useMemo(
    () => buildPlanAttentionItems(
      {
        verdict: currentVerdict,
        recommendation: latestRecalibration?.recommendation ?? activePlan?.recommendation,
        warnings: latestRecalibration?.risks ?? activePlan?.warnings ?? [],
      },
      loadProgressionCheck
    ),
    [currentVerdict, latestRecalibration, activePlan, loadProgressionCheck]
  )

  const NewPlanForm = (
    <Card className="lc-card">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <Target className="w-4 h-4 text-primary" /> {activePlan ? 'Nouveau plan' : 'Créer un plan'}
        </CardTitle>
        <CardDescription>
          Choisissez un objectif et le temps que vous pouvez consacrer à l&apos;entraînement une semaine normale —
          l&apos;IA construit une périodisation (base → développement → pic → affûtage) jusqu&apos;à cette date.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoadingGoals ? (
          <Skeleton className="h-10 w-full" />
        ) : upcoming.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Ajoutez d&apos;abord un objectif à venir via le bouton &laquo;&nbsp;Mémoire coach&nbsp;&raquo; ci-dessus pour pouvoir générer un plan.
          </p>
        ) : (
          <>
            <div className="space-y-2">
              <Label>Objectifs datés à inclure dans ce plan</Label>
              <div className="space-y-2">
                {upcoming.map((g) => (
                  <div key={g.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`goal-${g.id}`}
                      checked={selectedGoalIds.has(g.id)}
                      onCheckedChange={() => toggleGoalSelection(g.id)}
                    />
                    <Label htmlFor={`goal-${g.id}`} className="font-normal cursor-pointer flex-1 flex items-center gap-2 flex-wrap">
                      <span>{g.eventName} — {format(new Date(`${g.eventDate}T00:00:00`), 'dd MMM yyyy', { locale: fr })}</span>
                      <Badge variant="outline" className="text-xs">{GOAL_KIND_LABELS[resolvedGoalKind(g)]}</Badge>
                    </Label>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Le plan couvrira jusqu&apos;au plus lointain objectif sélectionné (plafonné à ~6 mois) — l&apos;IA
                affûte avant chacun plutôt qu&apos;un seul pic en fin de plan.
              </p>
              {qualityGoals.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {qualityGoals.length} objectif{qualityGoals.length > 1 ? 's' : ''} de qualité (
                  {qualityGoals.map((g) => QUALITY_FOCUS_LABELS[g.qualityFocus ?? 'vo2max']).join(', ')}) influenceront aussi
                  le contenu du plan en continu.
                </p>
              )}
            </div>
            <div className="p-3 rounded-xl bg-muted/50 border border-border/50 flex items-center justify-between gap-3 flex-wrap">
              <p className="text-xs text-muted-foreground">
                Disponibilité hebdomadaire réglée via le bouton « Disponibilité » ci-dessus — l&apos;IA
                distribue les séances type sur les jours où vous avez le plus de temps, plutôt qu&apos;un étalement
                mécanique.
              </p>
              <span className="text-xs font-data font-semibold shrink-0">{formatDayMinutes(weeklyMinutes)}/semaine</span>
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Checkbox id="include-strength" checked={includeStrength} onCheckedChange={(c) => handleToggleStrength(c === true)} />
                <Label htmlFor="include-strength" className="font-normal cursor-pointer">
                  Inclure des séances de musculation en complément
                </Label>
              </div>
              {includeStrength && (
                <div className="space-y-2 max-w-[220px] pl-6">
                  <Label htmlFor="strength-minutes">Volume musculation hebdo (min)</Label>
                  <Input
                    id="strength-minutes"
                    type="number"
                    min={15}
                    max={360}
                    step={15}
                    value={strengthMinutes}
                    onChange={(e) => handleStrengthMinutesChange(Number(e.target.value))}
                  />
                  <p className="text-xs text-muted-foreground">
                    Volume additionnel, séparé du volume vélo ci-dessus — travail de force lourd en complément, jamais à la place d&apos;une séance vélo clé.
                  </p>
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <Button onClick={handleGenerate} disabled={isGenerating || isTypeRunning('plan-create') || selectedGoalIds.size === 0} className="gap-2">
                {(isGenerating || isTypeRunning('plan-create')) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                Générer le plan
              </Button>
              {activePlan && (
                <Button variant="outline" onClick={() => setShowNewPlanForm(false)}>Annuler</Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )

  if (isLoadingPlan) return <Skeleton className="h-64 w-full rounded-2xl" />

  const availabilityDialog = (
    <PlanAvailabilityDialog
      open={availabilityDialogOpen}
      onOpenChange={setAvailabilityDialogOpen}
      committedAvailability={weeklyAvailability}
      onValidate={handleValidateAvailability}
      isSaving={isSavingAvailability}
    />
  )

  const memorySheet = (
    <Sheet open={memoryOpen} onOpenChange={setMemoryOpen}>
      <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto rounded-t-3xl">
        <SheetHeader className="text-left mb-3">
          <SheetTitle>Mémoire coach</SheetTitle>
        </SheetHeader>
        <CoachMemoryTab governorStatus={governor.status} />
      </SheetContent>
    </Sheet>
  )

  const memoryButton = (
    <Button variant="outline" size="sm" onClick={() => setMemoryOpen(true)} className="gap-2">
      <BrainCircuit className="w-4 h-4" /> Mémoire coach
    </Button>
  )

  // Budget kJ / gouverneur / PMC — ni l'un ni l'autre ne dépend d'un plan
  // actif (ils tournaient déjà sans condition de plan sur /cycling avant
  // ce déménagement), donc rendus dans les DEUX branches ci-dessous (plan
  // actif ou formulaire "Nouveau plan"/aucun plan).
  const metricsSection = (
    <>
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <KJBudgetWidget governorStatus={governor.status} />
        <GovernorWidget />
      </section>
      <PmcTab isConfigured={athlete.isConfigured} athleteLoading={athlete.isLoading} fitness={fitness} />
    </>
  )

  if (!activePlan || showNewPlanForm) {
    return (
      <div className="space-y-6">
        <div className="flex justify-end gap-2">
          {memoryButton}
          <Button variant="outline" size="sm" onClick={() => setAvailabilityDialogOpen(true)} className="gap-2">
            <CalendarClock className="w-4 h-4" /> Disponibilité
          </Button>
        </div>
        {availabilityDialog}
        {memorySheet}
        {!canSendToIntervals && (
          <IntervalsOnboardingNotice message="Intervals.icu non connecté — le plan peut se générer, mais les séances ne pourront pas être envoyées sur votre calendrier." />
        )}
        {NewPlanForm}
        {!activePlan && (
          <EmptyState
            icon={Target}
            title="Aucun plan actif"
            description="Générez un plan pour donner un cap sur plusieurs semaines à la proposition du jour."
          />
        )}
        {metricsSection}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {availabilityDialog}
      {memorySheet}
      <Card className="lc-card">
        <CardHeader className="flex flex-row items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            {planProgress && (
              <RingGauge percent={planProgress.weekCompletionPercent ?? 0} color="hsl(var(--primary))" trackColor="hsl(var(--border))" size={56} strokeWidth={6}>
                <span className="text-xs font-bold font-data">
                  {planProgress.weekCompletionPercent != null ? `${planProgress.weekCompletionPercent}%` : '—'}
                </span>
              </RingGauge>
            )}
            <div>
              <CardTitle className="text-lg">{activePlan.name}</CardTitle>
              <CardDescription>
                {activePlan.eventName} — {format(new Date(`${activePlan.eventDate}T00:00:00`), 'dd MMMM yyyy', { locale: fr })}
                {' · '}{activePlan.weeks.length} semaines
              </CardDescription>
              {planProgress && (
                <p className="text-xs text-muted-foreground mt-1">
                  {planProgress.daysRemaining >= 0
                    ? `${planProgress.daysRemaining} jour${planProgress.daysRemaining === 1 ? '' : 's'} avant l'objectif`
                    : `Objectif dépassé de ${Math.abs(planProgress.daysRemaining)} jour${Math.abs(planProgress.daysRemaining) === 1 ? '' : 's'}`}
                  {planProgress.weekCompletionPercent != null && ` · ${planProgress.sessionsDone}/${planProgress.sessionsTotal} séances cette semaine`}
                </p>
              )}
            </div>
          </div>
          <div className="flex gap-2 flex-wrap">
            {memoryButton}
            <Button variant="outline" size="sm" onClick={() => setAvailabilityDialogOpen(true)} className="gap-2">
              <CalendarClock className="w-4 h-4" /> Disponibilité
            </Button>
            <Button variant="outline" size="sm" onClick={recalibrateNow} disabled={isRecalibrating || isTypeRunning('recalibration')} className="gap-2">
              {(isRecalibrating || isTypeRunning('recalibration')) ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              Recalibrer
            </Button>
            <Button variant="outline" size="sm" onClick={() => setShowNewPlanForm(true)} className="gap-2">
              <Sparkles className="w-4 h-4" /> Nouveau plan
            </Button>
            <Button variant="ghost" size="sm" onClick={() => archivePlan(activePlan.id)} className="gap-2 text-muted-foreground">
              <Archive className="w-4 h-4" /> Archiver
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex items-start gap-3 flex-wrap">
            {(activePlan.summary || (activePlan.reasons && activePlan.reasons.length > 0)) && (
              <Collapsible open={showPlanReasoning} onOpenChange={setShowPlanReasoning} className="flex-1 min-w-[160px]">
                <CollapsibleTrigger asChild>
                  <button className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors">
                    Pourquoi ce plan ?
                    <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', showPlanReasoning && 'rotate-180')} />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-2 space-y-3">
                  <p className="text-xs text-muted-foreground/70">
                    Plan créé la semaine du {format(new Date(`${activePlan.startDate}T00:00:00`), 'dd MMM yyyy', { locale: fr })}
                  </p>
                  {activePlan.summary && (
                    <p className="text-sm text-muted-foreground leading-relaxed">{activePlan.summary}</p>
                  )}
                  {activePlan.reasons && activePlan.reasons.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                        Motif de ce plan
                      </p>
                      <ul className="space-y-1.5">
                        {activePlan.reasons.map((r, i) => (
                          <li key={i} className="flex items-start gap-1.5 text-sm text-muted-foreground">
                            <span className="mt-1.5 w-1 h-1 rounded-full bg-muted-foreground/50 shrink-0" />
                            <span className="flex-1">{r.detail}</span>
                            <SourceCitation ruleIds={[r.rule]} label="Voir la règle citée" className="shrink-0 mt-0.5" />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </CollapsibleContent>
              </Collapsible>
            )}
            <PlanAttentionBadge items={attentionItems} />
          </div>
        </CardContent>
      </Card>

      <Card className="lc-card">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Phases</CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <PlanPhaseBar weeks={activePlan.weeks} currentWeekNumber={week?.weekNumber ?? null} />
          <PlanVolumeChart weeks={activePlan.weeks} currentWeekNumber={week?.weekNumber ?? null} />
          <div className="h-4" />
          <PlanOverviewGrid
            weeks={activePlan.weeks}
            selectedWeekNumber={selectedWeekNumber}
            onSelectWeek={setSelectedWeekNumber}
            getCompletion={(w, session, index) => getSessionCompletion(w, session, index)}
            todayIso={today}
            renderExpanded={(w) => (
          <div className="rounded-xl border border-border bg-card/40 p-3 space-y-3">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-sm font-medium">S{w.weekNumber}</span>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">
                    {format(new Date(`${w.startDate}T00:00:00`), 'dd MMM', { locale: fr })}
                  </span>
                  <Badge variant="outline" className={cn('text-xs', PHASE_BADGE_CLASS[w.phase])}>{PHASE_LABELS[w.phase]}</Badge>
                  {(() => {
                    const proximity = nearestGoalProximityForWeek(w, datedGoalsForTapering)
                    if (!proximity || (proximity.relation !== 'during' && proximity.days > GOAL_PROXIMITY_DISPLAY_DAYS)) return null
                    return (
                      <Badge variant="outline" className="text-xs whitespace-nowrap" title={`Distance réelle calculée depuis les dates du plan — indépendante du texte ci-dessous.`}>
                        {proximity.label}
                      </Badge>
                    )
                  })()}
                  {week?.weekNumber === w.weekNumber && (
                    <Badge variant="secondary" className="text-xs">Semaine actuelle</Badge>
                  )}
                  {adjustedWeekNumbers.has(w.weekNumber) && (
                    <Badge variant="outline" className="text-xs gap-0.5 text-primary border-primary/30" title="Recalibrée depuis le plan d'origine — voir le journal ci-dessous">
                      <RefreshCw className="w-2.5 h-2.5" /> ajustée
                    </Badge>
                  )}
                </div>
                <p className="text-sm text-muted-foreground mt-0.5">{w.focus}</p>
                {w.notes && <p className="text-xs text-muted-foreground/80 mt-0.5">{w.notes}</p>}
              </div>
              <div className="text-right shrink-0">
                <p className="text-sm font-medium whitespace-nowrap">{Math.round(w.targetWeeklyMinutes / 60 * 10) / 10}h</p>
                {w.targetStrengthMinutes != null && (
                  <p className="text-xs text-muted-foreground whitespace-nowrap">+ {Math.round(w.targetStrengthMinutes / 60 * 10) / 10}h muscu</p>
                )}
              </div>
            </div>
            <PlanWeekCalendar
              week={w}
              isGenerating={generatingSessionsForWeek === w.weekNumber || isTypeRunning('week-sessions')}
              sendingSessionKey={sendingSessionKey}
              canSendToIntervals={canSendToIntervals}
              onRegenerate={() => {
                // Chantier "ça peut tourner en arrière-plan ?" — jusqu'à 3
                // appels IA en cascade (retry S05), la plus lente des 5
                // générations couvertes.
                toast({ title: 'Régénération lancée', description: 'Vous pouvez naviguer ailleurs — on vous préviendra une fois les séances prêtes.' })
                void generateWeekSessions(w)
              }}
              onSend={(session, index, dateId) => sendSessionToIntervals(session, w.weekNumber, index, dateId)}
              onMoveDate={(index, newDate) => moveSessionDate(w.weekNumber, index, newDate)}
              getCompletion={(session, index) => getSessionCompletion(w, session, index)}
              activities={activities}
              athleteFtp={athleteFtp}
              adjustingLocationKey={adjustingLocationKey}
              onAdjustLocation={(index, targetLocation) => adjustSessionForLocation(w.weekNumber, index, targetLocation)}
              onAddExercise={(index, exercise) => addStrengthExercise(w.weekNumber, index, exercise)}
              onAddExerciseSet={(index, exerciseIndex) => addStrengthExerciseSet(w.weekNumber, index, exerciseIndex)}
            />
          </div>
            )}
          />
        </CardContent>
      </Card>

      {activePlan.weeks.some((w) => w.startDate <= today && (w.sampleSessions?.length ?? 0) > 0) && (
        <Card className="lc-card">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Prévu vs réalisé</CardTitle>
            <CardDescription>Adhérence au plan, semaine par semaine.</CardDescription>
          </CardHeader>
          <CardContent>
            <PlanAdherenceChart weeks={activePlan.weeks} getCompletion={(w, s, i) => getSessionCompletion(w, s, i)} todayIso={today} />
          </CardContent>
        </Card>
      )}

      {activePlan.recalibrations && activePlan.recalibrations.length > 0 && (
        <Card className="lc-card">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <History className="w-4 h-4 text-primary" /> Journal du plan
            </CardTitle>
            <CardDescription>
              Le plan se recalibre automatiquement à la fin de chaque semaine, en comparant le volume réellement
              réalisé au volume ciblé — chaque ajustement est expliqué ci-dessous. Les semaines déjà passées ne
              sont jamais retouchées.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {[...activePlan.recalibrations].reverse().map((entry, i) => (
              <div key={i} className={cn('space-y-3', i > 0 && 'pt-5 border-t border-border')}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    {format(new Date(`${entry.date}T00:00:00`), 'dd MMM yyyy', { locale: fr })} — après la semaine {entry.throughWeekNumber}
                  </p>
                  {entry.verdict !== 'ok' && (
                    <Badge variant="outline" className={cn('text-xs gap-1', entry.verdict === 'block' ? 'text-destructive border-destructive/30' : 'text-yellow-600 border-yellow-500/30')}>
                      <ShieldAlert className="w-2.5 h-2.5" /> {entry.verdict === 'block' ? 'Bloquant' : 'Réserve'}
                    </Badge>
                  )}
                </div>
                <p className="text-sm text-muted-foreground leading-relaxed">{entry.summary}</p>

                {(entry.strengths.length > 0 || entry.risks.length > 0) && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {entry.strengths.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-green-600 flex items-center gap-1.5">
                          <TrendingUp className="w-3.5 h-3.5" /> Points forts
                        </p>
                        <ul className="text-xs space-y-1 text-muted-foreground list-disc pl-4">
                          {entry.strengths.map((s, si) => <li key={si}>{s}</li>)}
                        </ul>
                      </div>
                    )}
                    {entry.risks.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-orange-600 flex items-center gap-1.5">
                          <ShieldQuestion className="w-3.5 h-3.5" /> Risques pour l&apos;objectif
                        </p>
                        <ul className="text-xs space-y-1 text-muted-foreground list-disc pl-4">
                          {entry.risks.map((r, ri) => <li key={ri}>{r}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {entry.reasons.length > 0 && (
                  <ul className="space-y-1.5">
                    {entry.reasons.map((r, ri) => (
                      <li key={ri} className="flex items-start gap-1.5 text-sm text-muted-foreground">
                        <span className="mt-1.5 w-1 h-1 rounded-full bg-muted-foreground/50 shrink-0" />
                        <span className="flex-1">{r.detail}</span>
                        <SourceCitation ruleIds={[r.rule]} label="Voir la règle citée" className="shrink-0 mt-0.5" />
                      </li>
                    ))}
                  </ul>
                )}
                {entry.changes.length === 0 ? (
                  <p className="text-xs text-muted-foreground italic">Aucun changement — le plan initial restait adapté.</p>
                ) : (
                  <div className="space-y-2">
                    {entry.changes.map((c) => (
                      <div key={c.weekNumber} className="flex items-center gap-2 flex-wrap text-xs p-2.5 rounded-lg bg-muted/40 border border-border">
                        <span className="font-medium shrink-0">S{c.weekNumber}</span>
                        <span className="text-muted-foreground line-through">
                          {PHASE_LABELS[c.before.phase]} · {c.before.focus} · {Math.round(c.before.targetWeeklyMinutes / 60 * 10) / 10}h
                          {c.before.targetStrengthMinutes != null && ` + ${Math.round(c.before.targetStrengthMinutes / 60 * 10) / 10}h muscu`}
                        </span>
                        <span className="text-muted-foreground">→</span>
                        <span className="text-foreground font-medium">
                          {PHASE_LABELS[c.after.phase]} · {c.after.focus} · {Math.round(c.after.targetWeeklyMinutes / 60 * 10) / 10}h
                          {c.after.targetStrengthMinutes != null && ` + ${Math.round(c.after.targetStrengthMinutes / 60 * 10) / 10}h muscu`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {metricsSection}
    </div>
  )
}
