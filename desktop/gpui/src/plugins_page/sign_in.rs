// The accounts of yours a plugin uses (docs/protocol/plugins.md, "Signing
// in"; every word is core's plugin_sign_ins.rs): the card that asks you to
// sign in, on the plugin's page and over its panel's rows, the quiet line
// once you have, and the sheet a key is pasted into. One in your browser
// needs no sheet: its page opens there and the card waits.
//
// A key is only ever in the sheet's field and the one request it goes in.
// It's out of the field, and its undo, as it's sent, and nothing here keeps,
// logs or dumps it.
use super::{blue_button, look, quiet_link};
use crate::app::Threadbear;
use crate::call_action;
use crate::highlights::{SidePane, OUTER_INSET};
use crate::push_button::PushButton;
use crate::rows::cards::{input_box, masked_field};
use crate::style::{self, px};
use gpui_kit::component::dialog::DialogEntrance;
use gpui_kit::component::input::{InputEvent, InputState};
use gpui_kit::component::{h_flex, v_flex, ActiveTheme as _, StyledExt as _, WindowExt as _};
use gpui_kit::prelude::*;
use gpui_kit::*;
#[cfg(feature = "automation")]
use serde_json::{json, Value};
use std::collections::HashMap;
use threadbear_core::highlights::PanelRender;
use threadbear_core::plugin_sign_ins::{self as rules, How, SignIn, State};
use threadbear_core::plugins_page::{Page, Tile};

const CANCEL_TIP: &str = "Close this without signing in";

/// One account, across every plugin (`SignIn::id`).
type Id = (String, String);

/// What's been asked of the runner about one, till its answer has landed.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Doing {
    In,
    Out,
}

#[derive(Default)]
pub(super) struct SignIns {
    doing: HashMap<Id, Doing>,
    /// Why the last press didn't work.
    failed: HashMap<Id, String>,
    sheet: Option<Up>,
}

/// The sheet that's up. Never what's in its field.
struct Up {
    sign_in: SignIn,
    plugin: String,
    window: AnyWindowHandle,
    /// The view that's drawing it.
    view: EntityId,
}

impl SignIns {
    fn is(&self, s: &SignIn, doing: Doing) -> bool {
        self.doing.get(&s.id()) == Some(&doing)
    }

    fn up_for(&self, id: &Id) -> bool {
        self.sheet.as_ref().is_some_and(|up| up.sign_in.id() == *id)
    }

    /// What to say went wrong with one, under its card.
    fn problem<'a>(&'a self, s: &'a SignIn) -> Option<&'a str> {
        // The sheet says it while it's up.
        if self.up_for(&s.id()) {
            return None;
        }
        (self.failed.get(&s.id()))
            .or(s.problem.as_ref())
            .map(String::as_str)
    }
}

/// What a panel's read had to do without, as things are now.
pub(crate) struct Wants {
    /// The ones you're still not signed in to: a card each, over its rows or
    /// where they'd be.
    pub(crate) of: Vec<SignIn>,
    /// With no rows and no cards.
    pub(crate) note: String,
}

impl Threadbear {
    /// One as it is now. A panel's answer can be older than the list, and
    /// there's no list with the Plugins page off.
    fn sign_in_now(&self, s: &SignIn) -> SignIn {
        let now = self.plugins_page.list.plugin(&s.plugin);
        now.and_then(|p| p.sign_ins.iter().find(|n| n.same(s)))
            .unwrap_or(s)
            .clone()
    }

    /// The ones a panel's read wanted that you're not signed in to by now.
    pub(crate) fn still_wants(&self, of: &[SignIn]) -> Vec<SignIn> {
        let now = of.iter().map(|s| self.sign_in_now(s));
        now.filter(|s| !s.is_in()).collect()
    }

    /// The name of the plugin that asks for one, or `title` for one that
    /// isn't on the list.
    pub(crate) fn asks_as<'a>(&'a self, s: &SignIn, title: &'a str) -> &'a str {
        let plugin = self.plugins_page.list.plugin(&s.plugin);
        plugin.map_or(title, |p| p.name.as_str())
    }

