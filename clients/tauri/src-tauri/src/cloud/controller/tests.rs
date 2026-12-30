//! The controller end to end: a fake shell, a stand-in igni server
//! (`/v1/me/cloud`, the events-owner `PUT`) and a stand-in gateway that
//! speaks igni's side of `/v1/connect`. The switch is driven as the
//! Tauri commands drive it, and a window connects through the relay with
//! the URL the shell would load.

use std::sync::Mutex as StdMutex;

use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;

use super::*;
use crate::backend::BackendVersionInfo;
use crate::cloud::session::tests::credentials;
use crate::cloud::mode::GroupMode;
use crate::cloud::testing::FakeHttp;

const SECRET: &str = "SESSION-SECRET-XYZ";

#[derive(Default)]
struct FakeShell {
    snapshots: StdMutex<Vec<BackendSnapshot>>,
    pointed: StdMutex<Vec<(WindowTarget, String)>>,
    calls: StdMutex<Vec<String>>,
}

impl ShellPort for FakeShell {
    fn broadcast(&self, snapshot: &BackendSnapshot) {
        self.snapshots.lock().unwrap().push(snapshot.clone());
    }
    fn point_windows(&self, target: WindowTarget, cloud_url: &str) {
        self.pointed.lock().unwrap().push((target, cloud_url.to_string()));
    }
    fn spawn_full_backend(&self) -> Result<(), String> {
        self.calls.lock().unwrap().push("spawn_full".into());
        Ok(())
    }
    fn use_account_only_backend(&self) -> Result<(), String> {
        self.calls.lock().unwrap().push("account_only".into());
        Ok(())
    }
    fn label_menu(&self, side: Side) {
        self.calls.lock().unwrap().push(format!("label {side:?}"));
    }
    fn local_conn(&self) -> Option<BackendConn> {
        Some(BackendConn::new(1, None, BackendVersionInfo::discovered("1".into())))
    }
    fn focused(&self) -> bool {
        true
    }
    fn stop_page_origins(&self) {
        self.calls.lock().unwrap().push("stop_pages".into());
    }
    fn prefetch_decision_model(&self) {
        self.calls.lock().unwrap().push("prefetch".into());
    }
}

impl FakeShell {
    fn last(&self) -> BackendSnapshot {
        self.snapshots.lock().unwrap().last().cloned().expect("a broadcast")
    }

    fn prefetches(&self) -> usize {
        self.calls.lock().unwrap().iter().filter(|c| *c == "prefetch").count()
    }
}

/// A gateway that upgrades with `igni.v1` and says `welcome`.
async fn gateway() -> String {
    gateway_seeing(Arc::default()).await
}

/// [`gateway`], keeping each upgrade's `traceparent` in `seen`.
async fn gateway_seeing(seen: Arc<StdMutex<Vec<Option<String>>>>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let seen = Arc::clone(&seen);
            tokio::spawn(async move {
                let cb = |req: &Request, mut res: Response| -> Result<Response, ErrorResponse> {
                    let traceparent = req.headers().get("traceparent").and_then(|v| v.to_str().ok()).map(str::to_string);
                    seen.lock().unwrap().push(traceparent);
                    res.headers_mut().insert("sec-websocket-protocol", HeaderValue::from_static("igni.v1"));
                    Ok(res)
                };
                let Ok(mut ws) = tokio_tungstenite::accept_hdr_async(stream, cb).await else { return };
                let _ = ws.send(Message::text(r#"{"type":"welcome","client_id":"vm-1"}"#)).await;
                while let Some(Ok(_)) = ws.next().await {}
            });
        }
    });
    url
}

fn discovery_body(gateway: &str, mode: &str, owner: &str) -> String {
    format!(
        r#"{{"cloud":"available","reason":null,"gateway_url":"{gateway}","mode":"{mode}","events_owner":"{owner}","group":{{"id":"g","name":"Eng"}},"producer":"person:p1"}}"#
    )
}

struct World {
    controller: CloudController,
    shell: Arc<FakeShell>,
    server: FakeHttp,
    state_dir: PathBuf,
}

async fn world(name: &str, mode: GroupMode, remembered: Option<Side>) -> World {
    world_at(name, mode, remembered, gateway().await).await
}

async fn world_at(name: &str, mode: GroupMode, remembered: Option<Side>, gw: String) -> World {
    let server = FakeHttp::routes(vec![
        ("GET /v1/me/cloud ", 200, discovery_body(&gw, mode.as_str(), "local")),
        ("PUT /v1/me/cloud/events-owner ", 200, discovery_body(&gw, mode.as_str(), "cloud")),
    ]);
    let home = std::env::temp_dir().join(format!("igni-ctl-{}-{name}", std::process::id()));
    let state_dir = home.join("state");
    let _ = std::fs::remove_dir_all(&home);
    std::fs::create_dir_all(home.join(".igni")).unwrap();
    std::fs::write(home.join(".igni/credentials.json"), credentials("https://igni.example", "o1", "p1", SECRET)).unwrap();
    if let Some(side) = remembered {
        ChoiceStore::in_dir(&state_dir).set("https://igni.example|o1|p1", side, Some(gw.clone())).unwrap();
    }
    let settings = CloudSettings { api_url: Some(server.url()), pack_mode: mode, gateway_pin: None, pack_id: None };
    let shell = Arc::new(FakeShell::default());
    let controller = CloudController::new(home, state_dir.clone(), settings, shell.clone(), true);
    controller.start_with(CloudHttp::direct()).await.unwrap();
    World { controller, shell, server, state_dir }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(f).await.unwrap()
}

