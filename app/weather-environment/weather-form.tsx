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
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Slider } from "@/components/ui/slider"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Cloud } from 'lucide-react'
import { TagInput } from "@/components/tag-input"
import type { WeatherType, WeatherImpact } from './weather-types'
import type { WeatherSnapshot, TemperatureUnit } from '@/lib/weather/open-meteo'
import { formatWeatherSummary } from '@/lib/weather/open-meteo'
import { WEATHER_TYPES, WEATHER_ICONS, IMPACT_ANCHORS, impactToNumber } from './weather-constants'
import { SeverityInput } from '@/components/ui/severity-input'

interface WeatherFormProps {
  isOpen: boolean
  onClose: () => void
  onSave: (data: {
    weatherTypes: WeatherType[]
    impact?: number
    description: string
    tags: string[]
    metrics?: WeatherSnapshot
  }) => void
  initialData?: {
    weatherTypes: WeatherType[]
    impact?: number | WeatherImpact
    description: string
    tags: string[]
    metrics?: WeatherSnapshot
  } | null
  isEditing?: boolean
  temperatureUnit?: TemperatureUnit
}

export function WeatherForm({ isOpen, onClose, onSave, initialData, isEditing = false, temperatureUnit = 'F' }: WeatherFormProps) {
  const [weatherTypes, setWeatherTypes] = useState<WeatherType[]>(initialData?.weatherTypes || [])
  // null = not recorded (user hasn't moved the slider). 1–10 once they do.
  const [weatherImpact, setWeatherImpact] = useState<number | null>(
    initialData?.impact != null ? impactToNumber(initialData.impact) : null
  )
  const [weatherDescription, setWeatherDescription] = useState(initialData?.description || "")
  const [weatherTags, setWeatherTags] = useState<string[]>(initialData?.tags || [])
  const [weatherMetrics, setWeatherMetrics] = useState<WeatherSnapshot | undefined>(initialData?.metrics)

  // Update form when initialData changes (for editing or auto-fill prefill)
  useEffect(() => {
    if (initialData) {
      setWeatherTypes(initialData.weatherTypes || [])
      setWeatherImpact(initialData.impact != null ? impactToNumber(initialData.impact) : null)
      setWeatherDescription(initialData.description || "")
      setWeatherTags(initialData.tags || [])
      setWeatherMetrics(initialData.metrics)
    } else if (isOpen && !isEditing) {
      setWeatherTypes([])
      setWeatherImpact(null)
      setWeatherDescription("")
      setWeatherTags([])
      setWeatherMetrics(undefined)
    }
  }, [initialData, isOpen, isEditing])

  const resetForm = () => {
    setWeatherTypes([])
    setWeatherImpact(null)
    setWeatherDescription("")
    setWeatherTags([])
    setWeatherMetrics(undefined)
  }

  const handleSave = () => {
    if (weatherTypes.length === 0) {
      alert("Please select at least one weather type")
      return
    }

    onSave({
      weatherTypes,
      impact: weatherImpact ?? undefined, // null stays "not recorded"
      description: weatherDescription,
      tags: weatherTags,
      metrics: weatherMetrics,
    })

    resetForm()
    onClose()
  }

  const handleCancel = () => {
    resetForm()
    onClose()
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-blue-500" />
            {isEditing ? 'Edit Weather Entry' : 'Add Weather Entry'}
          </DialogTitle>
          <DialogDescription>
            {isEditing ? 'Update your weather tracking entry' : 'Track how today\'s weather is affecting you'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          {weatherMetrics && (
            <div className="rounded-md border border-border bg-muted/40 p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-foreground">
                  Attached weather readings ({weatherMetrics.locationLabel})
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={() => setWeatherMetrics(undefined)}
                >
                  Remove readings
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {formatWeatherSummary(weatherMetrics, temperatureUnit)}
              </p>
            </div>
          )}

          {/* Weather Type */}
          <div className="space-y-3">
            <Label className="text-base font-medium">Today's Weather (select all that apply)</Label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {WEATHER_TYPES.map((type) => {
                const WeatherIcon = WEATHER_ICONS[type] || Cloud
                const isSelected = weatherTypes.includes(type)
                return (
                  <Button
                    key={type}
                    type="button"
                    variant={isSelected ? "default" : "outline"}
                    aria-pressed={isSelected}
                    onClick={() => {
                      if (isSelected) {
                        setWeatherTypes(weatherTypes.filter(t => t !== type))
                      } else {
                        setWeatherTypes([...weatherTypes, type])
                      }
                    }}
                    className="flex flex-col gap-1 h-auto py-3"
                  >
                    <WeatherIcon className="h-4 w-4" />
                    <span className="text-xs">{type}</span>
                  </Button>
                )
              })}
            </div>
            {weatherTypes.length > 0 && (
              <div className="text-sm text-muted-foreground">
                Selected: {weatherTypes.join(", ")}
              </div>
            )}
          </div>

          {/* Weather Impact — 1–10 scale with the old labels as anchor points */}
          <div className="space-y-3">
            {/* This field was ALREADY three-state — it rendered "— (drag to
                set)" for null — but a slider cannot express "unset", so the
                thumb still sat at 5 and any drag committed a value. The tap
                control can hold the state the data model already had. */}
            <SeverityInput
              value={weatherImpact ?? undefined}
              onChange={(v) => setWeatherImpact(v ?? null)}
              title="Impact on you"
              allowNone={false}
              voiceSlot="weather:impact"
            />
            <div className="flex justify-between text-xs text-muted-foreground">
              {IMPACT_ANCHORS.map((a) => (
                <span key={a.value} className="text-center">{a.label}</span>
              ))}
            </div>
            {weatherImpact == null && (
              <p className="text-xs text-muted-foreground italic">
                Leave it untouched if you didn&apos;t track impact — that records &ldquo;not recorded,&rdquo; not &ldquo;no impact.&rdquo;
              </p>
            )}
          </div>

          {/* Description */}
          <div className="space-y-3">
            <Label htmlFor="weather-form-description" className="text-base font-medium">Description</Label>
            <Textarea id="weather-form-description"
              value={weatherDescription}
              onChange={(e) => setWeatherDescription(e.target.value)}
              placeholder="How is the weather affecting you today? Any specific symptoms or feelings?"
              className="min-h-[80px]"
            />
          </div>

          {/* Tags */}
          <div className="space-y-3">
            <Label className="text-base font-medium">Tags</Label>
            <TagInput
              value={weatherTags}
              onChange={setWeatherTags}
              placeholder="Add tags like 'barometric-pressure', 'seasonal', 'storm-front'..."
            />
          </div>

          {/* Action Buttons */}
          <div className="flex gap-3 pt-4">
            <Button onClick={handleCancel} variant="outline" className="flex-1">
              Cancel
            </Button>
            <Button onClick={handleSave} className="flex-1">
              {isEditing ? 'Update Weather Entry' : 'Save Weather Entry'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
