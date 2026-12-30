package com.mikerosoft.threadbear.android

import android.net.Uri
import com.mikerosoft.threadbear.android.ui.ProjectPictures
import com.mikerosoft.threadbear.kit.PendingCommand
import com.mikerosoft.threadbear.kit.PhoneBackend
import com.mikerosoft.threadbear.kit.PhoneProfile
import com.mikerosoft.threadbear.kit.TransportError
import kotlinx.coroutines.withTimeoutOrNull

/** How long the backend has to take a new picture, once it's up. */
private const val SET_MS = 30_000L

/** A photo from this phone as your picture: the middle square of it, shown at once (AvatarMenu.swift's changePicture). */
fun AppModel.changePicture(uri: Uri) {
    val epoch = currentPairingEpoch
    profile.save(profile.profile.value.picture?.let(ProjectPictures::image)) { show ->
        val ready = PhotoDecoding.portrait(appContext, uri) ?: throw TransportError.Server("That photo couldn't be read.")
        show(ready.thumbnail)
        val photo = PickedPhoto(ready.jpeg, ready.thumbnail)
        try {
            val id = upload(listOf(photo), expectedEpoch = epoch).images.single()
            val saved = live(epoch).setPicture(id)
            photo.markSent(deleteLocal = false)
            // The one that's here already, rather than a blank while it's fetched back.
            saved.picture?.let { ProjectPictures.keep(it, ready.thumbnail) }
            saved
        } finally {
            photo.abandon()
        }
    }
}

fun AppModel.removePicture() {
    val epoch = currentPairingEpoch
    profile.save(null) { live(epoch).setPicture(null) }
}

private fun AppModel.live(epoch: Int): PhoneBackend = liveBackend(epoch) ?: throw TransportError.Server("Not connected.")

private suspend fun PhoneBackend.setPicture(id: String?): PhoneProfile =
    withTimeoutOrNull(SET_MS) { setProfilePicture(id) } ?: throw TransportError.Network("no answer", says = PendingCommand.OUT_OF_REACH)
