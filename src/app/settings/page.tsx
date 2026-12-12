"use client"

import React, { useState, useEffect } from 'react'
import { AppNavigation } from '@/components/layout/sidebar'
import { AuthGuard } from '@/components/layout/auth-guard'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { useUser, useFirestore, useDoc, useMemoFirebase } from '@/firebase'
import { doc, setDoc } from 'firebase/firestore'
import { ShieldCheck, ExternalLink, Save, Loader2, Key, User, Sun, Moon, Palette, HeartPulse, Wallet, ChevronRight, Wrench, CookingPot, Home, BookOpenCheck } from 'lucide-react'
import Link from 'next/link'
import { useToast } from '@/hooks/use-toast'
import { errorEmitter } from '@/firebase/error-emitter'
import { FirestorePermissionError } from '@/firebase/errors'
import { useTheme } from '@/hooks/use-theme'
import { ProfileCard } from '@/components/settings/profile-card'
import { PowerZonesCard } from '@/components/settings/power-zones-card'
import { LanguageCard } from '@/components/settings/language-card'
import { DataExportCard } from '@/components/settings/data-export-card'
import { NotificationPrefsCard } from '@/components/settings/notification-prefs-card'
import { DangerZoneCard } from '@/components/settings/danger-zone-card'
import { StravaCard } from '@/components/settings/strava-card'
import { IntervalsOAuthCard } from '@/components/settings/intervals-oauth-card'
import { WhoopCard } from '@/components/settings/whoop-card'
import { PushNotificationsCard } from '@/components/settings/push-notifications-card'
import { WeatherPreferencesCard } from '@/components/settings/weather-preferences-card'
import { SyncButton } from '@/components/cycling/sync-button'
import { useOverdueCounts } from '@/components/layout/use-overdue-counts'

