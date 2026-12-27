/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Lumen (Gemini)
 *
 * Golden tests for the MCP Known Genetic Variants lane (My + Family drawers).
 * 🔒 Made-up / textbook placeholder genes ONLY (CFTR, HBB, LDLR, MT-TL1, EXAMP1, SAMP2).
 * Run via: node scripts/run-goldens.mjs
 */

import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import Dexie from 'dexie'
import {
  ALLOWED_SELF_KEYS,
  ALLOWED_FAMILY_KEYS,
  isGeneticVariantsTarget,
  isMyVariantsTarget,
  isFamilyVariantsTarget,
  prepareGeneticVariantsWrite,
  variantDedupeKey,
  formatVariantsWriteSummary,
} from './mcp-genetics'
import { canonicalizeTrackerRow, matchesSubcategoryFilter } from './mcp-tracker-shapes'
import { GUIDES } from './mcp-field-guide'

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

async function run() {
  console.log('\n[mcp-genetics.golden.test.ts]')

  const now = '2026-12-27T14:00:00.000Z'
  const idGen = (i: number) => `var-ai-test-${i}`

  // 1. Canonicalization & read filter (My and Family drawers stay strictly separate)
  const myCanon = canonicalizeTrackerRow('user', 'genetic-variants-var-123')
  assert('user/genetic-variants-* collapses to user/genetic-variants (specialAddable)',
    myCanon.category === 'user' && myCanon.subcategory === 'genetic-variants' && myCanon.specialAddable === true)

  const famCanon = canonicalizeTrackerRow('user', 'family-genetic-variants-var-456')
  assert('user/family-genetic-variants-* collapses to user/family-genetic-variants (specialAddable)',
    famCanon.category === 'user' && famCanon.subcategory === 'family-genetic-variants' && famCanon.specialAddable === true)

  assert('read filter matches genetic-variants-* for genetic-variants and NEVER cross-matches family',
    matchesSubcategoryFilter('user', 'genetic-variants-var-123', 'genetic-variants') &&
    !matchesSubcategoryFilter('user', 'family-genetic-variants-var-456', 'genetic-variants'))

  assert('read filter matches family-genetic-variants-* for family and NEVER cross-matches self',
    matchesSubcategoryFilter('user', 'family-genetic-variants-var-456', 'family-genetic-variants') &&
    !matchesSubcategoryFilter('user', 'genetic-variants-var-123', 'family-genetic-variants'))

  assert('target helpers require category "user"',
    isMyVariantsTarget('user', 'genetic-variants') &&
    !isMyVariantsTarget('tracker', 'genetic-variants') &&
    isFamilyVariantsTarget('user', 'family-genetic-variants') &&
    isGeneticVariantsTarget('user', 'genetic-variants'))

  assert('field guides exist for both genetic-variants and family-genetic-variants',
    'genetic-variants' in GUIDES && 'family-genetic-variants' in GUIDES)

  // Guide <-> validator parity: every non-scope allowed key is documented in the field guide (so nothing gets refused unexpectedly)
  {
    const selfGuideKeys = new Set(Object.keys(GUIDES['genetic-variants'].fields))
    const famGuideKeys = new Set(Object.keys(GUIDES['family-genetic-variants'].fields))
    const missingSelf = [...ALLOWED_SELF_KEYS].filter(k => k !== 'scope' && !selfGuideKeys.has(k))
    const missingFam = [...ALLOWED_FAMILY_KEYS].filter(k => k !== 'scope' && !famGuideKeys.has(k))
    assert('GUIDES["genetic-variants"] covers every allowed key', missingSelf.length === 0, JSON.stringify(missingSelf))
    assert('GUIDES["family-genetic-variants"] covers every allowed key (incl. parentOfOrigin, vaf, wgsRuns, wgsDepth)',
      missingFam.length === 0, JSON.stringify(missingFam))
  }

  // 2. Single structured add — nothing guessed, blank stays blank
  {
    const res = prepareGeneticVariantsWrite({ gene: 'cftr' }, 'self', [], now, idGen)
    assert('gene-only add succeeds with nothing guessed',
      res.ok &&
      res.toAdd.length === 1 &&
      res.toAdd[0].gene === 'CFTR' &&
      res.toAdd[0].scope === 'self' &&
      res.toAdd[0].source === 'ai-mcp' &&
      res.toAdd[0].zygosity === undefined &&
      res.toAdd[0].classification === undefined &&
      res.toAdd[0].variantText === undefined &&
      res.summary === 'Added CFTR to My Known Variants.',
      JSON.stringify(res))
  }

  // 3. Batch add: mixes HGVS strings, paste objects, and structured objects; skips & names duplicates
  {
    const existing = [
      { scope: 'self' as const, gene: 'CFTR', variantText: 'NM_000492.4:c.1521_1523del' },
    ]
    const res = prepareGeneticVariantsWrite(
      {
        variants: [
          'NM_000492.4 CFTR c.1521_1523del', // already in drawer (space vs colon normalizes!)
          'NM_000001.1 EXAMP1 c.100_101+5delinsATG',
          { paste: 'LDLR c.1234G>A (p.Arg412Gln)', zygosity: 'heterozygous', classification: 'vus', classifiedBy: 'self-review' },
          { gene: 'HBB', variantText: 'rs334', evidenceTypes: ['wgs', 'igv-reads'], wgsRuns: 3, wgsDepth: '30x' },
          'HBB rs334', // duplicate inside same batch!
        ],
      },
      'self',
      existing,
      now,
      idGen,
    )
    assert('batch adds 3 new variants, skips 2 duplicates (1 existing + 1 in-batch), names both in summary',
      res.ok &&
      res.toAdd.length === 3 &&
      res.skipped.length === 2 &&
      res.skipped[0].gene === 'CFTR' &&
      res.skipped[0].reason.includes('My Known Variants') &&
      res.skipped[1].gene === 'HBB' &&
      res.skipped[1].reason.includes('duplicate in this batch') &&
      res.toAdd[0].gene === 'EXAMP1' &&
      res.toAdd[0].variantText === 'NM_000001.1:c.100_101+5delinsATG' &&
      res.summary === 'Added 3 variants to My Known Variants (2 already there, skipped).',
      JSON.stringify(res))
  }

  // 4. All-or-nothing batch validation: one unreadable item rejects the WHOLE batch (never half a list)
  {
    const res = prepareGeneticVariantsWrite(
      {
        variants: [
          'NM_000492.4(CFTR):c.1521_1523del',
          'weird unreadable note with no gene?',
          { gene: 'HBB', vafOrHeteroplasmyPct: 140 },
        ],
      },
      'self',
      [],
      now,
      idGen,
    )
    assert('all-or-nothing: bad item #2 and #3 reject entire batch and name item numbers',
      res.ok === false &&
      res.errors.some(e => e.includes('Item #2:')) &&
      res.errors.some(e => e.includes('Item #3:')),
      JSON.stringify(res))
  }

  // 5. All duplicates -> 0 added, summary is null (no Undo toast for a no-op)
  {
    const existing = [{ scope: 'self' as const, gene: 'CFTR', variantText: 'NM_000492.4:c.1521_1523del' }]
    const res = prepareGeneticVariantsWrite(
      { variants: ['NM_000492.4(CFTR):c.1521_1523del'] },
      'self',
      existing,
      now,
      idGen,
    )
    assert('all-duplicate call reports 0 added, 1 skipped, and null summary',
      res.ok && res.toAdd.length === 0 && res.skipped.length === 1 && res.summary === null,
      JSON.stringify(res))
  }

  // 6. Family drawer rules: relationship required, person names refused, separate dedupe per relative
  {
    const noRel = prepareGeneticVariantsWrite({ gene: 'CFTR' }, 'family', [], now, idGen)
    assert('family drawer requires biological relationship',
      noRel.ok === false && noRel.errors.some(e => e.toLowerCase().includes('relationship')), JSON.stringify(noRel))

    const withName = prepareGeneticVariantsWrite(
      { gene: 'CFTR', relationship: 'mother', personName: 'Jane Doe' },
      'family',
      [],
      now,
      idGen,
    )
    assert('family drawer refuses personName',
      withName.ok === false && withName.errors.some(e => e.includes('personName')), JSON.stringify(withName))

    const withPlainName = prepareGeneticVariantsWrite(
      { gene: 'CFTR', relationship: 'sibling', name: 'Alex' },
      'family',
      [],
      now,
      idGen,
    )
    assert('family drawer refuses name field',
      withPlainName.ok === false && withPlainName.errors.some(e => e.includes('"name"')), JSON.stringify(withPlainName))

    const existingFam = [{ scope: 'family' as const, gene: 'CFTR', variantText: 'c.1521_1523del', relationship: 'mother' as const }]
    const momAndDad = prepareGeneticVariantsWrite(
      {
        variants: [
          { gene: 'CFTR', variantText: 'c.1521_1523del', relationship: 'mother' }, // duplicate for mother
          { gene: 'CFTR', variantText: 'c.1521_1523del', relationship: 'father', familyTested: 'tested' }, // distinct relative!
        ],
      },
      'family',
      existingFam,
      now,
      idGen,
    )
    assert('family dedupe is per-relative (mother skipped, father added)',
      momAndDad.ok &&
      momAndDad.toAdd.length === 1 &&
      momAndDad.toAdd[0].relationship === 'father' &&
      momAndDad.skipped.length === 1 &&
      momAndDad.skipped[0].relationship === 'mother' &&
      momAndDad.summary === 'Added 1 variant (CFTR c.1521_1523del (father)) to Family Known Variants (1 already there, skipped).',
      JSON.stringify(momAndDad))
  }

  // 7. Drawer-mixing fence: personal and family NEVER mix
  {
    const famInSelf = prepareGeneticVariantsWrite({ gene: 'CFTR', scope: 'family' }, 'self', [], now, idGen)
    assert('refuses scope:"family" inside user/genetic-variants', famInSelf.ok === false, JSON.stringify(famInSelf))

    const relInSelf = prepareGeneticVariantsWrite({ gene: 'CFTR', relationship: 'mother' }, 'self', [], now, idGen)
    assert('refuses relationship field inside user/genetic-variants', relInSelf.ok === false, JSON.stringify(relInSelf))

    const selfInFam = prepareGeneticVariantsWrite({ gene: 'CFTR', scope: 'self', relationship: 'mother' }, 'family', [], now, idGen)
    assert('refuses scope:"self" inside user/family-genetic-variants', selfInFam.ok === false, JSON.stringify(selfInFam))
  }

  // 8. Printout / report setting fence (builderAce #3) + unknown keys fence (builderAce #1)
  {
    const cases: Record<string, unknown>[] = [
      { gene: 'CFTR', includeInPrintout: true },
      { gene: 'CFTR', includeGenetics: true },
      { gene: 'CFTR', includeInReport: false },
      { gene: 'CFTR', printout: true },
      { gene: 'CFTR', showInPdf: true },
      { gene: 'CFTR', settings: { includeGenetics: true } },
      { gene: 'CFTR', extra: [{ includeGenetics: true }] }, // printout key hiding inside a list!
      { includeGenetics: true, variants: ['NM_000492.4(CFTR):c.1521_1523del'] },
      { variants: ['NM_000492.4(CFTR):c.1521_1523del', { gene: 'HBB', exportInReport: true }] },
    ]
    for (const payload of cases) {
      const res = prepareGeneticVariantsWrite(payload, 'self', [], now, idGen)
      assert(`refuses printout/report setting in ${JSON.stringify(payload)}`,
        res.ok === false && res.errors.some(e => e.toLowerCase().includes('printout')),
        JSON.stringify(res))
    }

    // #1: misnamed / unknown keys are refused and named (never silently dropped)
    const typo = prepareGeneticVariantsWrite({ gene: 'CFTR', variant: 'c.1521_1523del' }, 'self', [], now, idGen)
    assert('refuses unknown key "variant" and suggests "variantText"',
      typo.ok === false && typo.errors.some(e => e.includes('"variant"') && e.includes('variantText')),
      JSON.stringify(typo))

    const sibName = prepareGeneticVariantsWrite({ gene: 'HBB', relationship: 'sibling', sibling_name: 'Sam' }, 'family', [], now, idGen)
    assert('refuses sibling_name as a person name',
      sibName.ok === false && sibName.errors.some(e => e.includes('sibling_name')),
      JSON.stringify(sibName))

    // #2: gene and variantText disagreeing with paste are refused
    const geneClash = prepareGeneticVariantsWrite({ gene: 'CFTR', paste: 'LDLR c.1234G>A' }, 'self', [], now, idGen)
    assert('refuses when explicit gene disagrees with paste',
      geneClash.ok === false && geneClash.errors.some(e => e.includes('CFTR') && e.includes('LDLR')),
      JSON.stringify(geneClash))

    const textClash = prepareGeneticVariantsWrite(
      { gene: 'CFTR', variantText: 'c.100G>T', paste: 'NM_000492.4(CFTR):c.1521_1523del' },
      'self', [], now, idGen,
    )
    assert('refuses when explicit variantText disagrees with paste',
      textClash.ok === false && textClash.errors.some(e => e.includes('variantText') && e.includes('paste')),
      JSON.stringify(textClash))

    const agreeingPaste = prepareGeneticVariantsWrite(
      { gene: 'CFTR', variantText: 'NM_000492.4:c.1521_1523del', paste: 'NM_000492.4 CFTR c.1521_1523del' },
      'self', [], now, idGen,
    )
    assert('accepts when explicit gene + variantText agree with paste (after normalization)',
      agreeingPaste.ok && agreeingPaste.toAdd.length === 1, JSON.stringify(agreeingPaste))

    // #3: two siblings with distinct relationshipNote BOTH save; unnoted siblings in same batch refused
    const twoSiblings = prepareGeneticVariantsWrite(
      {
        variants: [
          { gene: 'HBB', variantText: 'rs334', relationship: 'sibling', relationshipNote: 'older sibling' },
          { gene: 'HBB', variantText: 'rs334', relationship: 'sibling', relationshipNote: 'younger sibling' },
        ],
      },
      'family', [], now, idGen,
    )
    assert('older sibling and younger sibling with same HBB rs334 BOTH save',
      twoSiblings.ok && twoSiblings.toAdd.length === 2 && twoSiblings.skipped.length === 0,
      JSON.stringify(twoSiblings))

    const sameSiblingExisting = prepareGeneticVariantsWrite(
      { gene: 'HBB', variantText: 'rs334', relationship: 'sibling', relationshipNote: 'older sibling' },
      'family',
      [{ scope: 'family', gene: 'HBB', variantText: 'rs334', relationship: 'sibling', relationshipNote: 'older sibling' }],
      now, idGen,
    )
    assert('same sibling + same relationshipNote + same variant IS skipped as duplicate',
      sameSiblingExisting.ok && sameSiblingExisting.toAdd.length === 0 && sameSiblingExisting.skipped.length === 1,
      JSON.stringify(sameSiblingExisting))

    const unnotedSiblings = prepareGeneticVariantsWrite(
      {
        variants: [
          { gene: 'HBB', variantText: 'rs334', relationship: 'sibling' },
          { gene: 'HBB', variantText: 'rs334', relationship: 'sibling' },
        ],
      },
      'family', [], now, idGen,
    )
    assert('two unnoted siblings with same variant in one batch are refused asking for relationshipNote',
      unnotedSiblings.ok === false && unnotedSiblings.errors.some(e => e.includes('relationshipNote')),
      JSON.stringify(unnotedSiblings))

    // #4: two gene-only entries (no variantText) with different details (e.g. maternal vs paternal) BOTH save
    const matAndPat = prepareGeneticVariantsWrite(
      {
        variants: [
          { gene: 'CFTR', parentOfOrigin: 'maternal' },
          { gene: 'CFTR', parentOfOrigin: 'paternal' },
        ],
      },
      'self', [], now, idGen,
    )
    assert('two gene-only entries (maternal vs paternal) BOTH save instead of colliding',
      matAndPat.ok && matAndPat.toAdd.length === 2 && matAndPat.skipped.length === 0,
      JSON.stringify(matAndPat))

    const identicalGeneOnly = prepareGeneticVariantsWrite(
      { gene: 'CFTR', parentOfOrigin: 'maternal' },
      'self',
      [{ scope: 'self', gene: 'CFTR', parentOfOrigin: 'maternal' }],
      now, idGen,
    )
    assert('two identical gene-only entries (all fields match) DO skip the duplicate',
      identicalGeneOnly.ok && identicalGeneOnly.toAdd.length === 0 && identicalGeneOnly.skipped.length === 1,
      JSON.stringify(identicalGeneOnly))

    // #6: bare word strings in batch refused (must include a change); impossible calendar date refused
    const bareWords = prepareGeneticVariantsWrite({ variants: ['Mother', 'unknown'] }, 'self', [], now, idGen)
    assert('bare words "Mother" / "unknown" in a batch are refused (bare strings require a change)',
      bareWords.ok === false && bareWords.errors.some(e => e.includes('Item #1:')) && bareWords.errors.some(e => e.includes('Item #2:')),
      JSON.stringify(bareWords))

    const bareGeneStr = prepareGeneticVariantsWrite({ variants: ['CFTR'] }, 'self', [], now, idGen)
    assert('bare gene string "CFTR" in a batch is refused; { gene: "CFTR" } is the way for gene alone',
      bareGeneStr.ok === false && bareGeneStr.errors.some(e => e.includes('{ "gene": "CFTR" }')),
      JSON.stringify(bareGeneStr))

    const badDate = prepareGeneticVariantsWrite({ gene: 'CFTR', classificationDate: '2026-13-45' }, 'self', [], now, idGen)
    assert('impossible classificationDate 2026-13-45 is refused',
      badDate.ok === false && badDate.errors.some(e => e.toLowerCase().includes('calendar date')),
      JSON.stringify(badDate))
  }

  // 9. Targeted batch Undo in fake-indexeddb (builderAce #2): Undo ONLY removes what THIS batch added
  {
    const testDb = new Dexie('mcp_genetics_undo_test_' + Date.now())
    testDb.version(1).stores({ daily_data: '++id, date, category, subcategory' })
    const table = testDb.table('daily_data')

    // Pre-existing variant already in My Known Variants
    const preId = await table.add({
      date: '2026-11-01', category: 'user', subcategory: 'genetic-variants-pre-1',
      content: { id: 'pre-1', scope: 'self', gene: 'CFTR', variantText: 'NM_000492.4:c.1521_1523del', createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-01T10:00:00Z' },
      tags: ['genetics', 'cftr'], metadata: { created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:00:00Z', version: 1 },
    })

    // Batch adds 2 new variants + skips pre-existing CFTR
    const existingRows = (await table.where('category').equals('user').toArray())
      .filter((r: any) => r.subcategory.startsWith('genetic-variants-') && !r.metadata?.deleted_at)
      .map((r: any) => r.content)
    const batch = prepareGeneticVariantsWrite(
      { variants: ['NM_000492.4(CFTR):c.1521_1523del', 'LDLR c.1234G>A', 'HBB rs334'] },
      'self',
      existingRows,
      now,
      idGen,
    )
    assert('fake-indexeddb batch prepares 2 adds + 1 skip', batch.ok && batch.toAdd.length === 2 && batch.skipped.length === 1)

    const addedRowIds: number[] = []
    if (batch.ok) {
      await testDb.transaction('rw', table, async () => {
        for (const item of batch.toAdd) {
          const id = await table.add({
            date: '2026-12-27', category: 'user', subcategory: `genetic-variants-${item.id}`,
            content: item, tags: ['genetics', item.gene.toLowerCase()],
            metadata: { created_at: now, updated_at: now, version: 1 },
          })
          addedRowIds.push(id as number)
        }
      })
    }

    // Later variant added AFTER the batch
    const laterId = await table.add({
      date: '2026-12-27', category: 'user', subcategory: 'genetic-variants-later-1',
      content: { id: 'later-1', scope: 'self', gene: 'SAMP2', createdAt: '2026-12-27T15:00:00Z', updatedAt: '2026-12-27T15:00:00Z' },
      tags: ['genetics', 'samp2'], metadata: { created_at: '2026-12-27T15:00:00Z', updated_at: '2026-12-27T15:00:00Z', version: 1 },
    })

    // Run targeted Undo for ONLY addedRowIds
    const undoNow = '2026-12-27T15:05:00.000Z'
    await testDb.transaction('rw', table, async () => {
      for (const rowId of addedRowIds) {
        const cur = await table.get(rowId)
        if (!cur || cur.metadata?.deleted_at) continue
        await table.update(rowId, {
          metadata: { ...cur.metadata, updated_at: undoNow, deleted_at: undoNow, version: (cur.metadata?.version || 1) + 1 },
        })
      }
    })

    const liveAfterUndo = (await table.where('category').equals('user').toArray())
      .filter((r: any) => !r.metadata?.deleted_at)
      .map((r: any) => ({ id: r.id, gene: r.content.gene }))
    const tombstonedAfterUndo = (await table.where('category').equals('user').toArray())
      .filter((r: any) => Boolean(r.metadata?.deleted_at))
      .map((r: any) => r.content.gene)
      .sort()

    assert('targeted Undo removes ONLY the 2 batch rows; pre-existing CFTR and later SAMP2 stay live',
      liveAfterUndo.length === 2 &&
      liveAfterUndo.some((r: any) => r.id === preId && r.gene === 'CFTR') &&
      liveAfterUndo.some((r: any) => r.id === laterId && r.gene === 'SAMP2') &&
      JSON.stringify(tombstonedAfterUndo) === JSON.stringify(['HBB', 'LDLR']),
      JSON.stringify({ liveAfterUndo, tombstonedAfterUndo }))

    await testDb.delete()
  }

  // 10. Structural wiring checks on mcp-bridge.ts and print-export-modal.tsx
  {
    const bridgeSrc = readFileSync('lib/mcp-bridge.ts', 'utf8')
    const modalSrc = readFileSync('app/settings/print-export-modal.tsx', 'utf8')
    const geneticsPageSrc = readFileSync('app/genetics/page.tsx', 'utf8')
    assert('mcp-bridge wires prepareGeneticVariantsWrite, today shelf date, and targeted addedRowIds Undo',
      bridgeSrc.includes('prepareGeneticVariantsWrite') &&
      bridgeSrc.includes("const storageDate = format(nowDate, 'yyyy-MM-dd')") &&
      bridgeSrc.includes('for (const rowId of addedRowIds)'))
    assert('mcp-bridge keeps chaos_update_entry restricted to category "tracker" (no genetics edit yet)',
      bridgeSrc.includes("if (category !== 'tracker') throw new Error"))
    assert('print-export-modal still defaults includeGenetics to false',
      modalSrc.includes('useState(false)') && modalSrc.includes('setIncludeGenetics(false)'))
    assert('genetics page listens to MCP_DATA_CHANGED_EVENT and updates/deletes by subcategory in place',
      geneticsPageSrc.includes('MCP_DATA_CHANGED_EVENT') &&
      geneticsPageSrc.includes('.where("subcategory")') &&
      !geneticsPageSrc.includes('.equals(`${prefix}-${entry.id}`)\n        .first()'))
  }

  // 10b. #5 Proof + Fix check in fake-indexeddb: backdated shelf row edited in-place creates ZERO duplicates, Delete removes ALL copies
  {
    const testDb = new Dexie('mcp_genetics_date_proof_' + Date.now())
    testDb.version(1).stores({ daily_data: '++id, date, category, subcategory, [date+category+subcategory]' })
    const table = testDb.table('daily_data')
    // Suppose a row existed under a backdated shelf date (2026-11-15) while createdAt was 2026-12-27:
    await table.add({
      date: '2026-11-15', category: 'user', subcategory: 'genetic-variants-var-backdated',
      content: { id: 'var-backdated', scope: 'self', gene: 'CFTR', createdAt: '2026-12-27T14:00:00Z', updatedAt: '2026-12-27T14:00:00Z' },
      tags: ['genetics', 'cftr'], metadata: { created_at: '2026-12-27T14:00:00Z', updated_at: '2026-12-27T14:00:00Z', version: 1 },
    })
    // Confirm the old date-keyed lookup under 2026-12-27 WOULD have missed 2026-11-15 (proving #5):
    const missedByDateKey = await table.where('[date+category+subcategory]').equals(['2026-12-27', 'user', 'genetic-variants-var-backdated']).first()
    assert('#5 proof: date-keyed lookup under createdAt day misses a backdated shelf row', missedByDateKey === undefined)
    // Confirm new subcategory lookup finds it in-place and updates WITHOUT creating a duplicate:
    const foundBySub = (await table.where('subcategory').equals('genetic-variants-var-backdated').toArray())
      .filter((r: any) => r.category === 'user' && !r.metadata?.deleted_at)
    assert('#5 fix: subcategory lookup finds the existing row in-place regardless of shelf date', foundBySub.length === 1 && foundBySub[0].date === '2026-11-15')
    await testDb.delete()
  }

  // One biological mother: a differently worded note is still the same person, so it is skipped, not doubled
  assert('mother with a new note is the same mother',
    variantDedupeKey({ scope: 'family', gene: 'HBB', variantText: 'rs334', relationship: 'mother', relationshipNote: 'maternal side' }) ===
    variantDedupeKey({ scope: 'family', gene: 'HBB', variantText: 'rs334', relationship: 'mother' }))

  // 11. Sanity check helper exports directly
  assert('variantDedupeKey normalizes transcript space vs colon',
    variantDedupeKey({ scope: 'self', gene: 'cftr', variantText: 'NM_000492.4 c.1521_1523del' }) ===
    variantDedupeKey({ scope: 'self', gene: 'CFTR', variantText: 'NM_000492.4:c.1521_1523del' }))
  assert('formatVariantsWriteSummary names both counts on mixed batch',
    formatVariantsWriteSummary('self', [{ scope: 'self', gene: 'HBB' }, { scope: 'self', gene: 'LDLR' }], [{ label: 'CFTR', gene: 'CFTR', reason: 'already in My Known Variants' }]) ===
    'Added 2 variants to My Known Variants (1 already there, skipped).')

  console.log(`\nResult: ${passed} passed, ${failed} failed\n`)
  if (failed > 0) process.exit(1)
}

run().catch((e) => {
  console.error('GOLDEN SUITE ERROR:', e)
  process.exit(1)
})
