"use client"

// ── Widget partagé "générations IA en arrière-plan" — chantier "ça peut
// tourner en arrière-plan ?" (voir background-job-types.ts). Monté UNE
// SEULE FOIS, dans AppNavigation (sidebar.tsx) — comme le bouton flottant
// Stella — pour rester visible depuis n'importe quel écran authentifié,
// pas seulement celui qui a déclenché la génération.
//
// Invisible tant qu'il n'y a rien à dire (aucun job en cours, aucun échec
// à signaler) — jamais un badge "0" qui encombrerait l'interface pour
// rien.

import { useEffect, useState } from 'react'
import { Loader2, AlertTriangle, X, Sparkles } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { fr } from 'date-fns/locale'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { useBackgroundJobs } from './use-background-jobs'
import { isBackgroundJobStale, type BackgroundJob } from './background-job-types'

const JOB_TYPE_LABEL: Record<BackgroundJob['type'], string> = {
  'plan-create': 'Plan',
  'week-sessions': 'Semaine',
  recalibration: 'Recalibration',
  'daily-workout': 'Séance du jour',
  'daily-workout-strength': 'Séance de musculation',
  'ride-analysis': 'Analyse de sortie',
}

export function BackgroundJobsIndicator() {
  const { jobs, dismissJob } = useBackgroundJobs()
  // Rafraîchit le texte "depuis Xs"/le calcul de péremption sans attendre
  // qu'un autre événement ne redéclenche un rendu — 15s suffit, aucun
  // besoin de précision à la seconde pour ce widget.
  const [nowIso, setNowIso] = useState(() => new Date().toISOString())
  useEffect(() => {
    const id = setInterval(() => setNowIso(new Date().toISOString()), 15000)
    return () => clearInterval(id)
  }, [])

  if (jobs.length === 0) return null

  const activeJobs = jobs.filter((j) => j.status === 'running' && !isBackgroundJobStale(j, nowIso))
  const attentionJobs = jobs.filter((j) => j.status === 'error' || (j.status === 'running' && isBackgroundJobStale(j, nowIso)))

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Générations IA en arrière-plan"
          className="fixed z-40 top-3 right-3 md:top-4 md:right-4 h-9 px-3 rounded-full flex items-center gap-1.5 shadow-lg shadow-black/10 bg-card border border-border text-xs font-medium"
        >
          {attentionJobs.length > 0 ? (
            <AlertTriangle className="w-3.5 h-3.5 text-destructive" />
          ) : (
            <Loader2 className="w-3.5 h-3.5 text-primary animate-spin" />
          )}
          <span className="font-data">{jobs.length}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        {activeJobs.length > 0 && (
          <p className="text-xs text-muted-foreground flex items-start gap-1.5">
            <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5 text-primary" />
            Vous pouvez naviguer librement pendant que ça tourne — on vous préviendra une fois prêt.
          </p>
        )}
        <ul className="space-y-2">
          {jobs.map((job) => {
            const stale = job.status === 'running' && isBackgroundJobStale(job, nowIso)
            return (
              <li key={job.id} className="flex items-start gap-2 text-sm">
                {job.status === 'error' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-destructive" />
                ) : stale ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
                ) : (
                  <Loader2 className="w-4 h-4 shrink-0 mt-0.5 text-primary animate-spin" />
                )}
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{job.label || JOB_TYPE_LABEL[job.type]}</p>
                  <p className="text-xs text-muted-foreground">
                    {job.status === 'error'
                      ? job.error || 'Échec'
                      : stale
                        ? 'Probablement interrompue (onglet fermé ?)'
                        : `En cours depuis ${formatDistanceToNow(new Date(job.startedAt), { locale: fr })}`}
                  </p>
                </div>
                {(job.status === 'error' || stale) && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    aria-label="Fermer"
                    onClick={() => dismissJob(job.id)}
                  >
                    <X className="w-3.5 h-3.5" />
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
