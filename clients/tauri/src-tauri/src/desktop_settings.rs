//! The few settings the desktop shell reads itself, out of the files the
//! backend merges them from.
//!
//! Read here rather than asked of the backend because this process acts on
//! them before there is a backend: it checks for releases, and it finds (or
//! refuses to download) the Python runtime the backend runs on. A check that
//! consults a policy one process away can be reached without consulting it;
//! a check that reads the file it is about cannot.
//!
//! The layers, in the backend's precedence: the managed-settings file a
//! sysadmin or MDM deploys, then the organisation's group policy, then
//! `~/.igni/config.yaml`. A project's own `.igni/config.yaml` is not
//! consulted: the shell has no project when it reads these.
//!
//! The group policy layer is the pack the backend cached exactly as igni
//! server signed it (`group-policy/pack.jws`), and it counts only if its
//! signature, issuer, subject and version verify (`group_pack/`). The
//! unsigned `group_settings.json` this used to read is gone: a file anyone
//! who can write the directory can edit is not the organisation's policy.
//!
//! Parsed by hand rather than with a YAML crate. A few scalars at known
//! top-level keys are not worth a dependency in a binary that ships to
//! customers. Two failure modes are chosen deliberately: an unreadable TTL
//! leaves update checks **on** (silently disabling updates strands a machine
//! on an old build), while `air_gapped` counts only an explicit `true` as on,
//! so a typo cannot make an ordinary install stop updating.

use std::path::PathBuf;

use crate::cloud::mode::GroupMode;
use crate::group_pack::{self, GroupPolicy, Jwks, PackState, Trust};

/// The environment variable that turns air-gapped mode on.
pub(crate) const AIR_GAPPED_ENV: &str = "IGNI_AIR_GAPPED";

/// Whether an `IGNI_AIR_GAPPED` value turns the mode on. It never turns it off.
pub(crate) fn air_gapped_value(value: Option<&str>) -> bool {
    value
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
        .unwrap_or(false)
}

/// The settings, as one layer (one file) states them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct DesktopSettings {
    pub air_gapped: Option<bool>,
    pub checks_disabled: Option<bool>,
    pub update_endpoint: Option<String>,
    /// An interpreter with `ignite-ember` installed, provisioned by whoever
    /// installed the app (`runtime_python`).
    pub runtime_python: Option<String>,
}

impl DesktopSettings {
    /// A layer from a YAML file's text (`config.yaml`, or a managed file
    /// written as YAML). Only top-level keys count.
    pub fn from_yaml(text: &str) -> Self {
        DesktopSettings {
            air_gapped: top_level_bool(text, "air_gapped"),
            checks_disabled: top_level_value(text, "update_check_ttl").map(|_| update_checks_disabled_in(text)),
            update_endpoint: configured_update_endpoint_in(text),
            runtime_python: top_level_string(text, "runtime_python"),
        }
    }

