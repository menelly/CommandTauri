/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Lumen (Gemini)
 *
 * 🧬 variant-types.ts — Known Genetic Variants ("My Known Variants" & "Family Known Variants").
 *
 * Pure TypeScript (zero "@/" imports) so the golden suite runs it directly.
 * Design rules:
 *   • Two completely separate drawers: `genetic-variants` (self) vs `family-genetic-variants` (family).
 *   • Family entries record a relationship (never requiring a real name).
 *   • Only the gene symbol is required; every other detail is optional.
 *   • Copies/zygosity + parent of origin matter as much as the gene name; NEVER uses "just a carrier".
 *   • "How do we know?" is a multi-select list of unranked evidence types (WGS with run count + depth,
 *     exome, clinical lab, SNP chip, IGV read review, multi-sample, family segregation, mosaic/artifact).
 *     No score, no "unverified" stamp — stated back in plain English.
 *   • "Whose call is it?" treats a clinical lab, ClinVar, a doctor, and your own reading as equal citizens.
 *   • Strictly on-device; OFF printouts by default (GINA does not cover US life/disability/LTC insurance).
 */

export const MY_VARIANTS_SUBCATEGORY = 'genetic-variants'
export const FAMILY_VARIANTS_SUBCATEGORY = 'family-genetic-variants'

export type VariantScope = 'self' | 'family'

export type VariantZygosity =
  | 'heterozygous'
  | 'homozygous'
  | 'hemizygous'
  | 'compound-heterozygous'
  | 'mitochondrial'
  | 'unknown'

export type ParentOfOrigin =
  | 'maternal'
  | 'paternal'
  | 'both'
  | 'de-novo'
  | 'unknown'

export type VariantClassification =
  | 'pathogenic'
  | 'likely-pathogenic'
  | 'vus'
  | 'likely-benign'
  | 'benign'
  | 'risk-factor'
  | 'unclassified'

export type ClassificationSource =
  | 'clinical-lab'
  | 'clinvar'
  | 'clinician'
  | 'self-review'
  | 'multiple'
  | 'unknown'

export type EvidenceType =
  | 'wgs'
  | 'exome'
  | 'clinical-lab'
  | 'snp-chip'
  | 'igv-reads'
  | 'multi-sample'
  | 'family-segregation'
  | 'possible-mosaic'
  | 'possible-artifact'

export type InheritanceMode =
  | 'autosomal-dominant'
  | 'autosomal-recessive'
  | 'x-linked'
  | 'mitochondrial'
  | 'multifactorial'
  | 'unknown'

export type FamilyRelationship =
  | 'mother'
  | 'father'
  | 'sibling'
  | 'child'
  | 'maternal-grandparent'
  | 'paternal-grandparent'
  | 'maternal-aunt-uncle'
  | 'paternal-aunt-uncle'
  | 'cousin'
  | 'other-relative'

export type FamilyTestingStatus = 'tested' | 'inferred' | 'unknown'

export interface GeneticVariantEntry {
  id: string
  scope: VariantScope
  gene: string
  /** Optional exact change as written on the report or VCF (c., p., rsID, or genomic coordinate). */
  variantText?: string
  zygosity?: VariantZygosity
  /** Optional heteroplasmy or VAF percentage (0–100), useful for mitochondrial or mosaic findings. */
  vafOrHeteroplasmyPct?: number
  parentOfOrigin?: ParentOfOrigin
  classification?: VariantClassification
  /** Whose call is it? Lab, ClinVar, doctor, my own reading, or multiple. */
  classifiedBy?: ClassificationSource
  /** YYYY-MM-DD date when this classification was made (classifications change over time). */
  classificationDate?: string
  /** Optional: where it came from (sequencing service, lab, panel, or personal pipeline). */
  sourceOrPlatform?: string
  /** Multi-select unranked evidence types ("How do we know?"). */
  evidenceTypes?: EvidenceType[]
  /** Optional count of independent whole-genome runs (e.g. 5). */
  wgsRuns?: number
  /** Optional sequencing depth (e.g. "30x"). */
  wgsDepth?: string
  evidenceNotes?: string
  inheritanceMode?: InheritanceMode
  pathways?: string[]
  associatedSymptoms?: string[]
  // Family-drawer fields (relationship only — no real names required)
  relationship?: FamilyRelationship
  relationshipNote?: string
  familyTested?: FamilyTestingStatus
  familySharesSymptoms?: boolean
  notes?: string
  tags?: string[]
  createdAt: string
  updatedAt: string
}

