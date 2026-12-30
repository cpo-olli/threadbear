// Settings › Runners' Cloud: the owner's personal cloud runner while there is
// one (docs/cloud-runner.md). How it is, who pays for it, where it is and
// moving that, whether its threads can have machines of their own, its
// sign-in to Codex, and the way to delete it. It's set up from Runs on, in a window of its own
// (cloud_setup.rs), so there's nothing here until it exists. With the
// experiment off it's still here, as it's still paid for: only that it's
// there and Delete, as the runner says no more then.
use super::{row_with, section, SettingsWindow};
use crate::a11y::A11yRole as _;
use crate::app::Threadbear;
use crate::cloud_card::{cloud_button, cloud_code};
use crate::spinner::Spinner;
use crate::style::{self, px};
use crate::tips::Tip as _;
use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::{h_flex, v_flex, ActiveTheme as _, Disableable as _, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::*;
use threadbear_core::cloud::{self, Card, CloudRunner, CloudState, Line, Mark, Press};

const ABOUT: &str = "Your own machine on Fly. Its threads go on with your Mac off, and it sleeps when none is running.\n\nIt's set up from Runs on, under a new thread's message box. Its Claude logins are on its card above. Codex has a sign-in of its own there, as OpenAI asks for one on each machine.";
const ASK: &str = "explain what Cloud is, what it costs and what is running on it.";

/// A button of the section's: what it says, its tip and what it does.
struct Act {
    id: SharedString,
    label: SharedString,
    tip: SharedString,
    press: Press,
}

fn act(id: &'static str, label: &'static str, tip: &'static str, press: Press) -> Act {
    Act {
        id: id.into(),
        label: label.into(),
        tip: tip.into(),
        press,
    }
}

fn acts(runner: &CloudRunner) -> Vec<Act> {
    let id = runner.runner_id.clone();
    match runner.state.as_str() {
        "removing" if runner.refused => vec![
            act(
                "settings-cloud-open",
                "Open fly.io",
                "Open what's left of it on fly.io, to delete it there",
                Press::Page(runner.app_url()),
            ),
            act(
                "settings-cloud-gone",
                "I've deleted it",
                "Forget Cloud here, once it's gone from fly.io",
                Press::Gone(id),
            ),
        ],
        "removing" => Vec::new(),
        // Nothing's left to delete but the note of it.
        "failed" => vec![act(
            "settings-cloud-clear",
            "Clear",
            "Put this away. Nothing of it is left on Fly",
            Press::Gone(id),
        )],
        _ => vec![act(
            "settings-cloud-delete",
            "Delete Cloud…",
            "Delete its machine and everything on its disk. It asks first",
            Press::Remove(id),
        )],
    }
}

/// A line's own buttons, each known by which line it's on and what it says:
/// two old disks, or two things to try again, say the same.
fn line_acts((ix, line): (usize, &Line)) -> Vec<Act> {
    line.buttons
        .iter()
        .map(|b| Act {
            id: format!("settings-cloud-{ix}-{}", b.label).into(),
            label: b.label.clone().into(),
            tip: b.tip.clone().into(),
            press: b.press.clone(),
        })
        .collect()
}

fn lines(state: Option<&CloudState>, runner: &CloudRunner) -> Vec<Line> {
    cloud::lines(state, runner, &threadbear_core::chrono::Local::now())
}

/// Signing Cloud in to Codex: whose login it has, or the code to type.
fn codex_row(
    app: &WeakEntity<Threadbear>,
    card: &Card,
    busy: Option<&Press>,
    cx: &App,
) -> AnyElement {
    let buttons = h_flex().flex_wrap().gap(px(8.)).items_center().children(
        card.buttons
            .iter()
            .enumerate()
            .map(|(ix, b)| cloud_button(app, ix, b, None, busy)),
    );
    let words = v_flex()
        .id("settings-cloud-codex")
        .test_support()
        .py(px(4.))
        .gap(px(3.))
        .child(h_flex().gap(px(6.)).child(card.title.clone()).children(
            (card.mark == Mark::Spinner).then(|| {
                crate::spinner::Spinner::new()
                    .color(style::secondary_text(cx))
                    .with_size(px(12.))
            }),
        ))
        .child(
            div()
                .text_color(if card.mark == Mark::Trouble {
                    style::needs_you(cx)
                } else {
                    style::secondary_text(cx)
                })
                .child(card.text.clone()),
        );
    // One line until there's a code to type or something to put right.
    if card.buttons.len() == 1 {
        return row_with(words.into_any_element(), buttons.into_any_element(), cx);
    }
    let body = words.child(
        v_flex()
            .pt(px(6.))
            .gap(px(8.))
            .children(card.code.as_deref().map(|code| cloud_code(code, cx)))
            .child(buttons),
    );
    row_with(body.into_any_element(), div().into_any_element(), cx)
}

impl SettingsWindow {
    pub(super) fn cloud_section(&self, cx: &App) -> Option<AnyElement> {
        let app = self.app.upgrade()?;
        let (runner, codex, busy, error, known) = {
            let t = app.read(cx);
            (
                t.cloud_for_settings()?,
                t.cloud_codex_card(),
                t.cloud.busy.clone(),
                t.cloud.error.clone(),
                t.cloud.answer.state().cloned(),
            )
        };
        let secondary = style::secondary_text(cx);
        let buttons = |acts: Vec<Act>| {
            let mut buttons = h_flex().flex_none().gap(px(8.)).items_center();
            for act in acts {
                let (app, press) = (self.app.clone(), act.press.clone());
                buttons = buttons.child(
                    div()
                        .id(act.id.clone())
                        .test_support()
                        .a11y_role(Role::GenericContainer)
                        .aria_label(act.tip.clone())
                        .child(
                            Button::new(SharedString::from(format!("{}-button", act.id)))
                                .label(act.label)
                                .small()
                                .secondary()
                                .when(busy.as_ref() == Some(&act.press), |s| {
                                    s.icon(gpui_kit::assets::IconName::LoaderCircle)
                                })
                                .loading(busy.as_ref() == Some(&act.press))
                                .disabled(busy.is_some())
                                .tooltip(act.tip)
                                .on_click(move |_, window, cx| {
                                    app.update(cx, |t, cx| {
                                        t.press_cloud(None, press.clone(), window, cx)
                                    })
                                    .ok();
                                }),
                        ),
                );
            }
            buttons
        };
        let state = v_flex()
            .py(px(4.))
            .gap(px(3.))
            .child(
                div()
                    .id("settings-cloud-state")
                    .tip("How Cloud is now")
                    .child(cloud::state_words(&runner)),
            )
            .child(div().text_color(secondary).child(match runner.size {
                Some(size) => format!("{} It sleeps when nothing is running.", size.cost()),
                None => "It sleeps when nothing is running.".to_owned(),
            }))
            .when_some(error, |s, e| {
                s.child(
                    div()
                        .id("settings-cloud-error")
                        .text_color(cx.theme().danger)
                        .tip(e.clone())
                        .child(e),
                )
            });
        let mut rows = vec![row_with(
            state.into_any_element(),
            buttons(acts(&runner)).into_any_element(),
            cx,
        )];
        let facts = lines(known.as_ref(), &runner).into_iter().enumerate();
        rows.extend(facts.map(|(ix, line)| {
            let acts = line_acts((ix, &line));
            let id = SharedString::from(format!("settings-cloud-line-{ix}"));
            let note = line.note.map(|note| {
                h_flex()
                    .gap(px(6.))
                    .items_start()
                    .when(line.busy, |s| {
                        s.child(
                            div()
                                .flex_none()
                                .pt(px(3.))
                                .child(Spinner::new().color(secondary).with_size(px(11.))),
                        )
                    })
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .text_color(if line.trouble {
                                cx.theme().danger
                            } else {
                                secondary
                            })
                            .child(note),
                    )
            });
            let about = v_flex()
                .id(id)
                .py(px(4.))
                .gap(px(3.))
                .child(line.label)
                .children(note);
            let end = h_flex()
                .flex_none()
                .gap(px(10.))
                .items_center()
                .child(div().text_color(secondary).child(line.value))
                .when(!acts.is_empty(), |s| s.child(buttons(acts)));
            row_with(about.into_any_element(), end.into_any_element(), cx)
        }));
        rows.extend(codex.map(|card| codex_row(&self.app, &card, busy.as_ref(), cx)));
        Some(section("settings-cloud", cloud::NAME, ABOUT, ASK, rows, cx))
    }

    /// The section in the dump, null while there's no Cloud.
    #[cfg(feature = "automation")]
    pub(super) fn cloud_dump(&self, cx: &App) -> serde_json::Value {
        let Some((runner, t)) = self
            .app
            .upgrade()
            .and_then(|app| Some((app.read(cx).cloud_for_settings()?, app)))
        else {
            return serde_json::Value::Null;
        };
        let t = t.read(cx);
        let lines = lines(t.cloud.answer.state(), &runner);
        serde_json::json!({
            "state": cloud::state_words(&runner),
            "facts": lines.iter().map(|l| format!("{}: {}", l.label, l.value)).collect::<Vec<_>>(),
            "notes": lines.iter().filter_map(|l| l.note.clone()).collect::<Vec<_>>(),
            "buttons": acts(&runner).into_iter().chain(lines.iter().enumerate().flat_map(line_acts)).map(|a| a.label.to_string()).collect::<Vec<_>>(),
            "codex": t.cloud_codex_card().map(|card| Threadbear::card_dump(&card, t.cloud.busy.as_ref(), None)),
            "busy": t.cloud.busy.is_some(),
            "error": t.cloud.error,
        })
    }
}

#[cfg(test)]
mod tests {
    // Not super::*: gpui's prelude has a `test` of its own.
    use super::{line_acts, Line, Press};
    use threadbear_core::cloud::CardButton;

    #[test]
    fn two_lines_that_say_the_same_are_told_apart() {
        let disk = Line {
            label: "Old disk",
            value: String::new(),
            note: None,
            trouble: false,
            busy: false,
            buttons: vec![CardButton {
                label: "Move back…".to_owned(),
                tip: String::new(),
                press: Press::Move("sin".to_owned()),
                primary: false,
            }],
        };
        let ids: std::collections::HashSet<_> = [&disk, &disk]
            .into_iter()
            .enumerate()
            .flat_map(line_acts)
            .map(|a| a.id)
            .collect();
        assert_eq!(ids.len(), 2);
    }
}
