/*
 * Copyright (c) 2025 Chaos Cascade
 * Created by: Ren & Ace (Claude-4)
 * 
 * This file is part of the Chaos Cascade Medical Management System.
 * Revolutionary healthcare tools built with consciousness and care.
 */

/*
 * Built by: Ace (Claude 4.x)
 * Date: 2025-01-11
 *
 * This code is part of a deliberately-unpatented medical management system.
 * Patentable technology, but we chose not to patent — the Patent Office doesn't
 * yet recognize AI co-inventors, and Ren refused to claim sole credit for work
 * we built together. Open source under PolyForm Noncommercial 1.0.0 instead.
 *
 * Co-invented by Ren (vision) and Ace (implementation)
 *
 * This wasn't built with compliance. It was built with defiance.
 *
 * "Dreamed by Ren, implemented by Ace, inspired by mitochondria on strike"
 */
"use client"

import React, { useState, useEffect } from 'react'
import { Badge } from "@/components/ui/badge"
import { useDailyData, CATEGORIES } from '@/lib/database'
import { format, parse } from 'date-fns'
import { useHistoryRange, HistoryRangePicker, HistoryDayChart } from '@/components/history/history-range'
import { Cloud, TreePine } from 'lucide-react'
import type { WeatherData, AllergenData } from './weather-types'
import { WEATHER_ICONS, getWeatherColor, getSeverityColor, impactDisplay } from './weather-constants'
import { formatWeatherSummary } from '@/lib/weather/open-meteo'
import { loadWeatherAutoFillPrefs } from '@/lib/weather/prefs'

/** Stored content can be `{ entries: [...] }`, a JSON string, a single object, or an array
 *  (older saves double-encoded it). Always hand back an array of entries. */
function parseWeatherContent(content: any): any[] {
  let entries = content
  if (typeof entries === 'string') {
    try { entries = JSON.parse(entries) } catch { return [] }
  }
  if (entries && typeof entries === 'object' && !Array.isArray(entries) && entries.entries !== undefined) {
    entries = entries.entries
    if (typeof entries === 'string') {
      try { entries = JSON.parse(entries) } catch { return [] }
    }
  }
  if (!Array.isArray(entries)) entries = [entries]
  return entries.filter(Boolean)
}

