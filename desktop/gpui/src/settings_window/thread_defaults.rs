// Settings > Models > New threads. Provider tabs share the composer's picker.
use super::{row, rows_with_dividers, search::SearchCrumb, section_with_body_in, SettingsWindow};
use crate::app::Threadbear;
use crate::composer_chips::{ChipData, ModelPickerView, PickerForm, PickerHost};
use crate::style;
use crate::style::px;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::{h_flex, v_flex, ActiveTheme as _, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{json, Value};
use std::rc::Rc;
use threadbear_core::composer::effort_title;
use threadbear_core::inbox::ThreadSummary;
use threadbear_core::logins::{choice_for, RunnerLogins};
use threadbear_core::runner_settings::RunnerSettings;

struct DefaultsForm {
    app: WeakEntity<Threadbear>,
    provider: String,
}

impl PickerForm for DefaultsForm {
    fn app(&self) -> WeakEntity<Threadbear> {
        self.app.clone()
    }

    fn data(&self, cx: &App) -> ChipData {
        let mut data = ChipData {
            summary: None,
            logins: RunnerLogins::default(),
            is_new: true,
            away: None,
            runner: None,
        };
        let Some(app) = self.app.upgrade() else {
            return data;
        };
        let app = app.read(cx);
        let Some(defaults) = app
            .runner_settings()
            .map(RunnerSettings::decode)
            .and_then(|s| s.new_threads)
        else {
            return data;
        };
        let mut logins = app.logins.clone();
        logins.pools.clear();
        logins.accounts.retain(|a| a.provider_id() == self.provider);
        logins.accounts.sort_by_key(|a| a.models.is_empty());
        logins.defaults = defaults.clone();
        // The picker's Default row means the provider's own default here,
        // not the value being edited (clicking that mustn't clear it).
        logins.defaults.models.clear();
        logins.defaults.model = None;
        data.summary = Some(ThreadSummary {
            account_id: logins
                .accounts
                .first()
                .map(|a| a.id.clone())
                .unwrap_or_default(),
            provider: self.provider.clone(),
            model: defaults.model_for(&self.provider).map(str::to_owned),
            effort: defaults.efforts.get(&self.provider).cloned(),
            ..Default::default()
        });
        data.logins = logins;
        data
    }

    fn apply(&self, params: Value, cx: &mut App) {
        let Some(app) = self.app.upgrade() else {
            return;
        };
        let data = self.data(cx);
        let models = data
            .logins
            .accounts
            .first()
            .map(|a| a.models.as_slice())
            .unwrap_or_default();
        let mut patch = json!({});
        if let Some(model) = params.get("model") {
            patch["models"] = json!({ &self.provider: model });
            // A changed model cannot inherit an effort it doesn't support.
            let levels = data
                .logins
                .effort_levels(model.as_str(), models, &self.provider);
            if data
                .summary
                .as_ref()
                .and_then(|s| s.effort.as_ref())
                .is_some_and(|e| !levels.contains(e))
            {
                patch["efforts"] = json!({ &self.provider: Value::Null });
            }
        }
        if let Some(effort) = params.get("effort") {
            patch["efforts"] = json!({ &self.provider: effort });
        }
        if patch.as_object().is_some_and(|p| !p.is_empty()) {
            app.update(cx, |app, cx| {
                app.update_runner_settings(json!({ "newThreads": patch }), cx)
            });
        }
    }
}

impl SettingsWindow {
    pub(super) fn thread_defaults_section(
        &mut self,
        settings: &RunnerSettings,
        crumb: Option<SearchCrumb>,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let defaults = settings.new_threads.as_ref()?;
        let logins = self.app.upgrade()?.read(cx).logins.clone();
        let mut providers = Vec::new();
        for a in &logins.accounts {
            let id = a.provider_id().to_owned();
            if !providers.contains(&id) {
                providers.push(id);
            }
        }
        let selected = self
            .defaults_provider
            .clone()
            .filter(|p| providers.contains(p))
            .or_else(|| {
                defaults
                    .pool_id
                    .as_deref()
                    .and_then(|id| logins.pool(id))
                    .and_then(|p| p.account_ids.first())
                    .and_then(|id| logins.account(id))
                    .map(|a| a.provider_id().to_owned())
            })
            .or_else(|| providers.first().cloned());
        let mut rows = Vec::new();
        let choices = logins
            .pools
            .iter()
            .filter(|p| p.folders.is_empty())
            .map(|p| {
                (
                    p.title.clone(),
                    defaults.pool_id.as_deref() == Some(&p.id),
                    json!({ "newThreads": { "pool": p.id } }),
                )
            })
            .chain(std::iter::once((
                "Automatic".to_owned(),
                defaults.pool_id.is_none(),
                json!({ "newThreads": { "pool": Value::Null } }),
            )))
            .collect();
        let pool_title = defaults
            .pool_id
            .as_deref()
            .map(|id| {
                logins
                    .pool(id)
                    .map_or_else(|| id.to_owned(), |p| p.title.clone())
            })
            .unwrap_or_else(|| "Automatic".into());
        rows.push(row(
            "Default pool",
            self.menu(
                "settings-default-pool",
                pool_title,
                None,
                "Where new threads start unless the folder has its own pool",
                choices,
                cx,
            ),
            cx,
        ));
        let mut tabs = h_flex().px(px(10.)).py(px(8.)).gap(px(5.)).flex_wrap();
        for provider in providers {
            let title = logins.provider_title(&provider);
            let on = selected.as_deref() == Some(&provider);
            let hover = style::primary_opacity(cx, 0.08);
            tabs = tabs.child(
                crate::highlights::tipped(
                    div()
                        .id(SharedString::from(format!(
                            "settings-default-tab-{provider}"
                        )))
                        .px(px(12.))
                        .py(px(6.))
                        .rounded(px(5.))
                        .cursor_pointer()
                        .when(on, |d| d.bg(style::primary_opacity(cx, 0.12)))
                        .hover(move |s| s.bg(hover)),
                    format!("Show {title} defaults"),
                )
                .child(title)
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.defaults_provider = Some(provider.clone());
                    cx.notify();
                })),
            );
        }
        rows.push(tabs.into_any_element());
        if let Some(provider) = selected {
            rows.extend(self.thread_default_rows(&provider, settings, cx));
        } else {
            rows.push(
                div()
                    .p(px(10.))
                    .text_color(style::secondary_text(cx))
                    .child("Add a login to choose model defaults.")
                    .into_any_element(),
            );
        }
        let body = v_flex().child(rows_with_dividers(rows, cx)).child(
            div().px(px(10.)).py(px(12.)).text_size(px(11.)).text_color(style::secondary_text(cx))
                .child("Changes save automatically. New threads use these defaults; choices for one thread don't change them. Existing threads keep their settings."),
        ).into_any_element();
        Some(section_with_body_in("settings-thread-defaults", "New threads",
            "Choose a default pool, model and reasoning for new threads. Folder pools and explicit thread choices take precedence. Background jobs have separate settings.",
            "change the defaults for new threads", crumb, body, cx))
    }

    fn thread_default_rows(
        &self,
        provider: &str,
        settings: &RunnerSettings,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        let form = Rc::new(DefaultsForm {
            app: self.app.clone(),
            provider: provider.to_owned(),
        });
        let data = form.data(cx);
        let Some(defaults) = settings.new_threads.as_ref() else {
            return Vec::new();
        };
        let models = data
            .logins
            .accounts
            .first()
            .map(|a| a.models.as_slice())
            .unwrap_or_default();
        let configured = defaults.model_for(provider);
        let effective = configured.or_else(|| {
            data.logins
                .accounts
                .first()
                .and_then(|a| a.default_model.as_deref())
        });
        let title = configured
            .map(|id| choice_for(id, models).map_or_else(|| id.to_owned(), |m| m.title.clone()))
            .unwrap_or_else(|| "Provider default".into());
        let host = PickerHost::Form(form);
        let (cache, made, key) = (
            self.reviewer_pickers.clone(),
            host.clone(),
            format!("default-{provider}"),
        );
        let model = crate::composer_chips::picker_button(
            SharedString::from(format!("settings-default-model-{provider}")),
            Button::new(SharedString::from(format!(
                "settings-default-model-button-{provider}"
            )))
            .small()
            .secondary(),
            &host,
            move |_| title,
            move |window, cx| {
                cache
                    .borrow_mut()
                    .entry(key.clone())
                    .or_insert_with(|| cx.new(|cx| ModelPickerView::new(made.clone(), window, cx)))
                    .clone()
            },
            cx,
        );
        let mut rows = vec![row("Default model", model, cx)];
        let levels = data
            .logins
            .effort_levels(effective, models, provider)
            .into_iter()
            .filter(|e| e != "persistent")
            .collect::<Vec<_>>();
        let effort = defaults.efforts.get(provider);
        if levels.is_empty() {
            rows.push(row(
                "Default reasoning",
                div()
                    .text_color(style::secondary_text(cx))
                    .child("Managed by the provider"),
                cx,
            ));
        } else {
            let choices = std::iter::once((
                "Model default".to_owned(),
                effort.is_none(),
                json!({ "newThreads": { "efforts": { provider: Value::Null } } }),
            ))
            .chain(levels.iter().map(|level| {
                (
                    effort_title(level),
                    effort == Some(level),
                    json!({ "newThreads": { "efforts": { provider: level } } }),
                )
            }))
            .collect();
            rows.push(row(
                "Default reasoning",
                self.menu(
                    "settings-default-effort",
                    effort.map_or_else(|| "Model default".into(), |e| effort_title(e)),
                    None,
                    "Choose the default reasoning for new threads on this provider",
                    choices,
                    cx,
                ),
                cx,
            ));
        }
        let provider = provider.to_owned();
        let hover = style::primary_opacity(cx, 0.06);
        rows.push(row("", crate::highlights::tipped(
            div().id("settings-default-reset").px(px(8.)).py(px(5.)).rounded(px(5.))
                .cursor_pointer().text_color(cx.theme().primary)
                .hover(move |s| s.bg(hover)),
            "Reset this provider's model and reasoning to its own defaults",
        ).child("Use provider defaults")
            .on_click(cx.listener(move |this, _, _, cx| this.update(json!({ "newThreads": { "models": { &provider: Value::Null }, "efforts": { &provider: Value::Null } } }), cx))), cx));
        rows
    }
}
