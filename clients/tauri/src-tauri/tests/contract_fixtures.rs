//! The capacity contract's fixtures (igni-sdk `contracts/fleet-queue/`,
//! plan §C0) are copied here unchanged; `tests/data/contract/contract.lock`
//! pins each copy's sha256. A copy that differs from the canonical file by
//! a single byte fails here, without any network: updating a copy means
//! updating the lock in the same change.

use std::collections::BTreeSet;
use std::path::PathBuf;

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/data/contract")
}

/// The lock's `(sha256, file)` lines; comments and `sdk_commit=` aside.
fn locked() -> Vec<(String, String)> {
    let lock = std::fs::read_to_string(dir().join("contract.lock")).expect("contract.lock");
    assert!(
        lock.lines().any(|l| l.starts_with("sdk_commit=")),
        "the lock names the igni-sdk commit it copies"
    );
    lock.lines()
        .filter(|l| !l.starts_with('#') && !l.starts_with("sdk_commit=") && !l.trim().is_empty())
        .map(|l| {
            let (sha, file) = l
                .split_once("  ")
                .unwrap_or_else(|| panic!("not `<sha256>  <file>`: {l}"));
            (sha.to_string(), file.to_string())
        })
        .collect()
}

fn sha256_hex(bytes: &[u8]) -> String {
    ring::digest::digest(&ring::digest::SHA256, bytes)
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[test]
fn the_contract_fixtures_match_the_sdk() {
    let locked = locked();
    for (sha, file) in &locked {
        let bytes = std::fs::read(dir().join(file)).unwrap_or_else(|e| panic!("{file}: {e}"));
        assert_eq!(
            &sha256_hex(&bytes),
            sha,
            "{file} differs from the igni-sdk copy contract.lock pins"
        );
    }
    let on_disk: BTreeSet<String> = std::fs::read_dir(dir())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".json"))
        .collect();
    let in_lock: BTreeSet<String> = locked.into_iter().map(|(_, file)| file).collect();
    assert_eq!(
        on_disk, in_lock,
        "every copy is in the lock, and every locked file is here"
    );
}

#[test]
fn the_app_copies_what_it_receives() {
    let names: Vec<String> = locked().into_iter().map(|(_, file)| file).collect();
    for wanted in [
        "queued-frame.schema.json",
        "me-queued.schema.json",
        "busy-503.schema.json",
    ] {
        assert!(names.iter().any(|n| n == wanted), "{wanted} is copied");
    }
    for name in &names {
        assert!(
            ["queued-frame.", "me-queued.", "busy-503."]
                .iter()
                .any(|p| name.starts_with(p)),
            "{name}: the app copies only what it receives (README, who copies what)"
        );
    }
}
