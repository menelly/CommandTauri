/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔘 HomeButtons: what the home-screen buttons look like and what a tap does.
 *
 * Three buttons: check in, routines, log out. The rules they live by:
 *   - 🔒 They can't open the records. A check-in is sealed and waits for the next unlock.
 *   - 👆👆 Anything that counts or closes takes a second tap, in a DIFFERENT spot, within ten
 *     seconds. So a pocket pressing one place over and over does nothing.
 *   - 💬 "Saved" only ever appears after the tap is really on disk.
 *   - 👈👉 Nothing in here uses sideways swipes: a widget stack needs those for itself.
 *   - 🪟 Five steps from solid to clear (Glass.kt). Buttons become darker glass with white words, never
 *     brighter, and can be read over any wallpaper. Answers that matter stay fully solid.
 *   - 🧘 Nothing blinks, loops or slides. The picture changes once, when you tap.
 */
package com.chaoscascade.command.widget

import android.app.ActivityManager
import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.appwidget.AppWidgetProviderInfo
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.text.StaticLayout
import android.text.TextPaint
import android.util.TypedValue
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.widget.RemoteViews
import com.chaoscascade.command.MainActivity
import com.chaoscascade.command.R
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale

/** What the running app told us. Memory only: when the app is closed, this is gone, like the key. */
object AppState {
    @Volatile var unlocked = false
    /** Somewhere the person asked to go ("routines"), kept until they're past the PIN. */
    @Volatile var wanted: String? = null
}

/** The three entries in Android's widget list. Same buttons, different starting shape. */
open class ButtonsProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { HomeButtons.draw(context, it) }
    }
    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        HomeButtons.draw(context, id)
    }
    override fun onDeleted(context: Context, ids: IntArray) {
        ids.forEach { Mailboxes(context).forgetWidget(it) }
    }
}
class SmallButtons : ButtonsProvider()
class WideButtons : ButtonsProvider()
class LargeButtons : ButtonsProvider()

/** Every tap lands here. Not exported, so no other app can press the buttons. */
class ButtonsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        when (val action = intent.action) {
            HomeButtons.PLACED -> {
                val box = intent.getStringExtra("box")
                val boxes = Mailboxes(context)
                if (id != AppWidgetManager.INVALID_APPWIDGET_ID && box != null && boxes.exists(box)) {
                    boxes.setOwner(id, box)
                    HomeButtons.draw(context, id)
                }
            }
            HomeButtons.REDRAW, Intent.ACTION_TIMEZONE_CHANGED, Intent.ACTION_TIME_CHANGED -> HomeButtons.drawAll(context)
            else -> if (action != null && id != AppWidgetManager.INVALID_APPWIDGET_ID) {
                if (HomeButtons.tapped(context, id, action)) {
                    // Logged out. Stay awake just long enough to close, then end the process: the key
                    // only ever lives in the app's memory, and this is what makes that memory go away.
                    goAsync()
                    Handler(Looper.getMainLooper()).postDelayed({ Process.killProcess(Process.myPid()) }, 300)
                }
            }
        }
    }
}

object HomeButtons {
    const val PLACED = "com.chaoscascade.command.widget.PLACED"
    const val REDRAW = "com.chaoscascade.command.widget.REDRAW"
    const val ROUTINES = "com.chaoscascade.command.widget.ROUTINES"
    const val SETTINGS = "com.chaoscascade.command.widget.SETTINGS" // the pencil (SettingsDoor)
    /** ...1, ...2 or ...3. Only the number: the app looks up what it opens, after the PIN. */
    const val OWN = "com.chaoscascade.command.widget.OWN_"

    private const val CHECK = "check"
    private const val YES = "yes"
    private const val NO = "no"
    private const val NUMBERS = "numbers"
    private const val LESS = "less"
    private const val MORE = "more"
    private const val NEXT = "next"
    private const val LOGOUT = "logout"

    private const val ASK_MS = 10_000L      // a question is forgotten after this
    private const val MESSAGE_MS = 20_000L  // an answer stays up this long
    private const val NUMBERS_MS = 60_000L  // half-picked numbers are forgotten after this

    /** Where one button set is in its little conversation. Memory only, and it always runs out. */
    private sealed class Stage(val ms: Long) {
        object AskCheck : Stage(ASK_MS)
        object AskLogout : Stage(ASK_MS)
        /** `fresh` = just checked in from here. Otherwise the day was already checked. */
        class Saved(val day: String, val fresh: Boolean) : Stage(MESSAGE_MS)
        /** `saw` = today's numbers the person was shown before picking, if any. */
        class Number(val day: String, val body: Int, val mind: Int, val onMind: Boolean, val saw: Mailboxes.Numbers?) : Stage(NUMBERS_MS)
        class Message(val words: String) : Stage(MESSAGE_MS)
    }
    private class Talking(val stage: Stage, val until: Long)
    private val talking = HashMap<Int, Talking>()
    private val handler = Handler(Looper.getMainLooper())

