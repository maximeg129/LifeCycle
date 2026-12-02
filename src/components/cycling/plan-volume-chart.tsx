"use client"

// ── <PlanVolumeChart> — hauteur de volume par semaine, pour TOUT le plan ──
//
// Retour utilisateur : "je voudrais que le plan entier soit préparé
// d'avance, peut-être par objectif de semaine, pour qu'on voie quand c'est
// fort volume, faible volume etc." Le volume par semaine est en réalité
// déjà généré pour TOUT le plan dès sa création — trainingPlanGeneration
// produit `targetWeeklyMinutes` pour les `weekCount` semaines en un seul
// appel (voir training-plan-generation-flow.ts), jamais semaine par
// semaine comme le contenu détaillé des séances (sampleSessions, lui bien
// généré paresseusement — voir "vue calendrier v2", CLAUDE.md). Ce chiffre
// était déjà affiché, mais seulement en petit texte ("Heures") sur chaque
// ligne de PlanOverviewGrid — rien n'en montrait la FORME d'un coup
// d'œil. PlanPhaseBar (juste au-dessus dans plan-tab.tsx) donne déjà la
// couleur de phase par semaine ; ce graphe ajoute la hauteur réelle,
// normalisée sur le MAX de volume du plan — même palette SEGMENT_COLOR,
// jamais une deuxième légende.

import { SEGMENT_COLOR } from './plan-phase-bar'
import type { PlanWeek } from './training-plan-types'

interface Props {
  weeks: PlanWeek[]
  currentWeekNumber: number | null
}

export function PlanVolumeChart({ weeks, currentWeekNumber }: Props) {
  if (weeks.length === 0) return null
  // Jamais 0 comme diviseur — un plan tout juste créé où l'IA aurait
  // renvoyé 0 partout (cas dégénéré) afficherait alors des barres plates
  // plutôt qu'une division par zéro.
  const maxMinutes = Math.max(...weeks.map((w) => w.targetWeeklyMinutes), 1)

  return (
    <div className="flex items-end gap-[3px] w-full" style={{ height: 48 }}>
      {weeks.map((week) => {
        const isCurrent = week.weekNumber === currentWeekNumber
        // Plancher à 4% — une semaine recovery à volume très bas (mais réel)
        // reste visible plutôt que de s'aplatir à ~0px, même convention que
        // workoutProfileBars (plan-calendar-types.ts).
        const heightPct = Math.max(4, Math.round((week.targetWeeklyMinutes / maxMinutes) * 100))
        return (
          <div
            key={week.weekNumber}
            className="flex-1 min-w-0 rounded-t-[3px] shrink-0"
            style={{
              height: `${heightPct}%`,
              backgroundColor: SEGMENT_COLOR[week.phase],
              // La semaine en cours se détache des autres par un contour,
              // pas une couleur à part — la couleur reste celle de sa phase.
              outline: isCurrent ? '2px solid hsl(var(--foreground))' : 'none',
              outlineOffset: isCurrent ? 1 : undefined,
            }}
            title={`S${week.weekNumber} — ${Math.round((week.targetWeeklyMinutes / 60) * 10) / 10}h`}
          />
        )
      })}
    </div>
  )
}
