//! A backend process this app spawned and therefore owns.

use std::io::{BufRead, BufReader};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::backend::ready_line::ReadyLine;
use crate::backend::stderr_tail::StderrTail;
use crate::backend::{BackendVersionInfo, StartingBackend, TokenHandoff, WsToken};
use crate::error::ShellError;
use crate::runtime::{self, ProgressFn};

/// How long the backend gets to wind down before it is forced. Teardown
/// (checkpointing the session pool, removing the lockfile) is normally
/// tens of milliseconds; this is headroom, not an expected wait.
pub(crate) const SHUTDOWN_GRACE: Duration = Duration::from_secs(3);

/// How long a dead backend's stderr gets to finish draining.
const STDERR_DRAIN_WAIT: Duration = Duration::from_millis(200);

const SHUTDOWN_POLL: Duration = Duration::from_millis(25);

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ShutdownOutcome {
    /// Already dead — crashed, or killed by something else.
    AlreadyExited,
    /// Exited on its own after the terminate request.
    Graceful,
    /// Ignored the request (or there was none to send) and was killed.
    Forced,
}

/// Which backend to start.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BackendKind {
    /// The whole backend, on a project folder.
    Full,
    /// `--account-only`, for `cloud` mode (§6.4): sign-in, discovery, the
    /// pack sync and status; no agent, tools, extensions or event pull.
    /// It has no project folder.
    AccountOnly,
}

impl BackendKind {
    /// The backend's arguments after `-m igni_core.backend`.
    pub fn args(self, project_dir: &str) -> Vec<String> {
        match self {
            BackendKind::Full => vec!["--ws-port".into(), "0".into(), "--project-dir".into(), project_dir.into()],
            BackendKind::AccountOnly => vec!["--account-only".into(), "--ws-port".into(), "0".into()],
        }
    }
}

pub(crate) struct BackendProcess {
    child: Child,
    port: u16,
    version: BackendVersionInfo,
}

impl BackendProcess {
    /// Spawn the backend and block until its ready line reports the WS
    /// port. `progress` receives short status strings during the
    /// (possibly multi-minute) first-launch bootstrap. `starting` holds the
    /// child until then, so an exit meanwhile can stop it; `own` receives
    /// the ready backend before `starting` lets go of it.
    pub fn spawn<T>(
        project_dir: &str,
        kind: BackendKind,
        token: Option<&WsToken>,
        progress: ProgressFn,
        starting: &StartingBackend,
        own: impl FnOnce(Self) -> T,
    ) -> Result<T, ShellError> {
        progress("Preparing the igni backend…");
        let install = runtime::ensure_backend_python(progress)?;
        let version = BackendVersionInfo::from(&install);

        progress("Starting the igni backend…");
        let cmd = Self::command(&install, kind, project_dir, Self::workflow_node(kind));
        // A pipe only for an igni-core that reads one; an older one would
        // mint its own token and no window could connect.
        let handoff = TokenHandoff::for_core_version(install.actual_cli_version.as_deref());
        let (stdout, stderr) = starting.launch(|| {
            let mut child = Self::launch(cmd, token, handoff).map_err(|source| ShellError::Spawn {
                python: install.python.clone(),
                source,
            })?;
            let pipes = (child.stdout.take(), child.stderr.take());
            Ok((child, pipes))
        })?;
        let stdout = stdout.ok_or(ShellError::PipeUnavailable("stdout"))?;
        let stderr = stderr.ok_or(ShellError::PipeUnavailable("stderr"))?;
        let tail = StderrTail::drain(stderr);

        let mut reader = BufReader::new(stdout);
        let port = Self::read_ready_port(&mut reader, &tail).inspect_err(|_| {
            // Reaped, and stopped if it closed stdout but lives on.
            if let Some(mut child) = starting.abandon() {
                Self::kill(&mut child);
            }
        })?;
        Self::sink_stdout(reader);

        starting.finish(|child| {
            own(BackendProcess {
                child,
                port,
                version,
            })
        })
    }

    /// `IGNI_NODE` for the pinned Node.js a full backend runs workflows
    /// with, its fetch started in the background if it is not here yet.
    /// The cloud's account-only backend runs no workflows.
    fn workflow_node(kind: BackendKind) -> Option<(String, String)> {
        if kind != BackendKind::Full {
            return None;
        }
        let node = runtime::ManagedNode::locate()?;
        node.fetch_in_background();
        node.backend_env(crate::update_policy::UpdatePolicy::load().air_gapped())
    }

    /// The backend's command line and environment.
    fn command(
        install: &runtime::BackendInstall,
        kind: BackendKind,
        project_dir: &str,
        node_env: Option<(String, String)>,
    ) -> Command {
        let mut cmd = runtime::host_command(&install.python);
        cmd.args(["-m", "igni_core.backend"])
            .args(kind.args(project_dir))
            .env("IGNI_PARENT_PID", std::process::id().to_string())
            .stdout(Stdio::piped())
            // Captured so a backend that dies during startup can say why.
            .stderr(Stdio::piped());
        for (k, v) in &install.env {
            cmd.env(k, v);
        }
        if let Some((k, v)) = node_env {
            cmd.env(k, v);
        }
        cmd
    }

