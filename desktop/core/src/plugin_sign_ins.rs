//! The accounts of yours a plugin uses
//! (docs/protocol/plugins.md, "Signing in"): what the runner says of each, and every word about one on the
//! plugin's page, in its panel and on the sheet a key is pasted into. The
//! views are gpui/src/plugins_page/sign_in.rs.
//!
//! What's kept is never here: a key you paste goes from its field to
//! `plugins.signIn`, and the runner sends none back. Titles, hosts and
//! problems are strangers' words, so they come in through `words` and
//! `exact` like the rest of what a plugin says.
use crate::plugins_page::{exact, string, words};
use serde_json::{json, Value};

/// While its page is open in your browser.
pub const FINISH: &str = "Finish signing in in your browser.";
/// In the field.
pub const PASTE: &str = "Paste your key";
/// The button, with nothing pasted yet.
pub const PASTE_FIRST: &str = "Paste your key first";
/// Where the browser would be sent isn't a plain https page.
const NOT_A_PAGE: &str = "Its page to sign in on isn't a web page Threadbear can open.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum How {
    /// One you paste.
    Key,
    Browser,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Out,
    /// Its page is open in your browser.
    Going,
    In,
    /// The site stopped taking it.
    Refused,
}

impl State {
    /// For a dump, as the runner says it.
    pub fn name(self) -> &'static str {
        match self {
            Self::Out => "out",
            Self::Going => "going",
            Self::In => "in",
            Self::Refused => "refused",
        }
    }
}

/// `PluginSignIn`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignIn {
    /// Raw, to send back.
    pub plugin: String,
    /// Its script's name for it. Raw, to send back.
    pub name: String,
    /// What you agreed to, by its key in `reach`: no secret. Raw, to send back.
    key: String,
    pub title: String,
    /// Where it's sent.
    pub hosts: Vec<String>,
    pub how: How,
    /// The page to make a key on. Raw, to open.
    at: Option<String>,
    pub state: State,
    since: Option<i64>,
    /// Why the last try in the browser came to nothing.
    pub problem: Option<String>,
}

impl SignIn {
    /// None for one with a part missing, or a way in this build doesn't know:
    /// it couldn't be signed in to from here.
    fn decode(v: &Value) -> Option<Self> {
        let name = string(v, "name")?;
        let hosts: Vec<String> = v["hosts"]
            .as_array()?
            .iter()
            .filter_map(Value::as_str)
            .map(exact)
            .collect();
        if hosts.is_empty() {
            return None;
        }
        Some(Self {
            plugin: string(v, "plugin")?,
            key: string(v, "key")?,
            title: words(v, "title").unwrap_or_else(|| exact(&name)),
            hosts,
            how: match v["how"].as_str()? {
                "key" => How::Key,
                "browser" => How::Browser,
                _ => return None,
            },
            at: string(v, "at"),
            state: match v["state"].as_str() {
                Some("going") => State::Going,
                Some("in") => State::In,
                Some("refused") => State::Refused,
                _ => State::Out,
            },
            since: v["since"].as_i64(),
            problem: words(v, "problem"),
            name,
        })
    }

    /// `signIns` on a plugin, `signIn` on a panel's answer. None from a runner
    /// with no such thing.
    pub fn decode_list(v: &Value, key: &str) -> Vec<Self> {
        let of = v[key].as_array().into_iter().flatten();
        of.filter_map(Self::decode).collect()
    }

    /// Which one it is, across every plugin.
    pub fn id(&self) -> (String, String) {
        (self.plugin.clone(), self.name.clone())
    }

    /// Still the one that was on screen: the same account, sent to the same
    /// places.
    pub fn same(&self, other: &Self) -> bool {
        (&self.plugin, &self.name, &self.key) == (&other.plugin, &other.name, &other.key)
    }

    pub fn is_in(&self) -> bool {
        self.state == State::In
    }

    /// The top line of its card.
    pub fn heading(&self) -> String {
        match (self.state, self.how) {
            (State::Refused, How::Key) => {
                format!("{} didn't take your key. Sign in again.", self.title)
            }
            (State::Refused, How::Browser) => {
                format!("{} signed you out. Sign in again.", self.title)
            }
            _ => self.sheet_title(),
        }
    }

