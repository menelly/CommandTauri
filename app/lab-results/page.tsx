/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude-4.7)
 *
 * Lab Results — Read-only lab dashboard. Track trends, flag abnormals,
 * promote reports to the timeline.
 *
 * Adding results:
 *   - Manual entry → /add (Lab Result tab, works on mobile + desktop)
 *   - PDF import → /import (desktop only, deterministic lab parser, no AI model)
 *
 * "Your ferritin has been 7, 8, 9 for six weeks. This is not 'fine'."
 */
"use client";
import { Fragment, useState, useEffect, useCallback } from "react"
import AppCanvas from "@/components/app-canvas"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { CardTitleButton } from '@/components/ui/pressable'
import { Button } from "@/components/ui/button"
import { DeleteEntryButton } from '@/components/ui/entry-actions'
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useDailyData } from "@/lib/database/hooks/use-daily-data"
import { CATEGORIES, SUBCATEGORIES, formatDateForStorage } from "@/lib/database/dexie-db"
import {
  FileText, Search, TestTube, TrendingUp, TrendingDown,
  AlertTriangle, CheckCircle, ChevronDown, ChevronUp, Calendar, Minus, Trash2,
  ClipboardList, Edit3, Save, X, Plus
} from "lucide-react"

import Link from "next/link";
import SecondRead from '@/components/second-read'
import { MCP_DATA_CHANGED_EVENT } from '@/lib/mcp-bridge'
import { againstOwn, flattenReports, heldBack, labKey, reportsForHistory, sameScale } from '@/lib/services/lab-table'
import { standingReads, withdrawRead, type AiRead } from '@/lib/services/mcp-records'
import { confirmAsync } from "@/components/ui/confirm-host"

interface LabResult {
  test_name: string
  value: number | null
  value_text: string
  unit: string
  reference_low: number | null
  reference_high: number | null
  reference_text: string
  flag: string
  is_abnormal: boolean
  context: string
  confidence: number
  date?: string  // Per-test date override (for multi-date reports)
  /** What the person thinks, and what their AI thinks. Never part of what the report says. */
  myRead?: string
  aiReads?: AiRead[]
  /** The report's own flag, when it isn't what the numbers say. */
  printed_flag?: string
}

interface TimelineEntry {
  eventId: string
  date: string             // The date the timeline event lives at (= report.date at time of add)
  abnormalOnly: boolean
  addedAt: string          // ISO timestamp when this promotion happened
}

interface LabReport {
  id: string
  date: string
  filename: string
  results: LabResult[]
  addedDate: string
  labName?: string
  /** The person compared it with the original, so stop asking. */
  checkedAgainstOriginal?: boolean
  source?: string
  aiEdited?: boolean
  myRead?: string
  aiReads?: AiRead[]
  /** Tracks promotions to /timeline so the user can see "already added"
   *  and we don't accidentally encourage duplicate clicks. Verified at
   *  load time against actual timeline records — stale entries (event
   *  was deleted from /timeline manually) get stripped. */
  addedToTimelineEntries?: TimelineEntry[]
}

const worthALook = (r: LabResult) => standingReads(r).some(a => a.worthAttention)

