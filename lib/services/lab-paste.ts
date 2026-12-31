/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 📋 lab-paste.ts: a lab table, pasted.
 *
 * Some portals only hand out a picture of the results, so there is no text in the file to read. But a table can be
 * copied off the page, out of a spreadsheet, or from an AI that read the picture. This reads one line per test:
 * tabs, | bars |, commas, wide gaps, or plain spaces. It only copies. A line it can't read is handed back, never dropped.
 *
 * Pure: no "@/" imports, so the golden suite runs it directly.
 */

import type { LabResult } from './lab-parser'
import { copyLabRow, rangeEnds } from './mcp-records'

export interface PastedLabs { labs: LabResult[]; unread: string[] }

type Role = 'name' | 'value' | 'flag' | 'unit' | 'range' | 'ignore'
const HEADS: [RegExp, Role][] = [
  [/previous|prior|\blast\b|status|\bdate\b|\btime\b|comment|note/i, 'ignore'], [/\btests?\b|component|analyte|^lab$|^name$/i, 'name'],
  [/flag|abnormal/i, 'flag'], [/result|value|^your|current/i, 'value'], [/^units?\b/i, 'unit'], [/ref|normal|range|interval|standard/i, 'range'],
]
const FLAG = /^\(?(HH|LL|H|L|A|HI|LO|HIGH|LOW|ABN|ABNORMAL|CRITICAL|NORMAL|\*|↑|↓)\)?$/i
const NUM = String.raw`(?:[<>]=?|[≤≥])?\s*-?\d[\d,]*(?:\.\d+)?`
const RANGE = String.raw`(?:-?\d[\d,]*(?:\.\d+)?\s*(?:-|–|—|to)\s*-?\d[\d,]*(?:\.\d+)?|(?:[<>]|[≤≥])\s*(?:=|or\s*=)?\s*\d[\d,]*(?:\.\d+)?)`
const UNIT = String.raw`(?:%|[A-Za-zµμ][\w.µμ^*]*(?:\/[\w.µμ^*]+)+|x?10[\^*]?[E\d]*\/\w+|fL|pg|sec(?:onds)?|ratio|mmHg)`
const whole = (re: string) => new RegExp(`^${re}$`, 'i')
const oneCell = (s: string) => s.trim().replace(/^"|"$/g, '').trim()

