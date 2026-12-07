//! The shell's one answer to "which side is this app on, and how is it":
//! the state machine of the design's §4.2, as pure transitions.
//!
//! ```text
//! Local ──switch(cloud)──▶ Dialing ──upgraded──▶ Waking ──welcome──▶ CloudReady
//!   ▲                        │ 401 ─▶ NeedsDesktopSignIn   │ ▲ queued  │ ▲ vm_credential
//!   │                        │ net / 503 / 1013 / TLS      └─┘         ▼ │ needs_sign_in / ready
//!   │                        └──▶ CloudUnreachable(backoff) ◀──── CloudNeedsSignIn
//!   └── switch(local) / mode → local / 1008 refusal (when local is allowed)
//! ```
//!
//! A gateway that queues the wake (`igni.queue.v1`, Fleet 0.1.17) sends
//! `queued` frames before igni's `welcome`: the state stays `Waking`,
//! carrying where the wake is in line ([`QueueInfo`]), until `welcome`.
//!
//! [`BackendState::next`] is the whole table; the switchboard decides the
//! side effects around it.

use serde::Serialize;

/// Which side the app is on: this computer's backend, or the cloud.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Side {
    Local,
    Cloud,
}

/// Why the cloud cannot be reached right now. The token is what the
/// webview keys its banner on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Unreachable {
    /// DNS, TCP or a dropped connection, or the gateway answered 503.
    Network(String),
    /// 1013: the gateway is busy.
    Busy,
    /// 1013 `queue_timeout:`: the wake waited the organisation's longest
    /// wait for room; the minutes it waited, when the gateway said.
    QueueTimedOut { minutes: Option<u32> },
    /// 1011: the VM could not start (or did not answer in time).
    CouldNotStart(String),
    /// The gateway's certificate did not verify. Never bypassed in a
    /// release build.
    Certificate(String),
    /// The gateway's address was refused before any dial (not https, or
    /// not the pinned one), or there is none to dial.
    Gateway(String),
}

impl Unreachable {
    pub fn token(&self) -> &'static str {
        match self {
            Unreachable::Network(_) => "network",
            Unreachable::Busy => "busy",
            Unreachable::QueueTimedOut { .. } => "queue_timeout",
            Unreachable::CouldNotStart(_) => "could_not_start",
            Unreachable::Certificate(_) => "certificate",
            Unreachable::Gateway(_) => "gateway",
        }
    }

    /// The banner's detail: the cause's own text, or for a queue timeout
    /// the minutes waited (`"15"`).
    pub fn detail(&self) -> Option<String> {
        match self {
            Unreachable::Network(d) | Unreachable::CouldNotStart(d) | Unreachable::Certificate(d) | Unreachable::Gateway(d) => {
                Some(d.clone()).filter(|d| !d.is_empty())
            }
            Unreachable::QueueTimedOut { minutes } => minutes.map(|m| m.to_string()),
            Unreachable::Busy => None,
        }
    }
}

/// The reasons a gateway queues a wake for (contract §C4.2); any other
/// reads as [`QueueInfo::OTHER`].
pub(crate) const QUEUE_REASONS: [&str; 4] = ["org_limit", "profile_limit", "app_limit", "memory"];

/// Where a queued wake is in line, as the gateway's `queued` frame says.
/// Only what the person is shown: never a node or a host figure.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct QueueInfo {
    /// One of [`QUEUE_REASONS`], or [`QueueInfo::OTHER`].
    pub reason: &'static str,
    /// 1-based; absent when the frame did not say.
    pub position: Option<u32>,
    /// The gateway's estimate in seconds; absent without enough history.
    pub eta_s: Option<u32>,
    /// The blocking scope's limit; absent for `memory`.
    pub limit: Option<u32>,
    /// The organisation's longest wait, in seconds.
    pub max_wait_s: Option<u32>,
}

impl QueueInfo {
    pub const OTHER: &'static str = "other";

