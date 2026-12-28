// Linux: the app opened from the apps menu leads a session of its own, as
// `setsid` would, so the runner lets it connect.
//
// Before it takes an RPC client, the runner on Linux looks at the session
// the client is in (threadOfPid in runner/src/peer.ts). It starts each
// thread's CLI in a session that CLI leads, so a process still in one is
// that thread's. When a client's session leader has gone, the runner can't
// tell it from a thread's process whose CLI was killed, so it closes the
// connection. Omarchy's launcher runs the menu entry (desktop-app.mjs
// writes it) through gtk-launch, which leads the session the app starts in
// and then exits. From then on the runner closed every connection the app
// made ("session leader has gone"), and the app said Reconnecting for good:
// 121,728 refusals overnight on the Omarchy laptop, 23 Dec 2026.
//
// Only when the launch asks, with --own-session, as the menu entry does.
// An app started any other way stays in the session it was started in, so
// one a thread started through a helper that exits stays the thread's even
// with the thread's mark taken out of its environment (Codex's review, 28
// Dec 2026). Starting a new session on purpose gets past the runner's look
// from any program, `setsid` included: the same-user boundary in
// SECURITY.md. Even when asked, not for an app that carries a thread's mark
// (MARK_NAMES in peer.ts), nor a scripted one. An app that already leads a
// process group can't start a session, and keeps the one it has.

/// What the menu entry passes (desktopEntry in scripts/desktop-app.mjs).
const FLAG: &str = "--own-session";

/// The variables that mark a thread's process (MARK_NAMES in peer.ts).
const THREAD_MARKS: [&str; 4] = [
    "THREADBEAR_THREAD_KEY",
    "THREADBARE_THREAD_KEY",
    "THREADBEAR_THREAD_ID",
    "THREADBARE_THREAD_ID",
];

/// Whether this launch should lead a session of its own: on Linux, when
/// it asked to, no thread's mark is in its environment and no script drives
/// it. An empty mark is no mark, as the runner reads it.
fn wanted(
    linux: bool,
    asked: bool,
    scripted: bool,
    var: impl Fn(&str) -> Option<std::ffi::OsString>,
) -> bool {
    linux
        && asked
        && !scripted
        && THREAD_MARKS
            .iter()
            .all(|k| var(k).is_none_or(|v| v.is_empty()))
}

/// Leads a new session when `wanted` says so. Once, early in `main`, after
/// the helper launches that exit (svg_worker.rs), so those stay in the
/// app's session.
pub(crate) fn lead() {
    if !wanted(
        cfg!(target_os = "linux"),
        std::env::args_os().skip(1).any(|a| a == FLAG),
        crate::scripted::scripted(),
        |k| std::env::var_os(k),
    ) {
        return;
    }
    #[cfg(target_os = "linux")]
    {
        // SAFETY: setsid takes no arguments and changes only this process's
        // session and process group. It fails, changing nothing, when the
        // process already leads a group.
        let led = unsafe { libc::setsid() } != -1;
        threadbear_client::log::write(
            "app",
            if led {
                "leads a session of its own"
            } else {
                "keeps the session it started in, as it leads a process group"
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::wanted;
    use std::ffi::OsString;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<OsString> {
        let pairs: Vec<(String, OsString)> = pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), OsString::from(v)))
            .collect();
        move |k| {
            pairs
                .iter()
                .find(|(key, _)| key == k)
                .map(|(_, v)| v.clone())
        }
    }

    #[test]
    fn a_launch_from_the_menu_on_linux_leads_its_own_session() {
        assert!(wanted(true, true, false, env(&[("HOME", "/home/someone")])));
    }

    #[test]
    fn a_launch_that_doesnt_ask_keeps_its_session() {
        // A thread's helper that starts the app with the thread's mark taken
        // out and then exits: the app stays in the thread's session.
        assert!(!wanted(true, false, false, env(&[])));
    }

    #[test]
    fn only_on_linux() {
        assert!(!wanted(false, true, false, env(&[])));
    }

    #[test]
    fn an_app_a_thread_started_stays_in_the_threads_session() {
        for mark in [
            "THREADBEAR_THREAD_KEY",
            "THREADBARE_THREAD_KEY",
            "THREADBEAR_THREAD_ID",
            "THREADBARE_THREAD_ID",
        ] {
            assert!(!wanted(true, true, false, env(&[(mark, "abc")])), "{mark}");
        }
    }

    #[test]
    fn an_empty_mark_is_no_mark() {
        assert!(wanted(
            true,
            true,
            false,
            env(&[("THREADBEAR_THREAD_ID", "")])
        ));
    }

    #[test]
    fn a_scripted_app_stays_where_it_was_started() {
        assert!(!wanted(true, true, true, env(&[])));
    }
}