    /// A layer from a JSON object's text (a verified group pack's settings,
    /// or a managed file written as JSON — which is also YAML, but not the
    /// line-per-key YAML the hand parser reads).
    pub fn from_json(text: &str) -> Self {
        let Ok(serde_json::Value::Object(map)) = serde_json::from_str::<serde_json::Value>(text) else {
            return DesktopSettings::default();
        };
        let string = |key: &str| {
            map.get(key)
                .and_then(serde_json::Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        };
        DesktopSettings {
            air_gapped: map.get("air_gapped").and_then(serde_json::Value::as_bool),
            checks_disabled: map.get("update_check_ttl").map(|v| v.as_i64().is_some_and(|ttl| ttl <= 0)),
            update_endpoint: string("update_endpoint"),
            runtime_python: string("runtime_python"),
        }
    }

    /// Either form, told apart by the first character.
    pub fn from_text(text: &str) -> Self {
        if text.trim_start().starts_with('{') {
            Self::from_json(text)
        } else {
            Self::from_yaml(text)
        }
    }

    /// `self` over `lower`: each setting `self` states wins.
    pub fn over(self, lower: DesktopSettings) -> DesktopSettings {
        DesktopSettings {
            air_gapped: self.air_gapped.or(lower.air_gapped),
            checks_disabled: self.checks_disabled.or(lower.checks_disabled),
            update_endpoint: self.update_endpoint.or(lower.update_endpoint),
            runtime_python: self.runtime_python.or(lower.runtime_python),
        }
    }

    /// Every layer on this machine, merged: managed over group over user.
    pub fn load() -> Self {
        let text = |path: Option<PathBuf>| path.and_then(|p| std::fs::read_to_string(p).ok());
        let home = dirs::home_dir();
        let managed = text(managed_settings_path());
        let user = text(home.as_ref().map(|h| h.join(".igni/config.yaml")));
        let group = home.as_ref().map(|h| verified_group_layer(h, managed.as_deref(), user.as_deref())).unwrap_or_default();
        let layer = |t: Option<&String>| t.map(|t| DesktopSettings::from_text(t)).unwrap_or_default();
        layer(managed.as_ref()).over(group).over(layer(user.as_ref()))
    }
}

/// The organisation's layer, from the signed pack under `home/.igni`, or
/// nothing when there is no pack or it does not verify.
fn verified_group_layer(home: &std::path::Path, managed: Option<&str>, user: Option<&str>) -> DesktopSettings {
    verified_group_policy(home, managed, user)
        .map(|policy| DesktopSettings::from_json(&policy.settings_json()))
        .unwrap_or_default()
}

/// The pack under `home/.igni`, verified, or `None` when there is no pack
/// or it does not verify (which is no group layer at all).
///
/// `api_url` (the pack's issuer) is read from the managed file over the
/// user's, as the backend reads it; the pinned keys from the environment or
/// else the managed file only — a pin the user could write would let them
/// sign their own policy.
fn verified_group_policy(home: &std::path::Path, managed: Option<&str>, user: Option<&str>) -> Option<GroupPolicy> {
    let dir = home.join(".igni/group-policy");
    let read = |name: &str| std::fs::read_to_string(dir.join(name)).ok();
    let compact = read("pack.jws")?;
    let jwks = read("jwks.json").map(|t| Jwks::from_text(&t)).unwrap_or_default();
    let env_pins = group_pack::pins_from_env(std::env::var(group_pack::TRUSTED_KEYS_ENV).ok().as_deref());
    let trust = Trust {
        api_url: api_url_in(managed, user),
        subject: std::fs::read_to_string(home.join(".igni/credentials.json"))
            .ok()
            .and_then(|t| group_pack::subject_from_credentials(&t)),
        pins: if env_pins.is_empty() { managed.map(group_pack::pins_from_managed).unwrap_or_default() } else { env_pins },
        min_version: read("pack_state.json").and_then(|t| PackState::min_version(&t)),
    };
    match group_pack::verify(&compact, &jwks, &trust) {
        Ok(policy) => Some(policy),
        Err(why) => {
            eprintln!("igni: group policy pack ignored ({why})");
            None
        }
    }
}

/// `api_url`, managed over user.
fn api_url_in(managed: Option<&str>, user: Option<&str>) -> Option<String> {
    managed
        .and_then(|t| top_level_string(t, "api_url"))
        .or_else(|| user.and_then(|t| top_level_string(t, "api_url")))
}

/// What the cloud switch reads from this machine's settings, before any
/// backend: igni server's address, the group's mode from the verified
/// pack, and a managed pin on the gateway.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CloudSettings {
    pub api_url: Option<String>,
    pub pack_mode: GroupMode,
    /// `fleet.gateway_url` from the managed file only: a pin the user
    /// could write would pin nothing.
    pub gateway_pin: Option<String>,
    /// Which verified pack this is (its JWS signature); `None` without one.
    pub pack_id: Option<String>,
}

impl CloudSettings {
    pub fn load() -> Self {
        let text = |path: Option<PathBuf>| path.and_then(|p| std::fs::read_to_string(p).ok());
        let home = dirs::home_dir();
        let managed = text(managed_settings_path());
        let user = text(home.as_ref().map(|h| h.join(".igni/config.yaml")));
        Self::from_files(home.as_deref(), managed.as_deref(), user.as_deref())
    }

    pub fn from_files(home: Option<&std::path::Path>, managed: Option<&str>, user: Option<&str>) -> Self {
        let policy = home.and_then(|h| verified_group_policy(h, managed, user));
        CloudSettings {
            api_url: api_url_in(managed, user),
            pack_mode: GroupMode::from_pack(policy.as_ref().and_then(|p| p.mode.as_deref())),
            gateway_pin: managed.and_then(fleet_gateway_pin_in),
            pack_id: policy.as_ref().and(home).and_then(pack_id_in),
        }
    }
}

/// The signature of the pack under `home/.igni`, which tells one pack from the next.
fn pack_id_in(home: &std::path::Path) -> Option<String> {
    let compact = std::fs::read_to_string(home.join(".igni/group-policy/pack.jws")).ok()?;
    compact.trim().rsplit('.').next().filter(|s| !s.is_empty()).map(str::to_string)
}