    /// Start `cmd` with `token` handed over as `handoff` says: on a pipe,
    /// the token is written right after the spawn, before anything waits
    /// on the ready line, since the backend reads it at start.
    fn launch(
        mut cmd: Command,
        token: Option<&WsToken>,
        handoff: TokenHandoff,
    ) -> std::io::Result<Child> {
        WsToken::apply(token, handoff, &mut cmd);
        let mut child = cmd.spawn()?;
        WsToken::hand_over(token, handoff, &mut child);
        Ok(child)
    }

    /// Read stdout until the ready line; EOF first is a startup failure,
    /// reported with the last thing the backend said on stderr.
    fn read_ready_port(
        reader: &mut BufReader<ChildStdout>,
        tail: &StderrTail,
    ) -> Result<u16, ShellError> {
        let mut line = String::new();
        loop {
            line.clear();
            if reader
                .read_line(&mut line)
                .map_err(ShellError::StdoutRead)?
                == 0
            {
                tail.wait_for_drain(STDERR_DRAIN_WAIT);
                return Err(ShellError::BackendExited {
                    reason: tail.last_meaningful_line(),
                });
            }
            if let Some(port) = ReadyLine::parse(&line) {
                return Ok(port);
            }
        }
    }

    /// Keep draining stdout so the backend never blocks on a full pipe.
    fn sink_stdout(mut reader: BufReader<ChildStdout>) {
        thread::spawn(move || {
            let mut sink = String::new();
            while let Ok(n) = reader.read_line(&mut sink) {
                if n == 0 {
                    break;
                }
                sink.clear();
            }
        });
    }

    #[cfg(test)]
    pub fn adopt(child: Child, port: u16, version: BackendVersionInfo) -> Self {
        BackendProcess {
            child,
            port,
            version,
        }
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn version(&self) -> &BackendVersionInfo {
        &self.version
    }

    /// Whether the process has exited (and is reaped). Never blocks.
    pub fn has_exited(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(Some(_)))
    }

    /// Stop the backend, giving it `grace` to exit cleanly.
    ///
    /// SIGTERM lets the backend drain its session pool and remove its
    /// discovery lockfile; `Child::kill` (SIGKILL) skips both and leaves a
    /// lockfile naming a dead PID. Escalates to a kill when `grace` lapses,
    /// so a wedged backend can never hold the app open.
    pub fn shutdown(&mut self, grace: Duration) -> ShutdownOutcome {
        Self::stop(&mut self.child, grace)
    }

