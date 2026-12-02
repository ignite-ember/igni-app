
// WebView2 runs this script when the document is created, before it has
// an <html> element; touching ``document.documentElement`` then threw and
// stopped the whole script, so on Windows none of what follows existed:
// no host bridges and no menu listeners (desktop proof run 44822074202).
(function () {
  const stamp = () => {
    const html = document.documentElement;
    if (!html) return false;
    html.dataset.host = 'tauri';
    html.dataset.platform = '__PLATFORM__';
    return true;
  };
  if (!stamp()) {
    document.addEventListener('readystatechange', function again() {
      if (stamp()) document.removeEventListener('readystatechange', again);
    });
    document.addEventListener('DOMContentLoaded', stamp, { once: true });
  }
})();

// A window on the cloud side works in the VM's files, never this
// computer's: it gets no folder picker and no way to open or reveal a
// local file (the shell refuses those commands from it as well).
const onCloudSide = new URLSearchParams(window.location.search).get('side') === 'cloud';

if (!onCloudSide) {
  window.__IGNI_PICK_DIR__ = (start) =>
    window.__TAURI__.core.invoke('igni_pick_dir', { start: start || null });
}

function openExternalUrl(url) {
  return window.__TAURI__.core.invoke('plugin:opener|open_url', { url });
}

const localFiles = onCloudSide ? {} : {
  openFile: (path) => window.__TAURI__.core.invoke('igni_open_path', { path }),
  revealInFolder: (path) => window.__TAURI__.core.invoke('igni_reveal_in_folder', { path }),
};

window.__IGNI_HOST__ = Object.assign(window.__IGNI_HOST__ || {}, localFiles, {
  notify: (payload) => window.__TAURI__.core.invoke(
    'plugin:notification|notify',
    { options: { title: payload.title, body: payload.body || '' } }
  ),
  setAppTitle: (folder, org) => window.__TAURI__.core.invoke(
    'set_app_title', { folder, org }
  ),
  openUrl: openExternalUrl,
});

// Route http(s) and mailto links to the OS browser/mail client.
// Without this, anchor clicks navigate the whole WKWebView to the
// target URL (no top-level browser context exists), and
// ``window.open`` returns null — so links end up "opening inside
// the app". Intercept at the capture phase so we win against any
// React handlers, then hand off to the Tauri opener plugin.
(function () {
  function isExternal(href) {
    if (!href) return false;
    const lower = href.toLowerCase();
    return (
      lower.startsWith('http://') ||
      lower.startsWith('https://') ||
      lower.startsWith('mailto:') ||
      lower.startsWith('tel:')
    );
  }

  document.addEventListener(
    'click',
    (e) => {
      // Respect modifier-clicks the user may use to copy the link
      // address — let the default contextmenu / nothing-happens
      // behavior stand rather than firing the opener.
      if (e.defaultPrevented) return;
      if (e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        // Cmd/Ctrl-click still means "open in browser" for us;
        // there's no second window to route into. Fall through.
      }
      const path = e.composedPath ? e.composedPath() : [];
      let anchor = null;
      for (const node of path) {
        if (node && node.tagName === 'A' && node.href) {
          anchor = node;
          break;
        }
      }
      if (!anchor) {
        // Fallback for events whose composedPath is empty (rare).
        let n = e.target;
        while (n && n.tagName !== 'A') n = n.parentElement;
        if (n) anchor = n;
      }
      if (!anchor) return;
      const href = anchor.getAttribute('href') || anchor.href;
      if (!isExternal(href)) return;
      e.preventDefault();
      e.stopPropagation();
      openExternalUrl(href).catch((err) =>
        console.warn('[igni] open_url failed:', err)
      );
    },
    true
  );

  // ``window.open(url, …)`` is used by a few FE call sites
  // (update banner, install-CLI hint). In a Tauri webview the
  // default returns null and does nothing visible; route it to
  // the OS instead.
  const nativeOpen = window.open?.bind(window);
  window.open = function (url) {
    if (isExternal(url)) {
      openExternalUrl(url).catch((err) =>
        console.warn('[igni] window.open failed:', err)
      );
      return null;
    }
    return nativeOpen ? nativeOpen.apply(window, arguments) : null;
  };
})();

