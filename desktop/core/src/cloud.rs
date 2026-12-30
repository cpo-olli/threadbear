// The owner's personal cloud runner as the app shows it (docs/cloud-runner.md,
// docs/protocol/cloud-start.md): one entry in Runs on, there before it's been
// set up, a window that sets it up, a card on the composer of each thread
// waiting for it, and a section in Settings > Runners. What each says, and
// which buttons it has, is decided here from the thread's `cloudStart` and the
// last `cloudRunner.state`.
use chrono::{DateTime, TimeZone};
use serde::Deserialize;
use serde_json::Value;

/// What a new thread's `service` pick holds for Cloud: it's kept, defaulted to
/// and warmed for with this Mac's folder and logins, and asked for with
/// `cloud: true`.
pub const CLOUD: &str = "cloudRunner";

/// Its name, in Runs on and wherever a thread says where it runs.
pub const NAME: &str = "Cloud";

/// How big its machine is: what each is on Fly is in convex/cloudFly.ts.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Size {
    #[default]
    Small,
    Medium,
    Large,
}

impl Size {
    pub const ALL: [Size; 3] = [Size::Small, Size::Medium, Size::Large];

    /// As the runner and the backend say it.
    pub fn id(self) -> &'static str {
        match self {
            Size::Small => "small",
            Size::Medium => "medium",
            Size::Large => "large",
        }
    }

    pub fn from_id(id: &str) -> Option<Size> {
        Size::ALL.into_iter().find(|s| s.id() == id)
    }

    pub fn name(self) -> &'static str {
        match self {
            Size::Small => "Small",
            Size::Medium => "Medium",
            Size::Large => "Large",
        }
    }

    pub fn machine(self) -> &'static str {
        match self {
            Size::Small => "2 CPUs, 2 GB",
            Size::Medium => "4 CPUs, 4 GB",
            Size::Large => "8 CPUs, 8 GB",
        }
    }

    /// Fly's prices of 28 Dec 2026 (https://fly.io/pricing.md) in Tokyo, the
    /// dearest region it's keeping, so nobody's told less than they pay:
    /// US$13.39, 26.78 and 53.55 for 30 days in Virginia, times 1.308.
    pub fn rate(self) -> &'static str {
        match self {
            Size::Small => "about 2¢ an hour",
            Size::Medium => "about 5¢ an hour",
            Size::Large => "about 10¢ an hour",
        }
    }

    /// What it costs, in a sentence.
    pub fn cost(self) -> String {
        format!(
            "{}, {} while it's awake, and {DISK}.",
            self.name(),
            self.rate()
        )
    }
}

const DISK: &str = "US$1.50 a month for its disk";

/// Where Fly has its Sprites, the machines a thread can have of its own.
const SPRITES_REGION: &str = "iad";

/// Fly's Sprites prices of 29 Dec 2026 (https://sprites.dev/pricing): US$0.0385
/// for each CPU used for an hour and US$0.0219 for each GB of memory, in one of
/// 8 CPUs and 8 GB. An agent that's thinking uses little of either.
const SPRITES_COST: &str = "Fly charges for each from about 3¢ an hour while its agent is thinking to 50¢ flat out, and next to nothing asleep.";

/// How long before its keys run out it starts saying so.
const RENEW_DAYS: i64 = 30;

/// `ThreadSummary.cloudStart`: the thread waits to start on Cloud, its message
/// in its queue.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct CloudStart {
    /// setup, starting, github, codex or failed. One this app doesn't know
    /// still says it's waiting, with the way out.
    #[serde(deserialize_with = "crate::wire::field")]
    pub step: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub message: Option<String>,
    #[serde(deserialize_with = "crate::wire::field")]
    pub repo: Option<String>,
    /// codex: the email it's to run as, or `a@x or b@x` for a pool's.
    #[serde(deserialize_with = "crate::wire::field")]
    pub login: Option<String>,
    /// codex: the login Cloud has instead, which it could run on.
    #[serde(deserialize_with = "crate::wire::field")]
    pub other: Option<String>,
    /// codex: why the sign-in this thread waited for didn't work.
    #[serde(deserialize_with = "crate::wire::field")]
    pub sign_in: Option<SignInFailed>,
}

/// `setting`: it can be ChatGPT's own switch for device codes.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SignInFailed {
    #[serde(deserialize_with = "crate::wire::field")]
    pub message: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub setting: bool,
}

/// What to type on GitHub's page to sign Cloud in. Only in Cloud's state,
/// which is the owner's: a thread's summary reaches agents too.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct GitHubCode {
    #[serde(deserialize_with = "crate::wire::field")]
    pub code: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub url: String,
}

/// `cloudRunner.state`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct CloudState {
    pub fly: Fly,
    pub runner: Option<CloudRunner>,
    /// How big it is can be chosen: the runner and the backend both take a size.
    pub sizes: bool,
    /// The emails of this Mac's Claude logins that Cloud would get.
    pub logins: Vec<String>,
    /// Whether they go to it.
    pub sharing: bool,
    /// GitHub's code, once asked for: one for every waiting thread.
    pub github: Option<GitHubCode>,
    /// How signing it in to Codex is going, once asked for: one for every
    /// waiting thread and Settings.
    pub codex: Option<CodexSignIn>,
    /// The backend can keep a key for its threads' own machines, and move it.
    pub can_allow: bool,
    /// The approval for that, while there's one to say.
    pub allow: Allow,
}

/// Cloud's own sign-in to Codex. Its code is only here, as GitHub's is.
#[derive(Clone, Debug, PartialEq)]
pub enum CodexSignIn {
    Starting,
    Code { code: String, url: String },
    Failed(SignInFailed),
    SignedIn { email: String },
}

impl CodexSignIn {
    fn decode(v: &Value) -> Option<CodexSignIn> {
        let text = |key: &str| v[key].as_str().filter(|t| !t.is_empty()).map(str::to_owned);
        match v["step"].as_str()? {
            "starting" => Some(CodexSignIn::Starting),
            "code" => Some(CodexSignIn::Code {
                code: text("code")?,
                url: text("url")?,
            }),
            "failed" => Some(CodexSignIn::Failed(SignInFailed {
                message: why(text("message").as_deref()),
                setting: v["setting"] == true,
            })),
            "signedIn" => Some(CodexSignIn::SignedIn {
                email: text("email").filter(|e| plain_email(e))?,
            }),
            _ => None,
        }
    }
}

/// An approval on fly.io for the Cloud that's there, which asks nothing else.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Allow {
    #[default]
    Idle,
    SignIn {
        url: String,
    },
    Working,
    Failed {
        message: String,
    },
}

#[derive(Clone, Debug, Default, PartialEq)]
pub enum Fly {
    #[default]
    Idle,
    SignIn {
        url: String,
    },
    Choose {
        email: String,
        orgs: Vec<Org>,
    },
    Failed {
        message: String,
    },
}

/// A Fly organization the signed-in account is in.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Org {
    #[serde(deserialize_with = "crate::wire::field")]
    pub id: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub name: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub slug: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub can_pay: bool,
}

impl Org {
    /// With Fly's short name after it: an account can have two called Personal.
    pub fn label(&self) -> String {
        if self.slug.is_empty() || self.slug == self.name {
            self.name.clone()
        } else {
            format!("{} ({})", self.name, self.slug)
        }
    }
}

/// The machine, as the backend has it (convex/cloudHostMachine.ts).
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct CloudRunner {
    #[serde(deserialize_with = "crate::wire::field")]
    pub runner_id: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub org: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub region: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub app: String,
    /// None: nothing has said. A runner from before there was a choice made a small one.
    #[serde(deserialize_with = "size")]
    pub size: Option<Size>,
    /// creating, booting, ready, removing or failed.
    #[serde(deserialize_with = "crate::wire::field")]
    pub state: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub error: Option<String>,
    /// Ready, and changing to another release of Threadbear.
    #[serde(deserialize_with = "crate::wire::field")]
    pub updating: bool,
    /// Fly won't take its key any more: only the owner can delete its app.
    #[serde(deserialize_with = "crate::wire::field")]
    pub refused: bool,
    /// Its app has gone, and it's the key for its threads' machines Fly won't take.
    #[serde(deserialize_with = "crate::wire::field")]
    pub sprites_refused: bool,
    #[serde(deserialize_with = "crate::wire::field")]
    pub key_expires_at: i64,
    /// Its threads can have machines of their own.
    #[serde(deserialize_with = "crate::wire::field")]
    pub sprites: Option<Sprites>,
    #[serde(rename = "move", deserialize_with = "crate::wire::field")]
    pub moving: Option<Move>,
    #[serde(deserialize_with = "crate::wire::field")]
    pub kept: Vec<KeptDisk>,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Sprites {
    /// What each one's name starts with on fly.io.
    #[serde(deserialize_with = "crate::wire::field")]
    pub prefix: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub expires_at: i64,
    /// The organization, as fly.io's addresses have it.
    #[serde(deserialize_with = "crate::wire::field")]
    pub org: String,
}

/// It's to be in another region.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Move {
    #[serde(deserialize_with = "crate::wire::field")]
    pub to: String,
    /// waiting (until it's asleep), moving or failed.
    #[serde(deserialize_with = "crate::wire::field")]
    pub step: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub error: Option<String>,
    /// It can't be put back where it was, and can be moved from there all the same.
    #[serde(deserialize_with = "crate::wire::field")]
    pub again: bool,
}

/// The disk it had before a move.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct KeptDisk {
    #[serde(deserialize_with = "crate::wire::field")]
    pub region: String,
    #[serde(deserialize_with = "crate::wire::field")]
    pub until: i64,
}

fn size<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Size>, D::Error> {
    let said: Option<String> = crate::wire::field(d)?;
    Ok(said.as_deref().and_then(Size::from_id))
}

impl CloudRunner {
    pub fn being_made(&self) -> bool {
        matches!(self.state.as_str(), "creating" | "booting")
    }

    pub fn is_ready(&self) -> bool {
        self.state == "ready"
    }

    /// What's left of it on fly.io, for the owner to delete: its app, or its
    /// threads' machines.
    pub fn app_url(&self) -> String {
        match &self.sprites {
            Some(s) if self.sprites_refused => {
                format!("https://fly.io/dashboard/{}/sprites", s.org)
            }
            _ => format!("https://fly.io/apps/{}", self.app),
        }
    }

    /// When the first of its keys runs out.
    fn keys_end(&self) -> Option<i64> {
        [
            Some(self.key_expires_at),
            self.sprites.as_ref().map(|s| s.expires_at),
        ]
        .into_iter()
        .flatten()
        .filter(|at| *at > 0)
        .min()
    }

    /// That, once it's near enough to say.
    fn ends_soon<Tz: TimeZone>(&self, now: &DateTime<Tz>) -> Option<i64> {
        self.keys_end()
            .filter(|at| *at < now.timestamp_millis() + RENEW_DAYS * 86_400_000)
    }
}

