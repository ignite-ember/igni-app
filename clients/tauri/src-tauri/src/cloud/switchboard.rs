//! The decisions around the state machine: what the shell does when the
//! person flips the switch, a dial fails, discovery answers, the group's
//! mode changes or the desktop signs in or out (§4, §6.6, §8).
//!
//! Pure: each input changes the board and returns the effects to run, in
//! order. The controller runs them (I/O, windows, processes) and
//! broadcasts [`Switchboard::snapshot`] after every input, so every
//! window renders the same state.

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use serde::Serialize;

use super::discovery::{CloudDiscovery, DiscoveryError, EventsOwner, VmStatus};
use super::gateway::GatewayUrl;
use super::mode::{CloudAvailability, GroupMode, SidePolicy};
use super::relay::close::{Upstream, CLOSE_GOING_AWAY, CLOSE_RESTART, GROUP_LOCAL_ONLY};
use super::relay::dial::DialError;
use super::relay::RelayEvent;
use super::sign_in::SignInRetry;
use super::spaces::{Space, SpaceOffer};
use super::state::{BackendState, CredentialPush, Event, LocalActivity, QueueInfo, Side, Unreachable};

/// How long a move to the cloud the organisation asked for waits for a
/// local run to end before it goes anyway (§6.6).
pub(crate) const CLOUD_MOVE_WAIT: Duration = Duration::from_secs(10 * 60);
/// How long igni in a VM that was ready may not answer before it reads as could not start.
pub(crate) const RESTART_GRACE: Duration = Duration::from_secs(60);

/// `cloud_reason` while unknown: nobody is signed in on this computer.
pub(crate) const NO_SESSION: &str = "no_session";
/// `cloud_reason` while unknown: igni server's address is not set.
pub(crate) const NO_SERVER: &str = "no_server";
/// `cloud_reason` while unknown: igni server did not answer.
pub(crate) const UNREACHABLE: &str = "unreachable";

/// Who is signed in, as the board needs it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Account {
    pub key: String,
    pub org: String,
    pub sub: String,
}

/// Where windows are pointed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum WindowTarget {
    /// This computer's full backend.
    Local,
    /// The relay, so the cloud igni.
    Relay,
    /// This computer's backend (full or account-only), for the sign-in
    /// wall when the desktop's own session has ended.
    SignIn,
}

/// A side effect, run by the controller in the order given.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Effect {
    PointWindows(WindowTarget),
    /// `PUT /v1/me/cloud/events-owner`, best effort.
    PutEventsOwner(EventsOwner),
    Remember(Side),
    /// Keep the space this account opens; `None` for its own VM.
    RememberSpace(Option<String>),
    /// Close every relay connection with this code.
    CloseUpstreams(u16),
    RecheckDiscovery,
    /// Start a full local backend (back on this computer's side).
    SpawnFullBackend,
    /// Stop the full local backend and start the account-only one (on the
    /// cloud side, whether the person or the group chose it).
    UseAccountOnlyBackend,
    /// Clear the relay's backoff and dial now.
    RetryNow,
    /// Stop every extension page origin (§15.4).
    StopPageOrigins,
    /// Show File › Restart/Reinstall Backend on this computer's side
    /// only.
    LabelMenu(Side),
}

/// A one-off message the windows show over the state's own banner.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(crate) enum Notice {
    /// The organisation moved igni to the cloud; the switch waits for the
    /// local run to end.
    MovingToCloud { approvals: u32 },
    /// The move happened.
    MovedToCloud { after_wait: bool, approvals_dropped: u32 },
    /// The organisation now runs igni on this computer.
    MovedToLocal,
    /// The space this computer had open is no longer the person's, so
    /// their own VM opened instead. `name` is empty when it is not known.
    SpaceGone { name: String },
}

/// One window's local activity, as it reported it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct WindowActivity {
    pub session_id: String,
    pub runs: u32,
    pub approvals: u32,
}

/// Where a queued wake is in line, as every window is told it (§C5A).
/// The state stays `waking`, so an older webview reads a plain wake.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct QueueSnapshot {
    /// `org_limit`, `profile_limit`, `app_limit`, `memory` or `other`.
    pub reason: &'static str,
    pub position: Option<u32>,
    pub eta_s: Option<u32>,
}

impl From<&QueueInfo> for QueueSnapshot {
    fn from(queue: &QueueInfo) -> Self {
        QueueSnapshot { reason: queue.reason, position: queue.position, eta_s: queue.eta_s }
    }
}

