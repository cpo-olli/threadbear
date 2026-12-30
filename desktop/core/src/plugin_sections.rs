//! The sections plugins add to the Threads list (docs/protocol/plugins.md,
//! "A section in the thread list"): which are on (`plugins.list`), their rows
//! (`plugins.readSection`), and when each is asked for again. The runner reads
//! nothing by itself, so it's the app that says when one can be seen. They're
//! drawn in the GPUI app's `plugin_sections.rs`; their place, fold and tick
//! are any other section's (`section_drag`, `section_choices`).

use crate::context_breakdown::age;
use crate::highlights::PanelItem;
use crate::inbox_tasks::shown_tasks;
use crate::reply_links::host;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::sync::Mutex;

/// What a plugin's section's key starts with: `plugin.<plugin id>.<its id>`.
const KEY_START: &str = "plugin.";
/// What one with no icon, or none this build has, gets: the Plugins page's.
pub const PLUGIN_ICON: &str = "puzzlepiece.extension";
/// More than anyone would want, so a broken list can't fill the sidebar.
const SECTIONS_KEPT: usize = 30;
const ROWS_KEPT: usize = 50;
/// Never asked for again sooner than this, whatever the runner says.
const SOONEST_MS: i64 = 10_000;
const LATEST_MS: i64 = 24 * 60 * 60_000;
/// After asking failed outright (not the read: the runner says when to try
/// that again), doubling each time.
const RETRY_MS: i64 = 30_000;
const RETRY_LATEST_MS: i64 = 30 * 60_000;
/// An ask with no answer after this is one that never will have.
const LOST_MS: i64 = 5 * 60_000;

/// Whether a saved key is a plugin's section: kept in the order and the folds
/// while the plugin's off, or its folder's away.
pub fn is_plugin_key(key: &str) -> bool {
    key.len() <= 400
        && key.strip_prefix(KEY_START).is_some_and(|rest| {
            !rest.is_empty()
                && rest
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        })
}

/// Words kept for good, as the list's sections are known by `&'static str`s:
/// one copy of each there has been, and only so many, so a plugin that keeps
/// changing its own can't fill memory.
struct Words {
    most: usize,
    held: Mutex<BTreeSet<&'static str>>,
}

/// Keys and titles, each of them agreed to or in the saved order.
static NAMES: Words = Words::new(1000);
/// Apart, as a plugin's newer version has another without asking.
static ICONS: Words = Words::new(200);
/// More than the runner lets any of them be.
const LONGEST: usize = 400;

impl Words {
    const fn new(most: usize) -> Self {
        Self {
            most,
            held: Mutex::new(BTreeSet::new()),
        }
    }

    /// The one kept of `words`. None for one more than it holds, or too long a one.
    fn keep(&self, words: &str) -> Option<&'static str> {
        let mut held = self.held.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(had) = held.get(words) {
            return Some(had);
        }
        if held.len() >= self.most || words.len() > LONGEST {
            return None;
        }
        let kept: &'static str = Box::leak(words.to_owned().into_boxed_str());
        held.insert(kept);
        Some(kept)
    }
}

/// A plugin's section's key, as the list knows it by.
pub fn plugin_key(raw: &str) -> Option<&'static str> {
    is_plugin_key(raw).then(|| NAMES.keep(raw)).flatten()
}

/// The list's order with each of `keys` in it: one that's new goes after
/// Running, and after any plugin's there already.
pub fn with_plugin_sections(
    order: &[&'static str],
    keys: impl IntoIterator<Item = &'static str>,
) -> Vec<&'static str> {
    let mut out = order.to_vec();
    for key in keys {
        if out.contains(&key) {
            continue;
        }
        let mut at = out
            .iter()
            .position(|k| *k == "running")
            .map_or(out.len(), |i| i + 1);
        while out.get(at).is_some_and(|k| is_plugin_key(k)) {
            at += 1;
        }
        out.insert(at, key);
    }
    out
}

/// One that's on (`PluginsListResponse.sections`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PluginSection {
    pub key: &'static str,
    pub plugin: String,
    /// Its plugin's version: what another one's rows were is nothing to do
    /// with this one's.
    pub digest: String,
    pub title: &'static str,
    pub icon: &'static str,
    /// Changes as you sign in or out of something its plugin uses
    /// (plugin_sign_ins.rs). None from a runner that never says.
    pub account: i64,
}