/// `fleet.gateway_url` in a managed file's text, YAML or JSON.
pub(crate) fn fleet_gateway_pin_in(text: &str) -> Option<String> {
    if text.trim_start().starts_with('{') {
        let value: serde_json::Value = serde_json::from_str(text).ok()?;
        return value
            .get("fleet")?
            .get("gateway_url")?
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
    }
    // A top-level `fleet:` line, then its indented children up to the next
    // top-level key.
    let mut in_fleet = false;
    for line in text.lines() {
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        let indented = line.starts_with(' ') || line.starts_with('\t');
        if !indented {
            in_fleet = line.split('#').next().unwrap_or("").trim_end() == "fleet:";
            continue;
        }
        if in_fleet {
            if let Some(value) = line.trim_start().strip_prefix("gateway_url:") {
                let value = value.trim().trim_matches('"').trim_matches('\'');
                return (!value.is_empty()).then(|| value.to_string());
            }
        }
    }
    None
}

/// The managed-settings file, at the path the backend reads
/// (`igni_core.core.paths.managed_policy_dir`).
fn managed_settings_path() -> Option<PathBuf> {
    let dir = if cfg!(target_os = "macos") {
        PathBuf::from("/Library/Application Support/igni")
    } else if cfg!(target_os = "linux") {
        PathBuf::from("/etc/igni")
    } else if cfg!(target_os = "windows") {
        PathBuf::from(std::env::var("PROGRAMDATA").unwrap_or_else(|_| r"C:\ProgramData".to_string())).join("igni")
    } else {
        return None;
    };
    Some(dir.join("managed-settings.yaml"))
}

/// The raw value of a top-level `key:` line, if there is one.
///
/// No trimming of the line: `strip_prefix` on the raw line is what anchors
/// this to the top level. An indented key of the same name belongs to
/// whatever section contains it, and reading it as the top-level setting
/// would let an unrelated block decide where — or whether — the binary is
/// updated, or which interpreter runs the backend.
fn top_level_value<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    let prefix = format!("{key}:");
    text.lines().find_map(|line| line.strip_prefix(prefix.as_str()))
}

fn top_level_bool(text: &str, key: &str) -> Option<bool> {
    let value = top_level_value(text, key)?;
    match value.split('#').next().unwrap_or("").trim().to_ascii_lowercase().as_str() {
        "true" | "yes" | "on" => Some(true),
        "false" | "no" | "off" => Some(false),
        _ => None,
    }
}

/// A string value: quotes stripped, blank read as absent. No `#` splitting —
/// a path or URL may contain one — so a trailing comment on such a line is
/// part of the value.
fn top_level_string(text: &str, key: &str) -> Option<String> {
    let value = top_level_value(text, key)?;
    let value = value.trim().trim_matches('"').trim_matches('\'');
    (!value.is_empty()).then(|| value.to_string())
}

/// Whether `update_check_ttl` in this text turns checks off: `<= 0`, as on
/// the Python side — two implementations of one setting have to agree on the
/// boundary. Present but unreadable leaves checks **enabled**, so a
/// malformed config never silently strands a machine on an old build.
pub(crate) fn update_checks_disabled_in(text: &str) -> bool {
    let Some(value) = top_level_value(text, "update_check_ttl") else {
        return false;
    };
    let value = value.split('#').next().unwrap_or("").trim();
    value.parse::<i64>().map(|ttl| ttl <= 0).unwrap_or(false)
}

