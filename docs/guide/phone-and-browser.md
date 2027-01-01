## Your phone and a browser
<!-- slug: phone-and-browser -->

<!-- picture: /clips/phone.mp4 alt: Your threads on your iPhone, answered from anywhere -->

The Threadbear iPhone app is for when you're away from the Mac: ask a
thread a question, steer it, answer the ones that need you, start new
ones, and see how they're all getting on.

While writing a reply, tap a message in the thread to dismiss the keyboard.

An open thread keeps up with new messages while you're at the bottom. Scroll
up to read back and it stays where you are, whatever comes in, until you
scroll back down or send something. The website does the same.

Your picture at the top left of the Inbox, on the iPhone and on Android, opens a menu with **Settings**,
**Notify me**, which of your computers are online (**Runners**), and **Change picture**. The
first picture is the one on the GitHub account your main Mac's `gh` command line tool is
signed in to. Without one you get the first letter of your name. A picture you choose
shows on every phone you've paired, and **Remove picture** goes back to the letter.
In version 1.0.11 of the iPhone app there's no picture, and **Settings** is in the bar at the bottom.

The bar at the bottom of the iPhone Inbox opens **Tasks**
(when enabled), **Projects** and **Live pages**, with a round **New** beside it. With Tasks
on, **New** asks whether you want a new thread or a new task. It hides while you search.
In the sample app, **Settings**, under your picture, is where you can **Leave the demo**.

On an iPhone Duo that's unfolded, your threads stay in a list on the left with the open
one on the right. Tap another in the list to switch to it: the open one's row is marked, and
anything you'd typed is there when you come back to it, until you close the app. Tasks and the
other pages open on the right too, over the thread, and Back returns to it. Archive or hibernate
the open thread and the right side says **No thread open** until you pick another. Fold or unfold
it whenever you like: the same thread stays open where you were reading, with what you were
typing. Folded, and on every other iPhone, a thread opens over the list.

