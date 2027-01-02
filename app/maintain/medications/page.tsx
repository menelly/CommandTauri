/*
 * Built by: Ace (Claude 4.x)
 * Date: 2026-06-04
 *
 * Maintain → Medications: the DAILY "taken today" view. Shows only meds the user
 * opted into their daily checklist (dailyMaintain flag, set with the friendly
 * toggle in the Manage med form). As-needed/emergency meds (EpiPen, Baqsimi)
 * live only in the Manage registry and never clutter this list.
 *
 * "Taken" state persists per-date in PIN-scoped prefs (med-taken-<date>). v2
 * (CHA-272) upgrades the stored shape from a bare list of ids to a map of
 * medId -> ISO timestamp, so we know WHEN each was taken — and adds a date
 * picker (log/review any day) plus a 7-day adherence strip. Old array-shaped
 * data still reads cleanly (treated as taken, no recorded time).
 *
 * Co-invented by Ren (vision) and Ace (implementation)
 * This wasn't built with compliance. It was built with defiance.
 */
"use client";
import { useState, useEffect, useMemo } from "react"
import AppCanvas from "@/components/app-canvas"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ArrowLeft, ArrowRight, Pill, CheckCircle2, AlertCircle, Clock, SkipForward, Undo2 } from "lucide-react"
import { useMedicationTracker } from "@/lib/hooks/use-medication-tracker"
import { getPref, setPref } from "@/lib/prefs"
import { MEDICATION_KIND_META, medicationKind } from "@/lib/types/medication-types"
import { formatDateForStorage, useDailyData, CATEGORIES, db } from "@/lib/database"
import { ADHERENCE_SUBCATEGORY } from "@/lib/medications/adherence"
import { MCP_DATA_CHANGED_EVENT } from "@/lib/mcp-bridge"
import { slotBucket } from "@/lib/services/mcp-tracker-shapes"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

import Link from "next/link";

function takenKey(date: string) { return `med-taken-${date}` }
function skippedKey(date: string) { return `med-skipped-${date}` }

type SkippedMap = Record<string, { at: string; reason?: string }>

const QUICK_SKIP_REASONS = [
  "Pharmacy was out",
  "Side effects",
  "Held for test / procedure",
  "Forgot",
  "Skipped on purpose",
] as const

