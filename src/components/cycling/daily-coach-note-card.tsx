"use client"

// ── Bilan coach du jour ──────────────────────────────────────────────────
//
// Retour utilisateur, verbatim : "The agent should coach the user telling
// him if there are issues with his plan or current activities." Posé une
// fois par jour par le MÊME appel IA que l'ajustement de la fenêtre
// glissante (voir le commentaire sur TrainingPlanDoc.dailyCoachNote et
// l'effet "rollingWindowAdjustment", use-training-plan.ts) — jamais un
// deuxième appel IA juste pour ce texte, ce flow produit déjà
// verdict/summary/recommendation (contrat de sortie coach).
//
// Même vocabulaire visuel que "Journal du plan" (plan-tab.tsx) pour le
// badge de verdict (destructive si "block", ambre si "warn") — pas une
// deuxième palette pour la même notion.

import { Sparkles, ShieldAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { TrainingPlanDoc } from './use-training-plan'

export function DailyCoachNoteCard({ note }: { note: NonNullable<TrainingPlanDoc['dailyCoachNote']> }) {
  return (
    <div className="lc-card p-4 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-primary" /> Bilan du coach
        </p>
        {note.verdict !== 'ok' && (
          <Badge
            variant="outline"
            className={cn('text-xs gap-1', note.verdict === 'block' ? 'text-destructive border-destructive/30' : 'text-yellow-600 border-yellow-500/30')}
          >
            <ShieldAlert className="w-2.5 h-2.5" /> {note.verdict === 'block' ? 'Bloquant' : 'À surveiller'}
          </Badge>
        )}
      </div>
      <p className="text-sm text-muted-foreground leading-relaxed">{note.summary}</p>
      {note.recommendation && <p className="text-sm font-medium">→ {note.recommendation}</p>}
    </div>
  )
}
