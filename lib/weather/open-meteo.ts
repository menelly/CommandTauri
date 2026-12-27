/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren, Ace & Lumen (Gemini 4 Neon)
 *
 * Open-Meteo weather & barometric pressure auto-fill (CHA-857).
 *
 * Privacy & design rules:
 *   - Pure module: zero "@/" imports, so scripts/run-goldens.mjs runs it directly in Node.
 *   - Off by default in UI; no GPS; no API key; no account.
 *   - Only the city/ZIP query (for geocoding) and rounded coordinates (for forecast)
 *     are sent to Open-Meteo. No health data ever leaves the device.
 *   - Never assumes any trigger or symptom relationship; reports values and
 *     24-hour changes plainly so the user's own entries show what matters to them.
 */

export interface WeatherLocation {
  query: string
  label: string
  latitude: number
  longitude: number
  timezone?: string
}

export type TemperatureUnit = 'F' | 'C'

export interface WeatherAutoFillPrefs {
  enabled: boolean
  locationQuery: string
  resolvedLocation: WeatherLocation | null
  unit: TemperatureUnit
}

export const DEFAULT_WEATHER_AUTOFILL_PREFS: WeatherAutoFillPrefs = {
  enabled: false,
  locationQuery: '',
  resolvedLocation: null,
  unit: 'F',
}

export interface WeatherSnapshot {
  source: 'open-meteo'
  fetchedAt: string
  date: string
  locationLabel: string
  temperatureC: number | null
  temperatureF: number | null
  feelsLikeC: number | null
  feelsLikeF: number | null
  humidityPct: number | null
  pressureHpa: number | null
  pressureInHg: number | null
  weatherCode: number | null
  conditionLabel: string | null
  deltaTempC: number | null
  deltaTempF: number | null
  deltaFeelsLikeC: number | null
  deltaFeelsLikeF: number | null
  deltaHumidityPct: number | null
  deltaPressureHpa: number | null
  deltaPressureInHg: number | null
  yesterdayMissing?: boolean
}

export type WeatherFetchResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; offline?: boolean }

export const OPEN_METEO_GEOCODE_BASE = 'https://geocoding-api.open-meteo.com/v1/search'
export const OPEN_METEO_FORECAST_BASE = 'https://api.open-meteo.com/v1/forecast'

const HPA_TO_INHG = 0.0295299830714

// 🏔️ pressure_msl = pressure as weather reports give it, corrected to sea level. The raw kind (surface_pressure)
// drops with altitude, so in Denver every day would read around 830 hPa and get called "Low Pressure".

export function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

export function round1(v: number): number {
  return Math.round(v * 10) / 10
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100
}

export function cToF(c: number): number {
  return round1((c * 9) / 5 + 32)
}

export function hpaToInHg(hpa: number): number {
  return round2(hpa * HPA_TO_INHG)
}

/** Exact difference (today - yesterday), or null if either side is missing. Never invents 0. */
export function safeDelta(
  today: number | null | undefined,
  yesterday: number | null | undefined,
  decimals: 1 | 2 = 1,
): number | null {
  if (!isFiniteNumber(today) || !isFiniteNumber(yesterday)) return null
  const diff = today - yesterday
  return decimals === 2 ? round2(diff) : round1(diff)
}

/** Plain-English WMO weather interpretation codes used by Open-Meteo. */
export function wmoCodeToLabel(code: number | null | undefined): string | null {
  if (!isFiniteNumber(code)) return null
  if (code === 0) return 'Clear'
  if (code === 1) return 'Mainly clear'
  if (code === 2) return 'Partly cloudy'
  if (code === 3) return 'Overcast'
  if (code === 45 || code === 48) return 'Fog'
  if (code >= 51 && code <= 57) return 'Drizzle'
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'Rain'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'Snow'
  if (code >= 95 && code <= 99) return 'Thunderstorm'
  return 'Mixed conditions'
}

/**
 * Pure descriptive weather-chip suggestions matching app/weather-environment/weather-types.ts.
 * Describes conditions only — never implies a trigger or health effect.
 */