The Inbox sorts threads the way the Mac's does, into Starred, Inbox,
Running, Hibernating and Archived. A thread that finished saying it needs nothing from you is done
there too: it doesn't rise to the top or count towards what needs you,
though it shows as unread until you open it. To star a thread, swipe its row to the right, or use the menu when
you press and hold it or the ... menu inside it. All but Starred and Inbox start folded, showing how many they hold; tap a
heading to open or fold it (the Inbox always stays open), and the phone remembers. Each heading stays at the top while you scroll through its threads, and a thread that changes heading travels there, so one finishing rises from Running into the Inbox. A folded Archived isn't
loaded at all, nor the hibernated threads in a folded Hibernating, so the
phone fetches less. A thread's finished turns
fold into one Worked line above the reply, as on the Mac; tap it to see
the work. Swipe right on a thread's messages to go back, and left to go
forward again to the thread you just left, with the Mac's card saying where
letting go lands. A code block or table that can still scroll keeps the
swipe. The search at the top of the inbox finds any thread, hibernating
and archived ones too, by its title, last reply, project, the librarian's
search words for it, or a word said anywhere in it. What a thread needs from you shows under its reply with the
likely answers as buttons (type in the box to say something else; the one you tap spins until the runner has it, and the card comes back if it's refused). To add details to an answer, write them in the card's Add details box under the answers before you tap one: they go after your pick in the same message, as words typed in the Mac's message box do. To answer in your own words instead, write them there and send them without tapping an answer (the arrow in the box on an iPhone, **Send** under it on Android or when there are several questions). On the website, pick on the card and write in the message box, and Send takes both.
A thread that's done offers its suggested next steps and Archive, which takes you back to the inbox as its row slides away. Hibernate from a thread's ... menu does the same, with its row sinking towards the Hibernating heading. Archiving or hibernating a thread pops a short toast at the bottom with Undo (for six seconds, or swipe it away). Clear the last thread from the inbox and the bear waves at you, the once. Pull the inbox down and let go to reconnect to your Mac's mirror, if the list ever looks stuck. A new thread from the phone or the website starts in your default folder; pick its model and effort under the message, or leave them on Default. With more than one runner it starts on the first one that's online in your order, so a sleeping Mac doesn't hold it up; pick another under Runner, or change the order in Settings > Runners > Change the order.

On your phone, pick a sleeping Mac and tap **Queue**. The Inbox shows **Waiting for** that Mac. You can close the app while it waits. The Mac has up to 14 days to take the request.

Once the app has connected to a backend with offline capture, you can also queue a new text chat with no signal. **On this phone** means it still needs to reach the server. If you closed the app, open it again when you have signal. Threadbear sends the chat to the runner you picked. Unpairing clears anything still on the phone. Photos and videos need a connection.

A thread that starts right away opens automatically. One that starts later appears in the Inbox. If it couldn't start, the row says why; tap it to open it again as you left it, photos and choices too. While a thread is working and nothing's typed, Send turns into Stop, as on the Mac, here and on the website; it spins until the turn has stopped. Anything typed while it works goes into that turn instead. Paste a photo straight into any message box, or add a photo or video with the `+` button: it goes in where the cursor is as a chip, "Picture 1" or "Video 1", as on the Mac, and pictures and videos in your messages show as chips too. Videos are compressed on the phone to MP4 with location metadata stripped; clips up to 10 MB upload in one go, and longer clips up to 108 MB split into 9 MB chunks that your Mac stitches back into the thread's `media/` folder. The photos (and videos up to 10 MB) you sent show over your message, where the Mac uploaded them for your website (on unless `"sync": { "pastedPictures": false }`); one that stayed on the Mac leaves a "[1 picture]" line or video file chip instead. Pictures an agent puts in its reply or pins show in the thread, and animated GIFs play (one of hundreds of frames, or too big or fast to keep decoding, shows its first frame still, and Android plays four at once at most); tap one to see it full screen and pinch to zoom. An MP4 or MOV video an agent pins shows its first frame with a play button, and plays when you tap it. Anything over 10 MB, a video bigger than 8K, not H.264, HEVC or AV1, or whose picture size can't be read, or from a thread that's been quiet for over two weeks, says it's on your Mac. Rename a thread from its ... menu or the menu when you press and hold its row: the new title shows straight away, and goes back with the error if your Mac can't take it. To point one thread at another, use Copy Thread ID in the same menus, and paste it into a message, here or on the Mac: it goes in as a link to that thread, with its title. When the Mac a thread runs on is asleep or offline, its message box says so, and what you send waits for it: each message shows faded with a Cancel under it until that Mac takes it, and Cancel puts its words back in the box. It can send notifications too,
though you don't need them for any of that. It pairs with your Mac by scanning a
QR code: on the Mac, Settings (⌘,) > Phone & browser > Show the code, then
scan it with Scan the code in the iPhone or Android app (not the Camera app:
the code isn't a link, so the Camera only shows it as text). Keep the code to
yourself: it works once, for ten minutes, and whoever scans it first can run
your agents. To pair a phone that's paired already, Unpair it in its Settings
first. The same tab lists each paired phone and browser with
when it was paired and until when (90 days), and Revoke signs one out and
stops its notifications. Anything it sent that a runner hasn't picked up yet
(a message for a Mac that's asleep, say) is dropped then too, and shows as
failed, as it is once a phone's or browser's sign-in runs out; Settings > Unpair this phone on the iPhone forgets it from that side. The
terminal command setup used to print still works too:

    swift ios/scripts/pair-qr.swift --prod --url <your deployment URL>

If you have them on, notifications reach your phone only while you're away
from the Mac by default. Threadbear counts you as at the Mac when the app is open and you've
used the keyboard or mouse in the last two minutes, and as away when the Mac
is asleep. On the iPhone or Android phone, Settings > Notify me changes it
to Always or Never. A thread you have open on the phone, with the app on
screen, sends that phone no notification; other threads still do. Leave the
thread, switch app or lock the screen, and its notifications come again. A
notification goes away by itself once its thread no longer needs you: when
you open it on the phone, deal with it on the Mac, or archive or hibernate
it. A thread you've archived or hibernated sends none, even one held back
while you were at the Mac; a hibernated one that still needs you when it
wakes sends one then.

Your threads also have a website, on your own Convex deployment. To sign a
browser in, click **Sign in with Threadbear** on the website (which opens an
approval modal in Threadbear on your Mac), use Settings > Phone & browser >
Open signed in, or run `npm run web:sign-in` from your Threadbear folder. Each
thread has its own link. Open on the web in a thread's ... menu on the Mac
takes you there, and the Copy link button on the website copies it. It works
anywhere you're signed in. Its sidebar works
like the Mac's: drag its edge to resize it (double-click to reset), click a
heading to fold it, sort the Inbox from the arrows on its heading, and search
or filter from the top. The filter is only on the website: it picks threads
that need you, unread or shared ones, or one project or folder. The rail down
its left edge opens your schedules, projects, runners and each login's usage.
A schedule can be paused or run from there, and a runner shows how busy its
machine is, with an orange dot on its tile while it's low on memory or disk.
Other changes are done on the Mac or by asking an agent. The gear
has the appearance and Sign out. Pictures you paste show there too: they go to
your Convex deployment as they are, so nothing can scrub a secret from one, and
`"sync": { "pastedPictures": false }` in `runner.json` keeps them on the Mac. A tool line opens to what the tool did if its runner has full sync on (it starts off; `tb settings full on|off` changes it, and docs/on-your-mac.md says what it sends), and its screenshots show when you tap them. The pencil beside the search starts a new
thread in the runner's default folder, with pickers for runner, model and
effort (or Default for each). On your Mac,
`threadbear://thread/<id>` opens a thread in the app instead (the Open
thread button on a tab BrowserBear has marked for an agent uses it). Another
app can start a thread for you with `threadbear://new?text=<words>`, plus
`project=<id>` and `folder=<one of its folders>` on the Mac: the new-thread
box opens with the words in it, in that project and folder if this Mac has
them, and nothing is sent until you press Send. The iPhone app takes the same
link and opens its New thread sheet with the words (Earshot's Ask Claude
button uses it to start a thread that works out who a voice was). To start
one from a screenshot, selected words or a web page, tap Share in any iPhone
app and pick Threadbear (from the version after 1.0.11): add a note if you like and tap Start. It goes to the
first runner online in your order, without opening the app. With no
connection, Save it for later keeps it, and Threadbear opens it as a new
thread, not yet sent, next time you're in the app with a connection. If
Threadbear isn't in the row of apps, scroll to its end, tap More and add it. The desktop
app also takes `threadbear://settings`, which opens Settings on General, and
`threadbear://settings/<section>`, which opens the section it names (`general`,
`models`, `pools`, `runners`, `devices` or `keyboard`), both from outside the
app and from links inside a thread.

To let someone else read a thread, click the share button beside a
thread's ... menu and pick Anyone with the link, then Copy link. It's a
read-only page anybody can open, which follows the thread as it carries on.
It reads like a short write-up: each of your messages, the work folded
into one "Worked for" line (open it for one line per step), the answer,
and the pictures, but not tool output, the folder or the cost. Pasted
into Slack, X or Messages, the link shows the thread's title, the start
of its last reply and its first picture. Only you stops the link working (sharing again brings
the same link back), and the arrows beside the link make a new one, which
stops the old. The same Share button is on the website, on your thread's
page and on the shared page while you're signed in. On the iPhone and in
the Android app, it's Share… in a thread's menu: turn on Share with a
link, then copy it or send it from Messages, Mail or any app, and New link
makes a new one, which stops the old. With the Mac asleep the change
waits for it, and the sheet says so.

To share a thread without its pictures, turn off Include pictures under the
same button. The page then says "Private picture" where one was, the link's
preview has none, and a link to one of the pictures stops working. It hides
the pictures, not the words: file names in the steps, and anything written
about a picture, still show, and a picture an agent wrote as a web address is
still a link to it. It stays off for that thread until you turn it
back on. If the switch isn't there, the computer the thread is on needs a
newer Threadbear.

The Mac app also draws a picture an agent writes into its reply with a path
on your Mac (`![a chart](/path/to/chart.png)`), rather than showing a link.
A picture written as a web address (`![a chart](https://example.com/c.png)`)
is a link everywhere, on the Mac, the phone and the website: tap or click
it to open it in your browser. Threadbear never fetches one by itself, so
whoever runs that site can't tell you're reading. On the phone a reply
draws its first 10 pictures; any past that show as their names.

The website also has a Machines page, at `/machines` on your website's
address, for whoever's signed in there: it draws each of the backend's
state machines (so far, how a message or request from your phone or the
Mac travels to a runner: waiting, taken, done or failed, and lapsed when a
runner never says how it went; and how a thread moves to another Mac, from
asking through packing and unpacking to done; and another Mac's request
for a new thread, waiting for you, being started, allowed, denied or
closed; a deleted thread's old messages being cleared away; and your backend
signing up with the push relay for phone notifications), with how many are in each state right now,
and any one's history. It's for looking into something that seems stuck; it
changes nothing.

### On Android

There's an Android app too, for the same things: your inbox, answering
threads, starting new ones and notifications. It isn't on Google Play yet,
so you install it yourself from GitHub, where each Threadbear release puts
a new copy:

1. On your Android phone, download
   [the latest Threadbear APK](https://github.com/mikecann/threadbear/releases/latest/download/threadbear-android.apk).
2. Open it from your downloads. The first time, Android asks whether your
   browser may install apps: allow it, then tap Install.
3. Open Threadbear and pair it with Scan the code, as above.

After that it looks for new releases itself. When one's out, its inbox
menu and Settings show "Update to" and the release's date, and tapping it
downloads the new APK to install over the top, still paired. Notifications
come through Google's Firebase, so a phone without Google Play services
gets everything but those.
