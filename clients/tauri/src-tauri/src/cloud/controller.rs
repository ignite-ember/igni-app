//! The shell's owner of the cloud side: it holds the switchboard, starts
//! the relay, runs the effects the switchboard asks for, watches
//! `credentials.json`, the pack and igni server, and tells every window
//! (§4.2: "the shell is the single source of truth for which side is
//! active").
//!
//! Everything that touches Tauri goes through [`ShellPort`], so the
//! controller runs under test with a fake shell, a stand-in igni server
//! and a stand-in gateway.

use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use serde_json::Value;

use super::account;
use super::choice::ChoiceStore;
use super::discovery::{DiscoveryClient, DiscoveryError, EventsOwner, TaggedDiscovery};
use super::gateway::GatewayUrl;
use super::log;
use super::net::CloudHttp;
use super::pages::PageOrigins;
use super::relay::dial::DialError;
use super::relay::{Relay, RelayEvent, RelayHooks};
use super::session::{credentials_fingerprint, Session};
use super::sign_in::{sign_in_with_retry, SignInFailure, SignedIn};
use super::state::{BackendState, CredentialPush, Side, Unreachable};
use super::switchboard::{Account, BackendSnapshot, Effect, Switchboard, WindowActivity, WindowTarget};
use super::trace::{ConnectTrace, TraceContext};
use crate::backend::{cloud_app_url, BackendConn};
use crate::desktop_settings::CloudSettings;

/// How often igni server is asked again while the app is focused.
const DISCOVERY_EVERY: Duration = Duration::from_secs(5 * 60);
/// How soon igni server is asked again after it did not answer.
const DISCOVERY_RETRY: Duration = Duration::from_secs(30);
/// How often the watcher looks at `credentials.json` and the pack.
#[cfg_attr(test, allow(dead_code))]
const WATCH_EVERY: Duration = Duration::from_secs(1);
/// How often the pack is re-verified for a mode change.
#[cfg_attr(test, allow(dead_code))]
const PACK_EVERY: Duration = Duration::from_secs(5);
/// How often the local runs the badge counts are asked after.
#[cfg_attr(test, allow(dead_code))]
const ACTIVITY_EVERY: Duration = Duration::from_secs(10);
/// How long a launch waits for igni server before deciding the side.
const LAUNCH_DISCOVERY_WAIT: Duration = Duration::from_secs(5);
/// The least time between two discoveries a regained focus asks for.
const FOCUS_DEBOUNCE: Duration = Duration::from_secs(10);

/// What the controller needs of the app around it.
pub(crate) trait ShellPort: Send + Sync + 'static {
    fn broadcast(&self, snapshot: &BackendSnapshot);
    /// Point every app window at `target`. `cloud_url` is the relay's
    /// window URL, for [`WindowTarget::Relay`].
    fn point_windows(&self, target: WindowTarget, cloud_url: &str);
    fn spawn_full_backend(&self) -> Result<(), String>;
    fn use_account_only_backend(&self) -> Result<(), String>;
    fn label_menu(&self, side: Side);
    /// This computer's backend, full or account-only.
    fn local_conn(&self) -> Option<BackendConn>;
    #[cfg_attr(test, allow(dead_code))]
    fn focused(&self) -> bool;
    /// Stop every extension page origin (§15.4).
    fn stop_page_origins(&self) {}
    /// igni now runs on this computer: fetch its decision model in the
    /// background if it is not here yet. Never called on the cloud.
    fn prefetch_decision_model(&self);
}