    private fun stage(id: Int): Stage? {
        val t = talking[id] ?: return null
        if (SystemClock.elapsedRealtime() < t.until) return t.stage
        talking.remove(id)
        return null
    }

    private fun say(context: Context, id: Int, stage: Stage?) {
        if (stage == null) talking.remove(id)
        else {
            val ms = enoughTime(context, stage.ms)
            talking[id] = Talking(stage, SystemClock.elapsedRealtime() + ms)
            redrawAfter(context, ms + 200)
        }
        draw(context, id)
    }

    /** Longer for anyone who needs it: TalkBack users, and Android's own "time to take action" setting. */
    private fun enoughTime(context: Context, ms: Long): Long {
        val access = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager
        val asked = if (Build.VERSION.SDK_INT >= 29)
            access.getRecommendedTimeoutMillis(ms.toInt(), AccessibilityManager.FLAG_CONTENT_CONTROLS).toLong() else ms
        return if (access.isTouchExplorationEnabled) maxOf(asked, 30_000L) else asked
    }

    // ── taps ─────────────────────────────────────────────────────────────────────────

    /** Does what the tap asked. Returns true when the app has to be closed now (log out). */
    fun tapped(context: Context, id: Int, action: String): Boolean {
        val boxes = Mailboxes(context)
        val box = boxes.owner(id)?.takeIf { boxes.exists(it) }
        if (box == null) { say(context, id, null); return false }
        val stage = stage(id)
        when (action) {
            CHECK -> {
                val day = Mailboxes.today()
                say(context, id, if (boxes.shown(box)?.day == day) Stage.Saved(day, fresh = false) else Stage.AskCheck)
            }
            LOGOUT -> say(context, id, Stage.AskLogout)
            NO -> say(context, id, null)
            YES -> when (stage) {
                is Stage.AskCheck -> checkIn(context, boxes, box, id)
                is Stage.AskLogout -> return logOut(context, boxes, id)
                else -> say(context, id, null) // the question ran out: nothing happens
            }
            NUMBERS -> say(context, id, (stage as? Stage.Saved)?.let {
                val now = todaysNumbers(boxes, box, it.day)
                Stage.Number(it.day, now?.body ?: 0, now?.mind ?: 0, false, now) // a change starts from what's there
            })
            LESS, MORE -> say(context, id, (stage as? Stage.Number)?.let {
                val step = if (action == MORE) 1 else -1
                if (it.onMind) Stage.Number(it.day, it.body, (it.mind + step).coerceIn(-10, 10), true, it.saw)
                else Stage.Number(it.day, (it.body + step).coerceIn(-10, 10), it.mind, false, it.saw)
            })
            NEXT -> when {
                stage !is Stage.Number -> say(context, id, null)
                !stage.onMind -> say(context, id, Stage.Number(stage.day, stage.body, stage.mind, true, stage.saw))
                else -> saveNumbers(context, boxes, box, id, stage)
            }
        }
        return false
    }

    /** Today's numbers, but only the ones on the readable copy. Otherwise the buttons don't know, and don't guess. */
    private fun todaysNumbers(boxes: Mailboxes, box: String, day: String): Mailboxes.Numbers? =
        if (day == Mailboxes.today()) boxes.shown(box)?.numbers else null

    private fun saveNumbers(context: Context, boxes: Mailboxes, box: String, id: Int, pick: Stage.Number) {
        val saw = pick.saw?.let { Pair(it.body, it.mind) }
        val saved = boxes.drop(box) { TapSealer.numbersLetter(it, pick.day, System.currentTimeMillis(), pick.body, pick.mind, saw) }
        if (saved && pick.day == Mailboxes.today()) {
            boxes.noteNumbersAdded(box)
            try {
                boxes.shown(box)?.let { boxes.saveShown(box, it.count, it.day, Mailboxes.Numbers(pick.body, pick.mind)) }
            } catch (e: Exception) { /* the sealed numbers are safe; the copy catches up at the next unlock */ }
        }
        say(context, id, Stage.Message(if (saved) Words.NUMBERS_SAVED else Words.NOT_SAVED))
    }

    private fun signed(n: Int) = if (n > 0) "+$n" else if (n < 0) "−${-n}" else "0"