/// What every window is sent (`igni-backend-state`, `backend_state()`).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct BackendSnapshot {
    pub side: Side,
    pub state: &'static str,
    pub reason: Option<String>,
    /// The cause's own text; for `queue_timeout`, the minutes waited.
    pub detail: Option<String>,
    /// Set while `waking` in the gateway's line; `null` otherwise.
    pub queue: Option<QueueSnapshot>,
    pub credential_warning: bool,
    pub mode: GroupMode,
    pub cloud: &'static str,
    pub cloud_reason: Option<String>,
    pub switch_visible: bool,
    pub chip_visible: bool,
    pub can_use_local: bool,
    pub can_use_cloud: bool,
    pub backend_key: String,
    pub local_activity: LocalActivity,
    pub notice: Option<Notice>,
    pub vm: Option<VmStatus>,
    pub group_name: Option<String>,
    pub retry_in_ms: Option<u64>,
    /// A sign-in being tried again (the needs-sign-in banner's).
    pub sign_in_retry: Option<SignInRetry>,
    /// igni in the VM took the session and is trying igni server again itself.
    pub sign_in_waiting: bool,
    /// The person's cloud machines, their own VM first; empty from an igni
    /// server older than spaces.
    pub spaces: Vec<Space>,
    /// The one the cloud side opens; `null` when `spaces` is empty.
    pub space: Option<String>,
    /// What a new space may run on, and how many the person may keep;
    /// `null` until igni server says.
    pub space_offer: Option<SpaceOffer>,
}

/// The gateway's refusals that mean a further space cannot be opened, not
/// that the person cannot: one that is not theirs, no space at all, or a
/// deleted one.
const SPACE_REFUSALS: [&str; 3] = ["not_your_space", "bad_space", "inactive"];

/// The board.
#[derive(Clone, Debug)]
pub(crate) struct Switchboard {
    pub side: Side,
    pub state: BackendState,
    pub policy: SidePolicy,
    pub gateway: Option<GatewayUrl>,
    pub account: Option<Account>,
    /// Whether this computer runs the full backend (not the account-only
    /// one).
    pub full_backend: bool,
    /// The sentence a refusal came with, beyond its token.
    pub refusal_detail: Option<String>,
    pub activity: BTreeMap<String, WindowActivity>,
    pub notice: Option<Notice>,
    pub vm: Option<VmStatus>,
    pub group_name: Option<String>,
    /// A remembered cloud choice waiting for discovery to allow it.
    pub want_cloud: bool,
    /// When a move to the cloud the organisation asked for started waiting.
    pub cloud_move_since: Option<Instant>,
    /// Why the availability is unknown, when the board knows
    /// (`no_session`, `no_server`, `unreachable`); sent as `cloud_reason`.
    pub unknown_why: Option<&'static str>,
    /// The needs-sign-in banner's sign-in, while it is tried again.
    pub sign_in_retry: Option<SignInRetry>,
    /// igni in the VM took the session and retries it; cleared by the VM's next word.
    pub sign_in_waiting: bool,
    /// Since when a cloud that was ready has said its igni is not answering (a restart).
    pub restarting_since: Option<Instant>,
    /// The person's cloud machines, as igni server last listed them.
    pub spaces: Vec<Space>,
    /// The further space the cloud side opens; `None` for the own VM.
    pub space: Option<String>,
    /// What igni server offers for a new space.
    pub space_offer: Option<SpaceOffer>,
    /// The space the person is deleting: the gateway closes its socket
    /// before igni server's answer is back, and that is no news to them.
    deleting: Option<String>,
    allow_insecure: bool,
    gateway_pin: Option<String>,
}

/// A refusal reason's token (what the client acts on) and the sentence that came with it:
/// "layer_building: started 10:41 (apt install)" is the token `layer_building` and the sentence
/// `started 10:41 (apt install)`.
fn split_reason(reason: &str) -> (&str, &str) {
    let trimmed = reason.trim();
    match trimmed.split_once(':') {
        Some((token, sentence)) => (token.trim(), sentence.trim()),
        None => (trimmed, ""),
    }
}