impl CloudState {
    /// None when it isn't a state at all.
    pub fn decode(v: &Value) -> Option<CloudState> {
        let fly = v.get("fly").filter(|f| f.is_object())?;
        let text = |key: &str| fly[key].as_str().unwrap_or("").to_owned();
        let fly = match fly["step"].as_str() {
            Some("signIn") => Fly::SignIn { url: text("url") },
            Some("choose") => Fly::Choose {
                email: text("email"),
                orgs: fly["orgs"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|o| crate::wire::read::<Org>(o.clone()))
                    .filter(|o| !o.id.is_empty())
                    .collect(),
            },
            Some("failed") => Fly::Failed {
                message: text("message"),
            },
            _ => Fly::Idle,
        };
        Some(CloudState {
            fly,
            runner: crate::wire::read::<CloudRunner>(v["runner"].clone())
                .filter(|r| !r.runner_id.is_empty())
                .map(|mut r| {
                    if v["runner"]["size"].is_null() {
                        r.size = Some(Size::Small);
                    }
                    r
                }),
            sizes: v["sizes"] == true,
            logins: v["logins"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|l| l.as_str().map(str::to_owned))
                .collect(),
            sharing: v["sharing"] == true,
            github: crate::wire::read::<GitHubCode>(v["github"].clone())
                .filter(|g| !g.code.is_empty()),
            codex: CodexSignIn::decode(&v["codex"]),
            can_allow: v["canAllow"] == true,
            allow: match v["allow"]["step"].as_str() {
                Some("signIn") => Allow::SignIn {
                    url: v["allow"]["url"].as_str().unwrap_or("").to_owned(),
                },
                Some("working") => Allow::Working,
                Some("failed") => Allow::Failed {
                    message: why(v["allow"]["message"].as_str()),
                },
                _ => Allow::Idle,
            },
        })
    }

    pub fn is_ready(&self) -> bool {
        self.runner.as_ref().is_some_and(CloudRunner::is_ready)
    }

    pub fn being_made(&self) -> bool {
        self.runner.as_ref().is_some_and(CloudRunner::being_made)
    }

    /// What Runs on says after its name, until it can be used as it is.
    pub fn menu_note(&self) -> Option<&'static str> {
        match self.runner.as_ref().map(|r| r.state.as_str()) {
            Some("ready") => None,
            Some("creating" | "booting") => Some("Setting up…"),
            Some("removing") => Some("Deleting…"),
            _ => Some("Set up…"),
        }
    }
}

/// The line under the new-thread box with Cloud picked, and a login of
/// `provider`'s.
pub fn hint<Tz: TimeZone>(
    folder: &str,
    provider: &str,
    state: Option<&CloudState>,
    now: &DateTime<Tz>,
) -> String {
    if !matches!(provider, "claude" | "codex" | "") {
        // The thread says so too, if it's sent (runner/src/cloud-starts.ts).
        return format!(
            "{} can't run on Cloud. Pick Claude or Codex, or run this here.",
            crate::logins::provider_title(provider)
        );
    }
    if state.is_some_and(CloudState::being_made) {
        return "Creating Cloud. Your message goes when it's ready.".to_owned();
    }
    let after = match state.and_then(CloudState::menu_note) {
        None => "",
        Some(_) => " once it's set up",
    };
    let ends = match state.and_then(|s| Some((s, s.runner.as_ref()?.ends_soon(now)?))) {
        Some((s, at)) if s.is_ready() && s.can_allow => format!(" {}", ends_words(at, now).0),
        _ => String::new(),
    };
    format!("Starts in {folder} on Cloud{after}.{ends}")
}

/// What to say of that, and what comes of it where there's room.
fn ends_words<Tz: TimeZone>(at: i64, now: &DateTime<Tz>) -> (String, &'static str) {
    let day = crate::archive_search::date_label(at, now);
    if at <= now.timestamp_millis() {
        (
            format!("Its Fly keys ran out on {day}, so a message can't wake it."),
            "",
        )
    } else {
        (
            format!("Its Fly keys run out on {day}."),
            " After that a message can't wake it.",
        )
    }
}

/// The link after that line: to the setup window until Cloud's ready, then to
/// Settings while there's something only they can say yes to.
pub fn hint_link<Tz: TimeZone>(
    state: Option<&CloudState>,
    now: &DateTime<Tz>,
) -> Option<CardButton> {
    let state = state?;
    let show = |label: &str| Some(button(label, "Open Cloud's setup", Press::Show));
    if state.menu_note().is_some() {
        return show(if state.being_made() {
            "Show setup"
        } else {
            "Set up…"
        });
    }
    let runner = state.runner.as_ref().filter(|_| state.can_allow)?;
    let settings = |label: &str, tip: &str| Some(button(label, tip, Press::Settings));
    if runner.ends_soon(now).is_some() {
        settings("Renew…", "Open Cloud in Settings, to renew its keys")
    } else if runner.sprites.is_none() && state.allow == Allow::Idle {
        settings(
            "Give each thread its own machine…",
            "Open Cloud in Settings, to see what that costs and allow it",
        )
    } else {
        None
    }
}

/// A line of Cloud's in Settings > Runners.
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub label: &'static str,
    pub value: String,
    /// More about it, under the two.
    pub note: Option<String>,
    /// The note is something that's gone wrong, or is about to.
    pub trouble: bool,
    /// It's going on by itself.
    pub busy: bool,
    pub buttons: Vec<CardButton>,
}

fn line(label: &'static str, value: impl Into<String>) -> Line {
    Line {
        label,
        value: value.into(),
        note: None,
        trouble: false,
        busy: false,
        buttons: Vec::new(),
    }
}

/// What Settings lists under how it is: the ones that are known, each with what
/// can be done about it.
pub fn lines<Tz: TimeZone>(
    state: Option<&CloudState>,
    runner: &CloudRunner,
    now: &DateTime<Tz>,
) -> Vec<Line> {
    let mut lines = Vec::new();
    if !runner.org.is_empty() {
        lines.push(line("Paid for by", format!("{} on Fly", runner.org)));
    }
    let state = state.filter(|s| s.can_allow && runner.is_ready());
    if !runner.region.is_empty() {
        let mut at = line("Region", region_name(&runner.region));
        if state.is_some() {
            move_line(&mut at, runner);
        }
        lines.push(at);
    }
    if state.is_some() {
        for old in &runner.kept {
            let until = crate::archive_search::date_label(old.until, now);
            let mut kept = line(
                "Old disk",
                format!("{}, kept until {until}", region_name(&old.region)),
            );
            if runner.moving.is_none() && old.region != runner.region {
                kept.buttons.push(button(
                    "Move back…",
                    format!(
                        "Move Cloud to {} again, with what it's done since. It asks first",
                        city(&old.region)
                    ),
                    Press::Move(old.region.clone()),
                ));
            }
            lines.push(kept);
        }
    }
    if let Some(state) = state {
        lines.push(machines_line(state, runner, now));
    }
    lines
}

fn move_line(at: &mut Line, runner: &CloudRunner) {
    let go = |label: String, to: &str| {
        button(
            label,
            format!(
                "Move Cloud to {}, with everything on its disk. It asks first",
                city(to)
            ),
            Press::Move(to.to_owned()),
        )
    };
    match &runner.moving {
        // Down, as there's no room for it back here. Its disk can go from here all the same.
        Some(m) if m.again => {
            at.trouble = true;
            at.note = Some(format!(
                "Fly can't put it back here yet. It goes on trying, or you can move it to {} from here.",
                city(&m.to)
            ));
            at.buttons
                .push(go(format!("Move to {}…", city(&m.to)), &m.to));
        }
        Some(m) if m.step == "moving" => {
            at.busy = true;
            at.note = Some(format!(
                "Moving to {}. It should take about 5 minutes.",
                city(&m.to)
            ));
        }
        Some(m) if m.step == "failed" => {
            at.trouble = true;
            at.note = Some(format!(
                "It couldn't move to {}, so it's still here as it was. {}",
                city(&m.to),
                why(m.error.as_deref())
            ));
            at.buttons.push(button(
                "Not now",
                "Leave Cloud where it is, and put this away",
                Press::Stay,
            ));
            at.buttons.push(go("Try again…".to_owned(), &m.to));
        }
        Some(m) => {
            at.busy = true;
            at.note = Some(format!(
                "It moves to {} once it's asleep. A schedule on Cloud keeps it awake: pause it to let it move.",
                city(&m.to)
            ));
            at.buttons
                .push(button("Don't move", "Leave Cloud where it is", Press::Stay));
        }
        None if runner.sprites.is_some() && runner.region != SPRITES_REGION => {
            at.note = Some(format!(
                "Its threads' own machines are in {}. Cloud works best next to them.",
                city(SPRITES_REGION)
            ));
            at.buttons.push(go(
                format!("Move to {}…", city(SPRITES_REGION)),
                SPRITES_REGION,
            ));
        }
        None => {}
    }
}

/// Whether each thread gets a machine of its own, and until when.
fn machines_line<Tz: TimeZone>(
    state: &CloudState,
    runner: &CloudRunner,
    now: &DateTime<Tz>,
) -> Line {
    let ends = runner.ends_soon(now);
    let mut at = line(
        "A machine for each thread",
        match &runner.sprites {
            Some(s) => format!(
                "Allowed until {}",
                crate::archive_search::date_label(s.expires_at, now)
            ),
            None => "Not allowed yet".to_owned(),
        },
    );
    let open = |label: &str| {
        button(
            label,
            "Open fly.io in your browser, to say yes there",
            Press::Allow,
        )
    };
    match &state.allow {
        Allow::SignIn { url } => {
            at.busy = true;
            at.note = Some(
                "Approve Threadbear on fly.io's page in your browser. This carries on by itself after."
                    .to_owned(),
            );
            at.buttons = vec![
                button("Cancel", "Stop waiting for fly.io", Press::Cancel),
                button(
                    "Open the page again",
                    "Open fly.io's sign-in page again",
                    Press::OpenPage(url.clone()),
                ),
            ];
        }
        Allow::Working => {
            at.busy = true;
            at.note = Some("Getting its key from Fly.".to_owned());
        }
        Allow::Failed { message } => {
            at.trouble = true;
            at.note = Some(match &runner.sprites {
                None => format!("{message} Its threads share one machine meanwhile."),
                Some(_) => message.clone(),
            });
            at.buttons.push(open("Try again…"));
        }
        Allow::Idle => match (ends, &runner.sprites) {
            (Some(end), _) => {
                at.trouble = true;
                let (ends, then) = ends_words(end, now);
                at.note = Some(ends + then);
                at.buttons.push(open("Renew…"));
            }
            (None, None) => {
                at.note = Some(format!(
                    "Cloud can give each Claude thread a small machine of its own, so they don't slow each other down. {SPRITES_COST} You say yes once, on fly.io."
                ));
                at.buttons.push(open("Allow…"));
            }
            (None, Some(_)) => {
                at.note = Some(SPRITES_COST.to_owned());
                // Always there: a key ended on fly.io looks the same from here.
                at.buttons.push(open("Renew…"));
            }
        },
    }
    at
}

/// The confirm before moving it: its title, its words and its button.
pub fn move_question(runner: &CloudRunner, to: &str) -> (String, String, &'static str) {
    let from = city(&runner.region);
    let when = if runner.moving.as_ref().is_some_and(|m| m.again) {
        "It goes now"
    } else {
        "It goes once it's asleep"
    };
    (
        format!("Move Cloud to {}?", city(to)),
        format!(
            "{when}, with its threads, logins and repos, and takes about 5 minutes. Messages sent meanwhile wait for it. If anything goes wrong it goes back to {from}.\n\nIts disk in {from} is kept for 14 days, which costs about 70¢, then deleted."
        ),
        "Move Cloud",
    )
}

