//! Dictation into the composer, on the Mac.
//!
//! The recognising is Apple's, on this computer, in Swift
//! (`clients/apple/Speech`, built and linked by `build.rs`). This carries
//! it to the window: the page starts a dictation with a channel, and gets
//! its events there. On Windows and Linux `igni_speech_available` answers
//! no, and the page shows no microphone.

use tauri::ipc::Channel;

/// What the page is told, as `clients/web/src/lib/speech.ts` reads it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub(crate) enum SpeechEvent {
    /// The language's model is being fetched.
    Preparing,
    Listening,
    /// Everything heard since the start.
    Text { text: String },
    /// How loud it is, 0 to 1.
    Level { level: f64 },
    Ended,
    Failed { reason: String },
}

impl SpeechEvent {
    /// Nothing follows it.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn is_last(&self) -> bool {
        matches!(self, SpeechEvent::Ended | SpeechEvent::Failed { .. })
    }
}

/// Whether igni can take dictation on this computer.
#[tauri::command]
pub(crate) async fn igni_speech_available() -> bool {
    tauri::async_runtime::spawn_blocking(native::available)
        .await
        .unwrap_or(false)
}

/// Start listening; answers the dictation's id. One at a time: a start
/// ends the dictation before it, whichever window it was in.
#[tauri::command]
pub(crate) fn igni_speech_start(events: Channel<SpeechEvent>) -> u64 {
    native::start(events)
}

/// Finish: the last words still come, then `ended`.
#[tauri::command]
pub(crate) fn igni_speech_stop(id: u64) {
    native::stop(id);
}

/// Drop the dictation at once.
#[tauri::command]
pub(crate) fn igni_speech_cancel(id: u64) {
    native::cancel(id);
}

#[cfg(target_os = "macos")]
mod native {
    use std::collections::HashMap;
    use std::ffi::{c_char, CStr};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{LazyLock, Mutex};

    use tauri::ipc::Channel;

    use super::SpeechEvent;

    // clients/apple/SpeechMac/SpeechC.swift
    extern "C" {
        fn igni_speech_available() -> bool;
        fn igni_speech_start(id: u64, heard: extern "C" fn(u64, *const c_char));
        fn igni_speech_stop(id: u64);
        fn igni_speech_cancel(id: u64);
    }

    static NEXT: AtomicU64 = AtomicU64::new(1);
    /// Where each dictation's events go, until its last.
    static LISTENERS: LazyLock<Mutex<HashMap<u64, Channel<SpeechEvent>>>> = LazyLock::new(Mutex::default);

    pub fn available() -> bool {
        // SAFETY: takes nothing and answers a bool.
        unsafe { igni_speech_available() }
    }

    pub fn start(events: Channel<SpeechEvent>) -> u64 {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut listeners) = LISTENERS.lock() {
            listeners.insert(id, events);
        }
        // SAFETY: `heard` is a plain function, there for the program's life.
        unsafe { igni_speech_start(id, heard) };
        id
    }

    pub fn stop(id: u64) {
        // SAFETY: an id that isn't the current one is ignored.
        unsafe { igni_speech_stop(id) }
    }

    pub fn cancel(id: u64) {
        // SAFETY: as `stop`.
        unsafe { igni_speech_cancel(id) }
    }

    extern "C" fn heard(id: u64, json: *const c_char) {
        // SAFETY: Swift passes a NUL-terminated string that lives for the call.
        let json = unsafe { CStr::from_ptr(json) };
        let Ok(event) = serde_json::from_slice::<SpeechEvent>(json.to_bytes()) else {
            return;
        };
        let Ok(mut listeners) = LISTENERS.lock() else {
            return;
        };
        let last = event.is_last();
        let gone = listeners.get(&id).is_some_and(|to| to.send(event).is_err());
        if last || gone {
            listeners.remove(&id);
        }
        drop(listeners);
        // Its window closed: nobody is left to hear, so stop listening.
        if gone && !last {
            cancel(id);
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    use tauri::ipc::Channel;

    use super::SpeechEvent;

    pub fn available() -> bool {
        false
    }

    /// The page shows no microphone here; were it to ask, it hears why not.
    pub fn start(events: Channel<SpeechEvent>) -> u64 {
        let _ = events.send(SpeechEvent::Failed {
            reason: "unsupported".into(),
        });
        0
    }

    pub fn stop(_id: u64) {}

    pub fn cancel(_id: u64) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The Swift side writes these and the page reads them.
    #[test]
    fn the_events_keep_their_shape_from_swift_to_the_page() {
        for (json, event) in [
            (serde_json::json!({"kind": "preparing"}), SpeechEvent::Preparing),
            (serde_json::json!({"kind": "listening"}), SpeechEvent::Listening),
            (
                serde_json::json!({"kind": "text", "text": "open the readme"}),
                SpeechEvent::Text { text: "open the readme".into() },
            ),
            (serde_json::json!({"kind": "level", "level": 0.5}), SpeechEvent::Level { level: 0.5 }),
            (serde_json::json!({"kind": "ended"}), SpeechEvent::Ended),
            (
                serde_json::json!({"kind": "failed", "reason": "microphone-denied"}),
                SpeechEvent::Failed { reason: "microphone-denied".into() },
            ),
        ] {
            assert_eq!(serde_json::from_value::<SpeechEvent>(json.clone()).unwrap(), event);
            assert_eq!(serde_json::to_value(&event).unwrap(), json);
        }
    }

    #[test]
    fn a_silent_level_from_swift_reads_too() {
        // JSONSerialization writes 0.0 as 0.
        let event: SpeechEvent = serde_json::from_str(r#"{"level":0,"kind":"level"}"#).unwrap();
        assert_eq!(event, SpeechEvent::Level { level: 0.0 });
    }

    #[test]
    fn only_the_end_and_a_failure_are_last() {
        assert!(SpeechEvent::Ended.is_last());
        assert!(SpeechEvent::Failed { reason: "failed".into() }.is_last());
        assert!(!SpeechEvent::Listening.is_last());
        assert!(!SpeechEvent::Text { text: String::new() }.is_last());
    }

    /// The Swift library is linked and answers, whatever the answer is on
    /// this Mac.
    #[cfg(target_os = "macos")]
    #[test]
    fn the_swift_engine_answers() {
        let _ = native::available();
    }
}
