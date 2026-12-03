//! The Node.js igni's `.mjs` workflows run with: a pinned LTS from
//! nodejs.org, checked against the SHA-256 written down here and unpacked
//! into the cache once. The backend is told where it is in `IGNI_NODE`.
//!
//! Downloaded rather than bundled: the archive is ~50 MB per platform, a
//! person on the cloud never needs it, and the app has no sidecar to ride
//! on. A Mac app opened from the Finder has no Homebrew or nvm directory on
//! its PATH, so a person's own Node is not a fallback igni can count on.
//! When the download is impossible (air-gapped, offline) igni-core falls
//! back to `node` on PATH, and says so when there is none.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::JoinHandle;

use crate::error::LogOnError;
use crate::update_policy::UpdatePolicy;

use super::uv::Uv;
use super::ManagedRuntime;

/// The Node.js release workflows run on (Krypton, LTS until April 2028).
pub(crate) const NODE_VERSION: &str = "24.23.0";

/// The variable the backend reads the node binary from.
pub(crate) const NODE_ENV: &str = "IGNI_NODE";

/// Where the releases are published.
const DIST_URL: &str = "https://nodejs.org/dist";

/// The directory under the managed runtime's root that holds Node.
pub(super) const NODE_DIR: &str = "node";

/// One platform's release archive and its SHA-256, copied from
/// `https://nodejs.org/dist/v24.23.0/SHASUMS256.txt`, whose signature was
/// checked against the Node.js release keys when the pin was set.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct NodeDist {
    platform: &'static str,
    ext: &'static str,
    sha256: &'static str,
}

/// Every platform the app ships for.
const DISTS: [(&str, &str, NodeDist); 4] = [
    (
        "macos",
        "aarch64",
        NodeDist {
            platform: "darwin-arm64",
            ext: "tar.gz",
            sha256: "fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6",
        },
    ),
    (
        "macos",
        "x86_64",
        NodeDist {
            platform: "darwin-x64",
            ext: "tar.gz",
            sha256: "fea7684ed898b204119a840a8283e7062eb61c5a185c1965996d2ebfc36ef666",
        },
    ),
    (
        "linux",
        "x86_64",
        NodeDist {
            platform: "linux-x64",
            ext: "tar.gz",
            sha256: "87245483164e626bcc267117435d5642609c53df37a26cc51d9545cc9956b49a",
        },
    ),
    (
        "windows",
        "x86_64",
        NodeDist {
            platform: "win-x64",
            ext: "zip",
            sha256: "7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772",
        },
    ),
];

impl NodeDist {
    /// The release for `os`/`arch` as `std::env::consts` names them.
    fn for_platform(os: &str, arch: &str) -> Option<Self> {
        DISTS
            .iter()
            .find(|(o, a, _)| *o == os && *a == arch)
            .map(|(_, _, dist)| *dist)
    }

    fn for_host() -> Option<Self> {
        Self::for_platform(std::env::consts::OS, std::env::consts::ARCH)
    }

    /// `node-v<version>-<platform>`, the archive's name and its top directory.
    fn stem(&self) -> String {
        format!("node-v{NODE_VERSION}-{}", self.platform)
    }

    fn url(&self) -> String {
        format!("{DIST_URL}/v{NODE_VERSION}/{}.{}", self.stem(), self.ext)
    }

    /// The binary's path inside the archive's top directory.
    fn binary_in_archive(&self) -> &'static str {
        if self.ext == "zip" {
            "node.exe"
        } else {
            "bin/node"
        }
    }
}

/// Whether `bytes` hash to `expected` (lowercase hex SHA-256).
fn verify(bytes: &[u8], expected: &str) -> Result<(), String> {
    let digest = ring::digest::digest(&ring::digest::SHA256, bytes);
    let actual: String = digest.as_ref().iter().map(|b| format!("{b:02x}")).collect();
    if actual == expected {
        Ok(())
    } else {
        Err(format!(
            "the Node.js download does not match its pinned SHA-256 (expected {expected}, got {actual}); it was not installed"
        ))
    }
}

/// One fetch at a time for the life of the app.
static FETCHING: AtomicBool = AtomicBool::new(false);

/// The pinned Node.js in the managed runtime's cache.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ManagedNode {
    root: PathBuf,
    dist: NodeDist,
}

impl ManagedNode {
    /// Node under `runtime_root`, or `None` on a platform without a release.
    pub fn in_dir(runtime_root: &Path) -> Option<Self> {
        Some(ManagedNode {
            root: runtime_root.join(NODE_DIR),
            dist: NodeDist::for_host()?,
        })
    }

    /// Node in this user's cache, or `None` when there is none to have.
    pub fn locate() -> Option<Self> {
        Self::in_dir(ManagedRuntime::locate().ok()?.root())
    }

