/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 📮 TapSealer: puts one tap in an envelope that only the unlocked app can open.
 *
 * The home-screen buttons never hold the PIN, the database key, or anything that could open
 * the records. They only hold a PUBLIC key. Whatever is sealed with it can be opened by one
 * thing in the world: the matching private key, which lives inside the encrypted database.
 *
 * Only standard parts, the same ones the app's own code has (WebCrypto):
 *   1. a brand-new AES-256 key for every single tap
 *   2. the tap, encrypted with that key (AES-GCM, which also notices any tampering)
 *   3. that key, locked with the public key (RSA-OAEP, SHA-256)
 * The other half is lib/widget/tap-envelope.ts. Change one, change both, then run
 * `node scripts/widget-crosscheck.mjs`.
 *
 * Plain Java only in this file (no Android classes), so a test can run it without a phone.
 */
package com.chaoscascade.command.widget

import java.security.KeyFactory
import java.security.SecureRandom
import java.security.interfaces.RSAPublicKey
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

object TapSealer {
    const val FORMAT: Byte = 1
    const val RSA_BYTES = 384 // a 3072-bit key
    const val IV_BYTES = 12
    const val TAG_BYTES = 16
    /** Every tap is filled up to this length first, so a tap with numbers looks like one without. */
    const val LETTER_BYTES = 256
    const val ENVELOPE_BYTES = 1 + RSA_BYTES + IV_BYTES + LETTER_BYTES + TAG_BYTES

    private val random = SecureRandom()

    fun randomHex(bytes: Int): String {
        val b = ByteArray(bytes)
        random.nextBytes(b)
        return b.joinToString("") { "%02x".format(java.util.Locale.ROOT, it) }
    }

    /** "I checked in on this day." `day` is the person's own calendar day, YYYY-MM-DD. */
    fun checkLetter(id: String, day: String, atMillis: Long): String =
        """{"v":1,"kind":"check","id":"$id","day":"$day","at":$atMillis}"""

    /**
     * The two numbers, −10 to +10, where 0 is "my usual". `saw` = the day's numbers the buttons were showing
     * when these were picked, if they were showing any. Without it, the app won't replace an answer by itself.
     */
    fun numbersLetter(id: String, day: String, atMillis: Long, body: Int, mind: Int, saw: Pair<Int, Int>? = null): String {
        val seen = if (saw == null) "" else ""","sawBody":${saw.first},"sawMind":${saw.second}"""
        return """{"v":1,"kind":"numbers","id":"$id","day":"$day","at":$atMillis,"body":$body,"mind":$mind$seen}"""
    }

    /** Throws if anything at all is off. The caller must then say "not saved". */
    fun seal(publicKeyDer: ByteArray, mailbox: String, letter: String): ByteArray {
        val plain = letter.toByteArray(Charsets.UTF_8)
        require(plain.size <= LETTER_BYTES) { "letter too long" }
        val filled = ByteArray(LETTER_BYTES) { ' '.code.toByte() } // JSON ignores trailing spaces
        plain.copyInto(filled)

        val publicKey = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(publicKeyDer))
        require((publicKey as RSAPublicKey).modulus.bitLength() == RSA_BYTES * 8) { "unexpected key size" }

        val tapKey = ByteArray(32).also { random.nextBytes(it) }
        val iv = ByteArray(IV_BYTES).also { random.nextBytes(it) }

        val aes = Cipher.getInstance("AES/GCM/NoPadding")
        aes.init(Cipher.ENCRYPT_MODE, SecretKeySpec(tapKey, "AES"), GCMParameterSpec(TAG_BYTES * 8, iv))
        aes.updateAAD(label(mailbox)) // tied to one mailbox: it can't be moved into another
        val sealed = aes.doFinal(filled)

        val rsa = Cipher.getInstance("RSA/ECB/OAEPPadding")
        rsa.init(
            Cipher.ENCRYPT_MODE, publicKey,
            OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA256, PSource.PSpecified.DEFAULT),
        )
        val lockedKey = rsa.doFinal(tapKey)
        tapKey.fill(0)

        val out = byteArrayOf(FORMAT) + lockedKey + iv + sealed
        check(out.size == ENVELOPE_BYTES) { "unexpected envelope size" }
        return out
    }

    private fun label(mailbox: String) = "home-buttons-tap-v1:$mailbox".toByteArray(Charsets.UTF_8)
}