    /// A card's button: the sheet for a key, or straight to your browser.
    fn press_sign_in(&mut self, s: &SignIn, window: &mut Window, cx: &mut Context<Self>) {
        match s.how {
            How::Key => self.ask_sign_in(s, window, cx),
            How::Browser => self.send_sign_in(s, Doing::In, None, cx),
        }
    }

    /// Sends one press. `secret` goes in the request and nowhere else.
    fn send_sign_in(
        &mut self,
        s: &SignIn,
        doing: Doing,
        secret: Option<&str>,
        cx: &mut Context<Self>,
    ) {
        let id = s.id();
        let state = &mut self.plugins_page.sign_ins;
        if state.doing.contains_key(&id) {
            return;
        }
        state.doing.insert(id.clone(), doing);
        state.failed.remove(&id);
        let (method, params) = match doing {
            Doing::In => ("plugins.signIn", s.ask(secret)),
            Doing::Out => ("plugins.signOut", s.out()),
        };
        let opens = doing == Doing::In && s.how == How::Browser;
        let going = call_action(self.client.clone(), method, params);
        self.sign_ins_changed(cx);
        cx.spawn(async move |this, cx| {
            let failed = match going.await {
                Err(e) => Some(e.message),
                Ok(answer) if opens => match rules::page_to_open(&answer) {
                    // Not to a tab an agent has: it's you who signs in.
                    Ok(Some(url)) => {
                        cx.update(|cx| crate::open_gate::open_web(url, cx));
                        None
                    }
                    Ok(None) => None,
                    Err(why) => Some(why.to_owned()),
                },
                Ok(_) => None,
            };
            // The button turns until the card can say how it is now. One that
            // was refused says why at once.
            if failed.is_none() {
                let Ok(read) = this.update(cx, |this, cx| this.read_plugins(cx)) else {
                    return;
                };
                read.await;
            }
            let done = this
                .update(cx, |this, cx| {
                    let state = &mut this.plugins_page.sign_ins;
                    state.doing.remove(&id);
                    let done = failed.is_none() && state.up_for(&id);
                    if let Some(why) = failed {
                        state.failed.insert(id, why);
                        // What it asks for may have changed since it was shown.
                        this.load_plugins_page(cx);
                    }
                    this.sign_ins_changed(cx);
                    done.then(|| this.take_sign_in_sheet()).flatten()
                })
                .ok()
                .flatten();
            if let Some(up) = done {
                // Its window may have gone, and the sheet with it.
                up.window
                    .update(cx, |_, window, cx| window.close_dialog(cx))
                    .ok();
            }
        })
        .detach();
    }

    /// On the page, and in the panels, which are drawn apart from it.
    fn sign_ins_changed(&mut self, cx: &mut Context<Self>) {
        self.side.update(cx, |_, cx| cx.notify());
        cx.notify();
    }

    /// The runner's list has changed. The panels of a plugin you've signed in
    /// to or out of since `before` are read again now, not at their next look.
    /// Its sections in the thread list say so themselves (`account`).
    pub(super) fn sign_ins_listed(&mut self, before: &[SignIn], cx: &mut Context<Self>) {
        let now = self.plugins_page.list.sign_ins();
        if now == before {
            return;
        }
        for plugin in rules::accounts_changed(before, &now) {
            self.side
                .update(cx, |side, cx| side.refill_plugin(&plugin, cx));
        }
        self.sign_ins_changed(cx);
    }

    // ----------------------------------------------------------- the cards

    /// Every one of `of` that isn't in, for the plugin's page.
    pub(super) fn sign_in_cards(
        &self,
        of: &[SignIn],
        plugin: &str,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let me = cx.entity().downgrade();
        (of.iter().enumerate())
            .filter(|(_, s)| !s.is_in())
            .map(|(i, s)| self.sign_in_card(i, s, plugin, look::card(cx), &me, cx))
            .collect()
    }

