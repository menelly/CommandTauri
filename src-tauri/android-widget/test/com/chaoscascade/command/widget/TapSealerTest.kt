/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 📮 The Kotlin half of the cross-check. scripts/widget-crosscheck.mjs makes a fresh key, runs this to
 * seal some made-up taps with the real TapSealer, then opens them with the app's own code.
 * Without that script around it has no key to use, and says so instead of passing.
 */
package com.chaoscascade.command.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale
import java.util.TimeZone

class TapSealerTest {
    private val box = "0123456789abcdef01234567"

    @Test fun sealsForTheApp() {
        val dir = System.getenv("WIDGET_CROSSCHECK_DIR")
        assumeTrue("run me through scripts/widget-crosscheck.mjs", dir != null)
        val key = File(dir, "key").readBytes()
        val check = TapSealer.seal(key, box, TapSealer.checkLetter("a".repeat(32), "2026-03-01", 1772400000000))
        val numbers = TapSealer.seal(key, box, TapSealer.numbersLetter("b".repeat(32), "2026-03-01", 1772400001000, -10, 7))
        val change = TapSealer.seal(key, box, TapSealer.numbersLetter("c".repeat(32), "2026-03-01", 1772400002000, 10, -10, Pair(-10, 7)))
        assertEquals("nor can you tell a changed answer from a first one", check.size, change.size)
        assertEquals("a tap with numbers is the same size as one without", check.size, numbers.size)
        assertNotEquals("the same tap never looks the same twice", check.toList(),
            TapSealer.seal(key, box, TapSealer.checkLetter("a".repeat(32), "2026-03-01", 1772400000000)).toList())
        File(dir, "check.tap").writeBytes(check)
        File(dir, "numbers.tap").writeBytes(numbers)
        File(dir, "change.tap").writeBytes(change)
    }

    @Test fun theDayIsThePersonsOwn() {
        val moment = 1767250800000 // 2026-01-01 07:00 in London
        fun day(zone: String) = Mailboxes.today(GregorianCalendar(TimeZone.getTimeZone(zone)).apply { timeInMillis = moment } as Calendar)
        assertEquals("2026-01-01", day("Europe/London"))
        assertEquals("2026-01-01", day("America/Denver"))
        assertEquals("2025-12-31", day("Pacific/Honolulu"))
        val before = Locale.getDefault()
        try {
            Locale.setDefault(Locale.forLanguageTag("ar-EG-u-nu-arab")) // other digits
            assertEquals("2026-01-01", day("America/Denver"))
            Locale.setDefault(Locale.forLanguageTag("th-TH-u-ca-buddhist")) // the year 2569
            assertEquals("2026-01-01", day("America/Denver"))
        } finally { Locale.setDefault(before) }
    }
}
