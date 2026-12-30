// The sign-in script (core/src/sign_in.rs) run by zsh, as the Swift
// SignInTests run it: the login's name comes out as the words, with nothing
// in it run. Here rather than beside the code, as core/src is scanned for
// anything that starts a program (open_gate_source.rs).
#![cfg(unix)]
#![expect(
    clippy::unwrap_used,
    reason = "a test: a panic is its failure, with the line"
)]
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use threadbear_core::new_login::NewLogin;
use threadbear_core::sign_in::{
    once, script, sign_in_for_a_year_script, sign_in_new_login_script, SignInAccount,
};

#[test]
fn zsh_prints_the_name_as_data() {
    let zsh = std::path::Path::new("/bin/zsh");
    if !zsh.exists() {
        return;
    }
    let dir = std::env::temp_dir().join(format!("tb-sign-in-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let title =
        "claude$(touch injected) `touch injected` \"q\" 'q' \\ $HOME\nsecond line; touch injected";
    // The main login needs no folder. Secondary logins without one now fail
    // closed before a script can run, so use a valid login to test quoting.
    let account = SignInAccount {
        id: "claude-main".into(),
        provider: "claude".into(),
        title: title.into(),
        config_dir: String::new(),
    };
    let s = script(&account, "/usr/bin/true");
    let out = std::process::Command::new(zsh)
        .args(["-f", "-c", &s])
        .current_dir(&dir)
        .output()
        .unwrap();
    let printed = String::from_utf8_lossy(&out.stdout);
    assert!(!dir.join("injected").exists(), "nothing in the name ran");
    assert!(
        printed.contains("claude$(touch injected) `touch injected`"),
        "{printed}"
    );
    assert!(printed.contains("$HOME second line"), "{printed}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// The cases the runner's own reading of the same answer goes by
/// (runner/src/new-logins.ts, signedInThere).
fn signed_in_cases() -> Value {
    serde_json::from_str(include_str!("../../../shared/cases/signed-in.json")).unwrap()
}

fn other_credentials() -> Vec<String> {
    serde_json::from_value(signed_in_cases()["otherCredentials"].clone()).unwrap()
}

/// A login being added, as the runner makes one, with `claude` in place of the
/// CLI: `ran` gets a line for each thing it's asked to do, for any login.
struct Rig {
    home: PathBuf,
    login: NewLogin,
    account: SignInAccount,
}

impl Rig {
    /// None where there's no zsh to run a script with.
    fn new(name: &str, claude: &str) -> Option<Rig> {
        use std::os::unix::fs::PermissionsExt as _;
        if !Path::new("/bin/zsh").exists() {
            return None;
        }
        let home = std::env::temp_dir().join(format!("tb-{name}'s sign in {}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let dir = home.join("accounts/claude-2");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".threadbear-adding"), "abc").unwrap();
        let answer = serde_json::json!({ "accountId": "claude-2", "configDir": dir.to_str().unwrap(), "marker": "abc" });
        let login = NewLogin::from_answer(&answer, &home).unwrap();
        let cli = home.join("claude");
        let text = format!("#!/bin/sh\nhere=\"${{CLAUDE_CONFIG_DIR:-$HOME/.claude}}\"\necho \"$*\" >> \"${{0%/*}}/ran\"\n{claude}\n");
        std::fs::write(&cli, text).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o700)).unwrap();
        let account = SignInAccount {
            id: login.id.clone(),
            provider: "claude".into(),
            title: "another Claude login".into(),
            config_dir: login.config_dir.clone(),
        };
        Some(Rig {
            home,
            login,
            account,
        })
    }

    fn file(&self, name: &str) -> PathBuf {
        self.home.join(name)
    }

    /// The setup cards' Sign in… for `account`, run to its end.
    fn sign_in(&self, account: &SignInAccount) -> (String, bool) {
        let file = self.file("sign-in.command");
        let cli = self.file("claude");
        let text = sign_in_for_a_year_script(
            account,
            cli.to_str().unwrap(),
            "claude auth login",
            "Claude",
            &self.home,
        );
        said(run(&file, &once(&text, &file)))
    }

    /// Terminal opening the script, from a file as it does.
    fn open(&self, name: &str) -> std::process::Child {
        let file = self.file(name);
        let cli = self.home.join("claude");
        let text = sign_in_new_login_script(
            &self.account,
            cli.to_str().unwrap(),
            "claude auth login",
            "Claude",
            &self.home,
            &self.login.marker,
            &file,
        );
        run(&file, &text)
    }

    /// What the CLI was asked, a line each.
    fn ran(&self) -> String {
        std::fs::read_to_string(self.file("ran")).unwrap_or_default()
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.home);
    }
}

fn run(file: &Path, text: &str) -> std::process::Child {
    std::fs::write(file, text).unwrap();
    let home = file.parent().unwrap();
    std::process::Command::new("/bin/zsh")
        .arg("-f")
        .arg(file)
        .current_dir(home)
        .env("HOME", home)
        // Another login's, in the person's own shell.
        .env("CLAUDE_CONFIG_DIR", home.join("elsewhere"))
        .envs(other_credentials().iter().map(|k| (k, "their own")))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap()
}

fn said(child: std::process::Child) -> (String, bool) {
    let out = child.wait_with_output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    (text, out.status.success())
}

fn wait_for(what: &str, is_so: impl Fn() -> bool) {
    for _ in 0..200 {
        if is_so() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    panic!("never: {what}");
}

#[test]
fn a_second_terminal_on_the_same_login_stops() {
    let Some(rig) = Rig::new("second", "exec sleep 60") else {
        return;
    };
    assert!(!rig.login.terminal_open(), "not opened yet");
    let mut first = rig.open("first.command");
    wait_for("the first signing in", || rig.ran() == "auth login\n");
    assert!(rig.login.terminal_open());
    assert!(!rig.file("first.command").exists(), "it takes itself away");

    let (words, well) = said(rig.open("second.command"));
    assert!(
        words.contains("already open in another Terminal"),
        "{words}"
    );
    assert!(!well && !rig.file("second.command").exists());
    assert_eq!(rig.ran(), "auth login\n", "the second asked nothing");
    assert!(
        rig.login.terminal_open(),
        "nor did it take the first's lock"
    );

    // The window closed: the next Add opens it again.
    first.kill().unwrap();
    first.wait().unwrap();
    assert!(!rig.login.terminal_open());
    let mut again = rig.open("third.command");
    wait_for("signing in again", || rig.ran().lines().count() == 2);
    again.kill().unwrap();
    again.wait().unwrap();
}

/// `claude auth status`'s answer about the folder it's run for, with `more` in it.
fn answers(more: &str) -> String {
    format!(
        "if [ \"$2\" = status ]; then printf '{{\"configDirectory\":\"%s\",{more}}}' \"$here\"; fi"
    )
}

#[test]
fn no_token_is_made_for_a_login_nobody_signed_in_to() {
    let own = "\"loggedIn\":true,\"authMethod\":\"claude.ai\"";
    // The CLI calls itself signed in on any of these in the shell.
    let leaks: String = other_credentials()
        .iter()
        .map(|k| format!("[ -z \"${k}\" ] || {{ {}; exit; }}\n", answers(own)))
        .collect();
    let no = "\"loggedIn\":false,\"authMethod\":\"none\"";
    let helper = "\"loggedIn\":true,\"authMethod\":\"api_key_helper\"";
    let both = "auth login\nauth status --json\n";
    let (nobody, unsure) = ("Not signed in.", "could not check that sign-in");
    let cases = [
        ("failed", "exit 1".to_owned(), "auth login\n", nobody),
        ("given up", format!("{leaks}{}", answers(no)), both, nobody),
        ("a managed key", answers(helper), both, unsure),
        (
            "no answer",
            "echo 'Unknown command'".to_owned(),
            both,
            unsure,
        ),
    ];
    for (name, claude, asked, why) in cases {
        let Some(rig) = Rig::new(name, &claude) else {
            return;
        };
        let (words, well) = said(rig.open("a.command"));
        assert!(words.contains(why) && !well, "{name}: {words}");
        assert!(!words.contains("Now a token"), "{name}: {words}");
        assert_eq!(rig.ran(), asked, "{name}");
        // The setup cards' Sign in… stops there too.
        let (words, well) = rig.sign_in(&rig.account);
        assert!(words.contains(why) && !well, "{name}: {words}");
        assert_eq!(rig.ran(), asked.repeat(2), "{name}");
        assert!(!rig.file("sign-in.command").exists());
    }
}

#[test]
fn the_tokens_page_is_for_the_account_that_signed_in() {
    let own = "\"loggedIn\":true,\"authMethod\":\"claude.ai\"";
    let asked = "auth login\nauth status --json\nsetup-token\n";
    let email = format!(r#"{own},"email":"new@example.com""#);
    let Some(rig) = Rig::new("signed in", &answers(&email)) else {
        return;
    };
    let (words, _) = said(rig.open("a.command"));
    assert!(words.contains("Now a token"), "{words}");
    assert!(
        words.contains("\nSign in as new@example.com on the page that opens.\n"),
        "{words}"
    );
    assert_eq!(rig.ran(), asked);

    // The main login, which has no folder of its own to name.
    let main = SignInAccount {
        id: "claude-main".into(),
        config_dir: String::new(),
        ..rig.account.clone()
    };
    assert!(!rig.file(".claude").exists(), "its first time on this Mac");
    let (words, _) = rig.sign_in(&main);
    assert!(words.contains("Sign in as new@example.com on"), "{words}");
    assert_eq!(rig.ran(), asked.repeat(2));
    drop(rig);

    // Whatever it says is printed on that line, and never run.
    let odd = format!(r#"{own},"email":"a$(touch ran-it)`touch ran-it`\\u000a%%s\\u0027 b""#);
    let Some(rig) = Rig::new("an odd email", &answers(&odd)) else {
        return;
    };
    let (words, _) = said(rig.open("a.command"));
    assert!(
        words.contains("Sign in as a$(touch ran-it)`touch ran-it` %s' b on the page that opens.\n"),
        "{words}"
    );
    assert!(!rig.file("ran-it").exists());
    drop(rig);

    // An older CLI, which says neither the folder nor the email.
    let older = format!("if [ \"$2\" = status ]; then echo '{{{own}}}'; fi");
    let Some(rig) = Rig::new("an older CLI", &older) else {
        return;
    };
    let held = r#"{"oauthAccount":{"emailAddress":"held@example.com"}}"#;
    std::fs::write(rig.login.marker.with_file_name(".claude.json"), held).unwrap();
    let (words, _) = said(rig.open("a.command"));
    assert!(words.contains("Sign in as held@example.com on"), "{words}");
    drop(rig);

    let Some(rig) = Rig::new("no email", &answers(own)) else {
        return;
    };
    let (words, _) = said(rig.open("a.command"));
    assert!(words.contains("\nSign in as that account on the page that opens.\n"));
    assert_eq!(rig.ran(), asked);
}

#[test]
fn a_sign_in_is_read_by_the_runners_rules() {
    use std::os::unix::fs::PermissionsExt as _;
    let python = Path::new("/usr/bin/python3");
    if !python.exists() {
        return;
    }
    let root = std::env::temp_dir().join(format!("tb-signed-in-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    for dir in ["this", "other"] {
        std::fs::create_dir_all(root.join(dir)).unwrap();
    }
    let cli = root.join("claude");
    std::fs::write(&cli, "#!/bin/sh\ncat \"${0%/*}/answer\"\n").unwrap();
    std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o700)).unwrap();
    let folder = |name: &Value| root.join(name.as_str().unwrap_or("this"));
    // `beside`: the email is in the ~/.claude.json given with the main login.
    let check = |input: &Value, beside: bool| {
        let mut answer = input["answer"].clone();
        if !input["configDirectory"].is_null() {
            answer["configDirectory"] = json!(folder(&input["configDirectory"]));
        }
        let text = answer
            .as_str()
            .map_or_else(|| answer.to_string(), str::to_owned);
        std::fs::write(root.join("answer"), text).unwrap();
        let (own, main) = (root.join("this/.claude.json"), root.join(".claude.json"));
        let profile = json!({ "oauthAccount": { "emailAddress": input["email"] } });
        let _ = std::fs::remove_file(&own);
        let _ = std::fs::remove_file(&main);
        if !input["email"].is_null() {
            std::fs::write(if beside { &main } else { &own }, profile.to_string()).unwrap();
        }
        let mut python = std::process::Command::new(python);
        python
            .args(["-I", "-c", include_str!("../src/claude_signed_in.py")])
            .args([&cli, &root.join("this")]);
        if beside {
            python.arg(&main);
        }
        python.output().unwrap().status.code().unwrap()
    };
    for case in signed_in_cases()["cases"].as_array().unwrap() {
        let (name, input) = (case["name"].as_str().unwrap(), &case["input"]);
        for beside in [false, true] {
            let code = check(input, beside);
            assert_eq!(code == 0, case["expect"] == true, "{name}: {code}");
            assert_eq!(code == 3, input["answer"]["loggedIn"] == false, "{name}");
        }
    }
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_script_opened_after_its_login_was_added_signs_nothing_in() {
    let Some(rig) = Rig::new("late", "exit 0") else {
        return;
    };
    // The runner takes the marker off once the CLI says it's signed in.
    std::fs::remove_file(&rig.login.marker).unwrap();
    let (words, well) = said(rig.open("late.command"));
    assert!(words.contains("added already") && !well, "{words}");
    assert_eq!(rig.ran(), "");
    assert!(
        !rig.login.marker.exists(),
        "nor does it put the marker back"
    );
}