    /// A reason as the person is told it: a known one, or `other`.
    pub fn reason_of(reason: &str) -> &'static str {
        QUEUE_REASONS.iter().find(|r| **r == reason).copied().unwrap_or(Self::OTHER)
    }
}

/// What igni in the VM said about its own credential (`vm_credential`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CredentialPush {
    Ready,
    NeedsSignIn,
    /// The VM cannot reach igni server; runs that need it fail on their own.
    Unreachable,
    /// An app VM's state; nobody signs in as an app on the desktop.
    NeedsReissue,
}

impl CredentialPush {
    pub fn parse(state: &str) -> Option<Self> {
        match state {
            "ready" => Some(CredentialPush::Ready),
            "needs_sign_in" => Some(CredentialPush::NeedsSignIn),
            "unreachable" => Some(CredentialPush::Unreachable),
            "needs_reissue" => Some(CredentialPush::NeedsReissue),
            _ => None,
        }
    }
}

/// One state of §4.2.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum BackendState {
    Local,
    Dialing,
    /// Upgraded, no `welcome` yet; `queue` while the gateway holds the
    /// wake in line.
    Waking { queue: Option<QueueInfo> },
    CloudReady { credential_unreachable: bool },
    CloudNeedsSignIn,
    NeedsDesktopSignIn,
    CloudUnreachable(Unreachable),
    Refused(String),
}

/// What moves the state.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Event {
    SwitchCloud,
    SwitchLocal,
    /// The gateway accepted the upgrade; igni has not said `welcome` yet.
    Upgraded,
    /// igni's `welcome` reached a window (the first, or a resync's).
    Welcome,
    /// The gateway's `queued` frame: the wake waits for room.
    Queued(QueueInfo),
    Credential(CredentialPush),
    /// The dial was answered 401.
    Unauthorized,
    Unreachable(Unreachable),
    /// 1008 with a reason other than the group moving to `local`.
    Refused(String),
    /// The desktop signed in again after [`BackendState::NeedsDesktopSignIn`].
    DesktopSignedIn,
    /// The person asked to try again now.
    Retry,
}

impl BackendState {
    /// The state after `event`. An event that means nothing in a state
    /// (a stale frame from a socket already being closed) leaves it.
    pub fn next(&self, event: &Event) -> BackendState {
        use BackendState as S;
        use Event as E;
        match (self, event) {
            (_, E::SwitchLocal) => S::Local,
            (S::Local | S::Refused(_), E::SwitchCloud) => S::Dialing,
            (_, E::SwitchCloud) => self.clone(),

            // Nothing from a cloud socket moves the local side.
            (S::Local, _) => S::Local,

            (S::Dialing | S::CloudUnreachable(_), E::Upgraded) => S::Waking { queue: None },
            (_, E::Upgraded) => self.clone(),

            (S::Dialing | S::Waking { .. } | S::CloudUnreachable(_), E::Welcome) => S::CloudReady { credential_unreachable: false },
            (_, E::Welcome) => self.clone(),

            // Queued before the first welcome, or again while igni's side
            // restarts behind the same socket.
            (S::Dialing | S::Waking { .. } | S::CloudUnreachable(_) | S::CloudReady { .. } | S::CloudNeedsSignIn, E::Queued(queue)) => {
                S::Waking { queue: Some(*queue) }
            }
            (_, E::Queued(_)) => self.clone(),

            (S::Dialing | S::Waking { .. } | S::CloudReady { .. }, E::Credential(CredentialPush::NeedsSignIn)) => S::CloudNeedsSignIn,
            (S::Dialing | S::Waking { .. } | S::CloudReady { .. } | S::CloudNeedsSignIn, E::Credential(CredentialPush::Ready)) => {
                S::CloudReady { credential_unreachable: false }
            }
            // A VM without a credential retrying a sign-in still needs one.
            (S::CloudNeedsSignIn, E::Credential(CredentialPush::Unreachable)) => S::CloudNeedsSignIn,
            (S::Dialing | S::Waking { .. } | S::CloudReady { .. }, E::Credential(CredentialPush::Unreachable)) => {
                S::CloudReady { credential_unreachable: true }
            }
            (_, E::Credential(_)) => self.clone(),

            (S::NeedsDesktopSignIn, E::DesktopSignedIn) => S::Dialing,
            (_, E::DesktopSignedIn) => self.clone(),
            (_, E::Unauthorized) => S::NeedsDesktopSignIn,

            (S::NeedsDesktopSignIn, E::Unreachable(_)) => self.clone(),
            (_, E::Unreachable(why)) => S::CloudUnreachable(why.clone()),

            (_, E::Refused(reason)) => S::Refused(reason.clone()),

            (S::CloudUnreachable(_) | S::Refused(_), E::Retry) => S::Dialing,
            (_, E::Retry) => self.clone(),
        }
    }