    /// Who asks, where it's sent, and the button. `card` is the empty box, at its size.
    fn sign_in_card(
        &self,
        i: usize,
        s: &SignIn,
        plugin: &str,
        card: Div,
        me: &WeakEntity<Self>,
        cx: &App,
    ) -> AnyElement {
        let state = &self.plugins_page.sign_ins;
        let (signing_in, stopping) = (state.is(s, Doing::In), state.is(s, Doing::Out));
        let going = s.state == State::Going;
        let mut buttons = h_flex().flex_wrap().gap(px(8.));
        // An id each, or the first one's tooltip stays up over the second.
        let press = |id: &'static str, label: &'static str, tip: String| {
            let one = s.clone();
            blue_button((id, i), tip, !signing_in && !stopping, signing_in, cx)
                .on_click(on_app(me, move |app, window, cx| {
                    app.press_sign_in(&one, window, cx);
                }))
                .child(label)
        };
        buttons = if going {
            let one = s.clone();
            let again = press("plugin-sign-in-again", "Open it again", s.again_tip());
            buttons.child(again).child(
                PushButton::new(("plugin-sign-in-stop", i), "Cancel", s.cancel_tip())
                    .busy(stopping)
                    .render(
                        cx,
                        on_app(me, move |app, _, cx| {
                            app.send_sign_in(&one, Doing::Out, None, cx);
                        }),
                    ),
            )
        } else {
            buttons.child(press("plugin-sign-in", "Sign in", s.sign_in_tip()))
        };
        card.child(
            v_flex()
                .gap(px(2.))
                .child(div().font_semibold().child(s.heading()))
                .child(
                    div()
                        .text_color(style::secondary_text(cx))
                        .child(s.about(plugin)),
                ),
        )
        .children((state.problem(s)).map(|why| look::problem_line(why, cx)))
        .child(buttons)
        .into_any_element()
    }

    /// "Signed in to Tracker", with the way out: a line each, at the page's foot.
    pub(super) fn signed_in_lines(&self, of: &[SignIn], cx: &mut Context<Self>) -> Vec<AnyElement> {
        let me = cx.entity().downgrade();
        let state = &self.plugins_page.sign_ins;
        (of.iter().enumerate())
            .filter(|(_, s)| s.is_in())
            .map(|(i, s)| {
                let one = s.clone();
                let out = quiet_link(
                    ("plugin-sign-out", i),
                    s.sign_out_tip(),
                    state.is(s, Doing::Out),
                    cx,
                )
                .on_click(on_app(&me, move |app, _, cx| {
                    app.send_sign_in(&one, Doing::Out, None, cx);
                }))
                .child("Sign out");
                v_flex()
                    .w_full()
                    .gap(px(4.))
                    .child(
                        h_flex()
                            .flex_wrap()
                            .gap_x(px(10.))
                            .child(div().min_w_0().child(s.signed_in()))
                            .child(out),
                    )
                    .children((state.problem(s)).map(|why| look::problem_line(why, cx)))
                    .into_any_element()
            })
            .collect()
    }

    // ----------------------------------------------------------- the sheet