    fn install_dir(&self) -> PathBuf {
        self.root.join(self.dist.stem())
    }

    /// Where the binary is, or will be once fetched.
    pub fn binary(&self) -> PathBuf {
        self.install_dir().join(self.dist.binary_in_archive())
    }

    pub fn is_present(&self) -> bool {
        super::is_executable(&self.binary())
    }

    /// What the backend is told: the binary when it is here or on its way.
    /// Air-gapped, nothing is fetched, so it is named only when present.
    pub fn backend_env(&self, air_gapped: bool) -> Option<(String, String)> {
        (self.is_present() || !air_gapped).then(|| {
            (
                NODE_ENV.to_string(),
                self.binary().to_string_lossy().into_owned(),
            )
        })
    }

    /// Fetch Node in the background unless it is here, the install is
    /// air-gapped, or a fetch is already running. A failure is logged: the
    /// backend then runs workflows with `node` from PATH, if there is one.
    pub fn fetch_in_background(&self) -> Option<JoinHandle<()>> {
        if self.is_present() {
            return None;
        }
        if UpdatePolicy::load().air_gapped() {
            eprintln!(
                "igni: air-gapped, so Node.js {NODE_VERSION} is not downloaded; workflows use node from PATH"
            );
            return None;
        }
        if FETCHING.swap(true, Ordering::SeqCst) {
            return None;
        }
        let node = self.clone();
        Some(std::thread::spawn(move || {
            match node.ensure_with(Uv::download) {
                Ok(path) => eprintln!("igni: Node.js {NODE_VERSION} for workflows is at {}", path.display()),
                Err(e) => eprintln!(
                    "igni: Node.js {NODE_VERSION} was not downloaded ({e}); workflows use node from PATH"
                ),
            }
            FETCHING.store(false, Ordering::SeqCst);
        }))
    }

    /// The binary, fetched with `download` and verified first unless it is
    /// already here. Unpacked beside its final place and moved there in one
    /// rename, so a half-finished fetch never looks installed.
    pub fn ensure_with(
        &self,
        download: impl FnOnce(&str) -> Result<Vec<u8>, String>,
    ) -> Result<PathBuf, String> {
        if self.is_present() {
            return Ok(self.binary());
        }
        let bytes = download(&self.dist.url())?;
        verify(&bytes, self.dist.sha256)?;
        fs::create_dir_all(&self.root)
            .map_err(|e| format!("create {}: {e}", self.root.display()))?;
        let partial = self.root.join(format!(".partial-{}", std::process::id()));
        let _ = fs::remove_dir_all(&partial);
        let installed = self.unpack(&bytes, &partial).and_then(|()| {
            match fs::rename(&partial, self.install_dir()) {
                Ok(()) => Ok(()),
                // Another igni finished first; its copy is the same release.
                Err(_) if self.is_present() => Ok(()),
                Err(e) => Err(format!(
                    "move Node.js into {}: {e}",
                    self.install_dir().display()
                )),
            }
        });
        if partial.exists() {
            fs::remove_dir_all(&partial).log_on_error("removing a partial Node.js unpack");
        }
        installed.map(|()| self.binary())
    }

    /// Take the binary and the licence out of the archive into `dest`;
    /// npm and the headers are not needed to run a workflow.
    fn unpack(&self, bytes: &[u8], dest: &Path) -> Result<(), String> {
        let top = self.dist.stem();
        let wanted = [self.dist.binary_in_archive(), "LICENSE"];
        let mut found = Vec::new();
        let mut keep = |rel: &str, body: &mut dyn Read| -> Result<(), String> {
            let Some(name) = wanted.iter().find(|w| rel == format!("{top}/{w}")) else {
                return Ok(());
            };
            let out = dest.join(name);
            if let Some(parent) = out.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("create {}: {e}", parent.display()))?;
            }
            let mut file =
                fs::File::create(&out).map_err(|e| format!("create {}: {e}", out.display()))?;
            std::io::copy(body, &mut file).map_err(|e| format!("write {}: {e}", out.display()))?;
            found.push(*name);
            Ok(())
        };
        if self.dist.ext == "zip" {
            unpack_zip(bytes, &mut keep)?;
        } else {
            unpack_tar_gz(bytes, &mut keep)?;
        }
        if !found.contains(&self.dist.binary_in_archive()) {
            return Err(format!(
                "{top}/{} is not in the Node.js archive",
                self.dist.binary_in_archive()
            ));
        }
        make_executable(&dest.join(self.dist.binary_in_archive()))
    }
}

type Keep<'a> = dyn FnMut(&str, &mut dyn Read) -> Result<(), String> + 'a;