export function suggestWeatherTypes(snapshot: WeatherSnapshot): string[] {
  const tags: string[] = []
  const add = (t: string) => {
    if (!tags.includes(t)) tags.push(t)
  }

  const code = snapshot.weatherCode
  if (isFiniteNumber(code)) {
    if (code === 0 || code === 1) add('Sunny')
    else if (code === 2 || code === 3 || code === 45 || code === 48) add('Cloudy')
    else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) add('Rainy')
    else if ((code >= 71 && code <= 77) || code === 85 || code === 86) add('Snowy')
    else if (code >= 95 && code <= 99) {
      add('Stormy')
      add('Rainy')
    }
  }

  if (isFiniteNumber(snapshot.humidityPct)) {
    if (snapshot.humidityPct >= 70) add('Humid')
    else if (snapshot.humidityPct <= 30) add('Dry')
  }

  if (isFiniteNumber(snapshot.deltaPressureHpa) && Math.abs(snapshot.deltaPressureHpa) >= 5) {
    add('Pressure Swings')
  } else if (isFiniteNumber(snapshot.pressureHpa)) {
    if (snapshot.pressureHpa >= 1022) add('High Pressure')
    else if (snapshot.pressureHpa <= 1005) add('Low Pressure')
  }

  return tags
}

export interface OpenMeteoForecastPayload {
  current?: {
    time?: string
    temperature_2m?: number | null
    apparent_temperature?: number | null
    relative_humidity_2m?: number | null
    pressure_msl?: number | null
    weather_code?: number | null
  }
  hourly?: {
    time?: string[]
    temperature_2m?: Array<number | null>
    apparent_temperature?: Array<number | null>
    relative_humidity_2m?: Array<number | null>
    pressure_msl?: Array<number | null>
    weather_code?: Array<number | null>
  }
}

/**
 * Given an ISO local timestamp like "2026-12-24T09:15", compute the matching hour key
 * 24 hours earlier ("2026-12-23T09:00"). Pure calendar math, no timezone drift.
 */
