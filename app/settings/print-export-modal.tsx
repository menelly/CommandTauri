/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace
 *
 * Print / Export — Generate filtered medical reports for doctors, lawyers, or yourself.
 * "My endo does not need my panic attacks but maybe mood and maybe not poop pictures."
 */
"use client"

import { useState, useEffect, useMemo } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PressChip, ToggleChip } from '@/components/ui/pressable'
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Printer, FileText, Stethoscope, Scale, ChevronRight, ChevronLeft, ChevronDown, Download, Loader2, User, X, Lock, AlertTriangle } from "lucide-react"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { pickCurrentRecords } from '@/lib/appointments/provider-records'
import { useDailyData } from "@/lib/database/hooks/use-daily-data"
import { CATEGORIES, formatDateForStorage, db } from "@/lib/database/dexie-db"
import { useToast } from "@/hooks/use-toast"
import { generateMedicalReport } from "@/lib/pdf-report-generator"
import { isDisabilityRow, isEmploymentRow, isMissedWorkRow } from "@/lib/services/report-facts"
import { isLeftOut, savedAnalysisFits, tagsToOffer, withoutTaggedRows } from "@/lib/services/report-leave-outs"
import { unpackTrackerEntries } from "@/lib/services/tracker-entries"
import { flattenReports, heldBack } from '@/lib/services/lab-table'
import { evidenceFromRows, loadEvidence, type EvidenceChoice } from "@/lib/services/report-evidence"
import { medicationsForReport } from "@/lib/services/report-medications"
import { loadDiabetesRange } from "@/modules/trackers/body/diabetes/diabetes-days"
import { MY_VARIANTS_SUBCATEGORY } from "@/lib/genetics/variant-types"
import { normalizePainScale, PAIN_SCALE_SUBCATEGORY } from "@/lib/services/pain-scale"
import { KeyboardAvoidingWrapper } from '@/components/ui/keyboard-avoiding-wrapper'
import { saveExportFile } from "@/lib/export-file"

interface PrintExportModalProps {
  isOpen: boolean
  onClose: () => void
}

type Audience = 'doctor' | 'attorney' | 'personal'

// Tracker categories with display names
const TRACKER_OPTIONS = [
  { id: 'pain', label: 'Pain', category: 'body' },
  { id: 'sleep', label: 'Sleep', category: 'body' },
  { id: 'energy', label: 'Energy / Spoons', category: 'body' },
  { id: 'dysautonomia', label: 'Dysautonomia', category: 'body' },
  { id: 'head-pain', label: 'Head Pain / Migraine', category: 'body' },
  { id: 'seizure', label: 'Seizure', category: 'body' },
  { id: 'neuro', label: 'Neuro / Neuromuscular', category: 'body' },
  { id: 'cardiac', label: 'Cardiac', category: 'body' },
  { id: 'respiratory', label: 'Respiratory', category: 'body' },
  { id: 'skin', label: 'Skin', category: 'body' },
  { id: 'joint', label: 'Joint / MSK', category: 'body' },
  { id: 'upper-digestive', label: 'Upper Digestive', category: 'body' },
  { id: 'bathroom', label: 'Bathroom (bowel + urinary)', category: 'body' },
  { id: 'urine-dipstick', label: 'Urine Dipstick (home test strips)', category: 'body' },
  { id: 'food-allergens', label: 'Food Reactions / Allergens', category: 'body' },
  { id: 'reproductive-health', label: 'Reproductive Health', category: 'body' },
  { id: 'postpartum', label: 'Postpartum & Newborn', category: 'body' },
  { id: 'gu', label: 'Genitourinary (GU)', category: 'body' },
  { id: 'ent', label: 'Ear, Nose & Throat (ENT)', category: 'body' },
  { id: 'diabetes', label: 'Diabetes', category: 'body' },
  { id: 'thyroid', label: 'Thyroid', category: 'body' },
  { id: 'adrenal', label: 'Adrenal', category: 'body' },
  { id: 'autoimmune', label: 'Autoimmune / Connective Tissue', category: 'body' },
  { id: 'brain-fog', label: 'Brain Fog', category: 'mind' },
  { id: 'mental-health', label: 'Mind & Mood', category: 'mind' },
  { id: 'anxiety', label: 'Anxiety', category: 'mind' },
  { id: 'sensory', label: 'Sensory', category: 'mind' },
  { id: 'crisis-support', label: 'Crisis Support', category: 'mind' },
  { id: 'coping', label: 'Coping', category: 'mind' },
  { id: 'food-choice', label: 'Food / Nutrition', category: 'choice' },
  { id: 'hydration', label: 'Hydration', category: 'choice' },
  { id: 'movement', label: 'Movement', category: 'choice' },
  { id: 'self-care', label: 'Self-Care', category: 'choice' },
  { id: 'substance', label: 'Substance', category: 'choice' },
  // Added 2026-08-04: these trackers held real data and had NO export option at
  // all, so the information simply could not reach a doctor. Pulse oximetry
  // being unexportable to a pulmonologist is the clearest example.
  { id: 'vitals', label: 'Vitals', category: 'body' },
  { id: 'pulse-oximetry', label: 'Pulse Oximetry', category: 'body' },
  { id: 'environmental-allergens', label: 'Environmental Allergens', category: 'body' },
  { id: 'lines-tubes', label: 'Lines & Tubes', category: 'maintain' },
  { id: 'medication-adherence', label: 'Medication Adherence', category: 'maintain' },
  { id: 'weather', label: 'Weather Impact', category: 'other' },
]

// Display order + headers for the Include-Trackers grid, grouped by app section.
const CATEGORY_ORDER: { key: string; label: string }[] = [
  { key: 'body', label: 'Body' },
  { key: 'mind', label: 'Mind' },
  { key: 'maintain', label: 'Maintain' },
  { key: 'choice', label: 'Choice' },
  { key: 'other', label: 'Other' },
]

