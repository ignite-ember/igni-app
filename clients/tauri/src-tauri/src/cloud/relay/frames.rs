//! The frames the relay reads on their way to a window: igni's
//! `welcome`, the `vm_credential` push, and the gateway's own `queued`
//! frame (`igni.queue.v1`, contract §C4.2). igni's frames are passed on
//! unchanged; reading them is only for the shell's state. A `queued`
//! frame is the gateway's, not igni's: the shell consumes it, and no
//! window or chat ever sees it.

use serde::Deserialize;
use serde_json::Value;

use crate::cloud::state::{CredentialPush, QueueInfo};

/// What a frame from the cloud igni means to the shell.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Seen {
    Welcome,
    Credential(CredentialPush),
    /// The gateway holds the wake in line; never forwarded.
    Queued(QueueInfo),
    Other,
}

#[derive(Deserialize)]
struct Frame {
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(default)]
    channel: String,
    #[serde(default)]
    payload: Option<CredentialPayload>,
}

#[derive(Deserialize)]
struct CredentialPayload {
    #[serde(default)]
    state: String,
}

/// Classify one text frame. Only frames that can be one of the three are
/// parsed, so a long stream of tokens costs a substring search each.
pub(crate) fn classify(text: &str) -> Seen {
    if text.contains("\"queued\"") {
        if let Some(queue) = queued(text) {
            return Seen::Queued(queue);
        }
    }
    if !text.contains("\"welcome\"") && !text.contains("vm_credential") {
        return Seen::Other;
    }
    let Ok(frame) = serde_json::from_str::<Frame>(text) else {
        return Seen::Other;
    };
    match frame.kind.as_str() {
        "welcome" => Seen::Welcome,
        "push_notification" if frame.channel == "vm_credential" => frame
            .payload
            .and_then(|p| CredentialPush::parse(&p.state))
            .map(Seen::Credential)
            .unwrap_or(Seen::Other),
        _ => Seen::Other,
    }
}

/// A whole number field, read leniently: absent, `null`, negative or not
/// a number reads as absent.
fn whole(frame: &Value, key: &str) -> Option<u32> {
    frame.get(key).and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok())
}

/// Read a `queued` frame leniently (receivers keep what they do not
/// know): an unknown `reason` reads as `other`, an unknown field is
/// ignored, and a field of the wrong type reads as absent. `None` when
/// the frame is not the gateway's `queued` frame at all.
fn queued(text: &str) -> Option<QueueInfo> {
    let frame = serde_json::from_str::<Value>(text).ok()?;
    if frame.get("type").and_then(Value::as_str) != Some("queued") {
        return None;
    }
    Some(QueueInfo {
        reason: QueueInfo::reason_of(frame.get("reason").and_then(Value::as_str).unwrap_or_default()),
        position: whole(&frame, "position").filter(|p| *p >= 1),
        eta_s: whole(&frame, "eta_s"),
        limit: whole(&frame, "limit"),
        max_wait_s: whole(&frame, "max_wait_s"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn welcome_and_credential_pushes_are_recognised() {
        assert_eq!(classify(r#"{"type":"welcome","client_id":"c1"}"#), Seen::Welcome);
        assert_eq!(
            classify(r#"{"type":"push_notification","channel":"vm_credential","payload":{"state":"needs_sign_in","message":""}}"#),
            Seen::Credential(CredentialPush::NeedsSignIn)
        );
        assert_eq!(
            classify(r#"{"type":"push_notification","channel":"vm_credential","payload":{"state":"ready"}}"#),
            Seen::Credential(CredentialPush::Ready)
        );
    }

    #[test]
    fn the_gateways_queued_frame_is_read_leniently() {
        let frame = r#"{"type":"queued","v":1,"reason":"app_limit","blocked_by":["app_limit"],"position":2,"limit":2,"running":2,"priority":8,"since":"2026-12-07T10:00:00Z","eta_s":null,"max_wait_s":900,"detail":null}"#;
        assert_eq!(
            classify(frame),
            Seen::Queued(QueueInfo { reason: "app_limit", position: Some(2), eta_s: None, limit: Some(2), max_wait_s: Some(900) })
        );
        // A reason this app does not know, a field it does not know, a
        // missing position and a wrong-typed ETA: still the queued frame.
        assert_eq!(
            classify(r#"{"type":"queued","v":2,"reason":"tenant_limit","eta_s":"soon","shiny":true}"#),
            Seen::Queued(QueueInfo { reason: "other", position: None, eta_s: None, limit: None, max_wait_s: None })
        );
        assert_eq!(
            classify(r#"{"type":"queued","reason":"memory","position":0,"eta_s":30,"limit":null}"#),
            Seen::Queued(QueueInfo { reason: "memory", position: None, eta_s: Some(30), limit: None, max_wait_s: None })
        );
    }

    #[test]
    fn a_frame_that_only_mentions_queued_is_not_the_gateways() {
        // igni's own frame with a `queued` field passes through as igni's.
        assert_eq!(classify(r#"{"type":"user_message_received","text":"hi","client_id":"c","queued":true}"#), Seen::Other);
        assert_eq!(classify(r#"{"type":"stream_delta","text":"{\"type\":\"queued\"}"}"#), Seen::Other);
        assert_eq!(classify(r#"{"type":"welcome","client_id":"c","queued":false}"#), Seen::Welcome);
        assert_eq!(classify("not json \"queued\""), Seen::Other);
    }

    #[test]
    fn everything_else_is_other() {
        assert_eq!(classify(r#"{"type":"stream_delta","text":"welcome"}"#), Seen::Other);
        assert_eq!(classify(r#"{"type":"stream_delta","text":"\"welcome\""}"#), Seen::Other);
        assert_eq!(classify(r#"{"type":"push_notification","channel":"other","payload":{"state":"ready"}}"#), Seen::Other);
        assert_eq!(classify(r#"{"type":"push_notification","channel":"vm_credential","payload":{"state":"odd"}}"#), Seen::Other);
        assert_eq!(classify(r#"{"type":"push_notification","channel":"vm_credential"}"#), Seen::Other);
        assert_eq!(classify("not json \"welcome\""), Seen::Other);
    }
}
