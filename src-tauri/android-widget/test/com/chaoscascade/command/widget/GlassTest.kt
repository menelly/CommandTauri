/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🪟 The Kotlin half of the glass check. Writes what Glass.kt makes of some colours, so the app's own tests
 * can check that it's readable, gets darker, and matches the previews. Run by scripts/widget-crosscheck.mjs.
 */
package com.chaoscascade.command.widget

import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

class GlassTest {
    @Test fun olderSettingsLandOnTheNearestStep() {
        assertEquals(listOf(0, 0, 1, 1, 2, 3, 4, 4, 0, 4), listOf(0, 12, 13, 25, 50, 75, 100, 90, -5, 400).map { Glass.step(it) })
    }

    @Test fun writesItsAnswersDown() {
        val dir = System.getenv("WIDGET_CROSSCHECK_DIR")
        assumeTrue("run me through scripts/widget-crosscheck.mjs", dir != null)
        val lines = File(dir, "colours").readLines().filter { it.isNotBlank() }.flatMap { hex ->
            val c = hex.toLong(16).toInt()
            listOf(false, true).flatMap { dull -> Glass.Part.entries.flatMap { part -> (0..4).map { step ->
                "$hex ${part.name.lowercase()} $step %08x $dull".format(Glass.tint(c, step, part, dull))
            } } }
        }
        File(dir, "glass").writeText(lines.joinToString("\n"))
    }
}
