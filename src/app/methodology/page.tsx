"use client"

// ── Méthodologie & sources ────────────────────────────────────────────────
//
// Retour utilisateur : "il serait bien de créer une page sur le site pour
// expliquer nos sources documentées, études, papiers utilisés pour
// développer le plan d'entraînement et comment la mécanique globale
// fonctionne ; cette page devrait être mise à jour à chaque fois qu'on
// change les mécaniques de notre système."
//
// Deux parties, volontairement traitées différemment pour que cette
// obligation de mise à jour reste tenable dans le temps :
// - "Comment le plan est construit" (prose) — reflète la mécanique réelle du
//   pipeline (voir CLAUDE.md pour l'historique complet des chantiers qui
//   l'ont façonnée). DOIT être retouchée à la main chaque fois qu'un
//   chantier change structurellement ce pipeline — même discipline que la
//   documentation déjà tenue dans CLAUDE.md, juste réécrite pour un lecteur
//   athlète plutôt que pour un futur agent.
// - Règles/références/constantes — lues EN DIRECT depuis
//   src/domain/cycling/evidence/ (RULES/REFERENCES/constants.ts), jamais un
//   texte dupliqué à la main (même principe que SourceCitation,
//   coach/source-citation.tsx) : si une règle ou une référence change dans
//   le code, cette page le reflète automatiquement, sans édition manuelle.
//   Seule la LISTE des constantes nommées (un import explicite, pas un
//   Record itérable) a besoin d'être retouchée quand une nouvelle constante
//   nommée est ajoutée à constants.ts.
//
// Pas dans navItems (même statut que /lifestyle, /finance, /onboarding) —
// accessible depuis la carte "Autres modules" de /settings.

import Link from 'next/link'
import {
  ArrowLeft,
  BookOpenCheck,
  Workflow,
  ShieldAlert,
  FlaskConical,
  Calculator,
  ExternalLink,
  CircleHelp,
} from 'lucide-react'
import { AppNavigation } from '@/components/layout/sidebar'
import { AuthGuard } from '@/components/layout/auth-guard'
import { PageHeader } from '@/components/ui/page-header'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '@/components/ui/accordion'
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from '@/components/ui/table'
import { RULES, type CoachRule } from '@/domain/cycling/evidence/rules'
import { REFERENCES } from '@/domain/cycling/evidence/references'
import {
  IMPULSE_RESPONSE_WINDOWS,
  GOVERNOR_BASELINE_WINDOW,
  KJ_DURABILITY_THRESHOLDS,
  RIEGEL_VALIDITY_DOMAIN,
  CARB_INTAKE_GUIDANCE,
  KJ_TARGET_NUDGE,
  TEN_HAAF_COEFFICIENTS,
  W_PRIME_RECONSTITUTION_CONSTANT,
  RIEGEL_CYCLING_FATIGUE_EXPONENT,
  type Constant,
} from '@/domain/cycling/evidence/constants'

const SCOPE_LABELS: Record<CoachRule['scope'], string> = {
  interpretation: "Interprétation des indicateurs (comment lire une donnée)",
  'plan-validation': "Validation du plan (grille S05 et contrôles de cohérence)",
  'session-arbitration': "Arbitrage de la séance du jour et ajustement des 7 prochains jours",
  'ride-analysis': "Analyse d'une sortie terminée",
  'red-flag': "Signaux d'alerte (abandon de l'optimisation)",
  'forbidden-claim': 'Affirmations interdites',
}

const SCOPE_ORDER: CoachRule['scope'][] = [
  'interpretation',
  'plan-validation',
  'session-arbitration',
  'ride-analysis',
  'red-flag',
  'forbidden-claim',
]

function RuleRow({ rule }: { rule: CoachRule }) {
  return (
    <div className="py-3 border-b border-border last:border-0 space-y-1.5">
      <div className="flex items-start gap-2 flex-wrap">
        <div className="flex gap-1 flex-wrap">
          {rule.convention ? (
            <Badge variant="secondary" className="text-xs font-normal shrink-0">
              convention produit
            </Badge>
          ) : (
            rule.refs.map((refId) => (
              <Badge key={refId} variant="outline" className="text-xs font-data font-normal shrink-0">
                {refId}
              </Badge>
            ))
          )}
        </div>
        <p className="text-sm flex-1 min-w-[200px]">{rule.statement}</p>
      </div>
    </div>
  )
}

