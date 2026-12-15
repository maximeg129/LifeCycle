# LifeCycle Pro — Guide Architecture pour Claude

## Vue d'ensemble

**LifeCycle Pro** est une application Next.js 15 full-stack qui centralise les données de performance cycliste, nutrition, gestion du foyer et bien-être dans une interface dark-mode unifiée.

## Stack Technique

| Couche | Technologie |
|--------|-------------|
| Framework | Next.js 15 (App Router, Turbopack) |
| UI | React 19 + Tailwind CSS + shadcn/ui (Radix UI) |
| Icônes | lucide-react |
| Backend | Firebase (Auth + Firestore) |
| IA | Claude (`@anthropic-ai/sdk`, modèle `claude-sonnet-5`) |
| Charts | Recharts |
| Dates | date-fns avec locale `fr` |
| Validation | Zod (schémas des flows IA) — les formulaires de dialogue utilisent `FormData` brut + validation manuelle, pas react-hook-form (dépendance présente, câblée uniquement dans le primitif shadcn `ui/form.tsx`, jamais importée ailleurs — voir AUDIT.md) |

## Structure des Fichiers

```
src/
├── app/                          # Next.js App Router
│   ├── layout.tsx                # Root layout (FirebaseClientProvider + Toaster)
│   ├── page.tsx                  # Landing page publique
│   ├── globals.css               # Variables CSS + classes utilitaires (.lc-card, .text-gradient)
│   ├── login/page.tsx            # Authentification (email + Google)
│   ├── register/page.tsx         # Inscription (email + Google)
│   ├── cycling/page.tsx          # Page données, pas de PageHeader ni d'onglets : tuiles Vue d'ensemble (CTL/ATL/TSB/FTP/Riegel/sommeil/HRV/readiness) + budget kJ + gouverneur + PMC (courbe 12 semaines, charge hebdo) en scroll continu
│   ├── cycling/metric/[id]/page.tsx  # Page détail d'une tuile Vue d'ensemble : courbe ~180j + explication (metric-info.ts) — une seule route dynamique pour les 8 métriques ; pour `riegel`, affiche `PowerCurveCard` (saisie des records + calculateur TTE) à la place du graphique, qui n'existe pas pour cette métrique
│   ├── cycling/budget/page.tsx   # Page détail du widget "Budget de la semaine" : `KJBudgetWidget` + méthode de calcul (load-types.ts)
│   ├── cycling/governor/page.tsx # Page détail du "Gouverneur de charge interne" : `GovernorWidget` + méthode de calcul des 6 signaux (governor-types.ts/use-governor.ts)
│   ├── coach/page.tsx            # Hub coaching IA — 7 sous-onglets, dont 5 visibles dans la TabsList (Aujourd'hui [défaut, séance du jour], Plan [plan périodisé complet — onglet séparé, pas fusionné avec Aujourd'hui, voir "vue calendrier v2"], Journal, Météo & Tenue, Stella) + 2 démotés dans un menu "Plus" (Mémoire coach, Bibliothèque — voir COACH_UX_AUDIT.md)
│   ├── garage/page.tsx           # Matériel + Chaînes + Garde-robe (Firestore) — sorti de Cyclisme, sa propre destination de nav
│   ├── nutrition/page.tsx        # Plan nutrition + livre de recettes (Firestore)
│   ├── nutrition/fueling/page.tsx # Page détail du widget "Fueling vs Workload" : brûlé/mangé/écart + méthode de calcul (fueling-types.ts)
│   ├── home-management/page.tsx  # Tâches récurrentes + plantes (Firestore)
│   ├── lifestyle/page.tsx        # Sommeil, HRV, stress, récupération (auto-sync Intervals.icu en priorité, saisie manuelle en complément — voir `mergeDailyWellness`)
│   ├── finance/page.tsx          # Budgets et dépenses lifestyle
│   └── settings/page.tsx        # Intégration Intervals.icu (Firestore)
│
├── components/
│   ├── layout/
│   │   └── sidebar.tsx           # AppNavigation : sidebar desktop + bottom nav mobile
│   └── ui/                       # Composants shadcn/ui (button, card, dialog, etc.)
│
├── firebase/
│   ├── index.ts                  # Exports publics du module Firebase
│   ├── config.ts                 # firebaseConfig (variables d'env)
│   ├── provider.tsx              # FirebaseProvider (contexte Auth + Firestore)
│   ├── client-provider.tsx       # FirebaseClientProvider (wrapper SSR-safe)
│   ├── auth/use-user.tsx         # Hook useUser() → { user }
│   ├── firestore/
│   │   ├── use-collection.tsx    # Hook useCollection(path | query) → { data, loading }
│   │   └── use-doc.tsx           # Hook useDoc(path) → { data, loading }
│   ├── errors.ts                 # FirestorePermissionError
│   ├── error-emitter.ts          # errorEmitter (EventEmitter pour erreurs Firestore)
│   ├── non-blocking-updates.tsx  # Wrapper pour mutations Firestore non-bloquantes
│   └── non-blocking-login.tsx    # Wrapper pour login non-bloquant
│
├── ai/
│   ├── anthropic.ts               # Client Claude (Anthropic SDK) + helper generateJson()
│   └── flows/
│       ├── cycling-outfit-recommendation-flow.ts  # Recommandation tenue cycliste (tool use)
│       ├── identify-plant-flow.ts                 # Identification de plante par photo (vision)
│       └── recovery-insight-flow.ts               # Analyse récupération (texte)
│
├── hooks/
│   ├── use-toast.ts              # Hook toast (shadcn)
│   └── use-mobile.tsx            # Hook useIsMobile()
│
└── lib/
    └── utils.ts                  # cn() helper (clsx + tailwind-merge)
```

## Patron de Page (App)

Toutes les pages de l'application authentifiée suivent ce patron exact :

```tsx
"use client"

import { AppNavigation } from '@/components/layout/sidebar'
import { PageHeader } from '@/components/ui/page-header'

export default function MyPage() {
  return (
    <div className="min-h-screen bg-background pb-20 md:pb-0 md:pl-64">
      <AppNavigation />

      <main className="p-4 md:p-8 max-w-7xl mx-auto space-y-8">
        <PageHeader category="Catégorie" title="Titre de la Page" actions={<Button>...</Button>} />

        {/* Contenu avec Tabs ou sections */}
      </main>
    </div>
  )
}
```

Points clés :
- `pb-20 md:pb-0` : espace pour la bottom nav mobile
- `md:pl-64` : espace pour la sidebar desktop (largeur 256px)
- `mt-16 md:mt-0` (baked into `PageHeader`) : compense le header mobile fixe

## Internationalisation (i18n) — chantier en cours

Retour utilisateur : "le multilangue de l'app" — un gros chantier, démarré volontairement en deux
temps : ce commit pose **le mécanisme complet de bout en bout** (une preuve, pas une couverture
exhaustive) ; l'extraction page par page des ~30 pages/100+ composants reste à faire, listée dans le
"Reste à faire" ci-dessous. Décisions actées avec l'utilisateur avant de commencer :
- V1 : français (existant) + anglais.
- La langue est une **préférence explicite** choisie dans Réglages — jamais une détection
  automatique du navigateur.
- Le contenu généré par l'IA (Stella, propositions de séance, analyses...) doit aussi changer de
  langue, pas seulement l'UI statique.

**Librairie : `next-intl`**, en mode "pas de préfixe de langue dans l'URL" (pas de
`/en/cycling`/`/fr/cycling`, pas de dossier `src/app/[locale]/...`) — cette app est
personnelle/authentifiée, pas un site public multi-marché ; un préfixe forcerait à restructurer
TOUTES les routes existantes (chaque `page.tsx`, les redirects de `next.config.ts`, chaque `<Link>`)
pour un bénéfice (SEO) qui ne s'applique pas ici.

**Comment la locale est résolue** — `src/i18n/config.ts` (locales supportées, cookie name
`NEXT_LOCALE`, `defaultLocale = 'fr'`) + `src/i18n/request.ts` (lit le cookie côté serveur à chaque
requête, `fr` par défaut si absent/invalide). `next.config.ts` est enveloppé par
`createNextIntlPlugin('./src/i18n/request.ts')`. `src/app/layout.tsx` (redevenu `async`) appelle
`getLocale()`/`getMessages()` et pose `<html lang={locale}>` + `<NextIntlClientProvider>` — jamais
`lang="fr"` en dur comme avant. **Jamais résolu depuis la préférence Firestore directement** : cette
app ne lit Firestore que côté client (voir "Authentification" plus bas — aucun accès Firebase Admin
côté serveur), donc le serveur ne peut connaître la préférence de l'utilisateur qu'via ce cookie.

**`<LocaleSync>`** (`src/i18n/locale-sync.tsx`, monté une fois dans `layout.tsx` à côté de
`FirebaseClientProvider`) tient ce cookie à jour avec `users/{uid}/settings/language` (même patron
"un doc par préoccupation" que `settings/notifications`/`settings/powerCurve`) : sur un nouvel
appareil (pas encore de cookie, ou cookie périmé), il détecte l'écart entre la préférence Firestore
et la locale servie, pose le cookie et déclenche `router.refresh()` — silencieusement, sans jamais
écrire dans Firestore lui-même (ce n'est pas son rôle). **`LanguageCard`**
(`src/components/settings/language-card.tsx`, sur `/settings`, juste après `ProfileCard`) est
l'action consciente inverse : l'utilisateur choisit dans un `Select`, le composant pose le cookie
lui-même (effet immédiat, sans attendre le round-trip du listener Firestore) ET écrit la préférence
dans Firestore (persistance cross-device), puis `router.refresh()`.

**⚠️ Bug attrapé en direct par l'utilisateur ("I can't select anglais")** : le `Select` était
contrôlé directement par `useLocale()` (next-intl), qui ne change qu'après l'aller-retour cookie +
`setDoc` + `router.refresh()` — cliquer sur "Anglais" semblait n'avoir aucun effet le temps de ce
round-trip (voire pour de bon si le refresh échouait silencieusement). Corrigé avec un état local
optimiste (`selected`, mis à jour immédiatement au clic) : le menu reflète la sélection à l'instant,
resynchronisé avec `locale` une fois le refresh réellement arrivé (`useEffect`, sans effet s'ils
convergent déjà) — et remis en arrière en cas d'échec de l'écriture Firestore.

**⚠️ Coût de cette approche, accepté consciemment** : `i18n/request.ts` appelle `cookies()`
(`next/headers`) à chaque rendu, ce qui désactive le rendu statique pour TOUTE page qui passe par le
layout racine — confirmé par `next build` : toutes les routes sont passées de `○ (Static)` à
`ƒ (Dynamic)` après ce changement. Pour une app personnelle authentifiée (chaque page déjà derrière
`AuthGuard`, déjà très majoritairement `"use client"`) ce coût est jugé acceptable face à la
simplicité de ne pas restructurer les routes — mais c'est un vrai changement de comportement
(légèrement plus de latence/charge serveur par requête), à garder en tête si l'app grossit.

**Fichiers de traduction** : `src/messages/fr.json` / `src/messages/en.json`, un namespace par
concept UI (`Nav`, `LanguageCard` existent déjà). Utilisation : `useTranslations('Nom')` dans un
composant client (`const t = useTranslations('Nav'); t('cycling')`) — jamais au scope module (le hook
n'y est pas utilisable, voir le commentaire sur `navItems` dans `sidebar.tsx` pour le contournement
quand une constante module-level a besoin d'un libellé traduit).

**IA multilingue** : `src/ai/language.ts` (fichier *plain*, PAS `'use server'` — même raison que
`structured-workout-syntax.ts`, voir plus bas "Un fichier 'use server' ne peut exporter QUE des
fonctions async") exporte `languageInstruction(language)`, à interpoler dans le system prompt de
chaque flow à la place d'un `"Write your entire response in French."` figé. **Seul `recoveryInsight`
migré pour l'instant** (`language: z.enum(['fr','en']).default('fr')` ajouté à son schéma d'input —
le `.default('fr')` préserve le comportement de tout appelant pas encore mis à jour), consommé par
`recovery-insight-panel.tsx` via `useLocale()` (`next-intl`, `language: locale as 'fr' | 'en'` — le
cast est sûr, `request.ts` ne résout jamais autre chose qu'une locale configurée).

**Reste à faire (chantier ouvert)** :
- **Flows IA** (6 restants, même recette que `recoveryInsight` sur chacun : ajouter `language` au
  schéma Zod d'input avec le même `.default('fr')`, interpoler `languageInstruction(language)` dans
  le system prompt, passer `useLocale()` côté composant appelant) :
  `dailyWorkoutRecommendation`, `trainingPlanGeneration`, `planWeekSessions`, `rideAnalysis`,
  `cyclingOutfitRecommendation`, `coachChat` (celui-ci n'utilise pas `generateJson` — le system prompt
  vit directement dans le flow, même principe d'interpolation).
- **Extraction du texte UI** — la quasi-totalité de l'app reste en français en dur (chaque
  `page.tsx`, `CLAUDE.md` section "Règles de développement" point 1 dit encore "UI en français" sans
  qualifier "aujourd'hui"). Namespace par module logique (`Cycling`, `Nutrition`, `Coach`, `Garage`,
  `HomeManagement`, `Lifestyle`, `Finance`, `Settings`...) plutôt qu'un fichier plat — suivre le
  découpage de `src/app/` donne une correspondance directe fichier↔namespace. Prioriser les pages de
  la nav principale (Cyclisme/Coach/Garage/Nutrition/Maison/Réglages) avant les pages sorties de la
  nav (Vie & Santé, Finances).
- **`date-fns`** : `import { fr } from 'date-fns/locale'` est câblé en dur dans chaque fichier qui
  formate une date — remplacer par une locale résolue depuis `useLocale()` (`date-fns/locale` exporte
  aussi `enUS`).
- **Métadonnées** (`layout.tsx` `export const metadata`) : titre/description de la page restent en
  français statique (les métadonnées `<head>` ne peuvent pas dépendre du provider React) — nécessite
  `generateMetadata()` avec `getTranslations()` côté serveur si on veut les traduire aussi.
- **Tests** : aucun test ne couvre encore `computeBMR`-style la logique i18n elle-même (pas de pure
  logic à tester ici, `languageInstruction()` est trivial) — mais toute future pure logic de
  formatage dépendant de la langue (pluriels, formats de date) devrait suivre le patron
  test-le-fichier-`*-types.ts` habituel de ce projet.

## Navigation (`AppNavigation`)

Définie dans `src/components/layout/sidebar.tsx`. La nav items list :

```ts
const navItems = [
  { name: 'Cyclisme',    href: '/cycling',         icon: Bike },
  { name: 'Coach',       href: '/coach',           icon: BrainCircuit },
  { name: 'Garage',      href: '/garage',          icon: Wrench },
  { name: 'Nutrition',   href: '/nutrition',        icon: CookingPot },
  { name: 'Maison',      href: '/home-management',  icon: Home },
]
```

Maison regroupe les tâches récurrentes et les plantes sous deux onglets (`TasksTab`/`PlantsTab`
dans `src/components/home-management/`) — anciennement deux modules de nav séparés (Maison +
Botanica), fusionnés suite à l'audit (voir `AUDIT.md`/`PLAN.md` section 3.2). L'ancienne route
`/botanica` redirige vers `/home-management` (`next.config.ts`).

**Garage** (`src/app/garage/page.tsx`, Matériel/Chaînes/Garde-robe en sous-onglets) a sa propre
route et son propre item de nav — sorti de Cyclisme suite au retour utilisateur : il doit vivre
indépendamment du coaching/data, pas comme un sous-onglet noyé dedans. Garde-robe (vêtements
cycliste, `wardrobe-tab.tsx`) s'y est ajoutée ensuite — c'est du matériel comme le reste, elle
vivait auparavant dans Coach > Météo & Tenue (à côté de la fonctionnalité IA qui la consomme) plutôt
que dans Garage (à côté du reste du matériel) ; les données (`cyclingClothingItems`,
`src/components/weather/clothing-types.ts`/`use-clothing-inventory.ts`) n'ont pas bougé, seule
l'UI a changé de page.

**Coach** (`src/app/coach/page.tsx`) regroupe tout ce qui concerne planifier/faire/relire une
sortie et la relation coach : **Aujourd'hui** (onglet par défaut — la séance du jour, voir "Plan
figé par jour" ci-dessous ; Proposition du jour y a fusionné), **Plan** (le plan périodisé complet —
onglet séparé, pas fusionné avec Aujourd'hui malgré un temps où ça a été le cas, voir "Plan
d'entraînement — vue calendrier v2" plus bas pour le pourquoi du retour en arrière), Journal
(ex-"Sorties", le journal d'activités, déplacé depuis Cyclisme > Vue d'ensemble), Météo & Tenue
(l'ex-page `/weather`, qui redirige maintenant ici —
`next.config.ts` — et qui renvoie vers Garage > Garde-robe plutôt que d'embarquer son propre CRUD
vêtements), Stella, Mémoire coach — remplace l'ancien onglet "Coaching" de Cyclisme. Planifier une
sortie avec la bonne intensité et planifier une sortie avec la bonne tenue sont le même geste ; les
séparer en deux destinations de nav n'avait pas de sens. Cyclisme redevient purement la page
données (Vue d'ensemble + PMC, sans onglets — voir plus bas). La séance du jour peut recevoir un
lieu/heure de départ optionnels : le flow `dailyWorkoutRecommendation` récupère alors la météo
réelle (vent inclus) et ajoute un conseil de direction pour l'avoir dans le dos au retour — voir la
section flows IA plus bas.

## Plan d'entraînement — figé par jour, lien réalisé/prévu, page Coach restructurée

Retour utilisateur, en un seul message qui a motivé tout ce chantier (une chaîne de 3 PRs) : "le
plan d'entrainement ne devrais t il pas etre figé avec les seances par jour? on garde l'ajustement
automatique par semaine, comment lier les seances realisees aux seance prevues, lien entre plan et
sorties (d'ailleurs peut etre pas le bon nom), la structure complete de la page coach est peut etre
compliquée." Quatre pièces, dans l'ordre où elles ont été construites (chacune dépend de la
précédente) :

**1. Séances figées par jour** (`training-plan-types.ts`) — avant ce chantier, une semaine type
n'avait que son volume hebdomadaire ; chaque séance type n'obtenait une date qu'au moment de
l'envoi vers Intervals.icu (sélecteur libre, jamais persisté, remis à zéro à chaque ouverture de
l'onglet). `distributeWeekdayOffsets()`/`assignSessionDates()` assignent maintenant une date
(yyyy-MM-dd) à chaque séance dès sa génération (`generateWeekSessions` dans `use-training-plan.ts`)
— étalée aussi régulièrement que possible sur les 7 jours de la semaine, JAMAIS confiée à l'IA (même
raisonnement que `buildPlanWeekSkeleton` pour les dates de semaine : de l'arithmétique de dates
déterministe, pas un jugement à faire). L'athlète peut ensuite déplacer une séance vers un autre
jour (`moveSessionDate`, persisté ; `clampDateToWeek` empêche de la faire glisser dans une autre
semaine du plan). L'ajustement automatique hebdomadaire déjà en place (recalibration —
`weekNeedsRecalibration`/`applyRecalibration`, voir plus haut dans ce fichier) n'a pas changé : le
plan reste "figé par jour" à l'intérieur d'une semaine dont le contenu (phase/focus/volume) peut
toujours être recalibré automatiquement à la fin de chaque semaine.

**2. Lien réalisé/prévu** (`matchSessionCompletion`, `training-plan-types.ts`) — une séance
"cycling" datée est rapprochée d'une vraie activité Intervals.icu du même jour (heuristique par
date : cette app n'a pas accès au "pairing" interne d'Intervals.icu entre événement planifié et
activité réelle, juste ce que l'API renvoie). Une séance "strength" est rapprochée d'un
`strengthSessionLogs` via `planWeekNumber`+`planSessionIndex` (nouveau champ sur
`StrengthSessionLog`, threadé depuis les deux chemins d'écriture existants —
`LiveStrengthSessionView` et `LogStrengthSessionDialog`) — plus fiable qu'une date, qui peut avoir
changé après coup via `moveSessionDate`. Badge Réalisée/Manquée affiché sur chaque séance de
l'onglet Plan (`getSessionCompletion` dans `use-training-plan.ts`, réutilise `planActivities` déjà
fetché pour la recalibration — pas une deuxième lecture).

**3. Journal unifié** (`rides-journal-tab.tsx`, ex-"Sorties") — "Sorties" ne couvrait que les
activités Intervals.icu, donc uniquement le vélo ; retour utilisateur : "lien entre plan et sorties
(d'ailleurs peut etre pas le bon nom)". Fusionné avec les séances muscu loguées
(`strengthSessionLogs`) en un seul flux chronologique (`journalEntries`, trié ensemble — pas deux
listes séparées), chaque entrée muscu affichant directement son lien vers le plan ("Plan S{n}",
depuis `planWeekNumber` déjà porté par le log). Onglet Coach renommé "Sorties" → "Journal" en
conséquence. Le rapprochement réalisé/prévu du vélo (badge Réalisée/Manquée) reste affiché sur
l'onglet Plan uniquement — pas dupliqué ici.

**4. Proposition du jour ajuste le plan au lieu de générer dans le vide** — avant ce chantier, le
flow `dailyWorkoutRecommendation` recevait `planWeek` (phase/focus/volume, un CONTEXTE) mais
composait toujours une séance à partir de rien, même quand le plan avait déjà daté une séance
CONCRÈTE pour aujourd'hui. Nouvel input optionnel `plannedSession` (title/sportType/durationMinutes/
structuredWorkout) — la séance exacte assignée à aujourd'hui (`todaysPlanSession` dans
`use-daily-workout.ts`) — avec une règle impérative dans le prompt : partir de CETTE séance et
l'ajuster (durée, intensité, home trainer si météo dégradée) plutôt que d'en inventer une nouvelle,
et la renvoyer telle quelle si rien ne justifie un changement. Nouveaux champs de sortie
`adjustedFromPlan`/`planAdjustmentNote`, affichés en badge dans `daily-workout-tab.tsx` ("Ajustée
depuis le plan" vs "Générée librement"). Un `planSessionRef` (planId/weekNumber/sessionIndex) est
capturé à la génération et stocké dans `workoutProposals/{date}`, pour que `sendToIntervals`
réutilise le MÊME externalId que la séance du Plan (`planSessionExternalId`) plutôt que
`dailyWorkoutExternalId` — envoyer depuis "Aujourd'hui" et depuis l'onglet Plan mettent désormais à
jour LE MÊME événement calendrier, jamais deux pour la même journée. **Ce flow reste cycling-only** :
quand la séance planifiée du jour est de la musculation, `daily-workout-tab.tsx` court-circuite
entièrement la génération IA (n'a pas de sens pour ce flow) et affiche directement la séance prévue
avec les mêmes actions que l'onglet Plan (suivi en direct `LiveStrengthSessionView` / saisie
rétroactive `LogStrengthSessionDialog`).

**Toggle "Vélo / Salle"** — retour utilisateur : "un petit toggle pour faire la proposition du jour
si l'athlète ne veut pas ou ne peut pas faire de vélo, mais pour aller à la gym". Inverse du
court-circuit ci-dessus : même quand le plan a assigné une séance CYCLING aujourd'hui (ou aucune),
l'athlète peut basculer manuellement sur "Salle" dans `daily-workout-tab.tsx` pour voir/démarrer la
séance de musculation de la semaine en cours plutôt que le vélo — `findWeekStrengthSession()`
(`training-plan-types.ts`, pur/testé) trouve la première séance `sessionKind: "strength"` dans
`planWeek.sampleSessions`, quel que soit le jour où `assignSessionDates` l'avait initialement datée.
Jamais une génération IA ad-hoc (ce flow reste cycling-only) — toujours le contenu déjà produit par
`planWeekSessions`. La faire un jour différent de sa date d'origine reste correctement comptabilisée
sans rien devoir déplacer : `matchSessionCompletion` rapproche déjà une séance strength par
`(weekNumber, sessionIndex)`, jamais par date. Choix d'affichage purement local (pas persisté,
contrairement à `indoorRequested`) — pas un paramètre de génération, juste "qu'est-ce qu'on affiche
aujourd'hui". Sans séance muscu dans la semaine (musculation non activée pour ce plan, ou aucun plan
actif), affiche un état honnête plutôt qu'inventer une séance — renvoie vers l'onglet Plan pour
l'activer.

**Page Coach restructurée : 7 → 6 sous-onglets** — retour utilisateur : "la structure complete de la
page coach est peut etre compliquée." Une fois la Proposition du jour devenue l'ajustement
au-jour-le-jour du plan (point 4 ci-dessus), garder "Proposition du jour" et "Plan" comme deux
onglets séparés pour la même notion de "mon plan" n'avait plus de sens. Fusionnés dans
`coach/page.tsx` : l'onglet "Plan" (devenu l'onglet par défaut) affiche `DailyWorkoutTab`
("Aujourd'hui") au-dessus de `TrainingPlanTab` (le plan périodisé complet), plutôt que deux
`TabsContent` distincts. Vérification hors ligne de ce chantier (pas de ANTHROPIC_API_KEY dans ce
sandbox, voir plus bas la technique de vérification via fixtures) :
`daily-workout-recommendation-output.test.ts` (même patron `satisfies`-le-vrai-schéma que
`plan-week-sessions-output.test.ts`). ⚠️ Défusionnés par la suite, une fois `TrainingPlanTab` devenu
un vrai écran de gestion — voir "Aujourd'hui et Plan redéfusionnés" plus bas, après la section
"vue calendrier v2".

**Audit UX Coach vs concurrents (Join/Frive/TrainerRoad) → bandeau "à traiter" + démotion 6→4
onglets** — retour utilisateur : "je suis toujours pas convaincue de la présentation et de
l'organisation du coach... nous devrions peut-être effectuer un audit ainsi qu'une review des best
practices ainsi que des applications compétitrices (genre Join ou Frive)." Diagnostic complet dans
`COACH_UX_AUDIT.md` (racine du repo, distinct de `AUDIT.md`/`PLAN.md` qui datent d'une phase
antérieure du projet) — recherche web sur Join/Frive/TrainerRoad (accès direct aux sites bloqué par
le proxy réseau du sandbox, comme pour `intervals.icu` ; basé sur des extraits indexés). Constat
principal : les 3 concurrents traitent readiness + séance du jour comme un seul écran d'accueil,
LifeCycle les sépare entre Cyclisme et Coach — tension identifiée mais volontairement PAS tranchée
dans ce chantier (défait plusieurs décisions déjà prises et documentées dans ce fichier). Deux
recommandations retenues et construites immédiatement (les deux autres — fusion "Aujourd'hui" et
vue prévu/réalisé compacte — restent en attente d'arbitrage) :
- **Bandeau "à traiter"** (`pending-feedback-banner.tsx`, inspiré de la "Pending Feedback card" de
  Join) — sorties Intervals.icu des 7 derniers jours sans RPE (ni sur Intervals.icu lui-même via
  `bestRpe()`, ni en local via `sessionFeedback`), affichées en haut de l'onglet Plan avec action
  inline (réutilise `QuickFeedbackButton` tel quel). Scope volontairement limité au vélo — une
  séance muscu capture déjà son RPE au moment de la logger (voir `sessionRpe`,
  `strength-log-types.ts`), il n'existe pas de geste rétroactif côté muscu aujourd'hui pour la
  corriger après coup, donc l'inclure ici pointerait vers une action qui n'existe pas.
- **Démotion Mémoire coach/Bibliothèque** — aucun des 3 concurrents examinés ne place un écran de
  configuration (mémoire/bibliothèque de sources) au même niveau de nav qu'un écran d'usage
  quotidien. `TabsList` passe de 6 à 4 déclencheurs visibles (Plan/Journal/Météo & Tenue/Stella) ;
  Mémoire coach et Bibliothèque restent de VRAIS onglets (même valeur, même `TabsContent`, deep-link
  `?tab=memory`/`?tab=library` inchangé) mais leur déclencheur passe dans un menu "Plus"
  (`DropdownMenu`) plutôt que la `TabsList`. `Tabs` devient contrôlé (`value`/`onValueChange`,
  jusqu'ici `defaultValue` non contrôlé) pour que ce menu puisse changer l'onglet actif sans être
  lui-même un `TabsTrigger` Radix ; le bouton "Plus" reprend le style `data-[state=active]` quand
  Mémoire coach ou Bibliothèque est ouvert, pour ne pas perdre le repère "où suis-je".

Un complément UI/visuel (pas seulement structurel) est aussi documenté dans `COACH_UX_AUDIT.md`
§5 : `daily-workout-tab.tsx`/`training-plan-tab.tsx` n'utilisent quasiment jamais `.lc-card` (la
carte canonique du design system), au profit de combinaisons ad hoc (`bg-card/60 border-primary/20
border-2` répété sur 3+ cartes différentes) qui font perdre toute hiérarchie visuelle entre "voici
la chose à faire maintenant" et "voici un résumé pour information" — même symptôme que celui déjà
documenté dans `AUDIT.md` pour d'autres modules, non corrigé dans ce chantier (recommandation
seulement, migration non construite).

**Chaque tuile de Vue d'ensemble renvoie vers `/cycling/metric/<id>`** (`cycling/metric/[id]/page.tsx`)
— une page détail avec la courbe des ~180 derniers jours et une explication du principe de
l'indicateur (`metric-info.ts`, contenu statique par métrique). CTL/ATL/TSB viennent de
`useFitnessChart` et Sommeil/HRV/Readiness de `useLifestyleData(180)` (le paramètre `days`,
optionnel, garde tous les appels existants à 7 jours par défaut inchangés) — `WELLNESS_WINDOW_DAYS`/
`FITNESS_WINDOW_DAYS` dans `use-intervals.tsx` sont passés de 90 à 180 jours pour donner de la marge.
FTP et l'indice Riegel n'ont pas d'historique suivi jour par jour aujourd'hui (FTP vient d'un test
ponctuel Intervals.icu, Riegel est recalculé à la volée depuis la courbe de puissance actuelle) —
la page FTP affiche honnêtement "pas encore d'historique suivi" plutôt que d'inventer une tendance ;
la page Riegel affiche à la place `PowerCurveCard` (saisie des 3 records de puissance + calculateur
de TTE), déplacé ici depuis la page Cyclisme principale (section PMC) — retour utilisateur, capture
d'écran cerclant en rouge ce module sur la page principale : "Enlève les éléments cerclés de rouge...
[le module] n'avait pas sa place noyé dans PMC". Même retour utilisateur pour deux autres éléments
cerclés de rouge, tous deux supprimés sans remplacement : le `PageHeader` "Performance / LifeCycle
Vault" de la page Cyclisme (faisait doublon avec le header mobile fixe + la sidebar desktop, qui
disent déjà "LifeCycle" et surlignent "Cyclisme" comme page active — la page utilise maintenant
`pt-20` au lieu du `PageHeader` pour la clearance mobile) et le lien "Objectifs, analyse IA &
historique complet" vers `/lifestyle` dans le panneau "Aujourd'hui" (`performance-bento.tsx`).

**Boutons de plage sur le graphe de tendance** (`cycling/metric/[id]/page.tsx`) — retour
utilisateur, capture d'écran de la page HRV à l'appui : "pouvons nous rajouter des petits boutons
qui viendraient réduire/ajuster la vue a 1 semaine, 1 mois, 6 mois, all ?". Filtre purement
client-side sur la série déjà chargée (`RANGE_OPTIONS`, état local `range`) — la fenêtre de fetch
elle-même reste `TREND_DAYS` (180j) inchangée, donc "6 mois" et "Tout" affichent la même chose
aujourd'hui, mais "Tout" reste un bucket sans borne de date plutôt qu'un alias codé en dur sur
180, pour rester correct si la fenêtre de fetch s'élargit un jour. `TrendPoint` porte désormais un
`rawDate` (yyyy-MM-dd, jamais affiché) à côté du `date` déjà formaté pour l'affichage, pour que le
filtre compare sur la vraie date plutôt que de compter des éléments (fragile si la série a des
trous — cas réel pour HRV/sommeil quand une journée n'a pas de donnée). `tsbYDomain` (bornes Y des
5 zones de fraîcheur) suit désormais la série filtrée plutôt que la série complète, pour que le
zoom recadre aussi l'échelle verticale. Boutons en pill switcher (même langage que le sélecteur
Connexion/Inscription des pages d'auth) dans l'en-tête de la carte, masqués tant qu'il n'y a pas au
moins 2 points à afficher (rien à filtrer sinon) ; absent sur Riegel (pas de courbe d'historique,
voir plus haut).

**`KJBudgetWidget` et `GovernorWidget` renvoient chacun vers leur propre page détail** (`/cycling/budget`,
`/cycling/governor`) — même capture d'écran, cerclant ces deux widgets en vert cette fois avec la
demande "crées de sous page qui donne du détails, méthode de calcul, compréhension, composition".
Composites calculés en direct (pas des métriques suivies jour par jour) — routes dédiées plutôt que
`/cycling/metric/[id]`. Chaque widget est enveloppé dans un `<Link>` (même convention "carte entière
cliquable" que `MetricTile`/`RingItem`, chevron inclus), et chaque page détail réaffiche le widget
live suivi d'une explication du calcul fidèle au code réel (`load-types.ts` pour le budget kJ ;
`governor-types.ts`/`use-governor.ts` pour les 6 signaux du gouverneur).

**Vue d'ensemble ouvre sur 3 anneaux Forme/Récupération/Sommeil, façon Whoop** (`ring-gauge.tsx`/
`ring-metrics.ts`, `src/components/cycling/`) — retour utilisateur, capture d'écran des anneaux
Whoop à l'appui : "forme tsb - readiness - sommeil (heure et qualité), peux ton avoir... représenté
de cette façon ?". `RingGauge` (`ring-gauge.tsx`) est un simple cercle SVG (technique
`stroke-dasharray`/`strokeDashoffset`, pas de librairie de graphes) prenant un `percent` 0-100 et une
vraie couleur CSS ; `ring-metrics.ts` (pur, testé) calcule ce pourcentage et cette couleur par métrique
— TSB n'étant pas nativement sur une échelle 0-100, `tsbRingPercent` le ramène dans une fenêtre
pratique [-30, 20] (le plancher de la zone Optimal au plafond de la zone Frais, voir `tsb-zones.ts`),
`tsbRingColor` réutilise `tsbZone(tsb).fillColor` (même classification que la tuile détail, pas une
deuxième) ; le sommeil affiche les heures au centre mais son remplissage suit la qualité (0-100) quand
connue, sinon une estimation heures/9h, et sa couleur suit `sleepQualityBand()` (Great/Good/Average/Poor
— voir bug ci-dessous, Great+Good regroupés en vert) ; la récupération utilise directement le score
Readiness existant. Les 3 anneaux et les stats HRV/FC repos vivent dans un seul panneau
« Aujourd'hui » teinté citron vert (`bg-primary/5 border-primary/20`, même traitement que la tuile
Riegel) plutôt qu'un bloc noir (`bg-foreground`) — retour utilisateur après relecture d'un brouillon
de canevas de design proposant 3 pistes : "Le a avec le bloc mais pas en noir mais plus comme les
couleurs de l'indice riegel". La grille « Entraînement » juste en dessous ne garde que Riegel/CTL/
ATL/FTP. `RingItem`/`StatChip` (`performance-bento.tsx`) posent les anneaux/stats directement sur le
panneau (pas de carte individuelle par anneau), séparés par un simple `divide-x`. Reprend le piège déjà
documenté pour `tsb-zones.ts` : un cercle SVG se peint via l'attribut `stroke`, pas la propriété CSS
`background-color` qu'une classe Tailwind `bg-*` pose, donc `ring-metrics.ts` expose des couleurs CSS
réelles (hex ou `hsl(var(--destructive))`), jamais des classes Tailwind, pour l'anneau lui-même — la
piste (fond clair) sert aussi de couleur de repli pour l'arc quand une donnée manque, plutôt que le
blanc translucide de l'ancien traitement sombre.
La tuile détail TSB (`cycling/metric/[id]/page.tsx`) garde son propre traitement — bandes de fond +
légende des 5 zones sur le graphe historique — documenté juste au-dessus.

**⚠️ `wellness.sleepQuality` (Intervals.icu) n'est PAS un pourcentage** — bug attrapé en direct par
l'utilisateur, capture d'écran de sa propre page Intervals.icu à l'appui (score "82" et "Q2" affichés
côte à côte pour la même nuit) : ce champ brut de l'API est en réalité la bande dérivée 1-4
d'Intervals.icu (1=Great 90-100, 2=Good 80-89, 3=Average 60-79, 4=Poor <60, confirmé contre leur doc
publique "Wellness Fields"), pas un score 0-100. Le champ `sleepQuality` de CETTE app veut dire "0-100"
partout ailleurs (UI, prompts IA, calcul de readiness, saisie manuelle) — `mergeDailyWellness()`
(`lifestyle-types.ts`) préférait ce champ brut à `sleepScore` (le vrai 0-100), donc une nuit "Good" (2)
s'affichait "Qualité 2%". Corrigé : `sleepScore` est prioritaire, `sleepQualityBandToScore()` ne sert
que de repli (peu probable per la doc Intervals.icu — la bande est dérivée du score, jamais l'inverse)
si jamais seule la bande 1-4 est présente. `sleepQualityBand()` (exportée) reclassifie un score 0-100
dans ces mêmes bornes 90/80/60 — c'est elle qui pilote la couleur de l'anneau Sommeil (`ring-metrics.ts`)
plutôt que de relire la bande brute d'Intervals.icu.

**FC repos (Resting HR) + LEDs de tendance jour/veille sur les tuiles Vue d'ensemble** — retour
utilisateur : "tu n'a pas remonté le resting HR... si on peut y inclure pour les tiles où c'est utile
[un] petit indicateur... une petite led rouge/vert/jaune l'évolution vis a vis de la veille". Le champ
brut `restingHR` existait déjà sur `IntervalsWellness` (`intervals-api.ts`) mais n'était lu nulle part
— maintenant threadé de bout en bout comme `hrv` : `HealthMetric`/`HealthMetricLike`/`WellnessLike`
(`lifestyle-types.ts`), `mergeDailyWellness()`, saisie manuelle dans `LogMetricDialog`, tuile "FC repos"
dans `performance-bento.tsx` (`/cycling/metric/restingHr`, nouvel id dans `metric-info.ts`). La LED de
tendance (`vitalTrend()`, `lifestyle-types.ts` — pur, testé) compare la valeur du jour à celle de la
veille via `previousValue()` (marche en arrière dans `dailySeries` en sautant les jours sans donnée pour
ce champ, même principe que `pickLatestWithData`) : vert = amélioration, rouge = dégradation, jaune =
égalité stricte — `direction` dit quel sens est une amélioration (`'lower-better'` pour FC repos,
`'higher-better'` pour HRV). Affichée sur les tuiles FC repos et HRV pour l'instant (`MetricTile`
accepte un prop `trend?`), pas sur Riegel/FTP/CTL/ATL qui n'ont pas de sens "mieux/moins bien" jour à
jour aussi direct.

**Icônes rouges sur les stats HRV/FC repos du panneau "Aujourd'hui"** (`StatChip` dans
`performance-bento.tsx`) — retour utilisateur, capture d'écran du mockup `public/screenshots/cycling.png`
(voir section Landing page) à l'appui : "j'aime beaucoup [ce format]... surtout les éléments pointés en
rouge". `StatChip` n'affichait auparavant aucune icône (juste un libellé au-dessus, une valeur en dessous)
— redessiné en layout icône + valeur inline centré, mirroring le mockup : `HeartPulse` pour HRV, `Activity`
pour FC repos, toutes deux `text-destructive` (le seul token rouge de l'app, pas une couleur rose
arbitraire) — une couleur "signe vital" fixe, indépendante de la tendance jour/veille (`TrendDot`, qui reste
inchangée juste à côté). Libellé de FC repos raccourci à "repos" pour ce contexte (suffixe "48 bpm repos"
comme le mockup) plutôt que "FC repos" en entier, l'icône cœur/pulsation portant déjà le sens "cardiaque".

**Pas de décimales sur les tuiles** — même retour utilisateur. Les heures de sommeil ("7.5h", lu comme
un possible "75h" au premier coup d'œil) sont formatées `formatSleepDuration()` (`lifestyle-types.ts`) en
"XhYY" façon durée (ex. "7h30") plutôt qu'un nombre décimal brut — même convention que
`formatDuration()` dans `rides-journal-tab.tsx`. HRV et FC repos sont arrondis à l'affichage (`Math.round`)
— la donnée brute Intervals.icu peut porter une décimale que l'app n'affichait pas encore. Riegel (indice
0-1, `.toFixed(2)`) et le ratio W/kg de la FTP gardent volontairement leurs décimales : les arrondir à
l'entier les rendrait inexploitables (l'indice Riegel est toujours entre 0,85 et 0,95).

**Vie & Santé et Finances ne sont plus dans `navItems`** (ni dans la nav mobile) — leurs pages
(`/lifestyle`, `/finance`) restent entièrement fonctionnelles mais ne sont plus accédées que via
la carte "Autres modules" de `/settings`. Les métriques Vie & Santé les plus utilisées par le
coach IA (sommeil, HRV, readiness) vivent désormais dans Cyclisme > Vue d'ensemble
(`performance-bento.tsx`), qui reste la même source de données (`useLifestyleData`) — pas une
copie. Le bottom nav mobile (5 icônes + Réglages) montre
Cyclisme/Coach/Garage/Nutrition/Maison.

Pour ajouter un module à la nav principale : ajouter une entrée à `navItems` + créer
`src/app/<route>/page.tsx`. Un module qui ne justifie pas une place dans la nav principale peut
rester accessible via la carte "Autres modules" de Réglages à la place.

## Export d'une séance muscu vers Intervals.icu (Strava en attente)

Retour utilisateur : "seras t il possible d'exporter la séance de muscu vers Strava et/ou dans
intervals". Les deux services demandaient une décision : Intervals.icu réutilise l'authentification
déjà en place dans l'app (clé API, `settings/intervals`) — construit tout de suite. Strava
demanderait une intégration OAuth complète depuis zéro (aucune app Strava enregistrée, aucun jeton
nulle part dans cette app aujourd'hui — le seul "Strava" existant est un badge d'affichage en
lecture seule sur les activités déjà synchronisées *via* Intervals.icu, voir `rides-journal-tab.tsx`)
— différé, l'athlète doit d'abord créer une application API sur son propre compte Strava (developers
.strava.com → "My API Application" — nom, catégorie, "Authorization Callback Domain" pointant vers le
domaine de l'app) avant qu'une intégration OAuth ait un `client_id`/`client_secret` à utiliser.

**`IntervalsService.createManualActivity()`** (`intervals-api.ts`) — crée une activité RÉALISÉE (pas
planifiée, voir `createPlannedWorkout` plus bas) via `POST /activities/manual`, sans upload de
fichier FIT/GPX. **Endpoint corroboré via la documentation communautaire (forum Intervals.icu + une
spec OpenAPI tierce) — confirmé fonctionnel en prod** (badge "~ Manual Entry" visible côté athlète
au premier envoi réel) ; l'erreur de l'API remonte telle quelle côté athlète (même chemin
`postIntervals`/toast que le reste de l'intégration Intervals.icu) si jamais un champ s'avérait
incorrect — pas un échec silencieux. **Intervals.icu n'a pas de modèle structuré séries/répétitions
pour une activité créée via l'API** (confirmé par les retours de la communauté) —
`formatStrengthLogDescription()` (`strength-log-types.ts`, pur/testé) met donc le détail série par
série en texte libre dans `description`, une ligne par exercice. **Pas d'upsert par id externe**
(contrairement à `/events`) : renvoyer la même séance créerait un doublon plutôt qu'une mise à jour
— `intervalsActivityId` (nouveau champ sur `StrengthSessionLog`, posé au premier envoi réussi) sert
de garde côté UI (`use-strength-log-export.ts` désactive le bouton une fois présent).

**`durationSeconds`** (nouveau champ sur `StrengthSessionLog`) — le chrono de
`LiveStrengthSessionView` existait déjà mais n'était jusqu'ici jamais persisté ; nécessaire pour
renseigner `moving_time` à l'export. Absent pour une séance loguée via le formulaire rétroactif
(`log-strength-session-dialog.tsx`, qui ne suit pas le temps).

**Bouton d'export** sur chaque entrée muscu du Journal (`rides-journal-tab.tsx`) — pas sur les
sorties vélo juste à côté, qui viennent déjà d'Intervals.icu (sync entrant) : une séance muscu n'a
aucun capteur/montre qui la synchronise automatiquement, d'où ce geste manuel. Remplacé par une coche
une fois exportée.

**"Weight Lifted" (kg_lifted) + Load (session_rpe)** — retour utilisateur après un premier envoi
réel, capture d'écran de l'activité créée sur Intervals.icu à l'appui : "ça ne revoit pas beaucoup
d'informations... alors qu'on a la charge, le temps... Je ne sais pas si c'est possible le load."
Le premier export ne remplissait que `name`/`description`/`moving_time` — deux champs réels
d'Intervals.icu restaient donc à "?" sur l'activité (Weight Lifted, Load) alors que l'app a déjà (ou
pourrait avoir) de quoi les renseigner honnêtement. Les deux noms de champ exacts ont été confirmés
via le schéma OpenAPI public d'Intervals.icu (`kg_lifted`, `session_rpe` sur `Activity`) plutôt que
devinés — même sandbox network-blocked que documenté plus haut, contourné cette fois en téléchargeant
le spec JSON tiers directement (`raw.githubusercontent.com`, non bloqué) et en l'inspectant en local
plutôt qu'en résumé tronqué.
- **`totalWeightLiftedKg()`** (`strength-log-types.ts`, pur/testé) — somme reps × charge sur chaque
  série qui porte une charge, exact via `setsDetail` (suivi en direct) ou dégradé sur
  `sets × loadKg × répétitions moyennes de la chaîne "reps"` sinon (saisie rétroactive, voir
  `averageRepsCount`). Une série au poids du corps (sans charge) est ignorée plutôt que de lui
  attribuer un poids corporel estimé. Calculable à 100% depuis les données déjà loguées — aucune
  nouvelle saisie demandée à l'athlète, envoyé systématiquement (sauf séance purement poids du corps,
  où `weightLiftedKg` reste 0 et n'est alors pas envoyé — "?" reste honnête plutôt qu'un zéro trompeur).
- **Load — décision consciente de ne PAS l'inventer.** Le Load d'Intervals.icu dépend normalement de
  la FC pendant l'effort (absente : aucune séance muscu de cette app ne capte de FC) ; à défaut, le
  seul signal qu'Intervals.icu peut exploiter pour une activité manuelle est `session_rpe` (1-10) —
  jamais calculé côté app (pas de formule sRPE maison, cohérent avec la discipline "jamais un chiffre
  inventé" documentée partout ailleurs dans ce fichier). `StrengthSessionLog.sessionRpe` est donc une
  nouvelle saisie OPTIONNELLE et réelle de l'athlète : un petit sélecteur 1-10 en bas de
  `LiveStrengthSessionView` (juste avant "Terminer la séance", RPE non renseigné = séance quand même
  loguable) et un champ numérique optionnel dans `LogStrengthSessionDialog` (saisie rétroactive). Si
  absent, `session_rpe` n'est simplement pas envoyé — Load reste "?" côté Intervals.icu plutôt qu'un
  nombre halluciné.

## Suivi en direct — pause/reprise, recommencer, modifier une série validée

Retour utilisateur : "revoir le fonctionnement du chronomètre... qu'on puisse mettre pause et/ou
recommencer le training, il faudrait aussi pouvoir modifier lorsqu'un exercice a été validé" —
inspiré d'un tour d'horizon de Hevy (référence du marché pour le suivi de musculation en direct).

**Pause/reprise** (`LiveStrengthSessionView`) — le chrono de séance était jusqu'ici un simple
horodatage de départ sans façon de le suspendre. `isPaused`/`pausedAtRef`/`totalPausedMsRef` :
`elapsedSeconds` se fige à l'instant de la mise en pause plutôt que de continuer à avancer, et
soustrait le temps cumulé passé en pause une fois repris — jamais remis à zéro par une pause, juste
suspendu. Conséquence directe et voulue : le `durationSeconds` envoyé à l'export Intervals.icu (voir
section ci-dessus) exclut déjà le temps de pause, sans changement côté export. État persisté dans le
brouillon localStorage (`StrengthSessionDraft.isPaused`/`pausedAt`/`totalPausedMs`) au même titre que
la progression, pour qu'une pause en cours au moment d'une fermeture accidentelle de l'onglet reste
exacte à la réouverture.

**Recommencer** (`handleRestart`) — remet TOUT à zéro (progression, chrono, pause, repos, RPE) comme
une nouvelle ouverture de la même séance ; `buildFreshProgress()` (le même calcul de préremplissage
que l'ouverture initiale, extrait en fonction réutilisable plutôt que dupliqué) reconstruit la
progression vierge. Confirmé via `AlertDialog` (même patron que la suppression de compte dans
`danger-zone-card.tsx`) car destructif — contrairement à dé-valider une seule série (voir ci-dessous),
il n'y a pas de retour en arrière possible une fois confirmé.

**Modifier une série déjà validée** — les champs reps/temps tenu/charge d'une série restent
désormais éditables même une fois "faite" (plus de `disabled={set.done}`, Hevy laisse pareillement
les champs toujours éditables) ; le bouton "Fait" devient un bouton d'annulation (icône `Undo2`) qui
redé-valide la série plutôt que de rester inerte une fois cochée. `restKeyRef` retient quelle série
précise (`exIndex-setIndex`) a déclenché le décompte de repos en cours : dé-valider CETTE série
l'annule, dé-valider une AUTRE série (plus ancienne, pendant qu'un repos plus récent tourne) laisse
le décompte en cours tranquille — évite qu'une simple correction de charge sur une vieille série ne
coupe le repos en cours d'un athlète qui vient d'enchaîner une série plus tard dans la séance.

## Suivi en direct v2 — record personnel, contexte, repos ajustable, écran allumé, technique

Retour utilisateur, en réponse à une liste de propositions inspirées d'un tour d'horizon de Hevy :
badge record personnel (oui, avec un vrai soin UX/UI), contexte "dernière fois" visible en direct
(oui), note par exercice pendant la séance (non — préféré : une note de séance globale AVANT
l'envoi Intervals.icu), série improvisée/exercice libre ajouté en direct (non aux deux), sauter un
exercice explicitement (oui), ajuster le repos en direct (oui), calculateur de plaques (non) — plus
deux demandes indépendantes : écran toujours allumé pendant le suivi, et un accordéon de bonne
technique par exercice.

**Badge record personnel** (`isNewPersonalRecord`, `LiveStrengthSessionView`) — `exercisePRMap`
(calculé une fois à l'ouverture, `useMemo`) retient la charge max déjà loguée par exercice
(`exerciseHistory`, jamais la séance en cours). Valider une série dont la charge dépasse ce max ET
toute série déjà faite plus tôt dans CETTE séance déclenche un toast "🏆 Nouveau record personnel !"
et marque la série (`prSetKeys`, clé `exIndex-setIndex`) — un `Trophy` ambre reste affiché sur la
ligne, fond ambre plutôt que le fond lime habituel d'une série "faite", pour rester visible après le
toast. Dé-valider la série retire le badge (même logique que `restKeyRef` pour le repos). Jamais un
score inventé (pas de 1RM estimé) — juste "cette charge bat-elle la meilleure connue ?".

**Contexte "dernière fois"** — la donnée servait déjà à préremplir les champs
(`buildFreshProgress`) mais n'était jusqu'ici jamais réaffichée en clair pendant la séance,
contrairement à `LogStrengthSessionDialog` (saisie rétroactive). Une ligne `Dernière fois (date) :
Nx... @ Ykg` sous le nom de l'exercice, dès qu'un historique existe.

**Note de séance avant export** (`StrengthLogExportButton`, nouveau composant) — retour
utilisateur : "pas nécessaire [par exercice], nous pouvons faire une note après la séance avant
d'envoyer sur intervalles". Le bouton d'export du Journal (`rides-journal-tab.tsx`) devient une
`Popover` avec un `Textarea` optionnel plutôt qu'un envoi immédiat au clic — "Envoyer sans note"
reste un simple clic, la Popover n'ajoute une étape que si l'athlète a effectivement quelque chose à
dire. `exportLog(log, note?)` (`use-strength-log-export.ts`) ajoute la note à la `description`
envoyée à Intervals.icu (`"\n\nNotes : ..."`, Intervals.icu n'a pas de champ notes dédié sur une
activité manuelle) ET la persiste (`StrengthSessionLog.sessionNotes`) pour rester visible même sans
export.

**Sauter un exercice explicitement** (`skippedExercises`, `toggleSkipExercise`) — ne rien valider
suffisait déjà techniquement (`handleFinish` filtre les exercices à 0 série faite), mais restait
ambigu visuellement ("pas encore fait" vs "volontairement sauté"). Un bouton "Passer" par exercice,
disponible uniquement tant qu'aucune série n'est validée (sauter un exercice déjà entamé n'a pas de
sens — "Recommencer" est le geste pour repartir de zéro sur un exercice mal engagé) ; l'exercice
sauté s'affiche grisé, ses champs masqués.

**Repos ajustable en direct** (`adjustRest`) — boutons `-15s`/`+15s` dans le bandeau de repos, à
côté de "Passer". Ajuste uniquement le décompte EN COURS (`restEndAt`), clampé à 0 — la durée par
défaut des prochaines séries reste celle décidée par l'IA (`restSeconds`), pas modifiée en cascade.

**Écran toujours allumé** (Screen Wake Lock API) — retour utilisateur : "l'écran de l'iPhone ne
s'éteint pas parce que c'est vraiment pénible de faire le suivi". Contrairement au Bluetooth (voir
la discussion capteur HR — Web Bluetooth n'est PAS supporté sur iOS, position de principe
WebKit/Apple, y compris sous Chrome sur iPhone qui tourne sur le même moteur WebKit imposé par
Apple), Wake Lock EST supporté par Safari iOS depuis la version 16.4 — vérifié à jour, pas juste la
mémoire d'entraînement du modèle. `navigator.wakeLock.request('screen')` à l'ouverture, redemandé à
chaque retour de visibilité (l'OS relâche automatiquement le verrou quand l'onglet passe en
arrière-plan) — feature-detect + échec avalé silencieusement (permission refusée, navigateur
ancien), jamais bloquant pour la séance elle-même.

**Accordéon "bonne technique"** (`exercise-technique.ts`, contenu statique, testé) — retour
utilisateur : "un lien aussi descriptif, condensé en accordéon... la bonne technique à avoir". Keyé
par `pattern` (le mouvement — bilatéral lourd, charnière de hanche, unilatéral, anti-extension,
anti-rotation/latéral, cheville/mollet — champ déjà présent sur chaque `StrengthExercise` du schéma
S05) plutôt que par nom d'exercice exact : le nom est du texte libre généré par l'IA ("Squat",
"Presse à cuisses"...), donc non énumérable, alors que les 6 patterns du référentiel couvrent déjà
tout exercice muscu que cette app génère. Contenu rédigé une fois et relu — pas soumis à la
discipline "jamais un chiffre inventé" (ce sont des repères techniques génériques établis, pas une
donnée personnelle de l'athlète), mais jamais généré à la volée par le modèle non plus. Un
`Accordion` collapsible en bas de chaque carte d'exercice (masqué si l'exercice est sauté).

**Vérification pause/reprise/recommencer/terminer** — relu à la demande de l'utilisateur : les
quatre s'enchaînent correctement (`elapsedSeconds` reste cohérent à travers pause→reprise→
terminer, `handleRestart` remet bien tout l'état à zéro y compris pause/repos/RPE/badges PR/
exercices sautés). Aucun bug trouvé — confirmé sans changement de code.

**⚠️ Vérification visuelle non faite dans ce sandbox** — la page jetable habituelle
(`preview-strength-session`, même patron que `preview-recipe` pour la landing page) a été créée puis
supprimée sans capture Playwright exploitable : le serveur de dev de ce sandbox échoue sur TOUTE
page (pas seulement celle-ci) avec une erreur de décodage de `favicon.ico` ("The PNG is not in RGBA
format"), un problème d'environnement préexistant sans rapport avec ce changement. Les classes
Tailwind ajoutées (ring de focus, badge ambre PR, opacité de l'exercice sauté...) suivent les
conventions déjà en place ailleurs dans l'app (voir Design System plus haut) mais n'ont pas été
vérifiées à l'écran — à confirmer par l'utilisateur au premier usage réel.

## Suivi en direct v3 — corrections après premier vrai usage (captures d'écran)

Retour utilisateur, deux captures d'écran d'un vrai téléphone à l'appui (la vérification visuelle
manquante ci-dessus, faite cette fois par l'utilisateur plutôt que par Playwright) : "ça me plaît,
il faut juste fixer les boutons Fait et Valider... la planche latérale affiche 25 reps au lieu de 25
secondes... je ne sais pas pourquoi tu rajoutes le poids pour ce type d'exercice... un timer plus
grand écran pour les exercices tenus."

**Débordement des boutons "Fait"/"Valider" hors du cadre de la carte** — chaque ligne de série
(numéro + input reps/temps + libellé unité + input charge + bouton) dépassait la largeur utile d'un
écran de téléphone (~340px), le bouton étant poussé hors du cadre visible plutôt que de passer à la
ligne. Corrigé par plusieurs réductions cumulées plutôt qu'un seul gros changement : bouton
Valider/Fait devenu icône seule (`size="icon"`, `Check`/`Undo2`, texte "Valider"/"Fait" retiré —
retour utilisateur : "peut-être juste le logo" — le libellé survit en `aria-label`/`title` pour
l'accessibilité) ; numéro de série réduit à un simple chiffre (`#`, largeur `w-5`) plutôt que "Série
N" répété sur chaque ligne ; le libellé d'unité "reps ×"/"tenu ×" répété par ligne est retiré au
profit d'une seule ligne d'en-tête de colonnes au-dessus de la liste (`#` / `Reps` ou `Temps` /
`Charge`), alignée sur les mêmes largeurs `w-5`/`w-16`/`w-9` que les lignes — plus proche du tableau
compact de Hevy que d'un libellé répété. Marge confortable désormais même sur un iPhone SE.

**⚠️ `isHoldReps()` seule ne suffisait pas** — capture d'écran à l'appui : "Planche latérale"
affichée en reps (25) plutôt qu'en temps tenu, alors que "Planche" juste au-dessus s'affichait
correctement. Cause : `isHoldReps()` ne lit QUE la chaîne `reps` texte-libre générée par l'IA (le
suffixe "s" de "30-45s") — un signal fragile qui peut manquer selon la génération, comme ici. Corrigé
en ajoutant un second signal, structuré et fiable celui-là : les patterns `anti-extension`/
`anti-rotation-lateral` (gainage) sont TOUJOURS tenus dans cette app par construction (voir S05/
`CORE_PATTERNS`, `strengthSessionValidator.ts` — jamais comptés en répétitions). `isHold` devient
`isHoldReps(reps) || pattern === 'anti-extension' || pattern === 'anti-rotation-lateral'` — le
pattern sert de garde-fou structuré même quand le texte libre de l'IA omet la convention "s".

**Charge (kg) masquée pour le gainage** — retour utilisateur : "je ne sais pas pourquoi tu rajoutes
le poids... je ne sais pas si c'est nécessaire pour ce type d'exercice". Le champ Charge n'a
jamais de sens réel pour `anti-extension`/`anti-rotation-lateral` dans cette app : la génération IA
documente déjà ces patterns comme `loadGuidance: "Poids du corps"` (voir S05,
`plan-week-sessions-output.test.ts`) — masquer le champ plutôt que de le laisser vide-mais-visible
aligne l'UI sur ce que l'IA produit déjà réellement, sans qu'il s'agisse d'une règle inventée pour
l'occasion. `isCorePattern` (même détection que `isHold` ci-dessus, sans le repli textuel) gate le
rendu de l'input.

**Chrono grand écran pour un exercice tenu** (`holdTimer`, overlay `fixed inset-0 z-[60]`) — retour
utilisateur : "quand on est en position planche, ce qu'on veut c'est pouvoir regarder le temps
facilement... dès qu'on a fini on appuie sur le chronomètre, ça arrête le temps de l'exercice, ça le
met dans l'application et ça lance le temps de pause". Un bouton ▶ à côté du champ temps (visible
tant que la série n'est pas faite) ouvre un plein écran — nom de l'exercice + chrono géant (`text-8xl`)
qui compte depuis l'instant du tap — dont TOUTE la surface est une zone de tap pour arrêter (pas
besoin de viser un petit bouton en position planche). `stopHoldTimer()`/`finishHoldSet()` posent le
temps écoulé dans `reps` ET marquent la série faite EN UN SEUL `updateSet` (plutôt que deux appels
séparés dont l'ordre serait fragile), ce qui déclenche directement le décompte de repos derrière —
exactement l'enchaînement demandé. Complète la saisie manuelle du champ (toujours possible, pour le
cas où le téléphone n'est pas dans une position lisible pendant l'exercice), ne la remplace pas.

**`ex.reps` d'un exercice tenu affiché en "dernière fois"** — corrigé au passage pour rester cohérent
avec le fix ci-dessus : `lastKnown.reps` (une chaîne "30", venant de `ExerciseHistoryPoint`) passe
maintenant par `formatTimer(Number(...))` quand `isHold`, pour afficher "0:30" plutôt que l'entier nu
"30" qui laissait croire à des répétitions.

## Plan d'entraînement — vue calendrier (remplace le long scroll)

Retour utilisateur, capture d'écran (export PDF de l'app) à l'appui : "c'est pas idéal encore des
long scroll beaucoup d'info et on peut se perdre, et si on faisait une calendar view? un peu à
l'exemple de intervals, et peut-être en donnant un visual de l'activité (avec zone de puissance/
couleurs) etc pour que l'athlète sache ce qu'il a à faire. De plus ça permettrait en drag and drop ou
en ajustant la date de modifier le plan (tout en gardant l'option peut-être via un bouton) de
réajuster le plan basé sur ce qui a été réalistiquement fait." Décisions prises avant de coder
(`AskUserQuestion`) : tout le chantier en une fois (pas de phasage), et un sélecteur de date
tap-friendly plutôt qu'un vrai glisser-déposer tactile (plus fiable sur mobile, aucune nouvelle
dépendance comme `@dnd-kit`).

**Remplace l'ancien accordéon** (`TrainingPlanTab` : 12 cartes-semaine empilées, chacune développable
en cliquant, contenant elle-même la liste de ses séances) par deux nouvelles vues qui coexistent :
- **`PlanOverviewGrid`** — une ligne compacte par semaine (phase, focus, volume, 7 pastilles de
  couleur) pour l'orientation dans le plan entier, à l'exemple du calendrier Intervals.icu. Taper une
  semaine la sélectionne.
- **`PlanWeekCalendar`** — la semaine sélectionnée en détail : une bande de 7 jours en défilement
  horizontal (pas une grille 7 colonnes rigide, illisible sous ~400px de large), chaque jour coloré
  selon l'intensité de sa séance. Taper un jour avec une séance ouvre une feuille (`Sheet`, bas
  d'écran) avec le détail complet — c'est ce détail qui remplace le long scroll : plus besoin de
  dérouler 12 semaines pour lire une seule séance.
- **`PlanSessionDetail`** — le contenu détaillé d'UNE séance (badges de statut, alimentation,
  exercices muscu, validation S05, sélecteur de date, boutons d'action), extrait tel quel de
  l'ancien `WeekSessionsPanel` sans changement de comportement — seul son contexte d'affichage change
  (une feuille de détail par jour tapé, plus un accordéon de liste).

**Couleur d'intensité par jour — décision consciente sur la source des données**
(`plan-calendar-types.ts`, pur/testé) : les vraies zones de puissance seconde-par-seconde
(`computePowerZoneDistribution`, `ride-analysis-types.ts`) exigent le flux détaillé d'UNE activité —
un fetch réseau à part entière, bien trop coûteux à répéter pour chaque jour d'un calendrier de
plusieurs semaines. Deux sources différentes selon l'état de la séance, toutes deux déjà chargées en
masse, jamais un flux re-téléchargé pour l'occasion :
- **Séance déjà FAITE** — `completedRideZone()` préfère `icu_intensity` (Intensity Factor déjà
  calculé par Intervals.icu = NP/FTP, présent dans la liste d'activités déjà fetchée) ; à défaut,
  `bestAverageWatts()/ftp` (même helper que le reste de l'app). Null si ni l'un ni l'autre n'est
  calculable — le jour affiche alors une marque "faite" neutre plutôt qu'une couleur devinée.
- **Séance PLANIFIÉE** — `parseStructuredWorkoutProfile()` parse le script "workout builder" déjà
  généré par l'IA (voir `STRUCTURED_WORKOUT_SYNTAX`, jamais interprété côté client avant ce
  chantier) en une liste d'étapes avec leur cible %FTP, expansées selon le suffixe "Nx" de répétition
  de section. `averageIntensityPct()` en tire une moyenne pondérée par la durée, classée dans
  l'échelle Coggan 7 zones (`POWER_ZONES`, désormais exportée depuis `ride-analysis-types.ts` — même
  référentiel que l'analyse de sortie, pas une deuxième table). Ne lève jamais d'exception : une
  ligne illisible (ex. une cible en watts absolus plutôt qu'en %, cas rare) est simplement ignorée.
- La musculation n'a pas de %FTP — traitée à part visuellement (icône haltère, teinte primaire),
  jamais forcée dans l'échelle de couleur des zones.
- Sept couleurs réelles (jamais une classe Tailwind — même piège documenté pour `tsb-zones.ts`/
  `ring-metrics.ts`, une couleur posée en `style` inline plutôt qu'une classe `bg-*`), dégradé
  bleu→vert→jaune→orange→rouge→violet du plus facile au plus dur.

**Déplacer une séance** — inchangé dans sa mécanique (`moveSessionDate`, déjà en place depuis "Plan
figé par jour" : un simple `<Input type="date">`, borné à la semaine via `clampDateToWeek`) ; ce qui
change est son emplacement, maintenant dans `PlanSessionDetail` au sein de la feuille de détail
plutôt que dans l'ancien accordéon. Retour utilisateur explicitement tranché avant de coder : tap +
sélecteur de date plutôt qu'un vrai glisser-déposer tactile.

**"Recalibrer maintenant"** — la recalibration automatique existait déjà (voir plus bas, section
"Plan d'entraînement — figé par jour") mais tournait silencieusement, seulement à l'ouverture de
l'onglet, sans bouton. `recalibrateNow()` (`use-training-plan.ts`) expose le MÊME chemin
(`weekNeedsRecalibration` + `runRecalibration`) sur demande explicite, avec un retour visible (toast)
que l'automatique n'a jamais eu — si rien n'est dû (aucune semaine terminée pas encore prise en
compte), le dit honnêtement ("Rien à recalibrer") plutôt que de forcer une deuxième recalibration
d'une semaine déjà traitée. `isRecalibrating` (nouveau state, reflète `recalibratingRef` pour l'UI —
le ref seul ne déclenche pas de re-render) anime le bouton pendant l'appel IA.

**Génération automatique de la semaine courante** — l'ancien accordéon ne générait les séances type
d'une semaine qu'au premier clic pour la déplier (`toggleWeek`). La vue calendrier n'a plus ce geste
d'expansion : la semaine courante est désormais générée automatiquement à l'arrivée sur l'onglet si
elle ne l'est pas déjà (`autoGeneratedRef` dans `TrainingPlanTab`, garde contre les doubles appels),
pour que l'athlète voie sa semaine déjà composée sans action — exactement "que l'athlète sache ce
qu'il a à faire". Les autres semaines restent lazy (bouton "Proposer les séances" dans
`PlanWeekCalendar`/`PlanOverviewGrid`), pour ne jamais déclencher tous les appels IA du plan d'un
coup à l'ouverture.

## Plan d'entraînement — vue calendrier v2 : repli de phase, expansion inline, vigilance compacte

Retour utilisateur après premier usage réel de la vue calendrier ci-dessus : "étant donné que l'IA
génère seulement une semaine de plan d'entraînement, les petites pastilles pour le reste du plan
d'entraînement sont vides... il y a très peu d'intérêt. Est-ce que l'on devrait générer le plan
entièrement... ou pas?... Je pense que [garder juste la semaine en cours, avec une couleur
particulière pour le thème comme précédemment] a plus de sens." Question explicitement tranchée par
l'utilisateur lui-même dans son propre message : **ne pas générer tout le plan d'avance** — ça irait
à l'encontre du principe déjà en place "jamais tous les appels IA du plan d'un coup" (voir
`autoGeneratedRef` ci-dessus). `PlanOverviewGrid`/`WeekRow` affichent maintenant le badge de phase
(`PHASE_LABELS`/`PHASE_BADGE_CLASS`, déplacées de `training-plan-tab.tsx` vers des exports de
`training-plan-types.ts` pour être partagées) à la place des 7 pastilles quand `week.sampleSessions`
est absent — même table que l'ancien accordéon pré-calendrier, "comme c'était précédemment". La
semaine courante (seule générée automatiquement) garde ses 7 vraies pastilles d'intensité,
inchangées.

**Expansion inline** — retour utilisateur : "j'irai mettre chaque séance d'entraînement de la
semaine en cours directement sous la semaine en cours." `PlanOverviewGrid` accepte désormais un prop
`renderExpanded: (week: PlanWeek) => ReactNode`, rendu directement sous la ligne de la semaine
sélectionnée (à l'intérieur de la boucle `weeks.map`, pas après). `training-plan-tab.tsx` n'a plus de
bloc séparé `{selectedWeek && (...)}` sous toute la grille — le header de semaine (badges phase/
actuelle/ajustée) + `PlanWeekCalendar` sont passés tels quels comme ce `renderExpanded`.

**Vigilance compacte** (`plan-attention-types.ts`, pur/testé + `PlanAttentionBadge`) — retour
utilisateur : "tu as fait à chaque fois... des box de warning... ça prend quand même pas mal de
place sur la page et ça rallonge [la page]... je me demande s'il ne serait pas plus user friendly de
simplement avoir des pastilles ou des petits points d'exclamation, un, deux, trois selon le nombre de
warnings et qu'après l'utilisateur clique sur ce warning pour le voir." Avant ce correctif,
`training-plan-tab.tsx` empilait jusqu'à trois blocs toujours dépliés : la bannière de verdict
(`currentVerdict`), chaque chaîne de `activePlan.warnings[]`, et le contrôle `loadProgressionCheck`
(plan-check-8). `buildPlanAttentionItems()` aplatit ces trois sources en une seule liste
`AttentionItem[]` (`{severity: 'warn'|'block', text, ruleIds?}`) ; `PlanAttentionBadge` affiche un
unique bouton compact (icône + "N points de vigilance") qui ouvre une `Popover` listant chaque item —
remplace entièrement les trois blocs. Sévérité honnête préservée (retour utilisateur : "si on a des
box rouges, s'il y a vraiment un point de vigilance et que l'athlète ne devrait pas s'entraîner") :
`attentionOverallSeverity()` colore le déclencheur en rouge (`text-destructive`) si au moins un item
est `'block'`, en ambre sinon — jamais aplati en un point d'exclamation générique, et chaque item
déplié garde sa propre couleur/icône (`ShieldAlert` rouge vs `AlertTriangle` ambre) plus sa
`SourceCitation` quand il cite une règle (le contrôle de progression de charge). Placé à côté du
déclencheur "Pourquoi ce plan ?" existant — les deux sont le même geste "taper pour en savoir plus".
Note : `checkLoadProgressionWithoutDeload` (planValidator.ts) ne produit en pratique jamais
`'block'` aujourd'hui (seulement `'insufficient_data'|'warn'|'ok'`) — `buildPlanAttentionItems` gère
ce cas par cohérence de type, sans dépendre de cette garantie fragile.

## Coach — Aujourd'hui et Plan redéfusionnés

Retour utilisateur, après usage réel de la fusion documentée dans "Page Coach restructurée : 7 → 6
sous-onglets" (plus haut) : "je reste vraiment pas sûre d'avoir le côté plan et séances du jour sur
le même onglet... est-ce que tu peux faire une analyse critique et voir ce qui serait le plus
acceptable pour l'athlète ?"

**Diagnostic** — au moment de la fusion, "Aujourd'hui" (`DailyWorkoutTab`) et "Plan"
(`TrainingPlanTab`) étaient tous les deux légers : la fusion avait du sens, planifier une séance et
consulter son plan étaient le même geste mental. Depuis, `TrainingPlanTab` a grossi de façon
organique (le chantier "vue calendrier" : grille du plan entier, semaine dépliée inline, badge de
vigilance, journal des recalibrations — voir les deux sections "vue calendrier" ci-dessus) — il est
devenu un vrai écran de *gestion*, consulté par intermittence, pas un compagnon léger du geste
quotidien. Un séparateur visuel ("Plan complet") avait déjà été ajouté une fois pour rendre le long
scroll résultant plus lisible — un pansement sur le symptôme, pas la cause.

**Relu contre `COACH_UX_AUDIT.md` §2-3** (recherche Join/Frive/TrainerRoad déjà faite pour l'audit
précédent) : le motif commun des 3 concurrents n'est pas "plan vs séance du jour" sur un même écran
ou pas — Join fusionne bien readiness + séance du jour + *aperçu* de la semaine sur un seul écran,
mais c'est un résumé compact, pas un calendrier de 12 semaines éditable avec journal d'historique.
TrainerRoad sépare explicitement : son écran "Career" (glance quotidien : prochaine séance +
progression) est une destination, son "Calendar" (parcourir/éditer le plan) en est une autre. Le vrai
distinguo est **coup d'œil quotidien vs écran de gestion occasionnel** — pas la présence ou non d'un
plan à l'écran.

**Décision, tranchée par l'utilisateur après une analyse à deux options** (`AskUserQuestion` :
séparer en deux onglets vs garder fusionné avec le plan replié par défaut) : **séparer à nouveau**.
`coach/page.tsx` : `VALID_TABS` passe de 6 à 7 entrées (`'today'` ajouté, `'plan'` inchangé) ;
`TabsList` affiche désormais 5 déclencheurs (Aujourd'hui, Plan, Journal, Météo & Tenue, Stella) au
lieu de 4 — le menu "Plus" (Mémoire coach/Bibliothèque) reste inchangé à 2. "Aujourd'hui"
(`PendingFeedbackBanner` + `DailyWorkoutTab`) redevient l'onglet par défaut et son propre
`TabsContent` ; "Plan" (`TrainingPlanTab` seul, plus de séparateur "Plan complet" — devenu inutile,
les deux sont maintenant deux écrans distincts) redevient sa propre destination. Bénéfice secondaire
non cherché : `TrainingPlanTab` (code-splitté via `next/dynamic`) ne charge plus au premier rendu de
la page — avant, il partageait le même `TabsContent` qu'Aujourd'hui donc chargeait dès l'ouverture,
"à la demande" en théorie seulement ; maintenant qu'il a son propre onglet, le lazy-loading devient
réel.

Textes de Stella (`coach-chat-flow.ts`, system prompt) mis à jour en cohérence — référençaient encore
"Proposition du jour" et "Plan" (les noms d'onglets d'avant la fusion documentée plus haut, jamais
corrigés au moment de celle-ci) plutôt que "Aujourd'hui" et "Plan", les vrais libellés actuels vers
lesquels Stella renvoie l'athlète quand on lui demande une séance/un plan structuré.

## Plan calendrier v3 : statut visible, reprogrammer une séance manquée, mini-graphique de séance

Retour utilisateur, capture d'écran de la semaine dépliée à l'appui : "on ne retourne pas les séances
qui ont effectivement été effectuées... on ne sait pas si la séance est effectuée ou pas effectuée ou
si elle a été loupée. Il faudrait sûrement pouvoir donner la possibilité de, si une séance est
loupée [...] remettre quelque part dans la semaine... pourquoi là on n'utilise pas à la façon
intervalles la vue avec les zones cible, le temps... un peu comme un graphique, comme c'est sur
intervalles, ça serait sûrement un petit peu plus visuel." Trois demandes distinctes, sur la bande de
jours compacte de `PlanWeekCalendar` (la vue "preview" visible directement sous la semaine dépliée) :

**1. Statut réalisée/manquée invisible à ce niveau compact** — la feuille de détail
(`PlanSessionDetail`, ouverte au tap d'un jour) affichait déjà des badges "Réalisée"/"Manquée" clairs,
mais la bande de jours elle-même ne portait qu'un traitement discret (opacité + barré pour une séance
manquée, rien pour une séance réalisée) — insuffisant pour juger d'un coup d'œil sans ouvrir chaque
jour. Chaque tuile de séance dans la bande affiche désormais une icône explicite
(`CheckCircle2`/`XCircle`, même vocabulaire que `PlanSessionDetail`) en plus du traitement existant.

**2. Reprogrammer une séance manquée** — le déplacement d'une séance existait déjà (sélecteur de date
dans `PlanSessionDetail`, borné à la semaine) mais restait un geste générique, pas une action pensée
pour ce cas précis. `nextAvailableWeekDate()` (`training-plan-types.ts`, pur/testé) trouve le premier
jour de la semaine — à partir de DEMAIN, jamais un jour déjà passé — qui n'est pas déjà pris par une
autre séance de la semaine ; un nouveau bouton "Reprogrammer" apparaît à côté du badge "Manquée" dans
`PlanSessionDetail` et y déplace directement la séance en un tap (`onMoveDate` réutilisé tel quel).
Désactivé (jamais un repli inventé) si la semaine est déjà pleine à partir de demain — l'athlète
retombe alors sur le sélecteur de date manuel juste en dessous. **"Régénérer le plan pour la fin de
la semaine"** (l'autre volet de cette demande) n'a pas nécessité de nouveau mécanisme : le bouton
"Régénérer" de `PlanWeekCalendar` (déjà en place, régénère l'intégralité des séances type de la
semaine via l'IA) couvre déjà ce besoin — pas dupliqué.

**3. Mini-graphique de profil de séance, façon "workout builder" Intervals.icu** — remplace la simple
pastille de couleur unique (une couleur pour toute la séance) par un profil par étape. `WorkoutProfileBar`/
`workoutProfileBars()` (`plan-calendar-types.ts`, pur/testé) convertissent le profil déjà parsé
(`parseStructuredWorkoutProfile`, voir "vue calendrier" plus haut) en barres : largeur = part de la
durée totale, hauteur = **%FTP relatif au PIC de la séance** (jamais une échelle %FTP absolue — sinon
une sortie d'endurance à 30-60% et une séance VO2max à 110-120% rendraient toutes les deux des barres
"hautes" ou "basses" sans repère commun ; relatif au pic, chaque séance reste lisible sur son propre
profil), couleur = zone Coggan (`zoneForPct`, même échelle que `sessionZone` — pas une deuxième
palette). Plancher à 4% de hauteur pour qu'une étape de récupération à faible %FTP reste visible
plutôt que de s'aplatir à ~0px. Nouveau composant `WorkoutProfileChart` (`workout-profile-chart.tsx`,
rendu pur — la logique de calcul vit dans `workoutProfileBars`, testée séparément), utilisé à deux
tailles : compact (12px de haut) dans chaque tuile de la bande de jours, détaillé (48px) en tête de
`PlanSessionDetail`. Cycling uniquement (`session.sessionKind !== 'strength'`) — la musculation n'a
pas de %FTP, garde son traitement icône haltère existant ; `[]` (composant qui ne rend rien) pour une
séance sans script structuré exploitable, jamais un graphique vide ou inventé.

## Plan : voir l'activité liée à une séance réalisée

Retour utilisateur : "est-il possible de voir l'activité qui est liée à l'activité planifiée ?" —
une séance du plan marquée "Réalisée" (`matchSessionCompletion`, voir "Lien réalisé/prévu" plus haut)
savait déjà QU'elle avait été faite, mais ne gardait jamais l'id de l'activité Intervals.icu
réellement rapprochée : impossible d'ouvrir cette activité depuis le plan, il fallait la retrouver à
la main dans le Journal.

**`SessionCompletion.activityId`** (`training-plan-types.ts`) — nouveau champ optionnel, présent
uniquement pour une séance cycling `'done'`. `CyclingActivityLike` porte désormais un `id` (en plus
de `startDate`/`durationMinutes`), et `matchSessionCompletion()` le recopie dans `activityId` au
moment du rapprochement. `getSessionCompletion()` (`use-training-plan.ts`) thread `a.id` (l'id
Intervals.icu réel, déjà présent sur `IntervalsActivity` mais jusqu'ici jeté au moment de construire
la liste `cyclingActivities` allégée) — aucun nouveau fetch, la donnée était déjà chargée. Absent
côté musculation (`SessionCompletion` reste rapproché via `strengthSessionLogs`, pas une activité
Intervals.icu — pas d'équivalent "voir l'activité" pour ce cas aujourd'hui, une séance muscu n'a pas
de fiche Intervals.icu à visiter).

**`PlanSessionDetail`** — deux nouveaux boutons apparaissent à côté du badge "Réalisée" quand
`activityId` est présent, réutilisant tels quels les mêmes mécanismes que le Journal
(`rides-journal-tab.tsx`) plutôt que d'en dupliquer la logique : un lien "Voir sur Intervals.icu"
(`https://intervals.icu/activities/{id}`, nouvel onglet — même URL que le lien de ligne du Journal)
et un bouton "Analyser" qui ouvre `RideAnalysisDialog` (`ride-analysis-dialog.tsx`, déjà existant —
analyse IA de sortie, stockée dans `rideAnalyses/{activityId}`, régénérable) directement depuis la
séance du plan.

## Cyclisme : aperçu de la séance prévue + fix auto-génération

Retour utilisateur : "revenons sur la proposition de mettre sous les indicateurs clef du jour la
séance « prévue » au plan du jour (si pas de plan un bouton pour préparer le plan), un autre bouton
pourrait être prévoir une autre activité." Place le geste "que dois-je faire aujourd'hui ?"
directement à côté des indicateurs de forme (Forme/Récupération/Sommeil) sur Cyclisme, plutôt que
d'exiger un aller-retour de nav vers Coach — même motif "readiness + séance du jour sur un seul
écran" documenté dans `COACH_UX_AUDIT.md` (Join/TrainerRoad), appliqué ici SANS dupliquer tout
`DailyWorkoutTab` : Cyclisme reste la page données (voir "Coach" plus haut — "Cyclisme redevient
purement la page données"), Coach reste seul propriétaire de la génération/l'ajustement de la
séance elle-même.

**`TodaysSessionCard`** (`todays-session-card.tsx`) — nouvelle carte dans le panneau "Aujourd'hui"
de `performance-bento.tsx`, juste sous les anneaux Forme/Récupération/Sommeil et les stats HRV/FC
repos. Lit `useTodaysPlanSession()` (`use-todays-plan-session.ts`, nouveau hook), volontairement
READ-ONLY (aucune génération IA, aucune mutation) pour ne pas faire porter à Cyclisme une
responsabilité qui appartient à Coach — juste un `useCollection` sur `trainingPlans` (`status ==
'active'`) + `currentPlanWeek()`/recherche de la séance datée aujourd'hui (`training-plan-types.ts`,
déjà existants). Trois états : aucun plan actif → bouton "Préparer mon plan" (`/coach?tab=plan`) +
bouton secondaire "Prévoir une activité" (`/coach?tab=today`) ; plan actif avec séance du jour
connue → titre/durée/icône (vélo ou haltère selon `sessionKind`) + boutons "Voir la séance"/"Prévoir
une autre activité" (tous deux vers `/coach?tab=today` — intentions différentes, même destination :
`DailyWorkoutTab` gère déjà les deux, suivre le plan par défaut ou en dévier via le toggle Vélo/
Salle, dupliquer ce choix ici introduirait une deuxième façon de le faire) ; plan actif mais semaine
courante pas encore composée → phase/focus affichés à la place du titre précis, mêmes boutons.

**⚠️ Régression découverte et corrigée en construisant cette carte** : depuis la séparation
Aujourd'hui/Plan en deux onglets (voir "Aujourd'hui et Plan redéfusionnés" plus haut),
l'auto-génération de la semaine courante (voir "Génération automatique de la semaine courante",
section "vue calendrier") ne se déclenchait plus que depuis l'onglet Plan (`training-plan-tab.tsx`,
`autoGeneratedRef`) — un athlète qui n'ouvrait que "Aujourd'hui" (l'onglet par défaut désormais) ne
voyait donc plus jamais sa semaine composée automatiquement, ni dans "Aujourd'hui" ni dans cette
nouvelle carte Cyclisme. `generateWeekSessions`/`generatingSessionsForWeek` extraits de
`use-training-plan.ts` vers un hook partagé, **`useGenerateWeekSessions()`**
(`use-generate-week-sessions.ts`) — prend en paramètre les données déjà chargées par l'appelant
(mémoire coach, budget kJ, gouverneur, indices de puissance, athlète) plutôt que de les refetch :
`use-training-plan.ts` ET `use-daily-workout.ts` les ont chacun DÉJÀ pour leur propre appel IA, donc
brancher les deux sur ce hook partagé n'introduit AUCUNE lecture Firestore/Intervals.icu
supplémentaire — juste une génération réellement déclenchable depuis les deux onglets. Même effet
`autoGeneratedRef` ajouté à `daily-workout-tab.tsx` (dupliqué plutôt que partagé au niveau composant
— chaque onglet garde sa propre garde contre le double-appel — mais le mutateur lui-même reste
unique). Cyclisme, lui, reste strictement en lecture : s'il est visité avant tout passage par Coach,
`TodaysSessionCard` dégrade gracieusement sur phase/focus plutôt que de déclencher un appel IA
depuis la page données.

## Indicateurs Cyclisme — audit "propriétaire" et anneau Récupération

Retour utilisateur : "si on revient sur la page cyclisme je pense qui serait utile de mettre tous
les indicateurs que nous avons défini et d'éviter tous indicateurs qui reste propriétaire (hors
TSS)." Plutôt que de deviner ce qui est "propriétaire", audit direct du système de règles sourcées
déjà en place (`src/domain/cycling/evidence/`) — ce projet a en réalité déjà une position écrite sur
le sujet, pas encore totalement respectée partout.

**Ce qui est déjà correct** : la règle `power-np-if-tss-label-proprietary` (`evidence/rules.ts`)
classe NP/IF/**TSS** comme "métriques propriétaires non validées par les pairs" — exactement le
"hors TSS" de la demande, déjà codifié avant même cette conversation. NP/IF ne sont d'ailleurs
jamais affichés comme un chiffre brut nulle part dans l'app (seulement utilisés en interne pour le
Variability Index et la classification de zones) — rien à corriger de ce côté. Le modèle 5-7 zones
Coggan (`POWER_ZONES`, `zoneForPct` — utilisé par `sessionZone`/`WorkoutProfileChart` sur le
calendrier du plan, et par l'analyse de sortie) reste lui aussi une convention issue du même
algorithme, jamais présentée comme validée indépendamment (`power-zones-5-7-zone-prescription-
convention`) — accepté tel quel, c'est le langage visuel standard du secteur pour prescrire une
séance, pas un chiffre affiché en soi.

**⚠️ Écart trouvé et corrigé** : l'anneau "Récupération" (`readinessRingColor`, `ring-metrics.ts`)
préférait jusqu'ici le score de récupération propriétaire d'un capteur connecté (WHOOP, relayé par
Intervals.icu, champ `wellness.readiness`) à la formule locale sleep/stress/mood de l'app —
`resolveReadiness()` (`lifestyle-types.ts`) retournait ce score de capteur dès qu'il était présent.
Ça contredisait directement une règle déjà écrite dans ce même projet, `readiness-composition-
explicit-weighting` (`evidence/rules.ts`) : la composition du score readiness doit avoir "une
pondération explicite et visible/modifiable par l'utilisateur" — ce qu'un score de capteur en boîte
noire ne peut par nature pas offrir. Décision utilisateur (`AskUserQuestion`, deux options : toujours
la formule transparente vs. garder la priorité au capteur) : **toujours la formule transparente**.
`resolveReadiness()` supprimé — `computeReadiness()` (formule locale, déjà existante, inchangée) est
désormais la seule source, dans les 3 endroits qui lisaient un score readiness (`use-lifestyle-
data.ts` pour le ring Cyclisme et les pages détail, `use-governor.ts` pour le signal readiness du
gouverneur de charge interne — les deux consommaient déjà `resolveReadiness`, donc les deux
héritent du même correctif sans changement de comportement l'un par rapport à l'autre). Compromis
assumé, documenté dans le code : moins précis qu'un capteur haut de gamme quand un est connecté,
mais jamais une boîte noire.

**Métriques définies mais jamais affichées, identifiées pour discussion future** (pas construites
dans ce chantier — l'utilisateur a demandé un plan avant d'aller plus loin) : `durability.ts`
(dégradation de puissance sur effort long — documentée dans son propre code comme "le cœur
différenciant du produit... aucun équivalent n'existe") et `decoupling.ts` (découplage cardiaque
Pw:HR) sont déjà calculées pour l'analyse IA d'une sortie (`use-ride-analysis.ts`) mais jamais
montrées comme un chiffre autonome ; `criticalPower.ts` (modèle CP/W′) pareil à l'époque de cet
audit — depuis affiché comme sa propre tuile, voir juste en dessous ; `impulseResponse.ts` (modèle
Banister fitness-fatigue, alternative de simulation au CTL/ATL directement lus depuis Intervals.icu)
et `metabolism.ts` (équation Ten-Haaf, plus fiable que Mifflin-St Jeor selon R32 mais bloquée tant
que `TEN_HAAF_COEFFICIENTS`, evidence/constants.ts, reste `pending`) ne sont carrément pas branchés à
l'UI. Chacun a son propre commentaire de fichier documentant précisément pourquoi/dans quel contexte
l'utiliser — point de départ pour une future proposition détaillée plutôt qu'une redécouverte.

**Tuile Puissance critique (CP/W′)** — retour utilisateur, en réponse directe à la question "quelle
ampleur donner à ces métriques non affichées ?" (`AskUserQuestion`) : construire la tuile CP/W′ en
priorité. `riegel-prefer-critical-power-side-cycling` (`evidence/rules.ts`) fait de ce modèle
l'alternative à privilégier côté vélo par rapport à l'indice Riegel déjà affiché — physiologiquement
fondé (Jones et al. 2010, Travail = CP × durée + W′) plutôt qu'un simple ajustement statistique.
`fitCriticalPower()` (`criticalPower.ts`, déjà existant/testé, jusqu'ici utilisé seulement en
interne pour le contexte coach) est maintenant appelé côté UI sur les mêmes 3 records personnels
que Riegel (`usePowerCurve`) — aucune nouvelle saisie demandée à l'athlète. Nouvelle `MetricTile`
"Puissance critique" dans la grille "Entraînement" de `performance-bento.tsx`, juste après FTP
(masquée si le modèle ne peut pas être ajusté — moins de 2 records valides). Nouvel id `criticalPower`
sur `/cycling/metric/[id]` (`metric-info.ts`) : comme Riegel, pas de courbe d'historique (recalculé
à la volée depuis les mêmes 3 records, jamais stocké jour par jour) — affiche `PowerCurveCard` (le
même composant de saisie que Riegel) plutôt qu'un graphique vide, plus un encart W′ dédié sous le
verdict citant la règle qui motive la tuile. L'entrée `readiness` de `metric-info.ts` a été
corrigée au passage : son texte référençait encore l'ancien comportement de préférence au capteur,
périmé depuis le correctif ci-dessus.

**Analyse de sortie : encarts Durabilité + Découplage cardiaque** — deuxième pièce du même audit
(`AskUserQuestion` : "Durabilité + Découplage dans l'analyse d'une sortie"). `durability.ts`
(dégradation de puissance sur effort long) et `decoupling.ts` (découplage cardiaque Pw:HR,
Maunder et al. 2021, R06) étaient déjà calculés dans `use-ride-analysis.ts` pour nourrir le prompt
IA de `rideAnalysis`, mais le résultat n'était jamais persisté ni affiché comme chiffre autonome —
seul le texte généré par l'IA était visible dans `RideAnalysisDialog`. Deux encarts chiffrés
ajoutés, en complément du texte IA (pas un remplacement) :
- **Durabilité** — `computeDurabilityProfile()` sort un profil complet (5 paliers de travail
  accumulé × 6 durées de MMP testées), bien trop dense pour un encart de dialogue.
  `summarizeDurabilityForDisplay()` (`ride-analysis-types.ts`, pur/testé) le réduit à une seule
  durée repère (5 min) : le % de MMP conservé à chaque palier de fatigue franchi PENDANT la sortie,
  comparé au palier "à froid" (0 kJ/kg) de la MÊME sortie — jamais une comparaison à l'historique de
  l'athlète (`compareDurabilityToHistory()`, qui exigerait de refetcher plusieurs sorties passées
  comparables, hors scope ici) ni à un autre athlète ou un seuil labo, conformément à la règle
  `ride-analysis-2-power-profile-by-accumulated-tier`. `null` (encart masqué) si le palier "à froid"
  n'a pas de MMP à 5 min (sortie trop courte) ou si aucun palier de fatigue n'a été franchi.
- **Découplage cardiaque (Pw:HR)** — `computeDecoupling()` (déjà existant/testé), affiché tel quel :
  l'efficience puissance/FC de chaque moitié de la sortie (W/bpm) et le % de dérive entre les deux,
  coloré (rouge si dérive positive = FC monte plus que la puissance, vert sinon) — jamais interprété
  au-delà de ce que dit le module lui-même (le module calcule le nombre, ne l'interprète pas — voir
  son commentaire de fichier).
- **Persistance** — `StoredRideAnalysis` (`users/{uid}/rideAnalyses/{activityId}`) porte désormais
  `durability`/`decoupling` (`null`, jamais `undefined`, que Firestore refuse) à côté de `analysis` :
  recalculer ces deux chiffres à chaque ouverture du dialogue exigerait de refetcher les streams
  seconde par seconde (coûteux, voir la note existante sur `getActivityStreams()` plus haut) — ils
  sont donc écrits une fois à la génération et relus depuis Firestore comme `analysis`, écrasés au
  même moment (`setDoc`) qu'un "Régénérer".

**Métabolisme de base : coefficients Ten-Haaf sourcés (`TEN_HAAF_COEFFICIENTS`)** — troisième et
dernière pièce du même audit (`AskUserQuestion` : "Sourcer les coefficients Ten-Haaf (BMR)").
`metabolism.ts` refusait systématiquement de calculer (`requireConstant()` levait) tant que R33
(ten Haaf & Weijs 2014) n'était pas extraite du tableau du papier — la règle explicite déjà inscrite
dans `constants.ts` ("Je les remplirai moi-même depuis les papiers. Ne les invente sous aucun
prétexte, même approximativement.") interdisait justement ce que ce correctif fait.

**⚠️ Exception documentée, explicitement approuvée** (`AskUserQuestion`, après avoir buté sur cette
règle) : l'accès direct au papier primaire (PLoS ONE, PMC, ResearchGate, Frontiers,
medicalalgorithms.com — même Wikipedia, même `journals.plos.org`/`doi.org` en `curl` direct) est
bloqué par le proxy réseau de ce sandbox, comme documenté ailleurs dans ce fichier pour
intervals.icu/Join/Frive/TrainerRoad — seuls `raw.githubusercontent.com`/`api.github.com` (git infra)
restent joignables. Les coefficients ont donc été **triangulés via 3 recherches web indépendantes**
qui reproduisent exactement les mêmes chiffres à chaque fois, avec un signe fort de fiabilité : la
conversion kJ→kcal d'une des sources (donnée séparément de la formule kJ/jour) tombe exactement
juste sur les 5 coefficients indépendants de la variante masse corporelle
(49,940/4,184≈11,936 ; 2459,053/4,184≈587,728 ; 34,014/4,184≈8,129 ; 799,257/4,184≈191,027 ;
122,502/4,184≈29,279) — une coïncidence hautement improbable si les chiffres étaient fabriqués.
`TEN_HAAF_COEFFICIENTS` passe donc de `pending` à `sourced` (refs `['R33']`), avec un `note` qui
documente cette méthode de sourcing en toutes lettres plutôt que de la faire disparaître derrière un
statut `sourced` silencieux — à re-confirmer contre le tableau original si l'accès réseau direct
devient possible un jour.

**`computeRestingMetabolicRate()`** (`metabolism.ts`) calcule désormais réellement les deux variantes
de l'équation (masse corporelle : poids/taille/âge/sexe ; masse maigre : FFM seule, préférée si
fournie et positive) — coefficients en kJ/jour comme publiés, convertis en kcal/jour (÷4,184, la même
conversion physique déjà documentée pour le budget kJ dans `fueling-types.ts`) pour rester dans
l'unité déjà utilisée partout ailleurs dans l'app. **Portée volontairement limitée à ce déblocage** :
`computeBMR()` (tuile Fueling vs Workload) continue d'utiliser Mifflin-St Jeor pour l'instant — le
remplacer est une décision UI distincte (déjà anticipée dans le commentaire de fichier de
`metabolism.ts` comme "Phase 5"), pas le scope de "sourcer les coefficients" demandé ici.

## Readiness : intégration HRV/FC repos (tendance vs ligne de base)

Retour utilisateur, après une question sur l'écart entre le readiness de l'app et le score WHOOP :
"si on a pas de data point en input n'utilisons pas ces indicateurs, je suis d'accord sur le
changement et l'intégration hrv et fc". Diagnostic posé avant de coder : `computeReadiness()`
(voir "Indicateurs Cyclisme — audit propriétaire" plus haut) ne moyennait que sommeil/stress/humeur
— jamais le HRV ni la FC repos, alors que ce sont précisément les deux signaux qui dominent le score
Recovery de WHOOP. Sur un jour de bon sommeil mais de HRV effondré par une charge accumulée (le cas
que WHOOP est justement fait pour détecter), le readiness de l'app restait haut faute de jamais
regarder le HRV.

**HRV/FC repos ajoutés comme TENDANCE, pas valeur brute** — `computeReadiness()` accepte désormais un
second paramètre optionnel `history` (le reste de la série mergée). Quand fourni, deux composantes
supplémentaires rejoignent la moyenne (sleepQuality/stress/mood, inchangées) : la tendance HRV et FC
repos de la fenêtre récente (7j) par rapport à une ligne de base (28j), via `windowedTrendSignal()`
— **réutilisé tel quel depuis `governor-types.ts`** (déjà utilisé par le gouverneur de charge interne
pour exactement ce calcul) plutôt qu'un deuxième algorithme de comparaison à une baseline. Jamais la
valeur brute du jour comparée à un seuil absolu : le HRV varie trop d'une personne à l'autre pour
qu'un chiffre isolé ait un sens, seule la trajectoire par rapport à SA PROPRE ligne de base compte
(principle-2, evidence/rules.ts) — et cette trajectoire ne pèse jamais seule dans le score : c'est une
composante parmi 3 à 5 dans une moyenne, jamais un verdict affiché isolément (`principle-3-hrv-sign-
ambiguous`/`forbidden-hrv-sign-fatigue-freshness` : le signe d'une variation de HRV reste ambigu en
soi, une hausse comme une baisse pouvant signaler une adaptation négative). Le signal `-1/0/+1/null`
de `windowedTrendSignal()` se convertit simplement en `0/50/100` sur la même échelle que les autres
composantes ; `null` (baseline insuffisante, ou champ absent ce jour-là) omet la composante de la
moyenne plutôt que d'y substituer un 50 par défaut — exactement la demande utilisateur ("si on a pas
de data point... n'utilisons pas ces indicateurs").

**`useLifestyleData()` élargit son fetch interne, sans changer sa fenêtre affichée** — calculer une
tendance 7j vs baseline 28j exige plus d'historique que les 7 jours que ce hook fetch par défaut
(fenêtre déjà utilisée par le graphe 7 jours de `/lifestyle`, entre autres). `dayIds`/`dailySeries`
retournés publiquement restent scopés à `days` (aucun changement de forme pour les consommateurs
existants) ; en interne, une `extendedDayIds` (`days + 28`) alimente le fetch Firestore
`healthMetrics` (coût réel mais modeste — peu de docs pour une app mono-utilisateur) ET la requête
`useWellness()` (coût nul : ce hook filtre un contexte déjà entièrement synchronisé sur 180 jours,
voir `WELLNESS_WINDOW_DAYS` dans `use-intervals.tsx` — élargir la plage demandée ne déclenche aucun
fetch réseau supplémentaire). `use-governor.ts` n'a rien eu à changer côté fetch : ses 36 jours déjà
récupérés pour ses propres signaux couvraient déjà largement le besoin — seul son appel à
`computeReadiness()` a été mis à jour pour lui passer cet historique déjà en main.

**`readinessBaselineLookbackDays()`** (`lifestyle-types.ts`) réutilise `GOVERNOR_BASELINE_WINDOW`
(evidence/constants.ts, déjà la fenêtre ≥4 semaines du gouverneur) plutôt qu'une deuxième constante
inventée pour l'occasion — un seul référentiel de "ligne de base" dans toute l'app.

## Coach — "Aujourd'hui" affiche la séance du plan directement, formulaire en action secondaire

Retour utilisateur : "on devrait voir la séance qui est proposée [par] le plan... je me demande s'il
ne serait pas intéressant d'avoir ça sur l'onglet Aujourd'hui où on aurait les actions à faire
[bandeau RPE manquant, déjà présent — voir "Audit UX Coach" plus haut], puis la séance du jour
proposée sur le plan, et un bouton... de proposition alternative où l'utilisateur clique et ça
l'emmène [définir] combien de temps tu as disponible, où tu es, etc." — pour si l'athlète a moins de
temps que prévu, par exemple.

**Avant ce correctif**, `DailyWorkoutTab` affichait TOUJOURS le formulaire temps disponible/intérieur-
extérieur/lieu/heure en premier, que le plan ait déjà daté une séance vélo aujourd'hui ou non — il
fallait cliquer "Proposer une séance" (un appel IA) juste pour voir ce que le plan prévoyait déjà
(le flow utilise en interne `plannedSession`, voir plus haut, mais ne l'affiche qu'après génération).

**`showPlanPreview`** (`daily-workout-tab.tsx`) — quand `todaysPlanSession` existe (séance CYCLING
déjà datée aujourd'hui par le plan) et qu'aucun draft n'a encore été généré, une carte compacte
affiche directement titre/durée/intensité/motif de CETTE séance — aucun appel IA nécessaire juste
pour la voir, ces champs sont déjà dans `PlanWeekSession`. Deux actions : **"Utiliser cette séance"**
appelle `generate()` (même chemin qu'avant, `plannedSession` ajusté-ou-inchangé par l'IA) avec les
paramètres de la séance du plan elle-même (sa durée, extérieur, sans lieu) — garde le même chemin
d'envoi unique (verdict/warnings/édition avant "Envoyer sur Intervals.icu"), un seul appel plutôt que
zéro, pour ne pas dupliquer la logique d'ajustement/validation déjà en place. **"Proposer une séance
alternative"** révèle le formulaire temps/lieu/heure existant (`showAlternativeForm`, nouvel état
local, jamais persisté — même statut que `wantsGym`) — exactement le geste demandé : "combien de
temps tu as disponible, où tu es" pour une sortie différente (moins de temps, ailleurs...). Un lien
"← Revenir à la séance prévue par le plan" permet de rebrousser chemin tant qu'aucun draft n'a encore
été généré depuis le formulaire.

**Sans séance datée par le plan aujourd'hui** (pas de plan actif, ou jour sans séance vélo prévue) —
comportement inchangé : le formulaire reste la vue par défaut (rien à prévisualiser). Une fois un
draft généré par n'importe quel chemin, le formulaire redevient (ou reste) visible pour rester
ajustable/régénérable — comportement identique à avant ce correctif.

## ⚠️ Bug réel : `QuickFeedbackButton` (RPE) — `preventDefault()` empêchait le Popover Radix de s'ouvrir

Retour utilisateur, en cherchant où saisir un RPE manquant dans l'app : "le menu ne s'ouvre pas".
`QuickFeedbackButton` (`quick-feedback-widget.tsx`) est un `<PopoverTrigger asChild>` dont le bouton
enfant appelait `e.preventDefault(); e.stopPropagation()` — pensé pour empêcher la ligne parente
(un `<a>` vers Intervals.icu dans le Journal, `rides-journal-tab.tsx`) de naviguer au clic.

**Cause exacte, tracée dans le code de Radix** (`@radix-ui/react-popover`, `PopoverTrigger`) : le
`onClick` du trigger est composé avec le handler interne d'ouverture via
`composeEventHandlers(props.onClick, context.onOpenToggle)` — et `composeEventHandlers`
(`@radix-ui/primitive`) a `checkForDefaultPrevented: true` par défaut : `context.onOpenToggle`
n'est appelé que si `!event.defaultPrevented`. Dès que le `onClick` du bouton enfant appelle
`preventDefault()`, `onOpenToggle` n'est donc plus jamais invoqué — le Popover reste fermé à
chaque clic, silencieusement (aucune erreur console, rien dans les logs). Confirmé en lisant
directement `node_modules/@radix-ui/react-popover/dist/index.js` et `.../primitive/dist/index.js`,
pas une supposition.

**`stopPropagation()` seul suffit** à empêcher la navigation du `<a>` parent (l'événement ne se
propage jamais jusqu'à l'ancêtre, donc son action par défaut — la navigation — ne se déclenche
jamais) — pas besoin de `preventDefault()` pour ça. Même patron déjà correct ailleurs dans le
projet, `strength-log-export-button.tsx` (`<PopoverTrigger asChild>` avec
`onClick={(e) => e.stopPropagation()}` seul) — la comparaison entre les deux fichiers a d'ailleurs
été le premier indice avant de remonter à la cause exacte côté Radix.

**Audit fait sur toute la base** (`grep` de `Trigger asChild` croisé avec `preventDefault`) : aucun
autre `PopoverTrigger`/`DialogTrigger`/`DropdownMenuTrigger asChild` du projet ne combine les deux —
bug isolé à ce seul fichier, corrigé sans toucher au reste.

## Readiness : score de tendance HRV/FC repos continu, plus discret 0/50/100

Retour utilisateur, après le correctif "intégration HRV/FC repos" ci-dessus (déjà en place) : "I
still have big gap between readiness and what whoop give me, today I am at 90% on whoop but only
50% in our app; it is a major gap that we should close."

**Diagnostic** — l'intégration HRV/FC repos précédente convertissait déjà la tendance récente (7j)
vs ligne de base (28j, `windowedTrendSignal`, `governor-types.ts`) en composante de score, mais via
le signal discret `-1/0/+1` que ce helper produit pour le verdict catégoriel du gouverneur (vert/
orange/rouge). `trendToReadinessScore()` mappait alors ce signal en `0/50/100` — donc N'IMPORTE
QUELLE tendance favorable, qu'elle soit à peine positive (+2%) ou massivement positive (+50%,
calibre WHOOP 90%), contribuait de façon identique, plafonnée à 100. Une journée avec un sommeil
correct (disons 80) et une tendance HRV/FC repos réellement excellente ne se distinguait donc pas,
dans la moyenne, d'une journée avec le même sommeil et une tendance à peine favorable — le signal
fort était dilué au lieu de tirer le score vers le haut proportionnellement à sa vraie force. Ce
n'est pas seulement "ne colle pas à la boîte noire de WHOOP" : c'est un défaut structurel de la
formule elle-même, qui aplatit une information continue (l'ampleur réelle de la tendance) en trois
paliers grossiers.

**`trendReadinessScore()`** (`lifestyle-types.ts`) remplace `trendToReadinessScore(signal)` —
réutilise `splitRecentBaseline()`/`averageOrNull()` (`governor-types.ts`, les primitives de
fenêtrage sous-jacentes à `windowedTrendSignal`, déjà partagées/testées) directement plutôt que le
signal discret déjà aplati, pour calculer un score CONTINU 0-100 proportionnel au vrai `%` d'écart
entre la moyenne récente et la ligne de base — `favorableDirection` (`'higher'`/`'lower'`, HRV vs FC
repos) détermine le sens qui compte comme amélioration, exactement comme avant. `null` si moins de 2
points dans l'une des deux fenêtres, ou ligne de base à 0 — comportement de garde inchangé (voir
"si on a pas de data point... n'utilisons pas ces indicateurs", déjà acté).

**`READINESS_TREND_FULL_SWING_PCT = 20`** — constante plate documentée, même statut que
`SEVERE_WIND_THRESHOLD_KMH` (`ai/weather.ts`) : un choix de réactivité produit/UX, PAS une valeur
scientifique sourcée (donc hors du système `Constant<T>`/`sourced`/`pending` de
`evidence/constants.ts`, réservé aux valeurs citées). Un écart de ±20% entre moyenne récente et
ligne de base sature désormais le score à 0 ou 100 ; un écart plus petit est mis à l'échelle
linéairement autour de 50 (`50 + (favorablePct / 20) * 50`, clampé [0,100]) — ex. +10% → 75, +5% →
63. Le seuil de 20% a été choisi car cohérent avec l'ordre de grandeur des tendances HRV/FC repos
déjà observées ailleurs dans l'app (le gouverneur de charge, `governor-types.ts`, utilise des seuils
du même ordre pour son propre signal discret) — pas dérivé d'une étude, donc explicitement une
constante plate plutôt que `sourced`.

**Ce que ce correctif NE fait PAS, consciemment** : il ne calibre pas la formule pour reproduire
le chiffre exact de WHOOP (95% ou 50% un jour donné) — ça contredirait directement
`readiness-composition-explicit-weighting` (`evidence/rules.ts`, déjà invoqué pour la suppression de
`resolveReadiness()` plus haut dans ce fichier) : la formule doit rester une composition
transparente/auditable, jamais réglée pour imiter la sortie d'une boîte noire propriétaire. Le
correctif est justifié sur son propre mérite structurel (proportionnalité — ne plus diluer un signal
réellement fort au même palier qu'un signal à peine favorable), pas sur un objectif de faire
correspondre un chiffre externe précis. La signature publique de `computeReadiness(latest, history?)`
est inchangée — aucun appelant (`use-lifestyle-data.ts`, `use-governor.ts`) n'a eu besoin d'être
modifié.

**Tests** (`lifestyle-types.test.ts`) — les 4 tests de saturation existants (tendance HRV/FC repos
fortement favorable/défavorable → 100/0) ont vu leur fixture FC repos resserrée (65→55 devenait 88,
plus 100, sous le nouveau calcul continu — remplacée par 80→55, qui sature toujours proprement) ;
deux nouveaux tests valident directement le cœur du correctif — une tendance HRV modérée (+10%) score
75, une tendance légère (+5%) score 63 — plutôt que les anciens 50/100 plats.

## Retrait du `PageHeader` sur les pages de nav principale (déjà fait pour Cyclisme)

Retour utilisateur, capture d'écran de la page Coach à l'appui (le bandeau "COACHING IA / Coach"
cerclé en jaune) : "remove this header in all tabs it is not necessary as the user know from the
nav bar at the bottom where he is." Suite directe du même raisonnement déjà appliqué à Cyclisme
(voir "Chaque tuile de Vue d'ensemble renvoie vers..." plus haut — le `PageHeader` "Performance /
LifeCycle Vault" y avait été supprimé pour la même raison), jamais généralisé au reste de l'app
jusqu'ici.

**Portée : les destinations de `navItems` + Réglages, PAS les pages détail.** `sidebar.tsx` surligne
un item de nav via `isActive = pathname === item.href` — un **exact match**, pas un `startsWith`.
Donc la sidebar/bottom nav surlignent bien "Coach" sur `/coach`, "Cyclisme" sur `/cycling`, etc.,
mais ne surlignent RIEN sur une sous-page comme `/cycling/budget`, `/cycling/governor`,
`/cycling/metric/[id]`, `/nutrition/fueling`, `/finance` ou `/lifestyle` — sur ces pages-là, le
`PageHeader` reste la SEULE indication de l'écran sur lequel on se trouve, donc il reste. Retiré
uniquement sur : `coach/page.tsx`, `garage/page.tsx`, `nutrition/page.tsx`, `home-management/
page.tsx`, `settings/page.tsx` (Réglages n'est pas dans `navItems` mais reçoit le même traitement
`pathname === '/settings'` dans `sidebar.tsx` — même surlignage, même redondance).

**Mécanique identique à Cyclisme** : suppression de l'import + du rendu `<PageHeader
category="..." title="..." />`, `<main>` passe de `p-4 md:p-8` à `px-4 pt-20 pb-4 md:p-8` — `pt-20`
remplace la clearance mobile (`mt-16 md:mt-0`) que `PageHeader` apportait via son propre style,
pour ne pas passer sous le header mobile fixe. Un commentaire dans chaque fichier documente le
choix, pointant vers le même raisonnement plutôt que de le redupliquer intégralement partout.

**`nutrition/page.tsx` — seule page à porter des `actions` réelles dans son `PageHeader`** (les
dialogues "Objectifs" et "Ajouter une recette", via `actions={<>...</>}`) : ces boutons ne sont PAS
redondants avec la nav (ce sont de vraies actions, pas un libellé de page), donc ils restent — juste
posés dans un simple `<div className="flex items-center justify-end gap-3">` en haut du flux
plutôt que dans le bandeau titre disparu. Les autres pages traitées (Coach, Garage, Maison,
Réglages) n'avaient aucune action dans leur `PageHeader` — suppression pure, rien à replacer.

**Comportement inchangé, aucun test à toucher** : ce chantier ne touche que la mise en page (JSX +
classes), aucune logique pure — la suite de 825 tests passe sans modification.

## Chaînes : sorties liées, stockées à chaque sync plutôt que recalculées au clic

Retour utilisateur, sur la tuile "194 km" (Chaînes, Garage) : "crois-tu qu'en cliquant sur les km on
puisse voir les sorties liées ?" — le nombre était jusqu'ici du texte brut, sans lien ni requête
possible (`km-sync.ts` n'agrège qu'un delta total, aucun id d'activité individuel n'était jamais
gardé). Deux options posées : (1) reconstruire la liste à la volée au clic (filtrer les activités
Intervals.icu par `gear.id` + date), ou (2) stocker les activités qui contribuent à chaque sync.
Décision utilisateur après une première proposition orientée option 1 : "Non en fait l'option 2
semble plus robuste vérifie ? Attention à bien mettre les sorties sur la chaîne qui est montée en ce
moment" — et une correction sur le fenêtrage : "Pas depuis le dernier fartage mais depuis le dernier
montage."

**`LinkedRide`** (`chain-types.ts`) — `{activityId, name, date, km}`, nouveau champ `Chain.linkedRides?:
LinkedRide[]` (optionnel — absent sur toute chaîne créée avant ce chantier, chaque lecteur retombe
sur `[]`). Conservé pour toute la vie de la chaîne, à travers les cycles montage/démontage — même
convention "jamais supprimé" que la sous-collection `waxHistory` — plutôt que remis à zéro à chaque
montage : `ridesSinceMount()` (pur, testé) est ce qui scope l'affichage à la période de montage EN
COURS (`date >= chain.mountedDate`), pas un vidage de la liste elle-même. Filtre volontairement sur
`mountedDate` et non `lastWaxDate` : `kmSinceWax` se remet à zéro à chaque fartage alors que la
chaîne reste généralement montée à travers plusieurs fartages — scoper par date de fartage aurait
fait disparaître des sorties que l'athlète s'attend toujours à voir.

**`extractLinkedRides()`** (`km-sync.ts`) — même règle de correspondance que
`computeGearKmFromActivities()` (même gear id, distance réelle, strictement après la date de coupure),
factorisée dans un seul prédicat privé `matchesGearSinceCutoff()` partagé par les deux, pour que la
liste de sorties et le delta km ne puissent jamais compter des activités différentes. Renvoie les
activités elles-mêmes (id/nom/date/km arrondi individuellement) plutôt que leur somme.

**Attribution garantie à la chaîne montée EN CE MOMENT** (le point de vigilance explicite de
l'utilisateur) — `applyKmDeltaToBikeDependents()` reçoit maintenant un paramètre optionnel
`newlyLinkedRides` et l'écrit (`arrayUnion(...)`) dans le MÊME appel `updateDoc()` que le delta
km, sur le MÊME `chainToUpdate` que `planKmDeltaUpdate()` a déjà choisi (`bikeChains.find(c =>
c.status === 'montee')`, déjà testé) — jamais une deuxième écriture séparée qui pourrait cibler une
chaîne différente si un montage change entre les deux. `use-intervals.tsx` (`applyGearKmSync`, le
vrai chemin de sync Intervals.icu) calcule `newlyLinkedRides` via `extractLinkedRides(fullHistory,
bike.externalGearId, bike.lastSyncDate)` — capturé AVANT que `bike.lastSyncDate` soit écrasé par le
sync en cours, pour qu'une sortie ne soit jamais rattachée deux fois à la même chaîne d'un sync à
l'autre. Le chemin d'édition manuelle du km (`gear-tab.tsx`, `handleUpdateKm`) ne fournit jamais
`newlyLinkedRides` — une correction manuelle n'a aucune activité réelle à attribuer, honnête plutôt
que d'inventer un lien.

**⚠️ Limite honnête, symétrique à celle déjà acceptée pour le km total lui-même** — comme
`computeGearKmFromActivities()` ne redescend jamais si une activité est supprimée après coup côté
Intervals.icu, `linkedRides` est un instantané pris au moment du sync, jamais recalculé
rétroactivement si l'historique change ensuite (activité éditée/supprimée) ; et si `bike.totalKm`
a été ajusté par une édition manuelle entre deux vrais syncs, le delta recalculé et la liste de
sorties (bornée par date) peuvent légèrement diverger — jamais la mauvaise chaîne, au pire une liste
imprécise sur la bonne.

**`chain-card.tsx`** — nouvelle section "Sorties depuis le montage (N)" (`Collapsible`, même patron
que "Historique de fartage" juste en dessous), masquée si la chaîne n'a jamais été montée
(`chain.mountedDate` null — rien à scoper). Chaque ligne (nom, date, km) est un lien
`https://intervals.icu/activities/{activityId}` — même URL que les autres liens sortants vers
Intervals.icu déjà dans l'app (Journal, `PlanSessionDetail`).

## Onboarding Intervals.icu — audit "prêt pour quelqu'un d'autre que moi"

Retour utilisateur : "je veux qu'on passe en revue l'app sous l'angle 'prêt à être utilisé par
quelqu'un d'autre que moi' — documentation et onboarding, pas de nouvelle feature." Chantier en
quatre étapes explicitement demandées (audit d'abord, validation du plan avant tout code) :

**Étape 1 — audit** (aucun changement de code) : `/settings` était le SEUL écran mentionnant
Intervals.icu, et supposait déjà un compte existant (deux champs vides + un lien vers
`intervals.icu/settings`) — aucune mention de créer un compte, aucune mention qu'il faut d'abord
connecter Garmin/Strava/Wahoo *côté Intervals.icu* (LifeCycle ne s'en charge jamais). Aucune route
`/help`/`/about`/`/onboarding` n'existait ; `README.md` était le boilerplate Firebase Studio d'origine
(3 lignes, aucune mention de dépendance externe). Les écrans qui dépendent d'Intervals.icu se
répartissaient en trois catégories, déjà auditées avant ce chantier : (1) bien gérés —
`NotConfiguredBanner` (Cyclisme/Journal/PMC, un seul point de gate propre), le bandeau non-bloquant
de `/lifestyle` (le meilleur exemple existant : informe plutôt que bloque, saisie manuelle en
repli), `MetricCard`/`isAvailable` (Fueling vs Workload) ; (2) dégradation silencieuse correcte mais
sans guidage — `SyncButton` et le sélecteur "Lier à Intervals.icu" (Garage) disparaissent simplement
si non connecté, sans expliquer pourquoi ; (3) le vrai trou — **Coach > Aujourd'hui et Coach > Plan**
n'avaient aucun bandeau : l'athlète pouvait générer une proposition IA sans connexion (ça fonctionne,
contexte d'entraînement simplement omis) mais ne découvrait qu'il ne pouvait pas l'envoyer qu'APRÈS
avoir généré, via une petite ligne grise sous le bouton d'envoi.

**Étape 2 — plan validé par l'utilisateur** (`AskUserQuestion` sur trois choix d'implémentation avant
tout code : lien clé API `/settings` texte plutôt qu'ancre non vérifiable — accès réseau à
intervals.icu bloqué dans ce sandbox, même limite déjà documentée ailleurs dans ce fichier pour
Join/Frive/TrainerRoad ; formule d'attribution générique à rédiger plutôt qu'un texte de ToS non
vérifiable ; route dédiée `/onboarding` plutôt qu'une section dans une page d'aide plus large).

**Étape 3 — implémentation** :
- **`/onboarding`** (nouvelle route, pas dans `navItems` — même statut que `/lifestyle`/`/finance`,
  garde `PageHeader`) — 4 étapes explicites en cartes `.lc-card` : (1) créer un compte Intervals.icu
  gratuit, (2) connecter sa source d'activité *sur Intervals.icu* (Garmin/Strava/Wahoo — explicitement
  dit que LifeCycle n'y participe pas), (3) générer la clé API (`intervals.icu/settings`, "tout en bas,
  section Developer Settings" — instruction textuelle plutôt qu'un lien d'ancre non vérifiable, voir
  étape 2), (4) la renseigner dans Réglages. Badge de statut dynamique (`useAthlete().isConfigured`,
  même vérification que le reste de l'app — non-vide, pas une validation d'exactitude) sur l'étape 4 et
  dans le `PageHeader`. Dernière carte "Combien de temps avant de voir mes données ?" — la synchro
  LifeCycle est déjà automatique (`use-intervals.tsx`), le vrai délai variable est côté Intervals.icu
  lui-même selon la source (Strava quasi-immédiat, Garmin plus lent), et CTL/ATL/TSB ont besoin de
  plusieurs jours d'historique pour devenir significatifs — dit explicitement plutôt que de laisser
  l'utilisateur croire à un bug si rien ne s'affiche tout de suite après la première sortie importée.
- **`NotConfiguredBanner`** — CTA principal repointé vers `/onboarding` (guide pas-à-pas) plutôt que
  `/settings` directement (qui suppose un compte déjà existant) ; lien secondaire discret vers
  `/settings` conservé pour qui a déjà ses identifiants en main.
- **`IntervalsOnboardingNotice`** (`intervals-onboarding-notice.tsx`, nouveau composant partagé) —
  même patron visuel que le bandeau non-bloquant de `/lifestyle`. Affiché sur **Coach > Aujourd'hui**
  et **Coach > Plan** (les deux tabs qui n'avaient aucun signal avant ce chantier) via
  `canSendToIntervals` — déjà exposé par `useDailyWorkout()`/`useTrainingPlan()` (même check que le
  bouton d'envoi désactivé, aucune nouvelle lecture Firestore), donc le bandeau et le bouton ne peuvent
  jamais se désynchroniser. Non-bloquant par construction : la génération IA continue de fonctionner
  sans connexion, seul l'envoi vers Intervals.icu reste indisponible — le bandeau le dit avant que
  l'athlète ait à le découvrir en cliquant "Envoyer".
- **`/settings`** — nouvelle carte "Pas encore de compte Intervals.icu ?" au-dessus de la carte
  d'aide existante, qui pointe vers `/onboarding` plutôt que de redupliquer les explications sur cette
  page (qui reste focalisée sur la saisie des deux champs eux-mêmes, l'étape 4 du guide).
- **`README.md`** réécrit — était le boilerplate Firebase Studio d'origine (`"take a look at
  src/app/page.tsx"`, 3 lignes) : section "Dépendances externes" (Intervals.icu, Anthropic, Firebase —
  chacune avec ce qu'elle fournit et si elle est incontournable), setup dev (`npm install`/`npm run
  dev`, `ANTHROPIC_API_KEY` requis pour les flows IA), renvoi vers `CLAUDE.md` pour l'architecture et
  vers `/onboarding` in-app pour le parcours utilisateur final plutôt que de le redupliquer ici.

**Étape 4 — attribution Garmin** : chantier séparé, PR distincte — voir section suivante de ce fichier
(ajoutée par cette PR).

## Attribution des données Garmin (conditions d'utilisation Intervals.icu)

Retour utilisateur : Intervals.icu impose une attribution des données Garmin quand elles transitent
par leur API (section 1.1 de leurs conditions d'utilisation). **Accès réseau direct au texte des ToS
impossible depuis ce sandbox** (même limite déjà documentée ailleurs dans ce fichier pour
intervals.icu/Join/Frive/TrainerRoad — seuls `raw.githubusercontent.com`/`api.github.com` restent
joignables) — formule générique rédigée après validation explicite de l'utilisateur sur ce point
(`AskUserQuestion`, "Garmin-sourced data" comme ancrage), à ajuster si le texte exact des ToS
s'avère différent une fois l'accès réseau direct possible.

**Placement** : nouvelle carte "À propos des données" tout en bas de `/onboarding`, après la carte
sur le délai de sync — pas une page séparée (l'app n'en crée pas une pour ce seul besoin) et pas
`/settings` (qui reste focalisée sur l'action de connexion elle-même, pas une mention légale).
`/onboarding` est déjà l'endroit où l'app explique, à l'étape 2, que Garmin/Strava/Wahoo se
connectent côté Intervals.icu — cette carte prolonge naturellement cette explication plutôt que
d'être un ajout hors contexte ailleurs dans l'app.

**Contenu** : la formule couvre trois points — (1) les données affichées, y compris d'origine Garmin
("Garmin-sourced data"), viennent d'Intervals.icu, pas d'une connexion directe ; (2) LifeCycle ne se
connecte jamais lui-même à Garmin ni aux autres fabricants ; (3) Intervals.icu reste le seul
intermédiaire, conformément à ses propres conditions d'utilisation — sans citer un numéro de section
précis, puisque le texte exact n'a pas pu être vérifié directement.

## Coach Aujourd'hui : graphique de profil + envoi direct de la séance du plan

Retour utilisateur, capture d'écran de l'aperçu de séance du plan à l'appui : "j'aimerais bien que
sur la séance du jour ça montre la séance graphiquement (celle qui a déjà été définie dans le plan)
et que le bouton soit simplement envoi vers intervals ou proposer une alternative."

**Profil graphique** — `WorkoutProfileChart` (déjà utilisé sur le calendrier du plan, voir "Plan
calendrier v3" plus haut) ajouté dans la carte `showPlanPreview` (`daily-workout-tab.tsx`), en
hauteur détaillée (48px, même taille que `PlanSessionDetail`) — remplace la simple description
textuelle comme seul repère visuel de l'intensité par étape de la séance.

**Envoi direct, sans aller-retour IA** — avant ce correctif, "Utiliser cette séance" appelait
`generate()` (le flow `dailyWorkoutRecommendation`) avec les paramètres de la séance du plan, pour
que l'IA la "recopie" (l'ajustant seulement si la météo/récupération le justifie) avant de pouvoir
l'envoyer — un aller-retour IA pour une séance déjà entièrement définie (title/durée/
`structuredWorkout`) n'avait plus de sens une fois que l'objectif est juste de l'envoyer telle
quelle. **`sendPlanSessionDirectly()`** (`use-daily-workout.ts`) reprend le même mécanisme que
`sendSessionToIntervals()` (`use-training-plan.ts`, bouton "Envoyer" de l'onglet Plan) : `POST
/api/intervals/events` avec `planSessionExternalId(planId, weekNumber, sessionIndex)` — le MÊME
externalId que la séance du Plan, donc envoyer depuis "Aujourd'hui" et depuis l'onglet Plan continue
de mettre à jour LE MÊME événement calendrier, jamais deux pour la même journée (invariant déjà en
place, juste plus court à atteindre). Le bouton devient "Envoyer sur Intervals.icu" (`Send`, même
icône que le reste de l'app) ; "Proposer une séance alternative" reste inchangé — c'est le SEUL
chemin qui passe encore par l'IA (formulaire temps/lieu/heure, pour une sortie différente de celle
prévue par le plan). Pas d'état persisté pour "déjà envoyée" (`planSessionSent`, état local
uniquement, comme l'ancien `wasSent`) — re-cliquer reste sans danger, même externalId, upsert côté
Intervals.icu plutôt qu'un doublon (même garantie que le bouton "Envoyer" de l'onglet Plan, qui
n'a jamais eu besoin de ce suivi non plus).

## Analyse de sortie : fix mauvaise interprétation du RPE bas

Retour utilisateur, deux captures d'écran à l'appui (l'analyse IA d'une sortie, et la vraie page
Intervals.icu de cette même sortie montrant RPE=3 "Easy" et Feel="Good") : "Je pense que l'IA fait
une mauvaise interprétation du RPE." L'analyse générée affirmait un "ressenti négatif inexpliqué...
à investiguer" alors qu'aucune des deux données réelles n'est négative — RPE 3/10 est un effort
perçu comme FACILE (échelle 1=repos, 10=maximal, donc un chiffre bas est un signal FAVORABLE) et
Feel="Good" est explicitement positif. Contradiction interne à la même sortie de l'IA : un autre
passage du même texte lisait pourtant correctement "RPE 3/10... bonne tolérance, pas de fatigue
accumulée évidente."

**Data layer vérifiée saine** (`bestRpe()`/`feelToScore()`, `intervals-api.ts`) — les deux
helpers sont corrects et documentés (`feelToScore`: Feel Good → +1, cohérent avec la capture
d'écran). Le bug n'est pas une valeur mal extraite mais une échelle non ancrée dans le prompt.

**Root cause** (`ride-analysis-flow.ts`) — `feel` était déjà pré-interprété en texte
(`'positif'/'négatif'/'neutre'`) avant d'entrer dans le prompt, exactement la discipline "jamais
laisser une échelle à l'appréciation du modèle" déjà en place ailleurs dans l'app (`windAdvice`,
`isSevereWeather()`...). `rpe`, lui, était injecté en nombre brut : `"RPE ressenti (athlète) :
3/10"` — sans direction ni ancrage. Le libellé "ressenti" combiné à un chiffre bas invite à une
lecture en score de satisfaction (bas = mauvais), l'inverse du sens réel du RPE (bas = facile). Le
propre composant UI de saisie du RPE dans cette app (`quick-feedback-widget.tsx`) ancre déjà
correctement ce sens ("RPE (1 = facile, 10 = proche du TTE)") — cet ancrage n'avait simplement
jamais été porté dans le prompt du flow `rideAnalysis`.

**Correctif, deux volets** : (1) la ligne RPE du prompt cite désormais l'échelle et sa direction
en toutes lettres (`"1 = très facile → 10 = effort maximal ; un chiffre BAS est un signal FAVORABLE
— charge interne faible et bien tolérée — jamais un ressenti négatif"`), même traitement que `feel`
plutôt qu'un chiffre nu ; (2) une règle explicite ajoutée au system prompt interdit spécifiquement
la contradiction observée : un RPE bas et un Feeling positif ne doivent jamais être présentés comme
contradictoires ou comme un écart ressenti/charge à investiguer — c'est le signal normal d'une
séance facile bien tolérée. Changement de texte de prompt uniquement, aucune logique pure touchée
— 832/832 tests inchangés, tsc/eslint/build clean.

## Garage : preuve visible de la synchro automatique (pas un bug de synchro)

Retour utilisateur : "le sync du matériel et des chaînes ne semble pas fonctionner
automatiquement." Diagnostic mené par élimination (`AskUserQuestion` à deux reprises,
vélo bien lié à Intervals.icu confirmé, aucun toast même après rechargement complet) plutôt que par
supposition : `applyGearKmSync()` (`use-intervals.tsx`) — le même chemin que le bouton
"Synchroniser" de Réglages, déclenché automatiquement une fois par session via l'effet
`hasAutoSyncedRef` — est structurellement sain (relu intégralement, aucune régression trouvée) et
tourne bien silencieusement quand il n'y a rien de nouveau à réconcilier (comportement voulu, voir
commentaire "Silent when there was nothing to reconcile"). **Le vrai problème n'était pas un bug de
synchro mais un problème de confiance/visibilité** : l'utilisateur a formulé lui-même le diagnostic
exact — "je pense vraiment que c'est simplement lié aux chaînes qui attendent le déclenchement du
sync en appuyant sur un bouton que nous avons précédemment enlevé" — et avait raison sur la cause
perçue, pas sur le mécanisme réel.

**Trois textes obsolètes retrouvés par `grep`, tous antérieurs à "Un seul bouton Synchroniser, dans
Réglages" (consolidation du bouton) et jamais mis à jour depuis** : `chain-card.tsx` ("le prochain
'Sync km' les ajoutera"), `gear-tab.tsx` (tooltip "date du dernier CLIC sur Synchroniser"),
`chains-tab.tsx` ("bouton 'Sync km' dans l'onglet Matériel"). Ces trois textes affirmaient
littéralement à l'utilisateur qu'une action manuelle sur un bouton disparu était nécessaire —
exactement la croyance rapportée, activement entretenue par l'app elle-même plutôt que corrigée.
Réécrits pour refléter le mécanisme réel (synchro automatique à l'ouverture, ou manuelle depuis
Réglages) sans jamais réintroduire de bouton sur ces pages — la consolidation à un seul bouton dans
Réglages reste une décision volontaire inchangée.

**`SyncStatusLine`** (`sync-status-line.tsx`, nouveau composant partagé, affiché en haut de
`/garage` au-dessus des onglets Matériel/Chaînes/Garde-robe) — la vraie lacune structurelle
derrière la confusion : `lastSyncedAt`/`isSyncing` (déjà suivis par `IntervalsProvider`, déjà
utilisés par `SyncButton`) n'étaient affichés NULLE PART dans l'app avant ce correctif, pas même
dans Réglages à côté du bouton lui-même. Ligne en lecture seule (pas de bouton — celui de Réglages
reste le seul), format `formatDistanceToNow` (même convention que `rides-journal-tab.tsx`) :
"Synchronisé à l'instant (automatique)" une fois la synchro de session passée, spinner tant qu'elle
tourne, message honnête si elle n'a encore jamais tourné cette session. Donne enfin une preuve
visuelle réelle que le mécanisme automatique s'est exécuté, plutôt que de laisser l'absence de toast
(silencieuse par design quand rien n'a bougé) se lire comme "rien ne s'est passé".

**Portée volontairement limitée** : aucun changement de logique de synchro elle-même (comportement
identique, 832/832 tests inchangés) — uniquement de la visibilité/documentation in-app, cohérent
avec le diagnostic : le mécanisme automatique fonctionne déjà correctement, il manquait seulement
la preuve.

## Coach Aujourd'hui : présentation de la séance alternative alignée sur la séance du plan

Retour utilisateur, capture d'écran de la carte "séance alternative" à l'appui (bouton "Masquer le
script de la séance" affichant du texte brut, warnings en gros blocs empilés) : "j'aimerais qu'on
s'assure qu'il y ait une certaine consistency à travers les différentes tables... avoir plus ou
moins la même présentation que ce qu'il y avait précédemment sur la séance du jour... les warnings
pas détaillés, mais mis sur le côté avec une pastille, avoir des accordéons et voir le visuel
graphique de la séance." La carte "séance alternative" (`draft`, générée par `dailyWorkoutRecommendation`
via "Proposer une séance alternative") avait dérivé de la carte "séance du jour" (`showPlanPreview`,
voir "Coach Aujourd'hui : graphique de profil..." plus haut) sur deux points : un bloc par warning
au lieu d'une pastille compacte, et le script texte brut derrière un accordéon plutôt que le
`WorkoutProfileChart` visible directement.

**`attentionItems`/`PlanAttentionBadge` réutilisés tels quels** (déjà construits pour le badge de
vigilance du Plan, voir "vue calendrier v2" plus haut) — `draft.verdict`/`draft.recommendation`/
`draft.warnings` ont exactement la forme `AttentionSource` attendue par `buildPlanAttentionItems()`
(les deux flows partagent le même contrat de sortie coach, `withCoachOutputContract`), donc aucune
nouvelle logique de consolidation : un seul aplatissement déjà testé, réutilisé par un deuxième
appelant. Le badge est posé dans la ligne de badges du header (à côté de "Home trainer"/intensité)
plutôt qu'empilé en bas de carte — remplace à la fois les blocs `warnings[].map()` un par un et le
bandeau verdict séparé qui existaient avant. `draft.verdict === 'block'` continue de désactiver le
bouton d'envoi exactement comme avant (comportement inchangé), seul l'affichage a bougé.

**`WorkoutProfileChart` affiché directement** en haut du `CardContent`, avant même "Pourquoi cette
séance ?" — même composant/même hauteur (48px) que la carte "séance du jour", jamais caché derrière
l'accordéon script. L'accordéon "Modifier le script de la séance" (renommé depuis "Voir/modifier" —
le "voir" est maintenant couvert par le graphique, l'accordéon ne sert plus qu'à l'édition texte)
reste disponible pour qui veut ajuster le script directement, le graphique n'étant pas éditable.

**Ce qui reste volontairement différent** de la carte "séance du jour", et pourquoi — pas une
incohérence oubliée : `weatherAlert` reste son propre bandeau distinct (décision déjà actée, voir
"Coach Aujourd'hui" plus haut — "rester visible comme le changement structurel qu'il est") ; le
bulletin météo compact, le conseil de vent (`windAdvice`) et l'alimentation (`fueling`) n'ont pas
d'équivalent sur la carte "séance du jour" (celle-ci n'a pas encore d'appel météo, voir
`sendPlanSessionDirectly` — envoi direct sans aller-retour IA) ; le titre/durée restent éditables ici
(`draft` est une proposition IA à ajuster avant envoi), quand la séance du plan est déjà figée par
construction. Changement de présentation uniquement, aucune logique pure touchée — 832/832 tests
inchangés, tsc/eslint/build clean.

## Coach Aujourd'hui : revenir à la séance du plan après une alternative

Retour utilisateur : "Une fois la séance alternative proposée on devrais pouvoir revenir sur la
séance initiale." Le lien "← Revenir à la séance prévue par le plan" (formulaire "Proposer une
séance alternative") disparaissait dès qu'un draft avait été généré, sur l'hypothèse initiale
qu'"il n'y aurait plus rien de plus à montrer" une fois la génération lancée — faux : la séance du
plan reste consultable/envoyable même après avoir vu une alternative, l'athlète peut simplement
avoir changé d'avis.

**`handleBackToPlan()`** (`daily-workout-tab.tsx`) — remet `draft` à `null` et `showAlternativeForm`
à `false`, ce qui refait réapparaître `showPlanPreview` (aucune autre condition n'avait changé).
N'efface rien côté Firestore (`workoutProposals/{yyyy-MM-dd}` reste inchangé) : une remise à zéro de
l'affichage local uniquement — régénérer une alternative écrase à nouveau ce même doc comme avant.

**Deux points d'entrée**, chacun là où l'athlète regarde à ce moment précis : le lien du formulaire
(inchangé dans son placement, juste rebranché sur `handleBackToPlan`) pour le cas déjà couvert
avant (aucun draft encore généré) ; un second lien identique ajouté directement en tête de la carte
de résultat (le draft généré) — c'est là que l'attention est portée juste après une génération, pas
forcément sur le formulaire qui a pu défiler hors champ au-dessus. Les deux convergent vers le même
`handleBackToPlan`, jamais deux logiques différentes de "retour". Changement de comportement/UI
uniquement, aucune logique pure touchée — 832/832 tests inchangés, tsc/eslint/build clean.

## Analyse de sortie : respect des intervalles (réalisé vs prévu)

Retour utilisateur : "quand on fait l'analyse des activités, que le coach fasse l'analyse de
l'activité par rapport à l'activité prévue... est-ce que les intervalles sont bien respectés...
il en découle soit des propositions du coach d'ajustement ou du questionnement par rapport à
est-ce qu'on doit ajuster le plan." `rideAnalysis` comparait déjà la sortie à la forme actuelle de
l'athlète (CTL/ATL/TSB) mais jamais à ce qui était concrètement PRÉVU ce jour-là.

**Retrouver la séance prévue pour une date arbitraire** (`findPlannedWorkoutForDate`,
`use-ride-analysis.ts`) — deux sources, dans l'ordre, jamais un nouveau listener Firestore (une
lecture ponctuelle par source, au clic "Analyser" uniquement, même discipline "lazy" que le reste
de ce fichier) : (1) `workoutProposals/{date}` — la proposition IA du jour, qui peut avoir AJUSTÉ
la séance type du plan (météo, récupération, voir "Proposition du jour ajuste le plan" plus haut)
— la référence la plus fidèle à ce qui était réellement visé, quand elle existe ; (2) à défaut, la
séance type datée ce jour dans le plan actif (`trainingPlans` où `status == 'active'`,
`weeks[].sampleSessions[].date`) — couvre le cas où l'athlète a envoyé une séance depuis l'onglet
Plan sans jamais passer par "Aujourd'hui". `null` (aucune comparaison, aucun encart, aucune ligne
de prompt) si aucune des deux ne donne de script exploitable — jamais une comparaison inventée.

**`computeIntervalAdherence()`** (`interval-adherence-types.ts`, pur/testé) — découpe le flux watts
RÉEL déjà fetché pour `rideAnalysis` (`use-ride-analysis.ts`) séquentiellement selon les DURÉES du
script prévu (`parseStructuredWorkoutProfile`, `plan-calendar-types.ts` — étendu pour ce chantier
avec `pctFtpLow`/`pctFtpHigh`, les vraies bornes cible, en plus du `pctFtp` milieu déjà utilisé
partout ailleurs) : un cumul d'offsets, PAS des repères de tour vérifiés par Intervals.icu (leur
propre détection auto-intervalles est une fonctionnalité distincte, non câblée — même sandbox
network-blocked que documenté ailleurs dans ce fichier, aucun moyen de vérifier la forme exacte de
cet endpoint). Puissance moyenne réelle de chaque tranche → %FTP → comparée à la fourchette cible
de l'étape correspondante (`below`/`within`/`above`).

**⚠️ Garde-fou explicite sur la méthode** : si l'athlète a dérivé du minutage prévu (parti plus
tard sur un effort, pris plus de repos qu'annoncé...), les tranches glissent et le rapprochement
devient trompeur plutôt que juste imprécis. `computeIntervalAdherence` refuse donc de produire un
résultat (retourne `null`) si la durée réelle totale de la sortie s'écarte de plus de ±25% de la
durée prévue totale — jamais un découpage qui mentirait sur quel effort a produit quels watts.

**Flow `rideAnalysis`** — deux nouveaux inputs optionnels, `plannedWorkout` (titre/durée/script de
la séance prévue) et `intervalAdherence` (le détail étape par étape déjà calculé) — indépendants
l'un de l'autre côté schéma. Nouvelle instruction système : commenter les intervalles tenus dans/
sous/au-dessus de la cible avec les vrais chiffres, et — si plusieurs vont dans le même sens —
proposer une piste concrète OU une question ouverte (fatigue du jour, conditions extérieures,
intensité prescrite à recalibrer) plutôt qu'une affirmation tranchée, exactement la demande
utilisateur ("propositions... ou questionnement"). Rappel explicite que le découpage n'est pas un
repère de tour vérifié — ton mesuré exigé pour un écart faible (quelques %), jamais présenté comme
un intervalle "manqué" avec certitude.

**Encart "Respect des intervalles"** (`RideAnalysisDialog`) — même patron que Durabilité/
Découplage (chiffre réel affiché en complément du texte IA, jamais un remplacement) : une ligne par
étape (cible vs réalisé, icône ✓/↓/↑), un résumé "N/M étapes dans la cible", et le même rappel de
méthode que le prompt (découpage approximatif, pas des tours vérifiés) pour ne jamais laisser
croire à une précision que les données ne permettent pas.

**Persistance** — `plannedWorkout`/`intervalAdherence` rejoignent `durability`/`decoupling` dans
`StoredRideAnalysis` (`users/{uid}/rideAnalyses/{activityId}`), `null` (jamais `undefined`) quand
non calculables — même raison de persister que les deux encarts existants : recalculer exigerait
de refetcher les streams ET de relire la séance prévue de ce jour-là à chaque ouverture.

Tests (`interval-adherence-types.test.ts`, nouveau ; `plan-calendar-types.test.ts` mis à jour pour
les nouveaux champs `pctFtpLow`/`pctFtpHigh`) — 838/838 au total, tsc/eslint/build clean.

## Analyse de sortie : fix RPE bas + Feeling négatif (garde-fou asymétrique, suite du correctif RPE)

Retour utilisateur, nouvelle capture d'écran d'une analyse IA à l'appui ("Sortie de récupération
active bien dosée en charge, mais signal de bien-être à investiguer" / "Signal d'alerte : Feeling
négatif rapporté malgré des indicateurs objectifs et subjectifs favorables (RPE bas, durée
supportée, fréquence cardiaque stable). Cette divergence mérite une clarification rapide.") :
**"Il existe toujours une erreur d'interprétation du RPE ; c'est inverse RPE bas = easy ; fait en
sorte de modifier et ajuster ces références dans tous les documents et dans l'analyse ia."**

**Diagnostic** — le RPE lui-même N'ÉTAIT PAS mal interprété dans ce texte : le corps du résumé
disait correctement "RPE très bas (3/10) — effort parfaitement maîtrisé et bien toléré", exactement
la lecture attendue depuis le correctif précédent (voir section juste au-dessus, "fix mauvaise
interprétation du RPE bas"). Le vrai problème était la règle garde-fou ajoutée par ce correctif
précédent (`ride-analysis-flow.ts`) : elle interdisait explicitement de présenter un **RPE bas +
Feeling POSITIF** comme un "ressenti négatif inexpliqué" — mais ne disait RIEN du cas miroir, **RPE
bas + Feeling NÉGATIF**, qui est exactement la combinaison de ce screenshot. Rien n'empêchait donc
le modèle de traiter cette combinaison comme une anomalie méritant une escalade ("signal d'alerte",
"mérite une clarification rapide") — un abus symétrique au bug déjà corrigé, dans le même
mécanisme de garde-fou incomplet plutôt qu'une régression du fix lui-même.

**Audit élargi** (fichiers grep sur `RPE`/`rpe`, "dans tous les documents" pris au sérieux) —
`quick-feedback-widget.tsx` (ancre déjà correctement "RPE (1 = facile, 10 = proche du TTE)"),
`use-governor.ts` (`windowedTrendSignal(rpeSeries, newest, 'lower')` — un RPE en baisse est bien
`'lower-better'`, direction correcte), `pending-feedback-banner.tsx` (ne décrit pas l'échelle, juste
présence/absence) : tous corrects, aucune autre inversion trouvée. Le seul document à corriger était
donc `ride-analysis-flow.ts` lui-même (le prompt) et ce fichier (la documentation du correctif
précédent, qui ne mentionnait que le cas positif).

**Correctif** — la règle garde-fou est étendue pour couvrir explicitement le cas miroir : un RPE bas
et un Feeling négatif ne sont pas non plus une anomalie en soi — le Feeling reflète le bien-être
général du moment (stress, sommeil, vie personnelle, motivation), qui peut se dégrader pour des
raisons totalement indépendantes de l'effort physique de CETTE sortie ; un RPE bas dit seulement que
la séance était physiologiquement facile, il ne prédit rien sur le moral de l'athlète ce jour-là.
Le prompt interdit désormais explicitement de présenter cette combinaison comme un "signal d'alerte"
ou une divergence qui "mérite une clarification" — le Feeling négatif peut être mentionné
factuellement s'il est pertinent, sans escalade, sauf si d'autres indicateurs objectifs RÉELLEMENT
fournis (FC anormalement élevée, découplage marqué, TSB très négatif...) corroborent une vraie
inquiétude — jamais le RPE ou le Feeling seuls comme preuve d'un problème. Changement de texte de
prompt uniquement, aucune logique pure touchée — 838/838 tests inchangés, tsc/eslint/build clean.

## Chaînes : sync bloqué à vie par un kilométrage manuel supérieur au réel Intervals.icu

Retour utilisateur, capture d'écran de Chaîne 3 à l'appui (montée le 4 septembre, "Sorties depuis
le montage (0)" et "0 km" alors que 2 sorties réelles auraient dû être détectées depuis) : "vérifie
le code" — le mécanisme automatique fonctionne déjà pour d'autres chaînes/vélos (voir "Garage :
preuve visible de la synchro automatique" plus haut), donc pas la même cause.

**Root cause, confirmée en relisant `applyGearKmSync` (`use-intervals.tsx`)** : le delta qui
déclenche TOUT (bump kmSinceWax/totalKm de la chaîne montée, ET la capture de `newlyLinkedRides`,
voir "Chaînes : sorties liées" plus haut) se calculait `trueTotalKm - bike.totalKm` — comparant le
vrai total Intervals.icu directement au champ `totalKm` du vélo. Or `totalKm` peut être une
**saisie manuelle réelle**, sans rapport avec ce qu'Intervals.icu a jamais suivi pour ce gear :
champ "Kilométrage actuel" à la création du vélo (`add-bike-dialog.tsx`), ou correction manuelle
ultérieure (`handleUpdateKm`, `gear-tab.tsx`) — ni l'un ni l'autre ne touche jamais `lastSyncDate`
ni ne se coordonne avec le total réellement suivi côté Intervals.icu. Si cette valeur manuelle est
UNE SEULE FOIS supérieure ou égale à ce qu'Intervals.icu calcule pour ce gear (cas courant : un
vélo existant depuis des années, ajouté à l'app avec son vrai kilométrage, lié à Intervals.icu
seulement depuis peu — l'historique Intervals.icu ne remonte pas aussi loin), `delta <= 0` reste
vrai **pour toujours**, quel que soit le nombre de vraies sorties qui suivent : l'écart n'a jamais
été une question de nouvelle sortie, donc aucune nouvelle sortie ne peut jamais le combler. La
synchro automatique se tait alors silencieusement à chaque session (comportement volontaire quand
"rien à réconcilier" — voir `SyncStatusLine` — mais ici il y avait bien quelque chose à réconcilier,
juste jamais détectable par ce calcul).

**`computeGearSyncDelta()`** (`km-sync.ts`, pur/testé) — découple "combien de nouvelle distance
Intervals.icu a-t-il suivi" de la valeur absolue de `totalKm`, via un nouveau champ
**`Bike.gearSyncBaselineKm`** (`gear-types.ts`) : le dernier `trueTotalKm` capturé, jamais confondu
avec `totalKm` lui-même.
- **Pas encore de baseline** (vélo créé avant ce champ, ou tout juste lié) — comportement
  IDENTIQUE à avant : compare `trueTotalKm` directement à `totalKm`, pour qu'un vélo lié après des
  mois de sorties rattrape toujours tout son historique en un seul sync (voir
  `GEAR_HISTORY_OLDEST`) plutôt que de repartir d'un `totalKm` arbitraire.
- **Baseline déjà capturée** — compare `trueTotalKm` à ELLE, plus jamais à la valeur absolue de
  `totalKm` : la nouvelle distance réelle s'ajoute par-dessus (`bike.totalKm + delta`), jamais un
  remplacement pur qui écraserait une saisie manuelle réelle.
- **Point clé du correctif** : la baseline est capturée MÊME quand `delta <= 0` (rien à créditer ce
  cycle) — sinon un vélo bloqué dans le scénario ci-dessus ne l'obtiendrait jamais, puisque chaque
  sync recalculerait le même delta négatif contre `totalKm` indéfiniment. C'est cette capture
  "silencieuse" qui débloque tout : dès le PROCHAIN sync avec une vraie nouvelle sortie, le delta se
  calcule contre la baseline fraîchement posée plutôt que contre l'écart historique jamais lié à une
  nouvelle sortie.

**Migration transparente pour les vélos déjà correctement synchronisés** : `gearSyncBaselineKm`
absent → traité comme "pas encore de baseline" au prochain sync ; si `totalKm` était déjà à jour
(cas normal, la grande majorité), `delta` calculé contre `totalKm` sera 0 ou légèrement positif
(une sortie du jour) — comportement inchangé, juste la baseline se pose au passage. Aucune
migration Firestore nécessaire, aucune règle `firestore.rules` à toucher (`bikes/{bikeId}` n'a pas
d'allowlist de champs, seulement `isExistingOwner`).

Tests (`km-sync.test.ts`, 5 nouveaux dont un qui reproduit exactement le scénario du bug : `totalKm`
manuel à 5000, Intervals.icu à 800, puis +40 km réels détectés au sync suivant malgré l'écart
jamais comblé) — 843/843 au total, tsc/eslint/build clean.

## Coach Aujourd'hui : intensité réelle des séances récentes (éviter d'enchaîner deux jours intenses)

Retour utilisateur : "j'ai l'impression que le coach ne prend pas en compte les activités passées...
par exemple hier j'ai fait une course avec quand même assez de haute intensité, je ne suis pas sûr
que le coach me reproposerait pas une sortie à haute intensité aujourd'hui, mais sûrement plus une
sortie en zone deux."

**Diagnostic** — `dailyWorkoutRecommendation` recevait déjà les séances des 7 derniers jours
(`recentSessions`, `daily-workout-types.ts`), mais chaque entrée ne portait que `date`/`type`/
`durationMinutes`/`trainingLoad` (icu_training_load, une charge agrégée de type TSS). Deux
problèmes : (1) ce chiffre ne dit RIEN sur l'intensité réelle — une longue sortie facile peut
afficher une charge élevée, une course courte mais intense une charge plus modeste ; (2) même en
lisant ce chiffre correctement, aucune règle du system prompt n'instruisait explicitement le modèle
à éviter d'enchaîner deux jours à haute intensité — seuls TSB/gouverneur (des indicateurs lissés sur
plusieurs jours, qui ne bougent souvent pas beaucoup après un seul effort dur) et la récupération
nocturne (sommeil/HRV/FC repos) influençaient l'intensité proposée. Le contexte était fourni au
modèle (bloc "SÉANCES RÉCENTES" dans le prompt) mais jamais exploité par une règle explicite pour ce
cas précis — un vrai trou de structuration, pas un problème d'affichage.

**`intensityZone` sur chaque séance récente** (`summarizeRecentSessions()`, `daily-workout-types.ts`)
— réutilise `completedRideZone()` (`plan-calendar-types.ts`, déjà en place pour la couleur du
calendrier du plan, même classification Coggan 7 zones, pas une deuxième) : préfère `icu_intensity`
(NP/FTP — déjà chargé, `ACTIVITY_FIELDS` dans `intervals-api.ts`, aucun nouveau fetch) à la
puissance moyenne/FTP en repli. `icu_intensity` (puissance NORMALISÉE) est le bon signal pour une
course/sortie irrégulière : contrairement à une simple moyenne, la pondération de la puissance
normalisée reste élevée même quand le rythme moyen brut paraît modéré — exactement le cas "course
avec des relances" cité par l'utilisateur. `null` (jamais deviné) si ni `icu_intensity` ni
FTP+puissance ne sont disponibles.

**Nouvelle règle impérative** (`daily-workout-recommendation-flow.ts`, system prompt) : si la
séance récente la PLUS RÉCENTE (hier, ou aujourd'hui si déjà faite) était classée
Z4 (Seuil) ou au-dessus, le modèle ne doit PAS reproposer une séance à haute intensité — privilégier
l'endurance/récupération active (Z1-Z2), même si CTL/ATL/TSB ne le signalent pas encore (rappel
explicite dans la règle : un seul effort dur ne fait souvent pas bouger ces indicateurs lissés).
Exception explicite : un plan d'entraînement en cours peut légitimement prescrire un enchaînement
d'intensité sur plusieurs jours consécutifs (bloc spécifique pré-objectif, rare) — la règle cède
alors devant le plan, et le modèle doit le dire dans `rationale`. `formatRecentSessions()` affiche
désormais la zone réelle à côté de la charge pour chaque séance (`"Z4 (Seuil)"`), pour que le
raisonnement du modèle soit vérifiable dans les logs du prompt.

**Portée volontairement limitée à `dailyWorkoutRecommendation`** ("Aujourd'hui", le geste
quotidien) — `planWeekSessions` (génère le contenu type d'UNE semaine entière à partir de sa phase/
focus, voir plus haut) reste délibérément non-adaptatif à ce qui a été réellement réalisé jour par
jour : ce n'est pas son rôle (déjà documenté — "distinct de dailyWorkoutRecommendation, PAS des
séances adaptées... à la récupération du moment"), l'adaptation au jour le jour appartient
entièrement à ce flow.

Tests (`daily-workout-types.test.ts`, 4 nouveaux : classification via `icu_intensity`, repli
puissance/FTP, `null` sans donnée exploitable, et le cas "longue sortie facile ≠ intense malgré une
charge élevée" qui motive tout ce correctif) — 847/847 au total, tsc/eslint/build clean.

## Publication Strava

Retour utilisateur : "let's integrate Strava publishing of activities" — suite de "Strava en
attente" (voir "Export d'une séance muscu vers Intervals.icu" plus haut), qui posait explicitement
le prérequis : "l'athlète doit d'abord créer une application API sur son propre compte Strava
(developers.strava.com → 'My API Application') avant qu'une intégration OAuth ait un
client_id/client_secret à utiliser." Confirmé fait par l'utilisateur (`AskUserQuestion`) avant de
construire ce chantier.

**Portée, tranchée par l'utilisateur (`AskUserQuestion`, deux options)** : **séances de musculation
uniquement** — exactement le geste déjà en place pour Intervals.icu, un deuxième bouton d'export
manuel à côté. Les sorties vélo continuent d'arriver exclusivement via Intervals.icu (Strava→
Intervals.icu ou Garmin→Intervals.icu selon la source de l'athlète) — **jamais republiées** vers
Strava par cette app, pour ne jamais créer de doublon sur un chemin qui les a déjà.

**OAuth "Authorization Code"** (https://developers.strava.com/docs/authentication/) — cette app n'a
pas de session serveur ni de Firebase Admin SDK côté serveur (voir Authentification), donc le flow
est entièrement redirections + jetons portés par le navigateur, jamais un état côté serveur :
1. **`/api/strava/authorize`** (`GET ?uid=<uid>`) — redirige vers l'écran d'autorisation Strava.
   `redirect_uri` est reconstruit depuis `request.nextUrl.origin` plutôt que codé en dur : Firebase
   App Hosting attribue un domaine `*.hosted.app` dynamique par backend (voir `next.config.ts`,
   `allowedOrigins`), donc aucune URL fixe ne serait fiable d'un déploiement à l'autre — c'est à
   l'athlète de renseigner CE domaine réel comme "Authorization Callback Domain" côté Strava.
   `state` porte l'uid Firebase, pour que le callback sache à quel document Firestore rattacher les
   jetons.
2. **`/api/strava/callback`** — échange le `code` contre les jetons (`exchangeStravaCode()`,
   `strava-api.ts`, a besoin de `STRAVA_CLIENT_SECRET` donc côté serveur uniquement), puis redirige
   vers `/settings` avec les jetons dans le **fragment** d'URL (`#strava_tokens=...`, base64), jamais
   la query string : un fragment n'est jamais transmis au serveur par le navigateur lors de cette
   redirection (contrairement à une query string, qui finirait dans les journaux d'accès de
   l'hébergeur). `strava-card.tsx` consomme ce fragment UNE SEULE FOIS au montage puis l'efface
   immédiatement (`history.replaceState`) — le jeton ne reste dans l'historique du navigateur que le
   temps de ce montage.
3. **`users/{uid}/settings/strava`** (`accessToken`/`refreshToken`/`expiresAt`/`athleteId`) — même
   patron "un doc par intégration" que `settings/intervals`, écrit côté CLIENT une fois le fragment
   lu (jamais par une route serveur — cette app ne lit/n'écrit Firestore que côté client, voir
   Authentification). Déjà couvert par le balayage générique de la collection `settings` dans
   `account-deletion.ts`/`data-export-types.ts` (voir "Sécurité & protection des données — audit"
   plus haut) — aucun changement nécessaire là.
4. **`/api/strava/refresh`** — rafraîchit un `access_token` expiré (durée de vie ~6h côté Strava) ;
   nécessite aussi `STRAVA_CLIENT_SECRET`, donc côté serveur. Strava fait tourner le `refresh_token`
   à chaque appel — `use-strava.ts` (`getValidAccessToken()`) persiste systématiquement le nouveau
   couple de jetons, jamais l'ancien réutilisé. Marge de 2 minutes avant expiration réelle avant de
   déclencher le rafraîchissement, plutôt que d'attendre l'échec.

**⚠️ `state` non signé, risque documenté plutôt que corrigé** (même posture déjà actée pour
`/api/intervals/*`, voir "Sécurité & protection des données — audit") : un CSRF pourrait en théorie
rattacher le compte Strava d'un attaquant au uid d'une victime (ses futures exports partiraient
alors vers CE compte Strava) — n'expose aucune donnée Firestore (les règles restent le vrai
périmètre de protection), risque d'abus limité plutôt qu'une brèche de données.

**Export d'une séance muscu vers Strava** (`use-strava-log-export.ts`, miroir de
`use-strength-log-export.ts`) — `POST /api/strava/activities` (proxy, en-tête
`x-strava-access-token`, même convention que `x-intervals-athlete-id`/`x-intervals-api-key`) →
`createStravaActivity()` (`strava-api.ts`) → `POST https://www.strava.com/api/v3/activities`.
`stravaActivityId` (nouveau champ sur `StrengthSessionLog`, même rôle que `intervalsActivityId`) —
l'API Strava n'a pas d'upsert par id externe non plus, renvoyer créerait un doublon. Description
réutilise `formatStrengthLogDescription()` telle quelle (même contenu que l'export Intervals.icu —
une seule fonction de formatage, pas une deuxième pour Strava).

**⚠️ `elapsed_time` REQUIS par Strava, contrairement à Intervals.icu** — `POST /api/v3/activities`
exige une durée réelle, quand `moving_time` reste optionnel côté Intervals.icu. Une séance loguée
via le formulaire rétroactif (`log-strength-session-dialog.tsx`, qui ne suit pas le temps) n'a donc
pas de `durationSeconds` exploitable — jamais une durée inventée pour combler ce trou (même
discipline que "Weight Lifted"/Load documentée plus haut) : `disabledReasonFor()`
(`use-strava-log-export.ts`) désactive le bouton d'export Strava avec une raison explicite dans son
`title` plutôt qu'un échec silencieux au clic. L'export Intervals.icu de la même séance reste,
lui, disponible (durée optionnelle côté Intervals.icu).

**`StrengthLogExportButton` généralisé** (`strength-log-export-button.tsx`) — servait auparavant
uniquement Intervals.icu ; accepte désormais `platformLabel` (texte affiché) et `disabledReason`
(raison de désactivation propre à une plateforme, affichée en `title`) plutôt qu'un deuxième
composant quasi identique. `rides-journal-tab.tsx` rend les deux boutons côte à côte sur chaque
entrée muscu du Journal — deux exports manuels totalement indépendants (une séance peut être
envoyée sur l'un, l'autre, les deux, ou aucun ; chaque plateforme garde sa propre garde anti-
doublon).

**`StravaCard`** (`src/components/settings/strava-card.tsx`, Réglages, juste après la carte
Intervals.icu) — bouton "Connecter Strava" (lien simple vers `/api/strava/authorize?uid=...`, pas
un appel fetch : une redirection OAuth doit être une vraie navigation de page), statut
connecté/déconnecté, bouton "Déconnecter" (révoque côté Strava via `/api/strava/deauthorize` —
best-effort, le document Firestore local est supprimé même si l'appel échoue — puis supprime
`settings/strava`).

**Secrets** (`apphosting.yaml`) — `STRAVA_CLIENT_ID`/`STRAVA_CLIENT_SECRET`, même mécanisme que
`ANTHROPIC_API_KEY` (`firebase apphosting:secrets:set strava-client-id`/`strava-client-secret`,
secrets à créer et autoriser pour ce backend avant que l'intégration fonctionne réellement en
prod) — ni l'un ni l'autre nécessaire au `BUILD`, lus uniquement au runtime dans les routes
`/api/strava/*`.

Tests (`strava-api.test.ts`, nouveau — `buildStravaActivityBody()`, la construction de requête
extraite en fonction pure, même discipline que `createManualActivity`/Intervals.icu) — 849/849 au
total, tsc/eslint/build clean.

## Audit Join Cycling — trois éléments adoptés, un écarté consciemment

Retour utilisateur : "je veux que tu review l'app join cycling et modifie notre app pour refléter
les meilleurs éléments de join cycling." `COACH_UX_AUDIT.md` avait déjà fait une bonne partie de
cette recherche (section 2, "Join") lors du chantier "Coach: bandeau RPE manquant + démotion
Mémoire/Bibliothèque" — la Pending Feedback card, la fusion readiness+séance du jour (couverte
depuis par `TodaysSessionCard` sur Cyclisme, voir plus haut), le calendrier de plan avec statut
visible étaient déjà construits suite à cet audit. Ce chantier-ci part d'une recherche web
actualisée (2025-2026, accès direct à `join.cc` toujours bloqué par le proxy réseau du sandbox —
même limite documentée partout ailleurs dans ce fichier — extraits indexés uniquement) pour
identifier ce qui restait pertinent et non construit.

**Écarté consciemment : "JOIN Level"** — un score unique 0-50 qui condense CTL/ATL/FTP/charge en
un seul chiffre comparable/partageable entre athlètes. Jamais construit : ça contredirait
directement deux règles déjà écrites dans ce projet (`readiness-composition-explicit-weighting` et
l'audit "éviter tout indicateur propriétaire hors TSS", voir "Indicateurs Cyclisme — audit
propriétaire" plus haut) — un score composite opaque est exactement ce que LifeCycle refuse de
faire ailleurs, prendre le contre-pied de Join sur ce point précis est une décision de principe, pas
un oubli. Décision proposée à l'utilisateur (`AskUserQuestion`) avant tout code, avec 3 autres
options constructibles — les 3 ont été retenues.

**1. "Changer de séance" (shuffle)** — retour Join : "a button in the app lets you shuffle Join's
selection" si l'athlète ne veut pas de la séance proposée. Sur la carte "séance du jour"
(`showPlanPreview`, `daily-workout-tab.tsx`), un nouveau bouton à côté de "Proposer une séance
alternative" — mais sans révéler le formulaire temps/lieu/heure, contrairement à ce dernier :
`handleShuffle()` réutilise directement la durée déjà prévue par le plan et appelle `generate()`
immédiatement. **Différence clé avec "Proposer une séance alternative" (qui reste un aller-retour
formulaire)** : `generate()` accepte désormais un 4ᵉ paramètre optionnel `options?.
skipPlanAdjustment` — quand vrai, `plannedSession` n'est PAS attaché à l'appel `dailyWorkoutRecommendation`.
Sans ce paramètre, même "Proposer une séance alternative" aurait fait ajuster la MÊME séance
prévue (le flow reçoit toujours `plannedSession` dès qu'une séance existe aujourd'hui — voir
"Proposition du jour ajuste le plan au lieu de générer dans le vide" plus haut), avec le risque
documenté dans son propre prompt de "la renvoyer telle quelle si rien ne justifie un changement" —
inadapté au geste "je veux explicitement autre chose". `isShuffled` (état local, jamais persisté)
distingue seulement le texte affiché sur le draft résultant ("vous avez demandé une séance
différente" plutôt que "aucune séance planifiée aujourd'hui", qui serait faux ici) — le lien
"← Revenir à la séance prévue par le plan" (déjà existant, voir "Coach Aujourd'hui : revenir à la
séance du plan après une alternative" plus haut) fonctionne sans changement pour annuler un shuffle.

**2. Auto-reprogrammation des séances manquées** — retour Join : "if you miss a workout... Join
will automatically adjust its schedule to compensate." "Reprogrammer" (`nextAvailableWeekDate`,
voir "Plan calendrier v3" plus haut) existait déjà comme geste MANUEL sur une séance déjà marquée
"Manquée". `planAutoRescheduleMoves()` (`training-plan-types.ts`, pur/testé) calcule le même
déplacement mais pour TOUTES les séances manquées de la semaine courante en une passe (traitées
dans l'ordre, chaque déplacement décidé comptant comme "occupé" pour le suivant — jamais deux
séances manquées proposées le même jour), appelé automatiquement dans `use-training-plan.ts` au
même moment que la recalibration hebdomadaire (ouverture de l'onglet Plan, seul appelant de ce
hook) — même discipline "automatique mais documenté" déjà actée pour la recalibration (toast
explicite listant chaque déplacement `titre (dd/MM → dd/MM)`, jamais silencieux comme le sync
Intervals.icu). Scopé à la semaine COURANTE uniquement (`currentPlanWeek`) — la seule qui a des
`sampleSessions` en pratique (les autres restent lazy, voir "vue calendrier v2"). Une séance sans
créneau libre reste "Manquée" — aucun repli inventé, l'athlète retombe sur le sélecteur de date
manuel dans `PlanSessionDetail` comme avant.

**3. Migration `.lc-card`** (recommandation déjà écrite dans `COACH_UX_AUDIT.md` §5, jamais
construite jusqu'ici) — `daily-workout-tab.tsx`/`training-plan-tab.tsx` remplaçaient `.lc-card` par
deux combinaisons ad hoc (`bg-card/60 border-primary/20 border-2` et `bg-card/40 border-border`)
répétées sur 3-4 cartes différentes, diluant toute hiérarchie entre "la chose à faire maintenant" et
"un résumé pour information". Recommandation appliquée telle qu'écrite : la bordure primaire épaisse
disparaît partout, remplacée par `.lc-card` + `ring-2 ring-primary/50` (même vocabulaire "élément
actif" que l'exercice courant du suivi en direct muscu, `live-strength-session-view.tsx`) réservé à
la SEULE carte qui représente vraiment "la séance du jour" à un instant donné — `StrengthSessionCard`,
la carte `showPlanPreview`, la carte `draft` (mutuellement exclusives dans `daily-workout-tab.tsx`,
donc jamais plus d'une seule à l'écran en même temps). Le formulaire "Proposition du jour"
(`daily-workout-tab.tsx`) et les deux cartes de `training-plan-tab.tsx` (formulaire nouveau plan,
résumé du plan actif) redeviennent des `.lc-card` neutres, sans anneau — un résumé/formulaire n'est
jamais "la chose à faire maintenant", et l'onglet Plan lui-même n'a pas cette notion (elle vit sur
Aujourd'hui).

Tests (`training-plan-types.test.ts`, 5 nouveaux pour `planAutoRescheduleMoves` — déplacement
simple, séance non manquée ignorée, semaine pleine laissée en l'état, deux séances manquées
résolues sans collision, séance manquée sans date ignorée) — 854/854 au total, tsc/eslint/build
clean.

## Bug réel corrigé et confirmé : `redirect_uri` Strava résolvait à l'adresse interne du conteneur (`0.0.0.0:8080`)

Retour utilisateur, premier essai réel de "Connecter Strava" en prod, capture d'écran de l'erreur
Strava à l'appui : `{"message":"Bad Request","errors":[{"resource":"Application",
"field":"redirect_uri","code":"invalid"}]}`. Diagnostic initial (avant d'avoir la preuve) :
mauvais domaine renseigné comme "Authorization Callback Domain" côté Strava — plausible, mais pas
vérifiable depuis ce sandbox (accès réseau au domaine `*.hosted.app` bloqué, même limite
network-blocked que documentée partout ailleurs dans ce fichier). Demandé à l'utilisateur l'URL
complète affichée au moment de l'erreur plutôt que de deviner : elle contenait
`redirect_uri=https%3A%2F%2F0.0.0.0%3A8080%2Fapi%2Fstrava%2Fcallback` — la preuve directe que le
bug est côté génération de l'URL, pas côté réglage Strava (qui était probablement déjà correct).

**Root cause** — `/api/strava/authorize/route.ts` et `/api/strava/callback/route.ts` construisaient
leurs URLs avec `request.nextUrl.origin`, qui s'est avéré résoudre à l'adresse d'écoute INTERNE du
conteneur Cloud Run (`https://0.0.0.0:8080`) plutôt qu'au domaine public `*.hosted.app`. Même
famille de piège que celui déjà documenté pour `allowedOrigins` (Server Actions, voir plus haut) —
"Firebase App Hosting fronte le backend avec son propre proxy, qui réécrit le `Host` pour le
routage interne" — mais une manifestation différente : là, c'était la vérification CSRF interne de
Next.js qui échouait ; ici, c'est une URL que l'app construit elle-même (`redirect_uri` OAuth, et
les redirections `/api/strava/callback` → `/settings`) qui se retrouve fausse.

**`resolvePublicOrigin()`** (`src/lib/request-origin.ts`, pur/testé) — reconstruit la vraie origine
depuis `x-forwarded-host`/`x-forwarded-proto`, les en-têtes standard qu'un proxy inverse pose pour
porter l'hôte/schéma tels que vus par le client, même quand il réécrit `Host` lui-même pour son
routage interne. Repli sur `nextUrl.origin` (le paramètre `fallbackOrigin`) uniquement quand
`x-forwarded-host` est absent — le cas du dev local (`next dev`, aucun proxy devant), où
`nextUrl.origin` reste correct. Les deux routes Strava l'utilisent désormais partout où elles
construisaient une URL depuis la requête — `/api/strava/callback/route.ts` avait le MÊME bug sur
ses 4 redirections vers `/settings`, jamais encore manifesté puisque le flow n'avait jamais dépassé
l'étape `/api/strava/authorize` en prod.

**✅ Confirmé en conditions réelles par l'utilisateur** après déploiement ("Oui, ça marche, Strava
est bien connecté maintenant") — le correctif reposait sur le fait que `x-forwarded-host`/
`x-forwarded-proto` sont bien posés correctement par le proxy de Firebase App Hosting (comportement
standard d'un proxy inverse), jamais vérifiable directement depuis ce sandbox (accès réseau au
domaine `*.hosted.app` bloqué, voir plus haut) — confirmation obtenue par retour utilisateur plutôt
que par test direct, cohérent avec la discipline déjà en place ailleurs dans ce fichier (demander
l'évidence réelle plutôt que deviner).

Tests (`request-origin.test.ts`, nouveau — reconstruction depuis les en-têtes forwarded, défaut
`https` si `x-forwarded-proto` absent, repli sur l'origine donnée si `x-forwarded-host` absent,
schéma non-https respecté) — 858/858 au total, tsc/eslint/build clean.

## Repenser planification/séances/feedback — chantier en 3 pièces, toutes livrées

Retour utilisateur : "on dois repenser je pense l'application un peu plus en profondeur, on focalise
sur la plannification, les séances, les feedbacks. Inspire toi de ce que fait Join et Frive sur la
visualisation de la semaine en cours et le sélecteur de disponibilité de la semaine [...] Pour la
séance du jour, j'aimerais que l'on puisse voir la séance initiale du plan, que l'IA nous propose une
séance alternative en lisant les données physiologiques de l'athlète et enfin avoir la possibilité de
choisir une séance alternative." Trois pièces indépendantes, décidées par une série d'`AskUserQuestion`
avant tout code (ordre : construire les 3 dans la foulée) :

**C. Aujourd'hui : séance prévue + suggestion du coach côte à côte, choix direct** (`daily-workout-
tab.tsx`) — avant ce correctif, le geste était séquentiel : voir la séance prévue par le plan → cliquer
"Proposer une séance alternative" → remplir un formulaire temps/lieu/heure → obtenir un résultat. La
séance prévue disparaissait dès qu'un draft existait (`showPlanPreview` incluait `!draft`). Retour
utilisateur explicite : les deux doivent être visibles EN MÊME TEMPS pour un choix direct, façon Join.

- **Génération automatique de la suggestion** — nouvel effet (`autoSuggestionTriggeredRef`) qui
  appelle `generate(todaysPlanSession.session.durationMinutes, undefined, false)` dès que
  `todaysPlanSession` est connu, SANS attendre un clic. Réutilise le mécanisme déjà en place
  (`plannedSession` threadé automatiquement par `use-daily-workout.ts` dès qu'une séance existe
  aujourd'hui) — l'IA lit déjà récupération/séances récentes/TSB pour décider d'ajuster ou non (voir
  "Coach — 'Aujourd'hui' affiche la séance du plan directement" plus haut). Un seul appel IA par jour,
  mis en cache dans `workoutProposals/{yyyy-MM-dd}` exactement comme avant — l'effet vérifie `stored`
  (pas `draft`) pour éviter une course avec l'effet de préremplissage existant, qui tourne dans la
  même passe après le premier flip de `isLoadingStored` et n'aurait pas encore répercuté son
  `setDraft(stored)` dans la valeur de `draft` lue par ce nouvel effet.
- **`showPlanCard`** (remplace `showPlanPreview`) — la carte "Séance prévue" reste désormais visible
  dès qu'une séance existe, plus jamais masquée par la présence d'un draft. Trimée à son seul geste :
  "Envoyer sur Intervals.icu" (direct, sans aller-retour IA, inchangé) — "Changer de séance"
  (`handleShuffle`) et "Proposer une séance alternative" ont déménagé sur la carte suggestion, leur
  vraie destination logique (obtenir une proposition DIFFÉRENTE de celle affichée, pas une action sur
  la séance du plan elle-même).
- **Layout grille 2 colonnes** (desktop, empilé en mobile) quand `showPlanCard` est vrai — sinon
  colonne unique (comportement identique à avant pour l'athlète sans plan actif : `EmptyState` ou
  carte draft pleine largeur, formulaire manuel inchangé).
- **Carte suggestion** — eyebrow "SUGGESTION DU COACH" ajouté quand `showPlanCard` (pour que le choix
  entre les deux cartes soit immédiat, pas seulement déductible du texte "Ajustée depuis..." déjà
  présent) ; lien "↺ Revenir à la suggestion standard du coach" (remplace "← Revenir à la séance
  prévue par le plan", devenu inutile puisque la séance prévue reste déjà visible à côté) — remet
  `draft` à `null`, ce qui relance l'effet d'auto-génération pour obtenir à nouveau la suggestion
  standard après un "Changer de séance"/une alternative personnalisée.

Comportement inchangé pour tout le reste (envoi, édition du script, warnings, météo...) — 871/871
tests inchangés (aucune logique pure touchée, uniquement JSX/état local), tsc/eslint/build clean.

**B. Analyse IA automatique et approfondie à la détection de complétion** — cyclisme via webhook
Intervals.icu `ACTIVITY_ANALYZED`, muscu via déclenchement client à la fin de la séance ; notifications
push partagées aux deux. Trois sous-pièces, toutes livrées : B1 (infra push), B2 (webhook vélo, ci-
dessous), B3 (flow d'analyse muscu, plus bas).

⚠️ Architecture retenue, après une correction de trajectoire en cours de cadrage (l'utilisateur a
trouvé la doc webhook Intervals.icu — `ACTIVITY_UPLOADED`/`ACTIVITY_ANALYZED`, secret embarqué dans le
payload, délai de 60s de consolidation) : PAS de Cloud Functions séparées. Un webhook est un simple
`POST` HTTP, déjà servi nativement par les Route Handlers Next.js existants (`/api/intervals/*`) — donc
une route serveur + un premier usage MINIMAL et SCOPÉ du Firebase Admin SDK (pour mapper `athlete_id`
→ `uid` et écrire Firestore sans contexte utilisateur connecté), plutôt qu'un déploiement séparé.
Reverse consciemment la règle "Firestore lu/écrit seulement côté client" déjà actée ailleurs dans ce
fichier (Authentification/Sécurité) — jamais généralisé au reste de l'app, scopé à cette route +
l'envoi de notifications push + le callback OAuth (B2, voir plus bas).

**⚠️ Correction de trajectoire en cours de cadrage B2** : la question ouverte ("le webhook
Intervals.icu s'applique-t-il aux athlètes en clé API personnelle, ou seulement à ceux connectés via
OAuth ?") a été tranchée par la documentation OAuth officielle qu'a trouvée l'utilisateur, collée en
entier dans la conversation — réponse : **seulement OAuth**. Citation clé de leur doc : *"Note that
you don't need to do all this if you just want access to your own data. Use your API key to do
that"* — l'OAuth sert exclusivement à ce qu'une application TIERCE accède aux données d'AUTRES
athlètes, et les webhooks sont configurés sur la page "Manage App" d'une **Application OAuth
enregistrée**, jamais sur une clé API personnelle (confirmé par le champ `oauth_client_id` porté par
le payload `CALENDAR_UPDATED`, et par *"revoke the access token... This will stop webhook delivery for
the athlete"*). Conséquence assumée après validation explicite (`AskUserQuestion`, "Construire l'OAuth
Intervals.icu complet") : ce chantier est bien plus gros que prévu au départ — un vrai flow OAuth
(mêmes pièces que l'intégration Strava), PLUS une dépendance externe hors du contrôle de cette app
(l'utilisateur doit soumettre une demande sur `intervals.icu/oauth/apply`, statut "Pending" en
attente d'approbation par Intervals.icu avant que quoi que ce soit ne fonctionne réellement en prod).

**B1. Infra notifications push (FCM)** — prérequis partagé par B2 (vélo) et B3 (muscu) : le résultat
d'une analyse peut arriver après que l'athlète a fermé l'app, la notification est la seule façon de le
savoir sans revenir vérifier.

- **`src/lib/firebase-admin.ts`** (nouveau, `firebase-admin` ajouté aux dépendances) — singleton Admin
  SDK, authentifié par Application Default Credentials (ADC — Firebase App Hosting attache
  automatiquement un compte de service à son backend Cloud Run, ADC le trouve tout seul via les
  métadonnées de l'instance, aucune clé à générer/stocker). `GOOGLE_APPLICATION_CREDENTIALS_JSON`
  (repli dev local uniquement, ADC n'étant généralement pas disponible hors GCP). **⚠️ Point
  opérationnel non vérifiable depuis ce sandbox** (pas de `gcloud`/`firebase` CLI ici) : s'assurer que
  le compte de service du backend a bien le rôle IAM Firestore nécessaire — probablement déjà le cas
  (rôle Editor hérité par défaut du compte de service Compute Engine), à confirmer au premier essai
  réel plutôt que supposé.
- **`src/lib/push-notifications.ts`** — `sendPushNotification(uid, {title, body, url?})`, best-effort
  par construction (une notification qui échoue ne doit jamais faire échouer l'appelant — l'analyse
  elle-même est déjà persistée avant cet appel). Un jeton FCM mort (`messaging/registration-token-
  not-registered`/`invalid-registration-token`) est supprimé silencieusement de `fcmTokens` — pas une
  erreur, un ménage normal.
- **`public/sw.js` étendu** (pas un second service worker `firebase-messaging-sw.js` séparé — celui-ci
  est DÉJÀ enregistré à la racine du site, voir `layout.tsx` — deux workers à la racine entreraient en
  conflit de scope) : SDK Firebase "compat" chargé via `importScripts` (seule variante utilisable hors
  module JS), config Firebase dupliquée depuis `src/firebase/config.ts` (mêmes valeurs publiques déjà
  committées en clair là-bas — jamais des secrets, la sécurité vient des règles Firestore) ;
  `onBackgroundMessage` affiche la notification quand aucun onglet n'a le focus, `notificationclick`
  ouvre/refocalise sur `payload.data.url`.
- **`src/hooks/use-push-notifications.ts`** — `requestPermissionAndRegister()`/`unregister()`. Le
  jeton FCM lui-même sert d'id de document (`users/{uid}/fcmTokens/{token}`, base64url-safe donc sans
  `/`) — réinscrire le même appareil réécrit le même doc plutôt que d'empiler des doublons.
  `NEXT_PUBLIC_FIREBASE_VAPID_KEY` (clé PUBLIQUE "Web Push certificate", générée dans Firebase Console
  → Project Settings → Cloud Messaging → Web configuration — pas un secret Secret Manager, un simple
  `env`/`value` dans `apphosting.yaml`, actuellement vide/à renseigner) : absente → `isConfigured`
  false, aucune tentative d'enregistrement plutôt qu'un échec silencieux.
- **`PushNotificationsCard`** (`src/components/settings/push-notifications-card.tsx`, Réglages, juste
  après Strava) — distincte de `NotificationPrefsCard` (juste en dessous, déjà existante) : celle-ci
  règle des rappels IN-APP (tâches/plantes en retard), pas de vraies notifications système.
- **`fcmTokens`** ajoutée à `firestore.rules` (règle standard path-based ownership — mais l'ENVOI côté
  serveur contourne ces règles via l'Admin SDK, donc cette règle ne protège que le chemin client
  d'enregistrement/désinscription) et à `TOP_LEVEL_COLLECTIONS`
  (`account-deletion.ts`/`data-export-types.ts`) — même discipline que l'audit sécurité documenté plus
  haut, pour ne pas répéter l'oubli de collections déjà corrigé une fois dans ce fichier.

**B2. OAuth Intervals.icu + webhook → analyse automatique d'une sortie vélo** — ADDITIONNEL à la clé
API personnelle déjà utilisée partout ailleurs dans l'app (`settings/intervals`, jamais touchée par
ce chantier) : cette connexion OAuth ne sert QU'À une chose, autoriser Intervals.icu à prévenir cette
app dès qu'une sortie est analysée, pour déclencher `rideAnalysis` automatiquement + une notification,
même app fermée. Prérequis externe incontournable : l'utilisateur crée une "Application" sur son
propre compte (`intervals.icu/oauth/apply`), attend son approbation, puis renseigne
`INTERVALS_OAUTH_CLIENT_ID`/`INTERVALS_OAUTH_CLIENT_SECRET`/`INTERVALS_WEBHOOK_SECRET`
(`apphosting.yaml`, secrets Secret Manager à créer, même mécanisme que `STRAVA_CLIENT_*`) et configure
l'URL du webhook (`/api/intervals/webhook`) sur la page "Manage App" une fois approuvée.

- **Flow OAuth, mirroir exact de l'intégration Strava** (voir "Publication Strava" plus haut pour le
  détail complet du raisonnement partagé) : `/api/intervals-oauth/authorize` (redirige vers
  `intervals.icu/oauth/authorize`, `redirect_uri` reconstruit via `resolvePublicOrigin()` — même
  correctif déjà confirmé en prod pour Strava, voir plus haut) → `/api/intervals-oauth/callback`
  (échange le `code` dans les 2 minutes exigées par Intervals.icu, `src/lib/intervals-oauth-api.ts`) →
  jetons rapatriés côté client via un FRAGMENT d'URL (`#intervals_oauth_tokens=...`, jamais la query
  string — même raisonnement que Strava). Scope `ACTIVITY:READ` seul : jamais utilisé pour écrire, et
  même pas vraiment pour lire au quotidien (voir plus bas) — seule sa PRÉSENCE déclenche la livraison
  des webhooks côté Intervals.icu.
- **⚠️ Pas de refresh_token** — la doc collée par l'utilisateur ne documente aucun `refresh_token`
  dans la réponse d'échange (contrairement à Strava) : aucun mécanisme de rafraîchissement construit
  sur une supposition. Sans conséquence pratique : le jeton OAuth n'est JAMAIS utilisé pour appeler
  l'API Intervals.icu au jour le jour (la clé API personnelle de l'athlète couvre déjà tous ces
  appels, y compris depuis le webhook) — son seul rôle est d'établir la correspondance
  athlete_id↔uid à la connexion et de permettre la révocation à la déconnexion.
- **`intervalsOAuthAthletes/{athleteId}` (mapping, Admin SDK exclusivement)** — collection top-level
  HORS `/users/{userId}/...` (un index inverse, pas une donnée d'un utilisateur donné) : `{uid,
  connectedAt}`, écrite UNIQUEMENT par `/api/intervals-oauth/callback` (l'`athlete_id` vient de la
  réponse d'échange elle-même, vérifiée directement par Intervals.icu — jamais une valeur que le
  client pourrait falsifier) et lue UNIQUEMENT par `/api/intervals/webhook` pour retrouver le `uid` à
  partir du seul `athlete_id` que porte un événement. `firestore.rules` refuse explicitement tout
  accès client (`allow read, write: if false`) en plus du refus implicite déjà en vigueur pour toute
  collection non listée — un client qui pourrait y écrire pourrait détourner les webhooks d'un autre
  athlète vers son propre compte. `/api/intervals-oauth/disconnect` nettoie ce mapping à la
  déconnexion (best-effort ; un mapping orphelin resterait sans conséquence de sécurité, voir sa
  propre doc).
- **`IntervalsOAuthCard`** (`src/components/settings/intervals-oauth-card.tsx`, Réglages, juste après
  la carte Intervals.icu — clé API, toujours nécessaire) — même patron visuel/mécanique que
  `StravaCard`.
- **`/api/intervals/webhook`** — vérifie le `secret` embarqué dans chaque payload (doc Intervals.icu,
  `INTERVALS_WEBHOOK_SECRET`) avant tout traitement ; pour chaque événement `ACTIVITY_ANALYZED`
  (jamais `ACTIVITY_UPLOADED` — celui-ci arrive avant la consolidation des données, voir la doc),
  résout `athlete_id → uid` puis lit la clé API personnelle de l'athlète (`settings/intervals`, Admin
  SDK) pour appeler `IntervalsService` exactement comme le reste de l'app. Ne régénère jamais une
  analyse déjà présente (`rideAnalyses/{activityId}` existant → skip) — un webhook redélivré ou une
  activité déjà régénérée manuellement ne redéclenche jamais un appel IA en double. Chaque événement
  isolé dans son propre `try/catch` (un événement qui échoue n'empêche jamais les autres d'être
  traités) ; répond `200` dans tous les cas — un accusé de réception pour Intervals.icu, pas un
  verdict par événement.
- **⚠️ Portée volontairement réduite ("version légère", même discipline que le plan glissant 7
  jours) par rapport à l'analyse déclenchée manuellement depuis le Journal** (`use-ride-analysis.ts`) :
  - **Pas de flux watts/FC seconde par seconde** (`getActivityStreams`) — donc pas de zones de
    puissance/FC, pas de pacing, pas de durabilité, pas de découplage cardiaque (persistés `null`).
    Juste les champs déjà présents sur l'activité elle-même (puissance moyenne/normalisée, charge,
    RPE, feel...) + CTL/ATL/TSB (`getAthlete()`, un seul appel léger).
  - **Pas de gouverneur de charge interne ni de budget kJ** — leur calcul exige plusieurs semaines de
    wellness/activités/feedback déjà assemblées côté client (`use-governor.ts`/`use-kj-budget.ts`), une
    duplication de logique substantielle et invérifiable depuis ce sandbox (accès réseau à
    Intervals.icu bloqué) — jugée trop risquée pour un chemin qui écrit directement une donnée
    affichée à l'athlète sans supervision possible avant le premier essai réel.
  - **`buildCoachContext()`** (`coach-context.ts`) a donc dû être modifié pour rendre `kjBudget`/
    `governorStatus` OPTIONNELS (comportement inchangé pour tout appelant existant, qui fournit
    toujours les deux) — la section "CHARGE D'ENTRAÎNEMENT ACTUELLE" du contexte affiche une ligne
    honnête ("Non disponible pour cette analyse") plutôt que des zéros inventés quand l'appelant (ce
    webhook) ne les a pas en main. Reste : blessures/objectifs/style de vie/faits retenus (simples
    lectures Firestore via Admin SDK, aucune duplication de logique).
  - **Pas de comparaison à la séance prévue** (`plannedWorkout`/`intervalAdherence`, persistés `null`)
    — même raison de portée.
  - Une VRAIE analyse malgré tout, jamais un texte générique : `rideAnalysis` dégrade déjà proprement
    sur des données partielles (voir son prompt, section RPE bas notamment). L'athlète garde la main
    pour une analyse plus riche via "Régénérer" dans le Journal, qui passe toujours par le chemin
    client complet (zones/pacing/durabilité/découplage/comparaison au plan).
  - Cette réduction pourra être comblée plus tard, une fois le flow OAuth+webhook confirmé fonctionner
    réellement en prod (network-blocked depuis ce sandbox, comme documenté partout ailleurs dans ce
    fichier pour Intervals.icu) — crawl-walk-run plutôt qu'une réplication risquée et invérifiable du
    premier coup.
  - **⚠️ Forme exacte de `event.activity.id` non vérifiable** — la doc collée par l'utilisateur montre
    `"activity": {...}` sans détailler ses champs. Assumé `id` (comme partout ailleurs dans l'app,
    `IntervalsActivity.id`) ; si le champ réel diffère, l'événement est simplement ignoré (guard
    explicite), jamais une exception qui casserait le traitement des autres événements du batch.

Tests (`coach-context.test.ts`, 1 nouveau pour la dégradation `kjBudget`/`governorStatus` omis) —
883/883 au total, tsc/eslint/build clean. Pas de test dédié pour la route webhook elle-même (pas de
logique pure à isoler — une orchestration Admin SDK/IntervalsService/flow IA, invérifiable sans accès
réseau à Intervals.icu depuis ce sandbox) : à valider par l'utilisateur au premier webhook réel reçu
en prod, une fois l'application approuvée et configurée.

**B3. Analyse IA automatique d'une séance de musculation** — retour utilisateur : "une fois une seance
realisé... l'IA donne une analyse complete automatique de la seance, pas seulement de l'observation de
donnees mais en profondeur." Pendant musculation de `rideAnalysis` (même contrat de sortie coach,
même discipline "chiffres réels jamais inventés"), avec deux différences structurelles : pas de
streams seconde par seconde à réduire (les chiffres réels sont déjà exactement ceux saisis par
l'athlète — séries/répétitions/charge) ; "toutes les données disponibles Intervals.icu" s'applique ici
à la forme cycliste actuelle (CTL/ATL/TSB, via `buildCoachContext` + `useAthlete`), pour commenter
l'interférence/complémentarité entre CETTE séance de force et la charge vélo en cours — jamais pour
juger la séance de muscu elle-même.

- **`strengthSessionAnalysisFlow.ts`** (nouveau, `src/ai/flows/`) — nouveau `CoachFlowId`
  `strengthSessionAnalysis`, sans scope additionnel (`FLOW_EXTRA_SCOPES`, `buildSystemPrompt.ts`) : ni
  `session-arbitration` (il ne décide rien, il relit après coup) ni `ride-analysis` (ce scope couvre des
  règles spécifiquement cyclistes — durabilité, découplage Pw:HR, zones de puissance — dont aucune ne
  s'applique à une série de squats) — même statut que `recoveryInsight`. Référence
  `STRENGTH_TRAINING_GUIDANCE` (déjà utilisée par `planWeekSessions`/`trainingPlanGeneration`) pour
  juger la qualité des choix d'exercices/charges plutôt qu'une deuxième guidance qualitative inventée
  pour l'occasion. Snapshot `buildSystemPrompt.test.ts` régénéré (`vitest -u`), purement additif.
- **`useStrengthSessionAnalysis(logId)`** (`src/components/cycling/`, miroir de `useRideAnalysis`) —
  `generate(logId, log)` prend directement l'id ET les données de la séance en paramètre (plutôt que de
  les relire d'un `logId` fixé à l'instanciation du hook) : l'id est généré CÔTÉ CLIENT juste avant
  l'écriture Firestore (`doc(collection(...))`, même patron que `handleFinish`/`use-ride-analysis.ts`)
  et les données sont déjà en main à l'appelant — pas besoin d'un aller-retour Firestore pour les
  relire. `isPersonalRecord`/`previousBest` par exercice calculés via `exerciseHistory()` (déjà
  existante, `strength-log-types.ts`) — jamais un 1RM estimé, juste la comparaison à la dernière fois
  réellement loguée. Persisté dans `users/{uid}/strengthSessionAnalyses/{logId}` (nouvelle collection,
  même patron "un doc par séance, écrasé à la régénération" que `rideAnalyses` — `firestore.rules` +
  `TOP_LEVEL_COLLECTIONS`).
- **Déclenchement automatique, fire-and-forget** — `LiveStrengthSessionView.handleFinish()` et
  `LogStrengthSessionDialog.handleSubmit()` (les deux chemins d'écriture de `strengthSessionLogs`)
  appellent `void sessionAnalysis.generate(ref.id, data)` juste après le `setDoc` réussi, JAMAIS
  attendu et JAMAIS bloquant pour `onClose()`/la fermeture du dialogue — une promesse JS continue de
  s'exécuter indépendamment du démontage du composant qui l'a lancée, donc l'analyse tourne à son
  rythme même si l'athlète ferme la vue immédiatement après "Terminer la séance".
- **Notification push à la fin de l'analyse** — `generate()` appelle `POST /api/notifications/send`
  (nouvelle route, seul pont possible entre un déclenchement CLIENT et l'Admin SDK côté serveur
  nécessaire pour FCM) une fois le résultat persisté. **Cette route DOIT vérifier l'appelant**,
  contrairement aux proxies `/api/intervals/*`/`/api/strava/*` (identifiants fournis par l'appelant,
  jamais vérifiés — voir l'audit sécurité plus haut) : sans vérification, n'importe qui connaissant un
  uid pourrait pousser une notification arbitraire (titre/corps/URL de clic) dans l'appareil de
  N'IMPORTE QUEL utilisateur — un vecteur de spam/phishing bien plus direct que le risque déjà accepté
  pour les routes Intervals.icu. `adminAuth().verifyIdToken()` (nouvel export de `firebase-admin.ts`,
  troisième et dernier appelant prévu de ce module) vérifie le jeton Firebase Auth du client
  (`Authorization: Bearer <idToken>`, `user.getIdToken()` côté client) — l'uid destinataire est
  TOUJOURS celui du jeton vérifié, jamais un uid pris dans le corps de la requête : cette route ne peut
  donc structurellement jamais envoyer à quelqu'un d'autre que l'appelant lui-même.
- **`StrengthAnalysisDialog`/`StrengthAnalysisTrigger`** (`strength-analysis-dialog.tsx`, pendant
  musculation de `RideAnalysisDialog`/`RideAnalysisTrigger`) — icône ✨ à côté des boutons d'export sur
  chaque entrée muscu du Journal (`rides-journal-tab.tsx`). Sert surtout à CONSULTER l'analyse déjà
  générée automatiquement (`isLoadingStored` couvre l'attente pendant que la génération en tâche de
  fond tourne) ; bouton "Analyser"/"Régénérer" en secours pour une séance loguée avant ce chantier
  (jamais de déclenchement automatique pour elle) ou si l'athlète veut une nouvelle lecture. Pas
  d'encarts chiffrés type durabilité/découplage (aucun n'a de sens côté muscu) — juste le texte IA
  (résumé/points forts/à travailler/contexte de récupération/recommandation), même structure que
  `RideAnalysisDialog` en plus léger.

Tests (`buildSystemPrompt.test.ts`, 2 nouveaux : scope de `strengthSessionAnalysis` + snapshot ;
`data-export-types.test.ts` mis à jour pour `strengthSessionAnalyses`) — 873/873 au total, tsc/eslint/
build clean.

**A. Plan glissant sur 7 jours, version légère** — retour utilisateur : "si cela est modifié a tout
moment, on part sur 7 jours glissant de plan et disponibilité, a chaque changement on recalibre."
Décision (`AskUserQuestion`, "version légère") : le stockage hebdomadaire lundi-dimanche (`weeks[]`/
`sampleSessions`) reste la SEULE source de vérité — pas de deuxième structure "vue glissante". Ce
chantier ajoute juste un reséquencement MÉCANIQUE INSTANTANÉ (jamais un appel IA, même discipline que
`distributeWeekdayOffsets`/`assignSessionDatesByAvailability`) des séances PAS ENCORE réalisées dans
les 7 prochains jours calendaires glissants, dès que `weeklyAvailabilityMinutes` change.

- **`rollingWindowDates(todayIso)`** (`training-plan-types.ts`, pur/testé) — les 7 dates calendaires à
  partir d'aujourd'hui inclus. **`weekdayAvailabilityForDate(dateIso, weeklyAvailability)`** — minutes
  disponibles pour une date donnée, d'après le jour de la semaine qu'elle représente (`Date.getDay()`
  réindexé Lundi=0..Dimanche=6, même ordre que `buildPlanWeekSkeleton`).
- **`recalibrateRollingWindow(weeksInput, weeklyAvailability, todayIso)`** (pur/testé) — pour chaque
  semaine fournie, ne touche QUE les séances 'upcoming' (jamais 'done'/'missed'/'unscheduled' —
  l'auto-reprogrammation des séances manquées, `planAutoRescheduleMoves`, reste le seul geste pour
  celles-là) dont la date tombe dans la fenêtre glissante ET dans les bornes de LEUR PROPRE semaine
  (jamais déplacée dans une autre semaine, même contrainte que `clampDateToWeek`). Même heuristique de
  bin-packing "plus grosse séance d'abord, jour de plus grande capacité restante" que
  `assignSessionDatesByAvailability` — une seule variante de cet algorithme dans toute l'app. Une
  séance déjà 'done'/'missed' sur un jour de la fenêtre consomme sa capacité (durée réelle si connue)
  sans jamais bouger elle-même — pour ne pas faire déborder ce jour en y replaçant une autre séance
  par-dessus. En pratique, presque toujours seulement la semaine courante est concernée (les suivantes
  restent lazy, voir "vue calendrier v2" plus haut) — les autres semaines fournies sans recoupement
  avec la fenêtre ressortent simplement inchangées.
- **Cas "durée ne rentre plus"** — `RollingOversizedSession[]` (sortie annexe de
  `recalibrateRollingWindow`) signale une séance dont la durée dépasse encore la capacité du jour où
  elle a atterri, même après reséquencement au mieux. Jamais résolu automatiquement (pure mécanique de
  dates, aucun appel IA déclenché depuis cette fonction) : `use-training-plan.ts` se contente d'un
  toast informatif invitant l'athlète à régénérer la semaine (bouton existant, `planWeekSessions`) —
  pas un nouveau flow IA inventé pour ce cas, le mécanisme de régénération répond déjà exactement au
  besoin ("un appel IA n'est nécessaire que si la durée ne rentre plus", et il existe déjà).
- **Déclenchement** (`useTrainingPlan()`, nouvel effet) — `useTrainingPreferences()` threadé dans ce
  hook ; `prevAvailabilityRef` capture une signature (`JSON.stringify`) de
  `weeklyAvailabilityMinutes` pour ne déclencher que sur un VRAI changement de valeurs (jamais au
  premier rendu/à chaque snapshot Firestore, qui recrée un nouveau tableau à identité différente même
  à contenu inchangé — même piège déjà documenté pour les deux effets voisins,
  recalibration/auto-reprogrammation). Même garde `hasConfiguredAvailability` que
  `useGenerateWeekSessions` (au moins un jour non-nul) — rien à recalibrer sur une préférence jamais
  configurée. Écrit directement `weeks` (comme `moveSessionDate`/`adjustSessionForLocation`) et affiche
  un toast listant chaque déplacement (`titre (dd/MM → dd/MM)`, même format que
  `planAutoRescheduleMoves`) — jamais silencieux comme le sync Intervals.icu, même discipline
  "automatique mais documenté" déjà actée pour la recalibration hebdomadaire.

Tests (`training-plan-types.test.ts`, 9 nouveaux : `rollingWindowDates`, `weekdayAvailabilityForDate`
×3, `recalibrateRollingWindow` ×5 — rééquilibrage bin-packing, séance fixe qui consomme sa capacité +
cas oversized, semaine hors fenêtre inchangée, séance sans date ignorée, aucun déplacement quand le
meilleur jour est déjà le jour actuel) — 882/882 au total, tsc/eslint/build clean.

## Refonte inspirée de Frive/Join — chantier en 4 pièces, toutes livrées

Retour utilisateur, captures d'écran de Frive (vue semaine avec bascule intérieur/extérieur) et
Join (marketing "adapts to your availability" + écran de progression) à l'appui : "j'aimerais qu'on
s'inspire un peu de Frive.io et Join.cc pour remodeler l'app... cachons peut-être en sous-menu les
éléments non utiles au cœur de l'application. Définir la disponibilité sur la semaine me paraît
intéressant, la planification/vue du plan de la semaine... avec la possibilité de modifier on the
fly la séance si on veut la réaliser en intérieur ou en extérieur (le contenu s'adapte réellement),
les éléments visuels de réalisation/complétion du plan comme sur Join sont intéressants, ainsi que
le petit bouton plan qui permet de voir le plan à long terme." Décidé par `AskUserQuestion` (deux
questions) avant tout code : construire les 4 pièces dans la foulée (PRs distinctes) ; sur la nav,
retirer Garage/Nutrition/Maison de la nav principale (au-delà de ce qui était déjà minimal — voir
plus bas).

**1. Nav réduite à Cyclisme/Coach** (`sidebar.tsx`) — `navItems` passe de 5 à 2 entrées. Renverse
consciemment une décision documentée plus haut dans ce fichier ("Garage... doit vivre
indépendamment du coaching/data, pas comme un sous-onglet noyé dedans", "Extract Garage into its
own top-level nav page") — mais c'est un choix explicite de l'utilisateur cette fois, inspiré de la
nav très sobre des apps mono-usage cyclisme (Frive/Join n'ont ni Nutrition ni Maison à afficher).
Garage/Nutrition/Maison rejoignent la carte "Autres modules" de `/settings` (même patron que Vie &
Santé/Finances déjà là) — pages entièrement fonctionnelles, juste déplacées hors de la nav
principale. Le badge overdue tâches/plantes de Maison (`useOverdueCounts`, auparavant sur l'item de
nav) se déplace avec elle sur sa nouvelle carte plutôt que de disparaître silencieusement. Bottom
nav mobile réduite à Cyclisme/Coach/Réglages (+ le bouton flottant Stella séparé, inchangé).

**2. Disponibilité hebdomadaire par jour** (`training-plan-tab.tsx`, `training-plan-types.ts`,
`use-generate-week-sessions.ts`, `use-training-preferences.ts`) — retour utilisateur : "définir la
disponibilité sur la semaine me paraît intéressant", façon Join (captures d'écran : un curseur par
jour de la semaine). Le champ unique "Volume hebdo disponible" (`weeklyMinutes`) du formulaire de
création de plan est remplacé par 7 `Slider` (`ui/slider.tsx` — jusqu'ici présent dans le design
system mais jamais réellement utilisé nulle part dans l'app), Lundi→Dimanche, 0-240 min par pas de
15 — `weeklyMinutes` (le total envoyé à `trainingPlanGeneration`, qui ne raisonne toujours qu'en
volume hebdo agrégé, jamais par jour) est désormais dérivé par simple somme plutôt que saisi
directement.

- **`WeekdayAvailabilityMinutes`** (`training-plan-types.ts`) — tuple `[number,...]` de 7 minutes,
  même ordre que `buildPlanWeekSkeleton` (aligné sur lundi). Persisté dans
  `settings/trainingPreferences` (`weeklyAvailabilityMinutes?: number[]`, même doc singleton que
  `includeStrengthTraining`/`strengthWeeklyMinutes` — écriture immédiate au glissement d'un
  curseur, même patron que ces deux champs existants) plutôt qu'une nouvelle collection.
- **`assignSessionDatesByAvailability()`** (`training-plan-types.ts`, pur/testé) — variante de
  `assignSessionDates()` qui tient compte de cette disponibilité réelle. Heuristique de bin-packing
  "plus grosse séance d'abord" : les séances sont triées par durée décroissante, chacune placée sur
  le jour qui a encore le plus de capacité RESTANTE (départage par index de jour — lundi d'abord —
  pour un résultat déterministe), qui peut devenir négative (jamais un placement refusé — cette app
  ne bloque jamais une séance, elle équilibre juste au mieux). Sans disponibilité configurée (tous
  les jours à 0 — curseurs jamais touchés), l'algorithme converge naturellement vers un simple
  round-robin Lundi→Dimanche, sans cas particulier à coder pour ça.
- **`useGenerateWeekSessions()`** (le point d'appel unique déjà partagé par l'onglet Plan et
  "Aujourd'hui", voir plus haut "Cyclisme : aperçu de la séance prévue") lit `useTrainingPreferences()`
  directement — point naturel puisque c'est déjà le seul point d'appel de l'assignation de date —
  et choisit `assignSessionDatesByAvailability` UNIQUEMENT quand l'athlète a configuré au moins un
  jour non-nul, sinon retombe sur `assignSessionDates` (comportement identique à avant ce chantier)
  — pas de changement de comportement pour qui n'a jamais touché les curseurs.

**3. Bascule intérieur/extérieur avec régénération réelle** (`plan-session-detail.tsx`,
`plan-week-calendar.tsx`, `use-training-plan.ts`, nouveau flow `adjust-session-location-flow.ts`) —
retour utilisateur, inspiré de Frive.io : "la possibilité de modifier on the fly la séance si on
veut la réaliser en intérieur ou en extérieur (le contenu s'adapte réellement)". Étend à N'IMPORTE
QUELLE séance vélo de la vue Plan (pas seulement "Aujourd'hui", où `indoorRequested` faisait déjà
ça, voir `daily-workout-recommendation-flow.ts`) — un appel IA réel régénère `sportType` +
`structuredWorkout`, jamais un simple changement de badge sans effet sur le contenu.

- **Nouveau flow, pas une réutilisation de `dailyWorkoutRecommendation`** — ce dernier raisonne sur
  "aujourd'hui" (récupération de la nuit, séances récentes, météo réelle), inadapté à une séance du
  Plan datée n'importe quel autre jour de la semaine. `adjustSessionLocation()`
  (`adjust-session-location-flow.ts`) est volontairement minimal : durée/intensité cible ne
  changent JAMAIS (un changement de lieu n'est pas une nouvelle décision d'entraînement), seuls
  `sportType`/`structuredWorkout` (+ une courte `adaptationNote`) sont réajustés. Réutilise la MÊME
  guidance qualitative déjà en place pour "Aujourd'hui" (`HOME_TRAINER_ADAPTATION_GUIDANCE`,
  `home-trainer-adaptation.ts` — refroidissement réduit, pas de récup "gratuite" en descente...)
  plutôt qu'une deuxième logique d'adaptation home trainer.
- **Nouveau `CoachFlowId` : `sessionLocationAdjustment`** — ce flow prend une vraie décision
  d'entraînement (le contenu concret d'une séance), donc passe par `invokeCoachJson`/
  `withCoachOutputContract` comme les 6 flows coach déjà en périmètre (voir Q2,
  `docs/OPEN_QUESTIONS.md`) plutôt que `generateJson` en direct (le traitement réservé à
  `cyclingOutfitRecommendation`/`identifyPlant`, hors sujet cyclisme/entraînement) — même famille de
  scope que `dailyWorkoutRecommendation` (`session-arbitration`, `buildSystemPrompt.ts`). Nouveau
  snapshot committé (`buildSystemPrompt.test.ts`) pour ce flow, purement additif.
- **`adjustSessionForLocation()`** (`use-training-plan.ts`, même patron que `moveSessionDate` juste
  au-dessus) — appelle le flow puis écrit `sportType`/`structuredWorkout` dans
  `week.sampleSessions[sessionIndex]` (`updateDoc` sur le plan actif), toast de confirmation citant
  `adaptationNote`. `adjustingLocationKey` (clé `weekNumber-sessionIndex`, même convention que
  `sendingSessionKey`) désactive uniquement le bouton de LA séance en cours d'ajustement.
- **UI** — pill-switcher Extérieur/Home trainer (`plan-session-detail.tsx`, même langage que les
  boutons de plage des pages détail métrique) sous le `WorkoutProfileChart` de chaque séance —
  cycling uniquement, et seulement si un script structuré existe déjà (rien à adapter sinon, même
  garde que le graphique juste au-dessus). Threadé `PlanSessionDetail` → `PlanWeekCalendar` →
  `training-plan-tab.tsx`, aucun autre appelant de ces deux composants dans l'app.

**4. Anneau de progression du plan** (`training-plan-types.ts`, `training-plan-tab.tsx`) — retour
utilisateur, capture d'écran de l'écran de progression Join à l'appui : "les éléments visuels de
réalisation/complétion du plan comme sur Join sont intéressants."

- **`computePlanProgress()`** (`training-plan-types.ts`, pur/testé) renvoie DEUX nombres honnêtes,
  jamais un score composite inventé (même discipline que le refus du "JOIN Level", voir "Audit Join
  Cycling" plus bas) : `daysRemaining` (arithmétique de dates jusqu'à `plan.eventDate`, toujours
  disponible, négatif — jamais masqué — si l'objectif est déjà passé) et
  `weekCompletionPercent` (% de séances RÉALISÉES parmi celles de la SEMAINE COURANTE
  uniquement, via `getSessionCompletion()` déjà en place). **Jamais un taux calculé sur tout le
  plan** : seule la semaine courante a en pratique des `sampleSessions` générées (les autres
  restent lazy, voir "vue calendrier v2" — décision utilisateur explicite contre la génération
  anticipée de tout le plan) ; un taux global compterait donc silencieusement les semaines jamais
  générées comme "0% fait", ce qui mentirait sur leur progression plutôt que de simplement ne rien
  en savoir. `weekCompletionPercent` est `null` (jamais un 0% trompeur) tant que la semaine
  courante n'a pas encore de `sampleSessions`.
- **UI** — `RingGauge` (déjà utilisé pour les anneaux Forme/Récupération/Sommeil de Cyclisme,
  `performance-bento.tsx`) réutilisé tel quel dans l'en-tête de la carte de résumé du plan
  (`training-plan-tab.tsx`) : "—" au centre si `weekCompletionPercent` est `null`, sinon "N%".
  `trackColor="hsl(var(--border))"` plutôt que le défaut blanc translucide du composant (pensé pour
  un panneau sombre) — ici sur un `.lc-card` clair. Une ligne de texte juste en dessous du titre
  ajoute "N jours avant l'objectif" (ou "Objectif dépassé de N jours") + "D/T séances cette semaine"
  quand disponible.

Tests — pièce 2 : `training-plan-types.test.ts`, 5 nouveaux pour `assignSessionDatesByAvailability`
(jour de plus grande capacité, plus grosse séance d'abord, round-robin sans disponibilité
configurée, jamais de placement refusé même saturé, tableau vide). Pièce 3 : `buildSystemPrompt.
test.ts`, 1 nouveau test de scope + 1 nouveau snapshot committé pour `sessionLocationAdjustment`.
Pièce 4 : `training-plan-types.test.ts`, 6 nouveaux pour `computePlanProgress` (jours restants,
objectif déjà passé, `null` sans sampleSessions, pourcentage exact, arrondi, ne compte que la
semaine courante) — 871/871 au total, tsc/eslint/build clean.

## Refonte UX — disponibilité permanente, prochains entraînements glissants, prévu vs réalisé

Retour utilisateur, après la livraison complète du chantier "repenser planification/séances/
feedback" (C/A/B1/B2/B3, voir plus haut) : "Je pense qu'il nous faut retravailler le UX/UI repenser
mieux l'interface pour intégrer les nouveaux changements, se rapprocher comme demander sur certains
points soit de frive ou de join." Demande volontairement large, sans écran précis nommé — même
patron que tous les chantiers Frive/Join précédents de ce fichier : audit d'abord (relecture de
`COACH_UX_AUDIT.md`/`AUDIT.md` + inspection du code réel de `/settings`, `coach/page.tsx`,
`training-plan-tab.tsx`), présentation de constats concrets, puis `AskUserQuestion` pour trancher la
priorité avant tout code. Constat de l'audit : plusieurs recommandations déjà écrites dans
`COACH_UX_AUDIT.md` étaient déjà construites (migration `.lc-card`, bandeau "à traiter", démotion
Mémoire/Bibliothèque, anneau de progression) ou déjà tranchées deux fois dans un sens (fusion
Aujourd'hui/Plan tentée puis défaite) — pas la peine d'y revenir. `AUDIT.md` est resté hors scope,
entièrement obsolète (Botanica, page `/pricing`, thème sombre par défaut — plus rien de ça n'existe).

Réponse de l'utilisateur à l'`AskUserQuestion` de scoping : trois points précis, hors de la liste
proposée — "La sélection du temps disponible de la semaine, la vue des prochains entraînements (à
caller sur frive), la vue entraînement effectué vs plan." Chaque point reconfirmé par sa propre
`AskUserQuestion` avant de coder (option recommandée retenue à chaque fois) :

**1. Disponibilité hebdomadaire — carte permanente** (`weekly-availability-card.tsx`, nouveau
composant extrait de `training-plan-tab.tsx`) — diagnostic : les 7 curseurs Lundi→Dimanche
(`assignSessionDatesByAvailability`, voir "Refonte inspirée de Frive/Join" plus haut) vivaient
UNIQUEMENT dans le formulaire "Créer un plan"/"Nouveau plan", alors que bouger un curseur écrit déjà
en direct dans `settings/trainingPreferences` (`handleAvailabilityChange`) et déclenche déjà le
reséquencement glissant (chantier A) — SANS jamais avoir besoin de cliquer "Générer le plan". Cacher
un réglage à effet immédiat derrière un bouton qui sonne comme "créer un nouveau plan" était le vrai
problème, pas la mécanique elle-même (déjà correcte). Extraite en carte `.lc-card` permanente,
rendue en tête de l'onglet Plan (avant même la branche "aucun plan actif", pour rester utilisable dès
la première visite) — le formulaire "Nouveau plan" ne garde qu'une ligne de rappel du total déjà
réglé ci-dessus, plus de doublon de curseurs.

**2. "Prochains entraînements" — bande glissante Aujourd'hui + 6 jours** (`plan-rolling-calendar.tsx`,
`sessionsForRollingWindow()` dans `training-plan-types.ts`, pur/testé) — diagnostic : la bande de 7
jours du calendrier du plan (`PlanWeekCalendar`) restait figée sur la semaine calendaire
Lundi-Dimanche SÉLECTIONNÉE dans `PlanOverviewGrid` ; le mécanisme de fenêtre glissante 7 jours
existait déjà côté DONNÉES pour le reséquencement (`rollingWindowDates`, chantier A) mais rien côté
VUE n'ancrait l'affichage sur aujourd'hui de la même façon. Décision consciente de ne PAS remplacer
`PlanWeekCalendar`/`PlanOverviewGrid` (qui restent l'écran de gestion pour parcourir/éditer n'importe
quelle semaine du plan — sélectionner une semaine future et y voir SES propres jours Lundi-Dimanche a
du sens pour ça) mais d'AJOUTER un nouveau composant séparé, toujours visible en tête de l'onglet,
qui répond au coup d'œil quotidien "qu'est-ce qui m'attend" — jamais lié à une sélection.
`sessionsForRollingWindow(weeks, todayIso)` associe chacune des 7 dates glissantes à la semaine du
plan qui la contient (`date >= week.startDate && date <= week.endDate`) et à ses séances datées ce
jour-là — une fenêtre qui déborde d'une semaine calendaire (ex. aujourd'hui = mercredi d'une semaine
qui finit dimanche) retombe simplement sur la semaine suivante ; si celle-ci n'a pas encore de
`sampleSessions` (génération paresseuse, voir "vue calendrier v2"), le jour affiche "Plan pas encore
composé" plutôt qu'une exception ou un jour inventé. Étiquettes "Aujourd'hui"/"Demain" pour les deux
premiers jours (convention Frive/Join), jour de semaine classique ensuite. Réutilise telles quelles
les briques déjà en place (`sessionZone`, `WorkoutProfileChart`, `PlanSessionDetail` dans une feuille
de détail au tap) — même geste, juste ancré différemment.

**3. "Entraînement effectué vs plan" — graphique compact plusieurs semaines**
(`plan-adherence-chart.tsx`, `computeWeeklyAdherence()` dans `training-plan-types.ts`, pur/testé) —
`COACH_UX_AUDIT.md` §4.C, une recommandation jamais construite jusqu'ici : "Pas de vue 'semaine :
prévu vs réalisé' en un graphique. Le Calendrier TrainerRoad épingle prévu/réalisé sur le même
graphique. LifeCycle a l'équivalent en DEUX affichages séparés (badges par séance + courbe PMC) —
jamais une vue compacte au même endroit." `computeWeeklyAdherence()` ne couvre QUE les semaines déjà
commencées (`startDate <= today`) qui ont des `sampleSessions` générées — une semaine jamais composée
n'a rien à comparer, jamais un 0% inventé pour elle (même discipline que `computePlanProgress`),
bornée aux 6 semaines les plus récentes pour rester un coup d'œil. Minutes réalisées : durée réelle de
l'activité rapprochée quand connue (cycling), sinon la durée planifiée de la séance elle-même
(strength, qui ne porte pas de durée réelle comparable — voir `SessionCompletion.actualDurationMinutes`).
Rendu en barres empilées à la main (CSS, pas Recharts) — même convention que `WorkoutProfileChart`/
`RingGauge` pour un widget compact : fond = minutes prévues, avant-plan = minutes réalisées (jamais
un dépassement visuel au-delà de 100% de la barre de fond, le chiffre exact reste dans le texte). La
carte elle-même (dans l'onglet Plan, entre la grille du plan et le journal des recalibrations)
n'apparaît que s'il existe au moins une semaine passée avec des `sampleSessions` à comparer — jamais
un graphique vide affiché par défaut sur un plan tout juste créé.

Tests (`training-plan-types.test.ts`, 9 nouveaux : `sessionsForRollingWindow` ×4 — chevauchement de
deux semaines calendaires, jour vide sans exception, date hors des bornes du plan, semaine pas encore
générée ; `computeWeeklyAdherence` ×5 — semaine sans sampleSessions exclue, semaine future exclue même
si elle en portait, somme prévu/réalisé correcte, durée réelle préférée à la durée planifiée pour une
séance faite, tri + plafond `maxWeeks`) — 892/892 au total, tsc/eslint/build clean.

## Refonte UX v2 — disponibilité en dialog validé par l'IA, liste Frive, Plan derrière un bouton

Retour utilisateur, captures d'écran Join/Frive à l'appui, après la refonte UX ci-dessus : "nous
avons le slider avec la dispo, peut être devrons nous avoir un bouton modifier pour changer et
ensuite rebloque l'agenda des 7 prochains jours, lorsque c'est validé l'IA recalibre les
entraînements sur la base du plan de départ. On pourrait améliorer la vue encore une fois, avoir le
Plan derrière un bouton plan comme sur join, et chaque séance de la semaine en liste comme frive avec
le detail et le toggle pour indoor/outdoor." Deux `AskUserQuestion` avant de coder : (1) que doit
faire "Valider" après un changement de disponibilité — réponse retenue : **une vraie régénération
IA** (pas seulement le reséquencement mécanique déjà en place) ; (2) où doit vivre le plan détaillé
par semaine — réponse : **derrière un bouton "Plan"**, la page principale ne gardant que la
progression et les séances de la semaine.

**1. Disponibilité — dialog avec validation explicite** (`plan-availability-dialog.tsx`, remplace
`weekly-availability-card.tsx` supprimé) — la carte permanente de la refonte précédente écrivait déjà
chaque glissement de curseur en direct dans Firestore ; ce correctif change le GESTE (bouton
"Disponibilité" → dialog → "Valider" explicite) ET l'EFFET de la validation. État `staged` local au
dialog (jamais écrit tant que "Valider" n'est pas cliqué, resynchronisé depuis `committedAvailability`
à chaque ouverture) — annuler ne laisse aucune trace. **"Valider" appelle `generateWeekSessions(week)`**
(le même appel que le bouton "Régénérer" déjà en place) juste après avoir persisté la préférence :
le CONTENU des séances de la semaine courante se recompose réellement pour coller au nouveau volume/
répartition, pas seulement leurs dates. Le reséquencement mécanique glissant (chantier A,
`recalibrateRollingWindow`) continue de tourner en plus, automatiquement, dès que la préférence
change en Firestore — sans rapport avec cet appel explicite, mais rendu largement redondant une fois
que `assignSessionDatesByAvailability` (appelée à l'intérieur de la régénération) a déjà replacé les
séances sur les meilleurs jours avec la nouvelle disponibilité.

**2. "Séances de la semaine" — liste verticale façon Frive** (`plan-week-session-list.tsx`, remplace
`plan-rolling-calendar.tsx` supprimé, et avec lui `sessionsForRollingWindow()`/`RollingDaySessions`
dans `training-plan-types.ts`, devenus du code mort) — retour utilisateur : "chaque séance de la
semaine en liste comme frive avec le detail et le toggle pour indoor/outdoor." Diagnostic : Frive ne
montre pas un coup d'œil compact ancré sur aujourd'hui (ce que faisait la bande glissante du chantier
précédent) mais la liste COMPLÈTE des séances de la semaine COURANTE (Lundi-Dimanche), chacune avec
son détail. Plutôt que reconstruire une carte de séance depuis zéro, `PlanWeekSessionList` réutilise
`PlanSessionDetail` tel quel pour chaque ligne (déjà : statut réalisée/manquée, alimentation,
exercices muscu, toggle intérieur/extérieur, sélecteur de date, bouton d'envoi) — triées par date
(`assignSessionDatesByAvailability` ne garantit pas l'ordre chronologique du tableau, bin-packing par
durée décroissante).

**3. Plan complet derrière un bouton "Plan"** (`Sheet`, `training-plan-tab.tsx`) — retour utilisateur :
"avoir le Plan derrière un bouton plan comme sur join... on laisserait alors sur la page coach la vue
de progression dans le plan et les séances de la semaine. Donc un bouton modifier disponibilité et un
pour plan." La carte principale de l'onglet Plan (façon Join, "Adjust availability"/"Your Plan") ne
garde que : l'anneau de progression + nom/dates du plan, "Pourquoi ce plan ?"/le badge de vigilance
(restent visibles ici — un point de vigilance bloquant reste un signal de sécurité, jamais caché
derrière un tap de plus), et les deux boutons "Disponibilité"/"Plan". Tout le reste — actions de
gestion (Recalibrer maintenant/Nouveau plan/Archiver), `PlanOverviewGrid`+`PlanWeekCalendar` (grille du
plan entier + vue détaillée d'une semaine sélectionnée), `PlanAdherenceChart` (prévu vs réalisé) et le
Journal des recalibrations — vit désormais dans un `Sheet` ouvert par le bouton "Plan", l'écran de
gestion occasionnel plutôt que le coup d'œil quotidien.

Tests (888/888 après retrait des 4 tests `sessionsForRollingWindow` devenus obsolètes — aucune
nouvelle logique pure introduite par ce correctif, uniquement de la restructuration JSX/état local et
un appel supplémentaire à `generateWeekSessions` déjà testé/en place), tsc/eslint/build clean.

## Page `/privacy` — soumission de l'application OAuth Intervals.icu

Retour utilisateur : soumission du formulaire `intervals.icu/oauth/apply` (voir CLAUDE.md, chantier
B2 — l'application OAuth Intervals.icu, jusqu'ici "Pending", nécessaire pour recevoir les webhooks
`ACTIVITY_ANALYZED`) exigeait un lien "Privacy Policy" — champ obligatoire, absent de l'app jusqu'ici
(aucune page `/privacy`).

**`src/app/privacy/page.tsx`** — nouvelle page publique (pas de `AuthGuard`, même statut que `/`/
`/login`/`/register`), Server Component pur (pas de `"use client"` : contenu statique, `export const
metadata` pour le `<title>`). Rédigée en anglais — délibérément, contrairement au reste de l'UI de
l'app (français) : c'est un document de conformité soumis à un examinateur externe (Intervals.icu)
au sein d'un formulaire lui-même entièrement en anglais, pas une page consultée au quotidien par
l'athlète. Contenu fidèle à l'architecture réelle déjà documentée dans ce fichier (audit sécurité,
export/suppression de compte, intégrations Strava/Intervals.icu/Anthropic/Firebase) plutôt qu'une
politique générique copiée-collée — huit sections : données collectées, usage, services tiers,
stockage/sécurité, droits de l'utilisateur (export/suppression déjà réels), mineurs, mises à jour de
la politique, contact.

**Champ contact** — laissé en placeholder (`[contact email to fill in]`) le temps que l'utilisateur
tranche : publier une adresse email personnelle sur une page publique est une décision qui revient à
l'utilisateur, pas une valeur à deviner ou à insérer sans lui demander. Résolu ensuite : l'utilisateur
a fourni `info@pelotonadvisor.com` (une adresse dédiée, pas son adresse personnelle) — remplace le
placeholder par un simple lien `mailto:`.

**Champs du formulaire OAuth Intervals.icu, valeurs recommandées** (discussion avec l'utilisateur,
pas encore committées nulle part car externes à ce repo) : Redirect URL =
`https://studio--studio-3385001327-4400b.us-central1.hosted.app/api/intervals-oauth/callback` ;
Webhook URL = `.../api/intervals/webhook` ; un seul type de webhook coché — `ACTIVITY_ANALYZED`
(scope `ACTIVITY`), jamais `ACTIVITY_UPLOADED` (le webhook route ne traite que le premier, voir
chantier B2) — cohérent avec le principe déjà en place "jamais plus de scope que nécessaire" (`ACTIVITY:READ`
seul pour l'OAuth lui-même). Webhook Authorization Header = un secret fort généré côté utilisateur, à
recopier tel quel comme secret Secret Manager `intervals-webhook-secret` une fois l'app approuvée.
**Point à vérifier au premier webhook réel reçu** : `/api/intervals/webhook/route.ts` lit
actuellement ce secret dans le corps JSON du payload (`payload.secret`), pas dans un en-tête HTTP —
si Intervals.icu l'envoie réellement comme en-tête `Authorization` plutôt que dans le body, la route
devra être ajustée pour le lire depuis `request.headers` à la place (non vérifiable depuis ce sandbox,
accès réseau à intervals.icu bloqué, même limite documentée partout ailleurs dans ce fichier).

## Plan : séance du jour + 7 prochains jours (remplace la liste Lundi-Dimanche), séances passées en pull

Retour utilisateur, juste après "Plan v2" ci-dessus : "j'aimerais que l'on voit la séance du jour et
des 7 prochains jours sur cette vue, les séances passées devraient être accessibles en pull vers le
bas qui ferait apparaître les séances passées, donc on ne verrait pas séance de la semaine mais
séances des 7 prochains jours." Renverse consciemment le choix "vue calendrier v1" (voir plus haut,
"⚠️ `sessionsForRollingWindow`/`RollingDaySessions`... retirés — retour utilisateur après captures
Frive/Join à l'appui : la liste attendue est celle de la semaine COURANTE") — pas un oubli de ce
chantier-là, l'utilisateur est simplement revenu sur ce choix après usage réel de la liste
Lundi-Dimanche. `AskUserQuestion` posée avant de coder sur le seul point réellement ambigu du
message ("en pull vers le bas") : geste tactile réel vs bouton qui déplie — l'utilisateur a choisi le
bouton (option recommandée), cohérent avec la décision déjà actée ailleurs dans ce fichier pour le
déplacement de séance ("tap-friendly plutôt qu'un vrai glisser-déposer tactile... plus fiable sur
mobile, aucune nouvelle dépendance").

**`sessionsForNext7Days()`/`groupRollingDaysByWeek()`/`pastPlanSessions()`** (`training-plan-
types.ts`, purs/testés) — remplacent l'ancien `PlanWeekSessionList` (semaine calendaire Lundi-
Dimanche, `plan-week-session-list.tsx`, supprimé) par `PlanNextSessionsList`
(`plan-next-sessions-list.tsx`) :
- `sessionsForNext7Days(weeks, today)` associe chacune des 7 dates glissantes (`rollingWindowDates`,
  déjà en place depuis le chantier A — reséquencement mécanique) à la semaine du plan qui la couvre et
  à ses séances datées ce jour-là. Peut chevaucher DEUX semaines du plan (ex. aujourd'hui = jeudi →
  la fenêtre déborde sur la semaine suivante) — la semaine suivante restant lazy (voir "vue
  calendrier v2", décision utilisateur explicite contre la génération anticipée de tout le plan),
  chaque jour porte un flag `weekNotGenerated` distinct de "aucune séance ce jour-là" : on ne sait
  simplement pas encore ce que contient cette semaine, jamais confondu avec un vrai jour de repos.
  `week: null` (jamais un flag inventé) pour un jour hors des bornes du plan entier (avant son début
  ou après sa fin).
- `groupRollingDaysByWeek()` consolide les jours consécutifs de même semaine/statut en un seul
  segment — pour qu'un seul bouton "Proposer les séances" apparaisse pour toute une semaine suivante
  pas encore composée (jusqu'à 6 des 7 jours de la fenêtre), plutôt qu'un bouton répété par jour.
- `pastPlanSessions()` — toutes les séances déjà datées avant aujourd'hui dont la semaine a des
  `sampleSessions` générées, triées la plus récente en premier. Révélées par un bouton "Voir les
  séances passées (N)" (`Collapsible`, fermé par défaut) au-dessus de la liste des 7 prochains
  jours — même mécanique que "Sorties depuis le montage" (Chaînes, Garage).

**`PlanNextSessionsList`** — réutilise `PlanSessionDetail` tel quel pour chaque séance (statut,
alimentation, exercices muscu, toggle intérieur/extérieur, sélecteur de date, bouton d'envoi), comme
l'ancienne liste. Chaque jour affiche un libellé "Aujourd'hui"/"Demain" (les deux premiers jours,
convention Frive/Join déjà actée pour l'ancienne bande glissante avant sa suppression) puis le jour de
semaine classique ; un jour sans séance affiche "Aucune séance prévue" plutôt qu'une case vide sans
explication. Callbacks (`onSend`/`onMoveDate`/`getCompletion`/`onAdjustLocation`) généralisés pour
prendre la semaine EN PARAMÈTRE (`(week, session, index, ...) => ...`) plutôt qu'une semaine fixée par
le composant parent — nécessaire puisque la fenêtre glissante peut mélanger des séances de deux
semaines différentes, contrairement à l'ancienne liste qui n'en connaissait qu'une seule.

**`training-plan-tab.tsx`** — la section "Séances de la semaine" (bornée à `currentPlanWeek`) est
remplacée par `<PlanNextSessionsList weeks={activePlan.weeks} .../>`, qui reçoit maintenant TOUTES les
semaines du plan (elle calcule elle-même sa propre fenêtre de 7 jours en interne) plutôt qu'une seule
semaine déjà résolue par l'appelant — plus besoin non plus du message de repli "Aucune semaine du plan
ne couvre aujourd'hui" : `sessionsForNext7Days` dégrade déjà proprement jour par jour (`week: null`)
si aucune semaine ne couvre une date donnée.

Tests (`training-plan-types.test.ts`, 12 nouveaux : `sessionsForNext7Days` ×5 — jours tagués par
semaine, séances correctement attachées jour par jour, `weekNotGenerated` posé seulement pour la
semaine non composée, `week: null` hors des bornes du plan ; `groupRollingDaysByWeek` ×4 — fusion
d'une même semaine générée, séparation sur changement de semaine, séparation sur changement de
statut, jours hors plan groupés à part ; `pastPlanSessions` ×3 — filtre strictement avant aujourd'hui,
exclut une semaine sans `sampleSessions`, tri du plus récent au plus ancien) — 901/901 au total,
tsc/eslint/build clean.

## Fix réel : `planWeekSessions` échouait sur "Expected number, received null" (`restSeconds`)

Retour utilisateur, capture d'écran d'un toast d'échec de génération à l'appui : "L'IA n'a pas pu
générer les séances de la semaine / La réponse de l'IA n'a pas le format attendu : Expected number,
received null." Diagnostic mené sans accès aux logs serveur (pas de reproduction possible dans ce
sandbox, pas de `ANTHROPIC_API_KEY`) — par lecture croisée du schéma de sortie du flow contre le
reste du pipeline qui le consomme, en confirmant d'abord avec l'utilisateur que la musculation était
activée sur son plan (`AskUserQuestion`), pour cibler `StrengthExerciseSchema` plutôt que
`PlanWeekSessionSchema`/`fueling`.

**Root cause** — `restSeconds: z.number()` (`plan-week-sessions-flow.ts`, `StrengthExerciseSchema`)
était requis et non-nullable, alors que TOUT le reste du pipeline anticipait déjà qu'il puisse être
absent/null : `strengthSessionValidator.ts` (`StrengthExerciseForValidation.restSeconds?: number |
null`, avec un commentaire explicite — "non renseigné par le coach IA — le contrôle matrice traite
ce champ comme non vérifiable plutôt que comme une violation") ; `live-strength-session-view.tsx`
(`ex.restSeconds ?? DEFAULT_REST_SECONDS` à la construction du suivi en direct, avec son propre
commentaire "Repos par défaut si l'exercice n'en porte pas") ; l'affichage du script muscu
(`daily-workout-tab.tsx`/`plan-session-detail.tsx`, `ex.restSeconds ? ... : ''`). Le schéma de
sortie IA était le SEUL maillon de la chaîne à ne pas tolérer cette absence — dès que le modèle
répond honnêtement par `null` pour un exercice où un repos net ne s'applique pas clairement (ex. un
enchaînement en circuit qui partage son repos avec l'exercice suivant), la validation Zod de toute
la réponse échouait, jetant la génération entière de la semaine plutôt que ce seul champ. Pas un bug
de génération côté modèle — un désaccord entre le schéma de sortie et le reste du code, qui
anticipait déjà ce cas sans que le schéma ne l'autorise jamais.

**Correctif** — `restSeconds: z.number().nullable()`, description mise à jour pour dire explicitement
quand `null` est acceptable (repos non applicable) et rappeler que ça reste l'exception, jamais un
repli par défaut. Exemple JSON du prompt aligné (`"restSeconds": nombre ou null`, même convention
que `pct1RMMin`/`pct1RMMax`/`carbGramsPerHourMin` déjà nullables dans ce même schéma).
`StrengthExercise.restSeconds` (`daily-workout-types.ts`, le type partagé `WorkoutLike` du chemin
d'envoi vers Intervals.icu, commun à `dailyWorkoutRecommendation`/`planWeekSessions`) élargi en
conséquence (`number | null` plutôt que `number`) — seul point de friction TypeScript en aval, tous
les autres consommateurs (`?? DEFAULT_REST_SECONDS`, `? ... : ''`, `!= null` côté validateur)
géraient déjà `null` correctement.

**Portée** — `repsMin`/`repsMax` (mêmes exercices) restés `z.number()` requis, volontairement : la
fixture de test déjà en place (`plan-week-sessions-output.test.ts`) montre le modèle produire des
valeurs numériques même pour un exercice tenu (planche : `reps: "30-45s"`, `repsMin: 30, repsMax:
45` — les secondes tenues, jamais `null`), et `StrengthExerciseForValidation` les type comme requis
côté validateur — aucun signal, contrairement à `restSeconds`, que ce champ ait jamais été anticipé
comme absent. Seul `restSeconds` portait cette incohérence documentée entre schéma et consommateurs.

Tests (`plan-week-sessions-output.test.ts`, 1 nouveau — un exercice à `restSeconds: null` qui
satisfait bien le vrai type `PlanWeekSessionsOutput` (`satisfies`, aurait échoué à la compilation
avant ce correctif) et valide sans faire échouer le contrôle matrice S05) — 902/902 au total,
tsc/eslint/build clean.

## Fix réel : `sessionLocationAdjustment` échouait sur "Expected ... Required" (aucun template JSON dans le prompt)

Retour utilisateur, capture d'écran d'un toast à l'appui : "L'IA n'a pas pu adapter la séance / La
réponse de l'IA n'a pas le format attendu : Required" — en basculant le pill-switcher Extérieur/Home
trainer d'une séance du plan (voir "Refonte inspirée de Frive/Join", pièce 3 plus haut). Le message
Zod "Required" (par opposition à "Expected number, received null" du correctif juste au-dessus) veut
dire qu'une clé était ABSENTE de la réponse du modèle, pas juste mal typée.

**Root cause** — `adjust-session-location-flow.ts` (le flow `sessionLocationAdjustment`) est le SEUL
flow de toute l'app utilisant `invokeCoachJson`/`generateJson` à ne JAMAIS inclure de gabarit JSON
explicite (`"Réponds ... avec UNIQUEMENT un objet JSON ... de cette forme : {...}"`) dans son prompt
système. Tous les 8 autres flows JSON de l'app (`plan-week-sessions-flow.ts`, `daily-workout-
recommendation-flow.ts`, `training-plan-generation-flow.ts`, `training-plan-recalibration-flow.ts`,
`ride-analysis-flow.ts`, `strength-session-analysis-flow.ts`, `recovery-insight-flow.ts` — en
anglais, "Respond with ONLY a JSON object..." —, `cycling-outfit-recommendation-flow.ts`,
`identify-plant-flow.ts`) donnent explicitement au modèle le nom exact de CHAQUE clé attendue, y
compris ses propres champs spécifiques en plus des 5 champs du contrat coach (`describeCoachOutputContract()`
ne décrit que `verdict`/`summary`/`recommendation`/`reasons`/`uncertainty` — jamais les champs propres
à un flow donné). `adjust-session-location-flow.ts` se contentait de décrire `sportType`/
`structuredWorkout`/`adaptationNote` en prose dans les "Règles impératives" (et seulement les deux
premiers, jamais `adaptationNote` par son nom) — les descriptions Zod (`.describe(...)`) ne sont
JAMAIS envoyées au modèle, elles ne documentent le schéma que côté code. Le modèle devait donc deviner
la structure exacte attendue ; `adaptationNote` (`z.string().min(1)`, requis) était la clé la plus
probable à être omise puisqu'elle n'était mentionnée nulle part dans le texte réellement envoyé à
Claude.

**Correctif** — ajout du gabarit JSON manquant, même convention que les 8 autres flows (`"Réponds en
français, avec UNIQUEMENT un objet JSON... de cette forme (plus les champs de contrat obligatoires
décrits plus haut...)"`), listant explicitement les 3 champs propres au flow avec leur nom exact —
y compris `sportType` déjà résolu de façon déterministe (`"${isIndoor ? 'VirtualRide' : 'Ride'}"`,
interpolé dans le gabarit lui-même plutôt que laissé au choix du modèle, cohérent avec la règle déjà
présente "sportType doit être EXACTEMENT..."). Changement de texte de prompt uniquement, aucune
logique pure/schéma touché(e) — 902/902 tests inchangés, tsc/eslint/build clean. Pas de test dédié
possible pour la génération elle-même (pas de logique pure à isoler, invérifiable sans appel réel à
Claude depuis ce sandbox) — à confirmer par l'utilisateur au premier essai réel après déploiement.

## Bug réel corrigé : `feelToScore()` avait le sens inversé — un Feel "Strong" (le meilleur) lu comme négatif

Retour utilisateur, capture d'écran d'une analyse de sortie à l'appui — titre généré : "Sortie de
décrassage bien exécutée... malgré un feeling négatif du jour", alors que sur Intervals.icu cette
même sortie porte Feel="Strong" et RPE 3/10 : "tous les signaux sont au vert et positif." Suite
directe des deux correctifs RPE déjà documentés plus haut (`ride-analysis-flow.ts`) — mais cette
fois le problème n'est pas le prompt/l'interprétation du modèle, c'est la donnée elle-même qui
arrivait déjà inversée au moment d'entrer dans le prompt.

**Root cause** — `feelToScore()` (`intervals-api.ts`) convertissait l'échelle 1-5 "Feel"
d'Intervals.icu en supposant, sans jamais l'avoir vérifié, la convention "plus haut = mieux" (`(feel
- 3) / 2` — 1 → -1, 5 → +1), la même convention ascendante que `FEELING_SCORE` côté app
(`bien`/`neutre`/`mauvais` → 1/0/-1). Le correctif précédent ("Data layer vérifiée saine") avait
noté "`feelToScore`: Feel Good → +1, cohérent avec la capture d'écran" — une vérification
superficielle (le nom de la fonction semblait cohérent) plutôt qu'une confirmation du sens réel de
l'échelle numérique sous-jacente d'Intervals.icu.

**Vérification** — accès direct à `forum.intervals.icu` bloqué depuis ce sandbox (même limite
documentée partout ailleurs dans ce fichier pour intervals.icu) ; contourné cette fois via
`WebSearch` (qui interroge un index déjà collecté, contrairement à `WebFetch` qui doit atteindre le
domaine lui-même — bloqué) plutôt que `raw.githubusercontent.com` (pas de spec OpenAPI publique
couvrant ce champ). Résultat direct : un fil du forum Intervals.icu intitulé **"API returns inverted
'feel' for activities"**, résolu **"not a bug"** — citation exacte de l'extrait indexé : *"strong
activities receive a value of 1 (out of 5) and weak activities receive a value of 5 (out of 5)"*.
Confirmation sans ambiguïté : l'échelle est **descendante** (1 = Strong, le meilleur ; 5 = le pire) —
l'inverse de ce que ce fichier supposait.

**Correctif** — `feelToScore()` inversé (`(3 - activity.feel) / 2` — 1 → +1, 5 → -1), commentaire
réécrit citant la source. **Un seul point de correction, propagé à ses 3 consommateurs**
(`use-ride-analysis.ts`, `use-governor.ts`, `/api/intervals/webhook/route.ts`) sans changement de
leur propre code — même discipline "un seul helper, tous les appelants héritent du correctif" déjà
actée pour `bestAverageWatts()` (voir "Fueling vs Workload" plus haut). **Bénéfice additionnel non
cherché** : `use-governor.ts` fusionne déjà `intervalsFeelSeries` (via `feelToScore`) et
`localFeelingSeries` (via `feelingScore()`/`FEELING_SCORE`, ascendant) dans le MÊME tableau
(`feelingSeries`) pour le signal "feelings" du gouverneur de charge interne — avant ce correctif, les
deux moitiés de ce tableau portaient donc des conventions de signe OPPOSÉES sans que rien ne le
signale, corrompant silencieusement ce signal pour tout athlète ayant à la fois des sorties notées
sur Intervals.icu et des feedbacks locaux (`sessionFeedback`) sur des jours différents. Corrigé sans
changement de code dans `use-governor.ts` — la cohérence de signe entre les deux sources est
désormais garantie par le seul point de conversion.

Tests (`intervals-api.test.ts`, cas existants inversés : `feel: 1` → `1` au lieu de `-1`, `feel: 5` →
`-1` au lieu de `1`, `feel: 3` → `0` inchangé) — 902/902 au total, tsc/eslint/build clean.

## Chantier B2 débloqué : application OAuth Intervals.icu approuvée, secrets activés

Retour utilisateur : "l'app intervals a ete approuvé" — l'application OAuth Intervals.icu
(`intervals.icu/oauth/apply`, statut "Pending" documenté partout ailleurs dans ce fichier pour le
chantier B2) est maintenant approuvée. Trois étapes externes à ce repo, faites par l'utilisateur
avec la CLI `firebase` (absente de ce sandbox) :
1. Récupéré `client_id`/`client_secret` sur la page "Manage App" d'Intervals.icu une fois approuvée,
   configuré Redirect URL (`.../api/intervals-oauth/callback`), Webhook URL (`.../api/intervals/
   webhook`), coché uniquement l'événement `ACTIVITY_ANALYZED`, et généré un secret fort pour le
   Webhook Authorization Header.
2. `firebase apphosting:secrets:set intervals-oauth-client-id` / `intervals-oauth-client-secret` /
   `intervals-webhook-secret --project studio-3385001327-4400b` (la CLI Firebase exige `--project`
   ou `firebase use --add` en l'absence de projet actif dans l'environnement de l'utilisateur —
   aucun rapport avec l'app elle-même, juste une CLI non configurée localement).
3. `firebase apphosting:secrets:grantaccess <secret> --backend studio --project
   studio-3385001327-4400b` pour les trois secrets — `studio` confirmé comme le seul backend réel via
   `firebase apphosting:backends:list`.

**`apphosting.yaml`** — les trois entrées `INTERVALS_OAUTH_CLIENT_ID`/`INTERVALS_OAUTH_CLIENT_SECRET`/
`INTERVALS_WEBHOOK_SECRET` (commentées depuis leur ajout initial, voir plus haut section B2 — le
déploiement échouait tant que les secrets Secret Manager n'existaient pas) sont réactivées ; le
commentaire explicatif "⚠️ Commentées pour l'instant..." devenu obsolète est retiré. Changement de
configuration pur, aucun code applicatif touché — tsc/eslint clean (pas de test/build dédié : ni
logique pure ni JSX ne changent).

**⚠️ Point encore à vérifier, déjà documenté plus haut (section B2)** : `/api/intervals/webhook/
route.ts` lit le secret dans le corps JSON du payload (`payload.secret`), jamais dans un en-tête
HTTP — à confirmer (ou corriger) au premier vrai événement `ACTIVITY_ANALYZED` reçu en prod,
maintenant testable pour la première fois puisque l'application est approuvée et les secrets actifs.

## Coach : un seul onglet "Aujourd'hui" — fusion finale, séance réalisée auto-détectée, Stella en overlay

Retour utilisateur, captures Frive (liste des séances de la semaine, icônes/toggle intérieur-
extérieur) et Join (écran de progression : anneau, jours restants, "Adjust availability") à
l'appui : "Maintenant je pense qu'il faut revoir l'onglet coach... j'aimerais avoir un seul tab,
fais moi une proposition pour remodeler tout ca que ce soit le plus efficient." Puis, après
inspection du code existant côté agent (le "Plan" actuel s'est avéré déjà très proche des deux
captures — en-tête façon Join + `PlanNextSessionsList` façon Frive, voir "Plan v2" plus haut) :
"je ne pense pas qu'il soit utile d'avoir plan mais avec le webhook on devrait pouvoir pousser les
activities réalisée sur la carte du jour et donc le déclenchement de l'IA lorsque l'on rentre sur
le jour pour avoir l'analyse IA de la séance réalisée versus plan... je garderais Stella en bouton
flottant... retravaille toute l'architecture comme nécessaire."

**Renverse, cette fois pour de bon, le va-et-vient documenté plus haut dans ce fichier** ("Page
Coach restructurée : 7 → 6 sous-onglets" → "Aujourd'hui et Plan redéfusionnés") : les deux onglets
« Aujourd'hui » et « Plan » refusionnent en un seul écran continu — mais contrairement à la
première fusion (qui empilait deux blocs quasi indépendants dans le même `TabsContent`), celle-ci
tire parti du fait que `TrainingPlanTab` (en-tête + `PlanNextSessionsList`) et `DailyWorkoutTab`
(séance du jour + suggestion IA) étaient déjà construits pour coexister sans se marcher dessus :
`training-plan-tab.tsx` (nom de fichier/fonction conservés pour ne pas re-churner tous les imports,
malgré le nouveau rôle) insère désormais `PendingFeedbackBanner` + `DailyWorkoutTab` inchangés
directement sous l'en-tête de progression, puis `PlanNextSessionsList` avec un nouveau prop
`hideToday` (filtre le jour déjà couvert par `DailyWorkoutTab` juste au-dessus — jamais montré deux
fois). `coach/page.tsx` : `VALID_TABS` passe de 7 à 5 entrées (`today`/`rides`/`weather`/`memory`/
`library` — `plan` et `stella` retirés), la `TabsContent value="today"` ne rend plus que
`<TrainingPlanTab />`. La gestion occasionnelle du plan (grille 12 semaines, prévu/réalisé, journal
des recalibrations, nouveau plan/archiver/recalibrer) **n'est PAS supprimée** — elle reste
exactement où "Plan v2" l'avait déjà mise, derrière le bouton "Plan" du header (`Sheet`), qui
persiste tel quel dans l'en-tête fusionné.

**Séance réalisée auto-détectée sur la carte du jour** — `todaysCompletion`
(`use-daily-workout.ts`) rapproche la séance vélo du plan datée aujourd'hui à une vraie activité
Intervals.icu du même jour via `matchSessionCompletion()` (déjà utilisée par l'onglet Plan pour
exactement ce rapprochement — même heuristique par date, pas une deuxième logique), à partir des
activités déjà fetchées pour `summarizeRecentSessions` : **aucune lecture Firestore/Intervals.icu
supplémentaire**. `null` pour une séance musculation (chemin de complétion différent,
`strengthSessionLogs`, sans équivalent ici).

**Déclenchement de l'analyse IA riche à l'ouverture, pas au clic** — le webhook Intervals.icu
(chantier B2, voir plus haut) génère déjà une analyse "légère" automatiquement dès qu'une sortie
est analysée (sans comparaison au script prévu, portée volontairement réduite — voir sa propre
doc). `daily-workout-tab.tsx` appelle maintenant `useRideAnalysis(todaysActivityId)` en plus de
l'usage existant dans `RideAnalysisDialog`, indépendamment de l'ouverture du dialogue : un effet
déclenche silencieusement `generate()` (le chemin CLIENT complet, avec `plannedWorkout`/
`intervalAdherence`) dès que l'athlète a "Aujourd'hui" à l'écran, une vraie activité est rapprochée,
et l'analyse stockée n'a pas encore cette comparaison — jamais un deuxième appel une fois la version
riche déjà là (`autoAnalysisTriggeredRef` + vérification du contenu de `analysis`). Les deux appels
à `useRideAnalysis` (celui-ci + celui de `RideAnalysisDialog`, gated par son propre `open`) lisent/
écrivent le MÊME document Firestore réactif (`rideAnalyses/{activityId}`) — jamais une deuxième
logique de génération, juste deux points d'entrée vers la même donnée. Une carte compacte "Séance
réalisée" (icône ✓, durée réelle) s'affiche au-dessus de tout le reste de "Aujourd'hui" dès qu'une
activité est rapprochée, avec un bouton "Analyse IA — prévu vs réalisé" qui ouvre `RideAnalysisDialog`
(déjà quasi-certainement générée au clic, vu l'auto-déclenchement ci-dessus).

**Stella : d'onglet à overlay flottant** — retour utilisateur explicite : "je garderais Stella en
bouton flottant." Avant ce correctif, le bouton flottant circulaire (mobile uniquement,
`sidebar.tsx`, inspiré du bouton coach Whoop) n'était qu'un raccourci de NAVIGATION vers l'onglet
Stella de Coach (`href="/coach?tab=stella"`) — desktop n'avait, lui, que l'onglet lui-même. Ce
onglet n'existant plus, le bouton devient le SEUL point d'entrée, sur les deux formats : un
`onClick` ouvre un `Sheet` (bas d'écran) contenant `StellaChatTab` tel quel (déjà une carte
autonome `h-[600px]`, aucune adaptation nécessaire) — chargé en `next/dynamic` puisque ce bouton est
monté sur CHAQUE page authentifiée (`AppNavigation`), jamais question d'alourdir le bundle initial
pour un chat qui ne s'ouvre qu'au clic. Un second bouton, visuellement identique mais positionné
`fixed bottom-6 right-6` (`hidden md:flex`), couvre le desktop, qui n'avait jusqu'ici aucun bouton
flottant équivalent (Stella y vivait entièrement dans la TabsList).

**Reste hors scope de ce chantier, explicitement noté par l'agent avant de coder** — "l'utilisateur
devrait pouvoir mettre à jour la mémoire et ajuster son plan simplement avec les discussions de
Stella" : la mémoire (objectifs/faits retenus/blessures) est déjà pilotable par Stella depuis
longtemps (`update_goal`/`add_goal`/`add_remembered_fact`/`update_injury_status`, voir la section
Flows IA plus bas) — inchangé. **Ajuster le plan par la conversation (recalibrer/changer la
disponibilité/régénérer la semaine) n'est PAS construit ici** : nécessiterait de nouveaux outils
Stella qui déclenchent d'autres chemins IA (pas seulement des écritures Firestore directes comme
les 4 outils existants) — une extension méritant son propre chantier, pas glissée dans cette
refonte de mise en page pour rester dans un scope validable en une session.

Changement de mise en page/état local uniquement, aucune logique pure touchée — 902/902 tests
inchangés, tsc/eslint/build clean.

## Stella ajuste le plan — disponibilité hebdomadaire + recalibration, deux nouveaux outils

Retour utilisateur, suite directe de "Coach : un seul onglet" ci-dessus : "on attaque le chantier
Stella pour ajuster le plan." Deux nouveaux outils, en plus des 5 déjà en place
(`update_goal`/`add_goal`/`add_remembered_fact`/`update_injury_status`/
`set_strength_training_preference`) :

**`set_weekly_availability`** — même restraint que `set_strength_training_preference` (déjà annoncée
dans le commentaire de fichier de `use-training-preferences.ts` : "le futur outil Stella... écrira
dans ce même doc plutôt que de modifier un plan directement... elle ne fait qu'ajuster la préférence
que la PROCHAINE génération/régénération de plan appliquera"). Écrit les 7 minutes Lundi→Dimanche
dans `settings/trainingPreferences` — jamais de régénération immédiate de la semaine depuis la
conversation, le prompt système instruit explicitement Stella de le dire à l'athlète (renvoyer vers
le bouton "Disponibilité"/"Régénérer" de l'onglet Aujourd'hui). Si l'athlète ne donne qu'un sous-
ensemble de jours ("le mercredi je n'ai plus de temps"), le prompt lui demande les 6 autres plutôt
que de deviner — l'outil exige les 7, jamais un défaut inventé pour les jours non mentionnés.

**`recalibrate_plan`** — contrairement au premier, une vraie action IA (pas une simple écriture),
donc pas la même restraint : réutilise EXACTEMENT le même chemin que le bouton "Recalibrer
maintenant" de l'onglet Aujourd'hui. **`use-recalibrate-plan.ts`** (nouveau) — extrait de
`use-training-plan.ts` (`runRecalibration`/`recalibrateNow`/l'effet `weekNeedsRecalibration`), même
raison de partage que l'extraction précédente `use-generate-week-sessions.ts` : les deux hooks
consommateurs (`use-training-plan.ts`, `use-coach-chat.ts`) ont déjà toutes les données nécessaires
(mémoire/budget/gouverneur/indices de puissance/athlète) pour leur propre appel IA, donc brancher un
second appelant n'introduit aucune lecture supplémentaire — seul `planActivities` (activités réelles
sur la durée du plan, pour le volume réellement réalisé) est une lecture réellement nouvelle pour
`use-coach-chat.ts`, bornée au moment où Stella est ouverte (son overlay, voir plus haut, ne monte
`useCoachChat()` que pendant que le Sheet est affiché — pas un coût permanent sur chaque page). Nouveau
paramètre `autoTrigger` (`true` par défaut, comportement identique à avant l'extraction pour l'onglet
Aujourd'hui) : `false` côté Stella — la recalibration n'y tourne QUE sur demande explicite dans la
conversation, jamais silencieusement à l'ouverture du chat (contrairement à l'onglet Aujourd'hui, où
le déclenchement automatique reste la règle établie). `recalibrateNow()` renvoie désormais
`{recalibrated, throughWeekNumber?}` (au lieu de `void`) pour que le `tool_result` renvoyé à Claude
reste honnête quand rien n'était dû — jamais "Plan recalibré" affirmé à tort ; le bouton UI ignore
simplement ce retour, comportement inchangé pour lui.

**`PlanRecalibrationEntry`** déménage dans `use-recalibrate-plan.ts` (`use-training-plan.ts` la
réimporte en type) — aucun autre fichier n'importait ce type directement (vérifié par grep), donc
aucune dépendance circulaire à gérer entre les deux hooks.

Prompt système (`coach-chat-flow.ts`) mis à jour : nouvelle règle pour chaque outil + rappel
explicite que Stella ne peut toujours PAS créer un nouveau plan ni composer/régénérer elle-même le
contenu d'une semaine (ces deux limites existaient déjà en substance, désormais dites en toutes
lettres vu les deux nouveaux outils qui pourraient laisser croire le contraire).

Tests : aucun nouveau (extraction de hooks + nouveaux tool cases, pas de logique pure isolée) — 902/902
inchangés, tsc/eslint/build clean.

## Coach Aujourd'hui : retour au flux séquentiel — fin de la génération automatique et du côte-à-côte

Retour utilisateur, trois captures d'écran à l'appui (carte "Proposition du jour" toujours visible,
carte "suggestion du coach" juste en dessous, les deux affichées ensemble à côté de la carte "séance
du plan") : "je pense que la proposition du jour est un peu redondante de proposer une séance
alternative qui pourrait en fait nous emmener à rentrer les détails de proposition du jour.
J'enlèverais d'ailleurs le côté météo que j'aimerais simplement garder ad hoc ; enfin avoir côte à
côte la séance du plan et la proposition du coach du jour est redondant également." Revient
consciemment sur le chantier "Chantier C" (voir "Repenser planification/séances/feedback" plus haut)
qui avait justement introduit la génération automatique + le layout grille 2 colonnes — pas un oubli,
l'utilisateur est revenu sur ce choix après usage réel.

**Root cause de la redondance** — l'effet `autoSuggestionTriggeredRef` générait un `draft` dès que
`todaysPlanSession` existait, sans attendre de clic. `showPlanPreview`/`showPlanCard` restait
`!!todaysPlanSession` (toujours vrai), donc les DEUX cartes (séance du plan ET suggestion)
s'affichaient côte à côte quasi immédiatement à l'ouverture de l'onglet — exactement la redondance
décrite. Supprimé entièrement, sans remplacement : la suggestion du coach (`draft`) n'existe
désormais QUE si l'athlète la demande explicitement, via "Changer de séance" (`handleShuffle`) ou
"Proposer une séance alternative" (`showAlternativeForm`).

**Flux séquentiel à un seul état affiché** — la grille 2 colonnes disparaît ; une seule chaîne
ternaire mutuellement exclusive (Vélo/Salle → skeleton de chargement → `draft` → séance du plan →
formulaire) rend exactement UNE carte à la fois :
1. `draft` (une suggestion a été générée, par shuffle ou par le formulaire) — pleine largeur, un seul
   lien "← Revenir à la séance prévue par le plan" (remplace les deux liens précédents, un sur le
   formulaire et un en tête de carte résultat) ; "Changer de séance"/"Proposer une séance
   alternative" retirés d'ici (n'ont plus de sens une fois qu'une suggestion est déjà affichée).
2. Sans `draft`, séance du plan datée aujourd'hui (`showPlanCard`) et pas de formulaire alternatif
   ouvert — la carte "séance du jour" (titre/durée/graphique/"Envoyer sur Intervals.icu"), qui
   accueille maintenant directement les boutons "Changer de séance" et "Proposer une séance
   alternative" (déménagés depuis l'ancienne carte "suggestion" séparée, qui n'existe plus comme
   bloc permanent).
3. Sinon (aucune séance de plan aujourd'hui, OU "Proposer une séance alternative" a été cliqué) — le
   formulaire temps/lieu/heure, anciennement une carte "Proposition du jour" toujours visible à côté
   du résultat, devient l'action explicite qui MÈNE au résultat plutôt qu'un bloc permanent en
   parallèle — exactement la reformulation du retour utilisateur ("proposer une séance alternative...
   nous emmène à rentrer les détails de proposition du jour"). Titre dynamique ("Proposer une séance
   alternative" vs "Proposition du jour" selon `showPlanCard`), bouton simplifié en un seul libellé
   ("Proposer une séance" — le `draft ? 'Régénérer' : ...` conditionnel disparaît, cette carte ne
   s'affiche jamais tant qu'un `draft` existe dans ce nouveau flux).

Le contexte badges (semaine du plan/récupération) et le toggle Vélo/Salle, auparavant nichés dans le
header de la carte "Proposition du jour" permanente, sont extraits en blocs toujours visibles
au-dessus de la chaîne ternaire — pour rester accessibles quel que soit l'état affiché en dessous.

**Météo "ad hoc"** — retiré comme fonctionnalité mise en avant : le bulletin météo structuré
(`draft.predictedWeather`, température/vent/conditions) et le conseil de direction
(`draft.windAdvice`) ne s'affichent plus comme blocs dédiés dans la carte suggestion ; les champs
lieu/heure de départ du formulaire perdent leurs paragraphes explicatifs ("l'IA récupère la météo
réelle...", "séance adaptée pour home trainer...") — ils redeviennent de simples champs optionnels
sans mise en avant. **Décision consciente, à confirmer par l'utilisateur si mal interprétée** :
`draft.weatherAlert` (le bandeau de sécurité en cas de météo sévère, qui force déjà une bascule home
trainer côté flow) reste affiché — jugé comme un avertissement de sécurité distinct de "la
fonctionnalité météo" que l'utilisateur voulait alléger, pas comme une donnée météo à consulter au
même titre que le bulletin/le conseil de vent retirés. Aucun changement côté flow IA
(`dailyWorkoutRecommendation` continue de fetcher la météo réelle en interne quand lieu/heure sont
renseignés, pour l'adaptation home trainer et `weatherAlert` lui-même) — uniquement l'affichage.

Changement de JSX/état local uniquement, aucune logique pure touchée — 902/902 tests inchangés,
tsc/eslint/build clean.

## Coach Aujourd'hui : réintègre ajuster/alternative/muscu sur la carte "séance du jour"

Retour utilisateur, capture d'écran d'une ancienne version de la carte "SUGGESTION DU COACH" à
l'appui : "je pense qu'il faut reintegrer la possibilité de demander au coach d'ajuster la seance,
d'avoir un seance alternative ou de proposer une seance de muscu (bien sur qui viendrais s'imbriquer
dans le plan)." Deux `AskUserQuestion` avant de coder, sur les deux points réellement ambigus du
message : (1) "Ajuster la séance" doit-il rappeler l'IA pour relire la séance du plan face aux
conditions du jour (recommandé, retenu) ou autre chose ? (2) "Proposer une séance de muscu" doit-elle
juste basculer sur la séance muscu déjà prévue par la semaine (toggle Vélo/Salle existant) ou générer
une VRAIE nouvelle séance muscu pour aujourd'hui via l'IA (retenu) ?

**"Ajuster la séance"** — reprend le mécanisme retiré au moment du passage à l'envoi direct (voir
"Coach Aujourd'hui : graphique de profil + envoi direct" plus haut) : `handleAdjust`
(`daily-workout-tab.tsx`) appelle `generate()` avec la durée de la séance du plan, SANS
`skipPlanAdjustment` — `plannedSession` reste donc attaché (comportement par défaut de `generate()`,
voir `use-daily-workout.ts`), l'IA relit la séance déjà prévue face à la récupération/météo du jour et
l'ajuste si besoin, exactement le mécanisme de l'ancien "Utiliser cette séance". Contraste avec
"Changer de séance" (`handleShuffle`, `skipPlanAdjustment: true` — ignore la séance prévue, compose
quelque chose de différent).

**"Proposer une séance de muscu"** — nouveau flow **`dailyStrengthRecommendation`**
(`daily-strength-recommendation-flow.ts`), distinct de `planWeekSessions` (qui compose 1-3 séances
muscu pour TOUTE une semaine, à la génération de la semaine) : celui-ci compose UNE séance pour
AUJOURD'HUI précisément, en lisant la récupération de la nuit passée (même contexte que
`dailyWorkoutRecommendation` côté vélo — sommeil/HRV/FC repos/readiness, avec instruction explicite de
préférer un `sessionType` "entretien"/"top-up" si la récupération est dégradée) et la phase du plan
cycliste en cours (jamais une séance très lourde en phase affûtage, par exemple).

- **Schémas partagés extraits en fichiers plain** — `MovementPatternEnum`/`StrengthExerciseSchema`
  (`strength-exercise-schema.ts`) et `PHASE_GUIDANCE` (`phase-guidance.ts`) vivaient jusqu'ici
  seuls, non exportés, dans `plan-week-sessions-flow.ts` (un fichier `'use server'`) — impossible de
  les réutiliser tels quels dans le nouveau flow (voir "Un fichier 'use server' ne peut exporter QUE
  des fonctions async" plus bas dans ce fichier). Extraits en fichiers plain (même patron que
  `structured-workout-syntax.ts`), `plan-week-sessions-flow.ts` les important désormais au lieu de
  les redéfinir — un seul schéma/une seule guidance par phase dans toute l'app, jamais deux copies
  qui pourraient diverger.
- **`generateStrengthSession()`** (`use-daily-workout.ts`) — reprend la même durée indicative que la
  séance muscu déjà prévue cette semaine par le plan si une existe (`findWeekStrengthSession`, même
  helper que le toggle Vélo/Salle), sinon laisse l'IA choisir une durée raisonnable (30-60 min) ;
  `recentStrengthSessionPatterns(activePlan.weeks, planWeek.weekNumber + 1)` (le `+1` inclut les
  séances déjà générées CETTE semaine, contrairement à `use-generate-week-sessions.ts` qui génère la
  semaine elle-même et ne peut donc pas encore se voir soi-même) pour la règle hip-hinge S05. La
  validation déterministe (`validateStrengthSession`, S05) est calculée côté client exactement comme
  pour `planWeekSessions` — jamais une auto-évaluation du modèle.
- **"S'imbriquer dans le plan"** — la séance générée est immédiatement APPENDED à
  `sampleSessions` de la semaine du plan en cours (`date: todayId`), persistée via `updateDoc` sur
  `trainingPlans/{planId}` — jamais une séance flottante hors du plan. Ajoutée (pas insérée en tête)
  pour ne jamais perturber `todaysPlanSession` (qui `findIndex` sur `date === todayId` : la séance
  vélo déjà présente reste la première trouvée à cette date). Le modèle de données du plan supporte
  déjà plusieurs séances le même jour — `sessionsForNext7Days` (`training-plan-types.ts`) `.filter()`
  par date plutôt que `.find()` — donc cette deuxième entrée du jour apparaît correctement partout où
  le plan est consulté (Plan tab, `PlanNextSessionsList`), sans changement de logique là-bas.
- **Affichage** — nouvel état local `strengthDraft` (`daily-workout-tab.tsx`), rendu via
  `StrengthSessionCard` (même composant que la séance muscu de la semaine/le court-circuit
  automatique — suivi en direct/saisie rétroactive gratuits) avec un lien "← Revenir à la séance
  prévue par le plan" et un bouton "Régénérer" qui RÉUTILISE l'index déjà attribué (remplace
  l'entrée plutôt que d'en empiler une deuxième). Revenir en arrière (`handleBackToPlan`) n'efface
  RIEN côté Firestore — la séance déjà proposée reste dans le plan, juste plus affichée ici.
- **Nouveau `CoachFlowId` : `dailyStrengthRecommendation`**, scopes `session-arbitration` (même
  famille de décision que `dailyWorkoutRecommendation` — un arbitrage du jour) ET `plan-validation`
  (S05, mêmes règles que `planWeekSessions` — aucune raison qu'une séance ad hoc y échappe). Nouveau
  snapshot committé (`buildSystemPrompt.test.ts`), purement additif.

**Trois boutons désormais sur la carte "séance du jour"** (`showPlanCard`) : "Ajuster la séance"
(`Wand2`), "Changer de séance" (`Shuffle`, inchangé), "Proposer une séance alternative" (inchangé) —
plus "Proposer une séance de muscu" (`Dumbbell`) en quatrième action.

Tests (`buildSystemPrompt.test.ts`, 1 nouveau test de scope + 1 nouveau snapshot) — 904/904 au total,
tsc/eslint/build clean.

## Coach Aujourd'hui : fusion "Ajuster la séance"/"Changer de séance" en un seul bouton

Retour utilisateur, capture d'écran (mobile) de la carte "séance du jour" avec ses quatre boutons à
l'appui, juste après le chantier précédent : "Les boutons ajuster la séance changer de séance, sont
un peu redondants. Je pense qu'on peut les enlever. Laisse seulement proposer une séance alternative,
avec le petit logo de changer de séance."

**Root cause de la redondance, structurelle pas seulement visuelle** — `handleGenerate()` (le
formulaire "Proposer une séance alternative") appelle `generate()` sans jamais passer
`skipPlanAdjustment` ; or `generate()` attache `plannedSession` PAR DÉFAUT dès qu'une séance existe
aujourd'hui (voir `use-daily-workout.ts`). Autrement dit, soumettre le formulaire alternatif SANS
changer la durée/le lieu proposés par défaut produisait déjà exactement le comportement d'"Ajuster
la séance" (l'IA relit la séance du plan et l'ajuste si besoin) — le bouton dédié n'apportait donc
aucun chemin réellement distinct, juste un raccourci sans le détour par le formulaire. "Changer de
séance" restait la seule action VRAIMENT différente (`skipPlanAdjustment: true`, ignore la séance
prévue) — mais l'utilisateur juge le tout redondant et préfère un seul point d'entrée.

**Un seul bouton restant** — "Proposer une séance alternative" (`setShowAlternativeForm(true)`,
inchangé dans son mécanisme) porte désormais l'icône `Shuffle` ("le petit logo de changer de
séance") demandée explicitement. `handleAdjust`/`handleShuffle` (les deux handlers dédiés) sont
supprimés — plus de duplication avec le chemin formulaire existant. `isShuffled` (état local qui ne
servait qu'à distinguer le texte affiché après un "Changer de séance") est retiré avec son seul
producteur ; le texte "vous avez demandé une séance différente" disparaît avec lui — plus qu'un seul
message "Générée librement — aucune séance planifiée aujourd'hui" pour toute proposition sans
`adjustedFromPlan`.

**Nettoyage en cascade côté hook** — `generate()` (`use-daily-workout.ts`) perd son 4ᵉ paramètre
`options?.skipPlanAdjustment`, devenu mort (plus aucun appelant ne le passe) : la condition
d'attachement de `plannedSession` redevient simplement `!todaysPlanSessionIsStrength &&
todaysPlanSession?.session.structuredWorkout`, sans branche conditionnelle inutile.

Changement de JSX/état local + simplification d'une signature de hook, aucune logique pure
touchée — 904/904 tests inchangés, tsc/eslint/build clean.

## Fix réel : récidive de "Expected number, received null" — cette fois sur `repsMin`/`repsMax`

Retour utilisateur, capture d'écran d'un toast d'échec identique à celui déjà corrigé une fois pour
`restSeconds` (voir "Fix réel : `planWeekSessions` échouait sur 'Expected number, received null'"
plus haut) : "L'IA n'a pas pu générer les séances de la semaine / La réponse de l'IA n'a pas le
format attendu : Expected number, received null." Même message générique Zod, donc même famille de
bug — mais le correctif `restSeconds` était déjà en place et déployé (PR mergée, section précédente
dans ce fichier), donc forcément un AUTRE champ non-nullable de la même chaîne de schémas.

**Diagnostic** — relecture systématique de `StrengthExerciseSchema` (`strength-exercise-schema.ts`,
partagée par `planWeekSessions` et `dailyStrengthRecommendation`) champ par champ : `pct1RMMin`/
`pct1RMMax`/`hydrationNote`/`carbGramsPerHour*`/`restSeconds` sont déjà `.nullable()` ; `sets`/
`durationMinutes` restent non-nullable mais n'ont jamais de raison structurelle d'être ambigus (un
exercice a toujours un nombre de séries, une séance a toujours une durée). **`repsMin`/`repsMax`**
restaient `z.number()` requis — et le correctif précédent l'avait déjà noté comme risque sans le
corriger : "aucun signal, contrairement à `restSeconds`, que ce champ ait jamais été anticipé comme
absent" (voir CLAUDE.md, section précédente, paragraphe "Portée"). Ce risque documenté vient de se
matérialiser : un exercice AMRAP/"jusqu'à l'échec" n'a pas de plage de répétitions nette, exactement
le même genre d'ambiguïté qu'un exercice en circuit partageant son repos avec le suivant
(`restSeconds`) — le modèle répond honnêtement par `null`, le schéma le refuse.

**Correctif, même mécanique que `restSeconds`** :
- **`strength-exercise-schema.ts`** — `repsMin`/`repsMax` passent à `z.number().nullable()`, avec
  une description précisant explicitement quand `null` est acceptable (AMRAP/jusqu'à l'échec — reste
  l'exception, jamais un repli par défaut) et rappelant qu'un exercice TENU (isométrique) continue de
  porter ses secondes dans `repsMin`/`repsMax` (`reps: "30-45s"` → `repsMin: 30, repsMax: 45`),
  jamais `null` pour ce cas — convention déjà en place, non touchée.
- **`plan-week-sessions-flow.ts`/`daily-strength-recommendation-flow.ts`** — gabarit JSON du prompt
  aligné (`"repsMin": nombre ou null, "repsMax": nombre ou null`), même convention que les autres
  champs nullables du même exemple.
- **`strengthSessionValidator.ts`** — `StrengthExerciseForValidation.repsMin`/`repsMax` deviennent
  `number | null` (optionnels), même commentaire de garde que `restSeconds` ("non renseigné... le
  contrôle matrice traite ce champ comme non vérifiable plutôt que comme une violation").
  `checkLoadRepsRestConsistency` ne compare la plage à la matrice S05 que si LES DEUX bornes sont
  renseignées (`ex.repsMin != null && ex.repsMax != null`) — un exercice sans plage nette ne peut
  structurellement pas être jugé hors matrice, jamais une violation inventée depuis une absence de
  donnée.
- **`live-strength-session-view.tsx`** — le seul consommateur UI qui lisait `ex.repsMin` comme
  repli numérique direct (préremplissage du champ reps d'une série, en l'absence d'historique) :
  nouvelle constante `DEFAULT_REPS_FALLBACK = 10` (même statut que `DEFAULT_REST_SECONDS` juste
  au-dessus, un point de départ éditable par l'athlète — jamais affiché comme une cible) utilisée
  seulement quand NI l'historique NI `repsMin` ne donnent de valeur.

Tests (`plan-week-sessions-output.test.ts` + `strengthSessionValidator.test.ts`, 2 nouveaux — même
patron `satisfies`-le-vrai-schéma + garde de non-régression que pour `restSeconds:null`) — 906/906
au total, tsc/eslint/build clean. Comme pour le correctif `sessionLocationAdjustment`/le premier
correctif `restSeconds`, aucune reproduction réelle possible dans ce sandbox (pas
d'`ANTHROPIC_API_KEY`) — à confirmer par l'utilisateur au prochain essai réel de génération d'une
semaine avec musculation activée.

## Musculation : séance toujours complète + un exercice précis par ligne, jamais un choix

Retour utilisateur : "Ajuste pour faire en sorte que lorsqu'une séance de muscu est proposé tu
t'assure que la séance est complète et tu indique pour chaque exercise un exercice clair et pas un
choix." Deux exigences distinctes sur la génération IA d'une séance de musculation
(`planWeekSessions`/`dailyStrengthRecommendation` — les deux seuls flows qui produisent des
`strengthExercises`) :

**Complétude** — la règle 1 de `STRENGTH_SESSION_VALIDATION_GUIDANCE`
(`strength-session-validation-guidance.ts`, partagée par les deux flows, voir "Un fichier 'use
server' ne peut exporter QUE des fonctions async" plus bas pour pourquoi elle vit dans un fichier
plain séparé) imposait déjà la couverture de patterns (≥4/6 dont bilatéral lourd) pour une séance
"principale", vérifiée après coup côté client (`checkPatternCoverage`,
`strengthSessionValidator.ts`) — mais rien n'empêchait explicitement le modèle de sacrifier cette
couverture pour respecter exactement le volume horaire visé (ex. retirer un exercice pour tenir dans
45min). Règle 1 complétée : la couverture de patterns prime toujours sur la durée exacte — jamais
retirer un exercice ou un pattern obligatoire pour coller au volume cible, quitte à dépasser
légèrement la durée ou raccourcir chaque exercice plutôt que d'en supprimer un. Le garde-fou
déterministe existant (`checkPatternCoverage`, badge "Séance incomplète" dans
`plan-session-detail.tsx`) reste inchangé — cette règle renforce la génération elle-même pour que ce
badge se déclenche moins souvent, pas un nouveau mécanisme de blocage côté client.

**Un exercice précis, jamais un choix** — nouvelle règle 9 : chaque `name` d'exercice doit désigner
UN SEUL mouvement exécutable tel quel, jamais une alternative ("Squat ou Fentes", "Presse à cuisses /
Squat", "Squat (ou Soulevé de terre)", une énumération séparée par virgule). Si plusieurs variantes
semblent équivalentes au modèle, il doit trancher lui-même plutôt que de reporter le choix sur
l'athlète. **Purement une règle de prompt** — `name` est un `z.string()` en texte libre
(`strength-exercise-schema.ts`), aucune validation déterministe possible sur son contenu (contrairement
aux champs numériques de la grille S05) ; contrairement au piège documenté ailleurs dans ce fichier
("Un fichier 'use server' ne peut exporter QUE des fonctions async"), les descriptions `.describe()`
Zod ne sont JAMAIS envoyées au modèle — la règle devait donc être ajoutée au texte réellement
interpolé dans le system prompt (`STRENGTH_SESSION_VALIDATION_GUIDANCE`), pas au schéma.

Un seul fichier modifié (`strength-session-validation-guidance.ts`), interpolé tel quel par les deux
flows — aucune duplication. Changement de texte de prompt uniquement, aucune logique pure/schéma
touché(e) — 906/906 tests inchangés, tsc/eslint/build clean. Comme pour les correctifs de prompt
précédents (`sessionLocationAdjustment`, RPE bas...), aucune reproduction réelle possible dans ce
sandbox (pas d'`ANTHROPIC_API_KEY`) — à confirmer par l'utilisateur à la prochaine génération d'une
séance de musculation.

## Musculation : retry côté code quand la grille S05 est bloquée — le prompt seul ne suffisait pas

Retour utilisateur, capture d'écran à l'appui, confirmant que le correctif précédent n'a PAS
fonctionné : "Toutes les séances proposées doivent respecter les principes, ici le message que ça
me donne quand je demande une séance de muscu : Séance incomplète — ne respecte pas la grille S05 /
1/6 patterns couverts — minimum 4 requis pour une séance 'principale' (S05 §1)." Une séance
"principale" a donc bien été proposée avec un seul pattern de mouvement couvert, malgré le
renforcement de `STRENGTH_SESSION_VALIDATION_GUIDANCE` (règle 1, voir section juste au-dessus) —
preuve directe en conditions réelles que renforcer le TEXTE du prompt reste une préférence que le
modèle peut ignorer, jamais une garantie.

**Diagnostic** — le "double garde-fou" déjà en place (modèle instruit + `validateStrengthSession()`
qui vérifie après coup, voir le commentaire de tête de `strengthSessionValidator.ts`) s'arrêtait à
mi-chemin : `strengthValidation`/`overallVerdict` étaient bien calculés après chaque génération,
mais UNIQUEMENT consommés par `plan-session-detail.tsx` comme un badge d'avertissement passif
("Séance incomplète — ne respecte pas la grille S05", exactement le texte du screenshot) — jamais
utilisés pour redemander une génération, jamais de retry. Une fois la séance générée, elle était
persistée et affichée telle quelle, `overallVerdict: 'blocked'` ou non ; les boutons "Envoyer sur
Intervals.icu"/"Démarrer la séance" restaient d'ailleurs eux aussi totalement indifférents au
verdict (vérifié dans `plan-session-detail.tsx` : ni l'un ni l'autre n'a de `disabled` conditionné
par `overallVerdict`). Le garde-fou "vérifie" existait bien, mais rien n'agissait sur son résultat.

**Correctif — une vraie boucle de retry côté code, avec feedback correctif ciblé** :
- **`MAX_STRENGTH_GENERATION_ATTEMPTS = 3`**/**`describeBlockedStrengthChecks()`**
  (`strengthSessionValidator.ts`) — un plafond bas (1 tentative initiale + 2 retries) plutôt
  qu'illimité : un modèle qui échoue 3 fois de suite sur la même contrainte structurelle (couverture
  de patterns, délai avant une séance clé — les deux SEULS contrôles S05 qui produisent un verdict
  `'block'` aujourd'hui) a peu de chances de réussir à la 10e tentative, et chaque appel
  supplémentaire a un coût réel (latence, appel API). `describeBlockedStrengthChecks()` réduit un
  `StrengthSessionValidationSummary` aux seuls `results` de verdict `'block'` (jamais les simples
  `'warn'`, qui restent un point de vigilance affiché mais pas un motif de retry) — réutilise les
  `detail` déjà rédigés comme des explications actionnables par `checkPatternCoverage`/
  `checkTimingBeforeKeySession`, jamais une deuxième formulation qui pourrait diverger.
- **`retryFeedback` — nouveau champ optionnel** sur l'input de `dailyStrengthRecommendation` ET
  `planWeekSessions` (`daily-strength-recommendation-flow.ts`/`plan-week-sessions-flow.ts`) — placé
  en TOUTE PREMIÈRE section du message utilisateur (`sections.unshift(...)`, jamais juste ajouté à
  la suite) sur un retry, avec le détail exact de la violation bloquante et une instruction
  impérative de la corriger "quitte à changer plusieurs exercices". Absent au premier appel — le
  prompt de base (guidance qualitative) reste inchangé, ce champ n'ajoute qu'une correction ciblée
  quand la vérification déterministe a déjà échoué une fois.
- **Boucle appelante** (`use-daily-workout.ts`'s `generateStrengthSession()` — le chemin EXACT
  derrière le bouton "Proposer une séance de muscu", donc très probablement celui du screenshot de
  l'utilisateur — et `use-generate-week-sessions.ts`'s `generateWeekSessions()`, la génération d'une
  semaine complète) : appelle le flow, calcule `strengthValidation` comme avant, et si
  `overallVerdict === 'blocked'`, rappelle le flow avec `retryFeedback` = la description de la
  violation, jusqu'à épuisement du plafond. Pour `generateWeekSessions` (qui produit vélo + muscu
  dans le MÊME appel, pas de génération partielle possible), toute la semaine est régénérée à chaque
  retry — un coût accepté, borné par le même plafond de 3, plutôt qu'une architecture à deux appels
  séparés qui aurait dupliqué la logique de composition de la semaine.
- **Échec honnête après épuisement du plafond** — si la DERNIÈRE tentative reste `'blocked'`, un
  toast destructif le dit explicitement ("Après 3 tentatives, le coach IA n'a pas réussi à respecter
  entièrement la grille S05 (<détail de la violation>) — vérifiez le point de vigilance avant de
  l'utiliser.") plutôt que de laisser l'athlète découvrir seul le badge d'avertissement déjà existant
  sans explication de ce qui a été tenté. La séance est malgré tout persistée/affichée (jamais un
  échec bloquant total qui empêcherait l'athlète d'avoir NE SERAIT-CE QU'une proposition, même
  imparfaite, à ajuster lui-même) — le badge "Séance incomplète" existant reste le signal permanent
  une fois affichée.
- **Volontairement PAS de retry sur un échec de flow (`result.ok === false`)** — un échec réseau/de
  parsing JSON est un problème différent (voir `generateJson`/`FlowResult`) qui remonte
  immédiatement à l'utilisateur comme avant ce correctif ; retenter automatiquement une erreur
  d'API aurait pu masquer un vrai problème (clé API invalide, service indisponible) derrière un
  délai supplémentaire, pour un scénario que ce chantier ne visait pas.
- **Pas de retry sur `'to-review'`** (≥2 `'warn'`, jamais un `'block'`) — seul `overallVerdict ===
  'blocked'` déclenche un retry, cohérent avec le texte du badge lui-même qui distingue "Séance
  incomplète" (bloqué) de "À vérifier" (à revoir) : un simple point de vigilance à examiner reste
  acceptable en une seule tentative, comme avant ce correctif.

Tests (`strengthSessionValidator.test.ts`, 2 nouveaux pour `describeBlockedStrengthChecks` — réduit
bien aux seules violations bloquantes, chaîne vide pour une séance conforme) — 908/908 au total,
tsc/eslint/build clean. Comme documenté dans la section précédente, ce correctif ne peut toujours
pas être exercé en direct dans ce sandbox (pas d'`ANTHROPIC_API_KEY`) — mais contrairement au simple
renforcement de texte de prompt (déjà prouvé insuffisant une fois), ce mécanisme ne dépend plus
seulement de l'obéissance du modèle : soit une tentative parmi 3 finit par produire une séance
conforme, soit l'échec est signalé honnêtement plutôt que silencieusement toléré.

## Musculation : ajouter un exercice/une série manuellement — avant de démarrer ET en direct

Retour utilisateur : "Il faudrais pouvoir rajouter des exercices, et des tour pour chaque exercice
dans la musculation." `AskUserQuestion` sur le seul point réellement ambigu (où ce geste devait être
possible — le message ne nommait pas d'écran précis, et une demande similaire avait explicitement été
écartée une fois, voir "Suivi en direct v2" : "série improvisée/exercice libre ajouté en direct : non
aux deux") : réponse retenue, **avant de démarrer** (édite la séance du plan elle-même) **et pendant
le suivi en direct** (state local, jamais réécrit dans le plan) — jamais dans le formulaire de saisie
rétroactive (`LogStrengthSessionDialog`), hors scope.

**`AddStrengthExerciseDialog`** (`add-strength-exercise-dialog.tsx`, nouveau composant partagé) —
même chrome `CrudDialogShell` que tout autre dialogue "ajouter X" de l'app, bien qu'aucune écriture
Firestore n'ait lieu DANS ce composant (`onSubmit` synchrone, `isSaving={false}`) : c'est l'appelant
qui décide de ce qu'il fait du résultat (`onAdd: (exercise: StrengthExercise) => void`) — un
`updateDoc` immédiat avant de démarrer, ou un simple `setState` local pendant le suivi en direct.
Champs : nom (texte libre), pattern de mouvement (`Select`, réutilise les libellés déjà rédigés dans
`EXERCISE_TECHNIQUE`, `exercise-technique.ts` — jamais une deuxième liste de libellés qui pourrait
diverger), séries/répétitions/charge/repos. `repsMin`/`repsMax`/`pct1RMMin`/`pct1RMMax` toujours
`null` pour un exercice ajouté manuellement — jamais une plage inventée pour un exercice que
l'athlète décrit lui-même (le contrôle matrice S05 traite déjà ces champs comme "non vérifiable"
plutôt qu'une violation, voir `strengthSessionValidator.ts`).

**Avant de démarrer** — deux nouveaux helpers purs/testés dans `training-plan-types.ts` :
`withExerciseAdded()` (ajoute l'exercice à `week.sampleSessions[sessionIndex].strengthExercises`) et
`withExerciseSetsAdjusted()` (+1 série sur un exercice déjà présent, clampé à 1 minimum) — même
patron map-over-weeks que `moveSessionDate`/`adjustSessionForLocation` déjà en place
(`use-training-plan.ts`), jamais une deuxième structure de mutation pour éditer une séance du plan.
Deux nouveaux mutateurs `addStrengthExercise`/`addStrengthExerciseSet` — dupliqués à l'identique dans
`use-training-plan.ts` (onglet Plan, `PlanSessionDetail` via `PlanWeekCalendar`/
`PlanNextSessionsList`) ET `use-daily-workout.ts` (`StrengthSessionCard`, la séance muscu de
"Aujourd'hui") : les deux hooks lisent déjà indépendamment le même document `trainingPlans/{planId}`
actif, donc chacun garde son propre `updateDoc` plutôt que d'introduire une dépendance croisée entre
les deux hooks pour ce seul geste. Un bouton `+` compact à côté de chaque exercice déjà listé
(+1 série) et `AddStrengthExerciseDialog` sous la liste (nouvel exercice) — dans les deux surfaces.

**En direct** (`live-strength-session-view.tsx`) — jamais réécrit dans le plan, un state local
`manualExercises: StrengthExercise[]` s'ajoute PAR-DESSUS `session.strengthExercises` (renommé
`baseExercises`, jamais muté) : `exercises = [...baseExercises, ...manualExercises]` est la liste
"planned" combinée désormais utilisée partout où l'ancienne liste servait (préremplissage de
`buildFreshProgress`, détection `isHold`/`isCorePattern`, accordéon "bonne technique") — un exercice
ajouté en direct bénéficie donc gratuitement de tout ce que l'app fait déjà pour un exercice généré
par l'IA. `addManualExercise()` ajoute l'exercice ET sa progression vierge en un seul geste (toujours
en fin de liste — l'index d'un exercice ne bouge jamais après création, tout le reste de la vue en
dépend) ; `addSetToExercise()` ajoute UNE série à un exercice déjà en cours (base ou manuel),
préremplie depuis sa dernière série comme `buildFreshProgress` le fait déjà à l'ouverture. "Recommencer"
(`handleRestart`) remet la progression à zéro mais ne retire JAMAIS un exercice ajouté à la volée —
reconstruit désormais depuis la liste combinée, pas seulement `session.strengthExercises`.

**⚠️ `isDraftUsable()` (`strength-log-types.ts`) devait tolérer un brouillon plus long que la base**
— la sauvegarde locale automatique (voir "Suivi en direct — pause/reprise..." plus haut) comparait
jusqu'ici le brouillon à la séance actuelle par ÉGALITÉ stricte de longueur/noms : un exercice ajouté
en direct puis une fermeture accidentelle de l'onglet aurait fait échouer cette comparaison (le
brouillon a plus d'exercices que `session.strengthExercises` seul) et perdu l'exercice ajouté à la
restauration. Changé en comparaison de PRÉFIXE : le brouillon est utilisable si ses N premiers noms
(N = nombre d'exercices de la base actuelle) correspondent exactement, qu'il en porte ou non davantage
ensuite — une séance réellement régénérée (noms différents dès la base) reste correctement rejetée,
comme avant. `StrengthSessionDraft` porte désormais `manualExercises` à côté de `progress`, pour
restaurer aussi les exercices ajoutés (pas seulement leur progression).

Tests (`strength-log-types.test.ts`, `isDraftUsable` : 1 test existant réécrit pour la nouvelle
sémantique de préfixe — "rejette un brouillon avec MOINS d'exercices" remplace l'ancien "longueur
différente" trop strict — + 2 nouveaux pour le cas superset/préfixe divergent) — 910/910 au total,
tsc/eslint/build clean.

## Webhook enrichi : compliance plan/zones/intervalles calculée à l'ingestion, pas seulement au clic

Retour utilisateur : "L'ia lorsqu'il analyse les sorties doit regarder les intervals, le contenu de
la session et pas seulement les indicateurs, il doit vérifier la compliance entre le plan, les
zones demandées et ce qui a été réalisé par l'athlète." Diagnostic mené par investigation (relecture
croisée de `ride-analysis-flow.ts`/`use-ride-analysis.ts`/`interval-adherence-types.ts` face à cette
demande) avant tout code, pour vérifier si CLAUDE.md décrivait déjà cette fonctionnalité (section
"Analyse de sortie : respect des intervalles (réalisé vs prévu)", plus haut) sans qu'elle couvre
réellement le cas en question :

**Le mécanisme existait déjà et fonctionnait correctement pour deux chemins sur trois** —
(1) tout clic manuel "Analyser"/"Régénérer" dans le Journal (n'importe quelle date d'activité),
(2) l'analyse auto-déclenchée de la sortie du JOUR MÊME dans Coach > Aujourd'hui (voir "Coach : un
seul onglet 'Aujourd'hui'" plus haut) — les deux passent par le chemin client complet
(`use-ride-analysis.ts`), qui calcule déjà `plannedWorkout`/`intervalAdherence` correctement.

**Le vrai trou** : une sortie auto-analysée par le webhook Intervals.icu (`/api/intervals/webhook`,
chantier B2) pour n'importe quel jour AUTRE qu'aujourd'hui restait bloquée à vie sur l'analyse
"légère" documentée dans son propre commentaire d'en-tête (`plannedWorkout: null,
intervalAdherence: null` hardcodés, portée volontairement réduite en attendant que l'app OAuth soit
approuvée — voir "Chantier B2" plus haut) — jamais mise à niveau automatiquement, sauf clic manuel
"Régénérer" dans le Journal. Or le webhook tourne précisément pour que l'athlète n'ait PAS à ouvrir
l'app.

**Décision utilisateur (`AskUserQuestion`, 3 options)** : "Webhook enrichi" retenue — calculer la
comparaison aux zones DIRECTEMENT dans la route webhook (Admin SDK), plutôt qu'un auto-upgrade
client borné au moment où le Journal est ouvert, ou ne rien changer.

**`findPlannedWorkoutForDateAdmin()`** (`src/app/api/intervals/webhook/route.ts`) — équivalent Admin
SDK exact de `findPlannedWorkoutForDate` (`use-ride-analysis.ts`) : mêmes deux sources dans le même
ordre (`workoutProposals/{date}` puis `trainingPlans` actif → `sampleSessions` datée ce jour,
cycling only), juste réécrite en lectures `db.doc()/db.collection().where()` (Admin SDK) plutôt que
`useDoc`/`getDoc` (client) — jamais une deuxième logique qui pourrait diverger de l'originale,
seulement une réécriture du transport de lecture. `parseStructuredWorkoutProfile()`
(`plan-calendar-types.ts`) et `computeIntervalAdherence()` (`interval-adherence-types.ts`) sont
réutilisées telles quelles (toutes deux pures, sans `'use client'`/`'use server'`, déjà importables
tel quel dans une Route Handler) — aucune réimplémentation de la logique de découpage/comparaison.

**Coût réseau additionnel gardé minimal** — le fetch `getActivityStreams()` (watts SEUL, jamais
heartrate/cadence : inutile à `computeIntervalAdherence`, éviterait un appel plus lourd que
nécessaire) n'a lieu QUE si `findPlannedWorkoutForDateAdmin` a effectivement retrouvé une séance
prévue pour cette date — jamais dépensé pour rien sur un jour de repos ou sans plan actif. FTP
réutilisé depuis le `getAthlete()` déjà appelé par cette route pour CTL/ATL/TSB, aucun appel
supplémentaire pour ça.

**Best-effort à chaque étage, comme le reste de cette route** — un échec de lecture du plan
(`workoutProposals`/`trainingPlans`) ou de `getActivityStreams()` (même limite déjà documentée côté
client : une sortie synchronisée depuis Strava peut ne pas avoir de détail seconde par seconde
lisible par Intervals.icu lui-même) dégrade silencieusement vers `plannedWorkout: null,
intervalAdherence: null` — jamais une exception qui ferait échouer le traitement de l'événement
(le garde-fou `try/catch` par événement déjà en place, voir `POST`, reste inchangé et suffisant
comme filet de sécurité final).

**Portée volontairement inchangée pour le reste** — durabilité/découplage cardiaque/zones de FC
(exigent le flux heartrate, jamais fetché ici) et gouverneur de charge interne/budget kJ (exigent
plusieurs semaines de wellness/activités déjà assemblées côté client) restent hors scope de ce
correctif, comme avant : la demande utilisateur portait spécifiquement sur "les intervals... la
compliance entre le plan, les zones demandées et ce qui a été réalisé" — exactement
`plannedWorkout`/`intervalAdherence`, pas une réplication complète du chemin client. Le secret webhook
(`INTERVALS_WEBHOOK_SECRET`) et la garde d'idempotence (`rideAnalyses/{activityId}` déjà existant →
skip) sont inchangés.

Aucun nouveau test (uniquement de l'orchestration Admin SDK/IntervalsService/fonctions pures déjà
testées ailleurs — pas de nouvelle logique pure à isoler) — 910/910 tests inchangés, tsc/eslint/build
clean. Comme documenté pour le reste du chantier B2, invérifiable en direct dans ce sandbox (aucun
accès réseau à Intervals.icu) — à confirmer par l'utilisateur au prochain webhook `ACTIVITY_ANALYZED`
reçu en prod pour une sortie dont le plan a une séance datée ce jour-là.

## Revue externe UX/engine — pièce 1 : vocabulaire des cibles, fit CP implausible, forme figée dans le temps

Retour utilisateur : revue externe complète (observée en live sur l'app, pas sur le code) relevant 8
points P0 — deux anchors de seuil différents (FTP vs CP), un bug %/watts dans l'analyse IA, des
chiffres (TSB/CTL/budget kJ) qui divergent d'un écran à l'autre, un gouverneur qui affiche
"Favorable" malgré des données manquantes, des jours de semaine qui contredisent le calendrier, un
plan qui ne sert pas l'objectif, et du vocabulaire moteur interne qui fuite dans l'UI. Décision
utilisateur (`AskUserQuestion`) : "Phase 1 + 2" (data truth + qualité du plan) de l'ordre
d'implémentation proposé par la revue elle-même.

**Diagnostic mené par LECTURE DU CODE plutôt que par confiance aveugle dans la revue** (qui n'avait
observé que l'UI) — plusieurs affirmations ne résistaient pas à la vérification, d'autres étaient
confirmées mais pour une cause plus précise que celle décrite :

- **Confirmé, cause précise** (§1.2, "%CP" affiché comme si c'était des watts) — `computeIntervalAdherence`/
  `formatIntervalAdherence` (déjà en place) séparent déjà correctement %FTP et watts dans l'encart
  chiffré "Respect des intervalles" ; ce n'est PAS là que ça casse. La vraie fuite : `coach-context.ts`
  cite la puissance critique (CP/W′) comme un chiffre réel de plus dans le bloc "CHARGE
  D'ENTRAÎNEMENT ACTUELLE" envoyé à CHAQUE flow coach (`dailyWorkoutRecommendation`/`planWeekSessions`/
  `rideAnalysis`...), sans jamais préciser qu'elle est purement informative — rien n'empêchait le
  modèle de reformuler une cible de séance en "% de CP" en texte libre (titre/rationale) alors que
  `STRUCTURED_WORKOUT_SYNTAX` force déjà le script lui-même en %FTP strict. Le parseur ne voit jamais
  ce texte libre, donc l'incohérence n'était visible qu'à l'écran.
- **Confirmé, cause précise** (§1.6, jours de semaine fictifs) — `planWeekSessions`
  (`plan-week-sessions-flow.ts`) est le SEUL flow qui génère plusieurs séances pour une semaine entière
  AVANT que les dates ne soient attribuées (`assignSessionDates`/`assignSessionDatesByAvailability`
  tournent APRÈS coup, par bin-packing sur la durée — jamais une décision du modèle, voir
  `training-plan-types.ts`). Le modèle n'a donc structurellement aucune information sur le jour
  calendaire qu'une séance occupera au moment où il rédige son titre ; rien dans son prompt ne lui
  interdisait de nommer un jour par habitude stylistique — garantissant un jour fictif dès qu'il le
  fait.
- **Confirmé, cause précise** (§1.3, forme "actuelle" qui ne l'est plus) — `rideAnalysis`
  (`ride-analysis-flow.ts`) composait son `effortContext` en citant le CTL/ATL/TSB sous le libellé
  "forme ACTUELLE de l'athlète" — correct au moment de la génération, mais une analyse peut être lue
  bien après (régénération tardive depuis le Journal, ou le webhook qui l'auto-génère pour un jour
  différent d'aujourd'hui, voir le chantier "Webhook enrichi" juste au-dessus) : le texte généré
  n'était jamais rattaché à la date de LA SORTIE, donc se lisait comme "mon état en ce moment" même
  des semaines plus tard.
- **Confirmé mais surestimé** (§1.1, fit CP implausible) — `fitCriticalPower()`
  (`criticalPower.ts`) ne dégradait vers `null` QUE pour un fit dégénéré (CP/W′ négatifs) — jamais
  pour un fit mathématiquement valide mais physiologiquement absurde (l'exemple concret de la revue :
  CP 27% sous la FTP, W′ 55,6 kJ — très au-dessus de ce qu'un profil humain plausible produit). Avec
  seulement 2-3 records perso en entrée, la régression est très sensible au bruit. Corrigé par une
  plage de plausibilité sur le W′ — mais PAS en retirant le modèle CP/W′ lui-même (contrairement à ce
  que l'intitulé "two different threshold anchors" suggérait) : FTP reste l'ancre pour TOUTE
  prescription (structuredWorkout, %FTP), CP reste un signal informatif distinct
  (`riegel-prefer-critical-power-side-cycling`), les deux coexistent délibérément déjà — le vrai bug
  n'était pas la coexistence des deux ancres, c'était un fit non borné et une fuite de vocabulaire
  (voir §1.2 ci-dessus).
- **Ne résiste pas à la vérification** (§1.5, "le budget kJ/kg est une erreur de catégorie, à
  retirer") — relecture complète de `domain/cycling/metrics/kj.ts`/`use-kj-budget.ts`/
  `kj-budget-widget.tsx` : le modèle est DÉJÀ en kJ/kg (jamais en kJ bruts, corrigé lors d'un chantier
  antérieur — voir le commentaire de tête de `load-types.ts`), les paliers de durabilité sont DÉJÀ
  traités comme des plafonds de référence et explicitement affichés comme tels dans le widget
  ("plafond, pas une cible"), et `computeTargetKJPerKg()` est déjà documentée comme "une suggestion
  que l'athlète peut ignorer — jamais une prescription automatique". Retirer cette fonctionnalité sur
  la base d'une revue qui n'avait vu que l'UI aurait détruit un module déjà correctement sourcé et
  disciplinée. Le SEUL écart réel trouvé : la formulation du hint du gouverneur ("Le budget kJ peut
  augmenter") sonnait comme une cible à atteindre, contredisant la discipline que le reste du module
  respecte déjà — corrigé en alignant le texte ("Marge pour une progression graduelle"), sans toucher
  au calcul.
- **Nécessite une reproduction live pour aller plus loin** (§1.4, gouverneur "Favorable" malgré des
  données manquantes) — `signalLabel()` (`governor-widget.tsx`) rend déjà "N/D" pour un signal `null`
  ; la contradiction vue par la revue (Sommeil/HRV "—" sur un écran, "Favorable"/"Neutre" sur un
  autre) est plus probablement deux calculs légitimement différents (le signal de TENDANCE du
  gouverneur vs le score de readiness ponctuel du jour, voir "Readiness : intégration HRV/FC repos"
  plus haut) qu'un défaut au niveau du signal manquant lui-même — non corrigé dans cette pièce, pas
  assez de preuve pour cibler un fichier précis sans une capture d'écran réelle à l'appui.

**Correctifs livrés** :
- **`session-generation-guardrails.ts`** (nouveau, fichier plain comme `on-bike-fueling-guidance.ts`/
  `home-trainer-adaptation.ts`) — `SESSION_TARGET_VOCABULARY_GUIDANCE` (interdit "% CP" en lien avec
  une cible de séance, rappelle que CP reste informatif) et `NO_WEEKDAY_IN_SESSION_TEXT_GUIDANCE`
  (interdit un jour de semaine dans le titre/rationale). Interpolées dans `plan-week-sessions-flow.ts`
  (les deux) et `daily-workout-recommendation-flow.ts` (vocabulaire seulement — "aujourd'hui" porte
  déjà une date connue, le risque de jour fictif y est structurellement plus faible).
  `adjust-session-location-flow.ts` n'a pas été touché : il ne charge aucun coachContext (donc jamais
  de citation CP) et ne touche jamais au titre que pour retirer une référence à l'ancien lieu.
- **`coach-context.ts`** — la ligne citant la CP porte désormais explicitement "(signal informatif
  sur la forme — jamais la référence pour exprimer une cible de séance, qui reste toujours en %FTP)" ;
  `governorStatusLabel()`'s cas `'vert'` et `governor-widget.tsx`'s hint reformulés pour ne plus
  sonner comme une cible à atteindre (voir §1.5 ci-dessus).
- **`criticalPower.ts`** — `fitCriticalPower()` rejette désormais un W′ hors de `[3000, 40000]` J
  (plage produit/UX documentée comme telle, PAS une valeur sourcée de la littérature — même statut
  que `SEVERE_WIND_THRESHOLD_KMH`/`READINESS_TREND_FULL_SWING_PCT`), dégradant vers `null` comme les
  autres cas dégénérés déjà en place (masque la tuile CP plutôt qu'afficher un chiffre absurde).
- **`ride-analysis-flow.ts`** — le bloc "FORME DE L'ATHLÈTE" cite désormais explicitement la date de
  LA SORTIE ("AU MOMENT DE CETTE SORTIE (2026-10-06), PAS 'actuellement'"), et `effortContext` est
  réancré dans son schéma pour ne jamais décrire la forme "en ce moment" sans la rattacher à cette
  date — l'analyse d'une sortie lue des semaines après sa génération ne devrait plus se lire comme un
  état présent.
- **`stripWeekdayMentions()`** (`training-plan-types.ts`, pur/testé) — filet de sécurité
  déterministe EN PLUS de la règle de prompt ci-dessus, même discipline que le retry S05 ("une
  instruction de prompt seule reste une préférence que le modèle peut ignorer, jamais une garantie" —
  voir "Musculation : retry côté code" plus haut) : retire un jour de semaine isolé par un séparateur
  usuel (tiret/deux-points/virgule) en fin ou en tête de titre, ex. "Seuil aérobie — Jeudi" →
  "Seuil aérobie". Limite honnête documentée : un jour mentionné EN LIGNE sans séparateur ("Séance du
  jeudi") n'est pas détecté, pour ne jamais risquer de mutiler une construction de phrase normale.
  Appliqué dans `use-generate-week-sessions.ts` juste après réception des séances générées, avant
  l'attribution des dates.
- **Déduplication incidente** (`governor-widget.tsx`/`/cycling/governor/page.tsx`) — `STATUS_META`/
  `signalDot`/`signalLabel` étaient dupliqués à l'identique entre le widget et sa page détail,
  exactement le genre de "deux sources qui peuvent diverger" que la revue dénonce comme principe
  général (§0, "one source of truth for every number") — exporté une seule fois depuis le widget,
  importé par la page détail, plus de deuxième copie à maintenir en synchro manuellement.

**Reste de "Phase 1 + 2", pas encore traité dans cette pièce** : §1.7 (dédoublonnage des activités/
réimport Strava), §1.8 (le plan ne sert pas l'objectif — test FTP forcé, couverture des priorités
sprint/grimpe, cohérence phases/durée), §1.9 (dédoublonnage de la mémoire coach). Chacun touche une
surface plus large (ingestion d'activités, générateur de plan, extraction de mémoire) — volontairement
scindés en pièces séparées plutôt que risqués dans la même PR.

Tests (`criticalPower.test.ts`, 1 nouveau pour le fit implausible ; `training-plan-types.test.ts`, 6
nouveaux pour `stripWeekdayMentions`) — 917/917 au total, tsc/eslint/build clean. Comme pour les
correctifs de prompt précédents, invérifiable en direct dans ce sandbox pour la partie prompt (pas
d'`ANTHROPIC_API_KEY`) — à confirmer par l'utilisateur à la prochaine génération d'une semaine de
plan ou d'une analyse de sortie.

## Revue externe UX/engine — pièce 2 : mémoire coach quasi-dupliquée, pollution muscu→Strava→Intervals.icu

Retour utilisateur : suite de la pièce 1 ci-dessus — §1.9 (mémoire coach dupliquée) et une tranche
sourcée de §1.7 (ingestion d'activités).

**§1.9, confirmé** — `add_remembered_fact` (`use-coach-chat.ts`) écrivait via `arrayUnion(fact.trim())`,
qui ne dédoublonne que des chaînes EXACTEMENT identiques. Le modèle reformule souvent le même fait
légèrement différemment d'un tour de conversation à l'autre ("Dort environ 7h par nuit" vs "L'athlète
dort en moyenne 7 heures par nuit") — `arrayUnion` ne reconnaît jamais ça comme un doublon,
confirmant exactement "'Faits retenus' holds the same fact 3 times".

**`normalizeFactForDedup()`/`isDuplicateFact()`** (`coach-chat-types.ts`, purs/testés) — normalisation
mécanique (minuscules, accents retirés, espaces réduits, ponctuation de fin retirée) et comparaison
contre les faits déjà en mémoire. Volontairement PAS une similarité sémantique/par embedding (aucune
infra d'embedding dans cette app, coûterait un appel réseau supplémentaire pour un geste qui doit
rester instantané) — seulement les quasi-doublons mécaniques, le cas le plus fréquent en pratique.
`executeToolCall` (`use-coach-chat.ts`) vérifie désormais `isDuplicateFact(fact, ctx.existingFacts)`
avant d'écrire ; un doublon détecté renvoie un `tool_result` honnête ("déjà enregistré") plutôt
qu'une écriture silencieuse — jamais présenté comme une erreur côté Stella.

**§1.7, tranche sourcée** — "Strava-tagged entries with only a date for a title and no distance/
duration (likely re-imported strength sessions) add load." Root cause confirmée en relisant le
propre code de l'app : `use-strava-log-export.ts`/`strava-api.ts` (chantier "Publication Strava",
voir plus haut) exporte une séance muscu vers Strava avec `sport_type: 'WeightTraining'`. Un athlète
dont le compte Strava est LUI-MÊME configuré pour auto-synchroniser vers Intervals.icu (une
configuration côté Strava/Intervals.icu, entièrement hors du contrôle de cette app) verrait donc
cette séance muscu réapparaître comme une "vraie" activité Intervals.icu — sans distance, typée
"WeightTraining" — et jusqu'ici `use-governor.ts` n'appliquait AUCUN filtre de type d'activité :
cette entrée polluerait silencieusement le RPE/feelings/charge d'entraînement du gouverneur, un
construct explicitement cycliste (zones de puissance Coggan, %FTP).

**`isReimportedStrengthActivityType()`** (`intervals-api.ts`, pur/testé) — ⚠️ **tentative initiale
abandonnée en cours de route, documentée pour ne pas la retenter** : une première version tentait une
liste BLANCHE par motif (`/ride/i` sur `activity.type`, même idiome que `getAthlete()` pour
`sportSettings.types`) — cassait immédiatement un cas déjà couvert par ce projet :
`summarizeRecentSessions` a un test existant avec `type: 'Race'` (une course cycliste réelle, avec
`icu_intensity` renseigné) qui ne contient jamais "ride" dans son type. Sans accès réseau à
Intervals.icu depuis ce sandbox pour vérifier la vraie taxonomie de types (courses, disciplines
vélo diverses...), une liste blanche risquait d'exclure à tort de vraies sorties/courses — un faux
positif bien plus coûteux que le faux négatif (une activité non-vélo rare qui passe au travers)
qu'une liste noire laisserait filer. Corrigé en liste NOIRE minimale, un seul type aujourd'hui
(`type === 'WeightTraining'`) — le seul dont ce projet a une preuve directe, lue dans son propre
code plutôt que deviné. Appliqué dans `use-governor.ts` (filtre en tête de son `useMemo`, avant la
construction de toute série) — **volontairement PAS appliqué à `summarizeRecentSessions`**
(`daily-workout-types.ts`) : une tentative y a été faite puis retirée pour la même raison (casser le
test `Race` existant), et son besoin réel y est moins net (le type y est déjà transmis au modèle en
clair dans le prompt, qui peut donc déjà distinguer une séance muscu d'une sortie vélo lui-même).

**Hors scope de cette pièce, consciemment** — la "vraie" duplication de niveau Intervals.icu que la
revue a vue ("samedi 26 septembre" apparaissant deux fois) et l'icône vélo affichée pour une course à
pied dans le Journal (`rides-journal-tab.tsx`) ne sont pas corrigées ici : la première dépend de ce
qu'Intervals.icu renvoie réellement (invérifiable sans accès réseau) et pourrait être un vrai doublon
côté Intervals.icu lui-même, pas forcément un bug de cette app ; la seconde demanderait la même
classification de type que celle qui vient d'être abandonnée pour cause de données insuffisantes —
mieux vaut laisser l'icône actuelle (générique, jamais fausse de façon trompeuse pour une décision)
que de deviner une deuxième fois.

Tests (`coach-chat-types.test.ts`, 5 nouveaux pour `normalizeFactForDedup`/`isDuplicateFact` ;
`intervals-api.test.ts`, 3 nouveaux pour `isReimportedStrengthActivityType`, dont un qui vérifie
explicitement qu'une course cycliste typée `Race` n'est jamais exclue) — 925/925 au total, tsc/
eslint/build clean.

## Revue externe UX/engine — pièce 3 : le plan ne sert pas l'objectif (§1.8)

Dernier point P0 de la revue externe (§1.8, "Phase 1 + 2" déjà choisie par l'utilisateur) : pas de
test FTP jamais programmé pour un objectif qui en dépend, des priorités affichées (sprint, grimpe)
qui n'orientent jamais réellement le contenu des semaines, une arithmétique phases/semaines qui peut
ne pas correspondre, et un `summary` qui peut qualifier la progression de "réaliste" sans jamais
mentionner un CTL qui a pourtant baissé. Décision utilisateur (`AskUserQuestion`) : **"Prompt nudges
+ deterministic test-week guarantee"** — même leçon que la boucle de retry S05 ("une instruction de
prompt seule reste une préférence que le modèle peut ignorer, jamais une garantie") appliquée ici
spécifiquement au test FTP, le reste restant du texte de prompt.

**Diagnostic avant code** — lecture complète de `training-plan-generation-flow.ts` et de
`CoachContextGoal` (`coach-context.ts`) : `trainingPlanGeneration` ne génère QUE `phase`/`focus`/
`targetWeeklyMinutes`/`notes?`/`targetStrengthMinutes?` par semaine (jamais le contenu d'une séance,
voir `planWeekSessions` pour ça) ; `goal.targetOutcome` est du texte libre, sans AUCUN champ
structuré ("type d'objectif", "disciplines prioritaires") pour accrocher une décision déterministe
du genre "cet objectif a besoin d'un test FTP". Détecter ça depuis le texte libre aurait exigé du
keyword-matching fragile — exactement le genre de pari que ce projet vient de refuser une fois dans
cette même revue (§1.7, la tentative de liste blanche abandonnée pour `isReimportedStrengthActivityType`,
voir pièce 2 ci-dessus) : un faux négatif (le mot-clé choisi ne matche pas une formulation plausible)
coûterait exactement le bug déjà signalé — aucun test jamais programmé.

**`flagFtpTestWeek()`** (`training-plan-types.ts`, pur/testé) — règle déterministe volontairement
AGNOSTIQUE du type d'objectif plutôt que dépendante d'un texte à deviner : CHAQUE plan assez long
pour avoir une vraie semaine `base`/`build` reçoit un repère FTP à jour recommandé sur la plus
précoce d'entre elles — recommandé que l'objectif soit explicitement un test de seuil ou non, parce
que TOUTES les prescriptions %FTP du reste du plan (`structuredWorkout`, via `planWeekSessions`
comme `dailyWorkoutRecommendation`) dépendent de cette seule référence. Jamais posé sur une semaine
`taper`/`recovery` (un effort maximal n'a pas sa place dans une semaine pensée pour réduire la
charge) ; absent du plan entier si aucune semaine `base`/`build` n'existe (plan très court, tout en
taper/peak). Un seul test par plan, jamais répété — l'app ne suit de toute façon aucun historique de
date de test FTP (voir la page détail FTP, "pas encore d'historique suivi"), donc pas de moyen
honnête de savoir si un test a déjà eu lieu récemment pour en réclamer un second plus tard. Posé en
DEUX formes à la fois — `recommendedFtpTest?: boolean` (flag structuré, pour un futur affichage
dédié) ET un texte ajouté à `notes` (déjà affiché par `training-plan-tab.tsx`, donc visible
immédiatement sans aucun changement d'UI) — jamais seulement l'un des deux. Appelé dans
`use-training-plan.ts`'s `generate()` juste après `mergePlanWeeks()`, donc sur CHAQUE plan nouvellement
créé, indépendamment de l'obéissance du modèle au prompt.

**Prompt nudges, pour les trois autres sous-points** (`training-plan-generation-flow.ts`, "Principes
de périodisation") — trois règles ajoutées :
- **Spécificité de l'objectif** : si `OBJECTIF` mentionne des exigences concrètes (sprint, grimpe,
  rouler en groupe, un format d'épreuve précis...), au moins les semaines `build`/`peak` doivent le
  refléter explicitement dans leur `focus` — jamais un vocabulaire générique de périodisation qui
  conviendrait à n'importe quel objectif. Explicitement motivé : c'est ce `focus` que
  `planWeekSessions` lit ensuite pour composer les séances types — une spécificité jamais mentionnée
  ici ne se traduira jamais en contenu concret plus tard.
- **Cohérence arithmétique** : si `summary`/`warnings` décrivent le plan en nombre de semaines par
  phase, vérifier que la somme correspond EXACTEMENT à `weekCount` avant de répondre — jamais une
  description qui ne colle pas au tableau `weeks` réellement renvoyé. Portée volontairement limitée
  au texte du prompt — `mergePlanWeeks()` gère déjà sainement un décompte réellement incohérent côté
  modèle (contenu en trop ignoré, semaine manquante remplacée par un défaut sûr, voir son propre
  commentaire de tête, déjà en place avant ce chantier) : le risque ici est un TEXTE qui ne décrit pas
  fidèlement le VRAI tableau, pas une vraie désynchronisation de longueur de tableau.
- **Honnêteté face aux données réelles** : si le CTL fourni a visiblement baissé récemment, si le TSB
  est très négatif, ou si le gouverneur est dégradé, `summary` doit le dire explicitement plutôt que
  de qualifier la progression de "réaliste"/"crédible" sans mentionner ce signal contraire — jamais
  une évaluation positive qui contredit silencieusement les chiffres fournis.

Tests (`training-plan-types.test.ts`, 5 nouveaux pour `flagFtpTestWeek` — semaine la plus précoce
base/build flaggée, préférence pour la première semaine éligible même si c'est une build, note
existante complétée plutôt qu'écrasée, aucun flag sur un plan tout taper/recovery, un seul flag même
sur un plan long multi-phases) — 930/930 au total, tsc/eslint/build clean. Comme pour les correctifs
de prompt précédents de cette même revue, les trois nudges restent invérifiables en direct dans ce
sandbox (pas d'`ANTHROPIC_API_KEY`) — seul `flagFtpTestWeek()` est garanti par construction, le reste
à confirmer par l'utilisateur à la prochaine génération réelle d'un plan.

## Revue externe UX/engine — pièce 4 : fermeture des écarts Phase 1+2 (§1.2, §1.3, §1.4, §1.7)

Avant d'attaquer la refonte IA/visuelle (deux nouveaux briefs : `LifeCycle_Pro_UX_Engine_Review.md`
— le document source complet derrière les pièces 1 à 4, jamais lu en entier avant cette pièce,
seulement paraphrasé depuis des captures d'écran — et `LifeCycle_Pro_UI_Spec.md`/
`lifecycle-ui-reference.html`, la couche visuelle), décision utilisateur (`AskUserQuestion`) :
fermer d'abord les quatre écarts explicitement laissés ouverts dans les pièces 1-3 (§1.2 bug %→watts
dans l'analyse IA, §1.3 cohérence des métriques entre écrans, §1.4 gouverneur "Favorable" malgré des
données manquantes, §1.7 dédoublonnage d'activités au-delà du filtre WeightTraining) — "la nouvelle
IA ne ferait que réafficher les mêmes contradictions sur une mise en page plus jolie sinon."

**§1.2 — "3×4 min à 135–145% CP" devenait "145 W dans la plage prescrite (135–145 W cible)"** —
root cause confirmée en lisant `ride-analysis-flow.ts` : la ligne "SÉANCE PRÉVUE CE JOUR-LÀ"
interpolait le script "workout builder" BRUT (des lignes `"- 4min 135-145%"`) directement dans le
prompt, laissant au modèle le soin de convertir lui-même %FTP→watts — jamais garanti correct, et le
texte final ne distingue plus "ce qui était un pourcentage" de "ce qui est un vrai watt". Contraste
avec `intervalAdherence` (le réalisé), déjà résolu en watts réels par `computeIntervalAdherence`
avant d'entrer dans le prompt — seul le PRÉVU manquait cette discipline. **`formatPlannedWorkout()`**
(nouvelle fonction privée, même fichier) réutilise `parseStructuredWorkoutProfile`
(`plan-calendar-types.ts`, déjà pur/partagé) pour résoudre chaque étape en watts réels AVANT la
construction du prompt — `athlete.ftp` (déjà fourni) donne la conversion ; sans FTP connue, affiche
le % mais TOUJOURS suffixé "% FTP" explicitement, jamais un nombre nu. Script illisible/vide → titre/
durée seuls, jamais le texte brut ambigu en repli. Règle de prompt renforcée en complément : "cite
UNIQUEMENT les watts et pourcentages déjà calculés... ne convertis JAMAIS toi-même un pourcentage en
watts." Un seul point de correction, hérité par les deux appelants (`use-ride-analysis.ts` côté
client ET `/api/intervals/webhook` côté Admin SDK) puisque le formatage vit dans le flow lui-même.

**§1.3 — "TSB +6.0, +4.1, +4 et −17.9 selon l'écran"** — audit : `useAthlete()`/`useFitnessChart()`
sont TOUS deux adossés à un seul `useIntervalsContext()` partagé (un seul fetch par sync, aucune
lecture indépendante par composant) et la formule `ctl - atl` est identique partout (vérifié par
grep) — la divergence n'est donc PAS une deuxième formule qui aurait dérivé, c'est un texte IA
PERSISTÉ qui cite un chiffre en dur et n'est JAMAIS retouché après coup. Deux occurrences confirmées
dans `training-plan-tab.tsx` :
- **`activePlan.warnings[]`** (généré une fois par `trainingPlanGeneration` à la création du plan,
  pouvant citer un TSB/CTL réel de l'époque) n'était JAMAIS mis à jour par aucune recalibration
  suivante (`use-recalibrate-plan.ts` n'écrit QUE `recalibrations[]`, jamais `warnings`) — un plan
  vieux de plusieurs semaines affichait donc pour toujours son warning de création ("TSB très négatif
  (-17.9)...") via `PlanAttentionBadge`, même si le TSB réel était redevenu +4 à +6 depuis. Corrigé :
  dès qu'au moins une recalibration a tourné, ses propres `risks[]` (recalculés à CETTE date, déjà
  horodatés dans le Journal du plan) remplacent ENTIÈREMENT les warnings de création — jamais les
  deux empilés — même patron déjà en place pour `currentVerdict`/`recommendation` (préférer la
  dernière recalibration, repli sur la création si aucune n'a encore eu lieu).
- **"Pourquoi ce plan ?"** (`activePlan.summary`/`activePlan.reasons`) cite lui aussi des chiffres de
  création sans AUCUN horodatage visible — corrigé en ajoutant "Plan créé la semaine du {startDate}"
  juste au-dessus, pour qu'un lecteur ne le lise jamais comme "la forme actuelle" (même discipline
  déjà appliquée à `rideAnalysis`'s effortContext en pièce 1).

**§1.4 — gouverneur "Favorable" malgré Sommeil/HRV "—"** — `computeInternalLoadStatus()` n'exige que
2 signaux connus sur 6 pour se prononcer (comportement INCHANGÉ, volontairement — reconcevoir le
seuil de décision risquerait de contredire le raisonnement déjà soigneusement sourcé de ce module,
sans le valider en direct). Le vrai trou : ce seuil n'était jamais communiqué nulle part — "🟢
Favorable" se lisait comme un vote unanime des 6 signaux plutôt que comme ce qu'il est réellement
(une majorité parmi ceux qui sont connus). **`GovernorResult.knownSignalsCount`/`totalSignalsCount`**
(nouveaux champs, `use-governor.ts`) exposent ce compte sans toucher à la logique de décision ;
affiché à côté du verdict ("Favorable · 3/6 signaux connus") dans `GovernorWidget` ET sa page détail
(`/cycling/governor`), avec un paragraphe explicite dans "Méthode de calcul" sur ce que ce compte
veut dire. Portée volontairement limitée à l'UI : ne propage pas ce compte dans `buildCoachContext()`
(aurait exigé de threader un nouveau paramètre dans les ~8 appelants qui construisent déjà ce
contexte) — le bug concret observé par la revue était une contradiction VISUELLE sur un écran, pas
une citation IA erronée.

**§1.7 — doublons d'activités ("samedi 26 septembre" deux fois, entrées Strava sans distance/durée,
icône vélo sur une course à pied)** — deux correctifs, l'un structurel, l'autre cosmétique :
- **`dedupeActivities()`** (`intervals-api.ts`, pur/testé) collabse deux activités dont le DÉPART est
  à moins de 5 minutes d'écart ET dont la durée concorde à 10% près (ou dont l'une des deux n'a
  carrément aucune durée — exactement le cas "titre = une date, sans distance ni durée" cité par la
  revue), en gardant celle qui porte le plus de données réelles (distance/durée). Volontairement
  PAS basé sur la seule proximité de durée (le "3 sorties ~35min le même jour" de la revue) : exiger
  AUSSI un départ proche évite de fusionner à tort des sorties séquentielles distinctes, qui ne
  partagent presque jamais un départ à 5 minutes d'écart — un faux positif (perdre de vraies données)
  serait bien pire qu'un doublon affiché deux fois. Aucun champ `strava_id`/équivalent n'existe dans
  ce projet pour tracer un réimport avec certitude (même limite network-blocked que documentée
  partout ailleurs dans ce fichier) — ceci dédoublonne donc ce qui est OBSERVABLEMENT redondant dans
  la liste déjà reçue, quelle qu'en soit la cause, plutôt que de deviner laquelle. Appliqué UNE SEULE
  FOIS dans `IntervalsProvider.fetchReads()` (`use-intervals.tsx`) — tout consommateur de
  `useActivities()` (Journal, recalibration/volume hebdo, séances récentes, gouverneur...) en hérite
  sans changement de son propre code, même discipline que `bestAverageWatts`/`feelToScore`.
- **Icône vélo sur une course à pied** (`rides-journal-tab.tsx`) — liste BLANCHE volontairement
  étroite (`Run`/`VirtualRun`/`TrailRun`) plutôt qu'une classification exhaustive : contrairement à
  `isReimportedStrengthActivityType` (qui filtre une vraie donnée du gouverneur), un mauvais choix
  d'icône n'a ICI aucune conséquence sur un calcul — le risque d'un faux négatif (une variante de
  course non listée garde l'icône vélo) est purement cosmétique, jamais un "deviner" qui pourrait
  corrompre un chiffre.
- **"Les sorties hors-plan comptent déjà dans le volume réalisé"** — vérifié plutôt que corrigé :
  `computeActualWeeklyMinutes()` (`training-plan-types.ts`) somme déjà TOUTES les activités dans la
  plage de dates de la semaine, sans filtrer par "rapprochée d'une séance prévue" — l'exemple de la
  revue ("65% réalisé malgré une course et une sortie Zwift") n'est donc pas reproductible depuis la
  lecture du code tel qu'il est aujourd'hui ; plausiblement expliqué par le bug de doublons ci-dessus
  (sous-comptage si une activité réelle était masquée par un doublon) plutôt que par un filtre
  manquant. Aucun changement fait ici faute de cause confirmable.

Tests (`intervals-api.test.ts`, 5 nouveaux pour `dedupeActivities`) — 935/935 au total, tsc/eslint/
build clean. Comme pour les correctifs de prompt précédents, §1.2 reste invérifiable en direct sans
`ANTHROPIC_API_KEY` ; §1.3/§1.4/§1.7 sont vérifiables statiquement (logique pure testée, ou lecture de
code croisée contre l'évidence de la revue) mais pas reproductibles avec les données réelles de
l'athlète qui a motivé la revue, network-blocked depuis ce sandbox comme documenté partout ailleurs
dans ce fichier.

## Refonte UI/IA — chantier en 6 étapes (LifeCycle_Pro_UX_Engine_Review.md §3-4 + LifeCycle_Pro_UI_Spec.md)

Deux nouveaux briefs reçus après la pièce 4 ci-dessus : `LifeCycle_Pro_UX_Engine_Review.md` (le
document source complet des 4 pièces précédentes — jamais lu en entier avant cette étape, seulement
paraphrasé depuis des extraits), dont les Phases 4 ("IA & navigation", §3.1-3.3) et 5 ("écrans de
détail", §3.4-3.6 + §4 polish visuel) restaient ouvertes ; et `LifeCycle_Pro_UI_Spec.md`/
`lifecycle-ui-reference.html`, la couche visuelle à reconstruire avec la stack existante (Next.js/
Tailwind/shadcn, Space Grotesk + JetBrains Mono). Deux décisions utilisateur (`AskUserQuestion`,
après lecture du companion doc demandée explicitement avant de trancher) :
1. **Adopter l'IA à 3 destinations du §3.1** (Aujourd'hui/Plan/Activités) — fusionne Cyclisme dans
   Aujourd'hui, sort Plan de son Sheet vers sa propre page, regroupe Journal+détail+graphes dans
   Activités. Renverse consciemment trois décisions prises plus tôt dans ce même fichier (nav réduite
   à 2 items, Plan derrière un Sheet, Cyclisme page données séparée) — assumé, sur la base du
   raisonnement écrit du reviewer plutôt qu'une simple préférence esthétique.
2. **Un PR par étape**, dans l'ordre d'implémentation donné par le brief UI lui-même (§7) : 1) tokens/
   typographie, 2) AppShell + nav + Stella, 3) Aujourd'hui, 4) Plan, 5) graphes + Activités, 6)
   Réglages/états/dark-mode/mobile + checklist d'acceptation (§8).

### Étape 1 — Tokens de design + échelle de rayons

**Valeurs recalculées depuis les hex AUTORITAIRES de `lifecycle-ui-reference.html`** (pas l'arrondi
HSL donné à la main dans le texte du brief, qui diverge légèrement de ses propres hex — ex. brief
"60 18% 96%" vs hex #F7F7F3 recalculé = "60 20% 96%") : `--background`/`--foreground`/`--card`/
`--border`/`--muted`/`--muted-foreground`/`--primary`/`--primary-foreground`/`--secondary`/`--accent`
remplacés dans `globals.css` (`:root` clair + `.dark`), `--radius` 0.875rem→0.75rem (12px, brief §2).
`--destructive` aligné sur le nouveau `--bad` (même famille rouge) plutôt que de garder une deuxième
teinte d'erreur. `--chart-1..5` conservés tels quels pour l'instant (graphes/tags pas encore migrés
vers le nouveau vocabulaire — chantier en cours, voir étape 5).

**Nouveaux tokens sémantiques** (`globals.css` + `tailwind.config.ts theme.extend.colors`, même
patron bare `hsl(var(--x))` que les tokens shadcn existants, pour que `bg-good/10` etc. fonctionnent
pareil que `bg-primary/10`) : `good`/`good-soft` (favorable, dans la cible), `warn`/`warn-soft`
(prudence), `bad`/`bad-soft` (signal rouge UNIQUEMENT), `unknown` (donnée manquante — jamais vert par
défaut), `fitness`/`fatigue`/`form` (CTL/ATL/TSB, pour TOUS les graphes à terme), `z1`-`z7` (zones de
puissance Coggan — même palette partout : profils de séance, légendes, barre de phase, jamais une
deuxième palette). Pas encore CONSOMMÉS par aucun composant à cette étape — juste posés, prêts pour
les étapes 3-5 qui les câbleront.

**`.lc-card`** : `rounded-[18px]` arbitraire → `rounded-2xl` (16px), aligné sur l'échelle de rayons du
brief ("lg 16" pour les cartes) — un seul point de déclaration, toutes les cartes `.lc-card` héritent.

**Portée volontairement limitée à ça** — PAS de balayage `grep -rl 'text-\[1[01]px\]'`/`rounded-lg`
global à cette étape : la checklist d'acceptation du brief (§8, "no text under 12px", "only radii
8/12/16/pill") est explicitement l'affaire de l'étape 6, une fois chaque écran reconstruit — corriger
`performance-bento.tsx` maintenant pour le revoir déplacé/réécrit en étape 3 (fusion dans Aujourd'hui)
aurait été un double travail. `rounded-lg`/`md`/`sm` restent pour l'instant pilotés par `--radius`
(comportement inchangé, juste la valeur nue 12px/10px/8px au lieu de 14px/11.76px/10.16px) — retirer
cet override pour revenir aux tailles Tailwind par défaut (8/12/16/24px, cohérent avec le commentaire
"Échelle de rayons" déjà écrit dans `globals.css` mais jamais vraiment respecté) est noté pour
l'étape 6, un changement qui toucherait visuellement CHAQUE composant de l'app d'un coup — trop
risqué sans revue visuelle écran par écran.

Aucun changement de logique pure — 935/935 tests inchangés, tsc/eslint/build clean. **Non vérifié à
l'écran** (le serveur de dev de ce sandbox échoue sur toute page avec l'erreur de décodage
`favicon.ico` déjà documentée ailleurs dans ce fichier) — à confirmer par l'utilisateur au premier
rendu réel ; risque jugé faible (changement de valeurs de variables CSS uniquement, build Tailwind
réussi, aucun composant encore câblé sur les nouveaux tokens).

### Étape 2 — Nav à 3 destinations, AppShell, panneau Stella

Deux décisions utilisateur (`AskUserQuestion`) ont scopé ce chantier avant tout code : **"Adopt it"**
— adopter l'IA à 3 destinations du brief §3.1 (Aujourd'hui/Plan/Activités) plutôt que les 2 items
(Cyclisme/Coach) en place — et, une fois le code lu et l'ampleur réelle découverte,
**"Do the full combined refactor now"** — faire les deux extractions (Plan → sa propre page ET le
contenu "aujourd'hui" → /cycling) dans la même PR plutôt que par étapes séparées.

**Diagnostic avant d'écrire la moindre ligne** — `training-plan-tab.tsx` (749 lignes) portait déjà à
la fois "Aujourd'hui" (bandeau RPE manquant + `DailyWorkoutTab` + 7 prochains jours) ET toute la
gestion du plan (progression, "Pourquoi ce plan ?", vigilance, grille 12 semaines, prévu/réalisé,
journal des recalibrations) derrière un unique bouton "Plan" qui ouvrait un `Sheet` — un seul
composant, un seul appel `useTrainingPlan()`. Scinder la nav sans scinder ce composant aurait
produit soit une page `/plan` vide/factice, soit une page `/cycling` qui réimporte le même Sheet —
aucune des deux n'aurait été une vraie extraction. D'où la question posée à l'utilisateur plutôt
qu'une improvisation silencieuse.

**Extraction réelle, pas un renommage** :
- **`plan-tab.tsx`** (nouveau) — tout le contenu qui vivait dans le Sheet (formulaire de nouveau
  plan, dialog de disponibilité, carte de progression/"Pourquoi ce plan ?"/vigilance, actions
  Disponibilité/Recalibrer/Nouveau plan/Archiver — désormais inline dans l'en-tête puisqu'il n'y a
  plus de Sheet à déclencher —, `PlanOverviewGrid`/`PlanWeekCalendar`, `PlanAdherenceChart`, le
  journal des recalibrations). Sa propre instance de `useTrainingPlan()` — un deuxième listener
  Firestore indépendant sur `trainingPlans`, même donnée, pas un prop-drilling entre deux routes
  sans ancêtre commun (même pattern déjà en place pour `useGovernor()` ailleurs dans l'app).
- **`src/app/plan/page.tsx`** (nouveau) — route top-level, `PageHeader` category="Entraînement",
  charge `PlanTab` en `next/dynamic` (toute la logique de génération/recalibration IA + la grille
  complète n'a jamais besoin d'exister au premier rendu d'Aujourd'hui).
- **`training-plan-tab.tsx`** (réécrit, nom de fichier/fonction conservés pour ne pas re-churner les
  ~15 commentaires de la base qui y font référence) — réduit au "Plan header" du brief (une ligne
  "Semaine N/T · Phase · J jours avant l'objectif · Voir le plan ›", lien vers `/plan`) +
  `PendingFeedbackBanner`/`DailyWorkoutTab` (inchangés) + `PlanNextSessionsList` (`hideToday`,
  puisque `DailyWorkoutTab` couvre déjà aujourd'hui). Sa propre instance de `useTrainingPlan()`
  également — même raison que ci-dessus, deux routes séparées.
- **`src/app/cycling/page.tsx`** — devient la destination "Aujourd'hui" : rend maintenant
  `<TrainingPlanTab />` juste sous `PerformanceBento`, donc "qu'est-ce que je dois faire aujourd'hui"
  est visible sans aller-retour de nav vers Coach. `TodaysSessionCard`/`useTodaysPlanSession`
  (construits pour exactement ce besoin dans un chantier précédent, voir plus haut "Cyclisme :
  aperçu de la séance prévue") deviennent redondants avec ce que `TrainingPlanTab` affiche
  maintenant directement (titre/durée/profil réels plutôt qu'un simple aperçu read-only) —
  supprimés, aucun autre appelant (confirmé par grep).
- **`src/app/coach/page.tsx`** — devient la destination "Activités" (reste à l'URL `/coach`, trop de
  deep-links existants — `?tab=memory`/`?tab=library`, le bouton flottant Stella, les notifications
  push du chantier B — pour la renommer sans bénéfice réel). `'today'` retiré de `VALID_TABS`
  (`['rides', 'weather', 'memory', 'library']`), son `TabsContent`/`TabsTrigger` supprimés, premier
  onglet par défaut redevenu `'rides'` (Journal). Les deep-links `/coach?tab=journal` trouvés dans
  `push-notifications.ts`/`/api/intervals/webhook/route.ts`/`use-strength-session-analysis.ts`
  (`'journal'` n'a jamais été une valeur valide de `VALID_TABS` — un bug latent préexistant, sans
  rapport avec ce chantier mais corrigé au passage) pointent désormais vers `?tab=rides`.
- **`sidebar.tsx`** — `navItems` passe de 2 à 3 entrées : **Aujourd'hui** (`/cycling`, `Sun`),
  **Plan** (`/plan`, `CalendarRange`), **Activités** (`/coach`, `Activity`). Bottom nav mobile
  suit (4 icônes + Stella, au lieu de 3). `messages/fr.json`/`en.json` : clés `Nav.cycling`/
  `Nav.coach` remplacées par `Nav.today`/`Nav.plan`/`Nav.activities` (seul `sidebar.tsx` consomme ce
  namespace, vérifié par grep). `command-palette.tsx` (`PAGES[]`) suit la même nomenclature.

**Panneau Stella — persistant sur desktop, bottom sheet sur mobile** (review §3.1/3.2,
"checklist d'acceptation") — avant ce correctif, le bouton flottant ouvrait TOUJOURS un `Sheet
side="bottom"` (hérité du seul traitement mobile d'origine), y compris sur desktop où le brief
attend un panneau latéral. `useIsMobile()` (hook déjà existant, même seuil 768px que le `md:` du
reste de la nav) choisit `side="right"` (420px, pleine hauteur, `flex flex-col` pour que le chat
remplisse le panneau) sur desktop et `side="bottom"` (inchangé) sur mobile — un seul `Sheet` monté,
pas deux instances cachées en CSS qui dupliqueraient l'overlay/le piège de focus Radix pour le même
état.

**Stella rend le Markdown** (même item de checklist §2) — `coachChat` est un flow texte libre (pas
`generateJson`, voir plus haut) et peut déjà produire du gras/listes/titres en Markdown brut ; avant
ce correctif, `stella-chat-tab.tsx` affichait `{m.content}` tel quel, astérisques visibles compris.
`react-markdown@10.1.0` ajouté (peer `react >=18`, compatible React 19) — pas de
`@tailwindcss/typography` dans ce projet (`tailwind.config.ts`), donc un mapping minimal
élément-par-élément (`p`/`strong`/`em`/`ul`/`ol`/`li`/`a`/`code`/`h1-3`) plutôt qu'une nouvelle
dépendance pour une poignée de balises. Appliqué uniquement aux messages `role: 'assistant'` — un
message `'user'` reste en texte brut `whitespace-pre-wrap` (l'athlète tape du texte, jamais du
Markdown à interpréter).

Tests : aucun nouveau (restructuration JSX/routing/état local, aucune logique pure touchée) —
935/935 inchangés, tsc/eslint/build clean (`/plan` apparaît dans la sortie de `next build` comme
nouvelle route). **Non vérifié à l'écran** (même limite `favicon.ico` que l'étape 1) — en particulier
le panneau Stella desktop (largeur/mise en page du chat dans un panneau plutôt qu'un bottom sheet) et
le rendu Markdown lui-même sont invérifiables visuellement dans ce sandbox ; à confirmer par
l'utilisateur au premier rendu réel.

### Étape 3 — "Aujourd'hui" : `<ReadinessStrip>` remplace les 3 anneaux

Le brief (§3.3/§5) décrit 5 composants pour cet écran : `<ReadinessStrip>`, `<SessionHero>`,
`<WorkoutProfile>`, `<WeekStrip>`, `<RpeQuickInput>`. Audit avant tout code : **4 des 5 existaient
déjà, construits au fil de chantiers antérieurs documentés plus haut dans ce fichier**, avec une
fidélité fonctionnelle déjà proche du brief — `daily-workout-tab.tsx` (chips/titre/description/
`WorkoutProfileChart`/actions primaire-secondaire, voir "Coach Aujourd'hui : graphique de profil...")
couvre déjà `SessionHero`+`WorkoutProfile` ; `plan-next-sessions-list.tsx` couvre `WeekStrip` (sous
une forme différente, voir plus bas) ; `pending-feedback-banner.tsx` (nom de rangée + mono meta +
chips RPE via `QuickFeedbackButton`) couvre déjà `RpeQuickInput`. **Seul `<ReadinessStrip>` manquait
réellement** — les 3 anneaux Forme/Récupération/Sommeil + les 2 `StatChip` HRV/FC repos
(`performance-bento.tsx`) n'avaient jamais de distinction honnête "donnée manquante" (un anneau vide
pouvait déjà se confondre avec un anneau plein à 0%) — exactement le défaut que §6 du brief interdit
("No status shows green when its data is missing").

**`readiness-strip-types.ts`** (pur, testé) — `tsbConfidence`/`readinessConfidence`/
`sleepConfidence` reclassent des classifications DÉJÀ en place (`tsbZone`, les seuils readiness déjà
affichés sur `/lifestyle`, `sleepQualityBand`) dans le vocabulaire good/warn/bad/unknown du brief —
jamais une nouvelle échelle inventée. `vitalsConfidence` (HRV·FC repos) reste volontairement
`'neutral'`/`'unknown'` SEULEMENT — jamais good/bad : le signe d'une variation de HRV reste ambigu en
soi (`principle-3-hrv-sign-ambiguous`, déjà la raison pour laquelle la tuile HRV n'a jamais eu de LED
jour/veille, voir plus haut). `buildReadinessVerdict()` compose la cellule "verdict" (titre + phrase)
à partir des deux signaux déjà fiables (TSB, readiness) — jamais un 3ᵉ score composite inventé, même
discipline que le refus du "JOIN Level" (voir "Audit Join Cycling" plus haut) ; réutilise mot pour
mot le texte déjà affiché sur `/lifestyle` pour ces mêmes seuils ("Prêt pour l'effort"/"Effort modéré
conseillé"/"Privilégiez la récupération") plutôt que d'inventer une deuxième formulation.
`sparklinePoints()` (normalisation min/max → `points` SVG) alimente les mini sparklines 12px du brief
— `null` (jamais une ligne inventée) si moins de 2 valeurs réelles.

**`readiness-strip.tsx`** — une seule carte à 5 cellules (verdict + Forme/Récupération/Sommeil/HRV·FC),
chacune avec son point de confiance + sparkline, remplace entièrement le panneau `RingItem`×3/
`StatChip`×2 de `performance-bento.tsx`. Séries déjà en main, aucun nouveau fetch : `tsbSeries` vient
de `fitnessSeries` (12 semaines déjà fetchées par `cycling/page.tsx` pour `PmcTab` — nouveau prop
`fitnessSeries` sur `PerformanceBento`), `readinessSeries`/sommeil/HRV/FC repos viennent de
`lifestyle.readinessSeries`/`lifestyle.dailySeries` (`useLifestyleData()`, déjà appelé). `RingGauge`
n'est pas retiré de l'app (toujours utilisé pour la progression du plan, `plan-tab.tsx`/
`plan-adherence-chart.tsx` — un concept différent, % d'achèvement plutôt qu'un signal
physiologique) — seuls `tsbRingPercent`/`tsbRingColor`/`readinessRingColor`/`sleepRingPercent`/
`sleepRingColor` (`ring-metrics.ts`) deviennent orphelins après cette migration et sont supprimés
avec leur fichier de test (11 tests retirés, remplacés par les 17 nouveaux de
`readiness-strip-types.test.ts`).

**Décisions conscientes de NE PAS suivre le brief à la lettre, documentées plutôt que silencieusement
ignorées** :
- **`<WeekStrip>` reste une liste verticale, pas 7 tuiles de 128px** — le brief générique décrit des
  tuiles compactes type calendrier ; `plan-next-sessions-list.tsx` a déjà traversé ce débat
  spécifiquement dans CETTE app (voir "Plan calendrier v1" → "Plan : séance du jour + 7 prochains
  jours" plus haut) : l'utilisateur est explicitement revenu d'une bande de tuiles compacte vers une
  LISTE complète avec détail inline, via `AskUserQuestion`, après usage réel ("les séances passées
  devraient être accessibles en pull... je ne pense pas qu'il soit utile d'avoir [tuiles]"). Une
  décision récente et spécifique à cette app prime sur une maquette générique — revenir aux tuiles
  maintenant contredirait directement ce choix déjà tranché deux fois.
- **Pas de migration des couleurs de zone (`z1`-`z7`, posées à l'étape 1) dans
  `WorkoutProfileChart`/`plan-week-calendar.tsx`/`plan-overview-grid.tsx`** — dépendance bloquante
  réelle trouvée en auditant : `plan-week-calendar.tsx` compose `` `${zone.color}26` `` (un hex à 6
  chiffres + 2 chiffres d'alpha, syntaxe CSS `#rrggbbaa`) pour une version translucide de la couleur
  de zone — `zone.color` doit donc rester un hex littéral ; le remplacer par `hsl(var(--z4))` casserait
  silencieusement cette technique (`hsl(var(--z4))26` n'est pas une couleur CSS valide) sur un chemin
  invérifiable visuellement dans ce sandbox. Checklist §8 ("Zone colours are identical in profiles,
  legends and the phase bar") déjà honorée aujourd'hui par construction (`ZONE_COLORS`, un seul objet
  partagé par les 3 fichiers) — seule la palette hex elle-même (proche mais pas identique aux
  tokens `--z1`..`--z7`) diffère. Migration réelle (`zone.color` → un objet `{solid, soft}` ou
  `color-mix()`) différée à l'étape 6, en même temps que le nettoyage `rounded-lg/md/sm` déjà noté
  comme différé à l'étape 1 — pour la même raison : un changement visuel large, à faire d'un bloc avec
  une vraie revue écran par écran plutôt que glissé ici.
- **`<SessionHero>`/`<RpeQuickInput>` non réécrits** — `daily-workout-tab.tsx` (946 lignes, la carte
  "séance du jour"/suggestion/formulaire la plus itérée de l'app, voir les ~15 sections "Coach
  Aujourd'hui..." plus haut) et `pending-feedback-banner.tsx` couvrent déjà la substance du brief
  (chips, titre, description, profil graphique, actions primaire/secondaire, ligne RPE compacte).
  Une réécriture structurelle (colonne KPI dédiée 280px, hauteurs de carte exactes) toucherait un
  composant dont CHAQUE branche conditionnelle (séance du plan / suggestion / formulaire alternatif /
  séance muscu) a déjà été spécifiquement validée par l'utilisateur à travers plusieurs
  `AskUserQuestion` — un risque de régression réel sur un flux business-critique, sans aucun moyen de
  vérifier visuellement le résultat dans ce sandbox. Reporté à l'étape 6 (polish cosmétique une fois
  TOUS les écrans construits) plutôt que risqué isolément ici.

Tests (`readiness-strip-types.test.ts`, 17 nouveaux ; `ring-metrics.test.ts` supprimé, -11) —
941/941 au total, tsc/eslint/build clean. **Non vérifié à l'écran** (même limite `favicon.ico`) — la
mise en page de `<ReadinessStrip>` (5 cellules, divider responsive mobile/desktop, sparklines 12px)
est invérifiable visuellement dans ce sandbox ; à confirmer par l'utilisateur au premier rendu réel.

### Étape 5 — "Activités" : `<KpiGrid>`, filtre segmenté, liste groupée par semaine

Brief §3.4/§5 pour "Activités (list)" : rangées groupées par semaine, filtre segmenté
("Tout · Plan · Hors plan · Courses"), et pour "Activité (detail)" : lien retour + eyebrow + h1 +
chips, `<KpiGrid>` (Durée/Distance/NP/IF/TSS/FC moy), graphique puissance/FC avec intervalles cibles
ombrés, tableau d'intervalles, `<CoachInsight>`.

**Audit avant code** — `rides-journal-tab.tsx` (le Journal) et `RideAnalysisDialog` (le détail, en
dialogue plutôt qu'une page séparée — convention déjà établie dans toute l'app, jamais remise en
cause ici) couvrent déjà : lien retour (`onOpenChange`/fermeture du dialogue), eyebrow (`rideLabel`),
h1 (`analysis.headline`), tableau d'intervalles coloré good/warn/bad ("Respect des intervalles",
déjà construit — voir plus haut "Analyse de sortie : respect des intervalles"), et `<CoachInsight>`
(résumé/points forts/à travailler/recommandation, déjà la structure de ce composant générique). **Deux
manques réels identifiés** : aucun `<KpiGrid>` (le dialogue n'affichait JAMAIS les chiffres bruts de
la sortie — durée/distance/NP/IF/TSS/FC moy — seulement du texte IA et des encarts dérivés comme la
durabilité) ; et la liste du Journal n'était ni groupée par semaine ni filtrable.

**`<KpiGrid>`** (`src/components/ui/kpi-grid.tsx`, nouveau, générique) — grille à `gap-px bg-border`
(hairline dividers, exactement la description du brief) + valeurs `font-data`. `RideAnalysisDialog`
reçoit un nouveau prop optionnel `ride?: IntervalsActivity` — la ligne déjà chargée par
`rides-journal-tab.tsx` (`useActivities()`, déjà en mémoire pour afficher la liste), jamais un
nouveau fetch. `ride.icu_weighted_avg_watts` (NP — intentionnellement la puissance PONDÉRÉE, pas
`bestAverageWatts()` qui préfère la moyenne réelle pour les calculs d'énergie/kJ, voir "Fueling vs
Workload" plus haut : NP et "puissance moyenne réelle" ne sont PAS le même chiffre et ce dialogue a
besoin du premier), `icu_intensity` (IF), `icu_training_load` (TSS), `average_heartrate` (FC moy).
Optionnel : le déclenchement depuis "Aujourd'hui" (`daily-workout-tab.tsx`) n'a que l'`activityId`,
jamais la ligne complète — `kpiItems` est alors `null`, le `<KpiGrid>` ne s'affiche simplement pas,
jamais une donnée inventée pour le combler. Affiché EN HAUT du dialogue, avant même l'état "pas
encore analysé" — ce sont des chiffres déjà réels, indépendants de toute génération IA.
`formatDuration`/`formatDistance` (dupliqués dans `rides-journal-tab.tsx` et nécessaires ici aussi)
extraits dans `activity-format.ts` plutôt que dupliqués une deuxième fois — ce fichier-ci ne peut pas
les importer directement DE `rides-journal-tab.tsx` (qui importe déjà `RideAnalysisDialog`, donc un
cycle d'import).

**Filtre segmenté + liste groupée par semaine** (`rides-journal-tab.tsx`) — `journal-types.ts`
(nouveau, pur/testé, extrait du composant "use client" pour rester testable comme les autres
fichiers `*-types.ts` du projet) : `groupByWeek()` regroupe les entrées déjà triées (le plus récent
d'abord) par semaine calendaire lundi-dimanche (même convention que `buildPlanWeekSkeleton`) —
jamais un deuxième tri, suppose l'ordre déjà correct. **"Plan"/"Hors plan" remplacés par
"Vélo"/"Musculation"** dans le filtre, décision documentée plutôt que silencieusement ignorée :
savoir si une activité "appartient au plan" exigerait de la rapprocher d'une séance type
(`matchSessionCompletion`), qui ne couvre fiablement que la semaine du plan déjà générée en mémoire
(les autres semaines restent lazy, voir "vue calendrier v2" plus haut) — sur une fenêtre de 30 jours,
la plupart des semaines passées n'ont plus leurs `sampleSessions` chargées, donc ce badge aurait
affiché un faux "hors plan" bien plus souvent qu'une vraie absence de plan. "Vélo"/"Musculation"/
"Courses" (`ride.type === 'Race'`) restent des filtres 100% fiables sur un champ déjà connu, jamais
une classification devinée — même discipline que le refus d'une liste blanche risquée documenté
ailleurs dans ce fichier (`isReimportedStrengthActivityType`).

**Reste du brief, non construit dans cette pièce** — le graphique puissance/FC avec intervalles
cibles ombrés (`<Chart>` wrapper générique + migration des graphiques existants, explicitement
groupés comme une seule étape dans l'implementation order du brief, §7.5) n'a pas été construit :
une vraie nouvelle fonctionnalité de rendu (fetch de streams déjà fait côté serveur pour le prompt
IA, jamais affiché côté client) plutôt qu'un réagencement de données déjà en main — un risque/effort
different des deux pièces ci-dessus, invérifiable visuellement dans ce sandbox. Les encarts chiffrés
déjà existants (durabilité/découplage/respect des intervalles) couvrent déjà une bonne partie du
même besoin ("voir si les zones/intervalles sont respectés") sans ce graphique. Différé à une pièce
dédiée plutôt que risqué ici.

Tests (`journal-types.test.ts`, 8 nouveaux) — 949/949 au total, tsc/eslint/build clean. **Non
vérifié à l'écran** (même limite `favicon.ico`) — le `<KpiGrid>`/le filtre segmenté/le groupement par
semaine sont invérifiables visuellement dans ce sandbox ; à confirmer par l'utilisateur au premier
rendu réel.

## Restructuration complète (lifecycle-ui-reference.html, version affinée)

Retour utilisateur, nouvelle version de `lifecycle-ui-reference.html` jointe : "j'aimerais bien que
tu restructure entièrement l'app comme proposé dans le html ci joint." Mandat explicite et sans
ambiguïté — contrairement aux étapes 1-5 (où chaque écran a été audité pour ne construire QUE les
vrais manques), ce chantier reconstruit l'app pour correspondre fidèlement à cette référence,
reprenant au passage certaines décisions antérieures de ce même fichier quand la référence les
contredit explicitement (documenté section par section, pas silencieusement écrasé).

**Diagnostic avant code** — cette nouvelle version du HTML de référence partage ses valeurs hex avec
celle déjà utilisée pour l'étape 1 (`--background`/`--primary`/`--good`/`--z1`-`--z7`... déjà
exacts) mais introduit 3 tokens que l'étape 1 n'avait pas posés (`--border-strong`, `--brand-strong`,
`--text-3`) et révèle un vrai bug structurel jamais corrigé : l'override `borderRadius.{lg,md,sm}`
de `tailwind.config.ts` (`lg: var(--radius)` = 12px) désaccordait l'app de sa PROPRE convention déjà
écrite en commentaire dans `globals.css` depuis l'étape 1 ("rounded-lg (8px)... rounded-xl
(12px)... rounded-2xl (16px)") — ce commentaire décrivait une intention jamais appliquée. Signalé
dès l'étape 1 comme "trop risqué sans revue visuelle écran par écran" ; le mandat explicite de ce
chantier lève cette réserve.

### Pièce 1 — Tokens restants + échelle de rayons enfin réelle

**Tokens ajoutés** (`globals.css`, clair+sombre) : `--border-strong` (#CFCFC5/#3A4035 — emphase
hover/segmented control), `--brand-strong` (#4C8412/#B9EC77 — hover du bouton primaire),
`--subtle` (#8A8F84/#767C6F — 3ᵉ palier de gris, plus clair que `--muted-foreground`). Volontairement
PAS de `--brand-soft` : déjà couvert par `bg-primary/5`/`bg-primary/10` (opacité), convention déjà
utilisée partout dans l'app (la tuile Riegel, entre autres) — un token dédié ferait doublon avec un
mécanisme qui marche déjà. Exposés dans `tailwind.config.ts` (`border-strong`, `brand-strong`,
`subtle`).

**`borderRadius` override supprimé** de `tailwind.config.ts` — l'échelle Tailwind PAR DÉFAUT
(sm=2px, md=6px, lg=8px, xl=12px, 2xl=16px, 3xl=24px) correspond déjà exactement à r-sm/r-md/r-lg du
brief une fois cet override retiré, SANS renommer une seule classe `rounded-*` dans les ~90 fichiers
qui les utilisent déjà selon la convention documentée. `--radius` devenu inutile, retiré de
`globals.css`. Deux corrections ciblées là où une primitive shadcn câblait `rounded-md` en dur sans
suivre cette convention : `button.tsx`/`input.tsx`/`textarea.tsx`/`select.tsx` (`rounded-md` →
`rounded-lg`, 8px — ce sont des champs/boutons, "éléments interactifs inline") et `card.tsx` (le
`<Card>` shadcn générique, `rounded-lg` → `rounded-2xl`, 16px, même valeur que `.lc-card` — corrige
d'un coup les ~90 cartes `bg-card/40 border-border` de l'app qui s'appuyaient sur ce défaut sans le
surcharger elles-mêmes). `button.tsx`'s hover du variant par défaut passe de `bg-primary/90`
(opacité) à `bg-brand-strong` (vraie couleur plus foncée, exactement le rôle pour lequel ce token a
été ajouté). Balayage `rounded-[10px]`/`rounded-[16px]` (sed, ~17 fichiers) → `rounded-lg`/
`rounded-2xl` — ces valeurs arbitraires dataient d'avant l'existence du système de tokens et
tombaient déjà, par coïncidence de valeur, sur ce que l'échelle réelle donne maintenant.
`workout-profile-chart.tsx` : `rounded-[1px]` → `rounded-t-[3px]` (coins arrondis en haut
seulement), pour matcher exactement `.profile span{border-radius:3px 3px 0 0}` de la référence — un
nub décoratif de barre de graphique, pas un radius de composant, donc hors de l'échelle 8/12/16/pill
par design (la référence elle-même l'utilise en valeur libre).

**⚠️ Ampleur du changement, assumée consciemment** — ce correctif touche visuellement CHAQUE
composant `rounded-lg`/`rounded-md`/`rounded-sm`/`<Card>` de l'app EN MÊME TEMPS (99 usages directs
de ces classes + ~90 `<Card>` implicites) : exactement le changement que l'étape 1 avait différé
comme "trop risqué sans revue visuelle écran par écran". Le mandat explicite de l'utilisateur pour
cette restructuration lève cette réserve — mais le risque reste réel et **totalement invérifiable
dans ce sandbox** (serveur de dev cassé, `favicon.ico`, documenté partout ailleurs dans ce fichier).

Tests : aucun nouveau (changement de tokens CSS/config Tailwind, aucune logique pure touchée) —
949/949 inchangés, tsc/eslint/build clean. **Non vérifié à l'écran** — risque le plus élevé de toute
la restructuration ; à confirmer en priorité par l'utilisateur au premier rendu réel.

### Pièce 2 — "No text under 12px" (checklist §8)

Balayage mécanique, même discipline que la pièce 1 : `grep -rohE 'text-\[[0-9]+px\]' src/` montrait
148 `text-[10px]` + 29 `text-[11px]` + 8 `text-[9px]` (185 occurrences, 42 fichiers) — exactement ce
que l'item "No text under 12px" de la checklist d'acceptation (§8) interdit. Toutes des micro-
libellés/badges/puces sans aucun calcul de layout qui dépende de leur taille exacte (vérifié par
échantillonnage avant le balayage complet) — `sed` global vers `text-xs` (12px, le palier Tailwind
standard le plus proche). Les quelques tailles restantes sous forme arbitraire (`text-[13-15px]`,
`text-[80px]`/`text-[90px]` — des displays de chiffre géant, hors sujet) sont déjà ≥12px, rien à
corriger.

Tests : aucun nouveau — 949/949 inchangés, tsc/eslint/build clean. **Non vérifié à l'écran** (même
limite que la pièce 1) — risque jugé plus faible qu'un changement de radius/couleur (un texte 1-2px
plus grand déborde rarement un conteneur déjà prévu pour du texte), mais toujours invérifiable ici.

### Pièce 3 — AppShell : état actif du rail, bottom nav à 3 items, bouton Stella pill/icône

**État actif de la nav (rail desktop + Sheet mobile)** — la référence rend l'item actif en
`background:var(--surface);box-shadow:inset 0 0 0 1px var(--border)` (une carte blanche avec un
fin contour), l'icône seule colorée brand ; `sidebar.tsx` rendait jusqu'ici l'actif en
`bg-primary/10 text-primary` (un lavis lime sur TOUT le libellé) — remplacé par `bg-card
text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))]`, icône restant seule colorée
`text-primary` (déjà le cas pour les 3 items de nav principaux ; ajouté pour "Réglages", qui n'avait
jusqu'ici aucune couleur d'icône active — un oubli antérieur, pas une divergence de la référence).

**Bottom nav mobile réduit à 3 items** — la référence n'a QUE Aujourd'hui/Plan/Activités dans son
`.bottomnav` ; "Réglages" y vivait en 4ᵉ item dans cette app depuis la refonte précédente. Retiré —
reste joignable via le menu ☰ (Sheet, inchangé, déjà "Réglages" + "Déconnexion"), exactement comme
la référence (qui ne met pas non plus Réglages dans son bottomnav, seulement dans le rail desktop).

**Bouton Stella — un seul élément, repositionné/réduit en CSS plutôt que deux boutons séparés** —
avant ce correctif, deux `<button>` distincts existaient (un cercle 64px empilé dans la rangée du
bottom nav mobile, un cercle 56px flottant indépendant sur desktop). La référence utilise LE MÊME
`.fab` aux deux formats, seulement repositionné/rétréci sous 820px (`bottom:84px;right:16px`) avec
son libellé "Stella" caché (`.fab b{display:none}`) plutôt que deux variantes visuellement
différentes. Unifié en un seul `<button>` (`fixed`, classes responsives `bottom-[84px] right-4
px-3 md:bottom-6 md:right-6 md:px-4`), pill 44px de haut (`h-11`), `bg-foreground text-background`
(même inversion de couleur que la référence : `.fab{background:var(--text);color:var(--bg)}`),
icône `text-primary` (stroke brand), libellé "Stella" uniquement visible à partir de `md:`
(`hidden md:inline`) — jamais deux boutons à maintenir en synchro.

**Icônes de nav alignées sur les tracés SVG exacts de la référence** — `CalendarRange` (Plan) →
`Calendar` : le tracé SVG de la référence pour "Plan" (`rect` + 2 ticks + ligne horizontale) est
exactement l'icône `Calendar` de lucide-react, sans les marques de plage que `CalendarRange` ajoute.
`Sun` (Aujourd'hui) et `Activity` (Activités) correspondaient déjà exactement.

**Hors scope, documenté plutôt que construit par erreur d'omission** — la référence montre un item
de rail séparé "Profil & coach" (icône silhouette), distinct de "Réglages" — aucune page dédiée
n'existe pour ce contenu dans cette app (Profil reste une section de `/settings`, pas sa propre
destination) ; créer cette page serait une vraie décision d'architecture de l'information, pas une
restyle, donc non construite ici sans décision explicite.

Tests : aucun nouveau (JSX/classes uniquement) — 949/949 inchangés, tsc/eslint/build clean. **Non
vérifié à l'écran** — à confirmer par l'utilisateur au premier rendu réel, notamment le
repositionnement du bouton Stella en mobile et le contour `inset` de l'item de nav actif.

### Pièce 4 — `<ReadinessStrip>` : badge de verdict + légendes de tendance TEXTE (remplace les sparklines de l'étape 3)

La référence affinée montre une légende TEXTE sous chaque valeur ("CTL 48 · ATL 44", "↓ 8 vs moy.
7 j", "Qualité 87 %", "Dans ta norme") plutôt qu'une mini sparkline — et un badge de verdict (icône
dans un cercle coloré) plutôt qu'un simple point + titre inline. Révise directement l'étape 3
("`<ReadinessStrip>` remplace les 3 anneaux") — assumé, le mandat de cette restructuration prime sur
un choix déjà fait sous une version antérieure du même brief.

**`sparklinePoints()` et ses 3 appelants supprimés** (`readiness-strip-types.ts`/`.tsx`) — plus
aucun graphe min/max normalisé ; remplacés par 4 nouvelles fonctions pures/testées, chacune
réutilisant une donnée ou un mécanisme déjà en place, jamais un nouveau calcul inventé :
- **`formeTrendCaption(ctl, atl)`** — "CTL 48 · ATL 44", purement informatif (CTL/ATL n'ont pas de
  delta jour/jour simple à juger) — juste les deux chiffres déjà sur `athlete`.
- **`windowAverageTrendCaption(history, todayIso)`** — "↓ 8 vs moy. N j" pour Récupération : delta
  du jour vs la moyenne des jours précédents disponibles. `N` reflète toujours le VRAI nombre de
  jours utilisés (jamais figé à "7 j" si la fenêtre réellement disponible est plus courte) — seule
  légende colorée par la confiance de la cellule (`trendColor="confidence"`), les 3 autres restent
  neutres (`text-subtle`), exactement comme la référence (`class="trend delta-warn"` UNIQUEMENT sur
  Récupération, `class="trend subtle"` ailleurs).
- **`sleepTrendCaption(sleepQuality)`** — "Qualité 87 %", déjà une donnée directe.
- **`vitalsTrendCaption(hrvHistory, restingHrHistory, todayIso)`** — "Dans ta norme" / "Écart vs ta
  ligne de base" : réutilise `windowedTrendSignal()` (`governor-types.ts`, déjà le mécanisme du
  gouverneur de charge interne pour exactement cette comparaison 7j récents/28j de ligne de base) —
  jamais un second calcul. `null` (pas de légende) si l'UN des deux signaux manque de recul —
  jamais une affirmation à moitié informée. Ne parle QUE de la PAIRE HRV+FC repos, jamais d'un
  verdict HRV isolé (`vitalsConfidence` reste `'neutral'`, jamais good/bad — principle-3, inchangé).

**`performance-bento.tsx`** — `useLifestyleData()` élargi à `7 + readinessBaselineLookbackDays()`
jours (35j, même constante que `computeReadiness()` — pas un chiffre inventé) pour que
`vitalsTrendCaption` dispose d'assez d'historique HRV/FC repos ; `dailySeries`/`readinessSeries`
(déjà `dayId`-keyés) remappés en `DatedValue[]` (`{date, value}`, la forme que
`governor-types.ts` attend déjà). `fitnessSeries` (le prop ajouté à l'étape 3 pour la sparkline
Forme, plus nécessaire) supprimé — `ctl`/`atl` viennent directement de `athlete`, déjà en main,
`cycling/page.tsx` ne passe donc plus ce prop.

Tests (`readiness-strip-types.test.ts` réécrit : -3 tests sparkline, +11 nouveaux sur les 4
fonctions de légende) — 957/957 au total, tsc/eslint/build clean. **Non vérifié à l'écran** — le
badge de verdict (icône dans un cercle coloré) et les 4 légendes de tendance sont invérifiables
visuellement dans ce sandbox ; à confirmer par l'utilisateur au premier rendu réel.

### Pièce 5 — WeekStrip : retour aux tuiles compactes (reverse la liste verticale)

La référence montre "Cette semaine" comme une bande de 7 tuiles compactes (`.day`, 128px, mini
profil/barre de type, bordure brand + pastille pour aujourd'hui, bordure en pointillés pour un
jour de repos) — PAS la liste verticale avec détail complet déroulé que `plan-next-sessions-list.tsx`
construisait depuis "Plan v2" (voir CLAUDE.md, l'utilisateur était explicitement revenu des tuiles
vers une liste à cette époque, sous un brief antérieur). Ce chantier renverse ce choix — le mandat
de cette restructuration ("comme proposé dans le html") prime sur une décision prise sous une
version différente du brief.

**Zéro nouveau patron inventé — adapté d'un composant déjà construit et déjà shippé** :
`plan-week-calendar.tsx` (l'écran de gestion du Plan, derrière le `Sheet` "Plan") implémente DÉJÀ
exactement cette tuile compacte + `Sheet` de détail au tap, juste scopé à UNE semaine sélectionnée
(`week.sampleSessions`). `plan-next-sessions-list.tsx` (le WeekStrip d'Aujourd'hui) reprend le MÊME
balisage/les mêmes classes de tuile (coloration par zone Coggan, icône ✓/✗ de statut, mini
`WorkoutProfileChart`, bordure dashed pour un jour non composé) — adapté pour la fenêtre glissante
multi-semaines (`sessionsForNext7Days`, qui peut mélanger des séances de DEUX semaines du plan
différentes pour une même fenêtre de 7 jours, contrairement à `PlanWeekCalendar` qui n'en connaît
qu'une) plutôt que dupliqué en divergeant. Garantit que les deux bandes de tuiles de l'app (le
WeekStrip d'Aujourd'hui et la bande du Plan) se comportent et se ressemblent EXACTEMENT pareil.

**Fonctionnalités conservées sans changement** — fenêtre glissante ancrée sur aujourd'hui, séances
passées révélées via "Voir les séances passées" (Collapsible, toujours une liste inline — la
référence n'a pas d'équivalent pour ce besoin spécifique à l'app, pas de raison de lui imposer des
tuiles) ; `activities`/`athleteFtp` (déjà exposés par `useTrainingPlan()`, aucun nouveau fetch)
threadés dans `training-plan-tab.tsx` pour calculer la couleur de zone de chaque tuile, exactement
comme `plan-tab.tsx` le fait déjà pour la bande du Plan.

**Segment "pas encore composé"** — un seul bouton "Proposer les séances" sous la bande (pas un par
jour), pour le AU PLUS un segment non généré que la fenêtre de 7 jours peut couvrir
(`groupRollingDaysByWeek`, déjà en place) ; chaque jour de ce segment affiche une tuile en
pointillés "Pas encore composé" dans la bande elle-même, distincte de "Repos" (semaine composée,
vraiment aucune séance ce jour-là) — jamais confondues, même discipline que la version liste.

Tests : aucun nouveau (JSX/adaptation d'un patron déjà testé visuellement ailleurs, aucune nouvelle
logique pure) — 957/957 inchangés, tsc/eslint/build clean. **Non vérifié à l'écran** — risque jugé
plus faible que les pièces précédentes (le même patron de tuile tourne déjà en production pour
`PlanWeekCalendar`, seule la source de données change) ; à confirmer par l'utilisateur.

### Pièce 6 — Plan : barre de phases + lignes de semaine `.wk` (grille réalisé/prévu), Trajectoire déclinée

La référence montre, pour l'écran Plan, une carte "Phases" à deux parties : une `.phasebar` (une
seule barre horizontale, segments colorés larges proportionnellement au nombre de semaines qu'ils
couvrent — Base/R/Build/R/B/Pic/Test, triangle sous le segment en cours) suivie de lignes `.wk`
(Sem./Contenu/barre réalisé-prévu/Heures, grille 4 colonnes, fond teinté pour la semaine courante).
Remplace l'ancienne grille `PlanOverviewGrid` qui n'affichait, par ligne, que 7 pastilles de couleur
par jour (ou un badge de phase pour une semaine pas encore générée) — jamais de vue d'ensemble du
plan entier par PHASE, ni de comparaison réalisé/prévu au niveau de la semaine elle-même (seulement
au niveau du jour, via les pastilles).

**`buildPhaseSegments()`/`phaseSegmentLabel()`** (`training-plan-types.ts`, purs/testés) —
regroupent les semaines consécutives de même phase en UN segment (flex proportionnel au nombre de
semaines couvertes), jamais une pastille par semaine individuelle (déjà couvert ailleurs, par la
barre `.wk` elle-même). Une semaine marquée `recommendedFtpTest` (`flagFtpTestWeek`, voir "Revue
externe UX/engine — pièce 3" plus haut) casse TOUJOURS le run en cours et forme son propre segment
"Test", même si sa vraie phase (base/build) serait identique à ses voisines — le test FTP est une
semaine à part dans la narration du plan, jamais fondue dans sa phase sous-jacente. Libellé : plein
(`PHASE_LABELS`) sauf pour un segment d'une seule semaine en `recovery`/`build` ("R"/"B" — exactement
l'abréviation observée dans la référence pour une sliver trop étroite), jamais abrégé pour
base/peak/taper (déjà assez courts). `PlanPhaseBar` (nouveau composant) colore chaque segment en z1
(récup)/z2 (base)/z3 (affûtage)/z4 (développement)/z5 (pic) — les mêmes tokens de zone Coggan posés
à l'étape 1 de cette restructuration, jamais consommés nulle part jusqu'ici — avec un triangle
(`border` CSS, pas de SVG) sous le segment contenant la semaine en cours.

**`weekAdherencePercent()`** (`training-plan-types.ts`, pur/testé) — réutilise EXACTEMENT
`computeWeeklyAdherence()` (déjà en place pour `PlanAdherenceChart`, voir "Refonte UX" plus haut),
réduit à un seul `%` par semaine (capé à 100, jamais un dépassement visuel même si la séance réelle a
dépassé la prévue — le chiffre exact resterait dans un texte, pas construit ici faute de place dans
la ligne compacte). `null` — jamais un 0% trompeur — pour une semaine pas encore commencée ou dont
`sampleSessions` n'a jamais été généré (`computeWeeklyAdherence` ne couvre déjà que les semaines
`startDate <= today` avec contenu réel). `WeekRow` (dans `plan-overview-grid.tsx`, réécrit) : barre
`hsl(var(--primary))` pour la semaine EN COURS (peu importe le %, cohérent avec la référence —
`S7` à 8% y est bien colorée "brand", pas "warn" malgré un faible %, puisque la semaine n'est pas
encore terminée), sinon `hsl(var(--good))` si ≥80% réalisé, `hsl(var(--warn))` sinon — jamais un 3ᵉ
palier inventé, seuil choisi par cohérence avec le seuil déjà utilisé ailleurs dans l'app pour
good/warn (ex. `barColor` du module). Grille 4 colonnes (`grid-cols-[56px_1fr_56px]` sur mobile —
la colonne barre masquée sous 640px, comme `.wk .bar{display:none}` dans la référence —
`grid-cols-[56px_1fr_120px_56px]` au-delà), en-tête de colonnes (Sem./Contenu/Réalisé-prévu/Heures)
une seule fois au-dessus de la liste. Fond teinté `bg-primary/[0.04]` pour la semaine littéralement
EN COURS (`week.startDate <= today <= week.endDate`) — indépendant de la sélection/expansion
(`isSelected`, qui garde son propre traitement `bg-primary/5 border-primary/40`), même distinction
que la référence entre `.wk.current` (toujours visible) et un état de sélection/clic (absent de la
référence elle-même, mais déjà une fonctionnalité de cette app — "taper une semaine la
sélectionne/l'ouvre en détail" reste inchangé).

**`activities`/`athleteFtp` retirés de `PlanOverviewGrid`** — devenus orphelins une fois les 7
pastilles de couleur par jour remplacées par la barre d'adhérence hebdomadaire (qui ne lit plus
`sessionZone` par jour) ; `plan-tab.tsx` ne les passe donc plus à ce composant (les garde pour
`PlanWeekCalendar`, dans `renderExpanded`, où ils restent nécessaires).

**"Trajectoire" (eFTP actuel vs trajectoire requise vers l'objectif) — explicitement DÉCLINÉE,
documentée plutôt que silencieusement ignorée** : la référence montre un graphique SVG comparant
l'eFTP mesuré à une droite "requise" vers un objectif numérique (ex. "FTP 265 → 300 W"). Aucun champ
structuré n'existe dans le modèle de données pour ça — `CoachGoal.targetOutcome`
(`coach-memory-types.ts`) est du texte libre ("améliorer mon FTP pour la saison", "finir un
cyclosportive"...), jamais un nombre cible parsable (watts, temps, etc.). Construire ce graphique
exigerait soit de deviner un nombre depuis du texte libre (le même pari déjà explicitement refusé
pour `isReimportedStrengthActivityType`/le test FTP automatique, voir "Revue externe UX/engine —
pièce 2/3" plus haut : un faux négatif/positif coûterait plus cher qu'un graphique absent), soit
d'ajouter un nouveau champ structuré "objectif numérique" aux objectifs du coach — une vraie
extension du modèle de données/de l'écran Mémoire coach, hors scope d'une restructuration VISUELLE.
Non construit ici, consciemment, pour la même raison déjà invoquée pour la "Météo de la prochaine
sortie" plus haut dans cette même restructuration (étape 3) : honnête plutôt qu'une donnée
inventée.

Tests (`training-plan-types.test.ts`, 12 nouveaux : `buildPhaseSegments`/`phaseSegmentLabel` ×8 —
regroupement par run, rupture sur changement de phase, marquage de la semaine en cours, isolement
d'une semaine de test FTP même au milieu d'un run identique, liste vide, libellé plein multi-
semaines, abréviation R/B pour une sliver d'une semaine, libellé "Test" quel que soit la phase
sous-jacente ; `weekAdherencePercent` ×4 — `null` sans entrée, `null` sur division par zéro,
pourcentage arrondi normal, plafond à 100) — 969/969 au total, tsc/eslint/build clean. **Non
vérifié à l'écran** (même limite `favicon.ico` que le reste de cette restructuration) — la barre de
phases (segments colorés, triangle, libellés abrégés) et les lignes `.wk` (grille responsive,
barre d'adhérence, fond teinté semaine courante) sont invérifiables visuellement dans ce sandbox ;
à confirmer par l'utilisateur au premier rendu réel.

### Pièce 7 — Aujourd'hui : `.hero-grid` pour la carte "séance du jour" (vélo)

Dernier écart visuel notable sur Aujourd'hui : la référence affiche sa carte "séance" en deux
colonnes (`.hero-grid` — contenu à gauche, `.stack gap16` à droite : stat box "Durée"/"Séries" +
bouton primaire pleine largeur "Démarrer la séance" + rangée secondaire + bouton ghost), alors que
la carte "séance du jour" de cette app (`daily-workout-tab.tsx`, l'état `showPlanCard` — vélo prévu
par le plan, affichée en premier au chargement) empilait son profil graphique puis une rangée de
boutons en wrap pleine largeur sous un simple texte "X min".

**Restylée pour cette seule carte** (la plus visible/fréquente de l'écran) : `CardContent` passe à
une grille `md:grid-cols-[1fr_200px]` — `WorkoutProfileChart` à gauche (inchangé), colonne droite
`flex flex-col gap-3` avec une stat box "Durée" (`rounded-xl bg-muted/40`, mono), le bouton
"Envoyer sur Intervals.icu" (inchangé, pleine largeur) puis les deux actions secondaires
("Alternative"/"Muscu", libellés raccourcis pour tenir dans la colonne de 200px — le texte complet
restait en `title`/`aria-label` implicite via le contenu du bouton, toujours lisible) côte à côte.
Comportement identique (mêmes handlers, mêmes conditions de disabled) — uniquement la mise en page.
`Clock` (icône du texte "X min" retiré, la durée vit maintenant dans la stat box) devenu inutilisé,
retiré de l'import.

**Portée volontairement limitée à cette carte, consciemment** — `StrengthSessionCard` (le pendant
musculation, partagé par 3 call sites : court-circuit automatique d'une séance muscu du plan,
toggle Vélo/Salle, "Proposer une séance de muscu") n'a PAS été restylée en `.hero-grid` : sa liste
d'exercices porte déjà des contrôles interactifs que la référence n'a pas (bouton `+1 série` par
exercice, dialog "Ajouter un exercice" intercalé avant les actions de démarrage) — la retravailler
en 2 colonnes strictes aurait exigé de redistribuer des éléments dont le regroupement actuel (liste
+ édition + actions, dans cet ordre) a déjà été spécifiquement validé par l'utilisateur à travers
plusieurs chantiers ("Musculation : ajouter un exercice/une série manuellement", voir plus haut) —
un risque de régression sur 3 points d'entrée différents pour un gain visuel marginal (le composant
emprunte déjà le même vocabulaire `.lc-card ring-2 ring-primary/50`/badges/titre que la référence).
Les autres états de l'écran (suggestion `draft`, formulaire alternatif) restent également hors
scope, pour la même raison déjà documentée à l'étape 3 de cette restructuration (risque de
régression sur un flux validé par de multiples `AskUserQuestion`, invérifiable visuellement ici).

Tests : aucun nouveau (JSX uniquement, aucun handler/condition modifié) — 969/969 inchangés,
tsc/eslint/build clean. **Non vérifié à l'écran** — à confirmer par l'utilisateur au premier rendu
réel, en particulier le gabarit `1fr_200px` sur desktop et son empilement sur mobile.

### Pièce 8 — Migration des couleurs de zone vers les tokens `--z1`-`--z7` (checklist §8)

Retour utilisateur, suite directe des pièces 6/7 : "Tackle the zone-color token migration... next."
Dépendance explicitement différée à l'étape 3 de cette même restructuration ("pas de migration des
couleurs de zone... dépendance bloquante réelle trouvée en auditant") — reprise ici une fois le
reste de l'écran Aujourd'hui/Plan stabilisé.

**Diagnostic** — `ZONE_COLORS` (`plan-calendar-types.ts`) et les tokens `--z1`-`--z7`
(`globals.css`, posés à l'étape 1 de cette restructuration) vivaient comme **deux palettes hex
proches mais numériquement différentes** (`#3b82f6` côté `ZONE_COLORS` vs `#3E8EDE` côté token
`--z2`, par exemple) — exactement le motif "two sources that can diverge" que la revue externe
UX/engine dénonce comme principe général (§0) et que la checklist d'acceptation du brief (§8)
nomme explicitement : "Zone colours are identical in profiles, legends and the phase bar." Avant ce
correctif, `PlanPhaseBar` (Pièce 6, ce même chantier) consommait déjà `hsl(var(--z1))`..`hsl(var(--z5))`
directement pour la barre de phases, tandis que `WorkoutProfileChart`/`plan-week-calendar.tsx`/
`plan-next-sessions-list.tsx` (profils de séance, légendes, bande de jours) consommaient
`ZONE_COLORS` — deux représentations de la même échelle de 7 couleurs, sans garantie qu'elles
restent synchronisées.

**Pas une migration vers `hsl(var(--zN))` partout** — `plan-week-calendar.tsx`/`plan-next-sessions-
list.tsx` composent `` `${zone.color}26` `` (syntaxe CSS `#rrggbbaa`, une version translucide de la
couleur de zone pour le fond d'une tuile) : cette technique exige un hex littéral à 6 chiffres,
`hsl(var(--z4))26` n'étant pas une couleur CSS valide. Remplacer `zone.color` par une fonction CSS
aurait cassé cette technique sur un chemin invérifiable visuellement dans ce sandbox. **Correctif
choisi : aligner les valeurs hex de `ZONE_COLORS` sur celles, déjà littérales, documentées en
commentaire à côté de `--z1`-`--z7` dans `globals.css`** — les deux restent deux constantes
séparées (l'une consommée en CSS var, l'autre en hex JS), mais numériquement identiques désormais,
donc plus aucun risque de dérive visuelle entre un profil de séance et la barre de phases. Vérifié
dans `globals.css` que `--z1`-`--z7` ne sont JAMAIS redéfinis sous `.dark` — une couleur de zone
Coggan reste donc la même quel que soit le thème, ce qui rend ce hex figé sûr (il ne peut jamais
diverger du thème sombre, qu'il n'a de toute façon jamais eu besoin de refléter).

Changement de valeurs de constante uniquement (`ZONE_COLORS`, `plan-calendar-types.ts`) — aucune
signature/logique touchée, `plan-calendar-types.test.ts` n'avait déjà aucune assertion sur les
valeurs hex exactes (seulement des regex `^#[0-9a-f]{6}$` insensibles à la casse) donc aucun test à
modifier. 969/969 tests inchangés, tsc/eslint/build clean. **Non vérifié à l'écran** (changement de
teinte fin — les nouvelles valeurs restent dans la même famille de couleur que les anciennes, ex.
bleu→bleu, jaune→jaune — donc risque visuel jugé faible, mais toujours invérifiable dans ce
sandbox) — à confirmer par l'utilisateur au premier rendu réel.

### Pièce 9 — Activité (detail) : graphique Puissance & FC avec fenêtres cibles ombrées

Retour utilisateur, suite directe de la pièce 8 : "Tackle... the power/HR chart next" — dernier
écart de l'étape 5 de cette restructuration ("le graphique puissance/FC avec intervalles cibles
ombrés... différé à une pièce dédiée... un risque/effort différent... invérifiable visuellement
dans ce sandbox").

**Diagnostic avant code** — `use-ride-analysis.ts`'s `generate()` fetche déjà les flux bruts
`watts`/`heartrate` seconde par seconde (`/api/intervals/activities/[id]`, déjà en place) pour
calculer `durability`/`decoupling`/`intervalAdherence`, mais les tableaux bruts eux-mêmes ne sont
JAMAIS persistés ni exposés par le hook — jetés une fois la fonction retournée. Construire ce
graphique exigeait donc une nouvelle donnée persistée, suivant le même patron que `durability`/
`decoupling`/`intervalAdherence` (voir plus haut), jamais un nouveau fetch de streams juste pour
l'affichage. `IntervalAdherenceStep` (`interval-adherence-types.ts`) porte déjà la durée de chaque
étape prévue mais pas son offset cumulé (seulement une variable locale `cursor`, jamais exposée) —
reconstruit par simple cumul plutôt que par un changement de signature de `computeIntervalAdherence`.

**`ride-chart-types.ts`** (nouveau, pur/testé, `src/components/coach/`) :
- **`downsampleRideSeries(watts, heartrate, maxPoints = 120)`** — réduit les flux bruts (potentiellement
  des milliers de points) à au plus 120 points moyennés par intervalle, `RideChartSeries` =
  `{totalSeconds, points: {t, watts, hr}[]}`. `watts`/`hr` restent `null` (jamais une valeur devinée)
  si l'intervalle de downsampling n'a aucune donnée réelle — ex. un flux watts plus court que le
  flux heartrate (cas déjà rencontré pour `computeDecoupling`). `null` (toute la série) si ni l'un
  ni l'autre flux n'a de données.
- **`chartSeriesRange()`** — min/max réels d'une série en ignorant les `null`, `null` (jamais 0-0)
  si aucune valeur — pour que le composant de rendu normalise l'échelle y sans jamais diviser par
  une plage inventée.
- **`buildChartLineSegments()`** — convertit la série en segments de polyligne SVG (coordonnées x/y
  déjà dans le référentiel du viewBox), **plusieurs segments plutôt qu'un seul chemin continu dès
  qu'un trou de données existe** — jamais une ligne qui interpolerait entre deux points réels
  séparés par une absence (même discipline "jamais inventé" que le reste de l'app). Un min=max (série
  plate) centre la ligne à mi-hauteur plutôt que de diviser par zéro.
- **`buildIntervalTargetWindows(steps)`** — reconstruit l'offset de départ cumulé de chaque étape
  prévue (`IntervalAdherenceStep.targetDurationSeconds`, sommé dans l'ordre) en `IntervalTargetWindow[]`
  (`{startSeconds, endSeconds, pctLow, pctHigh, verdict}`) — pour positionner les bandes ombrées du
  graphique sur son propre axe temporel, jamais une deuxième logique de découpage du flux réel.

**`RidePowerHrChart`** (`ride-power-hr-chart.tsx`, nouveau) — SVG (comme `WorkoutProfileChart`/
`RingGauge`, pas Recharts : un widget compact à deux séries + bandes ombrées, plus simple à
positionner pixel par pixel) : ligne puissance (`hsl(var(--primary))`), ligne FC (`hsl(var(--fatigue))`,
le token déjà posé à l'étape 1 de cette restructuration pour ATL — même famille sémantique
"fatigue/charge" que la FC pendant l'effort), bandes ombrées `hsl(var(--z5))` à 14% d'opacité pour
chaque fenêtre cible (même couleur/opacité que `.zones-legend`/les `<rect>` de la référence HTML).
Légende compacte (3 puces) au-dessus du graphique, n'affichant que les séries réellement présentes
(`powerSegments.length > 0`, etc.) — jamais une puce pour une ligne qui ne sera pas tracée.
`null` (composant qui ne rend rien) si ni puissance ni FC n'ont de segment à tracer.

**Persistance** (`use-ride-analysis.ts`) — `chartSeries: RideChartSeries | null` rejoint
`durability`/`decoupling`/`plannedWorkout`/`intervalAdherence` dans `StoredRideAnalysis`, calculé
une fois à `generate()` (`downsampleRideSeries(watts, heartrate)`) et écrasé à la régénération —
même raison que les trois champs existants : recalculer exigerait de refetcher les streams. Exposé
par le hook (`chartSeries: stored?.chartSeries ?? null`).

**`RideAnalysisDialog`** — nouvel encart "Puissance & FC" (icône `LineChart`), placé juste après le
bandeau `effortContext` et avant l'encart Durabilité — même position relative que la carte
"Puissance & FC" dans la référence HTML (entre les KPIs et le tableau "Intervalles"/l'analyse du
coach). `targetWindows` calculé via `useMemo`/`buildIntervalTargetWindows(intervalAdherence.steps)`,
`undefined` si `intervalAdherence` est `null` (aucune comparaison prévu/réalisé possible pour cette
sortie) — le graphique s'affiche alors sans bandes ombrées plutôt que de ne pas s'afficher du tout.
`chartSeries` absent (analyse générée avant ce correctif, jamais recalculée rétroactivement, ou
sortie sans flux seconde par seconde exploitable — voir `streamsError`) → l'encart entier ne
s'affiche pas, jamais un graphique vide.

Tests (`ride-chart-types.test.ts`, 12 nouveaux : downsampling avec/sans trou de données et au-delà
de `maxPoints`, plage min/max avec/sans valeurs nulles, segments de ligne continus/coupés par un
trou/série plate, cumul des fenêtres cibles) — 981/981 au total, tsc/eslint/build clean. **Non
vérifié à l'écran** (même limite `favicon.ico` que le reste de cette restructuration) — le tracé SVG
lui-même (échelle, segments coupés, bandes ombrées superposées aux lignes) est invérifiable
visuellement dans ce sandbox ; à confirmer par l'utilisateur à la prochaine analyse IA régénérée
d'une sortie avec flux seconde par seconde disponible.

### Pièce 10 — Aujourd'hui : salutation, carte séance muscu en hero-grid, WeekStrip avec aujourd'hui + résumé de charge

Retour utilisateur, capture d'écran jointe de la référence affinée ("make the Aujourd'hui page as
the attached") : un dernier écart visible entre l'écran réel et la référence — eyebrow date +
"Bonjour {Prénom}" en tête (jamais construit jusqu'ici), la carte "séance du jour" MUSCULATION
encore en simple liste (contrairement à son pendant vélo, déjà `.hero-grid` depuis la Pièce 7), et
la bande "Cette semaine" qui excluait le jour même (pour éviter un doublon avec la grande carte
au-dessus) alors que la référence montre la tuile d'aujourd'hui surlignée dans la bande.

**`<TodayGreeting>`** (`today-greeting.tsx`, nouveau) — eyebrow (jour + date, `date-fns`/`fr`) +
"Bonjour {Prénom}" (premier prénom du `displayName` Firebase, replié sur la partie locale de
l'email, jamais un prénom deviné au-delà de ce que l'athlète a renseigné). Volontairement
INDÉPENDANT des données du plan — ne lit que `useUser()`, pas une deuxième instance de
`useTrainingPlan()` (qui agrège budget/gouverneur/mémoire coach, bien trop lourd juste pour un
prénom) : la ligne "Semaine N/T · Phase · Jj avant l'objectif · Voir le plan ›" reste donc là où
elle vivait déjà (`training-plan-tab.tsx`, sa propre instance du hook), pas fusionnée sur la même
rangée que la référence — un risque de duplication de lecture Firestore jugé pire qu'un alignement
pixel-parfait. Rendu en tête de `cycling/page.tsx`, avant `PerformanceBento`.

**`StrengthSessionCard` restylée en `.hero-grid`** (`daily-workout-tab.tsx`) — même patron que la
carte "séance du jour" vélo (`showPlanCard`, Pièce 7) : liste d'exercices numérotée (`01`/`02`...,
mono) à gauche, colonne `.stack` à droite (stat box Durée + stat box Séries — somme de `ex.sets` —
+ "Démarrer la séance" pleine largeur + rangée "Logger"/"Déplacer"). Les affordances d'édition
(bouton `+1 série` par exercice, `AddStrengthExerciseDialog`) — toujours visibles avant ce
correctif, jamais montrées par la référence au premier coup d'œil — repliées derrière un nouveau
disclosure "Modifier les exercices" (même patron `Collapsible` que "Modifier le script de la
séance" côté vélo).

**"Déplacer" — fonctionnalité réelle, pas un bouton décoratif** (jamais inventé sans effet) :
`moveStrengthSessionDate()` (`use-daily-workout.ts`, nouveau mutateur) reprend EXACTEMENT la même
mécanique que `moveSessionDate` (`use-training-plan.ts`, onglet Plan) — `clampDateToWeek` borne la
nouvelle date aux limites de la semaine en cours, puis un simple `updateDoc` sur
`sampleSessions[sessionIndex].date`, jamais une deuxième logique de déplacement. Exposé via une
`Popover` (icône `CalendarDays` + `<Input type="date">`) plutôt qu'un sélecteur toujours visible —
`StrengthSessionCard` reçoit `week`/`onMoveDate` en props OPTIONNELS (masquent le bouton si
absents) ; les 3 appelants de ce composant dans `daily-workout-tab.tsx` (séance strength datée
aujourd'hui par le plan, séance muscu de la semaine via le toggle Vélo/Salle, draft généré par
`dailyStrengthRecommendation`) pointent tous vers la MÊME semaine (`planWeek`, déjà confirmé par
lecture de `findWeekStrengthSession(planWeek)`/`generateStrengthSession()` — les trois chemins
restent dans `planWeek.sampleSessions`), donc `week={planWeek}` suffit aux trois.

**WeekStrip ("Cette semaine")** (`plan-next-sessions-list.tsx`) — `hideToday` (qui excluait le jour
même de la bande, pour éviter un doublon visuel avec `DailyWorkoutTab` juste au-dessus) retiré :
son seul appelant (`training-plan-tab.tsx`) ne le passait de toute façon que pour ce motif, rendu
caduc par la référence elle-même, qui montre la tuile d'aujourd'hui surlignée dans la bande à côté
de la grande carte — redondant mais intentionnel. Le titre redevient toujours "Cette semaine" (plus
de branchement `hideToday ? ... : 'Prochains jours'`, la seule valeur `false` de ce prop n'étant
plus jamais atteinte) ; l'ancienne plage de dates affichée à droite du titre ("13 oct – 19 oct")
est remplacée par **`summarizeWeekStripLoad()`** (`training-plan-types.ts`, pur/testé) — somme des
`durationMinutes` déjà visibles dans la fenêtre de 7 jours, par `sessionKind`, formatée "6h20 vélo
· 1h30 force" (`formatMinutesShort()`, même convention `XhYY` que `formatDuration()`,
`activity-format.ts`, en minutes plutôt qu'en secondes).

Tests (`training-plan-types.test.ts`, 4 nouveaux pour `summarizeWeekStripLoad` — fenêtre vide,
somme vélo/muscu séparée sur plusieurs jours, accumulation de plusieurs séances du même type,
jour `weekNotGenerated` ignoré) — 985/985 au total, tsc/eslint/build clean. **Non vérifié à l'écran**
(même limite `favicon.ico` que le reste de cette restructuration) — la salutation, le gabarit
`1fr_200px` de la carte muscu et la bande incluant aujourd'hui sont invérifiables visuellement dans
ce sandbox ; à confirmer par l'utilisateur au premier rendu réel.

### Pièce 11 — Aujourd'hui simplifiée : retrait de la grille Indicateurs, budget/gouverneur/PMC déménagés vers Plan

Retour utilisateur, deux nouvelles captures d'écran jointes — l'une recadrée de la référence, l'autre
explicitement désignée par l'utilisateur comme **"celui avec les graphes est le site en prod"** (donc
la vraie page Aujourd'hui en prod, pas la référence) : "ok il manque pas mal de structure, regarde
les screenshots ci joint... en jaune la section doit se limiter seulement a ces indicateurs et dans
ce format de presentation, en vert l'activité du jour wrap sur une premier partier et dans la
deuxieme partie le temps et les capacités de partage; en rouge le plan pour le semaine (simplifié)".

**Diagnostic** — la capture "prod" révélait qu'Aujourd'hui affichait, SOUS la carte ReadinessStrip
(déjà alignée sur la référence, voir Pièces 4/10), une grille séparée "Entraînement" (Riegel/Fitness
CTL/Fatigue ATL/FTP/Puissance critique, `MetricTile`×5 dans `performance-bento.tsx`) — absente de la
référence, qui ne montre QUE le panneau à 5 cellules "en jaune". Plus bas, la page affichait encore
"Budget de la semaine"/"Gouverneur de charge interne"/"Courbe de Performance (12 semaines)"/"Charge
hebdomadaire (TSS)" — également absents de la référence. Les deux retraits touchent une
fonctionnalité construite et documentée à travers plusieurs audits antérieurs de ce même fichier
("Indicateurs Cyclisme — audit propriétaire", "Fueling vs Workload"...) qui insistaient explicitement
sur la visibilité de ces métriques — donc, par discipline "jamais supprimé sans demander" déjà en
place dans ce projet, `AskUserQuestion` avant tout retrait plutôt qu'une interprétation unilatérale
des zones colorées du screenshot :
- *"La grille Indicateurs séparée... que doit-il en advenir ?"* → **"La retirer d'Aujourd'hui
  (recommandé)"** — CTL/ATL restent visibles via la légende de la cellule "Forme (TSB)" de
  ReadinessStrip (`formeTrendCaption`, déjà en place depuis la Pièce 4) ; Riegel/FTP/Puissance
  critique n'ont alors plus de point d'entrée direct depuis Aujourd'hui (leurs pages détail
  `/cycling/metric/[id]` existent toujours, simplement plus liées depuis ici) — compromis
  explicitement nommé dans la question, accepté quand même.
- *"Budget kJ/Gouverneur/PMC/TSS... doivent-ils rester sur la page... ou en sortir aussi ?"* →
  **"Les faire sortir d'Aujourd'hui entièrement."**

**`performance-bento.tsx`** — réduit à la seule `<ReadinessStrip .../>` : la grille `MetricTile`
"Entraînement" (et son hint "Renseignez vos records de puissance...", et `LogMetricDialog`) retirés
avec tout le calcul devenu mort DANS CE FICHIER (`enduranceIndex`, `criticalPowerModel`,
`powerRecords`, `isAutoSynced`, le composant `MetricTile`/`safeRound` local) — `usePowerCurve`/
`fitEnduranceCurve`/`fitCriticalPower`/`LogMetricDialog` restent des modules partagés utilisés
ailleurs (pages détail `/cycling/metric/riegel`/`criticalPower`, `PowerCurveCard`...), donc non
touchés, seuls leurs imports dans CE fichier disparaissent.

**`cycling/page.tsx`** — la `<section>` `KJBudgetWidget`/`GovernorWidget` et l'appel `<PmcTab .../>`
retirés, avec leurs dépendances devenues mortes sur cette page : `useGovernor()`, `useFitnessChart()`
(et les consts `fitnessOldest`/`newest`/`subDays`), l'import dynamique de `PmcTab`. La page ne garde
plus que `TodayGreeting` → `PerformanceBento` (ReadinessStrip seul) → `TrainingPlanTab` (séance du
jour + 7 prochains jours, inchangé).

**`plan-tab.tsx`** — budget/gouverneur/PMC réapparaissent ici (`/plan`), dans un bloc `metricsSection`
partagé entre les DEUX branches de rendu du composant (plan actif, et "aucun plan actif"/formulaire
"Nouveau plan") : ni le budget kJ ni le gouverneur ni la PMC ne dépendent d'un plan actif (ils
tournaient déjà sans cette condition sur `/cycling` avant ce déménagement), donc les masquer tant
qu'aucun plan n'existe aurait été une régression, pas juste un déplacement. Nouvelles instances de
`useAthlete()`/`useFitnessChart()`/`useGovernor()` — lectures depuis le contexte Intervals.icu déjà
partagé (`useIntervalsContext()`, vérifié dans `use-intervals.tsx` : `useAthlete`/`useFitnessChart`
ne font qu'un `useMemo` sur des données déjà fetchées une fois par le provider), donc aucun nouveau
fetch réseau — même patron que les doubles instances de `useTrainingPlan()` déjà en place entre
`training-plan-tab.tsx` et ce fichier. `PmcTab`/`KJBudgetWidget`/`GovernorWidget` importés
statiquement (pas un second `next/dynamic` imbriqué) : `PlanTab` lui-même est déjà chargé en lazy
depuis `/app/plan/page.tsx` (`next/dynamic`), donc Recharts (la dépendance que `PmcTab` tire) se
retrouve déjà code-splitté dans le même chunk que le reste de l'écran de gestion du plan — exactement
le même bénéfice de code-splitting qu'avant (jamais payé au premier rendu d'Aujourd'hui), juste
déplacé d'un point de split à un autre. Chaque widget gère déjà sa propre dégradation "non connecté"/
"donnée insuffisante" en interne (`NotConfiguredBanner` dans `PmcTab`, `MetricCard isAvailable` dans
`KJBudgetWidget`, `STATUS_META.insufficient_data` dans `GovernorWidget`) — aucune condition
supplémentaire nécessaire ici, confirmé en relisant chacun des trois avant de les déplacer sans
filet.

Aucune nouvelle logique pure, aucun test touché — 985/985 inchangés, tsc/eslint/build clean (`/cycling`
redescend en taille de bundle, `/plan` récupère exactement ce que `/cycling` perd — confirmé dans la
sortie de `next build`). **Non vérifié à l'écran** (même limite `favicon.ico` que le reste de cette
restructuration) — la disparition de la grille Indicateurs et l'apparition de budget/gouverneur/PMC
sur `/plan` sont invérifiables visuellement dans ce sandbox ; à confirmer par l'utilisateur au
premier rendu réel. Les parties "en vert" (carte séance hero-grid) et "en rouge" (WeekStrip simplifié
incluant aujourd'hui) du retour utilisateur étaient déjà couvertes par la Pièce 10 — aucune action
supplémentaire identifiée pour elles dans cette pièce.

### Pièce 12 — Aujourd'hui : en-tête fusionné, contexte dédoublonné, "À noter" déplacé en bas

Retour utilisateur, deux nouvelles captures d'écran (une de la référence recadrée, une de l'app
réelle en prod) : "regarde encore la premier capture est ce que je veux; ajuste accordingly tu vois
sur le screenshot de l'app actuel il y a encore beaucoup de differences." Diff lu capture contre
capture plutôt que deviné, trois écarts concrets et bâtissables identifiés (un quatrième,
"Météo de la prochaine sortie", explicitement écarté — voir plus bas) :

**1. Bug réel trouvé en diffant : un badge affichait un dump brut plutôt qu'un repère compact** —
la capture prod montre, entre le bandeau RPE et la séance du jour, un bloc de texte qui ressemble à
une fuite de debug : "Semaine 7 du plan. Reprise progressive modérée : 1 VO2max court (4x4 min...)"
puis "Récup 6.9h · HRV 48.715027ms · FC repos 55bpm · Readiness 48/100" — un HRV à 6 décimales
n'est écrit nulle part ailleurs dans l'app sous cette forme. Root cause, lue dans
`daily-workout-tab.tsx` : c'était bien le badge `<Badge>Semaine {planWeek.weekNumber} du plan ·
{planWeek.focus}</Badge>` déjà existant — `focus` est un champ texte libre généré par l'IA, qui peut
être une phrase entière plutôt qu'un court libellé, faisant ressembler ce badge à un paragraphe de
debug plutôt qu'à un repère de contexte compact ; et le badge `<Badge>Récup {recovery.hrv}ms...</Badge>`
juste à côté n'arrondissait jamais `recovery.hrv`/`recovery.sleepHours` (pas de `Math.round`),
affichant la décimale brute reçue d'Intervals.icu. Les deux badges retirés entièrement plutôt que
seulement corrigés en arrondi : leur contenu est de toute façon ENTIÈREMENT redondant avec deux
sources déjà affichées ailleurs sur le même écran — la ligne d'en-tête "Semaine N/T · Phase · Jj
avant l'objectif" (point 2 ci-dessous) pour la première, et les cellules Récupération/Sommeil/
HRV·FC repos de `ReadinessStrip` (juste au-dessus) pour la seconde — jamais la référence ne montre
ces badges. `recovery` devient alors un destructure mort dans `DailyWorkoutTab()`, retiré.

**2. En-tête fusionné sur une seule rangée** — la référence montre "Bonjour Maxime" et "Semaine
7/12 · Build · 47j avant le test FTP ›" sur la MÊME ligne (salutation à gauche, lien plan à droite) ;
l'app affichait ces deux éléments sur deux lignes séparées (`TodayGreeting` dans `cycling/page.tsx`,
le lien plan dans `training-plan-tab.tsx`) — exactement le compromis documenté dans la Pièce 10 comme
"un risque de duplication de lecture Firestore jugé pire qu'un alignement pixel-parfait". Résolu
SANS dupliquer de lecture : `<TodayGreeting />` déménage DANS `training-plan-tab.tsx` (qui a déjà sa
propre instance de `useTrainingPlan()` pour calculer cette ligne), dans un conteneur flex commun
(`justify-between`, salutation à gauche/lien à droite) — aucun nouveau hook, juste un déplacement de
composant. `cycling/page.tsx` ne rend donc plus `<TodayGreeting />` lui-même. Le header est
construit AVANT le early-return `isLoadingPlan` (`const header = (...)`, rendu dans les deux
branches) pour que la salutation reste visible immédiatement, sans attendre le premier chargement du
plan.

**3. "À noter" (RPE manquants) déplacé en bas de l'écran** — la référence montre `PendingFeedbackBanner`
APRÈS "Cette semaine" (en bas de page, à côté d'une carte météo non construite — voir plus bas) ;
l'app le montrait juste après l'en-tête, AVANT la séance du jour. Simple réordonnancement JSX dans
`training-plan-tab.tsx` — `<PendingFeedbackBanner />` déplacé après `<PlanNextSessionsList>`.

**Écarté consciemment : carte "Météo de la prochaine sortie"** — la référence montre une deuxième
carte, à côté de "À noter", avec la prévision météo de la prochaine sortie planifiée (température/
vent/pluie/tenue suggérée) + un lien "Changer l'heure ou le lieu". Cette fonctionnalité N'EXISTE PAS
actuellement — la construire exigerait de retrouver la prochaine sortie planifiée, fetcher une
prévision météo réelle pour cette date/lieu, et suggérer une tenue — une vraie nouvelle feature, pas
un ajustement de mise en page. Construire ça maintenant irait aussi à l'encontre d'une décision
utilisateur déjà prise et documentée dans ce même fichier ("Coach Aujourd'hui : retour au flux
séquentiel" — "j'enlèverais d'ailleurs le côté météo que j'aimerais simplement garder ad hoc" — la
météo avait justement été DÉ-EMPHASISÉE sur cet écran). Non construite ici, consciemment, plutôt que
réintroduite silencieusement sous couvert d'un alignement visuel.

**Écarté consciemment : la barre d'onglets "Aujourd'hui / Plan / Détail activité" + le sélecteur de
thème "Clair/Sombre/Auto" visibles en haut de la référence** — ce sont les commandes internes du
fichier HTML de référence lui-même (un mockup statique multi-écrans dans un seul fichier, qui a
besoin de sa propre navigation pour basculer entre ses captures), pas du chrome applicatif à
reproduire : l'app a déjà sa propre navigation à 3 destinations (sidebar desktop/bottom nav mobile,
voir Pièce 3 de cette même restructuration) et son propre bouton de thème (`/settings`,
`useTheme()`). Dupliquer une barre d'onglets en plus de la sidebar créerait une deuxième navigation
concurrente, jamais demandée explicitement.

Aucune nouvelle logique pure — 985/985 tests inchangés, tsc/eslint/build clean. **Non vérifié à
l'écran** (même limite `favicon.ico` que le reste de cette restructuration) — le nouvel en-tête
fusionné et la nouvelle position de "À noter" sont invérifiables visuellement dans ce sandbox ; à
confirmer par l'utilisateur au premier rendu réel.

### Pièce 13 — Activité (detail) : en-tête restylé, table "Intervalles" (FC max), "Analyse du coach" consolidée

Retour utilisateur, capture d'écran jointe d'une maquette "Activité (detail)" : "Can you build the
activity view like this." Contrairement aux pièces précédentes (qui restylaient un écran déjà
proche de la référence), `RideAnalysisDialog` n'avait encore jamais été relu contre cette maquette
depuis le début du chantier — plusieurs écarts structurels, pas seulement cosmétiques.

**Reste un `Dialog`, pas une route** — convention déjà explicitement actée dans ce même fichier
("Étape 5 — Activités" : "convention déjà établie dans toute l'app, jamais remise en cause ici") et
non remise en cause par cette pièce : le lien "‹ Activités" de la référence devient un bouton qui
appelle simplement `onOpenChange(false)` (ferme le dialogue), pas une navigation de page. `hideDefault
Close` (déjà existant sur `DialogContent`, voir `recipe-detail-dialog.tsx`) remplace le X par défaut
par ce lien, dans un en-tête en flux normal — même patron que la refonte du dialogue recette.

**En-tête restructuré** — eyebrow "JOUR D MOIS · PLAN Sn" + titre/badges sur la même ligne (RPE en
pastille neutre, "Réalisée" en pastille primary-tintée — même vocabulaire que le badge "Réalisée" de
`PlanSessionDetail`, jamais un vert littéral inventé pour l'occasion). Nouveau prop `date?: string`
(yyyy-MM-dd) : l'eyebrow ne peut pas toujours dériver la date depuis `ride?.start_date_local`, car
l'appel depuis `daily-workout-tab.tsx` (carte "Séance réalisée") ne passe jamais de `ride` complet
(juste un `activityId`) — chaque appelant passe donc sa propre date déjà connue (`rides-journal-
tab.tsx` : `ride.start_date_local` ; `plan-session-detail.tsx` : `session.date` ; `daily-workout-
tab.tsx` : aujourd'hui, par construction). "PLAN Sn" nécessitait une donnée qui n'existait encore
nulle part dans le pipeline : `PlannedWorkoutLike.planWeekNumber` (nouveau champ optionnel,
`use-ride-analysis.ts`) — peuplé depuis `planSessionRef.weekNumber` (déjà stocké sur
`workoutProposals/{date}`, voir "Proposition du jour ajuste le plan" plus haut) pour la branche
proposition, ou directement `week.weekNumber` pour la branche plan actif — jamais une deuxième
lecture, les deux étaient déjà en main dans `findPlannedWorkoutForDate`. Le titre devient
`plannedWorkout?.title || rideLabel` (le titre de la séance prévue plutôt que le headline IA,
qui migre vers la carte "Analyse du coach" ci-dessous) ; `rideLabel` reste affiché en sous-titre
discret quand il diffère du titre (ex. le vrai nom de l'activité sur Intervals.icu).

**Table "Intervalles" (remplace la liste verticale "Respect des intervalles")** — colonnes `# /
Durée / Puissance / vs cible / FC max`, précédée d'une légende "Cible X–Y W (A–B % FTP)" (bornes de
la première étape — suppose un script à intensité uniforme, le cas courant d'un bloc d'intervalles
répétés ; l'écart par ligne reste exact même sur un script hétérogène). Deux champs manquaient pour
cette table, ajoutés à `IntervalAdherenceStep` (`interval-adherence-types.ts`) au même point de
calcul que le reste du step — jamais une deuxième logique de découpage :
- **`targetWattsLow`/`targetWattsHigh`** — bornes cible en watts réels, dérivées du FTP PENDANT
  qu'il est encore en scope dans `computeIntervalAdherence` (jamais reconstruites depuis un %FTP déjà
  arrondi, ce qui introduirait une erreur d'arrondi en cascade). Permettent `adherenceDeltaLabel()`
  (nouvelle fonction pure/testée) : "dans la cible" pour une étape `within`, sinon l'écart signé en
  watts vs la borne franchie (ex. "-9 W") — exactement la colonne "vs cible" de la référence.
- **`actualMaxHr`** — FC max réelle de la même tranche, `null` sans flux FC disponible pour cette
  sortie. `computeIntervalAdherence()` accepte désormais un paramètre optionnel `heartrate` (même
  tableau déjà fetché pour le découplage cardiaque, voir plus haut — jamais un deuxième fetch),
  découpé avec le MÊME cumul d'offsets que `watts` plutôt qu'une deuxième fenêtre.
- **Couleur de la colonne "vs cible" : déviation consciente de la maquette.** La référence semble
  utiliser une seule teinte orange pour toute la colonne, y compris les lignes "dans la cible" ;
  `ADHERENCE_COLOR` (déjà existant dans ce fichier, vert pour `within`/orange pour `below`/`above`)
  est conservé tel quel plutôt qu'aplati à une couleur unique — reste plus informatif qu'une couleur
  uniforme, et c'est une convention déjà en place dans ce composant avant cette pièce.

**"Analyse du coach" — consolidation en une seule carte narrative** — la référence montre UNE carte
(icône étoile) avec une phrase d'accroche en gras + explication, puis "Prochaine fois :" en gras +
recommandation, puis un lien "Sources" — pas 4 blocs séparés (bandeau `effortContext`, liste
"Points forts", liste "À travailler", bloc "Pour la suite") comme avant cette pièce. **Aucun champ de
sortie IA retiré** (le schéma `rideAnalysis` n'a pas changé) — seulement regroupés dans une seule
carte `bg-primary/5` : `headline` (gras) + `summary` en tête de paragraphe, `effortContext` en texte
secondaire juste après, `strengths`/`improvementAreas` en liste compacte à puces colorées (au lieu de
deux blocs à grand en-tête), `recommendation` sous "Prochaine fois :" en gras, puis un lien "Sources"
en bas à droite. **`SourceCitation` généralisé** (`showLabel?: boolean`, nouveau prop, défaut `false`
— comportement inchangé pour tous les appels existants) pour afficher le libellé en texte à côté de
l'icône (jusqu'ici icône seule partout) : `<SourceCitation ruleIds={['ride-analysis-7-one-sentence-
synthesis']} label="Sources" showLabel />` — la règle qui gouverne justement le format synthèse-en-
une-phrase de cette carte, la seule citation directement applicable à ce contenu précis (aucune des
autres règles `ride-analysis-*` n'est spécifique au texte narratif plutôt qu'à un encart chiffré).

**Durabilité/Découplage cardiaque : conservés, pas dans la référence mais pas retirés sans
qu'on le demande** — restent entre le graphique Puissance & FC et la table Intervalles, même
position qu'avant cette pièce. La maquette ne les montre pas, mais ce sont de vraies fonctionnalités
déjà livrées (voir "Analyse de sortie : encarts Durabilité + Découplage" plus haut) — "construire
comme la maquette" a été lu comme "ajouter/restyler ce qu'elle montre", pas "retirer ce qu'elle ne
montre pas".

Tests (`interval-adherence-types.test.ts`, 5 nouveaux : bornes watts dérivées du FTP, FC max calculée
depuis un flux réel, `null` sans flux FC, les 3 cas d'`adherenceDeltaLabel` ; `ride-chart-types.test.ts`
mis à jour pour les nouveaux champs requis du type) — 991/991 au total, tsc/eslint/build clean. **Non
vérifié à l'écran** (même limite `favicon.ico` que le reste de cette restructuration) — l'en-tête
restylé, la table Intervalles et la carte "Analyse du coach" consolidée sont invérifiables
visuellement dans ce sandbox ; à confirmer par l'utilisateur au premier rendu réel.

### Pièce 14 — Activités : panneau inline "dernière activité" avec flèches précédent/suivant

Retour utilisateur, capture d'écran de la page Activités à l'appui : "I was expecting this page to
change, in a way where i would have the analysis of the last ride and a toggle to the different
activities." La pièce 13 (ci-dessus) n'avait restylé que le `Dialog` ouvert au clic sur une ligne —
l'utilisateur attendait que la page Activités ELLE-MÊME s'ouvre sur l'analyse de la dernière sortie,
pas seulement une liste qu'il faut cliquer pour voir chaque analyse.

**Décision de layout, tranchée par l'utilisateur (`AskUserQuestion`, 2 options)** : **panneau inline
au-dessus de la liste** (plutôt qu'un remplacement complet de la liste par une vue maître-détail) —
un nouveau `.lc-card` montre l'analyse complète de la dernière activité, avec des flèches ‹/›
pour parcourir les activités récentes ; la liste du Journal reste en dessous, inchangée (chaque ligne
garde son propre déclencheur vers le `Dialog`, pour un coup d'œil rapide sans perdre sa place dans
la liste).

**`RideAnalysisPanel`** (`ride-analysis-dialog.tsx`) — reçoit `rides: IntervalsActivity[]` (déjà
triées du plus récent au plus ancien par l'appelant), state local `index` (0 = la dernière, la
sélection par défaut). **Zéro deuxième logique de calcul** : extraction de `useRideAnalysisView()`
(hook interne au fichier, regroupe tout ce que `RideAnalysisDialog` calculait déjà — header eyebrow/
titre/RPE, `KpiGrid`, fenêtres cibles, légende "Cible...") et `RideAnalysisBody()` (le gros bloc JSX
chart/durabilité/découplage/table Intervalles/carte "Analyse du coach") — les deux désormais
partagés entre `RideAnalysisDialog` et `RideAnalysisPanel`, un seul point de calcul/rendu pour les
deux surfaces plutôt qu'une copie qui pourrait diverger. `RideAnalysisDialog` ne change pas de
comportement (toujours un `Dialog`, voir Pièce 13) — seulement sa propre implémentation interne,
désormais un fin wrapper autour de ces deux éléments partagés.

**`defaultRideLabel()`** (exportée) — même repli nom-réel-ou-date-formatée que `rides-journal-tab.tsx`
utilisait déjà pour chaque ligne, réutilisé tel quel pour le panneau plutôt que dupliqué une
deuxième fois.

**`rides-journal-tab.tsx`** — `sortedRides` (`useMemo`, tri par `start_date_local` décroissant,
indépendant de `journalEntries` qui fusionne vélo+muscu pour la LISTE) alimente `<RideAnalysisPanel>`,
rendu avant le `<Card>` du Journal (masqué si `sortedRides.length === 0` — pas de panneau vide avant
le premier chargement). Scopé aux activités Intervals.icu uniquement (pas les séances muscu
loguées, qui ont leur propre analyse — `StrengthAnalysisDialog`, sans équivalent panneau ici, hors
scope de cette demande).

Tests : aucun nouveau (extraction JSX/hook, aucune nouvelle logique pure — `useRideAnalysisView`/
`RideAnalysisBody` sont des recombinaisons de code déjà testé indirectement via le reste du pipeline)
— 991/991 inchangés, tsc/eslint/build clean. **Non vérifié à l'écran** (même limite `favicon.ico`
que le reste de cette restructuration) — le panneau inline, ses flèches précédent/suivant et le
partage visuel avec le dialogue sont invérifiables visuellement dans ce sandbox ; à confirmer par
l'utilisateur au premier rendu réel.

## Audit du texte d'un ami décrivant un coach concurrent — 3 points bas risque intégrés, 6 grands paris consciemment différés

Retour utilisateur : un long message collé, écrit par un ami (un des trois créateurs — "Raymon,
Anneke and me", l'un scientifique) d'un coach cycliste concurrent, décrivant ce que fait son
produit (sourcing scientifique par règle, planification multi-sport unifiée, maladie/courbatures/
alcool/cycle menstruel affectant le plan, VO2max/puissance critique/durabilité, muscu/course à
pied/natation/triathlon, météo avec seuil personnel, chaîne vêlo comptant les km mouillés double) —
"Can you consider the text below from a friend and integrate all this in our app."

**Audit mené par lecture du code avant tout changement** (même discipline que "Audit Join Cycling"/
"Refonte inspirée de Frive/Join" plus haut — jamais une adoption aveugle d'une description d'un
produit tiers) plutôt qu'une implémentation à l'aveugle d'une demande qui mélange des correctifs
mineurs et des pivots de produit majeurs :

**Déjà couvert, parfois plus rigoureusement que décrit** — le sourcing par règle avec niveau de
preuve (fort/modéré/faible/convention/hypothèse, R-numérotées) existe déjà en profondeur
(`src/domain/cycling/evidence/`, documenté dans quasiment chaque section de ce fichier) ; météo
dégradée → home trainer, muscu programmée à distance des séances clé (`checkTimingBeforeKeySession`,
S05), mauvaise nuit → séance ajustée, longue sortie → fourchette glucides, analyse IA après chaque
sortie, planification en phases/blocks/repos/taper, lien plan↔sorties — tous déjà construits et
documentés plus haut dans ce fichier.

**3 points bas risque, intégrés dans ce chantier** :
- **Maladie/courbatures/alcool comme signaux de récupération** — `HealthMetric`/`HealthMetricLike`
  (`lifestyle-types.ts`) gagnent `isIll`/`muscleSoreness` (0-10)/`alcoholUnits`, manuels uniquement
  (`LogMetricDialog`, aucun équivalent Intervals.icu/WHOOP à fusionner). `computeReadiness()` :
  `isIll` PLAFONNE le score à 15 (constante plate — `ILLNESS_READINESS_OVERRIDE` — un choix produit,
  pas une valeur sourcée, même statut que `SEVERE_WIND_THRESHOLD_KMH`/`READINESS_TREND_FULL_SWING_PCT` ;
  une maladie n'a pas de "degré" qui aurait un sens à moyenner, contrairement au stress/l'humeur) ;
  `muscleSoreness` rejoint la moyenne comme une composante de plus, inversée comme `stressScore`
  (0 courbature → 100). **L'alcool, lui, n'est JAMAIS une composante numérique** — texte source :
  "alcohol noted as a possible explanation" — nouvelle fonction pure `buildRecoveryNotes()` compose
  des notes texte-libre (maladie/courbatures élevées/alcool) relayées TELLES QUELLES au coach IA via
  un nouveau champ `recoveryNotes` sur `recovery` (`dailyWorkoutRecommendation`/
  `dailyStrengthRecommendation`), avec une règle de prompt partagée (`RECOVERY_NOTES_GUIDANCE`,
  fichier plain — même raison que `structured-workout-syntax.ts`, voir "Un fichier 'use server' ne
  peut exporter QUE des fonctions async" plus bas) qui interdit explicitement de traiter l'alcool
  comme un verdict en soi.
- **Limite de vent personnelle** — texte source : "a ride moves indoors when rain or wind passes
  your own limit." `SEVERE_WIND_THRESHOLD_KMH` (`ai/weather.ts`, 40 km/h) était une constante plate
  unique pour tous les athlètes. `isSevereWeather(forecast, windLimitKmh = SEVERE_WIND_THRESHOLD_KMH)`
  accepte désormais un seuil personnalisé — comportement IDENTIQUE pour tout appelant qui ne le
  passe pas. Nouveau doc singleton `users/{uid}/settings/weatherPreferences` (`windLimitKmh?:
  number`, hook `useWeatherPreferences()`, même patron "un doc par préoccupation" que
  `settings/trainingPreferences`/`settings/biometrics` — aucune règle Firestore dédiée nécessaire)
  + `WeatherPreferencesCard` (Réglages, après Rappels). `dailyWorkoutRecommendation` reçoit ce
  réglage (`windLimitKmh`, optionnel) et l'utilise partout où `SEVERE_WIND_THRESHOLD_KMH` était cité
  en dur dans le prompt (texte d'alerte météo inclus) — absent, retombe sur la constante par défaut.
- **Caveat recherche nutrition** — texte source : "the nutrition numbers... come almost entirely
  from research on men, and it says so." **Décision consciente de NE PAS affirmer ce fait précis
  sur R32/R33** (les deux papiers que `metabolism.ts` cite pour Ten-Haaf) : l'accès réseau direct aux
  papiers originaux est bloqué depuis ce sandbox (même limite documentée partout ailleurs dans ce
  fichier), donc leur composition exacte par sexe n'a pas pu être vérifiée — l'affirmer comme un fait
  établi aurait été exactement le genre de "chiffre inventé" que ce projet refuse systématiquement
  ailleurs. Caveat honnête à la place, dans `/nutrition/fueling` (carte "Méthode de calcul", sous la
  description du BMR) et dans le commentaire de tête de `metabolism.ts` : la littérature historique
  en physiologie du sport sur-représente souvent les sujets masculins, composition de CES études
  précisément non vérifiée depuis ce sandbox, imprécision plus marquée pour une athlète femme
  possible sans pouvoir la quantifier ici.

**6 points consciemment différés, PAS construits dans ce chantier** — chacun est soit un pivot de
produit majeur (changer ce que LifeCycle EST), soit une fonctionnalité de santé personnelle
sensible, soit bloqué par une donnée absente du modèle actuel ; aucun n'est un simple ajout
mineur comme les 3 ci-dessus, donc aucun n'a été deviné/construit sans confirmation explicite :
- **Charge d'entraînement unifiée multi-sport** — confirmé par lecture du code : `use-governor.ts`
  filtre explicitement les activités `WeightTraining` HORS de son calcul
  (`isReimportedStrengthActivityType`, voir "Revue externe UX/engine — pièce 2" plus haut) — le
  gouverneur de charge interne est délibérément cycliste (zones de puissance Coggan, %FTP). Unifier
  muscu/course/natation dans le même signal que le vélo (texte source : "a gym session, a run or a
  swim counts in the same training load as a ride") toucherait ce module central et plusieurs
  widgets qui en dépendent (Budget kJ, CTL/ATL/TSB affichés) — un chantier à part entière.
- **Course à pied, natation, bricks triathlon** — confirmé absent par grep sur tous les flows IA
  (`Run`/`Swim`/`triathlon`/`brick` n'apparaissent jamais comme une vraie fonctionnalité). Un vrai
  pivot cycling-only → multi-sport, pas un ajout — contredirait directement l'identité actuelle de
  l'app ("LifeCycle Pro... centralise les données de performance CYCLISTE", en-tête de ce fichier).
- **Suivi du cycle menstruel** — confirmé absent par grep. Donnée de santé personnelle sensible
  (texte source : "if you track it, recovery takes it into account and the rest week can follow
  it") — nécessiterait une conception d'opt-in explicite, pas une case ajoutée au formulaire
  existant sans qu'on le demande.
- **Métrique VO2max** — confirmée absente par grep (les occurrences trouvées sont toutes des
  mentions incidentes dans d'autres contextes — zones, evidence, ride-analysis). Construirait une
  nouvelle tuile sur une formule qu'il faudrait d'abord sourcer dans `evidence/constants.ts` selon
  la discipline `Constant<T>`/`sourced`/`pending` déjà en place — pas improvisée ici.
- **Km mouillés comptant double pour la cire de chaîne** — texte source : "bike maintenance counts
  wet kilometres double for the chain wax." Vérifié infaisable proprement avec les données
  actuelles : `IntervalsActivity` ne porte AUCUN champ de géolocalisation/météo (confirmé par grep
  sur `interface IntervalsActivity`) — corréler chaque sortie passée à sa météo réelle exigerait un
  géocodage + un appel météo HISTORIQUE par sortie, une vraie nouvelle infrastructure, pas un calcul
  dérivable des données déjà en main (contrairement aux 3 points construits ci-dessus). Deviner un
  multiplicateur sans cette donnée réelle serait exactement le genre de "chiffre inventé" que ce
  projet refuse ailleurs.
- **"Morning briefing"/avertissements type "semaines fatiguées sans progrès"** — chevauche déjà
  partiellement `TodayGreeting`/`ReadinessStrip`/`TrainingPlanTab` (Aujourd'hui) et
  `PlanAttentionBadge`/`checkLoadProgressionWithoutDeload` (vigilance du plan), mais aucun digest
  proactif unique n'existe sous cette forme précise — une vraie nouvelle fonctionnalité de synthèse/
  notification, pas un correctif ponctuel comme les 3 ci-dessus.

Tests (`lifestyle-types.test.ts`, 10 nouveaux — override maladie, moyenne courbatures,
`buildRecoveryNotes` ×5, `mergeDailyWellness`/`pickLatestWithData` passthrough des 3 nouveaux
champs ; `weather.test.ts`, 1 nouveau pour le seuil de vent personnalisé) — 1001/1001 au total,
tsc/eslint/build clean. **Non vérifié à l'écran** (même limite `favicon.ico` que le reste de ce
fichier) — `LogMetricDialog`/`WeatherPreferencesCard` sont invérifiables visuellement dans ce
sandbox ; comme pour tout correctif de prompt précédent, le comportement réel de
`recoveryNotes`/`RECOVERY_NOTES_GUIDANCE` est invérifiable sans `ANTHROPIC_API_KEY` — à confirmer
par l'utilisateur au premier usage réel. Les 6 points différés restent ouverts pour une future
discussion explicite plutôt que construits à l'aveugle.

## Gestion du plan — objectifs multi-saison (chantier en 4 phases)

Retour utilisateur : "l'utilisateur doit pouvoir modifier le plan a tout moment, de plus le plan
peux avoir plusieurs objectif... camp d'entrainement en renseignant les date, la longeur et le
denivelé et pourquoi pas un lien vers le site, pareil pour une course, une cyclosportive... un
objectif peut etre l'amelioration d'un qualité tel que Vo2 max, grimpeur, sprinter... l'utilisateur
peux toujours donner un lien vers un site externe et l'IA de l'app irias se renseigner... l'objectif
est de pouvoir... plannifier sa saison complete... A chaque changement, par une validation,
l'utilisateur demande une nouvelle generation du plan... envois (pour l'instant un email) a
l'utilisateur lorsque le nouveau plan est dispo."

**Audit avant code** — confirmé par lecture directe : `CoachGoal` était plat
(`eventName`/`eventDate`/`targetOutcome`/`priority`, aucun champ structuré distance/dénivelé/lien/
type) et `trainingPlanGeneration` construit un plan vers EXACTEMENT un seul objectif
(`TrainingPlan.eventDate` est une date unique en tête du doc, dont dépendent `computePlanProgress`,
la barre de phases, le header "Jj avant l'objectif"). "Plusieurs objectifs" + "planifier sa saison
complète" n'est donc pas une extension mineure — un vrai redesign du modèle de données ET de la
périodisation du générateur. Deux décisions bloquantes posées à l'utilisateur avant tout code
(`AskUserQuestion`) : (1) fournisseur d'email (aucune infra email dans l'app aujourd'hui, hors
Firebase Auth lui-même) — **Resend retenu** ; (2) ambition de la refonte — **saison complète,
objectifs multiples** retenue (plutôt qu'un objectif principal unique enrichi, l'option plus petite
proposée en alternative). Chantier scindé en 4 phases, une PR par phase — même discipline que tous
les autres chantiers multi-pièces de ce fichier.

### Phase A — Modèle de données `CoachGoal` + CRUD (livrée)

**`CoachGoal`** (`coach-memory-types.ts`) étendu avec un vrai système de type, tous les nouveaux
champs optionnels pour rester rétrocompatible avec tout objectif créé avant ce chantier :
- **`kind?: GoalKind`** (`'race' | 'cyclosportive' | 'camp' | 'quality'`) — absent = `'race'`
  (`resolvedGoalKind()`), jamais un objectif de qualité par défaut.
- **`eventDate?`** (race/cyclosportive : la date ; camp : la date de DÉBUT) + **`endDate?`** (camp
  uniquement, date de fin) — **`eventDate` devient optionnel** : un objectif de qualité n'a
  structurellement pas de date (un focus continu, pas une échéance) — `goalAnchorDate()` renvoie
  `null` pour ce cas, jamais une date inventée pour en faire un pseudo-événement.
- **`distanceKm?`/`elevationM?`** — race/cyclosportive/camp uniquement, jamais une estimation si
  l'athlète ne les connaît pas.
- **`externalUrl?`** — lien vers le site de l'événement/du camp, pour la recherche IA (Phase B).
- **`researchSummary?`/`researchedAt?`** — champs réservés à la Phase B (pas encore écrits par
  aucun code dans cette phase), affichés/lus dès maintenant partout où un objectif est rendu, pour
  ne pas avoir à retoucher ces call sites une deuxième fois à la Phase B.
- **`qualityFocus?: QualityFocus`** (`'vo2max' | 'climbing' | 'sprint' | 'endurance' | 'threshold'`)
  — quality uniquement.

**Nouveaux helpers purs/testés** : `resolvedGoalKind()`, `isQualityGoal()`, `goalAnchorDate()`
(date d'ancrage pour le tri/la périodisation, `null` pour un objectif de qualité),
`sortGoalsForDisplay()` (objectifs datés du plus proche au plus lointain, objectifs de qualité à la
fin). `upcomingGoals()` (déjà existante, consommée par `plan-tab.tsx` pour le sélecteur "Nouveau
plan") réécrite sur `goalAnchorDate()` plutôt que sur `eventDate` brut — un objectif de qualité n'y
apparaît jamais ("upcoming" n'a pas de sens pour un focus continu), comportement inchangé pour tout
objectif daté existant.

**`coach-goal-form-fields.tsx`** (nouveau, partagé par ajout/édition — même raison que
`recipe-form-fields.tsx`) — un sélecteur de type en tête, puis des champs conditionnels : date
unique pour course/cyclosportive, début+fin pour un camp, sélecteur de qualité (sans date) pour un
objectif de qualité ; distance/dénivelé/lien affichés pour les trois types datés uniquement.
`buildGoalFormData()`/`buildGoalUpdatePatch()` (purs) construisent le patch Firestore — jamais une
clé `undefined` (Firestore la refuse) ; `buildGoalUpdatePatch()` efface explicitement
(`deleteField()`) tout champ qui ne s'applique plus au kind choisi (ex. éditer un camp en objectif
de qualité efface `endDate`/`distanceKm`/`elevationM`/`externalUrl` — jamais laissés orphelins,
incohérents avec le nouveau kind) ; `researchSummary`/`researchedAt` sont effacés avec `externalUrl`
puisqu'un résumé de recherche n'a plus de sens sans le lien dont il vient.

**`EditCoachGoalDialog`** (nouveau) — retour utilisateur explicite : "l'utilisateur doit pouvoir
modifier... à tout moment". Jusqu'ici un objectif ne pouvait être QUE créé ou supprimé, jamais
corrigé (il n'y avait presque rien à éditer avant ces nouveaux champs). `GoalsPanel`
(`coach-memory-tab.tsx`) affiche désormais un badge de type, les dates selon le kind (plage pour un
camp, libellé de qualité sans date pour un objectif de qualité), distance/dénivelé si renseignés, un
lien "Voir le site" si présent, et un bouton Modifier à côté de la suppression existante — triés via
`sortGoalsForDisplay()` plutôt que le tri brut sur `eventDate` d'avant (qui aurait crashé sur un
objectif de qualité sans date).

**Portée volontairement limitée, consciemment différée** :
- **`trainingPlanGeneration`/`use-training-plan.ts`'s `generate()` restent sur le modèle
  mono-objectif actuel** — toujours UN objectif daté choisi dans le formulaire "Nouveau plan"
  pilote le plan (fix défensif appliqué pour la nouvelle optionalité d'`eventDate`, aucun changement
  de comportement). La vraie périodisation multi-objectifs ("planifier sa saison complète") est la
  **Phase C**, pas construite ici — ajouter les champs/l'UI d'abord, refondre le générateur ensuite,
  plutôt que les deux en même temps dans un seul changement invérifiable.
- **Les outils Stella (`update_goal`/`add_goal`, `coach-chat-flow.ts`) ne gèrent pas encore
  kind/distance/dénivelé/lien/qualité** — seul `eventDate` est passé en optionnel (fix de
  compilation, Stella continue de citer "objectif de qualité, pas de date" plutôt que de planter
  sur un objectif sans date déjà en mémoire) ; étendre les deux outils pour que Stella puisse créer
  un camp ou un objectif de qualité en conversation reste à faire, pas glissé dans cette phase.
- **`buildCoachContext()`** (`coach-context.ts`) lit déjà les nouveaux champs (kind/dates/distance/
  dénivelé/`researchSummary`) pour que tous les flows coach (Proposition du jour, Plan, Stella,
  analyse de récupération/de sortie) voient ces objectifs enrichis dès cette phase — un objectif de
  qualité est listé séparément ("objectif de qualité continu, pas de date"), jamais avec un "dans N
  jours" inventé.
- **Phase B (recherche IA du lien) / Phase C (générateur saison multi-objectifs) / Phase D
  (modification à tout moment + régénération explicite + email Resend)** restent à construire,
  chacune sa propre PR.

Tests (`coach-memory-types.test.ts`, nouveau — 17 tests pour `resolvedGoalKind`/`isQualityGoal`/
`goalAnchorDate`/`upcomingGoals`/`sortGoalsForDisplay`/`countActiveInjuries`/`hasLifestyleContent`)
— 1018/1018 au total, tsc/eslint/build clean. **Non vérifié à l'écran** (même limite `favicon.ico`
documentée partout ailleurs dans ce fichier) — le nouveau sélecteur de type/les champs conditionnels
des dialogues Ajouter/Modifier un objectif sont invérifiables visuellement dans ce sandbox ; à
confirmer par l'utilisateur au premier usage réel.

### Phase B — Recherche IA du lien d'un objectif (livrée)

Retour utilisateur (chantier "Gestion du plan — objectifs multi-saison", voir Phase A ci-dessus) :
"l'utilisateur peux toujours donner un lien vers un site externe et l'IA de l'app irias se
renseigner sur la course etc pour aider a definir le plan d'entraînement." Phase A avait déjà posé
`externalUrl`/`researchSummary`/`researchedAt` sur `CoachGoal` et le rendu dans `buildCoachContext()`
— cette phase construit le mécanisme de recherche lui-même : un fetch RÉEL de la page (jamais un
contenu halluciné), résumé par Claude, jamais une distance/un dénivelé inventé pour ce qui ne figure
pas explicitement sur la page.

**`src/ai/page-text.ts`** (nouveau, fichier plain — pas `'use server'`, pas de schéma Zod, voir "Un
fichier 'use server' ne peut exporter QUE des fonctions async" plus bas) — `fetchPageText(url)` fait
le fetch réel (User-Agent dédié, timeout 10s, `AbortSignal.timeout`) et ne lève jamais : dégrade vers
`{text: '', error}` sur lien invalide, protocole non http(s), réponse non-2xx, content-type non
textuel, ou contenu vide une fois extrait. `stripHtmlToText()` (pur, testé) retire
`<script>`/`<style>` (contenu inclus) et les commentaires HTML, puis toutes les balises restantes,
décode les entités courantes, compresse les espaces — pas une tentative de rendu fidèle, juste assez
de texte lisible pour un LLM. `truncateForPrompt()` (pur, testé) coupe à 6000 caractères par défaut,
en reculant jusqu'au dernier espace pour éviter de trancher un mot au milieu.

**`src/ai/flows/research-goal-link-flow.ts`** (nouveau, `'use server'`) — `researchGoalLink({url,
eventName})` appelle `fetchPageText()` d'abord (échoue proprement, `FlowResult` en erreur, si la
page n'est pas lisible) puis `generateJson()` avec le texte extrait. **Jamais `invokeCoachJson`** :
ce flow ne prend aucune décision d'entraînement, il résume une page — même famille que
`cyclingOutfitRecommendation`/`identifyPlant`, pas les 6-7 flows "coach". Output
`{summary, distanceKm: number|null, elevationM: number|null}` — règle de prompt explicite : "Ne cite
QUE ce qui est explicitement écrit sur la page... dis 'non précisé sur le site' ... jamais une
valeur inventée", exactement la discipline déjà appliquée à `fetchWeatherForecast`/
`TEN_HAAF_COEFFICIENTS` ailleurs dans ce fichier. Le texte de la page peut être tronqué, multilingue,
ou contenir du bruit de navigation/publicité — le prompt instruit explicitement le modèle à l'ignorer
plutôt que d'halluciner une distance "plausible" pour un nom d'événement qu'il reconnaîtrait.

**`use-research-goal-link.ts`** (nouveau hook, `coach-memory-tab.tsx`) — `research(goal)` appelle le
flow puis écrit `researchSummary`/`researchedAt` sur `coachGoals/{id}`. **"Manual wins"** — même
discipline que `mergeDailyWellness()` : `distanceKm`/`elevationM` ne sont back-fillés par le résultat
de la recherche QUE si l'athlète ne les a pas déjà saisis lui-même (`goal.distanceKm == null &&
result.data.distanceKm != null`) — une valeur manuelle n'est jamais silencieusement écrasée par une
extraction automatique, qui peut se tromper sur une page ambiguë. Patch typé `Record<string, any>`
(pas `unknown`) pour `updateDoc()` — même piège TypeScript déjà rencontré et documenté en Phase A
pour `buildGoalUpdatePatch()` (Firestore's `UpdateData<T>` refuse `unknown`).

**UI** (`coach-memory-tab.tsx`, `GoalsPanel`) — un bouton "Analyser le lien" (`Sparkles`, devient
"Ré-analyser le lien" une fois un résumé déjà présent) apparaît à côté de "Voir le site", visible
uniquement quand `externalUrl` est renseigné — pas de recherche possible sans lien, cohérent avec la
Phase A (le champ n'existe que pour les objectifs datés). Le résumé, une fois obtenu, s'affiche dans
un encart teinté sous l'objectif avec sa date de recherche (`researchedAt`) — jamais caché derrière
un second clic, pour que le coach IA et l'athlète lisent la même information.

**Aucun lien automatiquement dispatché vers le générateur de plan dans cette phase** — comme en
Phase A, `trainingPlanGeneration` continue de lire `researchSummary` uniquement via
`buildCoachContext()` (déjà câblé en Phase A). La vraie périodisation multi-objectifs qui exploitera
pleinement cette recherche (adapter les semaines de build/peak au terrain/dénivelé décrit) reste la
Phase C.

Tests (`page-text.test.ts`, nouveau — 10 tests pour `stripHtmlToText`/`truncateForPrompt`) —
1028/1028 au total, tsc/eslint/build clean. **Non vérifié à l'écran** (même limite `favicon.ico`
documentée partout ailleurs dans ce fichier) — le bouton d'analyse et l'encart de résumé sont
invérifiables visuellement dans ce sandbox ; le comportement réel du flow (qualité du résumé,
fidélité aux règles "jamais inventé" sur une vraie page) est également invérifiable sans accès
réseau à un site externe depuis ce sandbox et sans `ANTHROPIC_API_KEY` — à confirmer par
l'utilisateur au premier usage réel.

### Phase C — Générateur de plan multi-objectifs (livrée)

Retour utilisateur (chantier "Gestion du plan — objectifs multi-saison", voir Phases A/B ci-dessus) :
"l'objectif est de pouvoir... plannifier sa saison complète et du coup à l'IA de développer au mieux
ce plan d'entraînement." Avant cette phase, `trainingPlanGeneration` ne pouvait piloter un plan que
vers UN SEUL objectif daté — cette phase fait réellement périodiser le plan autour de PLUSIEURS
objectifs à la fois, avec affûtage avant chacun et reconstruction entre deux, les objectifs de
qualité (sans date) teintant le focus en continu plutôt que de piloter la durée.

**`trainingPlanGeneration`** (`training-plan-generation-flow.ts`) — `goal` (singulier) remplacé par
`goals` (`z.array(PlanGoalInputSchema).min(1)`, kind/dates/distance/dénivelé/qualityFocus/
researchSummary/targetOutcome/priority par objectif). Les sections du prompt distinguent désormais
**OBJECTIFS DATÉS DU PLAN** (triés du plus proche au plus lointain, chacun avec sa date/mesure/
recherche IA — voir Phase B) et **OBJECTIFS DE QUALITÉ DU PLAN** (sans échéance). Principes de
périodisation réécrits : un "peak"/"taper" avant CHAQUE objectif daté qui tombe dans la fenêtre du
plan (jamais un seul pic en fin de plan s'il y en a plusieurs), une phase "build"/"base" de
reconstruction entre deux objectifs consécutifs, un objectif daté hors de la fenêtre du plan
simplement mentionné dans `warnings` (jamais un affûtage prématuré forcé pour lui), et les objectifs
de qualité qui doivent se refléter dans le `focus` des semaines build/peak en continu (même règle de
spécificité déjà en place, généralisée au pluriel) — sans schéma de sortie changé, seul l'input/le
prompt évoluent.

**Durée du plan — jusqu'au PLUS LOINTAIN objectif daté sélectionné** (`use-training-plan.ts`,
`generate()`) — `weekCount` était calculé depuis l'unique objectif ; calculé désormais depuis
`goalAnchorDate()` du plus lointain des objectifs DATÉS passés à `generate()`, toujours clampé à
`clampPlanWeeks()` (~6 mois, inchangé — "au-delà, régénérer plus près de l'événement est plus
fidèle qu'un seul appel longue portée"). Un objectif plus lointain que cette fenêtre reste cité au
modèle (pour sa prise en compte narrative/warnings) mais ne s'étend jamais au-delà de ce plafond.
**L'objectif PRINCIPAL reste le plus proche des objectifs datés** (`eventName`/`eventDate`/
`targetOutcome` top-level sur `TrainingPlanDoc`, inchangés) — pour que tout code existant qui ne
connaît qu'un seul objectif (`computePlanProgress`, l'en-tête "Jj avant l'objectif", la
recalibration via `use-recalibrate-plan.ts`) continue de fonctionner sans changement : un plan de
saison affiche toujours "dans combien de jours est MON PROCHAIN objectif", pas le dernier de la
saison.

**`PlanGoalSnapshot`/`buildGoalSnapshots()`** (`training-plan-types.ts`, pur/testé) — nouveau champ
`TrainingPlanDoc.goals?: PlanGoalSnapshot[]`, une trace de TOUS les objectifs retenus à la
génération (jamais retouchée par une recalibration, même discipline que `originalWeeks`) — pour
qu'un plan continue de raconter fidèlement pour quoi il a été construit même si l'athlète modifie/
supprime un objectif après coup. `buildGoalSnapshots()` omet chaque champ optionnel absent plutôt
que `undefined` (Firestore refuse `undefined`, même piège déjà documenté en Phase A pour
`buildGoalUpdatePatch()`) — pas encore consommé par aucune UI dans cette phase (préparation pour une
future narration/vue multi-objectifs plus riche, hors scope ici).

**`checkGoalTapering()`** (`training-plan-types.ts`, pur/testé) — garde-fou déterministe EN PLUS de
la règle de prompt "affûte avant CHAQUE objectif daté", même discipline que `flagFtpTestWeek()`/
`stripWeekdayMentions()` : une instruction de prompt seule reste une préférence que le modèle peut
ignorer, jamais une garantie. Pour chaque objectif daté dont l'échéance tombe dans la fenêtre du
plan généré, vérifie que la semaine qui la contient OU celle juste avant est en phase "taper"/
"peak" — sinon, une chaîne d'avertissement honnête ajoutée à `warnings` (jamais une correction
automatique de la périodisation choisie par l'IA — retoucher un choix éditorial déterministement
serait un second auteur qui contredit le premier, pas la correction d'un fait objectif comme une
date). Un objectif daté hors de la fenêtre du plan est silencieusement ignoré ici — hors de portée
de CE plan, déjà géré par la règle de prompt correspondante.

**UI** (`plan-tab.tsx`, "Créer un plan"/"Nouveau plan") — le `Select` à choix UNIQUE est remplacé
par une liste à CASES À COCHER de tous les objectifs datés à venir (`upcomingGoals()`), toutes
pré-sélectionnées par défaut dès leur chargement (`goalSelectionInitRef`) — "planifier sa saison
complète" par défaut plutôt qu'un objectif isolé, l'athlète peut ensuite décocher un objectif
devenu caduc sans le supprimer de sa mémoire coach. Les objectifs DE QUALITÉ n'ont, eux, jamais de
case à cocher — ils n'ont pas de date qui pourrait les rendre "hors de propos" pour ce plan précis,
donc toujours inclus par construction dès qu'ils existent (juste mentionnés en une ligne
d'information, avec leurs libellés `QUALITY_FOCUS_LABELS`). Le bouton "Générer le plan" reste
désactivé tant qu'aucun objectif daté n'est coché (`selectedGoalIds.size === 0`).

**Portée volontairement limitée, consciemment différée** : la recalibration (`use-recalibrate-
plan.ts`/`training-plan-recalibration-flow.ts`) reste single-goal (`plan.eventName`/`eventDate`) —
elle a déjà accès à TOUS les objectifs via `buildCoachContext()` (câblé en Phase A), donc reste
goal-aware pour le contexte qualitatif, mais sa logique de recalibration elle-même ne raisonne
toujours qu'autour de l'objectif principal ; approfondir sa propre conscience multi-objectifs reste
pour une future phase si le besoin se confirme à l'usage. Les outils Stella (`recalibrate_plan`,
`set_weekly_availability`) ne changent pas non plus de ce chantier. **Phase D (modification à tout
moment avec validation explicite + email Resend) reste à construire, sa propre PR.**

Tests (`training-plan-types.test.ts`, 11 nouveaux — `buildGoalSnapshots` ×5, `checkGoalTapering` ×6)
— 1039/1039 au total, tsc/eslint/build clean. **Non vérifié à l'écran** (même limite `favicon.ico`
documentée partout ailleurs dans ce fichier) — la liste à cases à cocher et son texte d'aide sont
invérifiables visuellement dans ce sandbox ; le comportement réel de la périodisation multi-
objectifs (le modèle respecte-t-il bien la règle "un pic par objectif" en pratique, au-delà du
garde-fou déterministe qui ne vérifie qu'un minimum) est invérifiable sans `ANTHROPIC_API_KEY` — à
confirmer par l'utilisateur à la prochaine génération réelle d'un plan avec plusieurs objectifs.

### Phase D — Email "le nouveau plan est disponible" (livrée)

Retour utilisateur (chantier "Gestion du plan — objectifs multi-saison", voir Phases A-C ci-dessus) :
"A chaque changement, par une validation, l'utilisateur demande une nouvelle génération du plan,
l'IA travaille en profondeur ces changements et envoie (pour l'instant un email) à l'utilisateur
lorsque le nouveau plan est disponible." Diagnostic avant code : "modifier le plan à tout moment"
avec "une validation" existait en réalité déjà en substance — le bouton "Nouveau plan" (toujours
visible quand un plan est actif, voir `plan-tab.tsx`) ouvre le MÊME formulaire multi-objectifs que
Phase C, pré-sélectionne les objectifs déjà retenus, et son bouton "Générer le plan" EST la
validation explicite qui déclenche une vraie régénération IA ; le dialogue "Disponibilité" a, lui
aussi, déjà son propre bouton "Valider" qui régénère réellement le contenu de la semaine en cours
(`generateWeekSessions`). La seule pièce manquante pour satisfaire la demande au complet : "envoie
un email lorsque le nouveau plan est disponible" — jamais construit jusqu'ici, aucune infra email
dans l'app (seuls les emails Firebase Auth natifs — reset de mot de passe — existaient).

**Fournisseur retenu dès le cadrage du chantier (`AskUserQuestion`, avant la Phase A) : Resend.**
Package `resend` ajouté aux dépendances.

**`src/lib/email-notifications.ts`** (nouveau, fichier plain — jamais `'use server'`, voir "Un
fichier 'use server' ne peut exporter QUE des fonctions async") — `sendPlanEmail(to, {subject,
body})` appelle l'API Resend (texte brut, pas de template HTML — "pour l'instant un email" pris au
sérieux : un canal minimal plutôt qu'un vrai système de notifications transactionnelles, à faire
évoluer si le besoin se confirme à l'usage). `FROM_ADDRESS` réutilise `pelotonadvisor.com`, déjà
l'adresse de contact établie pour cette app (voir "Page `/privacy`" plus haut) — nécessite un
domaine VÉRIFIÉ dans Resend avant de fonctionner réellement, geste opérationnel pour l'utilisateur
non faisable depuis ce sandbox. Lève une erreur si `RESEND_API_KEY` est absente ou si Resend refuse
l'envoi — volontairement : c'est l'appelant (la route) qui porte la discipline best-effort via son
propre `try/catch`, même répartition déjà en place pour `sendPushNotification`/`/api/notifications/
send`.

**`/api/notifications/email`** (nouvelle route, miroir exact de `/api/notifications/send` —
notification push, chantier B3) — même garde de sécurité : vérifie le jeton Firebase Auth du client
appelant via `adminAuth().verifyIdToken()` et envoie TOUJOURS à l'email porté par CE jeton
(`decoded.email`), jamais une adresse prise dans le corps de la requête — sans cette garde,
n'importe qui connaissant un idToken valide (le sien) pourrait faire pointer l'envoi vers l'adresse
de son choix. Best-effort par construction : toute erreur (clé absente, domaine non vérifié, quota)
redescend en `200` avec un simple `console.error`, jamais une erreur bruyante pour un appel que le
client traite déjà comme fire-and-forget.

**`notify-plan-ready.ts`** (nouveau, `src/components/cycling/`) — `notifyPlanReady(user, subject,
body)`, miroir client exact de `notifyAnalysisReady` (chantier B3, `use-strength-session-analysis.ts`)
: récupère le jeton via `user.getIdToken()`, poste vers la route ci-dessus, avale toute erreur (jamais
attendu par l'appelant — le plan est déjà persisté avant cet appel). Appelé aux DEUX points de
"validation explicite → régénération IA réelle" identifiés dans le diagnostic ci-dessus :
- **`generate()`** (`use-training-plan.ts`) — après la création/régénération complète d'un plan
  (nouveau plan OU objectifs modifiés via "Nouveau plan", Phase C), citant le nom du plan, sa durée,
  et le prochain objectif.
- **`handleValidateAvailability`** (`plan-tab.tsx`) — après la validation du dialogue
  "Disponibilité", UNIQUEMENT dans la branche où `generateWeekSessions(week)` a réellement régénéré
  le contenu de la semaine (jamais dans la branche "aucun plan actif", où rien n'a été régénéré).
  ⚠️ Cite la disponibilité `next` (le paramètre du callback), pas l'état local `weeklyAvailability` —
  celui-ci n'a pas encore été répercuté dans CE rendu au moment de l'appel (`setWeeklyAvailability`
  est asynchrone), citer l'ancien total aurait affiché une disponibilité déjà obsolète.

**Portée volontairement limitée, consciemment différée** — la recalibration automatique/à la
demande (`recalibrateNow`) n'envoie PAS cet email : elle a déjà son propre toast, reste un
ajustement plus léger (elle ne touche que les semaines restantes, jamais une régénération complète)
que la "nouvelle génération" décrite dans la demande, et tourne aussi silencieusement en automatique
— lui ajouter un email aurait pu en spammer un à chaque ouverture de l'onglet Plan. Les outils
Stella (`recalibrate_plan`, `set_weekly_availability`) n'envoient pas cet email non plus, pour la
même raison (le premier passe par la même recalibration légère ; le second n'écrit qu'une
préférence, sans régénération immédiate — voir son propre commentaire de fichier).

**`apphosting.yaml`** — `RESEND_API_KEY` ajoutée, **commentée** (même piège déjà documenté pour
`INTERVALS_OAUTH_CLIENT_ID`/`INTERVALS_WEBHOOK_SECRET` : le déploiement échoue tant que le secret
Secret Manager correspondant n'existe pas) — à décommenter une fois l'utilisateur ayant créé un
compte Resend, vérifié un domaine d'expédition, et exécuté `firebase apphosting:secrets:set
resend-api-key` + accordé l'accès à ce backend (même geste opérationnel que pour Strava/Intervals
OAuth, non faisable depuis ce sandbox — aucun accès `firebase`/`gcloud` ici).

Aucun nouveau test (orchestration réseau/Admin SDK pure, aucune logique pure à isoler — même
discipline que les autres routes serveur de ce fichier) — 1039/1039 tests inchangés, tsc/eslint/
build clean (`/api/notifications/email` apparaît dans la sortie de `next build` comme nouvelle
route, 38 routes au total). **Non vérifié à l'écran NI en conditions réelles** — invérifiable sans
`RESEND_API_KEY`/domaine vérifié (absents de ce sandbox) et sans accès à un vrai compte Firebase
Auth avec email ; à confirmer par l'utilisateur une fois le secret Resend configuré en prod.

## Mémoire coach déménagée de Coach vers Plan

Retour utilisateur, capture d'écran du pill-switcher Blessures/Style de vie/Objectifs/Faits
retenus à l'appui : "je pense qu'il serait bien de bouger ces data sous plan ?" — ce panneau
(`CoachMemoryTab`) vivait jusqu'ici dans Coach (`/coach`, la destination "Activités"), derrière le
menu "Plus" aux côtés de Bibliothèque (voir "Page Coach restructurée : 7 → 6 sous-onglets" plus
haut).

**Diagnostic** — placement historique sans lien direct avec Activités (sorties/détail/analyse) ;
en revanche, Objectifs pilote DIRECTEMENT la génération de plan (`plan-tab.tsx`'s `NewPlanForm`
lit déjà `memory.goals` via `upcomingGoals()`/`isQualityGoal()`, voir "Gestion du plan — objectifs
multi-saison" plus haut) et les 3 autres sous-onglets (blessures/style de vie/faits retenus)
alimentent le même `buildCoachContext()` que ce plan consomme — Plan est donc la vraie destination
thématique, pas Coach.

**`CoachMemoryTab` réutilisé tel quel** (aucune logique dupliquée) — seul son point d'entrée
change : un bouton "Mémoire coach" (`BrainCircuit`) dans l'en-tête de `plan-tab.tsx` (les deux
branches — formulaire "Nouveau plan"/aucun plan actif, et plan actif) ouvre un `Sheet` (`side=
"bottom"`, `max-h-[85vh]`, même patron que les feuilles de détail du calendrier du plan,
`plan-week-calendar.tsx`) contenant le composant intact. Chargé en `next/dynamic` — même
discipline de lazy-loading que son ancien hôte (`coach/page.tsx` le chargeait déjà ainsi) : le
contenu (4 sous-onglets, dialogues d'ajout/édition d'objectif/blessure) ne doit jamais alourdir le
chargement initial de `/plan`, qui affiche déjà la grille complète du plan.

**`coach/page.tsx`** — `'memory'` retiré de `VALID_TABS` (6 → `['rides', 'weather', 'library']`),
`CoachMemoryTab` plus jamais importé ici, le menu "Plus" ne garde plus que Bibliothèque. Le texte
d'aide "Ajoutez d'abord un objectif..." (`NewPlanForm`, `plan-tab.tsx`) et la règle du prompt
système de Stella sur la suppression d'un objectif/d'une blessure (`coach-chat-flow.ts`) sont
mis à jour pour pointer vers ce nouveau bouton plutôt que l'ancien onglet Coach disparu.

Aucune nouvelle logique pure, aucun test touché — 1039/1039 inchangés, tsc/eslint/build clean
(`/coach` redescend en taille de bundle, `/plan` récupère ce composant en chargement à la demande).
**Non vérifié à l'écran** (même limite `favicon.ico` documentée partout ailleurs dans ce fichier)
— à confirmer par l'utilisateur au premier rendu réel.

## Bug réel corrigé : dialogues CRUD sans ascenseur — formulaire plus long que la fenêtre inatteignable

Retour utilisateur, capture d'écran du dialogue "Ajouter un objectif" (`AddCoachGoalDialog`, le
Sheet "Mémoire coach" déménagé sur Plan ci-dessus) : "quand je rentre un objectif le formulaire de
saisie n'a pas d'ascenceur de navigation ce qui rend la saisie difficile." Sur un type d'objectif
daté, ce formulaire empile type/nom/date/priorité/distance/dénivelé/lien/résultat visé — largement
plus haut que la fenêtre sur mobile — et le bouton "Enregistrer" (dans `DialogFooter`) devenait
inatteignable.

**Root cause, structurelle plutôt que propre à ce seul dialogue** — `DialogContent` (`ui/dialog.tsx`)
n'a jamais eu de contrainte de hauteur ni de `overflow-y-auto` par défaut. Chaque dialogue qui a fini
par dépasser la hauteur de la fenêtre a dû le redécouvrir et le corriger individuellement via
`contentClassName`/`className` (`max-h-[85vh|90vh] overflow-y-auto`, déjà en place sur
`add-bike-dialog.tsx`/`ride-analysis-dialog.tsx`/`edit-meal-dialog.tsx`... — 8 fichiers au total) —
mais environ un TIERS des ~19 dialogues qui passent par `CrudDialogShell` (`add-coach-goal-dialog.tsx`/
`edit-coach-goal-dialog.tsx` compris) ne l'avaient encore jamais fait, simplement parce que leur
formulaire n'avait pas encore été poussé assez loin pour que le symptôme apparaisse.

**Correctif posé une seule fois, dans le chrome partagé** — `CrudDialogShell` (`ui/crud-dialog-
shell.tsx`), dont la raison d'être explicite est justement "le chrome autour [des dialogues], qui ne
diffère jamais" (voir son commentaire de tête), pose désormais `max-h-[90vh] overflow-y-auto` par
défaut sur son `DialogContent` — `cn()` (tailwind-merge) laisse un `contentClassName` explicite
écraser cette valeur par défaut sans conflit, donc les dialogues déjà corrigés un par un (`add-bike-
dialog.tsx` et consorts, qui passent déjà `max-h-[90vh] overflow-y-auto`) ne changent pas de
comportement — seuls ceux qui n'avaient encore jamais eu ce correctif en bénéficient maintenant.
Les dialogues qui n'utilisent PAS `CrudDialogShell` (ex. `ride-analysis-dialog.tsx`, déjà corrigé
individuellement) restent inchangés, hors scope de ce fichier partagé.

Changement de classes CSS uniquement, aucune logique pure touchée — 1039/1039 tests inchangés,
tsc/eslint/build clean. **Non vérifié à l'écran** (même limite `favicon.ico` documentée partout
ailleurs dans ce fichier) — à confirmer par l'utilisateur au premier rendu réel, en particulier sur
le formulaire "Ajouter un objectif" qui a motivé ce correctif.

## Recherche IA du lien d'un objectif : vraie "vision de coach" (profil/difficulté/charge/points d'attention)

Retour utilisateur, suite directe de la Phase B ("Gestion du plan — objectifs multi-saison", voir
plus haut) : "quand l'IA analyse le site donné pour la course, je pense qu'il faut en ressortir une
vision de coach, quel est cet objectif, les difficultés, le profile, la charge de travail,
l'objectif final, les points d'attention etc... une analyse complète." La Phase B livrée ne
produisait qu'un `summary` (2-4 phrases) + `distanceKm`/`elevationM` — un résumé factuel plat, pas
la décomposition en vraies catégories de coaching demandée.

**`research-goal-link-flow.ts` — output étendu de 3 à 7 champs** : `profile` (terrain, répartition
du dénivelé, altitude), `difficulty` (principales difficultés déductibles des faits réels),
`trainingDemands` (ce que l'épreuve demande comme capacités à l'entraînement), `finishDefinition`
("l'objectif final" — ce que signifie concrètement terminer/réussir : barrière horaire, sommet,
catégorie, format), `attentionPoints` (liste de points de vigilance spécifiques à CETTE épreuve).

**Discipline "jamais inventé", étendue aux nouveaux champs avec une nuance assumée** — `profile`/
`difficulty`/`finishDefinition` restent nullable et suivent EXACTEMENT la même règle que `distanceKm`/
`elevationM` depuis la Phase B : null si la page ne le dit pas explicitement, jamais une déduction
depuis le nom de l'événement. `trainingDemands`/`attentionPoints`, en revanche, SONT le vrai jugement
de coach demandé — une inférence légitime fondée sur les faits réels déjà extraits ("X m de D+ sur
Y km implique un travail de force en côte conséquent" est une analyse de coach acceptable), mais
jamais un détail de parcours non confirmé par le texte (le prompt interdit explicitement d'affirmer,
par exemple, qu'il y a du single-track technique si rien ne le dit). `trainingDemands` reste donc
non-nullable (toujours au moins une phrase honnête, "information insuffisante..." si la page ne donne
presque rien) — même convention que `summary` ; `attentionPoints` reste un tableau jamais `null`,
vide si rien de spécifique à signaler.

**`CoachGoal`** (`coach-memory-types.ts`) gagne 5 champs optionnels en miroir
(`researchProfile`/`researchDifficulty`/`researchTrainingDemands`/`researchFinishDefinition`/
`researchAttentionPoints`) — absents sur tout objectif analysé avant ce chantier, l'UI masque
simplement chaque section non renseignée plutôt que d'afficher un bloc vide. `use-research-goal-
link.ts` les écrit systématiquement à chaque analyse (jamais de "manual wins" ici, contrairement à
`distanceKm`/`elevationM` : ces 5 champs n'ont pas d'équivalent de saisie manuelle, une ré-analyse
les remplace donc toujours entièrement) ; `buildGoalUpdatePatch()` (`coach-goal-form-fields.tsx`)
les efface avec `researchSummary`/`researchedAt` si `externalUrl` disparaît (même raison déjà en
place : toute la recherche devient orpheline sans son lien).

**UI** (`GoalsPanel`, `coach-memory-tab.tsx`) — l'encart "Recherche IA" devient "Vision du coach IA",
avec une sous-section par champ renseigné (icône + libellé : Profil du parcours/Difficultés/Charge
de travail demandée/Réussir cet objectif/Points d'attention en liste à puces) plutôt qu'un seul
paragraphe — directement la décomposition demandée par l'utilisateur.

**Portée initialement limitée, consciemment différée** : `buildCoachContext()`/
`trainingPlanGeneration` ne citaient QUE `researchSummary` — les 5 nouveaux champs n'étaient pas
(encore) propagés dans le prompt de génération de plan, pour rester scopé à la demande réelle
("ressortir une vision" = un affichage pour l'athlète, pas une refonte du contexte envoyé au
générateur de plan). Pas de champ `targetOutcome`/objectif personnel de l'athlète passé au flow non
plus — `finishDefinition` décrit ce que l'ÉPREUVE elle-même exige pour être réussie (barrière
horaire, format...), jamais une comparaison au ressenti personnel de l'athlète, pour ne pas mélanger
recherche factuelle sur un événement et évaluation de faisabilité d'un objectif individuel (qui
reste le rôle de `trainingPlanGeneration`).

**Suite demandée explicitement : propager `researchTrainingDemands`/`researchAttentionPoints` dans
`buildCoachContext()`.** `profile`/`difficulty`/`finishDefinition` restent volontairement HORS
contexte coach — purement descriptifs du parcours, déjà couverts en substance par `distanceKm`/
`elevationM`/`researchSummary` déjà cités ; les propager en plus aurait gonflé le bloc "OBJECTIFS"
sans changer la DÉCISION d'entraînement. `researchTrainingDemands` (l'analyse de coach sur ce que
l'épreuve exige à l'entraînement) et `researchAttentionPoints` (les points de vigilance spécifiques)
sont en revanche directement actionnables pour la périodisation — un plan qui sait déjà que
l'épreuve "demande un fort travail de force en côte" ou qu'il faut "prévoir la gestion de la
chaleur" peut en tenir compte. `CoachContextGoal` (`coach-context.ts`) gagne ces deux champs
optionnels ; le rendu d'un objectif daté ajoute deux lignes indentées sous sa ligne principale,
uniquement si présentes — jamais pour un objectif de qualité (ces champs n'existent que pour un
objectif daté avec lien externe). **Aucun appelant modifié** : chaque hook qui construit déjà le
contexte coach (`use-training-plan.ts`, `use-daily-workout.ts`, `use-coach-chat.ts`,
`use-recalibrate-plan.ts`, `use-generate-week-sessions.ts`, `use-strength-session-analysis.ts`,
`recovery-insight-panel.tsx`, `use-ride-analysis.ts`, `/api/intervals/webhook`) passe déjà `goals:
memory.goals` tel quel — `CoachGoal` (le type Firestore réel) porte déjà ces deux champs depuis la
Phase A/l'enrichissement précédent, donc le typage structurel suffit, sans changement de code côté
appelant. Tout flow qui lit `coachContext` en hérite donc automatiquement, y compris
`trainingPlanGeneration` (qui a par ailleurs sa propre citation indépendante de `researchSummary`
dans `PlanGoalInputSchema`/`describeDatedGoal` — ce doublon existait déjà avant ce correctif, pas
introduit ici).

Tests (`coach-context.test.ts`, 2 nouveaux : les lignes de vigilance apparaissent quand les champs
sont présents, disparaissent quand absents) — 1041/1041 au total, tsc/eslint/build clean. **Non
vérifié en conditions réelles** — invérifiable sans `ANTHROPIC_API_KEY` (absente de ce sandbox) : le
rendu textuel lui-même est testé, mais l'effet réel sur la périodisation générée par
`trainingPlanGeneration` reste à confirmer par l'utilisateur à la prochaine génération de plan.

## Plan préparé d'avance (volume par semaine) + ajustement IA quotidien des 7 prochains jours

Retour utilisateur : "I would like the entire plan to be prepared in advance, maybe by week purpose
and so we see when it is high volume, low volume etc... and then daily I want the plan to adjust the
next seven days of exercise based on the health data collected and any other indicators." Quatre
questions posées avant tout code (`AskUserQuestion`) — l'utilisateur a choisi, à chaque fois, l'option
recommandée :
- **Portée de "préparé d'avance"** → métadonnées de semaine SEULEMENT (phase/focus/volume) —
  PAS le contenu détaillé de chaque séance pour toutes les semaines (ce qui contredirait directement
  "vue calendrier v2" : "ne pas générer tout le plan d'avance... jamais tous les appels IA du plan
  d'un coup", déjà tranché deux fois dans ce fichier).
- **Déclenchement de l'ajustement 7 jours** → automatique, une fois par jour, à l'ouverture.
- **Signaux** → les trois : récupération existante (sommeil/HRV/FC repos/readiness/CTL/ATL/TSB/RPE
  récent), météo réelle des 7 prochains jours, objectifs/échéances du plan tombant dans la fenêtre.
- **Ce qui peut changer** → le contenu ET le jour (l'option la plus agressive des deux proposées).

**Pièce A — graphe de volume par semaine** (`plan-volume-chart.tsx`) — diagnostic avant code : le
volume par semaine est en réalité DÉJÀ généré pour TOUT le plan dès sa création
(`trainingPlanGeneration` produit `targetWeeklyMinutes` pour les `weekCount` semaines en un seul
appel, voir plus haut) — déjà affiché, mais seulement en petit texte ("Heures") sur chaque ligne de
`PlanOverviewGrid`, sans jamais en montrer la FORME d'un coup d'œil. `PlanVolumeChart` (barres,
hauteur = `targetWeeklyMinutes` normalisé sur le MAX du plan, plancher 4% pour qu'une semaine recovery
à volume très bas reste visible, même convention que `workoutProfileBars`) réutilise `SEGMENT_COLOR`
(exportée depuis `plan-phase-bar.tsx` pour l'occasion — même palette de phase que la barre de phases
juste au-dessus, jamais une deuxième légende de couleurs) ; la semaine en cours se détache par un
contour (`outline`), pas une couleur à part. Posé dans `plan-tab.tsx`, juste sous `PlanPhaseBar`.

**Pièce B — ajustement IA quotidien des 7 prochains jours** (`rolling-window-adjustment-flow.ts`,
nouveau `CoachFlowId` `rollingWindowAdjustment`, scope `session-arbitration` — même famille de
décision concrète qu'une séance qu'on ajuste, jamais `plan-validation` : cycling only, aucune séance
muscu n'est jamais touchée par ce flow) — distinct des deux mécanismes déjà en place :
- `recalibrateRollingWindow` (training-plan-types.ts, chantier A antérieur) ne fait QUE du
  bin-packing MÉCANIQUE (jamais un appel IA, jamais la récupération), déclenché UNIQUEMENT quand la
  disponibilité hebdomadaire change.
- Ce nouveau mécanisme est la version IA du même reséquencement, déclenchée UNE FOIS PAR JOUR,
  indépendamment de la disponibilité — et qui peut réajuster le CONTENU d'une séance en plus de son
  jour, à partir de la récupération/météo/objectifs proches. Les deux coexistent (l'un ne remplace pas
  l'autre).

**Construction du contexte, sans aucun nouvel appel réseau de lecture** (`training-plan-types.ts`) :
- **`goalsWithinWindow()`** (pur, testé) — les objectifs du plan dont `goalAnchorDate` tombe dans la
  fenêtre de 7 dates données ; un objectif de qualité (sans date) n'y figure jamais.
- **`buildRollingAdjustmentContext()`** (pur, testé) — sépare les séances déjà datées dans la fenêtre
  en `candidates` (vélo, statut `'upcoming'`, avec un `structuredWorkout` exploitable — modifiables)
  et `fixed` (tout le reste : déjà réalisée/manquée, OU musculation QUEL QUE SOIT son statut — jamais
  modifiable par ce mécanisme). Une séance vélo sans script structuré exploitable est exclue des
  candidats plutôt que transmise avec un script vide.
- **`applyRollingWindowAdjustments()`** (pur, testé) — écrit le résultat du modèle sur les semaines,
  avec les mêmes garde-fous déterministes qu'ailleurs dans ce fichier (une règle de prompt seule
  n'est jamais une garantie) : `changed: false` → entrée ignorée ; `newDate` reclampée dans les bornes
  de SA PROPRE semaine (`clampDateToWeek`) et jamais avant aujourd'hui ; une collision avec une AUTRE
  séance déjà sur la date clampée retombe sur la date D'ORIGINE plutôt que d'écraser silencieusement
  un autre jour (le contenu peut quand même changer sur cette date d'origine) ; une entrée dont
  `(weekNumber, sessionIndex)` ne correspond à AUCUN candidat réel (hallucination, séance fixe citée
  par erreur) est ignorée. Une entrée qui retombe en no-op après reclamping (même date, même contenu)
  ne produit ni écriture ni ligne de journal — jamais une entrée fantôme dans le toast.

**`fetchWeatherForecastDays()`/`summarizeHourlyByDate()`** (`ai/weather.ts`) — `fetchWeatherForecast`
existant ne donne qu'UN point dans le temps par appel ; refaire 7 appels pour la fenêtre glissante
géocoderait le même lieu 7 fois pour rien. Open-Meteo renvoie déjà jusqu'à 14 jours d'horaire en UN
seul appel — `summarizeHourlyByDate()` (pur, testé) regroupe ces heures par jour demandé : température
= l'heure la plus proche de midi (représentative) ; vent = le MAX horaire du jour (jamais seulement
midi — un jour calme à midi peut être très venteux le matin/soir, et c'est le pire moment qui doit
dicter une bascule home trainer) ; code météo = le PLUS SÉVÈRE de la journée (même raisonnement — une
pluie forte en fin de journée ne doit jamais être masquée par un ciel dégagé à midi). Une date
demandée absente du flux est simplement omise, jamais une entrée inventée.

**Câblage** (`use-training-plan.ts`) — nouveau champ `TrainingPlanDoc.lastRollingAdjustmentDate?:
string`, posé même quand rien n'a changé (candidats vides, échec réseau/parsing, ou "changed: false"
partout) — sinon ce mécanisme redéclencherait un appel IA à chaque réouverture du même jour. Nouvel
effet, gardé par ce champ + un `useRef` anti-double-appel (même patron que les deux effets voisins
`autoReschedulingRef`/`rollingRecalibratingRef`) :
1. Construit `weeksInput` (identique à l'effet mécanique voisin).
2. `buildRollingAdjustmentContext()` — si `candidates.length === 0`, pose la date et sort, aucun
   appel IA pour rien.
3. Récupération : `useLifestyleData()` (même source fusionnée auto-sync+manuelle que
   `dailyWorkoutRecommendation`) + tendances HRV/FC repos du gouverneur (`signalToTrendLabel`) +
   `buildRecoveryNotes()` — AUCUNE duplication de logique, mêmes helpers déjà utilisés par
   `use-daily-workout.ts`.
4. Séances récentes : `summarizeRecentSessions(planActivities.data, ...)` — `planActivities` est déjà
   fetché par ce hook pour la recalibration hebdomadaire, aucune nouvelle lecture Intervals.icu.
5. Météo : `fetchWeatherForecastDays(homeLocation, ...)` SEULEMENT si un lieu habituel est configuré
   (voir ci-dessous) — absent, ce signal est simplement omis du flow.
6. Objectifs : `goalsWithinWindow(memory.goals, ...)`.
7. Appelle `adjustRollingWindow()`, applique via `applyRollingWindowAdjustments()`, `updateDoc` les
   semaines + `lastRollingAdjustmentDate` ; toast listant chaque changement (`titre (dd/MM→dd/MM)` ou
   `titre (contenu ajusté)` si seul le script a changé) — jamais silencieux comme le sync
   Intervals.icu, même discipline "automatique mais documenté" déjà actée pour la recalibration
   hebdomadaire et le reséquencement mécanique.

**`homeLocation` — nouveau réglage, aucun lieu persisté n'existait nulle part dans l'app avant ce
champ** (`WeatherPreferencesDoc.homeLocation?: string`, `use-weather-preferences.ts` — même doc
singleton `settings/weatherPreferences` que `windLimitKmh`, aucune nouvelle collection) — seul lieu
qui existait jusqu'ici était un `ride.location` ad hoc par sortie dans "Aujourd'hui", jamais persisté
d'un jour à l'autre. Champ ajouté dans `WeatherPreferencesCard` (Réglages), juste sous le réglage de
vent existant, avec sa propre note explicite ("utilisé pour la météo réelle des 7 prochains jours...").
Absent = le signal météo est simplement omis de l'ajustement quotidien, jamais un lieu deviné.

Tests — `training-plan-types.test.ts` : 14 nouveaux (`goalsWithinWindow` ×3,
`buildRollingAdjustmentContext` ×5, `applyRollingWindowAdjustments` ×6 — ignore `changed: false`,
clampe un `newDate` hors semaine, retombe sur aujourd'hui si avant, retombe sur la date d'origine sur
collision (contenu quand même mis à jour), ignore une entrée référençant une séance fixe/inexistante,
aucune entrée fantôme pour un no-op après reclamping). `weather.test.ts` : 11 nouveaux pour
`summarizeHourlyByDate` (température de midi même sans heure exacte à 12h00, vent = max du jour,
code = le plus sévère, date absente omise, plusieurs dates indépendantes dans l'ordre demandé).
`buildSystemPrompt.test.ts` : 1 nouveau test de scope + 1 nouveau snapshot pour
`rollingWindowAdjustment`. 1063/1063 au total, tsc/eslint/build clean. **Non vérifié à l'écran ni en
conditions réelles** (même limite `favicon.ico` documentée partout ailleurs dans ce fichier pour le
rendu, pas d'`ANTHROPIC_API_KEY` dans ce sandbox pour le flow lui-même) — le comportement réel du
prompt (le modèle respecte-t-il bien "changed: false" la plupart du temps, la reclamp/collision
déterministe reste le vrai filet de sécurité) est à confirmer par l'utilisateur à la prochaine
ouverture réelle de l'onglet Plan avec un plan actif.

## Page `/methodology` — méthodologie & sources, à tenir à jour obligatoirement

Retour utilisateur, en commandant la PR du chantier "plan préparé d'avance + ajustement quotidien"
ci-dessus : "il serait bien de créer une page sur le site pour expliquer nos sources documentées,
études, papiers utilisés pour développer le plan d'entraînement et comment la mécanique globale
fonctionne ; cette page devrait être mise à jour à chaque fois qu'on change les mécaniques de notre
système ok ?"

**`src/app/methodology/page.tsx`** (nouvelle route, pas dans `navItems` — même statut que
`/lifestyle`/`/finance`/`/onboarding`, accessible depuis la carte "Autres modules" de `/settings`) —
deux parties volontairement traitées différemment pour que l'obligation de mise à jour reste
tenable dans le temps :
- **"Comment le plan est construit"** (prose, carte en tête de page) — un résumé pour un lecteur
  athlète du pipeline documenté en détail dans CE fichier (deux sources d'entrée → squelette de
  dates déterministe → périodisation IA → garde-fous déterministes → ajustement IA quotidien des 7
  prochains jours, voir "Plan préparé d'avance..." juste au-dessus). **DOIT être retouchée à la main
  chaque fois qu'un chantier change structurellement ce pipeline** — exactement la même discipline
  que la documentation déjà tenue dans ce fichier, juste réécrite pour l'athlète plutôt que pour un
  futur agent. **Règle permanente pour la suite de ce fichier : tout chantier qui touche à la
  mécanique de génération/ajustement du plan (nouveau garde-fou, nouvelle source d'entrée, nouveau
  mécanisme d'ajustement...) doit mettre à jour cette section EN PLUS de documenter le chantier ici.**
- **Règles/références/constantes** (3 cartes suivantes) — lues EN DIRECT depuis
  `src/domain/cycling/evidence/` (`RULES`/`REFERENCES`/`constants.ts`), jamais un texte dupliqué à
  la main — même principe que `SourceCitation` (`coach/source-citation.tsx`, déjà ce patron pour
  3 tuiles) : si une règle ou une référence change dans le code, cette page le reflète
  automatiquement, sans édition manuelle. `RULES` (70 règles) groupées par `scope` dans un
  `Accordion` (6 groupes : interprétation/validation du plan/arbitrage de séance/analyse de sortie/
  signaux d'alerte/affirmations interdites) ; `REFERENCES` (35 études, niveau de preuve A-C, lien
  DOI/PMID quand disponible) ; les 9 constantes nommées de `constants.ts` dans un tableau
  (statut sourcée/convention/en attente + justification). Seule la LISTE des constantes nommées
  (`NAMED_CONSTANTS` dans le fichier — un import explicite, `constants.ts` n'exporte pas de Record
  itérable) a besoin d'être retouchée à la main quand une nouvelle constante nommée y est ajoutée.

Changement purement additif, aucune logique pure testée (page de présentation lisant des données
déjà testées ailleurs) — 1063/1063 tests inchangés, tsc/eslint/build clean (`/methodology` apparaît
comme nouvelle route dans `next build`). **Non vérifié à l'écran** (même limite `favicon.ico`
documentée partout ailleurs dans ce fichier) — à confirmer par l'utilisateur au premier rendu réel.

## Bug réel corrigé : génération du plan échouait quand musculation + plusieurs objectifs sélectionnés (`notes`/`targetStrengthMinutes: null`)

Retour utilisateur, capture d'écran du formulaire "Nouveau plan" à l'appui (5 objectifs datés
cochés, musculation incluse à 60 min/semaine) : "il y a un problème pour générer le plan." Diagnostic
mené par lecture de code (pas de reproduction possible dans ce sandbox, aucune `ANTHROPIC_API_KEY`) :
même famille de bug déjà rencontrée et corrigée DEUX fois pour `plan-week-sessions-flow.ts`
(`restSeconds`, puis `repsMin`/`repsMax`, voir plus haut) — jamais encore vérifiée sur
`training-plan-generation-flow.ts`, le flow qui génère le SQUELETTE du plan (une semaine entière à la
fois, voir "Plan préparé d'avance" plus haut).

**Root cause** — `weeks[].notes`/`weeks[].targetStrengthMinutes` (`TrainingPlanGenerationOutputSchema`)
étaient `z.string().optional()`/`z.number().optional()` : requis-ou-absent, jamais `null`. Or le
modèle répond parfois explicitement `null` pour dire "rien à signaler cette semaine" plutôt que
d'omettre la clé — surtout probable ici avec musculation activée (`targetStrengthMinutes` doit
redescendre à 0/absent en taper/peak, voir STRENGTH_TRAINING_GUIDANCE) et 5 objectifs à périodiser
(plus de semaines "neutres" sans note particulière). `mergePlanWeeks()` (`training-plan-types.ts`)
traitait déjà `null` correctement des deux côtés (`if (c?.notes)`/`!= null`) — seul le PARSING Zod en
amont, avant même d'atteindre ce code, faisait échouer la génération ENTIÈRE du plan pour un seul
champ mineur d'une seule semaine.

**Correctif** — `notes`/`targetStrengthMinutes` passent à `.nullable().optional()`, gabarit JSON du
prompt aligné (`"notes": "texte ou null"`, `"targetStrengthMinutes": "nombre ou null"`, même
convention que les autres champs nullables de ce projet). `PlanWeekContent.notes`/
`targetStrengthMinutes` élargis à `| null` en miroir (sinon `mergePlanWeeks(skeleton, output.weeks)`
ne type-check plus) — valeur réelle jamais `null` en pratique une fois mergée (`mergePlanWeeks` le
filtre déjà), juste un type plus large à ce point. Deux call sites qui passaient `week.notes`/
`week.targetStrengthMinutes` tels quels à un schéma d'INPUT non-nullable d'un autre flow
(`planWeekSessions` via `use-generate-week-sessions.ts`, `trainingPlanRecalibration` via
`use-recalibrate-plan.ts`) corrigés par un simple `?? undefined` au point d'appel — même raison,
jamais une valeur réellement `null` côté ces flows-là non plus.

Tests (`training-plan-generation-output.test.ts`, nouveau — même patron `satisfies`-le-vrai-schéma
que les fixtures `restSeconds`/`repsMin`/`repsMax` : un plan de 3 semaines avec `notes`/
`targetStrengthMinutes: null` sur plusieurs semaines, vérifié à la fois à la compilation et via
`mergePlanWeeks()`) — 1065/1065 au total, tsc/eslint/build clean. Comme pour les correctifs
précédents de cette même famille de bug, invérifiable en conditions réelles dans ce sandbox (pas
d'`ANTHROPIC_API_KEY`) — à confirmer par l'utilisateur à la prochaine génération réelle d'un plan
avec musculation activée.

## Génération du plan : analyse de l'historique réel des 90 derniers jours

Retour utilisateur : "il sera valuable pour l'IA de d'abord faire une analyse coach détaillée des (3
mois?) d'activités de l'utilisateur stockées dans Intervals.ICU ; en revoyant la performance, les
intervalles, la quantité, et tout autre donnée qui pourrait être utile à la préparation du plan."
Avant ce chantier, `trainingPlanGeneration` ne recevait qu'un INSTANTANÉ du jour (CTL/ATL/TSB/FTP,
voir `training` dans use-training-plan.ts) — jamais la TRAJECTOIRE réelle des mois précédents : un
athlète qui roule peu depuis plusieurs semaines et un athlète qui vient d'enchaîner un gros bloc de
charge recevaient la même semaine 1 si leur CTL du jour se ressemblait, alors que la progression
soutenable depuis ces deux points de départ n'a rien à voir.

**Portée volontairement MACRO, pas une analyse sortie par sortie** — à ce niveau (périodisation de
plusieurs mois), une analyse approfondie de CHAQUE sortie (flux watts/FC seconde par seconde,
durabilité, découplage...) serait à la fois hors de portée (90 jours × un flux par sortie =
potentiellement des centaines d'appels réseau) et hors sujet : c'est déjà le rôle de `rideAnalysis`
(une sortie à la fois, depuis le Journal). `buildTrainingHistorySummary()`/
`formatTrainingHistoryForPrompt()` (`training-history-types.ts`, purs/testés, nouveau fichier)
agrègent plutôt les champs DÉJÀ chargés en liste (jamais un flux) — même discipline que
`summarizeRecentSessions` (daily-workout-types.ts, fenêtre de 7 jours), étendue à 90 jours et réduite
à des agrégats plutôt qu'une liste brute (90 lignes dans un prompt serait illisible) : nombre de
sorties/heures totales/moyenne hebdo réelle, sortie la plus longue, tendance de volume (1ère vs 2e
moitié de la fenêtre), répartition du temps par zone Coggan (`completedRideZone()`,
`plan-calendar-types.ts` — même classification que le calendrier du plan, jamais une deuxième table)
+ nombre de sorties en zone Seuil ou au-dessus, RPE moyen déclaré, % de sorties avec un retour
(RPE/Feel) renseigné. Musculation (`isReimportedStrengthActivityType`) explicitement exclue — ce
résumé nourrit la périodisation CYCLISTE, une séance de force n'a pas sa place dans ce calcul.

**Zéro fetch réseau supplémentaire** — `useActivities()` (`use-intervals.tsx`) lit un contexte déjà
synchronisé sur `ACTIVITIES_WINDOW_DAYS = 90` (exactement la fenêtre demandée par l'utilisateur) :
`use-training-plan.ts` ajoute juste une deuxième lecture filtrée de ce même contexte
(`recentHistoryActivities`, bornes fixes aujourd'hui-90j, indépendante de l'existence d'un plan actif
— nécessaire dès la création du tout premier plan), jamais une deuxième synchro.

**Flow** — nouveau champ optionnel `recentTrainingHistory` (texte déjà formaté, même convention que
`coachContext`) sur `TrainingPlanGenerationInputSchema`, nouvelle section de prompt "HISTORIQUE
D'ENTRAÎNEMENT RÉCENT" et un nouveau principe de périodisation explicite : calibrer la semaine 1 sur
le volume RÉEL récent plutôt que sur `weeklyAvailableMinutes` directement (jamais un saut direct à la
cible), ne pas empiler une deuxième progression sur une tendance de volume déjà en hausse, et ne pas
prescrire un démarrage intense en phase build si peu de sorties récentes sont en zone Seuil ou
au-dessus. Absent (pas de signal) si aucune activité sur la fenêtre — le prompt retombe alors
explicitement sur CTL/ATL/TSB/FTP comme avant ce chantier.

Tests (`training-history-types.test.ts`, 8 nouveaux : liste vide, agrégation complète croisée à la
main, exclusion hors-fenêtre, exclusion musculation, tendance increasing/decreasing/stable,
répartition par zone absente sans FTP/puissance, les deux branches de `formatTrainingHistoryForPrompt`)
— 1073/1073 au total, tsc/eslint/build clean. Comme pour les autres enrichissements de prompt de ce
fichier, le calcul lui-même est garanti par construction (logique pure testée) mais son EFFET réel
sur la périodisation proposée par le modèle reste invérifiable dans ce sandbox (pas
d'`ANTHROPIC_API_KEY`) — à confirmer par l'utilisateur à la prochaine génération réelle d'un plan.

## Analyse de sortie — niveau coach professionnel (chantier en 6 étapes)

Retour utilisateur, cadrage complet fourni en une fois : "This app pulls an athlete's data from
the Intervals.icu API... When an activity is submitted, an AI produces an analysis. The current
analysis is too shallow. I want it to read like a review from an experienced road-cycling coach
(WorldTour/Conti level)... Readers: the athlete AND/OR their human coach. The output must work for
both." Six étapes explicitement demandées (explorer d'abord, construire la couche de données,
pré-calculer les métriques déterministes, réécrire le prompt, renvoyer une sortie structurée
double-lecture, tester avec 6 scénarios) — **"Propose your plan and file changes before
implementing"** respecté : exploration complète du pipeline existant d'abord (`ride-analysis-
flow.ts`/`use-ride-analysis.ts`/`intervals-api.ts`/la gouvernance `buildSystemPrompt`/
`withCoachOutputContract`/les garde-fous CI `evidence/ci-guardrails.test.ts`/`docs/
OPEN_QUESTIONS.md`), puis `AskUserQuestion` (4 questions d'architecture-fit) avant tout code.

**Décisions utilisateur (`AskUserQuestion`)** : (1) backend + UI dans la MÊME PR, pas de phasage ;
(2) ajouter les deux nouveaux endpoints Intervals.icu (intervalles auto-détectés, calendrier),
vérifiés via une route de debug temporaire ; (3) retenter le sourcing de R15 (constante de temps de
reconstitution W′, Skiba 2012) par triangulation web plutôt que de se contenter du modèle
dépletion-seule déjà en place ; (4) étendre le webhook automatique au même niveau de détail que le
chemin manuel, pas seulement la version "légère" existante.

**1. R15 enfin sourcée** (`evidence/constants.ts`) — `W_PRIME_RECONSTITUTION_CONSTANT` passe de
`pending` à `sourced` : τ = 546·e^(−0,01·D_CP) + 316. Même méthode déjà établie pour
`TEN_HAAF_COEFFICIENTS` (accès direct au papier MSSE bloqué par le proxy réseau du sandbox) —
triangulé via 4 sources web indépendantes qui reproduisent EXACTEMENT les 3 mêmes constantes : une
revue Sports Medicine sur le concept CP, la documentation du package R `trackeR`
(`Wprime()`, forme littérale identique), un papier PMC 2025 sur la reconstitution bi-exponentielle,
et — le signal le plus fort — Mark Liversedge (développeur principal de GoldenCheetah, qui
implémente ce même modèle) confirmant explicitement sur la liste de diffusion GoldenCheetah que ces
3 constantes "are all derived from experiment and test performed during the research... the only
moving part is DCP". `criticalPower.ts` : `wPrimeReconstitutionTauSeconds()` (remplace l'ancien
`wPrimeReconstitutionRate()` qui levait systématiquement) + `computeWPrimeBalance()` (modèle intégral
complet — déplétion pure au-dessus de CP, reconstitution exponentielle réelle en dessous, τ recalculé
à chaque échantillon depuis le D_CP de cet instant) + `summarizeWPrimeMatches()` ("allumettes
brûlées" — détection de front descendant sous un seuil, `W_PRIME_MATCH_THRESHOLD_PCT = 25%`,
explicitement une CONVENTION produit héritée de l'outillage grand public TrainingPeaks/WKO, jamais
un seuil sourcé par Skiba lui-même).

**2. Nouvelle surface API Intervals.icu** (`intervals-api.ts`) — `getActivityWithLaps()`
(`?intervals=true`, intervalles auto-détectés par Intervals.icu lui-même, distinct du découpage
séquentiel vs script prévu déjà en place) et `getEvents()` (`GET /events`, calendrier — retrouve une
séance planifiée DIRECTEMENT sur Intervals.icu par l'athlète ou un coach humain, jamais vue par
cette app jusqu'ici qui ne lisait que son propre Firestore). `lthr`/`max_hr` (déjà typés sur
`sportSettings` mais jamais extraits) remontés dans `IntervalsAthlete`. `IntervalsActivity` gagne
`description`/`icu_pm_cp`/`icu_pm_w_prime`/`icu_pm_p_max`/`icu_pm_ftp` (le modèle de puissance PROPRE
à Intervals.icu, calculé en continu sur toute la courbe réelle de l'athlète — plus robuste que la
régression à 2-3 points de ce projet) et `IntervalsWellness` gagne `soreness`/`stress`. **Champs
best-effort, confiance variable** (voir les commentaires dans `intervals-api.ts`) — confirmés via
triangulation forum/community/GoldenCheetah, jamais la doc officielle (bloquée depuis ce sandbox,
même limite documentée partout ailleurs dans ce fichier pour intervals.icu).

**⚠️ Route de debug temporaire, à utiliser puis supprimer** (`/api/intervals/debug`) — même patron
que les routes de debug historiques de ce projet (`/api/debug/anthropic`, `/debug-headers`) : `GET
/api/intervals/debug?activityId=<id>` (en-têtes `x-intervals-athlete-id`/`x-intervals-api-key`)
dump les réponses BRUTES des nouveaux endpoints pour confirmer ou corriger les champs best-effort
ci-dessus contre un vrai compte. **À déclencher une fois par l'utilisateur après déploiement, puis à
supprimer** — jamais laissée en prod au-delà de cette vérification.

**3. Nouveau module de métriques déterministes** (`domain/cycling/metrics/pro-ride-analysis.ts`,
pur/testé, 36 tests) — facteur d'efficience (NP/FC) + tendance 28j ; comparaison de la courbe de
puissance de la sortie aux meilleurs 28j/90j (`getPowerCurve('28d'|'90d')`, nouveau paramètre sur la
route déjà existante) avec détection de nouveau record ; distribution de cadence (paliers
descriptifs, convention) ; profil de couple montées (pente ≥3%) vs plat (≤1%, convention) depuis
les flux altitude/distance (ajoutés à la requête streams) ; délai FC vs puissance par
cross-corrélation ; ramp rate CTL 7j/28j ; distribution d'intensité 7j/28j
(polarisée/pyramidale/seuil-lourde/équilibrée, bornes IF reprises du modèle 3-zones déjà sourcé R18
plutôt qu'inventées) ; marqueurs de récupération vs ligne de base (HRV/FC repos/sommeil, ancrés sur
la date DE LA SORTIE, jamais "aujourd'hui" calendaire) ; signaux de qualité de donnée (pic de
puissance implausible, coupure FC, cadence absente, FTP figée ≥8 semaines, divergence eFTP vs FTP
réglée) ; score de compliance au plan (0-100, convention pondérée durée/charge/intervalles). Le
gouverneur de charge interne (monotonie/strain, R21, déjà sourcé) est RÉUTILISÉ tel quel côté client,
jamais recalculé — voir le point 5 pour pourquoi le webhook ne le reproduit pas.

**4. Prompt et schéma de sortie réécrits** (`ride-analysis-flow.ts`) — raisonnement en 8 étapes
explicites (intention → exécution → réponse physiologique → signaux de performance → charge/
récupération → voix de l'athlète → sanity-check zones/réglages → recommandations), traduit du
cadrage utilisateur. Nouveau schéma de sortie (`withCoachOutputContract`, toujours composé avec le
socle maison verdict/summary/recommendation/reasons/uncertainty — jamais contourné, même pour ce
chantier) : `headline`/`sessionScore`/`narrative` (voix coach, pour l'athlète) + `coachDetail` (8
sections structurées findings+metrics : intentAndCompliance/powerAndPacing/
heartRateAndEfficiency/cadenceAndTechnique/loadAndFatigue/recoveryAndWellness/
athleteFeedbackResponse/dataQualityAndSettings) + `flags` (info/watch/action) + `recommendations` +
`questionsForAthlete` (0-3) + `missingData`. Noms de champs en camelCase (convention TypeScript déjà
en place dans toute l'app — `adjustedFromPlan`, `windAdvice`...) plutôt que le snake_case du cadrage
original, sémantique identique. Règle explicite douleur/blessure/maladie → `verdict: 'block'` +
`flags` sévérité `action`, sans jamais diagnostiquer ; règle langue — répond dans la langue de
l'athlète si ses notes ne sont pas en français (seule exception à la règle habituelle "tout en
français" de cette app, cohérente avec la demande explicite du cadrage).

**5. Chemin webhook mis à niveau** (`/api/intervals/webhook/route.ts`) — décision utilisateur
explicite : calcule désormais le MÊME niveau de détail que le chemin client manuel pour tout ce qui
est reproductible via Admin SDK/IntervalsService (flux complet, intervalles auto-détectés,
durabilité, découplage, cadence/couple, délai FC, efficience+tendance, courbe de puissance 28j/90j,
W′ balance, ramp rate, distribution d'intensité, récupération vs ligne de base, signaux de qualité,
compliance au plan, historique 28j + 7 prochains jours planifiés). **Reste volontairement réduit**
(documenté, pas silencieux) sur UN seul point : `kjBudget`/`governorStatus`/`monotony`/`strain`
restent omis — le gouverneur de charge interne combine plusieurs semaines de wellness/activités ET
le feedback RPE local (`sessionFeedback`, une collection distincte avec sa propre logique de fusion)
que dupliquer fidèlement sans supervision possible dans ce sandbox reste jugé trop risqué pour un
gain marginal. L'athlète garde "Régénérer" dans le Journal pour cette dernière miette.

**6. UI double-lecture** (`ride-analysis-dialog.tsx`) — pill-switcher Athlète/Coach dans la carte
"Analyse du coach" : vue Athlète (score + justification, `narrative` en paragraphes, flags
compacts, recommandations, questions du coach) ; vue Coach (les 8 sections en `Accordion`
findings+metrics, flags complets, recommandations avec rationale, données manquantes). Les deux
vues lisent la MÊME réponse (`RideAnalysisOutput`), jamais un deuxième appel.

**Tests** (`pro-ride-analysis.test.ts` 36 ; `criticalPower.test.ts` +12 ;
`ride-analysis-fixtures.test.ts`, nouveau — les 6 scénarios requis par le cadrage : séance structurée
avec plan, sortie d'endurance libre, course, séance home trainer ERG, sortie sans capteur de
puissance, note mentionnant douleur/maladie, chacun avec un input ET un output plausibles satisfaisant
les vrais schémas Zod + des assertions ciblées sur la forme attendue) — 1126/1126 au total,
tsc/eslint/build clean. **Invérifiable en conditions réelles depuis ce sandbox** (pas
d'`ANTHROPIC_API_KEY`, accès réseau à intervals.icu bloqué) — les sorties des 6 fixtures sont
rédigées à la main pour illustrer la forme/qualité attendue, jamais une garantie de ce que le modèle
produira mot pour mot. À confirmer par l'utilisateur : (1) en déclenchant `/api/intervals/debug` une
fois après déploiement pour valider les champs best-effort, puis en supprimant cette route ; (2) à la
prochaine analyse réelle d'une sortie.

## Plan : séance intense trop proche d'un objectif + notes de semaine incohérentes

Retour utilisateur, capture d'écran à l'appui : une semaine du plan ("Pic", contenant l'objectif daté
"Millars" le 14 mars) affichait une séance "Grimpeur raide très spécifique Millars" (Seuil/VO2max)
programmée le **jour AVANT** l'objectif — l'inverse d'un affûtage — et ses propres `notes`
affichaient "(2-3 sem avant)" alors que cette semaine EST la semaine de l'objectif ; les semaines
SUIVANTES (chronologiquement APRÈS la course) affichaient à leur tour "1-2 sem avant"/"3-4 jours
avant 14 mar" — l'inverse de leur vraie position. Deux bugs distincts, de la même famille que les
garde-fous déjà en place dans ce fichier ("une règle de prompt seule n'est jamais une garantie") —
diagnostic mené par investigation (relecture croisée de `checkGoalTapering`/`training-plan-
generation-flow.ts`/`plan-week-sessions-flow.ts`/`assignSessionDates[ByAvailability]`) avant tout
code, deux `AskUserQuestion` sur le niveau de correction souhaité.

**Root cause commune** : aucune des 3 étapes qui composent une semaine n'a JAMAIS, en même temps, le
contenu ET la date réelle d'un objectif en main. `trainingPlanGeneration` ne connaît que phase/focus
par semaine (jamais une séance précise) ; `planWeekSessions` compose le contenu des séances mais ne
reçoit même pas la date de l'objectif en input ; `assignSessionDates[ByAvailability]`
(`training-plan-types.ts`) attribue les dates par bin-packing mécanique sur la DURÉE uniquement,
sans aucune connaissance des objectifs. `checkGoalTapering()` (déjà en place) ne vérifie que la
`phase` (taper/peak) de la semaine entière — jamais quel jour précis porte une séance dure ni son
intensité réelle, donc une semaine en phase "Pic" (comme S15) passe ce check alors qu'elle contient
bel et bien une séance brutale la veille de la course.

**Bug 1 — garde-fou + réajustement automatique** (`applyPreRaceIntensityGuard`,
`plan-calendar-types.ts`, pur/testé) — décision utilisateur (`AskUserQuestion`) : détecter ET
corriger, pas seulement avertir. Pour chaque objectif daté, vérifie qu'aucune séance vélo classée Z4
(Seuil, ≥90% FTP) ou au-dessus — via `averageIntensityPct(parseStructuredWorkoutProfile(...))` +
`zoneForPct()`, déjà le mécanisme de classification des couleurs de calendrier, jamais une deuxième
logique — ne tombe dans les 2 derniers jours avant l'échéance (`PRE_RACE_PROTECTED_DAYS`, convention
produit). Si c'est le cas, tente une permutation MÉCANIQUE (jamais un appel IA) avec une autre séance
vélo de la MÊME semaine, hors de toute fenêtre protégée ET hors du jour de l'objectif lui-même
(jamais y envoyer la séance dure) et elle-même classée facile — la séance dure recule, la séance
facile prend sa place juste avant l'objectif, exactement le principe de l'affûtage. Priorise, parmi
les candidates éligibles, celle datée le plus tôt dans la semaine (recul maximal) ; une candidate
déjà utilisée comme remplaçante n'est jamais réutilisée deux fois. Sans candidate éligible (toutes
les autres séances vélo de la semaine sont elles aussi intenses, ou il n'y en a qu'une), un
avertissement honnête est remonté plutôt qu'une permutation forcée qui déplacerait juste le problème
ailleurs dans la semaine. Musculation explicitement hors scope (jamais flaggée, jamais utilisée comme
remplaçante) — même discipline que `buildRollingAdjustmentContext`.

**Câblage** (`use-generate-week-sessions.ts`, juste après `assignSessionDates[ByAvailability]`,
avant la persistance) — `datedGoals` construits depuis `memory.goals` (même patron que
`checkGoalTapering` dans `use-training-plan.ts`). Une permutation réussie déclenche un toast
explicatif (jamais silencieux, même discipline "automatique mais documenté" que
`planAutoRescheduleMoves`/`recalibrateRollingWindow`) citant les deux séances et leurs nouvelles
dates. Un avertissement sans permutation possible est ajouté au `notes` de la semaine concernée
(préfixé "⚠️", concaténé au texte existant plutôt que de l'écraser) — déjà le seul endroit où `notes`
est affiché (`plan-tab.tsx`), donc visible sans nouveau mécanisme UI.

**Bug 2 — distance réelle à l'objectif, indépendante du texte IA** (`describeGoalProximity`/
`nearestGoalProximityForWeek`, `training-plan-types.ts`, purs/testés) — décision utilisateur
(`AskUserQuestion`) : calculer et afficher la distance réelle plutôt que de tenter de corriger/
filtrer le texte libre généré par le modèle (un pari fragile, deviner depuis du texte quel segment
serait une framing de date erronée — le même genre de pari déjà explicitement refusé ailleurs dans ce
fichier, voir `isReimportedStrengthActivityType`). `notes` (`PlanWeekContent.notes`) reste du texte
libre, jamais retouché — un badge calculé séparément, TOUJOURS correct par construction, est affiché
à côté : `Semaine de {eventName}` si l'échéance tombe dans la semaine (jamais "X semaines avant" dans
ce cas, qui serait faux — exactement le symptôme du screenshot), sinon `J-{n} avant {eventName}` ou
`J+{n} après {eventName}` selon la position réelle. `nearestGoalProximityForWeek` choisit l'objectif
le plus proche parmi plusieurs (distance minimale). Affiché dans `plan-tab.tsx` (en-tête de semaine
dépliée, à côté du badge de phase), seulement quand c'est vraiment utile — la semaine de l'objectif,
ou à moins de 21 jours (`GOAL_PROXIMITY_DISPLAY_DAYS`, convention produit) — pas sur chaque semaine
d'un plan de 12+ semaines, qui serait du bruit.

Tests (`plan-calendar-types.test.ts`, 6 nouveaux pour `applyPreRaceIntensityGuard` — permutation
avec la plus ancienne séance facile, séance déjà facile laissée intacte, avertissement honnête sans
candidate, jamais le jour de l'objectif comme donneur, musculation jamais touchée, entrées vides ;
`training-plan-types.test.ts`, 6 nouveaux pour `describeGoalProximity`/`nearestGoalProximityForWeek`
— 'during' dans la semaine et sur ses bornes, 'before'/'after' avec le bon compte de jours, le plus
proche parmi plusieurs, `null` sans objectif) — 1138/1138 au total, tsc/eslint/build clean. Comme
pour les autres garde-fous déterministes de ce fichier, garanti par construction (logique pure
testée) — à confirmer par l'utilisateur à la prochaine génération réelle d'une semaine proche d'un
objectif daté.

## Fix réel : `generateJson` retente une fois sur réponse mal formée (plan multi-objectifs)

Retour utilisateur, capture d'écran à l'appui : "L'IA n'a pas pu générer de plan / La réponse de
l'IA n'a pas le format attendu : Required" — en générant un plan de saison (voir "Gestion du plan
— objectifs multi-saison" plus haut). Même famille de message Zod générique que les bugs
`restSeconds`/`repsMin`/`repsMax`/`sessionLocationAdjustment` déjà documentés dans ce fichier, mais
cette fois sur `trainingPlanGeneration` et sans cause structurelle identifiable : ce flow suit déjà
EXACTEMENT le même gabarit "(plus les champs de contrat obligatoires décrits plus haut...)" que les
7 autres flows coach JSON de l'app (vérifié par grep) — aucune divergence de prompt à corriger,
contrairement à `sessionLocationAdjustment` (qui n'avait, lui, carrément aucun gabarit).

**Diagnostic** — le message "Required" vient de `result.error.issues[0].message` dans
`generateJson()` (`anthropic.ts`) : la réponse JSON du modèle était syntaxiquement valide mais
omettait une clé requise quelque part. `trainingPlanGeneration` est le flow dont le tableau `weeks`
peut atteindre 24 entrées (`MAX_PLAN_WEEKS`, bien plus long que `planWeekSessions` — 2-5 séances, ou
`dailyWorkoutRecommendation` — une seule) : un oubli de champ (`focus`/`targetWeeklyMinutes`/
`phase`) sur une entrée tardive d'un tableau long est un défaut d'échantillonnage connu des LLM sur
des générations répétitives longues, pas un problème de prompt — **invérifiable avec certitude
depuis ce sandbox** (pas d'`ANTHROPIC_API_KEY`), mais cohérent avec le fait qu'aucun des 7 autres
flows (tableaux bien plus courts) n'a jamais montré ce symptôme.

**Correctif, à la source plutôt que sur un seul flow** — `generateJson()` (`anthropic.ts`), le point
d'entrée JSON PARTAGÉ par les 8 flows de l'app (6 via `invokeCoachJson`, 2 directs — voir
`invokeCoach.ts`), retente désormais une fois (`MAX_JSON_ATTEMPTS = 2`) toute réponse mal formée —
texte absent, pas de JSON exploitable, JSON invalide, ou échec de validation du schéma — en
renvoyant EXACTEMENT la même requête : un nouvel échantillonnage a de bonnes chances de corriger un
défaut stochastique, bien plus efficace qu'une seconde tentative sur un prompt inchangé ne
résoudrait jamais un vrai défaut structurel (dans ce cas, retenter n'aurait pas aidé pour
`sessionLocationAdjustment`, dont CHAQUE tentative aurait échoué de la même façon faute de gabarit —
ce correctif-ci ne remplace donc pas la discipline "un gabarit JSON complet dans le prompt", il
couvre le résidu stochastique qui subsiste même avec un prompt déjà correct). **Jamais retenté pour
un échec de l'appel API lui-même** (réseau/clé invalide/quota, capturé dans un `catch` séparé) —
une panne réelle échouerait très probablement de la même façon instantanément, et mérite de
remonter telle quelle plutôt que doubler la latence pour rien. Bénéfice immédiat pour les 8 flows
de l'app, pas seulement `trainingPlanGeneration` — même raisonnement que les autres correctifs
posés au niveau du helper partagé plutôt que dupliqués par flow (`bestAverageWatts`, `feelToScore`).

**Diagnostic amélioré en prime** — le message d'erreur final cite désormais aussi le chemin du
champ fautif (`issues[0].path`, ex. `(champ "weeks.17.focus")`) en plus de son message générique
("Required") — pour qu'une prochaine occurrence soit identifiable sans deviner, si jamais les 2
tentatives échouent toutes les deux.

Aucun nouveau test (pas de logique pure à isoler — `anthropic.ts` appelle l'API Claude réelle, sans
mock dans ce projet, même limite déjà documentée pour les autres routes serveur) — 1138/1138 tests
inchangés, tsc/eslint/build clean. Invérifiable en conditions réelles depuis ce sandbox (pas
d'`ANTHROPIC_API_KEY`) — à confirmer par l'utilisateur à la prochaine génération d'un plan,
particulièrement un plan multi-objectifs à volume de semaines élevé.

## Plan : jour J d'un objectif garanti en phase "Pic" + proposition de rythme pour la course/le camp

Retour utilisateur, verbatim : "dans la generation, tu dois prendre en compte les evenement
enregistré si il y a une course specifique disons le 14 mars tu dois avoir le pic le 14 mars avec
si possible meme une proposition de rythme / duree / effort sur les informations que tu peu avoir
sur la course ou le camp etc... en tout cas tu dois clairement noter les jours de courses/ camp
etc." Trois demandes dans ce seul message : (a) GARANTIR (pas seulement avertir) que la semaine du
jour J est en phase Pic ; (b) une proposition IA de rythme/durée/effort pour ce jour précis, fondée
sur les vraies infos déjà disponibles sur l'objectif ; (c) marquer clairement ce jour, même si (b)
échoue.

**(a) — reversal conscient de `checkGoalTapering`** — ce garde-fou (voir "Plan : séance intense
trop proche d'un objectif" plus haut, et sa propre doc) se contentait jusqu'ici d'un avertissement
honnête plutôt que d'une correction automatique, avec une justification explicite dans son propre
commentaire : corriger une phase déjà choisie par l'IA serait "un second auteur qui contredit le
premier". Le langage impératif de cette nouvelle demande ("tu DOIS avoir le pic") renverse
consciemment cette position pour ce cas précis — **`enforceGoalWeekPhase()`**
(`training-plan-types.ts`, pur/testé) force la phase de la semaine qui contient le jour J à `'peak'`
quand elle n'est déjà ni `'taper'` ni `'peak'`, et ajoute une note honnête expliquant la correction
("Phase forcée à 'Pic' pour correspondre au jour de {eventName}.", concaténée à une note existante
plutôt que de l'écraser). `checkGoalTapering` reste inchangé et continue de tourner AVANT ce
garde-fou (sur les phases d'origine) — ses avertissements existants sur les autres règles S05/plan
restent valides, seule la phase finale écrite dans Firestore est ensuite corrigée. Câblé dans
`use-training-plan.ts`'s `generate()`, juste après `checkGoalTapering`, sur le MÊME tableau `weeks`
final (`startDate`/`endDate`/`weeks` du nouveau plan utilisent désormais `forcedWeeks`).

**(b)/(c) — le jour J devient une vraie séance, jamais devinée** — avant ce chantier, aucune des
trois étapes de la génération d'une semaine (`trainingPlanGeneration`, `planWeekSessions`,
`assignSessionDates[ByAvailability]`) n'avait JAMAIS en main, au même moment, le contenu ET la date
réelle d'un objectif — exactement la même racine de problème déjà documentée pour
`applyPreRaceIntensityGuard` (voir "Plan : séance intense trop proche d'un objectif" plus haut).

- **`goalDaysWithinWeek()`** (`training-plan-types.ts`, pur/testé) — les objectifs datés dont le
  jour J tombe dans les bornes de CETTE semaine, triés par date. Calculé une seule fois dans
  `use-generate-week-sessions.ts` (`datedGoalsForDayAnchor`/`goalDaysThisWeek`), réutilisé pour
  informer l'IA (ci-dessous) ET pour la garantie déterministe après génération.
- **`planWeekSessions` reçoit un nouvel input optionnel `goalDays`** (`plan-week-sessions-flow.ts`)
  — eventName/kindLabel (Course/Cyclosportive/Camp d'entraînement, déjà résolu côté client via
  `GOAL_KIND_LABELS`/`resolvedGoalKind`)/distance/dénivelé/les 4 champs "Vision du coach IA" déjà
  captés par la recherche du lien de l'objectif (`researchProfile`/`researchDifficulty`/
  `researchTrainingDemands`/`researchFinishDefinition`, voir "Recherche IA du lien d'un objectif"
  plus haut) — jamais un champ inventé, uniquement ce qui est déjà réellement connu. Nouvelle règle
  impérative : produire EXACTEMENT une séance `isGoalDay: true` par entrée, dans le MÊME ordre,
  avec une proposition de rythme/durée/effort fondée SUR CES FAITS RÉELS, ou dire honnêtement que
  l'estimation n'est pas possible plutôt que d'inventer un chiffre — `structuredWorkout` reste
  optionnel (un repère de rythme par segment "si le profil le permet"). Ces séances ont leur PROPRE
  budget, jamais mélangées à la somme de volume vélo normal de la semaine. **La date réelle de la
  séance est TOUJOURS réécrite déterministiquement côté client** (`goalDay.anchorDate`, jamais celle
  que le modèle choisirait) — cohérent avec la discipline déjà en place partout dans ce fichier
  ("les dates ne sont JAMAIS décidées par l'IA").
- **`buildGoalDayFallbackSession()`** (`training-plan-types.ts`, pur/testé) — garantit (c)
  indépendamment du succès de (b) : une séance minimale, toujours datée sur `goal.anchorDate`,
  toujours `isGoalDay: true`, citant distance/dénivelé si connus. `durationMinutes: 0` est un
  **sentinel explicite** ("pas de proposition de rythme disponible pour cette édition"), jamais une
  estimation bricolée depuis la distance (qui supposerait une vitesse moyenne arbitraire) — même
  discipline "jamais un chiffre inventé" que `TEN_HAAF_COEFFICIENTS`/le refus du multiplicateur km
  mouillés documentés plus haut dans ce fichier.
- **Zip par INDEX, jamais par contenu** (`use-generate-week-sessions.ts`, même patron que
  `mergePlanWeeks`) — les séances `isGoalDay` renvoyées par l'IA sont séparées des séances normales
  AVANT le bin-packing de dates, zippées positionnellement contre `goalDaysThisWeek` (sa propre
  `date`/`goalEventName` toujours réécrite déterministiquement même pour une séance venue de l'IA) ;
  tout objectif sans contrepartie IA (modèle en a produit moins que d'objectifs réels cette semaine)
  retombe sur `buildGoalDayFallbackSession()` — le jour reste marqué et daté correctement même si
  l'IA échoue entièrement à produire une proposition.
- **Jour réservé pour les séances normales** — `assignSessionDates`/`assignSessionDatesByAvailability`
  (`training-plan-types.ts`) acceptent désormais un paramètre optionnel `reservedDates: Set<string>`
  (vide par défaut, rétrocompatible) qui exclut ces jours du bin-packing des séances d'entraînement
  normales — une séance normale ne peut donc jamais atterrir sur le jour J d'un objectif. Avec TOUS
  les jours de la semaine réservés (cas extrême, plusieurs objectifs la même semaine), les deux
  fonctions retombent simplement sur leur comportement normal sans réservation plutôt que de
  refuser un placement — jamais une séance perdue.
- **`applyPreRaceIntensityGuard` ne confond plus un jour J avec une séance facile** — cette séance
  n'a généralement pas de `structuredWorkout` exploitable (`plannedZone()` renvoie alors `null`,
  faussement traité comme "facile" par le filtre d'éligibilité donneur existant) : exclusion
  explicite (`!s.isGoalDay`) du filtre pour ne jamais déplacer/réutiliser le jour de l'objectif
  lui-même comme donneur dans une permutation de séances.

**UI — badge "Jour J" distinct, jamais confondu avec une séance normale** (`plan-session-detail.tsx`,
`plan-week-calendar.tsx`, `plan-next-sessions-list.tsx`) — même traitement dans les trois surfaces
qui affichent une séance du plan : un badge `Flag` + nom de l'objectif (feuille de détail), une
pastille `ring-primary` + icône drapeau sur la tuile compacte (calendrier du plan + WeekStrip
"Cette semaine"). `durationMinutes === 0` s'affiche "Durée non estimée" plutôt que "0 min" (jamais
un zéro trompeur) dans la feuille de détail ; `WorkoutProfileChart` reste affiché normalement pour
une séance `isGoalDay` qui porte un vrai `structuredWorkout` (le composant se masque déjà de
lui-même sans script exploitable — aucune condition supplémentaire nécessaire).

**Portée volontairement limitée aux objectifs DATÉS, camp couvert sur son jour de DÉBUT
uniquement** — un objectif de qualité (sans date, voir "Gestion du plan — objectifs multi-saison"
plus haut) n'a structurellement aucun jour J à marquer (`goalAnchorDate()` renvoie déjà `null` pour
ce cas, filtré en amont). Un camp multi-jours (`eventDate`/`endDate`) n'obtient qu'UNE séance
`isGoalDay` sur son jour de début (`goalAnchorDate()` ne résout que `eventDate`) — composer le
contenu jour par jour d'un camp entier (plusieurs jours consécutifs, chacun avec son propre profil
d'effort) serait un chantier distinct, non construit ici : la demande utilisateur citait "le 14
mars" comme exemple d'une course ponctuelle, et marquer honnêtement le PREMIER jour d'un camp reste
strictement supérieur au comportement précédent (aucun marquage du tout).

⚠️ **Limitation levée dans la foulée** — voir "Plan : camp multi-jours — un objectif
d'entraînement distinct par jour" juste en dessous, construit immédiatement après ce chantier sur
demande explicite de l'utilisateur.

Tests (`training-plan-types.test.ts`, 23 nouveaux : `enforceGoalWeekPhase` ×7, `goalDaysWithinWeek`
×4, `buildGoalDayFallbackSession` ×5, réservation de dates dans `assignSessionDates` ×2 et
`assignSessionDatesByAvailability` ×2 ; `plan-week-sessions-output.test.ts`, 1 nouveau — une séance
`isGoalDay` avec et sans proposition de rythme satisfait bien le vrai schéma de sortie) —
1159/1159 au total, tsc/eslint/build clean. Comme pour les autres enrichissements de prompt déjà
documentés dans ce fichier, la proposition de rythme/effort elle-même reste invérifiable en
conditions réelles sans `ANTHROPIC_API_KEY` (absente de ce sandbox) — seules les garanties
déterministes ((a) la phase forcée, (c) le marquage/la date du jour J, toujours corrects par
construction) sont garanties indépendamment du modèle ; à confirmer par l'utilisateur à la
prochaine génération réelle d'une semaine contenant un objectif daté.

## Plan : camp multi-jours — un objectif d'entraînement distinct par jour

Retour utilisateur, suite directe du chantier ci-dessus : "crée la PR et merge-la et ensuite
develop le day by day camp, soit en definissant un objectif d'entrainement potentiel sur chaque
jour de camp pour en tirer le meilleur." Lève la limitation explicitement documentée juste
au-dessus — un camp (`CoachGoal.eventDate` = début, `endDate` = fin) n'obtenait jusqu'ici qu'UNE
séance `isGoalDay`, sur son premier jour seulement.

**`goalDayOccurrences()`** (`training-plan-types.ts`, pur/testé) — expanse UN objectif en UNE
occurrence PAR JOUR réellement vécu : pour un camp dont `endDate` est bien après `anchorDate`, un
jour par date du camp (inclusive des deux bornes), chacune portant sa propre `anchorDate` (CE jour
précis, jamais le jour de début du camp réutilisé pour toutes) + sa position
(`campDayIndex`/`campDayCount`, 1-based) ; pour tout le reste (course/cyclosportive, ou un camp
dégénéré sans `endDate` exploitable — compte rendu avant ce chantier), une seule occurrence
inchangée, jamais de régression. **`goalDaysWithinWeek()`** (déjà existante) `flatMap` désormais
par cette fonction avant de filtrer par semaine — un camp qui chevauche deux semaines du plan
produit donc naturellement des occurrences dans chacune, chacune gardant sa position ABSOLUE dans
le camp entier (jamais réindexée relativement à la semaine courante).

**`PlanGoalForDayAnchor`** gagne `endDate?`/`campDayIndex?`/`campDayCount?` — `endDate` n'est lu
qu'en entrée (avant expansion, pour décider s'il y a plusieurs jours à produire) ;
`campDayIndex`/`campDayCount` ne sont posés QUE par `goalDayOccurrences()` elle-même, jamais par
l'appelant initial (`use-generate-week-sessions.ts`'s `datedGoalsForDayAnchor`, qui thread
désormais `endDate: g.endDate` depuis `CoachGoal` en plus des champs déjà câblés au chantier
précédent).

**Une vraie proposition IA différente par jour, jamais répétée** (`plan-week-sessions-flow.ts`) —
`goalDays` (l'input déjà en place) gagne `campDayIndex?`/`campDayCount?` par entrée ; le bloc
"OBJECTIF(S)..." du prompt cite désormais "JOUR N/T DU CAMP" pour chaque entrée concernée. Nouvelle
règle impérative dédiée (distincte de la règle "JOUR DE L'OBJECTIF" déjà en place, qui continue de
couvrir le cas course/cyclosportive à un seul jour) : chaque jour d'un camp doit porter un objectif
DIFFÉRENT et cohérent avec sa position dans le camp ENTIER — jamais le même contenu/la même
intensité répétée d'un jour à l'autre — en pensant la progression sur tout le séjour (prise de
repères les 1-2 premiers jours → charge/volume principal au milieu → un jour qualitatif
seuil/VO2max si le camp est assez long → redescente en charge les derniers jours pour repartir sans
fatigue excessive). Si un appel de génération ne voit qu'une partie des jours du camp (celui-ci
chevauche deux semaines du plan — chaque semaine est générée dans son propre appel, jamais toutes
en même temps, voir "vue calendrier v2" plus haut), l'indication "JOUR N/T DU CAMP" lui donne quand
même le contexte absolu nécessaire pour situer correctement ces jours dans la progression globale,
sans jamais avoir besoin de voir les jours restants dans le même appel.

**Garanties déterministes inchangées, étendues à chaque occurrence** — `buildGoalDayFallbackSession()`
suffixe désormais le titre "Jour N/T" pour une occurrence de camp multi-jours (`campDayCount > 1`
uniquement — jamais pour une course/cyclosportive, un seul jour n'a pas besoin d'être numéroté),
et cite "Jour N/T du camp" dans son `rationale` honnête faute de proposition IA exploitable. Le zip
par index dans `use-generate-week-sessions.ts` (déjà en place) continue de fonctionner tel quel :
`goalDaysThisWeek` porte maintenant une entrée PAR JOUR de camp plutôt qu'une par objectif, chacune
reste zippée positionnellement contre la session IA correspondante (ou le repli déterministe),
`campDayIndex`/`campDayCount` recopiés sur la séance finale via un spread conditionnel — jamais une
clé `undefined` explicite écrite ensuite dans Firestore (même piège déjà documenté pour
`strengthValidation` plus haut dans ce fichier). `reservedDates`/`applyPreRaceIntensityGuard`
héritent automatiquement du bon comportement : CHAQUE jour du camp est désormais réservé (plus
seulement le premier), donc aucune séance normale ne peut jamais être placée par-dessus un jour de
camp quel qu'il soit.

**UI** (`plan-session-detail.tsx`) — le badge "Jour J" devient "Camp — Jour N/T" pour une
occurrence de camp multi-jours (`session.campDayCount > 1`), inchangé ("Jour J") pour une
course/cyclosportive. Les tuiles compactes (`plan-week-calendar.tsx`/`plan-next-sessions-list.tsx`,
déjà traitées au chantier précédent — icône `Flag`/anneau primaire) n'ont pas eu besoin de
changement : elles héritent automatiquement du bon marquage visuel pour CHAQUE jour du camp, sans
connaître elles-mêmes la numérotation (visible dans la feuille de détail au tap).

**Portée volontairement limitée à `enforceGoalWeekPhase`/`checkGoalTapering` inchangés** — ces
deux garde-fous (phase forcée "Pic"/avertissement d'affûtage, voir le chantier précédent) continuent
de ne regarder QUE la date d'ancrage (début) du goal via `memory.goals`/`goalAnchorDate()`, jamais
expansée en occurrences par jour : forcer "Pic" sur TOUTE la durée d'un camp multi-semaines n'aurait
pas de sens (un camp est un bloc de volume/construction, pas un affûtage pré-course) — rien dans la
demande utilisateur ("définir un objectif... sur chaque jour") ne portait sur la phase de la
semaine elle-même, seulement sur le contenu jour par jour, donc non retouché ici.

Tests (`training-plan-types.test.ts`, 10 nouveaux : `goalDayOccurrences` ×5, `goalDaysWithinWeek`
×2 pour l'expansion multi-semaines/l'interclassement avec une course, `buildGoalDayFallbackSession`
×3 pour le suffixe "Jour N/T" ; `plan-week-sessions-output.test.ts`, 1 nouveau — plusieurs entrées
`goalDays` d'un même camp, chacune à sa position, satisfont bien le vrai schéma d'entrée) —
1171/1171 au total, tsc/eslint/build clean. Comme pour le chantier précédent, la qualité réelle de
la progression proposée par l'IA à travers les jours du camp reste invérifiable sans
`ANTHROPIC_API_KEY` (absente de ce sandbox) — seules les garanties déterministes (numérotation,
réservation de chaque jour, repli sans IA) sont garanties par construction ; à confirmer par
l'utilisateur à la prochaine génération réelle d'une semaine couvrant un camp multi-jours.

## Fix réel : plan généré sans nom — `planName` omis malgré le retry-once

Retour utilisateur, capture d'écran à l'appui : "L'IA n'a pas pu générer de plan / La réponse de
l'IA n'a pas le format attendu : Required (champ "planName")." Même famille de bug Zod déjà
documentée plusieurs fois dans ce fichier (`restSeconds`/`repsMin`/`repsMax`/
`sessionLocationAdjustment`/`notes`/`targetStrengthMinutes`), mais avec une différence structurelle
importante par rapport à TOUTES ces occurrences précédentes : `planName` est un champ TOP-LEVEL
(pas imbriqué dans `weeks[]`), et le message final vient donc après que le retry-once de
`generateJson()` (voir "Fix réel : `generateJson` retente une fois..." juste au-dessus) a déjà été
épuisé — le modèle a omis ce même champ sur DEUX tentatives indépendantes, pas une seule.

**Diagnostic** — lecture complète de `training-plan-generation-flow.ts`/`invokeCoach.ts`/
`outputContract.ts` : le gabarit JSON du prompt cite déjà `"planName": "nom court du plan"` comme
tout premier champ, donc pas la même cause que `sessionLocationAdjustment` (aucun gabarit du tout).
`invokeCoachJson` compose le prompt final en DEUX templates JSON séparés — celui de
`describeCoachOutputContract()` (les 5 champs de contrat : verdict/summary/recommendation/reasons/
uncertainty) puis celui propre au flow (`planName`/`weeks`/`warnings`), avec la seule indication
"(plus les champs de contrat obligatoires décrits plus haut...)" pour les faire fusionner — un
objet final potentiellement très volumineux (jusqu'à 24 semaines, voir `MAX_PLAN_WEEKS`) composé de
deux moitiés de prompt distinctes. `planName` n'a par ailleurs aucun recoupement sémantique évident
avec les autres champs (contrairement à `summary`, redéfini par ce flow comme un vrai paragraphe) —
mais reste un simple libellé isolé en tête d'un objet dont le vrai poids informationnel est ailleurs
(`weeks`), ce qui en fait plausiblement le champ le plus "sacrifiable" pour un modèle qui doit tenir
un gros objet JSON en tête tout en respectant le contrat de sortie en plus du schéma du flow.

**Correctif — même discipline que `notes`/`targetStrengthMinutes`, appliquée ici à un champ
top-level pour la première fois** : `planName` passe à `.nullable().optional()`
(`training-plan-generation-flow.ts`). Contrairement à ces deux précédents, `planName` n'a pas de
sens "null légitime" (un plan a toujours vocation à porter un nom) — mais c'est un simple libellé,
jamais une donnée physiologique/chiffrée, donc un nom de repli DÉTERMINISTE peut le remplacer sans
jamais inventer de fait : **`defaultPlanName(primaryGoalEventName)`** (`training-plan-types.ts`,
pur/testé) renvoie `"Préparation {nom de l'objectif principal}"` — dérivé de l'objectif déjà choisi
par l'athlète lui-même dans le formulaire, jamais une donnée nouvelle. `use-training-plan.ts`'s
`generate()` applique `output.planName || defaultPlanName(primaryGoal.eventName)` une seule fois
(`const planName = ...`), réutilisé aux 3 points qui lisaient jusqu'ici `output.planName`
directement (le document Firestore créé, le toast de confirmation, le texte de l'email "plan prêt",
voir "Phase D" plus haut) — jeter toute une génération multi-semaines coûteuse (et déjà
potentiellement longue à obtenir) pour ce seul champ cosmétique aurait été disproportionné, alors
que le reste de la réponse (verdict/summary/weeks/warnings...) reste parfaitement exploitable.

**Portée volontairement limitée à ce seul champ** — aucun changement à `generateJson()`/
`invokeCoachJson`/`describeCoachOutputContract()` eux-mêmes : le retry-once déjà en place reste la
première ligne de défense (il corrigera la majorité des cas où le modèle omet `planName` une seule
fois sur deux tentatives) ; ce correctif ne couvre que le résidu — les deux tentatives omettent le
même champ — en évitant qu'il fasse échouer toute la génération plutôt qu'en essayant de l'empêcher
structurellement (aucune garantie de prompt ne peut l'être, voir la discipline déjà actée ailleurs
dans ce fichier).

Tests (`training-plan-types.test.ts`, 1 nouveau pour `defaultPlanName` ;
`training-plan-generation-output.test.ts`, 2 nouveaux — un fixture avec `planName: undefined`
satisfait bien le vrai type `TrainingPlanGenerationOutput`, et le repli `defaultPlanName` produit le
nom attendu) — 1174/1174 au total, tsc/eslint/build clean. Comme pour les correctifs précédents de
cette même famille, invérifiable en conditions réelles depuis ce sandbox (pas
d'`ANTHROPIC_API_KEY`) — la garantie que la génération ne peut plus échouer pour ce seul champ est
assurée par construction (schéma relaxé + repli déterministe testés), mais la fréquence réelle de
l'omission par le modèle reste à observer par l'utilisateur à la prochaine génération d'un plan.

## Plan : données de santé/entraînement dans la génération+recalibration, "why" par semaine, bilan coach quotidien

Retour utilisateur, verbatim : "I think it is important that when building the plan, the agent goes
into Intervals,icu and pick up all the health data point for the last weeks as well as the last
training, including those of the current week; then the plan should give an overview (that will
adapt constantly) of the planned weeks with the whys. The agent should coach the user telling him if
there are issues with his plan or current activities." Trois sous-demandes, chacune auditée avant
code plutôt que supposée déjà couverte :

**Audit** — l'historique d'entraînement 90 jours (`buildTrainingHistorySummary`, voir "Génération du
plan : analyse de l'historique réel" plus haut) et la récupération (sommeil/HRV/FC repos/readiness)
étaient DÉJÀ construits et utilisés, mais UNIQUEMENT par l'ajustement quotidien de la fenêtre
glissante (`rolling-window-adjustment-flow.ts`, un plan déjà actif) — jamais injectés dans
`trainingPlanGeneration` (la création du plan) ni `trainingPlanRecalibration` (le bilan hebdomadaire).
"Including those of the current week" n'était pas couvert du tout (l'agrégat 90j noie la semaine en
cours dans 3 mois de moyenne). Le "why" par semaine (`notes`) existait comme champ optionnel, mais
n'était jamais rendu nulle part dans l'UI, et le modèle ne le remplissait que pour signaler une alerte
— jamais systématiquement. Un bilan coach critique (`strengths`/`risks`) existait déjà via la
recalibration, mais seulement une fois par semaine à la fin d'une semaine — jamais au quotidien.

**Décision utilisateur, 3 questions (`AskUserQuestion`), option recommandée retenue à chaque fois** :
(1) injecter le même bloc récupération détaillé dans la génération ET la recalibration hebdomadaire,
plus isoler explicitement "la semaine en cours" ; (2) ajouter un bilan coach QUOTIDIEN (pas
seulement hebdomadaire) ; (3) faire porter à CHAQUE semaine son propre court "why", affiché
directement dans la grille d'ensemble du plan.

**1. Un seul bloc récupération, partagé par les 3 flows** — `RecoveryBlockSchema`/
`formatRecoveryBlock()` (`src/ai/recovery-block.ts`, nouveau fichier plain — pas `'use server'`, voir
plus bas "Un fichier 'use server' ne peut exporter QUE des fonctions async") extrait du bloc qui
vivait jusqu'ici UNIQUEMENT dans `rolling-window-adjustment-flow.ts` (dupliqué nulle part — le
schéma ET la mise en texte sont désormais partagés par les 3 flows, seul `titleLine` varie selon ce
que chaque flow regarde réellement). `buildRecoveryContext()` (`src/components/cycling/recovery-
context.ts`) assemble ce bloc depuis `useLifestyleData()` (`.latest`/`.readiness`) et
`useGovernor()` (`.signals.hrvTrend`/`.signals.restingHR`, déjà le calcul de tendance 7j vs 28j du
gouverneur de charge interne — `windowedTrendSignal`, jamais un deuxième algorithme) — un seul point
d'assemblage, réutilisé par `generate()`/l'effet d'ajustement quotidien (`use-training-plan.ts`) ET
`runRecalibration()` (`use-recalibrate-plan.ts`), aucun nouveau fetch Firestore/Intervals.icu nulle
part (les deux hooks sources étaient déjà instanciés par tous les appelants).

**2. "Y compris celles de la semaine en cours"** — `currentWeekTrainingSummary()`/
`formatCurrentWeekForPrompt()` (`training-history-types.ts`) réutilisent EXACTEMENT
`buildTrainingHistorySummary()` (90j) avec une fenêtre plus courte (`mondayOf(todayIso)` jusqu'à
aujourd'hui, même convention que `buildPlanWeekSkeleton`) — même fonction, jamais un deuxième
calcul, juste une fenêtre différente. Passé à `trainingPlanGeneration` comme
`currentWeekTrainingHistory`, à côté de `recentTrainingHistory` (90j) déjà en place — zéro fetch
supplémentaire (`recentHistoryActivities` était déjà chargé pour l'agrégat 90j).

**3. "notes" de CHAQUE semaine devient obligatoire en pratique, pas seulement en cas d'alerte** —
`training-plan-generation-flow.ts`/`training-plan-recalibration-flow.ts` : la description du champ
`notes` et une nouvelle règle de prompt explicite demandent désormais un court "pourquoi" (1 phrase)
pour TOUTE semaine, ancré dans les vraies données (CTL/ATL/TSB, récupération, historique récent,
proximité d'un objectif) — y compris pour une semaine qui suit simplement la progression classique
("Montée de volume progressive après la phase base."), pas seulement un point d'alerte comme avant.
Gabarit JSON mis à jour en conséquence. **Une règle de prompt seule n'est jamais une garantie** (même
discipline que `defaultPlanName`/`flagFtpTestWeek` ailleurs dans ce fichier) : `defaultWeekRationale
(phase, targetWeeklyMinutes)` (`training-plan-types.ts`, pur/testé — "Semaine {phase} — volume visé :
{heures}h.") est appliqué côté client à toute semaine qui ressortirait quand même sans `notes`, dans
`generate()` (`use-training-plan.ts`) ET `runRecalibration()` (`use-recalibrate-plan.ts`). Affiché
directement dans `PlanOverviewGrid`/`WeekRow` (`plan-overview-grid.tsx`), sous le focus de chaque
ligne — jamais rendu nulle part avant ce correctif malgré le champ existant depuis longtemps.

**4. Bilan coach quotidien — zéro appel IA supplémentaire** — "The agent should coach the user
telling him if there are issues with his plan or current activities." Plutôt qu'un deuxième appel IA
juste pour ce texte, `rollingWindowAdjustment` (l'ajustement quotidien de la fenêtre glissante,
`withCoachOutputContract`) produit déjà `verdict`/`summary`/`recommendation` pour expliquer SON
propre ajustement — ce contrat de sortie EST exactement ce qu'il faut pour un bilan quotidien.
`TrainingPlanDoc.dailyCoachNote?: {date, verdict, summary, recommendation}` (nouveau champ) est posé
par le MÊME appel, dans les DEUX branches de succès (`"changed: false"` partout ET "des séances ont
changé") — jamais sur `result.ok === false`, jamais quand `candidates.length === 0` (aucun appel IA
n'a eu lieu ce jour-là, rien à en tirer). `DailyCoachNoteCard` (nouveau composant, même vocabulaire
visuel que "Journal du plan" pour le badge de verdict — destructive si "block", ambre si "warn",
rien si "ok") affiché sur `training-plan-tab.tsx` juste après l'en-tête, uniquement si
`dailyCoachNote.date === aujourd'hui` (jamais un bilan d'hier affiché comme s'il parlait
d'aujourd'hui).

Tests (`recovery-block.test.ts`, nouveau, 6 tests pour `formatRecoveryBlock` ; `training-plan-
types.test.ts`, 2 nouveaux pour `defaultWeekRationale`) — 1182/1182 au total, tsc/eslint/build
clean. Comme pour tous les correctifs de prompt de ce fichier, les règles 1-3 (contenu réel du bloc
récupération/historique/notes générées par le modèle) restent invérifiables en conditions réelles
dans ce sandbox (pas d'`ANTHROPIC_API_KEY`) — seuls `defaultWeekRationale`/le bilan coach quotidien
(dérivé mécaniquement d'un contrat de sortie déjà produit, jamais du texte libre à deviner) sont
garantis par construction ; à confirmer par l'utilisateur à la prochaine génération réelle d'un plan.

## Fix réel : confusion eFTP — l'estimation per-ride polluait le signal de divergence FTP

Retour utilisateur : "l'eFTP qui est pris dans l'app depuis intervals est mauvaise, il y a la une
confusion entre l'eFTP de la sortie = activity eFTP et l'eFTP qui est l'estimation de la ftp par
intervals. Prendre la mauvaise base fausse toutes les projections." Diagnostic avant tout code
(`AskUserQuestion`, l'app n'a en réalité qu'UNE seule base pour toutes les projections — `athlete.ftp`,
le FTP réglé dans les paramètres Intervals.icu — jamais un eFTP par sortie pour ça) : le mauvais
chiffre pointé par l'utilisateur est "le signal ponctuel dans l'analyse IA d'une sortie" — le
"eftp-divergence" de `detectDataQualityFlags` (`pro-ride-analysis.ts`), qui comparait `icu_pm_ftp`
d'UNE SEULE sortie au FTP réglé.

**Root cause, confirmée via le forum Intervals.icu** (`WebSearch`, même technique déjà établie
plusieurs fois dans ce fichier pour contourner le réseau bloqué vers intervals.icu) — le fil
"Power model now complete" dit explicitement que `icu_pm_ftp`/`icu_pm_cp`/`icu_pm_w_prime` sur une
activité "come from the best maximal effort on that ride, not from the whole ride's power curve"
(modèle Morton 3-paramètres, effort qualifiant de 180s à 30min) — l'inverse de ce que le commentaire
de code affirmait jusqu'ici ("recalculé en continu depuis TOUTE la courbe de puissance de
l'athlète"). Un effort court suffit à gonfler cette estimation : comparer UNE sortie à la FTP réglée
pouvait donc déclencher une fausse alerte "zones désajustées" depuis une simple relance ponctuelle
dans une sortie par ailleurs facile — exactement le bug rapporté. L'eFTP athlète STABLE (l'estimation
réelle d'Intervals.icu, calculée sur une fenêtre choisie via leur page `/power`) est un calcul
distinct dont le champ/endpoint API exact n'a pas pu être confirmé (même limite réseau documentée
partout ailleurs dans ce fichier).

**Correctif — même discipline que `windowedTrendSignal` (HRV/FC repos) : seule une MOYENNE sur
plusieurs sorties récentes compte, jamais un point isolé.** `DataQualityInput.modelEFtp` (un seul
nombre) remplacé par `recentModelEFtpByDate` (liste `{date, eftp}`, même fenêtre déjà fetchée pour
`recentFtpByDate`/l'historique 28-90j — aucun nouveau fetch). `EFTP_TREND_MIN_POINTS = 3` (convention
produit) : en dessous, une seule relance peut encore dominer la moyenne. Message reformulé pour ne
plus affirmer "zones désajustées" (jugement trop fort pour un signal qui reste une moyenne
approximative) mais "un retest FTP pourrait être pertinent" — cohérent avec le flag `stale-ftp`
voisin. Wiré dans `use-ride-analysis.ts` ET le webhook (même source `recentActivities` déjà en main
des deux côtés). Commentaire de `icu_pm_ftp` (`intervals-api.ts`) corrigé pour citer la vraie
sémantique confirmée.

Tests (`pro-ride-analysis.test.ts`, les anciens tests `modelEFtp` réécrits + 3 nouveaux : jamais de
flag depuis une seule sortie bruitée même large, pas de flag si la moyenne ne diverge pas vraiment,
les points `null` ignorés pour le seuil minimum) — 1194/1194 au total, tsc/eslint/build clean.

## Fix réel, suite directe : l'eFTP per-ride n'est fiable que sur un test/une sortie exigeante de bout en bout

Retour utilisateur, juste après le correctif ci-dessus : "Je suis pas sûr que le signal eFTP de la
sortie soit important; je pense qu'il peut seulement être utilisé lors d'un test ou d'une très
grosse session." Moyenner sur plusieurs sorties (le correctif précédent) règle le BRUIT — une seule
relance isolée ne domine plus la moyenne — mais ne règle pas la PERTINENCE, exactement le point
soulevé ici : même répété sur 3 sorties, un effort qualifiant de ~3min (bas de la fourchette
180s-30min confirmée via le forum) noyé dans une sortie par ailleurs facile reste un signal VO2max,
pas une approximation de seuil — l'inclure dans la moyenne, même plusieurs fois, reste trompeur.

**`EFTP_QUALIFYING_RIDE_IF_MIN = 0.85`** (`pro-ride-analysis.ts`, convention produit documentée
comme telle — pas sourcée) — chaque point de `recentModelEFtpByDate` porte désormais aussi
`intensity` (`icu_intensity`, l'IF de TOUTE la sortie, déjà chargé pour `classifyIntensityDistribution`
juste au-dessus dans ce même fichier) ; seules les sorties dont l'IF de bout en bout atteint ce
seuil comptent dans la moyenne et vers `EFTP_TREND_MIN_POINTS`. Un IF élevé sur l'ensemble de la
sortie signifie que l'effort qui a produit l'estimation dominait réellement la sortie — un vrai
test FTP dédié, une course, ou une sortie/séance d'intervalles exigeante de bout en bout — exactement
"un test ou une très grosse session" demandé, opérationnalisé depuis une donnée déjà en main plutôt
qu'un nouveau fetch ou une classification de texte libre (même discipline "jamais de keyword-matching
fragile pour une donnée qui alimente un calcul" que `isReimportedStrengthActivityType`, voir plus
haut dans ce fichier — un nom d'activité contenant "test" aurait été le pari le plus simple mais le
moins fiable). Seuil choisi dans la même fourchette que `INTENSITY_LOW_IF_MAX`/
`INTENSITY_MODERATE_IF_MAX` (0.8/1.0, juste au-dessus dans le fichier) sans les réutiliser
directement : celles-ci classent la répartition d'une SEMAINE de charge (un but différent), ce
nouveau seuil décide si UNE sortie a été assez exigeante de bout en bout. Une sortie sans `intensity`
connu est exclue plutôt que comptée par défaut — même discipline "jamais une donnée manquante
traitée comme favorable" que le reste de ce fichier. `use-ride-analysis.ts`/`webhook/route.ts`
héritent du correctif en passant simplement `intensity: a.icu_intensity` au point déjà construit
pour chaque sortie — aucun nouveau fetch des deux côtés, le champ est déjà chargé pour le calcul de
`intensityDistribution7d/28d` juste à côté.

Tests (`pro-ride-analysis.test.ts`, 2 nouveaux : une sortie à eFTP très divergent mais IF bas
(brève relance noyée dans du facile) n'est jamais comptée même avec assez de points et une vraie
divergence numérique ; un mélange de sorties qualifiantes/non-qualifiantes ne retient que les
premières pour la moyenne ET le seuil minimum de points — les 5 tests existants mis à jour pour
porter `intensity`) — 1196/1196 au total, tsc/eslint/build clean. Comme pour le correctif
précédent, invérifiable en conditions réelles depuis ce sandbox (accès réseau à intervals.icu
bloqué) — à confirmer par l'utilisateur à la prochaine analyse réelle d'une sortie.

## Debrief Stella post-sortie — questions de coach automatiques + retour vers Intervals.icu

Retour utilisateur, même message que le fix eFTP ci-dessus : "je me demandais si on ne pourrait pas
avoir un mécanisme de feedback du cycliste avec Stella après chaque sortie pour lui poser les
questions qu'un coach poserait et qui l'aiderait à faire une bonne analyse de la sortie et une
proposition si nécessaire du plan des prochains jours." Quatre `AskUserQuestion` tranchées avant tout
code (option recommandée retenue aux trois premières) : (1) déclenchement **automatique, proactif**
(webhook déjà en place, voir chantier B2) plutôt que manuel ; (2) à l'issue du debrief, Stella
**propose seulement** un ajustement du plan — jamais une écriture automatique depuis cette
conversation, l'athlète valide via les gestes existants (Disponibilité/Reprogrammer/Recalibrer
maintenant) ; (3) le debrief **vient en complément** du RPE rapide existant (`QuickFeedbackButton`),
jamais un remplacement ; (4) réponse libre de l'utilisateur sur la relation au RPE — "les données
écrites dans l'app peuvent être retournées dans intervals en mettant à jour le RPE et feelings et
pourquoi pas rajouter une note" : le debrief doit donc ÉCRIRE sur Intervals.icu, pas seulement dans
l'app.

**`IntervalsService.updateActivity()`** (`intervals-api.ts`) — nouvelle méthode, `PUT /api/v1/
activity/{id}` (endpoint top-level comme `getActivity()`). Champs confirmés via plusieurs sources
indépendantes (clients MCP tiers/forum, `WebSearch` — doc officielle bloquée comme partout ailleurs
dans ce fichier) : `icu_rpe` (1-10, le champ natif Intervals.icu — jamais `perceived_exertion`, qui
ne fait que relayer Strava en lecture seule) et `feel` (1-5, 1=Strong/meilleur — même sens que
`feelToScore()` déjà en place, confirmé via le même fil de forum "API returns inverted 'feel'" qui
avait déjà motivé un correctif antérieur). `description` **REMPLACE** tout le texte existant côté
Intervals.icu (aucun endpoint d'ajout) — l'appelant doit donc relire le texte actuel avant d'écrire
une note, même convention `"\n\nNotes : ..."` que `exportLog()` (export muscu→Intervals.icu). Nouvelle
route `PUT /api/intervals/activities/[id]` (même convention de sécurité que le reste de
`/api/intervals/*` — identifiants fournis par l'appelant, jamais vérifiés, risque déjà accepté et
documenté dans l'audit sécurité).

**Déclenchement automatique** (`/api/intervals/webhook/route.ts`, `postRideDebriefOpening()`) — après
la persistance de `rideAnalyses/{activityId}` (jamais avant, jamais si elle échoue), best-effort et
jamais fatal pour l'événement webhook. `buildDebriefSummaryForPrompt()` (nouveau fichier pur/testé,
`ride-debrief-types.ts`) compose un résumé compact et honnête à partir de données déjà calculées dans
cette même requête (durée/distance/puissance/charge/IF, RPE/Feel déjà connus ou non, `headline` de
l'analyse, respect des intervalles, score de compliance au plan, flags de qualité de donnée) — jamais
une interprétation inventée. Un message "kickoff" synthétique (jamais persisté lui-même) est envoyé à
`coachChat` (le flow Stella, importé et appelé directement depuis cette route serveur — même patron
déjà en place pour `rideAnalysis` dans ce même fichier) avec ce résumé dans un nouveau champ
`rideDebrief`. Seule la réponse texte de Stella rejoint le vrai historique (`coachChatMessages`, écrit
via Admin SDK avec un vrai `Timestamp` — pas une string, pour s'interclasser correctement avec les
écritures client dans la requête `orderBy('createdAt')`). Une notification push invite l'athlète à
ouvrir Stella (`url: '/cycling?openStella=1'`).

**`coach-chat-flow.ts`** — nouveau champ d'input optionnel `rideDebrief` (`activityId`/`activityName`/
`date`/`summaryForPrompt`, déjà composé par l'appelant) ; nouveau tool `log_ride_feedback`
(activityId/rpe/feel/note), exposé UNIQUEMENT quand `rideDebrief` est présent (jamais orphelin sans
contexte réel à cibler). Règle de prompt dédiée : à l'ouverture (aucune réponse de l'athlète encore
dans l'historique), 1-2 observations concrètes tirées EXCLUSIVEMENT de "SORTIE À DEBRIEFER" puis 2-3
questions ciblées (RPE/Feel en priorité s'ils manquent) — aucun appel d'outil à ce stade ; une fois
l'athlète répondu, `log_ride_feedback` peut être appelé ; un ajustement de plan suggéré reste une
PROPOSITION en langage naturel, `recalibrate_plan`/`set_weekly_availability` ne sont utilisés que sur
demande explicite de l'athlète dans la conversation — jamais de la propre initiative de Stella à
l'issue du debrief (exactement la décision 2 ci-dessus).

**Continuation côté client** (`use-coach-chat.ts`) — `coachMemory/activeDebrief` (nouveau doc
singleton, même patron "un doc par préoccupation" que `coachMemory/lifestyle`/`facts` — déjà couvert
par le balayage générique de cette collection pour l'export/suppression de compte, aucun changement
nécessaire à `TOP_LEVEL_COLLECTIONS`) : posé par le webhook à l'ouverture, lu ici pour que CHAQUE
message suivant de l'athlète continue de porter le contexte structuré de cette même sortie (même
discipline que `availableGoals`/`availableInjuries` — un id explicite plutôt que de compter sur le
modèle pour le retrouver dans son propre historique). Supprimé dès que `log_ride_feedback` réussit —
le debrief est alors résolu, la conversation peut continuer sans que ce contexte s'impose à chaque
message suivant.

**`log_ride_feedback` (exécution, `executeToolCall`)** — écrit `sessionFeedback/{activityId}` (RPE
direct, Feel converti via `intervalsFeelToFeelingLevel()` — nouvelle fonction pure/testée,
`session-feedback-types.ts` — depuis l'échelle Intervals.icu 1-5 vers l'échelle locale à 3 niveaux
`bien`/`neutre`/`mauvais`, un seul point de conversion pour ne jamais faire coexister deux échelles
incompatibles dans la même collection ; `note?: string`, nouveau champ optionnel sur `SessionFeedback`)
PUIS, best-effort, relit la description existante de l'activité (GET) et la met à jour sur
Intervals.icu (PUT, RPE/Feel/note concaténée) — un échec de cette seconde étape ne fait jamais échouer
le tool dans son ensemble (l'enregistrement local a déjà réussi), le `tool_result` reste honnête sur
ce qui a réellement été écrit.

**`?openStella=1` — nouveau deep-link** (`sidebar.tsx`) — Stella n'a plus sa propre page (bouton
flottant partout, voir "Coach : un seul onglet" plus haut) ; `StellaDeepLinkListener` (même patron
`useSearchParams()` + `Suspense` dédié que `coach/page.tsx`, pour ne pas faire basculer toute la nav —
montée sur CHAQUE page authentifiée — en rendu client pur) ouvre le `Sheet` Stella puis nettoie le
paramètre (`router.replace`) pour qu'un rechargement ne le rouvre pas indéfiniment — même discipline
que la consommation du fragment OAuth Strava.

**Portée volontairement limitée, consciemment différée** — le debrief ne couvre que les sorties
VÉLO passées par le webhook (`ACTIVITY_ANALYZED`), pas les séances de musculation (qui ont déjà leur
propre analyse automatique, `StrengthAnalysisDialog`, sans équivalent "questions de coach" pour
l'instant) ; pas de bouton manuel pour redéclencher un debrief sur une sortie plus ancienne (cohérent
avec la décision 1 ci-dessus — automatique uniquement).

Tests (`ride-debrief-types.test.ts`, nouveau, 6 tests ; `session-feedback-types.test.ts`, 3 nouveaux
pour `intervalsFeelToFeelingLevel`) — 1194/1194 au total, tsc/eslint/build clean. Invérifiable en
conditions réelles depuis ce sandbox (pas d'`ANTHROPIC_API_KEY`, accès réseau à intervals.icu
bloqué) — le contenu réel des questions de Stella et le succès de l'écriture retour sur Intervals.icu
restent à confirmer par l'utilisateur au prochain webhook `ACTIVITY_ANALYZED` reçu en prod.

## Bug réel corrigé : toast "Load failed" cryptique — `describeActionDispatchError` ne reconnaissait pas une vraie coupure réseau

Retour utilisateur, capture d'écran à l'appui : un toast "L'IA n'a pas pu analyser la sortie / Load
failed" en générant une analyse de sortie. "Load failed" n'est ni une erreur `FlowResult` (celles-ci
remontent déjà un message clair et spécifique, voir `generateJson`) ni l'une des signatures de
"déploiement périmé" déjà reconnues par `describeActionDispatchError()` (`src/lib/utils.ts`,
"Server Components render"/"Server Action... was not found") — le message passait donc tel quel,
brut et incompréhensible pour l'athlète.

**Root cause** — "Load failed" est le message `TypeError` générique de WebKit/Safari pour **tout**
`fetch()` qui échoue au niveau réseau avant même d'atteindre le serveur (connexion coupée, app
repassée en arrière-plan en cours de requête — iOS peut suspendre la session réseau quand l'écran se
verrouille ou que l'onglet passe en arrière-plan, exactement le risque d'une Server Action longue
comme l'analyse de sortie/la génération de plan) — jamais une erreur applicative. Chrome/Blink dit
"Failed to fetch" pour EXACTEMENT la même situation, Firefox/Gecko "NetworkError when attempting to
fetch resource." — trois formulations différentes du même événement selon le moteur du navigateur,
aucune ne nomme la vraie cause. Un test existant (`utils.test.ts`) qualifiait d'ailleurs à tort
`new Error('Failed to fetch')` de "message informatif" à faire passer tel quel — la même confusion,
jamais corrigée jusqu'à ce bug réel.

**Correctif** — `describeActionDispatchError()` reconnaît désormais une deuxième catégorie, distincte
du "déploiement périmé" : `raw === 'Load failed' || raw === 'Failed to fetch' ||
raw.includes('NetworkError when attempting to fetch resource')` → un message actionnable ("Connexion
interrompue pendant la génération (réseau coupé, ou l'app repassée en arrière-plan) — vérifiez votre
connexion et réessayez.") plutôt que le texte brut incompréhensible. Un seul point de correction,
hérité par tous les appelants de ce helper partagé (analyse de sortie, Stella, génération de
plan/séance/semaine, analyse de récupération...) — même discipline "un seul helper, tous les
appelants héritent du correctif" déjà actée ailleurs dans ce fichier (`bestAverageWatts`,
`feelToScore`).

**⚠️ Root cause non confirmable avec certitude** (coupure réseau réelle vs. app backgroundée vs.
autre) — invérifiable depuis ce sandbox (pas de reproduction possible) ; le correctif reste correct
quelle que soit la cause exacte, puisque les trois partagent la même action utile côté athlète
(réessayer une fois la connexion/l'app stable).

Tests (`utils.test.ts` — le test existant "Failed to fetch" corrigé pour ne plus illustrer à tort un
message "informatif" avec exactement la chaîne bug réel, remplacé par une vraie erreur applicative ;
3 nouveaux pour les 3 signatures réseau WebKit/Chrome/Firefox) — 1199/1199 au total, tsc/eslint/build
clean.

## Bug réel corrigé : analyse de sortie bloquée par "Required (champ "headline")" — un objet JSON volumineux peut sacrifier un champ top-level même après le retry

Retour utilisateur, capture d'écran à l'appui : un toast "L'IA n'a pas pu analyser la sortie / La
réponse de l'IA n'a pas le format attendu : Required (champ "headline")" — cette fois un vrai échec
de validation Zod (le chemin `!result.ok`, pas le "Load failed" réseau corrigé juste au-dessus),
sur le flow `rideAnalysis` lui-même, après le chantier "Analyse de sortie — niveau coach
professionnel" (voir plus haut) qui a introduit un schéma de sortie bien plus volumineux que les
autres flows de l'app (`coachDetail` : 8 sections, chacune ses propres `findings`/`metrics`).

**Même famille de bug que `planName`/`notes`/`targetStrengthMinutes`/`repsMin`/`repsMax` déjà
documentée plusieurs fois dans ce fichier** : `headline` (`z.string().min(1)`, un verdict en une
phrase, TOUT PREMIER champ du schéma propre à ce flow) était requis et non-nullable. Le retry-once
de `generateJson()` (voir "Fix réel : `generateJson` retente une fois...") aide contre un défaut
d'échantillonnage ponctuel, mais `headline` est structurellement le champ le plus "sacrifiable" de
tout ce schéma : un simple titre cosmétique, isolé en tête d'un objet dont le vrai poids
informationnel (8 sections détaillées) est ailleurs — exactement le même raisonnement déjà fait
pour `planName`, mais cette fois sur le plus gros schéma JSON de l'app, où le risque est le plus
élevé.

**Correctif, même discipline que `defaultPlanName()`** : `headline` passe à
`z.string().min(1).nullable()` (`ride-analysis-flow.ts`), gabarit JSON du prompt aligné (`"headline":
"... (ou null)"`). **`defaultHeadline(summary)`** (`ride-analysis-types.ts`, pur/testé) — jamais un
titre halluciné : reprend la première phrase de `summary` (le même socle de contrat déjà requis,
`withCoachOutputContract`, jamais vide), ou `summary` en entier si aucune ponctuation de fin de
phrase n'est trouvée, ou "Analyse de la sortie" si `summary` est vide/blanc (cas dégénéré, jamais
atteint en pratique puisque `summary` est lui-même `.min(1)`). Appliqué aux DEUX points de
persistance qui écrivent `rideAnalyses/{activityId}` — `use-ride-analysis.ts` (chemin client) ET
`/api/intervals/webhook/route.ts` (génération automatique à la réception du webhook
`ACTIVITY_ANALYZED`) — jamais un `headline: null` stocké en base, toujours résolu avant
persistance, même si le champ reste nullable côté schéma du flow lui-même.

Tests (`ride-analysis-types.test.ts`, 3 nouveaux pour `defaultHeadline` ;
`ride-analysis-fixtures.test.ts`, 1 nouveau — un 7ᵉ scénario où `headline: null` satisfait bien le
vrai schéma `RideAnalysisOutput` et où `defaultHeadline` en dérive un titre honnête) — 1203/1203 au
total, tsc/eslint/build clean. Comme pour les autres correctifs de cette même famille de bug,
invérifiable en conditions réelles depuis ce sandbox (pas d'`ANTHROPIC_API_KEY`) — le schéma relaxé
et le repli déterministe sont garantis par construction (logique pure testée), mais la fréquence
réelle de l'omission par le modèle reste à observer par l'utilisateur à la prochaine analyse de
sortie.

## Fix réel, suite directe : W′ balance préférait encore le CP/W′ par-sortie d'Intervals.icu — même racine que la confusion eFTP

Retour utilisateur : "J'ai toujours l'impression que l'analyse prend en compte l'activity eFTP ça
fausse l'analyse, la seul vérité est la FTP définie dans intervals." Les deux correctifs précédents
("Fix réel : confusion eFTP" / "suite directe", voir plus haut) avaient bien corrigé le SEUL endroit
où `icu_pm_ftp` était cité — le flag de qualité de donnée "eftp-divergence" — mais n'avaient jamais
touché un second endroit, bien plus consommateur du signal par-sortie : le calcul du **W′ balance**
("allumettes brûlées", la dynamique de fatigue pendant la sortie), qui continuait de PRÉFÉRER
`icu_pm_cp`/`icu_pm_w_prime` (le modèle de puissance Intervals.icu calculé sur CETTE seule activité)
au fit stable de l'app sur les records personnels de l'athlète.

**Root cause** — `icu_pm_cp`/`icu_pm_w_prime` sont produits par EXACTEMENT le même modèle de
puissance Morton 3-paramètres qu'`icu_pm_ftp`, déjà confirmé via le forum Intervals.icu ("Power
model now complete") comme venant du "meilleur effort de CETTE sortie", jamais de toute la courbe de
puissance de l'athlète — la même racine que le bug eFTP déjà corrigé, mais jamais appliquée à CP/W′.
Le commentaire de code (`use-ride-analysis.ts`/`webhook/route.ts`/`criticalPower.ts`) affirmait
pourtant l'inverse ("calculé sur toute la courbe réelle de l'athlète... plus robuste") — une
hypothèse jamais vérifiée, aujourd'hui démentie par la même source qui avait motivé le correctif
eFTP. Le `sourceLabel` injecté littéralement dans le prompt de `rideAnalysis`
(`formatWPrimeBalance()`, `ride-analysis-flow.ts`) affirmait même au modèle que la source
Intervals.icu était "fiable" — la fuite directe que l'utilisateur observait dans ses analyses.

**Correctif — inversion de la préférence, même discipline que le correctif eFTP** : `criticalPowerModel`/
`appFit` (le fit de l'app sur les 2-3 records personnels de l'athlète, suivis dans le temps, déjà
borné en plausibilité — voir "Revue externe UX/engine — pièce 1", `fitCriticalPower()`) devient la
source PRÉFÉRÉE pour le W′ balance d'une sortie ; `icu_pm_cp`/`icu_pm_w_prime` ne sert plus qu'en
dernier repli, quand l'athlète n'a encore saisi aucun record personnel. Appliqué aux DEUX points qui
calculent ce W′ balance (`use-ride-analysis.ts` côté client, `/api/intervals/webhook/route.ts` côté
Admin SDK) — même inversion, même raison. Le libellé de source envoyé au modèle
(`formatWPrimeBalance()`) et la description Zod du champ `source` (`RideAnalysisOutputSchema`) sont
réécrits pour refléter honnêtement cette hiérarchie plutôt que l'ancienne affirmation de fiabilité
non vérifiée. Trois commentaires de code obsolètes corrigés au passage (`use-ride-analysis.ts`,
`webhook/route.ts`, `criticalPower.ts`) pour ne plus répéter l'hypothèse désormais démentie.

**Ce que ce correctif NE change PAS** : la tuile dédiée "Puissance critique" (`/cycling/metric/
criticalPower`) utilisait déjà exclusivement `fitCriticalPower()` sur les records personnels —
jamais le modèle par-sortie Intervals.icu — donc hors de portée de ce bug. Le flag "eftp-divergence"
(déjà corrigé dans les deux pièces précédentes) reste inchangé. Changement de préférence de source +
texte de prompt uniquement, aucune nouvelle logique pure — 1203/1203 tests inchangés (aucun test
n'assertait sur l'ordre de préférence lui-même, seulement sur le calcul `computeWPrimeBalance` en
aval, inchangé), tsc/eslint/build clean. Comme pour les autres correctifs de cette famille,
invérifiable en conditions réelles depuis ce sandbox (pas d'`ANTHROPIC_API_KEY`, accès réseau à
Intervals.icu bloqué) — à confirmer par l'utilisateur à la prochaine analyse réelle d'une sortie,
particulièrement une avec au moins un record de puissance personnel déjà saisi.

## Bug réel corrigé : "La réponse de l'IA n'était pas un JSON valide" — réponse tronquée par `max_tokens`, pas une erreur de forme

Retour utilisateur, capture d'écran à l'appui : "L'IA n'a pas pu analyser la sortie / La réponse de
l'IA n'était pas un JSON valide." **Distinct de tous les bugs "Required"/"Expected number, received
null" déjà documentés plusieurs fois dans ce fichier** (`restSeconds`/`repsMin`/`repsMax`/
`sessionLocationAdjustment`/`notes`/`targetStrengthMinutes`/`planName`/`headline`) : ceux-ci
échouent dans `schema.safeParse(parsed)` — un JSON SYNTAXIQUEMENT VALIDE auquel il manque ou dont
un champ est mal typé. Ici, c'est `JSON.parse(jsonMatch[0])` lui-même qui échoue (`generateJson()`,
`src/ai/anthropic.ts`) — la réponse n'est même pas un objet JSON bien formé, une famille de bug
jamais encore rencontrée dans ce fichier.

**Diagnostic** — `rideAnalysis` (`ride-analysis-flow.ts`) porte le plus gros schéma de sortie de
toute l'app : 8 sections `coachDetail` (chacune `findings`+`metrics`), plus `narrative` (2-4
paragraphes), `flags`, `recommendations`, `questionsForAthlete`, `missingData`, `sessionScore`,
`headline`, en plus du socle de contrat (`verdict`/`summary`/`recommendation`/`reasons`/
`uncertainty`). Ce flow appelait `generateJson` avec `maxTokens: 8192` — une réponse suffisamment
détaillée (une sortie riche en données, beaucoup à dire sur chacun des 8 axes) peut dépasser cette
limite, coupant la réponse en plein milieu d'une chaîne ou d'un tableau JSON encore ouvert : le
texte matché par la regex `/\{[\s\S]*\}/` reste alors syntaxiquement incomplet, et `JSON.parse`
échoue logiquement — jamais un défaut du modèle lui-même. Confirmé via recherche web : `claude-
haiku-4-5` supporte jusqu'à **64k tokens de sortie** via l'API Messages — `8192` était une limite
produit arbitraire, bien en deçà de ce que le modèle permet, pas une contrainte du modèle.

**Pourquoi un simple retry (déjà en place, `MAX_JSON_ATTEMPTS = 2`) ne suffit pas pour CE cas** —
contrairement à un champ omis par échantillonnage stochastique (le bug "Required", où retenter la
MÊME requête a de bonnes chances de donner un résultat différent), une troncature par `max_tokens`
est quasi-déterministe : la réponse s'arrête structurellement au même endroit à chaque tentative
tant que la limite de tokens reste identique. Retenter sans rien changer aurait très probablement
échoué deux fois de la même façon.

**Correctif, dans `generateJson()` (bénéfice partagé par les 8 flows de l'app, même discipline que
le retry-once déjà en place)** — `response.stop_reason === 'max_tokens'` est vérifié EXPLICITEMENT,
AVANT même de chercher du JSON dans le texte (un signal déterministe de l'API, jamais une
supposition sur le contenu) : si vrai, le prochain essai **double** la limite de tokens
(`escalateMaxTokens()`, nouvelle fonction pure/testée) plutôt que de la garder identique — plafonné
à `MAX_JSON_TOKENS_CEILING = 32000` (convention produit choisie par prudence coût/latence, pas la
vraie limite du modèle, qui va jusqu'à 64k). `rideAnalysis` lui-même voit sa limite de DÉPART
remontée de `8192` à `16000` — pour que le premier essai ait déjà de la marge sur ce schéma
particulièrement volumineux, l'escalade automatique ne couvrant que le résidu.

Tests (`anthropic.test.ts`, nouveau, 4 tests pour `escalateMaxTokens` — doublement simple, plafond
respecté même si le doublement le dépasserait, plafond par défaut, stabilité une fois au plafond) —
1207/1207 au total, tsc/eslint/build clean. Comme pour `generateJson()` dans son ensemble (qui
appelle l'API Claude réelle, sans mock dans ce projet), le comportement de troncature/escalade
lui-même reste invérifiable en conditions réelles depuis ce sandbox (pas d'`ANTHROPIC_API_KEY`) —
seule la fonction pure d'escalade est garantie par construction ; à confirmer par l'utilisateur à la
prochaine analyse d'une sortie riche en données.

## Bug réel corrigé : `rideAnalysis` auto-généré par le webhook n'avait AUCUNE donnée de zone — le modèle pouvait halluciner "zone 7 tout le temps" sans aucun chiffre réel + passage sur Sonnet 5 pour l'analyse du coach

Retour utilisateur : "sur mes dernières analyses il me dit encore que je suis tout le temps en
zone 7 alors que pas du tout, je ne comprend pas le pb" + "est il possible de passer sur sonnet 5
pour l'analyse du coach."

**Diagnostic** — audit complet de la chaîne de calcul des zones (`computePowerZoneDistribution`/
`computeHrZoneDistribution`/`computePowerZoneDistribution3`, `POWER_ZONES`/`bucketSeconds`,
`toZoneInput`, source du FTP via `useAthlete()`/`getAthlete()`) : tout correct, aucun bug de calcul
ni d'unité trouvé. **Le vrai trou était ailleurs** : `/api/intervals/webhook/route.ts` (l'analyse
automatique déclenchée par Intervals.icu dès qu'une sortie est analysée, chantier B2 — le chemin
qui tourne pour CHAQUE sortie, sans que l'athlète ait besoin d'ouvrir le Journal) n'envoyait JAMAIS
`powerZones`/`hrZones`/`threeZoneDistribution`/`split` à `rideAnalysis`, malgré le commentaire de
tête de cette route affirmant une parité complète avec le chemin client — un oubli de ce chantier,
jamais couvert par aucun test (pas de logique pure à isoler, juste une liste de champs manquants
dans un appel). Une sortie analysée UNIQUEMENT par le webhook (le cas le plus courant) n'avait donc
RIEN de réel à montrer sur la répartition par zone — mais la règle 7 du prompt ("VÉRIFICATION DE BON
SENS DES ZONES/RÉGLAGES — signale... des zones qui semblent fausses") invite explicitement le
modèle à commenter les zones, sans jamais lui interdire de le faire en l'absence de toute donnée
réelle : exactement le terrain d'une affirmation non groundée ("tout le temps en zone 7") plutôt
qu'une lecture correcte de données absentes.

**Correctif, deux volets** :
- **`route.ts`** — `powerZones`/`hrZones`/`threeZoneDistribution`/`split` calculés désormais via les
  MÊMES fonctions pures que le chemin client (`computePowerZoneDistribution`/
  `computeHrZoneDistribution`, `ride-analysis-types.ts` ; `computePowerZoneDistribution3`,
  `domain/cycling/metrics/zones.ts` ; `computeSplitAnalysis`) — même conversion secondes→minutes/
  %sortie qu'`use-ride-analysis.ts` (`toZoneInput`/`toThreeZoneInput`), réécrite localement plutôt
  qu'importée (ce fichier est un hook `"use client"`, jamais importé dans une route serveur — même
  discipline que le reste de cette route). `watts`/`heartrate`/`ftp` étaient déjà fetchés pour le
  reste du contexte (durabilité, découplage, W′ balance...) — zéro appel réseau supplémentaire.
- **`ride-analysis-flow.ts`** — nouvelle règle de prompt explicite, en plus du correctif de données
  ci-dessus (une règle de prompt seule n'est jamais une garantie, même discipline que partout
  ailleurs dans ce fichier) : interdiction de décrire une répartition par zone sans citer les
  minutes/pourcentages RÉELS des sections "RÉPARTITION PAR ZONES.../RÉPARTITION 3 ZONES..." — si
  cette section est absente du prompt, le dire explicitement ("répartition par zone non disponible
  pour cette sortie") plutôt que de l'inférer d'un autre signal (intervalles, W′ balance, intensité
  globale...).

**Passage sur `claude-sonnet-5` pour l'analyse post-séance** — `COACH_ANALYSIS_MODEL` (nouvelle
constante, `anthropic.ts`), un modèle plus capable que `claude-haiku-4-5` (le modèle par défaut de
l'app, toujours utilisé pour la génération quotidienne de plan/séance — coût/latence par appel plus
faibles, non concernés par cette demande). `generateJson()`/`invokeCoachJson()` acceptent désormais
un `model?` optionnel (défaut `CLAUDE_MODEL`, comportement inchangé pour les 6 autres flows coach) —
appliqué aux DEUX flows qui RELISENT une séance déjà réalisée en profondeur : `rideAnalysis` ET
`strengthSessionAnalysis` (même famille "analyse du coach", pas seulement le vélo) ; jamais
`dailyWorkoutRecommendation`/`trainingPlanGeneration`/`planWeekSessions`/`coachChat`/
`dailyStrengthRecommendation`/`recoveryInsight`, non demandés ici.

Aucune nouvelle logique pure (changement de câblage/texte de prompt/constante de modèle) —
1207/1207 tests inchangés, tsc/eslint/build clean. **Invérifiable en conditions réelles depuis ce
sandbox** (pas d'`ANTHROPIC_API_KEY`, accès réseau à intervals.icu bloqué) — les deux correctifs
sont garantis par construction (le webhook envoie désormais objectivement les mêmes champs que le
chemin client, vérifié par lecture de code côte à côte) mais le comportement réel du modèle
(respecte-t-il la nouvelle règle de citation stricte ? Sonnet 5 corrige-t-il vraiment ce biais ?)
reste à confirmer par l'utilisateur au prochain webhook `ACTIVITY_ANALYZED` reçu en prod.

## Passage à Sonnet 5 pour TOUS les flows

Retour utilisateur, juste après le correctif ci-dessus qui réservait Sonnet 5 à `rideAnalysis`/
`strengthSessionAnalysis` : "move all to sonnet." Renverse consciemment la portée volontairement
limitée actée dans la section précédente ("jamais `dailyWorkoutRecommendation`/
`trainingPlanGeneration`/`planWeekSessions`/`coachChat`/`dailyStrengthRecommendation`/
`recoveryInsight`, non demandés ici") — l'utilisateur demande maintenant explicitement l'inverse.

**`CLAUDE_MODEL` (`anthropic.ts`) passe directement de `claude-haiku-4-5` à `claude-sonnet-5`** —
plus simple et plus honnête que de garder deux constantes (`CLAUDE_MODEL`/`COACH_ANALYSIS_MODEL`)
pointant désormais vers la même valeur : `COACH_ANALYSIS_MODEL` est supprimée, avec ses deux seuls
appelants (`ride-analysis-flow.ts`/`strength-session-analysis-flow.ts`, qui passaient
`model: COACH_ANALYSIS_MODEL` explicitement) revenus au défaut implicite — comportement identique
pour ces deux flows (toujours Sonnet 5), mais TOUS les autres flows (`dailyWorkoutRecommendation`,
`trainingPlanGeneration`, `planWeekSessions`, `dailyStrengthRecommendation`, `coachChat`,
`recoveryInsight`, `sessionLocationAdjustment`, `rollingWindowAdjustment`,
`cyclingOutfitRecommendation`, `identifyPlant`) en héritent aussi, puisqu'ils ne spécifiaient jamais
de `model` eux-mêmes — un seul point de changement, tous les appelants en bénéficient (même
discipline "un seul helper, tous les appelants héritent du correctif" déjà actée ailleurs dans ce
fichier pour `bestAverageWatts`/`feelToScore`). `invokeCoachConversational()` (`coachChat`) reste
câblé sur `CLAUDE_MODEL` sans son propre paramètre `model` — il bascule donc lui aussi sur Sonnet 5
automatiquement, sans changement de code dans ce fichier.

**Le mécanisme de surcharge par flow (`GenerateJsonParams.model`/`InvokeCoachJsonParams.model`)
reste en place, simplement inutilisé pour l'instant** — aucun flow n'a plus besoin d'un modèle
différent du défaut maintenant que le défaut lui-même est Sonnet 5, mais retirer le mécanisme
reviendrait à reconstruire la même chose si un futur besoin de différenciation par flow (coût/
latence sur un flow à fort volume, par exemple) se présentait.

**Coût/latence — compromis assumé, pas mesuré dans ce sandbox** : Sonnet 5 est plus cher et plus
lent par appel que Haiku 4.5, y compris maintenant pour les flows à cadence plus élevée
(génération quotidienne de séance/plan, chat Stella) qui n'avaient pas motivé la demande initiale —
accepté explicitement par l'utilisateur en demandant "tout" plutôt qu'une extension ciblée.

Aucune nouvelle logique pure, aucun test touché (changement de constante + câblage uniquement) —
1207/1207 tests inchangés, tsc/eslint/build clean. **Invérifiable en conditions réelles depuis ce
sandbox** (pas d'`ANTHROPIC_API_KEY`) — à confirmer par l'utilisateur à son prochain usage réel de
n'importe quel flow coach.

## Revue externe (document de redesign complet) — Phase 0 : correctifs de cohérence sans changement d'architecture

Retour utilisateur : un nouveau document de revue externe complet (`LifeCycle_Pro_Review_and_
Redesign_Spec.md`, §7 "Prompt to paste into Claude Code") demandait explicitement un processus en
trois temps : (1) vérifier chaque constat contre le code réel, écrire `docs/review-verification.md`
(fait, chaque finding classé Confirmed/Partially confirmed/Not reproducible/Architecture conflict
avec citation fichier+ligne) ; (2) proposer un plan Phase 0 (correctifs de cohérence, aucun
changement d'architecture) + Phase 1 (moteur du plan : phase "camp", cohérence narrative/calendaire)
et attendre validation avant tout code ; (3) implémenter, jamais passer à une phase suivante sans
redemander. `AskUserQuestion` (3 questions) avant de coder : construire Phase 0 ET Phase 1 dans la
même PR (retenu) ; le correctif "semaine de camp" devrait "auto-régénérer via planWeekSessions."

**⚠️ Correction honnête sur la portée de la 3ᵉ réponse, découverte en construisant le correctif** —
`planWeekSessions` compose les SÉANCES d'une semaine (`sampleSessions`) à partir de son `phase`/
`focus`/`targetWeeklyMinutes` déjà fixés : il ne les RÉÉCRIT jamais lui-même, donc "régénérer via
planWeekSessions" la semaine où `enforceGoalWeekPhase` force la phase à "Pic" n'aurait rien changé
au VRAI bug observé par la revue ("Taper Calpe... 4.7h" — le `focus`/`targetWeeklyMinutes` d'ORIGINE,
écrits pour une phase différente, restaient affichés sous le badge "Pic" forcé). Implémenté à la
place le correctif qui ferme réellement cette contradiction (voir ci-dessous, point 3) — jamais un
appel IA supplémentaire qui n'aurait pas résolu le symptôme décrit, cohérent avec la discipline déjà
actée ailleurs dans ce fichier : "jamais fabriquer un correctif qui ne corrige pas réellement la
cause confirmée." Le plancher de volume spécifique à un VRAI camp multi-jours (par opposition à un
simple jour de course) reste Phase 1 (nouvelle valeur `'camp'` de `PlanPhase`) — pas construit ici,
sa propre PR future.

**1. Garde-fous de date/jour de semaine pour le texte NARRATIF du plan** (`session-generation-
guardrails.ts`) — `SESSION_TARGET_VOCABULARY_GUIDANCE`/`NO_WEEKDAY_IN_SESSION_TEXT_GUIDANCE` étaient
déjà interpolées dans 3 flows (`plan-week-sessions-flow.ts`, `daily-workout-recommendation-flow.ts`,
`rolling-window-adjustment-flow.ts`) — jamais dans `training-plan-generation-flow.ts`/
`training-plan-recalibration-flow.ts`, les deux SEULS flows qui produisent le texte `notes`/`focus`/
`warnings`/`summary` d'une SEMAINE entière, exactement où la revue a observé des dates/jours
inventés ("se termine dimanche 2026-12-19"). `NO_WEEKDAY_IN_SESSION_TEXT_GUIDANCE` ne couvrait que le
texte d'UNE séance (titre/rationale) — nouvelle règle sœur, **`NO_DATES_IN_PLAN_NARRATIVE_GUIDANCE`**,
scopée au texte narratif de SEMAINE : interdit un jour de semaine ET une date calendaire précise ou
approximative ("le 14 mars", "mi-saison") dans `notes`/`focus`/`warnings`/`summary`, en faveur d'une
position RELATIVE ("dernière semaine avant l'objectif principal") — le modèle ne reçoit les bornes
de date de chaque semaine qu'en repère indicatif, jamais une garantie que sa numérotation
correspondra exactement à ce qui sera réellement affiché (recalibration possible après coup).
Interpolée dans les deux flows manquants.

**2. Filet de sécurité déterministe EN PLUS** (`stripDateTokensFromPlanText()`, `training-plan-
types.ts`, pur/testé) — même discipline que `stripWeekdayMentions()`/`flagFtpTestWeek()` : une règle
de prompt seule n'est jamais une garantie. Contrairement à `stripWeekdayMentions` (un titre court,
segments bien délimités par des tirets), ce texte est une phrase complète — retire donc uniquement
les jetons SANS AMBIGUÏTÉ, en place, sans casser la grammaire autour : une date ISO explicite
(`yyyy-MM-dd`, que le modèle n'a structurellement aucune raison de produire) et un jour de semaine
isolé. Ne tente JAMAIS de deviner une date en toutes lettres ("14 mars") — même pari fragile déjà
écarté pour `isReimportedStrengthActivityType` (§1.7 d'une revue externe précédente). Appliqué à
`focus`/`notes`/`summary`/`warnings` dans `use-training-plan.ts`'s `generate()` ET
`use-recalibrate-plan.ts`'s `runRecalibration()` — jamais aux avertissements 100% déterministes
(`checkGoalTapering`), qui citent déjà des faits réels.

**3. `enforceGoalWeekPhase` réécrit aussi le `focus` contradictoire** (`training-plan-types.ts`) —
voir la correction de portée ci-dessus. Quand la phase d'une semaine est forcée à `'peak'` (jour de
l'objectif tombant dans une semaine encore "base"/"build"), son `focus` — écrit par l'IA pour la
phase D'ORIGINE — est désormais réécrit déterministiquement ("Semaine de {eventName} — phase 'Pic',
priorité à l'objectif.") en plus de la note déjà ajoutée, pour que le texte affiché ne contredise
plus jamais le badge de phase réellement stocké. `targetWeeklyMinutes` n'est volontairement PAS
retouché ici — un plancher honnête pour un vrai camp a besoin de connaître sa durée
(`goalDayOccurrences`), reste Phase 1.

**4. `plan.eventDate` figé vs objectif le plus proche EN DIRECT** (`computePlanProgress()`,
`training-plan-types.ts`) — root cause du "J-7 (badge de semaine) vs 13 jours (en-tête)" : `plan.
eventDate` est un instantané capturé une seule fois à la génération/recalibration (jamais mis à jour
si un objectif est ajouté/modifié ensuite via Stella ou l'éditeur), alors que `describeGoalProximity`/
`nearestGoalProximityForWeek` lisent déjà `memory.goals` EN DIRECT pour le badge par semaine — deux
sources qui peuvent légitimement diverger. Nouveau 5ᵉ paramètre optionnel
`liveNearestGoalAnchorDate` (rétrocompatible, `undefined`/`null` → comportement identique à avant) :
`training-plan-tab.tsx`/`plan-tab.tsx` passent désormais `goalAnchorDate(upcomingGoals(goals,
today)[0])` — gratuit, `goals` est déjà exposé par `useTrainingPlan()` (`memory.goals`), aucune
nouvelle lecture Firestore.

**5. `/settings` : la distinction "Analyser" (manuel, Journal) vs analyse automatique (webhook)
enfin nommée** (`intervals-oauth-card.tsx`) — une ligne honnête sous la description existante :
l'analyse automatique est volontairement plus légère (pas de flux seconde par seconde — zones,
durabilité, découplage), "Analyser"/"Régénérer" dans le Journal reste le chemin complet. Ne se lisait
plus comme deux analyses contradictoires mais comme deux profondeurs assumées.

**6. Débordement des boutons Alternative/Muscu** (`daily-workout-tab.tsx`, carte "séance du jour"
vélo, colonne fixe 200px) — deux boutons texte+icône côte à côte y débordaient déjà ("Alternative"
seul dépasse la moitié disponible). Icône seule + `aria-label`/`title` — même correctif déjà
appliqué une fois pour Valider/Fait du suivi en direct muscu (voir "Suivi en direct v3" plus haut),
jamais un élargissement de colonne qui aurait déséquilibré le ratio graphique/stats du hero-grid.

**7. "Journal (Coach)" → "Journal (Activités)"** (`strava-card.tsx`) — nom d'onglet périmé depuis la
restructuration complète de la nav (voir "Refonte complète (lifecycle-ui-reference.html)" plus haut
— Coach a disparu, Activités l'a remplacé).

**8. Carte "Notifications push" qualifiée plutôt que présentée comme opérationnelle**
(`push-notifications-card.tsx`) — "Notifications non configurées côté serveur pour l'instant" vivait
jusqu'ici comme une simple ligne italique SOUS une description qui présentait déjà la fonctionnalité
comme pleinement fonctionnelle. Même discipline que `MetricCard`/`isAvailable` : l'état
"indisponible" devient le contenu PRINCIPAL de la carte (pas un accessoire après coup) quand
`!isConfigured`, et le bouton "Activer" ne s'affiche plus du tout tant que ce n'est pas réellement
opérationnel sur cet environnement.

**Explicitement pas dans cette PR, documenté plutôt que glissé sans le dire** — un `daysUntil()`
partagé (déjà de facto le cas : les deux call sites passent maintenant par la même
`computePlanProgress`/`goalAnchorDate`, voir point 4 — aucun 3ᵉ calcul divergent à corriger) ; la
localisation "domicile" vide sans bandeau explicatif (`weather-preferences-card.tsx`) ; le fetch
`GEAR_HISTORY_OLDEST`/le waterfall `IntervalsProvider` (confirmés réels mais déjà une fois par
session, pas par navigation — voir `docs/review-verification.md` §1.5, performance pure, hors scope
"correctness hotfix") — chacun noté dans `docs/review-verification.md` pour une future pièce, jamais
promu dans cette liste de 8 pour rester dans le scope validé.

Tests (`training-plan-types.test.ts`, 12 nouveaux : `stripDateTokensFromPlanText` ×7,
`enforceGoalWeekPhase` focus ×2 (+ 2 tests existants étendus), `computePlanProgress`
`liveNearestGoalAnchorDate` ×3) — 1218/1218 au total, tsc/eslint/build clean. Comme pour les
correctifs de prompt précédents de ce fichier, les points 1 et (en partie) 2 restent invérifiables
en conditions réelles sans `ANTHROPIC_API_KEY` — le filet de sécurité déterministe (point 2) et les
points 3/4 sont garantis par construction (logique pure testée), le reste à confirmer par
l'utilisateur à la prochaine génération/recalibration réelle d'un plan proche d'un objectif daté.

**Phase 1 (moteur du plan : phase "camp" dédiée) reste une PR séparée**, pas glissée ici malgré la
réponse initiale "les deux dans la même PR" — la correction de portée du point 3 ci-dessus (pas
d'appel `planWeekSessions`, un correctif plus ciblé) a réduit le scope Phase 0 réellement nécessaire
à une taille raisonnable et autonome ; ajouter une 6ᵉ valeur de `PlanPhase` (`'camp'`) toucherait en
plus `PHASE_LABELS`/`PHASE_BADGE_CLASS`/`PlanPhaseBar`/les enums de prompt des deux flows et mérite
sa propre revue, sans bloquer la livraison des 8 correctifs ci-dessus.

## Bug réel corrigé : `icu_intensity` double-scalé — n'importe quelle sortie classée Z7 ("Three Sisters")

Retour utilisateur, verbatim : "Find where time-in-zone / zone distribution is built for the plan
and coach prompts. Log the raw Intervals icu_zone_times (or equivalent) for the 6 Dec Three Sisters
ride next to the labels the app assigns. Expected: most time in Z2-Z3, nothing meaningful in Z7.
Fix the mapping. Add a test with a known activity. Then add a sanity check before calling the AI...
give the AI an explicit zone list... require labels from that list only."

**Étape 1, honnêtement limitée par ce sandbox** — aucun champ `icu_zone_times`/`zone_times`
n'existe nulle part dans ce projet (confirmé par grep sur tout `src/`) : l'app ne lit jamais un champ
de temps-en-zone pré-agrégé côté Intervals.icu, elle DÉRIVE elle-même cette distribution (flux watts
seconde par seconde + FTP, ou `icu_intensity` quand le flux n'est pas disponible). Impossible
d'extraire les vrais chiffres de la sortie "Three Sisters" (6 déc.) depuis ce sandbox — aucun accès
réseau à Intervals.icu, aucune clé API personnelle disponible ici (même limite documentée partout
ailleurs dans ce fichier). **Le diagnostic a donc été mené par lecture de code, puis confirmé par
triangulation `WebSearch`** (même technique déjà établie plusieurs fois dans ce projet pour
`feelToScore`/R15/`TEN_HAAF_COEFFICIENTS` — contourner un accès réseau direct bloqué en interrogeant
un index déjà collecté) plutôt que deviné.

**Root cause, confirmée** — `completedRideZone()` (`plan-calendar-types.ts`) calculait
`zoneForPct(activity.icu_intensity * 100)`, sur l'hypothèse (jamais vérifiée) que `icu_intensity`
serait une fraction 0-1 (0.85 = IF 0.85) qu'il faudrait convertir en %. Deux exemples réels
indépendants, indexés du forum Intervals.icu, démentent cette hypothèse : une réponse d'API montrant
`"icu_intensity": 86.04798`, une fixture de test tierce avec `icu_intensity: 65.5914` — tous deux des
nombres à deux chiffres, incompatibles avec une fraction qui plafonnerait vers 1.1-1.5. `icu_intensity`
est donc déjà un %FTP sur une échelle ~0-150, PAS une fraction. Avec l'ancien `* 100`, N'IMPORTE
QUELLE sortie réelle (ex. une sortie d'endurance à IF 0.65, donc `icu_intensity` ≈ 65) se retrouvait
multipliée vers 6500%, et `zoneForPct()` (Z7 a une borne haute `null`, "tout ce qui dépasse") classait
alors SYSTÉMATIQUEMENT la sortie en Z7 — jamais une question de vraie intensité. Exactement le
symptôme rapporté : "Expected: most time in Z2-Z3... obtenu Z7." Un test existant
(`plan-calendar-types.test.ts`, `icu_intensity: 0.85` → "Tempo") "passait" précisément À CAUSE de ce
bug (0.85 × 100 = 85, dans la fourchette Tempo) — masquant le défaut au lieu de le révéler, un piège
de fixture déjà documenté ailleurs dans ce fichier pour d'autres bugs de cette famille.

**Portée du bug, bien plus large que le seul calendrier** — `completedRideZone()` est le point de
classification partagé par TROIS consommateurs, donc TOUS affectés :
1. **La couleur du calendrier du plan** (`sessionZone`, `PlanWeekCalendar`/`PlanNextSessionsList`).
2. **Les "séances récentes" résumées pour le coach** (`summarizeRecentSessions`, daily-workout-
   types.ts) — le bloc "SÉANCES RÉCENTES" du prompt `dailyWorkoutRecommendation` citait donc une
   fausse zone Z7 pour chaque sortie récente ayant son FTP réglé.
3. **L'historique d'entraînement 90j injecté dans la génération du plan**
   (`buildTrainingHistorySummary`/`formatTrainingHistoryForPrompt`, training-history-types.ts) —
   `zoneTimePct` aurait affiché "Z7 100%" et `highIntensityCount` aurait compté CHAQUE sortie comme
   "zone Seuil (Z4) ou au-dessus", quel que soit l'athlète ou la vraie intensité réelle de ses
   sorties. C'est très probablement le chemin qui a produit le symptôme observé par l'utilisateur.

**Deux bugs de la même famille, trouvés en auditant tous les consommateurs d'`icu_intensity`** —
`INTENSITY_LOW_IF_MAX`/`INTENSITY_MODERATE_IF_MAX` (`pro-ride-analysis.ts`, 0.8/1.0) et
`EFTP_QUALIFYING_RIDE_IF_MIN` (0.85) comparaient eux aussi directement une fraction à `icu_intensity`
(déjà en %) : `classifyIntensityDistribution` (distribution d'intensité 7j/28j, "polarisée/
pyramidale/seuil-lourde/équilibrée") classait donc TOUJOURS n'importe quelle sortie réelle en
"haute" (puisque 10-150 > 1.0 systématiquement) ; `EFTP_QUALIFYING_RIDE_IF_MIN` (le filtre "sortie
assez exigeante pour être un vrai test" du correctif eFTP précédent, voir CLAUDE.md) laissait
TOUJOURS passer n'importe quelle sortie (même une récup facile à IF 20%) — ce garde-fou était en
réalité muet depuis sa construction, jamais vérifié en conditions réelles. Rescalés en %
(80/100/85). Deux sites d'affichage touchés par le même malentendu : `ride-analysis-flow.ts`
("Intensité (IF) : ${a.intensity.toFixed(2)}") et `ride-debrief-types.ts` (le debrief Stella post-
sortie) affichaient/envoyaient au modèle un "IF" brut (ex. "86.05") au lieu de "0.86" — corrigés en
divisant par 100 au point de formatage. `ride-analysis-dialog.tsx`'s KPI "IF" (affiché à l'athlète)
avait le même défaut, même correctif. `fueling-types.ts`'s `estimateMET()` et `use-governor.ts`'s
`LOW_INTENSITY_THRESHOLD = 75` étaient, eux, déjà corrects (déjà sur l'échelle %) — vérifiés plutôt
que supposés avant de toucher quoi que ce soit.

**Fix** — `completedRideZone()` n'applique plus `* 100` ; les trois constantes IF de
`pro-ride-analysis.ts` passent de 0.8/1.0/0.85 à 80/100/85 (le message qui cite
`EFTP_QUALIFYING_RIDE_IF_MIN` divise par 100 pour garder un affichage "IF 0.85" conventionnel) ; les
deux sites de formatage "IF" (`ride-analysis-flow.ts`/`ride-debrief-types.ts`) et le KPI du dialogue
divisent désormais par 100. Tous les fixtures de test qui simulaient `icu_intensity` comme une
fraction (`plan-calendar-types.test.ts`, `daily-workout-types.test.ts`,
`training-history-types.test.ts`, `pro-ride-analysis.test.ts`, `ride-analysis-fixtures.test.ts`,
`ride-debrief-types.test.ts`) rescalés en % — notamment le test qui "passait" en masquant le bug.

**Test avec une sortie connue (sub-request 4)** — `plan-calendar-types.test.ts` gagne un test de
régression explicite nommé pour le bug ("Three Sisters") : une sortie d'endurance réaliste
(`icu_intensity: 65`, IF 0.65) doit rester classée Z2 "Endurance", une sortie tempo (`icu_intensity:
82`) Z3 "Tempo", et même un IF de jour de course (105) ne dépasse jamais Z5 — jamais Z6/Z7 pour une
intensité plausible. Les vrais chiffres de la sortie "Three Sisters" elle-même n'ont pas pu être
obtenus depuis ce sandbox (voir Étape 1) — ce test modélise exactement la classe de données réelles
qui déclenchait le bug, à confirmer par l'utilisateur contre la vraie sortie une fois déployé.

**Garde-fou déterministe AVANT tout appel IA (sub-request 5)** — `detectCorruptedZoneDistribution()`
(nouveau, `ride-analysis-types.ts`, pur/testé) : si plus de 50% du temps en zone (seconds-based,
`computePowerZoneDistribution`) tombe en Z6+Z7 combinées ALORS QUE le RPE déclaré est < 6, l'input
est signalé "corrompu" — une telle combinaison n'est pas physiologiquement plausible (un athlète qui
passerait réellement la majorité d'une sortie en sprint/effort quasi-maximal ne la déclarerait jamais
RPE<6, cohérent avec la discipline RPE déjà établie dans ce fichier : bas = facile, jamais un
ressenti négatif). Même discipline "une règle de prompt seule n'est jamais une garantie" déjà actée
des dizaines de fois dans ce fichier (`applyPreRaceIntensityGuard`/`flagFtpTestWeek`/
`stripWeekdayMentions`...) — ce garde-fou tourne sur la distribution SECONDE-PAR-SECONDE
(`computePowerZoneDistribution`, jamais affectée par le bug `icu_intensity` ci-dessus puisqu'elle
dérive directement du flux watts réel + FTP), un filet de sécurité orthogonal qui couvrirait aussi
une FUTURE corruption de données (FTP mal réglée, flux dans la mauvaise unité...), pas seulement CE
bug précis déjà corrigé par ailleurs. `null`/jamais signalé si la distribution ou le RPE manquent —
jamais une supposition sans les deux signaux réellement en main. Câblé AVANT l'appel
`rideAnalysis()` aux DEUX points qui déclenchent une analyse : `use-ride-analysis.ts` (chemin
client manuel, toast destructif + analyse annulée) et `/api/intervals/webhook/route.ts` (chemin
automatique, `console.error` + événement ignoré plutôt qu'une analyse persistée sur des données déjà
incohérentes).

**Vocabulaire de zone fermé pour l'IA (sub-request 6)** — nouvelle règle dans le system prompt de
`rideAnalysis` (`ride-analysis-flow.ts`) : quand le modèle nomme une zone de puissance, il doit
utiliser EXCLUSIVEMENT les 7 libellés canoniques (Z1 Récupération, Z2 Endurance, Z3 Tempo, Z4 Seuil,
Z5 VO2max, Z6 Anaérobie, Z7 Neuromusculaire — les mêmes que `POWER_ZONES`/`ride-analysis-types.ts`,
jamais une deuxième liste inventée), jamais un autre nom/une autre numérotation, et jamais déduire
lui-même un numéro de zone depuis un %FTP — toujours reprendre le numéro/libellé déjà donné dans
"RÉPARTITION PAR ZONES..."/les intervalles du prompt. Scope volontairement limité à `rideAnalysis` :
c'est le seul flow dont la sortie contient du texte libre où le modèle pourrait nommer une zone
("narrative"/"coachDetail") — `trainingPlanGeneration`/`planWeekSessions` ne reçoivent/ne produisent
jamais de libellé de zone en texte libre (`formatTrainingHistoryForPrompt` cite déjà "Z2 65%"
mécaniquement, jamais une classification laissée au modèle).

Tests (`plan-calendar-types.test.ts`, 1 nouveau regroupant 3 assertions ; `ride-analysis-types.test.ts`,
6 nouveaux pour `detectCorruptedZoneDistribution`) — 1225/1225 au total, tsc/eslint/build clean.
**Invérifiable contre la vraie sortie "Three Sisters"** depuis ce sandbox (pas d'accès réseau à
Intervals.icu, aucune clé API dans cet environnement) — le root cause et le fix sont garantis par
construction (logique pure testée + confirmation externe du format réel du champ `icu_intensity` via
`WebSearch`), mais à confirmer par l'utilisateur sur cette sortie précise une fois déployé : la
classification devrait désormais retomber en Z2-Z3 pour une sortie d'endurance, plus jamais Z7 sans
un vrai effort extrême derrière.

## Réglages : zones de puissance affichées sous le profil, pour comparer à Intervals.icu

Retour utilisateur, suite directe du correctif `icu_intensity` ci-dessus : "add under the user
profile the power zones so this is done to ensure we are talking of same zone as per what is in
intervals." L'app classe déjà chaque sortie/séance dans le modèle 7 zones Coggan (`POWER_ZONES`/
`POWER_ZONES_7`, voir "Indicateurs Cyclisme" plus haut), mais l'athlète n'avait nulle part où voir
ces bornes en watts pour les comparer visuellement à ce qu'Intervals.icu affiche sur sa propre page
de zones.

**`powerZoneWattRanges(ftp)`** (`src/domain/cycling/metrics/zones.ts`, pur/testé) — convertit les
bornes %FTP déjà existantes de `POWER_ZONES_7` en watts réels pour une FTP donnée (`Math.round`,
jamais un watt fractionnaire affiché) ; `[]` sans FTP connue/positive, jamais une plage calculée
depuis un FTP de 0 ou négatif. Même table que `completedRideZone()`/`computePowerZoneDistribution7()`
— aucune deuxième échelle inventée pour cet affichage.

**⚠️ Décision consciente : ne PAS appeler `IntervalsService.getPowerZones()`** (`/power-zones`,
déjà présent dans `intervals-api.ts` mais jamais câblé nulle part — code mort, jamais exercé ni
confirmé contre une vraie réponse depuis ce sandbox network-blocked, contrairement à la discipline
"jamais deviné" déjà établie pour chaque autre champ Intervals.icu documenté dans ce fichier). Les
bornes sont calculées ici depuis la FTP réelle de l'athlète (`athlete.ftp`, déjà lue/fiable partout
ailleurs dans l'app) avec le même modèle %FTP Coggan que le reste de l'app, plutôt que de dépendre
d'un endpoint jamais vérifié qui pourrait échouer silencieusement en prod. Intervals.icu utilise ce
même modèle standard par défaut — la seule divergence possible est un athlète ayant personnalisé ses
zones manuellement là-bas, explicitement signalée dans la carte plutôt que cachée.

**`PowerZonesCard`** (`src/components/settings/power-zones-card.tsx`) — nouvelle carte `.lc-card`,
placée juste sous `ProfileCard` sur `/settings` ("sous le profil utilisateur", comme demandé). Trois
états honnêtes : Intervals.icu non connecté → renvoie vers la carte de connexion ci-dessus ; connecté
mais sans FTP réglée → message explicite plutôt qu'un tableau vide ; sinon, les 7 zones (pastille
colorée `bg-z1`..`bg-z7` — les mêmes tokens CSS que le reste du design system, voir "Pièce 8" plus
haut — libellé, %FTP, plage en watts `font-data`) + un rappel textuel de la FTP utilisée et un lien
vers `/methodology` et vers `intervals.icu/settings` pour la comparaison directe. Classes `bg-zN`
posées en toutes lettres via une map (`ZONE_BG_CLASS`), jamais interpolées (`bg-z${n}`) — le scanner
Tailwind ne détecte qu'un nom de classe écrit littéralement dans le source.

Tests (`zones.test.ts`, 3 nouveaux pour `powerZoneWattRanges` — conversion %FTP→watts dont la zone 7
sans plafond, arrondi au watt près, liste vide sans FTP connue/positive) — 1228/1228 au total,
tsc/eslint/build clean. **Non vérifié à l'écran** (même limite `favicon.ico` documentée partout
ailleurs dans ce fichier) — à confirmer par l'utilisateur au premier rendu réel, en particulier la
comparaison effective avec sa propre page de zones Intervals.icu.

## Connexion WHOOP — lecture directe HRV/FC repos/sommeil (Phase 1 : OAuth + polling)

Retour utilisateur, en réponse à une proposition de "brief matinal" (`AskUserQuestion`) : "Je pense
que d'abord nous devons mettre en place l'api whoop ou autre pour récupérer les health data
automatiquement aujourd'hui c'est derrière le refresh d'intervals ce qui est inefficace." Diagnostic
confirmé en relisant `use-intervals.tsx` : `fetchReads()` (qui inclut le fetch wellness
Intervals.icu) ne tourne qu'UNE FOIS par session (`hasAutoSyncedRef`) ou au clic manuel
"Synchroniser" — et même alors, ne reflète que ce qu'Intervals.icu a lui-même déjà relayé de WHOOP,
sur SON propre calendrier de sync, hors du contrôle de cette app. Double latence : WHOOP→
Intervals.icu (1), Intervals.icu→cette app (2). Portée de ce chantier, tranchée par
`AskUserQuestion` avant tout code : **Phase 1 — OAuth + lecture directe seulement**, jamais de
webhook temps réel ici (Phase 2, chantier séparé, même discipline "crawl-walk-run" déjà suivie pour
les notifications push B1/B2/B3, voir plus haut) — confirmé par l'utilisateur lui-même ("Est-il bien
de commencer par la première et ensuite travailler ultérieurement sur le deuxième chantier ?").

**⚠️ Accès réseau direct à `developer.whoop.com`/`api.prod.whoop.com` bloqué depuis ce sandbox**
(confirmé via `curl` — `connect_rejected, HTTP 403`, même limite déjà documentée partout ailleurs
dans ce fichier pour intervals.icu/join.cc/frive.io). Chaque endpoint/champ ci-dessous est donc
**triangulé via `WebSearch`** (plusieurs sources indépendantes qui se recoupent — tutoriels
officiels WHOOP, changelog officiel, schémas tiers, serveurs MCP tiers) plutôt que lu depuis la doc
officielle ou deviné — même discipline que Ten-Haaf/R15/`feelToScore`/`icu_intensity` ailleurs dans
ce fichier. **À reconfirmer contre le vrai OpenAPI spec WHOOP une fois l'app développeur approuvée et
un vrai jeton en main** — rien de tout ceci n'a pu être exercé en conditions réelles depuis ce
sandbox.

**Prérequis externe incontournable** (comme pour Strava/Intervals-OAuth) : l'athlète doit créer une
application développeur sur son propre compte WHOOP (developer.whoop.com — nécessite un abonnement
WHOOP actif), renseigner l'URL de callback réelle (`.../api/whoop/callback`), puis fournir
`client_id`/`client_secret` via `WHOOP_CLIENT_ID`/`WHOOP_CLIENT_SECRET` (`apphosting.yaml`, secrets
Secret Manager à créer — actuellement commentés, même piège déjà documenté pour
`INTERVALS_OAUTH_*`/`RESEND_API_KEY` : le déploiement échoue tant que les secrets Secret Manager
n'existent pas).

**`src/lib/whoop-api.ts`** — OAuth "Authorization Code" mirroir exact de Strava/Intervals-OAuth
(`exchangeWhoopCode`/`refreshWhoopToken`, endpoint `https://api.prod.whoop.com/oauth/oauth2/token`
pour les deux, form-encoded) + `revokeWhoopAccess` (`DELETE .../developer/v2/user/access`, opération
nommée `revokeUserOauthAccess` dans le changelog officiel). **Contrairement à Intervals-OAuth** (qui
n'a jamais eu de refresh_token documenté et ne sert qu'à un mapping d'identité) — WHOOP EST utilisé
pour de vrais appels de lecture au quotidien, donc un vrai mécanisme de rafraîchissement est
nécessaire : scope `offline` demandé à l'autorisation (sans lui, pas de refresh_token — confirmé via
plusieurs tutoriels officiels WHOOP) et redemandé à chaque rafraîchissement pour obtenir un nouveau
refresh_token en retour.

- **`fetchLatestWhoopRecovery()`** (`GET /v2/recovery?limit=5`, scope `read:recovery`) /
  **`fetchLatestWhoopSleep()`** (`GET /v2/activity/sleep?limit=5`, scope `read:sleep`) — lisent le
  premier enregistrement `score_state === 'SCORED'` de la première page (les collections paginées de
  WHOOP sont déjà triées du plus récent au plus ancien) ; `PENDING_SCORE`/`UNSCORABLE` jamais traités
  comme une vraie valeur.
- **`parseWhoopRecovery()`** — extrait UNIQUEMENT `score.hrv_rmssd_milli`/`score.resting_heart_rate`
  (arrondis). **`score.recovery_score` (le score composite propriétaire de WHOOP) n'est JAMAIS
  extrait** — décision de principe, pas un oubli : `readiness-composition-explicit-weighting`
  (`evidence/rules.ts`), déjà invoquée pour la suppression de `resolveReadiness()` (voir
  "Indicateurs Cyclisme — audit propriétaire" plus haut), interdit à un score de capteur en boîte
  noire de remplacer `computeReadiness()`. `{}` (jamais une valeur inventée) si l'enregistrement est
  encore en calibration (`user_calibrating`) ou absent.
- **`parseWhoopSleep()`** — `score.sleep_performance_percentage` (déjà un vrai 0-100, pas de bande
  1-4 à convertir contrairement à Intervals.icu) ; la durée de sommeil (`sleepSecs`) n'est dérivée que
  si `stage_summary.total_in_bed_time_milli` ET `total_awake_time_milli` sont TOUS LES DEUX présents
  (temps réellement endormi, pas le temps au lit) — la structure exacte de `stage_summary` n'ayant pas
  pu être recoupée avec certitude depuis ce sandbox (voir le commentaire du fichier), ce calcul reste
  volontairement minimal plutôt que de lire des champs non confirmés.

**`src/app/api/whoop/{authorize,callback,refresh,wellness,deauthorize}/route.ts`** — mirroir exact
du quintet Strava (`resolvePublicOrigin()` pour le `redirect_uri`, jetons rapatriés côté client via
un FRAGMENT d'URL après le callback, jamais la query string — même raisonnement déjà détaillé pour
Strava/Intervals-OAuth). `/api/whoop/wellness` (nouveau, sans équivalent Strava/Intervals-OAuth) est
le proxy de lecture : les deux appels (récupération + sommeil) sont indépendants via
`Promise.allSettled` — un échec de l'un n'empêche jamais l'autre (une sortie récente peut avoir une
récupération déjà scorée mais un sommeil pas encore traité), seule la double erreur remonte comme un
vrai 502.

**`use-whoop.ts`** — `useWhoop()` (mirroir exact de `use-strava.ts` : doc `settings/whoop`,
`getValidAccessToken()` avec marge de 120s, `disconnect()` best-effort) + **`useWhoopWellness()`**
(nouveau, sans équivalent Strava) — lecture une fois par session (`hasFetchedRef`, même discipline
que `hasAutoSyncedRef` dans `use-intervals.tsx` : la raison d'être de ce chantier est de sortir d'une
triple latence, pas d'ajouter un polling permanent de plus). `null` tant que non connecté — tout
consommateur dégrade alors exactement comme avant ce chantier.

**Priorité à trois niveaux, jamais deux sources qui pourraient diverger silencieusement** —
`mergeDailyWellness()`/`buildMergedDailySeries()` (`lifestyle-types.ts`) gagnent un 3ᵉ paramètre
optionnel `whoop?` : **manuel > WHOOP direct > Intervals.icu auto-sync**. WHOOP gagne sur
Intervals.icu dès qu'une valeur réelle existe (plus fraîche, sans attendre le relais) mais ne gagne
jamais sur une correction manuelle — même hiérarchie déjà en place pour Intervals.icu, un niveau de
plus. Paramètre optionnel, donc rétrocompatible : `use-governor.ts` (deuxième appelant de
`buildMergedDailySeries`) continue de fonctionner à l'identique, pas encore étendu à WHOOP dans cette
pièce (voir "Portée" plus bas). **`use-lifestyle-data.ts`** cable `useWhoopWellness()` scopé au SEUL
jour le plus récent de la fenêtre (`newestDayId`, "aujourd'hui" par défaut) — l'API WHOOP n'offre de
toute façon qu'un "dernier enregistrement scoré", pas un enregistrement par date arbitraire
demandée, donc un ré-historique complet n'aurait pas de sens ; `whoop.isLoading` est délibérément
EXCLU de l'`isLoading` global du hook — bloquer l'affichage sur le fetch WHOOP réintroduirait
exactement la latence que ce chantier corrige.

**`WhoopCard`** (`src/components/settings/whoop-card.tsx`, Réglages, juste après `IntervalsOAuthCard`)
— même patron visuel/mécanique que `StravaCard`/`IntervalsOAuthCard`, avec un rappel explicite dans
sa propre copie : "le readiness de cette app reste toujours calculé par sa propre formule
transparente" — jamais le score Recovery de WHOOP.

**Portée volontairement limitée à cette pièce, consciemment différée** :
- **`use-governor.ts`** (le gouverneur de charge interne, qui lit aussi HRV/FC repos via
  `buildMergedDailySeries`) n'est PAS encore branché sur le 3ᵉ paramètre `whoop` — élargir la portée
  à un deuxième appelant dans la même pièce aurait doublé le risque sans preuve réelle que ça
  fonctionne (invérifiable dans ce sandbox, voir plus bas) ; à étendre dans une pièce de suivi une
  fois ce premier branchement confirmé en conditions réelles.
- **Phase 2 (webhook temps réel)** — `recovery.updated`/`sleep.updated` (triangulés via WebSearch :
  seuls événements "updated", pas de "create" ; pour un événement recovery, l'id du payload est celui
  du SLEEP associé, pas de la récupération elle-même — piège de migration déjà signalé par une source
  tierce) — mirroir du webhook Intervals.icu (chantier B2), Admin SDK, secret de webhook. Chantier
  séparé, pas construit ici.
- **Multi-sport/cycle menstruel/VO2max/brief matinal** — autres points du backlog C, explicitement
  reportés après cette pièce, pas construits ici.

Tests (`whoop-api.test.ts`, nouveau, 8 tests pour `parseWhoopRecovery`/`parseWhoopSleep` — dont un
qui vérifie explicitement que `recovery_score` n'est JAMAIS extrait ; `lifestyle-types.test.ts`, 7
nouveaux pour la priorité à 3 niveaux de `mergeDailyWellness`/`buildMergedDailySeries`) — 1243/1243
au total, tsc/eslint/build clean. **Invérifiable en conditions réelles depuis ce sandbox** (pas de
compte développeur WHOOP approuvé, accès réseau direct bloqué) — tous les endpoints/noms de champs
sont triangulés (voir l'avertissement en tête de section), à confirmer par l'utilisateur au premier
essai réel après création de l'application développeur WHOOP et configuration des secrets.

## Stella plan — créer un plan de saison / régénérer la semaine en cours depuis la conversation

Retour utilisateur, chantier backlog déjà cadré (`AskUserQuestion`, groupe C) : "Next Stella plan" —
l'item "Stella crée un plan / régénère une semaine", explicitement mis en attente le temps de traiter
d'abord la connexion WHOOP (voir chantier précédent). Lève la limite documentée deux fois dans ce
fichier ("Stella ajuste le plan" puis répétée dans son propre prompt système) : Stella pouvait déjà
ajuster une préférence (disponibilité/musculation) et recalibrer un plan EXISTANT, mais ne pouvait
"toujours PAS créer un nouveau plan ni composer/régénérer elle-même le contenu d'une semaine."

**Audit avant code** — `use-training-plan.ts`'s `generate()` (création d'un plan) et
`use-generate-week-sessions.ts`'s `generateWeekSessions()` (contenu d'une semaine, déjà extrait et
partagé par l'onglet Plan ET "Aujourd'hui") sont les deux SEULS chemins réels derrière les boutons
"Générer le plan"/"Régénérer" — exactement comme `recalibrate_plan` réutilise déjà `use-recalibrate-
plan.ts`'s `recalibrateNow()` (voir CLAUDE.md, "Stella ajuste le plan") plutôt que de dupliquer la
logique. `generateWeekSessions` était déjà extrait et directement réutilisable ; `generate()`
(création de plan), lui, vivait encore inline dans `use-training-plan.ts` — la même extraction que
`useRecalibratePlan`/`useGenerateWeekSessions` avant lui, pour la même raison.

**`use-create-training-plan.ts`** (nouveau, extrait tel quel depuis `use-training-plan.ts`'s
`generate()` — même paramétrage "données déjà chargées par l'appelant" que les deux extractions
précédentes, aucune lecture Firestore/Intervals.icu supplémentaire pour `use-coach-chat.ts`, son
second appelant) — `use-training-plan.ts` l'appelle désormais lui-même au lieu de définir `generate`
inline, comportement identique pour son appelant existant (`plan-tab.tsx`). **Pourquoi une extraction
plutôt que `use-coach-chat.ts` appelant directement `useTrainingPlan()`** : ce dernier porte aussi
trois `useEffect` à effet de bord (auto-reprogrammation des séances manquées, reséquencement
mécanique de la fenêtre glissante, ajustement IA quotidien de la fenêtre glissante) — en instancier
une DEUXIÈME fois depuis le panneau Stella (monté sur CHAQUE page authentifiée, voir "Coach : un seul
onglet") aurait risqué une course entre deux instances pour le même ajustement IA quotidien
(`lastRollingAdjustmentDate`), ou simplement deux écritures Firestore redondantes pour les deux
effets mécaniques — jamais acceptable pour un panneau qui peut être monté en plus de l'onglet Plan
lui-même. L'extraction minimale (générer un plan, sans aucun de ces trois effets) évite ce risque
par construction.

**Deux nouveaux outils** (`coach-chat-flow.ts`), en plus des 7 déjà en place :
- **`create_training_plan`** — `goalIds: string[]` (objectifs DATÉS visés, ids d'OBJECTIFS
  DISPONIBLES) ; les objectifs de QUALITÉ restent toujours inclus automatiquement côté exécution
  (jamais une case à cocher, même règle que `plan-tab.tsx`'s `NewPlanForm` — "ils s'appliquent par
  construction"), le modèle n'a donc jamais besoin de les citer. Nécessite une disponibilité
  hebdomadaire DÉJÀ configurée (`settings/trainingPreferences`, nouveau champ `weeklyAvailability
  Minutes` sur `CoachChatInput`, rendu en contexte "DISPONIBILITÉ HEBDOMADAIRE CONFIGURÉE : N min/
  semaine" ou un repli explicite si jamais réglée) — sinon l'outil échoue avec un message qui
  instruit Stella de demander les 7 jours puis d'appeler `set_weekly_availability` avant de
  réessayer, jamais une génération à volume zéro. Reprend aussi la préférence musculation déjà en
  place (`includeStrengthTraining`/`strengthWeeklyMinutes`, le même doc que
  `set_strength_training_preference`) — jamais un troisième réglage demandé en double dans le tool.
  Archive l'ancien plan actif s'il y en a un (comportement inchangé de `generate()`) — le prompt
  système demande explicitement à Stella de le dire à l'athlète AVANT d'appeler l'outil, pour ne
  jamais surprendre une archivation silencieuse.
- **`regenerate_current_week`** — aucun paramètre, cible toujours la semaine EN COURS
  (`currentPlanWeek`, déjà calculée dans `use-coach-chat.ts` pour le contexte `planWeek` envoyé au
  modèle — réutilisée telle quelle, jamais un deuxième calcul) via `generateWeekSessions()` déjà
  partagé. Ne change jamais la phase/le focus de la semaine (ça reste `recalibrate_plan`/un nouveau
  plan) — seulement ses séances types, exactement le bouton "Régénérer" de l'onglet Plan. Scope
  volontairement limité à la semaine courante (jamais une semaine arbitraire du plan) — même
  discipline "narrow par défaut" que `recalibrate_plan` (une seule semaine terminée à la fois) et
  `set_weekly_availability` (jamais de régénération immédiate sans passer par ce même mécanisme).

**Prompt système** — la section "Limites importantes" ne dit plus que Stella "ne génère PAS... de
plan d'entraînement complet" (devenu faux) : reformulée pour distinguer clairement le script d'UNE
séance isolée (toujours hors de portée, reste l'onglet Aujourd'hui) du PLAN entier/la SEMAINE
complète (désormais de vrais outils). Nouvelles règles dans "Actions que tu peux réellement
effectuer" pour les deux outils, avec le même ton "rapporte honnêtement le résultat" déjà en place
pour `recalibrate_plan`.

**`use-coach-chat.ts`** — `ToolContext` étendu (`goals`, `todayId`, `weeklyAvailabilityMinutes`,
`strengthPreference`, `createPlan`, `currentWeek`, `regenerateWeek`) ; `executeToolCall` filtre les
ids reçus via `upcomingGoals()` (même garde que `plan-tab.tsx` : seuls les objectifs datés À VENIR
sont sélectionnables, jamais un objectif déjà passé) avant d'ajouter les objectifs de qualité
(`isQualityGoal`) et d'appeler `createPlan`/`regenerateWeek` — jamais une deuxième logique de
sélection divergente de celle du formulaire "Nouveau plan". `recentHistoryActivities` (90j, même
fenêtre que `use-training-plan.ts` pour l'historique d'entraînement injecté dans le prompt de
génération) et `trainingPrefs` (`useTrainingPreferences()`) sont les deux seules lectures
réellement nouvelles pour ce hook — bornées au moment où le panneau Stella est monté (son `Sheet`,
voir "Coach : un seul onglet"), pas un coût permanent sur chaque page.

Aucun nouveau test (extraction de hook + nouveaux tool cases, même discipline que l'extraction
`use-recalibrate-plan.ts`/`use-generate-week-sessions.ts` avant elle — pas de nouvelle logique pure
à isoler) — 1228/1228 tests inchangés, tsc/eslint/build clean. Comme pour `recalibrate_plan` avant
lui, invérifiable en conditions réelles depuis ce sandbox (pas d'`ANTHROPIC_API_KEY`) — à confirmer
par l'utilisateur à la prochaine conversation Stella qui demande explicitement la création d'un plan
ou la régénération de la semaine en cours.

## Stella — revue des activités récentes à la demande (complète le debrief post-sortie)

Retour utilisateur, après la livraison du chantier "Stella plan" ci-dessus : "Will Stella be able to
feedback on the last activities and gives coach advise based on health point and user activities."
Diagnostic avant code : le debrief automatique post-sortie (voir "Debrief Stella post-sortie" plus
haut) couvre déjà le réactif, UNE sortie à la fois juste après elle ; le contexte coach de Stella
(`buildCoachContext`) porte déjà CTL/ATL/TSB/gouverneur/budget kJ. Mais pour une question de revue
générale ("comment j'ai été ces derniers jours ?", "est-ce que je m'entraîne trop ?"), Stella n'avait
en main que des signaux AGRÉGÉS — jamais la liste des vraies sorties récentes (titres/zones/RPE/
ressentis) à citer. Ni l'un ni l'autre des deux mécanismes existants ne comblait ce trou.

**`buildRecentActivitiesDigest()`/`formatRecentActivitiesDigest()`** (`coach-chat-types.ts`, purs/
testés) — jamais un nouvel appel IA/fetch : construits depuis `recentHistoryActivities` (déjà fetché
par `use-coach-chat.ts` pour `create_training_plan`, fenêtre 90j), réduits côté client à une fenêtre
de ~14 jours (`RECENT_ACTIVITIES_DEFAULT_WINDOW_DAYS`) et 10 entrées max
(`RECENT_ACTIVITIES_MAX_ENTRIES`), la plus récente en premier. Mêmes helpers déjà sourcés/testés
ailleurs dans l'app, jamais une deuxième classification : `completedRideZone()` (zone Coggan, comme
le calendrier du plan/`summarizeRecentSessions`), `bestRpe()`/`activity.feel` +
`intervalsFeelToFeelingLevel()` (même sens d'échelle que le reste de l'app depuis le correctif
`feelToScore`). `isReimportedStrengthActivityType()` exclut les entrées WeightTraining réimportées
(même garde que `use-governor.ts`) — ce digest est un regard cycliste, la musculation vit dans son
propre flux (`strengthSessionLogs`).

**`recentActivitiesDigest`** (nouveau champ optionnel sur `CoachChatInput`, `coach-chat-flow.ts`) —
texte déjà entièrement composé par l'appelant (même convention que `rideDebrief.summaryForPrompt`),
injecté sous un bloc "ACTIVITÉS RÉCENTES" dans le contexte. Nouvelle règle de prompt dédiée,
distincte du debrief post-sortie (celui-ci porte sur UNE sortie précise, déclenché automatiquement ;
celle-ci porte sur PLUSIEURS sorties, à la demande de l'athlète, à tout moment) : pour un bilan
général, croiser ces vraies sorties avec la récupération/le gouverneur déjà dans le contexte plutôt
que de rester abstraite, citer les vraies dates/zones/RPE, et ne JAMAIS inventer une zone/un RPE/un
ressenti absent de la liste.

**`use-coach-chat.ts`** — `recentActivitiesDigest` calculé en `useMemo` depuis
`recentHistoryActivities.data`/`athlete.data?.ftp`/`todayId` (tous déjà en main), passé dans
`baseInput` à côté des autres blocs de contexte — zéro lecture Firestore/Intervals.icu
supplémentaire.

Tests (`coach-chat-types.test.ts`, 11 nouveaux : fenêtre 14j, exclusion WeightTraining, tri +
plafond `maxEntries`, classification de zone depuis `icu_intensity` jamais traitée comme une
fraction 0-1, zone `null` sans donnée exploitable, RPE/Feel lus et convertis, repli sur le type
d'activité si le nom est vide, les deux cas de `formatRecentActivitiesDigest`) — 1237/1237 au
total, tsc/eslint/build clean. Comme pour `recalibrate_plan`/`create_training_plan` avant lui,
invérifiable en conditions réelles depuis ce sandbox (pas d'`ANTHROPIC_API_KEY`) — à confirmer par
l'utilisateur à la prochaine conversation Stella qui demande un bilan sur plusieurs sorties
récentes.

## Générations IA en arrière-plan — suivi persisté + notifications push manquantes

Retour utilisateur : "ce qui est pénible sur l'application, c'est que les mises à jour, le
rafraîchissement de l'IA, etc. prend du temps à générer. Est-il possible que ça se fasse en
arrière-plan ?" Deux `AskUserQuestion` avant tout code : (1) quels boutons couvrir — l'utilisateur a
choisi **les quatre** (génération de plan + régénération de semaine, recalibration, Proposition du
jour/ajuster/alternative/muscu, analyse manuelle d'une sortie) plutôt qu'un sous-ensemble ; (2)
comment l'indicateur "en cours" doit survivre à une navigation puis un retour — **persisté dans
Firestore** (survit aussi à un rechargement de page), pas seulement un état partagé en mémoire.

**Diagnostic, avant de construire quoi que ce soit** — ces boutons ne bloquaient déjà QUE leur
propre composant (un simple `disabled`/spinner local, jamais toute la page), et comme l'app est une
SPA Next.js, l'appel continue déjà de tourner en coulisses si l'athlète change d'onglet pendant la
génération (le `Toaster` est monté une seule fois à la racine, donc le toast de fin arrive même
après une navigation). Le vrai trou : l'indicateur "en cours" est un `useState` LOCAL au composant
qui déclenche la génération — il disparaît au démontage (changement d'écran) et REPART À ZÉRO si
l'athlète revient avant la fin, laissant le bouton "disponible" alors qu'une génération tourne déjà
(risque réel de double-déclenchement, et aucune façon de savoir après un rechargement si une
génération a réellement échoué ou si elle tourne encore). **Portée explicitement exclue, assumée
dès le cadrage** : survivre à la fermeture COMPLÈTE de l'onglet/l'app exigerait un vrai job
server-side (Admin SDK, comme le webhook Intervals.icu) pour CHAQUE bouton déclenché par
l'utilisateur — un changement d'architecture bien plus large que ce que cette demande visait,
non construit ici.

**`background-job-types.ts`** (pur, testé) — `BackgroundJob` (`type`/`label`/`status: 'running'|
'error'`/`startedAt` ISO/`resultHref?`/`error?`) + `isBackgroundJobStale()` : un job encore
`'running'` après `BACKGROUND_JOB_STALE_AFTER_MS` (5 min, large marge au-delà de la plus lente des 5
générations couvertes) est probablement un onglet fermé avant que son `finally` n'ait pu écrire la
fin — jamais affiché comme "en cours" indéfiniment, jamais supprimé automatiquement non plus (pour
ne pas faire disparaître silencieusement la preuve qu'une génération a été coupée).

**Un seul document par génération en cours** (`users/{uid}/backgroundJobs/{jobId}`,
`background-jobs.ts` pour l'écriture — `createBackgroundJob`/`completeBackgroundJob`/
`failBackgroundJob`, best-effort par construction : si le suivi lui-même échoue, la VRAIE
génération continue sans jamais être bloquée par ça) — **auto-nettoyant par construction** :
succès → le job est SUPPRIMÉ (le vrai résultat vit déjà dans son propre document — plan/proposition/
analyse — et un toast/une notification push le confirme déjà, rien de plus à dire côté job) ; échec
→ reste visible (`status: 'error'`) jusqu'à ce que l'athlète le ferme, pour ne jamais laisser un
échec silencieux si l'athlète avait déjà quitté l'écran au moment où il survient.

**`use-background-jobs.ts`** (lecture, `useCollection`) — un seul hook partagé, lu par le widget
d'affichage ET par chaque bouton concerné (pour dériver son `disabled` depuis `isTypeRunning(type)`
plutôt que l'ancien `useState` local seul — les deux coexistent, `isTypeRunning` couvre le cas
"revenu sur l'écran avant la fin" que le state local seul laissait filer).

**`BackgroundJobsIndicator`** — widget mounté UNE SEULE FOIS dans `AppNavigation` (`sidebar.tsx`,
comme le bouton flottant Stella juste à côté) pour rester visible depuis n'importe quel écran
authentifié : invisible tant qu'il n'y a rien à dire (aucun job), sinon un petit badge
(`top-3 right-3`) — spinner si tout va bien, triangle d'alerte si au moins un job en échec/périmé —
qui ouvre une `Popover` listant chaque job (libellé, "en cours depuis...", ou le détail de l'échec),
avec un bouton de fermeture pour les entrées en échec/périmées uniquement (jamais pour un job
réellement en cours — rien ne peut l'annuler côté UI).

**6 types de job, un par génération réellement distincte** (`plan-create`/`week-sessions`/
`recalibration`/`daily-workout`/`daily-workout-strength`/`ride-analysis`) — `daily-workout`
(ajuster/changer de séance/alternative) et `daily-workout-strength` (proposer une séance de
musculation) restent deux types SÉPARÉS bien qu'ils vivent dans le même hook
(`use-daily-workout.ts`) : les confondre aurait désactivé le bouton muscu pendant qu'une proposition
vélo tourne (et inversement), deux actions pourtant indépendantes.

**Recalibration — scope volontairement limité au déclenchement EXPLICITE** (`recalibrateNow()`,
bouton "Recalibrer maintenant"/outil Stella `recalibrate_plan`) : `runRecalibration()` (déjà
partagée avec l'effet automatique silencieux à l'ouverture de l'onglet, voir "Plan d'entraînement —
figé par jour" plus haut) gagne un paramètre `trackAsJob = false` — l'automatique continue de ne
JAMAIS créer de job ni de notification (silencieux par design, ce n'est pas une action que
l'athlète a demandée), seul l'appel explicite passe `true`.

**Notifications push ajoutées aux 4 flows qui n'en avaient encore AUCUNE** (`notify-generation-
ready.ts`, nouveau helper partagé — même chemin `/api/notifications/send` que `notifyAnalysisReady`,
extrait et réutilisé par les deux pour ne plus dupliquer la même fonction une quatrième/cinquième
fois) : régénération de semaine, recalibration explicite, Proposition du jour (vélo ET muscu), et
analyse manuelle d'une sortie — celle-ci portait le PLUS GROS schéma de sortie IA de l'app et n'avait
jusqu'ici jamais notifié personne, contrairement à l'analyse automatique du webhook. La génération de
plan avait déjà `notifyPlanReady` (email, Resend) — gagne en plus un push, pour la même raison que
les autres (l'email seul ne s'affiche pas sur l'écran de verrouillage aussi vite qu'un push).

**Reassurance au lancement** — un toast immédiat ("Vous pouvez naviguer ailleurs — on vous
préviendra...") sur les deux générations les plus lentes (création de plan, régénération de
semaine — jusqu'à 3 appels IA en cascade à cause du retry S05), en plus de la ligne de réassurance
déjà présente dans la `Popover` de l'indicateur dès qu'au moins un job tourne.

**`TOP_LEVEL_COLLECTIONS`/`firestore.rules`** — `backgroundJobs` ajoutée aux deux (même discipline
que l'audit sécurité documenté plus haut dans ce fichier : toute nouvelle collection utilisateur,
même éphémère, doit être couverte par l'export personnel/la suppression de compte dès sa création,
plutôt que découverte manquante des mois plus tard).

Tests (`background-job-types.test.ts`, nouveau, 6 tests pour `isBackgroundJobStale` ;
`data-export-types.test.ts` mis à jour pour `backgroundJobs`) — 1258/1258 au total, tsc/eslint/build
clean. **Non vérifié à l'écran** (même limite `favicon.ico` documentée partout ailleurs dans ce
fichier pour le rendu) — le badge/la `Popover` de `BackgroundJobsIndicator` sont invérifiables
visuellement dans ce sandbox ; les notifications push elles-mêmes restent invérifiables en
conditions réelles (même limite déjà documentée pour les notifications push existantes) — à
confirmer par l'utilisateur à la prochaine génération réelle d'un plan, d'une semaine, ou d'une
analyse de sortie.

## Bug réel corrigé : "Recalibrer" affichait toujours "Plan recalibré", même en échec

Retour utilisateur, juste après le chantier ci-dessus : "Ça ne se met pas à jour ou prend beaucoup
de temps" — pointant, via deux `AskUserQuestion` de clarification, la Recalibration du plan
(bouton "Recalibrer maintenant", `plan-tab.tsx`).

**Root cause, confirmée par lecture de code** — `recalibrateNow()` (`use-recalibrate-plan.ts`)
appelait `runRecalibration(activePlan, dueThroughWeek, true)` SANS jamais lire son résultat :
l'ancienne signature ne renvoyait rien (`Promise<void>`), donc le toast "Plan recalibré" s'affichait
de façon INCONDITIONNELLE dès qu'une semaine était due à recalibrer — que l'appel IA
(`trainingPlanRecalibration`) ait réellement réussi, échoué (`!result.ok`), ou que l'écriture
Firestore finale ait été refusée. L'athlète voyait "Plan recalibré" alors que rien n'avait changé à
l'écran, sans jamais savoir qu'il fallait réessayer — exactement "ça ne se met pas à jour". Le volet
"prend beaucoup de temps" n'est pas un bug en soi (voir "Passage à Sonnet 5 pour TOUS les flows"
plus haut — un modèle plus capable mais plus lent par appel, y compris pour ce flow) mais aggrave le
symptôme : un appel plus long qui finit par échouer silencieusement laisse l'athlète attendre pour
rien, avec un faux message de succès à la fin.

**Correctif** — `runRecalibration()` renvoie désormais un booléen honnête (`Promise<boolean>`) :
`false` sur chacun des trois points d'échec déjà gérés en interne (garde d'entrée/semaine
introuvable, `!result.ok`, échec de `updateDoc`), `true` seulement une fois l'écriture Firestore
réellement passée. `recalibrateNow()` lit ce résultat pour choisir le bon toast — "La recalibration
a échoué... réessayez dans un instant" (`variant: 'destructive'`, même convention que les autres
toasts d'échec de génération de ce fichier) plutôt que "Plan recalibré" à tort. L'effet automatique
silencieux (à l'ouverture de l'onglet) continue d'ignorer la valeur de retour — comportement
inchangé, il n'a jamais affiché de toast de toute façon. L'appelant Stella (`recalibrate_plan`, voir
"Stella ajuste le plan" plus haut) lisait déjà honnêtement `{recalibrated, throughWeekNumber?}` —
seul le bouton UI avait ce défaut, jamais corrigé jusqu'ici car sa propre documentation disait
explicitement "le bouton 'Recalibrer maintenant' l'ignore (le toast suffit)" — une affirmation
correcte pour le cas "rien à recalibrer" (déjà géré), jamais vérifiée pour le cas "a réellement
échoué".

Aucune nouvelle logique pure (changement de signature + branchement d'un toast existant) — 1258/1258
tests inchangés, tsc/eslint/build clean. **Invérifiable en conditions réelles depuis ce sandbox**
(pas d'`ANTHROPIC_API_KEY`) — à confirmer par l'utilisateur au prochain clic sur "Recalibrer
maintenant", particulièrement si l'appel met du temps (Sonnet 5) : soit un vrai succès, soit un échec
désormais honnêtement signalé plutôt qu'un faux "Plan recalibré".

## Modèle de Données Firestore

Toutes les données utilisateur sont sous `users/{uid}/` :

| Collection | Document | Description |
|-----------|----------|-------------|
| `users/{uid}/recipes` | `{recipeId}` | Recettes : title, ingredients[], instructions, calories, protein, carbs |
| `users/{uid}/tasks` | `{taskId}` | Tâches : name, room, priority, recurrenceDays, nextDueDate (Timestamp), isActive |
| `users/{uid}/settings/intervals` | (singleton) | intervalsAthleteId, intervalsApiKey |
| `users/{uid}/settings/powerCurve` | (singleton) | shortRecord/mediumRecord/longRecord `{seconds, watts}` — records perso pour l'indice d'endurance de Riegel. Auto-rempli depuis la vraie courbe de puissance Intervals.icu quand connecté (`usePowerCurve` fusionne manuel + auto, manuel prioritaire par champ — même logique que `mergeDailyWellness`) ; ce doc ne stocke que les valeurs manuellement corrigées, pas les valeurs auto-calculées |
| `users/{uid}/settings/biometrics` | (singleton) | `heightCm`/`age`/`sex` — saisie manuelle uniquement (Intervals.icu ne fournit que le poids), pour le calcul du métabolisme de base (Mifflin-St Jeor, `computeBMR()` dans `fueling-types.ts`) sur la tuile Fueling vs Workload |
| `users/{uid}/coachInjuries` | `{injuryId}` | Blessures : bodyRegion, severity (1-5), status, startDate, description, physioInstructions |
| `users/{uid}/coachGoals` | `{goalId}` | Objectifs coach IA : eventName, eventDate, targetOutcome, priority |
| `users/{uid}/coachMemory` | `lifestyle` / `facts` (singletons) | Style de vie (texte libre) et faits retenus (`items: string[]`) |
| `users/{uid}/sessionFeedback` | `{activityId}` ou `daily-{yyyy-MM-dd}` | RPE (1-10), feeling, motivation par séance — alimente le gouverneur de charge interne |
| `users/{uid}/workoutProposals` | `{yyyy-MM-dd}` | Proposition du jour IA : availableMinutes, proposal (sortie `dailyWorkoutRecommendation`), ride (`{location, departureDateTime}` optionnel — pour le conseil vent, voir plus bas), sentToIntervals — un doc par jour, écrasé à la régénération |
| `users/{uid}/trainingPlans` | `{planId}` | Plan structuré moyen/long terme IA : name, status (`active`/`archived` — un seul actif à la fois), eventName/eventDate, weeklyAvailableMinutes, weeks[] (phase/focus/targetWeeklyMinutes/notes par semaine, sortie `trainingPlanGeneration`, + `sampleSessions?` : séances type générées à la demande par `planWeekSessions` quand l'utilisateur déplie la semaine) — collection préexistante dans le schéma d'origine (jamais utilisée avant), réutilisée telle quelle |
| `users/{uid}/coachChatMessages` | `{messageId}` | Log plat du chat "Stella" : role (`user`/`assistant`), content, createdAt — append-only, aucune règle `update` (un message n'est jamais modifié, seulement créé ou supprimé en vidant l'historique) |
| `users/{uid}/rideAnalyses` | `{activityId}` | Analyse IA complète d'une sortie (sortie `rideAnalysis`), keyée par l'id d'activité Intervals.icu — un doc par sortie, écrasé à la régénération ("Régénérer" dans le dialogue) |
| `users/{uid}/coachLibrary` | `{entryId}` | Bibliothèque du coach : title, authors, sourceType (`etude`/`article`/`livre`/`note-coach`), url, tags[], summary, fullText (optionnel, collé ou extrait d'un PDF) — voir section "Bibliothèque du coach" plus bas |
| `users/{uid}/backgroundJobs` | `{jobId}` | Suivi des générations IA en arrière-plan (type/label/status/startedAt/error) — voir "Générations IA en arrière-plan" plus haut ; auto-nettoyant (supprimé en cas de succès), visible jusqu'à fermeture manuelle en cas d'échec |

### Hooks Firebase

```ts
// Lecture temps-réel d'une collection
const { data, loading } = useCollection(`users/${uid}/recipes`)

// Lecture temps-réel avec query
const q = query(collection(db, path), where(...))
const { data, loading } = useCollection(q)

// Lecture d'un document
const { data, loading } = useDoc(`users/${uid}/settings/intervals`)

// Contexte Auth
const { user } = useUser()
const auth = useAuth()
const db = useFirestore()
```

### Gestion des erreurs Firestore

Pour les mutations, utiliser le pattern :

```ts
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'

setDoc(ref, data).catch(async () => {
  const permissionError = new FirestorePermissionError({
    path: ref.path,
    operation: 'create', // 'create' | 'update' | 'delete'
    requestResourceData: data,
  })
  errorEmitter.emit('permission-error', permissionError)
})
```

### Dialogues CRUD ("add X" / "edit X")

Pattern partagé pour tout dialogue d'ajout/édition (voir AUDIT.md/PLAN.md section 2.2 — 19 dialogues
répétaient ce squelette avant cette extraction) :

```tsx
import { CrudDialogShell } from '@/components/ui/crud-dialog-shell'
import { useCrudSubmit } from '@/hooks/use-crud-submit'

const [open, setOpen] = useState(false)
const { isSaving, submit } = useCrudSubmit()

const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  const fd = new FormData(e.currentTarget)
  // ... validation manuelle + construction de `data` ...
  const ref = doc(collection(db, path))
  const ok = await submit(() => setDoc(ref, data), { path: ref.path, operation: 'create', requestResourceData: data })
  if (ok) { setOpen(false); toast({ title: '...' }) }
}

return (
  <CrudDialogShell title="..." trigger={<Button>...</Button>} open={open} onOpenChange={setOpen} isSaving={isSaving} onSubmit={handleSubmit}>
    {/* champs du formulaire */}
  </CrudDialogShell>
)
```

`useCrudSubmit` absorbe le `setIsSaving(true)/try/catch { errorEmitter... }/finally` identique
partout — il ne fait AUCUNE hypothèse sur ce que fait `action()` (un seul `setDoc`, plusieurs
écritures sur des collections différentes, calcul d'un agrégat...). `CrudDialogShell` absorbe le
chrome `Dialog/Header/Footer` + boutons Annuler/Enregistrer, avec `trigger` optionnel (omis si un
parent contrôle `open` lui-même, ex. un dialogue d'édition ouvert depuis un item de liste) et
`disableSubmit` pour désactiver la soumission sans toucher au bouton Annuler (ex. données externes
requises absentes). Les champs du formulaire et l'écriture Firestore elle-même restent propres à
chaque dialogue — c'est justement ce qui varie trop pour être généralisé sans forcer une forme qui
ne colle pas partout.

## Livre de recettes (Nutrition)

Refonte complète — retour utilisateur, capture d'écran mobile : le titre d'une recette en overlay
sur la photo chevauchait les boutons Modifier/Fermer, symptôme d'un dialogue monolithique
(~280 lignes ad-hoc dans `nutrition/page.tsx`) qui n'avait jamais été pensé mobile-first. Éclaté en
`src/components/nutrition/` : `recipe-types.ts` (pur, testé — `Recipe`, `parseIngredientsText`/
`ingredientsToText`, `parseInstructionSteps`), `recipe-form-fields.tsx` (champs de formulaire
partagés), `recipe-card.tsx` (tuile grille), `recipe-add-dialog.tsx` (CrudDialogShell/useCrudSubmit,
enfin aligné sur le patron CRUD standard — ne l'était pas avant), `recipe-detail-dialog.tsx` (détail +
édition en place).

**Plus de photo stock aléatoire** (`picsum.photos/seed/{id}`, jamais une vraie photo du plat) —
`recipe-card.tsx`/`recipe-detail-dialog.tsx` affichent un badge icône (`CookingPot`) + les macros à la
place. Auto-critique assumée : une photo décorative qui ne représente jamais le vrai plat n'aide pas
un sportif qui compare des recettes par macros, et occupait ~256px de hauteur précieuse sur mobile
avant même d'atteindre le contenu utile.

**En-tête plein-écran mobile, dialogue centré desktop** (`recipe-detail-dialog.tsx`, une seule classe
responsive `CONTENT_CLASS` plutôt que deux composants) — fini les boutons Fermer/Modifier en
`position: absolute` superposés à un titre qui peut faire 4 lignes (l'origine exacte du bug rapporté :
overlay + titre long = chevauchement garanti quelle que soit la longueur). Le nouveau bandeau
Fermer/Titre/Modifier vit en flux normal (`flex items-center gap-2`), le titre tronque avec une
ellipse (`flex-1 min-w-0 truncate`) — impossible à faire chevaucher un bouton, quelle que soit la
longueur du titre.

**⚠️ Piège CSS Grid rencontré en construisant ce header** — attrapé seulement via screenshot Playwright
avant livraison (le titre semblait tronqué correctement à l'œil sur desktop, mais débordait
silencieusement du viewport sur mobile) : `DialogContent` (`ui/dialog.tsx`) est `display: grid` par
défaut. Sans un `min-w-0` explicite sur l'enfant direct (le `<div className="flex flex-col h-full">`
qui contient tout le contenu du dialogue), une grid track dimensionne sa colonne implicite sur la
largeur *max-content* de son contenu — ici le titre non tronqué — et déborde visuellement du
conteneur (390px) au lieu de forcer `truncate` à s'appliquer. Exactement la même famille de piège que
le classique `min-width: auto` des enfants flex (déjà documenté ailleurs dans ce fichier pour d'autres
composants), un niveau au-dessus : la troncature `min-w-0`/`truncate` posée sur le titre lui-même ne
suffit pas si un ANCÊTRE grid/flex intermédiaire n'a pas aussi son propre `min-w-0`. À surveiller pour
tout futur header composé à l'intérieur d'un `DialogContent`.

**Ingrédients en checklist, Préparation en étapes numérotées** — plutôt qu'une liste à puces et un
bloc de texte brut (`whitespace-pre-wrap`) : `parseInstructionSteps()` découpe le texte libre en
étapes (une par ligne si déjà saisi ainsi — le cas courant — sinon numérotation inline `"1. ... 2.
..."` détectée par regex, sinon le texte entier devient une seule étape). Les coches de la checklist
sont un état local UI seulement (pas persisté) — un outil de "mise en place" pendant la cuisson, pas
une donnée à sauvegarder. Choix pensé pour l'usage réel : mains occupées/sales en cuisine, scanner des
étapes numérotées et cocher des ingrédients est plus rapide que relire un paragraphe.

**Bug latent corrigé au passage** : les deux chemins de création de recette (`recipe-add-dialog.tsx`
et l'upsert de `import-meal-plan-dialog.tsx`) n'écrivaient jamais de champ `userId` sur le document —
or `firestore.rules` (`match /recipes/{recipeId}`) exige `hasValidOwnerField(userId)` (donc un champ
`userId` égal à l'utilisateur courant) pour autoriser un `create`. Une nouvelle recette échouait donc
silencieusement (toast d'erreur de permission) sur un compte n'ayant jamais eu ce champ. Les recettes
existantes (créées avant ce correctif, sans `userId`) restent lisibles/modifiables/supprimables sans
migration — les règles de `update`/`delete` ne comparent le champ que s'il existe déjà des deux côtés.

`DialogContent` (`ui/dialog.tsx`) accepte désormais un prop optionnel `hideDefaultClose` (défaut
`false`, donc rétrocompatible avec tous les autres dialogues de l'app) — pour un dialogue qui construit
son propre bandeau d'en-tête avec son propre bouton de fermeture (comme celui-ci), au lieu du X en
`position: absolute` du composant partagé, qui dupliquerait ou entrerait en collision avec lui.

**Ajouter une recette du livre au journal du jour, en un tap** (`recipe-quick-log.tsx`) — retour
utilisateur : "Sur la page aujourd'hui je devrais pouvoir Sélectionner une recette du livre de recette
pour qu'elle soit ajoutée à la consommation du jour. Ce n'est pas le cas aujourd'hui." Cette capacité
existait déjà (le Select "Depuis une recette" dans `LogMealDialog`/"Ajouter un repas"), mais enterrée
dans un formulaire générique où l'utilisateur ne l'a pas retrouvée — pas un bug, un problème de
découvrabilité. `RecipeQuickLog` ajoute une bande de recettes en scroll horizontal directement sur
l'onglet Aujourd'hui (entre les tuiles macros et Journal du Jour, masquée si le livre est vide) :
tap une recette → `setDoc` immédiat dans `mealLogs` avec ses macros, aucun dialogue. Le type de repas
est déduit de l'heure courante (`inferMealType()` dans `nutrition-types.ts`, pur/testé — matin→petit-
déj, midi→déjeuner, après-midi→collation, soir/nuit→dîner) plutôt que demandé à chaque tap ; une
inférence incorrecte se corrige comme n'importe quelle entrée du Journal du Jour (supprimer + re-
ajouter via le sélecteur de `LogMealDialog`, qui reste le chemin pour choisir consciemment le type de
repas ou faire une saisie libre).

## Fueling vs Workload — page détail + correctif puissance moyenne

**`FuelingWidget` renvoie vers `/nutrition/fueling`** (`src/app/nutrition/fueling/page.tsx`) — retour
utilisateur : "Vérifie les données de cette tuile, et donne accès à plus de détails en cliquant
dessus." Même convention que `KJBudgetWidget`/`GovernorWidget` (`<Link>` enveloppant toute la carte,
chevron inclus, page détail qui réaffiche le widget live — sans son propre lien pour ne pas boucler
sur soi-même — suivi d'une explication du calcul fidèle à `fueling-types.ts`).

**⚠️ Vrai bug trouvé en vérifiant les données** (pas juste un problème d'affichage) : `bestAverageWatts()`
(`src/lib/intervals-api.ts`), utilisée pour tout calcul "travail mécanique réel" (kJ ≈ kcal) —
`fueling-types.ts` (`sessionEnergyBurnedKcal`, "Brûlé" sur cette tuile) ET `load-types.ts`
(`sessionKJ`, le Budget kJ de la semaine sur Cyclisme) — préférait `icu_weighted_avg_watts` (la
puissance *normalisée*, calculée par Intervals.icu en pondérant plus lourdement les efforts intenses)
à `icu_average_watts` (la vraie moyenne arithmétique). Or la puissance normalisée est par construction
toujours ≥ la puissance moyenne sur une sortie à intensité variable (fractionné, bosses, group ride) —
donc "Brûlé" ET le Budget kJ réalisé étaient tous les deux systématiquement gonflés sur ce type de
sortie, alors que ces deux widgets existent précisément pour représenter "un travail mécanique réel,
pas un TSS pondéré arbitrairement" (voir Budget kJ plus haut) — le bug allait directement à l'encontre
de leur raison d'être. Confirmé par un second symptôme indépendant dans `use-ride-analysis.ts` : le
Variability Index (`normalizedWatts / avgWatts`) y était calculé en divisant la puissance normalisée
par... la puissance normalisée (puisque `bestAverageWatts` renvoyait déjà la normalisée), donc écrasé
vers ~1.0 quel que soit le vrai pacing de la sortie. Corrigé en inversant l'ordre de préférence
(`icu_average_watts` → `average_watts` → `icu_weighted_avg_watts` → `weighted_average_watts`, la
normalisée ne servant plus que de dernier recours quand aucune vraie moyenne n'est disponible) — un
seul correctif, partagé par les trois consommateurs (`fueling-types.ts`, `load-types.ts`,
`use-ride-analysis.ts`) puisqu'ils passent tous par ce même helper.

**Métabolisme de base (BMR) séparé du "brûlé sport"** — retour utilisateur, sur cette même tuile :
"Il faudrait d'une façon différenciée ajouter le métabolisme de base et séparer les calories brûlées
au sport." Avant ce correctif, "Brûlé" ne comptait QUE l'énergie des activités du jour — jamais le
métabolisme de base — donc l'Écart affiché n'était pas un vrai bilan énergétique quotidien (voir la
note "⚠️" déjà présente dans la page détail à l'époque). `computeBMR()` (`fueling-types.ts`, pur/testé)
calcule l'estimation via la formule de Mifflin-St Jeor (référence actuelle, plus fiable que
Harris-Benedict) à partir du poids (Intervals.icu) + taille/âge/sexe — trois champs qu'Intervals.icu
ne fournit pas, saisis manuellement via `BiometricsCard`/`use-biometrics.ts`
(`users/{uid}/settings/biometrics`, même patron que `settings/powerCurve` mais sans volet auto : rien
à fusionner puisqu'aucune source externe ne les fournit). `FuelingWidget`/la page détail affichent
désormais 4 chiffres distincts — **Sport** (activités du jour), **Métabolisme** ("à configurer" tant
que taille/âge/sexe manquent, jamais une estimation par défaut inventée), **Mangé**, **Écart** — et
l'Écart se base sur Mangé − (Sport + Métabolisme) une fois le métabolisme configuré, dégradé sur
Mangé − Sport seul sinon (comportement identique à avant ce correctif, donc non-cassant pour qui n'a
pas encore renseigné son profil biométrique). Le métabolisme est une estimation pour la journée
entière (24h de repos), jamais proratisée à l'heure actuelle — contrairement à "Sport", qui ne
reflète que les activités déjà enregistrées au moment de la consultation.

## Bibliothèque du coach

Retour utilisateur : "j'aimerais pouvoir completer le coaching avec des documents solide, des etudes,
des articles realisé par des coachs, des entraineurs et des scientifique." Nouvel onglet
**Bibliothèque** dans Coach (`coach-library-tab.tsx`, 7ᵉ sous-onglet après Mémoire coach) — l'athlète y
ajoute des sources (`users/{uid}/coachLibrary`, `AddLibraryEntryDialog`, patron CrudDialogShell/
useCrudSubmit standard) : titre, auteur(s), type (Étude scientifique/Article/Livre/Note de coach),
lien optionnel, tags, un **résumé** (obligatoire — c'est lui que le coach IA lit) et un **texte
intégral** optionnel (collé ou importé depuis un PDF).

**Seul le résumé part dans les prompts, jamais le texte intégral** — décision prise dès la
conception plutôt que corrigée après coup, sur le même principe que `trimChatHistoryForPrompt`
(coach-chat-types.ts) : le texte intégral d'une étude peut faire des dizaines de pages, l'injecter
dans chaque appel IA coach ferait exploser le coût/latence bien avant d'atteindre la dizaine de
sources. `buildLibraryContextBlock()` (`library-types.ts`, pur/testé) compose une ligne compacte par
source (titre, auteurs, type, résumé tronqué à 600 caractères, tags) sous un nouveau bloc "BASE DE
CONNAISSANCES" ajouté à `buildCoachContext()` (`coach-context.ts`) — le même bloc de contexte déjà
partagé par tous les flows coach (blessures/objectifs/style de vie/faits retenus/gouverneur/budget
kJ, voir plus haut). Le texte intégral reste consultable (repliable) dans l'onglet Bibliothèque
lui-même, pour l'athlète qui veut relire la source — jamais transmis à Claude automatiquement.

**Tous les flows coach existants bénéficient de la bibliothèque sans changement de leur propre
code** — `references: LibraryEntryLike[]` est un champ optionnel de `CoachContextInput`, et les 6
hooks qui appellent déjà `buildCoachContext` (`use-daily-workout.ts`, `use-coach-chat.ts`,
`use-training-plan.ts` ×2, `recovery-insight-panel.tsx`, `use-ride-analysis.ts`) ont chacun été mis à
jour pour appeler `useCoachLibrary()` à côté de `useCoachMemory()` et passer `references:
library.entries` — la Proposition du jour, le Plan, Stella, l'analyse de récupération et l'analyse de
sortie peuvent donc toutes citer une source ajoutée par l'athlète quand elle est pertinente au sujet.
Le prompt instruit explicitement le modèle de ne jamais inventer une source qui ne s'applique pas.

**Import PDF côté serveur** (`/api/library/extract-pdf`, `pdf-parse@1.1.1`) — retour utilisateur :
"les deux selon le document" (résumé rédigé à la main OU texte complet collé/importé), donc les deux
chemins alimentent le même champ `fullText`. Extraction côté serveur plutôt que client
(`pdfjs-dist` + worker/canvas dans le navigateur est une source connue de galères de build avec
Next.js/webpack) — un simple `POST multipart/form-data` vers une Route Handler qui tourne
`pdf-parse` sur le buffer et renvoie le texte brut. Plafonné à 15 Mo (vérifié côté client ET côté
serveur — un contrôle client seul n'est jamais une vraie garantie).

**⚠️ Piège `pdf-parse` rencontré en buildant cette route, seulement visible via `next build`** :
importer le paquet normalement (`import pdfParse from 'pdf-parse'`) faisait échouer le build
entier avec `ENOENT ... ./test/data/05-versions-space.pdf` — le propre `index.js` du paquet lance un
auto-test (`if (!module.parent) { ...lit un PDF d'exemple... }`) censé ne s'exécuter que si le module
est lancé directement (`node index.js`), pas importé. Mais dans un bundle de Route Handler Next.js,
chaque route est son propre point d'entrée webpack, sans chaîne CJS `parent` traditionnelle — donc
`module.parent` y est toujours faux, et l'auto-test se déclenche à chaque fois. `tsc --noEmit`/le dev
server ne montrent rien (comme les deux pièges `'use server'`/`allowedOrigins` déjà documentés plus
haut) : seul `next build` l'attrape, en essayant de collecter les données de la page. Corrigé en
important directement l'implémentation interne (`pdf-parse/lib/pdf-parse.js`, qui n'a pas cet
auto-test) plutôt que le point d'entrée du paquet — nécessite sa propre déclaration de types
(`src/types/pdf-parse-lib.d.ts`, `@types/pdf-parse` ne couvre que le point d'entrée public).

**Sécurité** : `/api/library/extract-pdf` n'est pas authentifiée, même posture assumée que les
proxies `/api/intervals/*` (voir section sécurité plus haut) — cette app n'a nulle part de Firebase
Admin SDK côté serveur pour vérifier un token. Cette route ne lit ni n'écrit jamais Firestore (aucune
donnée utilisateur en jeu), donc le risque se limite à un abus de CPU/bande passante, borné par la
limite de 15 Mo.

## Flows IA (Claude)

Les flows sont dans `src/ai/flows/` et s'appellent côté client via des Server Actions Next.js
(fonctions `'use server'` important directement, pas d'abstraction Genkit). Chaque flow appelle
`@anthropic-ai/sdk` via le client partagé `src/ai/anthropic.ts` (modèle `claude-sonnet-5` — voir
section juste en dessous, "Passage à Sonnet 5 pour tous les flows"). Le helper `generateJson(schema, { system, messages })`
demande une réponse JSON pure à Claude et la valide avec Zod — pattern uniforme utilisé par 6 des
7 flows (tous sauf `coachChat`, texte brut) plutôt que `output_config.format`.

**`generateJson` ne lève jamais d'exception** — il renvoie `FlowResult<T>` (`{ok:true, data} |
{ok:false, error}`), et chaque flow qui l'utilise propage ce type comme son propre type de retour
(`Promise<FlowResult<Output>>`, avec son corps entier dans un `try/catch` qui convertit toute
exception de validation d'input en `{ok:false, error}` de la même façon). Ce n'est pas un choix de
style : Next.js redacte le message de toute erreur qui traverse la frontière Server Action en
production — le client ne reçoit jamais que le texte générique "An error occurred in the Server
Components render...", quel que soit le message original (confirmé dans le bundle client
`react-server-dom-webpack`, fonction `resolveErrorProd()`). Un message ne survit que s'il voyage
comme donnée dans une promesse résolue, jamais comme rejet — d'où `{ok:false, error}` plutôt qu'un
`throw`. Chaque hook appelant (`use-daily-workout.ts`, `use-training-plan.ts`,
`recovery-insight-panel.tsx`, `plants-tab.tsx`) doit vérifier `result.ok` et afficher `result.error`
dans le toast plutôt que d'attraper une exception. `generateJson` logue aussi côté serveur
(`console.error`, visible dans les logs Firebase App Hosting/Cloud Run) chaque échec — appel API,
JSON introuvable/invalide, validation Zod — pour le débogage, puisque le client ne peut voir que la
version résumée dans `result.error`.

`buildCoachContext` (`src/components/cycling/coach-context.ts`) — le bloc de contexte partagé par tous
les flows coach (blessures/objectifs/style de vie/faits retenus/gouverneur/budget kJ) — inclut désormais
`today` en premier champ obligatoire, rendu en tête du contexte (`AUJOURD'HUI : ...`) et utilisé pour
annoter chaque objectif de son délai (`dans N jours`/`il y a N jours`/`aujourd'hui`). Absent jusqu'ici :
aucun flow n'avait de référence fiable à la date du jour pour un raisonnement relatif ("dans combien de
temps ?"), Stella y compris — retour utilisateur. Tout appelant passe `today: format(new Date(), 'yyyy-MM-dd')`.

`fetchWeatherForecast`/`degreesToCompass` (`src/ai/weather.ts`) sont le fetch météo
réel (Open-Meteo, sans clé API) partagé par `cyclingOutfitRecommendation` et `dailyWorkoutRecommendation`
— dans les deux cas un pré-fetch déterministe fait par le flow lui-même, jamais une décision (ni même
un tool use optionnel) laissée au modèle. `cyclingOutfitRecommendation` utilisait à l'origine le tool
use de Claude pour la météo (`get_weather_forecast`, `tool_choice` par défaut donc pas garanti d'être
appelé) — retour utilisateur : ça pouvait laisser le modèle deviner une météo plausible plutôt que la
vraie, et l'onglet Météo & Tenue l'affichait alors comme "estimation basée sur des données historiques"
alors que le fetch réel, quand il avait bien lieu, donnait déjà une vraie prévision. Réécrit pour suivre
le même principe que `dailyWorkoutRecommendation` : le fetch est inconditionnel, avant même d'appeler
Claude, qui ne fait plus que rédiger un court bulletin à partir des chiffres réels fournis (jamais
inventés) et choisir la tenue.

### Flow existant : `cyclingOutfitRecommendation`
- Input : `{ location, dateTime, durationHours, clothingInventory[] }`
- Output : `{ predictedWeather (dont windDirectionCompass), recommendation, recommendedItems[] }`
- Usage : `src/components/coach/weather-outfit-tab.tsx` (sous-onglet "Météo & Tenue" de Coach — ex-page `/weather`, qui redirige maintenant vers `/coach`)
- `predictedWeather.temperatureCelsius`/`windSpeedKmh`/`conditions` viennent du fetch réel, pas de Claude
  — le flow échoue (`FlowResult` en erreur) plutôt que de continuer si `fetchWeatherForecast` échoue
  (lieu introuvable, API indisponible), au lieu de laisser l'UI afficher une météo inventée.

### Flow existant : `identifyPlant`
- Input : `{ photoDataUri }` (base64 data URI)
- Output : identification botanique + conseils de soin
- Usage : `src/components/home-management/plants-tab.tsx` (onglet Plantes de Maison)
- Envoie l'image comme content block `{ type: 'image', source: { type: 'base64', ... } }` (vision Claude).

### Flow existant : `recoveryInsight`
- Input : `{ dailyMetrics[], goals[], training }`
- Output : `{ summary, recommendation, highlights[], watchouts[] }`
- Usage : `src/app/lifestyle/page.tsx` (bouton "Analyser" dans l'onglet Récupération)

### Flow existant : `dailyWorkoutRecommendation`
- Input : `{ date, availableMinutes, sportType?, training?, recentSessions[], planWeek?, plannedSession?, recovery?, coachContext?, ride? }`
  — `recovery` (sleepHours/sleepQuality/hrv/readiness) vient de la même série fusionnée auto-sync Intervals.icu +
  saisie manuelle que Vie & Santé (`useLifestyleData`) : une mauvaise nuit doit réduire l'intensité proposée
  même si la charge d'entraînement suggérerait autre chose — la récupération prime en cas de tension.
  `ride` (`{location, departureDateTime}`, optionnel, saisi dans l'onglet) déclenche un fetch météo réel
  (`fetchWeatherForecast` dans `src/ai/weather.ts`, partagé avec `cyclingOutfitRecommendation`) — échoue en
  silence (pas de section météo dans le prompt) plutôt que de casser toute la génération si le lieu n'est pas
  géocodable. `plannedSession` (`{title, sportType, durationMinutes, structuredWorkout}`, optionnel — voir
  "Plan d'entraînement — figé par jour" plus haut) : la séance CONCRÈTE que le plan a déjà datée pour
  aujourd'hui, quand une existe — le flow doit alors l'ajuster plutôt que d'en composer une nouvelle.
- Output : `{ title, sportType, durationMinutes, intensityLabel, rationale, structuredWorkout, warnings[],
  adjustedFromPlan, planAdjustmentNote, windAdvice, predictedWeather, weatherAlert }` — `adjustedFromPlan`
  (bool) et `planAdjustmentNote` (string ou null, "Aucun ajustement nécessaire" si la séance planifiée a été
  gardée telle quelle) reflètent si `plannedSession` était fourni ; `structuredWorkout` est le script texte du "workout builder"
  Intervals.icu que le site parse lui-même : en-têtes de section (optionnellement suffixés `Nx` pour une
  répétition) suivis de lignes `- <durée> <cible%>`. Le format inline `Nx (étape / étape)` n'est PAS reconnu
  par le parseur — voir le prompt du flow. `windAdvice` (string ou null) : conseil de direction générale au
  départ pour avoir le vent dans le dos au retour, rempli seulement quand `ride` est fourni ET que le vent
  prévu dépasse 15 km/h (seuil codé en dur, pas laissé à l'appréciation du modèle) — sinon `null`, jamais un
  conseil inventé sans signal réel.
- **`predictedWeather`/`weatherAlert` + bascule home trainer** — retour utilisateur : "s'assurer que la météo
  fonctionne de la même façon que dans météo et tenue, de plus si le temps est vraiment dégradée... l'IA
  pourrait proposer une alternative adaptée pour home trainer". Avant ce correctif, ce flow utilisait déjà la
  météo réelle en interne (pour `windAdvice`) mais ne l'exposait jamais en sortie structurée — contrairement à
  `cyclingOutfitRecommendation` dont `predictedWeather` est un vrai objet `{temperatureCelsius, windSpeedKmh,
  windDirectionCompass, conditions}`. `predictedWeather` (même forme, nullable — absent quand aucun `ride`
  n'a été fourni ou que le fetch a échoué) est maintenant inliné en JSON littéral dans le prompt (même
  technique que `cyclingOutfitRecommendation` pour `predictedWeather` : le modèle ne fait que le recopier,
  jamais générer ces chiffres) et affiché comme un bandeau compact (température/vent/conditions) dans
  `daily-workout-tab.tsx`, sous la même donnée réelle que Météo & Tenue plutôt que buriée dans une phrase de
  `rationale`. `isSevereWeather()` (`src/ai/weather.ts`, pur/testé) — vent ≥ `SEVERE_WIND_THRESHOLD_KMH`
  (40 km/h) OU code météo Open-Meteo de pluie/neige forte ou orage (`weatherCode`, ajouté à `WeatherForecast`
  pour ne pas dépendre du texte `conditions`, qui peut changer) — décide de façon déterministe si la sortie
  est trop dégradée, jamais laissé à l'appréciation du modèle (même principe que le seuil de `windAdvice`) :
  le flow lit ce verdict et, si vrai, instruit explicitement le modèle de proposer une séance équivalente en
  `sportType: "VirtualRide"` plutôt qu'une sortie extérieure, remplit `weatherAlert` (string ou null) avec la
  justification citant les vrais chiffres, et force `windAdvice` à `null` (pas de sens pour une séance
  indoor). `weatherAlert` s'affiche dans un bandeau distinct (couleur destructive) des warnings jaunes
  génériques, pour rester visible comme le changement structurel qu'il est plutôt qu'un simple point
  d'attention.
- Usage : `src/components/cycling/daily-workout-tab.tsx` (sous-onglet "Aujourd'hui" de Coach — onglet
  par défaut ; Proposition du jour y a fusionné, voir "Page Coach restructurée" et "Aujourd'hui et
  Plan redéfusionnés" plus haut)
- Réutilise `buildCoachContext` (blessures/objectifs/style de vie/faits retenus/gouverneur/budget kJ) comme
  `recoveryInsight`, plus le CTL/ATL/TSB courant et les séances des 7 derniers jours (`summarizeRecentSessions`
  dans `daily-workout-types.ts`). L'utilisateur peut éditer le titre/durée/script avant envoi. Poussée sur le
  calendrier Intervals.icu via `IntervalsService.createPlannedWorkout()` → `POST /api/intervals/events`
  (`upsertOnUid=true` : ré-envoyer la même journée met à jour l'événement au lieu de le dupliquer) — avec
  `dailyWorkoutExternalId` par défaut, ou `planSessionExternalId` (le MÊME externalId que la séance du Plan)
  quand `adjustedFromPlan` est vrai, voir "Plan d'entraînement — figé par jour" plus haut. Stocké dans
  `users/{uid}/workoutProposals/{yyyy-MM-dd}` (y compris `ride`/`planSessionRef`, pour préremplir la
  réouverture de l'onglet et pour que l'envoi réutilise le bon externalId).
- Si un plan d'entraînement actif existe (voir `trainingPlanGeneration` ci-dessous), reçoit en plus
  `planWeek` (phase/focus/volume cible de la semaine en cours, via `currentPlanWeek` dans
  `training-plan-types.ts`) et, si le plan a daté une séance CYCLING précise pour aujourd'hui,
  `plannedSession` (voir ci-dessus) — une séance MUSCULATION planifiée aujourd'hui court-circuite
  entièrement ce flow côté UI plutôt que de lui être transmise (cycling-only, voir plus haut).

### Flow existant : `trainingPlanGeneration`
- Input : `{ today, goal, weekCount, weeklyAvailableMinutes, training?, coachContext? }`
- Output : `{ planName, weeks[] (phase/focus/targetWeeklyMinutes/notes — exactement `weekCount` éléments),
  warnings[] }`
- Usage : `src/components/cycling/training-plan-tab.tsx` (sous-onglet "Plan" de Coach)
- Périodisation classique (base → build → peak → taper, semaines recovery tous les 3-4 semaines) vers un
  objectif choisi parmi `coachGoals`. Le flow ne génère QUE le contenu de chaque semaine — jamais les
  dates elles-mêmes : `buildPlanWeekSkeleton`/`mergePlanWeeks` (`training-plan-types.ts`) calculent les
  bornes de semaine (alignées sur lundi) de façon déterministe et zippent le contenu IA dessus par index,
  pour éviter de faire faire de l'arithmétique de dates à l'IA. Un seul plan `active` à la fois par
  utilisateur (`status: 'active'|'archived'` sur `users/{uid}/trainingPlans/{planId}`) — en générer un
  nouveau archive l'ancien plutôt que de l'écraser.
- Cliquer sur une semaine dans le tableau du Plan la déplie et déclenche (une seule fois, en lazy —
  voir `planWeekSessions` ci-dessous) la génération de ses séances type, mises en cache dans
  `PlanWeek.sampleSessions` (champ optionnel sur `weeks[]`, absent tant que non générées).

### Flow existant : `planWeekSessions`
- Input : `{ weekNumber, phase, focus, targetWeeklyMinutes, notes?, sportType?, training?, coachContext? }`
  — le contenu d'une semaine de plan déjà générée par `trainingPlanGeneration`.
- Output : `{ sessions[] }` — entre 2 et 5 séances type (`title`, `sportType`, `durationMinutes`,
  `intensityLabel`, `rationale`, `structuredWorkout`) dont la somme des durées colle au volume cible de
  la semaine (±20%).
- Usage : `WeekSessionsPanel` dans `src/components/cycling/training-plan-tab.tsx`, déclenché à
  l'ouverture d'une semaine (voir ci-dessus).
- Distinct de `dailyWorkoutRecommendation` : ce ne sont PAS des séances adaptées au temps réellement
  disponible un jour précis ni à la récupération du moment — c'est la répartition idéale de la semaine
  étant donné sa phase/focus, que l'athlète peut ensuite envoyer telle quelle sur Intervals.icu pour une
  date de son choix dans la semaine (bouton par séance, date contrainte à `[week.startDate, week.endDate]`).
  Réutilise le même chemin de push que la Proposition du jour (`buildWorkoutEventPayload` dans
  `daily-workout-types.ts`, généralisé pour accepter un `externalId` ; ici `planSessionExternalId(planId,
  weekNumber, sessionIndex)` dans `training-plan-types.ts` — indépendant de la date choisie, donc changer
  la date d'une séance déplace l'événement calendrier au lieu de le dupliquer) et le même
  `STRUCTURED_WORKOUT_SYNTAX` (constante partagée exportée par `structured-workout-syntax.ts`, pour ne
  jamais laisser dériver la syntaxe du "workout builder" Intervals.icu entre les deux flows).

### Flow existant : `dailyStrengthRecommendation`
- Input : `{ date, weekNumber, phase, focus, suggestedDurationMinutes?, recentStrengthPatterns?,
  training?, recovery?, coachContext? }` — voir "Coach Aujourd'hui : réintègre ajuster/alternative/
  muscu" plus haut.
- Output : `{ session: { title, durationMinutes, intensityLabel, rationale, sessionType,
  strengthPhase, strengthExercises } }` — UNE séance muscu (jamais un tableau), contrairement à
  `planWeekSessions`.
- Usage : bouton "Proposer une séance de muscu" (`daily-workout-tab.tsx`, carte "séance du jour"),
  `generateStrengthSession()` dans `use-daily-workout.ts`.
- Distinct de `planWeekSessions` : ce n'est PAS la répartition idéale d'une semaine entière — c'est
  UNE séance pour AUJOURD'HUI précisément, tenant compte de la récupération de la nuit passée (même
  principe que `dailyWorkoutRecommendation` côté vélo). Le résultat est embarqué directement dans
  `sampleSessions` de la semaine du plan en cours par l'appelant — jamais une séance flottante hors
  du plan (voir la section CLAUDE.md ci-dessus pour le détail).

### Flow existant : `rideAnalysis`
- Input : `{ activity (nom/type/date/distance/durée/watts moyens+normalisés/VI/FC/cadence/dénivelé/
  charge/intensité/RPE/feel), powerZones?, hrZones?, split?, athlete? (ftp/ctl/atl/tsb), coachContext? }`
  — retour utilisateur : "Crois-tu possible que ... on puisse demander une analyse complète de la
  sortie basée sur les différentes data d'intervals ?". `getActivity()`/`getActivityStreams()`
  existaient déjà sur `IntervalsService` (`src/lib/intervals-api.ts`) mais n'étaient utilisés nulle
  part — ce flow est leur premier vrai consommateur, via la nouvelle route
  `/api/intervals/activities/[id]` (mêmes en-têtes `x-intervals-athlete-id`/`x-intervals-api-key`
  que le reste des routes proxy). Les streams bruts (watts/FC/cadence, un point par seconde) sont
  beaucoup trop volumineux et peu exploitables tels quels pour un prompt — `ride-analysis-types.ts`
  (`src/components/coach/`, pur, pas `'use server'` — voir l'avertissement ci-dessous) les réduit
  côté client en quelques chiffres réels avant l'appel : puissance normalisée (algorithme de Coggan,
  moyenne glissante 30s puis moyenne quadratique⁴ puis racine⁴), répartition du temps par zone de
  puissance (7 zones Coggan, % de la FTP) et par zone de FC (5 zones, % de la FC max *de cette
  sortie* — l'app n'expose pas encore de FC max physiologique séparée), et une analyse de pacing
  (négative/positive split, 1ère vs 2e moitié de la sortie).
  `getActivityStreams()` échoue de façon non-fatale pour certaines sorties synchronisées depuis
  Strava — confirmé en prod, Intervals.icu lui-même ne parvient pas toujours à relire le détail
  seconde par seconde depuis l'API Strava ("Cannot read Strava activity API", une limite côté
  Intervals.icu, pas un problème de forme de requête côté app). La route `/api/intervals/activities/
  [id]` dégrade alors vers `streams: null` plutôt que de faire échouer toute la requête — l'analyse
  tourne quand même sur les données globales déjà récupérées via `getActivity()` (puissance
  moyenne, charge, durée, RPE...), simplement sans le détail par zones/pacing, et `use-ride-
  analysis.ts` prévient l'utilisateur d'un toast informatif (pas une erreur) plutôt que de faire
  échouer toute l'analyse.
- Output : `{ headline, summary, strengths[], improvementAreas[], effortContext, recommendation }`
- Usage : `RideAnalysisDialog`/`RideAnalysisTrigger` (`src/components/coach/ride-analysis-dialog.tsx`),
  un bouton par ligne dans le Journal d'activités (`rides-journal-tab.tsx`, onglet "Sorties" de
  Coach) — glue dans `use-ride-analysis.ts`. Stocké dans `users/{uid}/rideAnalyses/{activityId}`
  (un doc par sortie, écrasé au clic "Régénérer"), donc consulté sans re-générer une fois produit.
- **Volontairement pas exposé comme outil Stella** (contrairement à `update_goal`/`add_goal`/
  `add_remembered_fact`/`update_injury_status`) — même principe que pour la génération de séance/plan
  dans le chat (voir `coachChat` ci-dessous) : dupliquer un chemin de génération avec son propre
  format en dehors de l'onglet dédié introduirait une deuxième façon de produire la même chose,
  potentiellement incohérente. Si l'utilisateur demande une analyse de sortie à Stella, la réponse
  attendue est de renvoyer vers Sorties plutôt que de générer une analyse dans le chat.

### ⚠️ Un fichier `'use server'` ne peut exporter QUE des fonctions async

Piège vécu en prod, très difficile à diagnostiquer : `STRUCTURED_WORKOUT_SYNTAX` vivait à l'origine
dans `daily-workout-recommendation-flow.ts` (un fichier `'use server'`), exportée à côté du flow
lui-même. Next.js interdit ça — *"A 'use server' file can only export async functions, found
string."* (`node_modules/next/dist/build/webpack/loaders/next-flight-loader/action-validate.js`) —
mais cette vérification tourne **au runtime**, pas au build : `next build`/`tsc`/`next start` en
local ne montrent RIEN. En prod (Firebase App Hosting), ça faisait échouer **instantanément** —
avant même d'exécuter une seule ligne du flow — absolument tout appel à `dailyWorkoutRecommendation`
ET `planWeekSessions` (qui importait la constante depuis ce même fichier), avec le message générique
Next.js "An error occurred in the Server Components render..." côté client (voir `FlowResult` dans
`anthropic.ts`) et rien du tout dans les logs serveur (l'erreur est levée par Next.js lui-même, avant
que le code applicatif — donc les `console.error` de `generateJson` — n'ait la moindre chance de
tourner). Diagnostiqué par bisection avec des Server Actions de complexité croissante dans une route
de debug temporaire (`/debug-headers`, supprimée une fois confirmé) : une Server Action vide
réussissait, un appel Anthropic minimal depuis une Server Action réussissait, mais dès qu'une
d'elles importait quoi que ce soit depuis `daily-workout-recommendation-flow.ts`, TOUTES les
Server Actions de ce module échouaient — y compris celles qui n'utilisaient pas cet import. **Toute
constante/type/valeur partagée entre un fichier `'use server'` et autre chose doit vivre dans son
propre fichier plain (sans `'use server'`)**, jamais être exportée à côté d'un flow.

### Flow existant : `coachChat`
- Input : `{ messages[] (role user/assistant, historique complet dont le nouveau message), coachContext?,
  training?, planWeek?, recovery?, availableGoals? (id + champs, pour cibler update_goal),
  availableInjuries? (id + champs, pour cibler update_injury_status), pendingToolRound? (voir plus bas) }`
- Output : `FlowResult<CoachChatOutput>` où `CoachChatOutput` est soit `{ type: 'text', text }`, soit
  `{ type: 'tool_use', assistantContent, calls[] }` — **seul flow de l'app qui ne répond pas en JSON pour
  sa branche texte** (`generateJson` ne s'applique pas à une conversation libre ; appelle directement
  `anthropic.messages.create`), mais avec `tools` déclarés comme n'importe quel flow à tool use.
- Usage : `src/components/cycling/stella-chat-tab.tsx` (sous-onglet "Stella" de Coach), glue dans
  `use-coach-chat.ts`.
- Persona conversationnelle réutilisant le même `buildCoachContext` + CTL/ATL/TSB + semaine de plan en
  cours que les autres flows coach — pas une mémoire séparée. Reste volontairement consultative pour tout
  ce qui est précision-critique : le prompt système interdit à Stella de générer elle-même une séance
  structurée ou un plan (elle renvoie vers les onglets dédiés) pour ne pas dupliquer un chemin de
  génération avec un format à respecter en dehors du flow prévu pour ça.
- **Peut en revanche réellement écrire dans la mémoire coach** via 4 tools (`update_goal`, `add_goal`,
  `add_remembered_fact`, `update_injury_status`) — retour utilisateur : Stella devait pouvoir appliquer ce
  qu'on lui demande ("mets à jour mon objectif", "note que...") plutôt que seulement en discuter. Aucun
  outil de suppression n'est exposé (une blessure/un objectif supprimé par erreur via une phrase ambiguë
  serait pénible à récupérer) — ça reste une action du bouton Mémoire coach (page Plan, voir "Mémoire
  coach déménagée de Coach vers Plan" plus bas). Le flow lui-même ne peut PAS
  écrire dans Firestore (aucun client Firestore authentifié côté serveur, voir Authentification) : un appel
  d'outil revient donc au client comme `{type:'tool_use', ...}` plutôt que d'être exécuté ici ;
  `executeToolCall()` dans `use-coach-chat.ts` fait l'écriture réelle (mêmes patterns setDoc/updateDoc/
  arrayUnion que `coach-memory-tab.tsx`), puis rappelle `coachChat` avec `pendingToolRound` (le tour
  assistant échoué tel quel + le résultat de l'outil) pour obtenir la confirmation en langage naturel —
  boucle plafonnée à 4 tours. Un toast confirme chaque écriture réussie en plus de la réponse de Stella.
- Historique stocké intégralement dans `users/{uid}/coachChatMessages` (affichage), mais seule la fenêtre
  glissante des ~20 derniers messages est effectivement envoyée au modèle à chaque tour
  (`trimChatHistoryForPrompt` dans `coach-chat-types.ts`) pour borner le coût/latence.

### Créer un nouveau flow

```ts
// src/ai/flows/mon-flow.ts
'use server'
import { z } from 'zod'
import { generateJson } from '@/ai/anthropic'

const OutputSchema = z.object({ ... })

export async function monFlow(input: MonInput) {
  const system = `Instructions... Réponds UNIQUEMENT avec un objet JSON de cette forme : {...}`
  return generateJson(OutputSchema, {
    system,
    messages: [{ role: 'user', content: '...' }],
  })
}
```

Variable d'environnement requise : `ANTHROPIC_API_KEY` (déclarée dans `apphosting.yaml`, secret
`anthropic-api-key` à créer dans Secret Manager via `firebase apphosting:secrets:set`).

### Server Actions derrière Firebase App Hosting : `allowedOrigins`

`next.config.ts` déclare `experimental.serverActions.allowedOrigins: ['**.hosted.app']`. Sans ça,
**tous** les flows IA (Server Actions) échouent en prod avec une erreur instantanée, systématique,
que l'appareil soit en navigation privée ou non — Firebase App Hosting fronte le backend Cloud Run
avec son propre proxy, donc l'en-tête `Origin` du navigateur (le domaine public `*.hosted.app`) et
le `Host`/`x-forwarded-host` vus par le backend peuvent différer, ce qui déclenche la protection
CSRF intégrée de Next.js pour les Server Actions (`Invalid Server Actions request.`,
`action-handler.js`). L'erreur est levée avant même d'exécuter le code applicatif, donc invisible
aux `console.error` de `generateJson` — diagnostiquée via `/api/debug/anthropic` (route temporaire,
supprimée une fois le diagnostic confirmé), une simple Route Handler non soumise à cette protection
qui a confirmé que la clé API et l'appel Anthropic fonctionnaient très bien en direct, isolant le
problème aux Server Actions elles-mêmes. Si un domaine personnalisé est ajouté un jour, il faudra
l'ajouter à `allowedOrigins` en plus.

## Design System — "Performance Lab"

Identité visuelle propre (plus une copie du langage Apple HIG — voir AUDIT.md, l'audit de design
qui a motivé cette refonte). Décision produit : clair par défaut, fun et orienté découverte des
données plutôt que dashboard SaaS générique. Une palette d'accent lime fraîche + tuiles "à
découvrir" pour donner envie d'explorer ses propres stats.

### Typographie

`Space Grotesk` (titres + corps, via `next/font/google`, variable `--font-display`) + `JetBrains
Mono` (lectures de données chiffrées — stats, prix, dates de table — variable `--font-mono-data`,
classes utilitaires `font-data` / `.lc-data`). Remplace Inter + `-apple-system`.

### Classes CSS Utilitaires (globals.css)

```css
.lc-card           /* Card arrondie avec ombre douce et hover lift (ex .apple-card) */
.glass-header      /* Header sticky avec backdrop-blur */
.text-gradient     /* Dégradé foreground → foreground/50 */
.lc-data           /* Lecture de donnée en monospace, chiffres tabulaires */
```

### Tokens CSS (thème clair par défaut, bascule sombre via `useTheme()`)

Le thème par défaut d'un nouveau visiteur est **clair** — la classe `.dark` n'est ajoutée à
`<html>` que si `localStorage['lifecycle-theme'] === 'dark'` (voir le script anti-FOUC dans
`src/app/layout.tsx` et le hook `src/hooks/use-theme.ts`, basculé depuis `/settings`). Valeurs
stockées en triplet HSL nu (`H S% L%`, sans wrapper `hsl(...)`) — c'est ce qui permet aux
utilitaires d'opacité Tailwind (`bg-primary/10`, `border-border/60`, utilisés partout dans l'app)
de fonctionner : Tailwind les réécrit en `hsl(var(--x) / <alpha>)`, ce qui casserait silencieusement
si la variable elle-même contenait déjà une fonction de couleur complète (`oklch(...)`, etc.).

| Token | Valeur claire | Valeur sombre |
|-------|----------------|----------------|
| `--background` | `60 20% 97%` — blanc cassé chaud | `100 6% 6%` — quasi noir |
| `--primary` / `--accent` | `86 68% 40%` — lime fraîche | `78 90% 66%` — lime claire |
| `--card` | `60 25% 99%` | `100 6% 11%` |
| `--border` | `60 14% 88%` | `100 5% 22%` |
| `--chart-1..5` | lime / corail / violet / bleu ciel / rouge chaud | déclinaisons plus claires |

`--chart-1..5` (mappés sur `chart-1`..`chart-5` dans `tailwind.config.ts`) servent aussi de
palette de tags catégoriels hors graphique (ex. bandeau cross-domaine de `performance-bento.tsx` :
sommeil, HRV, budget — chaque catégorie sa couleur).

### Échelle de rayons (convention, pas encore appliquée partout — voir AUDIT.md)

`rounded-lg` (interactif inline) → `rounded-xl` (boutons/panneaux) → `rounded-2xl` (cartes) →
`rounded-3xl` (dialogues plein écran). Éviter les valeurs arbitraires `rounded-[Npx]` pour tout
nouveau composant.

### Composants UI disponibles

Tous dans `src/components/ui/` (shadcn/ui) :
`Button`, `Card`, `Badge`, `Tabs`, `Dialog`, `Input`, `Label`, `Textarea`, `Select`, `Progress`, `Skeleton`, `Avatar`, `Calendar`, `Popover`, `Sheet`, `ScrollArea`, `Separator`, `Slider`, `Switch`, `Table`, `Tooltip`, `Checkbox`, `Toast`

`MetricCard` (`src/components/ui/metric-card.tsx`) : wrapper pour tout widget dépendant d'une donnée optionnelle
(puissance, HRV, poids…). Props `isAvailable`, `requiredInputs: string[]`, `ctaLabel`/`ctaHref`/`ctaAction` — affiche
un état "métrique indisponible" explicite plutôt qu'un graphique vide ou une valeur par défaut trompeuse.

`PageHeader` (`src/components/ui/page-header.tsx`) : le bloc titre canonique de chaque page —
`category` (eyebrow), `title`, `description?`/`badge?` optionnels, `actions?` pour les boutons/dialogues
à droite. Toutes les pages authentifiées l'utilisent désormais ; ne pas ré-écrire `<header>` à la main.

`EmptyState` (`src/components/ui/empty-state.tsx`) : le bloc "aucune donnée" partagé — `icon?`, `title`,
`description?`, `cta?`, `size: 'default' | 'compact'` (section/onglet entier vide vs. sous-liste vide dans
une page déjà peuplée). Ne s'applique pas aux placeholders de graphique à hauteur fixe (ceux-ci gardent
leur propre bloc centré, la hauteur fixe évite un saut de layout) ni aux hints inline très compacts (<12px).

Charts via Recharts : `BarChart`, `LineChart`, etc. avec wrapper `ChartContainer`.

## Authentification

- Firebase Auth avec email/password et Google OAuth
- Après connexion (email/password et Google, login et inscription) : redirect vers `/cycling` —
  retour utilisateur : l'app doit toujours ouvrir sur Cyclisme, la page données. Anciennement
  `/home-management`, changé aux 4 points d'entrée (`login/page.tsx` ×2, `register/page.tsx` ×2).
- **Mot de passe oublié** (`login/page.tsx`) : le lien "Oublié ?" pointait vers un `href="#"` mort —
  remplacé par `sendPasswordResetEmail()` (Firebase Auth) sur le champ email déjà saisi. Message de
  confirmation volontairement identique que l'adresse existe ou non (comme le message d'erreur
  générique "Email ou mot de passe incorrect" déjà en place sur l'échec de connexion) — ce formulaire
  ne doit jamais confirmer à un visiteur qu'une adresse donnée a un compte sur l'app.
- Pages publiques : `/`, `/login`, `/register`, `/privacy` (politique de confidentialité, voir plus
  bas "Page /privacy")
- Pages protégées : toutes les autres, wrappées dans `AuthGuard`
  (`src/components/layout/auth-guard.tsx`) — chaque `src/app/<route>/page.tsx` protégé enveloppe
  son `return` dans `<AuthGuard>...</AuthGuard>` (voir le Patron de Page ci-dessus). Affiche un
  spinner pendant la vérification initiale (`isUserLoading`), puis `router.replace('/login')` si
  personne n'est connecté — avant cet ajout, une page protégée ouverte directement (URL tapée,
  favori) affichait le shell (nav + widgets vides, chaque requête Firestore étant déjà gardée par
  `user ? ... : null`) sans jamais rediriger vers `/login`. Les règles de sécurité Firestore
  bloquaient déjà les lectures/écritures sous-jacentes — ce n'était pas une brèche de données, mais
  ça laissait un visiteur non connecté voir la coquille de l'app plutôt que d'être renvoyé se
  connecter.
- Déconnexion : bouton dans le bloc du bas de la sidebar desktop **et** dans le menu ☰ (Sheet) de
  la nav mobile (`AppNavigation` dans `sidebar.tsx`) — la nav mobile n'exposait auparavant aucun
  moyen de se déconnecter (le menu ne listait que les items de nav, sans Réglages ni Déconnexion).

### Sécurité & protection des données — audit

Retour utilisateur : "assurer... de la sécurité et de la protection des données". `firestore.rules`
suit un modèle "path-based ownership" strict (tout sous `/users/{userId}/...`, `isOwner()` compare
`request.auth.uid` au segment de path, aucune règle `list`/`get` publique, refus implicite par
défaut) — relu intégralement, sain. Deux trouvailles concrètes corrigées :

**⚠️ `deleteAllUserData()`/l'export personnel oubliaient près de la moitié des collections réelles**
(`src/lib/account-deletion.ts`, `TOP_LEVEL_COLLECTIONS` — réexporté tel quel par
`data-export-types.ts` comme unique source de vérité pour les deux usages, donc un seul tableau à
corriger). La liste avait dérivé de la vraie structure Firestore au fil des ajouts de collections :
manquaient `settings`, `coachMemory`, `chains`/`waxHistory`, `coachInjuries`, `coachGoals`,
`sessionFeedback`, `rideAnalyses`, `mealPlans`/`meals`, `mealLogs`, `hydrationLogs` — dont plusieurs
contiennent des données personnelles sensibles (blessures, notes de style de vie, taille/âge/sexe
dans `settings/biometrics`). "Supprimer mon compte" laissait donc cette moitié des données
orpheline dans Firestore plutôt que de l'effacer, et l'export personnel (RGPD-style) ne les incluait
pas non plus. Bug structurel additionnel trouvé au passage : `components` (matériel installé sur un
vélo) était listé comme sous-collection de `bikes/{bikeId}`, alors que c'est — per le commentaire de
`firestore.rules` lui-même — une collection top-level à plat (`users/{uid}/components` avec un champ
`bikeId`) ; la suppression balayait donc un chemin où rien n'avait jamais rien écrit. `SETTINGS_DOCS`
(liste à la main de 3 docs `settings/*` sur les 7 réels) a été remplacé par un balayage générique de
toute la collection `settings` — un `getDocs()` sur la collection trouve n'importe quel id de
document existant, fixe ou non ; ce mécanisme ne peut plus dériver silencieusement à chaque nouveau
doc `settings/*` ajouté ailleurs (exactement comme ça s'est produit ici). Un test de non-régression
(`data-export-types.test.ts`) recroise désormais `TOP_LEVEL_COLLECTIONS` contre la liste complète
attendue depuis `firestore.rules`.

**Route de debug oubliée en production** : `/api/intervals/debug` (dump brut des réponses
Intervals.icu — athlète, wellness, historique complet, courbe de puissance — pour diagnostiquer les
bugs déjà documentés plus haut dans ce fichier) n'avait jamais été supprimée après usage, contrairement
à `/api/debug/anthropic`/`/debug-headers` (retirées une fois leur diagnostic confirmé, comme documenté
ailleurs dans ce fichier). Aucun appelant dans le code — supprimée. Sévérité limitée (elle exige déjà
les identifiants Intervals.icu de l'appelant, comme les routes légitimes) mais surface d'attaque et
incohérence avec la pratique du projet, sans aucune raison de la garder.

**⚠️ Risque architectural identifié, non corrigé consciemment** : les routes `/api/intervals/*`
(proxy vers Intervals.icu) ne vérifient qu'un header `x-intervals-athlete-id`/`x-intervals-api-key`
fourni par l'appelant — aucune vérification d'un token Firebase Auth. N'importe qui peut donc
appeler ces routes directement (sans être un utilisateur connecté de l'app) s'il possède déjà des
identifiants Intervals.icu valides — pour n'importe quel athlète, pas nécessairement un utilisateur
de LifeCycle. Ça n'expose aucune donnée Firestore d'un utilisateur LifeCycle (les règles Firestore
restent intactes et sont le vrai périmètre de protection des données de cette app) et ça n'élève pas
l'accès de quelqu'un qui possède déjà ces identifiants (il pourrait interroger Intervals.icu
directement de toute façon) — mais ça permet d'utiliser le backend de l'app comme relais ouvert vers
l'API Intervals.icu pour des identifiants tiers, un risque d'abus de ressources/coût plutôt qu'une
brèche de données. Corriger proprement demanderait le Firebase Admin SDK côté serveur pour vérifier
un ID token — une architecture que cette app évite délibérément partout ailleurs (voir plus haut,
"Authentification" : Firestore n'est lu que côté client, aucun accès Admin côté serveur). Non
implémenté cette nuit : un changement de cette ampleur, fait sans pouvoir le tester contre un vrai
projet Firebase, risquait de casser l'intégration Intervals.icu entière sans supervision pour le
corriger — jugé pire que documenter le risque honnêtement pour une décision consciente plus tard.

## Landing page (`src/app/page.tsx`)

Retour utilisateur : "revoir le site pour mettre en avant toutes les fonctions de l'application,
avec des screenshoots exemple etc." La grille de 6 icônes génériques (Performance/Fueling/Maison/
Météo AI/Santé/Finances, `desc` en une phrase abstraite, aucun visuel) est remplacée par une vitrine
module par module — 5 sections alternées gauche/droite (`modules: ShowcaseModule[]`, une par item de
`navItems` : Cyclisme, Coach IA, Nutrition, Garage, Maison), chacune avec un titre orienté bénéfice,
3 points concrets ancrés dans de vraies fonctionnalités (pas de marketing vague) et un vrai aperçu
visuel de l'écran correspondant.

**Captures dans `public/screenshots/*.png`** — pas des captures d'un vrai compte utilisateur (aucun
compte de démo n'existe), mais des mockups composés à partir des **vrais composants** de l'app
(`RingGauge`, `RecipeCard`) stylés avec les vraies classes du design system (`lc-card`, tokens de
couleur, `font-data`) et des données d'exemple plausibles — jamais présentés nulle part comme
appartenant à un utilisateur réel. Générées via une page temporaire `src/app/preview-recipe/page.tsx`
(supprimée après capture Playwright — voir la technique de screenshot ailleurs dans ce fichier pour
la doc du binaire `headless_shell` à utiliser), affichant 5 panneaux `id="shot-*"` capturés
individuellement (`page.$(selector).screenshot()`) plutôt qu'un screenshot pleine page, pour un
recadrage propre par module. Si ces visuels doivent être régénérés un jour (nouveau module, refonte
visuelle), recréer une page jetable du même type plutôt que de committer un compte de démo réel.

Rendues via `next/image` (`width`/`imageH` = dimensions intrinsèques réelles du PNG, pas de valeur
arbitraire — Next.js s'en sert pour réserver l'espace et éviter un layout shift). Alternance
gauche/droite obtenue avec `[direction:rtl]`/`[direction:ltr]` sur la grid (pas de réordonnancement
`order-*` : le DOM garde l'ordre texte-puis-image partout, seul l'effet visuel alterne).

Section CTA finale : ajout d'une ligne de réassurance data-protection (`Lock` icon, "chiffrées en
transit, isolées par compte, exportables et supprimables à tout moment") — directement lié à l'audit
sécurité ci-dessus (export/suppression de compte existent réellement, voir Réglages), pas une
promesse en l'air.

## Commandes

```bash
npm run dev          # Serveur Next.js dev (port 9002, Turbopack)
npm run build        # Build production
npm run lint         # ESLint
npm run typecheck    # tsc --noEmit
npm run test          # Vitest (tests unitaires)
```

## Règles de développement

1. **Langue** : code en anglais. UI historiquement en français en dur — chantier multilangue en cours
   (voir section "Internationalisation (i18n)" plus haut) : tout nouveau texte UI dans une page/un
   composant déjà migré doit passer par `useTranslations()`, pas être écrit en dur ; un texte dans une
   page pas encore migrée peut rester en français en dur pour l'instant (cohérent avec le reste de
   cette page), à extraire quand elle sera migrée
2. **"use client"** : obligatoire sur toutes les pages et composants avec hooks
3. **Imports Firebase** : toujours depuis `@/firebase` (pas directement firebase/*)
4. **Mutations** : utiliser le pattern errorEmitter pour les erreurs Firestore
5. **Nouveau module** : page dans `src/app/<route>/page.tsx` (return enveloppé dans `AuthGuard`,
   voir Authentification ci-dessus) + entrée dans `navItems` de sidebar.tsx
6. **Dates** : utiliser `date-fns` avec `import { fr } from 'date-fns/locale'`
7. **Images externes** : `picsum.photos` autorisé dans next.config.ts
