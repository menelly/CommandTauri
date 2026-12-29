/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.5)
 *
 * 🧪 Log (or fix) one urine dipstick strip. Every pad is optional: tap the block that
 * matches your bottle's chart, tap it again to un-pick it. Built on the bathroom
 * tracker's modal (same date/time picker, same photo uploader, same "Anything else?").
 */

'use client'

import React, { useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Plus, ChevronDown, ChevronRight, FlaskConical } from 'lucide-react'
import { TagInput } from '@/components/tag-input'
import { KeyboardAvoidingWrapper } from '@/components/ui/keyboard-avoiding-wrapper'
import { EcgStripUploader } from '@/app/cardiac/components/ecg-strip-uploader'
import { EntryDateTimePicker, todayISO, nowTime, dateTimeToISO, isoToDateTime } from '@/components/entry-datetime-picker'
import { DipstickEntry } from './dipstick-types'
import { DIPSTICK_PARAMS, DipstickParamId, HYDRATION_QUICK_NOTES, findBlock, sgConcentration } from './dipstick-constants'

interface Props {
  isOpen: boolean
  onClose: () => void
  onSave: (entry: Omit<DipstickEntry, 'id'>) => void
  editingEntry?: DipstickEntry | null
}

type Pads = Partial<Record<DipstickParamId, string>>

