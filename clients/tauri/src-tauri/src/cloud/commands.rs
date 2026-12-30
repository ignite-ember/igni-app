//! The Tauri commands of the switch (§10): `backend_state`,
//! `switch_backend`, `cloud_sign_in`, `account_rpc`, and the few the
//! banners and the badge need. None of them takes or returns a token.
//! The ones that connect to the cloud take the window's `traceparent` and
//! `tracestate` for the person's action, sent only while the organisation
//! collects telemetry ([`super::trace`]).

use serde::Deserialize;
use serde_json::Value;
use tauri::{State, WebviewWindow};

use super::controller::CloudController;
use super::state::Side;
use super::switchboard::{BackendSnapshot, WindowActivity};
use super::trace::TraceContext;

/// The side and state every window renders.
#[tauri::command]
pub(crate) fn backend_state(controller: State<'_, CloudController>) -> BackendSnapshot {
    controller.snapshot()
}

/// Flip the app to `side` (`"local"` or `"cloud"`). Refused, with the
/// reason as text, when the mode or igni server does not allow it.
#[tauri::command]
pub(crate) async fn switch_backend(
    controller: State<'_, CloudController>,
    side: Side,
    traceparent: Option<String>,
    tracestate: Option<String>,
) -> Result<(), String> {
    let controller = controller.inner().clone();
    controller.begin_connect(TraceContext::from_window(traceparent.as_deref(), tracestate.as_deref()));
    tauri::async_runtime::spawn_blocking(move || controller.switch(side))
        .await
        .map_err(|e| e.to_string())?
}

/// **Sign in** on the "needs you to sign in again" banner.
#[tauri::command]
pub(crate) async fn cloud_sign_in(
    controller: State<'_, CloudController>,
    traceparent: Option<String>,
    tracestate: Option<String>,
) -> Result<(), String> {
    let controller = controller.inner().clone();
    controller.begin_connect(TraceContext::from_window(traceparent.as_deref(), tracestate.as_deref()));
    tauri::async_runtime::spawn_blocking(move || controller.cloud_sign_in())
        .await
        .map_err(|e| e.to_string())?
}

/// **Retry** on the unreachable banner: dial now.
#[tauri::command]
pub(crate) fn cloud_retry(controller: State<'_, CloudController>, traceparent: Option<String>, tracestate: Option<String>) {
    controller.begin_connect(TraceContext::from_window(traceparent.as_deref(), tracestate.as_deref()));
    controller.retry();
}

/// Open one of the person's spaces: every window goes to it.
#[tauri::command]
pub(crate) fn open_space(
    controller: State<'_, CloudController>,
    space: String,
    traceparent: Option<String>,
    tracestate: Option<String>,
) -> Result<(), String> {
    controller.begin_connect(TraceContext::from_window(traceparent.as_deref(), tracestate.as_deref()));
    controller.open_space(&space)
}

/// Make a space of the person's own; answers its id. Refused in igni
/// server's own words.
#[tauri::command]
pub(crate) async fn make_space(controller: State<'_, CloudController>, name: String, profile_id: String) -> Result<String, String> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.make_space(&name, &profile_id))
        .await
        .map_err(|e| e.to_string())?
}

/// Rename one of the person's spaces.
#[tauri::command]
pub(crate) async fn rename_space(controller: State<'_, CloudController>, space: String, name: String) -> Result<(), String> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.rename_space(&space, &name))
        .await
        .map_err(|e| e.to_string())?
}

/// Delete one of the person's further spaces, its machine and chats with it.
#[tauri::command]
pub(crate) async fn delete_space(controller: State<'_, CloudController>, space: String) -> Result<(), String> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.delete_space(&space))
        .await
        .map_err(|e| e.to_string())?
}

/// Dismiss a notice, or a refusal already handled.
#[tauri::command]
pub(crate) fn dismiss_backend_notice(controller: State<'_, CloudController>) {
    controller.dismiss();
}

/// A window's local runs and approvals, for the badge and for a move to
/// the cloud that waits on them.
#[derive(Debug, Deserialize)]
pub(crate) struct ActivityReport {
    #[serde(default)]
    session_id: String,
    #[serde(default)]
    runs: u32,
    #[serde(default)]
    approvals: u32,
}

#[tauri::command]
pub(crate) fn report_local_activity(window: WebviewWindow, controller: State<'_, CloudController>, report: ActivityReport) {
    controller.report_activity(
        window.label(),
        WindowActivity { session_id: report.session_id, runs: report.runs, approvals: report.approvals },
    );
}

/// The loopback origin an extension's page is framed from on the cloud
/// side (§15.4): `http://127.0.0.1:<port>`, the same for the life of the
/// cloud side.
#[tauri::command]
pub(crate) async fn cloud_page_origin(controller: State<'_, CloudController>, extension_id: String) -> Result<String, String> {
    let controller = controller.inner().clone();
    controller.page_origin(&extension_id).await
}

/// An account call on this computer's backend (allow-listed).
#[tauri::command]
pub(crate) async fn account_rpc(controller: State<'_, CloudController>, method: String, args: Option<Value>) -> Result<Value, String> {
    let controller = controller.inner().clone();
    controller.account_rpc(&method, args.unwrap_or(Value::Object(Default::default()))).await
}