    private fun checkIn(context: Context, boxes: Mailboxes, box: String, id: Int) {
        val day = Mailboxes.today()
        if (!boxes.drop(box) { TapSealer.checkLetter(it, day, System.currentTimeMillis()) }) {
            say(context, id, Stage.Message(Words.NOT_SAVED))
            return
        }
        // Showing is on: count it on the readable copy too. The app puts in the real number at the next unlock.
        try {
            boxes.shown(box)?.let { if (it.day < day) boxes.saveShown(box, it.count + 1, day, it.numbers) }
        } catch (e: Exception) { /* the sealed tap is safe; the copy catches up at the next unlock */ }
        say(context, id, Stage.Saved(day, fresh = true))
        boxes.widgetsOf(box).filter { it != id }.forEach { draw(context, it) }
    }

    /** Erase every readable copy on this phone. They come back at each person's next unlock. */
    private fun forgetEveryShown(boxes: Mailboxes): Boolean {
        var cleared = true
        for (box in boxes.all()) try { boxes.forgetShown(box) } catch (e: Exception) { cleared = false }
        return cleared
    }

    /** Somebody pressed Log out inside the app. Same meaning as the Log out button out here. */
    fun hideShown(context: Context) {
        val boxes = Mailboxes(context)
        if (boxes.all().isEmpty()) return // the buttons are off: nothing to hide, nothing to draw
        val cleared = forgetEveryShown(boxes)
        drawAll(context)
        check(cleared) { "could not erase a shown copy" }
    }

    /** Clear what's readable first, then close the app. True = end the process now. */
    private fun logOut(context: Context, boxes: Mailboxes, id: Int): Boolean {
        talking.clear()
        val cleared = forgetEveryShown(boxes)
        val wasOpen = AppState.unlocked
        AppState.unlocked = false
        AppState.wanted = null
        val words = when {
            !cleared -> Words.LOGGED_OUT_NOT_CLEARED
            wasOpen -> Words.LOGGED_OUT
            else -> Words.ALREADY_LOCKED
        }
        say(context, id, Stage.Message(words))
        allIds(context).filter { it != id }.forEach { draw(context, it) }
        // Also takes the app out of the recent-apps list, where its last screen would still be pictured.
        (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).appTasks.forEach {
            try { it.finishAndRemoveTask() } catch (e: Exception) { /* already gone */ }
        }
        return true
    }

    // ── drawing ──────────────────────────────────────────────────────────────────────

    private fun allIds(context: Context): List<Int> {
        val m = AppWidgetManager.getInstance(context)
        return SIZES.values
            .flatMap { m.getAppWidgetIds(ComponentName(context, it)).toList() }
    }

    fun placed(context: Context, box: String): Int {
        val boxes = Mailboxes(context)
        return allIds(context).count { boxes.owner(it) == box }
    }

    fun drawAll(context: Context) = allIds(context).forEach { draw(context, it) }

    fun draw(context: Context, id: Int) {
        val manager = AppWidgetManager.getInstance(context)
        val options = manager.getAppWidgetOptions(id)
        val shape = shape(manager, id, options)
        val v = RemoteViews(context.packageName, when (shape) {
            Shape.TALL -> R.layout.hb_tall
            Shape.WIDE -> R.layout.hb_wide
            Shape.LARGE -> R.layout.hb_large
            Shape.ROOMY -> R.layout.hb_roomy
        })
        val boxes = Mailboxes(context)
        val box = boxes.owner(id)?.takeIf { boxes.exists(it) }
        val settings = box?.let { boxes.settings(it) }
        val stage = stage(id)
        val columns = when {
            box == null || stage is Stage.Message -> 1
            stage is Stage.Number -> 3
            else -> 2
        }
        val taupe = settings?.let { Taupe.of(it.optString("style")) }
        // Answers that matter never fade: "Log out?", "Saved", "NOT saved".
        val firm = stage is Stage.AskLogout || stage is Stage.Saved || stage is Stage.Message
        // Their own buttons, only on the ordinary face: a question on the card gets all the room.
        val fitting = Room.ownButtonsThatFit(context, shape, options)
        val own = if (stage == null) OwnButton.read(settings?.optJSONArray("slots")).take(fitting) else emptyList()
        val look = Look(context, v, settings?.optJSONObject("colours"), taupe, Room(context, shape, options, columns, own.size),
            Glass.step(settings?.optInt("clear", 0) ?: 0), firm)

        for (each in listOf(R.id.hb_big, R.id.hb_words, R.id.hb_b2, R.id.hb_b3, R.id.hb_b4)) v.setViewVisibility(each, View.GONE)
        if (shape.lastRow) v.setViewVisibility(R.id.hb_last_row, View.GONE)
        if (shape == Shape.LARGE || shape == Shape.ROOMY) v.setViewVisibility(R.id.hb_own_row, if (own.isEmpty()) View.GONE else View.VISIBLE)
        look.panel()

        // A lock screen asked for this one. We told Android not to (res/xml), but if it happens: blank.
        val onLockScreen = options.getInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY, 0) ==
            AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD
        if (onLockScreen) { manager.updateAppWidget(id, v); return }