impl PluginSection {
    /// The ones on in a `plugins.list` answer: none from a runner with no
    /// such thing, or with the experiment off.
    pub fn decode(list: &Value) -> Vec<Self> {
        let mut out: Vec<Self> = Vec::new();
        for v in list["sections"].as_array().into_iter().flatten() {
            let text = |k: &str| v[k].as_str().map(str::trim).filter(|s| !s.is_empty());
            let (Some(key), Some(title)) = (
                text("key").and_then(plugin_key),
                text("title").and_then(|t| NAMES.keep(t)),
            ) else {
                continue;
            };
            if out.len() == SECTIONS_KEPT || out.iter().any(|s| s.key == key) {
                continue;
            }
            out.push(Self {
                key,
                plugin: text("plugin").unwrap_or_default().to_owned(),
                digest: text("digest").unwrap_or_default().to_owned(),
                title,
                icon: text("icon")
                    .and_then(|i| ICONS.keep(i))
                    .unwrap_or(PLUGIN_ICON),
                account: v["account"].as_i64().unwrap_or_default(),
            });
        }
        out
    }
}

/// Where a click on a row goes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Goes {
    Nowhere,
    Page { url: String, host: String },
    Thread(String),
}

#[derive(Clone, Debug, PartialEq)]
pub struct SectionRow {
    pub item: PanelItem,
    pub goes: Goes,
}

impl SectionRow {
    fn decode(v: &Value) -> Option<Self> {
        let item: PanelItem = serde_json::from_value(v.clone()).ok()?;
        if item.title.trim().is_empty() {
            return None;
        }
        let page = item.url.as_deref().filter(|u| {
            let u = u.to_ascii_lowercase();
            u.starts_with("https://") || u.starts_with("http://")
        });
        let thread = v["thread"].as_str().filter(|t| !t.is_empty());
        let goes = match (page.and_then(|u| Some((u, host(u)?))), thread) {
            (Some((url, host)), None) => Goes::Page {
                url: url.to_owned(),
                host,
            },
            (None, Some(id)) if item.url.is_none() => Goes::Thread(id.to_owned()),
            _ => Goes::Nowhere,
        };
        Some(Self { item, goes })
    }

    /// Its words in full, as the row cuts them, and what a click does.
    pub fn tip(&self) -> String {
        let mut lines = vec![self.item.title.clone()];
        lines.extend(self.item.detail.clone().filter(|d| !d.is_empty()));
        lines.extend(match &self.goes {
            Goes::Page { host, .. } => Some(format!("Opens {host} in your browser")),
            Goes::Thread(_) => Some("Opens this thread".to_owned()),
            Goes::Nowhere => None,
        });
        lines.join("\n")
    }
}

/// Why asking the runner got no answer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NoAnswer {
    /// Not connected, which the app says elsewhere: asked again once it is.
    Offline,
    /// It isn't on any more, which the list of them will say.
    NotOn,
    Failed(String),
}

/// One ask under way: whose rows, at which version, and which ask it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ask {
    pub key: &'static str,
    /// Read now, whatever the runner has kept: the heading's Refresh.
    pub fresh: bool,
    digest: String,
    serial: u64,
}

/// What's known of one.
#[derive(Clone, Debug, Default, PartialEq)]
struct Kept {
    rows: Vec<SectionRow>,
    /// When the rows were read, by this computer's clock.
    read_at: Option<i64>,
    error: Option<String>,
    /// When it was last asked for, and when it may be again.
    asked_at: i64,
    due: i64,
    asking: Option<u64>,
    /// Refresh was chosen, so its heading shows it's working.
    refreshing: bool,
    offline: bool,
    fails: u32,
    /// Its rows went as you signed in or out: its heading stays till they're
    /// read again.
    emptied: bool,
    /// All its rows, past the first few.
    all: bool,
}

impl Kept {
    fn draws(&self) -> bool {
        !self.rows.is_empty() || self.error.is_some() || self.emptied
    }
}

#[derive(Debug, Default)]
pub struct PluginSections {
    on: Vec<PluginSection>,
    kept: HashMap<&'static str, Kept>,
    serial: u64,
    changes: u64,
}

impl PluginSections {
    pub fn on(&self) -> &[PluginSection] {
        &self.on
    }

    pub fn get(&self, key: &str) -> Option<&PluginSection> {
        self.on.iter().find(|s| s.key == key)
    }

    /// Goes up whenever which are on does.
    pub fn changes(&self) -> u64 {
        self.changes
    }

