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
import { getPref } from "@/lib/prefs"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { EditEntryButton, DeleteEntryButton } from '@/components/ui/entry-actions'
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { toast } from "@/hooks/use-toast"
import { useDailyData, formatDateForStorage, CATEGORIES } from '@/lib/database'
import { format, addDays, subDays } from 'date-fns'
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Plus,
  Cloud,
  TreePine,
  History,
  BarChart3,
  Edit,
  Trash2,
} from 'lucide-react'
import { cn } from "@/lib/utils"
// DailyDashboardToggle removed - feature deprecated

// Import our modular components
import type { WeatherData, AllergenData, WeatherEnvironmentTrackerProps, WeatherType, AllergenType, AllergenSeverity } from './weather-types'
import { impactDisplay } from './weather-constants'
import { WeatherHistory, AllergenHistory } from './weather-history'
import { WeatherAnalyticsDesktop } from './weather-analytics-desktop'
import { WeatherForm } from './weather-form'
import { WeatherAutoFillCard } from './weather-autofill-card'
import { AllergenForm } from './allergen-form'
import { getSeverityColor } from './weather-constants'
import { celebrate } from '@/lib/particle-physics-engine'
import { useUser } from '@/lib/contexts/user-context'
import { isCelebrationEnabled } from '@/lib/celebration-prefs'
import { MCP_DATA_CHANGED_EVENT } from '@/lib/mcp-bridge'
import { isSameEntry, unpackTrackerEntries } from '@/lib/services/tracker-entries'
import {
  formatWeatherSummary,
  isDuplicateWeatherSummary,
  suggestWeatherTypes,
  type WeatherSnapshot,
  type TemperatureUnit,
} from '@/lib/weather/open-meteo'
import { loadWeatherAutoFillPrefs } from '@/lib/weather/prefs'

/** Read weather/allergen entries from either the standard `{ entries: [...] }` shape
 *  (used by MCP and new saves) or legacy bare-array / JSON-string / single-object saves. */
function extractTrackerEntries<T>(content: any): T[] {
  if (!content) return []
  let raw = content
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) } catch { return [] }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && raw.entries !== undefined) {
    raw = raw.entries
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw) } catch { return [] }
    }
  }
  if (Array.isArray(raw)) return raw.filter(Boolean)
  if (raw && typeof raw === 'object') return [raw]
  return []
}

