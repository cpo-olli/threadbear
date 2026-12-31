//! The panels plugins add that are in no thread
//! (docs/protocol/plugins.md, "A panel in no thread"): which there are
//! (`plugins.list`, `plugins.panelsUpdated`), what each shows, and when it's asked for again
//! (`plugins.readPanel`). There's one of each, whichever thread is open, so
//! nothing here knows of a thread. The runner decides what may run and when:
//! this only says when it was you who opened one. Drawn by the GPUI app's
//! `app_panels.rs`.

use crate::context_breakdown::age;
use crate::highlights::PanelItem;
use crate::plugin_sections::{is_plugin_key, NoAnswer};
use crate::plugin_sign_ins::SignIn;
use serde_json::Value;
use std::collections::HashMap;

const PANELS_KEPT: usize = 30;
const ROWS_KEPT: usize = 200;
/// Never asked for again sooner than this, whatever the runner says.
const SOONEST_MS: i64 = 5_000;
const LATEST_MS: i64 = 24 * 60 * 60_000;
/// After asking failed outright (not the read: the runner says when to try
/// that again), doubling each time.
const RETRY_MS: i64 = 15_000;
const RETRY_LATEST_MS: i64 = 30 * 60_000;
/// An ask with no answer after this is one that never will have.
const LOST_MS: i64 = 5 * 60_000;
/// How soon after its first answer one that goes is going because of it.
const LEAVES_MS: i64 = 5_000;

/// One there is now (`PluginsListResponse.panels`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AppPanel {
    /// `plugin.<plugin id>.<its id>`: the dock's id for it too.
    pub key: String,
    pub plugin: String,
    pub digest: String,
    pub title: String,
    /// A web page, rather than rows.
    pub page: bool,
    pub url: Option<String>,
    pub icon: Option<String>,
    pub picture: Option<String>,
    pub note: Option<String>,
    pub badge: Option<i64>,
    pub summary: Option<String>,
    /// It has a script to be asked for.
    pub reads: bool,
    /// The project it's for: none for one in no project.
    pub folder: Option<String>,
    pub folder_name: Option<String>,
    /// It waits for Start there, which lets it run these by itself.
    pub start: Option<Vec<String>>,
    /// Your opening it is that Start: an agent has worked there with Full access.
    pub opens: bool,
    /// What it said may not hold now.
    again: bool,
    /// Another once you've signed in or out: what it said was somebody else's.
    account: Option<i64>,
}

impl AppPanel {
    /// The ones in a `plugins.list` answer or a `plugins.panelsUpdated`: none
    /// from a runner with no such thing.
    pub fn decode(list: &Value) -> Vec<Self> {
        let mut out: Vec<Self> = Vec::new();
        for v in list["panels"].as_array().into_iter().flatten() {
            let text = |k: &str| {
                v[k].as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
            };
            let (Some(key), Some(title)) =
                (text("key").filter(|k| is_plugin_key(k)), text("title"))
            else {
                continue;
            };
            if out.len() == PANELS_KEPT || out.iter().any(|p| p.key == key) {
                continue;
            }
            out.push(Self {
                key,
                plugin: text("plugin").unwrap_or_default(),
                digest: text("digest").unwrap_or_default(),
                title,
                page: v["kind"].as_str() == Some("url"),
                url: text("url"),
                icon: text("icon"),
                picture: text("picture"),
                note: text("note"),
                badge: v["badge"].as_i64().filter(|n| *n > 0),
                summary: text("summary"),
                reads: v["everyMs"].is_number(),
                folder: text("folder"),
                folder_name: text("folderName"),
                // Whole and as they came: they're what a Start says yes to.
                start: v["start"].is_object().then(|| {
                    let commands = v["start"]["commands"].as_array();
                    let whole = |c: &Value| c.as_str().map(str::to_owned);
                    commands.into_iter().flatten().filter_map(whole).collect()
                }),
                opens: v["start"]["opens"].as_bool() == Some(true),
                again: v["again"].as_bool() == Some(true),
                account: v["account"].as_i64(),
            });
        }
        out
    }

    /// The project it's for, by name.
    pub fn place(&self) -> Option<&str> {
        self.folder_name.as_deref().or(self.folder.as_deref())
    }

    /// What it is and whose.
    pub fn name(&self) -> String {
        match self.place() {
            Some(place) => format!("{}, for {place}", self.title),
            None => self.title.clone(),
        }
    }