struct Inner {
    home: PathBuf,
    /// A debug build's `IGNI_DEV_GATEWAY_INSECURE=1`.
    allow_insecure: bool,
    choices: ChoiceStore,
    settings: Mutex<CloudSettings>,
    board: Mutex<Switchboard>,
    relay: OnceLock<Relay>,
    /// The extension page origins of the cloud side (§15.4), beside the
    /// relay and stopped with it.
    pages: OnceLock<PageOrigins>,
    shell: Arc<dyn ShellPort>,
    effects: Mutex<Option<mpsc::Sender<Vec<Effect>>>>,
    launched: std::sync::atomic::AtomicBool,
    /// Where the settings are read again from (`CloudSettings::load`).
    load_settings: Box<dyn Fn() -> CloudSettings + Send + Sync>,
    /// The last discovery failed in a way a retry may fix (offline, a
    /// server error).
    discovery_failed: std::sync::atomic::AtomicBool,
    /// The last `/v1/me/cloud` answer, for the server and account it came
    /// from, so the next ask is a 304 when nothing changed.
    held: Mutex<Option<(String, TaggedDiscovery)>>,
    /// The trace of the person's last connect action, from the window.
    connect_trace: Mutex<ConnectTrace>,
}

/// Managed in `setup`; cheap to clone.
#[derive(Clone)]
pub(crate) struct CloudController {
    inner: Arc<Inner>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Whether igni server is due to be asked again: every five minutes, or
/// after 30 s when the last answer did not come.
#[cfg_attr(test, allow(dead_code))]
fn discovery_due(since_last: Duration, last_failed: bool) -> bool {
    since_last >= if last_failed { DISCOVERY_RETRY } else { DISCOVERY_EVERY }
}

/// Whether the window just came to the front long enough after the last
/// discovery to ask igni server again.
#[cfg_attr(test, allow(dead_code))]
fn focus_regained(was_focused: bool, focused: bool, since_last: Duration) -> bool {
    !was_focused && focused && since_last >= FOCUS_DEBOUNCE
}

/// Whether a discovery error is one a later retry may clear.
fn transient(error: &DiscoveryError) -> bool {
    matches!(error, DiscoveryError::Network(_) | DiscoveryError::Status(_) | DiscoveryError::BadAnswer | DiscoveryError::Busy { .. })
}

fn account_of(session: &Session) -> Account {
    Account { key: session.account_key(), org: session.org.clone(), sub: session.sub.clone() }
}

/// The relay's view of the controller: the target is read on every dial.
struct Hooks(std::sync::Weak<Inner>);

impl RelayHooks for Hooks {
    fn target(&self) -> Result<(GatewayUrl, Session), DialError> {
        let inner = self.0.upgrade().ok_or_else(|| DialError::Unreachable(Unreachable::Gateway("shutting down".into())))?;
        let session = Session::read(&inner.home).ok_or(DialError::Unauthorized)?;
        let gateway = lock(&inner.board).dial_gateway().map_err(DialError::Unreachable)?;
        Ok((gateway, session))
    }

    fn event(&self, event: RelayEvent) {
        if let Some(inner) = self.0.upgrade() {
            CloudController { inner }.apply(|board| board.relay(event));
        }
    }

    fn trace(&self) -> Option<TraceContext> {
        self.0.upgrade().and_then(|inner| CloudController { inner }.connect_trace())
    }
}

impl CloudController {
    /// A controller for `home`, keeping its choices in `state_dir`.
    pub fn new(home: PathBuf, state_dir: PathBuf, settings: CloudSettings, shell: Arc<dyn ShellPort>, allow_insecure: bool) -> Self {
        // Under test the settings never come from this computer's files.
        #[cfg(not(test))]
        let load: Box<dyn Fn() -> CloudSettings + Send + Sync> = Box::new(CloudSettings::load);
        #[cfg(test)]
        let load: Box<dyn Fn() -> CloudSettings + Send + Sync> = {
            let fixed = settings.clone();
            Box::new(move || fixed.clone())
        };
        Self::with_settings_source(home, state_dir, settings, shell, allow_insecure, load)
    }