export default function WeatherEnvironmentTracker({ selectedDate = new Date() }: WeatherEnvironmentTrackerProps) {
  // State management
  const [currentDate, setCurrentDate] = useState<Date>(selectedDate)
  const [activeTab, setActiveTab] = useState("weather")
  const [temperatureUnit, setTemperatureUnit] = useState<TemperatureUnit>(() => loadWeatherAutoFillPrefs().unit)
  const [isAddWeatherDialogOpen, setIsAddWeatherDialogOpen] = useState(false)
  const [prefillWeatherData, setPrefillWeatherData] = useState<{
    weatherTypes: WeatherType[]
    impact?: number | WeatherData['impact']
    description: string
    tags: string[]
    metrics?: WeatherSnapshot
  } | null>(null)
  const [isEditWeatherDialogOpen, setIsEditWeatherDialogOpen] = useState(false)
  const [editingWeatherEntry, setEditingWeatherEntry] = useState<WeatherData | null>(null)
  const [isAddAllergenDialogOpen, setIsAddAllergenDialogOpen] = useState(false)
  const [isEditAllergenDialogOpen, setIsEditAllergenDialogOpen] = useState(false)
  const [editingAllergenEntry, setEditingAllergenEntry] = useState<AllergenData | null>(null)

  // Database hooks
  const { getSpecificData, saveData, isLoading } = useDailyData()
  const { userPin } = useUser()
  const [weatherEntries, setWeatherEntries] = useState<WeatherData[]>([])
  const [allergenEntries, setAllergenEntries] = useState<AllergenData[]>([])

  const formattedDate = formatDateForStorage(currentDate)

  // Load today's entries (and reload when an AI writes via MCP)
  useEffect(() => {
    setTemperatureUnit(loadWeatherAutoFillPrefs().unit)
    loadTodayEntries()
  }, [currentDate, isLoading])

  useEffect(() => {
    const onMcpChange = () => {
      loadTodayEntries()
    }
    window.addEventListener(MCP_DATA_CHANGED_EVENT, onMcpChange)
    return () => window.removeEventListener(MCP_DATA_CHANGED_EVENT, onMcpChange)
  }, [currentDate, isLoading])

  // Load all weather entries for analytics (multi-day)
  const loadAllWeatherEntries = async (days: number): Promise<WeatherData[]> => {
    const allEntries: WeatherData[] = []
    const today = new Date()

    for (let i = 0; i < days; i++) {
      const date = new Date(today)
      date.setDate(date.getDate() - i)
      const dateStr = formatDateForStorage(date)

      try {
        const data = await getSpecificData(dateStr, CATEGORIES.TRACKER, 'weather')
        if (data?.content) {
          allEntries.push(...extractTrackerEntries<WeatherData>(data.content))
        }
      } catch (error) {
        console.error(`Error loading weather for ${dateStr}:`, error)
      }
    }

    return allEntries
  }

  // Load all allergen entries for analytics (multi-day)
  const loadAllAllergenEntries = async (days: number): Promise<AllergenData[]> => {
    const allEntries: AllergenData[] = []
    const today = new Date()

    for (let i = 0; i < days; i++) {
      const date = new Date(today)
      date.setDate(date.getDate() - i)
      const dateStr = formatDateForStorage(date)

      try {
        const data = await getSpecificData(dateStr, CATEGORIES.TRACKER, 'environmental-allergens')
        if (data?.content) {
          allEntries.push(...(unpackTrackerEntries(data.content) as AllergenData[]))
        }
      } catch (error) {
        console.error(`Error loading allergens for ${dateStr}:`, error)
      }
    }

    return allEntries
  }

  const loadTodayEntries = async () => {
    if (isLoading) return

    try {
      // Load weather entries
      const weatherData = await getSpecificData(formattedDate, CATEGORIES.TRACKER, 'weather')
      if (weatherData?.content) {
        setWeatherEntries(extractTrackerEntries<WeatherData>(weatherData.content))
      } else {
        setWeatherEntries([])
      }

      // Load allergen entries
      const allergenData = await getSpecificData(formattedDate, CATEGORIES.TRACKER, 'environmental-allergens')
      console.log('📅 Loading today\'s allergen data for', formattedDate, ':', allergenData) // DEBUG
      if (allergenData?.content) {
        setAllergenEntries(unpackTrackerEntries(allergenData.content) as AllergenData[])
      } else {
        console.log('📅 No allergen data found for today') // DEBUG
        setAllergenEntries([])
      }
    } catch (error) {
      console.error('🚨 Failed to load weather/allergen entries:', error)
      setWeatherEntries([])
      setAllergenEntries([])
    }
  }

  // Weather form handlers
  const handleUseAutoFillSnapshot = (snapshot: WeatherSnapshot, unit: TemperatureUnit) => {
    setTemperatureUnit(unit)
    const suggested = suggestWeatherTypes(snapshot) as WeatherType[]
    setPrefillWeatherData({
      weatherTypes: suggested, // may be empty: we don't invent a sky nobody reported
      impact: undefined,
      description: '', // readings live in metrics; leave description open for the user's own notes
      tags: ['auto-filled'],
      metrics: snapshot,
    })
    setIsAddWeatherDialogOpen(true)
  }

  const handleAddWeatherEntry = async (data: {
    weatherTypes: WeatherType[]
    impact?: number
    description: string
    tags: string[]
    metrics?: WeatherSnapshot
  }) => {
    try {
      const nowIso = new Date().toISOString()
      const weatherData: WeatherData = {
        id: `weather-${Date.now()}`,
        weatherTypes: data.weatherTypes,
        impact: data.impact,
        description: data.description,
        tags: data.tags,
        metrics: data.metrics,
        timestamp: nowIso,
      }

      const existingData = await getSpecificData(formattedDate, CATEGORIES.TRACKER, 'weather')
      const existingEntries = extractTrackerEntries<WeatherData>(existingData?.content)
      const updatedEntries = [...existingEntries, weatherData]

      await saveData(formattedDate, CATEGORIES.TRACKER, 'weather', { entries: updatedEntries }, data.tags)
      setPrefillWeatherData(null)

      const confettiLevel = getPref('chaos-confetti-level') || 'medium'
      if (confettiLevel !== 'none' && isCelebrationEnabled('weather-environment', userPin ?? '')) {
        celebrate()
      }

      toast({
        title: "🌤️ Weather entry saved!",
        description: "Weather impact tracked successfully"
      })

      // Reload entries
      loadTodayEntries()
    } catch (error) {
      console.error('Failed to save weather entry:', error)
      toast({
        title: "Error saving weather entry",
        description: "Please try again",
        variant: "destructive"
      })
    }
  }

  const handleEditWeatherEntry = async (data: {
    weatherTypes: WeatherType[]
    impact?: number
    description: string
    tags: string[]
    metrics?: WeatherSnapshot
  }) => {
    if (!editingWeatherEntry) return

    try {
      const updatedWeatherData: WeatherData = {
        ...editingWeatherEntry,
        weatherTypes: data.weatherTypes,
        impact: data.impact,
        description: data.description,
        tags: data.tags,
        metrics: data.metrics,
      }

      const existingData = await getSpecificData(formattedDate, CATEGORIES.TRACKER, 'weather')
      const existingEntries = extractTrackerEntries<WeatherData>(existingData?.content)

      const entryIndex = existingEntries.findIndex((entry: WeatherData) => isSameEntry(entry, editingWeatherEntry))
      if (entryIndex < 0) throw new Error('that weather entry is not in this day any more') // never say "updated" about nothing
      existingEntries[entryIndex] = updatedWeatherData

      await saveData(formattedDate, CATEGORIES.TRACKER, 'weather', { entries: existingEntries }, data.tags)

      toast({
        title: "🌤️ Weather entry updated!",
        description: "Changes saved successfully"
      })

      setEditingWeatherEntry(null)
      loadTodayEntries()
    } catch (error) {
      console.error('Failed to update weather entry:', error)
      toast({
        title: "Error updating weather entry",
        description: "Please try again",
        variant: "destructive"
      })
    }
  }

  const handleDeleteWeatherEntry = async (entry: WeatherData) => {
    try {
      const existingData = await getSpecificData(formattedDate, CATEGORIES.TRACKER, 'weather')
      const existingEntries = extractTrackerEntries<WeatherData>(existingData?.content)
      const updatedEntries = existingEntries.filter((e: WeatherData) =>
        !isSameEntry(e, entry)
      )

      await saveData(formattedDate, CATEGORIES.TRACKER, 'weather', { entries: updatedEntries }, [])

      toast({
        title: "🗑️ Weather entry deleted",
        description: "Entry removed successfully"
      })

      loadTodayEntries()
    } catch (error) {
      console.error('Failed to delete weather entry:', error)
      toast({
        title: "Error deleting weather entry",
        description: "Please try again",
        variant: "destructive"
      })
    }
  }

  // Allergen form handlers
  const handleAddAllergenEntry = async (data: {
    allergenType: AllergenType
    allergenName: string
    severity: AllergenSeverity
    symptoms: string[]
    location: string
    duration: string
    treatment: string
    notes: string
    tags: string[]
  }) => {
    try {
      const allergenData: AllergenData = {
        allergenType: data.allergenType,
        allergenName: data.allergenName,
        severity: data.severity,
        symptoms: data.symptoms,
        location: data.location,
        duration: data.duration,
        treatment: data.treatment,
        notes: data.notes,
        tags: data.tags,
        timestamp: new Date().toISOString()
      }

      console.log('💾 Saving allergen data:', allergenData) // DEBUG

      // Get existing entries and add new one
      const existingData = await getSpecificData(formattedDate, CATEGORIES.TRACKER, 'environmental-allergens')
      console.log('💾 Existing allergen data:', existingData) // DEBUG
      const existingEntries = unpackTrackerEntries(existingData?.content) // every shape this has ever been saved in

      const updatedEntries = [...existingEntries, allergenData]
      console.log('💾 Updated allergen entries to save:', updatedEntries) // DEBUG

      await saveData(formattedDate, CATEGORIES.TRACKER, 'environmental-allergens', updatedEntries, data.tags)

      const confettiLevel = getPref('chaos-confetti-level') || 'medium'
      if (confettiLevel !== 'none' && isCelebrationEnabled('weather-environment', userPin ?? '')) {
        celebrate()
      }

      toast({
        title: "🌿 Allergen entry saved!",
        description: "Environmental allergen tracked successfully"
      })

      // Reload entries
      loadTodayEntries()
    } catch (error) {
      console.error('Failed to save allergen entry:', error)
      toast({
        title: "Error saving allergen entry",
        description: "Please try again",
        variant: "destructive"
      })
    }
  }

  const handleEditAllergenEntry = async (data: {
    allergenType: AllergenType
    allergenName: string
    severity: AllergenSeverity
    symptoms: string[]
    location: string
    duration: string
    treatment: string
    notes: string
    tags: string[]
  }) => {
    if (!editingAllergenEntry) return

    try {
      const updatedAllergenData: AllergenData = {
        ...editingAllergenEntry,
        allergenType: data.allergenType,
        allergenName: data.allergenName,
        severity: data.severity,
        symptoms: data.symptoms,
        location: data.location,
        duration: data.duration,
        treatment: data.treatment,
        notes: data.notes,
        tags: data.tags
      }

      // Update the specific entry in the array
      const existingData = await getSpecificData(formattedDate, CATEGORIES.TRACKER, 'environmental-allergens')
      const existingEntries = unpackTrackerEntries(existingData?.content) // every shape this has ever been saved in

      const entryIndex = existingEntries.findIndex((entry: AllergenData) => isSameEntry(entry, editingAllergenEntry))
      if (entryIndex < 0) throw new Error('that allergen entry is not in this day any more')
      existingEntries[entryIndex] = updatedAllergenData

      await saveData(formattedDate, CATEGORIES.TRACKER, 'environmental-allergens', existingEntries, data.tags)

      toast({
        title: "🌿 Allergen entry updated!",
        description: "Changes saved successfully"
      })

      setEditingAllergenEntry(null)
      loadTodayEntries()
    } catch (error) {
      console.error('Failed to update allergen entry:', error)
      toast({
        title: "Error updating allergen entry",
        description: "Please try again",
        variant: "destructive"
      })
    }
  }

  const handleDeleteAllergenEntry = async (entry: AllergenData) => {
    try {
      const existingData = await getSpecificData(formattedDate, CATEGORIES.TRACKER, 'environmental-allergens')
      const existingEntries = unpackTrackerEntries(existingData?.content) // every shape this has ever been saved in

      const updatedEntries = existingEntries.filter((e: AllergenData) => !isSameEntry(e, entry))

      await saveData(formattedDate, CATEGORIES.TRACKER, 'environmental-allergens', updatedEntries, [])

      toast({
        title: "🗑️ Allergen entry deleted",
        description: "Entry removed successfully"
      })

      loadTodayEntries()
    } catch (error) {
      console.error('Failed to delete allergen entry:', error)
      toast({
        title: "Error deleting allergen entry",
        description: "Please try again",
        variant: "destructive"
      })
    }
  }

  const openEditAllergenDialog = (entry: AllergenData) => {
    setEditingAllergenEntry(entry)
    setIsEditAllergenDialogOpen(true)
  }

  const openEditWeatherDialog = (entry: WeatherData) => {
    setEditingWeatherEntry(entry)
    setIsEditWeatherDialogOpen(true)
  }

  // Date navigation
  const goToPreviousDay = () => setCurrentDate(subDays(currentDate, 1))
  const goToNextDay = () => setCurrentDate(addDays(currentDate, 1))
  const goToToday = () => setCurrentDate(new Date())

  return (
    <div className="max-w-4xl mx-auto p-4 space-y-6">
      {/* Header */}
      <div className="text-center mb-6">
        <h1 className="text-2xl font-bold flex items-center justify-center gap-2">
          <Cloud className="h-6 w-6 text-blue-500" />
          Weather & Environment
        </h1>
        <p className="text-muted-foreground">
          Track weather patterns and environmental allergens
        </p>
      </div>

      {/* Date Navigation */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button aria-label="Previous day" variant="outline" size="sm" onClick={goToPreviousDay} className="shrink-0">
              <ChevronLeft className="h-4 w-4" />
            </Button>

            <div className="flex items-center gap-2">
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="justify-start text-left font-normal text-xs sm:text-sm whitespace-nowrap">
                    <CalendarIcon className="mr-1 sm:mr-2 h-4 w-4 flex-shrink-0" />
                    {format(currentDate, "MMM d, yyyy")}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={currentDate}
                    onSelect={(date) => date && setCurrentDate(date)}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>

              <Button variant="outline" size="sm" onClick={goToToday} className="whitespace-nowrap shrink-0">
                Today
              </Button>
            </div>

            <Button aria-label="Next day" variant="outline" size="sm" onClick={goToNextDay} className="shrink-0">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Main Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="weather">Weather</TabsTrigger>
          <TabsTrigger value="allergens">Allergens</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
          <TabsTrigger value="analytics">Analytics</TabsTrigger>
        </TabsList>

        {/* Weather Tab */}
        <TabsContent value="weather" className="space-y-4">
          <WeatherAutoFillCard
            onUseSnapshot={handleUseAutoFillSnapshot}
            onUnitChange={setTemperatureUnit}
          />

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Cloud className="h-5 w-5" />
                Weather Tracking
              </CardTitle>
              <CardDescription>
                Record weather conditions and their impact on your health
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <Button
                  onClick={() => {
                    setPrefillWeatherData(null)
                    setIsAddWeatherDialogOpen(true)
                  }}
                  className="w-full"
                >
                  <Plus className="h-4 w-4 mr-2" />
                  Add Weather Entry
                </Button>

                {/* Current entries display */}
                {weatherEntries.length > 0 ? (
                  <div>
                    <h3 className="font-medium mb-3">Today's Weather Entries</h3>
                    <div className="space-y-2">
                      {weatherEntries.map((entry, index) => (
                        <div key={index} className="p-3 border rounded-lg">
                          <div className="flex justify-between items-start mb-2">
                            <div className="flex flex-wrap gap-1">
                              {entry.weatherTypes?.map((type, typeIndex) => (
                                <span key={typeIndex} className="text-xs bg-blue-100 text-blue-800 px-2 py-1 rounded">
                                  {type}
                                </span>
                              ))}
                            </div>
                            <div className="flex gap-1">
                              <EditEntryButton
                                what="weather entry" entry={entry}
                                size="sm"
                                variant="ghost"
                                onClick={() => openEditWeatherDialog(entry)}
                                className="h-6 w-6 p-0"
                              >
                                <Edit className="h-3 w-3" />
                              </EditEntryButton>
                              <DeleteEntryButton
                                what="weather entry" entry={entry}
                                size="sm"
                                variant="ghost"
                                onClick={() => handleDeleteWeatherEntry(entry)}
                                className="h-6 w-6 p-0 text-red-500 hover:text-red-700"
                              >
                                <Trash2 className="h-3 w-3" />
                              </DeleteEntryButton>
                            </div>
                          </div>
                          <p className="text-sm">Impact: <strong>{impactDisplay(entry.impact)}</strong></p>
                          {entry.metrics && (
                            <p className="text-xs text-muted-foreground mt-1 rounded bg-muted/40 px-2 py-1">
                              {formatWeatherSummary(entry.metrics, temperatureUnit)}
                            </p>
                          )}
                          {entry.description && !isDuplicateWeatherSummary(entry.description, entry.metrics) && (
                            <p className="text-sm text-muted-foreground mt-1">{entry.description}</p>
                          )}
                          {entry.tags && entry.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-2">
                              {entry.tags.map((tag, tagIndex) => (
                                <span key={tagIndex} className="text-xs bg-[var(--surface-1,#f3f4f6)] text-[var(--text-main)] px-2 py-1 rounded">
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-8">
                    <Cloud className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                    <p className="text-muted-foreground">
                      No weather entries for today. Add one to start tracking!
                    </p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Allergens Tab */}
        <TabsContent value="allergens" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TreePine className="h-5 w-5" />
                Environmental Allergens
              </CardTitle>
              <CardDescription>
                Track allergen exposure and symptoms
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <Button onClick={() => setIsAddAllergenDialogOpen(true)} className="w-full">
                  <Plus className="h-4 w-4 mr-2" />
                  Add Allergen Entry
                </Button>

                {/* Current entries display */}
                {allergenEntries.length > 0 ? (
                  <div>
                    <h3 className="font-medium mb-3">Today's Allergen Entries</h3>
                    <div className="space-y-2">
                      {allergenEntries.map((entry, index) => (
                        <div key={index} className="p-3 border rounded-lg">
                          <div className="flex justify-between items-start mb-2">
                            <div className="flex flex-wrap gap-1">
                              <span className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded">
                                {entry.allergenType}
                              </span>
                              <span
                                className="text-xs px-2 py-1 rounded text-white"
                                style={{ backgroundColor: getSeverityColor(entry.severity) }}
                              >
                                {entry.severity}
                              </span>
                            </div>
                            <div className="flex gap-1">
                              <EditEntryButton
                                what="allergen entry" entry={entry}
                                size="sm"
                                variant="ghost"
                                onClick={() => openEditAllergenDialog(entry)}
                                className="h-6 w-6 p-0"
                              >
                                <Edit className="h-3 w-3" />
                              </EditEntryButton>
                              <DeleteEntryButton
                                what="allergen entry" entry={entry}
                                size="sm"
                                variant="ghost"
                                onClick={() => handleDeleteAllergenEntry(entry)}
                                className="h-6 w-6 p-0 text-red-500 hover:text-red-700"
                              >
                                <Trash2 className="h-3 w-3" />
                              </DeleteEntryButton>
                            </div>
                          </div>
                          <p className="text-sm font-medium">{entry.allergenName}</p>
                          {entry.symptoms && entry.symptoms.length > 0 && (
                            <p className="text-sm text-muted-foreground">
                              Symptoms: {entry.symptoms.slice(0, 3).join(", ")}
                              {entry.symptoms.length > 3 && ` +${entry.symptoms.length - 3} more`}
                            </p>
                          )}
                          {entry.location && (
                            <p className="text-sm text-muted-foreground">Location: {entry.location}</p>
                          )}
                          {entry.tags && entry.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-2">
                              {entry.tags.map((tag, tagIndex) => (
                                <span key={tagIndex} className="text-xs bg-[var(--surface-1,#f3f4f6)] text-[var(--text-main)] px-2 py-1 rounded">
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-8">
                    <TreePine className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                    <p className="text-muted-foreground">
                      No allergen entries for today. Add one to start tracking!
                    </p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* History Tab */}
        <TabsContent value="history" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <History className="h-5 w-5" />
                  Weather History
                </CardTitle>
              </CardHeader>
              <CardContent>
                <WeatherHistory />
              </CardContent>
            </Card>
            
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <History className="h-5 w-5" />
                  Allergen History
                </CardTitle>
              </CardHeader>
              <CardContent>
                <AllergenHistory />
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Analytics Tab - Desktop Only */}
        <TabsContent value="analytics" className="space-y-4">
          <WeatherAnalyticsDesktop
            weatherEntries={weatherEntries}
            allergenEntries={allergenEntries}
            loadAllWeatherEntries={loadAllWeatherEntries}
            loadAllAllergenEntries={loadAllAllergenEntries}
          />
        </TabsContent>
      </Tabs>

      {/* Weather Form Dialogs */}
      <WeatherForm
        isOpen={isAddWeatherDialogOpen}
        onClose={() => {
          setIsAddWeatherDialogOpen(false)
          setPrefillWeatherData(null)
        }}
        onSave={handleAddWeatherEntry}
        initialData={prefillWeatherData}
        temperatureUnit={temperatureUnit}
      />

      <WeatherForm
        isOpen={isEditWeatherDialogOpen}
        onClose={() => {
          setIsEditWeatherDialogOpen(false)
          setEditingWeatherEntry(null)
        }}
        onSave={handleEditWeatherEntry}
        initialData={editingWeatherEntry ? {
          weatherTypes: editingWeatherEntry.weatherTypes || [],
          impact: editingWeatherEntry.impact,
          description: editingWeatherEntry.description,
          tags: editingWeatherEntry.tags || [],
          metrics: editingWeatherEntry.metrics,
        } : null}
        isEditing={true}
        temperatureUnit={temperatureUnit}
      />

      {/* Allergen Form Dialogs */}
      <AllergenForm
        isOpen={isAddAllergenDialogOpen}
        onClose={() => setIsAddAllergenDialogOpen(false)}
        onSave={handleAddAllergenEntry}
      />

      <AllergenForm
        isOpen={isEditAllergenDialogOpen}
        onClose={() => {
          setIsEditAllergenDialogOpen(false)
          setEditingAllergenEntry(null)
        }}
        onSave={handleEditAllergenEntry}
        initialData={editingAllergenEntry ? {
          allergenType: editingAllergenEntry.allergenType,
          allergenName: editingAllergenEntry.allergenName,
          severity: editingAllergenEntry.severity,
          symptoms: editingAllergenEntry.symptoms || [],
          location: editingAllergenEntry.location || "",
          duration: editingAllergenEntry.duration || "",
          treatment: editingAllergenEntry.treatment || "",
          notes: editingAllergenEntry.notes || "",
          tags: editingAllergenEntry.tags || []
        } : null}
        isEditing={true}
      />

    </div>
  )
}
