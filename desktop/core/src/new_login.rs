//! Another Claude login (add_login.rs in the app): the folder the runner gives
//! for it (`accounts.add`, runner/src/new-logins.ts) and what this app may
//! know of it. The folder holds a marker until somebody has signed in there,
//! which the runner puts in and takes off. The app writes nothing there and
//! takes nothing away.
use crate::logins::Account;
use serde_json::Value;
use std::path::{Path, PathBuf};

const MARKER: &str = ".threadbear-adding";

/// Whether the runner makes new logins in this app's own data folder: `folder`
/// is its hello's `accountsDir`. An older runner has none, and another
/// computer's, or one on another data folder, has a folder Terminal here would
/// sign in to for nothing.
pub fn offered(folder: Option<&str>, home: &Path) -> bool {
    folder.map(Path::new).is_some_and(|folder| {
        folder.file_name().is_some_and(|name| name == "accounts")
            && folder.parent().is_some_and(|data| same_folder(data, home))
    })
}

fn same_folder(a: &Path, b: &Path) -> bool {
    let real = |p: &Path| std::fs::canonicalize(p).ok();
    real(a).is_some_and(|a| real(b) == Some(a))
}

/// A folder waiting for a sign-in, seen to be on this computer.
#[derive(Clone, Debug)]
pub struct NewLogin {
    pub id: String,
    /// As the runner writes it: the CLI names its Keychain item from that.
    pub config_dir: String,
    pub marker: PathBuf,
}

impl NewLogin {
    /// `accounts.add`'s answer, or None when the folder it names isn't
    /// `home`'s, or what's in its marker isn't what the runner says. A runner
    /// on another computer can have a data folder by the same path.
    pub fn from_answer(answer: &Value, home: &Path) -> Option<NewLogin> {
        let id = answer["accountId"].as_str()?;
        let config_dir = answer["configDir"].as_str()?;
        let said = answer["marker"].as_str()?;
        let number = id.strip_prefix("claude-")?;
        let marker = Path::new(config_dir).join(MARKER);
        let here = !number.is_empty()
            && number.bytes().all(|b| b.is_ascii_digit())
            && same_folder(config_dir.as_ref(), &home.join("accounts").join(id))
            && std::fs::symlink_metadata(&marker).is_ok_and(|m| m.is_file() && m.len() < 100)
            && std::fs::read_to_string(&marker).is_ok_and(|held| held == said);
        here.then(|| NewLogin {
            id: id.to_owned(),
            config_dir: config_dir.to_owned(),
            marker,
        })
    }

    /// Whether it's one of the runner's logins by now. Another folder can have
    /// its number (Token Stats').
    pub fn is_listed(&self, accounts: &[Account]) -> bool {
        accounts
            .iter()
            .any(|a| a.id == self.id && a.config_dir == self.config_dir)
    }

    /// Whether Terminal is still on its sign-in, which holds a lock on the
    /// marker (sign_in::sign_in_new_login_script). Only asks: taking the lock
    /// to find out could turn away a script that's just starting.
    #[cfg(unix)]
    pub fn terminal_open(&self) -> bool {
        use std::os::fd::AsRawFd as _;
        let Ok(file) = std::fs::File::open(&self.marker) else {
            return false;
        };
        // SAFETY: flock is plain integers, for which all zeroes is a value:
        // from the file's start to its end.
        let mut held: libc::flock = unsafe { std::mem::zeroed() };
        held.l_type = libc::F_WRLCK as _;
        held.l_whence = libc::SEEK_SET as _;
        // SAFETY: `file` is open for the call, and `held` is a flock for
        // F_GETLK to write its answer in.
        let asked = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETLK, &mut held) };
        // The process with the lock, or the 0 it was when nobody has it.
        asked == 0 && held.l_pid != 0
    }

    /// Nothing signs in from a script of ours off Unix, so nobody holds it.
    #[cfg(not(unix))]
    pub fn terminal_open(&self) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_a_folder_of_this_apps_own_data_folder_is_signed_in_to() {
        let root = std::env::temp_dir().join(format!("tb-new-login-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (home, other) = (root.join("data"), root.join("other"));
        for data in [&home, &other] {
            let dir = data.join("accounts/claude-2");
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join(MARKER), data.as_os_str().as_encoded_bytes()).unwrap();
        }
        let path = |p: PathBuf| p.to_string_lossy().into_owned();

        let ours = path(home.join("accounts"));
        assert!(offered(Some(&ours), &home));
        assert!(offered(Some(&path(home.join("../data/accounts"))), &home));
        assert!(!offered(Some(&path(other.join("accounts"))), &home));
        assert!(!offered(Some(&path(home.clone())), &home), "not its folder");
        assert!(!offered(Some("/nobody/here/accounts"), &home), "elsewhere");
        assert!(!offered(None, &home), "a runner from before accounts.add");

        let answer = |id: &str, dir: &Path, marker: &Path| {
            let said = json!({ "accountId": id, "configDir": path(dir.join(id)), "marker": path(marker.into()) });
            NewLogin::from_answer(&said, &home)
        };
        let login = answer("claude-2", &home.join("accounts"), &home).unwrap();
        let dir = home.join("accounts").join("claude-2");
        assert_eq!(login.config_dir, path(dir));
        assert!(!login.terminal_open());
        let listed = |dir: &str| {
            let account = json!({ "id": "claude-2", "provider": "claude", "configDir": dir });
            login.is_listed(&[serde_json::from_value(account).unwrap()])
        };
        assert!(listed(&login.config_dir));
        assert!(
            !listed("/Token Stats/Accounts/claude-2"),
            "another by that number"
        );
        let no = [
            answer("claude-2", &other.join("accounts"), &other),
            answer("claude-2", &home.join("accounts"), &other),
            answer("claude-3", &home.join("accounts"), &home),
            answer("claude-", &home.join("accounts"), &home),
            answer("../claude-2", &home.join("accounts"), &home),
        ];
        assert!(no.iter().all(Option::is_none), "{no:?}");
        // An answer with no marker matches nothing, a file that can't be read
        // as words included.
        std::fs::write(&login.marker, [0xff, 0xfe]).unwrap();
        let mut said = json!({ "accountId": "claude-2", "configDir": login.config_dir });
        assert!(NewLogin::from_answer(&said, &home).is_none());
        said["marker"] = Value::Null;
        assert!(NewLogin::from_answer(&said, &home).is_none());
        std::fs::remove_file(&login.marker).unwrap();
        let added = answer("claude-2", &home.join("accounts"), &home);
        assert!(added.is_none(), "somebody's login by now");
        let _ = std::fs::remove_dir_all(&root);
    }
}