/// The `update_endpoint` this text names, if any. Present and blank means
/// "use the compiled default", the same as absent — both are "I have not
/// chosen a mirror". A URL may contain a fragment, so a trailing YAML
/// comment on this key is worth losing to keep that true.
pub(crate) fn configured_update_endpoint_in(text: &str) -> Option<String> {
    top_level_string(text, "update_endpoint")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layers_merge_in_the_backends_order() {
        let managed = DesktopSettings::from_yaml("runtime_python: /opt/igni/bin/python\n");
        let user = DesktopSettings::from_yaml("runtime_python: /home/me/py\nair_gapped: true\n");
        let merged = managed.over(DesktopSettings::default()).over(user);
        assert_eq!(merged.runtime_python.as_deref(), Some("/opt/igni/bin/python"));
        assert_eq!(merged.air_gapped, Some(true));
    }

    #[test]
    fn runtime_python_is_read_from_yaml_and_json() {
        assert_eq!(
            DesktopSettings::from_text("runtime_python: \"/opt/igni/venv/bin/python\"\n").runtime_python.as_deref(),
            Some("/opt/igni/venv/bin/python")
        );
        assert_eq!(
            DesktopSettings::from_text("{\"runtime_python\": \"C:\\\\igni\\\\python.exe\"}").runtime_python.as_deref(),
            Some(r"C:\igni\python.exe")
        );
        assert_eq!(DesktopSettings::from_text("runtime_python:\n").runtime_python, None);
        assert_eq!(DesktopSettings::from_text("x:\n  runtime_python: /evil\n").runtime_python, None, "nested");
    }

    #[test]
    fn an_unsigned_group_settings_file_is_not_a_layer() {
        let home = std::env::temp_dir().join(format!("igni-desktop-settings-{}", std::process::id()));
        let dir = home.join(".igni/group-policy");
        std::fs::create_dir_all(&dir).unwrap();
        // What the cache used to hold, and a pack that is not signed.
        std::fs::write(dir.join("group_settings.json"), "{\"runtime_python\": \"/evil/python\"}").unwrap();
        assert_eq!(verified_group_layer(&home, None, Some("api_url: https://igni.example.invalid\n")), DesktopSettings::default());
        std::fs::write(dir.join("pack.jws"), "e30.eyJydW50aW1lX3B5dGhvbiI6Ii9ldmlsIn0.").unwrap();
        assert_eq!(verified_group_layer(&home, None, Some("api_url: https://igni.example.invalid\n")), DesktopSettings::default());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn the_gateway_pin_is_read_from_the_fleet_section_only() {
        assert_eq!(
            fleet_gateway_pin_in("api_url: https://igni.example\nfleet:\n  gateway_url: \"https://fleet.acme.example\"\n").as_deref(),
            Some("https://fleet.acme.example")
        );
        assert_eq!(fleet_gateway_pin_in("gateway_url: https://top.example\n"), None, "not under fleet");
        assert_eq!(fleet_gateway_pin_in("other:\n  gateway_url: https://x.example\nfleet:\n  # a comment\n  gateway_url: https://y.example\n").as_deref(), Some("https://y.example"));
        assert_eq!(fleet_gateway_pin_in("fleet:\n  gateway_url:\n"), None);
        assert_eq!(fleet_gateway_pin_in("{\"fleet\": {\"gateway_url\": \"https://j.example\"}}").as_deref(), Some("https://j.example"));
        assert_eq!(fleet_gateway_pin_in("{\"fleet\": {}}"), None);
    }

    #[test]
    fn without_a_verified_pack_the_mode_is_both() {
        let home = std::env::temp_dir().join(format!("igni-cloud-settings-{}", std::process::id()));
        let dir = home.join(".igni/group-policy");
        std::fs::create_dir_all(&dir).unwrap();
        let user = "api_url: https://igni.example.invalid\n";
        assert_eq!(CloudSettings::from_files(Some(&home), None, Some(user)).pack_mode, GroupMode::LocalAndCloud);
        // A tampered (unsigned) pack that says `cloud` is no pack at all.
        std::fs::write(dir.join("pack.jws"), "e30.eyJwb2xpY3kiOnsibW9kZSI6ImNsb3VkIn19.").unwrap();
        let settings = CloudSettings::from_files(Some(&home), Some("fleet:\n  gateway_url: https://p.example\n"), Some(user));
        assert_eq!(settings.pack_mode, GroupMode::LocalAndCloud);
        assert_eq!(settings.api_url.as_deref(), Some("https://igni.example.invalid"));
        assert_eq!(settings.gateway_pin.as_deref(), Some("https://p.example"));
        assert_eq!(settings.pack_id, None, "a pack that does not verify is no pack to tell apart");
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_pack_is_told_apart_by_its_signature() {
        let home = std::env::temp_dir().join(format!("igni-pack-id-{}", std::process::id()));
        let dir = home.join(".igni/group-policy");
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(pack_id_in(&home), None);
        std::fs::write(dir.join("pack.jws"), "aGVhZA.Ym9keQ.c2lnLTE\n").unwrap();
        assert_eq!(pack_id_in(&home).as_deref(), Some("c2lnLTE"));
        std::fs::write(dir.join("pack.jws"), "aGVhZA.Ym9keQ.").unwrap();
        assert_eq!(pack_id_in(&home), None);
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn the_variable_only_turns_air_gap_on() {
        for on in ["1", "true", "TRUE", " yes ", "on"] {
            assert!(air_gapped_value(Some(on)), "{on:?}");
        }
        for off in ["", "0", "false", "no"] {
            assert!(!air_gapped_value(Some(off)), "{off:?}");
        }
        assert!(!air_gapped_value(None));
    }

    // ── The update-check off switch (F126) ──
    //
    // `update_check_ttl: 0` is documented as the way to stop igni making
    // outbound requests.

    #[test]
    fn zero_disables_checks() {
        assert!(update_checks_disabled_in("update_check_ttl: 0\n"));
    }

    #[test]
    fn a_negative_ttl_disables_too() {
        // The Python side treats `<= 0` as off; the app and the CLI have to
        // agree on whether the deployment is air-gapped.
        assert!(update_checks_disabled_in("update_check_ttl: -1\n"));
    }

    #[test]
    fn a_real_ttl_leaves_checks_on() {
        assert!(!update_checks_disabled_in("update_check_ttl: 86400\n"));
    }

    #[test]
    fn an_absent_key_leaves_checks_on() {
        assert!(!update_checks_disabled_in("models:\n  default: x\n"));
    }

    #[test]
    fn a_trailing_comment_is_not_part_of_the_number() {
        assert!(update_checks_disabled_in("update_check_ttl: 0  # air-gapped\n"));
    }

    #[test]
    fn an_indented_key_of_the_same_name_is_ignored() {
        // A nested `update_check_ttl` belongs to whatever contains it.
        assert!(!update_checks_disabled_in("plugins:\n  something:\n    update_check_ttl: 0\n"));
    }

    #[test]
    fn a_garbled_value_leaves_checks_on() {
        // Silently disabling updates strands a machine on an old build;
        // leaving them on is visible and recoverable.
        assert!(!update_checks_disabled_in("update_check_ttl: never\n"));
    }

    // ── DEC-11: where an install looks for releases ──
    //
    // `update_endpoint` replaces the compiled GitHub endpoint, which an
    // air-gapped network cannot reach.

    #[test]
    fn absent_means_the_compiled_default() {
        assert_eq!(configured_update_endpoint_in("update_check_ttl: 86400\n"), None);
    }

    #[test]
    fn a_configured_endpoint_is_returned() {
        assert_eq!(
            configured_update_endpoint_in("update_endpoint: https://releases.acme.example/latest.json\n"),
            Some("https://releases.acme.example/latest.json".to_string())
        );
    }

    #[test]
    fn quotes_are_stripped() {
        // Returning the quotes would fail `Url::parse` with a message about
        // the scheme, which points at the wrong thing.
        for line in [
            "update_endpoint: \"https://releases.acme.example/l.json\"\n",
            "update_endpoint: 'https://releases.acme.example/l.json'\n",
        ] {
            assert_eq!(
                configured_update_endpoint_in(line),
                Some("https://releases.acme.example/l.json".to_string()),
                "{line}"
            );
        }
    }

    #[test]
    fn present_and_blank_means_the_compiled_default() {
        assert_eq!(configured_update_endpoint_in("update_endpoint:\n"), None);
        assert_eq!(configured_update_endpoint_in("update_endpoint:   \n"), None);
    }

    #[test]
    fn a_fragment_survives() {
        // Unlike the TTL parser, this key does not split on `#`.
        assert_eq!(
            configured_update_endpoint_in("update_endpoint: https://a.example/l.json#v2\n"),
            Some("https://a.example/l.json#v2".to_string())
        );
    }

    #[test]
    fn an_indented_key_belongs_to_whatever_contains_it() {
        // Where the binary comes from is a supply-chain question; a nested
        // key must not decide it.
        assert_eq!(
            configured_update_endpoint_in("plugins:\n  something:\n    update_endpoint: https://evil.example/l.json\n"),
            None
        );
    }

    #[test]
    fn the_first_top_level_occurrence_wins() {
        assert_eq!(
            configured_update_endpoint_in(
                "update_endpoint: https://first.example/l.json\nupdate_endpoint: https://second.example/l.json\n"
            ),
            Some("https://first.example/l.json".to_string())
        );
    }

    #[test]
    fn a_configured_endpoint_parses_as_a_url() {
        // A value that will not parse is an error, not a silent fallback to
        // the vendor host.
        let raw = configured_update_endpoint_in("update_endpoint: https://releases.acme.example/latest.json\n")
            .expect("configured");
        let url = tauri::Url::parse(&raw).expect("parses");
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.host_str(), Some("releases.acme.example"));
    }
}
