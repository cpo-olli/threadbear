// Setup and hooks: what a thread's folder would run of its own, once you've
// trusted it. Its repo's setup for new threads (`.threadbear/worktree.json`)
// and its Claude Code settings, each with what it would do, what changed since
// you last trusted it, and Trust. The words are core's
// (highlights.rs, `setup_hooks`); the runner's side is docs/protocol/trust.md.
use crate::highlights::{icon, palette, tipped, with_scroll_bar, Palette, SidePane};
use crate::spinner::Spinner;
use crate::style;
use gpui_kit::component::{h_flex, v_flex, ActiveTheme as _, Sizable as _, StyledExt as _};
use gpui_kit::prelude::*;
use gpui_kit::*;
// Shadows gpui's px, so sizes here follow the app's zoom (style.rs).
use crate::style::px;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::time::Duration;
use threadbear_core::highlights::{setup_hooks as words, PatchInfo};
use threadbear_core::inbox::ThreadSummary;

const ABOUT: &str = "A repo can say how each new thread's own copy of its code is set up, in .threadbear/worktree.json, and a folder's Claude Code settings can run commands. Neither is used until you trust it.";

/// What the section holds between frames (`SidePane::setup_hooks`).
#[derive(Default)]
pub(crate) struct SetupHooksState {
    /// Versions whose Trust has been pressed.
    trusting: HashSet<String>,
    scroll: ScrollHandle,
}

impl SetupHooksState {
    fn trusting(&self, patch: &PatchInfo) -> bool {
        trust_key(patch).is_some_and(|key| self.trusting.contains(&key))
    }
}

/// One version of a file, by what's trusted.
fn trust_key(patch: &PatchInfo) -> Option<String> {
    let (file, hash) = patch.file.as_deref().zip(patch.hash.as_deref())?;
    Some(format!("{file} {hash}"))
}

/// The files a changed one has lines to show for.
fn changed_lines(patch: &PatchInfo) -> impl Iterator<Item = (&str, &str)> {
    patch
        .changes
        .as_ref()
        .filter(|_| patch.untrusted.as_deref() == Some("changed"))
        .and_then(|c| c.files.as_ref())
        .into_iter()
        .flatten()
        .filter_map(|f| Some((f.path.as_str(), f.diff.as_deref()?)))
}

impl SidePane {
    pub(crate) fn render_setup_hooks(
        &mut self,
        thread: &ThreadSummary,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let p = palette(cx);
        let rows = thread.setup_and_hooks();
        // On a project's page they're all the project's (projects.rs,
        // `pane_thread`), so none needs saying where it's from.
        let project_page = self
            .app
            .upgrade()
            .is_some_and(|app| app.read(cx).projects.open.is_some());
        let project_title = |id: &str| self.projects.get(id).map(|p| p.title.clone());
        let groups = if project_page {
            vec![words::Group {
                project_id: None,
                title: None,
                rows,
            }]
        } else {
            words::group(thread, &rows, project_title)
        };
        let mut list = v_flex().p(px(16.)).gap(px(14.));
        let show_headings = groups.len() > 1;
        for group in groups {
            if show_headings {
                list = list.child(group_heading(&group, p, cx));
            }
            for patch in group.rows {
                list = list.child(self.setup_hooks_row(&patch, thread, p, cx));
            }
        }
        list = list.child(
            div()
                .pt(px(6.))
                .text_size(px(style::size::SMALL))
                .text_color(p.faint)
                .child(ABOUT),
        );
        with_scroll_bar(
            div().id("setup-hooks").overflow_y_scroll().child(list),
            &self.setup_hooks.scroll,
            "setup-hooks-bar",
        )
        .size_full()
        .into_any_element()
    }

    fn setup_hooks_row(
        &mut self,
        patch: &PatchInfo,
        thread: &ThreadSummary,
        p: Palette,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let symbol = if patch.is_setup() {
            "hammer"
        } else {
            "terminal"
        };
        let mut row = v_flex().gap(px(4.)).child(
            h_flex()
                .gap(px(6.))
                .items_center()
                .child(icon(symbol, 11., p.secondary))
                .child(
                    div()
                        .text_size(px(style::size::LABEL))
                        .font_weight(FontWeight::MEDIUM)
                        .child(words::name(patch)),
                ),
        );
        if patch.untrusted.is_some() {
            row = row.child(self.trust_line(patch, thread, p, cx));
            // What changed since it was last trusted, and where from, with
            // the lines: a re-ask after your own merge reads differently
            // from new code (nightly retro, 20 Nov 2026).
            for line in words::change_lines(patch) {
                row = row.child(
                    div()
                        .text_size(px(style::size::SMALL))
                        .text_color(p.secondary)
                        .child(line),
                );
            }
            for (file, diff) in changed_lines(patch) {
                row = row.child(diff_block(file, diff, p, cx));
            }
            for grant in patch.grants.iter().flatten() {
                row = row.child(
                    div()
                        .text_size(px(style::size::SMALL))
                        .text_color(p.secondary)
                        .line_clamp(2)
                        .child(grant.clone()),
                );
            }
        } else if let Some(error) = &patch.error {
            row = row.child(
                div()
                    .text_size(px(style::size::DETAIL))
                    .text_color(p.failed)
                    .child(error.clone()),
            );
        } else if patch.is_setup() {
            row = row.child(
                div()
                    .text_size(px(style::size::DETAIL))
                    .text_color(p.secondary)
                    .child(words::SETS_UP),
            );
        }
        if let Some(file) = &patch.file {
            row = row.child(self.setup_hooks_file(file, None, thread, p, cx));
            if patch.untrusted.is_some() {
                let prefix = if patch.is_claude() {
                    "Also trusts"
                } else {
                    "Runs"
                };
                for helper in patch.helpers.iter().flatten() {
                    row = row.child(self.setup_hooks_file(helper, Some(prefix), thread, p, cx));
                }
            }
        }
        row.into_any_element()
    }