    /// Its button's tip: its name, and what it last said.
    pub fn tip(&self) -> String {
        let said = self.summary.as_ref().or(self.note.as_ref());
        [Some(self.name()), said.cloned()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join("\n")
    }
}

/// One ask under way: whose, at which version and where, and which ask it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ask {
    pub key: String,
    /// You've just opened it.
    pub opened: bool,
    /// You pressed Refresh.
    pub fresh: bool,
    folder: Option<String>,
    serial: u64,
}

/// A press of Start, for exactly what was on the screen, or your opening it
/// where that's one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Start {
    pub key: String,
    pub digest: String,
    pub folder: String,
    pub commands: Vec<String>,
    /// You opened it, and pressed nothing.
    pub opened: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
struct Kept {
    items: Vec<PanelItem>,
    /// When what it says was read, by this computer's clock.
    read_at: Option<i64>,
    error: Option<String>,
    /// The accounts of yours its read wanted and couldn't have.
    sign_in: Vec<SignIn>,
    /// It's old, and the runner reads it only for you: an agent there asks first.
    held: bool,
    /// You've opened it and the runner hasn't been told.
    opened: bool,
    asked_at: i64,
    due: i64,
    asking: Option<u64>,
    refreshing: bool,
    offline: bool,
    fails: u32,
    /// It's had nothing to show since it was opened, and going before this it
    /// never will have: none once it has.
    empty_till: Option<i64>,
    /// What it said may be somebody else's to see: gone if there's nothing newer.
    doubted: bool,
}

