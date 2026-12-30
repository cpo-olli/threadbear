//! The Plugins page (docs/protocol/plugins.md): what `plugins.list` says of
//! the plugins you've added and the ones your repos suggest, read
//! forgivingly, sorted into the page's groups and put into words. The views
//! are gpui/src/plugins_page.rs, which draws a `Detail` as it is, so what's
//! tested here is what's on screen.
//!
//! Every string a plugin or a repo wrote (its name, titles, commands, why
//! it's suggested) is untrusted. `line`, `exact` and `message` are the only
//! ways one gets into what's shown: they spell out characters that hide or
//! reorder text (`open_policy::visible`), and nothing here cuts one short,
//! as a cut command could hide its end. Paths, ids and digests are kept raw
//! too, to send back as they came.
use crate::agent_plugins::{PluginEntry, TrustState};
use crate::highlights::PanelItem;
use crate::inbox::{folder_name, ThreadSummary};
use crate::new_thread::abbreviate_home;
use crate::open_policy::visible;
use crate::plugin_sign_ins::{explained, SignIn};
use chrono::{DateTime, Datelike as _, TimeZone};
use serde_json::{json, Value};

/// The page's name: the left bar's button and the list's title.
pub const TITLE: &str = "Plugins";
/// The list with nothing on it.
pub const NONE_YET: &str = "No plugins yet. A repo in one of your projects, or that you have a thread in, can suggest its own, and they show up here. Or add a folder with a plugin in it. Nothing runs until you turn it on.";
/// Under the page's name while nothing is picked.
pub const ABOUT: &str = "Plugins add buttons and side panels to your threads, and sections to the list of them. Pick one on the left to see what it's for.";
/// The warning over a Full access plugin.
pub const FULL_ACCESS: &str = "Full access. It can do anything you can do on this computer.";
/// The patches of before plugins that are still in your folders: their
/// heading in the list, and the line under it.
pub const OLD_PATCHES: &str = "Old patches";
pub const OLD_PATCHES_LINE: &str =
    "Threadbear doesn't run these any more. Plugins do their job, except a worktree's setup or check: that goes in .threadbear/worktree.json.";

/// A plugin that doesn't say what it looks like.
const PLAIN_ICON: &str = "shippingbox";
const TURN_ON_TIP: &str = "See what it can do, then turn it on";
const UNREAD: &str = "Threadbear hasn't finished reading it. Try again in a moment";

// ------------------------------------------------- a plugin's own words

/// A name, title or sentence as one line: runs of spaces and line breaks are
/// one space, and characters that hide or reorder text are spelled out.
pub fn line(text: &str) -> String {
    // The emoji selector only picks a picture over a glyph: gone, not spelled.
    let kept: String = text.chars().filter(|c| *c != '\u{FE0F}').collect();
    visible(&kept.split_whitespace().collect::<Vec<_>>().join(" "))
}

/// A command, page or host exactly as written, spaces and all.
pub fn exact(text: &str) -> String {
    visible(text)
}

/// A message, which can have lines of its own: each kept, the rest as `exact`.
pub fn message(text: &str) -> String {
    text.replace("\r\n", "\n")
        .split('\n')
        .map(|l| {
            visible(
                &l.replace('\t', "    ")
                    .chars()
                    .filter(|c| *c != '\u{FE0F}')
                    .collect::<String>(),
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// A folder as shown, from the home folder down.
pub fn shown_path(path: &str, home: &str) -> String {
    exact(&abbreviate_home(path, home))
}

/// How a bit of a plugin's paragraph is drawn.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mark {
    Plain,
    Bold,
    Code,
}

/// A plugin's paragraph, by how each bit is drawn. `` `code` `` and `**bold**`
/// are all the markup there is, and a mark with no partner is a character
/// like any other, as are three in a row.
pub fn marked(text: &str) -> Vec<(Mark, &str)> {
    let mut bits = Vec::new();
    // Where the words not yet taken start, and where to look from.
    let (mut plain, mut at) = (0, 0);
    while let Some((start, inside)) = marks(text, at) {
        at = inside;
        let mark = match &text[start..inside] {
            "`" => Mark::Code,
            "**" => Mark::Bold,
            _ => continue,
        };
        let Some((end, after)) = partner(text, start, inside) else {
            continue;
        };
        let words = &text[inside..end];
        if words.trim() != words {
            continue;
        }
        if plain < start {
            bits.push((Mark::Plain, &text[plain..start]));
        }
        bits.push((mark, words));
        (plain, at) = (after, after);
    }
    if plain < text.len() {
        bits.push((Mark::Plain, &text[plain..]));
    }
    bits
}

/// The next run of one mark from `at`: where it starts and ends.
fn marks(text: &str, at: usize) -> Option<(usize, usize)> {
    let start = at + text[at..].find(['`', '*'])?;
    let of = text.as_bytes()[start];
    let len = text.as_bytes()[start..]
        .iter()
        .take_while(|b| **b == of)
        .count();
    Some((start, start + len))
}

/// The next run just like the one at `start`, which ends at `from`.
fn partner(text: &str, start: usize, from: usize) -> Option<(usize, usize)> {
    let mut at = from;
    while let Some((next, end)) = marks(text, at) {
        if text[next..end] == text[start..from] {
            return Some((next, end));
        }
        at = end;
    }
    None
}

// ---------------------------------------------------------- what it sends

pub(crate) fn string(v: &Value, key: &str) -> Option<String> {
    v[key].as_str().filter(|s| !s.is_empty()).map(str::to_owned)
}

pub(crate) fn words(v: &Value, key: &str) -> Option<String> {
    string(v, key).map(|s| line(&s)).filter(|s| !s.is_empty())
}

fn list<'a>(v: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    v[key].as_array().into_iter().flatten()
}

fn strings(v: &Value, key: &str) -> Vec<String> {
    list(v, key)
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}

fn millis(v: &Value) -> i64 {
    v.as_i64()
        .or_else(|| v.as_f64().map(|f| f as i64))
        .unwrap_or_default()
}

/// Whether Threadbear holds it to a list, or it runs as you.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Access {
    Limited,
    Full,
}

impl Access {
    /// Anything but `limited` is Full: a word this build doesn't know could
    /// mean more, never less.
    fn decode(v: &Value) -> Option<Self> {
        match v.as_str()? {
            "limited" => Some(Self::Limited),
            _ => Some(Self::Full),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReachKind {
    /// A command for a section in the thread list: by itself, in no project.
    SectionRun,
    /// One for a panel that's in no thread and no project.
    AppRun,
    Run,
    /// A command after a turn.
    Turn,
    Git,
    Thread,
    Links,
    /// A site a section asks by itself, how often, and what it's sent.
    SectionFetch,
    /// One a panel in no thread and no project asks.
    AppFetch,
    /// A site it asks by itself, and sends what it's read.
    Fetch,
    /// An account of yours it uses.
    SignIn,
    Prompt,
    Open,
    Page,
    Press,
    Section,
    /// A panel whichever thread is open (app_panels.rs).
    AppPanel,
    /// One a newer runner knows: its words are shown, and nothing is
    /// promised about what it leaves out.
    Other,
}

/// One thing a plugin can reach: `text`, then `code` whole.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reach {
    pub key: String,
    pub kind: ReachKind,
    pub text: String,
    pub code: Option<String>,
}

impl Reach {
    fn decode(v: &Value) -> Option<Self> {
        let kind = match v["kind"].as_str().unwrap_or_default() {
            "run" => ReachKind::Run,
            "turn" => ReachKind::Turn,
            "git" => ReachKind::Git,
            "thread" => ReachKind::Thread,
            "links" => ReachKind::Links,
            "fetch" => ReachKind::Fetch,
            "sectionFetch" => ReachKind::SectionFetch,
            "appFetch" => ReachKind::AppFetch,
            "signIn" => ReachKind::SignIn,
            "prompt" => ReachKind::Prompt,
            "open" => ReachKind::Open,
            "page" => ReachKind::Page,
            "press" => ReachKind::Press,
            "section" => ReachKind::Section,
            "sectionRun" => ReachKind::SectionRun,
            "appPanel" => ReachKind::AppPanel,
            "appRun" => ReachKind::AppRun,
            _ => ReachKind::Other,
        };
        let code = string(v, "code").map(|c| match kind {
            ReachKind::Prompt => message(&c),
            _ => exact(&c),
        });
        let text = words(v, "text").unwrap_or_default();
        // Nothing to show is still something it can reach: say so, from its
        // key, rather than leave it off the list you approve.
        let key = string(v, "key").unwrap_or_default();
        let text = match (&code, text.is_empty(), key.is_empty()) {
            (_, false, _) => text,
            (Some(_), true, _) => "Use".to_owned(),
            (None, true, false) => exact(&key),
            (None, true, true) => return None,
        };
        Some(Self {
            key,
            kind,
            text,
            code,
        })
    }

    fn decode_list(v: &Value, key: &str) -> Vec<Self> {
        list(v, key).filter_map(Self::decode).collect()
    }

    fn shown(&self, new: bool) -> Line {
        // The code goes on a line of its own, so the comma before it goes.
        let text = self.text.trim_end_matches([',', ':']).to_owned();
        Line {
            new,
            icon: Some(match self.kind {
                ReachKind::SectionRun
                | ReachKind::AppRun
                | ReachKind::Run
                | ReachKind::Turn
                | ReachKind::Press => "terminal",
                ReachKind::Section => "list.bullet",
                ReachKind::AppPanel => "sidebar.right",
                ReachKind::Git => "arrow.triangle.branch",
                ReachKind::Thread => "bubble.left",
                ReachKind::Links => "link",
                ReachKind::Prompt => "paperplane",
                ReachKind::SignIn => "person.crop.circle",
                ReachKind::SectionFetch
                | ReachKind::AppFetch
                | ReachKind::Fetch
                | ReachKind::Open
                | ReachKind::Page => "globe",
                ReachKind::Other => "exclamationmark.triangle",
            }),
            text: if text.is_empty() {
                self.text.clone()
            } else {
                text
            },
            code: self.code.clone(),
            block: self.kind == ReachKind::Prompt,
            ..Line::default()
        }
    }
}

/// A button, a panel or a command after a turn that it adds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Adds {
    pub id: String,
    pub kind: AddsKind,
    pub title: String,
    pub detail: String,
    /// Why this one does nothing here.
    pub off: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AddsKind {
    Button,
    Panel,
    AfterTurn,
    /// In the thread list, and no thread or project's (plugin_sections.rs).
    Section,
    Other,
}

impl Adds {
    fn decode(v: &Value) -> Option<Self> {
        let kind = match v["kind"].as_str() {
            Some("button") => AddsKind::Button,
            Some("panel") => AddsKind::Panel,
            Some("afterTurn") => AddsKind::AfterTurn,
            Some("section") => AddsKind::Section,
            _ => AddsKind::Other,
        };
        Some(Self {
            id: string(v, "id").unwrap_or_default(),
            kind,
            title: words(v, "title").or_else(|| words(v, "id"))?,
            detail: string(v, "detail")
                .map(|d| exact(d.trim()))
                .unwrap_or_default(),
            off: words(v, "off"),
        })
    }

    fn decode_list(v: &Value) -> Vec<Self> {
        list(v, "adds").filter_map(Self::decode).collect()
    }

    fn shown(&self) -> Line {
        let (text, icon) = match self.kind {
            AddsKind::Button => ("A button,", "cursorarrow.click"),
            AddsKind::Panel => ("A side panel,", "sidebar.right"),
            AddsKind::AfterTurn => ("A command,", "terminal"),
            AddsKind::Section => ("A section in your thread list,", "list.bullet"),
            AddsKind::Other => (
                "Something this Threadbear doesn't know,",
                "questionmark.circle",
            ),
        };
        let off = self.off.as_ref().map(|why| format!("Off. {why}"));
        Line {
            icon: Some(icon),
            text: text.to_owned(),
            strong: Some(self.title.clone()),
            note: off.or_else(|| (!self.detail.is_empty()).then(|| self.detail.clone())),
            ..Line::default()
        }
    }
}

/// A version of a plugin's folder, by its digest.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VersionRef {
    pub digest: String,
    pub version: Option<String>,
}

impl VersionRef {
    fn decode(v: &Value) -> Option<Self> {
        Some(Self {
            digest: string(v, "digest")?,
            version: words(v, "version"),
        })
    }
}

/// How a version came to run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum How {
    You,
    Itself,
    Back,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Version {
    pub digest: String,
    pub version: Option<String>,
    pub at: i64,
    pub how: How,
    pub running: bool,
    /// It can't be gone back to.
    pub gone: bool,
}

impl Version {
    fn decode(v: &Value) -> Option<Self> {
        let named = VersionRef::decode(v)?;
        Some(Self {
            digest: named.digest,
            version: named.version,
            at: millis(&v["at"]),
            how: match v["how"].as_str() {
                Some("you") => How::You,
                Some("itself") => How::Itself,
                Some("back") => How::Back,
                _ => How::Unknown,
            },
            running: v["running"] == true,
            gone: v["gone"] == true,
        })
    }
}

/// Whose repo a page on GitHub is in, and its name. Nothing for anywhere
/// else, nor for one that steps back up out of the repo it starts with, so a
/// link to it goes where its name says.
fn github_repo(url: &str) -> Option<(&str, &str)> {
    let path = url.strip_prefix("https://github.com/")?;
    // As a browser reads them: "%2e" is a dot, and "\\" a slash.
    let read = path.to_ascii_lowercase().replace("%2e", ".");
    if (read.split(['/', '\\', '?', '#'])).any(|part| part == "." || part == "..") {
        return None;
    }
    let mut parts = path.split('/');
    let plain = |s: &&str| {
        !s.trim_matches('.').is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
    };
    Some((parts.next().filter(plain)?, parts.next().filter(plain)?))
}

/// The GitHub repo a plugin's folder was cloned from, as its checkout says:
/// a place to look, never who made it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RepoAt {
    /// "northwind-labs/page-weight", read from the link itself.
    pub name: String,
    /// The plugin's own folder there.
    pub url: String,
    /// Where you'd ask for something to change.
    pub ask: String,
}

impl RepoAt {
    fn decode(v: &Value) -> Option<Self> {
        let url = string(&v["repoAt"], "url")?;
        let (owner, repo) = github_repo(&url)?;
        // Its files, never a bare "login/device", which is a page of GitHub's own.
        if !url.contains(&format!("/{owner}/{repo}/tree/")) {
            return None;
        }
        Some(Self {
            name: format!("{owner}/{repo}"),
            ask: format!("https://github.com/{owner}/{repo}/issues/new"),
            url: url.clone(),
        })
    }
}

/// Who shares a plugin that's from other people, and where its files are.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Shared {
    /// Raw, its id on the list.
    pub listing: String,
    pub by: String,
    pub owner_url: String,
    /// Its folder on GitHub, at the version you'd have.
    pub url: String,
    /// The repo, as read: "github.com/northwind-labs/page-weight".
    pub at: String,
    /// Why the version you have is blocked, which stops it.
    pub blocked: Option<String>,
    /// Why it's off the list.
    pub withdrawn: Option<String>,
    /// Its repo is another's now.
    pub moved: bool,
}