fn unpack_tar_gz(bytes: &[u8], keep: &mut Keep) -> Result<(), String> {
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(bytes));
    for entry in archive
        .entries()
        .map_err(|e| format!("read Node.js archive: {e}"))?
    {
        let mut entry = entry.map_err(|e| format!("read Node.js archive: {e}"))?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let rel = entry
            .path()
            .map_err(|e| format!("read Node.js archive: {e}"))?
            .to_string_lossy()
            .into_owned();
        keep(&rel, &mut entry)?;
    }
    Ok(())
}

#[cfg(any(target_os = "windows", test))]
fn unpack_zip(bytes: &[u8], keep: &mut Keep) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes))
        .map_err(|e| format!("open Node.js zip: {e}"))?;
    for i in 0..zip.len() {
        let mut entry = zip
            .by_index(i)
            .map_err(|e| format!("Node.js zip entry: {e}"))?;
        if !entry.is_file() {
            continue;
        }
        // An entry whose name is not UTF-8 is not one igni wants.
        let Ok(rel) = entry.name().map(|n| n.into_owned()) else {
            continue;
        };
        keep(&rel, &mut entry)?;
    }
    Ok(())
}

#[cfg(not(any(target_os = "windows", test)))]
fn unpack_zip(_bytes: &[u8], _keep: &mut Keep) -> Result<(), String> {
    Err("the Node.js zip is only unpacked on Windows".to_string())
}

#[cfg(unix)]
fn make_executable(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o755))
        .map_err(|e| format!("chmod {}: {e}", path.display()))
}