/// What the app knows of `cloudRunner.state`.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Answer {
    #[default]
    Asking,
    /// Refused: the experiment is off, or this isn't the main Mac. Why.
    Off(String),
    Known(CloudState),
}

impl Answer {
    pub fn state(&self) -> Option<&CloudState> {
        match self {
            Answer::Known(state) => Some(state),
            _ => None,
        }
    }
}

/// Where the setup is before the runner has anything to say: the pages up to
/// signing in to Fly, and the two that lead off Where it runs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Page {
    #[default]
    What,
    Where,
    /// Asking for another provider, on GitHub.
    Request,
    /// Having an agent add one.
    Agent,
    Connect,
}

impl Page {
    fn at(self) -> usize {
        match self {
            Page::What => WHAT,
            Page::Where | Page::Request | Page::Agent => WHERE,
            Page::Connect => CONNECT,
        }
    }
}

/// What Mike has said on the card so far that the runner hasn't been told:
/// one for every waiting thread, as they set up the same Cloud.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Picks {
    pub page: Page,
    pub size: Size,
    /// The other provider they'd like, as typed.
    pub provider: String,
    /// The organization's row clicked. None is the first that can pay.
    pub org: Option<String>,
    /// Use <name> was clicked: the card is on to the logins.
    pub org_settled: bool,
    /// Fly wouldn't end the sign-in, so it's still in their Fly account.
    pub fly_signed_in: bool,
}

impl Picks {
    /// Back, on any page that isn't Fly's: that's `Press::Cancel`.
    pub fn go_back(&mut self) {
        if self.org_settled {
            self.org_settled = false;
            return;
        }
        self.page = match self.page {
            Page::What | Page::Where => Page::What,
            Page::Request | Page::Agent | Page::Connect => Page::Where,
        };
    }

    fn provider(&self) -> &str {
        match self.provider.trim() {
            "" => "another provider",
            name => name,
        }
    }

    /// The GitHub issue that asks for it: its title and its words.
    pub fn issue(&self) -> (String, String) {
        let name = self.provider();
        (
            format!("Let Cloud run on {name}"),
            format!("I'd like to run Threadbear's cloud runner on {name} instead of Fly."),
        )
    }

    /// The new thread that adds it.
    pub fn agent_brief(&self) -> String {
        format!(
            "Add {} as a place Cloud can run, next to Fly: signing in, then making, waking, sleeping and deleting the machine. Read docs/cloud-runner.md first, and tell me how you'd do it before you write any code.",
            self.provider()
        )
    }
}

/// What a button does. The app makes the call; none of these is one by itself
/// except as its line says.
#[derive(Clone, Debug, PartialEq)]
pub enum Press {
    /// Opens the setup window. No call.
    Show,
    /// Closes it. No call.
    Close,
    /// Closes it with Cloud picked for the new thread. No call.
    Start,
    /// `cloudRunner.connect`, then its page in the browser.
    Connect,
    /// The Fly page again.
    OpenPage(String),
    /// `cloudRunner.cancel`.
    Cancel,
    /// On to the logins with this organization. No call.
    UseOrg(String),
    /// Back a page. No call.
    Back,
    /// On to a page. No call.
    Go(Page),
    /// The issue asking for another provider, in the browser for them to post.
    OpenIssue,
    /// A new thread, not sent, that adds one.
    StartAgent,
    /// `cloudRunner.create`.
    Create {
        org: String,
        share: bool,
        size: Size,
    },
    /// `cloudRunner.remove`, asked about first.
    Remove(String),
    /// `cloudRunner.remove` with `gone`.
    Gone(String),
    /// `cloudRunner.allow`, then its page in the browser.
    Allow,
    /// `cloudRunner.move` to that region, asked about first.
    Move(String),
    /// `cloudRunner.move` with nowhere: it needn't after all.
    Stay,
    /// Settings, at Runners. No call.
    Settings,
    /// `threads.cloudStart`: here, retry, github or other.
    Here,
    Retry,
    GitHub,
    /// With the login the card showed: refused if that has changed since.
    UseOther(String),
    /// `threads.cloudStart` codex, or from Settings `cloudRunner.codex` start.
    /// With a code out already it's for another.
    Codex,
    /// `cloudRunner.codex` cancel.
    StopCodex,
    /// Copies the code and opens the page for it.
    CopyCode {
        code: String,
        url: String,
    },
    /// A page of Fly's in the browser.
    Page(String),
}

