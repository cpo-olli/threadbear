// The panels plugins and Threadbear itself give a thread, and the action chips
// over its message box: a port of the Swift app's ListPanel, ImagePanel
// (PanelsView.swift) and ActionChips. A panel's rows or picture come from the runner
// (`panels.render`), asked for when it's shown and every so often while it is.
// A web panel's page is web_panels.rs's (`panel.web`): the side pane only
// draws one if it's asked to anyway, as a placeholder with Open in browser.
use crate::call;
use crate::highlights::{
    icon, palette, tipped, tipped_as, with_scroll_bar, Palette, PaneRow, SidePane,
};
use crate::spinner::Spinner;
use crate::style;
use gpui_kit::component::{h_flex, v_flex, ActiveTheme as _, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::*;
// Shadows gpui's px, so sizes here follow the app's zoom (style.rs).
use crate::style::px;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::time::Duration;
use threadbear_core::highlights::{
    self as core, setup_hooks, Action, Panel, PanelItem, PanelRender, PatchInfo,
};
use threadbear_core::inbox::ThreadSummary;

/// The list panel is asked for its rows this often while it's showing
/// (`ListPanel`), an image panel every 3 seconds, 5 while it has no picture.
const LIST_REFRESH: Duration = Duration::from_secs(15);

/// The most picture bytes image panels keep, across threads (and the one
/// just fetched).
const PICTURES_KEPT_BYTES: u64 = 256 * 1024 * 1024;

/// A panel's picture fetched this recently is showing: an image panel on
/// screen is fetched again every 3 seconds (5 with no picture).
const ON_SCREEN: Duration = Duration::from_secs(10);

/// What panels hold between frames.
#[derive(Default)]
pub(crate) struct PanelsState {
    /// Each panel's last answer, by "<thread>/<panel>".
    pub renders: HashMap<String, PanelRender>,
    /// The picture's bytes, drawn through the picture budget (fit_picture.rs),
    /// and when they came. At most PICTURES_KEPT_BYTES in all: a panel
    /// that's showing fetches its picture again every few seconds, so the
    /// ones longest since are out of sight, and go first.
    pictures: HashMap<String, (Arc<Image>, std::time::Instant)>,
    /// Panels being polled, so one timer each.
    polling: HashSet<String>,
    /// Panels being fetched, so one fetch each: a slow runner's answers
    /// don't pile up behind the poll.
    fetching: HashSet<String>,
    /// Ones whose answer on its way is out of date already: asked for again
    /// as it lands.
    again: HashSet<String>,
    /// Actions running now, by "<thread>/<action>" (`runningActions`).
    pub running: HashSet<String>,
    /// Each list panel's scroll by panel id, for its scroll bar: two panels
    /// can show side by side, and one scroll between them would move both.
    list_scrolls: HashMap<String, ScrollHandle>,
}

use std::sync::Arc;

fn panel_key(thread_id: &str, panel_id: &str) -> String {
    format!("{thread_id}/{panel_id}")
}

impl SidePane {
    /// Asks for a panel's rows or picture now and then while it's showing.
    pub(crate) fn refresh_panel(
        &mut self,
        thread_id: &str,
        panel_id: &str,
        cx: &mut Context<Self>,
    ) {
        let key = panel_key(thread_id, panel_id);
        self.fetch_panel(key.clone(), thread_id.to_owned(), panel_id.to_owned(), cx);
        if !self.panels.polling.insert(key.clone()) {
            return;
        }
        let (thread, panel) = (thread_id.to_owned(), panel_id.to_owned());
        cx.spawn(async move |this, cx| loop {
            let image = this
                .update(cx, |t, cx| {
                    // On show in the dock, wherever it is (beside another
                    // section counts as much as chosen), or a pinned copy of
                    // it is (pinned_panels.rs), whichever thread's picked.
                    let showing = (t.thread(cx).is_some_and(|th| th.id == thread)
                        && t.dock_showing(&panel, cx))
                        || t.pin_showing(&thread, &panel, cx);
                    if !showing {
                        t.panels.polling.remove(&key);
                    }
                    (
                        showing,
                        t.panels
                            .renders
                            .get(&key)
                            .map(|r| r.image.is_some())
                            .unwrap_or(false),
                    )
                })
                .ok();
            let Some((showing, has_image)) = image else {
                return;
            };
            if !showing {
                return;
            }
            // As ImagePanel's loop: 3 s with a picture, 5 without; a list 15.
            let kind_is_list = this
                .update(cx, |t, cx| t.panel_is_list(&thread, &panel, cx))
                .unwrap_or(false);
            let delay = if kind_is_list {
                LIST_REFRESH
            } else if has_image {
                Duration::from_secs(3)
            } else {
                Duration::from_secs(5)
            };
            cx.background_executor().timer(delay).await;
            if this
                .update(cx, |t, cx| {
                    t.fetch_panel(key.clone(), thread.clone(), panel.clone(), cx)
                })
                .is_err()
            {
                return;
            }
        })
        .detach();
    }

    /// Whether a panel's rows or picture are being asked for now and then.
    pub(crate) fn panel_polling(&self, thread_id: &str, panel_id: &str) -> bool {
        self.panels
            .polling
            .contains(&panel_key(thread_id, panel_id))
    }

    /// Keeps a pinned panel's rows or picture coming while it shows
    /// (pinned_panels.rs): the ordinary panel's polling stops when its
    /// thread isn't the selected one.
    pub(crate) fn keep_panel_fresh(
        &mut self,
        thread_id: &str,
        panel_id: &str,
        cx: &mut Context<Self>,
    ) {
        if !self
            .panels
            .polling
            .contains(&panel_key(thread_id, panel_id))
        {
            self.refresh_panel(thread_id, panel_id, cx);
        }
    }

    /// The panels being asked for now and then whose id starts with `start`,
    /// each as its thread and its id.
    pub(crate) fn panels_on_show(&self, start: &str) -> Vec<(String, String)> {
        (self.panels.polling.iter())
            .filter_map(|key| key.split_once('/'))
            .filter(|(_, panel)| panel.starts_with(start))
            .map(|(thread, panel)| (thread.to_owned(), panel.to_owned()))
            .collect()
    }

    /// Drops what the panels whose id starts with `start` said, in every
    /// thread, and what's on its way for them.
    pub(crate) fn forget_panels(&mut self, start: &str) {
        let its = |key: &str| {
            key.split_once('/')
                .is_some_and(|(_, panel)| panel.starts_with(start))
        };
        let panels = &mut self.panels;
        panels.renders.retain(|key, _| !its(key));
        panels.pictures.retain(|key, _| !its(key));
        (panels.again).extend(panels.fetching.iter().filter(|key| its(key)).cloned());
    }

    /// Asks for one's rows now, whatever's on its way.
    pub(crate) fn read_panel_again(
        &mut self,
        thread_id: &str,
        panel_id: &str,
        cx: &mut Context<Self>,
    ) {
        let key = panel_key(thread_id, panel_id);
        if self.panels.fetching.contains(&key) {
            self.panels.again.insert(key);
        } else {
            self.fetch_panel(key, thread_id.to_owned(), panel_id.to_owned(), cx);
        }
    }

    fn panel_is_list(&self, thread_id: &str, panel_id: &str, cx: &App) -> bool {
        let Some(app) = self.app.upgrade() else {
            return false;
        };
        app.read(cx).threads.get(thread_id).is_some_and(|t| {
            t.panels()
                .iter()
                .any(|p| p.id == panel_id && p.kind == "list")
        })
    }

    /// A pinned copy of the thread's panel is showing (pinned_panels.rs).
    fn pin_showing(&self, thread_id: &str, panel_id: &str, cx: &App) -> bool {
        self.dock_showing(
            &threadbear_core::pinned_panels::panel(thread_id, panel_id),
            cx,
        )
    }

    fn fetch_panel(
        &mut self,
        key: String,
        thread_id: String,
        panel_id: String,
        cx: &mut Context<Self>,
    ) {
        if !self.panels.fetching.insert(key.clone()) {
            return;
        }
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let res = call(
                client.clone(),
                "panels.render",
                json!({ "threadId": thread_id, "panelId": panel_id }),
            )
            .await;
            let render = match res {
                Ok(v) => PanelRender::decode(&v),
                Err(_) => PanelRender {
                    note: Some("Not connected to the runner.".to_owned()),
                    ..Default::default()
                },
            };
            // The picture comes from the runner, so another Mac's works too.
            let mut room = None;
            let picture = match render.image.as_ref() {
                Some(image) => {
                    // Room for its bytes before they're asked for, as for
                    // another Mac's pictures (fit_picture.rs, `reader`).
                    room = Some(
                        crate::fit_picture::reader(
                            crate::fit_picture::Reads::Remote,
                            crate::fit_picture::answer_bytes(crate::fit_picture::FILE_MAX_BYTES),
                            cx,
                        )
                        .await,
                    );
                    let params = json!({ "path": image.path, "maxBytes": crate::fit_picture::FILE_MAX_BYTES });
                    let answer = call(client, "files.read", params).await.ok();
                    // Off this thread, and not past what was asked for.
                    let read = cx
                        .background_executor()
                        .spawn(async move {
                            answer.and_then(|value| {
                                threadbear_core::folders::FileRead::decode_at_most(
                                    &value,
                                    crate::fit_picture::FILE_MAX_BYTES,
                                )
                            })
                        })
                        .await
                        // Only its start won't draw, nor more than was asked for.
                        .filter(|read| {
                            !read.truncated
                                && read.data.len() as u64 <= crate::fit_picture::FILE_MAX_BYTES
                        });
                    // encoded: its bytes, drawn through the picture budget (fit_picture.rs).
                    read.map(|read| Arc::new(Image::from_bytes(ImageFormat::Png, read.data)))
                }
                None => None,
            };
            this.update(cx, |t, cx| {
                t.panels.fetching.remove(&key);
                match picture {
                    Some(image) => {
                        let pictures = &mut t.panels.pictures;
                        pictures.insert(key.clone(), (image, std::time::Instant::now()));
                        let bytes = |p: &HashMap<String, (Arc<Image>, std::time::Instant)>| {
                            p.values().map(|(i, _)| i.bytes().len() as u64).sum::<u64>()
                        };
                        // Past the limit, the longest fetched go, this one
                        // aside, whether showing or not: the limit holds.
                        // One on screen keeps its answer, so it's shown again
                        // at its next poll rather than fetched straight back
                        // (panels showing at once mustn't evict each other in
                        // a loop); one out of sight loses it too, so it's
                        // fetched when it's next drawn.
                        let now = std::time::Instant::now();
                        while bytes(pictures) > PICTURES_KEPT_BYTES {
                            let oldest = pictures
                                .iter()
                                .filter(|(k, _)| **k != key)
                                .min_by_key(|(_, (_, at))| *at)
                                .map(|(k, (_, at))| (k.clone(), *at));
                            let Some((oldest, at)) = oldest else { break };
                            pictures.remove(&oldest);
                            if now.duration_since(at) > ON_SCREEN {
                                t.panels.renders.remove(&oldest);
                            }
                        }
                    }
                    None if render.image.is_none() => {
                        t.panels.pictures.remove(&key);
                    }
                    None => {}
                }
                // Asked again meanwhile, what came first isn't wanted: it may
                // be another account's.
                if t.panels.again.remove(&key) {
                    t.panels.pictures.remove(&key);
                    t.fetch_panel(key, thread_id, panel_id, cx);
                } else {
                    t.panels.renders.insert(key.clone(), render);
                }
                cx.notify();
            })
            .ok();
            drop(room);
        })
        .detach();
    }

    /// A panel's section: a list, a picture, or (for now) a page's placeholder.
    pub(crate) fn render_panel(
        &mut self,
        thread: &ThreadSummary,
        id: &str,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let p = palette(cx);
        let Some(panel) = thread.panels().into_iter().find(|panel| panel.id == id) else {
            return crate::files::pane_note(&format!("This thread has no {id} panel."), p)
                .into_any_element();
        };
        let key = panel_key(&thread.id, id);
        match panel.kind.as_str() {
            "list" => match self.panels.renders.get(&key) {
                None => {
                    self.refresh_panel(&thread.id, id, cx);
                    crate::files::pane_note("Loading…", p).into_any_element()
                }
                Some(render) => {
                    let items = render.items.clone().unwrap_or_default();
                    let wants = self.panel_wants(render, cx);
                    if items.is_empty() && wants.of.is_empty() {
                        crate::files::pane_note(&wants.note, p).into_any_element()
                    } else {
                        let cards = self.panel_sign_in_cards(&wants.of, &panel.title, cx);
                        self.render_list_panel(thread, id, items, cards, p, cx)
                    }
                }
            },
            "image" => {
                let picture = self.panels.pictures.get(&key).map(|(i, _)| i.clone());
                if !self.panels.renders.contains_key(&key) {
                    self.refresh_panel(&thread.id, id, cx);
                }
                match picture {
                    Some(image) => {
                        let picture = div()
                            .size_full()
                            .flex()
                            .items_center()
                            .justify_center()
                            .p(px(16.))
                            .child(
                                img(crate::fit_picture::bytes_source(image))
                                    .size_full()
                                    .object_fit(ObjectFit::Contain),
                            );
                        #[cfg(target_os = "macos")]
                        {
                            let opening = self.app.upgrade().is_some_and(|app| {
                                app.read(cx)
                                    .busy_notes
                                    .iter()
                                    .any(|(key, _)| key == "opening-simulator")
                            });
                            tipped(picture.id("panel-simulator-picture"), "Open Simulator")
                                .when(!opening, |s| {
                                    s.cursor_pointer().on_click(cx.listener(
                                        |_, _: &ClickEvent, _, cx| {
                                            crate::open_gate::open_simulator(cx)
                                        },
                                    ))
                                })
                                .when(opening, |s| {
                                    s.relative().child(
                                        div()
                                            .absolute()
                                            .inset_0()
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .child(Spinner::new().with_size(px(20.))),
                                    )
                                })
                                .into_any_element()
                        }
                        #[cfg(not(target_os = "macos"))]
                        {
                            picture.into_any_element()
                        }
                    }
                    None => {
                        let note = self
                            .panels
                            .renders
                            .get(&key)
                            .and_then(|r| r.note.clone())
                            .unwrap_or_else(|| "Taking a screenshot…".to_owned());
                        crate::files::pane_note(&note, p).into_any_element()
                    }
                }
            }
            // A web panel: web_panels.rs draws its page (shell.rs hands the
            // section to it), so this is only a fallback.
            _ => self.render_web_placeholder(&panel, p, cx),
        }
    }

    fn render_web_placeholder(
        &mut self,
        panel: &Panel,
        p: Palette,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let url = panel.url.clone().unwrap_or_default();
        let bg = style::button_fill(cx);
        let edge = style::button_edge(cx);
        let label = "Open in browser";
        v_flex()
            .size_full()
            .items_center()
            .justify_center()
            .gap(px(12.))
            .p(px(24.))
            .child(
                div()
                    .text_center()
                    .text_size(px(style::size::LABEL))
                    .text_color(p.secondary)
                    .child(format!(
                        "{} is a web page. It opens in your browser for now.",
                        panel.title
                    )),
            )
            .child(
                tipped(
                    div()
                        .id("hl-web-open")
                        .px(px(12.))
                        .py(px(5.))
                        .rounded(px(6.))
                        .bg(bg)
                        .border_1()
                        .border_color(edge)
                        .cursor_pointer()
                        .child(
                            div()
                                .text_size(px(style::size::LABEL))
                                .text_color(p.fg)
                                .child(label),
                        ),
                    format!("Open {url}"),
                )
                .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                    crate::files::open_web(&url.clone(), cx)
                })),
            )
            .into_any_element()
    }

    pub(crate) fn render_list_panel(
        &mut self,
        thread: &ThreadSummary,
        id: &str,
        items: Vec<PanelItem>,
        above: Vec<AnyElement>,
        p: Palette,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let reserves = items.iter().any(|i| i.symbol().is_some());
        let headings = PanelItem::headings(&items);
        let mut list = v_flex().py(px(8.)).children(above);
        for (index, item) in items.iter().enumerate() {
            if let Some(heading) = headings[index].clone() {
                list = list.child(self.heading(
                    crate::highlights::Heading {
                        key: format!("panel-{index}"),
                        title: heading,
                        icon: None,
                        count: None,
                        folded: false,
                        foldable: false,
                        accessory: None,
                    },
                    p,
                    cx,
                ));
            }
            list = list.child(self.list_row(item, index, reserves, thread, p, cx));
        }
        let scroll = self
            .panels
            .list_scrolls
            .entry(id.to_owned())
            .or_default()
            .clone();
        let bar = ElementId::Name(format!("list-panel-bar-{id}").into());
        with_scroll_bar(
            div().id("list-panel").overflow_y_scroll().child(list),
            &scroll,
            bar,
        )
        .size_full()
        .into_any_element()
    }

    /// A row with a link or a file opens it the way a highlight does.
    fn list_row(
        &mut self,
        item: &PanelItem,
        index: usize,
        reserves: bool,
        thread: &ThreadSummary,
        p: Palette,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        // Each tone has its shape (`PanelItem::symbol`) and one of the
        // colour-blind-safe status colours (issue #67).
        let color = match item.tone_kind() {
            Some("attention") => Some(p.needs_you),
            Some("failed") => Some(p.status_failed),
            Some("warning") => Some(p.warning),
            Some("working") | Some("done") => Some(p.progress),
            _ => None,
        };
        // A row's detail is usually a sentence, so it gets two lines and keeps its start.
        let mut row = PaneRow::new(
            SharedString::from(format!("panel-row-{index}")),
            item.title.clone(),
        )
        .icon_opt(item.symbol())
        .tinted(color)
        .turning(item.tone_kind() == Some("working") && item.own_icon().is_none())
        .reserves_icon(reserves)
        .trailing(item.trailing.clone())
        // A row with its own icon gets its tone's shape at the end of the
        // line too, so the tone isn't told by the icon's colour alone.
        .trailing_symbol(item.own_icon().and(item.tone_symbol()))
        .detail(item.detail.clone())
        .detail_lines(2);
        let (path, url, title) = (item.path.clone(), item.url.clone(), item.title.clone());
        let thread2 = thread.clone();
        if path.is_some() || url.is_some() {
            let (path2, url2, title2) = (path.clone(), url.clone(), title.clone());
            let thread3 = thread2.clone();
            row = row.on_click(move |this, _, cx| {
                if let Some(path) = &path2 {
                    this.preview_path(path, Some(title2.clone()), &thread3, cx);
                } else if let Some(url) = &url2 {
                    this.follow_link(url, cx);
                }
            });
            let (path3, url3, title3) = (path, url, title);
            row = row.on_menu(move |this, pos, window, cx| {
                let items = if let Some(path) = &path3 {
                    SidePane::file_menu(path, &title3, &thread2)
                } else if let Some(url) = &url3 {
                    SidePane::link_menu(url)
                } else {
                    vec![]
                };
                if !items.is_empty() {
                    this.open_menu(items, pos, window, cx);
                }
            });
        }
        row.render(p, cx).into_any_element()
    }

    /// Runs an action chip (`runAction`): the runner sends a prompt action as
    /// a message or runs a command action; a url action opens its page here.
    pub(crate) fn run_action(
        &mut self,
        action: &Action,
        thread_id: String,
        cx: &mut Context<Self>,
    ) {
        if action.kind == "url" {
            match action.url.as_deref().filter(|u| core::is_web_page(u)) {
                Some(url) => crate::files::open_web(url, cx),
                None => self.note_error(format!("{} has no web page to open.", action.title), cx),
            }
            return;
        }
        let key = panel_key(&thread_id, &action.id);
        if !self.panels.running.insert(key.clone()) {
            return;
        }
        cx.notify();
        let (title, patch) = (action.title.clone(), action.patch.clone());
        let going = crate::call_action(
            self.client.clone(),
            "actions.run",
            json!({ "threadId": thread_id, "actionId": action.id }),
        );
        cx.spawn(async move |this, cx| {
            let res = going.await;
            this.update(cx, |t, cx| {
                t.panels.running.remove(&key);
                match res {
                    Ok(_) => t.refill_lists(&thread_id, &patch, cx),
                    Err(e) => t.note_error(format!("{title} didn't run: {}", e.message), cx),
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// A plugin's button ran, so what its lists on show say may
    /// not hold (Start most of all: they were waiting for it). They're asked
    /// for again now, not in up to `LIST_REFRESH`.
    fn refill_lists(&mut self, thread_id: &str, patch: &str, cx: &mut Context<Self>) {
        let Some(app) = self.app.upgrade() else {
            return;
        };
        let panels = app.read(cx).threads.get(thread_id).map(|t| t.panels());
        for panel in panels.unwrap_or_default() {
            if panel.kind == "list"
                && panel.patch == patch
                && self.panel_polling(thread_id, &panel.id)
            {
                self.refresh_panel(thread_id, &panel.id, cx);
            }
        }
    }

    /// The thread's actions as shelves on the composer's top edge
    /// (`ActionChips`): a tab for each place the chips came from, led by its
    /// badge, the chips grouped by plugin with a hairline between, as many as
    /// fit `room` and the rest under "+N". A press runs the action; a running
    /// one shows a spinner and stops taking clicks. Inside a row of pills over
    /// the box they read as part of writing a message, which Mike didn't
    /// want (30 Oct), and the GPUI app had them that way until 11 Nov.
    pub(crate) fn render_action_chips(
        &mut self,
        thread: &ThreadSummary,
        room: f32,
        project_icons: &HashMap<String, crate::sidebar::ProjectIcon>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let actions = thread.actions();
        let patches = thread.patches();
        let waiting: Vec<PatchInfo> = patches.iter().filter(|p| p.can_trust()).cloned().collect();
        if actions.is_empty() && waiting.is_empty() {
            return None;
        }
        let p = palette(cx);
        let chip_size = px(style::size::CHIP);
        let measure = |text: &str, window: &Window| -> f32 {
            let font = window.text_style().font();
            let run = TextRun {
                len: text.len(),
                font,
                color: Hsla::default(),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            f32::from(
                window
                    .text_system()
                    .shape_line(SharedString::from(text.to_owned()), chip_size, &[run], None)
                    .width,
            )
        };
        // Each piece's width, as ActionChipsFit adds them up.
        let z = style::zoomed;
        let chip_width = |a: &Action, window: &Window| {
            z(8.)
                + z(13.)
                + z(5.)
                + measure(&a.title, window)
                + a.badge
                    .map_or(0., |n| z(5.) + measure(&badge_text(n), window) + z(10.))
                + z(8.)
        };
        let tab = |inner: f32| z(6.) * 2. + inner;
        let label = setup_hooks::trust_label(&waiting);
        let waiting_width = (!waiting.is_empty())
            .then(|| tab(z(8.) + z(11.) + z(5.) + measure(&label, window) + z(8.)));
        let more_width =
            |n: usize, window: &Window| tab(z(6.) + measure(&format!("+{n}"), window) + z(6.));
        let widths: HashMap<String, f32> = actions
            .iter()
            .map(|a| (a.id.clone(), chip_width(a, window)))
            .collect();
        let row_width = |shown: usize, window: &Window| -> f32 {
            let mut parts: Vec<f32> = waiting_width.into_iter().collect();
            for shelf in core::ActionShelf::shelves(&actions[..shown], &patches) {
                let mut items = vec![z(18.) + z(2.) * 2., 1. + z(2.) * 2.];
                for (index, group) in shelf.groups.iter().enumerate() {
                    if index > 0 {
                        items.push(1. + z(2.) * 2.);
                    }
                    items.extend(
                        group
                            .iter()
                            .map(|a| widths.get(&a.id).copied().unwrap_or(0.)),
                    );
                }
                parts.push(tab(
                    items.iter().sum::<f32>() + z(2.) * (items.len() as f32 - 1.)
                ));
            }
            if shown < actions.len() {
                parts.push(more_width(actions.len() - shown, window));
            }
            parts.iter().sum::<f32>() + z(6.) * (parts.len().max(1) as f32 - 1.)
        };
        // Half a point for rounding, as Swift's `shown` allows.
        let shown = (0..=actions.len())
            .rev()
            .find(|n| row_width(*n, window) <= room + 0.5)
            .unwrap_or(0);
        let (fill, edge) = (
            style::primary_opacity(cx, if cx.theme().is_dark() { 0.05 } else { 0.035 }),
            style::hairline(cx),
        );
        let shelf_tab = move || {
            h_flex()
                .flex_none()
                .items_center()
                .gap(px(2.))
                .px(px(6.))
                .py(px(4.))
                .rounded_tl(px(10.))
                .rounded_tr(px(10.))
                .bg(fill)
                .border_t(gpui_kit::px(0.5))
                .border_l(gpui_kit::px(0.5))
                .border_r(gpui_kit::px(0.5))
                .border_color(edge)
        };
        let hairline = move || {
            div()
                .flex_none()
                .mx(px(2.))
                .w(gpui_kit::px(1.))
                .h(px(14.))
                .bg(p.card_border)
        };
        let mut row = h_flex().items_end().gap(px(6.));
        if !waiting.is_empty() {
            let tip = setup_hooks::trust_tip(&waiting);
            row = row.child(
                shelf_tab().child(
                    tipped(
                        div()
                            .id("action-trust")
                            .flex()
                            .items_center()
                            .gap(px(5.))
                            .px(px(8.))
                            .py(px(4.))
                            .rounded(px(6.))
                            .cursor_pointer()
                            .hover(move |s| s.bg(p.hover)),
                        tip,
                    )
                    .child(icon("lock.shield", 11., style::needs_you(cx)))
                    .child(div().text_size(chip_size).text_color(p.fg).child(label))
                    .on_click(cx.listener(|this, _: &ClickEvent, _, cx| this.show_setup_hooks(cx))),
                ),
            );
        }
        for (index, shelf) in core::ActionShelf::shelves(&actions[..shown], &patches)
            .into_iter()
            .enumerate()
        {
            let from = match (&shelf.origin, shelf.groups.as_slice()) {
                (core::PanelOrigin::Project(id), _) => {
                    crate::panel_icons::project_title(id, thread)
                }
                // With two plugins' chips on it, each chip's own tip says which.
                (core::PanelOrigin::Plugin, [one]) => {
                    one.first().and_then(|a| core::plugin_name(&a.patch))
                }
                _ => None,
            };
            let badge_tip = shelf.origin.tip("These buttons", from.as_deref());
            let badge_face: AnyElement = match &shelf.origin {
                core::PanelOrigin::Project(_) => {
                    match crate::panel_icons::project_mark(&shelf.origin, thread, project_icons) {
                        Some(mark) => project_badge_face(mark, p),
                        None => div().into_any_element(),
                    }
                }
                other => crate::panel_icons::glyph(
                    other
                        .symbol()
                        .unwrap_or(threadbear_core::plugin_sections::PLUGIN_ICON),
                    10.,
                    Some(p.secondary),
                ),
            };
            let mut tab_el = shelf_tab()
                .child(
                    tipped_as(
                        div()
                            .id(("action-shelf-badge", index))
                            .flex()
                            .flex_none()
                            .items_center()
                            .justify_center()
                            .size(px(18.))
                            .mx(px(2.)),
                        badge_tip,
                        gpui_kit::Role::Image,
                    )
                    .child(badge_face),
                )
                .child(hairline());
            for (group_index, group) in shelf.groups.iter().enumerate() {
                if group_index > 0 {
                    tab_el = tab_el.child(hairline());
                }
                for action in group {
                    tab_el = tab_el.child(self.action_chip(action, thread, cx));
                }
            }
            row = row.child(tab_el);
        }
        if shown < actions.len() {
            let more: Vec<Action> = actions[shown..].to_vec();
            row = row.child(shelf_tab().child(self.more_chip(more, thread, cx)));
        }
        Some(row.into_any_element())
    }

    /// One chip on a shelf (`ActionChip`): the plugin's own icon in colour, or
    /// its symbol, the title and its live count. The shelf is the chips'
    /// frame, so each is only a fill under the pointer.
    fn action_chip(
        &mut self,
        action: &Action,
        thread: &ThreadSummary,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let p = palette(cx);
        let running = self
            .panels
            .running
            .contains(&panel_key(&thread.id, &action.id));
        let (action2, thread_id) = (action.clone(), thread.id.clone());
        let symbol = core::action_glyph(action).to_owned();
        tipped(
            div()
                .id(SharedString::from(format!("action-{}", action.id)))
                .flex()
                .flex_none()
                .items_center()
                .gap(px(5.))
                .px(px(8.))
                .py(px(4.))
                .rounded(px(6.))
                .when(!running, |s| {
                    s.cursor_pointer().hover(move |s| s.bg(p.hover))
                }),
            chip_tip(action),
        )
        .when(running, |s| {
            s.child(Spinner::new().with_size(px(11.)).color(p.secondary))
        })
        .when(!running, |s| {
            s.child(crate::panel_icons::own_icon(
                action.icon_file.as_deref(),
                &symbol,
                11.,
                Some(p.secondary),
                thread.is_remote(),
            ))
        })
        .child(
            div()
                .text_size(px(style::size::CHIP))
                .text_color(p.fg)
                .whitespace_nowrap()
                .child(action.title.clone()),
        )
        .when_some(action.badge, |s, n| {
            s.child(
                div()
                    .px(px(5.))
                    .rounded_full()
                    .bg(style::primary_opacity(cx, 0.08))
                    .text_size(px(style::size::SMALL))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(p.secondary)
                    .child(badge_text(n)),
            )
        })
        .when(!running, |s| {
            s.on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                this.run_action(&action2, thread_id.clone(), cx)
            }))
        })
        .into_any_element()
    }

    /// "+N" on a shelf of its own (`ActionChipsMoreTab`): the chips that
    /// didn't fit, in a menu.
    fn more_chip(
        &mut self,
        more: Vec<Action>,
        thread: &ThreadSummary,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        use gpui_kit::component::popover::Popover;
        let tip = more
            .iter()
            .map(|a| a.title.clone())
            .collect::<Vec<_>>()
            .join(", ");
        let (pane, thread_id) = (cx.entity().downgrade(), thread.id.clone());
        let count = more.len();
        style::menu::popover(Popover::new("actions-more"), cx)
            .anchor(Anchor::BottomLeft)
            .trigger(MoreTrigger { count, tip })
            .content(move |_, _, cx| {
                let popover = cx.entity();
                // A menu, drawn as the app's are (style::menu).
                v_flex()
                    .min_w(gpui_kit::px(200.))
                    .children(more.iter().enumerate().map(|(i, action)| {
                        let (pane, thread_id, action, popover) = (
                            pane.clone(),
                            thread_id.clone(),
                            action.clone(),
                            popover.clone(),
                        );
                        style::menu::row(
                            ("action-more-row", i),
                            Some(crate::icons::symbol("bolt")),
                            cx,
                        )
                        .child(action.title.clone())
                        .on_click(move |_, window, cx| {
                            popover.update(cx, |s, cx| s.dismiss(window, cx));
                            pane.update(cx, |pane, cx| {
                                pane.run_action(&action, thread_id.clone(), cx)
                            })
                            .ok();
                        })
                    }))
            })
            .into_any_element()
    }

    /// Whether the chip row has any chips, so the host can leave it out.
    pub(crate) fn has_action_chips(thread: &ThreadSummary) -> bool {
        thread.actions.as_ref().is_some_and(|a| !a.is_empty())
            || thread.patches().iter().any(PatchInfo::can_trust)
    }

    #[cfg(feature = "automation")]
    pub(crate) fn fill_panel_dump(
        &self,
        pane: &mut serde_json::Map<String, Value>,
        thread: &ThreadSummary,
        id: &str,
        cx: &App,
    ) {
        let Some(panel) = thread.panels().into_iter().find(|p| p.id == id) else {
            return;
        };
        let key = panel_key(&thread.id, id);
        match panel.kind.as_str() {
            "list" => match self.panels.renders.get(&key) {
                None => {
                    pane.insert("empty".into(), json!("Loading…"));
                }
                Some(render) => match render.items.as_ref().filter(|i| !i.is_empty()) {
                    None => {
                        self.fill_sign_ins_dump(pane, render, &panel.title, cx);
                    }
                    Some(items) => {
                        self.fill_sign_ins_dump(pane, render, &panel.title, cx);
                        let headings = PanelItem::headings(items);
                        let mut sections: Vec<Value> = vec![];
                        for (index, item) in items.iter().enumerate() {
                            let new_section = headings[index]
                                .clone()
                                .or_else(|| sections.is_empty().then(String::new));
                            if let Some(heading) = new_section {
                                sections.push(json!({ "key": heading, "title": heading, "count": 0, "folded": false, "rows": [] }));
                            }
                            let last = sections.last_mut().expect("a section");
                            let row = json!({ "title": item.title, "trailing": item.trailing, "detail": item.detail, "symbol": item.icon.clone().filter(|i| !i.is_empty()).or_else(|| item.tone_kind().map(str::to_owned)), "tone": item.tone_kind(), "mark": item.symbol(), "toneMark": item.own_icon().and(item.tone_symbol()) });
                            last["rows"].as_array_mut().expect("rows").push(row);
                            last["count"] = json!(last["count"].as_i64().unwrap_or(0) + 1);
                        }
                        pane.insert("list".into(), Value::Array(sections));
                    }
                },
            },
            "image" => {
                let shown = self
                    .panels
                    .renders
                    .get(&key)
                    .and_then(|r| r.image.as_ref())
                    .and_then(|i| match (i.width, i.height) {
                        (Some(w), Some(h)) => Some(format!("picture {w}x{h}")),
                        _ => None,
                    });
                let note = self.panels.renders.get(&key).and_then(|r| r.note.clone());
                pane.insert(
                    "image".into(),
                    json!(shown
                        .or(note)
                        .unwrap_or_else(|| "Taking a screenshot…".to_owned())),
                );
            }
            _ => {}
        }
    }
}

/// The `action` automation command: runs it (Swift waits for a command to
/// finish; here a step reads the result from the dump's `actions`).
#[cfg(feature = "automation")]
pub(crate) fn action_command(
    side: &Entity<SidePane>,
    thread: &ThreadSummary,
    cmd: &Value,
    cx: &mut App,
) -> Result<Value, String> {
    let id = cmd["id"].as_str().unwrap_or("");
    let actions = thread.actions();
    let Some(action) = actions.into_iter().find(|a| a.id == id) else {
        return Err(format!(
            "no action {id}; this thread has {}",
            thread
                .actions()
                .iter()
                .map(|a| a.id.clone())
                .collect::<Vec<_>>()
                .join(", ")
        ));
    };
    side.update(cx, |pane, cx| {
        pane.run_action(&action, thread.id.clone(), cx)
    });
    Ok(json!(format!("ok ran {id}")))
}

/// The `actions` part of the dump, the Swift app's shape.
#[cfg(feature = "automation")]
pub(crate) fn actions_dump(pane: &SidePane, thread: &ThreadSummary) -> Value {
    Value::Array(thread.actions().iter().map(|a| json!({ "id": a.id, "title": a.title, "kind": a.kind, "running": pane.panels.running.contains(&panel_key(&thread.id, &a.id)) })).collect())
}

/// A chip's live count as it reads: "99+" past 99.
fn badge_text(n: i64) -> String {
    if n > 99 {
        "99+".to_owned()
    } else {
        n.to_string()
    }
}

/// What a chip does, then where it's from (`ActionChip.tip`): "From the
/// checks plugin, in threadbear", so a chip's origin is a hover away.
fn chip_tip(action: &Action) -> String {
    let what = action
        .note
        .clone()
        .or_else(|| action.command.clone())
        .or_else(|| action.prompt.clone())
        .or_else(|| action.url.clone())
        .unwrap_or_else(|| action.title.clone());
    let Some(plugin) = core::plugin_name(&action.patch) else {
        return what;
    };
    let folder = action
        .folder
        .as_deref()
        .map(|f| format!(", in {}", threadbear_core::inbox::folder_name(f)))
        .unwrap_or_default();
    format!("{what}\nFrom the {plugin} plugin{folder}")
}

/// A shelf's project badge: the project's picture, its symbol, or its letter.
fn project_badge_face(mark: crate::panel_icons::ProjectMark, p: Palette) -> AnyElement {
    match mark.icon {
        Some(crate::sidebar::ProjectIcon {
            image_path: Some(path),
            ..
        }) => {
            let letter = mark.letter.clone();
            img(crate::fit_picture::icon_source(&path, Some(14.)))
                .size(px(14.))
                .rounded(px(3.))
                .object_fit(ObjectFit::Contain)
                .with_fallback(move || {
                    div()
                        .text_size(px(10.))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(p.secondary)
                        .child(letter.clone())
                        .into_any_element()
                })
                .into_any_element()
        }
        Some(crate::sidebar::ProjectIcon {
            symbol: Some(symbol),
            ..
        }) => crate::panel_icons::glyph(&symbol, 11., Some(p.secondary)),
        _ => div()
            .text_size(px(10.))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(p.secondary)
            .child(mark.letter)
            .into_any_element(),
    }
}

/// "+N" (`ActionChipsMoreTab`'s label), as the popover's trigger.
#[derive(IntoElement)]
struct MoreTrigger {
    count: usize,
    tip: String,
}

impl gpui_kit::component::Selectable for MoreTrigger {
    fn selected(self, _: bool) -> Self {
        self
    }
    fn is_selected(&self) -> bool {
        false
    }
}

impl RenderOnce for MoreTrigger {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let p = palette(cx);
        tipped(
            div()
                .id("actions-more-button")
                .px(px(6.))
                .py(px(4.))
                .rounded(px(6.))
                .cursor_pointer()
                .hover(move |s| s.bg(p.hover)),
            self.tip,
        )
        .child(
            div()
                .text_size(px(style::size::CHIP))
                .text_color(p.secondary)
                .child(format!("+{}", self.count)),
        )
    }
}