impl Shared {
    /// Nothing for one that isn't on GitHub: a link here goes nowhere else.
    pub(crate) fn decode(v: &Value, listing: &str) -> Option<Self> {
        let url = string(v, "url")?;
        let (owner, repo) = github_repo(&url)?;
        Some(Self {
            listing: listing.to_owned(),
            by: words(v, "by").unwrap_or_else(|| owner.to_owned()),
            owner_url: format!("https://github.com/{owner}"),
            at: format!("github.com/{owner}/{repo}"),
            blocked: words(v, "blocked"),
            withdrawn: words(v, "withdrawn"),
            moved: v["moved"] == true,
            url: url.clone(),
        })
    }

    pub(crate) fn from(&self) -> String {
        format!("From {}", self.at)
    }

    /// On the sheet that asks.
    pub(crate) fn said(&self) -> String {
        format!("Shared by {}. Nobody has checked it.", self.by)
    }
}

/// A plugin you've added.
#[derive(Clone, Debug, PartialEq)]
pub struct Installed {
    pub id: String,
    /// Raw, to open.
    pub dir: String,
    /// Its title, or its name (an id) without one.
    pub name: String,
    pub version: Option<String>,
    pub description: Option<String>,
    pub enabled: bool,
    pub valid: bool,
    pub trust: TrustState,
    pub digest: Option<String>,
    pub access: Access,
    pub full_why: Vec<String>,
    pub commands: Vec<String>,
    pub skills: Vec<(String, String)>,
    pub errors: Vec<String>,
    /// It has our section: it adds things you see, wherever they work.
    pub has_ui: bool,
    pub adds: Vec<Adds>,
    pub ui_problem: Option<String>,
    pub reach: Vec<Reach>,
    pub page: Page,
    pub more: Vec<Reach>,
    /// The repo it's in, raw, for one that's the repo's own and works only there.
    pub only: Option<String>,
    pub running: Option<VersionRef>,
    pub waiting: Option<VersionRef>,
    /// You've said not now to the one waiting.
    pub later: bool,
    pub held: Option<VersionRef>,
    pub versions: Vec<Version>,
    pub read_problem: Option<String>,
    /// The accounts of yours it uses, for one that's on.
    pub sign_ins: Vec<SignIn>,
    /// It's somebody else's, from the directory.
    pub shared: Option<Shared>,
    pub repo_at: Option<RepoAt>,
}

impl Installed {
    pub fn decode(v: &Value) -> Option<Self> {
        let base = PluginEntry::decode(v)?;
        // Without our section there's no `access`: a skill or a server is
        // Full access all the same.
        let access = Access::decode(&v["access"]).unwrap_or(
            if base.skills.is_empty() && base.mcp_servers.is_empty() && base.mcp_commands.is_empty()
            {
                Access::Limited
            } else {
                Access::Full
            },
        );
        let adds = Adds::decode_list(v);
        let reach = Reach::decode_list(v, "reach");
        let (waiting, held) = (
            VersionRef::decode(&v["waiting"]),
            VersionRef::decode(&v["held"]),
        );
        // Going back while a version waited holds that one too. It still wants
        // more than you've allowed, and what you went back to runs.
        let back = waiting.is_none()
            && held.is_some()
            && access == Access::Limited
            && base.trust_state == TrustState::Changed;
        let ui_problem = words(v, "uiProblem");
        let sign_ins = SignIn::decode_list(v, "signIns");
        let shown = |s: &Vec<String>| s.iter().map(|s| line(s)).collect();
        Some(Self {
            name: words(v, "title").unwrap_or_else(|| line(&base.name)),
            version: base.version.as_deref().map(line),
            description: base.description.as_deref().map(line),
            enabled: base.enabled,
            valid: base.valid,
            trust: base.trust_state,
            digest: base.digest,
            access,
            full_why: strings(v, "fullWhy").iter().map(|s| line(s)).collect(),
            commands: base.mcp_commands.iter().map(|c| exact(c)).collect(),
            skills: base
                .skills
                .iter()
                .map(|s| (line(&s.name), line(&s.description)))
                .collect(),
            errors: shown(&base.errors),
            has_ui: v["access"].is_string()
                || !adds.is_empty()
                || !reach.is_empty()
                || ui_problem.is_some(),
            adds,
            ui_problem,
            reach,
            page: Page::decode(v),
            more: Reach::decode_list(v, "more"),
            only: string(v, "only"),
            running: VersionRef::decode(&v["running"]),
            waiting: waiting.or_else(|| held.clone().filter(|_| back)),
            later: back || v["waiting"]["later"] == true,
            held,
            versions: list(v, "versions").filter_map(Version::decode).collect(),
            read_problem: words(v, "readProblem"),
            sign_ins,
            shared: string(&v["from"], "listing").and_then(|id| Shared::decode(&v["from"], &id)),
            repo_at: RepoAt::decode(v),
            id: base.id,
            dir: base.dir,
        })
    }

    pub fn full(&self) -> bool {
        self.access == Access::Full
    }

    fn from(&self, home: &str) -> String {
        let from = format!("From {}", shown_path(&self.dir, home));
        match self.only {
            Some(_) => format!("{from}, and works only in that repo"),
            None => from,
        }
    }

    /// Added, but never allowed: turning it on is the first time you've seen
    /// what it can reach.
    pub fn first_time(&self) -> bool {
        self.running.is_none()
            && self.versions.is_empty()
            && (self.trust == TrustState::Untrusted
                || (self.trust == TrustState::NotNeeded && self.waiting.is_some()))
    }

    /// It wants to reach more than you allowed, and waits for your OK.
    pub fn wants_more(&self) -> bool {
        self.waiting.is_some() && !self.first_time()
    }

    /// The same, till you've said not now to that version or turned the plugin
    /// off: the only thing that lights the left bar's dot.
    pub fn needs_you(&self) -> bool {
        self.wants_more() && !self.later && self.enabled && self.blocked().is_none()
    }

    /// The version you allowed is still what's in your threads, whatever has
    /// become of its folder since.
    fn kept(&self) -> bool {
        self.enabled && self.running.is_some() && self.blocked().is_none()
    }

    /// Why the version you have is blocked: none of it runs then, and it can't
    /// be turned on.
    fn blocked(&self) -> Option<&str> {
        self.shared.as_ref()?.blocked.as_deref()
    }

    /// `ui_problem` is only a newer version's: the one you allowed still works.
    fn newer_broken(&self) -> bool {
        let ran = self.running.as_ref().map(|r| r.digest.as_str());
        self.ui_problem.is_some() && ran.is_some() && ran != self.digest.as_deref()
    }

    /// Something in it waits for your click before it runs.
    fn asks(&self) -> bool {
        self.first_time() || self.wants_more() || self.trust.needs_trust()
    }

    /// Nothing of it runs till you say so, or none of its skills and servers.
    /// A Limited one, and one whose skills alone you've trusted, has what you
    /// allowed before.
    fn stopped(&self) -> bool {
        let has = self.wants_more() || self.running.is_some();
        self.first_time()
            || self.blocked().is_some()
            || (self.trust.needs_trust() && (self.full() || !has))
    }

    /// Why its last read failed, unless that's a sign-in's to say.
    fn read_failed(&self) -> Option<&str> {
        let why = self.read_problem.as_deref()?;
        (!explained(&self.sign_ins, why)).then_some(why)
    }

    /// Its last read had to do without an account you're not signed in to.
    fn wants_sign_in(&self) -> bool {
        self.read_problem.is_some()
            && self.read_failed().is_none()
            && self.sign_ins.iter().any(|s| !s.is_in())
    }

    pub fn group(&self) -> Group {
        if self.needs_you() {
            Group::NeedsYou
        } else if self.kept() || (self.enabled && self.valid && !self.stopped()) {
            Group::On
        } else {
            Group::Off
        }
    }

    /// The digest its Turn on, Trust or Allow and update would allow: the one
    /// whose words are on screen.
    fn offered(&self) -> Option<&str> {
        self.waiting
            .as_ref()
            .map(|w| w.digest.as_str())
            .or(self.digest.as_deref())
    }

    /// It wants your OK, with nothing it adds on yet: trusted for its skills
    /// before Threadbear knew what else was in it.
    fn unseen(&self) -> bool {
        self.wants_more() && self.running.is_none()
    }

    /// What it adds is in the thread list, and none of it in a thread.
    fn only_sections(&self) -> bool {
        let mut works = self.adds.iter().filter(|a| a.off.is_none()).peekable();
        works.peek().is_some() && works.all(|a| a.kind == AddsKind::Section)
    }

    /// Where what it adds is, for a sentence.
    fn adds_to(&self) -> &'static str {
        if self.only_sections() {
            "your thread list"
        } else {
            "your threads"
        }
    }

    /// The version it's on, as the row and the page say it.
    fn version_now(&self) -> Option<&str> {
        self.running
            .as_ref()
            .map_or(self.version.as_deref(), |r| r.version.as_deref())
    }

    fn running_digest(&self) -> Option<&str> {
        self.versions
            .iter()
            .find(|v| v.running)
            .map(|v| v.digest.as_str())
            .or(self.running.as_ref().map(|r| r.digest.as_str()))
    }

    /// What it can reach now: what you've allowed, without what's waiting.
    fn has(&self) -> impl Iterator<Item = &Reach> {
        self.reach
            .iter()
            .filter(|r| !self.more.iter().any(|m| m.key == r.key))
    }

    /// The panel of its own to show in a thread, by the id the thread has it as.
    pub fn panel_id(&self) -> Option<String> {
        self.adds
            .iter()
            .find(|a| a.kind == AddsKind::Panel && a.off.is_none())
            .map(|a| format!("plugin.{}.{}", self.id, a.id))
    }

    /// Whether a thread has a panel or button of its own.
    pub fn in_thread(&self, t: &ThreadSummary) -> bool {
        let of = format!("plugin:{}", self.id);
        [&t.panels, &t.actions]
            .into_iter()
            .flatten()
            .flatten()
            .any(|x| x["patch"].as_str() == Some(of.as_str()))
    }

    /// The row's second line: what's worth knowing, else what it's for.
    pub fn row_line(&self) -> String {
        let said = if self.needs_you() {
            Some(if self.unseen() && self.only_sections() {
                "Wants to add to your thread list"
            } else if self.unseen() {
                "Wants to add to your threads"
            } else if self.full() {
                "Changed, and waits for your OK"
            } else {
                "Wants to do more"
            })
        } else if self.blocked().is_some() {
            Some("Blocked, so it's stopped")
        } else if !self.valid {
            Some(if self.kept() {
                "Its folder can't be read"
            } else {
                "Threadbear can't read it"
            })
        } else if self.stopped() && self.trust == TrustState::Changed {
            Some(if self.kept() {
                "Its skills and servers are stopped"
            } else {
                "Changed since you trusted it, so it's stopped"
            })
        } else if self.stopped() || !self.enabled {
            None
        } else if self.wants_more() {
            Some(if self.unseen() {
                "What it adds isn't on"
            } else {
                "You put off an update"
            })
        } else if self.ui_problem.is_some() {
            Some(if self.newer_broken() {
                "Its newer version can't be used"
            } else {
                "What it adds isn't working"
            })
        } else if self.wants_sign_in() {
            Some("Needs you to sign in")
        } else if self.read_failed().is_some() {
            Some("Its last read didn't work")
        } else {
            None
        };
        match (said, &self.description) {
            (Some(words), _) => words.to_owned(),
            (None, Some(words)) => words.clone(),
            (None, None) if self.first_time() => "Not turned on yet".to_owned(),
            (None, None) if !self.enabled => "Turned off".to_owned(),
            (None, None) => "On".to_owned(),
        }
    }
}

/// A plugin one of your repos suggests, or one of your own.
#[derive(Clone, Debug, PartialEq)]
pub struct Suggested {
    /// Raw, to send back.
    pub repo: String,
    /// From your home folder's list.
    pub own: bool,
    /// The repo it's in, raw, for one that's the repo's own and works only there.
    pub only: Option<String>,
    pub repo_name: String,
    pub path: String,
    /// Raw, to send back.
    pub dir: String,
    pub why: Option<String>,
    /// Its title, or its name (an id) without one.
    pub name: String,
    pub version: Option<String>,
    pub description: Option<String>,
    pub access: Access,
    pub full_why: Vec<String>,
    pub commands: Vec<String>,
    pub skills: Vec<(String, String)>,
    pub adds: Vec<Adds>,
    pub reach: Vec<Reach>,
    pub page: Page,
    pub digest: Option<String>,
    pub problem: Option<String>,
    pub repo_at: Option<RepoAt>,
}

impl Suggested {
    pub fn decode(v: &Value) -> Option<Self> {
        let (repo, dir) = (string(v, "repo")?, string(v, "dir")?);
        Some(Self {
            repo_name: words(v, "repoName").unwrap_or_else(|| line(&folder_name(&repo))),
            path: string(v, "path")
                .map(|p| exact(p.trim_start_matches("./")))
                .unwrap_or_default(),
            why: words(v, "why"),
            name: words(v, "title")
                .or_else(|| words(v, "name"))
                .unwrap_or_else(|| line(&folder_name(&dir))),
            version: words(v, "version"),
            description: words(v, "description"),
            // Unsaid is the most it could be, never the least.
            access: Access::decode(&v["access"]).unwrap_or(Access::Full),
            full_why: strings(v, "fullWhy").iter().map(|s| line(s)).collect(),
            commands: strings(v, "mcpCommands").iter().map(|c| exact(c)).collect(),
            skills: list(v, "skills")
                .filter_map(|s| {
                    let about = words(s, "description").unwrap_or_default();
                    Some((words(s, "name")?, about))
                })
                .collect(),
            adds: Adds::decode_list(v),
            reach: Reach::decode_list(v, "reach"),
            page: Page::decode(v),
            digest: string(v, "digest"),
            problem: words(v, "problem"),
            repo_at: RepoAt::decode(v),
            own: v["own"] == true,
            only: string(v, "only"),
            repo,
            dir,
        })
    }

    fn from(&self) -> String {
        match (self.own, &self.only) {
            (true, None) => "Your own".to_owned(),
            (true, Some(repo)) => {
                format!("Your own, and works only in {}", exact(&folder_name(repo)))
            }
            (false, None) => format!("From the {} repo", self.repo_name),
            (false, Some(_)) => format!("From the {} repo, and works only there", self.repo_name),
        }
    }

    /// Two could swap repos and read the same.
    fn whose(&self) -> Vec<String> {
        let of = [Some(&self.dir), Some(&self.repo), self.only.as_ref()];
        of.into_iter().flatten().cloned().collect()
    }

