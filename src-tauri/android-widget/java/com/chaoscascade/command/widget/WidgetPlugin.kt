/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔌 WidgetPlugin: how the unlocked app talks to the home-screen buttons (lib/widget/bridge.ts).
 *
 * The app side does all the unlocking. Nothing secret ever comes through here: a public key, a
 * random mailbox id, colours, and (only when the person chose it) the day count.
 */
package com.chaoscascade.command.widget

import android.app.Activity
import android.content.Intent
import android.util.Base64
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject

@TauriPlugin
class WidgetPlugin(private val activity: Activity) : Plugin(activity) {
    private val boxes get() = Mailboxes(activity)

    override fun load(webView: WebView) {
        AppState.unlocked = false // a fresh page has no key
        notice(activity.intent)
    }

    override fun onNewIntent(intent: Intent) = notice(intent)

    /** Did the person come in through the Routines button, one of their own, or the pencil? Remember it until they're past the PIN. */
    private fun notice(intent: Intent?) {
        val again = (intent?.flags ?: 0) and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        val action = intent?.action
        val own = action?.takeIf { it.startsWith(HomeButtons.OWN) }?.removePrefix(HomeButtons.OWN)?.toIntOrNull()
        AppState.wanted = when {
            again -> null
            action == HomeButtons.ROUTINES -> "routines"
            action == HomeButtons.SETTINGS -> "settings"
            own != null && own in 1..OwnButton.MOST -> "own-$own" // only the number: nobody out here knows more
            else -> null
        }
    }

    /** The error text is ours and plain: no file names, no ids. */
    private fun answer(invoke: Invoke, work: () -> JSObject?) = try {
        invoke.resolve(work())
    } catch (e: Exception) {
        invoke.reject("home buttons: ${e.javaClass.simpleName}")
    }
    private fun box(invoke: Invoke): String =
        invoke.getArgs().getString("box").also { require(Mailboxes.isBoxId(it)) }
    private fun words(invoke: Invoke, name: String): List<String> {
        val a = invoke.getArgs().optJSONArray(name) ?: return emptyList()
        return (0 until a.length()).map { a.getString(it) }
    }

    /** Locked or unlocked? And is there somewhere the person wanted to go? (Asked once, then forgotten.) */
    @Command
    fun session(invoke: Invoke) = answer(invoke) {
        AppState.unlocked = invoke.getArgs().optBoolean("unlocked", false)
        val wanted = if (AppState.unlocked) AppState.wanted.also { AppState.wanted = null } else null
        JSObject().put("wanted", wanted ?: "")
    }

    @Command
    fun status(invoke: Invoke) = answer(invoke) {
        val box = box(invoke)
        if (!boxes.exists(box)) JSObject().put("exists", false)
        else {
            val s = boxes.settings(box)
            JSObject().put("exists", true).put("show", s.optBoolean("show", false)).put("numbers", s.optBoolean("numbers", false)).put("look", s.optString("look", "plain"))
                .put("clear", s.optInt("clear", 0)).put("style", s.optString("style", "theme"))
                .put("slots", OwnButton.write(OwnButton.read(s.optJSONArray("slots"))))
                .put("placed", HomeButtons.placed(activity, box)).put("waiting", boxes.waiting(box).size)
                .put("unreadable", boxes.unreadable(box))
        }
    }

    @Command
    fun setup(invoke: Invoke) = answer(invoke) {
        val a = invoke.getArgs()
        val key = Base64.decode(a.getString("key"), Base64.DEFAULT)
        TapSealer.seal(key, box(invoke), "{}") // if this phone can't lock with this key, find out now
        boxes.create(box(invoke), key, settings(a))
        HomeButtons.switchParts(activity, true)
        null
    }