    /// [`CloudController::new`], reading the settings again from `load`.
    pub(crate) fn with_settings_source(
        home: PathBuf,
        state_dir: PathBuf,
        settings: CloudSettings,
        shell: Arc<dyn ShellPort>,
        allow_insecure: bool,
        load_settings: Box<dyn Fn() -> CloudSettings + Send + Sync>,
    ) -> Self {
        let session = Session::read(&home);
        let account = session.as_ref().map(account_of);
        let choices = ChoiceStore::in_dir(&state_dir);
        let kept = account.as_ref().and_then(|a| choices.get(&a.key));
        let kept_space = kept.as_ref().and_then(|r| r.space.clone());
        let remembered = kept.map(|r| (r.side, r.gateway_url));
        let mut board = Switchboard::launch(
            settings.pack_mode,
            account,
            remembered,
            allow_insecure,
            settings.gateway_pin.clone(),
        );
        board.keep_space(kept_space);
        CloudController {
            inner: Arc::new(Inner {
                home,
                allow_insecure,
                choices,
                settings: Mutex::new(settings),
                board: Mutex::new(board),
                relay: OnceLock::new(),
                pages: OnceLock::new(),
                shell,
                effects: Mutex::new(None),
                launched: std::sync::atomic::AtomicBool::new(false),
                load_settings,
                discovery_failed: std::sync::atomic::AtomicBool::new(false),
                held: Mutex::new(None),
                connect_trace: Mutex::new(ConnectTrace::default()),
            }),
        }
    }

    /// Start the relay and the effect runner. Called once, from inside
    /// the async runtime.
    pub async fn start(&self) -> std::io::Result<()> {
        if self.inner.relay.get().is_some() {
            return Ok(());
        }
        let http = CloudHttp::from_env().map_err(|e| std::io::Error::other(e.to_string()))?;
        self.start_with(http).await
    }

    pub async fn start_with(&self, http: CloudHttp) -> std::io::Result<()> {
        if self.inner.relay.get().is_some() {
            return Ok(());
        }
        let hooks: Arc<dyn RelayHooks> = Arc::new(Hooks(Arc::downgrade(&self.inner)));
        let relay = Relay::start(hooks.clone(), http.clone()).await?;
        let _ = self.inner.relay.set(relay);
        let _ = self.inner.pages.set(PageOrigins::new(hooks, http));
        let (tx, rx) = mpsc::channel::<Vec<Effect>>();
        *lock(&self.inner.effects) = Some(tx);
        let runner = self.clone();
        std::thread::spawn(move || {
            while let Ok(batch) = rx.recv() {
                for effect in batch {
                    runner.run(effect);
                }
            }
        });
        Ok(())
    }

    /// Whether this computer runs the account-only backend and never the
    /// full one: `cloud` mode, or the cloud side the person chose. Read
    /// after [`CloudController::launch`], so the first backend is already
    /// the right one, and on every restart after.
    pub fn runs_account_only_backend(&self) -> bool {
        !lock(&self.inner.board).full_backend
    }

    /// Decide the launch side: igni server is asked first (for a bounded
    /// wait) when the account last chose the cloud or the group runs in
    /// it, so the first window opens on the right side.
    pub fn launch(&self) {
        if self.inner.launched.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        let (ask, side) = {
            let board = lock(&self.inner.board);
            (board.want_cloud || board.side == Side::Cloud || board.account.is_some(), board.side)
        };
        if ask {
            let me = self.clone();
            let (tx, rx) = mpsc::channel();
            std::thread::spawn(move || {
                let _ = tx.send(me.discover(None));
            });
            if let Ok((answer, vm)) = rx.recv_timeout(LAUNCH_DISCOVERY_WAIT) {
                let effects = {
                    let mut board = lock(&self.inner.board);
                    let effects = board.discovered(answer, Instant::now());
                    if board.side == Side::Cloud {
                        board.vm_status(vm);
                    }
                    effects
                };
                // No window is open yet, so only what is kept is run.
                for effect in effects {
                    if matches!(effect, Effect::RememberSpace(_)) {
                        self.run(effect);
                    }
                }
                self.ask_offer();
            } else {
                log::line("cloud", "igni server did not answer in time; deciding the side without it");
            }
        }
        let now_side = lock(&self.inner.board).side;
        if now_side != side || now_side == Side::Cloud {
            self.inner.shell.label_menu(now_side);
        }
        if now_side == Side::Local {
            self.inner.shell.prefetch_decision_model();
        }
        self.inner.launched.store(true, std::sync::atomic::Ordering::SeqCst);
        self.broadcast();
        #[cfg(not(test))]
        self.watch();
    }

