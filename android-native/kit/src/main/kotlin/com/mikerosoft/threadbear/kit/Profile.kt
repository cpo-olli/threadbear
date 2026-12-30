package com.mikerosoft.threadbear.kit

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Whose Threadbear it is (`phone:profile`, backend API 193; Profile.swift).
 * The Mac fills both in the first time it can, and the picture can be
 * changed on a phone.
 */
data class PhoneProfile(
    val name: String? = null,
    /** Where the picture is in the backend's file storage. A changed picture is a new file, so a new address. */
    val picture: String? = null,
) {
    /** What stands in for a picture: the name's first letter, or null with no name. */
    val letter: String? get() {
        val points = name?.codePoints()?.toArray() ?: return null
        return points.firstOrNull(Character::isLetterOrDigit)?.let { String(Character.toChars(it)).uppercase() }
    }

    val json: JsonObject get() = buildJsonObject {
        name?.let { put("name", it) }
        picture?.let { put("picture", it) }
    }

    companion object {
        fun read(o: JsonObject) = PhoneProfile(o.str("name"), o.str("picture"))
    }
}

/** A picture on its way to the backend, or being taken away. */
sealed class PictureChange<out I> {
    data object None : PictureChange<Nothing>()
    /** The new one shows at once, under a spinner; null: it's being removed. */
    data class Saving<I>(val shown: I?) : PictureChange<I>()
}

/**
 * The profile as this phone shows it, and the one change to its picture that
 * can be on its way ([I] is the app's bitmap). What comes back is kept only
 * while it's still the same pairing's ([forget]), and a failure puts back
 * what was there. Main thread only.
 */
class ProfileKeeper<I>(
    private val scope: CoroutineScope,
    saved: PhoneProfile = PhoneProfile(),
    private val remember: (PhoneProfile?) -> Unit = {},
    /** Why a change didn't go through. */
    private val failed: (String) -> Unit = {},
) {
    private val _profile = MutableStateFlow(saved)
    val profile: StateFlow<PhoneProfile> = _profile
    private val _change = MutableStateFlow<PictureChange<I>>(PictureChange.None)
    val change: StateFlow<PictureChange<I>> = _change
    /** Which pairing it's of: a change started on another is dropped. */
    private var pairing = 0

    fun receive(heard: PhoneProfile) {
        if (_profile.value == heard) return
        _profile.value = heard
        remember(heard)
    }

    /** Unpaired, or paired with another backend. */
    fun forget() {
        pairing++
        _profile.value = PhoneProfile()
        _change.value = PictureChange.None
        remember(null)
    }

    /**
     * Makes a change: `now` shows under the spinner, then what `work` shows
     * (the new picture, once it's read). False while one's on its way.
     */
    fun save(now: I?, work: suspend (show: (I) -> Unit) -> PhoneProfile): Boolean {
        if (_change.value is PictureChange.Saving) return false
        val mine = pairing
        _change.value = PictureChange.Saving(now)
        scope.launch {
            try {
                val answer = work { if (pairing == mine) _change.value = PictureChange.Saving(it) }
                if (pairing == mine) receive(answer)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // A network's own words are for a log ("Failed to connect to /10.0.0.4").
                val why = if (e is TransportError.Network) PendingCommand.OUT_OF_REACH else e.message ?: "Something went wrong."
                if (pairing == mine) failed("Couldn't change your picture. ${why.replaceFirstChar(Char::uppercase)}")
            } finally {
                if (pairing == mine) _change.value = PictureChange.None
            }
        }
        return true
    }
}
