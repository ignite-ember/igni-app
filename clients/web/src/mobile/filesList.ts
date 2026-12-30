/**
 * What igni mobile's Files (PhoneFiles) shows beside each row, worked out
 * from the project's file list alone: how many items a folder holds, what
 * kind of file a name is, and the folders down to one.
 */

import { browse, findFiles, parentDir, type FileEntry } from "../components/pages/files/fileTree";

/** A folder's last segment, or the project's name for its root. */
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** How many entries each folder holds directly, folders and files both;
 *  the project root is `""`. */
export function childCounts(paths: readonly string[], folders: readonly string[] = []): Map<string, number> {
  const kids = new Map<string, Set<string>>();
  const walk = (path: string) => {
    let parent = "";
    for (const name of path.split("/")) {
      if (!name) continue;
      let set = kids.get(parent);
      if (!set) kids.set(parent, (set = new Set()));
      set.add(name);
      parent = parent ? `${parent}/${name}` : name;
    }
  };
  for (const path of paths) walk(path);
  for (const folder of folders) walk(folder);
  const counts = new Map<string, number>();
  for (const [dir, set] of kids) counts.set(dir, set.size);
  return counts;
}

/** "1 item", "12 items", as iOS's Files writes it. */
export function itemsLabel(n: number): string {
  return n === 1 ? "1 item" : `${n} items`;
}

/** The folders from the root down to `dir`, the root (`""`) first. */
export function dirChain(dir: string): string[] {
  const chain = [""];
  let at = "";
  for (const name of dir.split("/")) {
    if (!name) continue;
    at = at ? `${at}/${name}` : name;
    chain.push(at);
  }
  return chain;
}

const KINDS: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", cts: "TypeScript",
  js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
  py: "Python", rb: "Ruby", go: "Go", rs: "Rust", java: "Java", kt: "Kotlin",
  swift: "Swift", c: "C", h: "C header", cpp: "C++", hpp: "C++ header", cs: "C#", php: "PHP",
  sh: "Shell script", bash: "Shell script", zsh: "Shell script",
  sql: "SQL", css: "CSS", scss: "Sass", less: "Less", html: "HTML", xml: "XML", vue: "Vue", svelte: "Svelte",
  json: "JSON", yaml: "YAML", yml: "YAML", toml: "TOML", ini: "Settings", cfg: "Settings", env: "Environment",
  md: "Markdown", mdx: "Markdown", txt: "Plain text", lock: "Lockfile", csv: "CSV",
  png: "PNG image", jpg: "JPEG image", jpeg: "JPEG image", gif: "GIF image", webp: "WebP image", svg: "SVG image",
  pdf: "PDF document", zip: "ZIP archive",
};

const NAMED: Record<string, string> = {
  dockerfile: "Container build", makefile: "Build script", license: "Licence", readme: "Read me",
};

/** A file's kind in words, for the line under its name. */
export function kindLabel(name: string): string {
  const lower = name.toLowerCase();
  if (NAMED[lower]) return NAMED[lower];
  // `.env.example`, `.gitignore`: a tool's settings, named for the tool.
  if (lower.startsWith(".")) return "Settings";
  const dot = lower.lastIndexOf(".");
  if (dot <= 0) return "Document";
  const ext = lower.slice(dot + 1);
  return KINDS[ext] ?? `${ext.toUpperCase()} file`;
}

/** The short tag drawn on a file's icon: its extension, at most four letters. */
export function extTag(name: string): string {
  if (name.startsWith(".")) return "";
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).slice(0, 4).toUpperCase();
}

/** The most rows a list draws: a folder this full is searched, not scrolled. */
/** The names the desktop's navigator marks as code rather than a plain
 *  file (FileNavigator's `CODE_LIKE`), so a file has the same icon in both. */
const CODE_LIKE = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rb", "go", "rs", "java", "kt", "c", "h", "cpp", "hpp",
  "cs", "php", "swift", "sh", "bash", "zsh", "sql", "css", "scss", "less", "html", "xml", "vue", "svelte",
  "json", "yaml", "yml", "toml", "ini", "cfg", "md", "mdx", "txt", "env", "lock", "makefile", "dockerfile",
]);

/** Whether `name` gets the code icon, as on the desktop. */
export function codeLike(name: string): boolean {
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : name.toLowerCase();
  return CODE_LIKE.has(ext);
}

export const ROW_LIMIT = 400;

/**
 * The rows of one folder screen. Without a search, the folder's own
 * folders and files; with one, every folder and file under it whose name
 * matches, folders first.
 */
export function folderRows(
  paths: readonly string[],
  folders: readonly string[],
  counts: ReadonlyMap<string, number>,
  dir: string,
  query: string,
): { rows: FileEntry[]; capped: boolean } {
  const term = query.trim();
  if (!term) {
    const all = browse(paths, dir, folders);
    return { rows: all.slice(0, ROW_LIMIT), capped: all.length > ROW_LIMIT };
  }
  const prefix = dir ? `${dir}/` : "";
  const t = term.toLowerCase();
  const dirs: FileEntry[] = [];
  for (const d of counts.keys()) {
    if (!d || (prefix && !d.startsWith(prefix))) continue;
    const name = baseName(d);
    if (name.toLowerCase().includes(t)) dirs.push({ name, path: d, kind: "dir" });
  }
  dirs.sort((a, b) => a.path.length - b.path.length || (a.path < b.path ? -1 : 1));
  // By name, as iOS's Files searches: a letter-by-letter match along the
  // whole path finds too much to read on a phone.
  const scoped = paths.filter((p) => (!prefix || p.startsWith(prefix)) && baseName(p).toLowerCase().includes(t));
  const files = findFiles(scoped, term, ROW_LIMIT);
  const rows = [...dirs.slice(0, 50), ...files.rows];
  return { rows: rows.slice(0, ROW_LIMIT), capped: files.capped || rows.length > ROW_LIMIT };
}

/** Where a search result lives, for the line under its name. */
export function locationLabel(path: string, rootTitle: string): string {
  const parent = parentDir(path);
  return parent ? parent.replace(/\//g, " › ") : rootTitle;
}
