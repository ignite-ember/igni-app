//! Each time the shell brought a backend up, kept for the window's telemetry.
//!
//! An organisation that collects telemetry sees the desktop starting its
//! backend: at launch, on File › Restart Backend, after a crash and on a
//! reinstall, how long it took and whether it failed. The shell does not
//! export anything itself: nothing is listening before the backend is up,
//! and the collector, its address and its credentials are the backend's
//! (igni's managed `telemetry.otlp`). So the shell keeps the starts here,
//! and the window takes them (`igni_take_shell_spans`) once it is up and
//! the backend has said the organisation collects telemetry; the window's
//! spans then go to the backend, which exports them. A window that never
//! asks leaves at most `KEPT` of them in memory.
//!
//! A failure is its kind — the `ShellError` variant — never its message,
//! which can quote paths and the backend's stderr.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};

/// Why the shell started a backend.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum StartTrigger {
    /// The app was opened.
    Launch,
    /// File › Restart Backend.
    Restart,
    /// The backend this app started died on its own.
    Crash,
    /// File › Reinstall Backend (Clean).
    Reinstall,
}

/// One backend start, from the request to the window being pointed at it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub(crate) struct BackendStart {
    pub trigger: StartTrigger,
    pub start_unix_ms: u64,
    pub end_unix_ms: u64,
    /// The failure's kind (`BackendExited`), or `None` when it came up.
    pub error_kind: Option<&'static str>,
}

/// The starts not yet taken by a window.
#[derive(Default)]
pub(crate) struct ShellSpans {
    kept: Mutex<VecDeque<BackendStart>>,
}

impl ShellSpans {
    /// The most kept for a window that never asks; the oldest go first.
    pub const KEPT: usize = 32;

    pub fn record(&self, start: BackendStart) {
        if let Ok(mut kept) = self.kept.lock() {
            if kept.len() == Self::KEPT {
                kept.pop_front();
            }
            kept.push_back(start);
        }
    }

    /// Every start kept so far, oldest first; afterwards none are kept.
    pub fn take(&self) -> Vec<BackendStart> {
        self.kept
            .lock()
            .map(|mut kept| kept.drain(..).collect())
            .unwrap_or_default()
    }

    /// Now, in milliseconds since the Unix epoch.
    pub fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
            .unwrap_or(0)
    }
}

/// The window's catch-up for its telemetry: every backend start since it
/// last asked.
#[tauri::command]
pub(crate) fn igni_take_shell_spans(app: AppHandle) -> Vec<BackendStart> {
    app.try_state::<ShellSpans>()
        .map(|s| s.take())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn start(trigger: StartTrigger, at: u64) -> BackendStart {
        BackendStart {
            trigger,
            start_unix_ms: at,
            end_unix_ms: at + 10,
            error_kind: None,
        }
    }

    #[test]
    fn a_window_takes_every_start_once() {
        let spans = ShellSpans::default();
        spans.record(start(StartTrigger::Launch, 1));
        spans.record(start(StartTrigger::Crash, 2));
        assert_eq!(
            spans.take(),
            vec![
                start(StartTrigger::Launch, 1),
                start(StartTrigger::Crash, 2)
            ]
        );
        assert!(spans.take().is_empty());
    }

    #[test]
    fn a_window_that_never_asks_leaves_only_the_latest() {
        let spans = ShellSpans::default();
        for at in 0..(ShellSpans::KEPT as u64 + 5) {
            spans.record(start(StartTrigger::Restart, at));
        }
        let kept = spans.take();
        assert_eq!(kept.len(), ShellSpans::KEPT);
        assert_eq!(kept[0].start_unix_ms, 5);
    }

    #[test]
    fn the_window_reads_the_shape_it_parses() {
        let json = serde_json::to_value(BackendStart {
            trigger: StartTrigger::Reinstall,
            start_unix_ms: 1_000,
            end_unix_ms: 4_500,
            error_kind: Some("BackendExited"),
        })
        .unwrap();
        // clients/web/src/telemetry/windowWatchers.ts `ShellBackendStart`.
        assert_eq!(
            json,
            serde_json::json!({
                "trigger": "reinstall",
                "start_unix_ms": 1000,
                "end_unix_ms": 4500,
                "error_kind": "BackendExited",
            })
        );
    }
}
