// Real-weather fetch shared by the AI flows that need it — extracted from
// cycling-outfit-recommendation-flow.ts (the first flow to need real
// forecast data) so dailyWorkoutRecommendation can reuse the exact same
// geocoding/Open-Meteo logic rather than re-implementing it, when the
// athlete provides a ride location/time for wind-aware routing advice.
// No API key needed (Open-Meteo is free/keyless).

export interface WeatherForecast {
  temperatureCelsius: number
  windSpeedKmh: number
  /** Meteorological convention — the compass bearing the wind is blowing FROM (0=N, 90=E, 180=S, 270=W), not the direction it's heading toward. */
  windDirectionDeg: number
  conditions: string
  /** Raw Open-Meteo weather code behind `conditions` — kept alongside the French label so severity checks (isSevereWeather) can match on the stable numeric code rather than string-matching a label that could change. Absent only on the error fallback, where there's no real code to report. */
  weatherCode?: number
  error?: string
}

const WEATHER_CODES: Record<number, string> = {
  0: 'Ciel dégagé',
  1: 'Principalement dégagé', 2: 'Partiellement nuageux', 3: 'Couvert',
  45: 'Brouillard', 48: 'Brouillard givrant',
  51: 'Bruine légère', 53: 'Bruine modérée', 55: 'Bruine dense',
  61: 'Pluie faible', 63: 'Pluie modérée', 65: 'Pluie forte',
  71: 'Neige faible', 73: 'Neige modérée', 75: 'Neige forte',
  80: 'Averses légères', 81: 'Averses modérées', 82: 'Averses violentes',
  95: 'Orage léger', 96: 'Orage avec grêle', 99: 'Orage violent',
}

/** Fetches the real weather forecast for a location and date/time via Open-Meteo. Never throws — returns a fallback with `error` set on any failure, so a caller can skip using the data rather than trusting placeholder numbers. */
export async function fetchWeatherForecast(location: string, dateTime: string): Promise<WeatherForecast> {
  try {
    let lat: number, lon: number

    // 1. Geocoding
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=fr&format=json`
    const geoRes = await fetch(geoUrl)
    const geoData = await geoRes.json()

    if (!geoData.results || geoData.results.length === 0) {
      // Fallback if coordinates are provided directly
      const coords = location.split(',').map((c: string) => parseFloat(c.trim()))
      if (coords.length === 2 && !isNaN(coords[0])) {
        [lat, lon] = coords
      } else {
        throw new Error('Location not found')
      }
    } else {
      lat = geoData.results[0].latitude
      lon = geoData.results[0].longitude
    }

    // 2. Weather Forecast
    const date = new Date(dateTime)
    const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,weathercode,windspeed_10m,winddirection_10m&forecast_days=14`
    const weatherRes = await fetch(forecastUrl)
    const weatherData = await weatherRes.json()

    // Find the closest hour
    const targetTime = date.toISOString().slice(0, 13) + ':00'
    const timeIndex = weatherData.hourly.time.findIndex((t: string) => t.startsWith(targetTime.slice(0, 13)))
    const safeIndex = timeIndex === -1 ? 0 : timeIndex

    return {
      temperatureCelsius: weatherData.hourly.temperature_2m[safeIndex],
      windSpeedKmh: weatherData.hourly.windspeed_10m[safeIndex],
      windDirectionDeg: weatherData.hourly.winddirection_10m[safeIndex],
      conditions: WEATHER_CODES[weatherData.hourly.weathercode[safeIndex]] || 'Conditions variables',
      weatherCode: weatherData.hourly.weathercode[safeIndex],
    }
  } catch (e) {
    return {
      temperatureCelsius: 15,
      windSpeedKmh: 10,
      windDirectionDeg: 0,
      conditions: 'Erreur lors de la récupération des données réelles',
      error: e instanceof Error ? e.message : String(e),
    }
  }
}