    /// The URL a window goes to for the current target; `dir` is a New
    /// Window's folder (dropped on the cloud, which has its own workspace).
    pub fn window_url(&self, dir: Option<&str>) -> Option<String> {
        match self.target() {
            WindowTarget::Relay => Some(self.cloud_url()),
            WindowTarget::Local | WindowTarget::SignIn => self.inner.shell.local_conn().map(|c| c.app_url(dir)),
        }
    }

    pub fn target(&self) -> WindowTarget {
        lock(&self.inner.board).target()
    }

    fn cloud_url(&self) -> String {
        let key = lock(&self.inner.board).backend_key();
        match self.inner.relay.get() {
            Some(relay) => cloud_app_url(relay.port(), relay.token(), &key),
            None => String::new(),
        }
    }

    pub fn snapshot(&self) -> BackendSnapshot {
        let mut snapshot = lock(&self.inner.board).snapshot();
        if snapshot.state == "cloud_unreachable" {
            snapshot.retry_in_ms = self.inner.relay.get().and_then(Relay::retry_in).map(|d| d.as_millis() as u64);
        }
        snapshot
    }

    fn broadcast(&self) {
        self.inner.shell.broadcast(&self.snapshot());
    }

    /// Change the board, tell every window, run what it asked for.
    pub(crate) fn apply(&self, change: impl FnOnce(&mut Switchboard) -> Vec<Effect>) {
        let effects = change(&mut lock(&self.inner.board));
        self.broadcast();
        if effects.is_empty() {
            return;
        }
        match lock(&self.inner.effects).as_ref() {
            Some(tx) => {
                let _ = tx.send(effects);
            }
            None => {
                for effect in effects {
                    self.run(effect);
                }
            }
        }
    }

    // ── Commands ──────────────────────────────────────────────────

    /// The person acted on the cloud connection (the switch, **Retry**,
    /// **Sign in**): the calls and dials it causes go in the window's
    /// `trace`, or in none.
    pub fn begin_connect(&self, trace: Option<TraceContext>) {
        lock(&self.inner.connect_trace).begin(trace, Instant::now());
    }

    /// The trace of the person's connect action, while it is recent.
    fn connect_trace(&self) -> Option<TraceContext> {
        lock(&self.inner.connect_trace).current(Instant::now())
    }

    /// The person flipped the switch. A cloud switch asks igni server
    /// first and sets the events owner before any window moves (§4.1).
    pub fn switch(&self, side: Side) -> Result<(), String> {
        lock(&self.inner.board).may_switch(side)?;
        if side == Side::Cloud {
            let trace = self.connect_trace();
            let (answer, vm) = self.discover(trace.as_ref());
            let failed = answer.as_ref().err().cloned();
            self.apply(|board| {
                board.vm_status(vm);
                board.discovered(answer, Instant::now())
            });
            if let Some(error) = failed {
                return Err(error.to_string());
            }
            lock(&self.inner.board).may_switch(Side::Cloud)?;
            let (client, session) = self.server()?;
            let owner = client.traced(trace).set_events_owner(&session, EventsOwner::Cloud).map_err(|e| e.to_string())?;
            self.apply(|board| {
                let mut effects = board.discovered(Ok(owner), Instant::now());
                if board.may_switch(Side::Cloud).is_ok() {
                    effects.extend(board.switch(Side::Cloud));
                }
                effects
            });
            return Ok(());
        }
        self.apply(|board| board.switch(Side::Local));
        Ok(())
    }

    // ── The person's spaces ───────────────────────────────────────