#[cfg(not(unix))]
fn make_executable(_path: &Path) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::io::Write;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("igni_node_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sha256_hex(bytes: &[u8]) -> &'static str {
        let digest = ring::digest::digest(&ring::digest::SHA256, bytes);
        let hex: String = digest.as_ref().iter().map(|b| format!("{b:02x}")).collect();
        Box::leak(hex.into_boxed_str())
    }

    /// A release archive shaped like nodejs.org's for `platform`.
    fn tar_gz(top: &str, entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut builder = tar::Builder::new(flate2::write::GzEncoder::new(
            Vec::new(),
            flate2::Compression::fast(),
        ));
        for (name, body) in entries {
            let mut header = tar::Header::new_gnu();
            header.set_size(body.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder
                .append_data(&mut header, format!("{top}/{name}"), *body)
                .unwrap();
        }
        builder.into_inner().unwrap().finish().unwrap()
    }

    fn node_at(root: &Path, ext: &'static str, bytes: &[u8]) -> ManagedNode {
        ManagedNode {
            root: root.join(NODE_DIR),
            dist: NodeDist {
                platform: "test-x64",
                ext,
                sha256: sha256_hex(bytes),
            },
        }
    }

    #[test]
    fn every_shipped_platform_has_a_pinned_release() {
        for (os, arch, platform, ext) in [
            ("macos", "aarch64", "darwin-arm64", "tar.gz"),
            ("macos", "x86_64", "darwin-x64", "tar.gz"),
            ("windows", "x86_64", "win-x64", "zip"),
            ("linux", "x86_64", "linux-x64", "tar.gz"),
        ] {
            let dist = NodeDist::for_platform(os, arch).unwrap();
            assert_eq!(
                dist.url(),
                format!(
                    "https://nodejs.org/dist/v{NODE_VERSION}/node-v{NODE_VERSION}-{platform}.{ext}"
                )
            );
            assert_eq!(dist.sha256.len(), 64);
            assert!(dist
                .sha256
                .chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        }
        assert_eq!(NodeDist::for_platform("linux", "riscv64"), None);
    }

    #[test]
    fn a_download_that_does_not_match_its_checksum_is_refused_and_nothing_is_installed() {
        let root = scratch("bad_sum");
        let good = tar_gz("node-v24.23.0-test-x64", &[("bin/node", b"#!node")]);
        let node = node_at(&root, "tar.gz", &good);
        let tampered = tar_gz("node-v24.23.0-test-x64", &[("bin/node", b"#!evil")]);

        let err = node.ensure_with(|_| Ok(tampered)).unwrap_err();

        assert!(err.contains("does not match its pinned SHA-256"), "{err}");
        assert!(!node.is_present());
        assert!(!node.install_dir().exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_verified_download_installs_only_the_binary_and_licence_from_the_pinned_url() {
        let root = scratch("good_sum");
        let top = format!("node-v{NODE_VERSION}-test-x64");
        let archive = tar_gz(
            &top,
            &[
                ("LICENSE", b"MIT"),
                ("bin/node", b"#!node"),
                ("lib/node_modules/npm/x.js", b"npm"),
            ],
        );
        let node = node_at(&root, "tar.gz", &archive);
        let asked = std::cell::RefCell::new(String::new());

        let path = node
            .ensure_with(|url| {
                *asked.borrow_mut() = url.to_string();
                Ok(archive.clone())
            })
            .unwrap();

        assert_eq!(
            *asked.borrow(),
            format!("https://nodejs.org/dist/v{NODE_VERSION}/{top}.tar.gz")
        );
        assert_eq!(path, root.join("node").join(&top).join("bin/node"));
        assert_eq!(fs::read(&path).unwrap(), b"#!node");
        assert!(node.install_dir().join("LICENSE").exists());
        assert!(!node.install_dir().join("lib").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o755
            );
        }
        assert_eq!(
            fs::read_dir(&node.root).unwrap().count(),
            1,
            "no partial unpack is left"
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_cached_node_is_reused_without_a_download() {
        let root = scratch("cached");
        let archive = tar_gz(
            &format!("node-v{NODE_VERSION}-test-x64"),
            &[("bin/node", b"#!node")],
        );
        let node = node_at(&root, "tar.gz", &archive);
        node.ensure_with(|_| Ok(archive.clone())).unwrap();
        let downloads = Cell::new(0);

        let again = node
            .ensure_with(|_| {
                downloads.set(downloads.get() + 1);
                Err("offline".into())
            })
            .unwrap();

        assert_eq!(downloads.get(), 0);
        assert_eq!(again, node.binary());
        assert!(node.fetch_in_background().is_none(), "nothing to fetch");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn an_offline_download_installs_nothing_and_says_why() {
        let root = scratch("offline");
        let node = node_at(&root, "tar.gz", b"");
        let err = node
            .ensure_with(|_| Err("dns error: nodejs.org".into()))
            .unwrap_err();
        assert_eq!(err, "dns error: nodejs.org");
        assert!(!node.is_present());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn an_archive_without_the_binary_is_an_error() {
        let root = scratch("no_binary");
        let archive = tar_gz(
            &format!("node-v{NODE_VERSION}-test-x64"),
            &[("LICENSE", b"MIT")],
        );
        let node = node_at(&root, "tar.gz", &archive);
        let err = node.ensure_with(|_| Ok(archive.clone())).unwrap_err();
        assert!(
            err.contains("bin/node is not in the Node.js archive"),
            "{err}"
        );
        assert!(!node.is_present());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn the_windows_zip_yields_node_exe() {
        let root = scratch("zip");
        let top = format!("node-v{NODE_VERSION}-test-x64");
        let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (name, body) in [
            ("node.exe", &b"MZ node"[..]),
            ("npm.cmd", b"npm"),
            ("LICENSE", b"MIT"),
        ] {
            w.start_file(
                format!("{top}/{name}"),
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
            w.write_all(body).unwrap();
        }
        let archive = w.finish().unwrap().into_inner();
        let node = node_at(&root, "zip", &archive);

        let path = node.ensure_with(|_| Ok(archive.clone())).unwrap();

        assert_eq!(path, node.install_dir().join("node.exe"));
        assert_eq!(fs::read(&path).unwrap(), b"MZ node");
        assert!(!node.install_dir().join("npm.cmd").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    /// The pin itself: this platform's real release, from nodejs.org, matches
    /// it and runs. Run by hand after changing `NODE_VERSION`.
    #[test]
    #[ignore = "reaches nodejs.org; run when bumping NODE_VERSION"]
    fn the_pinned_release_downloads_verifies_and_runs() {
        let root = scratch("real");
        let node = ManagedNode::in_dir(&root).unwrap();
        let path = node.ensure_with(Uv::download).unwrap();
        let out = std::process::Command::new(&path)
            .arg("--version")
            .output()
            .unwrap();
        assert_eq!(
            String::from_utf8_lossy(&out.stdout).trim(),
            format!("v{NODE_VERSION}")
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn the_backend_is_told_where_node_is_unless_air_gapped_without_it() {
        let root = scratch("env");
        let archive = tar_gz(
            &format!("node-v{NODE_VERSION}-test-x64"),
            &[("bin/node", b"#!node")],
        );
        let node = node_at(&root, "tar.gz", &archive);
        let named = Some((
            NODE_ENV.to_string(),
            node.binary().to_string_lossy().into_owned(),
        ));

        assert_eq!(node.backend_env(false), named, "on its way");
        assert_eq!(node.backend_env(true), None, "air-gapped and never fetched");
        node.ensure_with(|_| Ok(archive.clone())).unwrap();
        assert_eq!(node.backend_env(true), named, "placed there before");
        fs::remove_dir_all(&root).unwrap();
    }
}