const COMPASS_LABELS = ['Nord', 'Nord-Est', 'Est', 'Sud-Est', 'Sud', 'Sud-Ouest', 'Ouest', 'Nord-Ouest']

/** 8-point compass label (French) for a meteorological wind-direction bearing in degrees. */
export function degreesToCompass(deg: number): string {
  const normalized = ((deg % 360) + 360) % 360
  const index = Math.round(normalized / 45) % 8
  return COMPASS_LABELS[index]
}

// ── "Météo dégradée → home trainer" — retour utilisateur : "si le temps est
// vraiment dégradée, trop de pluie, trop de vent, l'IA pourrait proposer une
// alternative adaptée pour home trainer". Seuils déterministes en code
// (jamais laissés à l'appréciation du modèle — même principe que
// WIND_ADVICE_THRESHOLD_KMH dans daily-workout-recommendation-flow.ts, qui
// décide déjà si le vent "mérite" un conseil de direction) : dailyWorkout-
// RecommendationFlow lit ce verdict et instruit explicitement le modèle de
// basculer la séance en indoor plutôt que de le lui laisser deviner depuis
// les chiffres bruts.
export const SEVERE_WIND_THRESHOLD_KMH = 40

/** Open-Meteo weather codes considered too degraded for an outdoor ride: heavy/violent rain or snow, any thunderstorm. Moderate rain/snow and plain fog are left out — inconvenient, not unsafe/unrideable on their own. */
const SEVERE_WEATHER_CODES = new Set([65, 75, 82, 95, 96, 99])

/**
 * True when the forecast is bad enough that an outdoor ride should be
 * swapped for an indoor/home-trainer alternative — wind at or above
 * `windLimitKmh`, or a weather code for heavy rain/snow/thunderstorm. Never
 * guesses off an error fallback (no real data to judge).
 *
 * `windLimitKmh` defaults to SEVERE_WIND_THRESHOLD_KMH but can be overridden
 * per athlete — "a ride moves indoors when rain or wind passes your own
 * limit" (texte d'un ami décrivant un coach concurrent, voir CLAUDE.md) —
 * the flat app-wide constant simply wasn't personal before this.
 */
export function isSevereWeather(forecast: WeatherForecast, windLimitKmh: number = SEVERE_WIND_THRESHOLD_KMH): boolean {
  if (forecast.error) return false
  if (forecast.windSpeedKmh >= windLimitKmh) return true
  return forecast.weatherCode != null && SEVERE_WEATHER_CODES.has(forecast.weatherCode)
}

// ── Prévision réelle sur plusieurs jours — ajustement quotidien de la
// fenêtre glissante (chantier "plan préparé d'avance + ajustement
// quotidien", voir training-plan-types.ts/rolling-window-adjustment-flow.ts)
// ────────────────────────────────────────────────────────────────────────
//
// `fetchWeatherForecast` ne donne qu'UN point dans le temps par appel —
// refaire 7 appels (un par jour de la fenêtre glissante) géocoderait le
// même lieu 7 fois pour rien. Open-Meteo renvoie déjà jusqu'à 14 jours
// d'horaire en UN seul appel ; il suffit de regrouper ces heures par jour.

export interface DailyWeatherForecast {
  date: string // yyyy-MM-dd
  temperatureCelsius: number
  windSpeedKmh: number
  conditions: string
  weatherCode?: number
}

/**
 * Sévérité décroissante (index 0 = le plus sévère) — même liste que
 * SEVERE_WEATHER_CODES pour la moitié haute, complétée pour départager
 * N'IMPORTE QUELLE paire de codes rencontrés sur une même journée.
 * Convention produit, pas une échelle météorologique officielle — juste un
 * ordre déterministe pour "quel code représente le mieux cette journée".
 */
const CODE_SEVERITY_ORDER = [99, 96, 95, 82, 75, 65, 81, 73, 63, 80, 71, 61, 55, 53, 51, 48, 45, 3, 2, 1, 0]
function codeSeverityRank(code: number): number {
  const i = CODE_SEVERITY_ORDER.indexOf(code)
  return i === -1 ? CODE_SEVERITY_ORDER.length : i
}

