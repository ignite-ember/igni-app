// The desktop suite must not stop the WebDriver before the app is gone
// (app-exit.mjs). Real processes: an "app", and a "driver" that, like
// WebKitWebDriver, answers the session's DELETE first and kills the app a
// moment later.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { appProcesses, endSession } from "./app-exit.mjs";

const skip = process.platform === "win32" && "the Windows suite starts and closes the app itself";

const DRIVER = `
const { spawn } = require("node:child_process");
const [bin, delay] = process.argv.slice(1);
const app = spawn(bin, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
const server = require("node:http").createServer((req, res) => {
  res.end("{}");
  if (Number(delay) >= 0) setTimeout(() => app.kill("SIGKILL"), Number(delay));
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
`;

/** An app under a driver that kills it `delay` ms after its answer; never, if negative. */
async function session(t, delay) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "igni-app-exit-"));
  const bin = path.join(dir, "igni-app");
  // A link, so the process is found by this test's own path and no other.
  fs.symlinkSync(process.execPath, bin);
  const driver = spawn(process.execPath, ["-e", DRIVER, bin, String(delay)], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => {
    driver.kill("SIGKILL");
    for (const pid of appProcesses(bin)) process.kill(pid, "SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const port = await new Promise((resolve) => driver.stdout.once("data", (c) => resolve(Number(c))));
  while (appProcesses(bin).length === 0) await new Promise((r) => setTimeout(r, 20));
  return { bin, driver, quit: () => fetch(`http://127.0.0.1:${port}/session/1`, { method: "DELETE" }) };
}

const settled = () => new Promise((r) => setTimeout(r, 800));

test("a driver stopped on its answer leaves the app running", { skip }, async (t) => {
  const { bin, driver, quit } = await session(t, 400);
  await quit();
  driver.kill("SIGKILL");
  await settled();
  assert.equal(appProcesses(bin).length, 1);
});

test("the app is gone before the driver is stopped", { skip }, async (t) => {
  const { bin, driver, quit } = await session(t, 400);
  const killed = await endSession({ quit, driver, bin });
  await settled();
  assert.deepEqual(killed, [], "the driver's own kill was waited for");
  assert.deepEqual(appProcesses(bin), []);
});

test("an app the driver never kills is killed, and named", { skip }, async (t) => {
  const { bin, driver, quit } = await session(t, -1);
  const [pid] = appProcesses(bin);
  assert.deepEqual(await endSession({ quit, driver, bin, grace: 300 }), [pid]);
  await settled();
  assert.deepEqual(appProcesses(bin), []);
});
