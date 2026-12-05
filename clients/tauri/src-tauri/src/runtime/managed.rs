//! The managed runtime: uv, a pinned CPython, a venv with igni-core and the
//! decision model (fetched on the first local run, `model_prefetch.rs`), all under a per-user cache dir (``~/Library/Caches/igni``
//! on macOS, ``$XDG_CACHE_HOME/igni`` on Linux, ``%LOCALAPPDATA%\igni`` on
//! Windows). An install made before the rename keeps its ``ember-code``
//! directory: the venv in it records absolute paths, so moving it would cost
//! a full reinstall.

use std::fs;
use std::path::{Path, PathBuf};

use crate::update_policy::UpdatePolicy;

use super::install_plan::{ComponentVersions, InstallPlan, InstalledState};
use super::interpreter::{is_executable, probe_cli_version};
use super::marker::InstallMarker;
use super::uv::Uv;
use super::{
    igni_core_requirement, BackendInstall, BackendSource, ProgressFn, IGNI_CORE_VERSION,
    PYTHON_VERSION, RUNTIME_PYTHON_ENV,
};

/// What `prefetch_models` prints once the model is on disk.
const MODEL_READY: &str = "prefetch: decision model ready";

/// The file naming the igni-core version whose decision model was fetched.
const MODEL_STAMP: &str = "decision-model.prefetched";

/// The cache directory's name, and its name before the rename.
const CACHE_DIR: &str = "igni";
const LEGACY_CACHE_DIR: &str = "ember-code";

/// 1 GB. Sized for uv (~25 MB) + CPython (~50 MB) + igni-core +
/// transitives (laya / transformers / torch — ~600 MB unpacked) +
/// headroom. The decision model itself (~1.6 GB) is fetched on the first
/// local run, not here. Failing
/// fast here is much kinder than letting pip die mid-install.
const MIN_BOOTSTRAP_FREE_BYTES: u64 = 1024 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ManagedRuntime {
    root: PathBuf,
}

impl ManagedRuntime {
    /// The runtime under this user's cache dir.
    pub fn locate() -> Result<Self, String> {
        dirs::cache_dir()
            .map(|d| Self::in_cache_dir(&d))
            .ok_or_else(|| "could not resolve per-user cache dir".to_string())
    }

    /// For display-only callers (the Doctor dialog): a placeholder root
    /// when the OS hands us no cache dir, so the report still renders.
    pub fn locate_for_display() -> Self {
        Self::locate().unwrap_or_else(|_| ManagedRuntime {
            root: PathBuf::from("<cache dir unavailable>"),
        })
    }

    /// ``igni`` under the cache dir, unless an install from before the
    /// rename is there as ``ember-code`` and nothing yet as ``igni``.
    fn in_cache_dir(cache_dir: &Path) -> Self {
        let current = cache_dir.join(CACHE_DIR);
        let legacy = cache_dir.join(LEGACY_CACHE_DIR);
        let root = if !current.exists() && legacy.exists() {
            legacy
        } else {
            current
        };
        ManagedRuntime { root }
    }

    /// The cache directory everything managed lives under.
    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn venv_python(&self) -> PathBuf {
        let rel = if cfg!(target_os = "windows") {
            "Scripts/python.exe"
        } else {
            "bin/python"
        };
        self.venv_dir().join(rel)
    }

    pub fn marker(&self) -> InstallMarker {
        InstallMarker::in_dir(&self.root)
    }

    fn venv_dir(&self) -> PathBuf {
        self.root.join("venv")
    }

    /// Beside the venv, not in it: neither an igni upgrade nor a Python bump
    /// wipes the decision model.
    fn hf_home(&self) -> PathBuf {
        self.root.join("huggingface")
    }

    fn uv(&self) -> Uv {
        Uv::in_dir(&self.root)
    }