    /// `plugins.addSuggested`, for what was on the screen.
    pub fn yes(&self) -> Value {
        json!({ "dir": self.dir, "digest": self.digest, "repo": self.repo, "reach": reach_keys(&self.reach), "everywhere": true })
    }

    pub fn row_line(&self) -> String {
        match (&self.problem, &self.description, &self.why) {
            (Some(_), ..) => "It can't be added".to_owned(),
            (None, Some(words), _) | (None, None, Some(words)) => words.clone(),
            (None, None, None) => self.from(),
        }
    }
}

/// A folder with patches in it, from before plugins. Threadbear only looks at
/// their names.
#[derive(Clone, Debug, PartialEq)]
pub struct OldPatches {
    /// Raw, as it's sent back.
    pub repo: String,
    pub name: String,
    pub files: Vec<String>,
}

impl OldPatches {
    fn decode(v: &Value) -> Option<Self> {
        let repo = string(v, "repo").filter(|s| !s.is_empty())?;
        let files: Vec<String> = strings(v, "files").iter().map(|f| line(f)).collect();
        if files.is_empty() {
            return None;
        }
        let name = if v["home"] == true {
            "~/.threadbear".to_owned()
        } else {
            words(v, "repoName").unwrap_or_else(|| line(&crate::inbox::folder_name(&repo)))
        };
        Some(Self { repo, name, files })
    }

    /// The files' own names: the folder they're in is always the same one.
    pub fn file_names(&self) -> String {
        let name = |f: &String| f.rsplit(['/', '\\']).next().unwrap_or(f).to_owned();
        self.files.iter().map(name).collect::<Vec<_>>().join(", ")
    }

    pub fn make_tip(&self) -> String {
        format!(
            "Start a thread that makes plugins of the ones in {}",
            self.name
        )
    }

    pub fn hide_tip(&self) -> String {
        format!(
            "Take {} off this list. Its files stay where they are",
            self.name
        )
    }
}

/// `plugins.list`, whole.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Snapshot {
    /// The page exists. False from an older runner.
    pub ui: bool,
    /// It can look for a plugin by what you'd like (plugins_find.rs).
    pub find: bool,
    pub installed: Vec<Installed>,
    pub suggested: Vec<Suggested>,
    pub old_patches: Vec<OldPatches>,
}

impl Snapshot {
    pub fn decode(v: &Value) -> Self {
        Self {
            ui: v["ui"] == true,
            find: v["find"] == true,
            installed: list(v, "plugins").filter_map(Installed::decode).collect(),
            suggested: list(v, "suggested").filter_map(Suggested::decode).collect(),
            old_patches: list(v, "oldPatches")
                .filter_map(OldPatches::decode)
                .collect(),
        }
    }

    /// How many want your OK to reach more: the left bar's dot.
    pub fn needs_you(&self) -> usize {
        self.installed.iter().filter(|p| p.needs_you()).count()
    }

    /// Every plugin's accounts of yours.
    pub fn sign_ins(&self) -> Vec<SignIn> {
        let of = self.installed.iter().flat_map(|p| &p.sign_ins);
        of.cloned().collect()
    }

    pub fn plugin(&self, id: &str) -> Option<&Installed> {
        self.installed.iter().find(|p| p.id == id)
    }

    /// The one you've added from other people, by its id on their list.
    pub fn shared(&self, listing: &str) -> Option<&Installed> {
        let is = |p: &&Installed| p.shared.as_ref().is_some_and(|s| s.listing == listing);
        self.installed.iter().find(is)
    }

    pub fn suggestion(&self, dir: &str) -> Option<&Suggested> {
        self.suggested.iter().find(|s| s.dir == dir)
    }

    /// The ones you've added, in the groups that have any.
    pub fn groups(&self) -> Vec<(Group, Vec<&Installed>)> {
        [Group::NeedsYou, Group::On, Group::Off]
            .into_iter()
            .map(|g| {
                let of = self.installed.iter().filter(|p| p.group() == g).collect();
                (g, of)
            })
            .filter(|(_, of): &(_, Vec<_>)| !of.is_empty())
            .collect()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Group {
    NeedsYou,
    On,
    Off,
}

impl Group {
    pub const fn label(self) -> &'static str {
        match self {
            Self::NeedsYou => "Needs you",
            Self::On => "On",
            Self::Off => "Off",
        }
    }
}

/// A row picked: a suggestion by its folder, an added one by its id, somebody
/// else's by its id on the list.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Pick {
    Suggested(String),
    Installed(String),
    Listed(String),
}

// ------------------------------------------------------- saying yes

fn trimmed(folder: &str) -> &str {
    let cut = folder.trim_end_matches('/');
    if cut.is_empty() {
        folder
    } else {
        cut
    }
}

/// `plugins.trust` for what's on screen, or why it can't be sent yet. It
/// names the digest shown, so a folder changed since is refused, and leaves a
/// plugin you'd turned off as it was. A runner from before 29 Dec 2026 asks
/// which projects, so `everywhere` tells it all of them.
pub fn trust_request(p: &Installed) -> Result<Value, &'static str> {
    let digest = p.offered().ok_or(UNREAD)?;
    Ok(json!({
        "id": p.id,
        "digest": digest,
        "enable": p.enabled || !p.wants_more(),
        "reach": reach_keys(&p.reach),
        "everywhere": true,
    }))
}

/// What was on the screen for it to do, for the runner to hold a yes to.
pub fn reach_keys(reach: &[Reach]) -> Vec<&str> {
    reach.iter().map(|r| r.key.as_str()).collect()
}

/// The projects to offer as who a new one is for: `folders` in order, once
/// each, without the home folder itself.
pub fn offered_projects(
    folders: impl IntoIterator<Item = String>,
    home: &str,
    most: usize,
) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for folder in folders {
        let folder = trimmed(&folder);
        if folder.is_empty()
            || folder == "/"
            || folder == trimmed(home)
            || out.iter().any(|o| o == folder)
        {
            continue;
        }
        out.push(folder.to_owned());
        if out.len() == most {
            break;
        }
    }
    out
}

// ---------------------------------------------------- what its author says

/// The colours a plugin's tile can be.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Tint {
    Blue,
    Green,
    Orange,
    Pink,
    Purple,
    Red,
    Teal,
    #[default]
    Grey,
}

impl Tint {
    fn decode(v: &Value) -> Self {
        match v.as_str().unwrap_or_default() {
            "blue" => Self::Blue,
            "green" => Self::Green,
            "orange" => Self::Orange,
            "pink" => Self::Pink,
            "purple" => Self::Purple,
            "red" => Self::Red,
            "teal" => Self::Teal,
            _ => Self::Grey,
        }
    }
}

/// A plugin's icon on its colour.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Tile {
    pub icon: String,
    pub tint: Tint,
}

/// A symbol's name, which the views draw or fall back from.
fn symbol_name(v: &Value, key: &str) -> Option<String> {
    string(v, key).filter(|s| {
        s.len() <= 80
            && s.chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.')
    })
}

/// A screenshot of it, which the runner has looked at.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Picture {
    /// Raw, to open.
    pub path: String,
    pub width: u32,
    pub height: u32,
    /// What it shows, under it.
    pub text: String,
}

impl Picture {
    fn decode(v: &Value) -> Option<Self> {
        let side = |key: &str| {
            v[key]
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .filter(|n| *n > 0)
        };
        Some(Self {
            path: string(v, "path")?,
            width: side("width")?,
            height: side("height")?,
            text: words(v, "text")?,
        })
    }

    fn ratio(&self) -> f32 {
        self.width as f32 / self.height as f32
    }
}

/// How wide the box they're shown in is for its height: the tallest one's
/// shape, so it stays put as you go from one to the next. Not so tall that
/// the rest of the page is pushed off, nor a sliver.
pub fn pictures_ratio(of: &[Picture]) -> f32 {
    of.iter()
        .map(Picture::ratio)
        .fold(f32::INFINITY, f32::min)
        .clamp(1.6, 3.)
}

/// Made-up rows for one of its panels.
#[derive(Clone, Debug, PartialEq)]
struct Sample {
    panel: String,
    summary: Option<String>,
    items: Vec<PanelItem>,
}

/// The page file, as the runner cleaned it (docs/protocol/plugins.md, "The
/// page"). None of it is Threadbear's word, and none of it is on the sheet
/// you approve but the tile.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Page {
    icon: Option<String>,
    tint: Tint,
    about: Option<String>,
    pictures: Vec<Picture>,
    uses: Vec<String>,
    how: Vec<String>,
    samples: Vec<Sample>,
}

impl Page {
    fn decode(v: &Value) -> Self {
        let v = &v["page"];
        Self {
            icon: symbol_name(v, "icon"),
            tint: Tint::decode(&v["color"]),
            about: words(v, "about"),
            pictures: list(v, "pictures")
                .filter_map(Picture::decode)
                .take(4)
                .collect(),
            uses: list(v, "use")
                .filter_map(|u| words(u, "text"))
                .take(3)
                .collect(),
            how: strings(v, "how")
                .iter()
                .map(|s| line(s))
                .filter(|s| !s.is_empty())
                .take(3)
                .collect(),
            samples: list(v, "sample")
                .filter_map(|s| {
                    Some(Sample {
                        panel: string(s, "panel")?,
                        summary: string(s, "summary").map(|t| message(&t)),
                        items: list(s, "items").filter_map(sample_row).take(8).collect(),
                    })
                })
                .collect(),
        }
    }

    pub fn tile(&self) -> Tile {
        Tile {
            icon: self.icon.clone().unwrap_or_else(|| PLAIN_ICON.to_owned()),
            tint: self.tint,
        }
    }
}

/// A made-up row has no link, file or switch, whatever the runner says.
fn sample_row(v: &Value) -> Option<PanelItem> {
    Some(PanelItem {
        title: words(v, "title")?,
        detail: words(v, "detail"),
        icon: symbol_name(v, "icon"),
        tone: string(v, "tone"),
        trailing: words(v, "trailing"),
        section: words(v, "section"),
        ..PanelItem::default()
    })
}

/// The picture of it in a thread: its buttons over the message box, and its
/// first panel with something to show.
#[derive(Clone, Debug, PartialEq)]
pub struct Sketch {
    pub buttons: Vec<String>,
    /// What runs after the turn, under what the agent said.
    pub checks: Vec<String>,
    pub panel: Option<SketchPanel>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SketchPanel {
    pub title: String,
    pub summary: Option<String>,
    pub items: Vec<PanelItem>,
    /// What it shows, for one with no made-up rows: "shows localhost:6006".
    pub shows: Option<String>,
    /// It's a section in the thread list, so left of the thread.
    pub in_list: bool,
}

pub(crate) fn sketch(adds: &[Adds], page: &Page) -> Option<Sketch> {
    let there = || adds.iter().filter(|a| a.off.is_none());
    let named = |kind: AddsKind, most: usize| -> Vec<String> {
        there()
            .filter(|a| a.kind == kind)
            .map(|a| a.title.clone())
            .take(most)
            .collect()
    };
    let buttons = named(AddsKind::Button, 3);
    let checks = named(AddsKind::AfterTurn, 3);
    // A section only where there's no panel: one picture has room for one.
    let panels = || {
        let of = |kind| there().filter(move |a| a.kind == kind);
        of(AddsKind::Panel).chain(of(AddsKind::Section))
    };
    let sampled = panels().find_map(|a| {
        let s = page.samples.iter().find(|s| s.panel == a.id)?;
        Some(SketchPanel {
            title: a.title.clone(),
            summary: s.summary.clone(),
            items: s.items.clone(),
            shows: None,
            in_list: a.kind == AddsKind::Section,
        })
    });
    let panel = sampled.or_else(|| {
        panels().next().map(|a| SketchPanel {
            title: a.title.clone(),
            summary: None,
            items: Vec::new(),
            shows: (!a.detail.is_empty()).then(|| a.detail.clone()),
            in_list: a.kind == AddsKind::Section,
        })
    });
    (panel.is_some() || !buttons.is_empty() || !checks.is_empty()).then_some(Sketch {
        buttons,
        checks,
        panel,
    })
}

// ------------------------------------------------------------- the detail

/// One line of a section: an icon, its words and a title in bold, code under
/// them in the mono font, and a quiet note under that. Everything wraps.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Line {
    /// Green with a plus: it's what's new.
    pub new: bool,
    pub icon: Option<&'static str>,
    pub text: String,
    pub strong: Option<String>,
    pub code: Option<String>,
    /// The code gets a box of its own (a message, which can have lines).
    pub block: bool,
    pub note: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Section {
    pub title: String,
    pub lines: Vec<Line>,
    /// Quiet sentences under it.
    pub notes: Vec<&'static str>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Act {
    /// `plugins.addSuggested`.
    AddSuggested,
    /// `plugins.trust`.
    Trust,
    /// `plugins.addListed`.
    AddListed,
    /// `plugins.look`, again.
    LookAgain,
}

/// The page's blue button. It opens `sheet`, or acts at once without one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MainButton {
    pub act: Act,
    pub label: &'static str,
    pub tip: String,
    /// Why it can't be pressed yet.
    pub blocked: Option<&'static str>,
    /// It's waiting for something that's on its way.
    pub spins: bool,
}

/// What you're agreeing to, asked once: everything it can reach, in
/// Threadbear's words. `digest` is the version these words are of.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sheet {
    pub digest: String,
    /// Its folder, the repo that suggests it and the one it works only in,
    /// raw: part of what you're agreeing to, however they're drawn.
    pub whose: Vec<String>,
    pub title: String,
    /// Where it came from: its name is its author's, and could say anything.
    /// Empty for several, which each say it.
    pub from: String,
    /// The Full access warning, with what makes it so.
    pub full: Option<Vec<String>>,
    pub sections: Vec<Section>,
    pub cannot: Option<&'static str>,
    pub notes: Vec<&'static str>,
    pub confirm: &'static str,
    pub confirm_tip: String,
}

/// One line of Versions.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VersionLine {
    pub digest: String,
    pub text: String,
    pub note: Option<&'static str>,
    pub when: String,
    /// Its button's words and tip, on one that can be gone back to.
    pub button: Option<(&'static str, String)>,
}

/// The main panel for a row picked, as it's drawn.
#[derive(Clone, Debug, PartialEq)]
pub struct Detail {
    pub title: String,
    pub tile: Tile,
    /// One line on what it's for: its author's, or the repo's.
    pub line: Option<String>,
    /// Beside the name.
    pub full: bool,
    /// It wants something of you: what, and how things stand till then.
    pub waits: Option<String>,
    /// The accounts of yours it uses: a card for each you're not signed in
    /// to, a quiet line for the rest.
    pub sign_ins: Vec<SignIn>,
    /// What's wrong, in orange.
    pub problems: Vec<String>,
    pub notes: Vec<String>,
    /// What it's for, how you use it and how it works, all to go through
    /// `marked`.
    pub about: Option<String>,
    pub uses: Vec<String>,
    pub how: Vec<String>,
    pub pictures: Vec<Picture>,
    /// Drawn where there are no pictures.
    pub sketch: Option<Sketch>,
    pub sections: Vec<Section>,
    pub main: Option<MainButton>,
    pub sheet: Option<Sheet>,
    /// "Stay on 1.3.0", beside Review, till you've said so.
    pub stay: Option<String>,
    /// The switch at the top, for one that's been allowed.
    pub on: Option<bool>,
    pub versions: Vec<VersionLine>,
    /// "From the Walkies repo", then its version: the quiet line at the foot.
    pub from: String,
    pub version: Option<String>,
    pub removable: bool,
    /// Under its line, who it's from. `from` is a link to its files then.
    pub shared: Option<Shared>,
    pub repo_at: Option<RepoAt>,
}

