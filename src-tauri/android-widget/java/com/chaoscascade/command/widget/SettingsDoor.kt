/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * ✏️ SettingsDoor: press and hold the buttons on the home screen, tap the pencil or gear, and land in
 * Settings, Home screen buttons. (Ren pressed and held, and there was nothing there. 2027-01-02.)
 *
 * It shows nothing itself. It only remembers where the person wants to go and opens the app, and the app
 * asks for the PIN first, as always. Anything can open this door, and all it ever opens is the front door.
 */
package com.chaoscascade.command.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import com.chaoscascade.command.MainActivity

class SettingsDoor : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // "Yes, keep the widget." Without this answer some home screens take it away again.
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id))
        startActivity(
            Intent(this, MainActivity::class.java).setAction(HomeButtons.SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        finish()
    }
}