    /// Why it waits, and Trust.
    fn trust_line(
        &self,
        patch: &PatchInfo,
        thread: &ThreadSummary,
        p: Palette,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let trusting = self.setup_hooks.trusting(patch);
        let tip = if trusting {
            "Trusting it. The runner reads the folder again, which takes a few seconds."
        } else if patch.is_claude() {
            "Let this folder's Claude Code hooks, status line and MCP servers run on your Mac, and its environment settings (which can change where Claude sends your messages) and permission rules apply, from your next message. Open the files below to read them first."
        } else {
            "Trust this repo's setup: each new thread gets its own copy of the code, and the script named here runs on your Mac to set it up. A script that changes asks you again. Open the file below to read it first."
        };
        let (trusted, thread_id) = (patch.clone(), thread.id.clone());
        let button = tipped(
            div()
                .id(SharedString::from(format!("trust-{}", patch.id)))
                .flex_none()
                .px(px(8.))
                .py(px(3.))
                .rounded(px(5.))
                .bg(style::button_fill(cx))
                .border_1()
                .border_color(style::button_edge(cx))
                .when(!trusting, |s| s.cursor_pointer())
                .child(div().text_size(px(style::size::DETAIL)).child("Trust")),
            tip,
        )
        .when(!trusting, |b| {
            b.on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                this.trust_folder_code(vec![trusted.clone()], thread_id.clone(), cx)
            }))
        });
        h_flex()
            .gap(px(8.))
            .items_center()
            .child(
                div()
                    .min_w_0()
                    .text_size(px(style::size::DETAIL))
                    .text_color(p.needs_you)
                    .child(words::waiting_text(patch)),
            )
            .when(patch.can_trust(), |row| row.child(button))
            .when(trusting, |s| {
                s.child(Spinner::new().with_size(px(11.)).color(p.secondary))
            })
            .into_any_element()
    }

    fn setup_hooks_file(
        &mut self,
        file: &str,
        prefix: Option<&str>,
        thread: &ThreadSummary,
        p: Palette,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let words = match prefix {
            Some(prefix) => format!("{prefix} {}", abbreviate_home(file)),
            None => abbreviate_home(file),
        };
        let (path, thread2) = (file.to_owned(), thread.clone());
        tipped(
            div()
                .id(SharedString::from(format!("setup-hooks-file-{file}")))
                .w_full()
                .truncate()
                .text_size(px(style::size::SMALL))
                .text_color(p.faint)
                .cursor_pointer()
                .child(words),
            if prefix.is_some() {
                "Open this file"
            } else {
                "Open the file"
            },
        )
        .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
            // A file on this runner in its app; another Mac's in the pane.
            if thread2.is_remote() {
                this.preview_path(&path.clone(), None, &thread2, cx);
            } else {
                this.open_externally(&path.clone(), cx);
            }
        }))
        .into_any_element()
    }

    /// Trusts what's waiting in the thread's folder (`patches.trust`), each at
    /// the version it's shown at. The button stays busy until the thread's
    /// update says it's trusted, or a few seconds later in case that never
    /// comes.
    pub(crate) fn trust_folder_code(
        &mut self,
        waiting: Vec<PatchInfo>,
        thread_id: String,
        cx: &mut Context<Self>,
    ) {
        let going: Vec<(String, Value)> = waiting
            .iter()
            .filter(|p| p.can_trust() && !self.setup_hooks.trusting(p))
            .filter_map(|p| {
                Some((
                    trust_key(p)?,
                    json!({ "file": p.file.as_ref()?, "hash": p.hash.as_ref()? }),
                ))
            })
            .collect();
        if going.is_empty() {
            return;
        }
        let (keys, files): (Vec<String>, Vec<Value>) = going.into_iter().unzip();
        self.setup_hooks.trusting.extend(keys.iter().cloned());
        cx.notify();
        let going = crate::call_action(
            self.client.clone(),
            "patches.trust",
            json!({ "threadId": thread_id, "files": files }),
        );
        cx.spawn(async move |this, cx| {
            let res = going.await;
            let failed = res.err().map(|e| e.message);
            if failed.is_none() {
                cx.background_executor().timer(Duration::from_secs(5)).await;
            }
            this.update(cx, |t, cx| {
                for key in keys {
                    t.setup_hooks.trusting.remove(&key);
                }
                if let Some(message) = failed {
                    t.note_error(format!("Couldn't trust that: {message}"), cx);
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    /// The trust chip's press, where each can be read and trusted.
    pub(crate) fn show_setup_hooks(&mut self, cx: &mut Context<Self>) {
        let Some(app) = self.app.upgrade() else {
            return;
        };
        // Afterwards: the app may be mid-update when the pane is drawn.
        cx.defer(move |cx| app.update(cx, |t, cx| t.show_pane(crate::shell::SETUP_HOOKS, cx)));
    }

    #[cfg(feature = "automation")]
    pub(crate) fn fill_setup_hooks_dump(
        &self,
        pane: &mut serde_json::Map<String, Value>,
        thread: &ThreadSummary,
    ) {
        let rows: Vec<Value> = thread
            .setup_and_hooks()
            .iter()
            .map(|patch| {
                let waiting = patch.untrusted.is_some();
                json!({
                    "id": patch.id,
                    "name": words::name(patch),
                    "waiting": waiting.then(|| words::waiting_text(patch)),
                    "changes": words::change_lines(patch),
                    "diffs": changed_lines(patch).map(|(file, _)| file).collect::<Vec<_>>(),
                    "trusting": waiting.then(|| self.setup_hooks.trusting(patch)),
                    "error": patch.error,
                    "file": patch.file,
                })
            })
            .collect();
        pane.insert("setupHooks".into(), Value::Array(rows));
    }
}

/// The project a group's from, which opens its page, or the thread's own
/// folder.
fn group_heading(group: &words::Group, p: Palette, cx: &mut Context<SidePane>) -> AnyElement {
    let title = group.title.clone();
    let heading = div()
        .pb(px(4.))
        .border_b_1()
        .border_color(p.hairline)
        .text_size(px(style::size::DETAIL))
        .font_semibold()
        .text_color(p.secondary)
        .child(title.unwrap_or_else(|| "This thread's folder".to_owned()));
    let Some(project_id) = group.project_id.clone() else {
        return heading.into_any_element();
    };
    tipped(
        heading
            .id(SharedString::from(format!(
                "setup-hooks-project-{project_id}"
            )))
            .cursor_pointer()
            .hover(|s| s.underline()),
        "Open the project",
    )
    .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
        if let Some(app) = this.app.upgrade() {
            app.update(cx, |app, cx| app.open_project_page(&project_id, cx));
        }
    }))
    .into_any_element()
}

fn abbreviate_home(path: &str) -> String {
    let home = crate::files::home_dir();
    match path.strip_prefix(&home) {
        Some(rest) if !home.is_empty() => format!("~{rest}"),
        _ => path.to_owned(),
    }
}

/// A changed file's lines since it was last trusted: `-` red, `+` green,
/// in the code font, under the file's name.
fn diff_block(file: &str, diff: &str, p: Palette, cx: &App) -> AnyElement {
    let mono = cx.theme().mono_font_family.clone();
    let mut block = v_flex()
        .mt(px(2.))
        .px(px(6.))
        .py(px(4.))
        .rounded(px(4.))
        .bg(style::primary_opacity(
            cx,
            if cx.theme().is_dark() { 0.05 } else { 0.035 },
        ))
        .child(
            div()
                .text_size(px(style::size::SMALL))
                .text_color(p.faint)
                .child(words::plain(file)),
        );
    for line in diff.lines() {
        let line = words::plain(line);
        let color = if line.starts_with("+ ") {
            style::added_text(cx)
        } else if line.starts_with("- ") {
            style::removed_text(cx)
        } else {
            p.secondary
        };
        block = block.child(
            div()
                .font_family(mono.clone())
                .text_size(px(style::size::SMALL))
                .text_color(color)
                // Wrapped, never cut: a payload could sit past the edge.
                .child(line),
        );
    }
    block.into_any_element()
}

/// The `trust` automation command.
#[cfg(feature = "automation")]
pub(crate) fn trust_command(
    side: &Entity<SidePane>,
    thread: &ThreadSummary,
    cmd: &Value,
    cx: &mut App,
) -> Result<Value, String> {
    let id = cmd["id"].as_str();
    let waiting: Vec<PatchInfo> = thread
        .setup_and_hooks()
        .into_iter()
        .filter(|p| p.can_trust() && id.is_none_or(|i| p.id == i))
        .collect();
    if waiting.is_empty() {
        return Err("nothing waiting to be trusted".into());
    }
    let names: Vec<String> = waiting.iter().map(|p| p.id.clone()).collect();
    side.update(cx, |pane, cx| {
        pane.trust_folder_code(waiting, thread.id.clone(), cx)
    });
    Ok(json!(format!("ok {}", names.join(" "))))
}