/// Riskiest first, so a long list can't push a command out of sight under
/// things that don't matter.
fn by_risk<'a>(reach: impl IntoIterator<Item = &'a Reach>, new: bool) -> Vec<Line> {
    let mut of: Vec<&Reach> = reach.into_iter().collect();
    of.sort_by_key(|r| match r.kind {
        ReachKind::Other => 0,
        ReachKind::SectionRun | ReachKind::AppRun => 1,
        ReachKind::Run => 2,
        ReachKind::Turn => 3,
        ReachKind::Press => 4,
        ReachKind::SignIn => 5,
        ReachKind::SectionFetch | ReachKind::AppFetch => 6,
        ReachKind::Fetch => 7,
        ReachKind::Prompt => 8,
        ReachKind::Page => 9,
        ReachKind::Open => 10,
        ReachKind::Links => 11,
        ReachKind::Git => 12,
        ReachKind::Thread => 13,
        ReachKind::Section | ReachKind::AppPanel => 14,
    });
    of.into_iter().map(|r| r.shown(new)).collect()
}

fn nothing() -> Line {
    Line {
        text: "Only show what it adds".to_owned(),
        icon: Some("eye"),
        ..Line::default()
    }
}

/// "It will be able to", with how many when there are more than fit at once.
fn able_to(lines: Vec<Line>) -> Section {
    let title = match lines.len() {
        n if n > 5 => format!("It will be able to do these {n} things"),
        _ => "It will be able to".to_owned(),
    };
    Section {
        title,
        lines: if lines.is_empty() {
            vec![nothing()]
        } else {
            lines
        },
        notes: Vec::new(),
    }
}

/// The ways it runs a command.
const COMMANDS: [ReachKind; 5] = [
    ReachKind::SectionRun,
    ReachKind::AppRun,
    ReachKind::Run,
    ReachKind::Turn,
    ReachKind::Press,
];

/// What a Limited plugin can't do, given what it can, and what's worth
/// knowing about the rest. A command it runs can read files and go online
/// itself, so neither is ruled out for a plugin with one.
pub fn cannot(reach: &[Reach]) -> (&'static str, Vec<&'static str>) {
    let ((one, _), notes) = limits(reach);
    (one, notes)
}

/// The same for one plugin and for several.
fn limits(reach: &[Reach]) -> ((&'static str, &'static str), Vec<&'static str>) {
    let has = |kinds: &[ReachKind]| reach.iter().any(|r| kinds.contains(&r.kind));
    let runs = has(&COMMANDS);
    let mut notes = Vec::new();
    if has(&[ReachKind::SectionRun]) {
        notes.push("A section in your thread list has no Start to press: its commands run by themselves from the moment it's on.");
    }
    if has(&[ReachKind::AppRun]) {
        notes.push("A panel that's in no project has no Start to press: once it's on, its commands run when the list says.");
    }
    if has(&[ReachKind::Run]) {
        notes.push("A command that keeps a plugin up to date waits, in each project, until you press Start there once.");
    }
    if runs {
        notes.push("A command does whatever it does when you run it yourself, which can include reading files and going online.");
    }
    if has(&[ReachKind::Prompt]) {
        notes.push("A message goes to the thread's agent, which can do whatever you let it.");
    }
    if has(&[ReachKind::Page]) {
        notes.push("A page is a website, and works like one.");
    }
    if has(&[ReachKind::SignIn]) {
        notes.push("You sign in after it's on, and Threadbear keeps the sign-in: the plugin never sees it.");
    }
    let asks_sites = has(&[
        ReachKind::SectionFetch,
        ReachKind::AppFetch,
        ReachKind::Fetch,
        ReachKind::SignIn,
    ]);
    // Its git questions name files, though never what's in them.
    let words = if has(&[ReachKind::Other]) {
        (
            "It can't do anything that isn't listed here.",
            "None of them can do anything that isn't listed here.",
        )
    } else if runs && asks_sites {
        (
            "It can't run anything else, or read your files or go anywhere else online by itself.",
            "None of them can run anything else, or read your files or go anywhere else online by itself.",
        )
    } else if runs {
        (
            "It can't run anything else, or read your files or go online by itself.",
            "None of them can run anything else, or read your files or go online by itself.",
        )
    } else if asks_sites || has(&[ReachKind::Page, ReachKind::Open, ReachKind::Links]) {
        (
            "It can't read what's in your files, run commands or go anywhere else online.",
            "None of them can read what's in your files, run commands or go anywhere else online.",
        )
    } else {
        (
            "It can't read what's in your files, run commands or go online.",
            "None of them can read what's in your files, run commands or go online.",
        )
    };
    (words, notes)
}

/// What it adds, on the page of one that doesn't say how it's used, and
/// always for a part of it that does nothing here.
fn adds_section(adds: &[Adds], page: &Page) -> Option<Section> {
    let said = !page.uses.is_empty();
    let lines: Vec<Line> = adds
        .iter()
        .filter(|a| !said || a.off.is_some())
        .map(Adds::shown)
        .collect();
    (!lines.is_empty()).then(|| Section {
        title: "It adds".to_owned(),
        lines,
        notes: Vec::new(),
    })
}

/// All a Full access plugin starts, does in your threads and tells agents,
/// whole: a yes allows every bit of it.
fn full_sections(
    commands: &[String],
    skills: &[(String, String)],
    reach: &[Reach],
) -> Vec<Section> {
    let servers = commands.iter().map(|c| Line {
        icon: Some("terminal"),
        text: "A program for your agents".to_owned(),
        code: Some(c.clone()),
        ..Line::default()
    });
    let (own, other): (Vec<&Reach>, Vec<&Reach>) =
        (reach.iter()).partition(|r| COMMANDS.contains(&r.kind));
    let own = by_risk(own, false);
    let skills = skills.iter().map(|(name, about)| Line {
        icon: Some("text.alignleft"),
        strong: Some(name.clone()),
        note: (!about.is_empty()).then(|| about.clone()),
        ..Line::default()
    });
    [
        ("It runs", servers.chain(own).collect::<Vec<_>>()),
        ("In your threads, it can", by_risk(other, false)),
        ("Skills it gives your agents", skills.collect()),
    ]
    .into_iter()
    .filter(|(_, lines)| !lines.is_empty())
    .map(|(title, lines)| Section {
        title: title.to_owned(),
        lines,
        notes: Vec::new(),
    })
    .collect()
}

/// The suggested ones that one yes can turn on together. One with Full access is trusted on its own page, and one
/// folder two repos suggest is a choice between them.
pub fn suggested_together(list: &Snapshot) -> Vec<&Suggested> {
    let all = &list.suggested;
    all.iter()
        .filter(|s| s.access != Access::Full && s.problem.is_none() && s.digest.is_some())
        .filter(|s| all.iter().filter(|o| o.dir == s.dir).count() == 1)
        .collect()
}

/// Which of several this is. Its name is its author's and two repos' folders
/// can share one, so it's the whole path.
fn whose(s: &Suggested, home: &str) -> Vec<Line> {
    let line = |text: &str, path: &str| Line {
        icon: Some("folder"),
        text: text.to_owned(),
        strong: Some(shown_path(path, home)),
        ..Line::default()
    };
    let only = s.only.iter().map(|at| line("Works only in", at));
    std::iter::once(line("From", &s.dir)).chain(only).collect()
}

/// What turning them all on asks: everything each can do, under its name.
/// Nothing for fewer than two, which has a page to do it on.
pub fn together_sheet(of: &[&Suggested], home: &str) -> Option<Sheet> {
    if of.len() < 2 {
        return None;
    }
    let n = of.len();
    let every: Vec<Reach> = of.iter().flat_map(|s| s.reach.iter().cloned()).collect();
    let ((_, none_can), notes) = limits(&every);
    Some(Sheet {
        digest: (of.iter().filter_map(|s| s.digest.as_deref()))
            .collect::<Vec<_>>()
            .join(" "),
        // Which is which too: two could swap repos and read the same.
        whose: of.iter().flat_map(|s| s.whose()).collect(),
        title: format!("Turn on {n} plugins?"),
        from: String::new(),
        full: None,
        sections: of
            .iter()
            .map(|s| Section {
                title: s.name.clone(),
                lines: (whose(s, home).into_iter())
                    .chain(able_to(by_risk(&s.reach, false)).lines)
                    .collect(),
                notes: Vec::new(),
            })
            .collect(),
        cannot: Some(none_can),
        notes,
        confirm: "Turn them on",
        confirm_tip: format!("Turn on all {n}"),
    })
}

pub fn suggested_detail(s: &Suggested) -> Detail {
    let full = s.access == Access::Full;
    let sheet = (!full && s.problem.is_none())
        .then(|| s.digest.clone())
        .flatten()
        .map(|digest| {
            let (cannot, notes) = cannot(&s.reach);
            Sheet {
                digest,
                whose: s.whose(),
                title: format!("Turn on {}?", s.name),
                from: s.from(),
                full: None,
                sections: vec![able_to(by_risk(&s.reach, false))],
                cannot: Some(cannot),
                notes,
                confirm: "Turn on",
                confirm_tip: format!("Turn on {}", s.name),
            }
        });
    Detail {
        title: s.name.clone(),
        tile: s.page.tile(),
        line: s.description.clone().or_else(|| s.why.clone()),
        full,
        waits: None,
        sign_ins: Vec::new(),
        problems: s
            .problem
            .iter()
            .map(|p| format!("It can't be added: {p}"))
            .collect(),
        notes: Vec::new(),
        about: s.page.about.clone(),
        uses: s.page.uses.clone(),
        how: s.page.how.clone(),
        pictures: s.page.pictures.clone(),
        sketch: sketch(&s.adds, &s.page),
        sections: adds_section(&s.adds, &s.page).into_iter().collect(),
        main: s.problem.is_none().then(|| MainButton {
            act: Act::AddSuggested,
            // Full access is only ever trusted on its own page.
            label: if full { "Add" } else { "Turn on" },
            tip: match (s.digest.is_none(), full) {
                (true, _) => UNREAD.to_owned(),
                (_, true) => format!("Add {}, turned off. You turn it on next", s.name),
                _ => TURN_ON_TIP.to_owned(),
            },
            blocked: s.digest.is_none().then_some(UNREAD),
            spins: false,
        }),
        sheet,
        stay: None,
        on: None,
        versions: Vec::new(),
        from: s.from(),
        version: s.version.clone(),
        removable: false,
        shared: None,
        repo_at: s.repo_at.clone(),
    }
}

/// What its blue button asks: the first time, what it can do; after that,
/// what's new since you last said yes.
fn installed_sheet(p: &Installed, home: &str) -> Option<Sheet> {
    let digest = p.offered()?.to_owned();
    let (first, update, full) = (p.first_time(), p.wants_more(), p.full());
    let to = p.waiting.as_ref().and_then(|w| w.version.as_deref());
    let mut sections = Vec::new();
    if full {
        sections.extend(full_sections(&p.commands, &p.skills, &p.reach));
    } else if first || p.more.is_empty() || p.unseen() {
        sections.push(able_to(by_risk(&p.reach, false)));
    } else {
        sections.push(Section {
            title: to.map_or_else(
                || "It would also be able to".to_owned(),
                |v| format!("With {v} it would also be able to"),
            ),
            lines: by_risk(&p.more, true),
            notes: Vec::new(),
        });
        let before = by_risk(p.has(), false);
        if !before.is_empty() {
            sections.push(Section {
                title: "As it can now".to_owned(),
                lines: before,
                notes: Vec::new(),
            });
        }
    }
    let (limits, notes) = cannot(&p.reach);
    let (title, confirm, confirm_tip) = match (full, first, update) {
        (_, true, _) => (
            format!("Turn on {}?", p.name),
            "Turn on",
            format!("Turn on {}", p.name),
        ),
        (_, _, true) if p.unseen() => (
            format!("Let {} add to {}?", p.name, p.adds_to()),
            "Allow",
            format!("Let {} add this to {}", p.name, p.adds_to()),
        ),
        (false, _, true) if p.more.is_empty() => (
            format!("Update {}?", p.name),
            "Allow and update",
            format!("Update {}", p.name),
        ),
        (false, _, true) => (
            format!("Let {} do more?", p.name),
            "Allow and update",
            format!("Let {} do what's new, and update it", p.name),
        ),
        _ => (
            format!("Trust {} as it is now?", p.name),
            "Trust",
            format!("Trust {} as it is now", p.name),
        ),
    };
    Some(Sheet {
        digest,
        whose: std::iter::once(p.dir.clone())
            .chain(p.only.clone())
            .collect(),
        title,
        from: match &p.shared {
            Some(shared) => shared.said(),
            None => p.from(home),
        },
        full: full.then(|| p.full_why.clone()),
        sections,
        cannot: (!full).then_some(limits),
        notes: if full { Vec::new() } else { notes },
        confirm,
        confirm_tip,
    })
}

/// What leaving an update alone is called.
fn stays(p: &Installed) -> Option<String> {
    p.wants_more().then(|| {
        let to = p.waiting.as_ref().and_then(|w| w.version.as_deref());
        match p.version_now() {
            _ if p.full() || p.unseen() => "Not now".to_owned(),
            Some(v) if Some(v) != to => format!("Stay on {v}"),
            _ => "Keep the one I have".to_owned(),
        }
    })
}

/// What it wants of you, and how things are until you say.
fn waits_for(p: &Installed) -> Option<String> {
    let full = p.full();
    if !p.wants_more() {
        return (!p.first_time() && p.trust.needs_trust()).then(|| {
            "Its files changed since you trusted it, so it's stopped until you trust it again."
                .to_owned()
        });
    }
    let to = p.waiting.as_ref().and_then(|w| w.version.as_deref());
    let what = to.map_or_else(|| "A new version".to_owned(), |v| format!("Version {v}"));
    let wants = if p.unseen() && p.only_sections() {
        "It wants to add a section to your thread list.".to_owned()
    } else if p.unseen() {
        "It wants to add buttons and panels to your threads.".to_owned()
    } else if full {
        "It has changed.".to_owned()
    } else if p.more.is_empty() {
        format!("{what} is ready.")
    } else {
        format!("{what} wants to do more than you allowed.")
    };
    let still = match p.version_now() {
        // Its skills and servers are trusted already, and in use.
        _ if p.unseen() && full && p.enabled && !p.trust.needs_trust() => {
            "Everything else in it works as before.".to_owned()
        }
        _ if p.unseen() => "None of them are on yet.".to_owned(),
        // Those stop as soon as its files change. What it adds to threads
        // stays at the version allowed.
        _ if full => "Its skills and servers are stopped until you trust it again. What it adds to Threadbear is still what you had.".to_owned(),
        Some(v) if Some(v) != to && p.enabled => format!("You still have {v}, and it works."),
        Some(v) if Some(v) != to => format!("You still have {v}, and it's off."),
        _ if p.enabled => "You still have the one you allowed, and it works.".to_owned(),
        _ => "You still have the one you allowed, and it's off.".to_owned(),
    };
    Some(format!("{wants} {still}"))
}