#[derive(Clone, Debug, PartialEq)]
pub struct CardButton {
    pub label: String,
    pub tip: String,
    pub press: Press,
    pub primary: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mark {
    Cloud,
    Spinner,
    Trouble,
}

#[derive(Clone, Debug, PartialEq)]
pub struct OrgRow {
    pub id: String,
    pub label: String,
    /// Card on file, or No card yet.
    pub note: &'static str,
    pub can_pay: bool,
    pub picked: bool,
}

/// The card on a waiting thread's composer, and what a step of the setup
/// window says.
#[derive(Clone, Debug, PartialEq)]
pub struct Card {
    pub mark: Mark,
    pub title: String,
    pub text: String,
    pub orgs: Vec<OrgRow>,
    /// GitHub's or ChatGPT's one-time code, shown large.
    pub code: Option<String>,
    pub buttons: Vec<CardButton>,
}

fn button(label: impl Into<String>, tip: impl Into<String>, press: Press) -> CardButton {
    CardButton {
        label: label.into(),
        tip: tip.into(),
        press,
        primary: false,
    }
}

fn lead(label: impl Into<String>, tip: impl Into<String>, press: Press) -> CardButton {
    CardButton {
        primary: true,
        ..button(label, tip, press)
    }
}

fn here() -> CardButton {
    button(
        "Run on this Mac",
        "Start this thread on this Mac, and leave Cloud for later",
        Press::Here,
    )
}

fn card(mark: Mark, title: impl Into<String>, text: impl Into<String>) -> Card {
    Card {
        mark,
        title: title.into(),
        text: text.into(),
        orgs: Vec::new(),
        code: None,
        buttons: Vec::new(),
    }
}

impl Card {
    fn with(mut self, buttons: impl IntoIterator<Item = CardButton>) -> Card {
        self.buttons.extend(buttons);
        self
    }
}

/// The words that came with a failure, or plain ones when none did.
fn why(message: Option<&str>) -> String {
    message
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .unwrap_or("It didn't say why.")
        .to_owned()
}

/// The names as a sentence lists them: a, b and c.
fn listed(names: &[String]) -> String {
    match names {
        [] => String::new(),
        [one] => one.clone(),
        [most @ .., last] => format!("{} and {last}", most.join(", ")),
    }
}

/// The setup window's steps, down its left side.
pub const STEPS: [&str; 6] = [
    "What it is",
    "Where it runs",
    "Connect Fly",
    "Who pays",
    "Claude logins",
    "Create",
];
const WHAT: usize = 0;
const WHERE: usize = 1;
const CONNECT: usize = 2;
const PAYS: usize = 3;
const LOGINS: usize = 4;
const CREATE: usize = 5;

/// A line of a step's body.
#[derive(Clone, Debug, PartialEq)]
pub enum Row {
    Fact(&'static str, String),
    Done(String),
    Now(String),
    Next(String),
}

/// What the setup window shows (cloud_setup.rs).
#[derive(Clone, Debug, PartialEq)]
pub struct Setup {
    /// The step it's at, in `STEPS`. Past the last, Cloud is ready.
    pub at: usize,
    pub card: Card,
    pub rows: Vec<Row>,
    pub body: Body,
    /// The quieter ways on, under the body.
    pub links: Vec<CardButton>,
}

/// What a step has besides its rows.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Body {
    #[default]
    Plain,
    /// This Mac beside Cloud.
    Compare,
    /// Fly, and the sizes with the one picked. None when there's no choice of size.
    Provider(Option<Size>),
    /// The provider's name to type, and what goes out with it.
    Ask(Vec<String>),
}

fn setup_at(at: usize, card: Card) -> Setup {
    Setup {
        at,
        card,
        rows: Vec::new(),
        body: Body::Plain,
        links: Vec::new(),
    }
}

/// `for_thread`: it was opened from a thread that's waiting, not from the
/// new-thread box.
pub fn setup(answer: &Answer, picks: &Picks, for_thread: bool) -> Setup {
    let step = setup_at;
    let state = match answer {
        Answer::Asking => {
            return step(
                picks.page.at(),
                card(Mark::Spinner, "Checking on Cloud", ""),
            )
        }
        Answer::Off(message) => {
            return step(
                picks.page.at(),
                card(
                    Mark::Trouble,
                    "Cloud can't be set up right now",
                    why(Some(message)),
                ),
            );
        }
        Answer::Known(state) => state,
    };
    if let Some(runner) = &state.runner {
        match runner.state.as_str() {
            "ready" => return ready_step(state, runner, for_thread),
            "creating" | "booting" => return making_step(runner, picks),
            // Once they've asked for another sign-in, it's about that.
            _ if state.fly == Fly::Idle => {
                let failed = runner.error.is_some() || runner.state == "failed";
                return step(if failed { CREATE } else { CONNECT }, trouble_card(runner));
            }
            _ => {}
        }
    }
    match &state.fly {
        Fly::Idle => intro(state, picks),
        Fly::SignIn { url } => step(
            CONNECT,
            card(
                Mark::Spinner,
                "Approve Threadbear in your browser",
                "Fly's page is open there. This carries on by itself once you've approved it.",
            )
            .with([
                button("Back", "Stop waiting for fly.io", Press::Cancel),
                button(
                    "Open the page again",
                    "Open fly.io's sign-in page again",
                    Press::OpenPage(url.clone()),
                ),
            ]),
        ),
        Fly::Failed { message } => step(
            CONNECT,
            card(Mark::Trouble, "Fly isn't connected", why(Some(message))).with([lead(
                "Try again",
                "Sign in to Fly again in your browser",
                Press::Connect,
            )]),
        ),
        Fly::Choose { email, orgs } => {
            let picked = orgs
                .iter()
                .filter(|o| o.can_pay)
                .find(|o| picks.org.as_deref() == Some(&o.id))
                .or_else(|| orgs.iter().find(|o| o.can_pay));
            match picked {
                Some(org) if picks.org_settled => step(LOGINS, logins_card(org, state, picks.size)),
                _ => step(PAYS, payer_card(email, orgs, picked)),
            }
        }
    }
}

/// The pages before Fly has been asked for anything.
fn intro(state: &CloudState, picks: &Picks) -> Setup {
    let back = |tip: &str| button("Back", tip, Press::Back);
    let fact = |name, text: &str| Row::Fact(name, text.to_owned());
    // What was picked when there was a choice counts for nothing without one.
    let size = if state.sizes { picks.size } else { Size::Small };
    let at = picks.page.at();
    match picks.page {
        Page::What => Setup {
            rows: vec![
                fact("Whose it is", "Yours. It's in your own account, and you pay the provider directly."),
                if state.can_allow {
                    fact("Its threads", "Each Claude thread gets its own machine, if Fly allows it.")
                } else {
                    fact("Shared by", "All your Cloud threads. They don't get a machine each.")
                },
                fact("When idle", "It goes to sleep. Your next message wakes it in about 15 seconds."),
                fact("Your code", "It gets its own copy of the repo, so push work you want it to see."),
            ],
            body: Body::Compare,
            ..setup_at(
                at,
                card(
                    Mark::Cloud,
                    "What's a cloud runner?",
                    "It's a computer on the internet that runs your threads, instead of this Mac.",
                )
                .with([lead(
                    "Choose where it runs",
                    "Go on to the provider and the machine's size",
                    Press::Go(Page::Where),
                )]),
            )
        },
        Page::Where => Setup {
            body: Body::Provider(state.sizes.then_some(size)),
            links: vec![
                button(
                    "Request a provider",
                    "Ask for another one on GitHub",
                    Press::Go(Page::Request),
                ),
                button(
                    "Have an agent add one",
                    "Start a thread that adds another one to your copy of Threadbear",
                    Press::Go(Page::Agent),
                ),
            ],
            ..setup_at(
                at,
                card(
                    Mark::Cloud,
                    "Where should it run?",
                    "Threadbear can only set up Fly for now.",
                )
                .with([
                    back("Go back to what it is"),
                    lead(
                        "Continue with Fly",
                        "Go on to connecting your Fly account",
                        Press::Go(Page::Connect),
                    ),
                ]),
            )
        },
        Page::Request => {
            let (title, words) = picks.issue();
            Setup {
                body: Body::Ask(vec![title, words]),
                ..setup_at(
                    at,
                    card(
                        Mark::Cloud,
                        "Request a provider",
                        "This opens a GitHub issue for you to check and post.",
                    )
                    .with([
                        back("Go back to where it runs"),
                        lead(
                            "Open on GitHub",
                            "Open the issue in your browser. Nothing is posted until you do it there",
                            Press::OpenIssue,
                        ),
                    ]),
                )
            }
        }
        Page::Agent => Setup {
            body: Body::Ask(vec![picks.agent_brief()]),
            ..setup_at(
                at,
                card(
                    Mark::Cloud,
                    "Have an agent add a provider",
                    "This opens a new thread in your copy of Threadbear. It's a proper coding job, so expect to review it and try it before you rely on it.",
                )
                .with([
                    back("Go back to where it runs"),
                    lead(
                        "Open the thread",
                        "Open a new thread with these words in it, for you to change and send",
                        Press::StartAgent,
                    ),
                ]),
            )
        },
        Page::Connect => Setup {
            rows: [
                Some(Row::Fact("Machine", size.cost())),
                state.can_allow.then(|| fact("Its threads", SPRITES_COST)),
                Some(if state.can_allow {
                    fact("Region", "Virginia, next to its threads' machines. The nearest to you if Fly can't make those.")
                } else {
                    fact("Region", "The nearest to you.")
                }),
                Some(fact("Undo it", "Delete Cloud any time in Settings > Runners.")),
            ]
            .into_iter()
            .flatten()
            .collect(),
            ..setup_at(
                at,
                card(
                    Mark::Cloud,
                    "Connect your Fly account",
                    if state.can_allow {
                        "Fly opens in your browser, to sign in or make an account. Threadbear makes one app there. The keys it keeps only work for that app and for its threads' machines."
                    } else {
                        "Fly opens in your browser, to sign in or make an account. Threadbear makes one app there, and the key it keeps only works for that app."
                    },
                )
                .with([
                    back("Go back to where it runs"),
                    lead(
                        "Connect Fly",
                        "Sign in to Fly, or make an account, in your browser",
                        Press::Connect,
                    ),
                ]),
            )
        },
    }
}

/// The card for a thread waiting on Cloud.
pub fn start_card(start: &CloudStart, answer: &Answer) -> Card {
    match start.step.as_str() {
        "setup" => held_card(answer),
        "starting" => card(
            Mark::Spinner,
            "Starting on Cloud",
            start.message.clone().unwrap_or_default(),
        ),
        "github" => github_card(start, answer.state().and_then(|s| s.github.as_ref())),
        "codex" => codex_card(start, answer.state().and_then(|s| s.codex.as_ref())),
        "failed" => card(
            Mark::Trouble,
            "This didn't start on Cloud",
            why(start.message.as_deref()),
        )
        .with([
            lead("Try again", "Try starting it on Cloud again", Press::Retry),
            here(),
        ]),
        _ => card(
            Mark::Cloud,
            "Waiting for Cloud",
            start.message.clone().unwrap_or_default(),
        )
        .with([here()]),
    }
}

fn starting() -> Card {
    card(Mark::Spinner, "Starting on Cloud", "")
}

fn github_card(start: &CloudStart, code: Option<&GitHubCode>) -> Card {
    let repo = start
        .repo
        .as_deref()
        .filter(|r| !r.is_empty())
        .unwrap_or("your repo");
    let title = format!("Cloud needs GitHub to fetch {repo}");
    match code {
        Some(g) => Card {
            code: Some(g.code.clone()),
            ..card(
                Mark::Cloud,
                title,
                "Type this code on GitHub's page. The thread starts by itself once you've approved it.",
            )
        }
        .with([
            lead(
                "Copy code and open GitHub",
                "Copy the code and open GitHub's page for it in your browser",
                Press::CopyCode {
                    code: g.code.clone(),
                    url: g.url.clone(),
                },
            ),
            here(),
        ]),
        None => card(
            Mark::Cloud,
            title,
            // The last code ran out, say.
            start.message.clone().filter(|m| !m.is_empty()).unwrap_or_else(|| {
                "You sign in on github.com once. The sign-in is kept on Cloud's disk, for the agents there to fetch and push with.".to_owned()
            }),
        )
        .with([
            lead("Connect GitHub", "Get a code to sign Cloud in to GitHub with", Press::GitHub),
            here(),
        ]),
    }
}

/// Where ChatGPT's switch for device codes is.
pub const CHATGPT_SECURITY: &str = "https://chatgpt.com/#settings/Security";

/// Codex and the CLI aren't told when ChatGPT refuses a code because its
/// switch is off: only the page says so. So the code always comes with this.
const IF_OFF: &str = "If the page says device code sign-in is off, turn it on in ChatGPT's security settings, then get a new code.";

fn sign_in_to_codex() -> CardButton {
    lead(
        "Sign in to Codex",
        "Get a code to sign Cloud in to Codex with",
        Press::Codex,
    )
}

fn chatgpt_security() -> CardButton {
    button(
        "ChatGPT security settings",
        "Open ChatGPT's settings in your browser, where device code sign-in is turned on",
        Press::Page(CHATGPT_SECURITY.to_owned()),
    )
}

fn code_buttons(code: &str, url: &str) -> [CardButton; 3] {
    [
        lead(
            "Copy code and open ChatGPT",
            "Copy the code and open ChatGPT's page for it in your browser",
            Press::CopyCode {
                code: code.to_owned(),
                url: url.to_owned(),
            },
        ),
        button(
            "New code",
            "Get another code. This one stops working",
            Press::Codex,
        ),
        chatgpt_security(),
    ]
}

/// What to do about a sign-in that didn't finish.
fn codex_again(setting: bool) -> Vec<CardButton> {
    if setting {
        vec![
            lead(
                "Get a new code",
                "Get another code to sign Cloud in to Codex with",
                Press::Codex,
            ),
            chatgpt_security(),
        ]
    } else {
        vec![lead(
            "Try again",
            "Ask Cloud for a code again",
            Press::Codex,
        )]
    }
}

/// A Codex thread whose login Cloud doesn't have. Its logins are its own:
/// OpenAI says not to share one between machines.
fn codex_card(start: &CloudStart, sign_in: Option<&CodexSignIn>) -> Card {
    let said = |v: &Option<String>| v.clone().filter(|e| !e.is_empty());
    let (login, other) = (said(&start.login), said(&start.other));
    let title = match &login {
        Some(login) => format!("Cloud needs Codex signed in as {login}"),
        None => "Cloud needs signing in to Codex".to_owned(),
    };
    let use_other = other.as_ref().map(|other| {
        button(
            format!("Use {other}"),
            "Run this thread on the Codex login Cloud has",
            Press::UseOther(other.clone()),
        )
    });
    match (sign_in, &start.sign_in) {
        (Some(CodexSignIn::Starting), _) => {
            card(Mark::Spinner, title, "Getting a code from ChatGPT.").with([stop_codex("Cancel")])
        }
        (Some(CodexSignIn::Code { code, url }), _) => Card {
            code: Some(code.clone()),
            ..card(
                Mark::Cloud,
                title,
                format!(
                    "Type this code on ChatGPT's page{}. The thread starts by itself once you've approved it. {IF_OFF}",
                    login.map_or_else(String::new, |l| format!(", signed in there as {l}"))
                ),
            )
        }
        .with(code_buttons(code, url))
        .with([stop_codex("Cancel")]),
        // The one this thread waited for: Cloud's own word (`Failed`) can be
        // of one from before, and is for Settings.
        (_, Some(failed)) => card(Mark::Trouble, title, why(Some(&failed.message)))
            .with(codex_again(failed.setting))
            .with(use_other),
        _ => card(
            Mark::Cloud,
            title,
            match &other {
                Some(other) => format!(
                    "Cloud's Codex is signed in as {other}. Sign it in to this account too, or run this thread as {other}."
                ),
                None => "You sign in on ChatGPT's page once. The sign-in is kept on Cloud's disk, for the agents there.".to_owned(),
            },
        )
        .with([sign_in_to_codex()])
        .with(use_other),
    }
    .with([here()])
}

/// An email as OpenAI has them, in what Cloud says of its own logins. Agents
/// work there, and one with other letters in it could pass for another.
pub fn plain_email(email: &str) -> bool {
    email.len() <= 201
        && email.bytes().all(|b| b.is_ascii_graphic())
        && matches!(email.split_once('@'), Some((name, at)) if !name.is_empty() && !at.is_empty() && !at.contains('@'))
}

/// Whether that login is one of them, however either writes it.
pub fn has_email(logins: &[String], email: &str) -> bool {
    logins.iter().any(|l| l.eq_ignore_ascii_case(email))
}

/// Codex's row in Settings > Runners' Cloud, once it's ready. `logins`: the
/// emails of the Codex logins it has, None when that's not known.
pub fn codex_settings(sign_in: Option<&CodexSignIn>, logins: Option<&[String]>) -> Card {
    let title = "Codex";
    match sign_in {
        Some(CodexSignIn::Starting) => {
            card(Mark::Spinner, title, "Getting a code from ChatGPT.").with([stop_codex("Cancel")])
        }
        Some(CodexSignIn::Code { code, url }) => Card {
            code: Some(code.clone()),
            ..card(
                Mark::Cloud,
                title,
                format!("Type this code on ChatGPT's page, signed in there as the account Cloud should use. {IF_OFF}"),
            )
        }
        .with(code_buttons(code, url))
        .with([stop_codex("Cancel")]),
        Some(CodexSignIn::Failed(failed)) => {
            card(Mark::Trouble, title, failed.message.clone())
                .with(codex_again(failed.setting))
                .with([stop_codex("Dismiss")])
        }
        Some(CodexSignIn::SignedIn { .. }) | None => {
            // One just signed in is there before Cloud's list has it.
            let mut has = logins.unwrap_or_default().to_vec();
            if let Some(CodexSignIn::SignedIn { email }) = sign_in {
                if !has_email(&has, email) {
                    has.push(email.clone());
                }
            }
            if has.is_empty() {
                let text = if logins.is_some() {
                    "Not signed in. Sign in once for threads there to use Codex."
                } else {
                    "Threads there use a Codex login of Cloud's own."
                };
                card(Mark::Cloud, title, text).with([button(
                    "Sign in to Codex",
                    "Get a code to sign Cloud in to Codex with",
                    Press::Codex,
                )])
            } else {
                card(Mark::Cloud, title, format!("Signed in as {}.", listed(&has))).with([button(
                    "Add another login",
                    "Get a code to sign Cloud in to another ChatGPT account",
                    Press::Codex,
                )])
            }
        }
    }
}

fn stop_codex(label: &str) -> CardButton {
    button(label, "Stop this sign-in to Codex", Press::StopCodex)
}

/// A thread waiting for Cloud to be set up: one line, with the way to the
/// window that does it.
fn held_card(answer: &Answer) -> Card {
    let state = match answer {
        Answer::Asking => return card(Mark::Spinner, "Checking on Cloud", "").with([here()]),
        Answer::Off(message) => {
            return card(
                Mark::Trouble,
                "Cloud can't be set up right now",
                why(Some(message)),
            )
            .with([here()]);
        }
        Answer::Known(state) => state,
    };
    if state.is_ready() {
        return starting();
    }
    if state.being_made() {
        return card(
            Mark::Spinner,
            "Creating Cloud",
            "Your message goes when it's ready.",
        )
        .with([
            button("Show setup", "See how making Cloud is going", Press::Show),
            here(),
        ]);
    }
    let finish = lead(
        "Finish setup",
        "Set Cloud up, and this thread starts there by itself",
        Press::Show,
    );
    match &state.runner {
        Some(runner) if state.fly == Fly::Idle => {
            card(Mark::Trouble, trouble_card(runner).title, "").with([finish, here()])
        }
        _ => card(
            Mark::Cloud,
            "Cloud isn't set up yet",
            "Your message goes when it's ready.",
        )
        .with([finish, here()]),
    }
}

fn payer_card(email: &str, orgs: &[Org], picked: Option<&Org>) -> Card {
    let who = if email.is_empty() {
        "Signed in to Fly".to_owned()
    } else {
        format!("Signed in to Fly as {email}")
    };
    let back = button("Back", "Sign out of Fly again", Press::Cancel);
    let mut card = match picked {
        Some(org) => card(Mark::Cloud, "Who pays for Cloud?", who).with([
            back,
            lead(
                format!("Use {}", org.name),
                format!("{} pays Fly for Cloud", org.label()),
                Press::UseOrg(org.id.clone()),
            ),
        ]),
        // Nothing to pick: the way on is a card, on Fly's own page.
        None => {
            let slug = orgs.first().map_or("personal", |o| o.slug.as_str());
            card(
                Mark::Cloud,
                "Fly needs a card first",
                format!("{who}. Add a card on fly.io, then check again."),
            )
            .with([
                back,
                button(
                    "Check again",
                    "Sign in to Fly again to see the card",
                    Press::Connect,
                ),
                lead(
                    "Add a card on fly.io",
                    "Open Fly's billing page in your browser",
                    Press::Page(format!("https://fly.io/dashboard/{slug}/billing")),
                ),
            ])
        }
    };
    card.orgs = orgs
        .iter()
        .map(|o| OrgRow {
            id: o.id.clone(),
            label: o.label(),
            note: if o.can_pay {
                "Card on file"
            } else {
                "No card yet"
            },
            can_pay: o.can_pay,
            picked: picked.is_some_and(|p| p.id == o.id),
        })
        .collect();
    card
}

fn logins_card(org: &Org, state: &CloudState, size: Size) -> Card {
    let logins = &state.logins;
    let create = |share| Press::Create {
        org: org.id.clone(),
        share,
        size: if state.sizes { size } else { Size::Small },
    };
    let back = button("Back", "Choose who pays again", Press::Back);
    if logins.is_empty() {
        return card(
            Mark::Cloud,
            format!("Create Cloud on {}?", org.label()),
            "It has no Claude login yet. Add one for it in Settings > Runners once it's ready.",
        )
        .with([
            back,
            lead(
                "Create Cloud",
                format!(
                    "Make its machine and disk on Fly, paid for by {}",
                    org.label()
                ),
                create(false),
            ),
        ]);
    }
    card(
        Mark::Cloud,
        "Let Cloud use this Mac's Claude logins?",
        format!(
            "{}. Without them, add a login for it in Settings > Runners, where you can also change this later.",
            listed(logins)
        ),
    )
    .with([
        back,
        button(
            "Create without them",
            format!("Make Cloud on Fly, paid for by {}, with no Claude login yet", org.label()),
            create(false),
        ),
        lead(
            "Allow and create Cloud",
            format!("Make Cloud on Fly, paid for by {}, with these logins", org.label()),
            create(true),
        ),
    ])
}

fn making_step(runner: &CloudRunner, picks: &Picks) -> Setup {
    let machine = "Making its machine and disk on Fly".to_owned();
    let tools = "Installing Claude Code, Codex and GitHub's tools".to_owned();
    let mut text = "This takes about 2 minutes. You can close this and carry on, and a message you send goes when it's ready.".to_owned();
    if picks.fly_signed_in {
        text += " ";
        text += STILL_SIGNED_IN;
    }
    Setup {
        rows: if runner.state == "creating" {
            vec![Row::Now(machine), Row::Next(tools)]
        } else {
            vec![Row::Done(machine), Row::Now(tools)]
        },
        ..setup_at(
            CREATE,
            card(Mark::Spinner, "Creating Cloud", text).with([button(
                "Cancel and delete it",
                "Stop, and delete what's been made on Fly. It asks first",
                Press::Remove(runner.runner_id.clone()),
            )]),
        )
    }
}

fn ready_step(state: &CloudState, runner: &CloudRunner, for_thread: bool) -> Setup {
    let mut rows = Vec::new();
    if !runner.org.is_empty() {
        rows.push(Row::Done(format!("{} pays Fly for it", runner.org)));
    }
    rows.push(if state.sharing {
        Row::Done("It has this Mac's Claude logins".to_owned())
    } else {
        Row::Next("It has no Claude login yet. Add one in Settings > Runners".to_owned())
    });
    if let Allow::Failed { message } = &state.allow {
        rows.push(Row::Next(format!(
            "Its threads share one machine for now. {message}"
        )));
    }
    let (text, on) = if for_thread {
        (
            "Your thread is starting there now.",
            lead(
                "Done",
                "Close this, and go back to your thread",
                Press::Close,
            ),
        )
    } else {
        (
            "It sleeps when nothing is running, and your next message wakes it.",
            lead(
                "Start a thread on Cloud",
                "Close this with Cloud picked for your new thread",
                Press::Start,
            ),
        )
    };
    Setup {
        rows,
        ..setup_at(
            STEPS.len(),
            card(Mark::Cloud, "Cloud is ready", text).with([on]),
        )
    }
}

/// After `flySignedOut: false`.
pub const STILL_SIGNED_IN: &str =
    "Fly didn't end Threadbear's sign-in, so remove it under Access Tokens in your Fly account.";

/// It never came up, or is being deleted.
fn trouble_card(runner: &CloudRunner) -> Card {
    if runner.refused {
        return card(
            Mark::Trouble,
            "Fly won't let Threadbear delete the last Cloud",
            refused_words(runner),
        )
        .with([
            button(
                "I've deleted it",
                "Forget the old Cloud, so you can set up another",
                Press::Gone(runner.runner_id.clone()),
            ),
            lead(
                "Open fly.io",
                "Open what's left of it on fly.io, to delete it there",
                Press::Page(runner.app_url()),
            ),
        ]);
    }
    let again = lead(
        "Try again",
        "Sign in to Fly again and make another",
        Press::Connect,
    );
    let title = match (runner.state.as_str(), &runner.error) {
        ("removing", None) => "Cloud is being deleted",
        _ => "Cloud couldn't be set up",
    };
    let text = match (runner.state.as_str(), &runner.error) {
        ("removing", None) => {
            "You can set up another once it's gone, in a minute or so.".to_owned()
        }
        ("removing", Some(e)) => format!(
            "{} What was made is being deleted, which takes a minute or so.",
            why(Some(e))
        ),
        (_, e) => format!("{} Nothing is left on Fly.", why(e.as_deref())),
    };
    card(Mark::Trouble, title, text).with([again])
}

/// What to do once Fly has turned its key down.
pub fn refused_words(runner: &CloudRunner) -> String {
    if let (true, Some(s)) = (runner.sprites_refused, &runner.sprites) {
        return format!(
            "Cloud's machine has gone, but Fly doesn't take the key for its threads' machines any more. Delete the Sprites starting {} on fly.io: they cost a little until then.",
            s.prefix
        );
    }
    format!(
        "Fly doesn't take its key any more, so Threadbear can't delete it. Delete the app {} on fly.io: you pay for it until then.",
        runner.app
    )
}

/// The confirm before deleting it: its title, its words and its button.
/// `machines`: how many its threads have of their own, or none when Fly
/// couldn't be asked.
pub fn delete_question(
    runner: Option<&CloudRunner>,
    machines: Option<u64>,
) -> (&'static str, String, &'static str) {
    if runner.is_some_and(CloudRunner::being_made) {
        return (
            "Stop and delete Cloud?",
            "This stops setting Cloud up and deletes what's been made on Fly. Threads waiting for it stay here with their messages.".to_owned(),
            "Stop and Delete",
        );
    }
    let sprites = runner.and_then(|r| r.sprites.as_ref());
    let theirs = match (sprites, machines) {
        (None, _) | (_, Some(0)) => "",
        (_, Some(1)) => ", and the machine one of its threads has of its own",
        (_, Some(_)) => ", and the machines {n} of its threads have of their own",
        (_, None) => ", and any machines its threads have of their own",
    }
    .replace("{n}", &machines.unwrap_or(0).to_string());
    let key = match sprites {
        Some(s) => format!("\n\nFly still lists the key for those afterwards, with a name starting “Threadbear Cloud {}”. Nothing will have it, and you can remove it in your Sprites tokens on fly.io.", s.prefix),
        None => String::new(),
    };
    (
        "Delete Cloud?",
        format!("This deletes the machine and everything on its disk{theirs}. Work there that hasn't been pushed is lost.{key}"),
        "Delete Cloud",
    )
}

/// How it is, in Settings > Runners.
pub fn state_words(runner: &CloudRunner) -> String {
    match runner.state.as_str() {
        "creating" => "Being made on Fly".to_owned(),
        "booting" => "Starting for the first time".to_owned(),
        "ready" => match &runner.error {
            Some(e) => format!("Can't be used just now. {e}"),
            None if runner.updating
                && runner.moving.as_ref().is_some_and(|m| m.step == "moving") =>
            {
                "Moving. A message sent now waits for it.".to_owned()
            }
            None if runner.updating => {
                "Updating Threadbear. A message sent now waits for it.".to_owned()
            }
            None => "Ready".to_owned(),
        },
        "removing" if runner.refused => refused_words(runner),
        "removing" => match &runner.error {
            Some(e) => format!("Being deleted. {e}"),
            None => "Being deleted".to_owned(),
        },
        "failed" => format!(
            "Couldn't be set up. {} Nothing is left on Fly.",
            why(runner.error.as_deref())
        ),
        _ => "On Fly".to_owned(),
    }
}

/// A Fly region's city, with Fly's own code for it.
pub fn region_name(code: &str) -> String {
    match city(code) {
        same if same == code => same.to_owned(),
        city => format!("{city} ({code})"),
    }
}

fn city(code: &str) -> &str {
    match code {
        "ams" => "Amsterdam",
        "arn" => "Stockholm",
        "bom" => "Mumbai",
        "cdg" => "Paris",
        "dfw" => "Dallas",
        "ewr" => "New Jersey",
        "fra" => "Frankfurt",
        "gru" => "São Paulo",
        "iad" => "Virginia",
        "jnb" => "Johannesburg",
        "lax" => "Los Angeles",
        "lhr" => "London",
        "nrt" => "Tokyo",
        "ord" => "Chicago",
        "sin" => "Singapore",
        "sjc" => "San Jose",
        "syd" => "Sydney",
        "yyz" => "Toronto",
        _ => code,
    }
}

/// Whether a runner's id is a personal cloud runner's (`cloud-` and eight hex
/// digits, runner/src/cloud-runner.ts): how Settings can tell there's one when
/// the experiment is off and `cloudRunner.state` says nothing.
pub fn is_cloud_runner(id: &str) -> bool {
    id.strip_prefix("cloud-")
        .is_some_and(|rest| rest.len() == 8 && rest.bytes().all(|b| b.is_ascii_hexdigit()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn start(step: &str) -> CloudStart {
        CloudStart {
            step: step.to_owned(),
            ..CloudStart::default()
        }
    }

    fn known(v: Value) -> Answer {
        Answer::Known(CloudState::decode(&v).expect("a state"))
    }

    fn choose(logins: Value) -> Answer {
        known(
            json!({ "fly": { "step": "choose", "email": "sam@example.com", "orgs": [
            { "id": "o0", "name": "Acme", "slug": "acme", "personal": false, "canPay": false },
            { "id": "o1", "name": "Personal", "slug": "sam-lee", "personal": true, "canPay": true },
            { "id": "o2", "name": "Personal", "slug": "sam-old", "personal": true, "canPay": true },
        ] }, "logins": logins, "sharing": false }),
        )
    }

    fn runner(state: Value) -> Answer {
        let mut r = json!({ "runnerId": "cloud-0a1b2c3d", "name": "Cloud", "org": "Personal",
            "region": "lhr", "app": "threadbear-abc", "createdAt": 1, "keyExpiresAt": 2 });
        for (k, v) in state.as_object().expect("an object") {
            r[k] = v.clone();
        }
        known(json!({ "fly": { "step": "idle" }, "runner": r, "logins": [], "sharing": false }))
    }

    fn labels(card: &Card) -> Vec<&str> {
        card.buttons.iter().map(|b| b.label.as_str()).collect()
    }

    fn window(answer: &Answer, picks: &Picks) -> Setup {
        setup(answer, picks, false)
    }

    fn sizes() -> Answer {
        known(json!({ "fly": { "step": "idle" }, "sizes": true }))
    }

    fn idle() -> Answer {
        known(json!({ "fly": { "step": "idle" } }))
    }

    #[test]
    fn it_says_what_it_is_then_where_then_connects() {
        let mut picks = Picks::default();
        let s = window(&idle(), &picks);
        assert_eq!((s.at, s.body), (WHAT, Body::Compare));
        assert_eq!(labels(&s.card), ["Choose where it runs"]);
        picks.page = Page::Where;
        let s = window(&sizes(), &picks);
        assert_eq!((s.at, s.body), (WHERE, Body::Provider(Some(Size::Small))));
        assert_eq!(labels(&s.card), ["Back", "Continue with Fly"]);
        picks.page = Page::Connect;
        let s = window(&sizes(), &picks);
        assert_eq!(
            (s.at, labels(&s.card)),
            (CONNECT, vec!["Back", "Connect Fly"])
        );
        assert!(matches!(&s.rows[0], Row::Fact("Machine", c)
            if c.starts_with("Small, about 2¢ an hour") && c.contains("US$1.50")));
        // Still being asked, it doesn't jump ahead.
        assert_eq!(window(&Answer::Asking, &Picks::default()).at, WHAT);
    }

    #[test]
    fn the_size_picked_is_the_one_made_when_there_is_a_choice() {
        let mut picks = Picks {
            page: Page::Connect,
            size: Size::Large,
            ..Picks::default()
        };
        let machine = |a: &Answer, picks: &Picks| match &window(a, picks).rows[0] {
            Row::Fact(_, text) => text.clone(),
            other => panic!("{other:?}"),
        };
        assert!(machine(&sizes(), &picks).starts_with("Large, about 10¢"));
        assert!(machine(&idle(), &picks).starts_with("Small, about 2¢"));
        picks.org_settled = true;
        let made = |a: &Answer| match &window(a, &picks).card.buttons[1].press {
            Press::Create { size, .. } => *size,
            other => panic!("{other:?}"),
        };
        assert_eq!(made(&choose(json!([]))), Size::Small);
        let Answer::Known(mut state) = choose(json!([])) else {
            unreachable!()
        };
        state.sizes = true;
        assert_eq!(made(&Answer::Known(state)), Size::Large);
        let of = |v: Value| {
            let Answer::Known(s) = runner(v) else {
                unreachable!()
            };
            s.runner.and_then(|r| r.size)
        };
        assert_eq!(of(json!({ "size": "medium" })), Some(Size::Medium));
        assert_eq!(of(json!({})), Some(Size::Small));
        assert_eq!(of(json!({ "size": "vast" })), None);
    }

    #[test]
    fn another_provider_is_asked_for_by_name_and_back_leads_to_the_start() {
        let mut picks = Picks {
            page: Page::Agent,
            provider: " Hetzner ".into(),
            ..Picks::default()
        };
        let s = window(&idle(), &picks);
        assert!(matches!(&s.body, Body::Ask(w) if w[0].starts_with("Add Hetzner as a place")));
        assert_eq!(
            (s.at, labels(&s.card)),
            (WHERE, vec!["Back", "Open the thread"])
        );
        assert_eq!(picks.issue().0, "Let Cloud run on Hetzner");
        picks.provider.clear();
        assert_eq!(picks.issue().0, "Let Cloud run on another provider");
        picks.go_back();
        assert_eq!(picks.page, Page::Where);
        picks.go_back();
        picks.go_back();
        assert_eq!(picks.page, Page::What);
        picks = Picks {
            page: Page::Connect,
            org_settled: true,
            ..Picks::default()
        };
        picks.go_back();
        assert_eq!((picks.page, picks.org_settled), (Page::Connect, false));
    }

    #[test]
    fn a_sign_in_waits_with_its_page() {
        let a = known(json!({ "fly": { "step": "signIn", "url": "https://fly.io/x" } }));
        let s = window(&a, &Picks::default());
        assert_eq!((s.at, s.card.mark), (CONNECT, Mark::Spinner));
        assert_eq!(labels(&s.card), ["Back", "Open the page again"]);
        assert_eq!(
            s.card.buttons[1].press,
            Press::OpenPage("https://fly.io/x".into())
        );
    }

    #[test]
    fn the_first_org_that_can_pay_is_picked() {
        let s = window(&choose(json!([])), &Picks::default());
        assert_eq!((s.at, s.card.title.as_str()), (PAYS, "Who pays for Cloud?"));
        assert_eq!(s.card.text, "Signed in to Fly as sam@example.com");
        let rows: Vec<_> = (s.card.orgs.iter())
            .map(|o| (o.label.as_str(), o.note, o.picked))
            .collect();
        assert_eq!(
            rows,
            [
                ("Acme (acme)", "No card yet", false),
                ("Personal (sam-lee)", "Card on file", true),
                ("Personal (sam-old)", "Card on file", false),
            ]
        );
        assert_eq!(labels(&s.card), ["Back", "Use Personal"]);
        // Another picked, and one that can't pay never is.
        let use_of = |id: &str| {
            let picks = Picks {
                org: Some(id.into()),
                ..Picks::default()
            };
            window(&choose(json!([])), &picks).card.buttons[1]
                .press
                .clone()
        };
        assert_eq!(use_of("o2"), Press::UseOrg("o2".into()));
        assert_eq!(use_of("o0"), Press::UseOrg("o1".into()));
    }

    #[test]
    fn no_card_anywhere_leads_to_flys_billing() {
        let a = known(
            json!({ "fly": { "step": "choose", "email": "sam@example.com", "orgs": [
            { "id": "o0", "name": "Acme", "slug": "acme", "canPay": false } ] } }),
        );
        // Even with an org settled before: there's nobody to pay.
        let picks = Picks {
            org: Some("o0".into()),
            org_settled: true,
            ..Picks::default()
        };
        let s = window(&a, &picks);
        assert_eq!(s.at, PAYS);
        assert_eq!(
            labels(&s.card),
            ["Back", "Check again", "Add a card on fly.io"]
        );
        assert_eq!(
            s.card.buttons[2].press,
            Press::Page("https://fly.io/dashboard/acme/billing".into())
        );
    }

    #[test]
    fn the_logins_are_asked_about_by_name() {
        let picks = Picks {
            org_settled: true,
            ..Picks::default()
        };
        let s = window(&choose(json!(["a@x.com", "b@x.com", "c@x.com"])), &picks);
        assert_eq!(s.at, LOGINS);
        assert!(
            s.card.text.starts_with("a@x.com, b@x.com and c@x.com."),
            "{}",
            s.card.text
        );
        assert_eq!(
            labels(&s.card),
            ["Back", "Create without them", "Allow and create Cloud"]
        );
        let create = |share| Press::Create {
            org: "o1".into(),
            share,
            size: Size::Small,
        };
        assert_eq!(s.card.buttons[1].press, create(false));
        assert_eq!(s.card.buttons[2].press, create(true));
        let c = window(&choose(json!([])), &picks).card;
        assert_eq!(labels(&c), ["Back", "Create Cloud"]);
        assert!(c.text.contains("no Claude login yet") && c.text.contains("Settings > Runners"));
        assert_eq!(c.buttons[1].press, create(false));
    }

    #[test]
    fn being_made_says_how_far_it_is() {
        let making = |state: &str, picks: &Picks| window(&runner(json!({ "state": state })), picks);
        let s = making("creating", &Picks::default());
        assert_eq!((s.at, s.card.title.as_str()), (CREATE, "Creating Cloud"));
        assert_eq!(labels(&s.card), ["Cancel and delete it"]);
        assert!(matches!(&s.rows[..], [Row::Now(m), Row::Next(_)] if m.contains("machine")));
        let s = making("booting", &Picks::default());
        assert!(matches!(&s.rows[..], [Row::Done(_), Row::Now(t)] if t.contains("Claude Code")));
        let left = Picks {
            fly_signed_in: true,
            ..Picks::default()
        };
        assert!(making("creating", &left)
            .card
            .text
            .ends_with(STILL_SIGNED_IN));
    }

    #[test]
    fn once_ready_it_goes_on_to_a_thread() {
        let ready = runner(json!({ "state": "ready" }));
        let s = setup(&ready, &Picks::default(), false);
        assert_eq!(
            (s.at, s.card.title.as_str()),
            (STEPS.len(), "Cloud is ready")
        );
        assert_eq!(s.card.buttons[0].press, Press::Start);
        // Not said to have logins it wasn't given.
        assert!(
            matches!(&s.rows[..], [Row::Done(_), Row::Next(t)] if t.contains("no Claude login"))
        );
        let s = setup(&ready, &Picks::default(), true);
        assert_eq!(s.card.buttons[0].press, Press::Close);
    }

    #[test]
    fn what_went_wrong_can_be_tried_again() {
        let of = |v: Value| window(&runner(v), &Picks::default());
        let s = of(json!({ "state": "failed", "error": "No room." }));
        assert_eq!(
            (s.at, s.card.text.as_str()),
            (CREATE, "No room. Nothing is left on Fly.")
        );
        assert_eq!(labels(&s.card), ["Try again"]);
        assert_eq!(s.card.buttons[0].press, Press::Connect);
        let s = of(json!({ "state": "removing", "error": "Late." }));
        assert!(s
            .card
            .text
            .starts_with("Late. What was made is being deleted"));
        let s = of(json!({ "state": "removing" }));
        assert_eq!(
            (s.at, s.card.title.as_str()),
            (CONNECT, "Cloud is being deleted")
        );
        let s = of(json!({ "state": "removing", "refused": true }));
        assert!(s.card.text.contains("threadbear-abc"));
        assert_eq!(labels(&s.card), ["I've deleted it", "Open fly.io"]);
        let a = known(json!({ "fly": { "step": "failed", "message": "Ran out of time." } }));
        let c = window(&a, &Picks::default()).card;
        assert_eq!(
            (c.text.as_str(), labels(&c)),
            ("Ran out of time.", vec!["Try again"])
        );
    }

    #[test]
    fn a_new_sign_in_takes_over_from_an_old_failure() {
        let Answer::Known(mut s) = runner(json!({ "state": "failed", "error": "No room." })) else {
            unreachable!()
        };
        s.fly = Fly::SignIn {
            url: "https://fly.io/x".into(),
        };
        let a = Answer::Known(s);
        assert_eq!(window(&a, &Picks::default()).at, CONNECT);
        assert_eq!(
            start_card(&start("setup"), &a).title,
            "Cloud isn't set up yet"
        );
    }

    #[test]
    fn a_waiting_thread_has_one_line_and_the_way_to_the_window() {
        let held = |a: &Answer| start_card(&start("setup"), a);
        let c = held(&idle());
        assert_eq!(labels(&c), ["Finish setup", "Run on this Mac"]);
        assert_eq!(c.buttons[0].press, Press::Show);
        for state in ["creating", "booting"] {
            let c = held(&runner(json!({ "state": state })));
            assert_eq!(
                (c.mark, c.title.as_str()),
                (Mark::Spinner, "Creating Cloud")
            );
            assert_eq!(labels(&c), ["Show setup", "Run on this Mac"]);
        }
        let c = held(&runner(json!({ "state": "failed", "error": "No room." })));
        assert_eq!(
            (c.title.as_str(), c.buttons[0].press.clone()),
            ("Cloud couldn't be set up", Press::Show)
        );
        assert_eq!(
            held(&runner(json!({ "state": "ready" }))).title,
            "Starting on Cloud"
        );
        let c = start_card(&start("starting"), &Answer::Asking);
        assert_eq!((c.mark, c.buttons.len()), (Mark::Spinner, 0));
        let mut s = start("starting");
        s.message = Some("Cloud is updating.".into());
        assert_eq!(start_card(&s, &Answer::Asking).text, "Cloud is updating.");
    }

    #[test]
    fn a_change_of_release_shows_until_it_is_over() {
        let words = |v: Value| match runner(v) {
            Answer::Known(s) => state_words(&s.runner.unwrap()),
            _ => unreachable!(),
        };
        assert_eq!(words(json!({ "state": "ready" })), "Ready");
        assert!(words(json!({ "state": "ready", "updating": true })).starts_with("Updating"));
        assert_eq!(
            words(json!({ "state": "ready", "error": "No key." })),
            "Can't be used just now. No key."
        );
    }

    #[test]
    fn github_asks_then_shows_its_code() {
        let mut s = start("github");
        s.repo = Some("acme/website".into());
        let c = start_card(&s, &Answer::Asking);
        assert_eq!(c.title, "Cloud needs GitHub to fetch acme/website");
        assert_eq!(labels(&c), ["Connect GitHub", "Run on this Mac"]);
        s.message = Some("That code ran out.".into());
        let c = start_card(&s, &Answer::Asking);
        assert_eq!(c.text, "That code ran out.");
        let code = json!({ "fly": { "step": "idle" }, "github": { "code": "ABCD-1234", "url": "https://github.com/login/device" } });
        let c = start_card(&s, &known(code));
        assert_eq!(c.code.as_deref(), Some("ABCD-1234"));
        assert_eq!(labels(&c), ["Copy code and open GitHub", "Run on this Mac"]);
    }

    #[test]
    fn a_failed_or_unknown_step_has_a_way_out() {
        let mut s = start("failed");
        s.message = Some("Cloud has no login for sam@example.com.".into());
        let c = start_card(&s, &Answer::Asking);
        assert_eq!(c.text, "Cloud has no login for sam@example.com.");
        assert_eq!(c.buttons[0].press, Press::Retry);
        for (step, answer) in [
            ("later", Answer::Asking),
            ("setup", Answer::Asking),
            ("setup", Answer::Off("Off.".into())),
        ] {
            let c = start_card(&start(step), &answer);
            assert_eq!(labels(&c), ["Run on this Mac"]);
        }
    }

    #[test]
    fn the_menu_says_when_it_isnt_ready() {
        let note = |a: Answer| a.state().and_then(CloudState::menu_note);
        assert_eq!(note(idle()), Some("Set up…"));
        assert_eq!(
            note(runner(json!({ "state": "booting" }))),
            Some("Setting up…")
        );
        assert_eq!(note(runner(json!({ "state": "failed" }))), Some("Set up…"));
        assert_eq!(note(runner(json!({ "state": "ready" }))), None);
    }

    #[test]
    fn the_hint_says_when_it_starts_and_leads_to_the_window() {
        let of = |a: &Answer| {
            (
                hint("website", "claude", a.state(), &at()),
                hint_link(a.state(), &at()).map(|b| b.label),
            )
        };
        let not_yet = "Starts in website on Cloud once it's set up.".to_owned();
        assert_eq!(of(&idle()), (not_yet.clone(), Some("Set up…".to_owned())));
        assert_eq!(
            of(&runner(json!({ "state": "failed" }))),
            (not_yet, Some("Set up…".to_owned()))
        );
        assert_eq!(
            of(&runner(json!({ "state": "booting" }))),
            (
                "Creating Cloud. Your message goes when it's ready.".to_owned(),
                Some("Show setup".to_owned())
            )
        );
        assert_eq!(
            of(&runner(json!({ "state": "ready" }))),
            ("Starts in website on Cloud.".to_owned(), None)
        );
    }

    #[test]
    fn the_hint_says_what_cant_run_there_before_its_sent() {
        let ready = runner(json!({ "state": "ready" }));
        let of = |provider| hint("website", provider, ready.state(), &at());
        assert_eq!(of("codex"), of("claude"));
        assert_eq!(
            of("antigravity"),
            "Gemini can't run on Cloud. Pick Claude or Codex, or run this here."
        );
        assert!(of("grok").starts_with("Grok can't run on Cloud"));
    }

    fn codex_at(codex: Value) -> Answer {
        known(json!({ "fly": { "step": "idle" }, "codex": codex }))
    }

    fn a_code() -> Answer {
        codex_at(
            json!({ "step": "code", "code": "WXYZ-12345", "url": "https://auth.openai.com/codex/device" }),
        )
    }

    #[test]
    fn a_codex_thread_asks_then_shows_its_code_and_where_the_setting_is() {
        let mut s = start("codex");
        s.login = Some("a@x.com".into());
        let c = start_card(&s, &Answer::Asking);
        assert_eq!(c.title, "Cloud needs Codex signed in as a@x.com");
        assert_eq!(labels(&c), ["Sign in to Codex", "Run on this Mac"]);
        assert_eq!(c.buttons[0].press, Press::Codex);
        let c = start_card(&s, &codex_at(json!({ "step": "starting" })));
        assert_eq!(
            (c.mark, labels(&c)),
            (Mark::Spinner, vec!["Cancel", "Run on this Mac"])
        );
        assert_eq!(c.buttons[0].press, Press::StopCodex);
        let c = start_card(&s, &a_code());
        assert_eq!(c.code.as_deref(), Some("WXYZ-12345"));
        assert!(c.text.contains("signed in there as a@x.com") && c.text.contains("sign-in is off"));
        assert_eq!(
            labels(&c),
            [
                "Copy code and open ChatGPT",
                "New code",
                "ChatGPT security settings",
                "Cancel",
                "Run on this Mac"
            ]
        );
        assert_eq!(c.buttons[2].press, Press::Page(CHATGPT_SECURITY.into()));
        let failed_at =
            |setting: bool| json!({ "step": "failed", "message": "Ran out.", "setting": setting });
        let failed = |setting: bool| {
            let sign_in = serde_json::from_value(failed_at(setting)).expect("read");
            let s = CloudStart {
                sign_in: Some(sign_in),
                ..s.clone()
            };
            // Another asked for since is what it shows.
            let going = start_card(&s, &codex_at(json!({ "step": "starting" })));
            assert_eq!(going.mark, Mark::Spinner);
            start_card(&s, &codex_at(failed_at(setting)))
        };
        // One that failed before this thread came isn't its trouble.
        let c = start_card(&s, &codex_at(failed_at(true)));
        assert_eq!((c.mark, c.buttons.len()), (Mark::Cloud, 2));
        let c = failed(true);
        assert_eq!((c.mark, c.text.as_str()), (Mark::Trouble, "Ran out."));
        assert_eq!(
            labels(&c),
            [
                "Get a new code",
                "ChatGPT security settings",
                "Run on this Mac"
            ]
        );
        assert_eq!(labels(&failed(false)), ["Try again", "Run on this Mac"]);
    }

    #[test]
    fn another_account_there_is_said_and_can_be_used() {
        let mut s = start("codex");
        s.login = Some("a@x.com".into());
        s.other = Some("b@x.com".into());
        // Signed in as the wrong one, it isn't said to be done.
        for a in [
            Answer::Asking,
            codex_at(json!({ "step": "signedIn", "email": "b@x.com" })),
        ] {
            let c = start_card(&s, &a);
            assert!(c.text.starts_with("Cloud's Codex is signed in as b@x.com."));
            assert_eq!(
                labels(&c),
                ["Sign in to Codex", "Use b@x.com", "Run on this Mac"]
            );
            assert_eq!(c.buttons[1].press, Press::UseOther("b@x.com".into()));
        }
        // With one under way, Cancel leads back to that.
        for a in [codex_at(json!({ "step": "starting" })), a_code()] {
            let c = start_card(&s, &a);
            assert!(labels(&c).ends_with(&["Cancel", "Run on this Mac"]));
            assert!(!labels(&c).contains(&"Use b@x.com"));
        }
        s.sign_in = Some(SignInFailed::default());
        let c = start_card(&s, &Answer::Asking);
        assert_eq!(labels(&c), ["Try again", "Use b@x.com", "Run on this Mac"]);
    }

    #[test]
    fn settings_say_which_codex_logins_cloud_has() {
        let of = |a: &Answer, logins: Option<&[String]>| {
            codex_settings(a.state().and_then(|s| s.codex.as_ref()), logins)
        };
        let c = of(&idle(), Some(&[]));
        assert!(c.text.starts_with("Not signed in."));
        assert_eq!(labels(&c), ["Sign in to Codex"]);
        // Not known isn't said to be none.
        assert!(!of(&idle(), None).text.contains("Not signed in"));
        let has = ["a@x.com".to_owned()];
        assert_eq!(of(&idle(), Some(&has)).text, "Signed in as a@x.com.");
        let c = of(
            &codex_at(json!({ "step": "signedIn", "email": "b@x.com" })),
            Some(&has),
        );
        assert_eq!(c.text, "Signed in as a@x.com and b@x.com.");
        assert_eq!(labels(&c), ["Add another login"]);
        let same = codex_at(json!({ "step": "signedIn", "email": "A@x.com" }));
        assert_eq!(of(&same, Some(&has)).text, "Signed in as a@x.com.");
        let c = of(&a_code(), Some(&has));
        assert_eq!(c.code.as_deref(), Some("WXYZ-12345"));
        assert_eq!(c.buttons.last().map(|b| &b.press), Some(&Press::StopCodex));
        let c = of(&codex_at(json!({ "step": "failed" })), None);
        assert_eq!(c.text, "It didn't say why.");
        assert_eq!(labels(&c), ["Try again", "Dismiss"]);
    }

    #[test]
    fn a_login_cloud_names_is_plain_letters() {
        assert!(plain_email("Me.too+x@example.com"));
        for odd in [
            "",
            "me",
            "@x.com",
            "me@",
            "a@b@c",
            "me @x.com",
            "m\u{435}@x.com",
            "me@x.com\u{202e}",
        ] {
            assert!(!plain_email(odd), "{odd:?}");
        }
    }

    #[test]
    fn odd_answers_are_read_leniently() {
        assert_eq!(CloudState::decode(&json!({})), None);
        let s = CloudState::decode(
            &json!({ "fly": { "step": "later" }, "runner": { "name": 4 }, "logins": [1, "a@x.com"] }),
        );
        let s = s.expect("a state");
        assert_eq!(
            (s.fly, s.runner, s.logins),
            (Fly::Idle, None, vec!["a@x.com".to_owned()])
        );
        let s = CloudState::decode(&json!({ "fly": {}, "github": "?" })).expect("a state");
        assert_eq!(s.github, None);
        for odd in [
            json!("?"),
            json!({ "step": "later" }),
            json!({ "step": "code", "code": 4 }),
            json!({ "step": "signedIn", "email": "m\u{435}@x.com" }),
        ] {
            assert_eq!(codex_at(odd).state().and_then(|s| s.codex.clone()), None);
        }
    }

    #[test]
    fn a_cloud_runner_is_known_by_its_id() {
        assert!(is_cloud_runner("cloud-0a1b2c3d"));
        assert!(!is_cloud_runner("cloud-mini") && !is_cloud_runner("0a1b2c3d"));
    }

    fn at() -> DateTime<chrono::Utc> {
        chrono::Utc
            .with_ymd_and_hms(2026, 12, 29, 12, 0, 0)
            .single()
            .expect("a time")
    }

    const DAY: i64 = 86_400_000;

    fn cloud(over: Value, allow: Value) -> CloudState {
        let ends = at().timestamp_millis() + 365 * DAY;
        let mut r = json!({ "runnerId": "cloud-0a1b2c3d", "org": "Personal", "region": "sin", "app": "threadbear-abc",
            "state": "ready", "keyExpiresAt": ends });
        for (k, v) in over.as_object().expect("an object") {
            r[k] = v.clone();
        }
        CloudState::decode(
            &json!({ "fly": { "step": "idle" }, "runner": r, "canAllow": true, "allow": allow }),
        )
        .expect("a state")
    }

    fn sprites(days: i64) -> Value {
        json!({ "prefix": "tb-0a1b2c3d-", "org": "sam-1", "expiresAt": at().timestamp_millis() + days * DAY })
    }

    fn says(state: &CloudState) -> Vec<String> {
        let runner = state.runner.as_ref().expect("one");
        lines(Some(state), runner, &at())
            .into_iter()
            .map(|l| {
                let buttons: Vec<_> = l.buttons.iter().map(|b| b.label.as_str()).collect();
                format!("{}: {} [{}]", l.label, l.value, buttons.join(", "))
            })
            .collect()
    }

    #[test]
    fn it_is_allowed_once_then_moved_and_can_go_back() {
        let s = cloud(json!({}), Value::Null);
        assert_eq!(
            says(&s),
            [
                "Paid for by: Personal on Fly []",
                "Region: Singapore (sin) []",
                "A machine for each thread: Not allowed yet [Allow…]",
            ]
        );
        let s = cloud(json!({ "sprites": sprites(365) }), Value::Null);
        assert_eq!(
            says(&s)[1..],
            [
                "Region: Singapore (sin) [Move to Virginia…]",
                "A machine for each thread: Allowed until 29 Dec 2027 [Renew…]",
            ]
        );
        let moving = |step: &str| {
            cloud(
                json!({ "sprites": sprites(365), "move": { "to": "iad", "step": step, "error": "No room." } }),
                Value::Null,
            )
        };
        assert_eq!(
            says(&moving("waiting"))[1],
            "Region: Singapore (sin) [Don't move]"
        );
        assert_eq!(says(&moving("moving"))[1], "Region: Singapore (sin) []");
        let stuck = json!({ "error": "Fly answered 422.", "move": { "to": "iad", "step": "moving", "again": true } });
        assert_eq!(
            says(&cloud(stuck, Value::Null))[1],
            "Region: Singapore (sin) [Move to Virginia…]"
        );
        assert_eq!(
            says(&moving("failed"))[1],
            "Region: Singapore (sin) [Not now, Try again…]"
        );
        let there = json!({ "region": "iad", "sprites": sprites(365), "kept": [{ "region": "sin", "until": at().timestamp_millis() + 14 * DAY }] });
        assert_eq!(
            says(&cloud(there, Value::Null))[1..3],
            [
                "Region: Virginia (iad) []",
                "Old disk: Singapore (sin), kept until 12 Jan 2027 [Move back…]",
            ]
        );
    }

    #[test]
    fn an_older_backend_or_one_not_ready_has_only_its_facts() {
        let mut s = cloud(json!({ "sprites": sprites(1) }), Value::Null);
        s.can_allow = false;
        assert_eq!(says(&s).len(), 2);
        assert_eq!(hint_link(Some(&s), &at()), None);
        assert_eq!(
            says(&cloud(json!({ "state": "removing" }), Value::Null)).len(),
            2
        );
    }

    #[test]
    fn an_approval_says_where_it_has_got_to() {
        let of = |allow: Value| {
            let s = cloud(json!({}), allow);
            let l = lines(Some(&s), s.runner.as_ref().expect("one"), &at());
            l.last().expect("a line").clone()
        };
        let l = of(json!({ "step": "signIn", "url": "https://fly.io/x" }));
        assert!(l.busy);
        assert_eq!(
            l.buttons[1].press,
            Press::OpenPage("https://fly.io/x".to_owned())
        );
        assert!(of(json!({ "step": "working" })).buttons.is_empty());
        let l = of(
            json!({ "step": "failed", "message": "Sprites isn't turned on for Personal on Fly." }),
        );
        assert!(
            l.trouble
                && l.note
                    .as_deref()
                    .is_some_and(|n| n.contains("isn't turned on"))
        );
        assert_eq!(l.buttons[0].press, Press::Allow);
    }

    #[test]
    fn keys_that_run_out_are_said_a_month_before_and_in_the_new_thread_box() {
        let link = |s: &CloudState| hint_link(Some(s), &at()).map(|b| b.label);
        let fine = cloud(json!({ "sprites": sprites(31) }), Value::Null);
        assert_eq!(
            (link(&fine), hint("misc", "claude", Some(&fine), &at())),
            (None, "Starts in misc on Cloud.".to_owned())
        );
        let soon = cloud(json!({ "sprites": sprites(29) }), Value::Null);
        assert_eq!(link(&soon).as_deref(), Some("Renew…"));
        assert_eq!(
            hint("misc", "claude", Some(&soon), &at()),
            "Starts in misc on Cloud. Its Fly keys run out on 27 Jan 2027."
        );
        assert!(says(&soon)[2].ends_with("[Renew…]"));
        let over = cloud(
            json!({ "keyExpiresAt": at().timestamp_millis() - DAY }),
            Value::Null,
        );
        assert!(hint("misc", "claude", Some(&over), &at()).contains("ran out on 28 Dec"));
        assert_eq!(
            link(&cloud(json!({}), Value::Null)).as_deref(),
            Some("Give each thread its own machine…")
        );
        // Said no to, or Fly can't: it isn't gone on about.
        assert_eq!(
            link(&cloud(
                json!({}),
                json!({ "step": "failed", "message": "No." })
            )),
            None
        );
    }

    #[test]
    fn deleting_it_says_what_else_goes_and_what_fly_keeps() {
        let s = cloud(json!({ "sprites": sprites(365) }), Value::Null);
        let words = |n| delete_question(s.runner.as_ref(), n).1;
        assert!(words(Some(3)).contains("the machines 3 of its threads have of their own"));
        assert!(words(Some(1)).contains("the machine one of its threads has"));
        assert!(words(None).contains("any machines its threads have"));
        assert!(!words(Some(0)).contains("of their own"));
        assert!(words(Some(0)).contains("“Threadbear Cloud tb-0a1b2c3d-”"));
        assert!(!delete_question(None, None).1.contains("tb-"));
        let left = cloud(
            json!({ "state": "removing", "refused": true, "spritesRefused": true, "sprites": sprites(365) }),
            Value::Null,
        );
        let runner = left.runner.as_ref().expect("one");
        assert!(state_words(runner).contains("Sprites starting tb-0a1b2c3d-"));
        assert_eq!(runner.app_url(), "https://fly.io/dashboard/sam-1/sprites");
        assert!(move_question(runner, "iad")
            .1
            .contains("goes back to Singapore"));
    }

    #[test]
    fn setting_it_up_says_what_its_threads_machines_cost_only_when_they_can_have_them() {
        let picks = Picks {
            page: Page::Connect,
            ..Picks::default()
        };
        let rows = |v: Value| window(&known(v), &picks).rows.len();
        assert_eq!(rows(json!({ "fly": { "step": "idle" } })), 3);
        assert_eq!(
            rows(json!({ "fly": { "step": "idle" }, "canAllow": true })),
            4
        );
    }
}