export default function SettingsPage() {
  const { user } = useUser()
  const db = useFirestore()
  const { toast } = useToast()
  // Retour utilisateur : "retirer Garage/Nutrition/Maison de la nav
  // principale" — Maison portait un badge overdue tâches/plantes dans la
  // sidebar (voir sidebar.tsx, désormais retiré avec le reste des items) ;
  // ce signal ne doit pas disparaître silencieusement, il se déplace ici,
  // sur son nouveau point d'entrée.
  const { overdueTasks, overduePlants } = useOverdueCounts()
  const overdueHome = overdueTasks + overduePlants
  const { isDark, setTheme } = useTheme()

  const settingsRef = useMemoFirebase(() => {
    if (!user || !db) return null
    return doc(db, `users/${user.uid}/settings/intervals`)
  }, [db, user])
  const { data: settings, isLoading: loadingSettings } = useDoc(settingsRef)

  const [athleteId, setAthleteId] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (settings) {
      setAthleteId(settings.intervalsAthleteId || '')
      setApiKey(settings.intervalsApiKey || '')
    }
  }, [settings])

  const handleSave = async () => {
    if (!user || !db) return

    setSaving(true)
    const settingsData = {
      intervalsAthleteId: athleteId,
      intervalsApiKey: apiKey,
    }

    const ref = doc(db, `users/${user.uid}/settings/intervals`)

    setDoc(ref, settingsData)
      .then(() => {
        toast({ title: "Paramètres enregistrés", description: "Vos identifiants Intervals.icu sont à jour." })
      })
      .catch(() => {
        const permissionError = new FirestorePermissionError({
          path: ref.path,
          operation: 'update',
          requestResourceData: settingsData,
        })
        errorEmitter.emit('permission-error', permissionError)
      })
      .finally(() => setSaving(false))
  }

  return (
    <AuthGuard>
    <div className="min-h-screen bg-background pb-20 md:pb-0 md:pl-64">
      <AppNavigation />

      {/* No PageHeader — même raisonnement que Cyclisme/Coach/Garage/Maison :
          la sidebar/bottom nav surlignent déjà "Réglages" comme page active. */}
      <main className="px-4 pt-20 pb-4 md:p-8 max-w-3xl mx-auto space-y-6">
        {/* ── Profil ───────────────────────────────────────────────── */}
        <ProfileCard />

        {/* ── Zones de puissance ───────────────────────────────────────
            Retour utilisateur : "add under the user profile the power
            zones so this is done to ensure we are talking of same zone
            as per what is in intervals" — voir power-zones-card.tsx pour
            le détail (calculées depuis la FTP, mêmes bornes %FTP Coggan
            que le reste de l'app). */}
        <PowerZonesCard />

        {/* ── Langue ───────────────────────────────────────────────── */}
        <LanguageCard />

        {/* ── Apparence ────────────────────────────────────────────── */}
        <Card className="lc-card">
          <CardHeader className="pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-purple-500/10 rounded-lg flex items-center justify-center">
                <Palette className="w-5 h-5 text-purple-500" />
              </div>
              <div>
                <CardTitle className="text-base font-semibold">Apparence</CardTitle>
                <CardDescription className="text-sm">Choisissez votre thème d'affichage.</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between p-4 rounded-xl bg-muted/50">
              <div className="flex items-center gap-3">
                {isDark
                  ? <Moon className="w-5 h-5 text-indigo-400" />
                  : <Sun className="w-5 h-5 text-yellow-500" />
                }
                <div>
                  <p className="text-sm font-medium">{isDark ? 'Mode sombre' : 'Mode clair'}</p>
                  <p className="text-xs text-muted-foreground">{isDark ? 'Interface sombre' : 'Interface claire'}</p>
                </div>
              </div>
              <Switch
                checked={isDark}
                onCheckedChange={(checked) => setTheme(checked)}
                className="data-[state=checked]:bg-indigo-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 mt-4">
              <button
                onClick={() => setTheme(false)}
                className={`flex items-center gap-3 p-4 rounded-xl border-2 transition-all ${
                  !isDark ? 'border-primary bg-primary/5' : 'border-border bg-muted/30 hover:bg-muted/50'
                }`}
              >
                <div className="w-10 h-10 rounded-lg bg-[#F5F5F7] border border-[#E5E5EA] shadow-sm flex items-center justify-center">
                  <Sun className="w-4 h-4 text-[#1D1D1F]" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-semibold">Clair</p>
                  <p className="text-xs text-muted-foreground">Par défaut</p>
                </div>
              </button>

              <button
                onClick={() => setTheme(true)}
                className={`flex items-center gap-3 p-4 rounded-xl border-2 transition-all ${
                  isDark ? 'border-primary bg-primary/5' : 'border-border bg-muted/30 hover:bg-muted/50'
                }`}
              >
                <div className="w-10 h-10 rounded-lg bg-[#1C1C1E] border border-[#3A3A3C] flex items-center justify-center">
                  <Moon className="w-4 h-4 text-[#F5F5F7]" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-semibold">Sombre</p>
                  <p className="text-xs text-muted-foreground">Performance Lab</p>
                </div>
              </button>
            </div>
          </CardContent>
        </Card>

        {/* ── Intervals.icu ────────────────────────────────────────── */}
        <Card className="lc-card">
          <CardHeader className="pb-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <CardTitle className="text-base font-semibold">Intégration Intervals.icu</CardTitle>
                  <CardDescription className="text-sm">Synchronisation des données de performance.</CardDescription>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {settings?.intervalsAthleteId && (
                  <Badge className="rounded-full bg-green-500/10 text-green-600 border-none text-xs px-3">Connecté</Badge>
                )}
                {/* Seul bouton Synchroniser de l'app — la synchro se relance déjà
                    automatiquement à l'ouverture (voir use-intervals.tsx), ce
                    bouton reste comme échappatoire manuelle pour forcer un
                    rafraîchissement immédiat (ex. juste après avoir ajouté un
                    vélo). Auparavant dupliqué sur Cyclisme, Garage, Matériel et
                    Vie & Santé — regroupé ici, à côté du statut de connexion,
                    plutôt que répété sur chaque page qui consomme les données. */}
                <SyncButton />
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Pas encore de compte Intervals.icu — retour utilisateur (audit
                onboarding) : cette carte supposait jusqu'ici un compte déjà
                existant (ces deux champs, un lien direct vers
                intervals.icu/settings), sans jamais mentionner qu'il fallait
                d'abord en créer un ET y connecter Garmin/Strava/Wahoo. Lien
                vers le guide pas-à-pas plutôt que de dupliquer ces
                explications ici. */}
            <div className="p-4 bg-primary/5 rounded-xl border border-primary/20">
              <p className="text-sm font-semibold mb-1">Pas encore de compte Intervals.icu ?</p>
              <p className="text-xs text-muted-foreground leading-relaxed mb-3">
                Créer le compte, y connecter votre montre/appli (Garmin, Strava, Wahoo...) et générer la clé API sont
                trois étapes distinctes, expliquées pas à pas dans le guide de démarrage.
              </p>
              <Link
                href="/onboarding"
                className="inline-flex items-center text-primary font-semibold hover:underline gap-1 text-xs"
              >
                Voir le guide de démarrage <ChevronRight className="w-3 h-3" />
              </Link>
            </div>

            <div className="p-4 bg-muted/50 rounded-xl border border-border/50">
              <p className="text-sm font-semibold mb-1">Besoin d'aide ?</p>
              <p className="text-xs text-muted-foreground leading-relaxed mb-3">
                L'ID Athlète et la Clé API se trouvent dans vos paramètres Intervals.icu, tout en bas de la page.
              </p>
              <a
                href="https://intervals.icu/settings"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center text-primary font-semibold hover:underline gap-1 text-xs"
              >
                Aller sur Intervals.icu <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <div className="grid gap-5">
              <div className="space-y-2">
                <Label htmlFor="athleteId" className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                  <User className="w-3 h-3" /> ID Athlète
                </Label>
                <Input
                  id="athleteId"
                  placeholder="ex: i12345"
                  value={athleteId}
                  onChange={(e) => setAthleteId(e.target.value)}
                  className="h-11 rounded-xl bg-muted/40 border-border/60"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="apiKey" className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                  <Key className="w-3 h-3" /> Clé API
                </Label>
                <Input
                  id="apiKey"
                  type="password"
                  placeholder="Clé secrète"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className="h-11 rounded-xl bg-muted/40 border-border/60"
                />
              </div>
            </div>
          </CardContent>
          <CardFooter className="pt-4 border-t border-border/50 flex justify-end">
            <Button
              onClick={handleSave}
              disabled={saving || loadingSettings || !user}
              className="h-10 px-6 rounded-xl bg-primary text-white font-semibold hover:bg-primary/90 transition-all"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Save className="w-4 h-4 mr-2" />}
              Enregistrer
            </Button>
          </CardFooter>
        </Card>

        {/* ── Analyse automatique de sortie (chantier "repenser
            planification/séances/feedback", pièce B2) — juste après la
            carte Intervals.icu ci-dessus (clé API, toujours nécessaire
            pour tout le reste) : une connexion OAuth ADDITIONNELLE, pour
            recevoir les webhooks Intervals.icu et déclencher l'analyse IA
            automatique + notification, même app fermée. */}
        <IntervalsOAuthCard />

        {/* ── WHOOP (lecture directe HRV/FC repos/sommeil) ────────────
            Retour utilisateur : le relais WHOOP → Intervals.icu → cette
            app (une fois par session) était trop lent — cette connexion
            lit HRV/FC repos/sommeil directement depuis WHOOP, en plus
            d'Intervals.icu, jamais à la place (voir use-whoop.ts). */}
        <WhoopCard />

        {/* ── Strava ───────────────────────────────────────────────── */}
        <StravaCard />

        {/* ── Notifications push (chantier "repenser planification/séances/
            feedback") — juste après Strava, même famille "intégrations qui
            peuvent envoyer quelque chose à l'athlète" ; distincte de
            NotificationPrefsCard ci-dessous, qui règle des rappels in-app
            (tâches/plantes en retard), pas de vraies notifications
            système. */}
        <PushNotificationsCard />

        {/* ── Rappels ──────────────────────────────────────────────── */}
        <NotificationPrefsCard />

        {/* ── Limite de vent personnelle (intégration du texte d'un ami
            décrivant un coach concurrent, voir CLAUDE.md) : "a ride moves
            indoors when rain or wind passes your own limit" — remplace la
            constante plate unique SEVERE_WIND_THRESHOLD_KMH par un réglage
            par athlète. */}
        <WeatherPreferencesCard />

        {/* ── Autres modules ───────────────────────────────────────────
            Vie & Santé et Finances ne sont plus dans la nav principale
            (les métriques les plus utiles de Vie & Santé vivent maintenant
            dans Cyclisme > Vue d'ensemble) — les pages restent complètes
            et accessibles ici.
            ⚠️ Garage/Nutrition/Maison les ont rejoints ici — retour
            utilisateur (inspiré de Frive/Join) : "retirer Garage/Nutrition/
            Maison de la nav principale... ne garder que Cyclisme/Coach".
            Même patron, mêmes pages entièrement fonctionnelles, juste
            déplacées hors de la nav principale plutôt que retirées. */}
        <Card className="lc-card">
          <CardHeader className="pb-4">
            <CardTitle className="text-base font-semibold">Autres modules</CardTitle>
            <CardDescription className="text-sm">Toujours disponibles, juste hors de la navigation principale.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Link href="/garage" className="flex items-center gap-3 p-4 rounded-xl bg-muted/50 hover:bg-muted transition-colors group">
              <div className="w-9 h-9 rounded-lg bg-chart-4/10 flex items-center justify-center shrink-0">
                <Wrench className="w-4 h-4 text-chart-4" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium">Garage</p>
                <p className="text-xs text-muted-foreground">Matériel, chaînes et garde-robe cycliste.</p>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </Link>
            <Link href="/nutrition" className="flex items-center gap-3 p-4 rounded-xl bg-muted/50 hover:bg-muted transition-colors group">
              <div className="w-9 h-9 rounded-lg bg-chart-5/10 flex items-center justify-center shrink-0">
                <CookingPot className="w-4 h-4 text-chart-5" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium">Nutrition</p>
                <p className="text-xs text-muted-foreground">Plan alimentaire et livre de recettes.</p>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </Link>
            <Link href="/home-management" className="flex items-center gap-3 p-4 rounded-xl bg-muted/50 hover:bg-muted transition-colors group">
              <div className="w-9 h-9 rounded-lg bg-chart-1/10 flex items-center justify-center shrink-0">
                <Home className="w-4 h-4 text-chart-1" />
              </div>
              <div className="flex-1 flex items-center gap-2">
                <div>
                  <p className="text-sm font-medium">Maison</p>
                  <p className="text-xs text-muted-foreground">Tâches récurrentes et plantes.</p>
                </div>
                {overdueHome > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-xs font-bold flex items-center justify-center">
                    {overdueHome}
                  </span>
                )}
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors shrink-0" />
            </Link>
            <Link href="/lifestyle" className="flex items-center gap-3 p-4 rounded-xl bg-muted/50 hover:bg-muted transition-colors group">
              <div className="w-9 h-9 rounded-lg bg-chart-2/10 flex items-center justify-center shrink-0">
                <HeartPulse className="w-4 h-4 text-chart-2" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium">Vie &amp; Santé</p>
                <p className="text-xs text-muted-foreground">Objectifs bien-être, historique et analyse IA de récupération.</p>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </Link>
            <Link href="/finance" className="flex items-center gap-3 p-4 rounded-xl bg-muted/50 hover:bg-muted transition-colors group">
              <div className="w-9 h-9 rounded-lg bg-chart-3/10 flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4 text-chart-3" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium">Finances</p>
                <p className="text-xs text-muted-foreground">Budgets, dépenses et objectifs d&apos;épargne.</p>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </Link>
            <Link href="/methodology" className="flex items-center gap-3 p-4 rounded-xl bg-muted/50 hover:bg-muted transition-colors group">
              <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <BookOpenCheck className="w-4 h-4 text-primary" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium">Méthodologie &amp; sources</p>
                <p className="text-xs text-muted-foreground">Comment le coach IA décide, et sur quelles études il s&apos;appuie.</p>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </Link>
          </CardContent>
        </Card>

        {/* ── Données ──────────────────────────────────────────────── */}
        <DataExportCard />

        {/* ── Zone dangereuse ──────────────────────────────────────── */}
        <DangerZoneCard />
      </main>
    </div>
    </AuthGuard>
  )
}