    /// Under it: what it's for, and where it goes. `plugin` is its name as
    /// the page has it.
    pub fn about(&self, plugin: &str) -> String {
        let hosts = self.hosts_said();
        match (self.state, self.how) {
            (State::Going, _) => FINISH.to_owned(),
            (_, How::Key) => {
                format!("{plugin} needs a key of yours. It's sent only to {hosts}.")
            }
            (_, How::Browser) => {
                format!("{plugin} needs your account. It's used only at {hosts}.")
            }
        }
    }

    /// The quiet line once you're in.
    pub fn signed_in(&self) -> String {
        format!("Signed in to {}", self.title)
    }

    pub fn sheet_title(&self) -> String {
        format!("Sign in to {}", self.title)
    }

    /// Under the field.
    pub fn sheet_words(&self) -> String {
        format!(
            "Threadbear keeps it on this computer and sends it only to {}. The plugin never sees it.",
            self.hosts_said()
        )
    }

    /// The link to where a key's made: its words, from the address and never
    /// the plugin's own, its tip, and the page.
    pub fn make_one(&self) -> Option<(String, String, &str)> {
        let at = self.at.as_deref().filter(|_| self.how == How::Key)?;
        Some((
            format!("Make one at {}", site(at)?),
            format!("Open {} in your browser", exact(at)),
            at,
        ))
    }

    pub fn sign_in_tip(&self) -> String {
        match self.how {
            How::Key => format!("Paste your key for {}", self.title),
            How::Browser => format!("Sign in to {} in your browser", self.title),
        }
    }

    pub fn again_tip(&self) -> String {
        format!("Open the page to sign in to {} again", self.title)
    }

    pub fn cancel_tip(&self) -> String {
        format!("Stop signing in to {}", self.title)
    }

    pub fn sign_out_tip(&self) -> String {
        let what = match self.how {
            How::Key => "your key",
            How::Browser => "your sign-in",
        };
        format!(
            "Forget {what} for {title} on this computer. {title} still has it until you remove it there",
            title = self.title
        )
    }

    /// `plugins.signIn`: with what was pasted, or for one in the browser.
    pub fn ask(&self, secret: Option<&str>) -> Value {
        let mut ask = json!({ "id": self.plugin, "name": self.name, "key": self.key });
        if let Some(secret) = secret {
            ask["secret"] = secret.into();
        }
        ask
    }

    /// `plugins.signOut`: also what ends one that's going.
    pub fn out(&self) -> Value {
        json!({ "id": self.plugin, "name": self.name })
    }

    /// Whether a read that failed did so for want of this one: its card says
    /// so better, and the runner keeps the words until the next read.
    fn explains(&self, why: &str) -> bool {
        let title = &self.title;
        [
            format!("signed in to {title}"),
            format!("signed out of {title}"),
            format!("Sign in to {title}"),
        ]
        .iter()
        .any(|said| why.contains(said.as_str()))
            || (self.hosts.iter()).any(|h| why.contains(&format!("{h} didn't take its sign-in")))
    }

    /// "a.example", "a.example and b.example".
    fn hosts_said(&self) -> String {
        match self.hosts.as_slice() {
            [rest @ .., last] if !rest.is_empty() => format!("{} and {last}", rest.join(", ")),
            of => of.concat(),
        }
    }
}

/// Whether any of `of` is why a read failed with `why`.
pub(crate) fn explained(of: &[SignIn], why: &str) -> bool {
    of.iter().any(|s| s.explains(why))
}

/// The page to open from `plugins.signIn`'s answer, for one in the browser.
/// No page once you've been to it: it's being finished. Or why what came
/// can't be opened.
pub fn page_to_open(answer: &Value) -> Result<Option<&str>, &'static str> {
    match answer.get("url") {
        None | Some(Value::Null) => Ok(None),
        Some(url) => {
            let url = url.as_str().filter(|url| site(url).is_some());
            url.map(Some).ok_or(NOT_A_PAGE)
        }
    }
}

