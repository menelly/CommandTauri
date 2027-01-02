/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🗄️ Mailboxes: everything the home-screen buttons keep on the phone, and all of it is in here.
 *
 *   no_backup/buttons/<mailbox id>/key            the PUBLIC key (it can lock, never open)
 *                                  settings.json  which look, which colours, is showing on?
 *                                  shown.json     the readable day count, and today's two numbers if the
 *                                                 person said yes to those. ONLY when showing is on
 *                                  added          the day numbers were last added from here. A day, no numbers
 *                                  taps/…         sealed taps waiting for the next unlock
 *                                  bad/…          taps the app could not open
 *   no_backup/buttons/widgets.json                which button set belongs to which mailbox
 *
 * 🚫 Never in here: the PIN, the database key, or the profile's id. That id is made from the PIN
 * and a short PIN can be guessed back out of it, so a mailbox gets its own random id instead.
 *
 * "no_backup" means Android never copies this folder to the cloud or to a new phone.
 * Nothing is written, not even the folder, until somebody switches the buttons on in Settings.
 */
package com.chaoscascade.command.widget

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale

class Mailboxes(context: Context) {
    private val root = File(context.noBackupFilesDir, "buttons")
    private val widgetsFile = File(root, "widgets.json")

    companion object {
        /** Deliberately a different length from a profile id, so the two can't be mixed up. */
        private val BOX_ID = Regex("^[0-9a-f]{24}$")
        private val TAP_NAME = Regex("^[0-9a-f]{32}\\.tap$")
        private const val MOST_WAITING = 1000
        const val TURNED_OFF = "" // a button set whose mailbox was removed: it stays blank for good

        fun isBoxId(box: String?) = box != null && BOX_ID.matches(box)

        /** The person's own calendar day, in ordinary digits whatever language the phone speaks. */
        fun today(now: Calendar = GregorianCalendar.getInstance()): String {
            val c = GregorianCalendar(now.timeZone).apply { timeInMillis = now.timeInMillis }
            return String.format(Locale.ROOT, "%04d-%02d-%02d",
                c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))
        }
    }

    class Numbers(val body: Int, val mind: Int)
    /** `numbers` is only ever today's. */
    class Shown(val count: Int, val day: String, val numbers: Numbers?)

    private fun dir(box: String): File {
        require(isBoxId(box)) { "not a mailbox id" }
        return File(root, box)
    }
    private fun tapsDir(box: String) = File(dir(box), "taps")
    private fun badDir(box: String) = File(dir(box), "bad")

    fun all(): List<String> = root.list()?.filter { isBoxId(it) && exists(it) } ?: emptyList()
    fun exists(box: String) = isBoxId(box) && File(dir(box), "key").isFile

    fun create(box: String, publicKey: ByteArray, settings: JSONObject) {
        tapsDir(box).mkdirs()
        write(File(dir(box), "settings.json"), settings.toString().toByteArray())
        write(File(dir(box), "key"), publicKey) // last: a mailbox exists once its key does
    }

    fun settings(box: String): JSONObject = read(File(dir(box), "settings.json")) ?: JSONObject()

    fun saveSettings(box: String, settings: JSONObject) {
        if (!settings.optBoolean("show", false)) forgetShown(box) // first, so "off" is never late
        write(File(dir(box), "settings.json"), settings.toString().toByteArray())
    }

    // ── the readable copy (only when the person chose it) ─────────────────────────────

    fun shown(box: String): Shown? {
        if (!settings(box).optBoolean("show", false)) return null
        val j = read(File(dir(box), "shown.json")) ?: return null
        val count = j.optInt("count", -1)
        val day = j.optString("day", "")
        if (count < 0) return null
        if (!j.has("body")) return Shown(count, day, null)
        if (j.optString("numbersDay") == today() && settings(box).optBoolean("numbers", false))
            return Shown(count, day, Numbers(j.getInt("body"), j.getInt("mind")))
        // Yesterday's numbers (or no longer wanted): gone from the phone, not just from the picture.
        try { saveShown(box, count, day, null) } catch (e: Exception) { /* still not shown; tried again next time */ }
        return Shown(count, day, null)
    }

    fun saveShown(box: String, count: Int, day: String, numbers: Numbers?) {
        val s = settings(box)
        if (!s.optBoolean("show", false)) { forgetShown(box); return }
        val j = JSONObject().put("count", count).put("day", day)
        // Someone who switched showing on before the wording named the numbers hasn't said yes to them.
        if (numbers != null && s.optBoolean("numbers", false))
            j.put("numbersDay", today()).put("body", numbers.body).put("mind", numbers.mind)
        write(File(dir(box), "shown.json"), j.toString().toByteArray())
    }

    // ── "did I already add numbers today?" (what the buttons did themselves, never what the app knows) ──

    fun noteNumbersAdded(box: String) {
        try { write(File(dir(box), "added"), today().toByteArray()) } catch (e: Exception) { /* only a courtesy */ }
    }

    fun addedNumbersToday(box: String): Boolean {
        val f = File(dir(box), "added")
        if (!f.isFile) return false
        if (f.readText() == today()) return true
        f.delete()
        return false
    }

    fun forgetShown(box: String) {
        val f = File(dir(box), "shown.json")
        if (f.exists() && !f.delete()) throw java.io.IOException("could not erase the shown copy")
    }

    // ── sealed taps ──────────────────────────────────────────────────────────────────

    /** True only when the sealed tap is really on disk. Anything else means "not saved". */
    fun drop(box: String, letter: (id: String) -> String): Boolean = try {
        val waiting = tapsDir(box).list()?.count { TAP_NAME.matches(it) } ?: 0
        if (waiting >= MOST_WAITING) false
        else {
            val envelope = TapSealer.seal(File(dir(box), "key").readBytes(), box, letter(TapSealer.randomHex(16)))
            val f = File(tapsDir(box), TapSealer.randomHex(16) + ".tap")
            write(f, envelope)
            f.length() == TapSealer.ENVELOPE_BYTES.toLong()
        }
    } catch (e: Exception) {
        false // no details anywhere: the widget says "not saved", and nothing goes in a log
    }

    fun waiting(box: String, most: Int = Int.MAX_VALUE): List<File> =
        tapsDir(box).listFiles { f -> TAP_NAME.matches(f.name) }?.sortedBy { it.name }?.take(most) ?: emptyList()

    fun unreadable(box: String): Int = badDir(box).list()?.size ?: 0

    fun forgetTap(box: String, name: String) {
        require(TAP_NAME.matches(name)) { "not a tap" }
        val f = File(tapsDir(box), name)
        if (f.exists() && !f.delete()) throw java.io.IOException("could not delete a tap")
    }

    /** A tap the app couldn't open. Set aside, so it isn't tried forever, and isn't hidden either. */
    fun setAside(box: String, name: String) {
        require(TAP_NAME.matches(name)) { "not a tap" }
        badDir(box).mkdirs()
        val f = File(tapsDir(box), name)
        if (f.exists() && !f.renameTo(File(badDir(box), name))) throw java.io.IOException("could not set a tap aside")
    }

    fun clearUnreadable(box: String) { badDir(box).deleteRecursively() }

    // ── which button set belongs to whom ─────────────────────────────────────────────

    /** The mailbox behind one button set: null = nobody yet, TURNED_OFF = blank for good. */
    fun owner(widgetId: Int): String? {
        val saved = read(widgetsFile)
        if (saved != null && saved.has("$widgetId")) return saved.getString("$widgetId")
        // Dragged out of Android's own widget list. With exactly one mailbox there's no doubt whose
        // it is. With two, guessing could show one person's count on another person's button.
        return all().singleOrNull()?.also { setOwner(widgetId, it) }
    }

    fun setOwner(widgetId: Int, box: String) {
        write(widgetsFile, (read(widgetsFile) ?: JSONObject()).put("$widgetId", box).toString().toByteArray())
    }

    fun forgetWidget(widgetId: Int) {
        val j = read(widgetsFile) ?: return
        j.remove("$widgetId")
        write(widgetsFile, j.toString().toByteArray())
    }

    fun widgetsOf(box: String): List<Int> {
        val j = read(widgetsFile) ?: return emptyList()
        return j.keys().asSequence().filter { j.getString(it) == box }.mapNotNull { it.toIntOrNull() }.toList()
    }

    /** Erase one mailbox and everything in it. Its button sets go blank and stay blank. */
    fun remove(box: String) {
        widgetsOf(box).forEach { setOwner(it, TURNED_OFF) }
        dir(box).deleteRecursively()
        if (dir(box).exists()) throw java.io.IOException("could not erase the mailbox")
        if (all().isEmpty()) {
            root.deleteRecursively()
            if (root.exists()) throw java.io.IOException("could not erase the folder")
        }
    }

    // ── files: all there or not there, never half ────────────────────────────────────

    private fun write(target: File, bytes: ByteArray) {
        target.parentFile?.mkdirs()
        val temp = File(target.parentFile, target.name + ".new")
        FileOutputStream(temp).use { it.write(bytes); it.flush(); it.fd.sync() }
        if (!temp.renameTo(target)) { temp.delete(); throw java.io.IOException("could not save") }
    }

    private fun read(f: File): JSONObject? = try {
        if (f.isFile) JSONObject(f.readText()) else null
    } catch (e: Exception) { null }
}