    fn ask_sign_in(&mut self, s: &SignIn, window: &mut Window, cx: &mut Context<Self>) {
        if window.has_active_dialog(cx) {
            return;
        }
        let of = self.plugins_page.list.plugin(&s.plugin);
        let (plugin, tile) = of.map_or_else(
            || (String::new(), Page::default().tile()),
            |p| (p.name.clone(), p.page.tile()),
        );
        let mut own = vec![CANCEL_TIP.to_owned(), rules::PASTE_FIRST.to_owned()];
        own.push(s.sheet_title());
        own.extend(s.make_one().map(|(_, tip, _)| tip));
        crate::tips::cover(Some(own.into_iter().map(Into::into).collect()));
        let app = cx.entity().downgrade();
        let (sign_in, named) = (s.clone(), plugin.clone());
        let view = cx.new(|cx| SignInSheet::new(app.clone(), sign_in, named, tile, window, cx));
        let field = view.read(cx).field.clone();
        let state = &mut self.plugins_page.sign_ins;
        state.failed.remove(&s.id());
        state.sheet = Some(Up {
            sign_in: s.clone(),
            plugin,
            window: window.window_handle(),
            view: view.entity_id(),
        });
        window.open_dialog(cx, move |dialog, _, cx| {
            let (app, shut) = (app.clone(), view.clone());
            dialog
                .w(px(420.))
                .centered()
                .entrance(DialogEntrance::FadeSlide)
                .p(px(22.))
                .bg(cx.theme().popover)
                .border_1()
                .border_color(style::card_border(cx))
                .rounded(px(14.))
                .close_button(false)
                .overlay_closable(false)
                .child(view.clone())
                // Return is the field's: it's never a way to close this.
                .on_ok(|_, _, _| false)
                // Escape.
                .on_close(move |_, window, cx| {
                    shut.update(cx, |sheet, cx| sheet.empty(window, cx));
                    app.update(cx, |app, cx| {
                        app.take_sign_in_sheet();
                        app.sign_ins_changed(cx);
                    })
                    .ok();
                })
        });
        // Once the dialog's up: it takes the keyboard as it opens.
        window.defer(cx, move |window, cx| {
            field.update(cx, |f, cx| f.focus(window, cx));
            crate::web_panels::keyboard_to_app(window);
        });
        cx.notify();
    }

    /// The sheet comes down, with what it said went wrong, and the page's own
    /// tooltips show again.
    fn take_sign_in_sheet(&mut self) -> Option<Up> {
        let state = &mut self.plugins_page.sign_ins;
        let up = state.sheet.take()?;
        state.failed.remove(&up.sign_in.id());
        crate::tips::cover(None);
        Some(up)
    }

    // ------------------------------------------------------------ the dump

    /// The cards over what a panel shows, smaller than the page's. `title` is
    /// the panel's own, for a plugin that isn't on the list.
    pub(crate) fn small_sign_in_cards(
        &self,
        of: &[SignIn],
        title: &str,
        me: &WeakEntity<Self>,
        cx: &App,
    ) -> Vec<AnyElement> {
        let card = |(i, s): (usize, &SignIn)| {
            // 9 and its outline: the words start where the rows' do.
            let small = look::card(cx)
                .px(px(9.))
                .py(px(10.))
                .gap(px(8.))
                .text_size(px(style::size::DETAIL))
                .line_height(px(17.));
            div()
                .px(px(OUTER_INSET))
                .pb(px(8.))
                .child(self.sign_in_card(i, s, self.asks_as(s, title), small, me, cx))
                .into_any_element()
        };
        of.iter().enumerate().map(card).collect()
    }

    /// `of` as its cards and lines read, for the page or a panel.
    #[cfg(feature = "automation")]
    pub(crate) fn sign_ins_dump(&self, of: &[SignIn], plugin: &str) -> Value {
        let state = &self.plugins_page.sign_ins;
        let one = |s: &SignIn| {
            json!({
                "title": s.title,
                "state": s.state.name(),
                "says": if s.is_in() { s.signed_in() } else { s.heading() },
                "about": (!s.is_in()).then(|| s.about(plugin)),
                "problem": state.problem(s),
                "busy": state.doing.contains_key(&s.id()),
            })
        };
        of.iter().map(one).collect()
    }

    /// The sheet as it reads. What's in its field is never here.
    #[cfg(feature = "automation")]
    pub(super) fn sign_in_sheet_dump(&self) -> Option<Value> {
        let state = &self.plugins_page.sign_ins;
        let up = state.sheet.as_ref()?;
        let s = &up.sign_in;
        Some(json!({
            "title": s.sheet_title(),
            "from": from(&up.plugin),
            "words": s.sheet_words(),
            "link": s.make_one().map(|(words, ..)| words),
            "problem": state.failed.get(&s.id()),
            "busy": state.is(s, Doing::In),
        }))
    }
}

