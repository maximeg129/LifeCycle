import { describe, it, expect } from 'vitest'
import { degreesToCompass, isSevereWeather, SEVERE_WIND_THRESHOLD_KMH, summarizeHourlyByDate, type WeatherForecast } from './weather'

function forecast(overrides: Partial<WeatherForecast> = {}): WeatherForecast {
  return {
    temperatureCelsius: 15,
    windSpeedKmh: 10,
    windDirectionDeg: 0,
    conditions: 'Ciel dégagé',
    weatherCode: 0,
    ...overrides,
  }
}

describe('degreesToCompass', () => {
  it('maps the 8 cardinal/intercardinal bearings', () => {
    expect(degreesToCompass(0)).toBe('Nord')
    expect(degreesToCompass(45)).toBe('Nord-Est')
    expect(degreesToCompass(90)).toBe('Est')
    expect(degreesToCompass(135)).toBe('Sud-Est')
    expect(degreesToCompass(180)).toBe('Sud')
    expect(degreesToCompass(225)).toBe('Sud-Ouest')
    expect(degreesToCompass(270)).toBe('Ouest')
    expect(degreesToCompass(315)).toBe('Nord-Ouest')
  })

  it('wraps 360 back to Nord', () => {
    expect(degreesToCompass(360)).toBe('Nord')
  })

  it('rounds to the nearest bearing', () => {
    expect(degreesToCompass(20)).toBe('Nord') // closer to 0 than 45
    expect(degreesToCompass(30)).toBe('Nord-Est') // closer to 45 than 0
  })

  it('handles negative degrees', () => {
    expect(degreesToCompass(-45)).toBe('Nord-Ouest')
  })
})

describe('isSevereWeather', () => {
  it('is false for calm, dry conditions', () => {
    expect(isSevereWeather(forecast())).toBe(false)
  })

  it('is true at or above the wind threshold, regardless of conditions', () => {
    expect(isSevereWeather(forecast({ windSpeedKmh: SEVERE_WIND_THRESHOLD_KMH }))).toBe(true)
    expect(isSevereWeather(forecast({ windSpeedKmh: SEVERE_WIND_THRESHOLD_KMH + 5 }))).toBe(true)
  })

  it('is false just under the wind threshold', () => {
    expect(isSevereWeather(forecast({ windSpeedKmh: SEVERE_WIND_THRESHOLD_KMH - 1 }))).toBe(false)
  })

  it('is true for heavy rain, heavy snow, and any thunderstorm code', () => {
    for (const code of [65, 75, 82, 95, 96, 99]) {
      expect(isSevereWeather(forecast({ weatherCode: code })), `code ${code}`).toBe(true)
    }
  })

  it('is false for light/moderate rain or plain fog — inconvenient, not unrideable', () => {
    for (const code of [45, 51, 61, 63, 71, 80]) {
      expect(isSevereWeather(forecast({ weatherCode: code })), `code ${code}`).toBe(false)
    }
  })

  it('never treats the error fallback as severe — no real data to judge', () => {
    expect(isSevereWeather(forecast({ windSpeedKmh: 100, weatherCode: 99, error: 'geocoding failed' }))).toBe(false)
  })

  it('honors a personalized wind limit instead of the flat default', () => {
    // A stricter athlete limit (20 km/h) flags wind that the default (40) would not.
    expect(isSevereWeather(forecast({ windSpeedKmh: 25 }), 20)).toBe(true)
    expect(isSevereWeather(forecast({ windSpeedKmh: 15 }), 20)).toBe(false)
    // A more permissive limit (60 km/h) tolerates wind the default would flag.
    expect(isSevereWeather(forecast({ windSpeedKmh: 45 }), 60)).toBe(false)
  })
})

describe('summarizeHourlyByDate', () => {
  // Deux jours, 3 heures chacun (06h/12h/18h) — assez pour tester
  // midi/max-vent/pire-code sans construire 48 points par jour.
  const times = [
    '2026-09-16T06:00', '2026-09-16T12:00', '2026-09-16T18:00',
    '2026-09-17T06:00', '2026-09-17T13:00', '2026-09-17T18:00',
  ]
  const temps = [8, 18, 14, 9, 20, 15]
  const winds = [5, 10, 35, 3, 8, 12]
  const codes = [0, 0, 65, 2, 2, 2]

  it('picks the temperature of the hour closest to noon, not the first hour of the day', () => {
    const [day1] = summarizeHourlyByDate(times, temps, winds, codes, ['2026-09-16'])
    expect(day1.temperatureCelsius).toBe(18) // 12h00, pas 06h00 (8°) ni 18h00 (14°)
  })

  it('finds the closest-to-noon hour even when none is exactly 12:00', () => {
    const [day2] = summarizeHourlyByDate(times, temps, winds, codes, ['2026-09-17'])
    expect(day2.temperatureCelsius).toBe(20) // 13h00 est la plus proche de midi ce jour-là
  })

  it("uses the day's MAX wind speed, never just the noon hour's value", () => {
    const [day1] = summarizeHourlyByDate(times, temps, winds, codes, ['2026-09-16'])
    expect(day1.windSpeedKmh).toBe(35) // 18h00, bien au-dessus des 10 km/h de midi
  })

  it("uses the day's MOST SEVERE weather code, never just the noon hour's", () => {
    const [day1] = summarizeHourlyByDate(times, temps, winds, codes, ['2026-09-16'])
    expect(day1.weatherCode).toBe(65) // pluie forte à 18h00, alors que midi était dégagé (0)
    expect(day1.conditions).toBe('Pluie forte')
  })

  it('omits a requested date entirely when no hour of the feed falls on it — never an invented entry', () => {
    const result = summarizeHourlyByDate(times, temps, winds, codes, ['2026-10-01'])
    expect(result).toEqual([])
  })

  it('returns one entry per requested date, in the order requested, each independently summarized', () => {
    const result = summarizeHourlyByDate(times, temps, winds, codes, ['2026-09-17', '2026-09-16'])
    expect(result.map((d) => d.date)).toEqual(['2026-09-17', '2026-09-16'])
    expect(result[0].windSpeedKmh).toBe(12)
    expect(result[1].windSpeedKmh).toBe(35)
  })
})
