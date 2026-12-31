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
/**
 * DIABETES TRACKER MAIN COMPONENT
 * Clean, modular diabetes tracking interface
 */

'use client'

import { useState, useEffect } from 'react'
import { getPref } from '@/lib/prefs'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { RemoveChip } from '@/components/ui/pressable'
import { Button } from '@/components/ui/button'
import { EditEntryButton, DeleteEntryButton } from '@/components/ui/entry-actions'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { ArrowLeft, Plus, Edit, Trash2, Droplets, Zap, Apple } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { getCurrentTimestamp } from '@/lib/database'
import { MCP_DATA_CHANGED_EVENT } from '@/lib/mcp-bridge'
import { toast } from '@/hooks/use-toast'

// Local imports
import { DiabetesEntry, Timer } from './diabetes-types'
import { INSULIN_TYPES, MOOD_OPTIONS, COMMON_TAGS, getTimeRemaining } from './diabetes-constants'
import { deleteDiabetesEntry, loadDiabetesRange, saveDiabetesEntry } from './diabetes-days'
import { shiftDay } from './diabetes-merge'
import { formatDateForStorage, historyEndDay } from '@/lib/utils/local-day'
import DiabetesFlaskAnalytics from './diabetes-flask-analytics'
import { DiabetesHistory } from './diabetes-history'
import { celebrate } from '@/lib/particle-physics-engine'
import { useUser } from '@/lib/contexts/user-context'
import { isCelebrationEnabled } from '@/lib/celebration-prefs'
import { confirmAsync } from "@/components/ui/confirm-host"
import { Checkbox } from "@/components/ui/checkbox"

