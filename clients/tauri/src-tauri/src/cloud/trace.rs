//! The window's trace for a connect to the cloud: the `traceparent` (and
//! `tracestate`) of the span the window made for the person's action,
//! carried onto the requests that action makes of igni server and the
//! Fleet gateway, so the click, the gateway's connect, the wake and the
//! node calls are one trace in the organisation's collector.
//!
//! The shell has no OpenTelemetry of its own: it forwards the two W3C
//! Trace Context headers and nothing else. A window sends them only while
//! its organisation collects telemetry; a value that is not W3C's format
//! is dropped, never sent. The trace is held for [`CONNECT_TRACE_FOR`]
//! after the action, so the dials the action causes (every window
//! reloading onto the relay) join it and a reconnect hours later does not.

use std::time::{Duration, Instant};

/// How long after the person's action its dials still join its trace.
pub(crate) const CONNECT_TRACE_FOR: Duration = Duration::from_secs(60);

/// The most a `tracestate` may hold (W3C Trace Context §3.3).
const TRACESTATE_MAX: usize = 512;
/// The most list members a `tracestate` may hold.
const TRACESTATE_MEMBERS_MAX: usize = 32;

/// A valid W3C trace context, as the window sent it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct TraceContext {
    traceparent: String,
    tracestate: Option<String>,
}

impl TraceContext {
    /// The window's values, or `None` when there is no valid `traceparent`.
    /// An invalid `tracestate` is dropped on its own.
    pub fn from_window(traceparent: Option<&str>, tracestate: Option<&str>) -> Option<Self> {
        let traceparent = traceparent.map(str::trim).filter(|t| traceparent_ok(t))?;
        let tracestate = tracestate
            .map(str::trim)
            .filter(|s| tracestate_ok(s))
            .map(str::to_string);
        Some(TraceContext {
            traceparent: traceparent.to_string(),
            tracestate,
        })
    }

    /// The headers to send: `traceparent`, and `tracestate` when there is one.
    pub fn headers(&self) -> Vec<(&'static str, &str)> {
        let mut headers = vec![("traceparent", self.traceparent.as_str())];
        if let Some(state) = &self.tracestate {
            headers.push(("tracestate", state.as_str()));
        }
        headers
    }

    /// `request` carrying the headers.
    pub fn on(trace: Option<&TraceContext>, mut request: ureq::Request) -> ureq::Request {
        for (name, value) in trace.map(TraceContext::headers).unwrap_or_default() {
            request = request.set(name, value);
        }
        request
    }
}

/// `00-<32 hex trace id>-<16 hex span id>-<2 hex flags>`, lower case, ids
/// not all zero: `^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$`.
pub(crate) fn traceparent_ok(value: &str) -> bool {
    let parts: Vec<&str> = value.split('-').collect();
    let hex = |s: &str, len: usize| {
        s.len() == len && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    };
    let nonzero = |s: &str| s.bytes().any(|b| b != b'0');
    matches!(parts.as_slice(), [version, trace, span, flags]
        if *version == "00" && hex(trace, 32) && nonzero(trace) && hex(span, 16) && nonzero(span) && hex(flags, 2))
}

/// A `tracestate` W3C allows: `key=value` members, comma-separated, of
/// printable ASCII, at most 32 of them and 512 characters in all.
fn tracestate_ok(value: &str) -> bool {
    let members: Vec<&str> = value
        .split(',')
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .collect();
    !members.is_empty()
        && value.len() <= TRACESTATE_MAX
        && members.len() <= TRACESTATE_MEMBERS_MAX
        && value.bytes().all(|b| (0x20..=0x7e).contains(&b))
        && members
            .iter()
            .all(|m| matches!(m.split_once('='), Some((k, v)) if !k.is_empty() && !v.is_empty()))
}

/// The trace of the person's last connect action, while it is recent.
#[derive(Default)]
pub(crate) struct ConnectTrace {
    held: Option<(TraceContext, Instant)>,
}

impl ConnectTrace {
    /// A new action: its trace, or none (which forgets the last one's).
    pub fn begin(&mut self, trace: Option<TraceContext>, now: Instant) {
        self.held = trace.map(|t| (t, now));
    }

    /// The action's trace, while it is younger than [`CONNECT_TRACE_FOR`].
    pub fn current(&self, now: Instant) -> Option<TraceContext> {
        self.held
            .as_ref()
            .filter(|(_, at)| now.saturating_duration_since(*at) < CONNECT_TRACE_FOR)
            .map(|(t, _)| t.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PARENT: &str = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";

    #[test]
    fn only_a_w3c_traceparent_is_kept() {
        assert!(TraceContext::from_window(Some(PARENT), None).is_some());
        for bad in [
            "",
            "garbage",
            "01-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01",
            "00-0AF7651916CD43DD8448EB211C80319C-b7ad6b7169203331-01",
            "00-00000000000000000000000000000000-b7ad6b7169203331-01",
            "00-0af7651916cd43dd8448eb211c80319c-0000000000000000-01",
            "00-0af7651916cd43dd8448eb211c80319-b7ad6b7169203331-01",
            "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01-extra",
            "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01\r\nx: y",
        ] {
            assert_eq!(
                TraceContext::from_window(Some(bad), Some("a=b")),
                None,
                "{bad:?}"
            );
        }
        assert_eq!(TraceContext::from_window(None, Some("a=b")), None);
    }

    #[test]
    fn a_bad_tracestate_is_dropped_and_the_traceparent_kept() {
        let kept = TraceContext::from_window(Some(PARENT), Some("igni=1,vendor@x=y")).unwrap();
        assert_eq!(
            kept.headers(),
            vec![("traceparent", PARENT), ("tracestate", "igni=1,vendor@x=y")]
        );
        for bad in [
            "",
            "novalue",
            "a=b\nc=d",
            &"a=b,".repeat(40),
            &format!("k={}", "v".repeat(600)),
        ] {
            let trace = TraceContext::from_window(Some(PARENT), Some(bad)).unwrap();
            assert_eq!(trace.headers(), vec![("traceparent", PARENT)], "{bad:?}");
        }
    }

    #[test]
    fn the_action_trace_is_held_for_a_minute_and_a_new_action_replaces_it() {
        let start = Instant::now();
        let mut held = ConnectTrace::default();
        held.begin(TraceContext::from_window(Some(PARENT), None), start);
        assert!(held.current(start + Duration::from_secs(59)).is_some());
        assert_eq!(held.current(start + CONNECT_TRACE_FOR), None);
        held.begin(None, start);
        assert_eq!(
            held.current(start),
            None,
            "an untraced action forgets the last trace"
        );
    }
}
