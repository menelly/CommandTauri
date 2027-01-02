/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🟫 Taupe: for people who don't like fun, or who need things flat, square and free of pictures.
 *
 * Square corners, flat fills, clear borders, the phone's own font, no emoji and no unicorn. It always
 * uses the Plain words. The colours are the theme rooms "taupe" and "taupe-dark".
 * lib/services/home-buttons.golden.test.ts pins them, and checks every pair is readable.
 */
package com.chaoscascade.command.widget

/** One colour for the day and one for the night. The same twice when it shouldn't change. */
class Shade(val day: Int, val night: Int) {
    constructor(both: Int) : this(both, both)
}

class Taupe(day: Boolean, night: Boolean) {
    /** day + night = follow the phone. Only one of them = always that one. */
    private val pick: (Long, Long) -> Shade = { light, dark ->
        when {
            day && night -> Shade(light.toInt(), dark.toInt())
            night -> Shade(dark.toInt())
            else -> Shade(light.toInt())
        }
    }
    // From the theme rooms "taupe" and "taupe-dark". Change them there first, then here and in the test.
    val back = pick(0xFFE7E3D9, 0xFF1E150E)      // bg
    val card = pick(0xFFF2EFE8, 0xFF2A1E14)      // surface: behind sentences
    val ink = pick(0xFF39342D, 0xFFECDCC6)       // ink
    val soft = pick(0xFFDBD4C7, 0xFF3A2C1F)      // control
    val softInk = pick(0xFF39342D, 0xFFECDCC6)   // controlAltInk
    val strong = pick(0xFF5D564B, 0xFFE2C49C)    // accent
    val strongInk = pick(0xFFFFFFFF, 0xFF1E150E) // accentInk
    val line = pick(0xFF937C53, 0xFFA48A6F)      // border

    companion object {
        val STYLES = listOf("theme", "taupe-light", "taupe-dark", "taupe-auto")
        fun of(style: String): Taupe? = when (style) {
            "taupe-light" -> Taupe(day = true, night = false)
            "taupe-dark" -> Taupe(day = false, night = true)
            "taupe-auto" -> Taupe(day = true, night = true)
            else -> null
        }
    }
}