function cellsOf(line: string): string[] | null {
  if (line.includes('\t')) return line.split('\t').map(oneCell)
  if (line.includes('|')) return line.trim().replace(/^\||\|$/g, '').split('|').map(oneCell)
  const commas = (line.match(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/g) || []).length
  if (commas >= 2 && !/,\s/.test(line.replace(/"[^"]*"/g, ''))) return line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(oneCell)
  const wide = line.trim().split(/\s{2,}/)
  return wide.length >= 3 ? wide.map(oneCell) : null
}

function headerOf(cells: string[]): Role[] | null {
  const roles = cells.map((c): Role => HEADS.find(([re]) => re.test(c))?.[1] ?? 'ignore')
  // a header has no numbers in it, names the tests, and names their values
  return roles.includes('name') && roles.includes('value') && !cells.some(c => whole(NUM).test(c)) ? roles : null
}

type Fields = { test_name: string; value: string; unit?: string; reference_text?: string; flag?: string }

/** "13.0 H" and "4.1 mmol/L" are a value with something riding along. */
function split(value: string): { value: string; flag?: string; unit?: string } {
  const m = value.match(new RegExp(`^(${NUM})\\s*(${UNIT})?\\s*(\\(?(?:HH|LL|H|L|A|HIGH|LOW|ABNORMAL|\\*)\\)?)?$`, 'i'))
  return m ? { value: m[1].trim(), unit: m[2], flag: m[3]?.replace(/[()]/g, '') } : { value }
}
function splitRange(text: string): { reference_text: string; unit?: string } {
  const m = text.replace(/^[([]|[)\]]$/g, '').match(new RegExp(`^(${RANGE})\\s*(${UNIT})$`, 'i'))
  return m ? { reference_text: m[1].trim(), unit: m[2] } : { reference_text: text.replace(/^[([]|[)\]]$/g, '') }
}

function fromCells(cells: string[], roles: Role[] | null): Fields | null {
  const got: Partial<Record<Role, string>> = {}
  if (roles) cells.forEach((c, i) => { const r = roles[i]; if (c && r && r !== 'ignore' && !got[r]) got[r] = c })
  else {
    if (!/[A-Za-z]/.test(cells[0] || '')) return null
    got.name = cells[0]
    for (const c of cells.slice(1).filter(Boolean)) {
      if (!got.value && !FLAG.test(c)) got.value = c // the first thing after the name is the result, a number or a word
      else if (!got.flag && FLAG.test(c)) got.flag = c
      else if (!got.range && new RegExp(`^[([]?${RANGE}`, 'i').test(c)) got.range = c
      else if (!got.unit && whole(UNIT).test(c)) got.unit = c
      else if (whole(NUM).test(c)) return null // two results on one line and nothing saying which: not ours to pick
    }
    if (!got.range && !got.unit && !got.flag && !whole(NUM).test(split(got.value || '').value)) return null
  }
  if (!got.name || !got.value) return null
  const v = split(got.value), r = got.range ? splitRange(got.range) : undefined
  return { test_name: got.name, value: v.value, unit: got.unit || v.unit || r?.unit, reference_text: r?.reference_text, flag: got.flag?.replace(/[()]/g, '') || v.flag }
}

/** "WBC 5.3 4.0-10.0 K/uL", in either order. It needs a range or a unit, or any sentence with a number would do. */
function fromPlain(line: string): Fields | null {
  const F = String.raw`(?:\s+\(?(HH|LL|H|L|HIGH|LOW|ABNORMAL)\)?)?`
  const a = line.match(new RegExp(`^([A-Za-z][^\\t]*?)[:\\s]\\s*(${NUM})${F}\\s+[([]?(${RANGE})[)\\]]?\\s*(${UNIT})?${F}$`, 'i'))
  if (a) return { test_name: a[1].trim(), value: a[2].trim(), flag: a[3] || a[6], reference_text: a[4], unit: a[5] }
  const b = line.match(new RegExp(`^([A-Za-z][^\\t]*?)[:\\s]\\s*(${NUM})\\s*(${UNIT})${F}(?:\\s+[([]?(${RANGE})[)\\]]?(?:\\s*${UNIT})?)?${F}$`, 'i'))
  return b ? { test_name: b[1].trim(), value: b[2].trim(), unit: b[3], flag: b[4] || b[6], reference_text: b[5] } : null
}

export function parsePastedLabs(text: string): PastedLabs {
  const labs: LabResult[] = [], unread: string[] = []
  let roles: Role[] | null = null
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || /^[\s|:+=-]+$/.test(line)) continue // blank, or the ruled line under a table's heading
    if (/^\s*(?:date\s+)?(?:collect|drawn|specimen|received|report(?:ed)?\s+(?:date|on)|result\s+date)\w*\b.*\d{4}\s*(?:\d{1,2}:\d{2}.*)?$/i.test(line)) continue // the day; the importer reads that itself
    const cells = cellsOf(line)
    const head = cells && headerOf(cells)
    if (head) { roles = head; continue }
    const fields = cells ? fromCells(cells, roles) : fromPlain(line.trim())
    const made = fields && copyLabRow({ ...fields, unit: fields.unit || '', flag: fields.flag || '', reference_text: fields.reference_text || '' })
    if (!made || !made.row) { unread.push(line.trim()); continue }
    const r = made.row, asks = made.check[0]
    labs.push({
      testName: r.test_name, value: r.value, valueText: r.value_text, unit: r.unit, referenceLow: r.reference_low, referenceHigh: r.reference_high,
      referenceText: r.reference_text, flag: r.flag, isAbnormal: r.is_abnormal, context: 'Pasted', confidence: rangeEnds(r.reference_text).low !== null || rangeEnds(r.reference_text).high !== null ? 0.94 : 0.82,
      ...(asks ? { needs_typo_check: true, typo_check_reason: asks, typo_check_severity: r.typo_check_severity ?? 'extreme' } : {}),
    })
  }
  return { labs, unread }
}