impl Switchboard {
    /// The board at launch, before discovery. `remembered` is this
    /// account's last side and the gateway it knew.
    pub fn launch(
        pack_mode: GroupMode,
        account: Option<Account>,
        remembered: Option<(Side, Option<String>)>,
        allow_insecure: bool,
        gateway_pin: Option<String>,
    ) -> Self {
        let cloud_mode = pack_mode == GroupMode::Cloud && account.is_some();
        let unknown_why = account.is_none().then_some(NO_SESSION);
        let (remembered_side, remembered_gateway) = remembered.unwrap_or((Side::Local, None));
        let gateway = remembered_gateway
            .and_then(|u| GatewayUrl::parse(&u, allow_insecure).ok())
            .filter(|g| g.check_pin(gateway_pin.as_deref()).is_ok());
        Switchboard {
            side: if cloud_mode { Side::Cloud } else { Side::Local },
            state: if cloud_mode { BackendState::Dialing } else { BackendState::Local },
            policy: SidePolicy { mode: pack_mode, availability: CloudAvailability::Unknown },
            gateway,
            account,
            full_backend: !cloud_mode,
            refusal_detail: None,
            activity: BTreeMap::new(),
            notice: None,
            vm: None,
            group_name: None,
            want_cloud: !cloud_mode && remembered_side == Side::Cloud,
            cloud_move_since: None,
            unknown_why,
            sign_in_retry: None,
            sign_in_waiting: false,
            restarting_since: None,
            spaces: Vec::new(),
            space: None,
            space_offer: None,
            deleting: None,
            allow_insecure,
            gateway_pin,
        }
    }

    /// Where windows go now.
    pub fn target(&self) -> WindowTarget {
        match (&self.side, &self.state) {
            (Side::Cloud, BackendState::NeedsDesktopSignIn) => WindowTarget::SignIn,
            (Side::Cloud, _) => WindowTarget::Relay,
            (Side::Local, _) => WindowTarget::Local,
        }
    }

    /// The storage key windows use for their client state (§4.4).
    pub fn backend_key(&self) -> String {
        match (self.target(), &self.gateway, &self.account) {
            (WindowTarget::Relay, Some(gw), Some(a)) => gw.in_space(self.space.as_deref()).backend_key(&a.org, &a.sub),
            (WindowTarget::Relay, _, _) => "cloud".to_string(),
            _ => "local".to_string(),
        }
    }

    pub fn local_activity(&self) -> LocalActivity {
        self.activity.values().fold(LocalActivity::default(), |sum, w| LocalActivity {
            runs: sum.runs + w.runs,
            approvals: sum.approvals + w.approvals,
        })
    }

    /// Whether a switch to `side` may be made now, and if not, why.
    pub fn may_switch(&self, side: Side) -> Result<(), String> {
        match side {
            Side::Local if !self.policy.may_use_local() => Err("Your organisation runs igni for you in the cloud.".into()),
            Side::Cloud if self.policy.mode == GroupMode::Local => Err("Your organisation runs igni on this computer.".into()),
            Side::Cloud if !self.policy.may_use_cloud() => Err("There is no cloud igni for you to use.".into()),
            Side::Cloud if self.account.is_none() => Err("Sign in on this computer first.".into()),
            _ => Ok(()),
        }
    }

    pub fn snapshot(&self) -> BackendSnapshot {
        let (cloud, cloud_reason) = match &self.policy.availability {
            CloudAvailability::Unknown => ("unknown", self.unknown_why.map(str::to_string)),
            CloudAvailability::Available => ("available", None),
            CloudAvailability::Unavailable(reason) => ("unavailable", Some(reason.clone())),
        };
        let detail = match &self.state {
            BackendState::CloudUnreachable(why) => why.detail(),
            BackendState::Refused(_) => self.refusal_detail.clone(),
            _ => None,
        };
        BackendSnapshot {
            side: self.side,
            state: self.state.token(),
            reason: self.state.reason(),
            detail,
            queue: self.state.queue().map(QueueSnapshot::from),
            credential_warning: matches!(self.state, BackendState::CloudReady { credential_unreachable: true }),
            mode: self.policy.mode,
            cloud,
            cloud_reason,
            switch_visible: self.policy.switch_visible(),
            chip_visible: self.policy.chip_visible() || self.side == Side::Cloud,
            can_use_local: self.policy.may_use_local(),
            can_use_cloud: self.policy.may_use_cloud(),
            backend_key: self.backend_key(),
            local_activity: if self.side == Side::Cloud { self.local_activity() } else { LocalActivity::default() },
            notice: self.notice.clone(),
            vm: self.vm.clone(),
            group_name: self.group_name.clone(),
            retry_in_ms: None,
            sign_in_retry: self.sign_in_retry,
            sign_in_waiting: self.sign_in_waiting,
            spaces: self.spaces.clone(),
            space: self.space.clone().or_else(|| self.spaces.iter().find(|s| s.is_default).map(|s| s.id.clone())),
            space_offer: self.space_offer.clone(),
        }
    }