    /// Wipe igni's cache — uv, the venv, the install marker, workflows' Node
    /// and the decision model — so the next bootstrap rebuilds them. Wired to the "Reinstall
    /// Backend (Clean)" menu item. uv's own package cache and the CPython it
    /// installed live in uv's directories, shared with whatever else uses
    /// uv, so they stay and the rebuild reuses them rather than downloading
    /// again.
    ///
    /// Only those, by name, and the directory itself only once it is empty.
    /// On Windows the cache is `%LOCALAPPDATA%\igni`, which is also where
    /// the NSIS installer puts a per-user install of the app (Tauri's
    /// default `$LOCALAPPDATA\<productName>`): wiping the whole directory
    /// deleted the installed app and its uninstaller along with the runtime.
    pub fn reset(&self) -> Result<(), String> {
        if !self.root.exists() {
            return Ok(());
        }
        let marker = self.marker();
        let parts = [
            self.uv().path().to_path_buf(),
            self.venv_dir(),
            self.hf_home(),
            self.root.join(super::node::NODE_DIR),
            self.model_stamp(),
            marker.path().to_path_buf(),
            self.root.join(super::marker::LEGACY_FILE_NAME),
        ];
        for part in parts {
            let gone = if part.is_dir() {
                fs::remove_dir_all(&part)
            } else {
                fs::remove_file(&part)
            };
            match gone {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("wipe {}: {}", part.display(), e)),
            }
        }
        // Gone with its last component; kept while anything else lives there.
        let _ = fs::remove_dir(&self.root);
        Ok(())
    }

    /// Bring the runtime up to this build's versions and return its install.
    pub fn ensure(&self, progress: ProgressFn, expected: String) -> Result<BackendInstall, String> {
        fs::create_dir_all(&self.root).map_err(|e| format!("create cache dir: {e}"))?;
        self.ensure_free_space(MIN_BOOTSTRAP_FREE_BYTES)?;

        let want = ComponentVersions::current();
        let have = self.inspect();
        let plan = InstallPlan::new(&have, &want);
        if plan.venv_version_mismatch {
            eprintln!(
                "Managed venv marker says ignite={} but the interpreter reports {} — reinstalling igni-core.",
                have.recorded.ignite.as_deref().unwrap_or("<none>"),
                have.venv_reports.as_deref().unwrap_or("<probe failed>")
            );
        }
        if plan.any() && UpdatePolicy::load().air_gapped() {
            return Err(self.air_gapped_refusal());
        }
        self.apply(&plan, have.recorded, &want, progress)?;

        // Probe the just-reinstalled venv so the install carries the
        // confirmed version.
        let actual = if plan.install_ignite {
            probe_cli_version(&self.venv_python())
        } else {
            have.venv_reports
        };
        Ok(BackendInstall {
            python: self.venv_python(),
            env: vec![(
                "HF_HOME".to_string(),
                self.hf_home().to_string_lossy().into_owned(),
            )],
            actual_cli_version: actual,
            expected_cli_version: expected,
            source: BackendSource::ManagedVenv,
        })
    }

    /// What the cache holds. The venv's interpreter is probed to catch a
    /// marker that disagrees with the wheels on disk (a manual pip upgrade,
    /// a half-finished install).
    fn inspect(&self) -> InstalledState {
        let venv_present = is_executable(&self.venv_python());
        InstalledState {
            recorded: self.marker().read(),
            uv_present: self.uv().is_present(),
            venv_present,
            venv_reports: venv_present
                .then(|| probe_cli_version(&self.venv_python()))
                .flatten(),
        }
    }

    /// An air-gapped install has no route to github.com (uv), the Python
    /// builds uv fetches, PyPI or Hugging Face, so it does not try: the
    /// runtime has to be provisioned by whoever installs the app. Said
    /// plainly rather than left to four timeouts.
    fn air_gapped_refusal(&self) -> String {
        format!(
            "igni is air-gapped (air_gapped: true), so the desktop app will not download its Python \
             runtime. Install {} from your package mirror \
             into a Python {PYTHON_VERSION} interpreter and set runtime_python in \
             ~/.igni/config.yaml or managed settings (or {RUNTIME_PYTHON_ENV}) to its path, then \
             start the app again. (Cache directory for a managed install: {}.)",
            igni_core_requirement(IGNI_CORE_VERSION),
            self.root.display()
        )
    }

    /// Carry out the plan. The marker is rewritten after each step that
    /// succeeds, so a bootstrap that fails half-way redoes only what it did
    /// not finish.
    fn apply(
        &self,
        plan: &InstallPlan,
        mut have: ComponentVersions,
        want: &ComponentVersions,
        progress: ProgressFn,
    ) -> Result<(), String> {
        let marker = self.marker();
        if plan.fetch_uv {
            progress("Downloading uv (one-time, ~25 MB)…");
            self.uv().fetch().map_err(|e| format!("download uv: {e}"))?;
            have.uv = want.uv.clone();
            marker.write(&have)?;
        }
        if plan.rebuild_venv {
            self.rebuild_venv(progress)?;
            have.python = want.python.clone();
            // A fresh venv has no igni-core in it.
            have.ignite = None;
            marker.write(&have)?;
        }
        if plan.install_ignite {
            self.install_ignite(plan.rebuild_venv, progress)?;
            have.ignite = want.ignite.clone();
            marker.write(&have)?;
        }
        Ok(())
    }

    /// The venv is tied to its Python, so a Python bump (or a missing venv)
    /// wipes and recreates it.
    fn rebuild_venv(&self, progress: ProgressFn) -> Result<(), String> {
        let venv_dir = self.venv_dir();
        if venv_dir.exists() {
            progress("Refreshing managed venv…");
            fs::remove_dir_all(&venv_dir).map_err(|e| format!("clean venv: {e}"))?;
        }
        let uv = self.uv();
        progress(&format!("Installing Python {PYTHON_VERSION} (one-time)…"));
        uv.run(&["python", "install", PYTHON_VERSION])?;
        progress("Creating backend venv…");
        uv.run(&[
            "venv",
            "--python",
            PYTHON_VERSION,
            venv_dir.to_string_lossy().as_ref(),
        ])
    }

    /// `uv pip install igni-core==X` upgrades (or downgrades) in place.
    fn install_ignite(&self, fresh_venv: bool, progress: ProgressFn) -> Result<(), String> {
        progress(if fresh_venv {
            "Installing igni-core (one-time)…"
        } else {
            "Updating igni-core…"
        });
        self.uv().run(&[
            "pip",
            "install",
            "--python",
            self.venv_python().to_string_lossy().as_ref(),
            // The extras: igni's decisions service, and the exporter an
            // organisation's own telemetry collector needs (`IGNI_CORE_EXTRAS`).
            &igni_core_requirement(IGNI_CORE_VERSION),
        ])
    }

    /// Fetch the decision model unless this build's igni-core already did.
    /// Re-run after each package install, since a release can change the
    /// model; with the model already in `HF_HOME` it only loads it.
    pub fn prefetch_model_once(&self) -> Result<(), String> {
        if self.model_prefetched() || !is_executable(&self.venv_python()) {
            return Ok(());
        }
        let output = super::host_command(self.venv_python())
            .args(["-m", "igni_core.prefetch_models"])
            .env("HF_HOME", self.hf_home())
            .output()
            .map_err(|e| format!("spawn prefetch_models: {e}"))?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        if !output.status.success() || !stdout.lines().any(|l| l.trim() == MODEL_READY) {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let why = stderr.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("no reason given");
            return Err(format!("prefetch_models exited with {}: {why}", output.status));
        }
        fs::write(self.model_stamp(), IGNI_CORE_VERSION).map_err(|e| format!("record the decision model: {e}"))
    }

    /// Whether this build's igni-core has fetched the decision model here.
    fn model_prefetched(&self) -> bool {
        fs::read_to_string(self.model_stamp()).is_ok_and(|v| v.trim() == IGNI_CORE_VERSION)
    }

    fn model_stamp(&self) -> PathBuf {
        self.root.join(MODEL_STAMP)
    }

    /// Fail fast when the closest existing ancestor of the cache has less
    /// than `min_bytes` free.
    fn ensure_free_space(&self, min_bytes: u64) -> Result<(), String> {
        let Some(probe) = self.root.ancestors().find(|p| p.exists()) else {
            return Ok(());
        };
        let free =
            fs2::available_space(probe).map_err(|e| format!("disk-space check failed: {e}"))?;
        if free >= min_bytes {
            return Ok(());
        }
        let free_mb = free / (1024 * 1024);
        let need_mb = min_bytes / (1024 * 1024);
        Err(format!(
            "Not enough disk space for the Ember backend bootstrap: \
             {free_mb} MB free at {}, need at least {need_mb} MB. \
             Free up space and try again.",
            self.root.display()
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(root: PathBuf) -> ManagedRuntime {
        ManagedRuntime { root }
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("igni_runtime_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_backend_is_installed_with_the_decisions_service_and_the_telemetry_exporter() {
        assert_eq!(
            igni_core_requirement("1.0.18"),
            "igni-core[decisions,otel]==1.0.18"
        );
        let refusal = at(PathBuf::from("/cache")).air_gapped_refusal();
        assert!(
            refusal.contains(&igni_core_requirement(IGNI_CORE_VERSION)),
            "{refusal}"
        );
        let src = include_str!("managed.rs").replace("\r\n", "\n");
        let install = src
            .split("    fn install_ignite(")
            .nth(1)
            .unwrap()
            .split("\n    }\n")
            .next()
            .unwrap();
        assert!(
            install.contains("igni_core_requirement(IGNI_CORE_VERSION)"),
            "{install}"
        );
    }

    #[test]
    fn the_install_step_does_not_fetch_the_decision_model() {
        // A person on the cloud never needs it here; the shell fetches it
        // on the first local run (`model_prefetch.rs`).
        let src = include_str!("managed.rs").replace("\r\n", "\n");
        let apply = src.split("    fn apply(").nth(1).unwrap().split("\n    }\n").next().unwrap();
        assert!(!apply.contains("prefetch"), "{apply}");
        let ensure = src.split("    pub fn ensure(").nth(1).unwrap().split("\n    }\n").next().unwrap();
        assert!(!ensure.contains("prefetch"), "{ensure}");
    }

    /// A venv whose `python` runs `script` (a POSIX shell body).
    #[cfg(unix)]
    fn with_fake_python(name: &str, script: &str) -> ManagedRuntime {
        use std::os::unix::fs::PermissionsExt;
        let rt = at(scratch(name));
        let python = rt.venv_python();
        fs::create_dir_all(python.parent().unwrap()).unwrap();
        fs::write(&python, format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(&python, fs::Permissions::from_mode(0o755)).unwrap();
        rt
    }

    #[cfg(unix)]
    #[test]
    fn a_fetched_model_is_recorded_and_not_fetched_again_for_this_build() {
        let rt = with_fake_python(
            "prefetch_ok",
            r#"echo run >> "$(dirname "$0")/runs"; echo "prefetch: loading"; echo "prefetch: decision model ready""#,
        );
        rt.prefetch_model_once().unwrap();
        rt.prefetch_model_once().unwrap();
        let runs = fs::read_to_string(rt.venv_python().parent().unwrap().join("runs")).unwrap();
        assert_eq!(runs.lines().count(), 1);
        assert_eq!(fs::read_to_string(rt.model_stamp()).unwrap(), IGNI_CORE_VERSION);
        fs::remove_dir_all(&rt.root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_prefetch_that_exits_zero_without_the_model_is_a_failure_and_is_not_recorded() {
        // prefetch_models never fails the install: it says so on stderr.
        let rt = with_fake_python(
            "prefetch_failed",
            r#"echo "prefetch: loading"; echo "prefetch: decision model not fetched: OSError()" >&2"#,
        );
        let err = rt.prefetch_model_once().unwrap_err();
        assert!(err.contains("decision model not fetched"), "{err}");
        assert!(!rt.model_stamp().exists());
        fs::remove_dir_all(&rt.root).unwrap();
    }

    #[test]
    fn a_runtime_without_a_venv_fetches_nothing() {
        let rt = at(scratch("prefetch_no_venv"));
        rt.prefetch_model_once().unwrap();
        assert!(!rt.model_stamp().exists());
        fs::remove_dir_all(&rt.root).unwrap();
    }

    #[test]
    fn free_space_accepts_zero_requirement() {
        assert!(at(std::env::temp_dir()).ensure_free_space(0).is_ok());
    }

    #[test]
    fn free_space_rejects_impossibly_large_requirement() {
        let petabyte: u64 = 1024 * 1024 * 1024 * 1024 * 1024;
        let err = at(std::env::temp_dir())
            .ensure_free_space(petabyte)
            .unwrap_err();
        assert!(err.contains("Not enough disk space"));
        assert!(err.contains("MB free"));
        assert!(err.contains("need at least"));
    }

    #[test]
    fn free_space_walks_up_to_existing_parent() {
        let nonexistent = std::env::temp_dir()
            .join("igni_runtime_test_does_not_exist")
            .join("nested")
            .join("further");
        assert!(at(nonexistent).ensure_free_space(0).is_ok());
    }

    #[test]
    fn the_venv_python_matches_platform_layout() {
        let rt = at(PathBuf::from("/c"));
        let rel = if cfg!(target_os = "windows") {
            "venv/Scripts/python.exe"
        } else {
            "venv/bin/python"
        };
        assert_eq!(rt.venv_python(), Path::new("/c").join(rel));
    }

    #[test]
    fn the_decision_model_cache_is_outside_the_venv() {
        // A venv rebuild wipes `venv/`; the model lives in `huggingface/`
        // beside it, so neither an igni upgrade nor a Python bump wipes it.
        let rt = at(PathBuf::from("/c"));
        assert!(!rt.hf_home().starts_with(rt.venv_dir()));
        // The source is read with its line endings normalised: a Windows
        // checkout has CRLF, and the function below is found by its
        // closing brace — so on CRLF the slice would run on past it and
        // count another file's `remove_dir_all`.
        let src = include_str!("managed.rs").replace("\r\n", "\n");
        let rebuild = src
            .split("fn rebuild_venv")
            .nth(1)
            .unwrap()
            .split("\n    }\n")
            .next()
            .unwrap();
        assert_eq!(
            rebuild.matches("remove_dir_all").count(),
            1,
            "only the venv is removed"
        );
        assert!(rebuild.contains("remove_dir_all(&venv_dir)"));
    }

    #[test]
    fn a_fresh_install_caches_under_igni() {
        let caches = scratch("fresh_cache");
        assert_eq!(
            ManagedRuntime::in_cache_dir(&caches),
            at(caches.join("igni"))
        );
        fs::remove_dir_all(&caches).unwrap();
    }

    #[test]
    fn an_install_from_before_the_rename_keeps_its_cache_where_it_is() {
        // Its venv records absolute paths: moving it would mean reinstalling.
        let caches = scratch("legacy_cache");
        fs::create_dir_all(caches.join("ember-code")).unwrap();
        assert_eq!(
            ManagedRuntime::in_cache_dir(&caches),
            at(caches.join("ember-code"))
        );
        fs::create_dir_all(caches.join("igni")).unwrap();
        assert_eq!(
            ManagedRuntime::in_cache_dir(&caches),
            at(caches.join("igni"))
        );
        fs::remove_dir_all(&caches).unwrap();
    }

    #[test]
    fn reset_wipes_the_cache() {
        let rt = at(scratch("reset"));
        fs::write(rt.uv().path(), b"").unwrap();
        fs::create_dir_all(rt.venv_dir().join("bin")).unwrap();
        fs::create_dir_all(rt.hf_home().join("hub")).unwrap();
        fs::create_dir_all(rt.root.join(super::super::node::NODE_DIR).join("node-v1-x").join("bin")).unwrap();
        fs::write(rt.marker().path(), b"{}").unwrap();
        rt.reset().unwrap();
        assert!(!rt.root.exists(), "an emptied cache directory is removed");
        rt.reset().expect("an absent cache is already reset");
    }

    #[test]
    fn reset_leaves_what_is_not_the_runtime() {
        // A per-user NSIS install shares `%LOCALAPPDATA%\igni` with the cache.
        let rt = at(scratch("reset_shared"));
        fs::write(rt.root.join("igni-app.exe"), b"MZ").unwrap();
        fs::write(rt.root.join("uninstall.exe"), b"MZ").unwrap();
        fs::write(rt.uv().path(), b"").unwrap();
        fs::create_dir_all(rt.venv_dir()).unwrap();
        rt.reset().unwrap();
        assert!(rt.root.join("igni-app.exe").exists(), "the installed app was deleted");
        assert!(rt.root.join("uninstall.exe").exists(), "the uninstaller was deleted");
        assert!(!rt.uv().path().exists() && !rt.venv_dir().exists());
        fs::remove_dir_all(&rt.root).unwrap();
    }
}