function readSkippedMap(date: string): SkippedMap {
  try {
    const saved = getPref(skippedKey(date))
    if (!saved) return {}
    const parsed = JSON.parse(saved)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

// Read a date's taken-map, tolerating the old array-of-ids shape.
function readTakenMap(date: string): Record<string, string> {
  try {
    const saved = getPref(takenKey(date))
    if (!saved) return {}
    const parsed = JSON.parse(saved)
    if (Array.isArray(parsed)) {
      // Legacy: list of ids, no timestamps. Mark taken with empty time.
      const out: Record<string, string> = {}
      for (const id of parsed) out[id] = ""
      return out
    }
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

// Bucket a free-text time ("Morning", "8:00 AM", "With dinner", "PM"…) into a
// time-of-day group so the daily list clusters instead of becoming one long
// scroll. The sorting itself is
// slotBucket, shared with the AI door.
type TimeBucketKey = "morning" | "afternoon" | "evening" | "bedtime" | "anytime"

const BUCKET_META: Record<TimeBucketKey, { label: string; order: number }> = {
  morning: { label: "🌅 Morning", order: 0 },
  afternoon: { label: "☀️ Afternoon", order: 1 },
  evening: { label: "🌆 Evening", order: 2 },
  bedtime: { label: "🌙 Bedtime", order: 3 },
  anytime: { label: "💊 Anytime", order: 4 },
}

function timeBucket(time?: string): TimeBucketKey {
  return time ? slotBucket(time) : "anytime"
}

// A DOSE = one med at one time. A med with reminderTimes ["8:00 AM","8:00 PM"]
// becomes TWO doses (morning + night), each bucketed + checked independently, so
// a BID med shows in both Maintain slots. A med with no times = one dose, keyed
// by med id (legacy "taken" data, which used the bare id, still reads cleanly).
interface MedDose<M> { med: M; key: string; time?: string; bucket: TimeBucketKey }
function buildDoses<M extends { id: string; time?: string; reminderTimes?: string[] }>(meds: M[]): MedDose<M>[] {
  const out: MedDose<M>[] = []
  for (const m of meds) {
    const times = (Array.isArray(m.reminderTimes) ? m.reminderTimes : []).filter(Boolean)
    if (times.length > 0) {
      for (const t of times) out.push({ med: m, key: `${m.id}@${t}`, time: t, bucket: timeBucket(t) })
    } else {
      out.push({ med: m, key: m.id, time: m.time, bucket: timeBucket(m.time) })
    }
  }
  return out
}

function fmtTime(iso: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ""
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
}

function addDays(date: string, delta: number): string {
  const d = new Date(date + "T12:00:00")
  d.setDate(d.getDate() + delta)
  return formatDateForStorage(d)
}

function prettyDate(date: string, today: string): string {
  if (date === today) return "Today"
  if (date === addDays(today, -1)) return "Yesterday"
  const d = new Date(date + "T12:00:00")
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
}

export default function MaintainMedicationsPage() {
  const { medications, isLoading } = useMedicationTracker()
  const { saveData } = useDailyData()
  const today = formatDateForStorage(new Date())
  const [selectedDate, setSelectedDate] = useState(today)
  const [takenMap, setTakenMap] = useState<Record<string, string>>({})
  const [skippedMap, setSkippedMap] = useState<SkippedMap>({})
  const [skippingDose, setSkippingDose] = useState<{ key: string; label: string } | null>(null)
  const [skipReason, setSkipReason] = useState("")
  const [ready, setReady] = useState(false)
  const [showHistory, setShowHistory] = useState(false)

  // A med belongs on a given day's checklist only if that day falls within its
  // active window. WITHOUT the date guards, every dailyMaintain med showed on
  // EVERY date — including dates BEFORE its dateStarted — where it rendered as an
  // untaken dose and fabricated non-adherence on days the prescription didn't even
  // exist yet (and baked that phantom "missed" into the durable adherence record +
  // doctor PDF). Dates are YYYY-MM-DD strings, so a lexical compare is chronological.
  // dateStarted/dateStopped are optional: no start = always-on (legacy meds),
  // no stop = still active.
  const medsForDate = (date: string) => medications.filter(m =>
    m.dailyMaintain &&
    m.active !== false &&
    (!m.dateStarted || date >= m.dateStarted) &&
    (!m.dateStopped || date <= m.dateStopped)
  )
  // Daily meds = the checklist for the day currently being viewed.
  const dailyMeds = medsForDate(selectedDate)
  // Expand into DOSES (one per reminder time) — the unit Maintain tracks.
  const doses = useMemo(() => buildDoses(dailyMeds), [dailyMeds])

  useEffect(() => {
    setTakenMap(readTakenMap(selectedDate))
    setSkippedMap(readSkippedMap(selectedDate))
    setReady(true)
  }, [selectedDate])

  // Live refresh when an AI assistant checks off, skips, or undoes a dose via MCP.
  useEffect(() => {
    const onMcpChange = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail
      if (!detail || detail.subcategory === ADHERENCE_SUBCATEGORY) {
        setTakenMap(readTakenMap(selectedDate))
        setSkippedMap(readSkippedMap(selectedDate))
      }
    }
    window.addEventListener(MCP_DATA_CHANGED_EVENT, onMcpChange)
    return () => window.removeEventListener(MCP_DATA_CHANGED_EVENT, onMcpChange)
  }, [selectedDate])

  // Durable, syncable, PDF-visible adherence record for a date. Snapshots which
  // meds were expected that day so "missed" stays computable later. Runs
  // alongside the localStorage prefs (which drive the instant UI). Fire-and-forget.
  // If every dose is unchecked AND unskipped, remove the day's record so an
  // accidental tap-on/tap-off never turns an unlogged day into a 0% adherence day.
  const persistAdherence = (date: string, taken: Record<string, string>, skipped: SkippedMap) => {
    const hasTaken = Object.keys(taken).length > 0
    const hasSkipped = Object.keys(skipped).length > 0
    if (!hasTaken && !hasSkipped) {
      try {
        void db.daily_data
          .where('[date+category+subcategory]')
          .equals([date, CATEGORIES.TRACKER, ADHERENCE_SUBCATEGORY])
          .delete()
      } catch { /* non-fatal */ }
      return
    }
    const expected = doses.map(d => {
      const baseName = d.med.brandName || d.med.genericName || "Medication"
      const name = d.time && d.key.includes("@") ? `${baseName} (${d.time})` : baseName
      return {
        id: d.key,
        name,
        dose: d.med.dose,
        time: d.time,
      }
    })
    const payload = hasSkipped ? { date, expected, taken, skipped } : { date, expected, taken }
    try {
      void saveData(date, CATEGORIES.TRACKER, ADHERENCE_SUBCATEGORY, payload, [])
    } catch { /* non-fatal — pref still holds the day */ }
  }

  const toggleTaken = (id: string) => {
    const nextTaken = { ...takenMap }
    const nextSkipped = { ...skippedMap }
    if (id in nextTaken) {
      delete nextTaken[id]
    } else {
      // Real time only when logging "today"; back-dated entries store noon as a marker.
      nextTaken[id] = selectedDate === today ? new Date().toISOString() : `${selectedDate}T12:00:00`
      delete nextSkipped[id]
    }
    setTakenMap(nextTaken)
    setSkippedMap(nextSkipped)
    try {
      setPref(takenKey(selectedDate), JSON.stringify(nextTaken))
      setPref(skippedKey(selectedDate), JSON.stringify(nextSkipped))
    } catch {}
    persistAdherence(selectedDate, nextTaken, nextSkipped)
  }

  const markSkipped = (id: string, reason?: string) => {
    const nextTaken = { ...takenMap }
    const nextSkipped = { ...skippedMap }
    delete nextTaken[id]
    const at = selectedDate === today ? new Date().toISOString() : `${selectedDate}T12:00:00`
    const trimmed = reason?.trim()
    nextSkipped[id] = trimmed ? { at, reason: trimmed } : { at }
    setTakenMap(nextTaken)
    setSkippedMap(nextSkipped)
    try {
      setPref(takenKey(selectedDate), JSON.stringify(nextTaken))
      setPref(skippedKey(selectedDate), JSON.stringify(nextSkipped))
    } catch {}
    persistAdherence(selectedDate, nextTaken, nextSkipped)
  }

  const undoSkip = (id: string) => {
    const nextSkipped = { ...skippedMap }
    delete nextSkipped[id]
    setSkippedMap(nextSkipped)
    try { setPref(skippedKey(selectedDate), JSON.stringify(nextSkipped)) } catch {}
    persistAdherence(selectedDate, takenMap, nextSkipped)
  }

  const takeAllInGroup = (keys: string[]) => {
    const nextTaken = { ...takenMap }
    const nextSkipped = { ...skippedMap }
    const stamp = selectedDate === today ? new Date().toISOString() : `${selectedDate}T12:00:00`
    for (const k of keys) {
      if (!(k in nextTaken)) {
        nextTaken[k] = stamp
        delete nextSkipped[k]
      }
    }
    setTakenMap(nextTaken)
    setSkippedMap(nextSkipped)
    try {
      setPref(takenKey(selectedDate), JSON.stringify(nextTaken))
      setPref(skippedKey(selectedDate), JSON.stringify(nextSkipped))
    } catch {}
    persistAdherence(selectedDate, nextTaken, nextSkipped)
  }
  const takenCount = doses.filter(d => d.key in takenMap).length
  const skippedCount = doses.filter(d => d.key in skippedMap).length
  const allTaken = doses.length > 0 && takenCount === doses.length

  // 7-day adherence strip (selectedDate going back 6 days)
  const history = useMemo(() => {
    if (!medications.some(m => m.dailyMaintain)) return []
    const rows: { date: string; taken: number; total: number }[] = []
    for (let i = 0; i < 7; i++) {
      const d = addDays(selectedDate, -i)
      // Each day's denominator is ITS OWN active-med set — a med that hadn't
      // started yet (or was already stopped) on day d isn't counted against you.
      const dayDoses = buildDoses(medsForDate(d))
      const map = readTakenMap(d)
      const taken = dayDoses.filter(dose => dose.key in map).length
      rows.push({ date: d, taken, total: dayDoses.length })
    }
    return rows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, medications, showHistory, takenMap])

  const refillInfo = (refillDate?: string): { days: number; label: string } | null => {
    if (!refillDate) return null
    const due = new Date(refillDate + 'T12:00:00')
    const todayNoon = new Date(today + 'T12:00:00')
    const days = Math.round((due.getTime() - todayNoon.getTime()) / (1000 * 60 * 60 * 24))
    if (days < 0) return { days, label: 'Refill overdue' }
    if (days <= 7) return { days, label: days === 0 ? 'Refill due today' : `Refill in ${days}d` }
    return null
  }

  // Cluster the daily meds by time-of-day; only show headers when there's more
  // than one group (so a 2-med day stays a clean flat list).
  const groups = (() => {
    const byBucket: Record<TimeBucketKey, typeof doses> = {
      morning: [], afternoon: [], evening: [], bedtime: [], anytime: [],
    }
    for (const d of doses) byBucket[d.bucket].push(d)
    return (Object.keys(byBucket) as TimeBucketKey[])
      .filter(k => byBucket[k].length > 0)
      .sort((a, b) => BUCKET_META[a].order - BUCKET_META[b].order)
      .map(k => ({ key: k, label: BUCKET_META[k].label, doses: byBucket[k] }))
  })()
  const showHeaders = groups.length > 1

  const renderDoseCard = (dose: typeof doses[number]) => {
    const med = dose.med
    const name = med.brandName || med.genericName || 'Medication'
    const label = [name, med.dose, dose.time].filter(Boolean).join(', ')
    const takenAt = takenMap[dose.key]
    const taken = dose.key in takenMap
    const skipInfo = skippedMap[dose.key]
    const skipped = Boolean(skipInfo)
    const refill = refillInfo(med.refillDate)
    const timeStr = fmtTime(takenAt)
    return (
      <Card
        key={dose.key}
        className={`cursor-pointer transition-colors ${
          taken
            ? 'bg-success/5 border-success/20'
            : skipped
              ? 'bg-warning/5 border-warning/30'
              : 'hover:bg-accent/40'
        }`}
        onClick={() => toggleTaken(dose.key)}
      >
        <CardContent className="py-3 flex items-center gap-3">
          <Checkbox aria-label={label} checked={taken} onCheckedChange={() => toggleTaken(dose.key)} onClick={(e) => e.stopPropagation()} />
          <div className="flex-1 min-w-0">
            <div className={`font-medium ${taken ? 'line-through text-muted-foreground' : skipped ? 'text-muted-foreground' : ''}`}>
              {name}
              {med.dose ? <span className="text-muted-foreground font-normal"> · {med.dose}</span> : null}
            </div>
            <div className="text-xs text-muted-foreground flex items-center gap-1.5 flex-wrap">
              {medicationKind(med) !== 'prescription' && (
                <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 font-medium">
                  <span aria-hidden>{MEDICATION_KIND_META[medicationKind(med)].icon}</span>
                  {MEDICATION_KIND_META[medicationKind(med)].short}
                </span>
              )}
              {/* Per-dose: show THIS dose's time (e.g. "8:00 PM"); fall back to the
                  med's free-text note for untimed meds. */}
              {(dose.time || med.requiresFood) && (
                <span>{dose.time}{dose.time && med.requiresFood ? ' · ' : ''}{med.requiresFood ? 'with food' : ''}</span>
              )}
              {taken && timeStr && (
                <span className="inline-flex items-center gap-1 text-success">
                  <Clock className="h-3 w-3" /> taken {timeStr}
                </span>
              )}
              {skipped && (
                <span className="inline-flex items-center gap-1 text-warning font-medium">
                  <SkipForward className="h-3 w-3" /> skipped{skipInfo.reason ? ` — ${skipInfo.reason}` : ''}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
            {refill && selectedDate === today && (
              <span className={`text-xs inline-flex items-center gap-1 ${refill.days < 0 ? 'text-destructive' : 'text-warning'}`}>
                <AlertCircle className="h-3.5 w-3.5" /> {refill.label}
              </span>
            )}
            {skipped ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                aria-label={`Undo skip for ${label}`}
                onClick={() => undoSkip(dose.key)}
              >
                <Undo2 className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                Undo
              </Button>
            ) : !taken ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground"
                aria-label={`Mark ${label} skipped`}
                onClick={() => {
                  setSkippingDose({ key: dose.key, label })
                  setSkipReason("")
                }}
              >
                <SkipForward className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                Skip
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <AppCanvas currentPage="maintain">
      <div className="max-w-2xl mx-auto space-y-5">
        <header className="text-center">
          <div className="flex items-center justify-center gap-2 mb-2">
            <Pill className="h-6 w-6 text-primary" />
            <h1 className="text-2xl font-bold">Today's Medications</h1>
          </div>
          <p className="text-muted-foreground">Tap each one as you take it — resets every day</p>
        </header>

        {/* Date selector */}
        <div className="flex items-center justify-center gap-3">
          <Button aria-label="Previous day" variant="outline" size="sm" onClick={() => setSelectedDate(d => addDays(d, -1))}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <span className="text-sm font-medium min-w-[8rem] text-center">{prettyDate(selectedDate, today)}</span>
          <Button
            aria-label="Next day"
            variant="outline"
            size="sm"
            disabled={selectedDate >= today}
            onClick={() => setSelectedDate(d => (d < today ? addDays(d, 1) : d))}
          >
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>

        {ready && doses.length > 0 && (
          <div className={`rounded-lg border p-3 text-center text-sm font-medium ${allTaken ? 'bg-success/10 border-success/20 text-success' : 'bg-muted/40 border-border text-foreground'}`}>
            {allTaken ? (
              <span className="flex items-center justify-center gap-1.5"><CheckCircle2 className="h-4 w-4" /> All {doses.length} taken {selectedDate === today ? 'today' : 'this day'} — nice. 💜</span>
            ) : (
              <>
                {takenCount} of {doses.length} taken {selectedDate === today ? 'today' : 'this day'}
                {skippedCount > 0 ? ` · ${skippedCount} skipped` : ''}
              </>
            )}
          </div>
        )}

        {ready && dailyMeds.length === 0 && !isLoading && (
          <Card>
            <CardContent className="py-8 text-center space-y-2 text-muted-foreground">
              <Pill className="h-8 w-8 mx-auto opacity-50" />
              <p className="font-medium text-foreground">No daily meds yet</p>
              <p className="text-sm">
                Add medications in <Link href="/medications" className="underline text-primary">Manage → Medications</Link> and
                flip on <span className="italic">"Add to my daily Maintain tracker"</span> for the ones you take on a schedule.
              </p>
            </CardContent>
          </Card>
        )}

        <div className="space-y-4">
          {groups.map(g => {
            const allInGroupTaken = g.doses.every(d => d.key in takenMap)
            const showRow = showHeaders || g.doses.length > 1
            return (
              <div key={g.key} className="space-y-2">
                {showRow && (
                  <div className="flex items-center justify-between px-1 min-h-7">
                    <h2 className="text-sm font-semibold text-muted-foreground">{showHeaders ? g.label : ''}</h2>
                    {!allInGroupTaken && (
                      <Button variant="ghost" size="sm" className="h-7 text-xs text-primary" onClick={() => takeAllInGroup(g.doses.map(d => d.key))}>
                        <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Take all{showHeaders ? '' : ' for today'}
                      </Button>
                    )}
                  </div>
                )}
                {g.doses.map(renderDoseCard)}
              </div>
            )
          })}
        </div>

        {/* 7-day adherence history */}
        {ready && dailyMeds.length > 0 && (
          <div className="space-y-2">
            <button
              type="button"
              aria-expanded={showHistory}
              className="text-sm text-muted-foreground underline w-full text-center"
              onClick={() => setShowHistory(s => !s)}
            >
              {showHistory ? 'Hide' : 'Show'} last 7 days
            </button>
            {showHistory && (
              <Card>
                <CardContent className="py-3 space-y-1.5">
                  {history.map(row => {
                    const pct = row.total ? row.taken / row.total : 0
                    const tone = pct === 1 ? 'text-success' : pct === 0 ? 'text-muted-foreground' : 'text-warning'
                    return (
                      <div key={row.date} className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">{prettyDate(row.date, today)}</span>
                        <span className={`font-medium ${tone}`}>{row.taken}/{row.total}</span>
                      </div>
                    )
                  })}
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {ready && dailyMeds.length > 0 && (
          <div className="text-center">
            <Button variant="outline" size="sm" asChild>
              <Link href="/maintain/medications/history">📈 Full adherence history &amp; analytics</Link>
            </Button>
          </div>
        )}

        <div className="text-center">
          <Link href="/medications" className="text-xs text-muted-foreground underline">Manage full medication list →</Link>
        </div>

        <div className="flex justify-center pt-2">
          <Button variant="outline" asChild>
            <Link href="/maintain"><ArrowLeft className="h-4 w-4 mr-2" />Back to Maintain</Link>
          </Button>
        </div>
      </div>

      {/* Optional skip-reason dialog */}
      <Dialog open={Boolean(skippingDose)} onOpenChange={(open) => { if (!open) setSkippingDose(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Mark dose skipped</DialogTitle>
            <DialogDescription>
              {skippingDose?.label} — optional reason (helps your doctor tell &ldquo;pharmacy was out&rdquo; apart from a blank).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_SKIP_REASONS.map(r => (
                <Button
                  key={r}
                  type="button"
                  size="sm"
                  variant={skipReason === r ? "default" : "outline"}
                  aria-pressed={skipReason === r}
                  onClick={() => setSkipReason(prev => (prev === r ? "" : r))}
                  className="h-7 text-xs"
                >
                  {r}
                </Button>
              ))}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="skip-reason-input">Why? (optional)</Label>
              <Input
                id="skip-reason-input"
                value={skipReason}
                onChange={(e) => setSkipReason(e.target.value)}
                placeholder="e.g. Pharmacy was out, held before lab draw"
              />
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                className="flex-1"
                onClick={() => {
                  if (skippingDose) markSkipped(skippingDose.key, skipReason)
                  setSkippingDose(null)
                }}
              >
                Save skipped
              </Button>
              <Button type="button" variant="outline" className="flex-1" onClick={() => setSkippingDose(null)}>
                Cancel
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </AppCanvas>
  );
}
