//! The window's reach into this computer's files: the native folder
//! picker, opening a file in its app and revealing it in the file manager.
//!
//! A window on the cloud side has none of them: everything it shows is the
//! VM's, so a path it holds names a file there, not here. The shell checks
//! the calling window itself, rather than trusting the page to leave the
//! bridges alone, and the capability grants the page no direct way to the
//! dialog or opener plugins' file commands.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::cloud::controller::CloudController;
use crate::cloud::switchboard::WindowTarget;
use crate::windows::WindowManager;

/// What a cloud window is told when it asks for this computer's files.
pub(crate) const CLOUD_REFUSAL: &str =
    "On Cloud, igni works in your cloud workspace and does not open files on this computer.";

/// Whether a window is on the cloud side: its own URL says so, or the app
/// is (the side is app-wide, so a stale URL cannot reopen the door).
fn on_relay(url: Option<&tauri::Url>, target: Option<WindowTarget>) -> bool {
    let url_says = url.is_some_and(|u| u.query_pairs().any(|(k, v)| k == "side" && v == "cloud"));
    url_says || target == Some(WindowTarget::Relay)
}

/// `Err` with [`CLOUD_REFUSAL`] for a window on the cloud side.
fn refuse_on_cloud(window: &WebviewWindow) -> Result<(), String> {
    let target = window.app_handle().try_state::<CloudController>().map(|c| c.target());
    if on_relay(window.url().ok().as_ref(), target) {
        return Err(CLOUD_REFUSAL.to_string());
    }
    Ok(())
}

/// `path` resolved, when it is inside the home folder (the scope the
/// capability gave the opener before these commands replaced it).
fn inside_home(path: &str, home: &Path) -> Result<PathBuf, String> {
    let resolved = Path::new(path).canonicalize().map_err(|e| format!("{path}: {e}"))?;
    let home = home.canonicalize().unwrap_or_else(|_| home.to_path_buf());
    if resolved.starts_with(&home) {
        Ok(resolved)
    } else {
        Err(format!("{path} is outside your home folder"))
    }
}

fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_default()
}

/// The page's file references carry `:line` or `:start-end` after the
/// path (a code pill); the opener wants the file alone.
fn without_range(path: &str) -> &str {
    match path.rsplit_once(':') {
        Some((file, range)) if !file.is_empty() && !range.is_empty() && range.chars().all(|c| c.is_ascii_digit() || c == '-') => {
            file
        }
        _ => path,
    }
}

/// `window.__IGNI_PICK_DIR__`: the native folder picker, starting at
/// `start`. `None` when the person cancels or a picker is already up.
#[tauri::command]
pub(crate) async fn igni_pick_dir(app: AppHandle, window: WebviewWindow, start: Option<String>) -> Result<Option<String>, String> {
    refuse_on_cloud(&window)?;
    let Some(claim) = app.state::<WindowManager>().pick.try_claim() else {
        return Ok(None);
    };
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app.dialog().file().set_parent(&window);
    if let Some(start) = start.filter(|s| !s.is_empty()) {
        dialog = dialog.set_directory(start);
    }
    dialog.pick_folder(move |folder| {
        let _ = tx.send(folder.and_then(|f| f.into_path().ok()));
    });
    let picked = rx.await.ok().flatten();
    drop(claim);
    Ok(picked.map(|p| p.to_string_lossy().into_owned()))
}

/// `__IGNI_HOST__.openFile`: the file in its app on this computer.
#[tauri::command]
pub(crate) fn igni_open_path(app: AppHandle, window: WebviewWindow, path: String) -> Result<(), String> {
    refuse_on_cloud(&window)?;
    let resolved = inside_home(without_range(&path), &home())?;
    app.opener().open_path(resolved.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// `__IGNI_HOST__.revealInFolder`: the file selected in the file manager.
#[tauri::command]
pub(crate) fn igni_reveal_in_folder(app: AppHandle, window: WebviewWindow, path: String) -> Result<(), String> {
    refuse_on_cloud(&window)?;
    let resolved = inside_home(without_range(&path), &home())?;
    app.opener().reveal_item_in_dir(resolved).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> tauri::Url {
        tauri::Url::parse(s).unwrap()
    }

    #[test]
    fn a_relay_window_is_refused_by_its_url_or_by_the_app_s_side() {
        let cloud = url("tauri://localhost/index.html?ws=x&side=cloud&backend=cloud-1");
        let local = url("tauri://localhost/index.html?ws=x&side=local&backend=local");
        assert!(on_relay(Some(&cloud), Some(WindowTarget::Local)));
        assert!(on_relay(Some(&local), Some(WindowTarget::Relay)), "the app is on the cloud");
        assert!(on_relay(None, Some(WindowTarget::Relay)));
        assert!(!on_relay(Some(&local), Some(WindowTarget::Local)));
        assert!(!on_relay(Some(&local), Some(WindowTarget::SignIn)), "the sign-in wall is this computer's");
        assert!(!on_relay(Some(&url("tauri://localhost/loading.html")), None));
    }

    #[test]
    fn the_refusal_says_why() {
        assert!(CLOUD_REFUSAL.contains("On Cloud"));
    }

    #[test]
    fn only_paths_inside_home_open() {
        let home = std::env::temp_dir().join(format!("igni-home-{}", std::process::id()));
        std::fs::create_dir_all(home.join("p")).unwrap();
        std::fs::write(home.join("p/a.txt"), "x").unwrap();
        assert!(inside_home(home.join("p/a.txt").to_str().unwrap(), &home).is_ok());
        assert!(inside_home(home.join("p/../p/a.txt").to_str().unwrap(), &home).is_ok());
        let outside = std::env::temp_dir();
        assert!(inside_home(outside.to_str().unwrap(), &home).is_err());
        assert!(inside_home(home.join("missing").to_str().unwrap(), &home).is_err());
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_line_range_is_dropped_before_opening() {
        assert_eq!(without_range("/h/a.rs:12"), "/h/a.rs");
        assert_eq!(without_range("/h/a.rs:12-30"), "/h/a.rs");
        assert_eq!(without_range("/h/a.rs"), "/h/a.rs");
        assert_eq!(without_range("C:\\h\\a.rs"), "C:\\h\\a.rs");
    }
}