/// A click that lands on the app, from whichever view it's drawn in.
fn on_app(
    app: &WeakEntity<Threadbear>,
    press: impl Fn(&mut Threadbear, &mut Window, &mut Context<Threadbear>) + 'static,
) -> impl Fn(&ClickEvent, &mut Window, &mut App) + 'static {
    let app = app.clone();
    move |_, window, cx| {
        app.update(cx, |app, cx| press(app, window, cx)).ok();
    }
}

impl SidePane {
    pub(crate) fn panel_wants(&self, render: &PanelRender, cx: &App) -> Wants {
        let app = self.app.upgrade();
        let of = app.map_or_else(Vec::new, |app| app.read(cx).still_wants(&render.sign_in));
        // Signed in to since it was read, so its rows are on their way.
        let reading = of.is_empty() && !render.sign_in.is_empty();
        let note = render.note.clone().filter(|_| !reading);
        Wants {
            of,
            note: note.unwrap_or_else(|| {
                let words = if reading {
                    "Loading\u{2026}"
                } else {
                    "Nothing in this list."
                };
                words.to_owned()
            }),
        }
    }

    /// The cards over a panel's rows (`small_sign_in_cards`).
    pub(crate) fn panel_sign_in_cards(
        &self,
        of: &[SignIn],
        title: &str,
        cx: &App,
    ) -> Vec<AnyElement> {
        let Some(app) = self.app.upgrade() else {
            return Vec::new();
        };
        app.read(cx).small_sign_in_cards(of, title, &self.app, cx)
    }

    /// What a list panel shows besides its rows: the cards over them, or the
    /// note with neither.
    #[cfg(feature = "automation")]
    pub(crate) fn fill_sign_ins_dump(
        &self,
        pane: &mut serde_json::Map<String, Value>,
        render: &PanelRender,
        title: &str,
        cx: &App,
    ) {
        let wants = self.panel_wants(render, cx);
        if let Some(app) = self.app.upgrade().filter(|_| !wants.of.is_empty()) {
            let app = app.read(cx);
            let plugin = app.asks_as(&wants.of[0], title);
            pane.insert("signIn".into(), app.sign_ins_dump(&wants.of, plugin));
        } else if render.items.as_ref().is_none_or(Vec::is_empty) {
            pane.insert("empty".into(), json!(wants.note));
        }
    }

    /// A plugin's account has changed: what its panels said was somebody
    /// else's to see, so it goes, and those on show are read again now.
    fn refill_plugin(&mut self, plugin: &str, cx: &mut Context<Self>) {
        let its = format!("plugin.{plugin}.");
        self.forget_panels(&its);
        for (thread, panel) in self.panels_on_show(&its) {
            self.read_panel_again(&thread, &panel, cx);
        }
    }
}

fn from(plugin: &str) -> String {
    format!("For the {plugin} plugin")
}

struct SignInSheet {
    app: WeakEntity<Threadbear>,
    sign_in: SignIn,
    plugin: String,
    tile: Tile,
    /// The one place a pasted key is, till it's sent.
    field: Entity<InputState>,
    _changes: [Subscription; 3],
}

impl SignInSheet {
    fn new(
        app: WeakEntity<Threadbear>,
        sign_in: SignIn,
        plugin: String,
        tile: Tile,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let field = masked_field(rules::PASTE, window, cx);
        // An update's restart waits for one that's pasted and not sent.
        crate::unsent::watch(&field, "a plugin's sign-in", cx);
        let typed =
            cx.subscribe_in(
                &field,
                window,
                |this, _, event: &InputEvent, window, cx| match event {
                    InputEvent::Change => cx.notify(),
                    InputEvent::PressEnter { .. } => this.send(window, cx),
                    _ => {}
                },
            );
        let watched = app.upgrade().map_or_else(
            || Subscription::new(|| {}),
            |app| cx.observe(&app, |_, _, cx| cx.notify()),
        );
        // Its window can close with it up, which tells no dialog so.
        let me = cx.entity_id();
        let gone = cx.on_release(move |this, cx| {
            (this.app)
                .update(cx, |app, _| {
                    let up = app.plugins_page.sign_ins.sheet.as_ref();
                    if up.is_some_and(|up| up.view == me) {
                        app.take_sign_in_sheet();
                    }
                })
                .ok();
        });
        Self {
            app,
            sign_in,
            plugin,
            tile,
            field,
            _changes: [typed, watched, gone],
        }
    }

