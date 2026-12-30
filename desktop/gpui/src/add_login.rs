// Another Claude login: Add a Claude account at the foot of Usage's Claude
// card, and Add on the setup cards. The runner gives the folder to sign in to
// (`accounts.add`, runner/src/new-logins.ts) and lists it as a login only once
// the CLI says it's signed in; this opens Terminal on its sign-in.
//
// The rows spin from the click until the login is listed, Terminal is closed,
// Cancel, or 15 minutes. All any of those does is stop the rows waiting: the
// folder stays, the next Add is given it again, and a sign-in finished later
// (after Cancel, or with the app closed) turns up as a login by itself.
use crate::app::Threadbear;
use crate::header::{write_sign_in, SignInKind};
use gpui_kit::*;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use threadbear_core::new_login::{self as rules, NewLogin};
use threadbear_core::sign_in::SignInAccount;

const LOOK_EVERY: Duration = Duration::from_secs(3);
const WAIT: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
pub(crate) struct AddLoginState {
    /// The runner can make one where this app would sign in to it.
    offered: bool,
    /// Each Add has a number, so one cancelled can't end the next.
    runs: u64,
    waiting: Option<u64>,
}

fn data_folder() -> PathBuf {
    threadbear_client::config::RunnerConfig::from_env().home
}

impl Threadbear {
    /// The runner's `hello`, which says where it makes new logins.
    ///
    /// The sign-in is a `.command` file, which only a Mac opens in a terminal,
    /// so nothing offers to add a login elsewhere (docs/gpui-port/features.md,
    /// `banner.signin`). The guide says how to by hand.
    pub(crate) fn see_where_logins_go(&mut self, hello: &Value) {
        self.adding.offered = cfg!(target_os = "macos")
            && rules::offered(hello["accountsDir"].as_str(), &data_folder());
    }

    pub(crate) fn can_add_login(&self) -> bool {
        self.adding.offered
    }

    pub(crate) fn is_adding_login(&self) -> bool {
        self.adding.waiting.is_some()
    }

    pub(crate) fn add_login(&mut self, cx: &mut Context<Self>) {
        if self.is_adding_login() || !self.can_add_login() {
            return;
        }
        self.adding.runs += 1;
        let run = self.adding.runs;
        self.adding.waiting = Some(run);
        cx.notify();
        cx.spawn(async move |this, cx| {
            let added = add(&this, run, cx).await;
            this.update(cx, |this, cx| {
                if this.adding.waiting != Some(run) {
                    return;
                }
                this.adding.waiting = None;
                if let Err(why) = added {
                    this.show_error(format!("Couldn't add a Claude account: {why}"), cx);
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    pub(crate) fn cancel_add_login(&mut self, cx: &mut Context<Self>) {
        self.adding.waiting = None;
        cx.notify();
    }
}

/// Until the login is listed, or there's nothing left to wait for.
async fn add(this: &WeakEntity<Threadbear>, run: u64, cx: &mut AsyncApp) -> Result<(), String> {
    let waiting = |cx: &mut AsyncApp| {
        this.read_with(cx, |this, _| this.adding.waiting == Some(run))
            .unwrap_or(false)
    };
    let answer = ask(this, "accounts.add", json!({}), cx).await?;
    let login = NewLogin::from_answer(&answer, &data_folder())
        .ok_or("the runner's folder for it isn't one on this computer")?;
    let account = SignInAccount {
        id: login.id.clone(),
        provider: "claude".into(),
        title: "another Claude login".into(),
        config_dir: login.config_dir.clone(),
    };
    let kind = SignInKind::NewLogin(login.marker.clone());
    let file = write_sign_in(this, &account, kind, cx).await?;
    if !waiting(cx) {
        let _ = std::fs::remove_file(&file);
        return Ok(());
    }
    // The script this app just wrote, every word of it quoted.
    cx.update(|cx| crate::open_gate::open_own(&file, cx));
    let began = Instant::now();
    loop {
        cx.background_executor().timer(LOOK_EVERY).await;
        if !waiting(cx) {
            return Ok(());
        }
        // Looked at before the runner is asked: a sign-in that ends in between
        // is one its answer has.
        let closed = terminal_closed(&file, &login);
        let looked = ask(
            this,
            "accounts.recheck",
            json!({ "accountId": login.id }),
            cx,
        )
        .await;
        let listed = this
            .update(cx, |this, cx| {
                if let Some(accounts) = looked.as_ref().ok().map(|v| &v["accounts"]) {
                    if accounts.is_array() {
                        this.logins.set_accounts(accounts);
                        cx.notify();
                    }
                }
                login.is_listed(&this.logins.accounts)
            })
            .unwrap_or(true);
        if listed || closed && looked.is_ok() || began.elapsed() >= WAIT {
            return Ok(());
        }
    }
}

/// Terminal got as far as the script, which takes its file away, and isn't on
/// it any more.
fn terminal_closed(file: &Path, login: &NewLogin) -> bool {
    !file.exists() && !login.terminal_open()
}

async fn ask(
    this: &WeakEntity<Threadbear>,
    method: &'static str,
    params: Value,
    cx: &mut AsyncApp,
) -> Result<Value, String> {
    let client = this
        .read_with(cx, |this, _| this.client.clone())
        .map_err(|e| e.to_string())?;
    crate::call(client, method, params)
        .await
        .map_err(|e| e.message)
}
