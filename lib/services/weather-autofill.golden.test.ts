/*
 * Golden tests for lib/weather/open-meteo.ts (CHA-857).
 * Covers:
 *   1. Exact 24-hour changes since yesterday (temp, feels-like, humidity, pressure hPa/inHg)
 *   2. Calendar boundary rollover (e.g. Jan 1 -> Dec 31)
 *   3. Missing data (missing yesterday or partial current fields never invent 0)
 *   4. No network / offline / HTTP errors / empty query / malformed payload
 *   5. Opt-in default OFF + coarse coordinate rounding + neutral descriptive tags
 */

import {
  DEFAULT_WEATHER_AUTOFILL_PREFS,
  buildWeatherSnapshot,
  cToF,
  fetchWeatherSnapshot,
  formatSignedDelta,
  formatWeatherSummary,
  geocodeLocation,
  hpaToInHg,
  isDuplicateWeatherSummary,
  previousDaySameHourKey,
  safeDelta,
  suggestWeatherTypes,
  type FetchLike,
  type OpenMeteoForecastPayload,
} from '../weather/open-meteo'

let passed = 0
let failed = 0

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++
    console.log(`  PASS: ${name}`)
  } else {
    failed++
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

async function run() {
  console.log('\n[weather-autofill.golden.test.ts]')

  // 1. Default preferences are strictly OFF (opt-in)
  check('default autofill is OFF', DEFAULT_WEATHER_AUTOFILL_PREFS.enabled === false)
  check('default location is null', DEFAULT_WEATHER_AUTOFILL_PREFS.resolvedLocation === null)

  // 2. Unit conversions & calendar rollover
  check('0°C = 32°F', cToF(0) === 32)
  check('20°C = 68°F', cToF(20) === 68)
  check('1013.25 hPa ≈ 29.92 inHg', hpaToInHg(1013.25) === 29.92)
  check('same-hour previous day normal', previousDaySameHourKey('2026-12-24T09:15') === '2026-12-23T09:00')
  check('same-hour previous day crosses year boundary', previousDaySameHourKey('2026-01-01T00:45') === '2025-12-31T00:00')
  check('safeDelta returns null when yesterday is null (never 0)', safeDelta(1010, null) === null)
  check('safeDelta returns null when today is null', safeDelta(null, 1010) === null)

  // 3. Exact 24-hour deltas on a complete Open-Meteo payload
  const fullPayload: OpenMeteoForecastPayload = {
    current: {
      time: '2026-12-24T09:15',
      temperature_2m: 15.0,
      apparent_temperature: 14.0,
      relative_humidity_2m: 78,
      pressure_msl: 1008.2,
      weather_code: 61,
    },
    hourly: {
      time: ['2026-12-23T08:00', '2026-12-23T09:00', '2026-12-24T09:00'],
      temperature_2m: [19.0, 20.0, 15.0],
      apparent_temperature: [19.0, 20.0, 14.0],
      relative_humidity_2m: [60, 62, 78],
      pressure_msl: [1017.0, 1016.4, 1008.2],
      weather_code: [1, 1, 61],
    },
  }
  const snap = buildWeatherSnapshot(fullPayload, 'Denver, Colorado, US', '2026-12-24T14:15:00Z')
  check('snapshot date matches local date', snap.date === '2026-12-24')
  check('snapshot temperatureC = 15', snap.temperatureC === 15)
  check('snapshot temperatureF = 59', snap.temperatureF === 59)
  check('snapshot deltaTempC = -5.0', snap.deltaTempC === -5)
  check('snapshot deltaTempF = -9.0', snap.deltaTempF === -9)
  check('snapshot deltaFeelsLikeC = -6.0', snap.deltaFeelsLikeC === -6)
  check('snapshot deltaHumidityPct = +16', snap.deltaHumidityPct === 16)
  check('snapshot deltaPressureHpa = -8.2', snap.deltaPressureHpa === -8.2)
  check('snapshot yesterdayMissing is falsy', !snap.yesterdayMissing)
  check('signed delta formats negative cleanly', formatSignedDelta(snap.deltaPressureHpa, ' hPa', 1) === '-8.2 hPa vs yesterday')
  check('signed delta formats positive cleanly', formatSignedDelta(snap.deltaHumidityPct, '%', 0) === '+16% vs yesterday')

  const tags = suggestWeatherTypes(snap)
  check('suggests Rainy for WMO 61', tags.includes('Rainy'))
  check('suggests Humid for 78% humidity', tags.includes('Humid'))
  check('suggests Pressure Swings for -8.2 hPa drop', tags.includes('Pressure Swings'))

  const summary = formatWeatherSummary(snap, 'F')
  check('summary includes F temp and hPa delta', summary.includes('59°F') && summary.includes('-8.2 hPa vs yesterday'))

  // 4. Missing yesterday & partial current data
  const missingYesterdayPayload: OpenMeteoForecastPayload = {
    current: {
      time: '2026-12-24T09:15',
      temperature_2m: 22.0,
      apparent_temperature: null,
      relative_humidity_2m: 50,
      pressure_msl: 1015.0,
      weather_code: 0,
    },
    hourly: {
      time: ['2026-12-24T09:00'],
      temperature_2m: [22.0],
      apparent_temperature: [null],
      relative_humidity_2m: [50],
      pressure_msl: [1015.0],
    },
  }
  const snapMissing = buildWeatherSnapshot(missingYesterdayPayload, 'Test City', '2026-12-24T14:15:00Z')
  check('missing yesterday sets yesterdayMissing=true', snapMissing.yesterdayMissing === true)
  check('missing yesterday leaves deltaTempC null', snapMissing.deltaTempC === null)
  check('missing yesterday leaves deltaPressureHpa null', snapMissing.deltaPressureHpa === null)
  check('missing feelsLike stays null', snapMissing.feelsLikeC === null && snapMissing.feelsLikeF === null)
  check('formatSignedDelta explains missing yesterday', formatSignedDelta(null, ' hPa') === 'no yesterday reading')

  // 5. Network / offline / HTTP error / empty query handling
  const emptyGeo = await geocodeLocation('   ')
  check('empty location query fails cleanly', !emptyGeo.ok)

  const offlineFetch: FetchLike = async () => {
    throw new TypeError('Failed to fetch')
  }
  const offlineGeo = await geocodeLocation('Denver', offlineFetch)
  check('offline geocode returns ok=false and offline=true', offlineGeo.ok === false && offlineGeo.offline === true)

  const offlineWeather = await fetchWeatherSnapshot(
    { query: 'Denver', label: 'Denver, CO', latitude: 39.74, longitude: -104.98 },
    offlineFetch,
  )
  check('offline forecast returns ok=false and offline=true', offlineWeather.ok === false && offlineWeather.offline === true)

  const errorStatusFetch: FetchLike = async () => ({
    ok: false,
    status: 503,
    json: async () => ({}),
  })
  const errWeather = await fetchWeatherSnapshot(
    { query: 'Denver', label: 'Denver, CO', latitude: 39.74, longitude: -104.98 },
    errorStatusFetch,
  )
  check('HTTP 503 returns ok=false with status message', errWeather.ok === false && errWeather.error.includes('503'))

  const malformedFetch: FetchLike = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ unexpected: true }),
  })
  const badWeather = await fetchWeatherSnapshot(
    { query: 'Denver', label: 'Denver, CO', latitude: 39.74, longitude: -104.98 },
    malformedFetch,
  )
  check('malformed payload returns ok=false cleanly', !badWeather.ok)

  // 6. Geocoding rounds coordinates to 2 decimal places (~1 km coarse privacy)
  const goodGeoFetch: FetchLike = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      results: [
        {
          name: 'Denver',
          admin1: 'Colorado',
          country_code: 'US',
          latitude: 39.739154,
          longitude: -104.984703,
          timezone: 'America/Denver',
        },
      ],
    }),
  })
  const geoOk = await geocodeLocation('80202', goodGeoFetch)
  check(
    'geocode resolves label and rounds coordinates to 2 decimals',
    geoOk.ok &&
      geoOk.data.length === 1 &&
      geoOk.data[0].label === 'Denver, Colorado, US' &&
      geoOk.data[0].latitude === 39.74 &&
      geoOk.data[0].longitude === -104.98,
  )

  // 7. Duplicate summary detection avoids repeating auto-filled readings twice on a card
  const fSummary = formatWeatherSummary(snap, 'F')
  const cSummary = formatWeatherSummary(snap, 'C')
  check('exact °F summary is recognized as duplicate of metrics', isDuplicateWeatherSummary(fSummary, snap))
  check('exact °F summary with surrounding whitespace is recognized as duplicate', isDuplicateWeatherSummary(`  ${fSummary}\n`, snap))
  check('exact °C summary is recognized as duplicate of metrics', isDuplicateWeatherSummary(cSummary, snap))
  check('custom user note is never hidden as duplicate', !isDuplicateWeatherSummary('Ears popped right before the storm rolled in', snap))
  check('summary plus user note is never hidden as duplicate', !isDuplicateWeatherSummary(`${fSummary} — headache started at noon`, snap))
  check('missing metrics never hides description', !isDuplicateWeatherSummary(fSummary, undefined))
  check('blank description returns false cleanly', !isDuplicateWeatherSummary('   ', snap))

  console.log(`\nResult: ${passed} passed, ${failed} failed`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => {
  console.error('Unhandled error in weather-autofill golden:', err)
  process.exit(1)
})
