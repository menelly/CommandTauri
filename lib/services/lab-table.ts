/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🧪 "NORMAL" IS WHERE THINGS HIDE.
 *
 * The printout used to list only flagged labs. Ren, 2026-12-24: that's exactly where you lose
 * "the BARE EDGE of normal but isn't". A number can sit on the last inch of its range, or slide
 * down three draws in a row, or be one half of a pair that only makes sense together, and every
 * piece of that prints as a separate little green "fine".
 *
 * So every result gets a row, and the row says three things in plain words:
 *   where it sits   "at the very bottom of the range", "near the top"
 *   what it did     the earlier draws, newest first, and "fell each time" when it did
 *   who it's with   TSH next to T4 and T3, ferritin next to iron
 *
 * It describes numbers. It doesn't diagnose, and it never says "normal".
 *
 * PURE: no imports, so the golden suite compiles it as-is.
 */

export interface LabInput {
  date: string
  test_name?: string
  value?: number | null
  value_text?: string
  unit?: string
  reference_low?: number | null
  reference_high?: number | null
  reference_text?: string
  /** Which lab ran it, when the report says. */
  lab?: string
  flag?: string
  is_abnormal?: boolean
}

export interface LabRow {
  group: string
  name: string
  date: string
  result: LabInput
  /** "" when there's nothing to say, never "normal". */
  where: string
  earlier: string
  /** "Highest of 10 results since Feb 2024." when it is one, else "". */
  own: string
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)

/** Same test, however the lab spelled it: "T4, FREE", "Free T4" and "FREE T4" are one test. */
export function labKey(name: string): string {
  const w = words(name).filter(x => !['serum', 'plasma', 'level', 'blood', 'total'].includes(x) || words(name).length === 1)
  const joined = w.join(' ')
  if (/^(tsh|thyroid stimulating hormone|thyrotropin)\b/.test(joined)) return 'tsh'
  // "total" matters for T3 and T4, so it goes back on for those
  const total = words(name).includes('total') && w.some(x => x === 't3' || x === 't4') ? ['total'] : []
  return [...w, ...total].sort().join(' ')
}