export function DipstickModal({ isOpen, onClose, onSave, editingEntry }: Props) {
  const [entryDate, setEntryDate] = useState(todayISO())
  const [entryTime, setEntryTime] = useState(nowTime())
  const [pads, setPads] = useState<Pads>({})
  const [hydrationNote, setHydrationNote] = useState('')
  const [stripBrand, setStripBrand] = useState('')
  const [photos, setPhotos] = useState<string[]>([])
  const [notes, setNotes] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({})
  const toggleSection = (key: string) => setOpenSections(prev => ({ ...prev, [key]: !prev[key] }))

  const resetForm = () => {
    setEntryDate(todayISO()); setEntryTime(nowTime())
    setPads({}); setHydrationNote(''); setStripBrand(''); setPhotos([]); setNotes(''); setTags([])
  }

  useEffect(() => {
    if (editingEntry) {
      const dt = editingEntry.timestamp ? isoToDateTime(editingEntry.timestamp) : null
      setEntryDate(editingEntry.date || dt?.date || todayISO())
      setEntryTime(editingEntry.time || dt?.time || nowTime())
      const loaded: Pads = {}
      for (const p of DIPSTICK_PARAMS) {
        const v = editingEntry[p.id]
        // Keep the chart's own value when it's one of the blocks; keep odd text as-is so it isn't lost.
        if (v) loaded[p.id] = findBlock(p, v)?.value ?? v
      }
      setPads(loaded)
      setHydrationNote(editingEntry.hydrationNote || '')
      setStripBrand(editingEntry.stripBrand || '')
      setPhotos(editingEntry.photos || [])
      setNotes(editingEntry.notes || '')
      setTags(editingEntry.tags || [])
    } else { resetForm() }
  }, [editingEntry, isOpen])

  // Tap a block to pick it; tap the picked one again to clear the pad (back to "not read").
  const pick = (id: DipstickParamId, value: string) =>
    setPads(prev => {
      const next = { ...prev }
      if (next[id] === value) delete next[id]
      else next[id] = value
      return next
    })

  const handleSave = () => {
    const entry: Omit<DipstickEntry, 'id'> = {
      timestamp: dateTimeToISO(entryDate, entryTime),
      date: entryDate,
      time: entryTime,
      ...pads,
      hydrationNote: hydrationNote.trim() || undefined,
      stripBrand: stripBrand.trim() || undefined,
      photos: photos.length > 0 ? photos : undefined,
      notes: notes.trim() || undefined,
      tags: tags.length > 0 ? tags : undefined,
      createdAt: editingEntry?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    onSave(entry)
    resetForm()
  }

  const handleClose = () => { resetForm(); onClose() }
  const readCount = Object.keys(pads).length
  const sgWord = sgConcentration(pads.specificGravity)

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto">
        <KeyboardAvoidingWrapper>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FlaskConical className="h-5 w-5 text-amber-600" />
              🧪 Log a dipstick strip
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-6">
            <EntryDateTimePicker date={entryDate} time={entryTime} onChange={(d, t) => { setEntryDate(d); setEntryTime(t) }} />

            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">
                Match each pad to <strong>your bottle&apos;s chart</strong>, at the time the bottle says (most pads: 30–60 seconds,
                leukocytes: 2 minutes). Every pad is optional. Tap a picked block again to clear it.
              </p>
              <p className="text-xs text-muted-foreground" aria-live="polite">{readCount} of 10 pads read</p>
            </div>

            {DIPSTICK_PARAMS.map(param => (
              <fieldset key={param.id} className="space-y-2">
                <legend className="text-sm font-medium">
                  {param.emoji} {param.name} <span className="text-muted-foreground">({param.short})</span>
                  {param.id === 'specificGravity' && sgWord && <span className="text-muted-foreground font-normal"> · {sgWord}</span>}
                </legend>
                <div className="flex flex-wrap gap-2" role="group" aria-label={param.name}>
                  {param.blocks.map(block => {
                    const picked = pads[param.id] === block.value
                    return (
                      <Button
                        key={block.value}
                        type="button"
                        size="sm"
                        variant={picked ? 'default' : 'outline'}
                        aria-pressed={picked}
                        onClick={() => pick(param.id, block.value)}
                        className="h-auto py-1.5 whitespace-normal text-left"
                      >
                        {block.label}
                      </Button>
                    )
                  })}
                  {/* Something saved that isn't on this chart (another brand, or an AI's words): show it, don't lose it. */}
                  {pads[param.id] && !findBlock(param, pads[param.id]) && (
                    <Button type="button" size="sm" variant="default" aria-pressed onClick={() => pick(param.id, pads[param.id]!)}>
                      {pads[param.id]} (as saved)
                    </Button>
                  )}
                </div>
              </fieldset>
            ))}

            {/* 💧 Hydration note: SG means more next to what you drank */}
            <div className="space-y-2">
              <Label htmlFor="dipstick-hydration">💧 Hydration note (Optional)</Label>
              <div className="flex flex-wrap gap-2">
                {HYDRATION_QUICK_NOTES.map(n => (
                  <Button key={n} type="button" size="sm" variant={hydrationNote === n ? 'default' : 'outline'} aria-pressed={hydrationNote === n} onClick={() => setHydrationNote(hydrationNote === n ? '' : n)}>
                    {n}
                  </Button>
                ))}
              </div>
              <Input id="dipstick-hydration" value={hydrationNote} onChange={(e) => setHydrationNote(e.target.value)} placeholder="e.g. 40 oz since lunch, first pee of the day" />
            </div>

            <Collapsible open={openSections.photos} onOpenChange={() => toggleSection('photos')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">📸 Photo of the strip (Optional)</span>
                  {openSections.photos ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3">
                <EcgStripUploader
                  value={photos}
                  onChange={setPhotos}
                  label="Photo of the strip next to the bottle (Optional)"
                  helpText="A photo of the strip held against the bottle's chart lets your doctor read it too. Stays on your own devices."
                />
              </CollapsibleContent>
            </Collapsible>

            <Collapsible open={openSections.notes} onOpenChange={() => toggleSection('notes')}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between h-auto py-3">
                  <span className="font-medium">Anything else? (Optional)</span>
                  {openSections.notes ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-3 space-y-3">
                <div>
                  <Label htmlFor="dipstick-brand" className="text-sm">Strip brand (Optional)</Label>
                  <Input id="dipstick-brand" value={stripBrand} onChange={(e) => setStripBrand(e.target.value)} placeholder="Charts differ a little between brands" />
                </div>
                <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Symptoms, meds, why you tested…" aria-label="Notes" />
              </CollapsibleContent>
            </Collapsible>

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
                {editingEntry ? 'Update' : 'Save strip'}
              </Button>
            </div>
          </div>
        </KeyboardAvoidingWrapper>
      </DialogContent>
    </Dialog>
  )
}