/**
 * ─── SENSITIVE DISCLOSURES ──────────────────────────────────────────────────
 *
 * These are NOT "personal" in the embarrassing sense. Handing them to the
 * wrong clinician carries concrete legal and medical consequences, and the
 * person is usually disclosing to be HELPFUL about an unrelated complaint.
 *
 *   - In Florida the Baker Act permits involuntary psychiatric examination on
 *     the say-so of a physician — ANY physician, not a psychiatrist. Similar
 *     statutes exist in every US state. A neurologist reading "3 entries noted
 *     suicidal thoughts" in a report about seizure frequency can initiate one.
 *   - Substance entries can end pain management, void a controlled-substance
 *     agreement, or be reported.
 *   - Psychiatric history in a chart routinely causes physical symptoms to be
 *     reattributed to anxiety — the exact dismissal chronically ill people
 *     spend years fighting. Once it is in the note it does not come out.
 *
 * ⚠️ SO THE DEFAULT IS EXCLUDE, AND IT IS NOT A PRIVACY PREFERENCE. It is the
 * difference between a productive appointment and being committed by somebody
 * who was treating your nerves. These stay out of every general-audience
 * preset and must be turned ON deliberately.
 *
 * They ARE included by default for psychiatrist and therapist, because that is
 * the clinician the data is for and withholding it there defeats the purpose.
 *
 * (Ren, 2026-08-04: "getting Baker'd at your neuro is bad." Correct, and this
 * is knowledge from living it, not something a codebase generates on its own.)
 */
const SENSITIVE_TRACKERS = ['mental-health', 'anxiety', 'crisis-support', 'substance']

/**
 * Option id -> the subcategory keys it actually owns in storage.
 *
 * ⚠️ FOUND 2026-08-04 BY CHECKING OPTION IDS AGAINST A REAL EXPORT. Several
 * ids matched nothing at all, and the failure was invisible in both
 * directions: the toggle rendered, could be switched on, and silently
 * contributed nothing to the PDF.
 *
 * The worst was `crisis-support`, whose stored key is `crisis`. Crisis data
 * could never be exported — accidentally safe for a neurologist, and broken
 * for the therapist it was collected for, with no error either way.
 *
 * Only ids that DIFFER from their storage key need an entry here.
 */
const TRACKER_KEY_ALIASES: Record<string, string[]> = {
  'crisis-support': ['crisis', 'crisis-support'],
  'coping': ['coping', 'coping-regulation'],
  'self-care': ['self-care', 'selfcare'],
}

/** Every storage key an option id should pull, alias-aware. */
const storageKeysFor = (id: string): string[] => TRACKER_KEY_ALIASES[id] || [id]

const isSensitive = (id: string) => SENSITIVE_TRACKERS.includes(id)

/**
 * Self-care is its own kind of careful. To a disability reviewer, "went to the park" reads as "so
 * why didn't you work?" So it starts OFF, except for the therapist and psychiatrist it's for, and
 * the report drops it completely for lawyers and disability (pdf-report-generator.ts), ticked or not.
 */
const OFF_UNLESS_CHOSEN = ['self-care']

/** Labels the app puts on entries by itself (lab results, timeline). */
const TAGS_THE_APP_ADDS = ['added-by-ai', 'lab-results', 'auto-added', 'abnormal-only', 'medication', 'auto-from-tracker']

/** Everything except the disclosures that need a deliberate decision. */
const ALL_SAFE_TRACKERS = TRACKER_OPTIONS.map(t => t.id).filter(id => !isSensitive(id) && !OFF_UNLESS_CHOSEN.includes(id))

// Smart defaults by specialty
const SPECIALTY_DEFAULTS: Record<string, string[]> = {
  // "Everything" deliberately means everything EXCEPT the sensitive set. A
  // primary care doctor can Baker Act somebody just as easily as a neurologist.
  'primary': ALL_SAFE_TRACKERS,
  'endocrinologist': ['diabetes', 'thyroid', 'adrenal', 'vitals', 'energy', 'food-choice', 'sleep'],
  'neurologist': ['seizure', 'head-pain', 'neuro', 'brain-fog', 'dysautonomia', 'sleep', 'sensory'],
  'gastroenterologist': ['upper-digestive', 'bathroom', 'food-allergens', 'food-choice', 'pain'],
  'rheumatologist': ['autoimmune', 'pain', 'joint', 'energy', 'sleep', 'brain-fog', 'movement', 'weather', 'skin'],
  'psychiatrist': ['mental-health', 'anxiety', 'sleep', 'brain-fog', 'self-care', 'crisis-support'],
  'therapist': ['mental-health', 'anxiety', 'self-care', 'sleep', 'crisis-support', 'coping'],
  'cardiologist': ['cardiac', 'dysautonomia', 'vitals', 'pulse-oximetry', 'energy', 'movement', 'sleep'],
  'pulmonologist': ['respiratory', 'pulse-oximetry', 'vitals', 'sleep', 'weather', 'energy'],
  'dermatologist': ['skin', 'food-allergens'],
  'allergist': ['food-allergens', 'skin', 'respiratory'],
  'orthopedist': ['joint', 'pain', 'movement'],
  'urologist': ['gu', 'bathroom', 'urine-dipstick', 'pain'],
  // Mental health deliberately removed. Perinatal mood disorders are a real
  // reason to share it with an OB — and disclosing suicidal ideation while
  // pregnant or postpartum is also a documented route to a child-welfare
  // referral. That has to be the patient's decision, made on purpose, not a
  // default they never saw.
  'obgyn': ['reproductive-health', 'postpartum', 'gu', 'pain'],
  // Disability counsel often DOES want the psychiatric record — it can be
  // load-bearing for a claim. Still opt-in: it is the claimant's call, and
  // "attorneys get everything" is not consent.
  'ssdi': ALL_SAFE_TRACKERS,
  'other': ALL_SAFE_TRACKERS,
}

const SPECIALTIES = [
  { value: 'primary', label: 'Primary Care (everything)' },
  { value: 'endocrinologist', label: 'Endocrinologist' },
  { value: 'neurologist', label: 'Neurologist' },
  { value: 'gastroenterologist', label: 'Gastroenterologist' },
  { value: 'rheumatologist', label: 'Rheumatologist' },
  { value: 'psychiatrist', label: 'Psychiatrist' },
  { value: 'therapist', label: 'Therapist / Counselor' },
  { value: 'cardiologist', label: 'Cardiologist' },
  { value: 'pulmonologist', label: 'Pulmonologist' },
  { value: 'dermatologist', label: 'Dermatologist' },
  { value: 'allergist', label: 'Allergist / Immunologist' },
  { value: 'orthopedist', label: 'Orthopedist' },
  { value: 'urologist', label: 'Urologist' },
  { value: 'obgyn', label: 'OB/GYN' },
  { value: 'other', label: 'Other (select all)' },
]