        if (box == null || settings == null || settings.optInt("v", 0) != 1) {
            look.words(if (boxes.all().isEmpty() || boxes.owner(id) == Mailboxes.TURNED_OFF) Words.OFF else Words.NOT_SET_UP)
            look.button(R.id.hb_b2, "Open app", "Open the app", true, openApp(context, null))
            manager.updateAppWidget(id, v)
            return
        }

        val friendly = settings.optString("look") == "unicorn" && taupe == null // Taupe: always the plain words
        fun tap(action: String) = tapIntent(context, id, action)
        fun left(text: String, spoken: String, strong: Boolean, action: String) =
            look.button(R.id.hb_b2, text, spoken, strong, tap(action))
        fun last(text: String, spoken: String, strong: Boolean, action: String) {
            if (shape.lastRow) v.setViewVisibility(R.id.hb_last_row, View.VISIBLE)
            look.button(R.id.hb_b4, text, spoken, strong, tap(action))
        }
        fun right(text: String, spoken: String, strong: Boolean, action: String) =
            if (shape == Shape.LARGE) last(text, spoken, strong, action) // there's room to stack the two
            else look.button(R.id.hb_b3, text, spoken, strong, tap(action))

        when (stage) {
            null -> {
                val shown = boxes.shown(box)
                val lines = ArrayList<String>()
                val spoken = ArrayList<String>()
                val name = if (friendly) "I survived today" else "Check in"
                val doneDay = shown?.day?.let { weekday(it) }
                if (doneDay != null) { lines += if (taupe == null) "✓\u00A0$doneDay" else "$doneDay: checked"; spoken += "$doneDay is checked" }
                else { lines += if (friendly) "☐\u00A0$name" else name; spoken += name } // an empty box: not checked yet
                if (shown != null) {
                    val days = (if (shown.count == 1) "1\u00A0day" else "${shown.count}\u00A0days") + (if (friendly) " survived" else "")
                    lines += days; spoken += days
                    redrawAtMidnight(context)
                }
                look.big(lines.joinToString("\n"), spoken.joinToString(". "), friendly, tap(CHECK))
                look.button(R.id.hb_b2, "Routines", "Open routines", false, openApp(context, ROUTINES))
                right("Log out", "Log out", false, LOGOUT)
                if (shape == Shape.LARGE || shape == Shape.ROOMY) look.own(own) { openApp(context, OWN + it.slot) }
            }
            is Stage.AskCheck -> {
                look.words(if (friendly) "You survived today?" else "Check in for today?")
                left("Yes", "Yes, count today", true, YES)
                right("Not yet", "Not yet", false, NO)
            }
            is Stage.AskLogout -> {
                look.words("Log out?")
                left("Yes, log out", "Yes, log out", true, YES)
                right("No", "No, stay", false, NO)
            }
            is Stage.Saved -> {
                val now = todaysNumbers(boxes, box, stage.day)
                val already = now != null || (stage.day == Mailboxes.today() && boxes.addedNumbersToday(box))
                val first = if (stage.fresh) "Saved. " else ""
                when {
                    now != null -> look.words("${first}Today: Body\u00A0${signed(now.body)}, Mind\u00A0${signed(now.mind)}")
                    already -> look.words(first + Words.ALREADY_ADDED)
                    !stage.fresh -> look.words(Words.CHECKED_ALREADY)
                    else -> look.words(if (friendly) Words.SAVED_FRIENDLY else Words.SAVED, friendly)
                }
                if (already) {
                    left("Change", "Change today's numbers", false, NUMBERS)
                    right(if (now != null) "Keep" else "Leave it", "Keep today's numbers as they are", true, NO)
                } else {
                    left("Add numbers", "Add two numbers, if you want to", false, NUMBERS)
                    right("Done", "Done", true, NO)
                }
            }
            is Stage.Number -> {
                val what = if (stage.onMind) "Mind" else "Body"
                look.words("$what: ${signed(if (stage.onMind) stage.mind else stage.body)}\n0 = your usual")
                left("−", "$what down one", false, LESS)
                look.button(R.id.hb_b3, "+", "$what up one", false, tap(MORE))
                if (stage.onMind) last("Save", "Save both numbers", true, NEXT)
                else last("Next", "Next, mind", true, NEXT)
            }
            is Stage.Message -> {
                look.words(stage.words)
                // Alone in its row it takes the first place, so it lines up with the card above it.
                if (shape == Shape.TALL || shape == Shape.ROOMY) left("OK", "OK", true, NO) else right("OK", "OK", true, NO)
            }
        }
        manager.updateAppWidget(id, v)
    }

    private class PartsOf(val fill: Int, val edge: Int, val plain: Int, val lit: Int) {
        operator fun component1() = fill
        operator fun component2() = edge
        operator fun component3() = plain
        operator fun component4() = lit
    }
    private val OWN_PARTS = listOf(
        Triple(R.id.hb_o1, PartsOf(R.id.hb_o1_back, R.id.hb_o1_edge, R.id.hb_o1_text, R.id.hb_o1_lit), R.id.hb_o1_picture),
        Triple(R.id.hb_o2, PartsOf(R.id.hb_o2_back, R.id.hb_o2_edge, R.id.hb_o2_text, R.id.hb_o2_lit), R.id.hb_o2_picture),
        Triple(R.id.hb_o3, PartsOf(R.id.hb_o3_back, R.id.hb_o3_edge, R.id.hb_o3_text, R.id.hb_o3_lit), R.id.hb_o3_picture),
    )
    private val PARTS_OF = mapOf(
        R.id.hb_big to PartsOf(R.id.hb_big_back, R.id.hb_big_edge, R.id.hb_big_text, R.id.hb_big_lit),
        R.id.hb_b2 to PartsOf(R.id.hb_b2_back, R.id.hb_b2_edge, R.id.hb_b2_text, R.id.hb_b2_lit),
        R.id.hb_b3 to PartsOf(R.id.hb_b3_back, R.id.hb_b3_edge, R.id.hb_b3_text, R.id.hb_b3_lit),
        R.id.hb_b4 to PartsOf(R.id.hb_b4_back, R.id.hb_b4_edge, R.id.hb_b4_text, R.id.hb_b4_lit),
    )

    /** TALL is about 2 by 2, WIDE about 4 by 1, LARGE about 5 by 2, ROOMY about 5 by 3. */
    private enum class Shape(val lastRow: Boolean, val padding: Float) {
        TALL(true, 12f), WIDE(false, 12f), LARGE(true, 16f), ROOMY(false, 16f)
    }

    /** Which one fits the room there is? Before Android has measured it, go by which one was picked. */
    private fun shape(manager: AppWidgetManager, id: Int, options: Bundle): Shape {
        // Held upright, a widget is as wide as MIN_WIDTH and as tall as MAX_HEIGHT.
        val width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)
        val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
        if (width > 0 && height > 0) return when {
            height < 130 -> Shape.WIDE
            width >= 240 -> if (height >= 260) Shape.ROOMY else Shape.LARGE
            else -> Shape.TALL
        }
        return when (manager.getAppWidgetInfo(id)?.provider?.className) {
            WideButtons::class.java.name -> Shape.WIDE
            LargeButtons::class.java.name -> Shape.ROOMY
            else -> Shape.TALL
        }
    }

    /** "Friday", if that's today. Named by its day, so it's still true if the midnight redraw comes late. */
    private fun weekday(day: String): String? {
        val parts = day.split("-").mapNotNull { it.toIntOrNull() }
        if (parts.size != 3) return null
        if (day != Mailboxes.today()) return null
        return SimpleDateFormat("EEEE", Locale.getDefault()).format(GregorianCalendar(parts[0], parts[1] - 1, parts[2], 12, 0).time)
    }

    /** The person's own theme colours (sent by the app), or Nova's Lavender Sky, or Taupe. */
    private class Look(val context: Context, val v: RemoteViews, colours: org.json.JSONObject?, val taupe: Taupe?, val room: Room,
                       val step: Int, val firm: Boolean) {
        private val saved = colours ?: org.json.JSONObject()
        private fun colour(name: String, otherwise: Long) = Shade(saved.optLong(name, otherwise).toInt())
        val back = taupe?.back ?: colour("back", 0xFF171221)
        val card = taupe?.card ?: back
        val ink = taupe?.ink ?: colour("ink", 0xFFFFF6EA)
        val strong = taupe?.strong ?: colour("strong", 0xFFCBB4FF)
        val strongInk = taupe?.strongInk ?: colour("strongInk", 0xFF171221)
        val soft = taupe?.soft ?: colour("soft", 0xFF33243F)
        val softInk = taupe?.softInk ?: colour("softInk", 0xFFFFF6EA)
        val line = taupe?.line ?: back

        /** Android 12 and up can hold a day and a night colour and switch by itself. Older: whichever it is now. */
        fun paint(view: Int, how: String, shade: Shade) {
            val dark = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
            if (shade.day != shade.night && Build.VERSION.SDK_INT >= 31) v.setColorInt(view, how, shade.day, shade.night)
            else v.setInt(view, how, if (dark) shade.night else shade.day)
        }

        private fun tinted(shade: Shade, step: Int, part: Glass.Part) =
            Shade(Glass.tint(shade.day, step, part, taupe != null), Glass.tint(shade.night, step, part, taupe != null))

        /** One flat area: rounded and plain, or (Taupe) square with a border. `solid` is 0 to 255. */
        private fun surface(fill: Int, edge: Int, colour: Shade, solid: Int, edgeColour: Shade?, rounded: Int = R.drawable.hb_round) {
            v.setImageViewResource(fill, if (taupe == null) rounded else R.drawable.hb_square)
            paint(fill, "setColorFilter", colour)
            v.setInt(fill, "setImageAlpha", solid)
            v.setViewVisibility(edge, if (edgeColour == null) View.GONE else View.VISIBLE)
            if (edgeColour == null) return
            v.setImageViewResource(edge, if (taupe == null) R.drawable.hb_round_frame else R.drawable.hb_frame)
            paint(edge, "setColorFilter", edgeColour)
            v.setInt(edge, "setImageAlpha", solid)
        }

        fun panel() {
            val colour = if (step == 0) back else tinted(strong, step, Glass.Part.PANEL) // dark glass, also in a light theme
            surface(R.id.hb_back, R.id.hb_edge, colour, Glass.PANEL[step], taupe?.line, R.drawable.hb_card)
        }

        /** White words with a shadow on glass, the theme's own words on anything solid. */
        private fun write(plain: Int, lit: Int, text: String, ink: Shade, white: Boolean, room: Pair<Float, Float>, most: Float) {
            val (on, off) = if (white) lit to plain else plain to lit
            v.setViewVisibility(on, View.VISIBLE)
            v.setViewVisibility(off, View.GONE)
            v.setTextViewText(on, text)
            v.setTextViewText(off, "")
            if (!white) paint(on, "setTextColor", ink)
            fit(on, text, room, most)
        }

        fun words(text: String, picture: Boolean = false) {
            v.setViewVisibility(R.id.hb_words, View.VISIBLE)
            val glass = step > 0
            // Dark as the rest, but fully solid when it's an answer that matters.
            val shade = if (glass) tinted(strong, if (firm) 1 else step, Glass.Part.WORDS) else card
            surface(R.id.hb_words_back, R.id.hb_words_edge, shade, if (firm) 255 else Glass.BUTTON[step], taupe?.line)
            v.setViewVisibility(R.id.hb_words_picture, if (picture) View.VISIBLE else View.GONE)
            v.setInt(R.id.hb_words_picture, "setImageAlpha", if (firm) 255 else Glass.PICTURE[step])
            write(R.id.hb_words_text, R.id.hb_words_lit, text, ink, glass, room.big(picture), room.bigText)
        }
        fun big(text: String, spoken: String, picture: Boolean, tap: PendingIntent) {
            button(R.id.hb_big, text, spoken, true, tap, picture)
            v.setViewVisibility(R.id.hb_big_picture, if (picture) View.VISIBLE else View.GONE)
            v.setInt(R.id.hb_big_picture, "setImageAlpha", Glass.PICTURE[step])
        }
        /** Looks like the smaller buttons. Gives back the colour for the picture. */
        fun ownButton(area: Int, parts: PartsOf, word: String, spoken: String, tap: PendingIntent): Shade {
            val glass = step > 0
            val line = taupe?.line ?: if (step >= 3) Shade(Glass.edge(strong.day), Glass.edge(strong.night)) else null
            surface(parts.fill, parts.edge, if (glass) tinted(soft, step, Glass.Part.OTHER) else soft, Glass.BUTTON[step], line)
            if (word.isEmpty()) for (each in listOf(parts.plain, parts.lit)) v.setViewVisibility(each, View.GONE)
            else write(parts.plain, parts.lit, word, softInk, glass, room.ownWord, 17f)
            v.setContentDescription(area, spoken)
            v.setOnClickPendingIntent(area, tap)
            return if (glass) Shade(0xFFFFFFFF.toInt()) else softInk
        }
        fun button(area: Int, text: String, spoken: String, strongly: Boolean, tap: PendingIntent, picture: Boolean = false) {
            val (fill, edge, plain, lit) = PARTS_OF.getValue(area)
            v.setViewVisibility(area, View.VISIBLE)
            val theme = if (strongly) strong else soft
            // On an answer that matters the main button keeps its own colour, so it can't be missed.
            val glass = step > 0 && !(firm && strongly)
            val shade = if (glass) tinted(theme, if (firm) 1 else step, if (strongly) Glass.Part.MAIN else Glass.Part.OTHER) else theme
            val line = taupe?.line ?: if (glass && !firm && step >= 3) Shade(Glass.edge(strong.day), Glass.edge(strong.night)) else null
            surface(fill, edge, shade, if (firm) 255 else Glass.BUTTON[step], line)
            val (space, most) = when {
                area == R.id.hb_big -> room.big(picture) to room.bigText
                else -> room.button(area) to (if (text.length == 1) 32f else if (room.shape.padding > 12) 24f else 20f)
            }
            write(plain, lit, text, if (strongly) strongInk else softInk, glass, space, most)
            v.setContentDescription(area, spoken)
            v.setOnClickPendingIntent(area, tap)
        }
    }

    /** Their own buttons: a picture, and their word if they chose one. */
    private fun Look.own(buttons: List<OwnButton>, tap: (OwnButton) -> PendingIntent) {
        val places = if (room.shape == Shape.ROOMY) OWN_PARTS else OWN_PARTS.take(2)
        places.forEachIndexed { i, (area, parts, picture) ->
            val b = buttons.getOrNull(i)
            v.setViewVisibility(area, if (b == null) View.GONE else View.VISIBLE)
            if (b == null) return@forEachIndexed
            val ink = ownButton(area, parts, b.word, b.spoken, tap(b))
            v.setImageViewResource(picture, b.drawable)
            paint(picture, "setColorFilter", ink)
        }
    }

    /**
     * How much room the text has, in dp, from the same numbers as the layouts in res/layout.
     * `columns` = how many buttons are showing next to the big area.
     */
    private class Room(context: Context, val shape: Shape, options: Bundle, val columns: Int, val own: Int = 0) {
        companion object {
            /** How many of their own buttons this size can hold and still have every button easy to press. */
            fun ownButtonsThatFit(context: Context, shape: Shape, options: Bundle): Int = when {
                shape == Shape.ROOMY -> OwnButton.MOST
                shape == Shape.LARGE && Room(context, shape, options, 2).h >= 164 -> 2
                else -> 0
            }
        }

        private val upright = context.resources.configuration.orientation != Configuration.ORIENTATION_LANDSCAPE
        private val w = options.getInt(if (upright) AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH else AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 0)
            .let { if (it > 0) it else when (shape) { Shape.TALL -> 140; Shape.WIDE -> 270; else -> 340 } } - shape.padding
        private val h = options.getInt(if (upright) AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT else AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0)
            .let { if (it > 0) it else when (shape) { Shape.TALL -> 160; Shape.WIDE -> 72; Shape.LARGE -> 170; Shape.ROOMY -> 290 } } - shape.padding
        private val one = (w - 6 * columns) / (1.6f + columns) // WIDE: the width of one small button
        private val side = (w - 8) / 2.5f                      // LARGE: the width of the right-hand side
        /** LARGE: what's left above their own row. */
        private val upper = if (own > 0) h - 60 else h
        private val row = if (own > 0) (h - 16) / 3.6f else (h - 8) / 2.6f                       // ROOMY: how tall the buttons are (the card is 1.6 times that)
        val bigText = if (shape.padding > 12) 30f else 20f

        fun big(picture: Boolean): Pair<Float, Float> = when (shape) {
            Shape.TALL -> Pair(w - 8, (h - (if (columns == 3) 108 else 54) - 8) / (if (picture) 2.2f else 1f))
            Shape.WIDE -> Pair(1.6f * one - 8 - (if (picture) 40 else 0), h - 8)
            Shape.LARGE -> Pair(1.5f * side - 16 - (if (picture) 72 else 0), upper - 16)
            Shape.ROOMY -> Pair(w - 24 - (if (picture) 120 else 0), 1.6f * row - 24)
        }
        /** The word on one of their own buttons, under the picture (ROOMY) or next to it (LARGE). */
        val ownWord: Pair<Float, Float> = ((w - 8 * (own - 1).coerceAtLeast(0)) / own.coerceAtLeast(1)).let { each ->
            if (shape == Shape.ROOMY) Pair(each - 12, (row - 12) / 2.1f) else Pair(each - 12 - 34, 40f)
        }
        fun button(area: Int): Pair<Float, Float> = when (shape) {
            Shape.TALL -> Pair((if (area == R.id.hb_b4 || columns == 1) w else (w - 6) / 2) - 8, 46f)
            Shape.WIDE -> Pair(one - 8, h - 2)
            Shape.LARGE -> Pair((if (columns == 3 && area != R.id.hb_b4) (side - 8) / 2 else side) - 8, (upper - 8) / 2 - 2)
            Shape.ROOMY -> Pair((w - 8 * (columns - 1)) / columns - 8, row - 2)
        }
    }

    /**
     * The biggest text at which every WHOLE word fits, up to `most` times the person's own font size.
     * (Android's automatic sizing cuts words in half: "Routin", "su-rvived".)
     */
    private fun Look.fit(view: Int, text: String, room: Pair<Float, Float>, most: Float) {
        val paint = TextPaint().apply { typeface = Typeface.DEFAULT_BOLD }
        // In real pixels. Measured any smaller, every letter's width gets rounded and a long word comes out wrong.
        val dot = context.resources.displayMetrics.density
        val wide = (room.first * 0.95f).coerceAtLeast(20f) * dot // a little slack: phones have their own fonts
        var size = (most * context.resources.configuration.fontScale).coerceAtMost(48f)
        while (size > 9f) {
            paint.textSize = size * dot
            val tallEnough = StaticLayout.Builder.obtain(text, 0, text.length, paint, wide.toInt()).build().height <= room.second * 0.92f * dot
            if (tallEnough && text.split(' ', '\n').all { paint.measureText(it) <= wide }) break
            size -= 0.5f
        }
        v.setTextViewTextSize(view, TypedValue.COMPLEX_UNIT_DIP, size)
    }

    // ── the plumbing ─────────────────────────────────────────────────────────────────

    private fun tapIntent(context: Context, id: Int, action: String): PendingIntent = PendingIntent.getBroadcast(
        context, 0,
        Intent(context, ButtonsReceiver::class.java).setAction(action)
            .setData(Uri.parse("button:$id/$action")) // keeps one button's tap from standing in for another's
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun openApp(context: Context, action: String?): PendingIntent = PendingIntent.getActivity(
        context, 0,
        Intent(context, MainActivity::class.java)
            .setAction(action ?: Intent.ACTION_MAIN)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun redrawIntent(context: Context, which: Int): PendingIntent = PendingIntent.getBroadcast(
        context, which, Intent(context, ButtonsReceiver::class.java).setAction(REDRAW),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    /**
     * Put the ordinary buttons back once a question or a message has run out. Two ways, because
     * Android may pause us in between. Even if both are late, an old "Yes" does nothing (see stage()).
     */
    private fun redrawAfter(context: Context, ms: Long) {
        val app = context.applicationContext
        handler.postDelayed({ drawAll(app) }, ms)
        (app.getSystemService(Context.ALARM_SERVICE) as AlarmManager)
            .set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + ms, redrawIntent(app, 1))
    }

    private fun redrawAtMidnight(context: Context) {
        val midnight = GregorianCalendar().apply {
            add(Calendar.DAY_OF_MONTH, 1)
            set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 30)
        }
        (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager)
            .set(AlarmManager.RTC, midnight.timeInMillis, redrawIntent(context, 2))
    }

    // ── on and off ───────────────────────────────────────────────────────────────────

    private val SIZES = mapOf(
        "small" to SmallButtons::class.java, "wide" to WideButtons::class.java, "large" to LargeButtons::class.java)
    private val PARTS: List<Class<*>> = SIZES.values + ButtonsReceiver::class.java + SettingsDoor::class.java

    /** Off means off: Android doesn't even list the buttons until this has been called. */
    fun switchParts(context: Context, on: Boolean) {
        for (part in PARTS) context.packageManager.setComponentEnabledSetting(
            ComponentName(context, part),
            if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
            PackageManager.DONT_KILL_APP,
        )
    }

    fun cancelAlarms(context: Context) {
        val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        for (which in 1..2) redrawIntent(context, which).let { alarms.cancel(it); it.cancel() }
    }

    /** Ask the home screen to add a set. Null = asked; otherwise why not. */
    fun askToPlace(context: Context, box: String, size: String): String? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return "unsupported"
        val manager = AppWidgetManager.getInstance(context)
        if (!manager.isRequestPinAppWidgetSupported) return "unsupported"
        val part = ComponentName(context, SIZES.getValue(size))
        // Just switched on? Android needs a moment before it knows about the new entry.
        if (manager.getInstalledProvidersForPackage(context.packageName, null).none { it.provider == part }) return "not-yet"
        // Android fills in which button set was added, so this one has to stay changeable. It can
        // only ever reach our own unexported receiver.
        val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
        val done = PendingIntent.getBroadcast(
            context, 3 + SIZES.keys.indexOf(size),
            Intent(context, ButtonsReceiver::class.java).setAction(PLACED).putExtra("box", box),
            PendingIntent.FLAG_UPDATE_CURRENT or mutable,
        )
        return if (manager.requestPinAppWidget(part, null, done)) null else "unsupported"
    }
}

/** The longer sentences, together so they can be read together. No health words in any of them. */
object Words {
    const val SAVED = "Saved. It gets counted when you next unlock the app."
    const val SAVED_FRIENDLY = "You did it! Saved for your next unlock."
    const val CHECKED_ALREADY = "Already checked in today."
    const val ALREADY_ADDED = "You already added numbers today."
    const val NUMBERS_SAVED = "Numbers saved for your next unlock."
    const val NOT_SAVED = "NOT saved. Please open the app and check in there."
    const val LOGGED_OUT = "Logged out. The app is closed."
    const val ALREADY_LOCKED = "It was already locked."
    const val LOGGED_OUT_NOT_CLEARED = "Logged out, but the count couldn't be cleared. Please remove these buttons."
    const val OFF = "These buttons are turned off."
    const val NOT_SET_UP = "Not set up yet. Open the app: Settings, Home screen buttons."
}
