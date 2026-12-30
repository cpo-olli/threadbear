package com.mikerosoft.threadbear.android.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mikerosoft.threadbear.android.LocalModel
import com.mikerosoft.threadbear.android.Updates
import com.mikerosoft.threadbear.android.changePicture
import com.mikerosoft.threadbear.android.removePicture
import com.mikerosoft.threadbear.kit.BackendApi
import com.mikerosoft.threadbear.kit.NotifyMode
import com.mikerosoft.threadbear.kit.PhoneProfile
import com.mikerosoft.threadbear.kit.PhoneRunner
import com.mikerosoft.threadbear.kit.PictureChange
import com.mikerosoft.threadbear.kit.RunnerOrder
import java.time.Instant

/** What the menu's showing: a Material menu has none inside it, so one takes its place (as TaskMenu's). */
private enum class AvatarPage { MAIN, NOTIFY, RUNNERS }

/**
 * Your picture at the top left of the Inbox, and the menu under it, with
 * Settings in it (AvatarMenu.swift). A backend from before API 193 has no
 * picture to give, so there it's the plain menu button.
 */
@Composable
fun AvatarMenu(now: Instant, settings: () -> Unit, runnerOrder: () -> Unit) {
    val model = LocalModel.current
    val shell = model.shell
    val context = LocalContext.current
    val api by model.apiVersions.collectAsStateWithLifecycle()
    val connected by model.connected.collectAsStateWithLifecycle()
    val profile by model.profile.profile.collectAsStateWithLifecycle()
    val change by model.profile.change.collectAsStateWithLifecycle()
    val runners by shell.runners.collectAsStateWithLifecycle()
    val mode by shell.notifyMode.collectAsStateWithLifecycle()
    val token by shell.pushToken.collectAsStateWithLifecycle()
    val update by Updates.available.collectAsStateWithLifecycle()
    val saving = change is PictureChange.Saving
    var expanded by remember { mutableStateOf(false) }
    var page by remember { mutableStateOf(AvatarPage.MAIN) }
    val choose = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> uri?.let(model::changePicture) }
    fun go(then: () -> Unit) { expanded = false; then() }

    Box {
        IconButton(
            onClick = { page = AvatarPage.MAIN; expanded = true },
            modifier = Modifier.semantics {
                contentDescription = (profile.name?.let { "$it, menu" } ?: "Menu") + if (update != null) ", update available" else ""
                if (saving) stateDescription = "Saving your picture"
            },
        ) {
            // A small accent dot when a newer release is out: the menu says what.
            Box {
                if (api >= BackendApi.PROFILE || profile != PhoneProfile()) AvatarFace(profile, change, connected, 34.dp)
                else Icon(Line.Menu, null, Modifier.size(22.dp))
                if (update != null) {
                    // Ringed, to stand off the picture.
                    Box(
                        Modifier.align(Alignment.TopEnd).size(10.dp).clip(CircleShape).background(MaterialTheme.colorScheme.background)
                            .padding(1.5.dp).clip(CircleShape).background(LocalSignals.current.accent),
                    )
                }
            }
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }, modifier = Modifier.widthIn(min = 220.dp)) {
            when (page) {
                AvatarPage.MAIN -> {
                    profile.name?.let {
                        Text(
                            it, Modifier.widthIn(max = 260.dp).padding(horizontal = 12.dp, vertical = 8.dp),
                            style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                    ActionItem("Settings", Line.Settings) { go(settings) }
                    if (shell.canChooseNotifications(token)) MoreItem("Notify me", Line.Bell) { page = AvatarPage.NOTIFY }
                    if (runners.isNotEmpty()) MoreItem("Runners", Line.Cpu, runnersLine(runners, now)) { page = AvatarPage.RUNNERS }
                    update?.let { u -> ActionItem("Update to ${Updates.label(u.date)}", Line.Download) { go { Updates.open(context, u) } } }
                    if (connected && api >= BackendApi.PROFILE) {
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                        PictureItem("Change picture", Line.UserCircle, enabled = !saving) {
                            go { choose.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
                        }
                        if (profile.picture != null) {
                            PictureItem("Remove picture", Line.Trash, enabled = !saving, color = LocalSignals.current.failed) { go(model::removePicture) }
                        }
                    }
                }
                AvatarPage.NOTIFY -> {
                    BackItem("Notify me") { page = AvatarPage.MAIN }
                    NotifyMode.entries.forEach { m ->
                        PickItem(m.label, m == mode) { go { shell.setNotifyMode(m) } }
                    }
                }
                AvatarPage.RUNNERS -> {
                    BackItem("Runners") { page = AvatarPage.MAIN }
                    // Only to read: which are on.
                    runners.forEach { r ->
                        Column(Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) {
                            Text(r.name, style = MaterialTheme.typography.bodyLarge)
                            Text(RunnerOrder.status(r, now), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    if (shell.canChooseRunner(runners)) {
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                        ActionItem("Change the order", Line.List) { go(runnerOrder) }
                    }
                }
            }
        }
    }
}

private fun runnersLine(runners: List<PhoneRunner>, now: Instant): String {
    val online = runners.filter { it.isOnline(now) }
    return when (online.size) {
        0 -> "None online"
        1 -> "${online[0].name} online"
        else -> "${online.size} online"
    }
}

@Composable
private fun PictureItem(
    text: String, icon: ImageVector, enabled: Boolean,
    color: Color = MaterialTheme.colorScheme.onSurface, onClick: () -> Unit,
) = DropdownMenuItem(
    text = { Text(text) }, leadingIcon = { Icon(icon, null, Modifier.size(18.dp)) }, enabled = enabled, onClick = onClick,
    colors = MenuDefaults.itemColors(textColor = color, leadingIconColor = color),
)

/** The picture in a circle, else the name's first letter, else a person. */
@Composable
private fun AvatarFace(profile: PhoneProfile, change: PictureChange<ImageBitmap>, connected: Boolean, size: Dp) {
    val url = profile.picture
    val saving = change as? PictureChange.Saving
    val image = if (saving != null) saving.shown else url?.let(ProjectPictures::image)
    // One that couldn't be fetched offline shows once there's a connection.
    LaunchedEffect(connected, url) { if (connected && url != null) ProjectPictures.retry(url) }
    val letter = profile.letter
    Box(Modifier.size(size).clip(CircleShape), contentAlignment = Alignment.Center) {
        when {
            image != null -> Image(image, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            // On its way: a letter would only flash before it.
            saving == null && url != null && !ProjectPictures.hasFailed(url) ->
                Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceContainerHigh))
            letter != null -> Box(Modifier.fillMaxSize().background(LocalSignals.current.accent), contentAlignment = Alignment.Center) {
                // Sized to the circle, whatever the phone's text size.
                val text = with(LocalDensity.current) { (size * 0.44f).toSp() }
                Text(letter, color = Color.White, fontSize = text, lineHeight = text, fontWeight = FontWeight.SemiBold)
            }
            else -> Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceContainerHigh), contentAlignment = Alignment.Center) {
                Icon(Line.UserCircle, null, Modifier.size(size * 0.6f), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (saving != null) {
            Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.35f)), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(size * 0.5f), color = Color.White, strokeWidth = 2.dp)
            }
        }
    }
}