    /// The ones that are on now. One that isn't any more is forgotten with
    /// its rows; one at another version starts again. One whose account has
    /// changed is empty and due at once, and an answer from before then isn't
    /// wanted: what it had was somebody else's to see.
    pub fn set_on(&mut self, on: Vec<PluginSection>) {
        for k in self.kept.values_mut().filter(|k| k.offline) {
            k.offline = false;
            k.fails = 0;
            k.due = 0;
        }
        if on == self.on {
            return;
        }
        self.kept.retain(|key, _| {
            on.iter().find(|s| s.key == *key).is_some_and(|s| {
                self.on
                    .iter()
                    .any(|h| h.key == *key && h.digest == s.digest)
            })
        });
        for s in &on {
            let had = self.on.iter().find(|h| h.key == s.key);
            let moved = had.is_some_and(|h| h.account != s.account);
            if let Some(k) = self.kept.get_mut(s.key).filter(|_| moved) {
                *k = Kept {
                    emptied: k.draws(),
                    all: k.all,
                    ..Kept::default()
                };
            }
        }
        self.on = on;
        self.changes += 1;
    }

    /// What to ask for now: those that show and are due, each marked as asked.
    pub fn due(&mut self, now: i64, shows: impl Fn(&str) -> bool) -> Vec<Ask> {
        let keys: Vec<&'static str> = self
            .on
            .iter()
            .map(|s| s.key)
            .filter(|key| shows(key))
            .filter(|key| {
                self.kept.get(key).is_none_or(|k| {
                    // A clock put back since would otherwise wait it out.
                    let back = now < k.asked_at;
                    match k.asking {
                        Some(_) => back || now - k.asked_at > LOST_MS,
                        None => back || now >= k.due,
                    }
                })
            })
            .collect();
        keys.into_iter()
            .filter_map(|key| self.ask(key, false, now))
            .collect()
    }

    /// Refresh, from the heading: read now. None while one's under way.
    pub fn refresh(&mut self, key: &str, now: i64) -> Option<Ask> {
        if self.kept.get(key).is_some_and(|k| k.refreshing) {
            return None;
        }
        let key = self.get(key)?.key;
        self.ask(key, true, now)
    }

    fn ask(&mut self, key: &'static str, fresh: bool, now: i64) -> Option<Ask> {
        let digest = self.get(key)?.digest.clone();
        self.serial += 1;
        let k = self.kept.entry(key).or_default();
        k.asking = Some(self.serial);
        k.asked_at = now;
        k.refreshing = fresh;
        Some(Ask {
            key,
            fresh,
            digest,
            serial: self.serial,
        })
    }

