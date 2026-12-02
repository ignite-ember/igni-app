//! igni's decision model (Laya), fetched in the background the first time
//! igni runs on this computer.
//!
//! The install step no longer fetches it: a person on the cloud never
//! needs it here, since decisions happen inside their VM. The shell starts
//! this when a window first points at this computer's backend, after the
//! backend has signalled ready, so a fetch that fails or takes minutes
//! never holds the backend up (R613). A decision asked before it finishes
//! is covered by the decisions service's own load on first use.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use crate::desktop_settings::DesktopSettings;
use crate::update_policy::UpdatePolicy;

use super::{DevOverride, ManagedRuntime, ProvisionedRuntime, RUNTIME_PYTHON_ENV};

/// One fetch at a time for the life of the app.
#[derive(Default)]
pub(crate) struct ModelPrefetch {
    running: Arc<AtomicBool>,
}

impl ModelPrefetch {
    /// Fetch the model for the managed runtime in the background, unless
    /// this build's model is already there or another runtime is in use.
    pub fn start(&self) -> Option<JoinHandle<()>> {
        self.start_with(|| match Self::managed_runtime() {
            Some(runtime) => runtime.prefetch_model_once(),
            None => Ok(()),
        })
    }

    /// Run `job` on its own thread unless one is still running. A failure
    /// is logged, never raised: the model then loads on first use.
    pub fn start_with(
        &self,
        job: impl FnOnce() -> Result<(), String> + Send + 'static,
    ) -> Option<JoinHandle<()>> {
        if self.running.swap(true, Ordering::SeqCst) {
            return None;
        }
        let running = Arc::clone(&self.running);
        Some(std::thread::spawn(move || {
            if let Err(e) = job() {
                eprintln!("igni: the decision model was not fetched ({e}); it loads on first use instead");
            }
            running.store(false, Ordering::SeqCst);
        }))
    }

    /// The managed runtime, when it is the one the backend runs on: not a
    /// developer override, a provisioned interpreter or an air-gapped
    /// install, which bring their own model.
    fn managed_runtime() -> Option<ManagedRuntime> {
        let dev = DevOverride::from_env();
        if dev.override_set() && dev.is_active() {
            return None;
        }
        let env = std::env::var(RUNTIME_PYTHON_ENV).ok();
        if ProvisionedRuntime::named(env.as_deref(), &DesktopSettings::load()).is_some() {
            return None;
        }
        if UpdatePolicy::load().air_gapped() {
            return None;
        }
        ManagedRuntime::locate().ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn a_failed_fetch_is_logged_and_lets_the_next_one_start() {
        let prefetch = ModelPrefetch::default();
        let handle = prefetch.start_with(|| Err("no route to huggingface.co".into())).unwrap();
        handle.join().expect("a failure never panics");
        assert!(prefetch.start_with(|| Ok(())).is_some(), "a later local run may try again");
    }

    #[test]
    fn the_fetch_never_holds_up_its_caller_and_runs_once_at_a_time() {
        let prefetch = ModelPrefetch::default();
        let (release, wait) = mpsc::channel::<()>();
        let (started_tx, started) = mpsc::channel();
        let handle = prefetch
            .start_with(move || {
                started_tx.send(()).unwrap();
                wait.recv_timeout(Duration::from_secs(5)).map_err(|e| e.to_string())
            })
            .expect("the first start runs");
        started.recv_timeout(Duration::from_secs(5)).unwrap();
        // Still fetching: the caller is back, and a second start is refused.
        assert!(prefetch.start_with(|| panic!("a second fetch")).is_none());
        release.send(()).unwrap();
        handle.join().unwrap();
    }
}