    /// [`BackendProcess::shutdown`], for a child that is not ready yet too.
    pub fn stop(child: &mut Child, grace: Duration) -> ShutdownOutcome {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return ShutdownOutcome::AlreadyExited;
        }
        if Self::terminate(child) {
            let deadline = Instant::now() + grace;
            while Instant::now() < deadline {
                if matches!(child.try_wait(), Ok(Some(_))) {
                    return ShutdownOutcome::Graceful;
                }
                thread::sleep(SHUTDOWN_POLL);
            }
        }
        Self::kill(child);
        ShutdownOutcome::Forced
    }

    /// Kill and reap without a grace period. A kill that fails means the
    /// process is already gone, which is the outcome wanted.
    pub fn kill_now(&mut self) {
        Self::kill(&mut self.child);
    }

    fn kill(child: &mut Child) {
        let _ = child.kill();
        let _ = child.wait();
    }

    #[cfg(unix)]
    fn terminate(child: &Child) -> bool {
        // SAFETY: `kill` with a PID this process spawned and has not reaped.
        unsafe { libc::kill(child.id() as i32, libc::SIGTERM) == 0 }
    }

    /// Nothing on Windows reaches a console-less child the way SIGTERM
    /// does; the backend's parent-PID watchdog is the cleanup there.
    #[cfg(not(unix))]
    fn terminate(_child: &Child) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_account_only_backend_gets_no_project_and_never_the_full_arguments() {
        assert_eq!(BackendKind::Full.args("/p"), vec!["--ws-port", "0", "--project-dir", "/p"]);
        let account = BackendKind::AccountOnly.args("/p");
        assert_eq!(account, vec!["--account-only", "--ws-port", "0"]);
        assert!(!account.iter().any(|a| a == "--project-dir" || a == "/p"));
    }

    fn envs(cmd: &Command) -> Vec<(String, String)> {
        cmd.get_envs()
            .filter_map(|(k, v)| Some((k.to_string_lossy().into_owned(), v?.to_string_lossy().into_owned())))
            .collect()
    }

    #[test]
    fn the_backend_is_started_with_the_node_workflows_run_on() {
        let root = std::env::temp_dir().join(format!("igni_backend_node_{}", std::process::id()));
        let node = runtime::ManagedNode::in_dir(&root).expect("this platform has a pinned Node.js");
        let install = runtime::BackendInstall {
            python: "/venv/bin/python".into(),
            env: vec![("HF_HOME".into(), "/hf".into())],
            actual_cli_version: None,
            expected_cli_version: "0".into(),
            source: runtime::BackendSource::ManagedVenv,
        };

        let cmd = BackendProcess::command(&install, BackendKind::Full, "/p", node.backend_env(false));

        let set = envs(&cmd);
        let binary = node.binary().to_string_lossy().into_owned();
        assert!(set.contains(&("IGNI_NODE".into(), binary)), "{set:?}");
        assert!(set.contains(&("HF_HOME".into(), "/hf".into())), "{set:?}");
        let without = envs(&BackendProcess::command(&install, BackendKind::Full, "/p", None));
        assert!(!without.iter().any(|(k, _)| k == "IGNI_NODE"), "{without:?}");
    }

    #[test]
    fn the_account_only_backend_gets_no_node() {
        assert_eq!(BackendProcess::workflow_node(BackendKind::AccountOnly), None);
    }

    // Real child processes: the thing under test is whether a signal is
    // delivered and the child reaped, which a mock would only echo back.

    fn adopted(child: Child) -> BackendProcess {
        BackendProcess::adopt(
            child,
            1,
            BackendVersionInfo {
                actual: None,
                expected: "0".into(),
                source: "managed_venv",
            },
        )
    }

    #[cfg(unix)]
    #[test]
    fn a_cooperative_backend_exits_gracefully() {
        let mut backend = adopted(Command::new("sleep").arg("30").spawn().unwrap());
        let started = Instant::now();
        assert_eq!(
            backend.shutdown(Duration::from_secs(5)),
            ShutdownOutcome::Graceful
        );
        // Returns on the process being gone, not on the grace elapsing.
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[test]
    fn a_wedged_backend_is_forced() {
        let mut backend = adopted(
            Command::new("sh")
                .arg("-c")
                .arg("trap '' TERM; while :; do sleep 0.2; done")
                .spawn()
                .unwrap(),
        );
        // Guard the fixture: a shell that exited on its own would make
        // this report Graceful for the wrong reason.
        thread::sleep(Duration::from_millis(200));
        assert!(
            matches!(backend.child.try_wait(), Ok(None)),
            "fixture should still be running"
        );
        assert_eq!(
            backend.shutdown(Duration::from_millis(200)),
            ShutdownOutcome::Forced
        );
        assert!(
            matches!(backend.child.try_wait(), Ok(Some(_))),
            "reaped, not a zombie"
        );
    }

    /// What a launched child printed: the token it was handed, either way.
    #[cfg(unix)]
    fn launched_output(script: &str, handoff: TokenHandoff) -> String {
        use std::io::Read as _;
        let mut cmd = Command::new("sh");
        cmd.arg("-c")
            .arg(script)
            .stdin(Stdio::null())
            .stdout(Stdio::piped());
        let token = WsToken::from("tok-9".to_string());
        let mut child = BackendProcess::launch(cmd, Some(&token), handoff).unwrap();
        let mut out = String::new();
        child
            .stdout
            .take()
            .unwrap()
            .read_to_string(&mut out)
            .unwrap();
        child.wait().unwrap();
        out
    }

    #[cfg(unix)]
    #[test]
    fn a_backend_that_reads_a_pipe_is_handed_its_token_on_stdin_at_start() {
        // Reads its token first, as igni-core does, then says it is ready.
        let out = launched_output(
            "read -r t; echo \"token=$t fd=$IGNI_WS_TOKEN_FD env=${IGNI_WS_TOKEN:-none}\"; echo ready",
            TokenHandoff::Pipe,
        );
        assert_eq!(out, "token=tok-9 fd=0 env=none\nready\n");
    }

    #[cfg(unix)]
    #[test]
    fn an_older_backend_is_handed_its_token_in_its_environment() {
        let out = launched_output(
            "read -r t; echo \"stdin=${t:-empty} fd=${IGNI_WS_TOKEN_FD:-none} env=$IGNI_WS_TOKEN\"",
            TokenHandoff::Env,
        );
        assert_eq!(out, "stdin=empty fd=none env=tok-9\n");
    }

    #[cfg(unix)]
    #[test]
    fn an_already_dead_backend_is_reported_not_signalled() {
        let mut child = Command::new("true").spawn().unwrap();
        let _ = child.wait();
        assert_eq!(
            adopted(child).shutdown(Duration::from_millis(50)),
            ShutdownOutcome::AlreadyExited
        );
    }
}