    /// An ask's answer. Whether it was still wanted: not one for a section
    /// that's gone, or changed, or been asked for again since.
    pub fn answered(&mut self, ask: &Ask, answer: Result<&Value, NoAnswer>, now: i64) -> bool {
        if self.get(ask.key).is_none_or(|s| s.digest != ask.digest) {
            return false;
        }
        let Some(k) = self
            .kept
            .get_mut(ask.key)
            .filter(|k| k.asking == Some(ask.serial))
        else {
            return false;
        };
        k.asking = None;
        k.refreshing = false;
        let answer = match answer {
            Ok(v) => v,
            Err(why) => {
                k.fails += 1;
                k.offline = why == NoAnswer::Offline;
                k.due = now + (RETRY_MS << (k.fails - 1).min(10)).min(RETRY_LATEST_MS);
                if let NoAnswer::Failed(why) = why {
                    k.error = Some(why);
                }
                return true;
            }
        };
        k.fails = 0;
        k.emptied = false;
        k.error = answer["error"]
            .as_str()
            .map(str::trim)
            .filter(|e| !e.is_empty())
            .map(str::to_owned);
        let read_at = answer["ageMs"].as_i64().map(|ms| now - ms.max(0));
        // The runner's started again since and it's failed there from the
        // first: what's here is the last there was.
        if k.error.is_none() || read_at.is_some() {
            k.rows = answer["rows"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(SectionRow::decode)
                .take(ROWS_KEPT)
                .collect();
            k.read_at = read_at.or(k.error.is_none().then_some(now));
        }
        let next = answer["nextMs"].as_i64().unwrap_or(RETRY_LATEST_MS);
        k.due = now + next.clamp(SOONEST_MS, LATEST_MS);
        true
    }

    /// Whether it has a heading: it's on, and has rows or something to say
    /// about why it hasn't.
    pub fn draws(&self, key: &str) -> bool {
        self.get(key).is_some() && self.kept.get(key).is_some_and(Kept::draws)
    }

    /// How many rows it has. None before it's been read.
    pub fn count(&self, key: &str) -> Option<usize> {
        self.kept
            .get(key)
            .filter(|k| k.read_at.is_some())
            .map(|k| k.rows.len())
    }

    /// The rows to draw, and how many more the line under them offers.
    pub fn shown(&self, key: &str) -> (&[SectionRow], usize) {
        let Some(k) = self.kept.get(key) else {
            return (&[], 0);
        };
        let (shown, more) = shown_tasks(k.rows.len(), k.all);
        (&k.rows[..shown], more)
    }

    /// Whether the line under its rows takes them back to the first few.
    pub fn offers_fewer(&self, key: &str) -> bool {
        self.kept
            .get(key)
            .is_some_and(|k| k.all && shown_tasks(k.rows.len(), false).1 > 0)
    }

    pub fn toggle_all(&mut self, key: &str) {
        if let Some(k) = self.kept.get_mut(key) {
            k.all = !k.all;
        }
    }

    pub fn refreshing(&self, key: &str) -> bool {
        self.kept.get(key).is_some_and(|k| k.refreshing)
    }

    /// The heading's mark after a read that failed: why, how old what's
    /// under it is, and that a click tries again.
    pub fn warning(&self, key: &str, now: i64) -> Option<String> {
        let k = self.kept.get(key)?;
        let why = k.error.as_deref()?.trim_end_matches('.');
        let old = match k.read_at {
            None => String::new(),
            Some(at) if k.rows.is_empty() => format!(" There was nothing in it {}.", age(at, now)),
            Some(at) => format!(" These rows are from {}.", age(at, now)),
        };
        Some(format!("Couldn't be read: {why}.{old} Click to try again."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const KEY: &str = "plugin.acme.reviews.waiting";
    const MIN: i64 = 60_000;

    fn list(digest: &str) -> Value {
        json!({ "sections": [
            { "key": KEY, "plugin": "acme.reviews", "digest": digest, "title": "Review requests", "icon": "arrow.triangle.pull", "everyMs": 300_000 },
        ] })
    }

    fn on() -> PluginSections {
        let mut s = PluginSections::default();
        s.set_on(PluginSection::decode(&list("d1")));
        s
    }

    fn rows(n: usize) -> Value {
        let rows: Vec<Value> = (0..n).map(|i| json!({ "title": format!("PR {i}"), "url": format!("https://github.com/acme/app/pull/{i}") })).collect();
        json!({ "rows": rows, "ageMs": 0, "nextMs": 5 * MIN })
    }

    fn ask(s: &mut PluginSections, now: i64) -> Ask {
        let mut asks = s.due(now, |_| true);
        assert_eq!(asks.len(), 1);
        asks.remove(0)
    }

    #[test]
    fn the_list_is_read_forgivingly() {
        assert!(PluginSection::decode(&json!({ "plugins": [] })).is_empty());
        let got = PluginSection::decode(&json!({ "sections": [
            { "key": "inbox", "title": "Not a plugin's" },
            { "key": "plugin.a b", "title": "No such key" },
            { "key": "plugin.a.b" },
            { "key": "plugin.a.b", "title": " Reviews ", "new": 1 },
            { "key": "plugin.a.b", "title": "Again" },
        ] }));
        assert_eq!(
            got.iter()
                .map(|s| (s.key, s.title, s.icon))
                .collect::<Vec<_>>(),
            [("plugin.a.b", "Reviews", PLUGIN_ICON)]
        );
    }

    #[test]
    fn only_so_many_words_are_kept_for_good() {
        let words = Words::new(2);
        let first = words.keep("a").unwrap();
        assert_eq!(words.keep(&"x".repeat(LONGEST + 1)), None);
        assert!(words.keep("b").is_some());
        for n in 0..1000 {
            assert_eq!(words.keep(&format!("icon.{n}")), None);
        }
        assert!(std::ptr::eq(words.keep("a").unwrap(), first), "one copy");
        assert_eq!(words.held.lock().unwrap().len(), 2);
    }

    #[test]
    fn a_new_section_goes_after_running_and_a_placed_one_stays() {
        let order = ["starred", "inbox", "running", "hibernating", "archived"];
        let two = with_plugin_sections(&order, ["plugin.a.b", "plugin.a.c"]);
        assert_eq!(
            two,
            [
                "starred",
                "inbox",
                "running",
                "plugin.a.b",
                "plugin.a.c",
                "hibernating",
                "archived"
            ]
        );
        let placed = ["plugin.a.b", "running", "starred"];
        assert_eq!(
            with_plugin_sections(&placed, ["plugin.a.b", "plugin.a.c"]),
            ["plugin.a.b", "running", "plugin.a.c", "starred"]
        );
    }

    #[test]
    fn its_asked_for_when_it_shows_and_again_when_the_runner_says() {
        let mut s = on();
        assert!(s.due(0, |_| false).is_empty());
        let first = ask(&mut s, 0);
        assert!(!s.draws(KEY));
        assert!(s.due(1_000, |_| true).is_empty(), "one at a time");
        assert!(s.answered(&first, Ok(&rows(2)), 1_000));
        assert!(s.draws(KEY));
        assert_eq!(s.count(KEY), Some(2));
        assert!(s.due(4 * MIN, |_| true).is_empty());
        assert_eq!(s.due(6 * MIN, |_| true).len(), 1);
    }

    #[test]
    fn nothing_in_it_is_no_section() {
        let mut s = on();
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(0)), 0);
        assert!(!s.draws(KEY));
        assert_eq!(s.count(KEY), Some(0));
    }

    #[test]
    fn a_failed_read_keeps_the_rows_and_says_why_and_how_old() {
        let mut s = on();
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(2)), 0);
        let second = ask(&mut s, 6 * MIN);
        // The runner's started again since, so it has no rows of its own.
        s.answered(
            &second,
            Ok(&json!({ "rows": [], "error": "gh isn't signed in.", "nextMs": 5 * MIN })),
            6 * MIN,
        );
        assert_eq!(s.count(KEY), Some(2));
        assert_eq!(
            s.warning(KEY, 12 * MIN).unwrap(),
            "Couldn't be read: gh isn't signed in. These rows are from 12 min ago. Click to try again."
        );
        let third = ask(&mut s, 12 * MIN);
        s.answered(&third, Ok(&rows(1)), 12 * MIN);
        assert_eq!(s.warning(KEY, 12 * MIN), None);
    }