    /// The person opened one of their spaces: every window goes to it.
    pub fn open_space(&self, id: &str) -> Result<(), String> {
        let mut outcome = Ok(());
        self.apply(|board| match board.open_space(id) {
            Ok(effects) => effects,
            Err(why) => {
                outcome = Err(why);
                Vec::new()
            }
        });
        outcome
    }

    /// Make a space on `profile_id`; its id. The windows stay where they are.
    pub fn make_space(&self, name: &str, profile_id: &str) -> Result<String, String> {
        let (client, session) = self.server()?;
        let made = client.make_space(&session, name, profile_id).map_err(|e| e.to_string());
        // Asked again after a refusal too: the list or the limit changed elsewhere.
        self.recheck_discovery();
        made
    }

    pub fn rename_space(&self, id: &str, name: &str) -> Result<(), String> {
        let (client, session) = self.server()?;
        let renamed = client.rename_space(&session, id, name).map_err(|e| e.to_string());
        self.recheck_discovery();
        renamed
    }

    /// Delete a space, its machine and chats with it. If it was the open
    /// one, the person's own VM opens instead.
    pub fn delete_space(&self, id: &str) -> Result<(), String> {
        let (client, session) = self.server()?;
        lock(&self.inner.board).deleting(Some(id));
        let deleted = client.delete_space(&session, id).map_err(|e| e.to_string());
        if deleted.is_ok() {
            self.apply(|board| board.space_deleted(id));
        }
        self.recheck_discovery();
        lock(&self.inner.board).deleting(None);
        deleted
    }

    /// Ask igni server, in the background, what it offers for a new space,
    /// for a person whose server lists spaces.
    fn ask_offer(&self) {
        if lock(&self.inner.board).spaces.is_empty() {
            return;
        }
        let me = self.clone();
        std::thread::spawn(move || {
            let Ok((client, session)) = me.server() else { return };
            match client.space_offer(&session) {
                Ok(offer) => me.apply(|board| {
                    board.offered(Some(offer));
                    Vec::new()
                }),
                Err(e) => log::line("cloud", format!("asking what a new space may run on failed: {e}")),
            }
        });
    }

    /// **Sign in** on the needs-sign-in banner: the gateway hands igni in
    /// the VM the desktop's session again. The banner clears when igni
    /// pushes `ready`; while igni in the VM retries the session itself the
    /// banner says so, until the VM pushes `ready` or `needs_sign_in`. A try that did not get through is made again a few
    /// times ([`super::sign_in`]), every window told meanwhile; when none
    /// does, the cloud still needs a sign-in and the error says why.
    pub fn cloud_sign_in(&self) -> Result<(), String> {
        self.cloud_sign_in_with(std::thread::sleep)
    }

    pub(crate) fn cloud_sign_in_with(&self, sleep: impl Fn(Duration)) -> Result<(), String> {
        let session = Session::read(&self.inner.home).ok_or_else(|| DiscoveryError::NoSession.to_string())?;
        let gateway = {
            let board = lock(&self.inner.board);
            let gateway = board.gateway.as_ref().ok_or("igni server has not named your cloud's gateway yet.")?;
            gateway.in_space(board.space.as_deref())
        };
        let trace = self.connect_trace();
        let outcome = sign_in_with_retry(
            || DiscoveryClient::vm_sign_in(&gateway, &session, trace.as_ref()),
            |retry| {
                self.apply(|board| {
                    board.sign_in_retry = retry;
                    Vec::new()
                })
            },
            sleep,
        );
        let outcome = outcome.map(|signed_in| {
            if let SignedIn::VmRetrying(message) = signed_in {
                super::log::line("cloud", &format!("igni in the VM took the session and retries it: {message}"));
                self.apply(|board| {
                    board.sign_in_waiting = board.state == BackendState::CloudNeedsSignIn;
                    Vec::new()
                });
            }
        });
        outcome.map_err(|failure| {
            match &failure {
                SignInFailure::Refused(DiscoveryError::Unauthorized) => {
                    self.apply(|board| board.relay(RelayEvent::DialFailed { error: DialError::Unauthorized, retry_in: Duration::ZERO }))
                }
                SignInFailure::GaveUp { .. } => self.apply(|board| board.relay(RelayEvent::Credential(CredentialPush::NeedsSignIn))),
                SignInFailure::Refused(_) => {}
            }
            failure.to_string()
        })
    }

