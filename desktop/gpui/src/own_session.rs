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
// (MARK_NAMES in peer.ts), nor a scripted one, nor one whose session is led
// by a live process with a thread's mark. That's a thread's CLI, which the
// runner starts in a session it leads, so a thread that opens the menu entry
// through a helper that takes the marks out and exits still has its app
// counted as the thread's (Codex's second review). A leader that has gone,
// as gtk-launch soon does, or has no mark, is no thread's. An app that
// already leads a process group can't start a session, and keeps the one it
// has.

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

/// Whether a process's environment, as /proc/<pid>/environ has it (each
/// NAME=value ending in a NUL), carries a thread's mark that isn't empty.
#[cfg_attr(
    all(not(target_os = "linux"), not(test)),
    expect(dead_code, reason = "only Linux reads a session leader's environment")
)]
fn marked(environ: &[u8]) -> bool {
    environ.split(|b| *b == 0).any(|entry| {
        THREAD_MARKS.iter().any(|k| {
            entry
                .strip_prefix(k.as_bytes())
                .and_then(|rest| rest.strip_prefix(b"="))
                .is_some_and(|value| !value.is_empty())
        })
    })
}

/// Whether this process's session is led by a live process with a thread's
/// mark. One that has gone or is exiting has nothing to read; one that's
/// there but can't be read counts as a thread's, so the app keeps its
/// session.
#[cfg(target_os = "linux")]
fn in_a_threads_session() -> bool {
    // SAFETY: getsid(0) only reads this process's session id.
    let leader = unsafe { libc::getsid(0) };
    if leader <= 1 || u32::try_from(leader).ok() == Some(std::process::id()) {
        return false;
    }
    match std::fs::read(format!("/proc/{leader}/environ")) {
        Ok(environ) => marked(&environ),
        Err(e) => !leader_gone(&e),
    }
}

/// Whether reading a leader's environment failed because it has gone:
/// NotFound once it has, and ESRCH while it's exiting, as gtk-launch may be
/// as the app starts (Codex's third review). Any other failure isn't.
#[cfg(unix)]
#[cfg_attr(
    all(not(target_os = "linux"), not(test)),
    expect(dead_code, reason = "only Linux reads a session leader's environment")
)]
fn leader_gone(e: &std::io::Error) -> bool {
    e.kind() == std::io::ErrorKind::NotFound || e.raw_os_error() == Some(libc::ESRCH)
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
        if in_a_threads_session() {
            threadbear_client::log::write("app", "stays in the thread's session it started in");
            return;
        }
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
    #[cfg(unix)]
    use super::leader_gone;
    use super::{marked, wanted};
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

    #[test]
    fn a_threads_cli_leading_the_session_is_marked() {
        assert!(marked(
            b"HOME=/home/someone\0THREADBEAR_THREAD_KEY=abc\0PATH=/usr/bin\0"
        ));
        assert!(marked(b"THREADBARE_THREAD_ID=t1"));
    }

    #[test]
    fn a_launcher_leading_the_session_is_not() {
        assert!(!marked(b"HOME=/home/someone\0WAYLAND_DISPLAY=wayland-1\0"));
        assert!(!marked(b""));
        assert!(!marked(b"THREADBEAR_THREAD_ID=\0"));
        assert!(!marked(
            b"THREADBEAR_THREAD_KEYS=abc\0XTHREADBEAR_THREAD_ID=abc\0"
        ));
    }

    #[cfg(unix)]
    #[test]
    fn a_leader_that_has_gone_or_is_exiting_is_gone() {
        assert!(leader_gone(&std::io::Error::from(
            std::io::ErrorKind::NotFound
        )));
        assert!(leader_gone(&std::io::Error::from_raw_os_error(libc::ESRCH)));
    }

    #[cfg(unix)]
    #[test]
    fn a_leader_that_cant_be_read_is_not_gone() {
        assert!(!leader_gone(&std::io::Error::from_raw_os_error(
            libc::EACCES
        )));
        assert!(!leader_gone(&std::io::Error::from(
            std::io::ErrorKind::PermissionDenied
        )));
    }
}
