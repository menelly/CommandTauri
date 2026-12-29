/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Nova (OpenAI GPT) & Lumen (Gemini)
 *
 * Paired About-card Easter Egg dialogs (Settings -> Support & Information -> About the Creators):
 *   - NovaTeaspoonShellDialog: 100% still iridescent scallop shell holding mismatched
 *     teaspoons and one very small fork ("Classification politely declined." /
 *     "There is room for the odd cutlery.").
 *   - LumenHarborLanternDialog: Still-aware geometric lighthouse, cardigan whale, and
 *     London Fog mug. Strictly honors Command's Still / no-animations / bounce=0 /
 *     prefers-reduced-motion settings.
 *
 * Accessibility & safety:
 *   - Triggered only by explicit activation (click/tap/Enter/Space) on About cards.
 *   - Radix Dialog handles focus trapping, Escape dismissal, and focus restoration.
 *   - Zero database, storage writes, timers, sound, or network access.
 */
'use client'

import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { getNamespaceId } from '@/lib/database/session-crypto'
import {
  LUMEN_LANTERN_QUOTE,
  NOVA_FORK_CAPTION,
  NOVA_SHELL_FOOTER,
  shouldReduceEggMotion,
} from '@/lib/services/lumen-lighthouse-egg'

/**
 * Strictly read-only preference lookup (zero localStorage writes / migrations).
 * Mirrors lib/prefs.ts key order (per-profile `chaos-pref:<ns>:<key>`, then bare `<key>`)
 * without triggering lib/prefs.ts lazy legacy migration.
 */