    /// Whether the cloud is being dialled or woken.
    pub fn connecting(&self) -> bool {
        matches!(self, BackendState::Dialing | BackendState::Waking { .. })
    }

    /// Where the wake is in line, while the gateway queues it.
    pub fn queue(&self) -> Option<&QueueInfo> {
        match self {
            BackendState::Waking { queue } => queue.as_ref(),
            _ => None,
        }
    }

    /// The token the webview keys on.
    pub fn token(&self) -> &'static str {
        match self {
            BackendState::Local => "local",
            BackendState::Dialing => "dialing",
            BackendState::Waking { .. } => "waking",
            BackendState::CloudReady { .. } => "cloud_ready",
            BackendState::CloudNeedsSignIn => "cloud_needs_sign_in",
            BackendState::NeedsDesktopSignIn => "needs_desktop_sign_in",
            BackendState::CloudUnreachable(_) => "cloud_unreachable",
            BackendState::Refused(_) => "refused",
        }
    }

    /// The reason a banner names: an unreachable cause or a refusal.
    pub fn reason(&self) -> Option<String> {
        match self {
            BackendState::CloudUnreachable(why) => Some(why.token().to_string()),
            BackendState::Refused(reason) => Some(reason.clone()),
            _ => None,
        }
    }
}

/// The local runs and approvals still going on this computer while the
/// app is on the cloud: the badge on the switch.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub(crate) struct LocalActivity {
    pub runs: u32,
    pub approvals: u32,
}

#[cfg(test)]
mod tests {
    use super::*;
    use BackendState as S;
    use Event as E;

    fn net() -> Unreachable {
        Unreachable::Network("connection refused".into())
    }

    fn waking() -> S {
        S::Waking { queue: None }
    }

    fn queued(reason: &'static str, position: u32) -> QueueInfo {
        QueueInfo { reason, position: Some(position), eta_s: None, limit: Some(10), max_wait_s: Some(900) }
    }

    /// A `queued` frame keeps the state `Waking` with the line in it, a
    /// later frame replaces it, `welcome` clears it, and a state that is
    /// not on the cloud's way in ignores it.
    #[test]
    fn queued_frames_hold_the_wake_in_line_until_welcome() {
        let ready = S::CloudReady { credential_unreachable: false };
        let in_line = |q: QueueInfo| S::Waking { queue: Some(q) };
        let cases: Vec<(S, E, S)> = vec![
            (waking(), E::Queued(queued("org_limit", 4)), in_line(queued("org_limit", 4))),
            (S::Dialing, E::Queued(queued("memory", 1)), in_line(queued("memory", 1))),
            (in_line(queued("org_limit", 4)), E::Queued(queued("org_limit", 3)), in_line(queued("org_limit", 3))),
            (in_line(queued("app_limit", 2)), E::Queued(queued("memory", 1)), in_line(queued("memory", 1))),
            (S::CloudUnreachable(net()), E::Queued(queued("org_limit", 2)), in_line(queued("org_limit", 2))),
            // igni's side ended behind the same socket and the wake queues again.
            (ready.clone(), E::Queued(queued("org_limit", 1)), in_line(queued("org_limit", 1))),
            (S::CloudNeedsSignIn, E::Queued(queued("org_limit", 1)), in_line(queued("org_limit", 1))),
            (in_line(queued("org_limit", 1)), E::Welcome, ready.clone()),
            (in_line(queued("org_limit", 1)), E::Upgraded, in_line(queued("org_limit", 1))),
            (
                in_line(queued("org_limit", 1)),
                E::Unreachable(Unreachable::QueueTimedOut { minutes: Some(15) }),
                S::CloudUnreachable(Unreachable::QueueTimedOut { minutes: Some(15) }),
            ),
            (S::CloudUnreachable(Unreachable::QueueTimedOut { minutes: Some(15) }), E::Retry, S::Dialing),
            (S::Local, E::Queued(queued("org_limit", 1)), S::Local),
            (S::Refused("inactive".into()), E::Queued(queued("org_limit", 1)), S::Refused("inactive".into())),
            (S::NeedsDesktopSignIn, E::Queued(queued("org_limit", 1)), S::NeedsDesktopSignIn),
        ];
        for (from, event, to) in cases {
            assert_eq!(from.next(&event), to, "{from:?} + {event:?}");
        }
        let line = in_line(queued("org_limit", 4));
        assert_eq!((line.token(), line.connecting(), line.queue()), ("waking", true, Some(&queued("org_limit", 4))));
        assert_eq!(waking().queue(), None);
        assert_eq!(ready.queue(), None);
    }

