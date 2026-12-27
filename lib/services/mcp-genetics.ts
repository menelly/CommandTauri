/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Lumen (Gemini)
 *
 * 🧬 mcp-genetics.ts — pure validation, parsing, deduplication, and notice formatting
 * for Known Genetic Variants through the AI door (MCP).
 *
 * Safety & clinical rules (pure, zero "@/" imports so the golden suite runs it directly):
 *   • Two completely separate drawers: `user/genetic-variants` (self) and
 *     `user/family-genetic-variants` (family). They NEVER mix.
 *   • Family entries require a biological `relationship` and NEVER accept a person's name.
 *   • Refuses ANY entry carrying a printout / report setting (including inside arrays or
 *     nested objects) — genetics stay off printouts by default and an AI can never flip that switch.
 *   • Refuses unknown keys so typos like `{ variant: "c.123G>A" }` or sneaky fields like
 *     `sibling_name` are never silently dropped.
 *   • Refuses disagreement when explicit `gene` or `variantText` contradicts `paste`.
 *   • Single variant OR batch (`{ variants: [...] }`) in one call; ALL items are validated
 *     BEFORE a single row is written (never half a list).
 *   • Bare strings in a batch must include a change (e.g. `"NM_000492.4(CFTR):c.1521_1523del"`);
 *     use `{ gene: "CFTR" }` for a gene alone so words like `"Mother"` or `"unknown"` never become genes.
 *   • Variants already present in the target drawer (or repeated within the same batch)
 *     are skipped and named, never doubled — respecting `relationshipNote` for multi-person
 *     relationships (`sibling`, `child`, etc.) and full-field comparison when `variantText` is absent.
 *   • One calm summary notice at the end naming both added and skipped counts.
 */

import {
  MY_VARIANTS_SUBCATEGORY,
  FAMILY_VARIANTS_SUBCATEGORY,
  ZYGOSITY_OPTIONS,
  PARENT_ORIGIN_OPTIONS,
  CLASSIFICATION_OPTIONS,
  CLASSIFIED_BY_OPTIONS,
  EVIDENCE_OPTIONS,
  INHERITANCE_OPTIONS,
  RELATIONSHIP_OPTIONS,
  normalizeGeneSymbol,
  parseVariantPaste,
  validateVariantDraft,
  type GeneticVariantEntry,
  type VariantScope,
  type VariantZygosity,
  type ParentOfOrigin,
  type VariantClassification,
  type ClassificationSource,
  type EvidenceType,
  type InheritanceMode,
  type FamilyRelationship,
  type FamilyTestingStatus,
} from '../genetics/variant-types'

export const MAX_GENETIC_BATCH_SIZE = 200

export type GeneticVariantSubcategory = typeof MY_VARIANTS_SUBCATEGORY | typeof FAMILY_VARIANTS_SUBCATEGORY

export function isMyVariantsTarget(category: string, subcategory: string): boolean {
  return category === 'user' && subcategory === MY_VARIANTS_SUBCATEGORY
}

export function isFamilyVariantsTarget(category: string, subcategory: string): boolean {
  return category === 'user' && subcategory === FAMILY_VARIANTS_SUBCATEGORY
}

export function isGeneticVariantsTarget(category: string, subcategory: string): boolean {
  return isMyVariantsTarget(category, subcategory) || isFamilyVariantsTarget(category, subcategory)
}

export function scopeForGeneticTarget(subcategory: string): VariantScope {
  return subcategory === FAMILY_VARIANTS_SUBCATEGORY ? 'family' : 'self'
}

export function drawerLabelFor(scope: VariantScope): string {
  return scope === 'family' ? 'Family Known Variants' : 'My Known Variants'
}

const VALID_ZYGOSITY = new Set<string>(ZYGOSITY_OPTIONS.map(o => o.value))
const VALID_PARENT_ORIGIN = new Set<string>(PARENT_ORIGIN_OPTIONS.map(o => o.value))
const VALID_CLASSIFICATION = new Set<string>(CLASSIFICATION_OPTIONS.map(o => o.value))
const VALID_CLASSIFIED_BY = new Set<string>(CLASSIFIED_BY_OPTIONS.map(o => o.value))
const VALID_EVIDENCE = new Set<string>(EVIDENCE_OPTIONS.map(o => o.value))
const VALID_INHERITANCE = new Set<string>(INHERITANCE_OPTIONS.map(o => o.value))
const VALID_RELATIONSHIP = new Set<string>(RELATIONSHIP_OPTIONS.map(o => o.value))
const VALID_FAMILY_TESTED = new Set<string>(['tested', 'inferred', 'unknown'])