interface NamedConstant {
  label: string
  constant: Constant<unknown>
}

const NAMED_CONSTANTS: NamedConstant[] = [
  { label: 'Fenêtres fitness/fatigue (CTL/ATL)', constant: IMPULSE_RESPONSE_WINDOWS },
  { label: 'Fenêtre de ligne de base du gouverneur de charge', constant: GOVERNOR_BASELINE_WINDOW },
  { label: 'Paliers de durabilité (budget kJ/kg)', constant: KJ_DURABILITY_THRESHOLDS },
  { label: "Domaine de validité de l'indice Riegel", constant: RIEGEL_VALIDITY_DOMAIN },
  { label: 'Repères glucides à l\'effort', constant: CARB_INTAKE_GUIDANCE },
  { label: 'Progression du budget kJ cible', constant: KJ_TARGET_NUDGE },
  { label: 'Coefficients Ten-Haaf (métabolisme de base)', constant: TEN_HAAF_COEFFICIENTS },
  { label: "Constante de reconstitution de W′", constant: W_PRIME_RECONSTITUTION_CONSTANT },
  { label: 'Exposant de fatigue Riegel (vélo)', constant: RIEGEL_CYCLING_FATIGUE_EXPONENT },
]

function formatConstantValue(value: unknown): string {
  if (typeof value === 'object' && value != null) {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ')
  }
  return String(value)
}

function ConstantRow({ item }: { item: NamedConstant }) {
  const { label, constant } = item
  return (
    <TableRow>
      <TableCell className="font-medium align-top">{label}</TableCell>
      <TableCell className="align-top">
        {constant.status === 'sourced' && <Badge className="bg-primary/10 text-primary border-0">sourcée</Badge>}
        {constant.status === 'convention' && <Badge variant="secondary">convention</Badge>}
        {constant.status === 'pending' && <Badge variant="destructive">en attente</Badge>}
      </TableCell>
      <TableCell className="align-top font-data text-xs">
        {constant.status === 'pending' ? '—' : formatConstantValue(constant.value)}
      </TableCell>
      <TableCell className="align-top text-xs text-muted-foreground">
        {constant.status === 'sourced' && (
          <>
            {constant.refs.join(', ')}
            {constant.note ? ` — ${constant.note}` : ''}
          </>
        )}
        {constant.status === 'convention' && constant.justification}
        {constant.status === 'pending' && `À extraire de : ${constant.sourceToConsult}`}
      </TableCell>
    </TableRow>
  )
}