    /// The gateway the relay dials, on the space the person opened, or why there is none: igni server not
    /// answering reads as unreachable, not as a gateway it never named.
    pub fn dial_gateway(&self) -> Result<GatewayUrl, Unreachable> {
        match (&self.gateway, self.unknown_why) {
            (Some(gateway), _) => Ok(gateway.in_space(self.space.as_deref())),
            (None, Some(UNREACHABLE)) => Err(Unreachable::Network("igni server can't be reached".into())),
            (None, _) => Err(Unreachable::Gateway("igni server has not named a gateway yet".into())),
        }
    }

    // ── Inputs ────────────────────────────────────────────────────

    /// The person (or the shell, for them) chose a side, already checked
    /// with [`Switchboard::may_switch`]; a cloud switch has already told
    /// igni server the events owner.
    pub fn switch(&mut self, side: Side) -> Vec<Effect> {
        self.want_cloud = false;
        self.sign_in_waiting = false;
        self.restarting_since = None;
        self.notice = None;
        match side {
            Side::Cloud => {
                self.side = Side::Cloud;
                self.state = self.state.next(&Event::SwitchCloud);
                if self.state == BackendState::Local {
                    self.state = BackendState::Dialing;
                }
                let mut effects =
                    vec![Effect::Remember(Side::Cloud), Effect::PointWindows(WindowTarget::Relay), Effect::LabelMenu(Side::Cloud)];
                effects.extend(self.account_only_backend());
                effects
            }
            Side::Local => {
                let was_cloud = self.side == Side::Cloud;
                self.side = Side::Local;
                self.state = self.state.next(&Event::SwitchLocal);
                self.activity.clear();
                let mut effects = vec![Effect::Remember(Side::Local)];
                if was_cloud {
                    effects.extend([
                        Effect::PutEventsOwner(EventsOwner::Local),
                        Effect::CloseUpstreams(CLOSE_GOING_AWAY),
                        Effect::StopPageOrigins,
                    ]);
                    effects.extend(self.full_backend());
                    effects.extend([
                        Effect::PointWindows(WindowTarget::Local),
                        Effect::LabelMenu(Side::Local),
                    ]);
                }
                effects
            }
        }
    }

    /// The space kept for this account at launch, or for the account that
    /// just signed in; discovery drops it if it is no longer theirs.
    pub fn keep_space(&mut self, space: Option<String>) {
        self.space = space;
    }

    /// The person opened one of their spaces: every window goes to it. On
    /// this computer's side only the choice changes.
    pub fn open_space(&mut self, id: &str) -> Result<Vec<Effect>, String> {
        let space = self.spaces.iter().find(|s| s.id == id).ok_or("You have no space by that id.")?;
        let next = (!space.is_default).then(|| space.id.clone());
        if next == self.space {
            return Ok(Vec::new());
        }
        self.notice = None;
        Ok(self.move_to_space(next))
    }

    /// Open `space` (the own VM for `None`) in place of the open one. The
    /// old connections end for good (1001), so no window still showing one
    /// space's chats reconnects into the other before it is reloaded.
    fn move_to_space(&mut self, space: Option<String>) -> Vec<Effect> {
        self.space = space.clone();
        let mut effects = vec![Effect::RememberSpace(space)];
        if self.side != Side::Cloud || self.state == BackendState::NeedsDesktopSignIn {
            return effects;
        }
        self.state = BackendState::Dialing;
        self.sign_in_retry = None;
        self.sign_in_waiting = false;
        self.restarting_since = None;
        self.vm = None;
        effects.extend([
            Effect::CloseUpstreams(CLOSE_GOING_AWAY),
            Effect::StopPageOrigins,
            // The last space's backoff is not this one's.
            Effect::RetryNow,
            Effect::PointWindows(WindowTarget::Relay),
        ]);
        effects
    }

    /// The open further space is not the person's any more: back to their
    /// own VM, saying so.
    fn space_gone(&mut self) -> Vec<Effect> {
        let Some(id) = self.space.clone() else {
            return Vec::new();
        };
        let name = self.spaces.iter().find(|s| s.id == id).map(|s| s.name.clone()).unwrap_or_default();
        if self.side == Side::Cloud && self.deleting.as_deref() != Some(id.as_str()) {
            self.notice = Some(Notice::SpaceGone { name });
        }
        self.move_to_space(None)
    }

    /// The person asked to delete `id` (`None` once igni server answered).
    pub fn deleting(&mut self, id: Option<&str>) {
        self.deleting = id.map(str::to_string);
    }