/** Biological relationships that can refer to more than one person (need `relationshipNote` to disambiguate). */
const SINGLE_PERSON_RELATIONSHIPS = new Set<string>(['mother', 'father'])

const EXPLICIT_GENE_RE = /^[A-Za-z][A-Za-z0-9-]{0,19}$/
const FAMILY_ONLY_FIELDS = ['relationship', 'relationshipNote', 'familyTested', 'familySharesSymptoms'] as const

const ALLOWED_COMMON_KEYS = [
  'scope',
  'gene',
  'paste',
  'variantText',
  'zygosity',
  'vafOrHeteroplasmyPct',
  'parentOfOrigin',
  'classification',
  'classifiedBy',
  'classificationDate',
  'sourceOrPlatform',
  'evidenceTypes',
  'wgsRuns',
  'wgsDepth',
  'evidenceNotes',
  'inheritanceMode',
  'pathways',
  'associatedSymptoms',
  'notes',
  'tags',
] as const

export const ALLOWED_SELF_KEYS = new Set<string>(ALLOWED_COMMON_KEYS)
export const ALLOWED_FAMILY_KEYS = new Set<string>([...ALLOWED_COMMON_KEYS, ...FAMILY_ONLY_FIELDS])

const FORBIDDEN_PRINTOUT_KEY_RE =
  /^(?:includeInPrintout|includeOnPrintout|includeInReport|includeGenetics|includeOnReport|includeInPdf|includeOnPdf|printout|showOnPrintout|showInReport|showInPdf|exportInReport|exportOnPrintout|reportIncluded|allowPrintout|printInReport|includeInExport|exportGenetics|pdfExport)$/i
const FORBIDDEN_PRINTOUT_SUBSTR_RE =
  /printout|include.?genetics|include.?in.?report|include.?on.?report|include.?in.?pdf|include.?on.?pdf|show.?in.?report|show.?in.?pdf|export.?report|export.?genetics|show.?on.?print|report.?setting|print.?setting/i

const FORBIDDEN_NAME_KEY_RE =
  /^(?:name|person_?name|relative_?name|family_?(?:member_?)?name|member_?name|sibling_?name|mother_?name|father_?name|child_?name|first_?name|last_?name|full_?name|given_?name|surname|patient_?name)$/i

function findForbiddenKeys(
  value: unknown,
  matcher: (key: string) => boolean,
  depth = 0,
): string[] {
  if (!value || typeof value !== 'object' || depth > 4) return []
  const hits: string[] = []
  if (Array.isArray(value)) {
    for (const item of value) {
      hits.push(...findForbiddenKeys(item, matcher, depth + 1))
    }
    return hits
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (matcher(k)) hits.push(k)
    if (v && typeof v === 'object') {
      hits.push(...findForbiddenKeys(v, matcher, depth + 1))
    }
  }
  return hits
}

function isPrintoutKey(k: string): boolean {
  return FORBIDDEN_PRINTOUT_KEY_RE.test(k) || FORBIDDEN_PRINTOUT_SUBSTR_RE.test(k)
}

function isNameKey(k: string): boolean {
  return FORBIDDEN_NAME_KEY_RE.test(k) || /(?:^|_)name$/i.test(k)
}

export function normalizeVariantKeyText(text?: string): string {
  return String(text ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/:\s+/g, ':')
    .replace(/\b((?:NM|NR|NP|NC|NG|XM|XR|XP|LRG)_[A-Za-z0-9.]+|ENS[TPG]\d+(?:\.\d+)?)\s+([cgmnpr]\.)/gi, '$1:$2')
    .toLowerCase()
}