export default function MethodologyPage() {
  const sourcedRefCount = Object.keys(REFERENCES).length
  const sortedRefs = Object.values(REFERENCES).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))

  return (
    <AuthGuard>
      <div className="min-h-screen bg-background pb-20 md:pb-0 md:pl-64">
        <AppNavigation />

        <main className="p-4 md:p-8 max-w-4xl mx-auto space-y-6">
          <Link href="/settings" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors">
            <ArrowLeft className="w-4 h-4" />
            Réglages
          </Link>

          <PageHeader
            category="Transparence"
            title="Méthodologie & sources"
            description={`Comment le coach IA décide, et sur quelles ${sourcedRefCount} références scientifiques il s'appuie — mise à jour chaque fois que la mécanique change.`}
          />

          {/* ── Comment le plan est construit ─────────────────────────── */}
          <Card className="lc-card">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center shrink-0">
                  <Workflow className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <CardTitle className="text-base font-semibold">Comment le plan est construit</CardTitle>
                  <CardDescription className="text-sm">Deux entrées, un cerveau IA encadré par des garde-fous déterministes.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div>
                <p className="font-medium mb-1">1. Deux sources d&apos;entrée</p>
                <p className="text-muted-foreground">
                  Ce que l&apos;app sait déjà (forme CTL/ATL/TSB, récupération fusionnée Intervals.icu + saisie
                  manuelle, mémoire coach — objectifs/blessures/style de vie, bibliothèque de sources, et un
                  résumé agrégé de vos ~90 derniers jours de sorties réelles — volume, tendance, répartition
                  par zone d&apos;intensité, RPE moyen) et ce que vous choisissez explicitement (objectifs datés
                  sélectionnés pour ce plan, disponibilité hebdomadaire par jour).
                </p>
              </div>
              <div>
                <p className="font-medium mb-1">2. Mécanique déterministe, avant l&apos;IA</p>
                <p className="text-muted-foreground">
                  Les dates de chaque semaine du plan (lundi à dimanche) sont calculées par une simple
                  arithmétique de calendrier — jamais confiées au modèle, qui n&apos;a aucun jugement à porter
                  sur un calcul de dates.
                </p>
              </div>
              <div>
                <p className="font-medium mb-1">3. Le cerveau IA — périodisation</p>
                <p className="text-muted-foreground">
                  Un seul appel IA attribue phase (base/build/peak/taper/recovery), focus et volume cible à
                  chaque semaine de tout le plan, en tenant compte de tous les objectifs sélectionnés
                  (affûtage avant chaque échéance datée, reconstruction entre deux) ET de votre historique
                  récent réel : la semaine 1 part de votre volume réellement roulé ces 90 derniers jours
                  plutôt que de sauter directement à la disponibilité visée, et une progression déjà en
                  cours ou une intensité récente faible ajustent la montée en charge proposée. Le contenu
                  détaillé d&apos;une semaine (les séances concrètes) n&apos;est lui composé qu&apos;à la demande, une
                  semaine à la fois — jamais tout le plan d&apos;un coup, pour ne jamais multiplier les appels
                  IA inutiles.
                </p>
              </div>
              <div>
                <p className="font-medium mb-1">4. Garde-fous déterministes, après l&apos;IA</p>
                <p className="text-muted-foreground">
                  Un repère de test FTP est recommandé automatiquement sur la première semaine base/build
                  éligible (jamais confié au modèle) ; un contrôle vérifie qu&apos;une semaine d&apos;affûtage précède
                  bien chaque objectif daté ; un jour de semaine mentionné par erreur dans un titre de séance
                  est retiré avant affichage. Une règle de prompt seule n&apos;est jamais considérée comme une
                  garantie dans cette app — chaque règle importante a aussi son contrôle mécanique.
                </p>
              </div>
              <div>
                <p className="font-medium mb-1">5. Ajustement quotidien des 7 prochains jours</p>
                <p className="text-muted-foreground">
                  Une fois par jour, un second appel IA relit les séances vélo déjà prévues dans la fenêtre
                  glissante des 7 prochains jours à la lumière de la récupération réelle (sommeil, HRV, FC
                  repos, readiness, charge récente), de la météo réelle (si un lieu habituel est renseigné
                  dans Réglages) et des objectifs qui tombent dans cette fenêtre — et peut réajuster le jour
                  et/ou le contenu d&apos;une séance en conséquence. La musculation et les séances déjà
                  réalisées ou manquées restent toujours hors de portée de ce mécanisme.
                </p>
              </div>
            </CardContent>
          </Card>

          {/* ── Principes directeurs ──────────────────────────────────── */}
          <Card className="lc-card">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <CardTitle className="text-base font-semibold">Discipline de fond</CardTitle>
                  <CardDescription className="text-sm">Trois règles qui gouvernent tout le reste de cette page.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              <p>• Aucun chiffre n&apos;est jamais inventé : une donnée manquante s&apos;affiche comme manquante, jamais comme une estimation déguisée en mesure.</p>
              <p>• Une règle sans preuve scientifique valide est explicitement marquée &laquo;&nbsp;convention produit&nbsp;&raquo; — jamais présentée comme un fait établi.</p>
              <p>• Une constante dont la vraie valeur n&apos;a pas encore été extraite d&apos;un papier source reste &laquo;&nbsp;en attente&nbsp;&raquo; : le calcul qui en dépendrait refuse de tourner plutôt que d&apos;utiliser une approximation silencieuse.</p>
            </CardContent>
          </Card>

          {/* ── Règles par étape du pipeline ──────────────────────────── */}
          <Card className="lc-card">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center shrink-0">
                  <BookOpenCheck className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <CardTitle className="text-base font-semibold">Règles appliquées par le coach IA</CardTitle>
                  <CardDescription className="text-sm">{RULES.length} règles, groupées par étape du pipeline — chaque règle cite sa source ou son statut de convention.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <Accordion type="multiple" className="w-full">
                {SCOPE_ORDER.map((scope) => {
                  const rulesForScope = RULES.filter((r) => r.scope === scope)
                  if (rulesForScope.length === 0) return null
                  return (
                    <AccordionItem key={scope} value={scope}>
                      <AccordionTrigger className="text-sm text-left">
                        {SCOPE_LABELS[scope]} <span className="text-muted-foreground font-normal ml-1">({rulesForScope.length})</span>
                      </AccordionTrigger>
                      <AccordionContent>
                        {rulesForScope.map((rule) => (
                          <RuleRow key={rule.id} rule={rule} />
                        ))}
                      </AccordionContent>
                    </AccordionItem>
                  )
                })}
              </Accordion>
            </CardContent>
          </Card>

          {/* ── Références scientifiques ──────────────────────────────── */}
          <Card className="lc-card">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center shrink-0">
                  <FlaskConical className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <CardTitle className="text-base font-semibold">Références scientifiques citées</CardTitle>
                  <CardDescription className="text-sm">{sourcedRefCount} études/papiers, niveau de preuve A (le plus solide) à C.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <Accordion type="multiple" className="w-full">
                {sortedRefs.map((ref) => (
                  <AccordionItem key={ref.id} value={ref.id}>
                    <AccordionTrigger className="text-sm text-left">
                      <span className="flex items-center gap-2 flex-wrap">
                        <Badge variant="outline" className="font-data shrink-0">{ref.id}</Badge>
                        <Badge variant="secondary" className="shrink-0">niveau {ref.level}</Badge>
                        <span className="font-normal">{ref.authors} ({ref.year})</span>
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-2 text-sm">
                      <p className="italic">{ref.title}</p>
                      <p className="text-muted-foreground text-xs">{ref.source}</p>
                      <p>{ref.claim}</p>
                      {(ref.doi || ref.pmid) && (
                        <p className="text-xs">
                          {ref.doi && (
                            <a
                              href={`https://doi.org/${ref.doi}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-primary hover:underline"
                            >
                              doi:{ref.doi} <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          {ref.doi && ref.pmid && <span className="mx-1.5">·</span>}
                          {ref.pmid && (
                            <a
                              href={`https://pubmed.ncbi.nlm.nih.gov/${ref.pmid}/`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-primary hover:underline"
                            >
                              PMID:{ref.pmid} <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </p>
                      )}
                      {ref.openAccess && <Badge variant="secondary" className="text-xs">accès libre</Badge>}
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </CardContent>
          </Card>

          {/* ── Constantes ─────────────────────────────────────────────── */}
          <Card className="lc-card">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center shrink-0">
                  <Calculator className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <CardTitle className="text-base font-semibold">Constantes numériques utilisées</CardTitle>
                  <CardDescription className="text-sm">Sourcée (une étude la justifie), convention (un choix produit documenté), ou en attente (refusée tant qu&apos;elle n&apos;a pas de vraie valeur).</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Constante</TableHead>
                    <TableHead>Statut</TableHead>
                    <TableHead>Valeur</TableHead>
                    <TableHead>Justification</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {NAMED_CONSTANTS.map((item) => (
                    <ConstantRow key={item.label} item={item} />
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <p className="text-xs text-muted-foreground flex items-start gap-1.5 pb-4">
            <CircleHelp className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            Les règles, références et constantes ci-dessus sont lues directement dans le code du coach — elles
            reflètent toujours son comportement réel. La section « Comment le plan est construit » est
            retouchée à la main chaque fois que la mécanique du pipeline change.
          </p>
        </main>
      </div>
    </AuthGuard>
  )
}