    pub fn retry(&self) {
        self.apply(|board| board.retry());
    }

    pub fn dismiss(&self) {
        self.apply(|board| {
            board.dismiss();
            Vec::new()
        });
    }

    pub fn report_activity(&self, label: &str, report: WindowActivity) {
        self.apply(|board| board.activity(label, report, Instant::now()));
    }

    /// `cloud_page_origin`: the loopback origin serving `extension_id`'s
    /// page while the app is on the cloud (§15.4). Refused for a bad id,
    /// off the cloud side, or when the listener cannot bind. Never takes
    /// or returns a token.
    pub async fn page_origin(&self, extension_id: &str) -> Result<String, String> {
        if !super::pages::extension_id_ok(extension_id) {
            return Err(format!("{extension_id:?} is not an extension id"));
        }
        let serving = {
            let board = lock(&self.inner.board);
            board.side == Side::Cloud
                && matches!(
                    board.state,
                    BackendState::Dialing
                        | BackendState::Waking { .. }
                        | BackendState::CloudReady { .. }
                        | BackendState::CloudNeedsSignIn
                        | BackendState::CloudUnreachable(_)
                )
        };
        if !serving {
            return Err("not in cloud mode".into());
        }
        let pages = self.inner.pages.get().ok_or("not in cloud mode")?;
        let port = pages.start_for(extension_id).await?;
        Ok(format!("http://127.0.0.1:{port}"))
    }

    /// One allow-listed account call on this computer's backend.
    pub async fn account_rpc(&self, method: &str, args: Value) -> Result<Value, String> {
        if !account::allowed(method) {
            return Err(format!("{method} is not an account call"));
        }
        let conn = self.inner.shell.local_conn().ok_or("this computer's backend is still starting")?;
        account::call(&conn, method, args).await
    }

    // ── Watching ──────────────────────────────────────────────────

    /// The background loop: credentials, the pack, igni server, the
    /// waiting move to the cloud, the badge's local runs.
    #[cfg_attr(test, allow(dead_code))]
    pub fn watch(&self) {
        let me = self.clone();
        std::thread::spawn(move || {
            let mut fingerprint = credentials_fingerprint(&me.inner.home);
            let mut last_pack = Instant::now();
            let mut last_discovery = Instant::now();
            let mut last_activity = Instant::now();
            let mut was_focused = me.inner.shell.focused();
            loop {
                std::thread::sleep(WATCH_EVERY);
                let now_fp = credentials_fingerprint(&me.inner.home);
                if now_fp != fingerprint {
                    fingerprint = now_fp;
                    me.credentials_changed();
                }
                if last_pack.elapsed() >= PACK_EVERY {
                    last_pack = Instant::now();
                    me.recheck_pack((me.inner.load_settings)());
                }
                let focused = me.inner.shell.focused();
                let regained = focus_regained(was_focused, focused, last_discovery.elapsed());
                was_focused = focused;
                if regained || (discovery_due(last_discovery.elapsed(), me.discovery_failed()) && focused) {
                    last_discovery = Instant::now();
                    me.recheck_discovery();
                }
                me.apply(|board| board.tick(Instant::now()));
                if last_activity.elapsed() >= ACTIVITY_EVERY {
                    last_activity = Instant::now();
                    me.poll_local_runs();
                }
            }
        });
    }