export default function LabResultsPage() {
  const { saveData, getAllCategoryData, deleteData } = useDailyData()

  const [reports, setReports] = useState<LabReport[]>([])
  const [searchQuery, setSearchQuery] = useState("")
  const [expandedReport, setExpandedReport] = useState<string | null>(null)
  const [filterAbnormal, setFilterAbnormal] = useState(false)
  const [editingTest, setEditingTest] = useState<{ reportId: string; idx: number } | null>(null)
  const [editValues, setEditValues] = useState<Partial<LabResult>>({})
  // Editing the file-level (top-of-card) date. Separate from per-test edits.
  // Lab imports default to today; this lets the user fix it to the actual
  // collection / report date after the fact.
  const [editingReportDate, setEditingReportDate] = useState<string | null>(null)
  const [reportDateDraft, setReportDateDraft] = useState<string>('')

  // Load existing reports
  const loadReports = useCallback(async () => {
    try {
      const records = await getAllCategoryData(CATEGORIES.USER)
      const labRecords = records
        ?.filter((r: any) => !r.metadata?.deleted_at)
        ?.filter((r: any) => r.subcategory === 'lab-results' || r.subcategory.startsWith('lab-results-'))
        ?.map((r: any) => {
          const report = typeof r.content === 'string' ? JSON.parse(r.content) : r.content
          report._subcategory = r.subcategory  // Preserve for delete
          return report
        })
        ?.sort((a: LabReport, b: LabReport) => b.date.localeCompare(a.date)) || []

      // Build a Set of currently-existing medical_events subcategory keys so
      // we can filter out stale "added to timeline" entries — i.e. promotions
      // whose timeline event the user has since deleted.
      const liveEventSubcats = new Set<string>(
        (records || [])
          .filter((r: any) => typeof r.subcategory === 'string' && r.subcategory.startsWith(`${SUBCATEGORIES.MEDICAL_EVENTS}-`))
          .map((r: any) => r.subcategory)
      )
      for (const report of labRecords) {
        if (Array.isArray(report.addedToTimelineEntries) && report.addedToTimelineEntries.length > 0) {
          report.addedToTimelineEntries = report.addedToTimelineEntries.filter((entry: TimelineEntry) =>
            liveEventSubcats.has(`${SUBCATEGORIES.MEDICAL_EVENTS}-${entry.eventId}`)
          )
        }
      }

      setReports(labRecords)
    } catch (e) {
      console.error("Failed to load lab reports:", e)
    }
  }, [getAllCategoryData])

  useEffect(() => { loadReports() }, [loadReports])

  // 🔌 Your AI added or fixed something through AI Access: show it, and never save an old copy over it.
  useEffect(() => {
    const onAiWrite = () => { void loadReports() }
    window.addEventListener(MCP_DATA_CHANGED_EVENT, onAiWrite)
    return () => window.removeEventListener(MCP_DATA_CHANGED_EVENT, onAiWrite)
  }, [loadReports])

  /** The person's own read, on the whole report or on one test in it. Throws if it didn't save. */
  const saveMyRead = (report: LabReport, text: string, idx?: number) => saveRead(report, () => ({ myRead: text || undefined }), idx)
  const crossOut = (report: LabReport, at: string, idx?: number) => saveRead(report, on => ({ aiReads: withdrawRead(on.aiReads || [], at, { at: new Date().toISOString(), by: 'you' }) }), idx)
  const saveRead = async (report: LabReport, change: (on: { aiReads?: AiRead[] }) => { myRead?: string; aiReads?: AiRead[] }, idx?: number) => {
    const updated = idx === undefined ? { ...report, ...change(report) } : { ...report, results: report.results.map((r, i) => (i === idx ? { ...r, ...change(r) } : r)) }
    await saveData(report.date, CATEGORIES.USER, (report as any)._subcategory || `lab-results-${report.id}`, JSON.stringify(updated))
    await loadReports()
  }
  const historyReports = reportsForHistory(reports)
  const everyResult = flattenReports(reports)
  const needsALook = (report: LabReport) => heldBack(report)
  const misread = reports.filter(needsALook)
  const sayItsRight = async (report: LabReport) => {
    try {
      await saveData(report.date, CATEGORIES.USER, (report as any)._subcategory || `lab-results-${report.id}`, JSON.stringify({ ...report, checkedAgainstOriginal: true }))
      await loadReports()
    } catch (e) {
      console.error('Failed to save:', e)
      alert("That didn't save. Please try again.")
    }
  }

  // Delete a lab report
  const handleDeleteReport = async (report: LabReport) => {
    if (!(await confirmAsync({ title: `Delete lab report "${report.filename}"?`, description: `From ${report.date}. This cannot be undone.`, confirmText: 'Delete', destructive: true }))) return
    try {
      await deleteData(report.date, CATEGORIES.USER, (report as any)._subcategory || `lab-results-${report.id}`)
      await loadReports()
    } catch (e) {
      console.error("Failed to delete lab report:", e)
      alert('Failed to delete report')
    }
  }

  // Add lab report to medical timeline
  const handleAddToTimeline = async (report: LabReport, abnormalOnly: boolean = false) => {
    try {
      const results = abnormalOnly
        ? report.results.filter(r => r.is_abnormal)
        : report.results

      if (results.length === 0) {
        alert('No abnormal results to add!')
        return
      }

      const summary = results
        .map(r => `${r.test_name}: ${r.value_text} ${r.unit}${r.flag ? ` (${r.flag})` : ''}`)
        .join(', ')

      const now = new Date().toISOString()
      const eventId = `lab-timeline-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`

      const timelineEvent = {
        id: eventId,
        type: 'test',
        title: `Lab Results${abnormalOnly ? ' (Abnormal)' : ''}: ${report.filename}`,
        date: report.date,
        description: `${results.length} tests. ${summary}`,
        status: results.some(r => r.is_abnormal) ? 'needs_review' : 'resolved',
        severity: results.some(r => r.flag === 'LL' || r.flag === 'CRITICAL') ? 'severe'
          : results.some(r => r.is_abnormal) ? 'moderate' : 'mild',
        tags: ['lab-results', 'auto-added', ...(abnormalOnly ? ['abnormal-only'] : [])],
        createdAt: now,
        updatedAt: now,
      }

      const subcategory = `${SUBCATEGORIES.MEDICAL_EVENTS}-${eventId}`
      await saveData(
        report.date,
        CATEGORIES.USER,
        subcategory,
        JSON.stringify(timelineEvent)
      )

      // Record this promotion on the report itself so the UI can show an
      // "already on timeline" badge and the user knows they don't need to
      // click again.
      const entry: TimelineEntry = {
        eventId,
        date: report.date,
        abnormalOnly,
        addedAt: now,
      }
      const existing = report.addedToTimelineEntries || []
      const updatedReport = { ...report, addedToTimelineEntries: [...existing, entry] }
      try {
        await saveData(
          report.date,
          CATEGORIES.USER,
          (report as any)._subcategory || `lab-results-${report.id}`,
          JSON.stringify(updatedReport)
        )
        await loadReports()
      } catch (recordErr) {
        // Non-fatal: the timeline event saved fine, we just couldn't update
        // the badge state.
        console.error('Failed to record timeline-promotion on report:', recordErr)
      }

      console.log(`📋 Added ${results.length} lab results to timeline`)
      alert(`Added ${results.length} results to timeline!`)
    } catch (e) {
      console.error('Failed to add to timeline:', e)
      alert('Failed to add to timeline')
    }
  }

  // The same report can sit on two days under ONE id (see saveReportDate), so a card is its day and its id together.
  const cardOf = (r: LabReport) => `${r.date}|${r.id}`

  // Start editing a test result
  const startEdit = (reportId: string, idx: number, result: LabResult) => {
    setEditingTest({ reportId, idx })
    setEditValues({ ...result })
  }

  // Save edited test result back to Dexie
  const saveEdit = async (report: LabReport) => {
    if (!editingTest) return
    const { idx } = editingTest
    const updatedResults = [...report.results]

    // Recompute abnormal flag from value vs range
    const val = editValues.value ?? null
    const refLow = editValues.reference_low ?? null
    const refHigh = editValues.reference_high ?? null
    let flag = editValues.flag || ''
    let isAbnormal = !!flag

    if (!isAbnormal && val !== null) {
      if (refLow !== null && val < refLow) { isAbnormal = true; flag = flag || 'L' }
      else if (refHigh !== null && val > refHigh) { isAbnormal = true; flag = flag || 'H' }
    }

    updatedResults[idx] = {
      ...updatedResults[idx],
      test_name: editValues.test_name || updatedResults[idx].test_name,
      value: val,
      value_text: val !== null ? `${val} ${editValues.unit || updatedResults[idx].unit}` : editValues.value_text || '',
      unit: editValues.unit || updatedResults[idx].unit,
      reference_low: refLow,
      reference_high: refHigh,
      reference_text: refLow !== null && refHigh !== null
        ? `${refLow} ${editValues.unit || updatedResults[idx].unit}-${refHigh} ${editValues.unit || updatedResults[idx].unit}`
        : updatedResults[idx].reference_text,
      flag,
      is_abnormal: isAbnormal,
      date: editValues.date,
    }

    const updatedReport = { ...report, results: updatedResults }
    try {
      await saveData(
        report.date,
        CATEGORIES.USER,
        (report as any)._subcategory || `lab-results-${report.id}`,
        JSON.stringify(updatedReport)
      )
      setEditingTest(null)
      setEditValues({})
      await loadReports()
    } catch (e) {
      console.error('Failed to save edit:', e)
    }
  }

  // Save a new date for the whole report. Since daily_data is keyed on
  // [date + category + subcategory], a date change means delete-old +
  // insert-new. We swap the report.date field at the same time.
  const saveReportDate = async (report: LabReport) => {
    if (!editingReportDate || !reportDateDraft) return
    const newDate = reportDateDraft
    if (newDate === report.date) {
      setEditingReportDate(null)
      return
    }
    const subcategory = (report as any)._subcategory || `lab-results-${report.id}`
    // An older version could leave a copy of a report behind on its first day. Moving onto that day would write over it.
    if (reports.some(r => r.date === newDate && ((r as any)._subcategory || `lab-results-${r.id}`) === subcategory)) {
      alert(`There's already a copy of this report on ${newDate}, so nothing was moved. If they match, delete the one with the wrong date.`)
      return
    }
    // A test that only repeated the report's day moves with it. One with a day of its own keeps it.
    const updatedReport = { ...report, date: newDate, results: report.results.map(r => (r.date === report.date ? { ...r, date: undefined } : r)) }
    try {
      // The new one first: if saving fails, the report is still where it was.
      await saveData(newDate, CATEGORIES.USER, subcategory, JSON.stringify(updatedReport))
      await deleteData(report.date, CATEGORIES.USER, subcategory)
      setEditingReportDate(null)
      setReportDateDraft('')
      await loadReports()
    } catch (e) {
      console.error('Failed to update report date:', e)
    }
  }

  // Delete a single test from a report
  const deleteTest = async (report: LabReport, idx: number) => {
    const updatedResults = report.results.filter((_, i) => i !== idx)
    if (updatedResults.length === 0) {
      // If no tests left, delete the whole report
      await handleDeleteReport(report)
      return
    }
    const updatedReport = { ...report, results: updatedResults }
    try {
      await saveData(
        report.date,
        CATEGORIES.USER,
        (report as any)._subcategory || `lab-results-${report.id}`,
        JSON.stringify(updatedReport)
      )
      await loadReports()
    } catch (e) {
      console.error('Failed to delete test:', e)
    }
  }

  // Get trend for a test across reports (latest 5 values)
  const getTrend = (test: LabResult): { values: { date: string; value: number }[], direction: string } => {
    const values: { date: string; value: number }[] = []
    const testName = test.test_name
    for (const report of historyReports) {
      const result = report.results.find(r =>
        labKey(r.test_name) === labKey(testName) && /%/.test(r.test_name) === /%/.test(testName)
        && sameScale({ ...r, date: '' }, { ...test, date: '' }) && r.value !== null
      )
      if (result && result.value !== null) {
        values.push({ date: result.date || report.date, value: result.value })
      }
    }
    values.sort((a, b) => a.date.localeCompare(b.date))

    let direction = "stable"
    if (values.length >= 2) {
      const last = values[values.length - 1].value
      const prev = values[values.length - 2].value
      if (last > prev * 1.05) direction = "up"
      else if (last < prev * 0.95) direction = "down"
    }

    return { values: values.slice(-5), direction }
  }

  // Get all unique test names across reports
  const allTestNames = [...new Set(reports.flatMap(r => r.results.map(l => l.test_name)))]

  // Filter reports
  const filteredReports = reports.filter(report => {
    if (!searchQuery && !filterAbnormal) return true
    const matchesSearch = !searchQuery ||
      report.results.some(r => r.test_name.toLowerCase().includes(searchQuery.toLowerCase()))
    const matchesFilter = !filterAbnormal ||
      report.results.some(r => r.is_abnormal)
    return matchesSearch && matchesFilter
  })

  return (
    <AppCanvas currentPage="manage">
      <div className="max-w-4xl mx-auto">
        <header className="text-center mb-6">
          <h1 className="text-3xl font-bold text-[var(--text-main)] mb-2 flex items-center justify-center gap-2">
            <TestTube className="h-8 w-8 text-primary" />
            Lab Results
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Upload lab reports, track trends, catch what "normal" is hiding
          </p>
        </header>

        {/* Add lab results — links to the input pages */}
        <Card className="mb-6 border-[var(--border-soft)] bg-[var(--bg-card)]">
          <CardContent className="pt-6">
            <div className="flex flex-col sm:flex-row gap-3">
              <Button
                asChild
                className="flex-1 h-12 text-base font-medium"
              >
                <Link href="/add">
                  <Plus className="h-5 w-5 mr-2" />
                  Add Result Manually
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                className="flex-1 h-12 text-base border-[var(--border-soft)] text-[var(--text-main)]"
              >
                <Link href="/import?mode=lab">
                  <FileText className="h-5 w-5 mr-2" />
                  Import from PDF (desktop)
                </Link>
              </Button>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-3">
              💡 <Link href="/demographics" className="underline text-[var(--accent-purple)] hover:text-[var(--accent-orange)]">Fill out Demographics first</Link> — we filter your name and personal info from imported results.
            </p>
          </CardContent>
        </Card>

        {misread.length > 0 && (
          <Card role="status" className="mb-6 border-[var(--border-soft)] bg-[var(--bg-card)]">
            <CardContent className="pt-6 space-y-1 text-sm text-[var(--text-main)]">
              <p className="font-medium">⚠️ {misread.length === 1 ? 'One saved report needs' : `${misread.length} saved reports need`} a look.</p>
              <p>An older version of Command misread some lab PDFs and saved the normal range as if it were your result. Please compare {misread.length === 1 ? 'this one' : 'these'} with the original:</p>
              <ul className="list-disc pl-5 break-words">{misread.map(r => <li key={cardOf(r)}>{r.filename}, {r.date}</li>)}</ul>
            </CardContent>
          </Card>
        )}

        {/* Search & Filter */}
        {reports.length > 0 && (
          <div className="flex gap-3 mb-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--text-muted)]" />
              <Input aria-label="Search tests"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search tests..."
                className="pl-9"
              />
            </div>
            <Button
              variant={filterAbnormal ? "default" : "outline"}
              aria-pressed={filterAbnormal}
              onClick={() => setFilterAbnormal(!filterAbnormal)}
              className={filterAbnormal
                ? "bg-destructive/10 text-destructive border-destructive/30 hover:bg-destructive/20"
                : "border-[var(--border-soft)] text-[var(--text-muted)]"
              }
            >
              <AlertTriangle className="h-4 w-4 mr-1" />
              Abnormal Only
            </Button>
          </div>
        )}

        {/* Reports */}
        {filteredReports.length === 0 && reports.length === 0 ? (
          <Card className="border-[var(--border-soft)] bg-[var(--bg-card)]">
            <CardContent className="py-12 text-center">
              <TestTube className="h-12 w-12 mx-auto text-[var(--text-muted)] mb-4 opacity-30" />
              <p className="text-[var(--text-muted)] text-lg mb-2">No lab results yet</p>
              <p className="text-[var(--text-muted)] text-sm">
                Upload a lab report PDF to get started. Values, reference ranges, and trends tracked automatically.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {filteredReports.map(report => {
              const isExpanded = expandedReport === cardOf(report)
              const abnormalCount = report.results.filter(r => r.is_abnormal).length

              return (
                <Card key={cardOf(report)} className="border-[var(--border-soft)] bg-[var(--bg-card)]">
                  <CardContent className="py-4">
                    <div
                      className="relative flex items-center justify-between cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <FileText className="h-5 w-5 text-[var(--text-muted)]" />
                        <div>
                          <h3 className="font-semibold text-[var(--text-main)]">
                            <CardTitleButton aria-expanded={isExpanded} onClick={() => setExpandedReport(isExpanded ? null : cardOf(report))}>
                              {report.filename}
                            </CardTitleButton>
                          </h3>
                          <div className="flex items-center gap-2 text-sm text-[var(--text-muted)] flex-wrap">
                            <Calendar className="h-3 w-3" />
                            {editingReportDate === cardOf(report) ? (
                              <span
                                className="flex items-center gap-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Input aria-label="Report date"
                                  type="date"
                                  value={reportDateDraft}
                                  onChange={(e) => setReportDateDraft(e.target.value)}
                                  className="h-7 text-xs w-36"
                                />
                                <Button
                                  aria-label="Save report date"
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 w-7 p-0 text-green-600"
                                  onClick={(e) => { e.stopPropagation(); saveReportDate(report) }}
                                  title="Save date"
                                >
                                  <Save className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  aria-label="Cancel date change"
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 w-7 p-0 text-[var(--text-muted)]"
                                  onClick={(e) => { e.stopPropagation(); setEditingReportDate(null); setReportDateDraft('') }}
                                  title="Cancel"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </Button>
                              </span>
                            ) : (
                              <>
                                <span>{report.date}</span>
                                <Button
                                  aria-label={`Edit date of ${report.filename}`}
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 w-6 p-0 text-[var(--text-muted)] hover:text-[var(--text-main)]"
                                  onClick={(e) => { e.stopPropagation(); setEditingReportDate(cardOf(report)); setReportDateDraft(report.date) }}
                                  title="Edit report date"
                                >
                                  <Edit3 className="h-3 w-3" />
                                </Button>
                              </>
                            )}
                            <span>{report.results.length} tests</span>
                            {needsALook(report) && <span>⚠️ please check</span>}
                            {report.source === 'ai-mcp' && <span>🤖 added by AI</span>}
                            {report.aiEdited && report.source !== 'ai-mcp' && <span>🤖 changed by AI</span>}
                            {report.results.some(worthALook) && <span>👀 {report.results.filter(worthALook).length} your AI thinks worth a look</span>}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 justify-end">
                        {abnormalCount > 0 && (
                          <Badge className="bg-destructive/10 text-destructive text-xs">
                            {abnormalCount} abnl
                          </Badge>
                        )}
                        {abnormalCount === 0 && (
                          <Badge className="bg-success/10 text-success text-xs">
                            nothing flagged
                          </Badge>
                        )}
                        {(report.addedToTimelineEntries?.length ?? 0) > 0 ? (
                          <Badge
                            className="bg-info/10 text-info text-xs"
                            title={`Promoted to timeline ${report.addedToTimelineEntries!.length}× (most recent: ${new Date(report.addedToTimelineEntries![report.addedToTimelineEntries!.length - 1].addedAt).toLocaleDateString()})`}
                          >
                            ✓ on timeline
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-xs text-[var(--text-muted)] border-dashed">
                            not on timeline
                          </Badge>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-primary hover:opacity-80 hover:bg-[var(--surface-2)] h-9 w-9 p-0"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleAddToTimeline(report, false)
                          }}
                          title="Add all results to timeline"
                        >
                          <ClipboardList className="h-4 w-4" />
                        </Button>
                        {report.results.some(r => r.is_abnormal) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:text-destructive hover:bg-destructive/5 h-9 w-9 p-0"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleAddToTimeline(report, true)
                            }}
                            title="Add only abnormal results to timeline"
                          >
                            <AlertTriangle className="h-4 w-4" />
                          </Button>
                        )}
                        <DeleteEntryButton
                          what={`lab report ${report.filename}`} entry={{ date: report.date }} asksItself
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive hover:bg-destructive/5 h-9 w-9 p-0"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleDeleteReport(report)
                          }}
                          title="Delete this lab report"
                        >
                          <Trash2 className="h-4 w-4" />
                        </DeleteEntryButton>
                        {isExpanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-4 pt-4 border-t border-[var(--border-soft)]">
                        {needsALook(report) && (
                          <div className="mb-3 space-y-2 rounded-lg border border-[var(--border-soft)] bg-[var(--surface-2)] p-3 text-sm text-[var(--text-main)]">
                            <p className="font-medium">⚠️ Please check this one against the original.</p>
                            <p>It looks like an older version of Command read the normal range, or a piece of it, instead of your results. If the numbers are wrong, delete this report and import it again: that&apos;s fixed now. Until you say it&apos;s right, it stays out of your trends, your comparisons and your printouts.</p>
                            <Button size="sm" variant="outline" className="h-auto whitespace-normal" onClick={() => sayItsRight(report)}>I checked, it&apos;s right</Button>
                          </div>
                        )}
                        <div className="overflow-x-auto">
                          <table className="w-full text-sm min-w-[680px]">
                            <thead>
                              <tr className="text-left text-[var(--text-muted)] whitespace-nowrap">
                                <th className="py-2 pr-2">Test</th>
                                <th className="py-2 pr-2">Result</th>
                                <th className="py-2 pr-2">Unit</th>
                                <th className="py-2 pr-2">Reference</th>
                                <th className="py-2 pr-2">Date</th>
                                <th className="py-2 pr-2">Flag</th>
                                <th className="py-2 pr-2">Trend</th>
                                <th className="py-2 w-16"></th>
                              </tr>
                            </thead>
                            <tbody>
                              {report.results
                                // the place in the REPORT travels along: with the filter on, "delete" used to take the wrong test
                                .map((result, idx) => ({ result, idx }))
                                .filter(({ result: r }) => !filterAbnormal || r.is_abnormal || worthALook(r))
                                .map(({ result, idx }) => {
                                  const againstMine = againstOwn({ ...result, date: result.date || report.date, lab: report.labName }, everyResult)
                                  const trend = getTrend(result)
                                  const isEditing = editingTest?.reportId === cardOf(report) && editingTest?.idx === idx

                                  if (isEditing) {
                                    return (
                                      <tr key={idx} className="border-t border-[var(--border-soft)] bg-info/10">
                                        <td className="py-1 pr-1">
                                          <Input aria-label="Test name"
                                            value={editValues.test_name || ''}
                                            onChange={e => setEditValues(v => ({ ...v, test_name: e.target.value }))}
                                            className="h-7 text-xs"
                                          />
                                        </td>
                                        <td className="py-1 pr-1">
                                          <Input aria-label="Result"
                                            type="number"
                                            step="any"
                                            value={editValues.value ?? ''}
                                            onChange={e => setEditValues(v => ({ ...v, value: e.target.value ? parseFloat(e.target.value) : null }))}
                                            className="h-7 text-xs w-20"
                                          />
                                        </td>
                                        <td className="py-1 pr-1">
                                          <Input aria-label="Unit"
                                            value={editValues.unit || ''}
                                            onChange={e => setEditValues(v => ({ ...v, unit: e.target.value }))}
                                            className="h-7 text-xs w-20"
                                          />
                                        </td>
                                        <td className="py-1 pr-1">
                                          <div className="flex gap-1">
                                            <Input aria-label="Normal range, low end"
                                              type="number"
                                              step="any"
                                              placeholder="Low"
                                              value={editValues.reference_low ?? ''}
                                              onChange={e => setEditValues(v => ({ ...v, reference_low: e.target.value ? parseFloat(e.target.value) : null }))}
                                              className="h-7 text-xs w-16"
                                            />
                                            <Input aria-label="Normal range, high end"
                                              type="number"
                                              step="any"
                                              placeholder="High"
                                              value={editValues.reference_high ?? ''}
                                              onChange={e => setEditValues(v => ({ ...v, reference_high: e.target.value ? parseFloat(e.target.value) : null }))}
                                              className="h-7 text-xs w-16"
                                            />
                                          </div>
                                        </td>
                                        <td className="py-1 pr-1">
                                          <Input aria-label="Test date"
                                            type="date"
                                            value={editValues.date || report.date}
                                            onChange={e => setEditValues(v => ({ ...v, date: e.target.value }))}
                                            className="h-7 text-xs w-28"
                                          />
                                        </td>
                                        <td className="py-1 pr-1">
                                          <Input aria-label="Flag, like L for low or H for high"
                                            value={editValues.flag || ''}
                                            onChange={e => setEditValues(v => ({ ...v, flag: e.target.value }))}
                                            placeholder="L/H/LL"
                                            className="h-7 text-xs w-14"
                                          />
                                        </td>
                                        <td className="py-1"></td>
                                        <td className="py-1">
                                          <div className="flex gap-1">
                                            <Button aria-label="Save this test" variant="ghost" size="sm" className="h-6 w-6 p-0 min-h-[44px] min-w-[44px] text-green-600"
                                              onClick={() => saveEdit(report)} title="Save">
                                              <Save className="h-3 w-3" />
                                            </Button>
                                            <Button aria-label="Cancel edit" variant="ghost" size="sm" className="h-6 w-6 p-0 min-h-[44px] min-w-[44px] text-muted-foreground"
                                              onClick={() => { setEditingTest(null); setEditValues({}) }} title="Cancel">
                                              <X className="h-3 w-3" />
                                            </Button>
                                          </div>
                                        </td>
                                      </tr>
                                    )
                                  }

                                  return (
                                    <Fragment key={idx}>
                                    <tr
                                      className={`border-t border-[var(--border-soft)] whitespace-nowrap ${
                                        result.is_abnormal ? 'bg-destructive/10' : ''
                                      }`}
                                    >
                                      <td className="py-2 pr-2 font-medium text-[var(--text-main)]">
                                        {result.test_name}
                                        {worthALook(result) && <span role="img" aria-label="your AI thinks this is worth a look"> 👀</span>}
                                      </td>
                                      <td className={`py-2 pr-2 ${
                                        result.is_abnormal ? 'font-bold text-destructive' : 'text-[var(--text-main)]'
                                      }`}>
                                        {result.value_text || '—'}
                                      </td>
                                      <td className="py-2 pr-2 text-[var(--text-muted)]">
                                        {result.unit}
                                      </td>
                                      <td className="py-2 pr-2 text-[var(--text-muted)]">
                                        {result.reference_text || '—'}
                                      </td>
                                      <td className="py-2 pr-2 text-[var(--text-muted)] text-xs">
                                        {result.date || report.date}
                                      </td>
                                      <td className="py-2 pr-2">
                                        {result.flag && (
                                          <Badge className={
                                            result.flag.includes('H') || result.flag === 'HIGH' || result.flag === 'CRITICAL'
                                              ? 'bg-destructive/10 text-destructive'
                                              : /^(L|LL|LOW)$/i.test(result.flag)
                                                ? 'bg-info/10 text-info'
                                                : 'bg-warning/10 text-warning'
                                          }>
                                            {result.flag}
                                          </Badge>
                                        )}
                                        {result.printed_flag && <span className="block text-xs text-[var(--text-muted)]">report says: {result.printed_flag}</span>}
                                      </td>
                                      <td className="py-2 pr-2">
                                        {trend.values.length >= 2 && (
                                          <div className="flex items-center gap-1 text-xs">
                                            {trend.direction === "up" && <TrendingUp className="h-3 w-3 text-destructive" />}
                                            {trend.direction === "down" && <TrendingDown className="h-3 w-3 text-blue-500" />}
                                            {trend.direction === "stable" && <Minus className="h-3 w-3 text-green-500" />}
                                            <span className="text-[var(--text-muted)]">
                                              {trend.values.map(v => v.value).join(' → ')}
                                            </span>
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-2">
                                        <div className="flex gap-1">
                                          <Button aria-label={`Edit ${result.test_name}`} variant="ghost" size="sm" className="h-6 w-6 p-0 min-h-[44px] min-w-[44px] text-primary"
                                            onClick={() => startEdit(cardOf(report), idx, result)} title="Edit">
                                            <Edit3 className="h-3 w-3" />
                                          </Button>
                                          <Button aria-label={`Delete ${result.test_name}`} variant="ghost" size="sm" className="h-6 w-6 p-0 min-h-[44px] min-w-[44px] text-destructive"
                                            onClick={() => deleteTest(report, idx)} title="Delete test">
                                            <X className="h-3 w-3" />
                                          </Button>
                                        </div>
                                      </td>
                                    </tr>
                                    {(againstMine || result.myRead || result.aiReads?.length) ? (
                                      <tr><td colSpan={8} className="pb-3 pr-2 whitespace-normal">
                                        {/* as wide as the screen, not the table, and it stays put when the table scrolls sideways */}
                                        <div className="sticky left-0 w-[min(42rem,calc(100vw-6.5rem))]">
                                          {againstMine && <p className="text-xs text-[var(--text-muted)]">📈 Next to your own results: {againstMine}</p>}
                                          {(result.myRead || result.aiReads?.length) && (
                                            <SecondRead about={result.test_name} myRead={result.myRead} aiReads={result.aiReads} onSaveMine={text => saveMyRead(report, text, idx)} onCrossOut={at => crossOut(report, at, idx)} />
                                          )}
                                        </div>
                                      </td></tr>
                                    ) : null}
                                    </Fragment>
                                  )
                                })}
                            </tbody>
                          </table>
                        </div>
                        <SecondRead about="this report" myRead={report.myRead} aiReads={report.aiReads} onSaveMine={text => saveMyRead(report, text)} onCrossOut={at => crossOut(report, at)} />
                      </div>
                    )}
                  </CardContent>
                </Card>
              )
            })}
          </div>
        )}

        {/* Footer */}
        <div className="flex justify-center gap-4 mt-8 text-sm">
          <Button variant="outline" asChild>
            <Link href="/manage">← Back to Manage</Link>
          </Button>
        </div>
      </div>
    </AppCanvas>
  );
}