/** Results that a doctor reads together. Order inside a group is the order they print in. */
const PARTNERS: { group: string; tests: RegExp[] }[] = [
  { group: 'Thyroid', tests: [/^tsh$/, /\bt4\b/, /\bt3\b/, /thyro(id|globulin|peroxidase)|\btpo\b|\btrab\b/] },
  { group: 'Iron', tests: [/ferritin/, /\biron\b/, /\btibc\b|transferrin/] },
  { group: 'Blood sugar', tests: [/a1c/, /glucose/, /insulin|c peptide|peptide c/] },
  { group: 'Kidney', tests: [/creatinine/, /\begfr\b|\bgfr\b/, /\bbun\b|urea/] },
  { group: 'Liver', tests: [/\balt\b/, /\bast\b/, /alkaline|\balp\b/, /bilirubin/, /\bggt\b/, /albumin/] },
  { group: 'Muscle', tests: [/\bck\b|creatine kinase|\bcpk\b/, /aldolase/] },
  { group: 'Inflammation', tests: [/\besr\b|sedimentation/, /\bcrp\b|reactive/] },
  { group: 'Complement', tests: [/\bc3\b/, /\bc4\b/, /\bch50\b/] },
  { group: 'Blood count', tests: [/\bwbc\b/, /\brbc\b/, /hemoglobin|\bhgb\b/, /hematocrit|\bhct\b/, /\bmcv\b/, /platelet/] },
]
function placeOf(key: string): { group: string; order: number } {
  for (let g = 0; g < PARTNERS.length; g++) {
    const t = PARTNERS[g].tests.findIndex(re => re.test(key))
    if (t >= 0) return { group: PARTNERS[g].group, order: g * 100 + t }
  }
  return { group: 'Other', order: 100000 }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Where the number sits in ITS OWN lab's range, in plain words. Outer tenth counts as the edge. */
export function whereInRange(r: Pick<LabInput, 'value' | 'reference_low' | 'reference_high'>): string {
  const v = num(r.value), lo = num(r.reference_low), hi = num(r.reference_high)
  if (v === null) return ''
  if (lo !== null && v < lo) return 'below the range'
  if (hi !== null && v > hi) return 'above the range'
  // A range that starts at 0 (or has no floor) isn't a floor anyone can be "at the bottom" of.
  const floor = lo !== null && lo > 0 ? lo : null
  if (floor !== null && v === floor) return 'at the very bottom of the range'
  if (hi !== null && v === hi) return 'at the very top of the range'
  if (hi === null || hi <= 0) return ''
  const start = lo ?? 0
  if (hi <= start) return ''
  const pos = (v - start) / (hi - start)
  if (floor !== null && pos <= 0.1) return 'near the bottom of the range'
  if (pos >= 0.9) return 'near the top of the range'
  return ''
}

/**
 * The draws before this one, newest first, and whether it moved the same way every time.
 * Needs three draws to say "each time", with the same unit and the same range: two labs that
 * measure differently would make a slope out of nothing.
 */
export function describeEarlier(latest: LabInput, before: LabInput[], show = 4): string {
  const older = before.filter(b => num(b.value) !== null && (b.unit || '').toLowerCase() === (latest.unit || '').toLowerCase())
  if (!older.length) return ''
  const text = older.slice(0, show).map(b => `${b.value} (${b.date})`).join(', ')
  if (num(latest.value) === null) return text
  const run = [latest]
  for (const b of older) {
    if (b.reference_low !== latest.reference_low || b.reference_high !== latest.reference_high) break
    run.push(b)
  }
  const steps = (dir: 1 | -1): number => {
    let i = 1
    while (i < run.length && Math.sign(run[i - 1].value! - run[i].value!) === dir) i++
    return i
  }
  for (const [dir, word] of [[-1, 'Fell'], [1, 'Rose']] as const) {
    const draws = steps(dir)
    if (draws >= 3) return `${text}. ${word} each time since ${run[draws - 1].date}.`
  }
  return text
}

/**
 * 🪤 One result landing exactly on the bottom of its range is ordinary. Half a page of them means the reader took the
 * range instead of the results. Every version before 1.1.2 did that to one hospital's PDFs, and those numbers are still
 * saved on people's computers looking perfectly normal, so saved reports get asked the same question as new ones.
 */
export function tookTheRange(rows: { value: number | null | undefined; low: number | null | undefined }[]): boolean {
  const withLow = rows.filter(r => r.value != null && r.low != null)
  const onLow = withLow.filter(r => r.value === r.low)
  return onLow.length >= 3 && onLow.length * 2 >= withLow.length
}
/** A saved report the old reader probably got wrong: it took the range, or a piece of a range became a test's name. */
export function looksMisread(report: { results?: any[] }): boolean {
  const rows = Array.isArray(report?.results) ? report.results : []
  return tookTheRange(rows.map(r => ({ value: r?.value, low: r?.reference_low }))) || rows.some(r => r?.test_name && !/\p{L}/u.test(r.test_name))
}

/**
 * 📈 A result against that person's OWN results, not against strangers.
 * Ren's idea, 2026-12-31: a number barely over the line, or not over it at all, can still be somebody's highest in
 * years. In range or not, this only says how it sits. It never says "fine".
 */
export function againstOwn(latest: LabInput, all: LabInput[]): string {
  const exact = (r: LabInput) => typeof r.value === 'number' && !/^[<>≤≥]/.test(String(r.value_text ?? '').trim())
  const same = (a?: string, b?: string) => (a || '').toLowerCase().replace(/[\s*]+/g, '').replace(/[μµ]/g, 'u') === (b || '').toLowerCase().replace(/[\s*]+/g, '').replace(/[μµ]/g, 'u')
  if (!exact(latest)) return ''
  const seen = new Set<string>()
  const comparable = all.filter(r => r.date < latest.date && exact(r) && labKey(r.test_name || '') === labKey(latest.test_name || '')
      && /%/.test(r.test_name || '') === /%/.test(latest.test_name || '') && same(r.unit, latest.unit))
    .filter(r => { const k = `${r.date}|${r.value}`; return !seen.has(k) && Boolean(seen.add(k)) })
    .sort((a, b) => b.date.localeCompare(a.date))
  // Labs measure differently, so another lab's numbers aren't counted. An older entry may not say which lab it was.
  const earlier = comparable.filter(r => !latest.lab || !r.lab || same(r.lab, latest.lab))
  if (!earlier.length) return ''
  const v = latest.value as number, values = earlier.map(r => r.value as number)
  const when = (d: string) => `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`
  const parts: string[] = []
  if (earlier.length >= 2) {
    const of = `of ${earlier.length + 1} results since ${when(earlier[earlier.length - 1].date)}.`
    if (v > Math.max(...values)) parts.push(`Highest ${of}`)
    else if (v < Math.min(...values)) parts.push(`Lowest ${of}`)
  }
  const last = earlier[0]
  parts.push(`${v > values[0] ? 'Up from' : v < values[0] ? 'Down from' : 'Same as'} ${last.value_text ?? last.value} (${when(last.date)}).`)
  if (!latest.lab || earlier.some(r => !r.lab)) parts.push('Not every result says which lab.')
  return parts.join(' ')
}

/** Saved lab reports, flattened to one line per result. */
export function flattenReports(reports: any[]): LabInput[] {
  return reports.flatMap(rep => (Array.isArray(rep?.results) ? rep.results : []).map((r: any) => ({ ...r, date: r.date || rep.date, lab: rep.labName })))
}

export function ownHistoryLines(added: any[], existing: any[]): string[] {
  const before = flattenReports(existing)
  return flattenReports(added).map(r => ({ r, says: againstOwn(r, before) })).filter(x => x.says).map(x => `${x.r.test_name} ${x.r.value_text}: ${x.says}`)
}

/**
 * One row per test: the newest result between start and end, with everything older behind it.
 * `all` should be every lab on file, so a slide that began before the report's dates still shows.
 */
export function labRows(all: LabInput[], start: string, end: string): LabRow[] {
  const byTest = new Map<string, LabInput[]>()
  for (const r of all) {
    if (!r?.test_name || !r.date) continue
    // "00) Sodium Chloride" is a line from an ER's medicine orders that the reader took for a lab
    if (/^\s*\d+\s*\)/.test(r.test_name)) continue
    const name = labKey(r.test_name)
    if (!name) continue
    // "Neutrophils" as a percent and as a count are two results, and one of them used to vanish here
    const key = /%/.test(r.test_name) || r.unit?.trim() === '%' ? `${name} %` : name
    byTest.set(key, [...(byTest.get(key) || []), r])
  }
  const rows: (LabRow & { order: number })[] = []
  for (const [key, list] of byTest) {
    // newest first; the same draw imported twice counts once
    const seen = new Set<string>()
    const sorted = [...list].sort((a, b) => b.date.localeCompare(a.date)).filter(r => {
      const id = `${r.date}|${r.value ?? r.value_text}`
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    const i = sorted.findIndex(r => r.date >= start && r.date <= end)
    if (i < 0) continue
    const latest = sorted[i]
    rows.push({
      ...placeOf(key), name: latest.test_name!, date: latest.date, result: latest,
      where: whereInRange(latest), earlier: describeEarlier(latest, sorted.slice(i + 1).filter(r => r.date < latest.date)),
      own: againstOwn(latest, sorted).match(/^(?:Highest|Lowest)[^.]*\./)?.[0] ?? '',
    })
  }
  return rows.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)).map(({ order: _order, ...row }) => row)
}