    /// `credentials.json` changed: who is signed in now. The settings are
    /// read first, so a sign-in right after `set_server` asks the new
    /// server, not the one read up to 5 s ago.
    pub fn credentials_changed(&self) {
        self.recheck_pack((self.inner.load_settings)());
        let session = Session::read(&self.inner.home);
        let account = session.as_ref().map(account_of);
        let kept = account.as_ref().and_then(|a| self.inner.choices.get(&a.key));
        let (side, space) = (kept.as_ref().map(|r| r.side), kept.and_then(|r| r.space));
        self.apply(|board| {
            let was = board.account.as_ref().map(|a| a.key.clone());
            let new_account = account.as_ref().is_some_and(|a| was.as_ref() != Some(&a.key));
            let effects = board.credentials(account, side);
            if new_account {
                board.keep_space(space);
            }
            effects
        });
    }

    /// The settings read again: the verified pack's mode, which pack it
    /// is, and igni server's address.
    pub fn recheck_pack(&self, settings: CloudSettings) {
        let mode = settings.pack_mode;
        let (changed, server_changed, landed) = {
            let mut current = lock(&self.inner.settings);
            let changed = current.pack_mode != mode;
            let server_changed = current.api_url != settings.api_url;
            let landed = settings.pack_id.is_some() && current.pack_id != settings.pack_id;
            *current = settings;
            (changed, server_changed, landed)
        };
        if server_changed {
            log::line("cloud", "igni server's address changed; asking it about the cloud");
            self.apply(|board| board.server_changed());
        }
        if changed {
            log::line("cloud", format!("the group's mode is now {}", mode.as_str()));
            self.apply(|board| board.pack_mode(mode, Instant::now()));
        }
        if landed && !server_changed {
            log::line("cloud", "a new group pack landed; asking igni server about the cloud");
            self.apply(|board| board.pack_landed());
        }
    }

    fn recheck_discovery(&self) {
        let (answer, vm) = self.discover(None);
        self.apply(|board| {
            if board.side == Side::Cloud {
                board.vm_status(vm);
            }
            board.discovered(answer, Instant::now())
        });
        self.ask_offer();
    }

    /// Ask the local backend whether the runs the badge counts are over.
    #[cfg_attr(test, allow(dead_code))]
    fn poll_local_runs(&self) {
        let sessions: Vec<(String, String)> = {
            let board = lock(&self.inner.board);
            if board.side != Side::Cloud {
                return;
            }
            board
                .activity
                .iter()
                .filter(|(_, w)| w.runs > 0 && !w.session_id.is_empty())
                .map(|(label, w)| (label.clone(), w.session_id.clone()))
                .collect()
        };
        if sessions.is_empty() {
            return;
        }
        let Some(conn) = self.inner.shell.local_conn() else { return };
        for (label, session) in sessions {
            let answer = tauri::async_runtime::block_on(account::call_with(&conn, "get_processing", Value::Object(Default::default()), Some(&session)));
            if answer == Ok(Value::Bool(false)) {
                self.apply(|board| {
                    board.local_run_ended(&label);
                    Vec::new()
                });
            }
        }
    }

    fn server(&self) -> Result<(DiscoveryClient, Session), String> {
        let session = Session::read(&self.inner.home).ok_or_else(|| DiscoveryError::NoSession.to_string())?;
        let api_url = lock(&self.inner.settings).api_url.clone().ok_or_else(|| DiscoveryError::NoServer.to_string())?;
        Ok((DiscoveryClient::new(&api_url), session))
    }

    /// Whether the last discovery failed in a way a retry may fix.
    fn discovery_failed(&self) -> bool {
        self.inner.discovery_failed.load(std::sync::atomic::Ordering::SeqCst)
    }

    /// `/v1/me/cloud`, and the gateway's `/v1/me` when there is a cloud,
    /// in `trace` when there is one; notes whether it failed in a way a
    /// retry may fix.
    fn discover(
        &self,
        trace: Option<&TraceContext>,
    ) -> (Result<super::discovery::CloudDiscovery, DiscoveryError>, Option<super::discovery::VmStatus>) {
        let (answer, vm) = self.ask_server(trace);
        let failed = answer.as_ref().err().is_some_and(transient);
        self.inner.discovery_failed.store(failed, std::sync::atomic::Ordering::SeqCst);
        (answer, vm)
    }