    /// Out of the field, and out of what undo would put back.
    fn empty(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.field.update(cx, |f, cx| f.set_value("", window, cx));
    }

    fn pasted(&self, cx: &App) -> bool {
        !self.field.read(cx).value().trim().is_empty()
    }

    fn busy(&self, cx: &App) -> bool {
        let app = self.app.upgrade();
        app.is_some_and(|app| {
            let state = &app.read(cx).plugins_page.sign_ins;
            state.doing.contains_key(&self.sign_in.id())
        })
    }

    fn send(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.pasted(cx) || self.busy(cx) {
            return;
        }
        let secret = self.field.read(cx).value().trim().to_owned();
        self.empty(window, cx);
        let of = self.sign_in.clone();
        self.app
            .update(cx, |app, cx| {
                app.send_sign_in(&of, Doing::In, Some(&secret), cx);
            })
            .ok();
        cx.notify();
    }

    fn cancel(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.empty(window, cx);
        self.app
            .update(cx, |app, cx| {
                app.take_sign_in_sheet();
                app.sign_ins_changed(cx);
            })
            .ok();
        window.close_dialog(cx);
    }
}

impl Render for SignInSheet {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let s = &self.sign_in;
        let busy = self.busy(cx);
        let can = self.pasted(cx) && !busy;
        let failed = self.app.upgrade().and_then(|app| {
            let state = &app.read(cx).plugins_page.sign_ins;
            state.failed.get(&s.id()).cloned()
        });
        let tip = if can || busy {
            s.sheet_title()
        } else {
            rules::PASTE_FIRST.to_owned()
        };
        let link = s.make_one().map(|(words, tip, url)| {
            let url = url.to_owned();
            h_flex().child(
                quiet_link("sign-in-make-one", tip, false, cx)
                    .on_click(move |_, _, cx| crate::open_gate::open_web_page(&url, cx))
                    .child(words),
            )
        });
        v_flex()
            .gap(px(12.))
            .text_color(style::label_text(cx))
            .child(look::tile(&self.tile, 44.))
            .child(
                v_flex()
                    .gap(px(2.))
                    .child(
                        div()
                            .text_size(px(16.))
                            .line_height(px(22.))
                            .font_semibold()
                            .child(s.sheet_title()),
                    )
                    .children((!self.plugin.is_empty()).then(|| {
                        div()
                            .text_size(px(12.))
                            .line_height(px(17.))
                            .text_color(style::secondary_text(cx))
                            .child(from(&self.plugin))
                    })),
            )
            .child(input_box(0, "sign-in", &self.field, !busy, window, cx))
            .children(failed.map(|why| look::problem_line(&why, cx)))
            .child(
                look::quiet(cx)
                    .flex()
                    .flex_col()
                    .gap(px(6.))
                    .child(s.sheet_words())
                    .children(link),
            )
            .child(
                h_flex()
                    .justify_end()
                    .gap(px(8.))
                    .pt(px(4.))
                    .child(
                        PushButton::new("sign-in-cancel", "Cancel", CANCEL_TIP).render(
                            cx,
                            cx.listener(|this, _: &ClickEvent, window, cx| this.cancel(window, cx)),
                        ),
                    )
                    .child(
                        blue_button("sign-in-send", tip, can, busy, cx)
                            .on_click(cx.listener(|this, _: &ClickEvent, window, cx| {
                                this.send(window, cx);
                            }))
                            .child("Sign in"),
                    ),
            )
    }
}
