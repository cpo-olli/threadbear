//! The panels plugins add that are in no thread, drawn: one of each, on the
//! rail on the right whichever thread is open, and left just as it is as you
//! go from one to another (`threadbear_core::app_panels` has the rules, and
//! docs/protocol/plugins.md the contract, "A panel in no thread").
//!
//! A page is web_panels.rs's, with a page of its own; rows are drawn by the
//! pane beside the thread, as a thread's panel of them is. Neither is told of
//! the open thread, so nothing here is made again when that changes.
use crate::app::Threadbear;
use crate::highlights::{icon, palette, tipped_as, Palette, SidePane};
use crate::push_button::PushButton;
use crate::style::{self, px};
use crate::{call, now_ms};
use gpui_kit::component::{h_flex, v_flex, ActiveTheme as _};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;
use threadbear_client::runner::{BAD_PARAMS, BUSY, CLOSED, NOT_CONNECTED};
use threadbear_core::app_panels::{AppPanel, AppPanels, Ask, Line, Offers, Shows, Start};
use threadbear_core::plugin_sections::NoAnswer;

/// What a list one shows, in a view of its own that's drawn again when the
/// app or the pane changes, not with every frame.
pub(crate) struct AppPanelView {
    app: WeakEntity<Threadbear>,
    side: Entity<SidePane>,
    key: String,
    _subs: [Subscription; 2],
}

impl AppPanelView {
    fn new(
        app: &Entity<Threadbear>,
        side: Entity<SidePane>,
        key: String,
        cx: &mut Context<Self>,
    ) -> Self {
        let subs = [
            cx.observe(app, |_, _, cx| cx.notify()),
            cx.observe(&side, |_, _, cx| cx.notify()),
        ];
        AppPanelView {
            app: app.downgrade(),
            side,
            key,
            _subs: subs,
        }
    }
}

impl Render for AppPanelView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let base = v_flex().size_full().bg(cx.theme().background);
        let Some(app) = self.app.upgrade() else {
            return base;
        };
        let t = app.read(cx);
        let line = render_line(&self.app, &t.app_panels, &self.key, cx);
        let rows = match t.app_panels.shows(&self.key) {
            Shows::Rows(items) => Some(items.to_vec()),
            _ => None,
        };
        let cards = sign_in_cards(t, &self.app, &self.key, cx);
        // With none to show yet, its cards are where they'd be.
        let rows = rows.or_else(|| (!cards.is_empty()).then(Vec::new));
        let body = match rows {
            Some(items) => {
                // Only for whose files a row's are: this computer's, whatever
                // the open thread runs on.
                let thread = t.pane_thread().unwrap_or_default();
                let thread = crate::elsewhere::on_machine(thread, None);
                let p = palette(cx);
                self.side.update(cx, |side, cx| {
                    side.render_list_panel(&thread, &self.key, items, cards, p, cx)
                })
            }
            None => render_instead(&self.app, &app.read(cx).app_panels, &self.key, cx),
        };
        base.children(line)
            .child(div().flex_1().min_h_0().child(body))
    }
}

impl Threadbear {
    // ------------------------------------------------------------ asking

    /// The ones there are, from `plugins.list` or a `plugins.panelsUpdated`.
    pub(crate) fn set_app_panels(&mut self, on: Vec<AppPanel>, cx: &mut Context<Self>) {
        for key in self.app_panels.leaving(&on, now_ms()) {
            if self.dock.read(cx).layout().contains(&key) {
                self.dock.update(cx, |m, cx| m.close(&key, cx));
            }
        }
        if self.app_panels.set_on(on) {
            let there = &self.app_panels;
            self.app_panel_views
                .retain(|key, _| there.get(key).is_some());
            // An agent may have asked for one before it was here.
            self.serve_panel_request(cx);
        }
        cx.notify();
    }

    /// Asks for what's in one that's being drawn, once it's due. Not while its
    /// window is out of sight; the app draws again every 20 seconds with
    /// nothing else going on.
    fn ask_app_panel(&mut self, key: &str, cx: &mut Context<Self>) {
        for ask in self.app_panels.due(now_ms(), |k| k == key) {
            self.send_app_ask(ask, cx);
        }
    }

