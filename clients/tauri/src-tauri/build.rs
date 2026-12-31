//! tauri-build, with the Windows application manifest linked into every
//! binary the crate makes rather than into the app's binary alone.
//!
//! The manifest declares Common Controls v6, the comctl32.dll that has
//! `TaskDialogIndirect` (tauri-runtime-wry's and muda's dialogs call it).
//! tauri-build's default puts it in the resource file, which embed-resource
//! links into bins only, so the lib's unit-test binary loads the system's
//! comctl32 v5, and once a test builds an `App` (the updater tests on
//! Tauri's mock runtime) Windows refuses to start it:
//! `0xc0000139, STATUS_ENTRYPOINT_NOT_FOUND`. Tauri's own crate does the
//! same for its tests (`embed_manifest_for_tests` in tauri's build.rs):
//! the linker embeds the manifest file itself, for every target. The app
//! gets the same manifest as before, by the linker instead of the .rc.

use std::path::Path;
use std::process::Command;

/// The Mac's dictation engine (`clients/apple`), as a static library. The
/// Swift runtime it needs is the system's own.
fn link_speech() {
    let apple = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apple");
    let out = std::env::var("OUT_DIR").expect("OUT_DIR");
    let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        _ => "x86_64",
    };
    let mut sources = Vec::new();
    for dir in ["Speech", "SpeechMac"] {
        let dir = apple.join(dir);
        println!("cargo:rerun-if-changed={}", dir.display());
        for entry in std::fs::read_dir(&dir).expect("clients/apple") {
            let path = entry.expect("clients/apple").path();
            if path.extension().is_some_and(|e| e == "swift") {
                sources.push(path);
            }
        }
    }
    sources.sort();
    let library = Path::new(&out).join("libigni_speech.a");
    let built = Command::new("xcrun")
        .args(["--sdk", "macosx", "swiftc", "-swift-version", "5", "-O"])
        .args(["-parse-as-library", "-emit-library", "-static", "-module-name", "IgniSpeech"])
        // tauri.conf.json's `minimumSystemVersion`.
        .args(["-target", &format!("{arch}-apple-macos26.0")])
        .arg("-o")
        .arg(&library)
        .args(&sources)
        .status()
        .expect("swiftc, from Xcode or its command line tools");
    assert!(built.success(), "the dictation engine in clients/apple did not build");
    println!("cargo:rustc-link-search=native={out}");
    println!("cargo:rustc-link-lib=static=igni_speech");
    println!("cargo:rustc-link-search=native=/usr/lib/swift");
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
}

fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        link_speech();
    }
    let msvc = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    let windows = if msvc {
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
        // The .rc keeps the icon and version info; the manifest is the
        // linker's, so the two cannot clash.
        tauri_build::WindowsAttributes::new_without_app_manifest()
    } else {
        tauri_build::WindowsAttributes::new()
    };
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to run tauri-build");
}
