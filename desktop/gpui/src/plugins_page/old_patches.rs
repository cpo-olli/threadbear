// The patches still in your folders, at the end of the Plugins page's list:
// files that added buttons and panels before plugins did, which nothing runs
// now. Each folder's can be handed to a thread that makes plugins of them, or
// taken off the list. Nothing is here once there are none (the words: core's
// plugins_page.rs, `OldPatches`).
use super::{group_heading, look};
use crate::app::Threadbear;
use crate::call_action;
use crate::push_button::PushButton;
use crate::sidebar::{Palette, LEADING};
use crate::style::{self, px};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::json;
#[cfg(feature = "automation")]
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use threadbear_core::inbox::ThreadSummary;
use threadbear_core::plugins_page::{OldPatches, OLD_PATCHES, OLD_PATCHES_LINE};

/// What's under way for them (`PluginsState::old`), by folder.
#[derive(Default)]
pub(super) struct Old {
    /// The thread that makes them plugins is starting.
    making: HashSet<String>,
    /// Hidden at once, and back if the runner refuses.
    hiding: HashSet<String>,
    problems: HashMap<String, String>,
}

impl Old {
    pub(super) fn hiding(&self, repo: &str) -> bool {
        self.hiding.contains(repo)
    }
}

impl Threadbear {
    fn make_old_patches_plugins(
        &mut self,
        repo: String,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let old = &mut self.plugins_page.old;
        if !old.making.insert(repo.clone()) {
            return;
        }
        old.problems.remove(&repo);
        cx.notify();
        let params = json!({ "oldPatches": repo });
        let made = move |this: &mut Self,
                         made: Result<ThreadSummary, String>,
                         window: &mut Window,
                         cx: &mut Context<Self>| {
            let old = &mut this.plugins_page.old;
            old.making.remove(&repo);
            match made {
                Ok(thread) => this.open_maker(thread, window, cx),
                Err(why) => {
                    old.problems.insert(repo, why);
                }
            }
            cx.notify();
        };
        self.start_maker(params, window, cx, made);
    }

    fn hide_old_patches(&mut self, repo: String, cx: &mut Context<Self>) {
        let state = &mut self.plugins_page;
        if !state.old.hiding.insert(repo.clone()) {
            return;
        }
        state.old.problems.remove(&repo);
        cx.notify();
        let params = json!({ "repo": repo });
        let going = call_action(self.client.clone(), "plugins.hideOldPatches", params);
        cx.spawn(async move |this, cx| {
            let answer = going.await;
            this.update(cx, |this, cx| {
                let state = &mut this.plugins_page;
                state.old.hiding.remove(&repo);
                match answer {
                    Ok(_) => {
                        state.list.old_patches.retain(|o| o.repo != repo);
                        // Which outdates a list still on its way.
                        this.load_plugins_page(cx);
                    }
                    Err(e) => {
                        state.old.problems.insert(repo, e.message);
                    }
                }
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    pub(super) fn render_old_patches(
        &self,
        of: &[OldPatches],
        p: &Palette,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        if of.is_empty() {
            return None;
        }
        let rows: Vec<AnyElement> = (of.iter())
            .map(|o| self.render_old_patches_row(o, p, cx))
            .collect();
        Some(
            v_flex()
                .child(group_heading(OLD_PATCHES, of.len(), None, p))
                .child(
                    div()
                        .px(px(LEADING))
                        .pb(px(4.))
                        .text_size(px(style::size::DETAIL))
                        .line_height(px(17.))
                        .text_color(p.secondary)
                        .child(OLD_PATCHES_LINE),
                )
                .children(rows)
                .into_any_element(),
        )
    }

    fn render_old_patches_row(
        &self,
        o: &OldPatches,
        p: &Palette,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let old = &self.plugins_page.old;
        let id = |what: &str| SharedString::from(format!("old-patches-{what}-{}", o.repo));
        let (me, repo) = (cx.entity().downgrade(), o.repo.clone());
        let make = PushButton::new(id("make"), "Make them plugins", o.make_tip())
            .small()
            .busy(old.making.contains(&o.repo))
            .render(cx, move |_, window, cx| {
                me.update(cx, |this, cx| {
                    this.make_old_patches_plugins(repo.clone(), window, cx)
                })
                .ok();
            });
        let (me, repo) = (cx.entity().downgrade(), o.repo.clone());
        let hide = PushButton::new(id("hide"), "Hide", o.hide_tip())
            .small()
            .render(cx, move |_, _, cx| {
                me.update(cx, |this, cx| this.hide_old_patches(repo.clone(), cx))
                    .ok();
            });
        let problem = old.problems.get(&o.repo);
        v_flex()
            .px(px(LEADING))
            .py(px(8.))
            .gap(px(1.))
            .child(
                div()
                    .truncate()
                    .text_size(px(style::size::SIDEBAR_TITLE))
                    .line_height(px(18.))
                    .text_color(p.fg)
                    .child(o.name.clone()),
            )
            .child(
                div()
                    .text_size(px(style::size::DETAIL))
                    .line_height(px(17.))
                    .text_color(p.secondary)
                    .child(o.file_names()),
            )
            .child(
                h_flex()
                    .pt(px(6.))
                    .gap(px(8.))
                    // On a narrow list Hide goes under, not off the edge.
                    .flex_wrap()
                    .child(make)
                    .child(hide),
            )
            .children(problem.map(|why| {
                div()
                    .pt(px(6.))
                    .child(look::problem_line(why, cx))
                    .into_any_element()
            }))
            .into_any_element()
    }

    #[cfg(feature = "automation")]
    pub(super) fn old_patches_dump(&self, of: &[OldPatches]) -> Value {
        let old = &self.plugins_page.old;
        let row = |o: &OldPatches| {
            json!({
                "name": o.name,
                "files": o.file_names(),
                "make": o.make_tip(),
                "hide": o.hide_tip(),
                "making": old.making.contains(&o.repo),
                "problem": old.problems.get(&o.repo),
            })
        };
        json!(of.iter().map(row).collect::<Vec<_>>())
    }
}