    private fun settings(a: JSONObject): JSONObject = JSONObject().put("v", 1)
        .put("show", a.optBoolean("show", false))
        .put("numbers", a.optBoolean("show", false) && a.optBoolean("numbers", false))
        .put("look", if (a.optString("look") == "unicorn") "unicorn" else "plain")
        .put("style", a.optString("style").takeIf { it in Taupe.STYLES } ?: "theme")
        .put("clear", a.optInt("clear", 0).coerceIn(0, 100))
        .put("colours", a.optJSONObject("colours") ?: JSONObject())

    @Command
    fun configure(invoke: Invoke) = answer(invoke) {
        val box = box(invoke)
        require(boxes.exists(box))
        // Their own buttons have their own door (ownButtons), so they're carried over, never changed here.
        boxes.saveSettings(box, settings(invoke.getArgs()).put("slots", OwnButton.write(OwnButton.read(boxes.settings(box).optJSONArray("slots")))))
        HomeButtons.switchParts(activity, true) // an app update may have brought a new size along
        HomeButtons.drawAll(activity)
        null
    }

    /** Their own buttons: number, picture, word. Anything else that might be sent along is dropped. */
    @Command
    fun own(invoke: Invoke) = answer(invoke) {
        val box = box(invoke)
        require(boxes.exists(box))
        boxes.saveSettings(box, boxes.settings(box).put("slots", OwnButton.write(OwnButton.read(invoke.getArgs().optJSONArray("slots")))))
        HomeButtons.drawAll(activity)
        null
    }

    /** Only the colours, whatever else is being changed at the same moment. */
    @Command
    fun recolour(invoke: Invoke) = answer(invoke) {
        val box = box(invoke)
        require(boxes.exists(box))
        boxes.saveSettings(box, boxes.settings(box).put("colours", invoke.getArgs().getJSONObject("colours")))
        HomeButtons.drawAll(activity)
        null
    }

    /** The readable copy. Refused (and erased) unless showing is switched on. */
    @Command
    fun show(invoke: Invoke) = answer(invoke) {
        val box = box(invoke)
        require(boxes.exists(box))
        val a = invoke.getArgs()
        val n = a.optJSONObject("numbers")?.takeIf { it.optString("day") == Mailboxes.today() }
        boxes.saveShown(box, a.getInt("count"), a.optString("day", ""), n?.let { Mailboxes.Numbers(it.getInt("body"), it.getInt("mind")) })
        HomeButtons.drawAll(activity)
        null
    }

    /** Log out was pressed in the app: erase every readable copy until the next unlock. */
    @Command
    fun hide(invoke: Invoke) = answer(invoke) {
        HomeButtons.hideShown(activity)
        null
    }

    /** Hand over some sealed taps. They stay on disk until `settle` says they're safely filed. */
    @Command
    fun take(invoke: Invoke) = answer(invoke) {
        val list = JSArray()
        for (f in boxes.waiting(box(invoke), 50))
            list.put(JSObject().put("name", f.name).put("envelope", Base64.encodeToString(f.readBytes(), Base64.NO_WRAP)))
        JSObject().put("taps", list)
    }

    @Command
    fun settle(invoke: Invoke) = answer(invoke) {
        val box = box(invoke)
        words(invoke, "filed").forEach { boxes.forgetTap(box, it) }
        words(invoke, "unreadable").forEach { boxes.setAside(box, it) }
        if (invoke.getArgs().optBoolean("clearUnreadable", false)) boxes.clearUnreadable(box)
        null
    }

    /** Erase this mailbox. When it was the last one, the buttons leave Android's list as well. */
    @Command
    fun remove(invoke: Invoke) = answer(invoke) {
        boxes.remove(box(invoke))
        HomeButtons.drawAll(activity) // blank them before anything else
        if (boxes.all().isEmpty()) {
            HomeButtons.cancelAlarms(activity)
            HomeButtons.switchParts(activity, false)
        }
        null
    }

    @Command
    fun place(invoke: Invoke) = answer(invoke) {
        val box = box(invoke)
        require(boxes.exists(box))
        JSObject().put("problem", HomeButtons.askToPlace(activity, box, invoke.getArgs().getString("size")) ?: "")
    }
}