/// Connect the way a window does, with the URL the shell gave it.
async fn connect_window(url: &str) -> tokio_tungstenite::WebSocketStream<tokio::net::TcpStream> {
    let (query, fragment) = url.split_once('#').unwrap();
    let token = fragment.strip_prefix("igni_ws_token=").unwrap();
    let port: u16 = query.split("127.0.0.1%3A").nth(1).unwrap().split('&').next().unwrap().parse().unwrap();
    let mut request = format!("ws://127.0.0.1:{port}").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("sec-websocket-protocol", HeaderValue::from_str(&format!("igni.v1, igni-token.{token}")).unwrap());
    request.headers_mut().insert("origin", HeaderValue::from_static("tauri://localhost"));
    let stream = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    tokio_tungstenite::client_async(request, stream).await.unwrap().0
}

async fn until(what: &str, check: impl Fn() -> bool) {
    for _ in 0..200 {
        if check() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("never: {what}");
}

#[tokio::test(flavor = "multi_thread")]
async fn switching_to_the_cloud_and_back_through_the_relay() {
    let w = world("switch", GroupMode::LocalAndCloud, None).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    assert!(w.shell.last().switch_visible, "igni server said available");
    assert_eq!(w.shell.last().side, Side::Local);

    let c = w.controller.clone();
    blocking(move || c.switch(Side::Cloud)).await.unwrap();
    let requests = w.server.requests();
    let put = requests.iter().position(|r| r.starts_with("PUT /v1/me/cloud/events-owner")).expect("the owner was set");
    assert!(requests[put].ends_with(r#"{"owner":"cloud"}"#));
    until("the windows were pointed at the relay", || w.shell.pointed.lock().unwrap().iter().any(|(t, _)| *t == WindowTarget::Relay)).await;
    let url = w.controller.window_url(None).unwrap();
    assert!(url.contains("&side=cloud&backend=cloud-"), "{url}");
    assert_eq!(w.shell.last().state, "dialing");

    let mut window = connect_window(&url).await;
    let first = window.next().await.unwrap().unwrap();
    assert_eq!(first.into_text().unwrap().as_str(), r#"{"type":"welcome","client_id":"vm-1"}"#);
    until("cloud_ready", || w.controller.snapshot().state == "cloud_ready").await;
    assert!(w.shell.calls.lock().unwrap().iter().any(|c| c == "account_only"), "the cloud side runs nothing on this computer");
    assert_eq!(ChoiceStore::in_dir(&w.state_dir).get("https://igni.example|o1|p1").unwrap().side, Side::Cloud);

    let c = w.controller.clone();
    blocking(move || c.switch(Side::Local)).await.unwrap();
    until("the windows went back", || w.shell.pointed.lock().unwrap().last().map(|(t, _)| *t) == Some(WindowTarget::Local)).await;
    until("the owner went back", || w.server.requests().iter().any(|r| r.ends_with(r#"{"owner":"local"}"#))).await;
    assert!(w.shell.calls.lock().unwrap().contains(&"stop_pages".to_string()));
    assert!(w.shell.calls.lock().unwrap().contains(&"spawn_full".to_string()), "this computer's backend comes back");
    assert_eq!(ChoiceStore::in_dir(&w.state_dir).get("https://igni.example|o1|p1").unwrap().side, Side::Local);
    // The relay closed the cloud window for good.
    let closed = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            match window.next().await {
                Some(Ok(Message::Close(frame))) => return frame.map(|f| u16::from(f.code)),
                Some(Ok(_)) => continue,
                _ => return None,
            }
        }
    })
    .await
    .unwrap();
    assert_eq!(closed, Some(1001));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_traced_switch_carries_the_windows_trace_to_igni_server_and_the_gateway() {
    let parent = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
    let upgrades: Arc<StdMutex<Vec<Option<String>>>> = Arc::default();
    let w = world_at("traced", GroupMode::LocalAndCloud, None, gateway_seeing(Arc::clone(&upgrades)).await).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    let untraced = w.server.requests().len();

    w.controller.begin_connect(TraceContext::from_window(Some(parent), None));
    let c = w.controller.clone();
    blocking(move || c.switch(Side::Cloud)).await.unwrap();
    let requests = w.server.requests();
    assert!(requests[..untraced].iter().all(|r| !r.to_ascii_lowercase().contains("traceparent")), "the launch is no action");
    let switched = &requests[untraced..];
    assert!(switched.iter().any(|r| r.starts_with("GET /v1/me/cloud ")) && switched.iter().any(|r| r.starts_with("PUT ")));
    for request in switched {
        assert!(request.to_ascii_lowercase().contains(&format!("traceparent: {parent}\r\n")), "{request}");
    }

    until("the windows were pointed at the relay", || w.shell.pointed.lock().unwrap().iter().any(|(t, _)| *t == WindowTarget::Relay)).await;
    let mut window = connect_window(&w.controller.window_url(None).unwrap()).await;
    window.next().await.unwrap().unwrap();
    assert_eq!(upgrades.lock().unwrap().clone(), vec![Some(parent.to_string())]);

    // An action the window did not trace forgets the last one's trace.
    w.controller.begin_connect(None);
    let mut again = connect_window(&w.controller.window_url(None).unwrap()).await;
    again.next().await.unwrap().unwrap();
    assert_eq!(upgrades.lock().unwrap().last().cloned(), Some(None));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_remembered_cloud_opens_on_the_cloud() {
    let w = world("remembered", GroupMode::LocalAndCloud, Some(Side::Cloud)).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    assert_eq!(w.controller.target(), WindowTarget::Relay);
    assert!(w.controller.runs_account_only_backend(), "a launch on the cloud starts no full backend here");
    assert!(w.controller.window_url(Some("/ignored")).unwrap().contains("side=cloud"));
}

#[tokio::test(flavor = "multi_thread")]
async fn cloud_mode_starts_without_a_full_backend_and_offers_no_switch() {
    let w = world("cloudmode", GroupMode::Cloud, None).await;
    assert!(w.controller.runs_account_only_backend());
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    let snap = w.shell.last();
    assert_eq!((snap.side, snap.mode), (Side::Cloud, GroupMode::Cloud));
    assert!(snap.chip_visible && !snap.switch_visible);
    let c = w.controller.clone();
    let refused = blocking(move || c.switch(Side::Local)).await;
    assert_eq!(refused, Err("Your organisation runs igni for you in the cloud.".to_string()));
}

#[tokio::test(flavor = "multi_thread")]
async fn local_mode_never_dials() {
    let w = world("localmode", GroupMode::Local, None).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    let snap = w.shell.last();
    assert!(!snap.switch_visible && !snap.chip_visible);
    let c = w.controller.clone();
    assert!(blocking(move || c.switch(Side::Cloud)).await.is_err());
    assert!(!w.server.requests().iter().any(|r| r.starts_with("PUT")), "no owner change");
    assert!(w.shell.pointed.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_decision_model_is_fetched_on_the_first_local_run() {
    let w = world("prefetch-local", GroupMode::LocalAndCloud, None).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    assert_eq!(w.shell.prefetches(), 1, "the launch opened on this computer");
}

#[tokio::test(flavor = "multi_thread")]
async fn the_decision_model_is_never_fetched_in_cloud_mode() {
    let w = world("prefetch-cloudmode", GroupMode::Cloud, None).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    assert_eq!(w.controller.target(), WindowTarget::Relay);
    assert_eq!(w.shell.prefetches(), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_launch_on_the_cloud_fetches_it_only_once_the_person_switches_to_this_computer() {
    let w = world("prefetch-switch", GroupMode::LocalAndCloud, Some(Side::Cloud)).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    assert_eq!(w.controller.target(), WindowTarget::Relay);
    assert_eq!(w.shell.prefetches(), 0, "the full backend may run, but the person is on the cloud");

    let c = w.controller.clone();
    blocking(move || c.switch(Side::Local)).await.unwrap();
    until("the switch to this computer fetched it", || w.shell.prefetches() == 1).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_live_mode_change_from_the_pack_moves_the_app() {
    let w = world("livemode", GroupMode::LocalAndCloud, None).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    let settings = CloudSettings { api_url: Some(w.server.url()), pack_mode: GroupMode::Cloud, gateway_pin: None, pack_id: None };
    w.controller.recheck_pack(settings.clone());
    until("the move to the cloud", || w.shell.calls.lock().unwrap().contains(&"account_only".to_string())).await;
    assert_eq!(w.controller.target(), WindowTarget::Relay);
    // Re-reading the same mode changes nothing.
    let before = w.shell.calls.lock().unwrap().len();
    w.controller.recheck_pack(settings);
    assert_eq!(w.shell.calls.lock().unwrap().len(), before);
}

#[tokio::test(flavor = "multi_thread")]
async fn no_command_result_snapshot_or_window_url_carries_the_token() {
    let w = world("secret", GroupMode::LocalAndCloud, Some(Side::Cloud)).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    let url = w.controller.window_url(None).unwrap();
    assert!(!url.contains(SECRET), "{url}");
    for snapshot in w.shell.snapshots.lock().unwrap().iter() {
        assert!(!serde_json::to_string(snapshot).unwrap().contains(SECRET));
    }
    let mut window = connect_window(&url).await;
    let _ = window.next().await;
    for (_, pointed) in w.shell.pointed.lock().unwrap().iter() {
        assert!(!pointed.contains(SECRET));
    }
    for line in crate::cloud::log::captured() {
        assert!(!line.contains(SECRET), "{line}");
    }
    // The token did go to igni server, as a header and nowhere else.
    assert!(w.server.requests().iter().all(|r| !r.contains(SECRET) || r.to_ascii_lowercase().contains("authorization: bearer")));
}

#[tokio::test(flavor = "multi_thread")]
async fn signing_out_sends_the_cloud_windows_to_the_sign_in_wall() {
    let w = world("signout", GroupMode::LocalAndCloud, Some(Side::Cloud)).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    std::fs::remove_file(w.controller.inner.home.join(".igni/credentials.json")).unwrap();
    w.controller.credentials_changed();
    until("the sign-in wall", || w.shell.pointed.lock().unwrap().iter().any(|(t, _)| *t == WindowTarget::SignIn)).await;
    assert_eq!(w.controller.snapshot().state, "needs_desktop_sign_in");
}

#[tokio::test(flavor = "multi_thread")]
async fn account_rpc_forwards_only_account_calls() {
    let w = world("account", GroupMode::LocalAndCloud, None).await;
    let refused = w.controller.account_rpc("user_message", Value::Null).await.unwrap_err();
    assert_eq!(refused, "user_message is not an account call");
    // The fake local backend on port 1 is not there: the call is tried.
    assert!(w.controller.account_rpc("get_cloud_plan", Value::Null).await.unwrap_err().contains("not reachable"));
}

#[tokio::test(flavor = "multi_thread")]
async fn cloud_page_origin_answers_only_on_the_cloud_and_keeps_its_port() {
    let w = world("pageorigin", GroupMode::LocalAndCloud, None).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    assert_eq!(w.controller.page_origin("acme.reviewer").await.unwrap_err(), "not in cloud mode");
    assert!(w.controller.page_origin("../etc").await.unwrap_err().contains("is not an extension id"));

    let c = w.controller.clone();
    blocking(move || c.switch(Side::Cloud)).await.unwrap();
    let origin = w.controller.page_origin("acme.reviewer").await.unwrap();
    assert!(origin.starts_with("http://127.0.0.1:"), "{origin}");
    assert!(!origin.contains(SECRET));
    assert_eq!(w.controller.page_origin("acme.reviewer").await.unwrap(), origin, "the same port twice");
    let port: u16 = origin.rsplit(':').next().unwrap().parse().unwrap();
    assert!(tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_ok());

    // A node move (a second welcome) keeps it.
    w.controller.apply(|board| board.relay(RelayEvent::Welcome));
    assert_eq!(w.controller.page_origin("acme.reviewer").await.unwrap(), origin);

    // Back to this computer: every page port closes.
    let c = w.controller.clone();
    blocking(move || c.switch(Side::Local)).await.unwrap();
    until("the page port closed", || std::net::TcpStream::connect(("127.0.0.1", port)).is_err()).await;
    assert_eq!(w.controller.page_origin("acme.reviewer").await.unwrap_err(), "not in cloud mode");
}

/// A controller signed in or not, whose settings source the test
/// rewrites the way `set_server` rewrites the config file.
async fn settable(name: &str, api_url: Option<String>, signed_in: bool) -> (CloudController, Arc<FakeShell>, Arc<StdMutex<CloudSettings>>, PathBuf) {
    let home = std::env::temp_dir().join(format!("igni-ctl-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    std::fs::create_dir_all(home.join(".igni")).unwrap();
    if signed_in {
        std::fs::write(home.join(".igni/credentials.json"), credentials("https://igni.example", "o1", "p1", SECRET)).unwrap();
    }
    let settings = CloudSettings { api_url, pack_mode: GroupMode::LocalAndCloud, gateway_pin: None, pack_id: None };
    let source = Arc::new(StdMutex::new(settings.clone()));
    let read = source.clone();
    let shell = Arc::new(FakeShell::default());
    let controller = CloudController::with_settings_source(
        home.clone(),
        home.join("state"),
        settings,
        shell.clone(),
        true,
        Box::new(move || read.lock().unwrap().clone()),
    );
    controller.start_with(CloudHttp::direct()).await.unwrap();
    (controller, shell, source, home)
}

fn settings_for(url: &str) -> CloudSettings {
    CloudSettings { api_url: Some(url.to_string()), pack_mode: GroupMode::LocalAndCloud, gateway_pin: None, pack_id: None }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sign_in_right_after_set_server_asks_the_new_server() {
    let gw = gateway().await;
    let server = FakeHttp::routes(vec![("GET /v1/me/cloud ", 200, discovery_body(&gw, "local_and_cloud", "local"))]);
    let (c, shell, source, home) = settable("signin-new-server", None, false).await;
    let launcher = c.clone();
    blocking(move || launcher.launch()).await;
    assert_eq!(shell.last().cloud_reason.as_deref(), Some("no_session"));

    // `set_server` wrote the address, then the sign-in wrote the
    // credentials, both before the 5 s settings poll came round.
    *source.lock().unwrap() = settings_for(&server.url());
    std::fs::write(home.join(".igni/credentials.json"), credentials("https://igni.example", "o1", "p1", SECRET)).unwrap();
    let changed = c.clone();
    blocking(move || changed.credentials_changed()).await;
    until("the new server was asked and said available", || c.snapshot().switch_visible).await;
    assert!(server.requests().iter().any(|r| r.starts_with("GET /v1/me/cloud ")));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_server_address_resets_the_cloud_and_asks_the_new_server() {
    let w = world("new-server", GroupMode::LocalAndCloud, None).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    assert!(w.shell.last().switch_visible);

    let other = FakeHttp::routes(vec![(
        "GET /v1/me/cloud ",
        200,
        r#"{"cloud":"unavailable","reason":"fleet_not_configured","mode":"local_and_cloud"}"#.to_string(),
    )]);
    let before = w.shell.snapshots.lock().unwrap().len();
    w.controller.recheck_pack(settings_for(&other.url()));
    let first = w.shell.snapshots.lock().unwrap()[before].clone();
    assert_eq!((first.cloud, first.switch_visible), ("unknown", false), "what the old server said is dropped at once");
    until("the new server's answer", || w.controller.snapshot().cloud_reason.as_deref() == Some("fleet_not_configured")).await;
    assert!(other.requests().iter().any(|r| r.starts_with("GET /v1/me/cloud ")));

    // The same address again asks nobody.
    let asked = other.requests().len();
    w.controller.recheck_pack(settings_for(&other.url()));
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(other.requests().len(), asked);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_server_that_did_not_answer_is_asked_again_sooner() {
    let dead = format!("http://127.0.0.1:{}", FakeHttp::dead_port());
    let (c, _shell, _source, _home) = settable("retry-sooner", Some(dead), true).await;
    let asker = c.clone();
    blocking(move || asker.recheck_discovery()).await;
    assert!(c.discovery_failed(), "offline is worth a retry");
    assert_eq!(c.snapshot().cloud_reason.as_deref(), Some("unreachable"));
    assert!(discovery_due(DISCOVERY_RETRY, true) && !discovery_due(DISCOVERY_RETRY, false));

    let gw = gateway().await;
    let server = FakeHttp::routes(vec![("GET /v1/me/cloud ", 200, discovery_body(&gw, "local_and_cloud", "local"))]);
    c.recheck_pack(settings_for(&server.url()));
    until("the answer came", || c.snapshot().switch_visible).await;
    assert!(!c.discovery_failed(), "an answer goes back to every five minutes");

    // No address at all is not worth a retry: only a new address helps.
    let (bare, _shell, _source, _home) = settable("retry-no-server", None, true).await;
    let asker = bare.clone();
    blocking(move || asker.recheck_discovery()).await;
    assert!(!bare.discovery_failed());
    assert_eq!(bare.snapshot().cloud_reason.as_deref(), Some("no_server"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_new_pack_asks_igni_server_again() {
    let w = world("pack-landed", GroupMode::LocalAndCloud, None).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    let asked = || w.server.requests().iter().filter(|r| r.starts_with("GET /v1/me/cloud ")).count();
    let before = asked();

    let pack = |id: &str| CloudSettings { pack_id: Some(id.into()), ..settings_for(&w.server.url()) };
    w.controller.recheck_pack(pack("sig-2"));
    until("the new pack asked igni server again", || asked() == before + 1).await;

    // The same pack read again asks nobody.
    w.controller.recheck_pack(pack("sig-2"));
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(asked(), before + 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn discovery_sends_the_tag_it_holds_and_keeps_the_answer_on_a_304() {
    let gw = gateway().await;
    let server = FakeHttp::revalidating("\"t1\"", &discovery_body(&gw, "local_and_cloud", "local"));
    let (c, _shell, _source, _home) = settable("etag", Some(server.url()), true).await;
    let asker = c.clone();
    blocking(move || asker.recheck_discovery()).await;
    assert!(c.snapshot().switch_visible);
    let asker = c.clone();
    blocking(move || asker.recheck_discovery()).await;

    let requests = server.requests();
    assert_eq!(requests.len(), 2);
    assert!(!requests[0].to_ascii_lowercase().contains("if-none-match"));
    assert!(requests[1].to_ascii_lowercase().contains("if-none-match: \"t1\""), "{}", requests[1]);
    assert!(c.snapshot().switch_visible, "a 304 keeps what the server said");
    assert!(!c.discovery_failed());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_tag_from_another_server_is_not_sent() {
    let gw = gateway().await;
    let first = FakeHttp::revalidating("\"t1\"", &discovery_body(&gw, "local_and_cloud", "local"));
    let second = FakeHttp::revalidating("\"t2\"", &discovery_body(&gw, "local_and_cloud", "local"));
    let (c, _shell, source, _home) = settable("etag-scope", Some(first.url()), true).await;
    let asker = c.clone();
    blocking(move || asker.recheck_discovery()).await;
    *source.lock().unwrap() = settings_for(&second.url());
    c.recheck_pack(settings_for(&second.url()));
    until("the new server was asked", || !second.requests().is_empty()).await;
    assert!(!second.requests()[0].to_ascii_lowercase().contains("if-none-match"));
}

#[test]
fn a_regained_focus_asks_again_unless_it_just_did() {
    assert!(focus_regained(false, true, FOCUS_DEBOUNCE));
    assert!(!focus_regained(false, true, FOCUS_DEBOUNCE - Duration::from_millis(1)), "debounced");
    assert!(!focus_regained(true, true, DISCOVERY_EVERY), "still focused is not regained");
    assert!(!focus_regained(true, false, DISCOVERY_EVERY));
    assert!(!focus_regained(false, false, DISCOVERY_EVERY));
}

#[test]
fn discovery_is_due_every_five_minutes_or_30_s_after_a_failure() {
    assert!(!discovery_due(Duration::from_secs(29), true));
    assert!(discovery_due(Duration::from_secs(30), true));
    assert!(!discovery_due(Duration::from_secs(30), false));
    assert!(!discovery_due(Duration::from_secs(299), false));
    assert!(discovery_due(Duration::from_secs(300), false));
}

mod live;

/// A controller on the cloud whose gateway's `POST /v1/sign-in` answers `script`.
async fn signing_in(name: &str, script: Vec<(u16, String)>) -> (World, FakeHttp) {
    let w = world(name, GroupMode::LocalAndCloud, Some(Side::Cloud)).await;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    let gateway = FakeHttp::start(script);
    lock(&w.controller.inner.board).gateway = Some(GatewayUrl::parse(&gateway.url(), true).unwrap());
    (w, gateway)
}

const TAKEN: &str = r#"{"producer":"person:p1","node":"n1","how":"warm","credential":{"state":"ready","message":""}}"#;

#[tokio::test(flavor = "multi_thread")]
async fn a_sign_in_the_gateway_did_not_get_through_is_tried_again_and_every_window_is_told() {
    let (w, gateway) = signing_in(
        "signin-retry",
        vec![
            (502, r#"{"error":"sign_in_failed"}"#.into()),
            (503, r#"{"error":"busy"}"#.into()),
            (200, TAKEN.into()),
        ],
    )
    .await;
    let before = w.shell.snapshots.lock().unwrap().len();
    let c = w.controller.clone();
    let slept = Arc::new(StdMutex::new(Vec::new()));
    let s = Arc::clone(&slept);
    blocking(move || c.cloud_sign_in_with(move |d| s.lock().unwrap().push(d))).await.unwrap();
    assert_eq!(gateway.requests().iter().filter(|r| r.starts_with("POST /v1/sign-in ")).count(), 3);
    assert_eq!(*slept.lock().unwrap(), vec![Duration::from_secs(1), Duration::from_secs(3)]);
    let told: Vec<_> = w.shell.snapshots.lock().unwrap()[before..].iter().map(|s| s.sign_in_retry.map(|r| r.attempt)).collect();
    assert_eq!(told, vec![Some(2), Some(3), None], "each wait, then that it is over");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sign_in_that_never_gets_through_leaves_the_cloud_needing_one_with_a_reason() {
    let (w, gateway) = signing_in("signin-gaveup", vec![(504, String::new()); 4]).await;
    lock(&w.controller.inner.board).state = BackendState::CloudReady { credential_unreachable: true };
    let c = w.controller.clone();
    let err = blocking(move || c.cloud_sign_in_with(|_| {})).await.unwrap_err();
    assert_eq!(err, "Couldn't sign your cloud igni in after 4 tries. igni server answered 504. Press Sign in to try again.");
    assert_eq!(gateway.requests().len(), 4);
    let last = w.shell.last();
    assert_eq!((last.state, last.sign_in_retry), ("cloud_needs_sign_in", None), "the banner's Sign in is back");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_vm_retrying_the_session_itself_keeps_the_banner_until_its_credential_says_otherwise() {
    const RETRYING: &str = r#"{"producer":"person:p1","node":"n1","how":"warm","credential":{"state":"unreachable","message":"igni server answered 503; trying again in 5 s"}}"#;
    let (w, gateway) = signing_in("signin-vm-retrying", vec![(200, RETRYING.into()), (200, TAKEN.into())]).await;
    lock(&w.controller.inner.board).state = BackendState::CloudNeedsSignIn;
    let c = w.controller.clone();
    blocking(move || c.cloud_sign_in_with(|_| panic!("the VM's own clock runs the retries"))).await.unwrap();
    assert_eq!(gateway.requests().iter().filter(|r| r.starts_with("POST /v1/sign-in ")).count(), 1);
    let last = w.shell.last();
    assert_eq!((last.state, last.sign_in_waiting), ("cloud_needs_sign_in", true));
    w.controller.apply(|board| board.relay(RelayEvent::Credential(CredentialPush::Unreachable)));
    let last = w.shell.last();
    assert_eq!((last.state, last.sign_in_waiting), ("cloud_needs_sign_in", true), "the VM still has no credential");
    w.controller.apply(|board| board.relay(RelayEvent::Credential(CredentialPush::Ready)));
    let last = w.shell.last();
    assert_eq!((last.state, last.sign_in_waiting), ("cloud_ready", false));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_vm_that_gave_up_its_own_retries_asks_for_the_sign_in_again() {
    const RETRYING: &str = r#"{"producer":"person:p1","node":"n1","how":"warm","credential":{"state":"unreachable","message":"x"}}"#;
    let (w, _gateway) = signing_in("signin-vm-gaveup", vec![(200, RETRYING.into())]).await;
    lock(&w.controller.inner.board).state = BackendState::CloudNeedsSignIn;
    let c = w.controller.clone();
    blocking(move || c.cloud_sign_in_with(|_| {})).await.unwrap();
    w.controller.apply(|board| board.relay(RelayEvent::Credential(CredentialPush::NeedsSignIn)));
    let last = w.shell.last();
    assert_eq!((last.state, last.sign_in_waiting), ("cloud_needs_sign_in", false), "the banner's Sign in is back");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_refused_sign_in_is_not_tried_again() {
    let (w, gateway) = signing_in("signin-refused", vec![(403, r#"{"reason":"group_local_only"}"#.into()), (200, TAKEN.into())]).await;
    let c = w.controller.clone();
    let err = blocking(move || c.cloud_sign_in_with(|_| panic!("a refusal waits for nothing"))).await.unwrap_err();
    assert_eq!(err, "igni server refused the cloud: group_local_only.");
    assert_eq!(gateway.requests().len(), 1);
    assert_eq!(w.shell.last().sign_in_retry, None);
}

// ── The person's spaces ───────────────────────────────────────────

/// A discovery answer listing the person's own VM and `further`.
fn body_with_spaces(gateway: &str, further: &str) -> String {
    let own = r#"{"id":"p1","name":"My space","is_default":true,"profile":{"id":"v1","name":"Standard"}}"#;
    let body = discovery_body(gateway, "local_and_cloud", "cloud");
    let head = body.strip_suffix('}').expect("an object");
    format!(r#"{head},"spaces":[{own}{further}]}}"#)
}

const RELEASE_WORK: &str = r#",{"id":"s2","name":"Release work","is_default":false,"profile":{"id":"v2","name":"Build box"}}"#;
const OFFER: &str = r#"{"max_spaces":3,"spaces":2,"profiles":[{"id":"v2","name":"Build box","memory_mib":8192,"vcpus":4,"docker":true}]}"#;

/// A gateway keeping each upgrade's request target.
async fn gateway_seeing_targets(seen: Arc<StdMutex<Vec<String>>>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let seen = Arc::clone(&seen);
            tokio::spawn(async move {
                let cb = |req: &Request, mut res: Response| -> Result<Response, ErrorResponse> {
                    seen.lock().unwrap().push(req.uri().to_string());
                    res.headers_mut().insert("sec-websocket-protocol", HeaderValue::from_static("igni.v1"));
                    Ok(res)
                };
                let Ok(mut ws) = tokio_tungstenite::accept_hdr_async(stream, cb).await else { return };
                let _ = ws.send(Message::text(r#"{"type":"welcome","client_id":"vm-1"}"#)).await;
                while let Some(Ok(_)) = ws.next().await {}
            });
        }
    });
    url
}

/// A controller launched on the cloud, whose igni server answers `routes`
/// after the discovery ones.
async fn space_world(name: &str, gw: &str, routes: Vec<(&'static str, u16, String)>) -> World {
    let mut all = routes;
    all.extend([
        ("GET /v1/me/cloud ", 200, body_with_spaces(gw, RELEASE_WORK)),
        ("PUT /v1/me/cloud/events-owner ", 200, body_with_spaces(gw, RELEASE_WORK)),
        ("GET /v1/me/vm-profiles ", 200, OFFER.to_string()),
    ]);
    let server = FakeHttp::routes(all);
    let mut w = world_at(name, GroupMode::LocalAndCloud, Some(Side::Cloud), gw.to_string()).await;
    let settings = CloudSettings { api_url: Some(server.url()), pack_mode: GroupMode::LocalAndCloud, gateway_pin: None, pack_id: None };
    w.shell = Arc::new(FakeShell::default());
    w.controller = CloudController::new(w.state_dir.parent().unwrap().to_path_buf(), w.state_dir.clone(), settings, w.shell.clone(), true);
    w.controller.start_with(CloudHttp::direct()).await.unwrap();
    w.server = server;
    let c = w.controller.clone();
    blocking(move || c.launch()).await;
    w
}

#[tokio::test(flavor = "multi_thread")]
async fn a_window_goes_to_the_space_picked_and_back_with_its_own_key() {
    let targets: Arc<StdMutex<Vec<String>>> = Arc::default();
    let gw = gateway_seeing_targets(Arc::clone(&targets)).await;
    let w = space_world("spaces", &gw, vec![]).await;
    until("the offer came", || w.shell.last().space_offer.is_some()).await;
    assert_eq!(w.shell.last().space_offer.unwrap().max_spaces, 3);
    let own_url = w.controller.window_url(None).unwrap();
    let mut window = connect_window(&own_url).await;
    window.next().await.unwrap().unwrap();

    let c = w.controller.clone();
    blocking(move || c.open_space("s2")).await.unwrap();
    until("the windows were pointed", || w.shell.pointed.lock().unwrap().len() == 1).await;
    let space_url = w.shell.pointed.lock().unwrap()[0].1.clone();
    assert_ne!(space_url, own_url, "another key, so the window loads again on its own chats");
    until("it is remembered", || ChoiceStore::in_dir(&w.state_dir).get("https://igni.example|o1|p1").unwrap().space.as_deref() == Some("s2")).await;
    let mut window = connect_window(&space_url).await;
    window.next().await.unwrap().unwrap();

    let c = w.controller.clone();
    blocking(move || c.open_space("p1")).await.unwrap();
    until("the windows went back", || w.shell.pointed.lock().unwrap().len() == 2).await;
    assert_eq!(w.shell.pointed.lock().unwrap()[1].1, own_url);
    let mut window = connect_window(&own_url).await;
    window.next().await.unwrap().unwrap();
    assert_eq!(targets.lock().unwrap().clone(), vec!["/v1/connect?pages=1", "/v1/connect?pages=1&space=s2", "/v1/connect?pages=1"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_remembered_space_opens_at_launch() {
    let w = world("space-kept", GroupMode::LocalAndCloud, Some(Side::Cloud)).await;
    ChoiceStore::in_dir(&w.state_dir).set_space("https://igni.example|o1|p1", Some("s2".into())).unwrap();
    let settings = CloudSettings { api_url: None, pack_mode: GroupMode::LocalAndCloud, gateway_pin: None, pack_id: None };
    let again = CloudController::new(w.state_dir.parent().unwrap().to_path_buf(), w.state_dir.clone(), settings, w.shell.clone(), true);
    assert_eq!(lock(&again.inner.board).space.as_deref(), Some("s2"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_remembered_space_that_is_gone_is_forgotten_at_launch() {
    let gw = gateway().await;
    let server = FakeHttp::routes(vec![("GET /v1/me/cloud ", 200, body_with_spaces(&gw, ""))]);
    let w = world_at("space-gone", GroupMode::LocalAndCloud, Some(Side::Cloud), gw).await;
    let choices = ChoiceStore::in_dir(&w.state_dir);
    choices.set_space("https://igni.example|o1|p1", Some("s2".into())).unwrap();
    let settings = CloudSettings { api_url: Some(server.url()), pack_mode: GroupMode::LocalAndCloud, gateway_pin: None, pack_id: None };
    let c = CloudController::new(w.state_dir.parent().unwrap().to_path_buf(), w.state_dir.clone(), settings, w.shell.clone(), true);
    let launching = c.clone();
    blocking(move || launching.launch()).await;
    assert_eq!(c.snapshot().space.as_deref(), Some("p1"));
    assert_eq!(c.target(), WindowTarget::Relay);
    let kept = choices.get("https://igni.example|o1|p1").unwrap();
    assert_eq!((kept.side, kept.space), (Side::Cloud, None));
}

#[tokio::test(flavor = "multi_thread")]
async fn changes_go_to_igni_server_and_a_refusal_comes_back_in_its_words() {
    let gw = gateway().await;
    let limit = "Your group lets each person keep 2 spaces, your default one included, and you have that many. Delete one to make another.";
    let w = space_world(
        "space-changes",
        &gw,
        vec![
            ("POST /v1/me/spaces ", 409, serde_json::json!({"error": "space_limit", "detail": limit}).to_string()),
            ("PATCH /v1/me/spaces/s2 ", 200, r#"{"id":"s2","name":"Ship it"}"#.into()),
            ("DELETE /v1/me/spaces/s2 ", 204, String::new()),
        ],
    )
    .await;
    let c = w.controller.clone();
    assert_eq!(blocking(move || c.make_space("Third", "v2")).await, Err(limit.to_string()));
    let asked = |w: &World| w.server.requests().iter().filter(|r| r.starts_with("GET /v1/me/cloud ")).count();
    assert_eq!(asked(&w), 2, "the list is read again after a refusal too");
    let c = w.controller.clone();
    blocking(move || c.rename_space("s2", "Ship it")).await.unwrap();
    assert_eq!(asked(&w), 3);

    let c = w.controller.clone();
    blocking(move || c.open_space("s2")).await.unwrap();
    let c = w.controller.clone();
    blocking(move || c.delete_space("s2")).await.unwrap();
    until("the windows went to the own VM", || w.shell.pointed.lock().unwrap().len() == 2).await;
    let last = w.shell.last();
    assert_eq!((last.space.as_deref(), last.notice), (Some("p1"), None));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sign_in_from_the_banner_is_the_open_spaces() {
    let gateway = FakeHttp::routes(vec![("POST /v1/sign-in", 200, r#"{"credential":{"state":"ready"}}"#.into())]);
    let w = space_world("space-sign-in", &gateway.url(), vec![]).await;
    let c = w.controller.clone();
    blocking(move || {
        c.open_space("s2").unwrap();
        c.cloud_sign_in_with(|_| {})
    })
    .await
    .unwrap();
    assert!(gateway.requests().iter().any(|r| r.starts_with("POST /v1/sign-in?space=s2 ")));
}