pub fn installed_detail<Tz: TimeZone>(p: &Installed, home: &str, now: &DateTime<Tz>) -> Detail {
    let (first, update, full) = (p.first_time(), p.wants_more(), p.full());
    let changed = !first && !update && p.stopped();
    let mut problems: Vec<String> = Vec::new();
    problems.extend((p.blocked()).map(|why| format!("It's blocked, so it's stopped: {why}")));
    let had = p.version_now().unwrap_or("the version you allowed");
    if !p.valid {
        problems.push(if p.kept() {
            format!("Threadbear can't read its folder now, so you still have {had}.")
        } else {
            "Threadbear can't read this plugin.".to_owned()
        });
    }
    problems.extend(p.errors.iter().cloned());
    if let Some(why) = &p.ui_problem {
        problems.push(if p.newer_broken() {
            format!("Its newer version can't be used, so you still have {had}: {why}")
        } else {
            format!("None of what it adds works: {why}")
        });
    }
    if let Some(why) = p.read_failed().filter(|_| p.enabled && !first) {
        problems.push(format!("Its last read didn't work: {why}"));
    }
    let mut notes: Vec<String> = p
        .held
        .iter()
        .map(|held| {
            let from = held.version.as_deref().unwrap_or("a newer version");
            let next = match &p.shared {
                Some(_) => "there's a newer one",
                None => "its folder changes again",
            };
            format!("You went back from {from}. It stays on this one until {next}.")
        })
        .collect();
    if let Some(shared) = p.shared.as_ref().filter(|s| s.blocked.is_none()) {
        let off = shared.withdrawn.as_ref();
        notes.extend(off.map(|why| {
            let why = why.trim_end_matches('.');
            format!("It's off the list now: {why}. Yours still works.")
        }));
        notes.extend(shared.moved.then(|| {
            "Its repo belongs to someone else now, so newer versions don't go in. Yours still works.".to_owned()
        }));
    }

    let mut sections: Vec<Section> = Vec::new();
    if p.valid {
        sections.extend(adds_section(&p.adds, &p.page));
        // Before it's on, this is the sheet's to ask.
        if !first {
            if full {
                sections.extend(full_sections(&p.commands, &p.skills, &p.reach));
            } else if p.ui_problem.is_none() && !p.unseen() {
                let mut lines = by_risk(p.has(), false);
                if lines.is_empty() {
                    lines.push(nothing());
                }
                sections.push(Section {
                    title: "What it can do".to_owned(),
                    lines,
                    notes: Vec::new(),
                });
            }
        }
    }

    let asks = p.valid && p.asks() && p.blocked().is_none() && (full || p.ui_problem.is_none());
    let blocked = trust_request(p).err();
    let main = asks.then(|| MainButton {
        act: Act::Trust,
        label: if first { "Turn on" } else { "Review" },
        tip: match blocked {
            Some(why) => why.to_owned(),
            None if first => TURN_ON_TIP.to_owned(),
            None => "See what's new before you say yes".to_owned(),
        },
        blocked,
        spins: false,
    });
    let allowed = p.valid && !first && !changed;
    // One stopped because its files changed can't be switched on (it's trusted
    // again, or removed), but what's still in your threads can be turned off.
    let switches = p.kept()
        || (allowed
            && p.blocked().is_none()
            && if full {
                !p.trust.needs_trust()
            } else {
                !p.unseen()
            });
    Detail {
        title: p.name.clone(),
        tile: p.page.tile(),
        line: p.description.clone(),
        full,
        waits: asks.then(|| waits_for(p)).flatten(),
        sign_ins: if p.enabled {
            p.sign_ins.clone()
        } else {
            Vec::new()
        },
        problems,
        notes,
        about: p.page.about.clone(),
        uses: p.page.uses.clone(),
        how: p.page.how.clone(),
        pictures: p.page.pictures.clone(),
        sketch: sketch(&p.adds, &p.page),
        sections,
        sheet: asks.then(|| installed_sheet(p, home)).flatten(),
        main,
        stay: stays(p).filter(|_| asks && !p.later),
        on: switches.then_some(p.enabled),
        // One alone is only the version it's on, which the foot has.
        versions: if p.versions.len() > 1 {
            version_lines(p, now)
        } else {
            Vec::new()
        },
        from: match &p.shared {
            Some(shared) => shared.from(),
            None => p.from(home),
        },
        version: p.version_now().map(str::to_owned),
        removable: true,
        shared: p.shared.clone(),
        // One of other people's has its own link, to the version you have.
        repo_at: p.repo_at.clone().filter(|_| p.shared.is_none()),
    }
}

fn version_lines<Tz: TimeZone>(p: &Installed, now: &DateTime<Tz>) -> Vec<VersionLine> {
    let running = p.running_digest();
    let held = p.held.as_ref().map(|h| h.digest.as_str());
    let oldest = p.versions.len().saturating_sub(1);
    let mut offered: Vec<&str> = Vec::new();
    p.versions
        .iter()
        .enumerate()
        .map(|(i, v)| {
            let label = v.version.as_deref().unwrap_or("No version number");
            let how = match v.how {
                // The runner keeps ten: past that, the oldest isn't the first.
                How::You if i == oldest && p.versions.len() < 10 => ", you turned it on",
                How::You => ", you allowed it",
                How::Itself => ", went in by itself",
                How::Back => ", you went back to it",
                How::Unknown => "",
            };
            let on = running == Some(v.digest.as_str());
            // The same files can be on the list twice (gone back to).
            let again = offered.contains(&v.digest.as_str());
            let button = (!on && !v.gone && !again).then(|| {
                offered.push(&v.digest);
                if held == Some(v.digest.as_str()) {
                    ("Use again", format!("Use {label} again"))
                } else {
                    ("Go back", format!("Go back to {label}"))
                }
            });
            VersionLine {
                digest: v.digest.clone(),
                text: format!("{label}{how}"),
                note: if on {
                    Some("the one you have")
                } else if v.gone && !again {
                    Some("not kept, so you can't go back to it")
                } else if v.how == How::Itself && !p.full() {
                    Some("reached nothing new")
                } else {
                    None
                },
                when: day(v.at, now),
                button,
            }
        })
        .collect()
}

// --------------------------------------------------------------- the days

const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];
const WEEKDAYS: [&str; 7] = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
];