export const ZYGOSITY_OPTIONS: readonly { value: VariantZygosity; label: string }[] = [
  { value: 'unknown', label: 'Unknown / not stated' },
  { value: 'heterozygous', label: 'Heterozygous (1 copy)' },
  { value: 'homozygous', label: 'Homozygous (2 copies)' },
  { value: 'hemizygous', label: 'Hemizygous (1 copy, X/Y)' },
  { value: 'compound-heterozygous', label: 'Compound heterozygous (2 different copies)' },
  { value: 'mitochondrial', label: 'Mitochondrial / heteroplasmic' },
]

export const PARENT_ORIGIN_OPTIONS: readonly { value: ParentOfOrigin; label: string }[] = [
  { value: 'unknown', label: 'Unknown / not checked' },
  { value: 'maternal', label: 'Maternal (from mother)' },
  { value: 'paternal', label: 'Paternal (from father)' },
  { value: 'both', label: 'Both parents' },
  { value: 'de-novo', label: 'De novo (neither parent)' },
]

export const CLASSIFICATION_OPTIONS: readonly { value: VariantClassification; label: string; short: string }[] = [
  { value: 'unclassified', label: 'Not classified / not listed', short: 'Unclassified' },
  { value: 'pathogenic', label: 'Pathogenic (P)', short: 'Pathogenic' },
  { value: 'likely-pathogenic', label: 'Likely Pathogenic (LP)', short: 'Likely Pathogenic' },
  { value: 'vus', label: 'Variant of Uncertain Significance (VUS)', short: 'VUS' },
  { value: 'risk-factor', label: 'Risk Factor / Modifier', short: 'Risk Factor' },
  { value: 'likely-benign', label: 'Likely Benign (LB)', short: 'Likely Benign' },
  { value: 'benign', label: 'Benign (B)', short: 'Benign' },
]

export const CLASSIFIED_BY_OPTIONS: readonly { value: ClassificationSource; label: string; short: string }[] = [
  { value: 'unknown', label: 'Not specified', short: '' },
  { value: 'self-review', label: 'My own reading (Franklin, IGV, literature, etc.)', short: 'my own reading' },
  { value: 'clinvar', label: 'ClinVar', short: 'ClinVar' },
  { value: 'clinician', label: 'Doctor / geneticist', short: 'clinician' },
  { value: 'clinical-lab', label: 'Clinical lab report', short: 'clinical lab' },
  { value: 'multiple', label: 'Multiple sources (e.g. lab + my own review)', short: 'multiple sources' },
]

export const EVIDENCE_OPTIONS: readonly { value: EvidenceType; label: string; hint?: string }[] = [
  { value: 'wgs', label: 'Whole genome sequencing (WGS)' },
  { value: 'exome', label: 'Whole exome sequencing (WES)' },
  { value: 'clinical-lab', label: 'Clinical lab / panel' },
  {
    value: 'snp-chip',
    label: '23andMe / Ancestry-type SNP chip',
    hint: 'Chips are often wrong about rare variants. Worth checking another way before you worry.',
  },
  { value: 'igv-reads', label: 'Looked at the raw reads in IGV' },
  { value: 'multi-sample', label: 'Seen in more than one kind of sample (e.g. blood + saliva)' },
  { value: 'family-segregation', label: 'Seen in relatives who have it / not in relatives who do not' },
  { value: 'possible-mosaic', label: 'Possibly mosaic (VAF or tissue differences)' },
  { value: 'possible-artifact', label: 'Possible annotation or alignment artifact' },
]

export const INHERITANCE_OPTIONS: readonly { value: InheritanceMode; label: string; short: string }[] = [
  { value: 'unknown', label: 'Unknown / not listed', short: 'Unknown' },
  { value: 'autosomal-dominant', label: 'Autosomal Dominant (AD)', short: 'AD' },
  { value: 'autosomal-recessive', label: 'Autosomal Recessive (AR)', short: 'AR' },
  { value: 'x-linked', label: 'X-linked', short: 'X-linked' },
  { value: 'mitochondrial', label: 'Mitochondrial (maternal)', short: 'Mitochondrial' },
  { value: 'multifactorial', label: 'Multifactorial / Polygenic', short: 'Multifactorial' },
]