export function PrintExportModal({ isOpen, onClose }: PrintExportModalProps) {
  const { getDateRange, getAllCategoryData } = useDailyData()
  const { toast } = useToast()

  // Wizard step
  const [step, setStep] = useState(1)

  // Step 1: Audience + Details
  const [audience, setAudience] = useState<Audience>('doctor')
  const [providerName, setProviderName] = useState('')
  const [specialty, setSpecialty] = useState('primary')
  const [savedProviders, setSavedProviders] = useState<any[]>([])

  // Step 2: Content selection
  // Starts WITHOUT the sensitive disclosures — they are opted into, never out
  // of. See SENSITIVE_TRACKERS above for why this is a safety default and not
  // a privacy preference.
  const [selectedTrackers, setSelectedTrackers] = useState<string[]>(ALL_SAFE_TRACKERS)
  const [includePatterns, setIncludePatterns] = useState(true)
  const [includeJournal, setIncludeJournal] = useState(false)
  const [includeLabs, setIncludeLabs] = useState(true)
  const [includeTimeline, setIncludeTimeline] = useState(true)
  const [includeSecondReads, setIncludeSecondReads] = useState(false) // opinions go on paper only when asked for
  const [includeWorkDisability, setIncludeWorkDisability] = useState(false)
  // 💼 How many work records exist. The lawyer's copy is built around them, and the page to add them
  // is easy to miss (Ren, 2026-12-24), so this screen says so instead of quietly printing nothing.
  const [workRecords, setWorkRecords] = useState<number | null>(null)
  useEffect(() => {
    if (step !== 2) return
    getAllCategoryData(CATEGORIES.USER).then((rows: any) => {
      setEvidenceList(evidenceFromRows(rows || []))
      setWorkRecords((rows || []).filter((r: any) => {
        const sub = String(r.subcategory || '')
        return !r.metadata?.deleted_at && (isMissedWorkRow(sub) || isEmploymentRow(sub) || isDisabilityRow(sub))
      }).length)
    }).catch(() => setWorkRecords(null))
  }, [step]) // eslint-disable-line react-hooks/exhaustive-deps
  // 🧬 Off every single time, for every audience. In the US, life and disability insurers may still use it.
  const [includeGenetics, setIncludeGenetics] = useState(false)
  // 📷 Garage evidence is ticked one entry at a time, and starts with nothing ticked: an entry can be
  // about the very person who's getting this report.
  const [evidenceList, setEvidenceList] = useState<EvidenceChoice[]>([])
  const [evidencePicked, setEvidencePicked] = useState<string[]>([])
  const [passwordProtect, setPasswordProtect] = useState(false)
  const [pdfPassword, setPdfPassword] = useState('')
  const [dateRangeStart, setDateRangeStart] = useState('')
  const [dateRangeEnd, setDateRangeEnd] = useState(formatDateForStorage(new Date()))
  const [excludedTags, setExcludedTags] = useState<string[]>([])
  const [availableTags, setAvailableTags] = useState<string[]>([])

  // Step 3: Generate
  const [isGenerating, setIsGenerating] = useState(false)

  // 📅 Backwards or missing dates used to make an empty report without a word about why.
  const dateProblem = !dateRangeStart || !dateRangeEnd ? 'Pick both a start date and an end date.'
    : dateRangeStart > dateRangeEnd ? 'The start date is after the end date, so the report would come out empty.'
    : null

  // Derived report style from audience
  const reportStyle = audience === 'personal' ? 'human' : 'doctor'

  // Load providers + set default date range
  useEffect(() => {
    if (isOpen) {
      setStep(1)
      setEvidencePicked([])
      const start = new Date()
      start.setDate(start.getDate() - 90)
      setDateRangeStart(formatDateForStorage(start))

      getAllCategoryData(CATEGORIES.USER).then(records => {
        const providers = records
          ?.filter((r: any) => r.subcategory?.startsWith('providers'))
          ?.map((r: any) => typeof r.content === 'string' ? JSON.parse(r.content) : r.content)
          || []
        setSavedProviders(providers)
      }).catch(() => {})
    }
  }, [isOpen])

  // When audience changes, update defaults
  useEffect(() => {
    setIncludeGenetics(false)
    setEvidencePicked([]) // picked for one reader isn't picked for another
    if (audience === 'attorney') {
      setIncludeWorkDisability(true)
      setIncludeJournal(false)
      setIncludePatterns(true)
      setIncludeLabs(true)
      setIncludeTimeline(true)
      // Mental health, crisis and substance entries are the claimant's call, made on purpose (see
      // SENSITIVE_TRACKERS). This line used to tick all of them anyway.
      setSelectedTrackers(ALL_SAFE_TRACKERS)
    } else if (audience === 'personal') {
      setIncludeWorkDisability(false)
      setIncludeJournal(true)
      setSelectedTrackers(TRACKER_OPTIONS.map(t => t.id))
    } else {
      setIncludeWorkDisability(false)
    }
  }, [audience])

  // When specialty changes (doctor mode), update smart defaults
  useEffect(() => {
    if (audience === 'doctor') {
      const defaults = SPECIALTY_DEFAULTS[specialty] || TRACKER_OPTIONS.map(t => t.id)
      setSelectedTrackers(defaults)
      setIncludeJournal(specialty === 'therapist' || specialty === 'psychiatrist')
    }
  }, [specialty, audience])

  // Scan for available tags when entering step 2
  useEffect(() => {
    if (step === 2) {
      // Every shelf the report reads from: a tag that isn't offered here can't be left out.
      // 🩸 (Diabetes lives on its own, 'health'.)
      Promise.all([
        Promise.all(['tracker', 'user', 'journal', 'body', 'mind', 'custom'].map(c => getDateRange(dateRangeStart, dateRangeEnd, c))),
        loadDiabetesRange(dateRangeStart, dateRangeEnd),
      ]).then(([shelves, diabetes]) => {
        const records = [...shelves.flat().filter((r: any) => !r?.metadata?.deleted_at), { content: { entries: diabetes } }]
        setAvailableTags(tagsToOffer(records, TAGS_THE_APP_ADDS))
      }).catch(() => {})
    }
  }, [step, dateRangeStart, dateRangeEnd])

  const toggleTracker = (id: string) => {
    setSelectedTrackers(prev =>
      prev.includes(id) ? prev.filter(t => t !== id) : [...prev, id]
    )
  }

  const toggleExcludedTag = (tag: string) => {
    setExcludedTags(prev =>
      prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]
    )
  }

  const handleGenerate = async () => {
    setIsGenerating(true)
    try {
      // Gather all selected data. DELETE MEANS DELETE: a soft-deleted record is
      // tombstoned with metadata.deleted_at; it must NEVER appear in an exported
      // medical/legal PDF (privacy-policy claim + the "ghost dose" bug where a
      // deleted med resurrected in the printout). Filter tombstones at the source
      // so every downstream section (trackers, meds, labs, timeline, journal)
      // inherits the deletion.
      const notDeleted = (r: any) => !r?.metadata?.deleted_at
      // 🏷️ Same idea for tags: NOPE and anything the person ticked comes out here, at the door, so no
      // section below has to remember to ask.
      const forThisReport = (rows: any[]) => withoutTaggedRows((rows || []).filter(notDeleted), excludedTags)
      const allTrackerData = forThisReport(await getDateRange(dateRangeStart, dateRangeEnd, 'tracker'))
      const allUserData = forThisReport(await getDateRange(dateRangeStart, dateRangeEnd, 'user'))
      const allJournalData = includeJournal
        ? forThisReport(await getDateRange(dateRangeStart, dateRangeEnd, 'journal'))
        : []
      // 🩸 Diabetes lives under 'health', not 'tracker', so it needs its own trip to the shelf.
      // Handed over one row per entry, dated by the entry's own day.
      const diabetesRows = selectedTrackers.includes('diabetes')
        ? (await loadDiabetesRange(dateRangeStart, dateRangeEnd))
          .filter(e => !isLeftOut(e, excludedTags))
          .map(e => ({ date: e.entry_date, subcategory: 'diabetes', content: { entries: [e] } }))
        : []

      const sensorGlucose = selectedTrackers.includes('diabetes')
        ? (await getDateRange(dateRangeStart, dateRangeEnd, 'health'))
          .filter((r: any) => notDeleted(r) && r.subcategory === 'glucose-sensor')
          .map((r: any) => ({ date: r.date, content: r.content }))
        : []

      // Filter tracker data to selected trackers.
      // Alias-aware: several option ids do not equal their storage key, and a
      // straight comparison silently contributed nothing while the toggle sat
      // there looking like it worked.
      const wantedKeys = selectedTrackers.flatMap(storageKeysFor)
      const filteredTrackers: { date: string; subcategory: string; content: any }[] = [
        ...allTrackerData.filter(r => wantedKeys.some(k => r.subcategory === k || r.subcategory.startsWith(k + '-'))),
        ...diabetesRows,
      ]

      // Get demographics
      const allUserDataFull = await getAllCategoryData(CATEGORIES.USER)
      const demoRecords = (allUserDataFull || []).filter((r: any) => r.subcategory === 'demographics')
      const demographics = demoRecords.length > 0
        ? (typeof demoRecords[0].content === 'string' ? JSON.parse(demoRecords[0].content) : demoRecords[0].content)
        : null
      // 📏 the person's own pain scale (one fixed-date row; tombstoned = none)
      const painScaleRec = (allUserDataFull || []).find((r: any) => r.subcategory === PAIN_SCALE_SUBCATEGORY && !r.metadata?.deleted_at)
      const painScale = painScaleRec ? normalizePainScale(painScaleRec.content) : null

      // Get lab results
      // ⚠️ a report an old version misread stays off paper until the person has checked it, and the printout says so
      const everyLabReport = includeLabs ? allUserData.filter((r: any) => r.subcategory?.startsWith('lab-results')) : []
      const reportOf = (r: any) => unpackTrackerEntries(r.content)[0]
      const labRecords = everyLabReport.filter((r: any) => !heldBack(reportOf(r)))
      const labReportsLeftOut = everyLabReport.filter((r: any) => heldBack(reportOf(r))).map((r: any) => `${reportOf(r)?.filename || 'Lab results'} (${reportOf(r)?.date || r.date})`)

      // Get timeline events
      const timelineRecords = includeTimeline
        ? allUserData.filter((r: any) => r.subcategory?.startsWith('medical-events'))
        : []

      // Get work & disability data
      let workData = null
      if (includeWorkDisability) {
        // Each record is its own row ("missed-work-<id>"). This used to look for the bare name,
        // found nothing, and put an empty section at the top of every lawyer's copy.
        const rowsLike = (match: (sub: string) => boolean) => forThisReport(allUserDataFull)
          .filter((r: any) => match(String(r.subcategory || '')))
          .flatMap((r: any) => unpackTrackerEntries(r.content))
        const newestFirst = (key: string) => (a: any, b: any) => String(b[key] || '').localeCompare(String(a[key] || ''))
        // Missed days follow the report's dates. Jobs and applications are history, so all of them.
        const missedWork = rowsLike(isMissedWorkRow)
          .filter(m => String(m.date || '') >= dateRangeStart && String(m.date || '') <= dateRangeEnd)
          .sort(newestFirst('date'))
        const employment = rowsLike(isEmploymentRow).sort(newestFirst('dateStarted'))
        const applications = rowsLike(isDisabilityRow).sort(newestFirst('dateSubmitted'))
        // Nothing logged = no heading, rather than an empty one.
        if (missedWork.length || employment.length || applications.length) workData = { missedWork, employment, applications }
      }

      // 💊 Medications: every one of them, NOT just the ones added inside the report's dates (report-medications.ts)
      const everyTrackerRow = ((await getAllCategoryData(CATEGORIES.TRACKER)) || []).filter(notDeleted)
      const medications = medicationsForReport(everyTrackerRow).filter(m => !isLeftOut(m, excludedTags))

      // Appointments (category 'user', subcategory appointment-plan-/appointment-review-)
      // — attendance evidence for SSDI care-engagement. From MANAGE (CHA-246).
      // Read through the shared helper: a DELETED appointment is a blank row, and
      // parsing that blank used to stop the whole PDF from being made.
      const appointmentRecords = pickCurrentRecords(allUserDataFull || [])
      const appointments = [
        ...appointmentRecords.plans.map(p => ({ ...p, _kind: 'plan' })),
        ...appointmentRecords.reviews.map(r => ({ ...r, _kind: 'review' })),
      ].filter(a => !isLeftOut(a, excludedTags))

      // Latest Patterns-page analysis snapshot — the insights the user actually
      // generated and saw in-app. Per Ren (2026-06-11): when these exist they are
      // the PDF's pattern source of truth; the generator only computes fresh
      // engine runs as a fallback. (Generator is sync, Dexie is async — so the
      // fetch lives here with the rest of the data assembly.)
      // 🚪 But only when this report leaves nothing out: that analysis read EVERY tracker, so it could
      // tell a dentist about an anxiety tracker that was deliberately not ticked.
      const untickedKeys = [
        ...TRACKER_OPTIONS.filter(t => !selectedTrackers.includes(t.id)),
        ...(audience === 'attorney' || specialty === 'ssdi' ? [{ id: 'self-care' }] : []), // the report drops it for these
      ].flatMap(t => storageKeysFor(t.id))
      let patternSnapshot: { runAt: string; v1?: any; v2?: any } | undefined
      if (includePatterns) {
        try {
          const snap = (await db.pattern_snapshots.orderBy('run_at').toArray()).pop() // newest. (A reversed query can't decrypt.)
          if (snap?.snapshot_json) {
            const parsed = JSON.parse(snap.snapshot_json)
            const fits = savedAnalysisFits({
              rows: everyTrackerRow, untickedKeys, chosenTags: excludedTags, runAt: snap.run_at, skippedNope: parsed?.skippedNope === true,
            })
            if (fits && (parsed?.v1 || parsed?.v2)) {
              patternSnapshot = { runAt: snap.run_at, v1: parsed.v1, v2: parsed.v2 }
            }
          }
        } catch {
          // Table may not exist yet (older DB) or JSON unparseable — generator
          // falls back to fresh engine computation, never blocks the export.
        }
      }

      // Custom (Forge/Built) trackers. Definitions live in user/custom-trackers
      // (content.trackers[]); their daily entries live under body|mind|custom
      // with subcategory custom-<id> — NOT the 'tracker' bucket the built-ins
      // use — so the standard trackerData fetch misses them entirely. Gather
      // both here so the user's own trackers actually appear in the report.
      let customTrackers: { definitions: any[]; entries: any[] } | undefined
      const customDefRec = (allUserDataFull || [])
        .filter((r: any) => r.subcategory === 'custom-trackers' && !r.metadata?.deleted_at)
        .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')))[0]
      let customDefRaw: any = null
      try {
        customDefRaw = customDefRec
          ? (typeof customDefRec.content === 'string' ? JSON.parse(customDefRec.content) : customDefRec.content)
          : null
      } catch { customDefRaw = null }
      const customDefinitions = Array.isArray(customDefRaw?.trackers) ? customDefRaw.trackers : []
      if (customDefinitions.length) {
        const customCatData = (await Promise.all(
          ['body', 'mind', 'custom'].map(c => getDateRange(dateRangeStart, dateRangeEnd, c))
        )).flat()
        const customEntries = forThisReport(customCatData)
          .filter((r: any) => typeof r.subcategory === 'string' && r.subcategory.startsWith('custom-'))
          .map((r: any) => {
            try { return { date: r.date, content: typeof r.content === 'string' ? JSON.parse(r.content) : r.content } }
            catch { return null }
          })
          .filter(Boolean)
        customTrackers = { definitions: customDefinitions, entries: customEntries as any[] }
      }

      // 📷 Only what's ticked, whatever its date: these were chosen by hand.
      const evidence = await loadEvidence(evidenceList.filter(e => evidencePicked.includes(e.id)))

      // Generate PDF client-side
      const blob = generateMedicalReport({
        evidence,
        demographics,
        painScale,
        providerName,
        specialty: audience === 'attorney' ? 'ssdi' : specialty,
        audience,
        reportStyle,
        dateRange: { start: dateRangeStart, end: dateRangeEnd },
        trackerData: filteredTrackers.map(r => ({
          date: r.date,
          subcategory: r.subcategory,
          content: r.content,
        })),
        sensorGlucose,
        geneticVariants: includeGenetics
          ? forThisReport(allUserDataFull)
            .filter((r: any) => String(r.subcategory || '').startsWith(`${MY_VARIANTS_SUBCATEGORY}-`))
            .flatMap((r: any) => unpackTrackerEntries(r.content))
            .filter((v: any) => v.scope !== 'family')
          : [],
        // every lab on file, so a slide that started before these dates still shows its earlier draws
        labHistory: includeLabs
          ? flattenReports(forThisReport(allUserDataFull)
            .filter((r: any) => r.subcategory?.startsWith('lab-results'))
            .flatMap((r: any) => unpackTrackerEntries(r.content).map((c: any) => ({ ...c, date: c.date || r.date }))))
          : [],
        includeSecondReads,
        labReportsLeftOut,
        labResults: labRecords.map(r => ({
          date: r.date,
          content: typeof r.content === 'string' ? JSON.parse(r.content) : r.content,
        })),
        journalEntries: allJournalData.map(r => {
          let content = r.content
          if (typeof content === 'string') {
            try { content = JSON.parse(content) } catch { content = { text: content } }
          }
          return { date: r.date, content }
        }),
        // Timeline records: parse content so the generator gets clean event
        // objects (title, type, date, status, severity, description, tags).
        // Was missing entirely before — the toggle existed and the records
        // were filtered, but they were dropped on the floor here.
        timelineEvents: timelineRecords.map(r => {
          let content = r.content
          if (typeof content === 'string') {
            try { content = JSON.parse(content) } catch { content = {} }
          }
          return { date: r.date, ...content }
        }),
        includePatterns,
        patternSnapshot,
        workData,
        medications,
        appointments,
        customTrackers,
        encryptionPassword: passwordProtect ? pdfPassword : undefined,
      })

      // Hand off the generated PDF. ONE path for desktop + Android + browser:
      // saveExportFile pops the native "Save As" picker (Storage Access
      // Framework on Android, a real save dialog on desktop) so the user
      // chooses where it lands, then writes through the content URI / path.
      // Replaces the old isMobilePlatform fork — the mobile branch (writeFile to
      // Downloads + openPath) was doubly broken on Android scoped storage
      // (EACCES write + FileUriExposedException open). See lib/export-file.ts.
      const audienceLabel = audience === 'attorney' ? 'legal' : audience === 'personal' ? 'personal' : 'medical'
      const filename = `${audienceLabel}-report-${providerName || 'export'}-${dateRangeEnd}.pdf`

      const { saved } = await saveExportFile(filename, blob, [{ name: 'PDF Document', extensions: ['pdf'] }])
      if (saved) {
        toast({ title: 'Report saved', description: 'Saved to the location you chose.' })
        onClose()
      }
      // saved === false → user cancelled the save dialog; leave the modal open
      // so they can try again. Not an error, so no destructive toast.

    } catch (e: any) {
      console.error('Export failed:', e)
      toast({ title: 'Export failed', description: e?.message || 'Something went wrong generating the report.', variant: 'destructive' })
    } finally {
      setIsGenerating(false)
    }
  }

  const audienceLabel = audience === 'doctor'
    ? (SPECIALTIES.find(s => s.value === specialty)?.label || 'Doctor')
    : audience === 'attorney' ? 'Attorney / SSDI' : 'Personal'

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[85dvh] overflow-y-auto">
        <KeyboardAvoidingWrapper>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Printer className="h-5 w-5" />
            Print / Export Report
          </DialogTitle>
        </DialogHeader>

        <div className="py-4">
          {/* Progress indicator */}
          <div className="flex items-center justify-center gap-2 mb-6">
            {[1, 2, 3].map(s => (
              <div key={s} className={`flex items-center gap-2 ${s <= step ? 'text-primary' : 'text-muted-foreground'}`}>
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold
                  ${s === step ? 'bg-primary text-primary-foreground' : s < step ? 'bg-primary/30 text-primary' : 'bg-muted text-muted-foreground'}`}>
                  {s}
                </div>
                <span className="text-sm hidden sm:inline">
                  {s === 1 ? 'Who' : s === 2 ? 'What' : 'Generate'}
                </span>
                {s < 3 && <ChevronRight className="h-4 w-4 text-muted-foreground" />}
              </div>
            ))}
          </div>

          {/* Step 1: Audience + Details */}
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <Label className="mb-2 block">Who is this report for?</Label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <Button
                    variant={audience === 'doctor' ? 'default' : 'outline'}
                    aria-pressed={audience === 'doctor'}
                    onClick={() => setAudience('doctor')}
                    className="flex flex-col h-auto py-3 gap-1"
                  >
                    <Stethoscope className="h-5 w-5" />
                    <span className="text-xs">My Doctor</span>
                  </Button>
                  <Button
                    variant={audience === 'attorney' ? 'default' : 'outline'}
                    aria-pressed={audience === 'attorney'}
                    onClick={() => setAudience('attorney')}
                    className="flex flex-col h-auto py-3 gap-1"
                  >
                    <Scale className="h-5 w-5" />
                    <span className="text-xs">My Attorney</span>
                  </Button>
                  <Button
                    variant={audience === 'personal' ? 'default' : 'outline'}
                    aria-pressed={audience === 'personal'}
                    onClick={() => setAudience('personal')}
                    className="flex flex-col h-auto py-3 gap-1"
                  >
                    <User className="h-5 w-5" />
                    <span className="text-xs">Just Me</span>
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  {audience === 'doctor'
                    ? 'Clinical stats, per-system findings & suggested work-ups, in medical language your doctor speaks'
                    : audience === 'attorney'
                    ? 'Functional limitations, missed work, disability impact — SSDI ready'
                    : 'Plain language summary for your own records'}
                </p>
              </div>

              {/* Doctor-specific: provider name + specialty */}
              {audience === 'doctor' && (
                <>
                  <div>
                    <Label htmlFor="print-export-modal-provider-name">Provider Name</Label>
                    <Input id="print-export-modal-provider-name"
                      value={providerName}
                      onChange={e => setProviderName(e.target.value)}
                      placeholder="Dr. Smith, Mayo Clinic Neurology, etc."
                      className="mt-1"
                    />
                    {savedProviders.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {savedProviders.slice(0, 6).map((p: any, i: number) => (
                          <PressChip
                            key={i}
                            variant="outline"
                            className="cursor-pointer hover:bg-primary/10"
                            onClick={() => {
                              setProviderName(p.name || p.providerName || '')
                              if (p.specialty) {
                                const match = SPECIALTIES.find(s =>
                                  p.specialty.toLowerCase().includes(s.value) ||
                                  s.label.toLowerCase().includes(p.specialty.toLowerCase())
                                )
                                if (match) setSpecialty(match.value)
                              }
                            }}
                          >
                            {p.name || p.providerName}
                          </PressChip>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <Label htmlFor="print-export-modal-specialty-determines-smart-defaults">Specialty (determines smart defaults)</Label>
                    <Select value={specialty} onValueChange={setSpecialty}>
                      <SelectTrigger id="print-export-modal-specialty-determines-smart-defaults" className="mt-1">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SPECIALTIES.map(s => (
                          <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}

              {/* Attorney-specific */}
              {audience === 'attorney' && (
                <div>
                  <Label htmlFor="print-export-modal-attorney-firm-name">Attorney / Firm Name</Label>
                  <Input id="print-export-modal-attorney-firm-name"
                    value={providerName}
                    onChange={e => setProviderName(e.target.value)}
                    placeholder="Smith & Associates, SSDI case file, etc."
                    className="mt-1"
                  />
                </div>
              )}

              <Button onClick={() => setStep(2)} className="w-full">
                Next: Choose Content <ChevronRight className="h-4 w-4 ml-2" />
              </Button>
            </div>
          )}

          {/* Step 2: Content Selection */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <Label>Date Range</Label>
                <div className="flex gap-2 mt-1">
                  <Input aria-label="Start date" type="date" value={dateRangeStart} onChange={e => setDateRangeStart(e.target.value)} />
                  <span className="self-center text-muted-foreground shrink-0">to</span>
                  <Input aria-label="End date" type="date" value={dateRangeEnd} onChange={e => setDateRangeEnd(e.target.value)} />
                </div>
                {dateProblem && (
                  <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-destructive">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{dateProblem}</span>
                    {dateRangeStart && dateRangeEnd && (
                      <Button size="sm" variant="outline" onClick={() => { setDateRangeStart(dateRangeEnd); setDateRangeEnd(dateRangeStart) }}>
                        Swap them
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <div>
                <Label className="mb-2 block">Include Trackers</Label>
                {/* Collapsed by default with an n/m count per group — the open wall of
                    ~30 tracker buttons was overwhelming (Ren, 2026-06-11 smoke test).
                    Everything's selected by default, so most users never need to open these. */}
                <div className="space-y-2">
                  {CATEGORY_ORDER.map(cat => {
                    const items = TRACKER_OPTIONS.filter(t => t.category === cat.key)
                    if (items.length === 0) return null
                    const selectedCount = items.filter(t => selectedTrackers.includes(t.id)).length
                    return (
                      <Collapsible key={cat.key} defaultOpen={false} className="border rounded-lg">
                        <CollapsibleTrigger className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-semibold uppercase tracking-wide hover:bg-muted/40 transition-colors [&[data-state=open]_.chev]:rotate-180">
                          <span className="text-muted-foreground">{cat.label}</span>
                          <span className="flex items-center gap-2 normal-case font-normal text-muted-foreground">
                            {selectedCount}/{items.length} selected
                            <ChevronDown className="chev h-4 w-4 shrink-0 transition-transform" />
                          </span>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2 pt-0">
                            {items.map(tracker => (
                              <Button
                                key={tracker.id}
                                variant={selectedTrackers.includes(tracker.id) ? 'default' : 'outline'}
                                aria-pressed={selectedTrackers.includes(tracker.id)}
                                size="sm"
                                className="justify-start h-auto py-1.5 text-xs whitespace-normal text-left leading-tight"
                                onClick={() => toggleTracker(tracker.id)}
                              >
                                {tracker.label}
                              </Button>
                            ))}
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    )
                  })}
                </div>
                <div className="flex gap-2 mt-2">
                  <Button variant="outline" size="sm" onClick={() => setSelectedTrackers(TRACKER_OPTIONS.map(t => t.id))}>
                    Select All
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setSelectedTrackers([])}>
                    Clear All
                  </Button>
                </div>
              </div>

              {/* Tag exclusions */}
              {availableTags.length > 0 && (
                <div className="p-3 border rounded-lg">
                  <Label className="mb-2 block">Exclude entries with these tags</Label>
                  <p className="text-xs text-muted-foreground mb-2">
                    Hide specific entries from your report (e.g., hide that cake from your endo). Anything tagged NOPE is always left out.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {availableTags.map(tag => (
                      <ToggleChip
                        pressed={excludedTags.includes(tag)}
                        key={tag}
                        variant={excludedTags.includes(tag) ? 'destructive' : 'outline'}
                        className="cursor-pointer text-xs"
                        onClick={() => toggleExcludedTag(tag)}
                      >
                        {excludedTags.includes(tag) && <X className="h-3 w-3 mr-1" />}
                        {tag}
                      </ToggleChip>
                    ))}
                  </div>
                </div>
              )}

              {/* ── SENSITIVE DISCLOSURES ────────────────────────────────────
                  Shown whenever any of them is selected. Not a privacy nag —
                  it names the specific consequence, because "are you sure?"
                  teaches people to click yes and a named risk does not. */}
              {selectedTrackers.some(isSensitive) && (
                <div className="space-y-2 p-3 border-2 border-destructive/60 rounded-lg bg-destructive/5">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
                    <div className="space-y-2">
                      <p className="text-sm font-semibold">
                        This report will include mental health information
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Including:{' '}
                        <strong>
                          {TRACKER_OPTIONS.filter(t => selectedTrackers.includes(t.id) && isSensitive(t.id))
                            .map(t => t.label)
                            .join(', ')}
                        </strong>
                        .
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Think about who is receiving this. <strong>Any</strong> physician — not
                        just a psychiatrist — can begin an involuntary psychiatric hold based on
                        what they read (the Baker Act in Florida; equivalents in every state).
                        Psychiatric notes also travel: once physical symptoms get reattributed to
                        anxiety in a chart, that does not come back out.
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Share it with the clinician it is <em>for</em>. There is no downside to
                        sending your neurologist a report without it.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="text-xs underline text-muted-foreground hover:text-foreground"
                    onClick={() => setSelectedTrackers(prev => prev.filter(id => !isSensitive(id)))}
                  >
                    Remove mental health sections from this report
                  </button>
                </div>
              )}

              <div className="space-y-3 p-3 border rounded-lg">
                <div className="flex items-center justify-between">
                  <Label htmlFor="report-includePatterns">Include Patterns & Correlations</Label>
                  <Switch id="report-includePatterns" checked={includePatterns} onCheckedChange={setIncludePatterns} />
                </div>
                <div className="flex items-center justify-between">
                  <div>
                    <Label htmlFor="report-includeJournal">Include Journal Entries</Label>
                    <p className="text-xs text-muted-foreground">Contains personal thoughts — review carefully</p>
                  </div>
                  <Switch id="report-includeJournal" checked={includeJournal} onCheckedChange={setIncludeJournal} />
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="report-includeLabs">Include Lab Results</Label>
                  <Switch id="report-includeLabs" checked={includeLabs} onCheckedChange={setIncludeLabs} />
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="report-includeTimeline">Include Timeline Events</Label>
                  <Switch id="report-includeTimeline" checked={includeTimeline} onCheckedChange={setIncludeTimeline} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label htmlFor="report-includeSecondReads">Include what you and your AI think it means</Label>
                    <p id="report-second-reads-note" className="text-xs text-muted-foreground">
                      For the labs and timeline events in this report. Your own words first, then your AI&apos;s, labelled with which AI said it. What the report itself says isn&apos;t changed.
                    </p>
                  </div>
                  <Switch id="report-includeSecondReads" aria-describedby="report-second-reads-note" checked={includeSecondReads} onCheckedChange={setIncludeSecondReads} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label htmlFor="report-includeGenetics">Include My Known Variants</Label>
                    <p id="report-genetics-note" className="text-xs text-muted-foreground">
                      Your own genetics only, never your family&apos;s. In the US, life, disability and long-term care insurers can still use genetic results, so this starts off every time.
                    </p>
                  </div>
                  <Switch id="report-includeGenetics" aria-describedby="report-genetics-note" checked={includeGenetics} onCheckedChange={setIncludeGenetics} />
                </div>
                {evidenceList.length > 0 && (
                  <fieldset>
                    <legend className="text-sm font-medium">Photos and evidence from Gaslight Garage</legend>
                    <p className="text-xs text-muted-foreground mb-2">
                      Pick the ones to print, from any date. Nothing is picked for you, in case one is about the person reading this.
                    </p>
                    <div className="max-h-48 overflow-y-auto space-y-1">
                      {evidenceList.map(e => (
                        <label key={e.id} className="flex items-center gap-2 text-sm cursor-pointer min-h-[2rem]">
                          <input
                            type="checkbox"
                            className="h-4 w-4 shrink-0"
                            checked={evidencePicked.includes(e.id)}
                            onChange={() => setEvidencePicked(prev => prev.includes(e.id) ? prev.filter(x => x !== e.id) : [...prev, e.id])}
                          />
                          <span>
                            {e.title} <span className="text-muted-foreground">({e.date}{e.imageKeys.length ? `, ${e.imageKeys.length} attached` : ''})</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                {(audience === 'attorney' || audience === 'personal') && (
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="report-includeWorkDisability">Include Work & Disability</Label>
                      <p className="text-xs text-muted-foreground">Missed work days, employment history, applications</p>
                      {workRecords === 0 && (
                        <p className="text-sm mt-1">
                          Nothing is logged there yet, so this part would be blank.{' '}
                          <Link href="/work-disability" className="underline font-medium" onClick={onClose}>Add it in Manage → Work &amp; Disability</Link>
                        </p>
                      )}
                    </div>
                    <Switch id="report-includeWorkDisability" checked={includeWorkDisability} onCheckedChange={setIncludeWorkDisability} />
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setStep(1)} className="flex-1">
                  <ChevronLeft className="h-4 w-4 mr-2" /> Back
                </Button>
                <Button onClick={() => setStep(3)} className="flex-1" disabled={selectedTrackers.length === 0 || !!dateProblem}>
                  Next: Generate <ChevronRight className="h-4 w-4 ml-2" />
                </Button>
              </div>
            </div>
          )}

          {/* Step 3: Generate */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="p-4 bg-muted/50 rounded-lg space-y-2">
                <h3 className="font-semibold">Report Summary</h3>
                <div className="text-sm space-y-1">
                  <p><strong>For:</strong> {providerName || 'Not specified'} ({audienceLabel})</p>
                  <p><strong>Style:</strong> {reportStyle === 'doctor' ? 'Medical Language' : 'Human Readable'}</p>
                  <p><strong>Date Range:</strong> {dateRangeStart} to {dateRangeEnd}</p>
                  <p><strong>Trackers:</strong> {selectedTrackers.length} selected</p>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {selectedTrackers.map(t => (
                      <Badge key={t} variant="outline" className="text-xs">
                        {TRACKER_OPTIONS.find(o => o.id === t)?.label || t}
                      </Badge>
                    ))}
                  </div>
                  {/* A div, not a paragraph: Badge renders a block element,
                      and a block inside a paragraph is invalid HTML — the browser
                      closes the paragraph early, so the server and client DOM
                      disagree and React reports a hydration mismatch. */}
                  {excludedTags.length > 0 && (
                    <div className="mt-1">
                      <strong>Excluding tags:</strong>{' '}
                      {excludedTags.map(t => (
                        <Badge key={t} variant="destructive" className="text-xs mr-1">{t}</Badge>
                      ))}
                    </div>
                  )}
                  <p className="mt-2">
                    <strong>Includes:</strong>{' '}
                    {[
                      includePatterns && 'Patterns',
                      includeJournal && 'Journal',
                      includeLabs && 'Labs',
                      includeTimeline && 'Timeline',
                      includeSecondReads && 'What you and your AI think',
                      includeGenetics && 'My Known Variants',
                      evidencePicked.length > 0 && `Gaslight Garage (${evidencePicked.length})`,
                      includeWorkDisability && 'Work & Disability',
                    ].filter(Boolean).join(', ') || 'Tracker data only'}
                  </p>
                </div>
              </div>

              {/* Privacy / encryption — exported PDFs are PHI written to disk */}
              <div className="rounded-lg border border-destructive bg-destructive/10 p-3 space-y-3">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
                  <p className="text-xs text-foreground">
                    {passwordProtect
                      ? <>This report will need its password to open. You choose where to save it.</>
                      : <>This report is <strong>unencrypted medical data</strong>, saved wherever you choose. Anyone with the file can read it. Password-protect it below before sharing or storing.</>}
                  </p>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4" />
                    <Label htmlFor="report-passwordProtect">Password-protect this PDF</Label>
                  </div>
                  <Switch id="report-passwordProtect" checked={passwordProtect} onCheckedChange={setPasswordProtect} />
                </div>
                {passwordProtect && (
                  <div className="space-y-1">
                    <Input aria-label="Password to open the PDF"
                      type="password"
                      placeholder="Set a password to open the PDF"
                      value={pdfPassword}
                      onChange={(e) => setPdfPassword(e.target.value)}
                      autoComplete="new-password"
                    />
                    <p className="text-xs text-muted-foreground">
                      You'll need this password to open the file. There's no recovery — keep it somewhere safe.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setStep(2)} className="flex-1">
                  <ChevronLeft className="h-4 w-4 mr-2" /> Back
                </Button>
                <Button
                  onClick={handleGenerate}
                  className="flex-1"
                  disabled={isGenerating || (passwordProtect && !pdfPassword.trim())}
                >
                  {isGenerating ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Generating...</>
                  ) : (
                    <><Download className="h-4 w-4 mr-2" /> Generate PDF</>
                  )}
                </Button>
              </div>
            </div>
          )}
        </div>
        </KeyboardAvoidingWrapper>
      </DialogContent>
    </Dialog>
  )
}
