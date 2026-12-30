//! The sections plugins add to the Threads list, drawn as the Inbox's tasks
//! are (`threadbear_core::plugin_sections` has the rules): a heading that
//! folds, drags and ticks off like any other, its count always beside it, and
//! a mark there when they couldn't be read. A row goes to a web page or to a
//! thread; the arrow keys walk threads only, so they pass these by.
use crate::app::Threadbear;
use crate::sidebar::{icon, metrics::*, section_symbol, tipped, MenuRow, Palette};
use crate::style::{self, px};
use crate::tips::Tip as _;
use crate::{call, icons, now_ms};
use gpui_kit::component::{h_flex, v_flex, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;
use std::sync::Arc;
use threadbear_client::runner::{BAD_PARAMS, BUSY, CLOSED, NOT_CONNECTED};
use threadbear_core::inbox::{self, ThreadSummary};
use threadbear_core::plugin_sections::{
    is_plugin_key, with_plugin_sections, Ask, Goes, NoAnswer, PluginSection, SectionRow,
    PLUGIN_ICON,
};
use threadbear_core::section_choices::section_title;
use threadbear_core::section_drag::{section_key_by_name, DEFAULT_SECTION_ORDER};

/// From the tile to the words, as an Inbox task's (inbox_tasks.rs).
const TEXT_GAP: f32 = 14.;

/// The icon, or the plugins' own where this build has none of that name.
pub(crate) fn known(symbol: &str) -> &str {
    if icons::try_symbol(symbol).is_some() {
        symbol
    } else {
        PLUGIN_ICON
    }
}

impl Threadbear {
    /// The sections that are on, as the runner's list of plugins says.
    pub(crate) fn set_plugin_sections(&mut self, on: Vec<PluginSection>) {
        self.plugin_sections.set_on(on);
        self.sidebar.section_order = self.with_plugins_placed(&self.sidebar.section_order);
    }

    /// `order` with every section that's on in it somewhere.
    pub(crate) fn with_plugins_placed(&self, order: &[&'static str]) -> Vec<&'static str> {
        with_plugin_sections(order, self.plugin_sections.on().iter().map(|s| s.key))
    }

    /// The sections there are: Threadbear's own, and the plugins' that are on.
    pub(crate) fn section_keys(&self) -> impl Iterator<Item = &'static str> + '_ {
        DEFAULT_SECTION_ORDER
            .into_iter()
            .chain(self.plugin_sections.on().iter().map(|s| s.key))
    }

    pub(crate) fn title_of_section(&self, key: &str) -> &'static str {
        match self.plugin_sections.get(key) {
            Some(s) => s.title,
            None => section_title(key),
        }
    }

    pub(crate) fn symbol_of_section(&self, key: &str) -> &'static str {
        match self.plugin_sections.get(key) {
            Some(s) => known(s.icon),
            None => section_symbol(key),
        }
    }

    /// The section a script means by its title, or its key.
    #[cfg(feature = "automation")]
    pub(crate) fn section_named(&self, name: &str) -> Option<&'static str> {
        section_key_by_name(name).or_else(|| {
            self.plugin_sections
                .on()
                .iter()
                .find(|s| s.key == name || s.title.eq_ignore_ascii_case(name.trim()))
                .map(|s| s.key)
        })
    }

    /// Whether a section of `shown_sections` has its heading in the list: not
    /// one that's hidden, nor an empty one other than the Inbox (that too
    /// while searching, which looks through the hidden ones).
    pub(crate) fn section_drawn(
        &self,
        section: &inbox::Section<Arc<ThreadSummary>>,
        searching: bool,
    ) -> bool {
        if searching {
            return !section.rows.is_empty();
        }
        self.section_shows(section.key)
            && (!section.rows.is_empty()
                || section.key == "inbox"
                || self.plugin_sections.draws(section.key))
    }

    /// Asks for the rows of each that can be seen and is due. Run as the
    /// Threads list draws, so not while its window's out of sight or another
    /// page is up; it draws again every 20 seconds with nothing else going on.
    pub(crate) fn ask_plugin_sections(&mut self, cx: &mut Context<Self>) {
        if self.plugin_sections.on().is_empty() || !self.search.read(cx).value().trim().is_empty() {
            return;
        }
        let (choices, peeked) = (&self.sidebar.choices, &self.sidebar.peeked);
        let asks = self
            .plugin_sections
            .due(now_ms(), |k| choices.is_shown(k) || peeked.contains(k));
        for ask in asks {
            self.send_ask(ask, cx);
        }
    }

    /// Refresh, and a click on the mark: read again now.
    pub(crate) fn refresh_plugin_section(&mut self, key: &str, cx: &mut Context<Self>) {
        if let Some(ask) = self.plugin_sections.refresh(key, now_ms()) {
            self.send_ask(ask, cx);
            self.notify_threads_panel(cx);
        }
    }

    fn send_ask(&mut self, ask: Ask, cx: &mut Context<Self>) {
        let client = self.client.clone();
        cx.spawn(async move |this, cx| {
            let params = json!({ "key": ask.key, "fresh": ask.fresh });
            let answer = call(client, "plugins.readSection", params).await;
            this.update(cx, |this, cx| {
                let got = answer.as_ref().map_err(|e| match e.code {
                    NOT_CONNECTED | CLOSED | BUSY => NoAnswer::Offline,
                    BAD_PARAMS => NoAnswer::NotOn,
                    _ => NoAnswer::Failed(e.message.clone()),
                });
                // One he asked for says why it can't, wherever that shows.
                let why = answer.as_ref().err().filter(|_| ask.fresh);
                if this.plugin_sections.answered(&ask, got, now_ms()) {
                    if let Some(e) = why {
                        this.show_error(e.message.clone(), cx);
                    }
                    this.notify_threads_panel(cx);
                }
            })
            .ok();
        })
        .detach();
    }

    /// At the end of its heading: turning while a Refresh is under way, or
    /// why the last read failed.
    pub(crate) fn render_section_mark(
        &self,
        key: &'static str,
        p: &Palette,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let slot = || {
            div()
                .flex_none()
                .mt(px(12.))
                .size(px(16.))
                .flex()
                .items_center()
                .justify_center()
        };
        if self.plugin_sections.refreshing(key) {
            let title = self.title_of_section(key);
            return Some(
                tipped!(
                    slot(),
                    SharedString::from(format!("section-reading-{key}")),
                    format!("Refreshing {title}\u{2026}"),
                    Role::GenericContainer
                )
                .child(crate::spinner::TurningArc::new(10., p.faint).layered())
                .into_any_element(),
            );
        }
        let warning = self.plugin_sections.warning(key, now_ms())?;
        let fg = p.fg;
        Some(
            tipped!(
                slot()
                    .cursor_pointer()
                    .text_color(style::needs_you_text(cx))
                    .hover(move |s| s.text_color(fg)),
                SharedString::from(format!("section-warning-{key}")),
                warning
            )
            .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                this.refresh_plugin_section(key, cx);
            }))
            .child(icons::symbol("exclamationmark.triangle").with_size(px(11.)))
            .into_any_element(),
        )
    }

    /// What its heading's menu has besides any section's.
    pub(crate) fn plugin_section_menu(&self, key: &'static str) -> Option<MenuRow> {
        self.plugin_sections.get(key)?;
        let row = MenuRow::item(
            "Refresh",
            "arrow.clockwise",
            crate::sidebar::MenuAction::Section(crate::section_menu::SectionAction::Refresh(key)),
        );
        Some(if self.plugin_sections.refreshing(key) {
            row.disabled()
        } else {
            row
        })
    }

    /// Its rows, keyed for the row motion.
    pub(crate) fn render_plugin_rows(
        &self,
        key: &'static str,
        p: &Palette,
        cx: &mut Context<Self>,
    ) -> Vec<(String, AnyElement)> {
        let (shown, more) = self.plugin_sections.shown(key);
        let mut rows: Vec<(String, AnyElement)> = shown
            .iter()
            .enumerate()
            .map(|(i, row)| {
                (
                    format!("{key}:{i}"),
                    self.render_section_row(key, i, row, p, cx),
                )
            })
            .collect();
        let words = if more > 0 {
            format!("Show {more} more")
        } else if self.plugin_sections.offers_fewer(key) {
            "Show fewer".to_owned()
        } else {
            return rows;
        };
        let hover = p.hover;
        rows.push((
            format!("more:{key}"),
            tipped!(
                h_flex()
                    .gap(px(TEXT_GAP))
                    .pl(px(LEADING))
                    .pr(px(TRAILING))
                    .py(px(5.))
                    .rounded(px(CORNER))
                    .cursor_pointer()
                    .hover(move |s| s.bg(hover)),
                SharedString::from(format!("section-more-{key}")),
                format!("{words} in {}", self.title_of_section(key))
            )
            .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                this.plugin_sections.toggle_all(key);
                this.notify_threads_panel(cx);
            }))
            .child(
                h_flex()
                    .w(px(TILE))
                    .flex_none()
                    .justify_center()
                    .child(icon("ellipsis", style::size::SIDEBAR_BUTTON, p.secondary)),
            )
            .child(
                div()
                    .text_size(px(style::size::SIDEBAR_META + 1.))
                    .text_color(p.secondary)
                    .child(words),
            )
            .into_any_element(),
        ));
        rows
    }

    fn render_section_row(
        &self,
        key: &'static str,
        index: usize,
        row: &SectionRow,
        p: &Palette,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let item = &row.item;
        // One of the colour-blind-safe status colours, with its own shape
        // beside it so it isn't told by colour alone, as in a panel's rows.
        let tone = match item.tone_kind() {
            Some("attention") => Some(style::needs_you_text(cx)),
            Some("failed") => Some(p.failed),
            Some("warning") => Some(p.quiet_job),
            Some("working" | "done") => Some(p.progress),
            _ => None,
        };
        let symbol = item
            .own_icon()
            .map_or_else(|| self.symbol_of_section(key), known);
        let trailing = item.trailing.clone().filter(|t| !t.is_empty());
        let end = (tone.is_some() || trailing.is_some()).then(|| {
            let color = tone.unwrap_or(p.faint);
            h_flex()
                .flex_none()
                .gap(px(4.))
                .text_color(color)
                .children(item.tone_symbol().map(|s| icon(s, 10., color)))
                .children(trailing)
        });
        let line = item.detail.clone().unwrap_or_default();
        let goes = row.goes.clone();
        let hover = p.hover;
        h_flex()
            .id(SharedString::from(format!("section-row-{key}-{index}")))
            .test_support()
            .role(if goes == Goes::Nowhere {
                Role::ListItem
            } else {
                Role::Button
            })
            .aria_label(item.title.clone())
            .tip(row.tip())
            .items_center()
            .gap(px(TEXT_GAP))
            .py(px(row_pad()))
            .pl(px(LEADING))
            .pr(px(TRAILING))
            .rounded(px(CORNER))
            .on_mouse_down(
                MouseButton::Right,
                cx.listener(move |this, ev: &MouseDownEvent, window, cx| {
                    cx.stop_propagation();
                    this.open_section_menu(Some(key), ev.position, window, cx);
                }),
            )
            .when(goes != Goes::Nowhere, |s| {
                s.cursor_pointer()
                    .hover(move |s| s.bg(hover))
                    .on_click(
                        cx.listener(move |this, _: &ClickEvent, window, cx| match &goes {
                            Goes::Page { url, .. } => crate::files::open_web(url, cx),
                            Goes::Thread(id) => this.open_thread_link(id, window, cx),
                            Goes::Nowhere => {}
                        }),
                    )
            })
            .child(
                h_flex()
                    .flex_none()
                    .size(px(TILE))
                    .items_center()
                    .justify_center()
                    .rounded(px(7.))
                    .bg(p.tile)
                    .child(icon(symbol, 13., p.secondary)),
            )
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .gap(px(if style::compact() { 1. } else { 3. }))
                    .child(
                        h_flex()
                            .gap(px(5.))
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .truncate()
                                    .text_size(px(style::size::SIDEBAR_TITLE))
                                    .line_height(px(17.))
                                    .text_color(p.fg)
                                    .child(item.title.clone()),
                            )
                            // It leaves Threadbear, which a thread's row doesn't.
                            .when(matches!(row.goes, Goes::Page { .. }), |s| {
                                s.child(icon("arrow.up.right", 10., p.faint).flex_none())
                            }),
                    )
                    .when(!line.is_empty() || end.is_some(), |s| {
                        s.child(
                            h_flex()
                                .gap(px(6.))
                                .text_size(px(style::size::SIDEBAR_META + 1.))
                                .line_height(px(15.))
                                .text_color(p.secondary)
                                .child(div().flex_1().min_w_0().truncate().child(line))
                                .children(end),
                        )
                    }),
            )
            .into_any_element()
    }

    /// What `dump` says of a plugin's section besides what it says of any.
    #[cfg(feature = "automation")]
    pub(crate) fn plugin_section_dump(&self, key: &str) -> Option<serde_json::Value> {
        self.plugin_sections.get(key)?;
        let (shown, more) = self.plugin_sections.shown(key);
        let rows: Vec<_> = shown
            .iter()
            .map(|r| {
                let goes = match &r.goes {
                    Goes::Nowhere => String::new(),
                    Goes::Page { host, .. } => host.clone(),
                    Goes::Thread(id) => format!("thread:{id}"),
                };
                json!({ "title": r.item.title, "detail": r.item.detail, "trailing": r.item.trailing, "tone": r.item.tone, "goes": goes, "tip": r.tip() })
            })
            .collect();
        Some(json!({
            "key": key,
            "rows": rows,
            "more": more,
            "warning": self.plugin_sections.warning(key, now_ms()),
            "refreshing": self.plugin_sections.refreshing(key),
        }))
    }
}

/// Whether a heading's count is there while it's open too: a plugin's always
/// is, as how many there are is what it's for.
pub(crate) fn always_counts(key: &str) -> bool {
    is_plugin_key(key)
}