    /// The person deleted a space: the open one gives way to their own VM,
    /// without a notice, since they asked for it.
    pub fn space_deleted(&mut self, id: &str) -> Vec<Effect> {
        self.spaces.retain(|s| s.id != id);
        if self.space.as_deref() == Some(id) {
            self.move_to_space(None)
        } else {
            Vec::new()
        }
    }

    /// igni server's list of the person's spaces: a kept one it no longer
    /// has is gone. An empty list says so only from a cloud that is there.
    fn spaces_listed(&mut self, spaces: Vec<Space>) -> Vec<Effect> {
        let listed = !spaces.is_empty() || self.policy.availability == CloudAvailability::Available;
        let kept = self.space.as_ref().is_none_or(|id| spaces.iter().any(|s| s.id == *id && !s.is_default));
        let effects = if listed && !kept { self.space_gone() } else { Vec::new() };
        if spaces.is_empty() {
            self.space_offer = None;
        }
        self.spaces = spaces;
        effects
    }

    /// `GET /v1/me/vm-profiles` answered; `None` keeps what was known.
    pub fn offered(&mut self, offer: Option<SpaceOffer>) {
        if offer.is_some() {
            self.space_offer = offer;
        }
    }

    /// What the relay saw.
    pub fn relay(&mut self, event: RelayEvent) -> Vec<Effect> {
        self.relay_at(event, Instant::now())
    }

    /// [`Switchboard::relay`] at `now`.
    pub fn relay_at(&mut self, event: RelayEvent, now: Instant) -> Vec<Effect> {
        if self.side != Side::Cloud {
            return Vec::new();
        }
        if matches!(event, RelayEvent::Welcome) {
            self.restarting_since = None;
        }
        if !matches!(event, RelayEvent::Upgraded | RelayEvent::Credential(CredentialPush::Unreachable)) {
            self.sign_in_waiting = false;
        }
        match event {
            RelayEvent::Upgraded => self.step(Event::Upgraded),
            RelayEvent::Welcome => self.step(Event::Welcome),
            RelayEvent::Queued(queue) => self.step(Event::Queued(queue)),
            RelayEvent::Credential(CredentialPush::NeedsReissue) => {
                super::log::line("cloud", "the VM reports needs_reissue, which a person's desktop cannot act on");
                Vec::new()
            }
            RelayEvent::Credential(push) => self.step(Event::Credential(push)),
            RelayEvent::DialFailed { error: DialError::Unauthorized, .. } => self.desktop_signed_out(),
            RelayEvent::DialFailed { error: DialError::Refused(reason), .. } => self.refused(&reason),
            RelayEvent::DialFailed { error: DialError::Unreachable(why), .. } => self.unreachable(why, now),
            RelayEvent::DialFailed { error: DialError::Busy { .. }, .. } => self.unreachable(Unreachable::Busy, now),
            RelayEvent::Closed(Upstream::Unreachable(why)) => self.unreachable(why, now),
            RelayEvent::Closed(Upstream::Refused(reason)) => self.refused(&reason),
            RelayEvent::Closed(Upstream::Ended) => Vec::new(),
        }
    }

    /// igni server's answer to `/v1/me/cloud`.
    pub fn discovered(&mut self, answer: Result<CloudDiscovery, DiscoveryError>, now: Instant) -> Vec<Effect> {
        let discovery = match answer {
            Ok(d) => d,
            Err(DiscoveryError::Unauthorized) => {
                self.policy.availability = CloudAvailability::Unknown;
                self.unknown_why = Some(NO_SESSION);
                return if self.side == Side::Cloud { self.desktop_signed_out() } else { Vec::new() };
            }
            Err(DiscoveryError::NotSupported) => {
                self.policy.availability = CloudAvailability::Unavailable("not_supported".into());
                return self.after_availability();
            }
            Err(DiscoveryError::NoSession) => {
                self.policy.availability = CloudAvailability::Unknown;
                self.unknown_why = Some(NO_SESSION);
                return Vec::new();
            }
            Err(DiscoveryError::NoServer) => {
                self.policy.availability = CloudAvailability::Unknown;
                self.unknown_why = Some(NO_SERVER);
                return Vec::new();
            }
            // Offline or a server error: what was known stays known.
            Err(_) => {
                if self.policy.availability == CloudAvailability::Unknown {
                    self.unknown_why = Some(UNREACHABLE);
                }
                return Vec::new();
            }
        };
        self.unknown_why = None;
        self.group_name = discovery.group.as_ref().map(|g| g.name.clone()).filter(|n| !n.is_empty());
        self.policy.availability = discovery.availability.clone();
        if let Some(url) = &discovery.gateway_url {
            match GatewayUrl::parse(url, self.allow_insecure).and_then(|g| g.check_pin(self.gateway_pin.as_deref()).map(|()| g)) {
                Ok(gateway) => self.gateway = Some(gateway),
                Err(e) => {
                    super::log::line("cloud", format!("the discovered gateway is refused: {e}"));
                    self.gateway = None;
                    self.policy.availability = CloudAvailability::Unavailable("gateway_refused".into());
                }
            }
        }
        let mut effects = self.spaces_listed(discovery.spaces);
        effects.extend(self.mode_changed(discovery.mode, now));
        effects.extend(self.after_availability());
        effects
    }

