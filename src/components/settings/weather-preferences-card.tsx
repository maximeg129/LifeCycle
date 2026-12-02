"use client"

// Seuil personnel de vent au-delà duquel une sortie proposée par le coach
// IA bascule en home trainer — "a ride moves indoors when rain or wind
// passes your own limit" (texte d'un ami décrivant un coach concurrent,
// voir CLAUDE.md). SEVERE_WIND_THRESHOLD_KMH (ai/weather.ts, 40 km/h) reste
// le défaut appliqué tant que ce champ est vide — comportement inchangé
// pour qui ne touche jamais cette carte.
//
// Lieu habituel — chantier "plan préparé d'avance + ajustement quotidien" :
// le nouvel ajustement quotidien de la fenêtre glissante (rolling-window-
// adjustment-flow.ts, voir use-training-plan.ts) a besoin d'une météo
// réelle sur les 7 prochains jours, mais aucun lieu persisté n'existait
// nulle part dans l'app avant ce champ. Absent = ce signal météo est
// simplement omis de l'ajustement quotidien (jamais un lieu deviné).

import React, { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Wind, Loader2, Save } from 'lucide-react'
import { useWeatherPreferences } from '@/components/cycling/use-weather-preferences'
import { SEVERE_WIND_THRESHOLD_KMH } from '@/ai/weather'
import { useToast } from '@/hooks/use-toast'

export function WeatherPreferencesCard() {
  const { data, setPreferences } = useWeatherPreferences()
  const { toast } = useToast()
  const [value, setValue] = useState<string>('')
  const [location, setLocation] = useState<string>('')
  const [isSaving, setIsSaving] = useState(false)

  // État local optimiste resynchronisé depuis Firestore une fois chargé —
  // même raison que LanguageCard : éviter qu'un champ contrôlé reste vide
  // le temps du premier snapshot.
  useEffect(() => {
    setValue(data?.windLimitKmh != null ? String(data.windLimitKmh) : '')
  }, [data?.windLimitKmh])
  useEffect(() => {
    setLocation(data?.homeLocation ?? '')
  }, [data?.homeLocation])

  const handleSave = async () => {
    const parsed = value.trim() === '' ? undefined : Number(value)
    if (parsed !== undefined && (!Number.isFinite(parsed) || parsed <= 0)) {
      toast({ variant: 'destructive', title: 'Valeur invalide', description: 'Entrez un nombre positif de km/h.' })
      return
    }
    setIsSaving(true)
    await setPreferences({ windLimitKmh: parsed, homeLocation: location.trim() === '' ? undefined : location.trim() })
    setIsSaving(false)
    toast({ title: 'Préférence météo enregistrée' })
  }

  return (
    <Card className="lc-card">
      <CardHeader className="pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-sky-500/10 rounded-lg flex items-center justify-center">
            <Wind className="w-5 h-5 text-sky-500" />
          </div>
          <div>
            <CardTitle className="text-base font-semibold">Limite de vent</CardTitle>
            <CardDescription className="text-sm">
              Au-delà de ce seuil, le coach IA propose une séance home trainer plutôt qu&apos;en extérieur.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-end gap-3">
          <div className="space-y-2 flex-1 max-w-[160px]">
            <Label htmlFor="windLimitKmh">Vent (km/h)</Label>
            <Input
              id="windLimitKmh"
              type="number"
              min={1}
              placeholder={String(SEVERE_WIND_THRESHOLD_KMH)}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <Button onClick={handleSave} disabled={isSaving} size="sm" className="gap-2">
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Enregistrer
          </Button>
        </div>
        <div className="space-y-2">
          <Label htmlFor="homeLocation">Lieu habituel</Label>
          <Input
            id="homeLocation"
            placeholder="Ex. Lyon, France"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Utilisé pour la météo réelle des 7 prochains jours, qui alimente l&apos;ajustement quotidien du plan.
          </p>
        </div>
      </CardContent>
    </Card>
  )
}