/// "Today", "Sunday", "9 December": nothing for a time the runner didn't say.
pub fn day<Tz: TimeZone>(at_ms: i64, now: &DateTime<Tz>) -> String {
    if at_ms <= 0 {
        return String::new();
    }
    let Some(at) = now.timezone().timestamp_millis_opt(at_ms).earliest() else {
        return String::new();
    };
    let ago = now
        .date_naive()
        .signed_duration_since(at.date_naive())
        .num_days();
    match ago {
        0 => "Today".to_owned(),
        1 => "Yesterday".to_owned(),
        2..=6 => WEEKDAYS[at.weekday().num_days_from_monday() as usize].to_owned(),
        _ => {
            let month = MONTHS[at.month0() as usize];
            if at.year() == now.year() {
                format!("{} {month}", at.day())
            } else {
                format!("{} {month} {}", at.day(), at.year())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;

    /// Tuesday 22 December 2026, noon.
    fn now() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 22, 12, 0, 0).unwrap()
    }
    fn days_ago(n: i64) -> i64 {
        now().timestamp_millis() - n * 86_400_000
    }
    fn reach(kind: &str, text: &str, code: Option<&str>) -> Value {
        json!({ "key": format!("{kind}:{text}:{code:?}"), "kind": kind, "text": text, "code": code })
    }
    fn weather() -> Value {
        json!({
            "id": "weather", "dir": "/Users/alex/dev/weather", "name": "weather", "version": "2.0.2",
            "enabled": true, "valid": true, "trustState": "trusted", "digest": "d2", "access": "limited",
            "adds": [{ "id": "rain", "kind": "panel", "title": "Rain", "detail": "live rows" }],
            "reach": [reach("run", "Run, by itself,", Some("git log -1")), reach("thread", "See the thread's title", None)],
            "running": { "digest": "d2", "version": "2.0.2", "at": days_ago(2) },
            "versions": [
                { "digest": "d2", "version": "2.0.2", "at": days_ago(2), "how": "itself", "running": true },
                { "digest": "d1", "version": "2.0.1", "at": days_ago(13), "how": "you" },
                { "digest": "d0", "version": "1.0.0", "at": days_ago(400), "how": "you", "gone": true }
            ]
        })
    }
    /// A copy with the fields in `over` put over it.
    fn with(mut base: Value, over: Value) -> Value {
        for (k, v) in over.as_object().unwrap() {
            base[k] = v.clone();
        }
        base
    }
    fn plugin(v: Value) -> Installed {
        Installed::decode(&v).unwrap()
    }
    fn wants_more() -> Value {
        with(
            weather(),
            json!({
                "id": "checks", "name": "rust-checks", "version": "1.4.0", "digest": "n4",
                "reach": [reach("run", "Run, by itself,", Some("cargo clippy")), reach("links", "Show links to", Some("api.example.com"))],
                "more": [reach("links", "Show links to", Some("api.example.com"))],
                "running": { "digest": "n3", "version": "1.3.0", "at": days_ago(9) },
                "waiting": { "digest": "n4", "version": "1.4.0" },
                "versions": [{ "digest": "n3", "version": "1.3.0", "at": days_ago(9), "how": "you", "running": true }]
            }),
        )
    }
    fn fresh() -> Value {
        json!({
            "id": "new", "dir": "/w/new", "name": "new", "version": "0.1.0", "enabled": false, "valid": true,
            "trustState": "untrusted", "digest": "f1", "access": "limited",
            "adds": [], "reach": [reach("git", "Read git branches", None)]
        })
    }
    fn detail(p: &Installed) -> Detail {
        installed_detail(p, "/Users/alex", &now())
    }

    #[test]
    fn old_patches_are_the_folders_that_still_have_some() {
        let list = Snapshot::decode(&json!({ "ui": true, "oldPatches": [
            { "repo": "/Users/alex/dev/walkies", "repoName": "walkies", "files": [".threadbear/patches/checks.ts", ".threadbear/patches/re\u{202e}lease.ts"] },
            { "repo": "/Users/alex", "repoName": "alex", "home": true, "files": [".threadbear/patches/notes.ts"] },
            { "repo": "/Users/alex/dev/empty", "repoName": "empty", "files": [] },
            { "repoName": "nowhere", "files": ["x.ts"] },
        ] }));
        let rows: Vec<(&str, String)> = (list.old_patches.iter())
            .map(|o| (o.name.as_str(), o.file_names()))
            .collect();
        assert_eq!(rows.len(), 2, "{rows:?}");
        assert_eq!(rows[0].0, "walkies");
        assert!(rows[0].1.starts_with("checks.ts, re") && !rows[0].1.contains('\u{202e}'));
        assert_eq!(rows[1], ("~/.threadbear", "notes.ts".to_owned()));
        assert!(Snapshot::decode(&json!({ "ui": true }))
            .old_patches
            .is_empty());
    }

    #[test]
    fn an_older_runners_answer_has_no_page() {
        let snap = Snapshot::decode(&json!({ "enabled": true, "plugins": [weather()] }));
        assert!(!snap.ui);
        assert_eq!(snap.installed.len(), 1);
        assert_eq!(Snapshot::decode(&Value::Null), Snapshot::default());
    }

    #[test]
    fn odd_and_missing_fields_never_break_the_page() {
        let snap = Snapshot::decode(&json!({
            "ui": true,
            "plugins": [
                {}, 7, { "id": "bare" },
                { "id": "odd", "access": "sometimes", "reach": "none", "adds": [{}, { "kind": "gadget", "title": "G" }],
                  "only": ["/w/a"], "versions": [{ "at": "soon" }, { "digest": "x", "how": "magic", "at": 1.5 }],
                  "waiting": {}, "running": 3, "new": { "field": true } }
            ],
            "suggested": [{ "name": "no folder" }, { "repo": "/w/walkies", "dir": "/w/walkies/tools/p" }]
        }));
        assert!(snap.ui);
        let ids: Vec<&str> = snap.installed.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, ["bare", "odd"]);
        let odd = snap.plugin("odd").unwrap();
        assert!(
            odd.full(),
            "an access it doesn't know is the most it could be"
        );
        assert_eq!(odd.adds[0].kind, AddsKind::Other);
        assert_eq!(odd.versions[0].how, How::Unknown);
        assert!(odd.waiting.is_none() && odd.only.is_none());
        let s = &snap.suggested[0];
        assert_eq!((s.name.as_str(), s.repo_name.as_str()), ("p", "walkies"));
        assert_eq!(s.access, Access::Full);
        for p in &snap.installed {
            detail(p);
        }
        suggested_detail(s);
    }

    #[test]
    fn only_one_that_wants_more_needs_you() {
        let snap = Snapshot::decode(&json!({
            "ui": true,
            "plugins": [
                with(weather(), json!({ "id": "off", "enabled": false })),
                weather(),
                with(fresh(), json!({ "waiting": { "digest": "f1" } })),
                wants_more()
            ],
            "suggested": [{ "repo": "/w/a", "dir": "/w/a/p", "digest": "s" }]
        }));
        assert_eq!(snap.needs_you(), 1);
        let groups: Vec<(&str, Vec<&str>)> = snap
            .groups()
            .iter()
            .map(|(g, of)| (g.label(), of.iter().map(|p| p.id.as_str()).collect()))
            .collect();
        assert_eq!(
            groups,
            [
                ("Needs you", vec!["checks"]),
                ("On", vec!["weather"]),
                ("Off", vec!["off", "new"])
            ]
        );
    }

    // Codex's review, 23 Dec 2026: one of these read as off while its panel
    // still ran, and the other lit the dot with no way to put it out.
    #[test]
    fn what_you_allowed_is_on_whatever_its_folder_has_become() {
        // A newer version this Threadbear can't use: nothing to say yes to.
        let broken = plugin(with(
            weather(),
            json!({ "version": "3.0.0", "digest": "d3", "trustState": "changed", "reach": [], "adds": [], "uiProblem": "It needs a newer Threadbear." }),
        ));
        assert_eq!((broken.group(), broken.needs_you()), (Group::On, false));
        assert_eq!(broken.row_line(), "Its newer version can't be used");
        let d = detail(&broken);
        assert_eq!(
            d.problems,
            ["Its newer version can't be used, so you still have 2.0.2: It needs a newer Threadbear."]
        );
        assert_eq!((d.on, d.main, d.sheet), (Some(true), None, None));

        let gone = plugin(with(
            weather(),
            json!({ "valid": false, "trustState": "not-needed", "digest": null, "errors": ["No plugin.json."] }),
        ));
        assert_eq!(gone.group(), Group::On);
        assert_eq!(gone.row_line(), "Its folder can't be read");
        let d = detail(&gone);
        assert_eq!(d.on, Some(true));
        assert_eq!(
            d.problems[0],
            "Threadbear can't read its folder now, so you still have 2.0.2."
        );

        // A Full access one's skills stop as soon as its files change. Its
        // panel doesn't, so it's on and can be turned off.
        let full = |over: Value| {
            plugin(with(
                wants_more(),
                with(
                    json!({ "access": "full", "trustState": "changed", "waiting": { "digest": "n4", "later": true } }),
                    over,
                ),
            ))
        };
        let put_off = full(json!({}));
        assert_eq!(put_off.group(), Group::On);
        assert_eq!(put_off.row_line(), "Its skills and servers are stopped");
        assert_eq!(detail(&put_off).on, Some(true));
        let off = full(json!({ "enabled": false, "waiting": { "digest": "n4" } }));
        assert_eq!((off.group(), off.needs_you()), (Group::Off, false));
        let d = detail(&off);
        assert_eq!(d.on, None, "it's trusted again before it can be on");
        assert!(d.main.is_some());
    }

    #[test]
    fn a_yes_covers_all_it_does_and_whose_it_is() {
        // Its panel and buttons are allowed with its skills, so they're said.
        let full = plugin(with(
            fresh(),
            json!({
                "access": "full", "fullWhy": ["It has skills."], "skills": [{ "name": "walk", "description": "" }],
                "reach": [
                    reach("prompt", "Send this message when you press “Go”:", Some("Delete it all.")),
                    reach("page", "Show the page", Some("https://a.com/")),
                    reach("press", "Run, when you press “Start”,", Some("npm start")),
                    reach("git", "Read git branches", None),
                    reach("thread", "See the thread's title", None)
                ]
            }),
        ));
        let sheet = detail(&full).sheet.unwrap();
        let said: Vec<(&str, usize)> = (sheet.sections.iter())
            .map(|s| (s.title.as_str(), s.lines.len()))
            .collect();
        assert_eq!(
            said,
            [
                ("It runs", 1),
                ("In your threads, it can", 4),
                ("Skills it gives your agents", 1)
            ]
        );
        let asks = trust_request(&full).unwrap();
        assert_eq!(asks["reach"].as_array().unwrap().len(), 5);

        // The same words about another folder's aren't the same yes.
        let sheet = |over: Value| detail(&plugin(with(wants_more(), over))).sheet.unwrap();
        let (a, b) = (sheet(json!({})), sheet(json!({ "dir": "/w/checks" })));
        assert_eq!((&a.title, &a.sections), (&b.title, &b.sections));
        assert_ne!(a, b);
    }

    /// A repo's own is on only there, which is all there is to say of where.
    #[test]
    fn it_says_whose_it_is_and_no_projects() {
        let from = |over: Value| {
            let p = plugin(with(weather(), over));
            (detail(&p).from, p.row_line())
        };
        let on = || "On".to_owned();
        assert_eq!(from(json!({})), ("From ~/dev/weather".to_owned(), on()));
        assert_eq!(
            from(json!({ "only": "/Users/alex/dev/walkies" })),
            (
                "From ~/dev/weather, and works only in that repo".to_owned(),
                on()
            )
        );
        // As a runner from before 29 Dec 2026 says one that's on for none.
        assert_eq!(from(json!({ "projects": [], "everywhere": false })).1, "On");
        let suggested = |over: Value| {
            let s = Suggested::decode(&with(stats(), over)).unwrap();
            let sheet = suggested_detail(&s).sheet.unwrap();
            assert_eq!(sheet.title, "Turn on walkies-stats?");
            assert_eq!(s.yes()["everywhere"], true);
            sheet.from
        };
        assert_eq!(suggested(json!({})), "From the Walkies repo");
        assert_eq!(
            suggested(json!({ "only": "/w/walkies" })),
            "From the Walkies repo, and works only there"
        );
        assert_eq!(suggested(json!({ "own": true })), "Your own");
        assert_eq!(
            suggested(json!({ "own": true, "only": "/w/walkies" })),
            "Your own, and works only in walkies"
        );
    }

    #[test]
    fn a_rows_line_says_how_it_is() {
        let says = |over: Value| plugin(with(weather(), over)).row_line();
        // All's well, so it's what it's for: never that it's up to date.
        assert_eq!(says(json!({ "description": "Rain" })), "Rain");
        assert_eq!(says(json!({})), "On");
        assert_eq!(says(json!({ "enabled": false })), "Turned off");
        assert_eq!(
            says(json!({ "enabled": false, "description": "Rain" })),
            "Rain"
        );
        assert_eq!(
            says(json!({ "readProblem": "x" })),
            "Its last read didn't work"
        );
        assert_eq!(
            says(json!({ "valid": false, "running": null })),
            "Threadbear can't read it"
        );
        assert_eq!(plugin(wants_more()).row_line(), "Wants to do more");
        assert_eq!(plugin(fresh()).row_line(), "Not turned on yet");
    }

    #[test]
    fn a_thread_has_it_by_what_the_runner_put_in_it() {
        let p = plugin(weather());
        assert_eq!(p.panel_id().as_deref(), Some("plugin.weather.rain"));
        let thread = |v: Value| -> ThreadSummary {
            serde_json::from_value(with(
                json!({ "id": "t", "title": "T", "status": "idle" }),
                v,
            ))
            .unwrap()
        };
        let of = |patch: &str| json!([{ "id": "x", "title": "X", "patch": patch }]);
        assert!(p.in_thread(&thread(json!({ "panels": of("plugin:weather") }))));
        assert!(p.in_thread(&thread(json!({ "actions": of("plugin:weather") }))));
        assert!(!p.in_thread(&thread(json!({ "panels": of("plugin:weather-2") }))));
        assert!(!p.in_thread(&thread(json!({}))));
    }

    #[test]
    fn a_suggestions_line_says_what_its_for() {
        let of = |over: Value| {
            let base =
                json!({ "repo": "/w/walkies", "repoName": "Walkies", "dir": "/w/walkies/p" });
            Suggested::decode(&with(base, over)).unwrap().row_line()
        };
        assert_eq!(
            of(json!({ "description": "Live numbers", "why": "Ours" })),
            "Live numbers"
        );
        assert_eq!(of(json!({ "why": "Ours" })), "Ours");
        assert_eq!(of(json!({})), "From the Walkies repo");
        // Never said to come from a repo that knows nothing of it.
        assert_eq!(of(json!({ "own": true })), "Your own");
        let own = Suggested::decode(&with(stats(), json!({ "own": true }))).unwrap();
        assert_eq!(suggested_detail(&own).from, "Your own");
        assert_eq!(
            of(json!({ "description": "x", "problem": "y" })),
            "It can't be added"
        );
    }

    #[test]
    fn put_off_it_stops_asking_and_can_still_be_allowed() {
        let later = |v: Value| {
            let waiting = json!({ "digest": "n4", "version": "1.4.0", "later": true });
            plugin(with(v, json!({ "waiting": waiting })))
        };
        let p = later(wants_more());
        assert!(!p.needs_you() && p.wants_more());
        // The runner calls a Limited one with a version waiting changed: what
        // you allowed runs on all the same.
        let p = Installed {
            trust: TrustState::Changed,
            ..p
        };
        assert_eq!(p.group(), Group::On);
        assert_eq!(p.row_line(), "You put off an update");
        let d = detail(&p);
        assert_eq!(d.main.as_ref().unwrap().label, "Review");
        assert!(d.stay.is_none() && d.waits.is_some() && d.sheet.is_some());
        assert_eq!(d.on, Some(true));
        // A Full access one's skills are stopped till it's trusted again. What
        // it adds to threads isn't.
        let full = json!({ "access": "full", "trustState": "changed" });
        let p = later(with(wants_more(), full));
        assert_eq!(p.group(), Group::On);
        assert_eq!(p.row_line(), "Its skills and servers are stopped");
        // One with only its skills trusted has those.
        let unseen = json!({ "access": "full", "running": null, "versions": [] });
        let p = later(with(wants_more(), unseen));
        assert_eq!(p.group(), Group::On);
        assert_eq!(p.row_line(), "What it adds isn't on");
    }

    #[test]
    fn hidden_characters_are_spelled_out_and_nothing_is_cut() {
        let long = format!("npm run x {}", "y".repeat(4000));
        let p = plugin(with(
            weather(),
            json!({
                "name": "we\u{202E}ather\n  two",
                "reach": [reach("run", "Run,", Some("rm\u{200B} -rf  a\nb")), reach("run", "Run,", Some(&long)),
                          reach("prompt", "Send:", Some("one\ntwo\u{202E}"))],
                "mcpCommands": ["node\u{0007} x"], "skills": [{ "name": "s\u{2066}", "description": "**bold**" }]
            }),
        ));
        assert_eq!(p.name, "we[U+202E]ather two");
        assert_eq!(
            p.reach[0].code.as_deref(),
            Some("rm[U+200B] -rf  a[U+000A]b")
        );
        assert_eq!(p.reach[1].code.as_deref(), Some(long.as_str()));
        // Only a message has lines of its own, in a box that shows where it ends.
        assert_eq!(p.reach[2].code.as_deref(), Some("one\ntwo[U+202E]"));
        assert!(p.reach[2].shown(false).block);
        assert_eq!(p.commands, ["node[U+0007] x"]);
        assert_eq!(p.skills[0].0, "s[U+2066]");
        assert_eq!(p.skills[0].1, "**bold**");
    }

    #[test]
    fn a_reach_with_no_words_is_still_on_the_list() {
        let p = plugin(with(
            weather(),
            json!({ "reach": [{ "key": "camera:true", "kind": "camera" }, { "kind": "run", "code": "ls" }] }),
        ));
        assert_eq!(p.reach[0].text, "camera:true");
        assert_eq!(p.reach[0].kind, ReachKind::Other);
        assert_eq!(
            (p.reach[1].text.as_str(), p.reach[1].code.as_deref()),
            ("Use", Some("ls"))
        );
    }

    #[test]
    fn it_cant_only_promises_whats_true() {
        let of = |kinds: &[&str]| {
            let reach: Vec<Reach> = kinds
                .iter()
                .map(|k| Reach::decode(&reach(k, "x", None)).unwrap())
                .collect();
            let (words, notes) = cannot(&reach);
            (words, notes.len())
        };
        let plain = "It can't read what's in your files, run commands or go online.";
        assert_eq!(of(&["thread"]).0, plain);
        assert_eq!(of(&["git"]).0, plain);
        assert_eq!(
            of(&["links"]).0,
            "It can't read what's in your files, run commands or go anywhere else online."
        );
        // A command reads files and goes online as it likes.
        // What it runs with no press of yours waits for one in each project.
        for (kind, said) in [("run", 2), ("turn", 1), ("press", 1)] {
            let (words, notes) = of(&[kind, "git"]);
            assert_eq!(
                words,
                "It can't run anything else, or read your files or go online by itself."
            );
            assert_eq!(notes, said);
        }
        assert_eq!(of(&["prompt", "page"]).1, 2);
        assert_eq!(
            of(&["run", "camera"]).0,
            "It can't do anything that isn't listed here."
        );
        for (kind, said) in [("fetch", 0), ("signIn", 1)] {
            assert_eq!(of(&[kind]).0, of(&["links"]).0, "it goes online by itself");
            assert_eq!(of(&[kind]).1, said);
            assert_eq!(
                of(&[kind, "press"]).0,
                "It can't run anything else, or read your files or go anywhere else online by itself."
            );
        }
    }

    #[test]
    fn an_account_and_a_site_it_asks_come_before_the_links_it_shows() {
        let kinds = ["links", "fetch", "prompt", "signIn", "press"];
        let of: Vec<Reach> = kinds
            .iter()
            .map(|k| Reach::decode(&reach(k, k, None)).unwrap())
            .collect();
        let lines: Vec<(String, &str)> = by_risk(&of, false)
            .into_iter()
            .map(|l| (l.text, l.icon.unwrap()))
            .collect();
        let lines: Vec<(&str, &str)> = lines.iter().map(|(t, i)| (t.as_str(), *i)).collect();
        assert_eq!(
            lines,
            [
                ("press", "terminal"),
                ("signIn", "person.crop.circle"),
                ("fetch", "globe"),
                ("prompt", "paperplane"),
                ("links", "link")
            ]
        );
    }

    #[test]
    fn a_read_that_only_wants_a_sign_in_isnt_a_problem() {
        let says = |state: &str, why: &str| {
            let p = plugin(with(
                weather(),
                json!({ "readProblem": why, "signIns": [{
                    "plugin": "weather", "name": "w", "title": "Rainfall", "hosts": ["api.rain.example"],
                    "how": "key", "key": "k", "state": state
                }] }),
            ));
            (p.row_line(), detail(&p).problems.len())
        };
        let on = "On".to_owned();
        assert_eq!(
            says("out", "not signed in to Rainfall"),
            ("Needs you to sign in".to_owned(), 0)
        );
        // The runner has the words till it reads again.
        assert_eq!(says("in", "not signed in to Rainfall"), (on, 0));
        assert_eq!(
            says("in", "It took over 25 seconds"),
            ("Its last read didn't work".to_owned(), 1)
        );
        assert!(plugin(weather()).sign_ins.is_empty());
    }

    /// A suggestion with a page of its own.
    fn stats() -> Value {
        json!({
            "repo": "/w/walkies", "repoName": "Walkies", "path": "./tools/stats", "dir": "/w/walkies/tools/stats",
            "why": "Ours", "description": "Live numbers", "name": "walkies-stats", "version": "1.2.0", "access": "limited", "digest": "s1",
            "adds": [{ "id": "a", "kind": "button", "title": "Website", "detail": "opens walkies.example" },
                     { "id": "p", "kind": "panel", "title": "Stats", "detail": "reads while it's open" },
                     { "id": "b", "kind": "other", "title": "Clock", "detail": "", "off": "Needs a newer Threadbear." }],
            "reach": [reach("thread", "See the thread's title", None),
                      reach("open", "Open, when you press \u{201C}Website\u{201D},", Some("https://walkies.example")),
                      reach("run", "Run, by itself,", Some("npx convex run stats"))],
            "page": {
                "icon": "chart.bar", "color": "teal", "about": "How many walks\nare on.",
                "use": [{ "icon": "sidebar.right", "text": "Open Stats" }, { "text": "" }, { "text": "Press Website" }],
                "sample": [{ "panel": "p", "title": "Stats", "summary": "12 on now",
                    "items": [{ "title": "Bondi", "detail": "4 dogs", "tone": "done", "url": "https://x.example", "path": "/etc", "toggle": { "id": "t", "on": true } }] }]
            }
        })
    }

    #[test]
    fn a_suggestions_page_says_what_its_for_and_the_sheet_what_it_can_do() {
        let d = suggested_detail(&Suggested::decode(&stats()).unwrap());
        assert_eq!(d.title, "walkies-stats");
        assert_eq!(d.line.as_deref(), Some("Live numbers"));
        assert_eq!(
            d.tile,
            Tile {
                icon: "chart.bar".into(),
                tint: Tint::Teal
            }
        );
        assert_eq!(d.about.as_deref(), Some("How many walks are on."));
        assert_eq!(d.uses, ["Open Stats", "Press Website"]);
        assert_eq!(
            (d.from.as_str(), d.version.as_deref()),
            ("From the Walkies repo", Some("1.2.0"))
        );
        assert!(!d.full && d.waits.is_none() && d.on.is_none());
        // It says how it's used, so only the part that's off is listed.
        assert_eq!(d.sections.len(), 1);
        assert_eq!(
            d.sections[0].lines[0].note.as_deref(),
            Some("Off. Needs a newer Threadbear.")
        );
        let main = d.main.unwrap();
        assert_eq!((main.label, main.blocked), ("Turn on", None));

        let sheet = d.sheet.unwrap();
        assert_eq!(sheet.digest, "s1");
        assert_eq!(sheet.title, "Turn on walkies-stats?");
        assert_eq!(sheet.confirm, "Turn on");
        assert!(sheet.full.is_none() && sheet.cannot.is_some());
        assert_eq!(sheet.sections[0].title, "It will be able to");
        // The command first, and each one's words before its code.
        let lines: Vec<(&str, Option<&str>)> = (sheet.sections[0].lines.iter())
            .map(|l| (l.text.as_str(), l.code.as_deref()))
            .collect();
        assert_eq!(
            lines,
            [
                ("Run, by itself", Some("npx convex run stats")),
                (
                    "Open, when you press \u{201C}Website\u{201D}",
                    Some("https://walkies.example")
                ),
                ("See the thread's title", None)
            ]
        );
    }

    #[test]
    fn the_picture_has_its_buttons_and_made_up_rows_that_go_nowhere() {
        let sketch = |v: Value| suggested_detail(&Suggested::decode(&v).unwrap()).sketch;
        let s = sketch(stats()).unwrap();
        assert_eq!(s.buttons, ["Website"]);
        let panel = s.panel.unwrap();
        assert_eq!(panel.title, "Stats");
        assert_eq!(panel.summary.as_deref(), Some("12 on now"));
        let row = &panel.items[0];
        assert_eq!(
            (row.title.as_str(), row.tone.as_deref()),
            ("Bondi", Some("done"))
        );
        assert!(row.url.is_none() && row.path.is_none());
        // With no made-up rows it says what the panel does.
        let panel = sketch(with(stats(), json!({ "page": null })))
            .unwrap()
            .panel;
        assert_eq!(
            panel.unwrap().shows.as_deref(),
            Some("reads while it's open")
        );
        assert!(sketch(with(stats(), json!({ "adds": [] }))).is_none());
        // One that only runs after a turn is drawn under what the agent said.
        let check = json!([{ "id": "types", "kind": "afterTurn", "title": "Types", "detail": "runs after every turn" }]);
        let s = sketch(with(stats(), json!({ "adds": check }))).unwrap();
        assert_eq!((s.checks, s.panel), (vec!["Types".to_owned()], None));
    }

    #[test]
    fn its_screenshots_are_there_with_how_it_works() {
        let shot = |n: u32| json!({ "path": format!("/w/walkies/tools/stats/{n}.png"), "width": 1600, "height": 1000 / n, "text": format!("Shot\n{n}") });
        let page = json!({
            "pictures": [shot(1), { "path": "/x.png", "width": 0, "height": 9, "text": "None" }, { "path": "/x.png", "width": 9, "height": 9 }, shot(2)],
            "how": ["Reads\nproduction.", "", 7, "Every `5 minutes`."],
        });
        let d =
            suggested_detail(&Suggested::decode(&with(stats(), json!({ "page": page }))).unwrap());
        let shots: Vec<(&str, u32, &str)> = (d.pictures.iter())
            .map(|p| (p.path.as_str(), p.height, p.text.as_str()))
            .collect();
        assert_eq!(
            shots,
            [
                ("/w/walkies/tools/stats/1.png", 1000, "Shot 1"),
                ("/w/walkies/tools/stats/2.png", 500, "Shot 2")
            ]
        );
        assert_eq!(d.how, ["Reads production.", "Every `5 minutes`."]);
        // The box is the tallest one's shape, within reason.
        assert_eq!(pictures_ratio(&d.pictures), 1.6);
        assert_eq!(pictures_ratio(&d.pictures[1..]), 3.);
    }

    #[test]
    fn its_repo_is_a_page_on_github_or_isnt_there() {
        let at = |url: &str| {
            let v = with(
                stats(),
                json!({ "repoAt": { "name": "who/ever", "url": url } }),
            );
            suggested_detail(&Suggested::decode(&v).unwrap()).repo_at
        };
        let ours = at("https://github.com/northwind-labs/walkies/tree/HEAD/tools/stats").unwrap();
        // Named from where it goes, whatever it's called.
        assert_eq!(ours.name, "northwind-labs/walkies");
        assert_eq!(
            ours.ask,
            "https://github.com/northwind-labs/walkies/issues/new"
        );
        for bad in [
            "",
            "https://github.com/northwind-labs",
            "https://github.com/login/device",
            "https://github.com/../walkies",
            "https://github.com/northwind-labs/walkies/tree/../../../somebody/else",
            "https://github.com/northwind-labs/walkies/tree/%2E%2e/%2e./..",
            "https://github.com/northwind-labs/walkies/tree/..\\..\\..\\somebody",
            "https://github.com.evil.example/a/b",
            "https://evil.example/https://github.com/a/b/tree/HEAD",
            "javascript:alert(1)",
        ] {
            assert_eq!(at(bad), None, "{bad}");
        }
    }

    #[test]
    fn code_and_bold_are_all_the_markup_there_is() {
        use Mark::{Bold, Code, Plain};
        assert_eq!(
            marked("Press **Start** in a `.storybook` folder."),
            [
                (Plain, "Press "),
                (Bold, "Start"),
                (Plain, " in a "),
                (Code, ".storybook"),
                (Plain, " folder.")
            ]
        );
        // One in the other is only words, and what's in code is as written.
        assert_eq!(marked("`a ** b ** c`"), [(Code, "a ** b ** c")]);
        assert_eq!(marked("**`x`**"), [(Bold, "`x`")]);
        for same in [
            "2 * 3 * 4",
            "2 ** 3 ** 4",
            "**open",
            "a ` b",
            "****",
            "``",
            "``code``",
            "***word***",
            "a **b***",
            "[a](https://x.example) _b_ <b>c</b>",
        ] {
            assert_eq!(marked(same), [(Plain, same)]);
        }
        assert_eq!(marked("é**ü**`"), [(Plain, "é"), (Bold, "ü"), (Plain, "`")]);
        assert!(marked("").is_empty());
    }

    #[test]
    fn an_odd_page_is_a_plain_one() {
        for page in [
            Value::Null,
            json!(7),
            json!({ "icon": "../x", "color": "#0a0", "use": 3, "sample": { "p": {} } }),
        ] {
            let d = suggested_detail(
                &Suggested::decode(&with(stats(), json!({ "page": page }))).unwrap(),
            );
            assert_eq!(d.tile, Page::default().tile());
            assert!(d.uses.is_empty() && d.about.is_none());
            // Nothing says how it's used, so what it adds is listed.
            assert_eq!(d.sections[0].title, "It adds");
            assert_eq!(d.sections[0].lines.len(), 3);
        }
    }

    #[test]
    fn a_long_list_says_how_many() {
        let many: Vec<Value> = (0..7)
            .map(|n| reach("links", "Show links to", Some(&format!("{n}.example"))))
            .collect();
        let s = Suggested::decode(&with(stats(), json!({ "reach": many }))).unwrap();
        let sheet = suggested_detail(&s).sheet.unwrap();
        assert_eq!(
            sheet.sections[0].title,
            "It will be able to do these 7 things"
        );
        let s = Suggested::decode(&with(stats(), json!({ "reach": [] }))).unwrap();
        let sheet = suggested_detail(&s).sheet.unwrap();
        assert_eq!(sheet.sections[0].lines[0].text, "Only show what it adds");
    }

    #[test]
    fn a_suggestion_with_full_access_is_only_added() {
        let s = Suggested::decode(&json!({ "repo": "/w/a", "dir": "/w/a/p", "access": "full", "fullWhy": ["It has a skill"], "digest": "s", "reach": [reach("git", "x", None)] })).unwrap();
        let d = suggested_detail(&s);
        assert!(d.full && d.sheet.is_none());
        // Trusting it is on its own page, where the sheet warns.
        assert_eq!(d.main.unwrap().label, "Add");
        let broken = Suggested {
            problem: Some("no plugin.json".into()),
            ..s
        };
        let d = suggested_detail(&broken);
        assert!(d.main.is_none() && d.sheet.is_none());
        assert_eq!(d.problems, ["It can't be added: no plugin.json"]);
    }

    #[test]
    fn turning_one_on_asks_nothing_about_where() {
        let p = plugin(fresh());
        let d = detail(&p);
        assert_eq!(d.main.unwrap().blocked, None);
        assert_eq!(d.sheet.unwrap().title, "Turn on new?");
        assert!(d.on.is_none());
        assert!(
            d.sections.is_empty(),
            "what it can do is the sheet's to say"
        );
        assert_eq!(
            trust_request(&p).unwrap(),
            json!({ "id": "new", "digest": "f1", "enable": true, "reach": reach_keys(&p.reach), "everywhere": true })
        );
        // Its files not read yet: nothing is allowed unseen.
        let unread = Installed { digest: None, ..p };
        assert!(trust_request(&unread).is_err());
        assert!(detail(&unread).sheet.is_none());
    }

    fn reviews(over: Value) -> Installed {
        let base = json!({
            "adds": [{ "id": "waiting", "kind": "section", "title": "Review requests", "detail": "runs a command by itself every 5 minutes, in no project" }],
            "reach": [
                reach("section", "Add “Review requests” to your thread list", None),
                reach("sectionRun", "Run by itself every 5 minutes while Threadbear is open, in no project,", Some("gh search prs")),
            ],
        });
        plugin(with(with(fresh(), base), over))
    }

    #[test]
    fn a_sections_command_is_named_before_its_on() {
        let sheet = detail(&reviews(json!({}))).sheet.unwrap();
        // First, and in the words of what it does by itself.
        let first = &sheet.sections[0].lines[0];
        assert!(first
            .text
            .starts_with("Run by itself every 5 minutes while Threadbear is open"));
        assert_eq!(first.code.as_deref(), Some("gh search prs"));
        // Nothing says it can't run a command, or waits for a Start.
        assert!(sheet
            .cannot
            .unwrap()
            .starts_with("It can't run anything else"));
        assert!(sheet.notes[0].contains("no Start to press"));
        assert!(!sheet.notes.iter().any(|n| n.contains("until you press")));

        // As much of one a repo suggests, or that's one of your own.
        let base = json!({ "own": true, "digest": "d", "reach": [reach("sectionRun", "Run by itself every hour,", Some("gh status"))] });
        let s = Suggested::decode(&with(stats(), base)).unwrap();
        let sheet = suggested_detail(&s).sheet.unwrap();
        assert_eq!(
            sheet.sections[0].lines[0].code.as_deref(),
            Some("gh status")
        );

        // One that comes to want another is asked about it apart from what it has.
        let more = reach(
            "sectionRun",
            "Run by itself every 5 minutes,",
            Some("gh status"),
        );
        let on = json!({
            "enabled": true, "trustState": "trusted", "running": { "digest": "f0", "version": "0.1.0" },
            "waiting": { "digest": "f1", "version": "0.2.0" }, "more": [&more], "reach": [&more],
        });
        let p = reviews(on);
        assert!(p.needs_you());
        let sheet = detail(&p).sheet.unwrap();
        assert_eq!(sheet.title, "Let new do more?");
        assert_eq!(
            sheet.sections[0].lines[0].code.as_deref(),
            Some("gh status")
        );
    }

    #[test]
    fn a_site_it_asks_by_itself_says_how_often() {
        let says = "Talk to this site by itself every 5 minutes while Threadbear is open, and send it whatever “Reviews” reads:";
        let base = json!({ "reach": [
            reach("links", "Show links to", Some("github.com")),
            reach("fetch", "Talk to this site by itself, and send it whatever the plugin reads:", Some("a.example")),
            reach("sectionFetch", says, Some("api.example")),
        ] });
        let sheet = detail(&reviews(base)).sheet.unwrap();
        let lines = &sheet.sections[0].lines;
        assert_eq!(lines[0].text, says.trim_end_matches(':'));
        let codes: Vec<_> = lines.iter().filter_map(|l| l.code.as_deref()).collect();
        assert_eq!(codes, ["api.example", "a.example", "github.com"]);
        assert_eq!(lines[0].icon, Some("globe"));
        // It isn't one to say goes nowhere online.
        for kind in ["sectionFetch", "appFetch"] {
            let one = json!({ "reach": [reach(kind, says, Some("api.example"))] });
            let cannot = detail(&reviews(one)).sheet.unwrap().cannot.unwrap();
            assert!(cannot.contains("go anywhere else online"), "{cannot}");
        }
    }

    #[test]
    fn a_panel_in_no_project_says_theres_no_start() {
        let base = json!({
            "adds": [{ "id": "tube", "kind": "panel", "title": "YouTube comments", "detail": "runs a command by itself every 5 minutes, beside every thread" }],
            "reach": [
                reach("appPanel", "Show “YouTube comments” on the right of every thread, and with none open", None),
                reach("appRun", "Run by itself every 5 minutes while Threadbear is open, in no project,", Some("yt comments")),
            ],
        });
        let sheet = detail(&plugin(with(fresh(), base))).sheet.unwrap();
        assert_eq!(
            sheet.sections[0].lines[0].code.as_deref(),
            Some("yt comments")
        );
        assert!(sheet
            .cannot
            .unwrap()
            .starts_with("It can't run anything else"));
        assert!(sheet.notes[0].contains("no Start to press"));
        assert!(!sheet.notes.iter().any(|n| n.contains("until you press")));
    }

    #[test]
    fn a_sections_picture_is_left_of_the_thread() {
        let d = detail(&reviews(
            json!({ "page": { "sample": [{ "panel": "waiting", "items": [{ "title": "Pricing page copy", "thread": "t" }] }] } }),
        ));
        let panel = d.sketch.unwrap().panel.unwrap();
        assert!(panel.in_list && panel.items.len() == 1);
    }

    #[test]
    fn wanting_more_shows_whats_new_and_keeps_what_you_have() {
        let p = plugin(wants_more());
        let d = detail(&p);
        assert_eq!(d.title, "rust-checks");
        assert_eq!(
            d.waits.as_deref(),
            Some("Version 1.4.0 wants to do more than you allowed. You still have 1.3.0, and it works.")
        );
        // The page has what it can do now; what's new is on the sheet.
        assert_eq!(d.sections.last().unwrap().title, "What it can do");
        assert_eq!(d.sections.last().unwrap().lines.len(), 1);
        assert_eq!(d.main.as_ref().unwrap().label, "Review");
        let sheet = d.sheet.as_ref().unwrap();
        assert_eq!(sheet.digest, "n4");
        assert_eq!(sheet.title, "Let rust-checks do more?");
        assert_eq!(
            sheet.sections[0].title,
            "With 1.4.0 it would also be able to"
        );
        assert_eq!(sheet.sections[0].lines.len(), 1);
        assert!(sheet.sections[0].lines[0].new);
        assert_eq!(
            sheet.sections[0].lines[0].code.as_deref(),
            Some("api.example.com")
        );
        assert_eq!(sheet.sections[1].title, "As it can now");
        assert_eq!(sheet.sections[1].lines.len(), 1);
        assert_eq!(sheet.confirm, "Allow and update");
        assert_eq!(d.stay.as_deref(), Some("Stay on 1.3.0"));
        assert_eq!(d.on, Some(true));
        // The one on screen, not the one it has.
        assert_eq!(
            trust_request(&p).unwrap(),
            json!({ "id": "checks", "digest": "n4", "enable": true, "reach": reach_keys(&p.reach), "everywhere": true })
        );
        // Turned off, it's updated and stays off.
        let off = Installed {
            enabled: false,
            ..p
        };
        assert_eq!(trust_request(&off).unwrap()["enable"], false);
    }

    #[test]
    fn one_trusted_before_its_section_was_seen_wants_your_ok() {
        let p = plugin(with(
            wants_more(),
            json!({ "access": "full", "trustState": "trusted", "running": null, "versions": [],
                "mcpCommands": ["checks: node ./server.mjs"], "waiting": { "digest": "n4", "version": "1.4.0" } }),
        ));
        assert!(p.needs_you() && !p.first_time());
        assert_eq!(p.group(), Group::NeedsYou);
        assert_eq!(p.row_line(), "Wants to add to your threads");
        let d = detail(&p);
        assert_eq!(
            d.waits.as_deref(),
            Some("It wants to add buttons and panels to your threads. Everything else in it works as before.")
        );
        let sheet = d.sheet.as_ref().unwrap();
        assert_eq!(sheet.title, "Let rust-checks add to your threads?");
        assert_eq!(sheet.confirm, "Allow");
        // It's Full access, so the warning is there and no promise is.
        assert!(sheet.full.is_some() && sheet.cannot.is_none());
        assert_eq!(d.stay.as_deref(), Some("Not now"));
        // Its skills are in use, so it can still be switched off.
        assert_eq!(d.on, Some(true));
    }

    #[test]
    fn a_changed_full_access_one_doesnt_claim_to_work() {
        let p = plugin(with(
            wants_more(),
            json!({ "access": "full", "trustState": "changed" }),
        ));
        assert_eq!(p.row_line(), "Changed, and waits for your OK");
        let d = detail(&p);
        assert_eq!(
            d.waits.as_deref(),
            Some("It has changed. Its skills and servers are stopped until you trust it again. What it adds to Threadbear is still what you had.")
        );
        assert_eq!(
            d.sheet.as_ref().unwrap().title,
            "Trust rust-checks as it is now?"
        );
        assert_eq!(d.on, Some(true));
        assert_eq!(d.stay.as_deref(), Some("Not now"));
    }

    #[test]
    fn a_title_is_shown_and_the_id_only_without_one() {
        assert_eq!(plugin(weather()).name, "weather");
        let titled = |title: Value| plugin(with(weather(), json!({ "title": title })));
        assert_eq!(titled(json!("Suburb weather")).name, "Suburb weather");
        assert_eq!(
            detail(&titled(json!("Suburb weather"))).title,
            "Suburb weather"
        );
        // It's the plugin's own words, so an empty or odd one isn't used.
        for odd in [json!(""), json!("  "), json!(7), Value::Null] {
            assert_eq!(titled(odd).name, "weather");
        }
        assert!(!titled(json!("Rain\u{202E}y")).name.contains('\u{202E}'));

        let suggested = |v: Value| {
            let base = json!({ "repo": "/w/a", "dir": "/w/a/tools/stats", "access": "limited", "digest": "s" });
            Suggested::decode(&with(base, v)).unwrap()
        };
        let s = suggested(json!({ "name": "walkies-stats", "title": "Walkies stats" }));
        assert_eq!(s.name, "Walkies stats");
        assert_eq!(suggested_detail(&s).title, "Walkies stats");
        assert_eq!(
            suggested_detail(&s).sheet.unwrap().title,
            "Turn on Walkies stats?"
        );
        assert_eq!(
            suggested(json!({ "name": "walkies-stats" })).name,
            "walkies-stats"
        );
        assert_eq!(suggested(json!({})).name, "stats");
    }

    #[test]
    fn the_suggested_ones_go_on_together_with_each_ones_list() {
        let suggest = |dir: &str, over: Value| {
            let base = json!({ "repo": format!("/w/{dir}"), "dir": format!("/w/{dir}/plugin"), "name": dir, "access": "limited", "digest": format!("d-{dir}"),
                "reach": [{ "key": "k", "kind": "run", "text": "Run, by itself,", "code": format!("./{dir}.sh") }] });
            with(base, over)
        };
        let list = |of: Vec<Value>| Snapshot::decode(&json!({ "ui": true, "suggested": of }));
        let two = list(vec![
            suggest("a", json!({})),
            suggest("full", json!({ "access": "full" })),
            suggest("odd", json!({ "problem": "no name" })),
            suggest("unread", json!({ "digest": null })),
            suggest("b", json!({ "title": "Bees" })),
        ]);
        let of = suggested_together(&two);
        let together_sheet = |of: &[&Suggested]| together_sheet(of, "/w");
        assert_eq!(
            of.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(),
            ["a", "Bees"]
        );
        let sheet = together_sheet(&of).unwrap();
        assert_eq!(sheet.title, "Turn on 2 plugins?");
        let lists: Vec<(&str, &str, Option<&str>)> = (sheet.sections.iter())
            .map(|s| {
                let place = s.lines[0].strong.as_deref().unwrap();
                (s.title.as_str(), place, s.lines[1].code.as_deref())
            })
            .collect();
        assert_eq!(
            lists,
            [
                ("a", "~/a/plugin", Some("./a.sh")),
                ("Bees", "~/b/plugin", Some("./b.sh"))
            ]
        );
        assert!(sheet
            .cannot
            .unwrap()
            .starts_with("None of them can run anything else"));
        // Any of them changing, or being someone else's, is another question.
        for other in [
            json!({ "digest": "d2" }),
            json!({ "repo": "/w/c" }),
            json!({ "dir": "/w/c/plugin" }),
        ] {
            let now = list(vec![
                suggest("a", json!({})),
                suggest("b", with(json!({ "title": "Bees" }), other)),
            ]);
            assert_ne!(together_sheet(&suggested_together(&now)).unwrap(), sheet);
        }
        // Two of one name are told apart by folder, and a repo's own says so.
        let alike = |repo: &str, dir: &str| suggest("a", json!({ "repo": repo, "dir": dir }));
        let same = list(vec![
            alike("/w/x/a", "/w/x/a/1"),
            with(alike("/w/y/a", "/w/y/a/1"), json!({ "only": "/w/y/a" })),
        ]);
        let sheet = together_sheet(&suggested_together(&same)).unwrap();
        let places: Vec<Vec<&str>> = (sheet.sections.iter())
            .map(|s| s.lines.iter().filter_map(|l| l.strong.as_deref()).collect())
            .collect();
        assert_eq!(places, [vec!["~/x/a/1"], vec!["~/y/a/1", "~/y/a"]]);
        // One folder two repos suggest is a choice between them.
        let shared = list(vec![
            alike("/w/x", "/w/x/y/1"),
            alike("/w/x/y", "/w/x/y/1"),
            suggest("b", json!({})),
        ]);
        assert_eq!(suggested_together(&shared).len(), 1);
        // One alone has its own page.
        assert!(together_sheet(&of[..1]).is_none());
    }

    #[test]
    fn versions_say_how_and_when_and_offer_going_back() {
        let p = plugin(weather());
        let lines = detail(&p).versions;
        assert_eq!(lines[0].text, "2.0.2, went in by itself");
        assert_eq!(lines[0].when, "Sunday");
        assert!(lines[0].button.is_none(), "it's the one you have");
        assert_eq!(lines[1].text, "2.0.1, you allowed it");
        assert_eq!(lines[1].when, "9 December");
        assert_eq!(
            lines[1].button,
            Some(("Go back", "Go back to 2.0.1".to_owned()))
        );
        assert_eq!(lines[2].text, "1.0.0, you turned it on");
        assert_eq!(lines[2].when, "17 November 2025");
        assert!(lines[2].button.is_none(), "it's gone");
    }

    #[test]
    fn gone_back_it_offers_the_newer_one_again_once() {
        let v = |digest: &str, version: &str, how: &str| json!({ "digest": digest, "version": version, "at": days_ago(1), "how": how });
        let p = plugin(with(
            weather(),
            json!({
                "running": { "digest": "d1", "version": "2.0.1", "at": days_ago(0) },
                "held": { "digest": "d2", "version": "2.0.2" },
                "versions": [with(v("d1", "2.0.1", "back"), json!({ "running": true })), v("d2", "2.0.2", "itself"), v("d1", "2.0.1", "you")]
            }),
        ));
        assert_eq!(p.group(), Group::On);
        assert_eq!(p.row_line(), "On");
        let d = detail(&p);
        assert_eq!(
            (d.from.as_str(), d.version.as_deref()),
            ("From ~/dev/weather", Some("2.0.1"))
        );
        assert_eq!(
            d.notes,
            ["You went back from 2.0.2. It stays on this one until its folder changes again."]
        );
        let buttons: Vec<Option<&str>> = d
            .versions
            .iter()
            .map(|v| v.button.as_ref().map(|b| b.0))
            .collect();
        assert_eq!(buttons, [None, Some("Use again"), None]);
    }

    #[test]
    fn gone_back_while_one_waited_what_you_have_still_runs() {
        let p = plugin(with(
            wants_more(),
            json!({ "waiting": null, "held": { "digest": "n4", "version": "1.4.0" }, "trustState": "changed" }),
        ));
        assert_eq!(p.group(), Group::On);
        assert!(!p.needs_you());
        assert_eq!(p.row_line(), "You put off an update");
        let d = detail(&p);
        assert!(d
            .waits
            .unwrap()
            .ends_with("You still have 1.3.0, and it works."));
        let sheet = d.sheet.unwrap();
        assert_eq!(sheet.title, "Let rust-checks do more?");
        assert_eq!(sheet.digest, "n4");
        assert!(d.stay.is_none());
    }

    #[test]
    fn full_access_shows_its_commands_and_no_list() {
        let p = plugin(json!({
            "id": "convex", "dir": "/w/convex", "name": "convex", "valid": true, "trustState": "untrusted", "digest": "c",
            "mcpCommands": ["convex: ./bin mcp start"], "skills": [{ "name": "auth", "description": "Add auth" }],
            "fullWhy": ["It runs a program"]
        }));
        assert!(p.full() && p.first_time() && !p.has_ui);
        let d = detail(&p);
        assert_eq!(d.main.as_ref().unwrap().label, "Turn on");
        assert!(d.full);
        let sheet = d.sheet.unwrap();
        assert_eq!(sheet.title, "Turn on convex?");
        assert_eq!(sheet.full.as_deref().unwrap(), ["It runs a program"]);
        assert!(sheet.cannot.is_none());
        let titles: Vec<&str> = sheet.sections.iter().map(|s| s.title.as_str()).collect();
        assert_eq!(titles, ["It runs", "Skills it gives your agents"]);
        assert_eq!(
            sheet.sections[0].lines[0].code.as_deref(),
            Some("convex: ./bin mcp start")
        );
        assert_eq!(
            trust_request(&p).unwrap(),
            json!({ "id": "convex", "digest": "c", "enable": true, "reach": reach_keys(&p.reach), "everywhere": true })
        );
        let changed = Installed {
            trust: TrustState::Changed,
            ..p
        };
        assert_eq!(changed.group(), Group::Off);
        assert!(!changed.needs_you() && !changed.first_time());
        let d = detail(&changed);
        assert_eq!(d.sheet.unwrap().title, "Trust convex as it is now?");
        assert!(d.main.is_some() && d.on.is_none() && d.waits.unwrap().contains("stopped"));
    }

    #[test]
    fn whats_wrong_is_said_plainly() {
        let p = plugin(with(
            weather(),
            json!({ "readProblem": "It took over 25 seconds", "uiProblem": null }),
        ));
        assert_eq!(
            detail(&p).problems,
            ["Its last read didn't work: It took over 25 seconds"]
        );
        let p = plugin(with(
            fresh(),
            json!({ "uiProblem": "It needs a newer Threadbear.", "reach": [] }),
        ));
        let d = detail(&p);
        assert_eq!(
            d.problems,
            ["None of what it adds works: It needs a newer Threadbear."]
        );
        assert!(d.main.is_none(), "turning it on would do nothing");
        let p = plugin(with(
            weather(),
            json!({ "valid": false, "errors": ["plugin.json isn't valid JSON"] }),
        ));
        let d = detail(&p);
        assert_eq!(d.problems.len(), 2);
        assert!(d.main.is_none() && d.sections.is_empty() && d.removable);
        assert_eq!(d.on, Some(true), "the one you allowed runs, so it can stop");
    }

    #[test]
    fn projects_offered_are_once_each_and_never_home() {
        let of = ["/Users/alex", "/w/a", "/w/a/", "", "/w/b", "/w/c", "/"].map(str::to_owned);
        assert_eq!(offered_projects(of, "/Users/alex/", 2), ["/w/a", "/w/b"]);
    }

    #[test]
    fn days_read_as_a_person_says_them() {
        assert_eq!(day(days_ago(0), &now()), "Today");
        assert_eq!(day(days_ago(1), &now()), "Yesterday");
        assert_eq!(day(days_ago(6), &now()), "Wednesday");
        assert_eq!(day(days_ago(7), &now()), "15 December");
        assert_eq!(day(0, &now()), "");
    }
}