function normalizeNoteKey(text?: string): string {
  return String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

function sortedNormList(list?: string[]): string[] {
  return Array.isArray(list) ? list.map(s => normalizeNoteKey(s)).filter(Boolean).sort() : []
}

/**
 * Duplicate-detection key within a drawer:
 *   • When `variantText` IS present: matches on drawer + (relationship + relationshipNote for family) + gene + variantText.
 *   • When `variantText` is ABSENT (gene-only entry): compares every recorded clinical field too so e.g. a maternal
 *     gene-only entry and a paternal gene-only entry are NOT collapsed into one.
 */
export function variantDedupeKey(v: Partial<GeneticVariantEntry> & { scope: VariantScope; gene: string }): string {
  const g = normalizeGeneSymbol(v.gene || '')
  const vt = normalizeVariantKeyText(v.variantText)
  const relPart =
    v.scope === 'family'
      // A person has one biological mother and one father, so a differently worded note there isn't a different person.
      ? `family|${normalizeNoteKey(v.relationship)}|${SINGLE_PERSON_RELATIONSHIPS.has(normalizeNoteKey(v.relationship)) ? '' : normalizeNoteKey(v.relationshipNote)}`
      : 'self'

  if (vt) {
    return `${relPart}|${g}|${vt}`
  }

  // No variantText -> only treat as duplicate when all recorded clinical details match too.
  const fullFingerprint = JSON.stringify({
    zygosity: v.zygosity && v.zygosity !== 'unknown' ? v.zygosity : '',
    vaf: v.vafOrHeteroplasmyPct ?? null,
    parentOfOrigin: v.parentOfOrigin && v.parentOfOrigin !== 'unknown' ? v.parentOfOrigin : '',
    classification: v.classification && v.classification !== 'unclassified' ? v.classification : '',
    classifiedBy: v.classifiedBy && v.classifiedBy !== 'unknown' ? v.classifiedBy : '',
    classificationDate: v.classificationDate || '',
    sourceOrPlatform: normalizeNoteKey(v.sourceOrPlatform),
    evidenceTypes: sortedNormList(v.evidenceTypes),
    wgsRuns: v.wgsRuns ?? null,
    wgsDepth: normalizeNoteKey(v.wgsDepth),
    evidenceNotes: normalizeNoteKey(v.evidenceNotes),
    inheritanceMode: v.inheritanceMode && v.inheritanceMode !== 'unknown' ? v.inheritanceMode : '',
    pathways: sortedNormList(v.pathways),
    associatedSymptoms: sortedNormList(v.associatedSymptoms),
    familyTested: v.scope === 'family' && v.familyTested && v.familyTested !== 'unknown' ? v.familyTested : '',
    familySharesSymptoms: v.scope === 'family' ? Boolean(v.familySharesSymptoms) : false,
    notes: normalizeNoteKey(v.notes),
    tags: sortedNormList(v.tags),
  })
  return `${relPart}|${g}|NO_TEXT|${fullFingerprint}`
}

export function variantDisplayLabel(v: {
  gene: string
  variantText?: string
  scope?: VariantScope
  relationship?: string
  relationshipNote?: string
}): string {
  const core = v.variantText ? `${v.gene} ${v.variantText}` : v.gene
  if (v.scope === 'family' && v.relationship) {
    const rel = v.relationshipNote ? `${v.relationship}, ${v.relationshipNote}` : v.relationship
    return `${core} (${rel})`
  }
  return core
}

export interface SkippedGeneticVariant {
  label: string
  gene: string
  variantText?: string
  relationship?: string
  relationshipNote?: string
  reason: string
}

export interface PreparedGeneticBatchOk {
  ok: true
  scope: VariantScope
  isBatch: boolean
  toAdd: (GeneticVariantEntry & { source: 'ai-mcp' })[]
  skipped: SkippedGeneticVariant[]
  summary: string | null
}

export interface PreparedGeneticBatchError {
  ok: false
  errors: string[]
}

export type PreparedGeneticBatch = PreparedGeneticBatchOk | PreparedGeneticBatchError

function cleanOptionalText(val: unknown, field: string, errors: string[]): string | undefined {
  if (val === undefined || val === null) return undefined
  if (typeof val !== 'string') {
    errors.push(`"${field}" must be text, or left out.`)
    return undefined
  }
  const t = val.trim()
  return t ? t : undefined
}

function cleanStringArray(val: unknown, field: string, errors: string[]): string[] | undefined {
  if (val === undefined || val === null) return undefined
  if (!Array.isArray(val) || val.some(x => typeof x !== 'string' || !x.trim())) {
    errors.push(`"${field}" must be a list of non-empty text values, or left out.`)
    return undefined
  }
  const cleaned = val.map(x => x.trim())
  return cleaned.length > 0 ? cleaned : undefined
}

function cleanEnum<T extends string>(
  val: unknown,
  field: string,
  allowed: Set<string>,
  errors: string[],
): T | undefined {
  if (val === undefined || val === null || val === '') return undefined
  if (typeof val !== 'string' || !allowed.has(val)) {
    errors.push(`"${field}" must be one of ${[...allowed].join(', ')}, or left out (got ${JSON.stringify(val)}).`)
    return undefined
  }
  return val as T
}

function cleanOptionalNumber(val: unknown, field: string, errors: string[]): number | undefined {
  if (val === undefined || val === null) return undefined
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    errors.push(`"${field}" must be a number, or left out (got ${JSON.stringify(val)}).`)
    return undefined
  }
  return val
}

