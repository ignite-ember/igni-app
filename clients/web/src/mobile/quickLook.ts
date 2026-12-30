/**
 * Quick Look for the phone's Files, in igni's iOS app. What the web view
 * cannot show, it hands to iOS's own viewer, as the Files app does: a
 * PDF (a PDF in a web view's frame draws nothing), an Office or iWork
 * file, an iPhone photo, a video or a recording. Images, markdown and
 * text keep the app's own viewer. Elsewhere (Android, a browser) none of
 * this applies and the shared viewer stands.
 *
 * The bytes come from the project (`read_file_bytes`, up to 10 MB) and
 * go to the native side (`IgniQuickLookPlugin.swift`), which shows them
 * and deletes its copy when the viewer closes.
 */
import { isIosApp } from "./mobileApp";

/** What Quick Look shows and the app's own viewer cannot. */
const QUICK_LOOK = new Set([
  // documents
  "pdf", "rtf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "key",
  // photos the web view cannot draw
  "heic", "heif", "tif", "tiff",
  // video and sound
  "mp4", "mov", "m4v", "mp3", "m4a", "wav", "aac", "aif", "aiff", "caf",
  // 3D
  "usdz",
]);

function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
}

/** Whether the file at `path` opens in Quick Look here. */
export function quickLooks(path: string, w: Window = window): boolean {
  return QUICK_LOOK.has(extensionOf(path)) && isIosApp(w);
}

interface QuickLookPlugin {
  preview(options: { name: string; data: string }): Promise<void>;
}

/** Boxed, as the widgets' plugin is: a Capacitor plugin answers `then`. */
let plugin: Promise<{ quickLook: QuickLookPlugin }> | null = null;
function quickLookPlugin(): Promise<{ quickLook: QuickLookPlugin }> {
  plugin ??= import("@capacitor/core").then(({ registerPlugin }) => ({
    quickLook: registerPlugin<QuickLookPlugin>("IgniQuickLook"),
  }));
  return plugin;
}

/** Show the project file at `path`, read as `data` (base64), in Quick
 *  Look; settles when the person closes it. */
export async function showInQuickLook(path: string, data: string): Promise<void> {
  const { quickLook } = await quickLookPlugin();
  await quickLook.preview({ name: path.slice(path.lastIndexOf("/") + 1), data });
}

/** A file's size as the Files app writes it: 980 bytes, 12 KB, 5.8 MB. */
export function fileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  const mb = bytes / 1_000_000;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
