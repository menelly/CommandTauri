/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🪟 Glass: five steps from solid to clear, for when the widget is too bright or hides the wallpaper.
 *
 * The panel goes away completely. The buttons turn into DARKER glass as they clear, tinted with the
 * theme's own colour, with white words. So it gets dimmer, and the wallpaper comes through. At every
 * step white words stay at 4.5 to 1 or better, even over a pure white wallpaper: the colour is darkened
 * until that's true.
 *
 * lib/widget/glass.ts is the same sum for the little previews in Settings. Change one, change both,
 * then run `node scripts/widget-crosscheck.mjs` and `npm test`.
 * Plain Kotlin only in this file (no Android classes), so a test can run it without a phone.
 */
package com.chaoscascade.command.widget

import kotlin.math.pow
import kotlin.math.roundToInt

object Glass {
    enum class Part { MAIN, OTHER, WORDS, PANEL }

    /** How solid each step is, 0 to 255. */
    val PANEL = intArrayOf(255, 190, 128, 64, 0)
    val BUTTON = intArrayOf(255, 230, 204, 179, 153)
    val PICTURE = intArrayOf(255, 245, 232, 218, 204) // a little with the rest, never hard to see

    /** The most light each part may give off at each step. Step 0 is the theme itself, untouched. */
    private val LIGHT = mapOf(
        Part.MAIN to doubleArrayOf(1.0, 0.10, 0.065, 0.035, 0.015),
        Part.OTHER to doubleArrayOf(1.0, 0.05, 0.032, 0.018, 0.010),
        Part.WORDS to doubleArrayOf(1.0, 0.03, 0.022, 0.015, 0.010),
        Part.PANEL to doubleArrayOf(1.0, 0.012, 0.012, 0.012, 0.012),
    )

    /** The saved setting is 0 (solid) to 100 (clear). Nearest step. */
    fun step(clear: Int): Int = ((clear.coerceIn(0, 100) + 12) / 25)

    private fun split(c: Int) = intArrayOf((c shr 16) and 255, (c shr 8) and 255, c and 255)
    private fun join(r: IntArray) = (255 shl 24) or (r[0] shl 16) or (r[1] shl 8) or r[2]
    private fun light(r: IntArray): Double {
        val v = r.map { val s = it / 255.0; if (s <= 0.03928) s / 12.92 else ((s + 0.055) / 1.055).pow(2.4) }
        return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
    }
    /** White words on this glass, with a white wallpaper behind it: how many to 1? */
    private fun whiteWords(r: IntArray, solid: Int): Double =
        1.05 / (light(IntArray(3) { (r[it] * (solid / 255.0) + 255 * (1 - solid / 255.0)).roundToInt() }) + 0.05)

    /** The colour itself, without the milk: pale blue becomes blue. As strong as it goes. `dull` (Taupe) leaves more milk in. */
    private fun pure(c: Int, dull: Boolean = false): IntArray {
        val r = split(c)
        val milk = r.min() * (if (dull) 0.4 else 0.85)
        val rest = DoubleArray(3) { r[it] - milk }
        val most = rest.max()
        return if (most <= 0.0) intArrayOf(255, 255, 255) else IntArray(3) { (rest[it] * 255 / most).roundToInt() }
    }

    /** The darkened colour for one part at one step. How solid it is comes from BUTTON or PANEL. */
    fun tint(colour: Int, step: Int, part: Part, dull: Boolean = false): Int {
        if (step == 0) return colour
        val full = pure(colour, dull)
        val most = minOf(LIGHT.getValue(part)[step], light(split(colour))) // never brighter than it was when solid
        for (k in 128 downTo 0) {
            val r = IntArray(3) { (full[it] * k / 128.0).roundToInt() }
            if (light(r) <= most && (part == Part.PANEL || whiteWords(r, BUTTON[step]) >= 4.6)) return join(r)
        }
        return join(intArrayOf(0, 0, 0))
    }

    /** A light line in the same colour, so clear buttons still have an edge. */
    fun edge(colour: Int): Int = pure(colour).let { full -> join(IntArray(3) { (full[it] + 255) / 2 }) }
}