export const RELATIONSHIP_OPTIONS: readonly { value: FamilyRelationship; label: string }[] = [
  { value: 'mother', label: 'Mother' },
  { value: 'father', label: 'Father' },
  { value: 'sibling', label: 'Sibling' },
  { value: 'child', label: 'Child' },
  { value: 'maternal-grandparent', label: 'Maternal grandparent' },
  { value: 'paternal-grandparent', label: 'Paternal grandparent' },
  { value: 'maternal-aunt-uncle', label: 'Maternal aunt / uncle' },
  { value: 'paternal-aunt-uncle', label: 'Paternal aunt / uncle' },
  { value: 'cousin', label: 'Cousin' },
  { value: 'other-relative', label: 'Other biological relative' },
]

export const COMMON_PATHWAYS: readonly string[] = [
  'Connective Tissue',
  'Mitochondrial / Energy',
  'Neurological / Seizure',
  'Autonomic / Cardiac',
  'Immune / Autoimmune',
  'Metabolic / Endocrine',
  'DNA Repair / Oncology',
  'Pharmacogenomics (Drug Metabolism)',
]

export function normalizeGeneSymbol(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase()
}

export interface ParsedVariantPaste {
  gene: string
  variantText: string
}

const ACCESSION_CORE = '(?:(?:NM|NR|NP|NC|NG|XM|XR|XP|LRG)_[A-Za-z0-9.]+|ENS[TPG]\\d+(?:\\.\\d+)?)'
const ACCESSION_ONLY_RE = new RegExp(`^${ACCESSION_CORE}$`, 'i')
const ACCESSION_PREFIX_RE = new RegExp(`^(${ACCESSION_CORE})(?::\\s*(.+))?$`, 'i')
const CLINVAR_PAREN_RE = new RegExp(`^(${ACCESSION_CORE})\\(\\s*([A-Za-z][A-Za-z0-9-]{1,19})\\s*\\)\\s*:\\s*(.+)$`, 'i')
const GENE_TOKEN_RE = /^[A-Za-z][A-Za-z0-9-]{1,15}$/
const GENE_COLON_CHANGE_RE = /^([A-Za-z][A-Za-z0-9-]{1,15})\s*:\s*((?:[cgmnpr]\.|rs\d+).+)$/i
const CHANGE_START_RE = /^(?:[cgmnpr]\.\S|rs\d+\b|\(p\.|chr[\dXYM]+[:\s-])/i
const NON_GENE_TOKEN_RE = /^(?:rs\d+|chr[\dXYM]+)$/i

function isLikelyGeneToken(token: string): boolean {
  if (!GENE_TOKEN_RE.test(token)) return false
  if (ACCESSION_ONLY_RE.test(token)) return false
  if (NON_GENE_TOKEN_RE.test(token)) return false
  return true
}

function joinTranscriptAndChange(accession: string, change: string): string {
  const cleanChange = change.trim().replace(/^:\s*/, '')
  if (!cleanChange) return accession
  if (/^[cgmnpr]\./i.test(cleanChange)) return `${accession}:${cleanChange}`
  return `${accession} ${cleanChange}`
}

/**
 * Split a pasted genetic variant string into `{ gene, variantText }` without ever dropping
 * the transcript accession (e.g. `NM_...`, `ENST...`) or silently discarding unreadable text.
 *
 * Supported paste shapes:
 *   • ClinVar / HGVS: `NM_000492.4(CFTR):c.1521_1523del (p.Phe508del)`
 *   • Transcript first: `NM_000492.4 CFTR c.1521_1523del`
 *   • Gene + transcript: `CFTR NM_000492.4 c.1521_1523del` or `CFTR NM_000492.4:c.1521_1523del`
 *   • Gene + change: `LDLR c.1234G>A (p.Arg412Gln)`, `LDLR:c.1234G>A`, `HBB rs334`
 *   • Gene alone: `CFTR`, `HLA-B`
 *   • Anything unrecognizable (or missing a gene): placed whole into `variantText` so nothing is lost.
 */
export function parseVariantPaste(raw: string): ParsedVariantPaste {
  const trimmed = raw.trim().replace(/\s+/g, ' ')
  if (!trimmed) return { gene: '', variantText: '' }

  // 1. ClinVar / HGVS parenthesized: NM_000492.4(CFTR):c.1521_1523del (p.Phe508del)
  const paren = trimmed.match(CLINVAR_PAREN_RE)
  if (paren) {
    const [, acc, geneTok, rest] = paren
    if (isLikelyGeneToken(geneTok)) {
      return {
        gene: normalizeGeneSymbol(geneTok),
        variantText: joinTranscriptAndChange(acc, rest),
      }
    }
  }

  // 2. Colon form: LDLR:c.1234G>A (p.Arg412Gln) (must not be an accession like NM_...:c....)
  const geneColon = trimmed.match(GENE_COLON_CHANGE_RE)
  if (geneColon && isLikelyGeneToken(geneColon[1])) {
    return {
      gene: normalizeGeneSymbol(geneColon[1]),
      variantText: geneColon[2].trim(),
    }
  }

  const tokens = trimmed.split(' ')

  // 3. Transcript first, space-separated: NM_000492.4 CFTR c.1521_1523del ...
  if (tokens.length >= 3) {
    const firstClean = tokens[0].replace(/:$/, '')
    if (ACCESSION_ONLY_RE.test(firstClean) && isLikelyGeneToken(tokens[1])) {
      const rest = tokens.slice(2).join(' ')
      if (CHANGE_START_RE.test(rest)) {
        return {
          gene: normalizeGeneSymbol(tokens[1]),
          variantText: joinTranscriptAndChange(firstClean, rest),
        }
      }
    }
  }

  // 4. Gene first + transcript + change: CFTR NM_000492.4 c.1521_1523del OR CFTR NM_000492.4:c.1521_1523del
  if (tokens.length >= 2 && isLikelyGeneToken(tokens[0])) {
    const secondAcc = tokens[1].match(ACCESSION_PREFIX_RE)
    if (secondAcc) {
      const [, acc, inlineChange] = secondAcc
      const tail = tokens.slice(2).join(' ')
      const combinedChange = [inlineChange, tail].filter(Boolean).join(' ')
      return {
        gene: normalizeGeneSymbol(tokens[0]),
        variantText: joinTranscriptAndChange(acc, combinedChange),
      }
    }

    // 5. Gene first + recognizable change: LDLR c.1234G>A (p.Arg412Gln), HBB rs334, MT-TL1 m.3243A>G
    const rest = tokens.slice(1).join(' ')
    if (CHANGE_START_RE.test(rest)) {
      return {
        gene: normalizeGeneSymbol(tokens[0]),
        variantText: rest,
      }
    }
  }

  // 6. Bare gene symbol alone: CFTR, HLA-B, MT-TL1
  if (tokens.length === 1 && isLikelyGeneToken(tokens[0])) {
    return {
      gene: normalizeGeneSymbol(tokens[0]),
      variantText: '',
    }
  }

  // 7. Fallback: keep the entire paste intact in the change box instead of guessing or dropping it.
  return { gene: '', variantText: trimmed }
}

export function labelFor<T extends string>(
  options: readonly { value: T; label: string }[],
  value: T | undefined,
  fallback = 'Unknown',
): string {
  if (!value) return fallback
  return options.find(o => o.value === value)?.label ?? fallback
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isValidIsoCalendarDate(s: string): boolean {
  if (!ISO_DATE_RE.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export function validateVariantDraft(draft: Partial<GeneticVariantEntry>): string[] {
  const errors: string[] = []
  if (!draft.gene || !normalizeGeneSymbol(draft.gene)) {
    errors.push('Gene symbol is required (for example, CFTR or HBB).')
  }
  if (draft.scope === 'family' && !draft.relationship) {
    errors.push('Select a biological relationship for a family variant.')
  }
  if (draft.classificationDate && !isValidIsoCalendarDate(draft.classificationDate)) {
    errors.push('Classification date must be a real YYYY-MM-DD calendar date.')
  }
  if (draft.wgsRuns !== undefined) {
    if (
      typeof draft.wgsRuns !== 'number' ||
      !Number.isInteger(draft.wgsRuns) ||
      draft.wgsRuns < 1 ||
      draft.wgsRuns > 99
    ) {
      errors.push('Whole-genome run count must be a whole number between 1 and 99.')
    }
  }
  if (draft.vafOrHeteroplasmyPct !== undefined) {
    if (
      typeof draft.vafOrHeteroplasmyPct !== 'number' ||
      !Number.isFinite(draft.vafOrHeteroplasmyPct) ||
      draft.vafOrHeteroplasmyPct < 0 ||
      draft.vafOrHeteroplasmyPct > 100
    ) {
      errors.push('VAF / heteroplasmy percentage must be between 0 and 100.')
    }
  }
  return errors
}

/**
 * Plain-English summary of how a variant is known — no numeric score,
 * no "unverified" stamp, none of the sources ranked over another.
 * Example: "5 whole genomes at 30x, looked at reads in IGV, passed down in the family"
 */
export function formatEvidenceSummary(v: Pick<GeneticVariantEntry, 'evidenceTypes' | 'wgsRuns' | 'wgsDepth'>): string {
  const types = v.evidenceTypes ?? []
  if (types.length === 0) return ''
  const phrases: string[] = []

  if (types.includes('wgs')) {
    const runs = v.wgsRuns && v.wgsRuns >= 1 ? v.wgsRuns : undefined
    const depth = v.wgsDepth?.trim()
    let wgsPhrase = runs ? `${runs} whole ${runs === 1 ? 'genome' : 'genomes'}` : 'whole genome'
    if (depth) wgsPhrase += ` at ${depth}`
    phrases.push(wgsPhrase)
  }
  if (types.includes('exome')) phrases.push('whole exome')
  if (types.includes('clinical-lab')) phrases.push('clinical lab')
  if (types.includes('snp-chip')) phrases.push('SNP chip (chips are often wrong about rare variants — worth checking another way before you worry)')
  if (types.includes('igv-reads')) phrases.push('looked at reads in IGV')
  if (types.includes('multi-sample')) phrases.push('seen in multiple sample types')
  if (types.includes('family-segregation')) phrases.push('passed down in the family')
  if (types.includes('possible-mosaic')) phrases.push('possibly mosaic')
  if (types.includes('possible-artifact')) phrases.push('possible annotation or alignment artifact')

  if (phrases.length === 0) return ''
  return phrases[0].charAt(0).toUpperCase() + phrases[0].slice(1) + (phrases.length > 1 ? `, ${phrases.slice(1).join(', ')}` : '')
}

/**
 * Flag older VUS or unclassified results (default >2 years old) as worth
 * checking for reclassification.
 */
export function isClassificationStale(
  classification: VariantClassification | undefined,
  classificationDate?: string,
  referenceDateIso?: string,
  yearsThreshold = 2,
): boolean {
  if (classification !== 'vus' && classification !== 'unclassified') return false
  if (!classificationDate || !ISO_DATE_RE.test(classificationDate)) return false
  const classifiedMs = new Date(`${classificationDate}T12:00:00`).getTime()
  const refMs = referenceDateIso
    ? new Date(`${referenceDateIso}T12:00:00`).getTime()
    : Date.now()
  if (!Number.isFinite(classifiedMs) || !Number.isFinite(refMs)) return false
  const diffDays = (refMs - classifiedMs) / (1000 * 60 * 60 * 24)
  return diffDays >= yearsThreshold * 365
}

/** Concise one-line clinical summary (never uses "just a carrier" or "unverified"). */
export function formatVariantSummary(v: GeneticVariantEntry): string {
  const parts: string[] = [v.variantText ? `${v.gene} ${v.variantText}` : v.gene]
  if (v.zygosity && v.zygosity !== 'unknown') {
    parts.push(labelFor(ZYGOSITY_OPTIONS, v.zygosity))
  }
  if (v.vafOrHeteroplasmyPct !== undefined) {
    parts.push(`${v.vafOrHeteroplasmyPct}% VAF/heteroplasmy`)
  }
  if (v.classification && v.classification !== 'unclassified') {
    const cls = CLASSIFICATION_OPTIONS.find(o => o.value === v.classification)?.short ?? v.classification
    const by = v.classifiedBy && v.classifiedBy !== 'unknown'
      ? CLASSIFIED_BY_OPTIONS.find(o => o.value === v.classifiedBy)?.short
      : ''
    const detail = [by, v.classificationDate].filter(Boolean).join(', ')
    parts.push(detail ? `${cls} (${detail})` : cls)
  }
  const ev = formatEvidenceSummary(v)
  if (ev) parts.push(ev)
  if (v.scope === 'family' && v.relationship) {
    parts.push(`Relative: ${labelFor(RELATIONSHIP_OPTIONS, v.relationship)}`)
  }
  return parts.join(' · ')
}