/**
 * Réduit un flux Open-Meteo horaire (déjà fetché, un seul appel pour
 * TOUTES les dates) à un résumé par jour — pure, testée séparément de
 * l'orchestration réseau de fetchWeatherForecastDays ci-dessous.
 * Température = l'heure la plus proche de midi (représentative de la
 * journée) ; vent = le MAX horaire du jour (jamais seulement midi — un jour
 * calme à midi peut être très venteux le matin/soir, et c'est le pire
 * moment qui doit dicter une bascule home trainer) ; code météo = le PLUS
 * SÉVÈRE de la journée (même raisonnement — une pluie forte en fin de
 * journée ne doit jamais être masquée par un ciel dégagé à midi). Une date
 * demandée absente du flux (hors de la fenêtre forecast_days, ou aucune
 * heure trouvée) est simplement omise du résultat — jamais une entrée
 * inventée.
 */
export function summarizeHourlyByDate(
  times: string[],
  temperatures: number[],
  windSpeeds: number[],
  weatherCodes: number[],
  dateIsos: string[]
): DailyWeatherForecast[] {
  const results: DailyWeatherForecast[] = []
  for (const date of dateIsos) {
    const indexes = times.map((t, i) => (t.startsWith(date) ? i : -1)).filter((i) => i !== -1)
    if (indexes.length === 0) continue

    let noonIndex = indexes[0]
    let bestNoonDiff = Infinity
    for (const i of indexes) {
      const hour = Number(times[i].slice(11, 13))
      const diff = Math.abs(hour - 12)
      if (diff < bestNoonDiff) {
        bestNoonDiff = diff
        noonIndex = i
      }
    }

    const maxWind = Math.max(...indexes.map((i) => windSpeeds[i]))
    const worstCode = indexes.map((i) => weatherCodes[i]).sort((a, b) => codeSeverityRank(a) - codeSeverityRank(b))[0]

    results.push({
      date,
      temperatureCelsius: temperatures[noonIndex],
      windSpeedKmh: maxWind,
      conditions: WEATHER_CODES[worstCode] || 'Conditions variables',
      weatherCode: worstCode,
    })
  }
  return results
}

/**
 * Prévision réelle PAR JOUR pour jusqu'à 7-14 dates (la limite
 * forecast_days d'Open-Meteo) — UN SEUL géocodage + UN SEUL appel horaire,
 * partagés par toutes les dates plutôt qu'un aller-retour réseau par jour.
 * Ne lève jamais — un lieu introuvable ou un échec réseau renvoie un
 * tableau vide (jamais une météo inventée) ; l'appelant traite alors ça
 * comme "pas de signal météo" plutôt que comme une erreur bloquante.
 */
export async function fetchWeatherForecastDays(location: string, dateIsos: string[]): Promise<DailyWeatherForecast[]> {
  try {
    let lat: number, lon: number

    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=fr&format=json`
    const geoRes = await fetch(geoUrl)
    const geoData = await geoRes.json()

    if (!geoData.results || geoData.results.length === 0) {
      const coords = location.split(',').map((c: string) => parseFloat(c.trim()))
      if (coords.length === 2 && !isNaN(coords[0])) {
        [lat, lon] = coords
      } else {
        return []
      }
    } else {
      lat = geoData.results[0].latitude
      lon = geoData.results[0].longitude
    }

    const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,weathercode,windspeed_10m&forecast_days=14`
    const weatherRes = await fetch(forecastUrl)
    const weatherData = await weatherRes.json()

    return summarizeHourlyByDate(
      weatherData.hourly.time,
      weatherData.hourly.temperature_2m,
      weatherData.hourly.windspeed_10m,
      weatherData.hourly.weathercode,
      dateIsos
    )
  } catch {
    return []
  }
}