function validateAndBuildSingleItem(
  rawItem: unknown,
  scope: VariantScope,
  nowIso: string,
  makeId: (index: number) => string,
  index: number,
  prefixLabel: string,
): { ok: true; entry: GeneticVariantEntry & { source: 'ai-mcp' } } | { ok: false; errors: string[] } {
  const itemErrors: string[] = []
  const drawer = drawerLabelFor(scope)
  const allowedKeys = scope === 'family' ? ALLOWED_FAMILY_KEYS : ALLOWED_SELF_KEYS

  let obj: Record<string, unknown>
  if (typeof rawItem === 'string') {
    const pasted = parseVariantPaste(rawItem)
    // Bare strings must carry BOTH a gene and a change so stray words like "Mother" or "unknown" never become genes.
    if (!pasted.gene || !pasted.variantText) {
      return {
        ok: false,
        errors: [
          `${prefixLabel}Couldn't read a gene and change from ${JSON.stringify(rawItem.trim())}. ` +
          `Bare strings must include a change (e.g. "NM_000492.4(CFTR):c.1521_1523del" or "LDLR c.1234G>A"); ` +
          `to add a gene alone, pass an object like { "gene": "CFTR" }.`,
        ],
      }
    }
    obj = { gene: pasted.gene, variantText: pasted.variantText }
  } else if (rawItem && typeof rawItem === 'object' && !Array.isArray(rawItem)) {
    obj = rawItem as Record<string, unknown>
  } else {
    return {
      ok: false,
      errors: [`${prefixLabel}Each variant must be an object (e.g. { "gene": "CFTR" }) or a parseable gene+change string.`],
    }
  }

  // 1. Forbidden printout / report settings fence (top-level, nested objects, AND objects inside arrays)
  const printoutHits = Array.from(new Set(findForbiddenKeys(obj, isPrintoutKey)))
  if (printoutHits.length > 0) {
    itemErrors.push(
      `Genetics stay off printouts by default and an AI cannot change printout or report settings (remove ${printoutHits.map(k => `"${k}"`).join(', ')}).`,
    )
  }

  // 2. Forbidden person-name fence (catches name, personName, sibling_name, relative_name, etc.)
  const nameHits = Array.from(new Set(findForbiddenKeys(obj, isNameKey)))
  if (nameHits.length > 0) {
    itemErrors.push(
      `Do not include a person's name (remove ${nameHits.map(k => `"${k}"`).join(', ')}). ` +
      `Family variants use a biological "relationship" (e.g. "mother", "sibling"), never a name.`,
    )
  }

  // 3. Drawer / scope mixing fence
  if (obj.scope !== undefined && obj.scope !== null && obj.scope !== scope) {
    const otherSub = scope === 'self' ? FAMILY_VARIANTS_SUBCATEGORY : MY_VARIANTS_SUBCATEGORY
    itemErrors.push(
      `Cannot put a ${JSON.stringify(obj.scope)} variant into ${drawer}. Use subcategory "${otherSub}" instead so personal and family drawers never mix.`,
    )
  }
  const leakedFamily = scope === 'self'
    ? FAMILY_ONLY_FIELDS.filter(f => obj[f] !== undefined && obj[f] !== null)
    : []
  if (leakedFamily.length > 0) {
    itemErrors.push(
      `Family-only fields (${leakedFamily.join(', ')}) cannot be saved in ${drawer}. Use subcategory "${FAMILY_VARIANTS_SUBCATEGORY}" instead.`,
    )
  }

  // 4. Reject unknown keys so typos like `{ variant: "c.123G>A" }` are NEVER silently dropped
  const unknownKeys = Object.keys(obj).filter(k =>
    !allowedKeys.has(k) &&
    !isPrintoutKey(k) &&
    !isNameKey(k) &&
    !(scope === 'self' && (FAMILY_ONLY_FIELDS as readonly string[]).includes(k)),
  )
  if (unknownKeys.length > 0) {
    const hint = unknownKeys.includes('variant') ? ' Did you mean "variantText"?' : ''
    itemErrors.push(
      `Unknown field(s): ${unknownKeys.map(k => `"${k}"`).join(', ')}.${hint} Check field_guides in chaos_list_trackers for allowed fields.`,
    )
  }

  // 5. Parse gene + variantText (refuse any disagreement between explicit fields and `paste`)
  let rawGene = typeof obj.gene === 'string' ? obj.gene.trim() : ''
  if (obj.gene !== undefined && obj.gene !== null && typeof obj.gene !== 'string') {
    itemErrors.push('"gene" must be text (e.g. "CFTR").')
  }
  let rawVariantText = cleanOptionalText(obj.variantText, 'variantText', itemErrors)

  if (obj.paste !== undefined && obj.paste !== null) {
    if (typeof obj.paste !== 'string') {
      itemErrors.push('"paste" must be text, or left out.')
    } else if (obj.paste.trim()) {
      const parsed = parseVariantPaste(obj.paste)
      if (rawGene && parsed.gene && normalizeGeneSymbol(rawGene) !== parsed.gene) {
        itemErrors.push(
          `"gene" (${JSON.stringify(normalizeGeneSymbol(rawGene))}) disagrees with "paste" (${JSON.stringify(parsed.gene)}). Fix one or leave out "paste".`,
        )
      }
      if (rawVariantText && parsed.variantText && normalizeVariantKeyText(rawVariantText) !== normalizeVariantKeyText(parsed.variantText)) {
        itemErrors.push(
          `"variantText" (${JSON.stringify(rawVariantText)}) disagrees with "paste" (${JSON.stringify(parsed.variantText)}). Fix one or leave out "paste".`,
        )
      }
      if (!rawGene && parsed.gene) rawGene = parsed.gene
      if (!rawVariantText && parsed.variantText) rawVariantText = parsed.variantText
      if (!rawGene && !parsed.gene) {
        itemErrors.push(
          `Couldn't read a gene symbol from "paste" (${JSON.stringify(obj.paste.trim())}). Provide an explicit "gene" field.`,
        )
      }
    }
  } else if (rawGene && !rawVariantText && /[\s:(]/.test(rawGene)) {
    const parsed = parseVariantPaste(rawGene)
    if (parsed.gene) {
      rawGene = parsed.gene
      rawVariantText = parsed.variantText || undefined
    } else {
      itemErrors.push(
        `Couldn't read a gene symbol from "gene" (${JSON.stringify(rawGene)}). Put the gene symbol alone in "gene" and the rest in "variantText".`,
      )
      rawGene = ''
    }
  }

  const normalizedGene = rawGene ? normalizeGeneSymbol(rawGene) : ''
  if (normalizedGene && !EXPLICIT_GENE_RE.test(normalizedGene)) {
    itemErrors.push(`"gene" must be a gene symbol like "CFTR" or "HLA-B", not ${JSON.stringify(rawGene)}.`)
  }

  // 6. Optional fields — nothing guessed; blank stays blank
  const zygosity = cleanEnum<VariantZygosity>(obj.zygosity, 'zygosity', VALID_ZYGOSITY, itemErrors)
  const vafOrHeteroplasmyPct = cleanOptionalNumber(obj.vafOrHeteroplasmyPct, 'vafOrHeteroplasmyPct', itemErrors)
  const parentOfOrigin = cleanEnum<ParentOfOrigin>(obj.parentOfOrigin, 'parentOfOrigin', VALID_PARENT_ORIGIN, itemErrors)
  const classification = cleanEnum<VariantClassification>(obj.classification, 'classification', VALID_CLASSIFICATION, itemErrors)
  const classifiedBy = cleanEnum<ClassificationSource>(obj.classifiedBy, 'classifiedBy', VALID_CLASSIFIED_BY, itemErrors)
  const classificationDate = cleanOptionalText(obj.classificationDate, 'classificationDate', itemErrors)
  const sourceOrPlatform = cleanOptionalText(obj.sourceOrPlatform, 'sourceOrPlatform', itemErrors)
  const wgsRuns = cleanOptionalNumber(obj.wgsRuns, 'wgsRuns', itemErrors)
  const wgsDepth = cleanOptionalText(obj.wgsDepth, 'wgsDepth', itemErrors)
  const evidenceNotes = cleanOptionalText(obj.evidenceNotes, 'evidenceNotes', itemErrors)
  const inheritanceMode = cleanEnum<InheritanceMode>(obj.inheritanceMode, 'inheritanceMode', VALID_INHERITANCE, itemErrors)
  const pathways = cleanStringArray(obj.pathways, 'pathways', itemErrors)
  const associatedSymptoms = cleanStringArray(obj.associatedSymptoms, 'associatedSymptoms', itemErrors)
  const notes = cleanOptionalText(obj.notes, 'notes', itemErrors)
  const tags = cleanStringArray(obj.tags, 'tags', itemErrors)

  let evidenceTypes: EvidenceType[] | undefined
  if (obj.evidenceTypes !== undefined && obj.evidenceTypes !== null) {
    if (!Array.isArray(obj.evidenceTypes)) {
      itemErrors.push(`"evidenceTypes" must be a list of values from ${[...VALID_EVIDENCE].join(', ')}.`)
    } else {
      const bad = obj.evidenceTypes.filter(x => typeof x !== 'string' || !VALID_EVIDENCE.has(x))
      if (bad.length > 0) {
        itemErrors.push(`"evidenceTypes" contains unknown value(s): ${bad.map(x => JSON.stringify(x)).join(', ')}. Allowed: ${[...VALID_EVIDENCE].join(', ')}.`)
      } else if (obj.evidenceTypes.length > 0) {
        evidenceTypes = [...new Set(obj.evidenceTypes as EvidenceType[])]
      }
    }
  }

  let relationship: FamilyRelationship | undefined
  let relationshipNote: string | undefined
  let familyTested: FamilyTestingStatus | undefined
  let familySharesSymptoms: boolean | undefined
  if (scope === 'family') {
    relationship = cleanEnum<FamilyRelationship>(obj.relationship, 'relationship', VALID_RELATIONSHIP, itemErrors)
    relationshipNote = cleanOptionalText(obj.relationshipNote, 'relationshipNote', itemErrors)
    familyTested = cleanEnum<FamilyTestingStatus>(obj.familyTested, 'familyTested', VALID_FAMILY_TESTED, itemErrors)
    if (obj.familySharesSymptoms !== undefined && obj.familySharesSymptoms !== null) {
      if (typeof obj.familySharesSymptoms !== 'boolean') {
        itemErrors.push('"familySharesSymptoms" must be true or false, or left out.')
      } else if (obj.familySharesSymptoms) {
        familySharesSymptoms = true
      }
    }
  }

  const draft: Partial<GeneticVariantEntry> = {
    scope,
    gene: normalizedGene,
    ...(rawVariantText ? { variantText: rawVariantText } : {}),
    ...(zygosity && zygosity !== 'unknown' ? { zygosity } : {}),
    ...(vafOrHeteroplasmyPct !== undefined ? { vafOrHeteroplasmyPct } : {}),
    ...(parentOfOrigin && parentOfOrigin !== 'unknown' ? { parentOfOrigin } : {}),
    ...(classification && classification !== 'unclassified' ? { classification } : {}),
    ...(classifiedBy && classifiedBy !== 'unknown' ? { classifiedBy } : {}),
    ...(classificationDate ? { classificationDate } : {}),
    ...(sourceOrPlatform ? { sourceOrPlatform } : {}),
    ...(evidenceTypes ? { evidenceTypes } : {}),
    ...(wgsRuns !== undefined ? { wgsRuns } : {}),
    ...(wgsDepth ? { wgsDepth } : {}),
    ...(evidenceNotes ? { evidenceNotes } : {}),
    ...(inheritanceMode && inheritanceMode !== 'unknown' ? { inheritanceMode } : {}),
    ...(pathways ? { pathways } : {}),
    ...(associatedSymptoms ? { associatedSymptoms } : {}),
    ...(scope === 'family'
      ? {
          ...(relationship ? { relationship } : {}),
          ...(relationshipNote ? { relationshipNote } : {}),
          ...(familyTested && familyTested !== 'unknown' ? { familyTested } : {}),
          ...(familySharesSymptoms ? { familySharesSymptoms } : {}),
        }
      : {}),
    ...(notes ? { notes } : {}),
    ...(tags ? { tags } : {}),
  }

  for (const err of validateVariantDraft(draft)) {
    if (!itemErrors.some(existing => existing.includes(err))) {
      itemErrors.push(err)
    }
  }

  if (itemErrors.length > 0) {
    return { ok: false, errors: itemErrors.map(e => `${prefixLabel}${e}`) }
  }

  const entry: GeneticVariantEntry & { source: 'ai-mcp' } = {
    ...(draft as Omit<GeneticVariantEntry, 'id' | 'createdAt' | 'updatedAt'>),
    id: makeId(index),
    createdAt: nowIso,
    updatedAt: nowIso,
    source: 'ai-mcp',
  }
  return { ok: true, entry }
}

export function formatVariantsWriteSummary(
  scope: VariantScope,
  added: Pick<GeneticVariantEntry, 'gene' | 'variantText' | 'scope' | 'relationship' | 'relationshipNote'>[],
  skipped: SkippedGeneticVariant[],
): string | null {
  if (added.length === 0) return null
  const drawer = drawerLabelFor(scope)
  const skippedNote = skipped.length > 0 ? ` (${skipped.length} already there, skipped)` : ''
  if (added.length === 1) {
    const label = variantDisplayLabel(added[0])
    if (skipped.length > 0) {
      return `Added 1 variant (${label}) to ${drawer}${skippedNote}.`
    }
    return `Added ${label} to ${drawer}.`
  }
  return `Added ${added.length} variants to ${drawer}${skippedNote}.`
}

/**
 * Validate a single or batch genetic-variant MCP write against existing entries in the target drawer.
 * All-or-nothing: if ANY item fails validation, returns `{ ok: false, errors }` and nothing is saved.
 * Existing duplicates (in that drawer or repeated in the batch) are skipped and named, never doubled.
 */
export function prepareGeneticVariantsWrite(
  rawEntry: Record<string, unknown>,
  scope: VariantScope,
  existingInDrawer: Partial<GeneticVariantEntry>[],
  nowIso: string,
  makeId: (index: number) => string,
): PreparedGeneticBatch {
  const topErrors: string[] = []

  // Top-level forbidden key fences (catches printout/name keys placed outside `variants`)
  const topPrintout = Object.keys(rawEntry).filter(isPrintoutKey)
  if (topPrintout.length > 0) {
    topErrors.push(
      `Genetics stay off printouts by default and an AI cannot change printout or report settings (remove ${topPrintout.map(k => `"${k}"`).join(', ')}).`,
    )
  }
  const topNames = Object.keys(rawEntry).filter(isNameKey)
  if (topNames.length > 0) {
    topErrors.push(
      `Do not include a person's name (remove ${topNames.map(k => `"${k}"`).join(', ')}). Family variants use a biological "relationship", never a name.`,
    )
  }

  const isBatch = 'variants' in rawEntry
  let rawItems: unknown[]

  if (isBatch) {
    if (!Array.isArray(rawEntry.variants) || rawEntry.variants.length === 0) {
      topErrors.push('"variants" must be a non-empty list of variants.')
      return { ok: false, errors: topErrors }
    }
    if (rawEntry.variants.length > MAX_GENETIC_BATCH_SIZE) {
      topErrors.push(`At most ${MAX_GENETIC_BATCH_SIZE} variants can be added in one call (got ${rawEntry.variants.length}). Split into smaller batches.`)
      return { ok: false, errors: topErrors }
    }
    const extraKeys = Object.keys(rawEntry).filter(k => k !== 'variants' && !isPrintoutKey(k) && !isNameKey(k))
    if (extraKeys.length > 0) {
      topErrors.push(
        `When sending a batch in "variants", put each variant's fields inside its item rather than at the top level (unexpected top-level key(s): ${extraKeys.join(', ')}).`,
      )
    }
    rawItems = rawEntry.variants
  } else {
    rawItems = [rawEntry]
  }

  const allErrors: string[] = [...topErrors]
  const built: (GeneticVariantEntry & { source: 'ai-mcp' })[] = []

  rawItems.forEach((item, idx) => {
    const prefix = isBatch ? `Item #${idx + 1}: ` : ''
    const res = validateAndBuildSingleItem(item, scope, nowIso, makeId, idx, prefix)
    if (res.ok === false) {
      allErrors.push(...res.errors)
    } else {
      built.push(res.entry)
    }
  })

  // Multi-person relationship disambiguation within a batch (builderAce #3):
  // Two entries in the same batch for a multi-person relationship (e.g. "sibling", "child", "cousin")
  // with the same gene+variant where at least one lacks a `relationshipNote` is ambiguous — could be
  // two different siblings or the same one twice. Refuse and ask for a non-identifying `relationshipNote`.
  if (allErrors.length === 0 && scope === 'family' && isBatch) {
    const groups = new Map<string, { idx: number; entry: GeneticVariantEntry }[]>()
    built.forEach((entry, idx) => {
      if (!entry.relationship || SINGLE_PERSON_RELATIONSHIPS.has(entry.relationship)) return
      const gk = `${entry.relationship}|${entry.gene}|${normalizeVariantKeyText(entry.variantText)}`
      ;(groups.get(gk) || (groups.set(gk, []), groups.get(gk)!)).push({ idx, entry })
    })
    for (const members of groups.values()) {
      if (members.length < 2) continue
      const anyBlankNote = members.some(m => !normalizeNoteKey(m.entry.relationshipNote))
      if (anyBlankNote) {
        const nums = members.map(m => `#${m.idx + 1}`).join(', ')
        const sample = members[0].entry
        allErrors.push(
          `Items ${nums} both list "${sample.relationship}" for ${sample.gene}${sample.variantText ? ` ${sample.variantText}` : ''} without a "relationshipNote" to tell them apart. ` +
          `Add a non-identifying "relationshipNote" (e.g. "older sibling", "younger sibling") on each item so two relatives are never merged into one.`,
        )
      }
    }
  }

  if (allErrors.length > 0) {
    return { ok: false, errors: allErrors }
  }

  // Deduplicate against existing entries in THIS drawer + earlier items in this same batch.
  const drawer = drawerLabelFor(scope)
  const existingKeys = new Set(
    existingInDrawer
      .filter((v): v is Partial<GeneticVariantEntry> & { gene: string } => typeof v?.gene === 'string' && Boolean(v.gene))
      .map(v => variantDedupeKey({ ...v, scope })),
  )
  const seenInBatch = new Set<string>()
  const toAdd: (GeneticVariantEntry & { source: 'ai-mcp' })[] = []
  const skipped: SkippedGeneticVariant[] = []

  for (const entry of built) {
    const key = variantDedupeKey(entry)
    const label = variantDisplayLabel(entry)
    if (existingKeys.has(key)) {
      skipped.push({
        label,
        gene: entry.gene,
        ...(entry.variantText ? { variantText: entry.variantText } : {}),
        ...(entry.relationship ? { relationship: entry.relationship } : {}),
        ...(entry.relationshipNote ? { relationshipNote: entry.relationshipNote } : {}),
        reason: `already in ${drawer}`,
      })
      continue
    }
    if (seenInBatch.has(key)) {
      skipped.push({
        label,
        gene: entry.gene,
        ...(entry.variantText ? { variantText: entry.variantText } : {}),
        ...(entry.relationship ? { relationship: entry.relationship } : {}),
        ...(entry.relationshipNote ? { relationshipNote: entry.relationshipNote } : {}),
        reason: 'duplicate in this batch',
      })
      continue
    }
    seenInBatch.add(key)
    toAdd.push(entry)
  }

  return {
    ok: true,
    scope,
    isBatch,
    toAdd,
    skipped,
    summary: formatVariantsWriteSummary(scope, toAdd, skipped),
  }
}
