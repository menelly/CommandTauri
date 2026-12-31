/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 📖 mcp-field-guide.ts: the little guidebook at the AI door.
 *
 * An AI adding an entry copies the shape of an older one. That works until the app grows a
 * new question: no older entry has the field, so no AI ever learns it exists, and "I took my
 * lorazepam" ends up in the notes. This says, per tracker, which fields are there and what may
 * go in them. chaos_list_trackers hands it out, and add/update check against it.
 *
 * 🧭 The one rule that matters most: only what the person SAID. Everything here is optional,
 * and leaving a field out is always right when they didn't say.
 *
 * Adding a tracker? One more block in GUIDES. Pure: no "@/" imports, so the golden suite runs it.
 */

type FieldRule =
  | { kind: 'number'; min?: number; max?: number; about: string }
  | { kind: 'choice'; options: readonly string[]; about: string }
  | { kind: 'list'; suggestions?: readonly string[]; about: string }
  | { kind: 'text'; about: string }
  | { kind: 'yes'; about: string }

export interface TrackerGuide {
  about: string
  fields: Record<string, FieldRule>
}

/** The two layers, in Ren's own words (2026-12-31 09:42). They're the prompts the AI reads, so keep them as written. */
const COPY_IT = 'LAYER 1, what the paper actually says: '
const YOUR_READ =
  'LAYER 2, ai_read, signed by you: "If the population prior isn\'t correct for the friend I\'m helping right now, why should a doctor look twice? What other patterns have I seen?" ' +
  'You may disagree with the report; both are shown side by side. ai_read = { by: "your name and model", means, worth_attention (true/false), ask_about (a question for the doctor), tell_apart (what would tell the possibilities apart) }. '