    /// The gateway's `/v1/me` answer. It describes the own VM only, so it
    /// says nothing of an open further space.
    pub fn vm_status(&mut self, status: Option<VmStatus>) {
        self.vm = status.filter(|_| self.space.is_none());
    }

    /// igni server's address changed (`set_server`, or the config file):
    /// what the last server said no longer holds, so it is asked again.
    pub fn server_changed(&mut self) -> Vec<Effect> {
        self.policy.availability = CloudAvailability::Unknown;
        self.unknown_why = None;
        self.group_name = None;
        self.space_offer = None;
        vec![Effect::RecheckDiscovery]
    }

    /// The verified pack's mode changed (the backend's pack sync rewrote
    /// `pack.jws`).
    pub fn pack_mode(&mut self, mode: GroupMode, now: Instant) -> Vec<Effect> {
        self.mode_changed(mode, now)
    }

    /// A new verified pack landed: the group or its mode changed, so igni
    /// server is asked again what that means for the cloud.
    pub fn pack_landed(&mut self) -> Vec<Effect> {
        if self.account.is_none() {
            return Vec::new();
        }
        vec![Effect::RecheckDiscovery]
    }

    /// `credentials.json` changed: `account` is who is signed in now, and
    /// `remembered` that account's last side.
    pub fn credentials(&mut self, account: Option<Account>, remembered: Option<Side>) -> Vec<Effect> {
        let previous = self.account.clone();
        self.account = account.clone();
        match (previous, account) {
            (_, None) => {
                self.policy.availability = CloudAvailability::Unknown;
                self.unknown_why = Some(NO_SESSION);
                self.want_cloud = false;
                if self.side == Side::Cloud {
                    self.desktop_signed_out()
                } else {
                    Vec::new()
                }
            }
            (Some(old), Some(new)) if old.key == new.key => {
                if self.state == BackendState::NeedsDesktopSignIn {
                    self.state = self.state.next(&Event::DesktopSignedIn);
                    vec![Effect::PointWindows(WindowTarget::Relay), Effect::RecheckDiscovery]
                } else if self.side == Side::Cloud {
                    // The same account with a new token: re-dial with it.
                    vec![Effect::CloseUpstreams(CLOSE_RESTART)]
                } else {
                    Vec::new()
                }
            }
            (_, Some(_)) => {
                // Another account (or the first sign-in): nothing of the
                // last account's cloud carries over.
                self.policy.availability = CloudAvailability::Unknown;
                self.unknown_why = None;
                self.gateway = None;
                self.vm = None;
                self.group_name = None;
                self.spaces = Vec::new();
                self.space = None;
                self.space_offer = None;
                let mut effects = vec![Effect::StopPageOrigins];
                if self.policy.mode == GroupMode::Cloud {
                    self.side = Side::Cloud;
                    self.state = BackendState::Dialing;
                    effects.extend([Effect::CloseUpstreams(CLOSE_RESTART), Effect::PointWindows(WindowTarget::Relay)]);
                } else {
                    self.want_cloud = remembered == Some(Side::Cloud);
                    if self.side == Side::Cloud {
                        self.side = Side::Local;
                        self.state = BackendState::Local;
                        effects.push(Effect::CloseUpstreams(CLOSE_GOING_AWAY));
                        effects.extend(self.full_backend());
                        effects.extend([
                            Effect::PointWindows(WindowTarget::Local),
                            Effect::LabelMenu(Side::Local),
                        ]);
                    }
                }
                effects.push(Effect::RecheckDiscovery);
                effects
            }
        }
    }

    /// A window's local runs and approvals (reported while it is on this
    /// computer).
    pub fn activity(&mut self, label: &str, report: WindowActivity, now: Instant) -> Vec<Effect> {
        if self.side != Side::Local {
            return Vec::new();
        }
        if report == WindowActivity::default() {
            self.activity.remove(label);
        } else {
            self.activity.insert(label.to_string(), report);
        }
        self.maybe_move_to_cloud(now)
    }

