//! Hiding and showing the Threads list's sections
//! (`threadbear_core::section_choices`): the menu from a right-click on the
//! list's background or a heading, with a tick per section, how much it
//! holds, the views whose tasks show in the Inbox (inbox_tasks.rs) and Show
//! All Sections. A heading's starts with Hide and its name,
//! as a full list has hardly any background to click. Show Hibernating and
//! Show Archived bring a hidden one back until it's folded.

use crate::app::Threadbear;
use crate::sidebar::{MenuAction, MenuRow};
use crate::style::{self, px};
use gpui_kit::prelude::*;
use gpui_kit::*;

/// What a line of the menu does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SectionAction {
    /// Takes the section out of the list, even one only back for now.
    Hide(&'static str),
    /// Its tick: hides it for good, or keeps it in the list.
    Toggle(&'static str),
    /// Reads a plugin's section again now (plugin_sections.rs).
    Refresh(&'static str),
    ShowAll,
}

impl Threadbear {
    /// Whether the section is in the list: not hidden, or brought back for
    /// now. A search looks through them all, so it doesn't ask.
    pub(crate) fn section_shows(&self, key: &str) -> bool {
        self.sidebar.choices.is_shown(key) || self.sidebar.peeked.contains(key)
    }

    fn section_menu_rows(&self, heading: Option<&'static str>, cx: &App) -> Vec<MenuRow> {
        let mut rows = Vec::new();
        // A search's Agent Archive heading isn't one of these.
        let heading = heading.filter(|k| self.section_keys().any(|s| s == *k));
        if let Some(key) = heading.filter(|k| self.section_shows(k)) {
            rows.push(MenuRow::item(
                format!("Hide {}", self.title_of_section(key)),
                "eye.slash",
                MenuAction::Section(SectionAction::Hide(key)),
            ));
            rows.extend(self.plugin_section_menu(key));
            rows.push(MenuRow::separator());
        }
        rows.push(MenuRow::heading("Show in this list"));
        let sections = self.shown_sections(cx, crate::now_ms());
        // A search's sections hold only what it found.
        let searching = !self.search.read(cx).value().trim().is_empty();
        for key in self.sidebar.section_order.iter().copied() {
            // A plugin's keeps its place in the order while it's off.
            if !self.section_keys().any(|s| s == key) {
                continue;
            }
            let row = MenuRow::item(
                self.title_of_section(key),
                self.symbol_of_section(key),
                MenuAction::Section(SectionAction::Toggle(key)),
            )
            // One only back for now has no tick: ticking it keeps it.
            .checked(self.sidebar.choices.is_shown(key));
            let threads = sections
                .iter()
                .find(|s| s.key == key)
                .map_or(0, |s| s.rows.len());
            let count = if key == "inbox" {
                Some(threads + self.inbox_tasks(cx).len())
            } else if self.plugin_sections.get(key).is_some() {
                // None until it's been read, which a hidden one isn't.
                self.plugin_sections.count(key)
            } else {
                Some(threads)
            };
            rows.push(match count.filter(|_| !searching) {
                Some(count) => row.with_detail(count.to_string()),
                None => row,
            });
        }
        rows.push(MenuRow::separator());
        rows.extend(self.inbox_views_menu());
        let all = MenuRow::item(
            "Show All Sections",
            "eye",
            MenuAction::Section(SectionAction::ShowAll),
        );
        rows.push(
            if self
                .section_keys()
                .all(|k| self.sidebar.choices.is_shown(k))
            {
                all.disabled()
            } else {
                all
            },
        );
        rows
    }

    /// The menu, from a right-click on `heading`, or on the background.
    pub(crate) fn open_section_menu(
        &mut self,
        heading: Option<&'static str>,
        position: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let rows = self.section_menu_rows(heading, cx);
        self.open_menu(None, rows, position, false, window, cx);
    }

    pub(crate) fn run_section_action(&mut self, action: SectionAction, cx: &mut Context<Self>) {
        match action {
            SectionAction::Hide(key) => {
                self.sidebar.choices.set_shown(key, false);
                self.sidebar.peeked.remove(key);
            }
            SectionAction::Toggle(key) => {
                let shown = self.sidebar.choices.is_shown(key);
                self.sidebar.choices.set_shown(key, !shown);
                self.sidebar.peeked.remove(key);
            }
            SectionAction::Refresh(key) => return self.refresh_plugin_section(key, cx),
            SectionAction::ShowAll => {
                for key in self.section_keys().collect::<Vec<_>>() {
                    self.sidebar.choices.set_shown(key, true);
                }
                self.sidebar.peeked.clear();
            }
        }
        self.sidebar_settings_changed(cx);
        self.notify_threads_panel(cx);
        cx.notify();
    }

    /// Brings a hidden section back for now, for a command that names it.
    pub(crate) fn peek_section(&mut self, key: &'static str) {
        if !self.sidebar.choices.is_shown(key) {
            self.sidebar.peeked.insert(key);
        }
    }

    /// In place of the list when no section is left in it: they're all
    /// hidden, or the ones that aren't are empty.
    pub(crate) fn render_no_sections_note(&self, color: Hsla) -> AnyElement {
        let all_hidden = !self.section_keys().any(|k| self.section_shows(k));
        div()
            .px(px(crate::sidebar::metrics::LEADING))
            .pt(px(14.))
            .text_size(px(style::size::SIDEBAR_PREVIEW))
            .text_color(color)
            .child(if all_hidden {
                "Every section is hidden. Right-click here to bring one back."
            } else {
                "Nothing in the sections you're showing. Right-click here to show more."
            })
            .into_any_element()
    }
}
