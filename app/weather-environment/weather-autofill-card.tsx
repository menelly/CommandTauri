/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren, Ace & Lumen (Gemini 4 Neon)
 *
 * Opt-in Weather & Air Pressure Auto-Fill card (CHA-857).
 *
 * - OFF by default.
 * - City or ZIP typed by the user; no GPS, no account, no API key.
 * - Uses Open-Meteo; shows temperature, feels-like, humidity, pressure (hPa + inHg),
 *   and each metric's change since yesterday.
 * - Assumes no triggers; user decides what matters in their own entries.
 * - Accessible: every input has explicit htmlFor + id; live status region; zero hard-coded colors.
 */
"use client"

import React, { useState, useEffect } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { CloudDownload, MapPin, RefreshCw, Plus } from 'lucide-react'
import {
  geocodeLocation,
  fetchWeatherSnapshot,
  formatSignedDelta,
  isFiniteNumber,
  type WeatherAutoFillPrefs,
  type WeatherLocation,
  type WeatherSnapshot,
  type TemperatureUnit,
} from '@/lib/weather/open-meteo'
import { loadWeatherAutoFillPrefs, saveWeatherAutoFillPrefs } from '@/lib/weather/prefs'

interface WeatherAutoFillCardProps {
  onUseSnapshot: (snapshot: WeatherSnapshot, unit: TemperatureUnit) => void
  onUnitChange?: (unit: TemperatureUnit) => void
}

