package com.mikerosoft.threadbear.kit

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject

class ProfileTest {
    private val sam = PhoneProfile("Sam", "https://x.convex.cloud/api/storage/1")

    @Test fun aLetterStandsInForThePicture() {
        assertEquals("S", PhoneProfile("sam lee").letter)
        assertEquals("É", PhoneProfile(" (Élodie)").letter)
        assertNull(PhoneProfile("🐻").letter)
        assertNull(PhoneProfile().letter)
    }

    @Test fun theProfileIsReadAndItsPictureSetOrTakenAway() = runTest {
        val t = FakeTransport().apply {
            subscriptions = { _, _ -> listOf("""{"name":"Sam","picture":"https://x.convex.cloud/api/storage/1","later":true}""", "{}") }
            mutations = { _, _ -> """{"name":"Sam"}""" }
        }
        val b = PhoneBackend(t, "x")
        assertEquals(listOf(sam, PhoneProfile()), b.profile().toList())
        assertEquals(sam, PhoneProfile.read(parseJson(sam.json.toString()) as JsonObject))
        assertEquals(PhoneProfile("Sam"), b.setProfilePicture("file1"))
        assertEquals("\"file1\"", t.calls.last().second["storageId"].toString())
        b.setProfilePicture(null)
        assertEquals("phone:setProfilePicture" to setOf("token"), t.calls.last().let { it.first to it.second.keys })
    }

    @Test fun aNewPictureShowsAtOnceAndTakesNoOtherMeanwhile() = runTest {
        val kept = mutableListOf<PhoneProfile?>()
        val keeper = ProfileKeeper<String>(this, sam, remember = { kept += it })
        val answer = CompletableDeferred<PhoneProfile>()
        assertTrue(keeper.save("old") { show -> show("new"); answer.await() })
        assertEquals(PictureChange.Saving("old"), keeper.change.value)
        runCurrent()
        assertEquals(PictureChange.Saving("new"), keeper.change.value)
        assertFalse(keeper.save(null) { error("a second one ran") })
        val after = sam.copy(picture = "https://x.convex.cloud/api/storage/2")
        answer.complete(after)
        advanceUntilIdle()
        assertEquals(after to PictureChange.None, keeper.profile.value to keeper.change.value)
        assertEquals(listOf<PhoneProfile?>(after), kept)
    }

    @Test fun oneThatFailsPutsBackWhatWasThereAndSaysWhy() = runTest {
        val said = mutableListOf<String>()
        val keeper = ProfileKeeper<String>(this, sam, failed = { said += it })
        keeper.save(null) { throw TransportError.Server("that photo has gone") }
        advanceUntilIdle()
        assertEquals(sam to PictureChange.None, keeper.profile.value to keeper.change.value)
        keeper.save(null) { throw TransportError.Network("Failed to connect to /10.0.0.4:443") }
        advanceUntilIdle()
        assertEquals(listOf("Couldn't change your picture. That photo has gone", "Couldn't change your picture. ${PendingCommand.OUT_OF_REACH}"), said)
        assertTrue(keeper.save("again") { sam }, "it can be tried again")
        advanceUntilIdle()
    }

    /** Its answer is the old backend's, and so is why it failed. */
    @Test fun oneOnItsWayAsThePairingChangesIsDropped() = runTest {
        for (fails in listOf(false, true)) {
            val said = mutableListOf<String>()
            val keeper = ProfileKeeper<String>(this, sam, failed = { said += it })
            val go = CompletableDeferred<Unit>()
            keeper.save("old") { show -> go.await(); show("new"); if (fails) error("gone") else sam }
            runCurrent()
            keeper.forget()
            val ann = PhoneProfile("Ann")
            keeper.receive(ann)
            val next = CompletableDeferred<PhoneProfile>()
            keeper.save("hers") { next.await() }
            go.complete(Unit)
            runCurrent()
            assertEquals(ann to PictureChange.Saving("hers"), keeper.profile.value to keeper.change.value)
            assertEquals(emptyList(), said)
            next.complete(ann)
            advanceUntilIdle()
        }
    }

    /** The middle square, never blown up past the photo's own short side. */
    @Test fun aPortraitIsTheMiddleSquare() {
        assertEquals(PhotoPrep.Square(1024, 512, 256, 0, 512), PhotoPrep.portrait(4000, 2000))
        assertEquals(PhotoPrep.Square(512, 910, 0, 199, 512), PhotoPrep.portrait(1080, 1920))
        assertEquals(PhotoPrep.Square(300, 200, 50, 0, 200), PhotoPrep.portrait(300, 200))
        assertEquals(PhotoPrep.Square(100_000, 1, 49_999, 0, 1), PhotoPrep.portrait(100_000, 1))
    }
}
