// Ending the app a WebDriver session started, on Linux.
//
// Deleting the session does not quit the app the way a person does:
// WebKitWebDriver closes the web view, which leaves the app running without
// one, and then kills the app when it lets go of the session. Nothing says
// that has happened by the time the client has its answer. A driver killed
// before then never kills the app, and the app, alive, rightly keeps its
// backend.

import { execFileSync } from "node:child_process";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The running processes of the program `bin`. A zombie is not one: `ps`
 *  shows its name in brackets, not its command line. */
export function appProcesses(bin) {
  const out = execFileSync("ps", ["-axo", "pid=,args="], { encoding: "utf8" });
  return out
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
    .filter((m) => m && (m[2] === bin || m[2].startsWith(`${bin} `)))
    .map((m) => Number(m[1]));
}

/**
 * Delete the session (`quit`; none when it never started), and stop `driver`
 * only once `bin` is gone. An app the driver has not killed within `grace` ms
 * is killed here, the same end. Returns the pids that took.
 */
export async function endSession({ quit, driver, bin, grace = 10_000 }) {
  if (quit) await quit();
  const killed = await endApp(bin, quit ? grace : 0);
  driver.kill();
  return killed;
}

async function endApp(bin, grace) {
  const end = Date.now() + grace;
  let left = appProcesses(bin);
  while (left.length && Date.now() < end) {
    await sleep(100);
    left = appProcesses(bin);
  }
  for (const pid of left) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* gone since */
    }
  }
  return left;
}
