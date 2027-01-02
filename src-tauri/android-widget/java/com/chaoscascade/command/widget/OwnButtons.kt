/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * ✋ OwnButtons: up to three buttons somebody set up themselves, on the large size only.
 *
 * 🔒 THE BUTTONS DON'T KNOW WHERE THEY GO. All that's kept out here is a number (1, 2 or 3), a picture from
 * the plain set below, and a word the person typed, if any. What the number opens is in the encrypted
 * database. A tap opens the app and says "number 2", and the app looks it up after the PIN.
 */
package com.chaoscascade.command.widget

import com.chaoscascade.command.R
import org.json.JSONArray
import org.json.JSONObject

class OwnButton(val slot: Int, val picture: String, val word: String) {
    /** What TalkBack says: their own word, or the number and the picture. Never what it opens: we don't know. */
    val spoken get() = word.ifEmpty { "Your button $slot, $picture" }
    val drawable get() = PICTURES.getValue(picture)

    companion object {
        const val MOST = 3
        const val LONGEST_WORD = 14
        /** Plain on purpose: nothing in here is about health. lib/widget/own-buttons.ts has the same names. */
        val PICTURES = linkedMapOf(
            "star" to R.drawable.hb_pic_star, "moon" to R.drawable.hb_pic_moon, "sun" to R.drawable.hb_pic_sun,
            "cloud" to R.drawable.hb_pic_cloud, "leaf" to R.drawable.hb_pic_leaf, "flower" to R.drawable.hb_pic_flower,
            "cup" to R.drawable.hb_pic_cup, "book" to R.drawable.hb_pic_book, "bell" to R.drawable.hb_pic_bell,
            "flag" to R.drawable.hb_pic_flag, "music" to R.drawable.hb_pic_music, "paw" to R.drawable.hb_pic_paw,
        )

        /** Only the three things above get through, whatever else was sent. */
        fun read(list: JSONArray?): List<OwnButton> {
            if (list == null) return emptyList()
            return (0 until list.length()).mapNotNull { i ->
                val j = list.optJSONObject(i) ?: return@mapNotNull null
                val slot = j.optInt("slot", 0)
                val picture = j.optString("picture")
                if (slot !in 1..MOST || picture !in PICTURES) null
                else OwnButton(slot, picture, j.optString("word").filter { !it.isISOControl() }.trim().take(LONGEST_WORD))
            }.distinctBy { it.slot }.sortedBy { it.slot }
        }

        fun write(buttons: List<OwnButton>): JSONArray = JSONArray().also { a ->
            buttons.forEach { a.put(JSONObject().put("slot", it.slot).put("picture", it.picture).put("word", it.word)) }
        }
    }
}
