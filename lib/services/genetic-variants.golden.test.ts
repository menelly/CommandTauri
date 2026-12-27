/*
 * Golden tests for Known Genetic Variants (My Known Variants & Family Known Variants).
 * Run via: node scripts/run-goldens.mjs
 */

import {
  ZYGOSITY_OPTIONS,
  CLASSIFICATION_OPTIONS,
  CLASSIFIED_BY_OPTIONS,
  EVIDENCE_OPTIONS,
  normalizeGeneSymbol,
  parseVariantPaste,
  validateVariantDraft,
  formatEvidenceSummary,
  isClassificationStale,
  formatVariantSummary,
  type GeneticVariantEntry,
} from '../genetics/variant-types'

let passed = 0
let failed = 0

function assert(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++
    console.log(`  PASS: ${name}`)
  } else {
    failed++
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

console.log('\n[genetic-variants.golden.test.ts]')

// 1. Gene normalization
assert('normalizes lowercase and spaces in gene symbol', normalizeGeneSymbol(' cftr ') === 'CFTR')
assert('preserves hyphenated gene symbol', normalizeGeneSymbol('hla-b') === 'HLA-B')

// 2. Never uses "just a carrier" or "unverified" anywhere
const allLabels = [
  ...ZYGOSITY_OPTIONS.map(o => o.label),
  ...CLASSIFICATION_OPTIONS.map(o => o.label),
  ...CLASSIFIED_BY_OPTIONS.map(o => o.label),
  ...EVIDENCE_OPTIONS.map(o => o.label),
].join(' ').toLowerCase()
assert('labels never say "just a carrier"', !allLabels.includes('just a carrier'))
assert('labels never stamp "unverified"', !allLabels.includes('unverified'))
assert('classifiedBy includes self-review as equal citizen', CLASSIFIED_BY_OPTIONS.some(o => o.value === 'self-review'))

// 3. Draft validation (only gene is required for self; relationship also required for family)
assert('rejects missing gene', validateVariantDraft({ scope: 'self' }).length === 1)
assert('gene alone is valid for self variant', validateVariantDraft({ scope: 'self', gene: 'CFTR' }).length === 0)
assert('family scope requires relationship', validateVariantDraft({ scope: 'family', gene: 'CFTR' }).some(e => e.includes('relationship')))
assert('rejects invalid classification date format', validateVariantDraft({ scope: 'self', gene: 'HBB', classificationDate: '12/24/2026' }).length === 1)
assert('rejects impossible calendar date 2026-13-45', validateVariantDraft({ scope: 'self', gene: 'HBB', classificationDate: '2026-13-45' }).length === 1)
assert('rejects non-leap-year 2026-02-29', validateVariantDraft({ scope: 'self', gene: 'HBB', classificationDate: '2026-02-29' }).length === 1)
assert('accepts leap-year 2024-02-29', validateVariantDraft({ scope: 'self', gene: 'HBB', classificationDate: '2024-02-29' }).length === 0)
assert('rejects VAF > 100', validateVariantDraft({ scope: 'self', gene: 'HBB', vafOrHeteroplasmyPct: 120 }).length === 1)
assert('rejects non-integer WGS runs', validateVariantDraft({ scope: 'self', gene: 'HBB', wgsRuns: 2.5 }).length === 1)
assert('accepts valid self draft with WGS runs and VAF', validateVariantDraft({ scope: 'self', gene: 'HBB', classificationDate: '2026-06-15', vafOrHeteroplasmyPct: 25, wgsRuns: 5 }).length === 0)
assert('accepts valid family draft', validateVariantDraft({ scope: 'family', gene: 'CFTR', relationship: 'sibling' }).length === 0)

// 4. Plain-English evidence summary
const wgsEv = formatEvidenceSummary({
  evidenceTypes: ['wgs', 'igv-reads', 'family-segregation'],
  wgsRuns: 5,
  wgsDepth: '30x',
})
assert('formats 5 whole genomes at 30x + IGV + family segregation', wgsEv === '5 whole genomes at 30x, looked at reads in IGV, passed down in the family')
const chipEv = formatEvidenceSummary({ evidenceTypes: ['snp-chip'] })
assert('SNP chip notes chips are often wrong about rare variants without "unverified"', chipEv.includes('chips are often wrong about rare variants') && !chipEv.toLowerCase().includes('unverified'))
assert('empty evidence returns empty string', formatEvidenceSummary({ evidenceTypes: [] }) === '')

// 5. Stale VUS reclassification check
assert('VUS classified 3 years ago is flagged stale', isClassificationStale('vus', '2023-01-10', '2026-12-24') === true)
assert('VUS classified 6 months ago is not stale', isClassificationStale('vus', '2026-06-10', '2026-12-24') === false)
assert('Pathogenic classified 5 years ago is not flagged as stale VUS', isClassificationStale('pathogenic', '2021-01-10', '2026-12-24') === false)
assert('missing date is never flagged stale', isClassificationStale('vus', undefined, '2026-12-24') === false)

// 6. Clinical summary formatting
const sample: GeneticVariantEntry = {
  id: 'var-1',
  scope: 'self',
  gene: 'LDLR',
  variantText: 'c.1234G>A (p.Arg412Gln)',
  zygosity: 'heterozygous',
  classification: 'likely-pathogenic',
  classifiedBy: 'self-review',
  classificationDate: '2026-03-01',
  evidenceTypes: ['wgs', 'family-segregation'],
  wgsRuns: 5,
  wgsDepth: '30x',
  createdAt: '2026-12-24T12:00:00Z',
  updatedAt: '2026-12-24T12:00:00Z',
}
const summary = formatVariantSummary(sample)
assert('summary includes gene and verbatim variant', summary.includes('LDLR c.1234G>A (p.Arg412Gln)'))
assert('summary includes copies/zygosity', summary.includes('Heterozygous (1 copy)'))
assert('summary includes classifiedBy and date', summary.includes('Likely Pathogenic (my own reading, 2026-03-01)'))
assert('summary includes plain-English evidence', summary.includes('5 whole genomes at 30x, passed down in the family'))
assert('summary never says "just a carrier" or "unverified"', !summary.toLowerCase().includes('just a carrier') && !summary.toLowerCase().includes('unverified'))

// 7. Pasted variant parsing (placeholder/synthetic genes only — keeps transcript intact, never drops unreadable input)
{
  const p1 = parseVariantPaste('NM_000492.4(CFTR):c.1521_1523del (p.Phe508del)')
  assert('parses ClinVar parenthesized NM_(GENE):c. with protein change',
    p1.gene === 'CFTR' && p1.variantText === 'NM_000492.4:c.1521_1523del (p.Phe508del)', JSON.stringify(p1))

  const p2 = parseVariantPaste('NM_000001.1 EXAMP1 c.100_101+5delinsATG')
  assert('parses space-separated transcript + gene + splice delins while keeping transcript',
    p2.gene === 'EXAMP1' && p2.variantText === 'NM_000001.1:c.100_101+5delinsATG', JSON.stringify(p2))

  const p3 = parseVariantPaste('ENST00000003084.11(CFTR):c.1521_1523del')
  assert('parses Ensembl transcript parenthesized format',
    p3.gene === 'CFTR' && p3.variantText === 'ENST00000003084.11:c.1521_1523del', JSON.stringify(p3))

  const p4 = parseVariantPaste('CFTR NM_000492.4 c.1521_1523del')
  assert('parses gene-first with transcript and c. change',
    p4.gene === 'CFTR' && p4.variantText === 'NM_000492.4:c.1521_1523del', JSON.stringify(p4))

  const p5 = parseVariantPaste('CFTR NM_000492.4:c.1521_1523del (p.Phe508del)')
  assert('parses gene-first with colon-joined transcript and protein change',
    p5.gene === 'CFTR' && p5.variantText === 'NM_000492.4:c.1521_1523del (p.Phe508del)', JSON.stringify(p5))

  const p6 = parseVariantPaste('LDLR c.1234G>A (p.Arg412Gln)')
  assert('parses gene + c. + (p.) without transcript',
    p6.gene === 'LDLR' && p6.variantText === 'c.1234G>A (p.Arg412Gln)', JSON.stringify(p6))

  const p7 = parseVariantPaste('LDLR:c.1234G>A')
  assert('parses gene:c. colon shorthand',
    p7.gene === 'LDLR' && p7.variantText === 'c.1234G>A', JSON.stringify(p7))

  const p8 = parseVariantPaste('HBB rs334')
  assert('parses gene + rsID',
    p8.gene === 'HBB' && p8.variantText === 'rs334', JSON.stringify(p8))

  const p9 = parseVariantPaste('mt-tl1 m.3243A>G')
  assert('parses hyphenated mitochondrial gene + m. change',
    p9.gene === 'MT-TL1' && p9.variantText === 'm.3243A>G', JSON.stringify(p9))

  const p10 = parseVariantPaste('  cftr  ')
  assert('parses bare gene alone and normalizes case',
    p10.gene === 'CFTR' && p10.variantText === '', JSON.stringify(p10))

  const p11 = parseVariantPaste('NM_000492.4:c.1521_1523del')
  assert('transcript + change without gene lands whole in change box',
    p11.gene === '' && p11.variantText === 'NM_000492.4:c.1521_1523del', JSON.stringify(p11))

  const p12 = parseVariantPaste('rs334')
  assert('bare rsID lands in change box, not gene',
    p12.gene === '' && p12.variantText === 'rs334', JSON.stringify(p12))

  const p13 = parseVariantPaste('chr7:117559590-117559592 CTT>-')
  assert('genomic coordinate without gene lands whole in change box',
    p13.gene === '' && p13.variantText === 'chr7:117559590-117559592 CTT>-', JSON.stringify(p13))

  const p14 = parseVariantPaste('weird deletion on chromosome 2?')
  assert('unreadable text lands whole in change box instead of disappearing',
    p14.gene === '' && p14.variantText === 'weird deletion on chromosome 2?', JSON.stringify(p14))

  const p15 = parseVariantPaste('   ')
  assert('blank input returns empty fields',
    p15.gene === '' && p15.variantText === '', JSON.stringify(p15))
}

console.log(`\nResult: ${passed} passed, ${failed} failed\n`)
if (failed > 0) process.exit(1)