// Windows: the webview takes keystrokes before the window's menu sees
// them, so the menu's shortcuts (muda accelerators) never fire while the
// page has focus; Ctrl+N did nothing (desktop proof run 44881308306). The
// page catches the menu's own shortcuts and asks the shell to run them
// (``igni_menu_shortcut``). macOS and Linux deliver them to the menu.
(function () {
  if ('__PLATFORM__' !== 'win') return;
  document.addEventListener(
    'keydown',
    (e) => {
      let id = null;
      if (e.key === 'F11' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        id = 'toggle_fullscreen';
      } else if (e.ctrlKey && !e.altKey && !e.metaKey) {
        const key = (e.key || '').toLowerCase();
        if (key === 'n') id = e.shiftKey ? 'new_window' : 'new_chat';
        else if (key === 'q' && !e.shiftKey) id = 'quit_app';
      }
      if (!id) return;
      const invoke = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
      if (!invoke) return;
      e.preventDefault();
      e.stopPropagation();
      invoke('igni_menu_shortcut', { id }).catch((err) => console.warn('[igni] shortcut failed:', err));
    },
    true
  );
})();

// The shell sends menu, link and fullscreen events to one window
// (events.rs ``ShellEvent::target``). A global ``event.listen`` hears
// events sent to every window, so each window listens on its own.
function listenHere(name, handler) {
  const ww = window.__TAURI__.webviewWindow;
  const here = ww && ww.getCurrentWebviewWindow ? ww.getCurrentWebviewWindow() : null;
  return here ? here.listen(name, handler) : window.__TAURI__.event.listen(name, handler);
}

// Run ``cb`` once Tauri's global API is there. On Windows this script
// can run before ``window.__TAURI__`` is set, and a check made once at
// load then registered nothing: New Chat, Check for Updates and igni://
// links never reached the page (desktop proof run 44810142993).
function whenTauriEvents(cb) {
  const ready = () => window.__TAURI__ && window.__TAURI__.event && window.__TAURI__.webviewWindow;
  if (ready()) {
    cb();
    return;
  }
  const tries = setInterval(() => {
    if (ready()) {
      clearInterval(tries);
      cb();
    }
  }, 20);
}

whenTauriEvents(() => {
  // The cloud switch's side and state (cloud/switchboard.rs) is the app's,
  // not one window's: it is broadcast, so it is heard globally.
  window.__TAURI__.event.listen('igni-backend-state', (e) => {
    window.dispatchEvent(new CustomEvent('igni-host', {
      detail: { type: 'igni:backend-state', payload: e && e.payload }
    }));
  });
  listenHere('igni-menu', (e) => {
    const id = e && e.payload;
    if (typeof id !== 'string') return;
    window.dispatchEvent(new CustomEvent('igni-host', {
      detail: { type: 'igni:menu', payload: { id } }
    }));
  });
  // An igni:// link is waiting for this window (deep_link.rs); the web
  // UI takes it with ``igni_take_open_link``.
  listenHere('igni-open-link', () => {
    window.dispatchEvent(new CustomEvent('igni-host', {
      detail: { type: 'igni:open-link' }
    }));
  });
  // Mirror native fullscreen state into a ``data-fullscreen`` attr
  // on ``<html>`` so CSS can collapse the header gutter when the
  // OS hides our traffic-light cluster behind the slide-down panel.
  listenHere('igni-fullscreen', (e) => {
    const on = !!(e && e.payload);
    if (document.documentElement) document.documentElement.dataset.fullscreen = on ? 'true' : 'false';
  });
});

// Fullscreen-state mirror. Calls a custom Rust command that reads
// ``NSWindow.styleMask`` — the source of truth — and stamps the
// result onto ``<html data-fullscreen="true|false">``. Polls on
// every resize + every 300 ms so the attribute tracks ⌃⌘F toggles.
// Waits for ``window.__TAURI__`` to be populated (Tauri sets it up
// before init scripts run on modern versions, but the wait keeps
// us safe across versions).
(function () {
  function waitForInvoke(cb) {
    const tries = setInterval(() => {
      const i = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
      if (i) {
        clearInterval(tries);
        cb(i);
      }
    }, 30);
  }
  waitForInvoke((invoke) => {
    console.log('[igni] fullscreen-detection wired');
    const sync = async () => {
      try {
        const fs = await invoke('igni_is_fullscreen');
        if (!document.documentElement) return;
        const prev = document.documentElement.dataset.fullscreen === 'true';
        if (!!fs !== prev) {
          document.documentElement.dataset.fullscreen = fs ? 'true' : 'false';
          console.log('[igni] fullscreen ->', fs);
        }
      } catch (e) {
        console.warn('[igni] igni_is_fullscreen failed:', e);
      }
    };
    sync();
    window.addEventListener('resize', sync);
    setInterval(sync, 300);
  });
})();