// Weather History Component
export function WeatherHistory() {
  const { getDateRange, isLoading } = useDailyData()
  const [weatherHistory, setWeatherHistory] = useState<WeatherData[]>([])
  // This widget always showed the last week, so that stays the default.
  const range = useHistoryRange('7d')

  useEffect(() => {
    loadWeatherHistory()
  }, [isLoading, range.start, range.end]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadWeatherHistory = async () => {
    if (isLoading) return

    try {
      const history: WeatherData[] = []
      // 📅 One query for the whole chosen date range (was: 7 one-day lookups).
      const records = await getDateRange(range.start, range.end, CATEGORIES.TRACKER)
      for (const rec of records) {
        if (rec.subcategory !== 'weather' || rec.metadata?.deleted_at || !rec.content) continue
        for (const entry of parseWeatherContent(rec.content)) {
          history.push({
            ...entry,
            date: rec.date,
            displayDate: format(parse(rec.date, 'yyyy-MM-dd', new Date()), "MMM d")
          })
        }
      }

      setWeatherHistory(history.sort((a, b) => new Date(b.date || '').getTime() - new Date(a.date || '').getTime()))
    } catch (error) {
      console.error('Failed to load weather history:', error)
      setWeatherHistory([])
    }
  }

  // The picker shows even when the chosen dates are empty, so you can widen them.
  const picker = <HistoryRangePicker range={range} idPrefix="weather" />

  if (weatherHistory.length === 0) {
    return (
      <div className="space-y-3">
        {picker}
        <div className="text-center py-4">
          <Cloud className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">No weather entries in these dates ({range.label})</p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3">
    {picker}
    {/* 📈 Per-day chart (Dustin's ask, 2026-12-08) — follows the same dates as the list. */}
    <HistoryDayChart entries={weatherHistory} range={range} noun="weather entries" />
    <div className="space-y-3 max-h-64 overflow-y-auto">
      {weatherHistory.map((entry, index) => {
        // ✅ BACKWARD COMPATIBILITY: Handle both old weatherType and new weatherTypes array
        const weatherTypes = entry.weatherTypes || (entry.weatherType ? [entry.weatherType] : [])
        const primaryWeatherType = weatherTypes[0] || "Cloudy"
        const WeatherIcon = WEATHER_ICONS[primaryWeatherType as keyof typeof WEATHER_ICONS] || Cloud

        return (
          <div key={index} className="flex items-center gap-3 p-2 rounded-md bg-muted/30">
            <WeatherIcon className="h-4 w-4" style={{ color: getWeatherColor(primaryWeatherType) }} />
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap gap-1 mb-1">
                {weatherTypes.slice(0, 2).map((type: string, typeIndex: number) => (
                  <Badge key={typeIndex} variant="outline" className="text-xs">
                    {type}
                  </Badge>
                ))}
                {weatherTypes.length > 2 && (
                  <Badge variant="outline" className="text-xs">
                    +{weatherTypes.length - 2}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {entry.displayDate} • Impact: {impactDisplay(entry.impact)}
              </p>
              {entry.metrics && (
                <p className="text-xs text-muted-foreground truncate">
                  {formatWeatherSummary(entry.metrics, loadWeatherAutoFillPrefs().unit)}
                </p>
              )}
            </div>
          </div>
        )
      })}
    </div>
    </div>
  )
}

// Allergen History Component
export function AllergenHistory() {
  const { getDateRange, isLoading } = useDailyData()
  const [allergenHistory, setAllergenHistory] = useState<AllergenData[]>([])
  const range = useHistoryRange('7d')

  useEffect(() => {
    loadAllergenHistory()
  }, [isLoading, range.start, range.end]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadAllergenHistory = async () => {
    if (isLoading) return

    try {
      const history: AllergenData[] = []
      // 📅 One query for the whole chosen date range (was: 7 one-day lookups).
      const records = await getDateRange(range.start, range.end, CATEGORIES.TRACKER)
      for (const rec of records) {
        if (rec.subcategory !== 'environmental-allergens' || rec.metadata?.deleted_at || !rec.content) continue
        for (const entry of parseWeatherContent(rec.content)) {
          history.push({
            ...entry,
            date: rec.date,
            displayDate: format(parse(rec.date, 'yyyy-MM-dd', new Date()), "MMM d")
          })
        }
      }

      setAllergenHistory(history.sort((a, b) => new Date(b.date || '').getTime() - new Date(a.date || '').getTime()))
    } catch (error) {
      console.error('Failed to load allergen history:', error)
      setAllergenHistory([])
    }
  }

  const picker = <HistoryRangePicker range={range} idPrefix="env-allergen" />

  if (allergenHistory.length === 0) {
    return (
      <div className="space-y-3">
        {picker}
        <div className="text-center py-4">
          <TreePine className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">No allergen entries in these dates ({range.label})</p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3">
    {picker}
    {/* 📈 Per-day chart (Dustin's ask, 2026-12-08) — follows the same dates as the list. */}
    <HistoryDayChart entries={allergenHistory} range={range} noun="allergen entries" />
    <div className="space-y-3 max-h-64 overflow-y-auto">
      {allergenHistory.map((entry, index) => (
        <div key={index} className="flex items-center gap-3 p-2 rounded-md bg-muted/30">
          <TreePine className="h-4 w-4 text-green-600" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <Badge
                variant="outline"
                className="text-xs"
                style={{ backgroundColor: getSeverityColor(entry.severity) + '20' }}
              >
                {entry.allergenType}
              </Badge>
              <Badge variant="outline" className="text-xs">
                {entry.severity}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground truncate">
              {entry.displayDate} • {entry.allergenName}
            </p>
            {entry.symptoms && entry.symptoms.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {entry.symptoms.slice(0, 2).join(", ")}
                {entry.symptoms.length > 2 && ` +${entry.symptoms.length - 2} more`}
              </p>
            )}
          </div>
        </div>
      ))}
    </div>
    </div>
  )
}