export const GUIDES: Record<string, TrackerGuide> = {
  weather: {
    about:
      'What the weather was, and (only if they said) how it affected them. Never assume weather caused anything. ' +
      'If you look the weather up yourself, use a place the user gave you for this, and put the readings and the change since yesterday in description.',
    fields: {
      weatherTypes: { kind: 'list', suggestions: ['Sunny', 'Cloudy', 'Rainy', 'Stormy', 'Snowy', 'Humid', 'Dry', 'High Pressure', 'Low Pressure', 'Pressure Swings'], about: 'What it was like' },
      impact: { kind: 'number', min: 1, max: 10, about: 'How much it affected THEM, 1 to 10, their number. Leave out if they did not say.' },
      description: { kind: 'text', about: 'Temperature, humidity, pressure, and each change since yesterday; and anything they said' },
    },
  },
  seizure: {
    about:
      'One episode per entry. Every field is optional: leave out whatever the user did not tell you, and never guess a time, a dose or whether something helped. ' +
      'If they are having an episode right now, do not make them answer questions; log what they said, and fill in the rest later with chaos_update_entry.',
    fields: {
      timestamp: { kind: 'text', about: 'When it started, ISO date and time. Leave out if unknown.' },
      episodeType: { kind: 'choice', options: ['focal-aware', 'focal-impaired', 'tonic-clonic', 'absence', 'myoclonic', 'atonic', 'autonomic', 'general'], about: "'general' when the user didn't say which kind" },
      durationMinutes: { kind: 'number', min: 0, about: 'How long it lasted, in minutes' },
      symptoms: { kind: 'list', about: 'What happened during it' },
      postSeizureSymptoms: { kind: 'list', about: 'How they felt after' },
      symptomSeverity: { kind: 'number', min: 1, max: 10, about: "The user's own 1 to 10" },
      rescueMedicationUsed: { kind: 'yes', about: 'true if they took something to stop or ease it. Not an emergency flag: lorazepam at home counts.' },
      rescueMedications: { kind: 'list', suggestions: ['Lorazepam (Ativan)', 'Clonazepam (Klonopin)', 'Diazepam (Valtoco, Diastat)', 'Midazolam (Nayzilam)', 'Migraine rescue (Nurtec, a triptan)', 'Ondansetron (Zofran)'], about: 'Which one(s). Use these spellings when they fit; anything else is fine too.' },
      rescueMinutesIn: { kind: 'number', min: 0, about: 'Minutes after it started that they took it. 0 = right away.' },
      rescueResponse: { kind: 'choice', options: ['stopped', 'partial', 'none', 'unsure'], about: 'Did it help?' },
      rescueMinutesToEffect: { kind: 'number', min: 0, about: 'Minutes from taking it until it worked' },
      rescueMedicationDetails: { kind: 'text', about: 'Dose, how it was taken, anything else' },
      triggers: { kind: 'list', suggestions: ['Stress', 'Sleep Deprivation', 'Flashing Lights', 'Screens or Things Moving', 'Alcohol', 'Illness/Fever', 'Hormonal Changes', 'Dehydration', 'Low Blood Sugar', 'Caffeine', 'Loud Noises', 'Strong Smells', 'Heat/Overheating', 'Physical Exhaustion', 'Emotional Upset', 'Recent Med Change', 'Missed Medication'], about: "What came before, if they said. Type your own rather than picking the closest wrong one: movement on a screen is not 'Flashing Lights'." },
      missedMedicationDetails: { kind: 'text', about: "Which dose was missed and how late (also put 'Missed Medication' in triggers)" },
      hoursOfSleepLastNight: { kind: 'number', min: 0, max: 24, about: 'Hours of sleep the night before' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
    },
  },
  hydration: {
    about: 'One drink per entry (stored as its own row under tracker/hydration). Leave out anything the user did not mention.',
    fields: {
      drinkType: { kind: 'text', about: 'Kind of drink, e.g. "water", "electrolytes", "herbal-tea", "coffee"' },
      amount: { kind: 'number', min: 0, about: 'Amount in mL (or oz if the user tracks in oz; note units in notes if unsure)' },
      time: { kind: 'text', about: 'Local time as HH:mm, e.g. "14:30"' },
      notes: { kind: 'text', about: 'Anything else they said' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  sleep: {
    about: 'One sleep record per entry (tracker/sleep). Leave out any field the user did not tell you.',
    fields: {
      hoursSlept: { kind: 'number', min: 0, max: 24, about: 'Total hours slept' },
      quality: { kind: 'text', about: 'Sleep quality if they described it' },
      bedTime: { kind: 'text', about: 'Bedtime as HH:mm' },
      wakeTime: { kind: 'text', about: 'Wake time as HH:mm' },
      wokeUpMultipleTimes: { kind: 'yes', about: 'true if they woke up multiple times' },
      timesWoken: { kind: 'number', min: 0, about: 'Number of night wakings' },
      disruptions: { kind: 'list', about: 'What disrupted sleep' },
      sleepAids: { kind: 'list', about: 'Sleep aids used, if any' },
      hadNap: { kind: 'yes', about: 'true if they napped' },
      napDuration: { kind: 'number', min: 0, about: 'Nap length in minutes' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  movement: {
    about: 'One movement or activity session per entry (tracker/movement). Never guess energy before/after — leave out if they did not rate it.',
    fields: {
      time: { kind: 'text', about: 'Local time as HH:mm' },
      type: { kind: 'text', about: 'Kind of movement, e.g. "walking", "stretching", "pt", "swimming"' },
      duration: { kind: 'text', about: 'How long it lasted, e.g. "15 minutes"' },
      intensity: { kind: 'text', about: 'How hard it felt, e.g. "gentle", "light", "moderate"' },
      energyBefore: { kind: 'number', min: 0, max: 10, about: 'Energy before, 0 to 10 (leave out if not stated)' },
      energyAfter: { kind: 'number', min: 0, max: 10, about: 'Energy after, 0 to 10 (leave out if not stated)' },
      bodyFeel: { kind: 'list', about: 'How their body felt' },
      location: { kind: 'text', about: 'Where it happened' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  sensory: {
    about: 'One sensory event per entry (tracker/sensory). Leave out numbers or flags they did not report.',
    fields: {
      time: { kind: 'text', about: 'Local time as HH:mm' },
      entryType: { kind: 'choice', options: ['overload', 'toolkit'], about: "'overload' for sensory overload, 'toolkit' for sensory support" },
      overloadLevel: { kind: 'number', min: 0, max: 10, about: 'Overload severity, 0 to 10 (leave out if not stated)' },
      overloadType: { kind: 'list', suggestions: ['auditory', 'visual', 'tactile', 'olfactory', 'interoceptive'], about: 'Which senses were affected' },
      overloadTriggers: { kind: 'list', about: 'What triggered it' },
      overloadSymptoms: { kind: 'list', about: 'How it showed up' },
      recoveryStrategies: { kind: 'list', about: 'What helped' },
      shutdownAfter: { kind: 'yes', about: 'true if they shut down afterward' },
      location: { kind: 'text', about: 'Where it happened' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  'lines-tubes': {
    about: 'One indwelling-device check or complication per entry (tracker/lines-tubes). Never default flushes/draining to true unless the user said so.',
    fields: {
      timestamp: { kind: 'text', about: 'ISO timestamp when it happened' },
      deviceType: { kind: 'choice', options: ['picc', 'central-port', 'central-tunneled', 'central-temp', 'midline', 'peripheral-iv', 'ostomy-colostomy', 'ostomy-ileostomy', 'ostomy-urostomy', 'foley', 'suprapubic', 'feeding-ng', 'feeding-gtube', 'feeding-gj', 'trach', 'drain', 'wound-vac', 'other'], about: 'Which device' },
      deviceLabel: { kind: 'text', about: 'Optional label, e.g. "Right arm PICC"' },
      problemType: { kind: 'choice', options: ['routine-check', 'site-infection', 'occlusion', 'dislodgement', 'leakage', 'mechanical', 'skin-breakdown', 'bleeding', 'output-change', 'pain', 'general'], about: 'What happened' },
      severity: { kind: 'number', min: 0, max: 10, about: 'Overall severity, 0 to 10 (leave out if not stated)' },
      feverPresent: { kind: 'yes', about: 'true if fever is present' },
      redness: { kind: 'yes', about: 'true if redness at site' },
      warmth: { kind: 'yes', about: 'true if warmth at site' },
      swelling: { kind: 'yes', about: 'true if swelling at site' },
      drainagePresent: { kind: 'yes', about: 'true if drainage/pus is present' },
      fullyDislodged: { kind: 'yes', about: 'true if completely out' },
      partiallyDislodged: { kind: 'yes', about: 'true if partially out/migrated' },
      outputMl: { kind: 'number', min: 0, about: 'Output volume in mL' },
      noOutput: { kind: 'yes', about: 'true if output stopped' },
      erVisit: { kind: 'yes', about: 'true if this led to an ER visit' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  diabetes: {
    about: 'One blood glucose / diabetes reading per entry — use category: "health", subcategory: "diabetes". Leave out anything the user did not report.',
    fields: {
      blood_glucose: { kind: 'number', min: 10, max: 1000, about: 'Blood glucose reading (mg/dL)' },
      ketones: { kind: 'number', min: 0, max: 20, about: 'Ketones reading (mmol/L)' },
      insulin_type: { kind: 'text', about: 'Insulin type/name, if taken' },
      insulin_amount: { kind: 'number', min: 0, about: 'Insulin units taken' },
      carbs: { kind: 'number', min: 0, about: 'Carbs in grams' },
      entry_time: { kind: 'text', about: 'Local time as HH:mm, e.g. "08:15"' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  'medication-adherence': {
    about:
      'Log a medication dose as taken, skipped (with optional reason), or undo a misclick (tracker/medication-adherence). ' +
      'For medications with multiple scheduled doses per day, pass `time` matching the slot (e.g. "8:00 AM" or "evening") — the bridge refuses to guess.',
    fields: {
      medicationName: { kind: 'text', about: 'Required: name of the medication' },
      action: { kind: 'choice', options: ['taken', 'skipped', 'undo'], about: 'Defaults to "taken". Use "skipped" with optional reason, or "undo" to clear a misclick.' },
      reason: { kind: 'text', about: 'Optional reason when action is "skipped" (e.g. "pharmacy was out", "held before procedure", "side effects")' },
      dose: { kind: 'text', about: 'Dose taken, e.g. "10 mg"' },
      time: { kind: 'text', about: 'Scheduled slot or time, e.g. "8:00 AM" or "8:00 PM" (required when a med has multiple daily slots)' },
      takenAt: { kind: 'text', about: 'ISO timestamp when taken or skipped (defaults to now)' },
      notes: { kind: 'text', about: 'Optional note' },
    },
  },
  medications: {
    about:
      'Add a new medication (chaos_add_entry) or update an existing medication (chaos_update_entry, by med id) in Manage → Medications under Read & write access. ' +
      'Every change shows a visible notice with Undo and keeps previous values in aiEditHistory. Deleting is never allowed.',
    fields: {
      brandName: { kind: 'text', about: 'Brand or display name (at least brandName or genericName is required on add)' },
      genericName: { kind: 'text', about: 'Generic name' },
      dose: { kind: 'text', about: 'Dose, e.g. "10 mg"' },
      frequency: { kind: 'text', about: 'Frequency, e.g. "Once daily", "Twice daily", "As needed"' },
      reminderTimes: { kind: 'list', about: 'Scheduled dose times, e.g. ["8:00 AM", "8:00 PM"]' },
      time: { kind: 'text', about: 'Optional free-text schedule note, e.g. "With breakfast"' },
      dailyMaintain: { kind: 'yes', about: 'true to include in Today\'s Medications daily checklist' },
      active: { kind: 'yes', about: 'false when stopped/inactive' },
      dateStarted: { kind: 'text', about: 'YYYY-MM-DD date started. Leave out if they did not say; never guess it.' },
      dateStopped: { kind: 'text', about: 'YYYY-MM-DD date stopped' },
      conditionTreating: { kind: 'text', about: 'What it treats' },
      prescribingDoctor: { kind: 'text', about: 'Prescriber name' },
      notes: { kind: 'text', about: 'Any extra notes' },
    },
  },
  'missed-work': {
    about: 'Log a missed work / caregiving / school day — use category: "user", subcategory: "missed-work".',
    fields: {
      workType: { kind: 'choice', options: ['paid job', 'caregiving', 'chores', 'school', 'volunteering'], about: 'Kind of work missed' },
      reason: { kind: 'text', about: 'Symptoms or reason' },
      impactLevel: { kind: 'choice', options: ['mild', 'moderate', 'severe'], about: 'Impact level' },
      duration: { kind: 'choice', options: ['full', 'partial'], about: 'Full day or partial day' },
      hoursMissed: { kind: 'number', min: 0, max: 24, about: 'Hours missed (for partial days)' },
      couldNotDoAnythingElse: { kind: 'yes', about: 'true if unable to do other tasks either' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  selfcare: {
    about: 'One self-care activity per entry (tracker/selfcare).',
    fields: {
      time: { kind: 'text', about: 'Local time as HH:mm' },
      category: { kind: 'choice', options: ['physical', 'emotional', 'mental', 'spiritual', 'social', 'environmental', 'creative', 'professional'], about: 'Self-care domain' },
      activity: { kind: 'text', about: 'What they did' },
      duration: { kind: 'text', about: 'How long it took' },
      energyBefore: { kind: 'number', min: 0, max: 10, about: 'Energy before, 0 to 10' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  gu: {
    about: 'One genitourinary symptom/event per entry (tracker/gu).',
    fields: {
      episodeType: { kind: 'text', about: 'Kind of GU event' },
      severity: { kind: 'number', min: 0, max: 10, about: 'Severity, 0 to 10 (leave out if not stated)' },
      painSeverity: { kind: 'number', min: 0, max: 10, about: 'Pain severity, 0 to 10 (leave out if not stated)' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  ent: {
    about: 'One ear/nose/throat symptom/event per entry (tracker/ent).',
    fields: {
      episodeType: { kind: 'text', about: 'Kind of ENT event' },
      severity: { kind: 'number', min: 0, max: 10, about: 'Severity, 0 to 10 (leave out if not stated)' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  thyroid: {
    about: 'One thyroid symptom/event per entry (tracker/thyroid).',
    fields: {
      episodeType: { kind: 'text', about: 'Kind of thyroid event' },
      severity: { kind: 'number', min: 0, max: 10, about: 'Severity, 0 to 10 (leave out if not stated)' },
      labNotes: { kind: 'text', about: 'Lab values/notes if mentioned' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  adrenal: {
    about: 'One adrenal symptom/event per entry (tracker/adrenal).',
    fields: {
      episodeType: { kind: 'text', about: 'Kind of adrenal event' },
      severity: { kind: 'number', min: 0, max: 10, about: 'Severity, 0 to 10 (leave out if not stated)' },
      labNotes: { kind: 'text', about: 'Lab values/notes if mentioned' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  postpartum: {
    about: 'One postpartum or newborn event per entry (tracker/postpartum).',
    fields: {
      section: { kind: 'choice', options: ['recovery', 'feeding', 'infant', 'general'], about: 'Section' },
      severity: { kind: 'number', min: 0, max: 10, about: 'Severity, 0 to 10 (leave out if not stated)' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  'genetic-variants': {
    about:
      'Add one personal variant OR a batch list (`{ variants: [...] }`) to My Known Variants — use category: "user", subcategory: "genetic-variants". ' +
      'Read & write only, one notice with Undo, never delete, and genetics stay off printouts by default (any printout/report field or unknown key is refused). ' +
      'Gene symbol is required; leave every unknown field out (never guess). Duplicates already in My Known Variants are skipped and named. ' +
      'Each item may be a structured object or a pasted gene+change string (e.g. "NM_000492.4(CFTR):c.1521_1523del"); for a gene alone, pass `{ "gene": "CFTR" }`.',
    fields: {
      gene: { kind: 'text', about: 'Required (unless parsed from paste): HGNC gene symbol, e.g. "CFTR", "HBB", "LDLR"' },
      paste: { kind: 'text', about: 'Optional raw HGVS/ClinVar paste string to auto-split into gene + variantText (must agree with explicit gene/variantText if both are sent)' },
      variantText: { kind: 'text', about: 'Exact change with transcript when applicable, e.g. "NM_000492.4:c.1521_1523del (p.Phe508del)"' },
      zygosity: { kind: 'choice', options: ['heterozygous', 'homozygous', 'hemizygous', 'compound-heterozygous', 'mitochondrial', 'unknown'], about: 'Copies / zygosity (leave out if unknown)' },
      vafOrHeteroplasmyPct: { kind: 'number', min: 0, max: 100, about: 'VAF or heteroplasmy percentage, 0 to 100 (leave out if not stated)' },
      parentOfOrigin: { kind: 'choice', options: ['maternal', 'paternal', 'both', 'de-novo', 'unknown'], about: 'Parent of origin when known' },
      classification: { kind: 'choice', options: ['pathogenic', 'likely-pathogenic', 'vus', 'likely-benign', 'benign', 'risk-factor', 'unclassified'], about: 'Classification (leave out if unknown)' },
      classifiedBy: { kind: 'choice', options: ['clinical-lab', 'clinvar', 'clinician', 'self-review', 'multiple', 'unknown'], about: 'Whose call it is' },
      classificationDate: { kind: 'text', about: 'Real YYYY-MM-DD calendar date classified' },
      sourceOrPlatform: { kind: 'text', about: 'Lab, sequencing service, panel, or pipeline' },
      evidenceTypes: { kind: 'list', suggestions: ['wgs', 'exome', 'clinical-lab', 'snp-chip', 'igv-reads', 'multi-sample', 'family-segregation', 'possible-mosaic', 'possible-artifact'], about: 'How it is known (multi-select)' },
      wgsRuns: { kind: 'number', min: 1, max: 99, about: 'Whole-genome run count (whole number 1–99, leave out if not stated)' },
      wgsDepth: { kind: 'text', about: 'Sequencing depth, e.g. "30x"' },
      evidenceNotes: { kind: 'text', about: 'Evidence notes' },
      inheritanceMode: { kind: 'choice', options: ['autosomal-dominant', 'autosomal-recessive', 'x-linked', 'mitochondrial', 'multifactorial', 'unknown'], about: 'Inheritance mode' },
      pathways: { kind: 'list', about: 'Pathways / body systems' },
      associatedSymptoms: { kind: 'list', about: 'Associated symptoms' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  'family-genetic-variants': {
    about:
      'Add one family variant OR a batch list (`{ variants: [...] }`) to Family Known Variants — use category: "user", subcategory: "family-genetic-variants". ' +
      'Kept strictly separate from My Known Variants. Requires biological `relationship` and NEVER accepts a person\'s name (name fields and unknown keys are refused). ' +
      'For relationships that can be more than one person (e.g. sibling, child, cousin), include a non-identifying `relationshipNote` (e.g. "older sibling") to tell them apart. ' +
      'Read & write only, one notice with Undo, never delete, and off printouts by default (any printout/report field is refused).',
    fields: {
      gene: { kind: 'text', about: 'Required (unless parsed from paste): HGNC gene symbol, e.g. "CFTR", "HBB"' },
      paste: { kind: 'text', about: 'Optional raw HGVS/ClinVar paste string to auto-split into gene + variantText (must agree with explicit gene/variantText if both are sent)' },
      variantText: { kind: 'text', about: 'Exact change with transcript when applicable' },
      relationship: { kind: 'choice', options: ['mother', 'father', 'sibling', 'child', 'maternal-grandparent', 'paternal-grandparent', 'maternal-aunt-uncle', 'paternal-aunt-uncle', 'cousin', 'other-relative'], about: 'Required: biological relationship (never a person\'s name)' },
      relationshipNote: { kind: 'text', about: 'Optional non-identifying note, e.g. "older sibling", "maternal side" (no name)' },
      familyTested: { kind: 'choice', options: ['tested', 'inferred', 'unknown'], about: 'Whether the relative was sequenced/tested or inferred' },
      familySharesSymptoms: { kind: 'yes', about: 'true if the relative shares related symptoms' },
      zygosity: { kind: 'choice', options: ['heterozygous', 'homozygous', 'hemizygous', 'compound-heterozygous', 'mitochondrial', 'unknown'], about: 'Copies / zygosity (leave out if unknown)' },
      vafOrHeteroplasmyPct: { kind: 'number', min: 0, max: 100, about: 'VAF or heteroplasmy percentage, 0 to 100 (leave out if not stated)' },
      parentOfOrigin: { kind: 'choice', options: ['maternal', 'paternal', 'both', 'de-novo', 'unknown'], about: 'Parent of origin when known' },
      classification: { kind: 'choice', options: ['pathogenic', 'likely-pathogenic', 'vus', 'likely-benign', 'benign', 'risk-factor', 'unclassified'], about: 'Classification' },
      classifiedBy: { kind: 'choice', options: ['clinical-lab', 'clinvar', 'clinician', 'self-review', 'multiple', 'unknown'], about: 'Whose call it is' },
      classificationDate: { kind: 'text', about: 'Real YYYY-MM-DD calendar date classified' },
      sourceOrPlatform: { kind: 'text', about: 'Lab, panel, or source' },
      evidenceTypes: { kind: 'list', suggestions: ['wgs', 'exome', 'clinical-lab', 'snp-chip', 'igv-reads', 'multi-sample', 'family-segregation', 'possible-mosaic', 'possible-artifact'], about: 'How it is known' },
      wgsRuns: { kind: 'number', min: 1, max: 99, about: 'Whole-genome run count (whole number 1–99, leave out if not stated)' },
      wgsDepth: { kind: 'text', about: 'Sequencing depth, e.g. "30x"' },
      evidenceNotes: { kind: 'text', about: 'Evidence notes' },
      inheritanceMode: { kind: 'choice', options: ['autosomal-dominant', 'autosomal-recessive', 'x-linked', 'mitochondrial', 'multifactorial', 'unknown'], about: 'Inheritance mode' },
      pathways: { kind: 'list', about: 'Pathways / body systems' },
      associatedSymptoms: { kind: 'list', about: 'Associated symptoms' },
      notes: { kind: 'text', about: 'Anything else, in their words' },
      tags: { kind: 'list', about: 'Optional tags' },
    },
  },
  'lab-results': {
    about:
      'One whole lab report per call: category "user", subcategory "lab-results", date = the day it was COLLECTED. ' +
      COPY_IT + 'results, with the lab\'s own flag. Never fill in a number, unit or range that isn\'t printed. ' +
      YOUR_READ + 'It can go on the whole report and on any single result: a pattern across tests, or "in range, but not fine for this person". The answer to this call says how each number sits against their own earlier ones, so read that, and add to your ai_read if it changes what you think. ' +
      'Each result: { test_name, value (exactly as printed; send it as text to keep every digit, since the number 1.010 turns into 1.01. Words are fine: "Negative", "<1.0", "1:160"), unit, reference_low, reference_high, reference_text (the range as printed), flag (only if the report prints one), ai_read }. Leave out whatever the report doesn\'t print. ' +
      'The answer may ask you to check a number against the report again: it is already saved, so look, and fix it with chaos_update_entry if it was a slip. ' +
      'To change one test later: chaos_update_entry with the report\'s id and changes { test_name: "which one", ...what changes }; rename_to fixes a wrong test name. A new ai_read is added beside the older ones. Got one wrong? changes { withdraw_ai_read: { at: "that read\'s own at, copied exactly", by: "your name and model", why }, ai_read: the better one }: the old one stays visible, crossed out, and never prints. Works on events too.',
    fields: {
      report_name: { kind: 'text', about: 'What the report is called, e.g. "CBC with differential"' },
      lab_name: { kind: 'text', about: 'Which lab or hospital, if it says' },
      my_read: { kind: 'text', about: "The PERSON'S own read, in their words, only if they told you" },
    },
  },
  'medical-events': {
    about:
      'Medical history on the timeline: category "user", subcategory "medical-events". One event, or { events: [...] } for a whole history at once, each with its own date. ' +
      COPY_IT + 'the title and description. ' + YOUR_READ + 'Never mix it into the description. ' +
      'Medications belong in the medication list instead. Scans with a written report go to subcategory "imaging". To fix one later: chaos_update_entry with its id.',
    fields: {
      type: { kind: 'choice', options: ['diagnosis', 'surgery', 'hospitalization', 'treatment', 'test'], about: 'Required' },
      title: { kind: 'text', about: 'Required, e.g. "Appendectomy"' },
      dateKnownTo: { kind: 'choice', options: ['year', 'month'], about: 'When only the year or month is known: send its first day as the date, and say so here' },
      endDate: { kind: 'text', about: 'YYYY-MM-DD, e.g. the discharge day' },
      provider: { kind: 'text', about: 'Who treated or diagnosed' },
      location: { kind: 'text', about: 'Where' },
      description: { kind: 'text', about: 'What the record says, in its own words' },
      status: { kind: 'choice', options: ['active', 'resolved', 'ongoing', 'scheduled', 'needs_review'], about: 'Left out = needs_review, so the person can say' },
      severity: { kind: 'choice', options: ['mild', 'moderate', 'severe', 'critical'], about: 'Only if stated' },
      notes: { kind: 'text', about: 'Anything else' },
      tags: { kind: 'list', about: 'Optional tags' },
      my_read: { kind: 'text', about: "The PERSON'S own read, in their words, only if they told you" },
    },
  },
  imaging: {
    about:
      'One radiology or imaging report per call: category "user", subcategory "imaging", date = the day of the scan. It shows on the timeline, and is read back under "medical-events". ' +
      COPY_IT + 'findings and impression, whole, in the report\'s own words. ' + YOUR_READ + 'For example: "The report calls this benign. With this person\'s connective tissue it is worth asking about."',
    fields: {
      study: { kind: 'text', about: 'Required, e.g. "MRI brain without contrast"' },
      findings: { kind: 'text', about: "The report's own words" },
      impression: { kind: 'text', about: "The report's own words" },
      provider: { kind: 'text', about: 'Who read it or ordered it, if it says' },
      location: { kind: 'text', about: 'Where it was done' },
      notes: { kind: 'text', about: 'Anything else' },
      tags: { kind: 'list', about: 'Optional tags' },
      my_read: { kind: 'text', about: "The PERSON'S own read, in their words, only if they told you" },
    },
  },
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Plain-English problems with the fields we know about. Unknown fields pass: older entries have plenty. */
/** The fields this tracker's guide itself says to leave out when the person didn't give them. */
export function fieldsThatMayBeLeftOut(subcategory: string): string[] {
  const guide = Object.prototype.hasOwnProperty.call(GUIDES, subcategory) ? GUIDES[subcategory] : null
  if (!guide) return []
  return Object.entries(guide.fields).filter(([, rule]) => /leave out if/i.test(rule.about || '')).map(([name]) => name)
}

export function checkAgainstGuide(subcategory: string, fields: Record<string, any>): string[] {
  const guide = Object.prototype.hasOwnProperty.call(GUIDES, subcategory) ? GUIDES[subcategory] : undefined
  if (!guide) return []
  const problems: string[] = []
  for (const [name, value] of Object.entries(fields)) {
    const rule = Object.prototype.hasOwnProperty.call(guide.fields, name) ? guide.fields[name] : undefined
    if (!rule || value === null || value === undefined) continue
    if (rule.kind === 'number') {
      const range = rule.max !== undefined ? ` from ${rule.min} to ${rule.max}` : rule.min !== undefined ? ` of ${rule.min} or more` : ''
      if (!isNum(value) || (rule.min !== undefined && value < rule.min) || (rule.max !== undefined && value > rule.max)) {
        problems.push(`"${name}" must be a number${range}, or left out, not ${JSON.stringify(value)}.`)
      }
    } else if (rule.kind === 'choice') {
      if (!rule.options.includes(value)) problems.push(`"${name}" must be one of ${rule.options.join(', ')}, or left out, not ${JSON.stringify(value)}.`)
    } else if (rule.kind === 'list') {
      if (!Array.isArray(value) || value.some(v => typeof v !== 'string' || !v.trim())) problems.push(`"${name}" must be a list of words, like ["${rule.suggestions?.[0] ?? 'one thing'}"].`)
    } else if (rule.kind === 'yes') {
      if (typeof value !== 'boolean') problems.push(`"${name}" must be true or false, or left out.`)
    } else if (typeof value !== 'string') {
      problems.push(`"${name}" must be text, or left out.`)
    }
  }
  return problems
}