export function previousDaySameHourKey(isoLocal: string | undefined): string | null {
  if (!isoLocal || typeof isoLocal !== 'string') return null
  const m = isoLocal.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2})/)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const hour = m[4]
  const d = new Date(Date.UTC(year, month - 1, day - 1))
  if (Number.isNaN(d.getTime())) return null
  const y = d.getUTCFullYear()
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0')
  const da = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${mo}-${da}T${hour}:00`
}

/**
 * Pure builder: converts an Open-Meteo forecast response (with past_days=1) into a
 * WeatherSnapshot with exact 24-hour deltas and safe handling of any missing fields.
 */
export function buildWeatherSnapshot(
  payload: OpenMeteoForecastPayload,
  locationLabel: string,
  fetchedAtIso: string,
): WeatherSnapshot {
  const cur = payload.current || {}
  const hourly = payload.hourly || {}
  const times = Array.isArray(hourly.time) ? hourly.time : []

  const curTime = typeof cur.time === 'string' ? cur.time : times[times.length - 1]
  const datePart = curTime && /^\d{4}-\d{2}-\d{2}/.test(curTime)
    ? curTime.slice(0, 10)
    : fetchedAtIso.slice(0, 10)

  const tempC = isFiniteNumber(cur.temperature_2m) ? round1(cur.temperature_2m) : null
  const feelsC = isFiniteNumber(cur.apparent_temperature) ? round1(cur.apparent_temperature) : null
  const hum = isFiniteNumber(cur.relative_humidity_2m) ? round1(cur.relative_humidity_2m) : null
  const presHpa = isFiniteNumber(cur.pressure_msl) ? round1(cur.pressure_msl) : null
  const wmo = isFiniteNumber(cur.weather_code) ? cur.weather_code : null

  const tempF = tempC !== null ? cToF(tempC) : null
  const feelsF = feelsC !== null ? cToF(feelsC) : null
  const presInHg = presHpa !== null ? hpaToInHg(presHpa) : null

  // Match yesterday at the exact same local hour from hourly arrays.
  const yKey = previousDaySameHourKey(curTime)
  const yIdx = yKey ? times.indexOf(yKey) : -1

  const yTempC = yIdx >= 0 && isFiniteNumber(hourly.temperature_2m?.[yIdx])
    ? round1(hourly.temperature_2m![yIdx] as number)
    : null
  const yFeelsC = yIdx >= 0 && isFiniteNumber(hourly.apparent_temperature?.[yIdx])
    ? round1(hourly.apparent_temperature![yIdx] as number)
    : null
  const yHum = yIdx >= 0 && isFiniteNumber(hourly.relative_humidity_2m?.[yIdx])
    ? round1(hourly.relative_humidity_2m![yIdx] as number)
    : null
  const yPresHpa = yIdx >= 0 && isFiniteNumber(hourly.pressure_msl?.[yIdx])
    ? round1(hourly.pressure_msl![yIdx] as number)
    : null

  const yTempF = yTempC !== null ? cToF(yTempC) : null
  const yFeelsF = yFeelsC !== null ? cToF(yFeelsC) : null
  const yPresInHg = yPresHpa !== null ? hpaToInHg(yPresHpa) : null

  const yesterdayMissing =
    yTempC === null && yFeelsC === null && yHum === null && yPresHpa === null

  return {
    source: 'open-meteo',
    fetchedAt: fetchedAtIso,
    date: datePart,
    locationLabel,
    temperatureC: tempC,
    temperatureF: tempF,
    feelsLikeC: feelsC,
    feelsLikeF: feelsF,
    humidityPct: hum,
    pressureHpa: presHpa,
    pressureInHg: presInHg,
    weatherCode: wmo,
    conditionLabel: wmoCodeToLabel(wmo),
    deltaTempC: safeDelta(tempC, yTempC, 1),
    deltaTempF: safeDelta(tempF, yTempF, 1),
    deltaFeelsLikeC: safeDelta(feelsC, yFeelsC, 1),
    deltaFeelsLikeF: safeDelta(feelsF, yFeelsF, 1),
    deltaHumidityPct: safeDelta(hum, yHum, 1),
    deltaPressureHpa: safeDelta(presHpa, yPresHpa, 1),
    deltaPressureInHg: safeDelta(presInHg, yPresInHg, 2),
    yesterdayMissing: yesterdayMissing || undefined,
  }
}

/** Format a signed 24-hour delta clearly for both sighted and screen-reader users. */
export function formatSignedDelta(
  value: number | null | undefined,
  unit: string,
  decimals: 0 | 1 | 2 = 1,
): string {
  if (!isFiniteNumber(value)) return 'no yesterday reading'
  const abs = Math.abs(value).toFixed(decimals)
  if (value > 0) return `+${abs}${unit} vs yesterday`
  if (value < 0) return `-${abs}${unit} vs yesterday`
  return `0${decimals > 0 ? '.' + '0'.repeat(decimals) : ''}${unit} vs yesterday`
}

/** Plain-language summary line suitable for notes or screen-reader summaries. */
export function formatWeatherSummary(
  snapshot: WeatherSnapshot,
  unit: TemperatureUnit = 'F',
): string {
  const parts: string[] = []
  const temp = unit === 'F' ? snapshot.temperatureF : snapshot.temperatureC
  const dTemp = unit === 'F' ? snapshot.deltaTempF : snapshot.deltaTempC
  const feels = unit === 'F' ? snapshot.feelsLikeF : snapshot.feelsLikeC
  const dFeels = unit === 'F' ? snapshot.deltaFeelsLikeF : snapshot.deltaFeelsLikeC
  const deg = unit === 'F' ? '°F' : '°C'

  if (snapshot.conditionLabel) parts.push(snapshot.conditionLabel)
  if (isFiniteNumber(temp)) {
    const dStr = isFiniteNumber(dTemp) ? ` (${formatSignedDelta(dTemp, deg, 1)})` : ''
    parts.push(`${temp}${deg}${dStr}`)
  }
  if (isFiniteNumber(feels)) {
    const dStr = isFiniteNumber(dFeels) ? ` (${formatSignedDelta(dFeels, deg, 1)})` : ''
    parts.push(`feels like ${feels}${deg}${dStr}`)
  }
  if (isFiniteNumber(snapshot.humidityPct)) {
    const dStr = isFiniteNumber(snapshot.deltaHumidityPct)
      ? ` (${formatSignedDelta(snapshot.deltaHumidityPct, '%', 0)})`
      : ''
    parts.push(`humidity ${Math.round(snapshot.humidityPct)}%${dStr}`)
  }
  if (isFiniteNumber(snapshot.pressureHpa)) {
    const inHgPart = isFiniteNumber(snapshot.pressureInHg) ? ` / ${snapshot.pressureInHg} inHg` : ''
    const dStr = isFiniteNumber(snapshot.deltaPressureHpa)
      ? ` (${formatSignedDelta(snapshot.deltaPressureHpa, ' hPa', 1)})`
      : ''
    parts.push(`pressure ${snapshot.pressureHpa} hPa${inHgPart}${dStr}`)
  }

  return parts.length > 0 ? parts.join(' • ') : 'Weather readings unavailable'
}

/**
 * True when an entry's free-text description is an exact copy of its structured
 * weather summary (either °F or °C), so cards don't print the same readings twice.
 */
export function isDuplicateWeatherSummary(
  description: string | null | undefined,
  metrics: WeatherSnapshot | null | undefined,
): boolean {
  const trimmed = typeof description === 'string' ? description.trim() : ''
  if (!trimmed || !metrics) return false
  return (
    trimmed === formatWeatherSummary(metrics, 'F') ||
    trimmed === formatWeatherSummary(metrics, 'C')
  )
}

export type FetchLike = (input: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  json: () => Promise<any>
}>

function classifyNetworkError(err: unknown): { error: string; offline: boolean } {
  const msg = err instanceof Error ? err.message : String(err || '')
  const lower = msg.toLowerCase()
  if (
    lower.includes('abort') ||
    lower.includes('timeout') ||
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused')
  ) {
    return {
      error: 'Could not reach Open-Meteo (no connection or timed out). You can still log weather manually.',
      offline: true,
    }
  }
  return {
    error: msg || 'Weather lookup failed. You can still log weather manually.',
    offline: false,
  }
}

/** Resolve a user-typed city or postal/ZIP code via Open-Meteo Geocoding API (no key, no GPS). */
export async function geocodeLocation(
  rawQuery: string,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<WeatherFetchResult<WeatherLocation[]>> {
  const query = rawQuery.trim()
  if (!query) {
    return { ok: false, error: 'Type a city name or ZIP/postal code first.' }
  }

  const url = `${OPEN_METEO_GEOCODE_BASE}?name=${encodeURIComponent(query)}&count=5&language=en&format=json`
  try {
    const res = await fetchFn(url)
    if (!res.ok) {
      return {
        ok: false,
        error: `Open-Meteo geocoding returned status ${res.status}. Try again later or log manually.`,
      }
    }
    const data = await res.json()
    const results = Array.isArray(data?.results) ? data.results : []
    if (results.length === 0) {
      return {
        ok: false,
        error: `No matching place found for "${query}". Try a nearby city name or ZIP code.`,
      }
    }
    const locations: WeatherLocation[] = results
      .filter((r: any) => isFiniteNumber(r?.latitude) && isFiniteNumber(r?.longitude))
      .map((r: any) => {
        const labelParts = [r.name, r.admin1, r.country_code || r.country].filter(Boolean)
        return {
          query,
          label: labelParts.join(', '),
          // Round to 2 decimals (~1 km) so requests stay coarse by default.
          latitude: round2(r.latitude),
          longitude: round2(r.longitude),
          timezone: typeof r.timezone === 'string' ? r.timezone : undefined,
        }
      })

    if (locations.length === 0) {
      return { ok: false, error: `No valid coordinates returned for "${query}".` }
    }
    return { ok: true, data: locations }
  } catch (err) {
    const info = classifyNetworkError(err)
    return { ok: false, error: info.error, offline: info.offline }
  }
}

/** Fetch current weather + yesterday's same-hour reading in a single Open-Meteo call. */
export async function fetchWeatherSnapshot(
  location: WeatherLocation,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
  nowIso: string = new Date().toISOString(),
): Promise<WeatherFetchResult<WeatherSnapshot>> {
  const lat = round2(location.latitude)
  const lon = round2(location.longitude)
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,pressure_msl,weather_code',
    hourly: 'temperature_2m,apparent_temperature,relative_humidity_2m,pressure_msl,weather_code',
    past_days: '1',
    forecast_days: '1',
    timezone: location.timezone || 'auto',
  })
  const url = `${OPEN_METEO_FORECAST_BASE}?${params.toString()}`

  try {
    const res = await fetchFn(url)
    if (!res.ok) {
      return {
        ok: false,
        error: `Open-Meteo returned status ${res.status}. You can still log weather manually.`,
      }
    }
    const payload: OpenMeteoForecastPayload = await res.json()
    if (!payload || typeof payload !== 'object' || (!payload.current && !payload.hourly)) {
      return {
        ok: false,
        error: 'Open-Meteo returned an unexpected response. You can still log weather manually.',
      }
    }
    const snapshot = buildWeatherSnapshot(payload, location.label, nowIso)
    return { ok: true, data: snapshot }
  } catch (err) {
    const info = classifyNetworkError(err)
    return { ok: false, error: info.error, offline: info.offline }
  }
}