/// What a panel has in it.
#[derive(Clone, Debug, PartialEq)]
pub enum Shows<'a> {
    /// Nothing till you press Start: all it would run by itself.
    Start(&'a [String]),
    /// Being read for the first time.
    Reading(&'static str),
    Page(&'a str),
    Rows(&'a [PanelItem]),
    /// Nothing till you're signed in to these.
    SignIn(&'a [SignIn]),
    /// Why there's nothing, and what to do about it.
    Note(String, Offers),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Offers {
    Nothing,
    Refresh,
}

/// The line over what a panel shows, when there's something to say of it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Line<'a> {
    /// A page whose count waits for Start.
    Start(&'a [String]),
    Say(String, Offers),
}

#[derive(Debug, Default)]
pub struct AppPanels {
    on: Vec<AppPanel>,
    kept: HashMap<String, Kept>,
    starting: Vec<String>,
    serial: u64,
}

impl AppPanels {
    pub fn on(&self) -> &[AppPanel] {
        &self.on
    }

    pub fn get(&self, key: &str) -> Option<&AppPanel> {
        self.on.iter().find(|p| p.key == key)
    }

    /// One plugin's.
    pub fn of_plugin(&self, plugin: &str) -> Option<&AppPanel> {
        self.on.iter().find(|p| p.plugin == plugin)
    }

    /// The ones that aren't in `on` and had nothing to show since they were
    /// opened: that was the answer to opening them, so they close.
    pub fn leaving(&self, on: &[AppPanel], now: i64) -> Vec<String> {
        self.kept
            .iter()
            .filter(|(_, k)| k.empty_till.is_some_and(|till| now <= till))
            .filter(|(key, _)| !on.iter().any(|p| p.key == **key))
            .map(|(key, _)| key.clone())
            .collect()
    }

    /// The ones there are now. Whether anything of them is new.
    pub fn set_on(&mut self, mut on: Vec<AppPanel>) -> bool {
        for k in self.kept.values_mut().filter(|k| k.offline) {
            k.offline = false;
            k.fails = 0;
            k.due = 0;
        }
        for new in &mut on {
            let Some(had) = self.on.iter().find(|p| p.key == new.key) else {
                continue;
            };
            let same_place = had.folder == new.folder;
            let same_account = had.account == new.account;
            // Its port isn't known again yet (the runner's restarted): the
            // page that's up stays up till it is.
            let same = same_place && same_account;
            if new.url.is_none() && new.page && same && new.start.is_none() {
                new.url.clone_from(&had.url);
            }
            if !same_place {
                self.kept.remove(&new.key);
            } else if had.digest != new.digest
                || had.start.is_some() != new.start.is_some()
                || (new.again && !had.again)
                || !same_account
            {
                if let Some(k) = self.kept.get_mut(&new.key) {
                    k.due = 0;
                    k.asking = None;
                    k.refreshing = false;
                    k.doubted |= new.again;
                    // Signed in or out, none of it is yours to see now. After a
                    // press it keeps what it had till the answer.
                    if !same_account {
                        *k = Kept {
                            opened: k.opened,
                            empty_till: k.empty_till,
                            ..Kept::default()
                        };
                    }
                }
            }
        }
        if on == self.on {
            return false;
        }
        self.kept.retain(|key, _| on.iter().any(|p| p.key == *key));
        self.starting
            .retain(|key| on.iter().any(|p| p.key == *key && p.start.is_some()));
        self.on = on;
        true
    }

    /// You opened it, from its button: read even while an agent there asks first.
    pub fn opened(&mut self, key: &str) {
        if self.get(key).is_some_and(|p| p.reads) {
            let k = self.kept.entry(key.to_owned()).or_default();
            k.opened = true;
            k.due = 0;
            k.empty_till = Some(i64::MAX);
            if k.doubted {
                k.items.clear();
                k.read_at = None;
            }
            // One under way was asked for as something else.
            k.asking = None;
        }
    }

    /// What to ask for now: those on show that are due, each marked as asked.
    pub fn due(&mut self, now: i64, showing: impl Fn(&str) -> bool) -> Vec<Ask> {
        let keys: Vec<String> = self
            .on
            .iter()
            .filter(|p| p.reads && p.start.is_none() && showing(&p.key))
            .filter(|p| {
                self.kept.get(&p.key).is_none_or(|k| {
                    // A clock put back since would otherwise wait it out.
                    let back = now < k.asked_at;
                    match k.asking {
                        Some(_) => back || now - k.asked_at > LOST_MS,
                        None => back || now >= k.due,
                    }
                })
            })
            .map(|p| p.key.clone())
            .collect();
        keys.into_iter()
            .filter_map(|key| self.ask(&key, false, now))
            .collect()
    }

    /// Refresh: read now. None while one's under way.
    pub fn refresh(&mut self, key: &str, now: i64) -> Option<Ask> {
        if self.refreshing(key) || self.get(key).is_none_or(|p| !p.reads || p.start.is_some()) {
            return None;
        }
        self.ask(key, true, now)
    }

    fn ask(&mut self, key: &str, fresh: bool, now: i64) -> Option<Ask> {
        let folder = self.get(key)?.folder.clone();
        self.serial += 1;
        let first = !self.kept.contains_key(key);
        let k = self.kept.entry(key.to_owned()).or_default();
        if first {
            k.empty_till = Some(i64::MAX);
        }
        k.asking = Some(self.serial);
        k.asked_at = now;
        k.refreshing = fresh;
        Some(Ask {
            key: key.to_owned(),
            opened: std::mem::take(&mut k.opened),
            fresh,
            folder,
            serial: self.serial,
        })
    }

    /// An ask's answer. Whether it was still wanted.
    pub fn answered(&mut self, ask: &Ask, answer: Result<&Value, NoAnswer>, now: i64) -> bool {
        if self.get(&ask.key).is_none_or(|p| p.folder != ask.folder) {
            return false;
        }
        let Some(k) = self
            .kept
            .get_mut(&ask.key)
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
                // Still yours to have it read for, once it can be asked.
                k.opened |= ask.opened;
                if let NoAnswer::Failed(why) = why {
                    k.error = Some(why);
                }
                return true;
            }
        };
        k.fails = 0;
        k.held = answer["held"].as_bool() == Some(true);
        k.error = answer["error"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        k.sign_in = SignIn::decode_list(answer, "signIn");
        let read_at = answer["ageMs"].as_i64().map(|ms| now - ms.max(0));
        // The runner's started again since, and it's failed there from the
        // first, or can't be read yet: what's here is the last there was.
        if read_at.is_some() || k.doubted {
            k.doubted = false;
            k.items = answer["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(item)
                .take(ROWS_KEPT)
                .collect();
            k.read_at = read_at;
        }
        k.empty_till = (k.empty_till.is_some() && k.items.is_empty()).then_some(now + LEAVES_MS);
        let next = answer["nextMs"].as_i64().unwrap_or(RETRY_LATEST_MS);
        k.due = now + next.clamp(SOONEST_MS, LATEST_MS);
        true
    }

    /// Start, pressed: what to send. None when it isn't waiting for one, or
    /// one's on its way.
    pub fn start(&mut self, key: &str) -> Option<Start> {
        self.begin(key, false)
    }

    /// You opened it: the Start to send, where opening it is one.
    pub fn start_opened(&mut self, key: &str) -> Option<Start> {
        self.get(key).filter(|p| p.opens)?;
        self.begin(key, true)
    }

    fn begin(&mut self, key: &str, opened: bool) -> Option<Start> {
        if self.starting(key) {
            return None;
        }
        let p = self.get(key)?;
        let start = Start {
            key: key.to_owned(),
            digest: p.digest.clone(),
            folder: p.folder.clone()?,
            commands: p.start.clone()?,
            opened,
        };
        self.starting.push(key.to_owned());
        Some(start)
    }

    /// Its answer, with the list there is now if it took.
    pub fn started(&mut self, key: &str, list: Option<&Value>) {
        self.starting.retain(|k| k != key);
        if let Some(list) = list {
            self.set_on(AppPanel::decode(list));
            // It was you who asked for it.
            self.opened(key);
        }
    }

    pub fn starting(&self, key: &str) -> bool {
        self.starting.iter().any(|k| k == key)
    }

    pub fn refreshing(&self, key: &str) -> bool {
        self.kept.get(key).is_some_and(|k| k.refreshing)
    }

    /// What's in it now.
    pub fn shows(&self, key: &str) -> Shows<'_> {
        let Some(p) = self.get(key) else {
            return Shows::Note("Nothing to show here now.".to_owned(), Offers::Nothing);
        };
        if let Some(url) = p.url.as_deref().filter(|_| p.page) {
            return Shows::Page(url);
        }
        let reading = if p.page {
            "Looking for its page\u{2026}"
        } else {
            "Loading\u{2026}"
        };
        if let Some(commands) = &p.start {
            // On its way with nothing pressed, there's nothing to press.
            if p.opens && self.starting(key) {
                return Shows::Reading(reading);
            }
            return Shows::Start(commands);
        }
        let k = self.kept.get(key);
        if let Some(k) = k.filter(|k| !k.items.is_empty()) {
            return Shows::Rows(&k.items);
        }
        let Some(k) = k else {
            return Shows::Reading(reading);
        };
        if !k.sign_in.is_empty() {
            return Shows::SignIn(&k.sign_in);
        }
        if let Some(why) = &k.error {
            return Shows::Note(
                format!("Couldn't be read: {}.", why.trim_end_matches('.')),
                Offers::Refresh,
            );
        }
        if k.held && k.read_at.is_none() {
            return Shows::Note(waits(p), Offers::Refresh);
        }
        if k.read_at.is_some() && !p.page {
            return Shows::Note("Nothing to show just now.".to_owned(), Offers::Nothing);
        }
        Shows::Reading(reading)
    }

    /// What to say over it.
    pub fn line(&self, key: &str, now: i64) -> Option<Line<'_>> {
        let p = self.get(key)?;
        let shows = self.shows(key);
        if let Shows::Page(_) = shows {
            // As in `shows`: with that on its way there's nothing to press.
            let coming = p.opens && self.starting(key);
            if let Some(commands) = p.start.as_ref().filter(|_| !coming) {
                return Some(Line::Start(commands));
            }
        }
        let k = self.kept.get(key)?;
        // With one to sign in to, its card says why.
        if !k.sign_in.is_empty() || !matches!(shows, Shows::Rows(_)) {
            return None;
        }
        let from = age(k.read_at?, now);
        if let Some(why) = &k.error {
            return Some(Line::Say(
                format!(
                    "Couldn't be read: {}. These rows are from {from}.",
                    why.trim_end_matches('.')
                ),
                Offers::Refresh,
            ));
        }
        k.held.then(|| {
            Line::Say(
                format!("These rows are from {from}. {}", waits(p)),
                Offers::Refresh,
            )
        })
    }

    /// The accounts it wants you signed in to, whatever else it shows.
    pub fn wants(&self, key: &str) -> &[SignIn] {
        self.kept.get(key).map_or(&[], |k| &k.sign_in)
    }

    /// The rows it has, for a script.
    pub fn rows(&self, key: &str) -> &[PanelItem] {
        self.kept.get(key).map_or(&[], |k| &k.items)
    }
}

fn waits(p: &AppPanel) -> String {
    format!(
        "An agent in {} asks before it runs things, so this is read only when you ask.",
        p.place().unwrap_or("its project")
    )
}

/// A row as a panel's list draws it.
fn item(v: &Value) -> Option<PanelItem> {
    let item: PanelItem = serde_json::from_value(v.clone()).ok()?;
    (!item.title.trim().is_empty()).then_some(item)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const KEY: &str = "plugin.stats.tube";
    const MIN: i64 = 60_000;

    fn panel(over: Value) -> Value {
        let mut v = json!({ "key": KEY, "plugin": "stats", "digest": "d1", "kind": "list", "title": "YouTube comments", "everyMs": 5 * MIN, "folder": "/dev/northwind", "folderName": "northwind" });
        for (k, x) in over.as_object().unwrap() {
            v[k] = x.clone();
        }
        v
    }

    fn list(over: Value) -> Vec<AppPanel> {
        AppPanel::decode(&json!({ "panels": [panel(over)] }))
    }

    fn with(over: Value) -> AppPanels {
        let mut s = AppPanels::default();
        s.set_on(list(over));
        s
    }

    fn ask(s: &mut AppPanels, now: i64) -> Ask {
        let mut asks = s.due(now, |_| true);
        assert_eq!(asks.len(), 1);
        asks.remove(0)
    }

    fn rows(n: usize) -> Value {
        let items: Vec<Value> = (0..n)
            .map(|i| json!({ "title": format!("Comment {i}") }))
            .collect();
        json!({ "items": items, "ageMs": 0, "nextMs": 5 * MIN })
    }

    fn tracker() -> Value {
        json!([{ "plugin": "stats", "name": "tracker", "title": "Tracker", "hosts": ["api.tracker.example"], "how": "key", "key": "k1", "state": "out" }])
    }

    #[test]
    fn the_list_is_read_forgivingly() {
        assert!(AppPanel::decode(&json!({ "plugins": [] })).is_empty());
        let got = AppPanel::decode(&json!({ "panels": [
            { "key": "threadbear.highlights", "title": "Not a plugin's" },
            { "key": "plugin.a.b" },
            { "key": "plugin.a.b", "title": " Site ", "kind": "url", "url": "https://a.com", "badge": 0, "later": 1 },
            { "key": "plugin.a.b", "title": "Again" },
            { "key": "plugin.a.c", "title": "New", "kind": "hologram", "start": {} },
        ] }));
        let of: Vec<_> = got
            .iter()
            .map(|p| (p.title.as_str(), p.page, p.badge, p.start.as_deref()))
            .collect();
        let none: &[String] = &[];
        assert_eq!(
            of,
            [("Site", true, None, None), ("New", false, None, Some(none))]
        );
    }

    #[test]
    fn its_button_says_what_it_is_whose_and_what_it_last_said() {
        let of = |over: Value| list(over)[0].tip();
        assert_eq!(of(json!({})), "YouTube comments, for northwind");
        assert_eq!(
            of(json!({ "summary": "3 new", "note": "Yours" })),
            "YouTube comments, for northwind\n3 new"
        );
        assert_eq!(
            of(json!({ "folder": null, "folderName": null })),
            "YouTube comments"
        );
    }

    #[test]
    fn nothing_is_asked_before_start_and_the_commands_go_back_as_shown() {
        let mut s = with(json!({ "start": { "commands": ["node a.mjs", " b "] } }));
        assert!(s.due(0, |_| true).is_empty());
        assert_eq!(s.refresh(KEY, 0), None);
        let said = ["node a.mjs".to_owned(), " b ".to_owned()];
        assert_eq!(s.shows(KEY), Shows::Start(&said));
        let start = s.start(KEY).unwrap();
        assert_eq!(
            (
                start.digest.as_str(),
                start.folder.as_str(),
                &start.commands[..]
            ),
            ("d1", "/dev/northwind", &said[..])
        );
        assert!(s.starting(KEY));
        assert_eq!(s.start(KEY), None, "a second press does nothing");
        // Refused: it's there to press again.
        s.started(KEY, None);
        assert!(!s.starting(KEY));
        assert!(matches!(s.shows(KEY), Shows::Start(_)));
        s.start(KEY).unwrap();
        s.started(KEY, Some(&json!({ "panels": [panel(json!({}))] })));
        assert!(!s.starting(KEY));
        assert_eq!(s.shows(KEY), Shows::Reading("Loading\u{2026}"));
        assert!(ask(&mut s, 0).opened, "a Start is you asking for it");
    }

    #[test]
    fn opening_it_is_its_start_where_the_runner_says_so() {
        let run = ["node stats.mjs".to_owned()];
        let waits = |more: Value| {
            let mut start = json!({ "commands": run });
            start
                .as_object_mut()
                .unwrap()
                .extend(more.as_object().unwrap().clone());
            json!({ "start": start })
        };
        // Not said, or by an older runner: opening it is only that.
        let mut s = with(waits(json!({})));
        assert_eq!(s.start_opened(KEY), None);
        assert_eq!(s.shows(KEY), Shows::Start(&run));
        assert!(!s.start(KEY).unwrap().opened);

        let mut s = with(waits(json!({ "opens": true })));
        // Open since before a restart, or opened by an agent, it still has one to press.
        assert_eq!(s.shows(KEY), Shows::Start(&run));
        s.opened(KEY);
        let start = s.start_opened(KEY).unwrap();
        assert!(start.opened);
        assert_eq!(start.commands, run);
        assert_eq!(s.shows(KEY), Shows::Reading("Loading\u{2026}"));
        assert_eq!(s.start_opened(KEY), None, "once");
        // Refused, as an agent that asks first turned up: it's there to press.
        s.started(KEY, None);
        s.set_on(list(waits(json!({}))));
        assert_eq!(s.shows(KEY), Shows::Start(&run));
        // Started, there's nothing to send.
        let mut s = with(json!({}));
        assert_eq!(s.start_opened(KEY), None);
    }

    #[test]
    fn a_page_that_opening_starts_has_no_line_over_it_once_you_have() {
        let run = ["node stats.mjs".to_owned()];
        let page = |start: Value| json!({ "kind": "url", "url": "http://localhost:6427/", "start": start });
        let mut s = with(page(json!({ "commands": run, "opens": true })));
        // Open from before a restart, or an agent opened it: its count hasn't begun.
        assert_eq!(s.line(KEY, 0), Some(Line::Start(&run)));
        s.start_opened(KEY).unwrap();
        assert_eq!(s.shows(KEY), Shows::Page("http://localhost:6427/"));
        assert_eq!(s.line(KEY, 0), None);
        // Refused: it's there to press.
        s.started(KEY, None);
        assert_eq!(s.line(KEY, 0), Some(Line::Start(&run)));
        // Where opening it isn't one, it stays while a press is on its way.
        let mut s = with(page(json!({ "commands": run })));
        s.start(KEY).unwrap();
        assert_eq!(s.line(KEY, 0), Some(Line::Start(&run)));
    }

    #[test]
    fn started_in_a_thread_it_stops_asking_for_one_here() {
        let mut s = with(json!({ "start": { "commands": ["a"] } }));
        assert!(s.set_on(list(json!({}))));
        assert!(!ask(&mut s, 0).opened);
        assert!(!s.set_on(list(json!({}))), "nothing new");
    }

    #[test]
    fn only_your_opening_it_says_so_and_once() {
        let mut s = with(json!({}));
        let first = ask(&mut s, 0);
        assert!(!first.opened, "one put back at launch, or an agent's");
        // Opened while that was going: asked again, as yours.
        s.opened(KEY);
        let second = ask(&mut s, 10);
        assert!(second.opened);
        assert!(!s.answered(&first, Ok(&rows(1)), 20));
        // Not told while the runner was away: still yours.
        assert!(s.answered(&second, Err(NoAnswer::Offline), 20));
        s.set_on(list(json!({})));
        let third = ask(&mut s, 30);
        assert!(third.opened);
        assert!(s.answered(&third, Ok(&rows(2)), 40));
        assert!(s.due(MIN, |_| true).is_empty());
        assert!(!ask(&mut s, 6 * MIN).opened);
        // One with nothing to read isn't asked for.
        let mut page =
            with(json!({ "kind": "url", "url": "http://localhost:1/", "everyMs": null }));
        page.opened(KEY);
        assert!(page.due(0, |_| true).is_empty());
    }

    #[test]
    fn a_failed_read_keeps_its_rows_and_says_why() {
        let mut s = with(json!({}));
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(2)), 0);
        assert_eq!(s.line(KEY, 0), None);
        let second = s.refresh(KEY, 5 * MIN).unwrap();
        assert!(second.fresh && s.refreshing(KEY));
        assert_eq!(s.refresh(KEY, 5 * MIN), None);
        // The runner's started again since, so it has no rows of its own.
        s.answered(
            &second,
            Ok(&json!({ "items": [], "error": "it took too long.", "nextMs": 5 * MIN })),
            5 * MIN,
        );
        assert!(matches!(s.shows(KEY), Shows::Rows(r) if r.len() == 2));
        assert_eq!(
            s.line(KEY, 5 * MIN),
            Some(Line::Say(
                "Couldn't be read: it took too long. These rows are from 5 min ago.".to_owned(),
                Offers::Refresh
            ))
        );
        let third = ask(&mut s, 11 * MIN);
        s.answered(&third, Ok(&rows(0)), 11 * MIN);
        assert_eq!(
            s.shows(KEY),
            Shows::Note("Nothing to show just now.".to_owned(), Offers::Nothing)
        );
    }

    #[test]
    fn one_that_waits_for_you_says_why() {
        let mut s = with(json!({}));
        let held = |age: Option<i64>, n: usize| {
            let mut v = rows(n);
            v["ageMs"] = json!(age);
            v["held"] = json!(true);
            v["nextMs"] = json!(15_000);
            v
        };
        let why =
            "An agent in northwind asks before it runs things, so this is read only when you ask.";
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&held(None, 0)), 0);
        assert_eq!(s.shows(KEY), Shows::Note(why.to_owned(), Offers::Refresh));
        let second = ask(&mut s, 15_000);
        s.answered(&second, Ok(&held(Some(12 * MIN), 1)), 15_000);
        assert_eq!(
            s.line(KEY, 15_000),
            Some(Line::Say(
                format!("These rows are from 12 min ago. {why}"),
                Offers::Refresh
            ))
        );
    }

    #[test]
    fn a_page_opens_before_start_and_stays_while_its_port_is_looked_for() {
        let page = |over: Value| {
            let mut v = json!({ "kind": "url", "url": "http://localhost:6427/" });
            for (k, x) in over.as_object().unwrap() {
                v[k] = x.clone();
            }
            v
        };
        let mut s = with(page(json!({ "start": { "commands": ["a"] } })));
        let run = ["a".to_owned()];
        assert_eq!(s.shows(KEY), Shows::Page("http://localhost:6427/"));
        assert_eq!(s.line(KEY, 0), Some(Line::Start(&run)));
        s.set_on(list(page(json!({}))));
        assert_eq!(s.line(KEY, 0), None);
        s.set_on(list(page(json!({ "url": null }))));
        assert_eq!(s.shows(KEY), Shows::Page("http://localhost:6427/"));
        // So it is once you've signed in as somebody else.
        let mut other = with(page(json!({})));
        other.set_on(list(page(json!({ "url": null, "account": 1 }))));
        assert_eq!(
            other.shows(KEY),
            Shows::Reading("Looking for its page\u{2026}")
        );
        // In another project it's another page.
        s.set_on(list(page(json!({ "url": null, "folder": "/dev/other" }))));
        assert_eq!(s.shows(KEY), Shows::Reading("Looking for its page\u{2026}"));
        let first = ask(&mut s, 0);
        s.answered(
            &first,
            Ok(&json!({ "items": [], "error": "no", "nextMs": 1 })),
            0,
        );
        assert_eq!(
            s.shows(KEY),
            Shows::Note("Couldn't be read: no.".to_owned(), Offers::Refresh)
        );
    }

    #[test]
    fn a_new_version_keeps_the_rows_and_another_project_doesnt() {
        let mut s = with(json!({}));
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(2)), 0);
        // A new count changes nothing about when.
        s.set_on(list(json!({ "badge": 4 })));
        assert!(s.due(1_000, |_| true).is_empty());
        s.set_on(list(json!({ "digest": "d2" })));
        assert_eq!(s.rows(KEY).len(), 2);
        let second = ask(&mut s, 1_000);
        s.answered(&second, Ok(&rows(1)), 1_000);
        // Its command was pressed, or you signed in: once, however long it says so.
        s.set_on(list(json!({ "digest": "d2", "again": true })));
        let third = ask(&mut s, 2_000);
        s.answered(&third, Ok(&rows(1)), 2_000);
        s.set_on(list(json!({ "digest": "d2", "again": true, "badge": 9 })));
        assert!(s.due(3_000, |_| true).is_empty());
        s.set_on(list(json!({ "digest": "d2", "folder": "/dev/other" })));
        assert!(s.rows(KEY).is_empty());
        let late = ask(&mut s, 4_000);
        s.set_on(vec![]);
        assert!(!s.answered(&late, Ok(&rows(1)), 5_000));
    }

    #[test]
    fn it_says_what_to_sign_in_to() {
        let mut s = with(json!({}));
        let first = ask(&mut s, 0);
        let wants = json!({ "items": [], "error": "Sign in to fill this.", "signIn": tracker(), "nextMs": MIN });
        s.answered(&first, Ok(&wants), 0);
        let titles = |of: &[SignIn]| of.iter().map(|s| s.title.clone()).collect::<Vec<_>>();
        assert!(matches!(s.shows(KEY), Shows::SignIn(of) if titles(of) == ["Tracker"]));
        // Over rows it still has, the card says why with no line of its own.
        s.set_on(list(json!({ "again": true })));
        let second = ask(&mut s, 1_000);
        let mut some = wants.clone();
        some["items"] = rows(1)["items"].clone();
        some["ageMs"] = json!(MIN);
        s.answered(&second, Ok(&some), 1_000);
        assert!(matches!(s.shows(KEY), Shows::Rows(_)));
        assert_eq!(titles(s.wants(KEY)), ["Tracker"]);
        assert_eq!(s.line(KEY, 1_000), None);
        // Signed in, so it's read again and wants nothing.
        s.set_on(list(json!({})));
        s.set_on(list(json!({ "again": true })));
        let third = ask(&mut s, 2_000);
        s.answered(&third, Ok(&rows(2)), 2_000);
        assert!(s.wants(KEY).is_empty());
    }

    #[test]
    fn a_row_needs_a_title_and_asking_backs_off() {
        let mut s = with(json!({}));
        let first = ask(&mut s, 0);
        let row = json!({ "items": [{ "title": "x" }, { "title": " " }], "ageMs": 0, "nextMs": 0 });
        s.answered(&first, Ok(&row), 0);
        assert_eq!(s.rows(KEY).len(), 1);
        assert!(s.due(SOONEST_MS - 1, |_| true).is_empty());
        let second = ask(&mut s, SOONEST_MS);
        s.answered(&second, Err(NoAnswer::Failed("it timed out".into())), 0);
        let third = ask(&mut s, RETRY_MS);
        s.answered(&third, Err(NoAnswer::Failed("it timed out".into())), 0);
        assert!(s.due(RETRY_MS, |_| true).is_empty());
        // A clock put back doesn't stop it.
        assert_eq!(s.due(-1, |_| true).len(), 1);
        assert!(s.due(0, |_| true).is_empty());
        assert_eq!(s.due(LOST_MS + 1, |_| true).len(), 1);
    }

    #[test]
    fn one_that_goes_before_it_had_anything_to_show_closes() {
        let gone = |s: &AppPanels, now: i64| s.leaving(&[], now);
        // Asked for, and gone before the answer.
        let mut s = with(json!({}));
        assert!(gone(&s, 0).is_empty(), "never opened");
        s.opened(KEY);
        let first = ask(&mut s, 0);
        assert_eq!(gone(&s, 60_000), [KEY]);
        // Answered with nothing, and gone just after for it.
        s.answered(&first, Ok(&rows(0)), 1_000);
        assert_eq!(gone(&s, 2_000), [KEY]);
        assert!(s.leaving(&list(json!({})), 2_000).is_empty(), "still there");
        // Any later, it's its plugin that's gone: open again when that's back.
        assert!(gone(&s, 60_000).is_empty());
        // One with rows only steps aside.
        s.opened(KEY);
        let next = ask(&mut s, 60_000);
        s.answered(&next, Ok(&rows(2)), 60_000);
        assert!(gone(&s, 60_001).is_empty());
    }

    #[test]
    fn rows_from_before_you_signed_out_go() {
        let count = json!({ "badge": 2, "summary": "2 new" });
        let mut s = with(count.clone());
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(2)), 0);
        // What was on its way was somebody else's too.
        let before = ask(&mut s, 5 * MIN);
        s.set_on(list(json!({ "again": true, "account": 1 })));
        assert_eq!(s.rows(KEY).len(), 0);
        assert!(!s.answered(&before, Ok(&rows(2)), 5 * MIN));
        let next = ask(&mut s, 1);
        s.answered(
            &next,
            Ok(&json!({ "items": [], "signIn": tracker(), "nextMs": MIN })),
            1,
        );
        assert!(matches!(s.shows(KEY), Shows::SignIn(_)));
        // Signed in as somebody else before it was asked: neither has a count.
        s.set_on(list(json!({ "account": 2 })));
        let next = ask(&mut s, 2);
        s.answered(&next, Ok(&rows(2)), 2);
        assert_eq!(s.rows(KEY).len(), 2);
        s.set_on(list(json!({ "account": 3 })));
        assert_eq!(s.shows(KEY), Shows::Reading("Loading\u{2026}"));

        // Pressed, it keeps them till the answer, whatever that is.
        let mut s = with(count.clone());
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(2)), 0);
        let mut pressed = count;
        pressed["again"] = json!(true);
        s.set_on(list(pressed));
        assert_eq!(s.rows(KEY).len(), 2);
        let next = ask(&mut s, 1);
        s.answered(&next, Ok(&json!({ "items": [], "nextMs": MIN })), 1);
        assert_eq!(s.rows(KEY).len(), 0);

        // Closed at the time, it opens on none of them.
        let mut s = with(json!({}));
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(2)), 0);
        s.set_on(list(json!({ "again": true })));
        s.opened(KEY);
        assert_eq!(s.rows(KEY).len(), 0);
    }

    #[test]
    fn a_list_it_already_has_changes_nothing() {
        let mut s = with(json!({ "badge": 1 }));
        let first = ask(&mut s, 0);
        s.answered(&first, Ok(&rows(1)), 0);
        assert!(!s.set_on(list(json!({ "badge": 1 }))));
        assert!(s.due(1, |_| true).is_empty());
        assert_eq!(s.rows(KEY).len(), 1);
    }
}