    pub(crate) fn refresh_app_panel(&mut self, key: &str, cx: &mut Context<Self>) {
        if let Some(ask) = self.app_panels.refresh(key, now_ms()) {
            self.send_app_ask(ask, cx);
            cx.notify();
        }
    }

    fn send_app_ask(&mut self, ask: Ask, cx: &mut Context<Self>) {
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let params = json!({ "key": ask.key, "opened": ask.opened, "fresh": ask.fresh });
            let answer = call(client, "plugins.readPanel", params).await;
            this.update(cx, |this, cx| {
                let got = answer.as_ref().map_err(|e| match e.code {
                    NOT_CONNECTED | CLOSED | BUSY => NoAnswer::Offline,
                    BAD_PARAMS => NoAnswer::NotOn,
                    _ => NoAnswer::Failed(e.message.clone()),
                });
                // One you asked for says why it can't, wherever that shows.
                let why = answer.as_ref().err().filter(|_| ask.fresh);
                if this.app_panels.answered(&ask, got, now_ms()) {
                    if let Some(e) = why {
                        this.show_error(e.message.clone(), cx);
                    }
                    cx.notify();
                }
            })
            .ok();
        })
        .detach();
    }

    /// Start, pressed in the panel: for exactly what it showed.
    fn start_app_panel(&mut self, key: &str, cx: &mut Context<Self>) {
        if let Some(start) = self.app_panels.start(key) {
            self.send_app_start(start, cx);
        }
    }

    fn send_app_start(&mut self, start: Start, cx: &mut Context<Self>) {
        cx.notify();
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let params = json!({ "key": start.key, "digest": start.digest, "folder": start.folder, "commands": start.commands, "opened": start.opened });
            let answer = call(client, "plugins.startPanel", params).await;
            this.update(cx, |this, cx| {
                this.app_panels.started(&start.key, answer.as_ref().ok());
                if let Err(e) = answer {
                    // You pressed nothing: it has its Start again, which says it all.
                    if !start.opened {
                        this.show_error(e.message, cx);
                    }
                    // What it showed may not be how it is now.
                    this.load_plugins_page(cx);
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    // ------------------------------------------------------------ where it is

    /// Its button on the rail: closed if it's showing, else brought up.
    pub(crate) fn click_app_panel(&mut self, key: &str, cx: &mut Context<Self>) {
        if self.is_panel_showing(key, cx) {
            self.dock.update(cx, |m, cx| m.close(key, cx));
        } else {
            self.open_app_panel(key, cx);
        }
    }

    /// Opened by you, which reads it even where an agent asks first, and is
    /// its Start in a project where one has worked with Full access.
    pub(crate) fn open_app_panel(&mut self, key: &str, cx: &mut Context<Self>) {
        self.app_panels.opened(key);
        if let Some(start) = self.app_panels.start_opened(key) {
            self.send_app_start(start, cx);
        }
        self.show_pane(key, cx);
        cx.notify();
    }

    /// Its tab's tip: the project it's for.
    pub(crate) fn app_panel_tip(&self, key: &str) -> Option<String> {
        self.app_panels.get(key).map(AppPanel::tip)
    }

    /// Its picture or symbol, on the rail and on its tab.
    pub(crate) fn app_panel_icon(
        &self,
        key: &str,
        size: f32,
        color: Option<Hsla>,
    ) -> Option<AnyElement> {
        let p = self.app_panels.get(key)?;
        let symbol = crate::plugin_sections::known(p.icon.as_deref().unwrap_or_default());
        Some(crate::panel_icons::own_icon(
            p.picture.as_deref(),
            symbol,
            size,
            color,
            false,
        ))
    }

    /// What its bar has at the end: a page's buttons, or Refresh.
    pub(crate) fn app_panel_buttons(
        &self,
        key: &str,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let panel = self.app_panels.get(key)?;
        if let Shows::Page(url) = self.app_panels.shows(key) {
            return Some(crate::web_panels::app_page_buttons(key, url, cx).into_any_element());
        }
        if !panel.reads || panel.start.is_some() {
            return None;
        }
        let (app, key2) = (cx.entity().downgrade(), key.to_owned());
        Some(
            h_flex()
                .flex_none()
                .pr(px(4.))
                .child(crate::web_panels::bar_button(
                    "app-panel-refresh",
                    "arrow.clockwise",
                    format!("Refresh {}", panel.name()),
                    self.app_panels.refreshing(key),
                    palette(cx),
                    move |cx| {
                        app.update(cx, |t, cx| t.refresh_app_panel(&key2, cx)).ok();
                    },
                ))
                .into_any_element(),
        )
    }

    /// What it shows.
    pub(crate) fn app_panel_view(
        &mut self,
        key: &str,
        ghost: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        // A page can only be in one place, so a drag's ghost is empty.
        if ghost {
            return div().size_full().into_any_element();
        }
        // A scripted window often can't be seen, and has only made-up rows.
        if window.is_visible() || crate::scripted::scripted() {
            self.ask_app_panel(key, cx);
        }
        if let Shows::Page(url) = self.app_panels.shows(key) {
            // Drawn here every frame, so the page follows its slot.
            let page = crate::web_panels::app_page(self, key, url, window, cx);
            let app = cx.entity().downgrade();
            return v_flex()
                .size_full()
                .bg(cx.theme().background)
                .children(render_line(&app, &self.app_panels, key, cx))
                .children(over_page(sign_in_cards(self, &app, key, cx), cx))
                .child(div().flex_1().min_h_0().child(page))
                .into_any_element();
        }
        let (app, side) = (cx.entity(), self.side.clone());
        let view = self
            .app_panel_views
            .entry(key.to_owned())
            .or_insert_with(|| cx.new(|cx| AppPanelView::new(&app, side, key.to_owned(), cx)))
            .clone();
        AnyView::from(view)
            .cached(StyleRefinement::default().size_full())
            .into_any_element()
    }

    /// `appPanels` in the dump: each one there is, and what it shows.
    #[cfg(feature = "automation")]
    pub(crate) fn app_panels_dump(&self, cx: &App) -> serde_json::Value {
        let dock = self.dock.read(cx);
        let of = |p: &AppPanel| {
            let state = &self.app_panels;
            let (shows, says) = match state.shows(&p.key) {
                Shows::Start(_) => ("start", None),
                Shows::Reading(words) => ("reading", Some(words.to_owned())),
                Shows::Page(url) => ("page", Some(url.to_owned())),
                Shows::Rows(_) => ("rows", None),
                Shows::SignIn(_) => ("signIn", None),
                Shows::Note(words, _) => ("note", Some(words)),
            };
            let line = state.line(&p.key, now_ms()).map(|line| match line {
                Line::Start(commands) => format!("Start: {}", commands.join(", ")),
                Line::Say(words, _) => words,
            });
            let rows: Vec<&str> = state
                .rows(&p.key)
                .iter()
                .map(|i| i.title.as_str())
                .collect();
            let wants = self.still_wants(state.wants(&p.key));
            let asks = wants.first().map(|s| self.asks_as(s, &p.title));
            json!({
                "key": p.key,
                "signIn": asks.map(|plugin| self.sign_ins_dump(&wants, plugin)),
                "title": p.title,
                "tip": p.tip(),
                "badge": p.badge,
                "open": dock.layout().contains(&p.key),
                "showing": self.is_panel_showing(&p.key, cx),
                "shows": shows,
                "says": says,
                "line": line,
                "rows": rows,
                "start": p.start,
                "starting": state.starting(&p.key),
                "canPin": self.can_pin(&p.key),
            })
        };
        self.app_panels.on().iter().map(of).collect()
    }
}

// ---------------------------------------------------------------- drawn

/// Where the panel's things are pressed.
fn on_press(
    app: &WeakEntity<Threadbear>,
    key: &str,
    then: impl Fn(&mut Threadbear, &str, &mut Context<Threadbear>) + 'static,
) -> impl Fn(&ClickEvent, &mut Window, &mut App) + 'static {
    let (app, key) = (app.clone(), key.to_owned());
    move |_, _, cx| {
        app.update(cx, |t, cx| then(t, &key, cx)).ok();
    }
}

/// A card for each account it wants you signed in to and you aren't.
fn sign_in_cards(
    t: &Threadbear,
    app: &WeakEntity<Threadbear>,
    key: &str,
    cx: &App,
) -> Vec<AnyElement> {
    let wants = t.still_wants(t.app_panels.wants(key));
    let title = t.app_panels.get(key).map_or("", |p| p.title.as_str());
    t.small_sign_in_cards(&wants, title, app, cx)
}

/// Those cards over a page, which keeps the rest of the height.
fn over_page(cards: Vec<AnyElement>, cx: &App) -> Option<AnyElement> {
    (!cards.is_empty()).then(|| {
        v_flex()
            .id("app-panel-sign-ins")
            .flex_none()
            .w_full()
            .max_h(px(240.))
            .overflow_y_scroll()
            .pt(px(8.))
            .border_b_1()
            .border_color(palette(cx).hairline)
            .children(cards)
            .into_any_element()
    })
}

/// The button for what a line or a note offers.
fn offered(
    offers: Offers,
    app: &WeakEntity<Threadbear>,
    state: &AppPanels,
    key: &str,
    cx: &App,
) -> Option<AnyElement> {
    match offers {
        Offers::Nothing => None,
        Offers::Refresh => Some(
            PushButton::new("app-panel-again", "Refresh", "Read it again now")
                .small()
                .busy(state.refreshing(key))
                .render(
                    cx,
                    on_press(app, key, |t, key, cx| t.refresh_app_panel(key, cx)),
                ),
        ),
    }
}

fn start_button(
    app: &WeakEntity<Threadbear>,
    state: &AppPanels,
    panel: &AppPanel,
    small: bool,
    cx: &App,
) -> AnyElement {
    let tip = match &panel.start {
        Some(commands) if commands.is_empty() => {
            format!("Let the plugin read git in {} by itself", place(panel))
        }
        _ => format!("Let the plugin run these in {} by itself", place(panel)),
    };
    let button = PushButton::new("app-panel-start", "Start", tip).busy(state.starting(&panel.key));
    if small { button.small() } else { button }.render(
        cx,
        on_press(app, &panel.key, |t, key, cx| t.start_app_panel(key, cx)),
    )
}

fn place(panel: &AppPanel) -> &str {
    panel.place().unwrap_or("its project")
}

/// What one that your opening would have started says when nothing has: it's open
/// from before a restart, or an agent opened it.
fn not_started(panel: &AppPanel, of: &[String]) -> String {
    let does = if of.is_empty() {
        "reads its git by itself, in its threads too."
    } else {
        "runs these there by itself, in its threads too:"
    };
    format!("This hasn't started in {} yet. Press Start, or open it again from its button, and the plugin {does}", place(panel))
}

/// Every command a Start would let it run, whole: it's what you say yes to.
fn commands(of: &[String], cx: &App) -> Div {
    v_flex()
        .w_full()
        .gap(px(4.))
        .children(of.iter().map(|command| {
            h_flex().w_full().child(
                div()
                    .min_w_0()
                    .px(px(6.))
                    .py(px(2.))
                    .rounded(px(4.))
                    .bg(style::code_background(cx))
                    .font_family(cx.theme().mono_font_family.clone())
                    .text_size(px(12.))
                    .line_height(px(18.))
                    .text_color(style::label_text(cx))
                    .child(command.clone()),
            )
        }))
}

/// The slim line over what it shows, when there's something to say of it.
fn render_line(
    app: &WeakEntity<Threadbear>,
    state: &AppPanels,
    key: &str,
    cx: &App,
) -> Option<AnyElement> {
    let panel = state.get(key)?;
    let line = state.line(key, now_ms())?;
    let p = palette(cx);
    let (words, button, more) = match line {
        Line::Start(of) => (
            if panel.opens {
                not_started(panel, of)
            } else if of.is_empty() {
                format!(
                    "To keep count, it reads git in {} by itself, in its threads too. Press Start if that's all right.",
                    place(panel)
                )
            } else {
                format!(
                    "To keep count, it runs this in {} by itself, in its threads too. Press Start if you trust what's in there.",
                    place(panel)
                )
            },
            Some(start_button(app, state, panel, true, cx)),
            Some(of).filter(|of| !of.is_empty()),
        ),
        Line::Say(words, offers) => (words, offered(offers, app, state, key, cx), None),
    };
    Some(
        v_flex()
            .id("app-panel-line")
            .flex_none()
            .w_full()
            .max_h(px(160.))
            .overflow_y_scroll()
            .px(px(12.))
            .py(px(6.))
            .gap(px(5.))
            .border_b_1()
            .border_color(p.hairline)
            .child(
                h_flex()
                    .w_full()
                    .gap(px(10.))
                    .items_center()
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .text_size(px(style::size::DETAIL))
                            .line_height(px(17.))
                            .text_color(p.secondary)
                            .child(words),
                    )
                    .children(button),
            )
            .children(more.map(|of| commands(of, cx)))
            .into_any_element(),
    )
}

/// What a list one has in place of its rows: Start, or why there are none.
fn render_instead(
    app: &WeakEntity<Threadbear>,
    state: &AppPanels,
    key: &str,
    cx: &App,
) -> AnyElement {
    let p = palette(cx);
    match (state.shows(key), state.get(key)) {
        (Shows::Start(of), Some(panel)) => render_start(app, state, panel, of, p, cx),
        (Shows::Note(words, offers), _) => middle(words, offered(offers, app, state, key, cx), p),
        (Shows::Reading(words), _) => middle(words.to_owned(), None, p),
        // Signed in since it was read, so what it has is on its way.
        (Shows::SignIn(_), _) => middle("Loading\u{2026}".to_owned(), None, p),
        // Drawn by who asked.
        (Shows::Start(_) | Shows::Rows(_) | Shows::Page(_), _) => div().into_any_element(),
    }
}

/// Grey words in the middle, with a button under them.
fn middle(words: String, button: Option<AnyElement>, p: Palette) -> AnyElement {
    v_flex()
        .size_full()
        .items_center()
        .justify_center()
        .gap(px(12.))
        .p(px(24.))
        .child(
            div()
                .max_w(px(320.))
                .text_center()
                .text_size(px(style::size::LABEL))
                .line_height(px(18.))
                .text_color(p.secondary)
                .child(words),
        )
        .children(button)
        .into_any_element()
}

/// Nothing's run till you say so: whose project, where that is, all it would
/// run there by itself, and Start.
fn render_start(
    app: &WeakEntity<Threadbear>,
    state: &AppPanels,
    panel: &AppPanel,
    of: &[String],
    p: Palette,
    cx: &App,
) -> AnyElement {
    let project = place(panel);
    let words = if panel.opens {
        not_started(panel, of)
    } else if of.is_empty() {
        format!(
            "Nothing is read in {project} until you press Start. After that the plugin reads its git by itself, in its threads too."
        )
    } else {
        format!(
            "Nothing runs in {project} until you press Start. After that the plugin runs these there by itself, in its threads too:"
        )
    };
    let folder = panel.folder.clone().map(|folder| {
        tipped_as(
            h_flex()
                .id("app-panel-folder")
                .w_full()
                .min_w_0()
                .gap(px(6.))
                .items_center()
                .text_size(px(style::size::DETAIL))
                .text_color(p.faint)
                .child(icon("folder", 11., p.faint))
                .child(div().min_w_0().truncate().child(
                    threadbear_core::new_thread::abbreviate_home(
                        &folder,
                        &threadbear_core::reducer::text::home_directory(),
                    ),
                )),
            folder,
            Role::GenericContainer,
        )
    });
    div()
        .id("app-panel-start-page")
        .size_full()
        .overflow_y_scroll()
        .child(
            v_flex()
                .w_full()
                .p(px(16.))
                .gap(px(12.))
                .child(
                    div()
                        .text_size(px(style::size::LABEL))
                        .line_height(px(19.))
                        .text_color(p.fg)
                        .child(words),
                )
                .when(!of.is_empty(), |s| s.child(commands(of, cx)))
                .children(folder)
                .child(h_flex().child(start_button(app, state, panel, false, cx))),
        )
        .into_any_element()
}
