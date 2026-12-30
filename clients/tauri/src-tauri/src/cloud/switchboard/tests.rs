//! The switchboard's decisions: each input of §4, §6.6 and §8, and the
//! effects it asks for, in order.

use super::*;
use crate::cloud::state::{QueueInfo, Unreachable};
use Effect as F;

fn account(sub: &str) -> Account {
    Account { key: format!("https://igni.example|o1|{sub}"), org: "o1".into(), sub: sub.into() }
}

const GW: &str = "https://fleet.acme.example";

fn available(mode: &str) -> CloudDiscovery {
    CloudDiscovery::parse(&format!(
        r#"{{"cloud":"available","gateway_url":"{GW}","mode":"{mode}","events_owner":"local","group":{{"id":"g","name":"Eng"}},"producer":"person:p1"}}"#
    ))
    .unwrap()
}

fn unavailable(mode: &str, reason: &str) -> CloudDiscovery {
    CloudDiscovery::parse(&format!(r#"{{"cloud":"unavailable","reason":"{reason}","gateway_url":"{GW}","mode":"{mode}"}}"#)).unwrap()
}

/// A board in `local_and_cloud`, signed in, discovery answered.
fn both() -> Switchboard {
    let mut board = Switchboard::launch(GroupMode::LocalAndCloud, Some(account("p1")), None, false, None);
    board.discovered(Ok(available("local_and_cloud")), Instant::now());
    board
}

/// The same, switched to the cloud and connected.
fn on_cloud() -> Switchboard {
    let mut board = both();
    board.switch(Side::Cloud);
    board.relay(RelayEvent::Upgraded);
    board.relay(RelayEvent::Welcome);
    assert_eq!(board.state, BackendState::CloudReady { credential_unreachable: false });
    board
}

/// A board in `cloud` mode (from the pack), discovery answered.
fn cloud_mode() -> Switchboard {
    let mut board = Switchboard::launch(GroupMode::Cloud, Some(account("p1")), None, false, None);
    board.discovered(Ok(available("cloud")), Instant::now());
    board
}

#[test]
fn launch_in_each_mode() {
    let local = Switchboard::launch(GroupMode::Local, Some(account("p1")), None, false, None);
    assert_eq!((local.side, local.target(), local.full_backend), (Side::Local, WindowTarget::Local, true));
    assert!(!local.snapshot().switch_visible && !local.snapshot().chip_visible);

    let cloud = Switchboard::launch(GroupMode::Cloud, Some(account("p1")), Some((Side::Local, Some(GW.into()))), false, None);
    assert_eq!((cloud.side, cloud.target(), cloud.full_backend), (Side::Cloud, WindowTarget::Relay, false));
    assert_eq!(cloud.state, BackendState::Dialing);
    assert!(cloud.gateway.is_some(), "the remembered gateway lets an offline launch dial");
    assert!(cloud.snapshot().chip_visible && !cloud.snapshot().switch_visible, "cloud mode: a chip and no control");

    // Signed out: a cloud pack cannot apply, so the full backend runs.
    let nobody = Switchboard::launch(GroupMode::Cloud, None, None, false, None);
    assert_eq!((nobody.side, nobody.full_backend), (Side::Local, true));
}

#[test]
fn a_remembered_cloud_waits_for_discovery_and_falls_back_to_local_if_not_allowed() {
    let mut board = Switchboard::launch(GroupMode::LocalAndCloud, Some(account("p1")), Some((Side::Cloud, None)), false, None);
    assert_eq!(board.side, Side::Local);
    assert!(board.want_cloud);
    let effects = board.discovered(Ok(available("local_and_cloud")), Instant::now());
    assert_eq!(effects, vec![F::PointWindows(WindowTarget::Relay), F::LabelMenu(Side::Cloud), F::UseAccountOnlyBackend]);
    assert_eq!((board.side, board.state.clone()), (Side::Cloud, BackendState::Dialing));

    let mut refused = Switchboard::launch(GroupMode::LocalAndCloud, Some(account("p1")), Some((Side::Cloud, None)), false, None);
    let effects = refused.discovered(Ok(unavailable("local_and_cloud", "inactive")), Instant::now());
    assert!(effects.is_empty());
    assert_eq!(refused.side, Side::Local);
    assert!(!refused.want_cloud);
}

#[test]
fn the_switch_shows_per_cloud_and_mode() {
    let mut board = Switchboard::launch(GroupMode::LocalAndCloud, Some(account("p1")), None, false, None);
    assert!(!board.snapshot().switch_visible, "not before igni server says so");
    board.discovered(Ok(available("local_and_cloud")), Instant::now());
    assert!(board.snapshot().switch_visible);
    board.discovered(Ok(unavailable("local_and_cloud", "not_licensed")), Instant::now());
    let snap = board.snapshot();
    assert!(!snap.switch_visible);
    assert_eq!((snap.cloud, snap.cloud_reason.as_deref()), ("unavailable", Some("not_licensed")));
}

#[test]
fn flipping_to_cloud_and_back() {
    let mut board = both();
    assert_eq!(board.may_switch(Side::Cloud), Ok(()));
    let effects = board.switch(Side::Cloud);
    assert_eq!(
        effects,
        vec![F::Remember(Side::Cloud), F::PointWindows(WindowTarget::Relay), F::LabelMenu(Side::Cloud), F::UseAccountOnlyBackend],
        "the cloud side runs nothing on this computer"
    );
    assert!(!board.full_backend);
    assert_eq!(board.state, BackendState::Dialing);
    assert!(board.snapshot().backend_key.starts_with("cloud-"));
    board.relay(RelayEvent::Upgraded);
    assert_eq!(board.snapshot().state, "waking");
    board.relay(RelayEvent::Welcome);
    assert_eq!(board.snapshot().state, "cloud_ready");

    let effects = board.switch(Side::Local);
    assert_eq!(
        effects,
        vec![
            F::Remember(Side::Local),
            F::PutEventsOwner(EventsOwner::Local),
            F::CloseUpstreams(1001),
            F::StopPageOrigins,
            F::SpawnFullBackend,
            F::PointWindows(WindowTarget::Local),
            F::LabelMenu(Side::Local),
        ]
    );
    assert!(board.full_backend);
    assert_eq!((board.side, board.state.clone()), (Side::Local, BackendState::Local));
    assert_eq!(board.snapshot().backend_key, "local");
}

#[test]
fn switches_the_mode_does_not_allow_are_refused_with_a_reason() {
    let local = Switchboard::launch(GroupMode::Local, Some(account("p1")), None, false, None);
    assert!(local.may_switch(Side::Cloud).is_err());
    let cloud = cloud_mode();
    assert_eq!(cloud.may_switch(Side::Local), Err("Your organisation runs igni for you in the cloud.".into()));
    let unknown = Switchboard::launch(GroupMode::LocalAndCloud, Some(account("p1")), None, false, None);
    assert!(unknown.may_switch(Side::Cloud).is_err(), "not before igni server confirms a cloud igni");
    let mut signed_out = both();
    signed_out.account = None;
    assert!(signed_out.may_switch(Side::Cloud).is_err());
}

#[test]
fn the_credential_push_moves_between_ready_and_needs_sign_in() {
    let mut board = on_cloud();
    board.relay(RelayEvent::Credential(CredentialPush::NeedsSignIn));
    assert_eq!(board.snapshot().state, "cloud_needs_sign_in");
    board.relay(RelayEvent::Credential(CredentialPush::Ready));
    assert_eq!(board.snapshot().state, "cloud_ready");
    board.relay(RelayEvent::Credential(CredentialPush::Unreachable));
    assert!(board.snapshot().credential_warning);
    board.relay(RelayEvent::Credential(CredentialPush::NeedsReissue));
    assert!(board.snapshot().credential_warning, "needs_reissue changes nothing");
}

#[test]
fn a_401_sends_windows_to_the_sign_in_wall_and_a_sign_in_brings_them_back() {
    let mut board = on_cloud();
    let effects = board.relay(RelayEvent::DialFailed { error: DialError::Unauthorized, retry_in: Duration::from_secs(1) });
    assert_eq!(effects, vec![F::CloseUpstreams(1001), F::StopPageOrigins, F::PointWindows(WindowTarget::SignIn)]);
    assert_eq!(board.target(), WindowTarget::SignIn);
    assert_eq!(board.snapshot().backend_key, "local", "the sign-in wall runs on this computer's backend");
    // A second 401 does nothing more.
    assert!(board.relay(RelayEvent::DialFailed { error: DialError::Unauthorized, retry_in: Duration::from_secs(2) }).is_empty());
    let effects = board.credentials(Some(account("p1")), Some(Side::Cloud));
    assert_eq!(effects, vec![F::PointWindows(WindowTarget::Relay), F::RecheckDiscovery]);
    assert_eq!(board.state, BackendState::Dialing);
}

#[test]
fn unreachable_busy_and_could_not_start_are_banners_with_retry() {
    let mut board = on_cloud();
    let net = Unreachable::Network("refused".into());
    board.relay(RelayEvent::DialFailed { error: DialError::Unreachable(net.clone()), retry_in: Duration::from_secs(1) });
    let snap = board.snapshot();
    assert_eq!((snap.state, snap.reason.as_deref(), snap.detail.as_deref()), ("cloud_unreachable", Some("network"), Some("refused")));
    assert!(snap.can_use_local, "Use this computer is offered");
    board.relay(RelayEvent::Closed(Upstream::Unreachable(Unreachable::Busy)));
    assert_eq!(board.snapshot().reason.as_deref(), Some("busy"));
    board.relay(RelayEvent::Closed(Upstream::Unreachable(Unreachable::CouldNotStart("no VM".into()))));
    assert_eq!(board.snapshot().reason.as_deref(), Some("could_not_start"));
    assert_eq!(board.retry(), vec![F::RetryNow]);
    assert_eq!(board.state, BackendState::Dialing);
    board.relay(RelayEvent::Upgraded);
    assert_eq!(board.state, BackendState::Waking { queue: None });
}

#[test]
fn igni_restarting_in_a_ready_vm_reads_as_reconnecting_until_the_grace_has_passed() {
    let mut board = on_cloud();
    let start = Instant::now();
    let not_answering = || RelayEvent::Closed(Upstream::Unreachable(Unreachable::CouldNotStart("igni is not answering".into())));
    board.relay_at(not_answering(), start);
    let snap = board.snapshot();
    assert_eq!((snap.state, snap.reason), ("waking", None), "a restart is no failure");
    board.relay_at(RelayEvent::Upgraded, start + Duration::from_secs(5));
    board.relay_at(not_answering(), start + Duration::from_secs(13));
    assert_eq!(board.snapshot().state, "waking");
    board.relay_at(RelayEvent::Welcome, start + Duration::from_secs(14));
    assert_eq!(board.snapshot().state, "cloud_ready");
    // A fresh restart starts a fresh grace.
    board.relay_at(not_answering(), start + Duration::from_secs(200));
    assert_eq!(board.snapshot().state, "waking");
    board.relay_at(not_answering(), start + Duration::from_secs(200) + RESTART_GRACE);
    let snap = board.snapshot();
    assert_eq!((snap.state, snap.reason.as_deref()), ("cloud_unreachable", Some("could_not_start")), "a real failure");
}

#[test]
fn a_vm_that_never_answered_could_not_start_at_once() {
    let mut board = both();
    board.switch(Side::Cloud);
    board.relay(RelayEvent::Upgraded);
    board.relay(RelayEvent::Closed(Upstream::Unreachable(Unreachable::CouldNotStart("vm did not start".into()))));
    assert_eq!(board.snapshot().state, "cloud_unreachable");
}

#[test]
fn in_cloud_mode_unreachable_offers_no_way_to_local() {
    let mut board = cloud_mode();
    board.relay(RelayEvent::DialFailed {
        error: DialError::Unreachable(Unreachable::Network("dns".into())),
        retry_in: Duration::from_secs(1),
    });
    let snap = board.snapshot();
    assert_eq!(snap.state, "cloud_unreachable");
    assert!(!snap.can_use_local);
    assert_eq!(board.side, Side::Cloud);
}

#[test]
fn a_refusal_keeps_the_sentence_it_came_with() {
    // The gateway sends "layer_building: started 10:41 (apt install)": the token is what the
    // client acts on, the sentence says why in words.
    let mut board = on_cloud();
    let reason = "layer_building: started 10:41 (apt install)";
    board.relay(RelayEvent::Closed(Upstream::Refused(reason.into())));
    let snap = board.snapshot();
    assert_eq!(snap.reason.as_deref(), Some("layer_building"));
    assert_eq!(snap.detail.as_deref(), Some("started 10:41 (apt install)"));
}

#[test]
fn a_refusal_without_a_sentence_has_no_detail() {
    let mut board = on_cloud();
    board.relay(RelayEvent::Closed(Upstream::Refused("inactive".into())));
    let snap = board.snapshot();
    assert_eq!(snap.reason.as_deref(), Some("inactive"));
    assert_eq!(snap.detail, None);
}

#[test]
fn a_refusal_returns_to_local_when_local_is_allowed() {
    let mut board = on_cloud();
    let effects = board.relay(RelayEvent::Closed(Upstream::Refused("inactive".into())));
    assert_eq!(
        effects,
        vec![
            F::StopPageOrigins,
            F::PutEventsOwner(EventsOwner::Local),
            F::CloseUpstreams(1001),
            F::SpawnFullBackend,
            F::PointWindows(WindowTarget::Local),
            F::LabelMenu(Side::Local),
            F::RecheckDiscovery,
        ]
    );
    let snap = board.snapshot();
    assert_eq!((snap.side, snap.state, snap.reason.as_deref()), (Side::Local, "refused", Some("inactive")));
    board.dismiss();
    assert_eq!(board.state, BackendState::Local);
}

#[test]
fn a_refusal_in_cloud_mode_stays_on_the_cloud() {
    let mut board = cloud_mode();
    let effects = board.relay(RelayEvent::DialFailed { error: DialError::Refused("licence".into()), retry_in: Duration::from_secs(1) });
    assert_eq!(effects, vec![F::StopPageOrigins, F::RecheckDiscovery]);
    assert_eq!((board.side, board.snapshot().state), (Side::Cloud, "refused"));
    board.dismiss();
    assert_eq!(board.snapshot().state, "refused", "a refusal on the cloud side is not dismissed away");
}

#[test]
fn a_kick_for_group_local_only_moves_to_local_and_hides_the_switch() {
    let mut board = on_cloud();
    let effects = board.relay(RelayEvent::Closed(Upstream::Refused("group_local_only".into())));
    assert_eq!(
        effects,
        vec![
            F::SpawnFullBackend,
            F::CloseUpstreams(1001),
            F::StopPageOrigins,
            F::PointWindows(WindowTarget::Local),
            F::LabelMenu(Side::Local),
            F::RecheckDiscovery,
        ]
    );
    let snap = board.snapshot();
    assert_eq!((snap.side, snap.mode), (Side::Local, GroupMode::Local));
    assert_eq!(snap.notice, Some(Notice::MovedToLocal));
    assert!(!snap.switch_visible && !snap.chip_visible);
}

#[test]
fn discovery_saying_local_while_on_the_cloud_does_the_same() {
    let mut board = on_cloud();
    let effects = board.discovered(Ok(unavailable("local", "group_local_only")), Instant::now());
    assert!(effects.contains(&F::PointWindows(WindowTarget::Local)));
    assert_eq!(board.side, Side::Local);
    assert_eq!(board.notice, Some(Notice::MovedToLocal));
}

#[test]
fn discovery_turning_the_cloud_unavailable_returns_to_local() {
    let mut board = on_cloud();
    let effects = board.discovered(Ok(unavailable("local_and_cloud", "not_licensed")), Instant::now());
    assert!(effects.contains(&F::PointWindows(WindowTarget::Local)));
    assert!(!effects.contains(&F::RecheckDiscovery), "discovery was just asked");
    assert_eq!(board.snapshot().reason.as_deref(), Some("not_licensed"));
}

#[test]
fn moving_to_cloud_waits_for_the_local_run_then_switches() {
    let mut board = both();
    let t0 = Instant::now();
    board.activity("main", WindowActivity { session_id: "s1".into(), runs: 1, approvals: 1 }, t0);
    let effects = board.discovered(Ok(available("cloud")), t0);
    assert!(effects.is_empty(), "a run is in flight: {effects:?}");
    assert_eq!(board.notice, Some(Notice::MovingToCloud { approvals: 1 }));
    assert_eq!(board.side, Side::Local);
    // The run ends: the move goes, and the waiting approval is reported.
    let effects = board.activity("main", WindowActivity { session_id: "s1".into(), runs: 0, approvals: 1 }, t0 + Duration::from_secs(5));
    assert_eq!(
        effects,
        vec![
            F::PutEventsOwner(EventsOwner::Cloud),
            F::Remember(Side::Cloud),
            F::PointWindows(WindowTarget::Relay),
            F::LabelMenu(Side::Cloud),
            F::UseAccountOnlyBackend,
        ]
    );
    assert_eq!(board.notice, Some(Notice::MovedToCloud { after_wait: false, approvals_dropped: 1 }));
    assert!(!board.full_backend);
    assert!(!board.snapshot().switch_visible);
}

#[test]
fn moving_to_cloud_goes_anyway_after_ten_minutes() {
    let mut board = both();
    let t0 = Instant::now();
    board.activity("main", WindowActivity { session_id: "s1".into(), runs: 1, approvals: 0 }, t0);
    board.pack_mode(GroupMode::Cloud, t0);
    assert!(board.tick(t0 + Duration::from_secs(599)).is_empty());
    let effects = board.tick(t0 + CLOUD_MOVE_WAIT);
    assert!(effects.contains(&F::UseAccountOnlyBackend));
    assert_eq!(board.notice, Some(Notice::MovedToCloud { after_wait: true, approvals_dropped: 0 }));
}

#[test]
fn moving_to_cloud_with_nothing_running_is_immediate() {
    let mut board = both();
    let effects = board.pack_mode(GroupMode::Cloud, Instant::now());
    assert!(effects.contains(&F::PointWindows(WindowTarget::Relay)));
    assert_eq!(board.side, Side::Cloud);
}

#[test]
fn local_and_cloud_to_cloud_while_on_the_cloud_changes_no_backend() {
    let mut board = on_cloud();
    assert!(!board.full_backend, "the manual switch already stopped the full backend");
    assert!(board.pack_mode(GroupMode::Cloud, Instant::now()).is_empty());
    assert_eq!(board.side, Side::Cloud);
}

#[test]
fn leaving_cloud_mode_spawns_a_full_backend_once_back_on_this_computer() {
    let mut board = cloud_mode();
    assert!(board.pack_mode(GroupMode::LocalAndCloud, Instant::now()).is_empty(), "the cloud side starts nothing local");
    assert_eq!(board.side, Side::Cloud, "local_and_cloud stays on the cloud");
    assert!(board.snapshot().switch_visible);
    assert!(board.switch(Side::Local).contains(&F::SpawnFullBackend));

    let mut board = cloud_mode();
    let effects = board.pack_mode(GroupMode::Local, Instant::now());
    assert_eq!(effects[0], F::SpawnFullBackend, "the backend exists before windows point at it");
    assert!(effects.contains(&F::PointWindows(WindowTarget::Local)));
    assert_eq!(board.side, Side::Local);
}

#[test]
fn signing_out_on_the_cloud_shows_the_sign_in_wall() {
    let mut board = on_cloud();
    let effects = board.credentials(None, None);
    assert_eq!(effects, vec![F::CloseUpstreams(1001), F::StopPageOrigins, F::PointWindows(WindowTarget::SignIn)]);
    assert_eq!(board.snapshot().state, "needs_desktop_sign_in");
    let mut local = both();
    assert!(local.credentials(None, None).is_empty());
    assert!(!local.snapshot().switch_visible);
}

#[test]
fn a_new_token_for_the_same_account_redials() {
    let mut board = on_cloud();
    assert_eq!(board.credentials(Some(account("p1")), Some(Side::Cloud)), vec![F::CloseUpstreams(1012)]);
    assert_eq!(board.state, BackendState::CloudReady { credential_unreachable: false });
}

#[test]
fn another_account_starts_from_its_own_choice() {
    let mut board = on_cloud();
    let effects = board.credentials(Some(account("p2")), Some(Side::Cloud));
    assert_eq!(
        effects,
        vec![
            F::StopPageOrigins,
            F::CloseUpstreams(1001),
            F::SpawnFullBackend,
            F::PointWindows(WindowTarget::Local),
            F::LabelMenu(Side::Local),
            F::RecheckDiscovery,
        ]
    );
    assert!(board.want_cloud, "p2 last chose the cloud");
    assert!(board.gateway.is_none(), "nothing of p1's cloud carries over");
    let effects = board.discovered(Ok(available("local_and_cloud")), Instant::now());
    assert!(effects.contains(&F::PointWindows(WindowTarget::Relay)));
}

#[test]
fn a_second_welcome_keeps_the_page_origins() {
    let mut board = on_cloud();
    assert!(board.relay(RelayEvent::Welcome).is_empty(), "a node move stops nothing");
    assert_eq!(board.snapshot().state, "cloud_ready");
}

#[test]
fn every_way_into_local_refused_or_sign_in_stops_the_page_origins() {
    let into_local = on_cloud().switch(Side::Local);
    let refused = on_cloud().relay(RelayEvent::Closed(Upstream::Refused("inactive".into())));
    let sign_in = on_cloud().relay(RelayEvent::DialFailed { error: DialError::Unauthorized, retry_in: Duration::ZERO });
    let kicked = on_cloud().relay(RelayEvent::Closed(Upstream::Refused("group_local_only".into())));
    let account_change = on_cloud().credentials(Some(account("p9")), None);
    let signed_out = on_cloud().credentials(None, None);
    for (name, effects) in [
        ("local", into_local),
        ("refused", refused),
        ("sign in", sign_in),
        ("kicked", kicked),
        ("account", account_change),
        ("signed out", signed_out),
    ] {
        assert!(effects.contains(&F::StopPageOrigins), "{name}: {effects:?}");
    }
    let cloud_refused = cloud_mode().relay(RelayEvent::Closed(Upstream::Refused("inactive".into())));
    assert!(cloud_refused.contains(&F::StopPageOrigins));
}

#[test]
fn the_local_side_ignores_relay_news() {
    let mut board = both();
    assert!(board.relay(RelayEvent::Closed(Upstream::Refused("inactive".into()))).is_empty());
    assert!(board.relay(RelayEvent::Welcome).is_empty());
    assert_eq!(board.state, BackendState::Local);
    assert!(board.retry().is_empty());
}

#[test]
fn the_badge_counts_local_activity_only_on_the_cloud() {
    let mut board = both();
    let now = Instant::now();
    board.activity("main", WindowActivity { session_id: "s1".into(), runs: 1, approvals: 0 }, now);
    board.activity("w-2", WindowActivity { session_id: "s2".into(), runs: 0, approvals: 2 }, now);
    assert_eq!(board.snapshot().local_activity, LocalActivity::default(), "no badge on the local side");
    board.switch(Side::Cloud);
    // The switch clears nothing on the way out: the runs still go on.
    // (The switch to the cloud keeps the reports; only `switch(Local)`
    // clears them.)
    assert_eq!(board.snapshot().local_activity, LocalActivity { runs: 1, approvals: 2 });
    // Reports from cloud windows are ignored.
    board.activity("main", WindowActivity::default(), now);
    assert_eq!(board.snapshot().local_activity.runs, 1);
    board.local_run_ended("main");
    assert_eq!(board.snapshot().local_activity, LocalActivity { runs: 0, approvals: 2 });
    board.switch(Side::Local);
    assert!(board.activity.is_empty());
}

#[test]
fn a_gateway_that_is_not_https_or_not_the_pinned_one_is_unavailable() {
    let mut board = Switchboard::launch(GroupMode::LocalAndCloud, Some(account("p1")), None, false, None);
    let plain = CloudDiscovery::parse(r#"{"cloud":"available","gateway_url":"http://lab.example","mode":"local_and_cloud"}"#).unwrap();
    board.discovered(Ok(plain), Instant::now());
    assert_eq!(board.policy.availability, CloudAvailability::Unavailable("gateway_refused".into()));
    assert!(!board.snapshot().switch_visible);

    let mut pinned = Switchboard::launch(GroupMode::LocalAndCloud, Some(account("p1")), None, false, Some("https://other.example".into()));
    pinned.discovered(Ok(available("local_and_cloud")), Instant::now());
    assert_eq!(pinned.policy.availability, CloudAvailability::Unavailable("gateway_refused".into()));

    // A debug build with the switch takes the lab's plain gateway.
    let mut lab = Switchboard::launch(GroupMode::LocalAndCloud, Some(account("p1")), None, true, None);
    let plain = CloudDiscovery::parse(r#"{"cloud":"available","gateway_url":"http://lab.example","mode":"local_and_cloud"}"#).unwrap();
    lab.discovered(Ok(plain), Instant::now());
    assert!(lab.snapshot().switch_visible);
}

#[test]
fn discovery_failures_keep_what_was_known() {
    let mut board = both();
    assert!(board.discovered(Err(DiscoveryError::Network("dns".into())), Instant::now()).is_empty());
    assert!(board.snapshot().switch_visible);
    board.discovered(Err(DiscoveryError::NotSupported), Instant::now());
    assert_eq!(board.snapshot().cloud_reason.as_deref(), Some("not_supported"));
    let mut cloud = on_cloud();
    let effects = cloud.discovered(Err(DiscoveryError::Unauthorized), Instant::now());
    assert!(effects.contains(&F::PointWindows(WindowTarget::SignIn)));
}

#[test]
fn the_snapshot_names_the_group_and_the_vm() {
    let mut board = on_cloud();
    board.vm_status(Some(VmStatus { state: "running".into(), signed_in: Some(true) }));
    let snap = board.snapshot();
    assert_eq!(snap.group_name.as_deref(), Some("Eng"));
    assert_eq!(snap.vm.unwrap().state, "running");
    let json = serde_json::to_value(board.snapshot()).unwrap();
    for key in ["side", "state", "reason", "mode", "cloud", "switch_visible", "chip_visible", "can_use_local", "backend_key", "local_activity", "notice", "retry_in_ms", "sign_in_retry"] {
        assert!(json.get(key).is_some(), "{key} missing from {json}");
    }
    assert_eq!(json["sign_in_retry"], serde_json::Value::Null);
    board.sign_in_retry = Some(crate::cloud::sign_in::SignInRetry { attempt: 2, attempts: 4, retry_in_ms: 1000 });
    assert_eq!(serde_json::to_value(board.snapshot()).unwrap()["sign_in_retry"], serde_json::json!({"attempt": 2, "attempts": 4, "retry_in_ms": 1000}));
    assert_eq!(json["side"], "cloud");
    assert_eq!(json["mode"], "local_and_cloud");
}

#[test]
fn a_new_server_address_drops_what_the_old_one_said_and_asks_again() {
    let mut board = both();
    assert!(board.snapshot().switch_visible);
    let effects = board.server_changed();
    assert_eq!(effects, vec![F::RecheckDiscovery]);
    let snap = board.snapshot();
    assert_eq!((snap.cloud, snap.cloud_reason, snap.switch_visible), ("unknown", None, false));
    assert_eq!(snap.group_name, None);
}

#[test]
fn an_unknown_cloud_says_why_when_the_board_knows() {
    let nobody = Switchboard::launch(GroupMode::LocalAndCloud, None, None, false, None);
    assert_eq!(nobody.snapshot().cloud_reason.as_deref(), Some("no_session"));

    let mut board = Switchboard::launch(GroupMode::LocalAndCloud, Some(account("p1")), None, false, None);
    assert_eq!(board.snapshot().cloud_reason, None, "not asked yet");
    board.discovered(Err(DiscoveryError::NoServer), Instant::now());
    assert_eq!(board.snapshot().cloud_reason.as_deref(), Some("no_server"));
    board.discovered(Err(DiscoveryError::Network("refused".into())), Instant::now());
    assert_eq!(board.snapshot().cloud_reason.as_deref(), Some("unreachable"));
    board.discovered(Err(DiscoveryError::Unauthorized), Instant::now());
    assert_eq!(board.snapshot().cloud_reason.as_deref(), Some("no_session"));
    board.discovered(Ok(available("local_and_cloud")), Instant::now());
    assert_eq!((board.snapshot().cloud, board.snapshot().cloud_reason), ("available", None));

    // Offline after an answer: what was known stays known, reason and all.
    board.discovered(Err(DiscoveryError::Status(502)), Instant::now());
    assert_eq!((board.snapshot().cloud, board.snapshot().cloud_reason), ("available", None));

    board.credentials(None, None);
    assert_eq!(board.snapshot().cloud_reason.as_deref(), Some("no_session"));
    board.credentials(Some(account("p2")), None);
    assert_eq!(board.snapshot().cloud_reason, None, "a new account is being asked about");
}

#[test]
fn a_new_pack_asks_igni_server_again_and_changes_nothing_else() {
    let mut board = on_cloud();
    let before = board.snapshot();
    assert_eq!(board.pack_landed(), vec![F::RecheckDiscovery]);
    assert_eq!(board.snapshot(), before, "the answer decides; the pack alone moves nothing");
}

#[test]
fn a_new_pack_with_nobody_signed_in_asks_nobody() {
    let mut board = Switchboard::launch(GroupMode::LocalAndCloud, None, None, false, None);
    assert_eq!(board.pack_landed(), Vec::new());
}

#[test]
fn no_gateway_reads_as_unreachable_only_when_igni_server_did_not_answer() {
    let mut board = Switchboard::launch(GroupMode::Cloud, Some(account("p1")), None, false, None);
    assert!(matches!(board.dial_gateway(), Err(Unreachable::Gateway(_))), "not asked yet");

    board.discovered(Err(DiscoveryError::Network("connection refused".into())), Instant::now());
    let why = board.dial_gateway().unwrap_err();
    assert_eq!(why.token(), "network", "a server that is off is unreachable: {why:?}");
    assert!(!format!("{why:?}").contains("named a gateway"));

    let no_gateway = CloudDiscovery::parse(r#"{"cloud":"available","mode":"cloud"}"#).unwrap();
    board.discovered(Ok(no_gateway), Instant::now());
    assert_eq!(board.dial_gateway(), Err(Unreachable::Gateway("igni server has not named a gateway yet".into())));

    board.discovered(Ok(available("cloud")), Instant::now());
    assert_eq!(board.dial_gateway().unwrap().host(), "fleet.acme.example");
    board.discovered(Err(DiscoveryError::Network("dns".into())), Instant::now());
    assert!(board.dial_gateway().is_ok(), "a known gateway is still dialled while igni server is off");
}

fn in_line(reason: &'static str, position: u32, eta_s: Option<u32>) -> QueueInfo {
    QueueInfo { reason, position: Some(position), eta_s, limit: Some(10), max_wait_s: Some(900) }
}

#[test]
fn a_queued_wake_is_waking_with_where_it_is_in_line_until_welcome() {
    let mut board = both();
    board.switch(Side::Cloud);
    assert!(board.relay(RelayEvent::Upgraded).is_empty());
    assert_eq!(board.snapshot().queue, None, "a plain wake has no line");
    assert!(board.relay(RelayEvent::Queued(in_line("org_limit", 4, None))).is_empty(), "queueing asks for no effect");
    let snap = board.snapshot();
    assert_eq!((snap.state, snap.reason.clone(), snap.detail.clone()), ("waking", None, None));
    assert_eq!(snap.queue, Some(QueueSnapshot { reason: "org_limit", position: Some(4), eta_s: None }));
    board.relay(RelayEvent::Queued(in_line("org_limit", 1, Some(40))));
    assert_eq!(board.snapshot().queue, Some(QueueSnapshot { reason: "org_limit", position: Some(1), eta_s: Some(40) }));
    board.relay(RelayEvent::Welcome);
    assert_eq!((board.snapshot().state, board.snapshot().queue), ("cloud_ready", None));

    // The local side ignores the gateway's line.
    let mut local = both();
    assert!(local.relay(RelayEvent::Queued(in_line("org_limit", 1, None))).is_empty());
    assert_eq!((local.state.clone(), local.snapshot().queue), (BackendState::Local, None));
}

#[test]
fn the_snapshot_sends_the_queue_with_the_shells_wire_names() {
    let mut board = both();
    board.switch(Side::Cloud);
    board.relay(RelayEvent::Upgraded);
    board.relay(RelayEvent::Queued(in_line("memory", 2, Some(120))));
    let wire = serde_json::to_value(board.snapshot()).unwrap();
    assert_eq!(wire["state"], "waking");
    assert_eq!(wire["queue"], serde_json::json!({"reason": "memory", "position": 2, "eta_s": 120}));
    board.relay(RelayEvent::Welcome);
    assert_eq!(serde_json::to_value(board.snapshot()).unwrap()["queue"], serde_json::Value::Null);
}

#[test]
fn a_queue_timeout_and_a_503_that_queued_are_banners_with_retry() {
    let mut board = on_cloud();
    board.relay(RelayEvent::Queued(in_line("org_limit", 1, None)));
    board.relay(RelayEvent::Closed(Upstream::Unreachable(Unreachable::QueueTimedOut { minutes: Some(15) })));
    let snap = board.snapshot();
    assert_eq!(
        (snap.state, snap.reason.as_deref(), snap.detail.as_deref(), snap.queue),
        ("cloud_unreachable", Some("queue_timeout"), Some("15"), None)
    );
    assert!(snap.can_use_local, "Use this computer is offered");
    assert_eq!(board.retry(), vec![F::RetryNow]);
    board.relay(RelayEvent::DialFailed { error: DialError::Busy { retry_after: Duration::from_secs(20) }, retry_in: Duration::from_secs(20) });
    assert_eq!(board.snapshot().reason.as_deref(), Some("busy"));
}

// ── The person's spaces ───────────────────────────────────────────

/// `available`, with the person's own VM and these further spaces.
fn with_spaces(mode: &str, further: &[(&str, &str)]) -> CloudDiscovery {
    let mut spaces = vec![serde_json::json!({"id": "p1", "name": "My space", "is_default": true, "profile": {"id": "v1", "name": "Standard"}})];
    spaces.extend(further.iter().map(|(id, name)| serde_json::json!({"id": id, "name": name, "is_default": false, "profile": {"id": "v2", "name": "Build box"}})));
    CloudDiscovery { spaces: crate::cloud::spaces::Space::list(Some(&serde_json::Value::Array(spaces))), ..available(mode) }
}

/// On the cloud, connected, with a second space "Release work" (`s2`).
fn on_cloud_with_two() -> Switchboard {
    let mut board = on_cloud();
    assert!(board.discovered(Ok(with_spaces("local_and_cloud", &[("s2", "Release work")])), Instant::now()).is_empty());
    board
}

fn moved(space: Option<&str>) -> Vec<Effect> {
    vec![
        F::RememberSpace(space.map(str::to_string)),
        F::CloseUpstreams(1001),
        F::StopPageOrigins,
        F::RetryNow,
        F::PointWindows(WindowTarget::Relay),
    ]
}

#[test]
fn opening_a_space_re_points_every_window_and_going_back_finds_the_first_key() {
    let mut board = on_cloud_with_two();
    let own = board.snapshot();
    assert_eq!((own.space.as_deref(), own.spaces.len()), (Some("p1"), 2));
    assert_eq!(own.backend_key, on_cloud().backend_key(), "listing spaces moves no key");

    assert_eq!(board.open_space("s2").unwrap(), moved(Some("s2")));
    let further = board.snapshot();
    assert_eq!((further.space.as_deref(), further.state), (Some("s2"), "dialing"));
    assert_ne!(further.backend_key, own.backend_key);
    assert!(board.dial_gateway().unwrap().connect_url(false).ends_with("&space=s2"));

    board.relay(RelayEvent::Welcome);
    assert_eq!(board.open_space("p1").unwrap(), moved(None));
    assert_eq!(board.snapshot().backend_key, own.backend_key);
    assert!(!board.dial_gateway().unwrap().connect_url(false).contains("space="));
}

#[test]
fn opening_the_open_space_or_one_that_is_not_theirs_moves_nothing() {
    let mut board = on_cloud_with_two();
    assert_eq!(board.open_space("p1"), Ok(Vec::new()));
    assert_eq!(board.open_space("s9"), Err("You have no space by that id.".into()));
    assert_eq!(board.snapshot().space.as_deref(), Some("p1"));
    assert_eq!(board.state, BackendState::CloudReady { credential_unreachable: false });
}

#[test]
fn the_chosen_space_stays_through_this_computer_and_back() {
    let mut board = on_cloud_with_two();
    board.open_space("s2").unwrap();
    board.switch(Side::Local);
    assert_eq!(board.snapshot().backend_key, "local");
    board.switch(Side::Cloud);
    assert!(board.dial_gateway().unwrap().connect_url(false).ends_with("&space=s2"));
}

#[test]
fn a_kept_space_opens_at_launch_and_one_that_is_gone_gives_way_to_the_own_vm() {
    let launch = || {
        let mut board = Switchboard::launch(GroupMode::LocalAndCloud, Some(account("p1")), Some((Side::Cloud, None)), false, None);
        board.keep_space(Some("s2".into()));
        board
    };
    let mut kept = launch();
    kept.discovered(Ok(with_spaces("local_and_cloud", &[("s2", "Release work")])), Instant::now());
    assert_eq!((kept.side, kept.snapshot().space.as_deref()), (Side::Cloud, Some("s2")));

    let mut gone = launch();
    let effects = gone.discovered(Ok(with_spaces("local_and_cloud", &[])), Instant::now());
    assert_eq!(effects[0], F::RememberSpace(None));
    assert_eq!((gone.side, gone.snapshot().space.as_deref()), (Side::Cloud, Some("p1")));

    // An igni server older than spaces lists none, and its gateway opens none.
    let mut older = launch();
    older.discovered(Ok(available("local_and_cloud")), Instant::now());
    assert_eq!((older.space.clone(), older.snapshot().space), (None, None));

    // Offline: nothing says it is gone.
    let mut offline = launch();
    offline.discovered(Err(DiscoveryError::Network("dns".into())), Instant::now());
    assert_eq!(offline.space.as_deref(), Some("s2"));
}

#[test]
fn a_space_deleted_elsewhere_opens_the_own_vm_and_says_so() {
    let mut board = on_cloud_with_two();
    board.open_space("s2").unwrap();
    assert_eq!(board.discovered(Ok(with_spaces("local_and_cloud", &[])), Instant::now()), moved(None));
    assert_eq!(board.snapshot().notice, Some(Notice::SpaceGone { name: "Release work".into() }));
    assert_eq!(serde_json::to_value(board.snapshot()).unwrap()["notice"], serde_json::json!({"kind": "space_gone", "name": "Release work"}));
    board.dismiss();
    assert_eq!(board.snapshot().notice, None);
}

#[test]
fn a_gateway_that_refuses_the_space_opens_the_own_vm_and_not_this_computer() {
    let refusals = [
        RelayEvent::DialFailed { error: DialError::Refused("not_your_space".into()), retry_in: Duration::from_secs(1) },
        RelayEvent::Closed(Upstream::Refused("inactive: removed".into())),
    ];
    for refusal in refusals {
        let mut board = on_cloud_with_two();
        board.open_space("s2").unwrap();
        let mut expected = moved(None);
        expected.push(F::RecheckDiscovery);
        assert_eq!(board.relay(refusal.clone()), expected, "{refusal:?}");
        assert_eq!((board.side, board.state.clone()), (Side::Cloud, BackendState::Dialing));
        // The own VM refused as well: it is the person, as before spaces.
        board.relay(RelayEvent::Closed(Upstream::Refused("inactive".into())));
        assert_eq!((board.side, board.snapshot().state), (Side::Local, "refused"));
    }
}

#[test]
fn a_person_whose_cloud_is_gone_goes_to_this_computer_and_keeps_the_space() {
    let mut board = on_cloud_with_two();
    board.open_space("s2").unwrap();
    board.discovered(Ok(unavailable("local_and_cloud", "inactive")), Instant::now());
    assert_eq!((board.side, board.snapshot().state), (Side::Local, "refused"));
    assert_eq!(board.space.as_deref(), Some("s2"), "nothing said the space is gone");
    assert_eq!(board.snapshot().notice, None);
}

#[test]
fn deleting_the_open_space_opens_the_own_vm_without_a_notice() {
    let mut board = on_cloud_with_two();
    assert!(board.space_deleted("s2").is_empty(), "not the open one");
    let mut board = on_cloud_with_two();
    board.open_space("s2").unwrap();
    assert_eq!(board.space_deleted("s2"), moved(None));
    let snap = board.snapshot();
    assert_eq!((snap.notice, snap.spaces.len(), snap.space.as_deref()), (None, 1, Some("p1")));
}

#[test]
fn a_socket_closed_by_the_persons_own_delete_is_no_news_to_them() {
    let mut board = on_cloud_with_two();
    board.open_space("s2").unwrap();
    board.relay(RelayEvent::Welcome);
    board.deleting(Some("s2"));
    board.relay(RelayEvent::Closed(Upstream::Refused("inactive".into())));
    assert_eq!((board.snapshot().space.as_deref(), board.snapshot().notice), (Some("p1"), None));
    assert!(board.space_deleted("s2").is_empty(), "already on the own VM");
}

#[test]
fn another_account_starts_with_no_spaces_and_the_own_vm_says_nothing_of_a_further_one() {
    let mut board = on_cloud_with_two();
    board.offered(Some(SpaceOffer { max_spaces: 3, profiles: Vec::new() }));
    board.open_space("s2").unwrap();
    board.vm_status(Some(VmStatus { state: "running".into(), signed_in: Some(true) }));
    assert_eq!(board.snapshot().vm, None, "the gateway's /v1/me is the own VM's");
    board.offered(None);
    assert!(board.snapshot().space_offer.is_some(), "an unanswered ask keeps what was known");
    board.credentials(Some(account("p2")), None);
    let snap = board.snapshot();
    assert_eq!((snap.spaces.len(), snap.space, snap.space_offer), (0, None, None));
}