    #[test]
    fn a_queue_timeout_is_its_own_cause_with_the_minutes_as_detail() {
        let timed_out = S::CloudUnreachable(Unreachable::QueueTimedOut { minutes: Some(15) });
        assert_eq!(timed_out.reason().as_deref(), Some("queue_timeout"));
        assert_eq!(Unreachable::QueueTimedOut { minutes: Some(15) }.detail().as_deref(), Some("15"));
        assert_eq!(Unreachable::QueueTimedOut { minutes: None }.detail(), None);
    }

    #[test]
    fn an_unknown_queue_reason_reads_as_other() {
        for known in QUEUE_REASONS {
            assert_eq!(QueueInfo::reason_of(known), known);
        }
        assert_eq!(QueueInfo::reason_of("tenant_limit"), "other");
        assert_eq!(QueueInfo::reason_of(""), "other");
    }

    /// Every transition of §4.2's diagram and table, and the events each
    /// state ignores.
    #[test]
    fn the_transition_table() {
        let ready = S::CloudReady { credential_unreachable: false };
        let warned = S::CloudReady { credential_unreachable: true };
        let cases: Vec<(S, E, S)> = vec![
            (S::Local, E::SwitchCloud, S::Dialing),
            (S::Refused("inactive".into()), E::SwitchCloud, S::Dialing),
            (ready.clone(), E::SwitchCloud, ready.clone()),
            (S::Dialing, E::Upgraded, waking()),
            (S::CloudUnreachable(net()), E::Upgraded, waking()),
            (waking(), E::Welcome, ready.clone()),
            (S::Dialing, E::Welcome, ready.clone()),
            (S::CloudUnreachable(Unreachable::Busy), E::Welcome, ready.clone()),
            // A second welcome (the session moved nodes) keeps the state.
            (ready.clone(), E::Welcome, ready.clone()),
            (S::CloudNeedsSignIn, E::Welcome, S::CloudNeedsSignIn),
            (ready.clone(), E::Credential(CredentialPush::NeedsSignIn), S::CloudNeedsSignIn),
            (waking(), E::Credential(CredentialPush::NeedsSignIn), S::CloudNeedsSignIn),
            (S::CloudNeedsSignIn, E::Credential(CredentialPush::Ready), ready.clone()),
            (ready.clone(), E::Credential(CredentialPush::Unreachable), warned.clone()),
            (warned.clone(), E::Credential(CredentialPush::Ready), ready.clone()),
            (S::CloudNeedsSignIn, E::Credential(CredentialPush::Unreachable), S::CloudNeedsSignIn),
            (ready.clone(), E::Credential(CredentialPush::NeedsReissue), ready.clone()),
            (S::Dialing, E::Unauthorized, S::NeedsDesktopSignIn),
            (ready.clone(), E::Unauthorized, S::NeedsDesktopSignIn),
            (S::NeedsDesktopSignIn, E::DesktopSignedIn, S::Dialing),
            (S::NeedsDesktopSignIn, E::Unreachable(net()), S::NeedsDesktopSignIn),
            (S::Dialing, E::Unreachable(net()), S::CloudUnreachable(net())),
            (waking(), E::Unreachable(Unreachable::CouldNotStart("timed out".into())), S::CloudUnreachable(Unreachable::CouldNotStart("timed out".into()))),
            (S::Dialing, E::Unreachable(Unreachable::Busy), S::CloudUnreachable(Unreachable::Busy)),
            (S::Dialing, E::Unreachable(Unreachable::Certificate("bad".into())), S::CloudUnreachable(Unreachable::Certificate("bad".into()))),
            (ready.clone(), E::Unreachable(net()), S::CloudUnreachable(net())),
            (S::CloudNeedsSignIn, E::Unreachable(net()), S::CloudUnreachable(net())),
            (ready.clone(), E::Refused("inactive".into()), S::Refused("inactive".into())),
            (S::Dialing, E::Refused("licence".into()), S::Refused("licence".into())),
            (S::CloudUnreachable(net()), E::Retry, S::Dialing),
            (S::Refused("inactive".into()), E::Retry, S::Dialing),
            (ready.clone(), E::Retry, ready.clone()),
            (ready.clone(), E::SwitchLocal, S::Local),
            (S::CloudUnreachable(net()), E::SwitchLocal, S::Local),
            (S::NeedsDesktopSignIn, E::SwitchLocal, S::Local),
            (S::Refused("x".into()), E::SwitchLocal, S::Local),
            // The local side ignores every cloud socket's news.
            (S::Local, E::Upgraded, S::Local),
            (S::Local, E::Welcome, S::Local),
            (S::Local, E::Credential(CredentialPush::NeedsSignIn), S::Local),
            (S::Local, E::Unauthorized, S::Local),
            (S::Local, E::Unreachable(net()), S::Local),
            (S::Local, E::Refused("inactive".into()), S::Local),
            (S::Local, E::Retry, S::Local),
            (S::Local, E::DesktopSignedIn, S::Local),
        ];
        for (from, event, to) in cases {
            assert_eq!(from.next(&event), to, "{from:?} + {event:?}");
        }
    }