    /// A local run the badge counted has ended (the shell asked the local
    /// backend).
    pub fn local_run_ended(&mut self, label: &str) {
        if let Some(window) = self.activity.get_mut(label) {
            window.runs = 0;
            if window.approvals == 0 {
                self.activity.remove(label);
            }
        }
    }

    /// Time passed: a waiting move to the cloud may now go.
    pub fn tick(&mut self, now: Instant) -> Vec<Effect> {
        self.maybe_move_to_cloud(now)
    }

    /// The person asked to try the cloud again now.
    pub fn retry(&mut self) -> Vec<Effect> {
        if self.side != Side::Cloud {
            return Vec::new();
        }
        self.restarting_since = None;
        self.state = self.state.next(&Event::Retry);
        vec![Effect::RetryNow]
    }

    /// The person dismissed the banner: a refusal already handled, or a
    /// notice.
    pub fn dismiss(&mut self) {
        self.notice = None;
        if self.side == Side::Local && matches!(self.state, BackendState::Refused(_)) {
            self.state = BackendState::Local;
        }
    }

    // ── Internals ─────────────────────────────────────────────────

    /// The cloud went out of reach. igni in a VM that was ready not
    /// answering is a restart: the windows read it as reconnecting until
    /// [`RESTART_GRACE`] has passed, and only then as could not start.
    fn unreachable(&mut self, why: Unreachable, now: Instant) -> Vec<Effect> {
        if let Unreachable::CouldNotStart(_) = why {
            let was_ready = matches!(self.state, BackendState::CloudReady { .. });
            if was_ready && self.restarting_since.is_none() {
                self.restarting_since = Some(now);
            }
            if let Some(since) = self.restarting_since.filter(|_| was_ready || self.state.connecting()) {
                if now.duration_since(since) < RESTART_GRACE {
                    self.state = BackendState::Waking { queue: None };
                    return Vec::new();
                }
            }
        }
        self.restarting_since = None;
        self.step(Event::Unreachable(why))
    }

    fn step(&mut self, event: Event) -> Vec<Effect> {
        self.state = self.state.next(&event);
        Vec::new()
    }

    /// The desktop's own session ended: the windows go to this computer's
    /// backend for the sign-in wall, and come back once it is signed in.
    fn desktop_signed_out(&mut self) -> Vec<Effect> {
        let was = self.state.clone();
        self.state = self.state.next(&Event::Unauthorized);
        if was == BackendState::NeedsDesktopSignIn {
            return Vec::new();
        }
        vec![
            Effect::CloseUpstreams(CLOSE_GOING_AWAY),
            Effect::StopPageOrigins,
            Effect::PointWindows(WindowTarget::SignIn),
        ]
    }

    /// A 1008 (or 403) refusal from the gateway.
    fn refused(&mut self, reason: &str) -> Vec<Effect> {
        // The token is what the client acts on; the sentence after it says why in words.
        let (token, sentence) = split_reason(reason);
        if token == GROUP_LOCAL_ONLY {
            let mut effects = self.mode_changed(GroupMode::Local, Instant::now());
            effects.push(Effect::RecheckDiscovery);
            return effects;
        }
        if self.space.is_some() && SPACE_REFUSALS.contains(&token) {
            // The space, not the person: their own VM answers for them, and
            // refuses in its turn if it is them after all.
            let mut effects = self.space_gone();
            effects.push(Effect::RecheckDiscovery);
            return effects;
        }
        self.person_refused(token, sentence)
    }

    /// The person's cloud is refused, whichever space they had open.
    fn person_refused(&mut self, token: &str, sentence: &str) -> Vec<Effect> {
        let was_refused = matches!(self.state, BackendState::Refused(_));
        self.refusal_detail = (!sentence.is_empty()).then(|| sentence.to_string());
        self.state = self.state.next(&Event::Refused(token.to_string()));
        let mut effects = Vec::new();
        if !was_refused {
            effects.push(Effect::StopPageOrigins);
        }
        if self.policy.may_use_local() {
            // Back to this computer, the banner naming why.
            self.side = Side::Local;
            effects.extend([Effect::PutEventsOwner(EventsOwner::Local), Effect::CloseUpstreams(CLOSE_GOING_AWAY)]);
            effects.extend(self.full_backend());
            effects.extend([
                Effect::PointWindows(WindowTarget::Local),
                Effect::LabelMenu(Side::Local),
            ]);
        }
        effects.push(Effect::RecheckDiscovery);
        effects
    }

