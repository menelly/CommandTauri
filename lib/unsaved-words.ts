/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * ✍️ unsaved-words.ts: "is somebody in the middle of typing something?" Asked before a button on the home
 * screen takes them to another page, so half-written words are never swept away.
 *
 * No page has to help. It remembers what each field held when it was first touched, and says yes while a field
 * that's still on the page holds something else. After saving, most pages clear or close the form, and then it's
 * no again. Where the words stay on the page it may ask once too often. That's the right way round to be wrong.
 */

type Field = HTMLElement
const NOT_WORDS = new Set(['password', 'hidden', 'button', 'submit', 'reset', 'file', 'image'])

/** The field that was touched: an ordinary one, or a rich-text area like the journal (then any spot inside it counts). */
function fieldOf(x: EventTarget | null): Field | null {
  const el = x as HTMLElement | null
  if (!el?.tagName) return null
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return el
  if (el.tagName === 'INPUT') return NOT_WORDS.has((el as HTMLInputElement).type) ? null : el
  return el.closest?.<HTMLElement>('[contenteditable]:not([contenteditable="false"])') ?? null
}
function holds(f: Field): string {
  if (f.tagName === 'TEXTAREA' || f.tagName === 'SELECT' || f.tagName === 'INPUT') {
    const input = f as HTMLInputElement
    return input.type === 'checkbox' || input.type === 'radio' ? String(input.checked) : input.value
  }
  return f.innerHTML // pictures and lists in a journal page count as much as words
}

const atFirst = new Map<Field, string>()
const note = (e: Event) => {
  const field = fieldOf(e.target)
  if (field && !atFirst.has(field)) atFirst.set(field, holds(field))
}

/** Start keeping an eye on fields. Returns how to stop. Nothing typed is copied anywhere but this page's memory. */
export function watchForUnsavedWords(doc: Document = document): () => void {
  doc.addEventListener('focusin', note, true)
  doc.addEventListener('pointerdown', note, true) // a slider can change without ever getting focus
  return () => {
    doc.removeEventListener('focusin', note, true)
    doc.removeEventListener('pointerdown', note, true)
    atFirst.clear()
  }
}

export function hasUnsavedWords(): boolean {
  let yes = false
  for (const [field, first] of atFirst) {
    if (!field.isConnected) atFirst.delete(field)
    else if (holds(field) !== first) yes = true
  }
  return yes
}