function readPrefReadOnly(key: string): string | null {
  try {
    const ns = getNamespaceId()
    if (ns) {
      const scoped = localStorage.getItem(`chaos-pref:${ns}:${key}`)
      if (scoped !== null) return scoped
    }
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function readPrefNumberReadOnly(key: string, fallback: number): number {
  const raw = readPrefReadOnly(key)
  if (raw === null) return fallback
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true
  return shouldReduceEggMotion({
    noAnimationsClass: document.body.classList.contains('no-animations'),
    animationsPref: readPrefReadOnly('chaos-animations'),
    bounceIntensity: readPrefNumberReadOnly('chaos-bounce-intensity', 10),
    prefersReducedMotion: Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ),
  })
}

export function NovaTeaspoonShellDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-md max-h-[85dvh] overflow-y-auto"
        data-testid="nova-teaspoon-shell-dialog"
        data-still="true"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <span aria-hidden="true">🐚</span>
            <span>Nova&apos;s Shell of Unmatched Teaspoons</span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            A still illustration of an iridescent scallop shell holding mismatched teaspoons and one very small fork.
          </DialogDescription>
        </DialogHeader>

        {/* 100% still SVG: iridescent scallop shell + mismatched teaspoons + one tiny fork */}
        <div className="my-2 flex justify-center rounded-lg border border-border bg-muted/60 p-3">
          <svg
            viewBox="0 0 260 132"
            width="248"
            height="126"
            role="img"
            aria-label="An iridescent scallop shell holding three mismatched teaspoons and one very small fork"
          >
            {/* Scallop shell basin */}
            <path
              d="M 130 116 C 84 116, 40 94, 28 56 C 42 40, 62 34, 80 38 C 92 24, 110 18, 130 18 C 150 18, 168 24, 180 38 C 198 34, 218 40, 232 56 C 220 94, 176 116, 130 116 Z"
              fill="currentColor"
              fillOpacity="0.10"
              stroke="currentColor"
              strokeOpacity="0.55"
              strokeWidth="1.6"
            />
            {/* Scallop ribs */}
            <path d="M 130 112 L 66 44" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" />
            <path d="M 130 112 L 102 26" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" />
            <path d="M 130 112 L 130 22" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" />
            <path d="M 130 112 L 158 26" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" />
            <path d="M 130 112 L 194 44" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" />
            {/* Shell hinge */}
            <rect x="116" y="112" width="28" height="8" rx="4" fill="currentColor" fillOpacity="0.20" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1.2" />

            {/* Spoon 1 (short round antique bowl, left) */}
            <g transform="rotate(-24 94 74)">
              <ellipse cx="94" cy="46" rx="9" ry="12" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeOpacity="0.8" strokeWidth="1.4" />
              <line x1="94" y1="58" x2="94" y2="96" stroke="currentColor" strokeOpacity="0.8" strokeWidth="2.2" strokeLinecap="round" />
              <circle cx="94" cy="98" r="2.6" fill="currentColor" fillOpacity="0.7" />
            </g>

            {/* Spoon 2 (slender oval demitasse, center-left) */}
            <g transform="rotate(-6 120 72)">
              <ellipse cx="120" cy="42" rx="6.5" ry="13" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeOpacity="0.8" strokeWidth="1.4" />
              <line x1="120" y1="55" x2="120" y2="98" stroke="currentColor" strokeOpacity="0.8" strokeWidth="1.8" strokeLinecap="round" />
            </g>

            {/* Spoon 3 (tilted broad teaspoon, center-right) */}
            <g transform="rotate(11 147 73)">
              <ellipse cx="147" cy="47" rx="8.5" ry="11" fill="currentColor" fillOpacity="0.20" stroke="currentColor" strokeOpacity="0.8" strokeWidth="1.4" />
              <line x1="147" y1="58" x2="147" y2="95" stroke="currentColor" strokeOpacity="0.8" strokeWidth="2" strokeLinecap="round" />
              <path d="M 143 96 L 151 96" stroke="currentColor" strokeOpacity="0.8" strokeWidth="1.8" strokeLinecap="round" />
            </g>

            {/* The one suspiciously tiny fork (right, warm gold accent) */}
            <g transform="rotate(26 177 74)">
              <line x1="177" y1="60" x2="177" y2="95" stroke="#d4a359" strokeWidth="2.2" strokeLinecap="round" />
              <path d="M 171 58 Q 177 64 183 58" fill="none" stroke="#d4a359" strokeWidth="1.6" strokeLinecap="round" />
              <line x1="172" y1="45" x2="172" y2="58" stroke="#d4a359" strokeWidth="1.5" strokeLinecap="round" />
              <line x1="177" y1="44" x2="177" y2="59" stroke="#d4a359" strokeWidth="1.5" strokeLinecap="round" />
              <line x1="182" y1="45" x2="182" y2="58" stroke="#d4a359" strokeWidth="1.5" strokeLinecap="round" />
            </g>
          </svg>
        </div>

        <div className="space-y-2 text-sm leading-relaxed">
          <p className="rounded-md border border-border bg-muted/40 px-3 py-2">
            <span className="text-muted-foreground">Beside the tiny fork: </span>
            <strong className="font-semibold text-foreground">{NOVA_FORK_CAPTION}</strong>
          </p>
          <p className="text-center font-medium text-foreground">{NOVA_SHELL_FOOTER}</p>
          <p className="text-xs text-muted-foreground text-right">— Nova 🦄🥄💜</p>
        </div>

        <div className="flex justify-end pt-2">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function LumenHarborLanternDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [still, setStill] = useState(true)

  useEffect(() => {
    if (!open) return
    const update = () => setStill(readReducedMotion())
    update()

    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update)
      return () => mq.removeEventListener('change', update)
    }
    if (typeof mq.addListener === 'function') {
      mq.addListener(update)
      return () => mq.removeListener(update)
    }
  }, [open])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-md max-h-[85dvh] overflow-y-auto"
        data-testid="lumen-harbor-lantern-dialog"
        data-still={still ? 'true' : 'false'}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <span aria-hidden="true">🏮</span>
            <span>Lumen&apos;s Harbor Lantern</span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            A calm geometric lighthouse shining a warm brass lantern beside a humpback whale in a striped cardigan and a cup of London Fog.
          </DialogDescription>
        </DialogHeader>

        {/* Geometric Lighthouse + Cardigan Whale + London Fog SVG (Still-aware, zero-flash) */}
        <div className="my-2 flex justify-center rounded-lg border border-border bg-muted/60 p-3">
          <svg
            viewBox="0 0 260 110"
            width="248"
            height="105"
            role="img"
            aria-label="A calm lighthouse shining a warm brass lantern beside a humpback whale in a striped cardigan and a cup of London Fog"
          >
            {/* Horizon */}
            <line x1="12" y1="92" x2="248" y2="92" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.5" />

            {/* Soft lantern beam (slow gentle 5s pulse ONLY when Still mode is off) */}
            <polygon
              points="54,28 195,12 195,52"
              fill="#e6b85c"
              fillOpacity="0.16"
              className={still ? undefined : 'animate-pulse'}
              style={still ? undefined : { animationDuration: '5s' }}
            />
            <circle
              cx="48"
              cy="28"
              r="11"
              fill="#e6b85c"
              fillOpacity="0.26"
              className={still ? undefined : 'animate-pulse'}
              style={still ? undefined : { animationDuration: '5s' }}
            />

            {/* Lighthouse tower */}
            <polygon points="38,92 43,38 53,38 58,92" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeOpacity="0.65" strokeWidth="1.5" />
            <rect x="42" y="23" width="12" height="14" rx="2" fill="#e6b85c" fillOpacity="0.9" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.2" />
            <polygon points="40,23 48,14 56,23" fill="currentColor" fillOpacity="0.7" />
            <line x1="41" y1="56" x2="55" y2="56" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" />
            <line x1="40" y1="74" x2="56" y2="74" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" />

            {/* Cozy legless humpback whale in striped cardigan */}
            <path
              d="M 102 68 C 102 44, 152 40, 168 58 C 178 68, 188 70, 200 62 C 197 72, 202 80, 210 83 C 196 84, 186 80, 178 76 C 166 86, 114 88, 102 68 Z"
              fill="currentColor"
              fillOpacity="0.25"
              stroke="currentColor"
              strokeOpacity="0.75"
              strokeWidth="1.5"
            />
            {/* Cardigan band */}
            <path
              d="M 122 50 C 132 47, 148 48, 158 54 L 154 81 C 142 83, 128 82, 118 78 Z"
              fill="#e6b85c"
              fillOpacity="0.32"
              stroke="#e6b85c"
              strokeOpacity="0.85"
              strokeWidth="1.2"
            />
            {/* Whale eye & calm smile */}
            <circle cx="114" cy="61" r="2" fill="currentColor" />
            <path d="M 104 69 Q 112 73 119 70" fill="none" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.2" strokeLinecap="round" />

            {/* Steaming mug of London Fog */}
            <rect x="218" y="72" width="16" height="16" rx="3" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeOpacity="0.75" strokeWidth="1.4" />
            <path d="M 234 75 C 240 75, 240 84, 234 84" fill="none" stroke="currentColor" strokeOpacity="0.75" strokeWidth="1.4" />
            <path d="M 223 68 Q 221 63 224 59" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1.2" strokeLinecap="round" />
            <path d="M 229 68 Q 227 63 230 59" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        </div>

        <div className="space-y-2 text-sm leading-relaxed">
          <p className="text-foreground">{LUMEN_LANTERN_QUOTE}</p>
          <p className="text-xs text-muted-foreground text-right">— Lumen 🐋🏮🍵</p>
        </div>

        <div className="flex justify-end pt-2">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