    /// The cloud became unavailable while the app is on it.
    fn after_availability(&mut self) -> Vec<Effect> {
        if self.want_cloud && self.side == Side::Local {
            self.want_cloud = false;
            if self.may_switch(Side::Cloud).is_ok() {
                self.side = Side::Cloud;
                self.state = BackendState::Dialing;
                let mut effects = vec![Effect::PointWindows(WindowTarget::Relay), Effect::LabelMenu(Side::Cloud)];
                effects.extend(self.account_only_backend());
                return effects;
            }
            return Vec::new();
        }
        if self.side == Side::Cloud && !self.policy.may_use_cloud() {
            if let CloudAvailability::Unavailable(reason) = self.policy.availability.clone() {
                let (token, sentence) = split_reason(&reason);
                let mut effects =
                    if token == GROUP_LOCAL_ONLY { self.refused(&reason) } else { self.person_refused(token, sentence) };
                // Discovery was just asked; no need to ask again.
                effects.retain(|e| *e != Effect::RecheckDiscovery);
                return effects;
            }
        }
        Vec::new()
    }

    /// The group's mode changed (§6.6).
    fn mode_changed(&mut self, mode: GroupMode, now: Instant) -> Vec<Effect> {
        let old = self.policy.mode;
        if old == mode {
            return Vec::new();
        }
        self.policy.mode = mode;
        let mut effects = Vec::new();
        match mode {
            GroupMode::Local => {
                self.want_cloud = false;
                self.cloud_move_since = None;
                if matches!(self.notice, Some(Notice::MovingToCloud { .. })) {
                    self.notice = None;
                }
                effects.extend(self.full_backend());
                if self.side == Side::Cloud || matches!(self.state, BackendState::Refused(_)) {
                    self.side = Side::Local;
                    self.state = BackendState::Local;
                    self.notice = Some(Notice::MovedToLocal);
                    effects.extend([
                        Effect::CloseUpstreams(CLOSE_GOING_AWAY),
                        Effect::StopPageOrigins,
                        Effect::PointWindows(WindowTarget::Local),
                        Effect::LabelMenu(Side::Local),
                    ]);
                }
            }
            GroupMode::Cloud => {
                if self.side == Side::Local {
                    self.cloud_move_since = Some(now);
                    self.notice = Some(Notice::MovingToCloud { approvals: self.local_activity().approvals });
                    effects.extend(self.maybe_move_to_cloud(now));
                } else {
                    effects.extend(self.account_only_backend());
                }
            }
            GroupMode::LocalAndCloud => {
                self.cloud_move_since = None;
                if matches!(self.notice, Some(Notice::MovingToCloud { .. })) {
                    self.notice = None;
                }
                // On the cloud side this computer keeps running nothing.
                if self.side == Side::Local {
                    effects.extend(self.full_backend());
                }
            }
        }
        effects
    }

    fn maybe_move_to_cloud(&mut self, now: Instant) -> Vec<Effect> {
        let Some(since) = self.cloud_move_since else {
            return Vec::new();
        };
        let activity = self.local_activity();
        let timed_out = now.duration_since(since) >= CLOUD_MOVE_WAIT;
        if activity.runs > 0 && !timed_out {
            if let Some(Notice::MovingToCloud { approvals }) = &mut self.notice {
                *approvals = activity.approvals;
            }
            return Vec::new();
        }
        self.cloud_move_since = None;
        self.side = Side::Cloud;
        self.state = BackendState::Dialing;
        self.notice = Some(Notice::MovedToCloud { after_wait: timed_out && activity.runs > 0, approvals_dropped: activity.approvals });
        self.activity.clear();
        let mut effects = vec![
            Effect::PutEventsOwner(EventsOwner::Cloud),
            Effect::Remember(Side::Cloud),
            Effect::PointWindows(WindowTarget::Relay),
            Effect::LabelMenu(Side::Cloud),
        ];
        effects.extend(self.account_only_backend());
        effects
    }

    /// The cloud side runs nothing on this computer: the full backend
    /// gives way to the account-only one, when it has not already.
    fn account_only_backend(&mut self) -> Option<Effect> {
        let was_full = std::mem::replace(&mut self.full_backend, false);
        was_full.then_some(Effect::UseAccountOnlyBackend)
    }

    /// Back on this computer: the full backend, when it is not running.
    fn full_backend(&mut self) -> Option<Effect> {
        let was_full = std::mem::replace(&mut self.full_backend, true);
        (!was_full).then_some(Effect::SpawnFullBackend)
    }
}

#[cfg(test)]
mod tests;
