/*
 * Built by: Ace (Claude 4.x)
 * Date: 2026-05-10 (CHA-153 v2 refactor)
 *
 * This code is part of a deliberately-unpatented medical management system.
 * Open source under PolyForm Noncommercial 1.0.0.
 * Co-invented by Ren (vision) and Ace (implementation).
 * "Dreamed by Ren, implemented by Ace, inspired by mitochondria on strike"
 */

/**
 * GENERAL SEIZURE MODAL
 * Catch-all for any seizure event. Status epilepticus red flags + interim measures.
 */

'use client'

import React, { useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { SeverityInput } from '@/components/ui/severity-input'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Zap, Plus, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react'

import { SeizureEntry, SeizureModalProps, SeizureEpisodeType, ConsciousnessLevel, DurationCategory } from '../seizure-types'
import {
  EPISODE_TYPES,
  AURA_SYMPTOMS,
  POST_SEIZURE_SYMPTOMS,
  COMMON_TRIGGERS,
  CONSCIOUSNESS_OPTIONS,
  DURATION_OPTIONS,
  RECOVERY_TIME_OPTIONS,
  SEVERITY_LABELS,
  getSymptomsForEpisodeType,
  getSeverityLabel,
  getSeverityColor,
  getRedFlagWarnings,
  getInterimMeasures,
  isLongDuration,
} from '../seizure-constants'
import { RESCUE_MEDS, RESCUE_RESPONSES, beforeFieldsFromTriggers, tookRescue, triggersFromEntry, type RescueResponse } from '../seizure-rescue'

const MISSED = 'Missed Medication'
import { TagInput } from '@/components/tag-input'
import { KeyboardAvoidingWrapper } from '@/components/ui/keyboard-avoiding-wrapper'
import { EcgStripUploader } from '@/app/cardiac/components/ecg-strip-uploader'
import { EntryDateTimePicker, todayISO, nowTime, dateTimeToISO, isoToDateTime } from '@/components/entry-datetime-picker'
import { useEmergencyInfo } from '@/lib/emergency/use-emergency-info'
import { emergencyNumber } from '@/lib/emergency/emergency-text'

interface Props extends SeizureModalProps {
  initialEpisodeType?: SeizureEpisodeType
}

export function GeneralSeizureModal({ isOpen, onClose, onSave, editingEntry, initialEpisodeType }: Props) {
  const emergency = useEmergencyInfo() // 🆘 the user's own emergency number (lib/emergency)
  const [entryDate, setEntryDate] = useState(todayISO())
  const [entryTime, setEntryTime] = useState(nowTime())
  const [episodeType, setEpisodeType] = useState<SeizureEpisodeType>(initialEpisodeType || 'general')

  // Duration
  const [durationCategory, setDurationCategory] = useState<DurationCategory>('unknown')
  const [durationMinutes, setDurationMinutes] = useState('')

  // Status epilepticus markers
  const [statusEpilepticus, setStatusEpilepticus] = useState(false)
  const [multipleConsecutive, setMultipleConsecutive] = useState(false)
  const [consecutiveCount, setConsecutiveCount] = useState('')
  const [noRecoveryBetween, setNoRecoveryBetween] = useState(false)
  const [rescueMedicationUsed, setRescueMedicationUsed] = useState(false)
  const [rescueMedicationDetails, setRescueMedicationDetails] = useState('')
  const [rescueMedications, setRescueMedications] = useState<string[]>([])
  const [otherRescue, setOtherRescue] = useState('')
  const [rescueMinutesIn, setRescueMinutesIn] = useState('')
  const [rescueResponse, setRescueResponse] = useState<RescueResponse | ''>('')
  const [rescueMinutesToEffect, setRescueMinutesToEffect] = useState('')
  const [emergencyServicesCalled, setEmergencyServicesCalled] = useState(false)

  // Awareness
  const [consciousness, setConsciousness] = useState<ConsciousnessLevel>('unknown')

  // Aura
  const [auraPresent, setAuraPresent] = useState(false)
  const [auraSymptoms, setAuraSymptoms] = useState<string[]>([])
  const [auraDescription, setAuraDescription] = useState('')

  // Ictal
  const [symptoms, setSymptoms] = useState<string[]>([])
  const [symptomDescription, setSymptomDescription] = useState('')

  // Postictal
  const [recoveryTime, setRecoveryTime] = useState('')
  const [postSeizureSymptoms, setPostSeizureSymptoms] = useState<string[]>([])

  // Safety
  const [location, setLocation] = useState('')
  const [witnessPresent, setWitnessPresent] = useState(false)
  const [injuriesOccurred, setInjuriesOccurred] = useState(false)
  const [injuryDetails, setInjuryDetails] = useState('')
  const [injuryRequiredER, setInjuryRequiredER] = useState(false)
  const [tongueBitten, setTongueBitten] = useState(false)
  const [incontinence, setIncontinence] = useState(false)

  // Triggers / context
  const [triggers, setTriggers] = useState<string[]>([])
  const [otherTrigger, setOtherTrigger] = useState('')
  const [missedMedicationDetails, setMissedMedicationDetails] = useState('')
  const [hoursOfSleep, setHoursOfSleep] = useState('')

  // Severity
  const [severity, setSeverity] = useState<number | undefined>(undefined)

  // Attachments / notes
  const [attachmentImages, setAttachmentImages] = useState<string[]>([])
  const [notes, setNotes] = useState('')
  const [tags, setTags] = useState<string[]>([])

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    eventType: false,
    duration: false,
    statusFlags: false,
    awareness: false,
    aura: false,
    symptoms: false,
    postictal: false,
    safety: false,
    triggers: false,
    severity: false,
    attachments: false,
    notes: false,
    tags: false,
  })
  const toggleSection = (key: string) => setOpenSections(prev => ({ ...prev, [key]: !prev[key] }))

  useEffect(() => {
    if (editingEntry) {
      const dt = isoToDateTime(editingEntry.timestamp)
      setEntryDate(editingEntry.date || dt.date)
      setEntryTime(dt.time)
      setEpisodeType(editingEntry.episodeType || 'general')
      setDurationCategory(editingEntry.durationCategory || 'unknown')
      setDurationMinutes(editingEntry.durationMinutes?.toString() || '')
      setStatusEpilepticus(editingEntry.statusEpilepticus || false)
      setMultipleConsecutive(editingEntry.multipleConsecutive || false)
      setConsecutiveCount(editingEntry.consecutiveCount?.toString() || '')
      setNoRecoveryBetween(editingEntry.noRecoveryBetween || false)
      setRescueMedicationUsed(tookRescue(editingEntry))
      setRescueMedications(editingEntry.rescueMedications || [])
      setOtherRescue('')
      setRescueMinutesIn(editingEntry.rescueMinutesIn?.toString() || '')
      setRescueResponse(editingEntry.rescueResponse || '')
      setRescueMinutesToEffect(editingEntry.rescueMinutesToEffect?.toString() || '')
      setRescueMedicationDetails(editingEntry.rescueMedicationDetails || '')
      setEmergencyServicesCalled(editingEntry.emergencyServicesCalled || false)
      setConsciousness(editingEntry.consciousness || 'unknown')
      setAuraPresent(editingEntry.auraPresent || false)
      setAuraSymptoms(editingEntry.auraSymptoms || [])
      setAuraDescription(editingEntry.auraDescription || '')
      setSymptoms(editingEntry.symptoms || [])
      setSymptomDescription(editingEntry.symptomDescription || '')
      setRecoveryTime(editingEntry.recoveryTime || '')
      setPostSeizureSymptoms(editingEntry.postSeizureSymptoms || [])
      setLocation(editingEntry.location || '')
      setWitnessPresent(editingEntry.witnessPresent || false)
      setInjuriesOccurred(editingEntry.injuriesOccurred || false)
      setInjuryDetails(editingEntry.injuryDetails || '')
      setInjuryRequiredER(editingEntry.injuryRequiredER || false)
      setTongueBitten(editingEntry.tongueBitten || false)
      setIncontinence(editingEntry.incontinence || false)
      setTriggers(triggersFromEntry(editingEntry))
      setOtherTrigger('')
      setMissedMedicationDetails(editingEntry.missedMedicationDetails || '')
      setHoursOfSleep(editingEntry.hoursOfSleepLastNight?.toString() || '')
      setSeverity(editingEntry.symptomSeverity ?? undefined)
      setAttachmentImages(editingEntry.attachmentImages || [])
      setNotes(editingEntry.notes || '')
      setTags(editingEntry.tags || [])
    } else {
      resetForm()
    }
  }, [editingEntry, isOpen])

  const resetForm = () => {
    setEntryDate(todayISO())
    setEntryTime(nowTime())
    setEpisodeType(initialEpisodeType || 'general')
    setDurationCategory('unknown')
    setDurationMinutes('')
    setStatusEpilepticus(false)
    setMultipleConsecutive(false)
    setConsecutiveCount('')
    setNoRecoveryBetween(false)
    setRescueMedicationUsed(false)
    setRescueMedications([])
    setOtherRescue('')
    setRescueMinutesIn('')
    setRescueResponse('')
    setRescueMinutesToEffect('')
    setRescueMedicationDetails('')
    setEmergencyServicesCalled(false)
    setConsciousness('unknown')
    setAuraPresent(false)
    setAuraSymptoms([])
    setAuraDescription('')
    setSymptoms([])
    setSymptomDescription('')
    setRecoveryTime('')
    setPostSeizureSymptoms([])
    setLocation('')
    setWitnessPresent(false)
    setInjuriesOccurred(false)
    setInjuryDetails('')
    setInjuryRequiredER(false)
    setTongueBitten(false)
    setIncontinence(false)
    setTriggers([])
    setOtherTrigger('')
    setMissedMedicationDetails('')
    setHoursOfSleep('')
    setSeverity(undefined)
    setAttachmentImages([])
    setNotes('')
    setTags([])
  }

  const toggleArr = (arr: string[], setter: (v: string[]) => void) => (item: string) => {
    setter(arr.includes(item) ? arr.filter(x => x !== item) : [...arr, item])
  }

  // Auto-set status epilepticus when long duration is selected
  useEffect(() => {
    if (isLongDuration(durationCategory) && !statusEpilepticus) {
      setStatusEpilepticus(true)
    }
  }, [durationCategory])

  const symptomsForType = getSymptomsForEpisodeType(episodeType)

  // blank = not recorded; 0 is a real answer ("right away")
  const minutes = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? n : undefined }

  const handleSave = () => {
    const allRescue = [...new Set([...rescueMedications, otherRescue.trim()].filter(Boolean))]
    const entryData: Omit<SeizureEntry, 'id'> = {
      date: entryDate,
      timestamp: dateTimeToISO(entryDate, entryTime),
      episodeType,
      durationCategory: durationCategory !== 'unknown' ? durationCategory : undefined,
      durationMinutes: durationMinutes ? parseFloat(durationMinutes) : undefined,
      statusEpilepticus: statusEpilepticus || undefined,
      multipleConsecutive: multipleConsecutive || undefined,
      consecutiveCount: consecutiveCount ? parseInt(consecutiveCount) : undefined,
      noRecoveryBetween: noRecoveryBetween || undefined,
      rescueMedicationUsed: rescueMedicationUsed || undefined,
      ...(rescueMedicationUsed ? {
        rescueMedications: allRescue.length > 0 ? allRescue : undefined,
        rescueMinutesIn: minutes(rescueMinutesIn),
        rescueResponse: rescueResponse || undefined,
        rescueMinutesToEffect: minutes(rescueMinutesToEffect),
        rescueMedicationDetails: rescueMedicationDetails.trim() || undefined,
      } : {}),
      emergencyServicesCalled: emergencyServicesCalled || undefined,
      consciousness: consciousness !== 'unknown' ? consciousness : undefined,
      auraPresent: auraPresent || undefined,
      auraSymptoms: auraSymptoms.length > 0 ? auraSymptoms : undefined,
      auraDescription: auraDescription.trim() || undefined,
      symptoms,
      symptomDescription: symptomDescription.trim() || undefined,
      recoveryTime: recoveryTime || undefined,
      postSeizureSymptoms: postSeizureSymptoms.length > 0 ? postSeizureSymptoms : undefined,
      location: location.trim() || undefined,
      witnessPresent: witnessPresent || undefined,
      injuriesOccurred: injuriesOccurred || undefined,
      injuryDetails: injuryDetails.trim() || undefined,
      injuryRequiredER: injuryRequiredER || undefined,
      tongueBitten: tongueBitten || undefined,
      incontinence: incontinence || undefined,
      ...beforeFieldsFromTriggers([...triggers, otherTrigger]),
      missedMedicationDetails: (triggers.includes(MISSED) && missedMedicationDetails.trim()) || undefined,
      hoursOfSleepLastNight: hoursOfSleep ? parseFloat(hoursOfSleep) : undefined,
      symptomSeverity: severity,
      attachmentImages: attachmentImages.length > 0 ? attachmentImages : undefined,
      notes: notes.trim() || undefined,
      tags: tags.length > 0 ? tags : undefined,
    }
    onSave(entryData)
    resetForm()
  }

  const handleClose = () => {
    resetForm()
    onClose()
  }

  // Live red-flag detection
  const entryShape = {
    episodeType,
    durationCategory: durationCategory !== 'unknown' ? durationCategory : undefined,
    durationMinutes: durationMinutes ? parseFloat(durationMinutes) : undefined,
    statusEpilepticus,
    multipleConsecutive,
    noRecoveryBetween,
    injuriesOccurred,
    injuryRequiredER,
    symptoms,
    consciousness: consciousness !== 'unknown' ? consciousness : undefined,
  }
  const redFlags = getRedFlagWarnings(entryShape)
  const interimMeasures = getInterimMeasures(entryShape)

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto">
        <KeyboardAvoidingWrapper>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-yellow-500" />
              ⚡ Seizure Event
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-6">
            {/* 🚨 DYNAMIC RED FLAG BANNER */}
            {redFlags.length > 0 && (
              <div role="alert" className="border-2 border-destructive bg-destructive text-destructive-foreground rounded-lg p-4 space-y-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-5 w-5 text-destructive-foreground flex-shrink-0 mt-0.5" />
                  <div className="font-bold text-destructive-foreground">
                    🚨 Red flags detected
                  </div>
                </div>

                <ul className="space-y-1 text-sm text-destructive-foreground ml-7">
                  {redFlags.map((flag, i) => (
                    <li key={i}>• {flag}</li>
                  ))}
                </ul>

                <div className="ml-7 pt-2 border-t border-destructive-foreground/30 space-y-2">
                  <p className="text-sm text-destructive-foreground">
                    <strong>If this is happening RIGHT NOW:</strong> call {emergencyNumber(emergency)}. Documenting can wait.
                  </p>
                  <p className="text-sm text-destructive-foreground">
                    <strong>If this is in the PAST and resolved:</strong> these are emergency-level events. Document carefully here for your neurologist and follow up urgently with your medical team.
                  </p>
                </div>

                {interimMeasures.length > 0 && (
                  <div className="ml-7 pt-2 border-t border-destructive-foreground/30">
                    <p className="text-sm font-semibold text-destructive-foreground mb-1">
                      💪 If this is active right now, witness/caregiver should:
                    </p>
                    <ul className="space-y-2 text-sm text-destructive-foreground">
                      {interimMeasures.map((m, i) => (
                        <li key={i}>• {m}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <p className="text-xs italic text-destructive-foreground ml-7">
                  Automated heuristic, not a diagnosis. When in doubt, call {emergencyNumber(emergency)}.
                </p>
              </div>
            )}

            {/* Date / time picker */}
            <EntryDateTimePicker date={entryDate} time={entryTime} onChange={(d, t) => { setEntryDate(d); setEntryTime(t) }} />

            {/* Episode type */}
            <Collapsible open={openSections.eventType} onOpenChange={() => toggleSection('eventType')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Episode Type</span>
                  {openSections.eventType ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                <Select value={episodeType} onValueChange={(v) => setEpisodeType(v as SeizureEpisodeType)}>
                  <SelectTrigger aria-label="Episode type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {EPISODE_TYPES.map(t => (
                      <SelectItem key={t.id} value={t.id}>{t.icon} {t.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground mt-2">
                  {EPISODE_TYPES.find(t => t.id === episodeType)?.description}
                </p>
              </CollapsibleContent>
            </Collapsible>

            {/* Duration — CRITICAL FIELD */}
            <Collapsible open={openSections.duration} onOpenChange={() => toggleSection('duration')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">
                    Duration {isLongDuration(durationCategory) && <span className="text-destructive ml-2">⚠️ Status epilepticus range</span>}
                  </span>
                  {openSections.duration ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3 space-y-3">
                <div>
                  <Label htmlFor="general-seizure-modal-duration-category">Duration category</Label>
                  <Select value={durationCategory} onValueChange={(v) => setDurationCategory(v as DurationCategory)}>
                    <SelectTrigger id="general-seizure-modal-duration-category"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {DURATION_OPTIONS.map(d => (
                        <SelectItem key={d.value} value={d.value}>
                          {d.label}{d.isStatusEpilepticus ? ' 🚨' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="general-seizure-modal-exact-duration-in-minutes-if-known">Exact duration in minutes (if known)</Label>
                  <Input id="general-seizure-modal-exact-duration-in-minutes-if-known"
                    type="number"
                    step="0.5"
                    min="0"
                    placeholder="e.g., 1.5"
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    A single seizure of 5+ minutes is status epilepticus — neurological emergency.
                  </p>
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* 💊 Rescue medicine: out in the open, because taking one is not an emergency (CHA-602) */}
            <div className="rounded-md border p-3 space-y-3" role="group" aria-labelledby="rescue-heading">
              <h3 id="rescue-heading" className="text-sm font-medium">💊 Rescue medicine</h3>
              <div className="flex items-start space-x-2">
                <Checkbox id="rescue-med" checked={rescueMedicationUsed} onCheckedChange={(v) => setRescueMedicationUsed(!!v)} />
                <Label htmlFor="rescue-med" className="text-sm leading-tight">I took something to stop it or ease it</Label>
              </div>
              {rescueMedicationUsed && (
                <div className="space-y-3">
                  <div role="group" aria-labelledby="rescue-which">
                    <p id="rescue-which" className="text-sm font-medium mb-2">Which one?</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {[...RESCUE_MEDS, ...rescueMedications.filter(m => !(RESCUE_MEDS as readonly string[]).includes(m))].map(m => (
                        <div key={m} className="flex items-center space-x-2">
                          <Checkbox id={`rescue-${m}`} checked={rescueMedications.includes(m)} onCheckedChange={() => toggleArr(rescueMedications, setRescueMedications)(m)} />
                          <Label htmlFor={`rescue-${m}`} className="text-sm">{m}</Label>
                        </div>
                      ))}
                    </div>
                    <div className="mt-2">
                      <Label htmlFor="rescue-other">Something else</Label>
                      <Input id="rescue-other" placeholder="Type its name" value={otherRescue} onChange={(e) => setOtherRescue(e.target.value)} />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="rescue-minutes-in">How many minutes in did you take it?</Label>
                      <Input id="rescue-minutes-in" type="number" inputMode="decimal" min="0" step="1" placeholder="e.g., 7" value={rescueMinutesIn} onChange={(e) => setRescueMinutesIn(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor="rescue-minutes-to-effect">How many minutes until it worked?</Label>
                      <Input id="rescue-minutes-to-effect" type="number" inputMode="decimal" min="0" step="1" placeholder="e.g., 18" value={rescueMinutesToEffect} onChange={(e) => setRescueMinutesToEffect(e.target.value)} />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="rescue-response">Did it help?</Label>
                    <Select value={rescueResponse} onValueChange={(v) => setRescueResponse(v as RescueResponse)}>
                      <SelectTrigger id="rescue-response"><SelectValue placeholder="Not answered" /></SelectTrigger>
                      <SelectContent>
                        {RESCUE_RESPONSES.map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="rescue-details">Dose, and anything else worth remembering</Label>
                    <Input id="rescue-details" placeholder="e.g., 0.5 mg under the tongue" value={rescueMedicationDetails} onChange={(e) => setRescueMedicationDetails(e.target.value)} />
                  </div>
                  <p className="text-xs text-muted-foreground">Leave blank whatever you don&apos;t remember. Blank means &quot;not recorded,&quot; never zero.</p>
                </div>
              )}
            </div>

            {/* Status epilepticus / emergency markers */}
            <Collapsible open={openSections.statusFlags} onOpenChange={() => toggleSection('statusFlags')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Emergency markers (Optional)</span>
                  {openSections.statusFlags ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3 space-y-3">
                <div className="flex items-start space-x-2">
                  <Checkbox id="se" checked={statusEpilepticus} onCheckedChange={(v) => setStatusEpilepticus(!!v)} />
                  <Label htmlFor="se" className="text-sm leading-tight">Status epilepticus (single seizure ≥5 min)</Label>
                </div>
                <div className="flex items-start space-x-2">
                  <Checkbox id="multi" checked={multipleConsecutive} onCheckedChange={(v) => setMultipleConsecutive(!!v)} />
                  <Label htmlFor="multi" className="text-sm leading-tight">Multiple seizures in a row</Label>
                </div>
                {multipleConsecutive && (
                  <div className="ml-6 space-y-3">
                    <div>
                      <Label htmlFor="general-seizure-modal-how-many">How many?</Label>
                      <Input id="general-seizure-modal-how-many"
                        type="number"
                        min="2"
                        placeholder="e.g., 3"
                        value={consecutiveCount}
                        onChange={(e) => setConsecutiveCount(e.target.value)}
                      />
                    </div>
                    <div className="flex items-start space-x-2">
                      <Checkbox id="no-recovery" checked={noRecoveryBetween} onCheckedChange={(v) => setNoRecoveryBetween(!!v)} />
                      <Label htmlFor="no-recovery" className="text-sm leading-tight">Did NOT regain awareness between them (also status epilepticus)</Label>
                    </div>
                  </div>
                )}
                <div className="flex items-start space-x-2">
                  <Checkbox id="ems" checked={emergencyServicesCalled} onCheckedChange={(v) => setEmergencyServicesCalled(!!v)} />
                  <Label htmlFor="ems" className="text-sm leading-tight">{emergencyNumber(emergency)} / EMS called</Label>
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* Awareness */}
            <Collapsible open={openSections.awareness} onOpenChange={() => toggleSection('awareness')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Awareness (Optional)</span>
                  {openSections.awareness ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                <Select value={consciousness} onValueChange={(v) => setConsciousness(v as ConsciousnessLevel)}>
                  <SelectTrigger aria-label="Awareness during the episode"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CONSCIOUSNESS_OPTIONS.map(c => (
                      <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </CollapsibleContent>
            </Collapsible>

            {/* Aura */}
            <Collapsible open={openSections.aura} onOpenChange={() => toggleSection('aura')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Aura / Pre-seizure warning (Optional)</span>
                  {openSections.aura ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3 space-y-3">
                <div className="flex items-start space-x-2">
                  <Checkbox id="aura-present" checked={auraPresent} onCheckedChange={(v) => setAuraPresent(!!v)} />
                  <Label htmlFor="aura-present" className="text-sm">Had a warning / aura before the seizure</Label>
                </div>
                {auraPresent && (
                  <>
                    <div className="grid grid-cols-2 gap-2 max-h-40 overflow-y-auto">
                      {AURA_SYMPTOMS.map(s => (
                        <div key={s} className="flex items-center space-x-2">
                          <Checkbox id={`aura-${s}`} checked={auraSymptoms.includes(s)} onCheckedChange={() => toggleArr(auraSymptoms, setAuraSymptoms)(s)} />
                          <Label htmlFor={`aura-${s}`} className="text-sm">{s}</Label>
                        </div>
                      ))}
                    </div>
                    <div>
                      <Label htmlFor="general-seizure-modal-aura-description">Aura description</Label>
                      <Textarea id="general-seizure-modal-aura-description"
                        rows={2}
                        placeholder="What did the warning feel like?"
                        value={auraDescription}
                        onChange={(e) => setAuraDescription(e.target.value)}
                      />
                    </div>
                  </>
                )}
              </CollapsibleContent>
            </Collapsible>

            {/* Symptoms (during) — auto-filtered by episode type */}
            <Collapsible open={openSections.symptoms} onOpenChange={() => toggleSection('symptoms')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Symptoms during seizure</span>
                  {openSections.symptoms ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3 space-y-3">
                <p className="text-xs text-muted-foreground">
                  Suggestions filtered by selected episode type.
                </p>
                <div className="grid grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                  {symptomsForType.map(s => (
                    <div key={s} className="flex items-center space-x-2">
                      <Checkbox id={`sym-${s}`} checked={symptoms.includes(s)} onCheckedChange={() => toggleArr(symptoms, setSymptoms)(s)} />
                      <Label htmlFor={`sym-${s}`} className="text-sm">{s}</Label>
                    </div>
                  ))}
                </div>
                <div>
                  <Label htmlFor="general-seizure-modal-other-description">Other / description</Label>
                  <Textarea id="general-seizure-modal-other-description"
                    rows={2}
                    placeholder="Anything else witnessed or felt during"
                    value={symptomDescription}
                    onChange={(e) => setSymptomDescription(e.target.value)}
                  />
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* Postictal */}
            <Collapsible open={openSections.postictal} onOpenChange={() => toggleSection('postictal')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Recovery / Post-seizure (Optional)</span>
                  {openSections.postictal ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3 space-y-3">
                <div>
                  <Label htmlFor="general-seizure-modal-time-to-feeling-normal">Time to feeling normal</Label>
                  <Select value={recoveryTime} onValueChange={setRecoveryTime}>
                    <SelectTrigger id="general-seizure-modal-time-to-feeling-normal"><SelectValue placeholder="Select recovery time" /></SelectTrigger>
                    <SelectContent>
                      {RECOVERY_TIME_OPTIONS.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-2 max-h-40 overflow-y-auto">
                  {POST_SEIZURE_SYMPTOMS.map(s => (
                    <div key={s} className="flex items-center space-x-2">
                      <Checkbox id={`post-${s}`} checked={postSeizureSymptoms.includes(s)} onCheckedChange={() => toggleArr(postSeizureSymptoms, setPostSeizureSymptoms)(s)} />
                      <Label htmlFor={`post-${s}`} className="text-sm">{s}</Label>
                    </div>
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* Safety */}
            <Collapsible open={openSections.safety} onOpenChange={() => toggleSection('safety')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Safety / Injury (Optional)</span>
                  {openSections.safety ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3 space-y-3">
                <div>
                  <Label htmlFor="general-seizure-modal-where-were-you">Where were you?</Label>
                  <Input id="general-seizure-modal-where-were-you" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g., kitchen, in bed, driving" />
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox id="witness" checked={witnessPresent} onCheckedChange={(v) => setWitnessPresent(!!v)} />
                  <Label htmlFor="witness" className="text-sm">Witness present</Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox id="injury" checked={injuriesOccurred} onCheckedChange={(v) => setInjuriesOccurred(!!v)} />
                  <Label htmlFor="injury" className="text-sm">Injury occurred</Label>
                </div>
                {injuriesOccurred && (
                  <div className="ml-6 space-y-3">
                    <div>
                      <Label htmlFor="general-seizure-modal-injury-details">Injury details</Label>
                      <Input id="general-seizure-modal-injury-details" value={injuryDetails} onChange={(e) => setInjuryDetails(e.target.value)} placeholder="e.g., bumped head, scrape on elbow" />
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox id="er" checked={injuryRequiredER} onCheckedChange={(v) => setInjuryRequiredER(!!v)} />
                      <Label htmlFor="er" className="text-sm">Injury required ER visit</Label>
                    </div>
                  </div>
                )}
                <div className="flex items-center space-x-2">
                  <Checkbox id="tongue" checked={tongueBitten} onCheckedChange={(v) => setTongueBitten(!!v)} />
                  <Label htmlFor="tongue" className="text-sm">Tongue bitten</Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox id="incon" checked={incontinence} onCheckedChange={(v) => setIncontinence(!!v)} />
                  <Label htmlFor="incon" className="text-sm">Incontinence</Label>
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* 🕰️ One place for what came before. "Triggers" and "Pre-event context" used to ask the same things twice. */}
            <Collapsible open={openSections.triggers} onOpenChange={() => toggleSection('triggers')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Before the episode: triggers, sleep, missed doses</span>
                  {openSections.triggers ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3 space-y-3">
                <div className="flex items-center space-x-2">
                  <Checkbox id="missed-med" checked={triggers.includes(MISSED)} onCheckedChange={() => toggleArr(triggers, setTriggers)(MISSED)} />
                  <Label htmlFor="missed-med" className="text-sm">⚠️ Missed or late with a seizure medicine</Label>
                </div>
                {triggers.includes(MISSED) && (
                  <div className="ml-6">
                    <Label htmlFor="general-seizure-modal-which-med-when-missed">Which one, and how late?</Label>
                    <Input id="general-seizure-modal-which-med-when-missed"
                      placeholder="e.g., Keppra evening dose, ~6 hours late"
                      value={missedMedicationDetails}
                      onChange={(e) => setMissedMedicationDetails(e.target.value)}
                    />
                  </div>
                )}
                <div>
                  <Label htmlFor="general-seizure-modal-hours-of-sleep-last-night">Hours of sleep the night before</Label>
                  <Input id="general-seizure-modal-hours-of-sleep-last-night"
                    type="number"
                    min="0"
                    max="24"
                    step="0.5"
                    placeholder="e.g., 5.5"
                    value={hoursOfSleep}
                    onChange={(e) => setHoursOfSleep(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[...COMMON_TRIGGERS, ...triggers.filter(t => t !== MISSED && !COMMON_TRIGGERS.includes(t))].map(t => (
                    <div key={t} className="flex items-center space-x-2">
                      <Checkbox id={`trig-${t}`} checked={triggers.includes(t)} onCheckedChange={() => toggleArr(triggers, setTriggers)(t)} />
                      <Label htmlFor={`trig-${t}`} className="text-sm">{t}</Label>
                    </div>
                  ))}
                </div>
                <div>
                  <Label htmlFor="trigger-other">Something else</Label>
                  <Input id="trigger-other" placeholder="Type it, so you never have to pick the closest wrong one" value={otherTrigger} onChange={(e) => setOtherTrigger(e.target.value)} />
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* Severity */}
            <Collapsible open={openSections.severity} onOpenChange={() => toggleSection('severity')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">
                    {severity === undefined
                      ? <span className="text-muted-foreground italic">Overall severity — not reported</span>
                      : <>Overall severity: {severity} - <span className={getSeverityColor(severity)}>{getSeverityLabel(severity)}</span></>}
                  </span>
                  {openSections.severity ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                <SeverityInput
                  value={severity}
                  onChange={setSeverity}
                  max={10}
                  title="Severity"
                  voiceSlot="seizure:severity"
                  allowNone={false}
                />
              </CollapsibleContent>
            </Collapsible>

            {/* Attachments */}
            <Collapsible open={openSections.attachments} onOpenChange={() => toggleSection('attachments')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Attachments — EEG screenshots, video stills, photos (Optional)</span>
                  {openSections.attachments ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                <EcgStripUploader
                  value={attachmentImages}
                  onChange={setAttachmentImages}
                  label="EEG screenshots, video stills, photos (Optional)"
                  helpText="Attach EEG report screenshots, video stills of the seizure, or other documentation. Stays on your own devices."
                />
              </CollapsibleContent>
            </Collapsible>

            {/* Notes */}
            <Collapsible open={openSections.notes} onOpenChange={() => toggleSection('notes')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Notes (Optional)</span>
                  {openSections.notes ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                <Textarea aria-label="Notes, optional" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Additional details..." />
              </CollapsibleContent>
            </Collapsible>

            {/* Tags */}
            <Collapsible open={openSections.tags} onOpenChange={() => toggleSection('tags')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Tags (Optional)</span>
                  {openSections.tags ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                <TagInput value={tags} onChange={setTags} placeholder="Add tags..." />
              </CollapsibleContent>
            </Collapsible>

            <div className="flex gap-3 pt-4">
              <Button type="button" variant="outline" onClick={handleClose} className="flex-1">Cancel</Button>
              <Button type="button" onClick={handleSave} className="flex-1">
                <Plus className="h-4 w-4 mr-2" />
                {editingEntry ? 'Update Seizure' : 'Save Seizure Event'}
              </Button>
            </div>
          </div>
        </KeyboardAvoidingWrapper>
      </DialogContent>
    </Dialog>
  )
}