    #[test]
    fn a_first_read_that_fails_has_a_heading() {
        let mut s = on();
        let first = ask(&mut s, 0);
        s.answered(
            &first,
            Ok(&json!({ "rows": [], "error": "no gh here", "nextMs": 60_000 })),
            0,
        );
        assert!(s.draws(KEY));
        assert_eq!(s.count(KEY), None);
        assert_eq!(
            s.warning(KEY, 0).unwrap(),
            "Couldn't be read: no gh here. Click to try again."
        );
    }

    #[test]
    fn one_thats_gone_or_changed_is_forgotten_and_its_answer_dropped() {
        let mut s = on();
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(2)), 0);
        let late = s.refresh(KEY, 1_000).unwrap();
        s.set_on(vec![]);
        assert!(!s.draws(KEY));
        s.set_on(PluginSection::decode(&list("d2")));
        assert!(!s.answered(&late, Ok(&rows(3)), 2_000));
        assert!(!s.draws(KEY));
        assert_eq!(s.due(2_000, |_| true).len(), 1, "asked for at once");
    }

    #[test]
    fn asking_backs_off_and_starts_again_once_connected() {
        let mut s = on();
        let first = ask(&mut s, 0);
        s.answered(&first, Err(NoAnswer::Offline), 0);
        assert!(!s.draws(KEY), "the app says it's not connected elsewhere");
        assert!(s.due(1_000, |_| true).is_empty());
        s.set_on(PluginSection::decode(&list("d1")));
        let second = ask(&mut s, 1_000);
        s.answered(&second, Err(NoAnswer::Failed("it timed out".into())), 1_000);
        assert!(s.draws(KEY));
        s.set_on(PluginSection::decode(&list("d1")));
        assert!(
            s.due(2_000, |_| true).is_empty(),
            "news of the list isn't a retry"
        );
        assert_eq!(s.due(1_000 + 2 * RETRY_MS, |_| true).len(), 1);
    }

    #[test]
    fn refresh_asks_now_and_only_the_last_ask_counts() {
        let mut s = on();
        let first = ask(&mut s, 0);
        let fresh = s.refresh(KEY, 10).unwrap();
        assert!(fresh.fresh && s.refreshing(KEY));
        assert_eq!(s.refresh(KEY, 20), None, "a second click does nothing");
        assert!(!s.answered(&first, Ok(&rows(1)), 30));
        assert!(s.refreshing(KEY));
        assert!(s.answered(&fresh, Ok(&rows(3)), 40));
        assert!(!s.refreshing(KEY));
        assert_eq!(s.count(KEY), Some(3));
    }

    #[test]
    fn signing_in_or_out_reads_again_at_once() {
        let with = |account: Option<i64>| {
            let mut v = list("d1");
            if let Some(account) = account {
                v["sections"][0]["account"] = account.into();
            }
            PluginSection::decode(&v)
        };
        let mut s = on();
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(2)), 0);
        s.set_on(with(None));
        assert!(s.due(1_000, |_| true).is_empty(), "it never said");
        s.set_on(with(Some(1)));
        let before = ask(&mut s, 1_000);
        s.set_on(with(Some(2)));
        let after = ask(&mut s, 1_100);
        assert!(!s.answered(&before, Ok(&rows(4)), 1_200));
        // Those rows were somebody else's to see. Its heading stays put.
        assert_eq!((s.count(KEY), s.shown(KEY).0.len()), (None, 0));
        assert!(s.draws(KEY));
        let out = json!({ "rows": [], "error": "Sign in to Tracker on its page in Plugins.", "nextMs": 60_000 });
        assert!(s.answered(&after, Ok(&out), 1_300));
        assert_eq!((s.count(KEY), s.shown(KEY).0.len()), (None, 0));
        assert!(s.draws(KEY));
        s.set_on(with(Some(2)));
        assert!(
            s.due(2_000, |_| true).is_empty(),
            "once each time it goes up"
        );
        s.set_on(with(Some(3)));
        let again = ask(&mut s, 2_100);
        assert!(s.answered(&again, Ok(&rows(3)), 2_200));
        assert_eq!(s.count(KEY), Some(3));
        // One with nothing to say isn't put there for it.
        s.set_on(with(Some(4)));
        let none = ask(&mut s, 2_300);
        assert!(s.answered(&none, Ok(&rows(0)), 2_400));
        assert!(!s.draws(KEY));
        s.set_on(with(Some(5)));
        assert!(!s.draws(KEY));
    }

    #[test]
    fn a_clock_put_back_or_an_answer_that_never_comes_doesnt_stop_it() {
        let mut s = on();
        let first = ask(&mut s, 100 * MIN);
        s.answered(&first, Ok(&rows(1)), 100 * MIN);
        ask(&mut s, 50 * MIN);
        assert!(s.due(51 * MIN, |_| true).is_empty());
        assert_eq!(s.due(56 * MIN, |_| true).len(), 1);
    }

    #[test]
    fn five_rows_then_the_rest_with_a_click() {
        let mut s = on();
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(80)), 0);
        let (shown, more) = s.shown(KEY);
        assert_eq!((shown.len(), more), (5, 45));
        s.toggle_all(KEY);
        assert_eq!(s.shown(KEY).0.len(), 50);
        assert!(s.offers_fewer(KEY));
        // Kept through the next read.
        let next = ask(&mut s, 6 * MIN);
        s.answered(&next, Ok(&rows(6)), 6 * MIN);
        assert_eq!(s.shown(KEY).0.len(), 6);
        assert!(!s.offers_fewer(KEY));
    }

    #[test]
    fn a_row_goes_to_a_page_or_a_thread_and_says_so() {
        let row = |v: Value| SectionRow::decode(&v).unwrap();
        let page = row(
            json!({ "title": "Fix it", "detail": "acme/app", "url": "https://github.com/acme/app/pull/7" }),
        );
        assert_eq!(
            page.tip(),
            "Fix it\nacme/app\nOpens github.com in your browser"
        );
        assert_eq!(
            row(json!({ "title": "x", "thread": "t1" })).goes,
            Goes::Thread("t1".into())
        );
        for v in [
            json!({ "title": "x" }),
            json!({ "title": "x", "url": "file:///etc/passwd" }),
            json!({ "title": "x", "url": "file:///etc/passwd", "thread": "t1" }),
            json!({ "title": "x", "url": "https://a.com", "thread": "t1" }),
        ] {
            assert_eq!(row(v).goes, Goes::Nowhere);
        }
        assert!(SectionRow::decode(&json!({ "title": " " })).is_none());
    }
}