/// The site a web page is on, as a browser would read the address. None for
/// anything but a plain https one, and for one that could be read two ways:
/// a name before an `@`, a backslash, a letter that only looks like another.
fn site(address: &str) -> Option<String> {
    let rest = address.strip_prefix("https://")?;
    let site = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let (host, port) = site.split_once(':').unwrap_or((site, "443"));
    let plain = host
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
        && host.split('.').count() > 1
        && host.split('.').all(|part| !part.is_empty());
    (plain && port.parse::<u16>().is_ok()).then(|| site.to_ascii_lowercase())
}

/// The plugins with one you've signed in to or out of since `before`, each
/// once: what they've read is somebody else's now, or was for want of it. One
/// that's gone while you were in is too, as you may be another by the time it's
/// back. A plugin that's only now on the list (the app's just connected) has
/// nothing to ask again.
pub fn accounts_changed(before: &[SignIn], now: &[SignIn]) -> Vec<String> {
    let mut plugins: Vec<String> = before
        .iter()
        .filter(|b| match now.iter().find(|s| b.id() == s.id()) {
            Some(s) => b.is_in() != s.is_in() || (s.is_in() && b.since != s.since),
            None => b.is_in(),
        })
        .map(|b| b.plugin.clone())
        .collect();
    plugins.dedup();
    plugins
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tracker() -> Value {
        json!({
            "plugin": "issues", "name": "tracker", "title": "Tracker", "hosts": ["api.tracker.example"],
            "how": "key", "at": "https://tracker.example/settings/keys", "key": "k1", "state": "out"
        })
    }
    fn films() -> Value {
        json!({
            "plugin": "films", "name": "diary", "title": "Films", "hosts": ["api.films.example", "films.example"],
            "how": "browser", "at": "https://films.example/oauth/authorize", "key": "k2", "state": "out"
        })
    }
    fn with(mut v: Value, key: &str, to: Value) -> Value {
        v[key] = to;
        v
    }
    fn one(v: &Value) -> SignIn {
        SignIn::decode(v).unwrap()
    }
    fn at(state: &str) -> [SignIn; 2] {
        [tracker(), films()].map(|v| one(&with(v, "state", state.into())))
    }

    #[test]
    fn an_older_runner_or_a_newer_way_in_shows_nothing() {
        assert_eq!(SignIn::decode_list(&json!({}), "signIns"), []);
        let odd = json!({ "signIns": [
            7, {}, with(tracker(), "how", "passkey".into()), with(tracker(), "hosts", json!([])),
            with(tracker(), "key", Value::Null), with(with(tracker(), "state", "asleep".into()), "new", json!(1)),
        ] });
        let got = SignIn::decode_list(&odd, "signIns");
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].state, State::Out);
    }

    #[test]
    fn a_card_says_what_its_for_and_where_it_goes() {
        let [key, browser] = at("out");
        assert_eq!(key.heading(), "Sign in to Tracker");
        assert_eq!(
            key.about("Issues"),
            "Issues needs a key of yours. It's sent only to api.tracker.example."
        );
        assert_eq!(
            browser.about("Film diary"),
            "Film diary needs your account. It's used only at api.films.example and films.example."
        );
        let [key, browser] = at("refused");
        assert_eq!(
            key.heading(),
            "Tracker didn't take your key. Sign in again."
        );
        assert_eq!(browser.heading(), "Films signed you out. Sign in again.");
        let [_, browser] = at("going");
        assert_eq!(browser.heading(), "Sign in to Films");
        assert_eq!(browser.about("Film diary"), FINISH);
        let [key, _] = at("in");
        assert_eq!(key.signed_in(), "Signed in to Tracker");
        assert!(key.is_in());
    }

    #[test]
    fn a_strangers_words_hide_nothing() {
        let mut v = with(tracker(), "title", "Track\u{202e}er\n\n  now".into());
        v["hosts"] = json!(["api.tr\u{0430}cker.example\u{200b}"]);
        v["problem"] = "No\u{202e} luck".into();
        let s = one(&v);
        for said in [s.heading(), s.sheet_words(), s.problem.unwrap()] {
            assert!(
                !said.contains(['\u{202e}', '\u{200b}', '\n']),
                "{said:?} hides something"
            );
        }
        let unnamed = with(tracker(), "title", Value::Null);
        assert_eq!(one(&unnamed).heading(), "Sign in to tracker");
    }

    #[test]
    fn the_link_to_make_one_says_the_addresss_own_host() {
        let s = one(&tracker());
        let (words, tip, url) = s.make_one().unwrap();
        assert_eq!(words, "Make one at tracker.example");
        assert_eq!(
            tip,
            "Open https://tracker.example/settings/keys in your browser"
        );
        assert_eq!(url, "https://tracker.example/settings/keys");
        // Where one in the browser goes isn't somewhere to make a key.
        assert!(one(&films()).make_one().is_none());
        assert!(one(&with(tracker(), "at", Value::Null))
            .make_one()
            .is_none());
        for bad in [
            "http://tracker.example/keys",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://tracker.example@evil.example/",
            "https://evil.example\\@tracker.example/",
            "https://tr\u{0430}cker.example/",
            "https://tracker/",
            "https://.example/",
            "https://tracker.example:port/",
            "https://",
        ] {
            assert!(
                one(&with(tracker(), "at", bad.into())).make_one().is_none(),
                "{bad}"
            );
            assert_eq!(
                page_to_open(&json!({ "url": bad })),
                Err(NOT_A_PAGE),
                "{bad}"
            );
        }
        assert_eq!(
            site("https://Tracker.example:8443?next=/").as_deref(),
            Some("tracker.example:8443")
        );
    }

    #[test]
    fn what_goes_back_is_what_came() {
        let s = one(&tracker());
        assert_eq!(
            s.ask(Some("k-1")),
            json!({ "id": "issues", "name": "tracker", "key": "k1", "secret": "k-1" })
        );
        assert_eq!(
            s.ask(None),
            json!({ "id": "issues", "name": "tracker", "key": "k1" })
        );
        assert_eq!(s.out(), json!({ "id": "issues", "name": "tracker" }));
        let url = "https://films.example/oauth/authorize?state=1";
        assert_eq!(page_to_open(&json!({ "url": url })), Ok(Some(url)));
        assert_eq!(
            page_to_open(&json!({})),
            Ok(None),
            "you've been to it, and it's being finished"
        );
        assert!(s.same(&one(&with(tracker(), "state", "in".into()))));
        assert!(
            !s.same(&one(&with(tracker(), "key", "k9".into()))),
            "another host or address is another thing to agree to"
        );
    }

    #[test]
    fn a_read_that_failed_for_want_of_one_is_its_cards_to_say() {
        let of = [one(&tracker()), one(&films())];
        for why in [
            "not signed in to Tracker",
            "signed out of Films",
            "films.example didn't take its sign-in",
            "Sign in to Films on its page in Plugins.",
        ] {
            assert!(explained(&of, why), "{why}");
        }
        for why in [
            "Tracker is down",
            "not signed in to Other",
            "other.example didn't take its sign-in",
        ] {
            assert!(!explained(&of, why), "{why}");
        }
    }

    #[test]
    fn signing_in_or_out_asks_again_for_that_plugin_only() {
        let (out, going, now) = (at("out"), at("going"), at("in"));
        assert_eq!(accounts_changed(&out, &now), ["issues", "films"]);
        assert_eq!(accounts_changed(&going, &now), ["issues", "films"]);
        assert_eq!(accounts_changed(&now, &out), ["issues", "films"]);
        let none: [&str; 0] = [];
        assert_eq!(accounts_changed(&now, &now), none);
        assert_eq!(accounts_changed(&out, &going), none);
        // The app's just connected, with everything still to ask for.
        assert_eq!(accounts_changed(&[], &now), none);
        // Turned off or taken away: what it showed as you goes with it.
        assert_eq!(accounts_changed(&now, &[]), ["issues", "films"]);
        assert_eq!(accounts_changed(&out, &[]), none);
        // Another key over one that was working.
        let since = |at: i64| {
            one(&with(
                with(tracker(), "state", "in".into()),
                "since",
                at.into(),
            ))
        };
        assert_eq!(accounts_changed(&[since(1)], &[since(2)]), ["issues"]);
    }
}