    fn ask_server(
        &self,
        trace: Option<&TraceContext>,
    ) -> (Result<super::discovery::CloudDiscovery, DiscoveryError>, Option<super::discovery::VmStatus>) {
        let session = match Session::read(&self.inner.home) {
            Some(s) => s,
            None => return (Err(DiscoveryError::NoSession), None),
        };
        let Some(api_url) = lock(&self.inner.settings).api_url.clone() else {
            return (Err(DiscoveryError::NoServer), None);
        };
        let scope = format!("{api_url}|{}", session.account_key());
        let held = lock(&self.inner.held).clone().filter(|(of, _)| *of == scope).map(|(_, tagged)| tagged);
        let answer = DiscoveryClient::new(&api_url).traced(trace.cloned()).cloud_since(&session, held.as_ref()).map(|tagged| {
            *lock(&self.inner.held) = Some((scope, tagged.clone()));
            tagged.discovery
        });
        let vm = answer
            .as_ref()
            .ok()
            .and_then(|d| d.gateway_url.as_deref())
            .and_then(|u| GatewayUrl::parse(u, self.inner.allow_insecure).ok())
            .and_then(|gw| DiscoveryClient::vm_status(&gw, &session, trace).ok());
        (answer, vm)
    }

    // ── Effects ───────────────────────────────────────────────────

    fn run(&self, effect: Effect) {
        match effect {
            Effect::PointWindows(target) => {
                if self.inner.launched.load(std::sync::atomic::Ordering::SeqCst) {
                    let url = self.cloud_url();
                    self.inner.shell.point_windows(target, &url);
                    if target == WindowTarget::Local {
                        self.inner.shell.prefetch_decision_model();
                    }
                }
            }
            Effect::PutEventsOwner(owner) => {
                let me = self.clone();
                std::thread::spawn(move || match me.server() {
                    Ok((client, session)) => match client.set_events_owner(&session, owner) {
                        Ok(_) => {}
                        Err(e) => log::line("cloud", format!("telling igni server the events owner ({}) failed: {e}", owner.as_str())),
                    },
                    Err(e) => log::line("cloud", format!("the events owner was not set: {e}")),
                });
            }
            Effect::Remember(side) => {
                let (account, gateway) = {
                    let board = lock(&self.inner.board);
                    (board.account.clone(), board.gateway.as_ref().map(GatewayUrl::base))
                };
                if let Some(account) = account {
                    if let Err(e) = self.inner.choices.set(&account.key, side, gateway) {
                        log::line("cloud", format!("remembering the side failed: {e}"));
                    }
                }
            }
            Effect::RememberSpace(space) => {
                let account = lock(&self.inner.board).account.clone();
                if let Some(account) = account {
                    if let Err(e) = self.inner.choices.set_space(&account.key, space) {
                        log::line("cloud", format!("remembering the space failed: {e}"));
                    }
                }
            }
            Effect::CloseUpstreams(code) => {
                if let Some(relay) = self.inner.relay.get() {
                    relay.close_all(code);
                }
            }
            Effect::RecheckDiscovery => {
                let me = self.clone();
                std::thread::spawn(move || me.recheck_discovery());
            }
            Effect::SpawnFullBackend => {
                if let Err(e) = self.inner.shell.spawn_full_backend() {
                    log::line("cloud", format!("starting this computer's backend failed: {e}"));
                }
            }
            Effect::UseAccountOnlyBackend => {
                if let Err(e) = self.inner.shell.use_account_only_backend() {
                    log::line("cloud", format!("starting the account backend failed: {e}"));
                }
            }
            Effect::RetryNow => {
                if let Some(relay) = self.inner.relay.get() {
                    relay.retry_now();
                }
            }
            Effect::StopPageOrigins => {
                if let Some(pages) = self.inner.pages.get() {
                    pages.stop_all();
                }
                self.inner.shell.stop_page_origins();
            }
            Effect::LabelMenu(side) => self.inner.shell.label_menu(side),
        }
    }

}

#[cfg(test)]
mod tests;