export function WeatherAutoFillCard({ onUseSnapshot, onUnitChange }: WeatherAutoFillCardProps) {
  const [prefs, setPrefs] = useState<WeatherAutoFillPrefs>(() => loadWeatherAutoFillPrefs())
  const [locationInput, setLocationInput] = useState(prefs.locationQuery)
  const [candidates, setCandidates] = useState<WeatherLocation[]>([])
  const [snapshot, setSnapshot] = useState<WeatherSnapshot | null>(null)
  const [isLookingUp, setIsLookingUp] = useState(false)
  const [isFetching, setIsFetching] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string>('')
  const [errorMessage, setErrorMessage] = useState<string>('')

  // Keep local state in sync on mount (after PIN namespace is ready)
  useEffect(() => {
    const loaded = loadWeatherAutoFillPrefs()
    setPrefs(loaded)
    setLocationInput(loaded.locationQuery)
  }, [])

  const updatePrefs = (next: WeatherAutoFillPrefs) => {
    setPrefs(next)
    saveWeatherAutoFillPrefs(next)
  }

  const handleToggleEnabled = (checked: boolean) => {
    setErrorMessage('')
    setStatusMessage(
      checked
        ? 'Weather auto-fill is on. Type a city or ZIP code to look up.'
        : 'Weather auto-fill is off. Nothing is sent to Open-Meteo.',
    )
    if (!checked) {
      setCandidates([])
    }
    updatePrefs({ ...prefs, enabled: checked })
  }

  const handleUnitChange = (unit: TemperatureUnit) => {
    updatePrefs({ ...prefs, unit })
    onUnitChange?.(unit)
  }

  const handleLookupLocation = async () => {
    setErrorMessage('')
    setStatusMessage('')
    setCandidates([])
    setIsLookingUp(true)
    const res = await geocodeLocation(locationInput)
    setIsLookingUp(false)

    if (!res.ok) {
      setErrorMessage(res.error)
      return
    }

    if (res.data.length === 1) {
      const chosen = res.data[0]
      updatePrefs({
        ...prefs,
        enabled: true,
        locationQuery: locationInput.trim(),
        resolvedLocation: chosen,
      })
      setStatusMessage(`Location set to ${chosen.label}.`)
    } else {
      setCandidates(res.data)
      setStatusMessage(`Found ${res.data.length} matching places. Choose one below.`)
    }
  }

  const handlePickCandidate = (loc: WeatherLocation) => {
    setCandidates([])
    setErrorMessage('')
    updatePrefs({
      ...prefs,
      enabled: true,
      locationQuery: locationInput.trim() || loc.label,
      resolvedLocation: loc,
    })
    setStatusMessage(`Location set to ${loc.label}.`)
  }

  const handleClearLocation = () => {
    setCandidates([])
    setSnapshot(null)
    setLocationInput('')
    setErrorMessage('')
    setStatusMessage('Saved location cleared from this device.')
    updatePrefs({
      ...prefs,
      locationQuery: '',
      resolvedLocation: null,
    })
  }

  const handleFetchWeather = async () => {
    if (!prefs.resolvedLocation) {
      setErrorMessage('Look up and pick a city or ZIP code first.')
      return
    }
    setErrorMessage('')
    setStatusMessage('Fetching current weather and yesterday comparison from Open-Meteo...')
    setIsFetching(true)
    const res = await fetchWeatherSnapshot(prefs.resolvedLocation)
    setIsFetching(false)

    if (!res.ok) {
      setErrorMessage(res.error)
      setStatusMessage('')
      return
    }

    setSnapshot(res.data)
    setStatusMessage(`Loaded weather for ${res.data.locationLabel}.`)
  }

  const deg = prefs.unit === 'F' ? '°F' : '°C'
  const tempVal = snapshot ? (prefs.unit === 'F' ? snapshot.temperatureF : snapshot.temperatureC) : null
  const deltaTempVal = snapshot ? (prefs.unit === 'F' ? snapshot.deltaTempF : snapshot.deltaTempC) : null
  const feelsVal = snapshot ? (prefs.unit === 'F' ? snapshot.feelsLikeF : snapshot.feelsLikeC) : null
  const deltaFeelsVal = snapshot ? (prefs.unit === 'F' ? snapshot.deltaFeelsLikeF : snapshot.deltaFeelsLikeC) : null

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <CloudDownload className="h-4 w-4" aria-hidden="true" />
              Auto-fill Weather &amp; Air Pressure (Optional)
            </CardTitle>
            <CardDescription>
              Off by default. Uses Open-Meteo (free, no account, no API key) to fill in temperature, feels-like, humidity, air pressure, and changes since yesterday.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 shrink-0 pt-1">
            <Label htmlFor="weather-autofill-toggle" className="text-sm font-medium">
              {prefs.enabled ? 'On' : 'Off'}
            </Label>
            <Switch
              id="weather-autofill-toggle"
              checked={prefs.enabled}
              onCheckedChange={handleToggleEnabled}
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground rounded-md border border-border bg-muted/40 p-3">
          <strong>What leaves your device:</strong> Nothing while this is off. When you look up a place or fetch weather, only the city or ZIP code you type (or its rounded coordinates) is sent to Open-Meteo. Like any website you visit, Open-Meteo can also see your internet address. No GPS is used, no health data is ever sent, and your saved location stays on this device.
        </p>

        {prefs.enabled && (
          <div className="space-y-4">
            {/* City / ZIP input */}
            <div className="space-y-2">
              <Label htmlFor="weather-autofill-location" className="text-sm font-medium">
                City or ZIP / postal code (no GPS needed)
              </Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="weather-autofill-location"
                  type="text"
                  aria-describedby="weather-nearby-ok"
                  value={locationInput}
                  onChange={(e) => setLocationInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      handleLookupLocation()
                    }
                  }}
                  placeholder="e.g. Denver, CO or 80202"
                  className="flex-1 min-w-[180px]"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleLookupLocation}
                  disabled={isLookingUp || !locationInput.trim()}
                >
                  <MapPin className="h-4 w-4 mr-1" aria-hidden="true" />
                  {isLookingUp ? 'Looking up...' : 'Look up'}
                </Button>
              </div>
              {/* Ren, 2026-12-24: "a nearby zipcode is close enough for gov't work if safety is an issue too" */}
              <p id="weather-nearby-ok" className="text-xs text-muted-foreground">
                It doesn&apos;t have to be yours. A nearby town or ZIP code is close enough for government work, so if writing down where you live isn&apos;t safe for you, use one a little way off.
              </p>
            </div>

            {/* Candidate chooser when multiple places match */}
            {candidates.length > 0 && (
              <div className="space-y-2" role="region" aria-label="Matching locations">
                <p className="text-xs font-medium text-muted-foreground">Choose the matching place:</p>
                <div className="flex flex-wrap gap-2">
                  {candidates.map((loc, idx) => (
                    <Button
                      key={`${loc.label}-${idx}`}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handlePickCandidate(loc)}
                    >
                      {loc.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {/* Saved location + Unit toggle + Fetch button */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/30 p-3">
              <div className="space-y-1">
                <p className="text-sm font-medium">
                  {prefs.resolvedLocation ? prefs.resolvedLocation.label : 'No location saved yet'}
                </p>
                {prefs.resolvedLocation && (
                  <p className="text-xs text-muted-foreground">
                    Rounded area: {prefs.resolvedLocation.latitude}, {prefs.resolvedLocation.longitude}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1" role="group" aria-label="Temperature unit">
                  <Button
                    type="button"
                    size="sm"
                    variant={prefs.unit === 'F' ? 'default' : 'outline'}
                    aria-pressed={prefs.unit === 'F'}
                    onClick={() => handleUnitChange('F')}
                  >
                    °F
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={prefs.unit === 'C' ? 'default' : 'outline'}
                    aria-pressed={prefs.unit === 'C'}
                    onClick={() => handleUnitChange('C')}
                  >
                    °C
                  </Button>
                </div>

                {prefs.resolvedLocation && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleFetchWeather}
                      disabled={isFetching}
                    >
                      <RefreshCw className={`h-4 w-4 mr-1 ${isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
                      {isFetching ? 'Fetching...' : "Fetch today's weather"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={handleClearLocation}
                    >
                      Clear
                    </Button>
                  </>
                )}
              </div>
            </div>

            {/* Live status & error messages */}
            {statusMessage && (
              <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
                {statusMessage}
              </p>
            )}
            {errorMessage && (
              <p role="alert" className="text-xs text-destructive">
                {errorMessage}
              </p>
            )}

            {/* Fetched snapshot readout (neutral values + 24h deltas only) */}
            {snapshot && (
              <div className="space-y-3 rounded-lg border border-border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">
                      {snapshot.locationLabel}
                      {snapshot.conditionLabel ? ` — ${snapshot.conditionLabel}` : ''}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Readings and 24-hour change from Open-Meteo (your own entries show what matters to you)
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="rounded-md border border-border bg-muted/30 p-2.5">
                    <p className="text-xs text-muted-foreground">Temperature</p>
                    <p className="text-base font-semibold">
                      {isFiniteNumber(tempVal) ? `${tempVal}${deg}` : '—'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatSignedDelta(deltaTempVal, deg, 1)}
                    </p>
                  </div>

                  <div className="rounded-md border border-border bg-muted/30 p-2.5">
                    <p className="text-xs text-muted-foreground">Feels like</p>
                    <p className="text-base font-semibold">
                      {isFiniteNumber(feelsVal) ? `${feelsVal}${deg}` : '—'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatSignedDelta(deltaFeelsVal, deg, 1)}
                    </p>
                  </div>

                  <div className="rounded-md border border-border bg-muted/30 p-2.5">
                    <p className="text-xs text-muted-foreground">Humidity</p>
                    <p className="text-base font-semibold">
                      {isFiniteNumber(snapshot.humidityPct) ? `${Math.round(snapshot.humidityPct)}%` : '—'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatSignedDelta(snapshot.deltaHumidityPct, '%', 0)}
                    </p>
                  </div>

                  <div className="rounded-md border border-border bg-muted/30 p-2.5">
                    <p className="text-xs text-muted-foreground">Air pressure</p>
                    <p className="text-base font-semibold">
                      {isFiniteNumber(snapshot.pressureHpa) ? `${snapshot.pressureHpa} hPa` : '—'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {isFiniteNumber(snapshot.pressureInHg) ? `${snapshot.pressureInHg} inHg • ` : ''}
                      {formatSignedDelta(snapshot.deltaPressureHpa, ' hPa', 1)}
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  onClick={() => onUseSnapshot(snapshot, prefs.unit)}
                  className="w-full"
                >
                  <Plus className="h-4 w-4 mr-2" aria-hidden="true" />
                  Fill into new weather entry
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