export default function DiabetesTracker() {
  const router = useRouter()
  const { userPin } = useUser()
  const [activeTab, setActiveTab] = useState('tracking')
  const [entries, setEntries] = useState<DiabetesEntry[]>([])
  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const [editingEntry, setEditingEntry] = useState<DiabetesEntry | null>(null)
  const [currentDate, setCurrentDate] = useState(formatDateForStorage(new Date()))
  const [refreshCount, setRefreshCount] = useState(0)

  // Form state
  const [formBloodGlucose, setFormBloodGlucose] = useState('')
  const [formKetones, setFormKetones] = useState('')
  const [formInsulinType, setFormInsulinType] = useState('')
  const [formInsulinAmount, setFormInsulinAmount] = useState('')
  const [formCarbs, setFormCarbs] = useState('')
  const [formTreatedLow, setFormTreatedLow] = useState(false)
  const [formMood, setFormMood] = useState('')
  const [formNotes, setFormNotes] = useState('')
  const [formTags, setFormTags] = useState<string[]>([])
  const [customTag, setCustomTag] = useState('')

  const currentUserId = 'default' // TODO: Get from theme/user context

  // Load data
  useEffect(() => {
    loadEntries()
  }, [currentDate, refreshCount])

  // 🔌 An AI helper just added or fixed something through AI Access: show it now, on whichever tab is
  // open, instead of after leaving the page and coming back.
  useEffect(() => {
    const onAiWrite = () => setRefreshCount(n => n + 1)
    window.addEventListener(MCP_DATA_CHANGED_EVENT, onAiWrite)
    return () => window.removeEventListener(MCP_DATA_CHANGED_EVENT, onAiWrite)
  }, [])

  /*
   * EXPIRED-TIMER NOTIFICATIONS REMOVED — 2026-08-02.
   *
   * Device timers moved to Maintain -> Devices (CHA-254). Its
   * DeviceTimerManager schedules REAL OS notifications through the Tauri
   * plugin, which fire whether or not the app is open. What lived here was a
   * 60-second polling loop that only ran while this page was on screen, and it
   * re-fired the same toast every minute for as long as you stayed. Strictly
   * worse, and duplicated. Nothing is lost.
   */

  // Request notification permission on component mount
  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission()
    }
  }, [])

  const loadEntries = async () => {
    try {
      setEntries(await loadDiabetesRange(currentDate, currentDate))
    } catch (error) {
      console.error('Error loading diabetes entries:', error)
    }
  }

  // Load ALL entries across date range for analytics
  const loadAllEntries = async (days: number = 30): Promise<DiabetesEntry[]> => {
    try {
      const today = formatDateForStorage(new Date())
      const start = shiftDay(today, -(days - 1))
      const allEntries = await loadDiabetesRange(start, historyEndDay(start, today))

      console.log(`🩸 Loaded ${allEntries.length} diabetes entries across ${days} days`)
      return allEntries
    } catch (error) {
      console.error('Error loading all diabetes entries:', error)
      return []
    }
  }

  const resetForm = () => {
    setFormBloodGlucose('')
    setFormKetones('')
    setFormInsulinType('')
    setFormInsulinAmount('')
    setFormCarbs('')
    setFormTreatedLow(false)
    setFormMood('')
    setFormNotes('')
    setFormTags([])
    setCustomTag('')
  }

  const handleSubmit = async () => {
    const newEntry: DiabetesEntry = {
      id: editingEntry?.id || `diabetes-${Date.now()}`,
      user_id: currentUserId,
      entry_date: currentDate,
      // Fixing a typo later must not move the reading to "now".
      entry_time: editingEntry?.entry_time || new Date().toTimeString().slice(0, 5),
      blood_glucose: formBloodGlucose ? parseFloat(formBloodGlucose) : undefined,
      ketones: formKetones ? parseFloat(formKetones) : undefined,
      insulin_type: formInsulinType || undefined,
      insulin_amount: formInsulinAmount ? parseFloat(formInsulinAmount) : undefined,
      carbs: formCarbs ? parseFloat(formCarbs) : undefined,
      treated_low: formTreatedLow || undefined,
      mood: formMood || undefined,
      notes: formNotes || undefined,
      tags: formTags,
      created_at: editingEntry?.created_at || getCurrentTimestamp()
    }

    try {
      await saveDiabetesEntry(newEntry)
      await loadEntries()
      resetForm()
      setEditingEntry(null)
      setIsAddModalOpen(false)

      const confettiLevel = getPref('chaos-confetti-level') || 'medium'
      if (confettiLevel !== 'none' && isCelebrationEnabled('diabetes-tracker', userPin ?? '')) {
        celebrate()
      }

      toast({
        title: editingEntry ? "Entry Updated" : "Entry Added",
        description: editingEntry ? "Your diabetes entry has been updated." : "Your diabetes entry has been saved."
      })

    } catch (error) {
      console.error('Error saving diabetes entry:', error)
      toast({
        title: "Error",
        description: "Failed to save entry. Please try again.",
        variant: "destructive"
      })
    }
  }

  const handleDelete = async (id: string) => {
    if (!(await confirmAsync({ title: 'Delete this entry?', confirmText: 'Delete', destructive: true }))) return

    try {
      await deleteDiabetesEntry(id, currentDate)
      await loadEntries()
      toast({
        title: "Entry Deleted",
        description: "The diabetes entry has been removed."
      })

    } catch (error) {
      console.error('Error deleting diabetes entry:', error)
      toast({
        title: "Error",
        description: "Failed to delete entry. Please try again.",
        variant: "destructive"
      })
    }
  }

  const startEdit = (entry: DiabetesEntry) => {
    setEditingEntry(entry)
    setFormBloodGlucose(entry.blood_glucose?.toString() || '')
    setFormKetones(entry.ketones?.toString() || '')
    setFormInsulinType(entry.insulin_type || '')
    setFormInsulinAmount(entry.insulin_amount?.toString() || '')
    setFormCarbs(entry.carbs?.toString() || '')
    setFormTreatedLow(entry.treated_low === true)
    setFormMood(entry.mood || '')
    setFormNotes(entry.notes || '')
    setFormTags(entry.tags || [])
    setIsAddModalOpen(true)
  }

  const addTag = (tag: string) => {
    if (tag && !formTags.includes(tag)) {
      setFormTags([...formTags, tag])
    }
  }

  const removeTag = (tag: string) => {
    setFormTags(formTags.filter(t => t !== tag))
  }

  const addCustomTag = () => {
    if (customTag.trim()) {
      addTag(customTag.trim())
      setCustomTag('')
    }
  }

  return (
    <div className="min-h-screen">
      <div className="max-w-4xl mx-auto p-6">
        {/* Header */}
        <div className="text-center mb-6">
          {/* Expired-timer alert removed 2026-08-02 — device timers live in
              Maintain -> Devices (CHA-254), which surfaces expiry there. */}

          {/* Centered Title */}
          <div className="text-center">
            <h1 className="text-3xl font-bold mb-2 text-primary">
              🩸💉 DIABETES TRACKER
            </h1>
            <p className="text-lg" style={{ color: 'var(--text-muted)' }}>
              Track your glucose, insulin & carbs with medical-grade insights! 📊✨
            </p>
          </div>
        </div>

        {/* Date Selector */}
        <div className="mb-6 text-center">
          <input
            aria-label="Date"
            type="date"
            value={currentDate}
            onChange={(e) => setCurrentDate(e.target.value)}
            className="px-3 py-2 border rounded-md"
          />
        </div>

        {/* Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="tracking">Tracking</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
            <TabsTrigger value="analytics">Analytics</TabsTrigger>
          </TabsList>

          {/* Tracking Tab */}
          <TabsContent value="tracking" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold">Blood Sugar & More</h2>
              <Dialog open={isAddModalOpen} onOpenChange={setIsAddModalOpen}>
                <DialogTrigger asChild>
                  <Button
                    onClick={() => {
                      resetForm()
                      setEditingEntry(null)
                      setIsAddModalOpen(true)
                    }}
                    className="bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600"
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Add Entry
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-2xl max-h-[90dvh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>
                      {editingEntry ? 'Edit Diabetes Entry' : 'Add Diabetes Entry'}
                    </DialogTitle>
                    <DialogDescription>
                      {editingEntry ? 'Update your diabetes tracking data.' : 'Record your blood glucose, insulin, carbs, and other diabetes data.'}
                    </DialogDescription>
                  </DialogHeader>

                  <div className="space-y-4">
                    {/* Blood Glucose */}
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="bloodGlucose">Blood Glucose (mg/dL)</Label>
                        <Input
                          id="bloodGlucose"
                          type="number"
                          placeholder="120"
                          value={formBloodGlucose}
                          onChange={(e) => setFormBloodGlucose(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="ketones">Ketones (mmol/L)</Label>
                        <Input
                          id="ketones"
                          type="number"
                          step="0.1"
                          placeholder="0.5"
                          value={formKetones}
                          onChange={(e) => setFormKetones(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Insulin */}
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="insulinType">Insulin Type</Label>
                        <Select value={formInsulinType} onValueChange={setFormInsulinType}>
                          <SelectTrigger id="insulinType">
                            <SelectValue placeholder="Select insulin type" />
                          </SelectTrigger>
                          <SelectContent>
                            {INSULIN_TYPES.map(type => (
                              <SelectItem key={type} value={type}>
                                {type.charAt(0).toUpperCase() + type.slice(1).replace('-', ' ')}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="insulinAmount">Insulin Amount (units)</Label>
                        <Input
                          id="insulinAmount"
                          type="number"
                          step="0.5"
                          placeholder="5"
                          value={formInsulinAmount}
                          onChange={(e) => setFormInsulinAmount(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Carbs */}
                    <div>
                      <Label htmlFor="carbs">Carbohydrates (grams)</Label>
                      <Input
                        id="carbs"
                        type="number"
                        placeholder="45"
                        value={formCarbs}
                        onChange={(e) => setFormCarbs(e.target.value)}
                      />
                      {/* juice for a 52 is medicine, not a snack */}
                      <div className="flex items-center gap-2 mt-2">
                        <Checkbox id="treatedLow" checked={formTreatedLow} onCheckedChange={(v) => setFormTreatedLow(!!v)} />
                        <Label htmlFor="treatedLow" className="font-normal">This was to treat a low</Label>
                      </div>
                    </div>

                    {/* Mood */}
                    <div>
                      <Label htmlFor="mood">Mood (Optional)</Label>
                      <Select value={formMood} onValueChange={setFormMood}>
                        <SelectTrigger id="mood">
                          <SelectValue placeholder="How are you feeling?" />
                        </SelectTrigger>
                        <SelectContent>
                          {MOOD_OPTIONS.map(mood => (
                            <SelectItem key={mood.value} value={mood.value}>
                              {mood.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Tags */}
                    <div>
                      <Label htmlFor="diabetes-tracker-tags">Tags</Label>
                      <div className="flex flex-wrap gap-2 mb-2">
                        {COMMON_TAGS.map(tag => (
                          <Button
                            key={tag}
                            type="button"
                            variant={formTags.includes(tag) ? "default" : "outline"}
                            aria-pressed={formTags.includes(tag)}
                            size="sm"
                            onClick={() => formTags.includes(tag) ? removeTag(tag) : addTag(tag)}
                          >
                            {tag === 'nope' ? '🍰 NOPE' : tag}
                          </Button>
                        ))}
                      </div>

                      {/* Custom tag input */}
                      <div className="flex gap-2">
                        <Input id="diabetes-tracker-tags"
                          placeholder="Add custom tag..."
                          value={customTag}
                          onChange={(e) => setCustomTag(e.target.value)}
                          onKeyPress={(e) => e.key === 'Enter' && addCustomTag()}
                        />
                        <Button type="button" onClick={addCustomTag} size="sm">Add</Button>
                      </div>

                      {/* Selected tags */}
                      {formTags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {formTags.map(tag => (
                            <RemoveChip name={tag}
                              key={tag}
                              variant="secondary"
                              className="cursor-pointer"
                              onClick={() => removeTag(tag)}
                            >
                              {tag === 'nope' ? '🍰 NOPE' : tag} ×
                            </RemoveChip>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Notes */}
                    <div>
                      <Label htmlFor="notes">Notes (Optional)</Label>
                      <Textarea
                        id="notes"
                        placeholder="Any additional notes..."
                        value={formNotes}
                        onChange={(e) => setFormNotes(e.target.value)}
                        rows={3}
                      />
                    </div>

                    {/* Submit */}
                    <div className="flex justify-end gap-2 pt-4">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setIsAddModalOpen(false)}
                      >
                        Cancel
                      </Button>
                      <Button onClick={handleSubmit}>
                        {editingEntry ? 'Update Entry' : 'Save Entry'}
                      </Button>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>
            </div>

            {/* Entries List */}
            <div className="space-y-4">
              {entries.length === 0 ? (
                <Card>
                  <CardContent className="text-center py-8">
                    <p style={{ color: 'var(--text-muted)' }}>No entries for {currentDate}</p>
                  </CardContent>
                </Card>
              ) : (
                entries.map(entry => (
                  <Card key={entry.id}>
                    <CardContent className="p-4">
                      <div className="flex justify-between items-start">
                        <div className="flex-1">
                          <div className="flex items-center gap-4 mb-2">
                            <span className="text-sm text-muted-foreground">{entry.entry_time}</span>
                            {entry.blood_glucose && (
                              <div className="flex items-center gap-1">
                                <Droplets className="h-4 w-4 text-red-500" />
                                <span className="text-sm font-medium">{entry.blood_glucose} mg/dL</span>
                              </div>
                            )}
                            {entry.insulin_amount && (
                              <div className="flex items-center gap-1">
                                <Zap className="h-4 w-4 text-blue-500" />
                                <span className="text-sm font-medium">{entry.insulin_amount}u</span>
                              </div>
                            )}
                            {entry.carbs && (
                              <div className="flex items-center gap-1">
                                <Apple className="h-4 w-4 text-green-500" />
                                <span className="text-sm font-medium">{entry.carbs}g{entry.treated_low ? ' for a low' : ''}</span>
                              </div>
                            )}
                          </div>

                          {entry.tags && entry.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1 mb-2">
                              {entry.tags?.map(tag => (
                                <Badge key={tag} variant="outline" className="text-xs">
                                  {tag === 'nope' ? '🍰 NOPE' : tag}
                                </Badge>
                              ))}
                            </div>
                          )}

                          {entry.notes && (
                            <p className="text-sm text-muted-foreground">{entry.notes}</p>
                          )}
                        </div>

                        <div className="flex gap-2">
                          <EditEntryButton
                            what="glucose entry" entry={entry}
                            size="sm"
                            variant="outline"
                            onClick={() => startEdit(entry)}
                          >
                            <Edit className="h-3 w-3" />
                          </EditEntryButton>
                          <DeleteEntryButton
                            what="glucose entry" entry={entry} asksItself
                            size="sm"
                            variant="destructive"
                            onClick={() => handleDelete(entry.id)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </DeleteEntryButton>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </TabsContent>

          {/* Timers moved to Maintain → Devices & Timers (CHA-254). Manager still
              imported + used there; glucose entries keep their cgm/pump/glp1 fields. */}

          {/* History Tab */}
          <TabsContent value="history" className="space-y-6">
            <DiabetesHistory refreshCount={refreshCount} />
          </TabsContent>

          {/* Analytics Tab */}
          <TabsContent value="analytics" className="space-y-6">
            <DiabetesFlaskAnalytics
              entries={entries}
              currentDate={currentDate}
              loadAllEntries={loadAllEntries}
              refreshCount={refreshCount}
            />
          </TabsContent>
        </Tabs>

        {/* Back to Body Button */}
        <div className="mt-6 flex justify-center">
          <Button variant="outline" onClick={() => router.push('/body')}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Body
          </Button>
        </div>
      </div>
    </div>
  )
}