    #[test]
    fn tokens_and_reasons_for_the_webview() {
        assert_eq!(S::Local.token(), "local");
        assert_eq!(S::CloudReady { credential_unreachable: true }.token(), "cloud_ready");
        assert_eq!(S::CloudUnreachable(Unreachable::Busy).reason().as_deref(), Some("busy"));
        assert_eq!(S::CloudUnreachable(Unreachable::CouldNotStart("x".into())).reason().as_deref(), Some("could_not_start"));
        assert_eq!(S::CloudUnreachable(Unreachable::Certificate("x".into())).reason().as_deref(), Some("certificate"));
        assert_eq!(S::Refused("not_licensed".into()).reason().as_deref(), Some("not_licensed"));
        assert_eq!(waking().reason(), None);
        assert_eq!(Unreachable::Busy.detail(), None);
        assert_eq!(Unreachable::Network(String::new()).detail(), None);
        assert_eq!(Unreachable::Gateway("pin".into()).detail().as_deref(), Some("pin"));
    }

    #[test]
    fn credential_states_parse() {
        assert_eq!(CredentialPush::parse("ready"), Some(CredentialPush::Ready));
        assert_eq!(CredentialPush::parse("needs_sign_in"), Some(CredentialPush::NeedsSignIn));
        assert_eq!(CredentialPush::parse("unreachable"), Some(CredentialPush::Unreachable));
        assert_eq!(CredentialPush::parse("needs_reissue"), Some(CredentialPush::NeedsReissue));
        assert_eq!(CredentialPush::parse("other"), None);
    }
}
