#!/usr/bin/env node
// Verifies a daemon-run panel conversation keeps the page takeover list:
// the daemon attributes a browser command written by its Agent turn to the local
// conversation session, the extension adopts the anchored tab under that session id, and
// the side panel shows the control card for the selected conversation.
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(import.meta.dirname, "..");
const dist = join(root, "packages", "extension", "dist");
const results = [];
const ok = (name, value, detail = "") => check(name, Boolean(value), detail, results);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fixture = `<!doctype html><html><head><meta charset="utf-8"><title>takeover fixture</title></head><body>
<h1>Takeover fixture</h1><button id="btn" type="button">Click</button>
<script>document.getElementById("btn").addEventListener("click", () => { window.__clicked = (window.__clicked ?? 0) + 1; });</script>
</body></html>`;
const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(fixture);
});
const port = await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

const commandId = `takeover-${Date.now()}`;
const sandbox = createSandbox({ root, prefix: "opensider-takeover-daemon-", dist });
const { tracePath } = sandbox;
const commandsDir = join(sandbox.workspace, "browser", "commands");
mkdirSync(commandsDir, { recursive: true });
const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, {
  dist,
  sandbox,
  env: {
    FAKE_MODES: "both",
    FAKE_OPTIONS: "none",
    FAKE_ACP_CHUNKS: "40",
    FAKE_ACP_CHUNK_MS: "200",
    FAKE_ACP_TRACE: tracePath,
    FAKE_ACP_TURN_FILE: join(sandbox.dir, "turn.txt"),
    FAKE_ACP_BROWSER_COMMAND_ID: commandId,
    NODE_OPTIONS: "",
  },
});

const traceEvents = () => {
  if (!existsSync(tracePath)) return [];
  return readFileSync(tracePath, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
};
const waitFor = async (test, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = await Promise.resolve().then(test).catch(() => undefined);
    if (hit) return hit;
    await sleep(200);
  }
  return undefined;
};

let panel;
let fixturePage;
try {
  const worker = await waitForWorker(context);
  const extensionId = new URL(worker.url()).host;
  let storageReady = false;
  for (let i = 0; i < 40 && !storageReady; i += 1) {
    storageReady = await worker.evaluate(() => Boolean(globalThis.chrome?.storage?.local)).catch(() => false);
    if (!storageReady) await sleep(250);
  }
  ok("the sandboxed extension is up", storageReady);

  const now = new Date().toISOString();
  await worker.evaluate((payload) => chrome.storage.local.set({ "opensider/state": payload }), {
    version: 1,
    savedAt: now,
    locale: "en",
    theme: "dark",
    selectedId: "daemon-takeover",
    selectedModelId: "",
    selectedModelByProvider: {},
    agentMode: "ask",
    selectedProviderId: "copilot",
    onboardingCompleted: true,
    sessionsOpen: false,
    sessionDrawerWidth: 248,
    sessions: [{ id: "daemon-takeover", title: "takeover", createdAt: now, updatedAt: now, messages: [], todos: [], artifacts: [] }],
  });

  fixturePage = await context.newPage();
  await fixturePage.goto(`http://127.0.0.1:${port}/`);
  panel = await context.newPage();
  await panel.setViewportSize({ width: 900, height: 640 });
  await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  await panel.locator('[contenteditable="true"]').waitFor({ state: "visible", timeout: 60_000 });
  ok(
    "the panel connected to the daemon runtime",
    await waitFor(async () => panel.getByRole("button", { name: /^Agent —/ }).count(), 60_000),
  );
  await fixturePage.bringToFront();
  await sleep(300);

  const composer = panel.locator('[contenteditable="true"]');
  await composer.click();
  await panel.keyboard.type("click the fixture button");
  await panel.keyboard.press("Enter");
  ok(
    "the daemon turn started",
    await waitFor(() => traceEvents().some((entry) => entry.event === "prompt"), 20_000),
  );
  ok(
    "the fake agent reported a browser command tool call",
    await waitFor(() => traceEvents().some((entry) => entry.event === "browser_command_tool" && entry.commandId === commandId), 10_000),
  );

  const fixtureTabId = await panel.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((tab) => (tab.url ?? "").includes("127.0.0.1"))?.id;
  });
  ok("the fixture tab exists", typeof fixtureTabId === "number", String(fixtureTabId));
  await worker.evaluate(
    (msg) => globalThis.__opensiderControl(msg),
    { type: "control.anchor", sessionId: "daemon-takeover", tabId: fixtureTabId },
  );

  writeFileSync(
    join(commandsDir, `${commandId}.json`),
    JSON.stringify({ id: commandId, method: "click", args: { selector: "#btn", tabId: fixtureTabId } }),
  );
  const clicked = await waitFor(
    () => fixturePage.evaluate(() => (window.__clicked ?? 0) > 0),
    15_000,
  );
  ok("the browser command reached the page", clicked);
  const entries = await worker.evaluate(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return (await globalThis.__opensiderControlState()).entries;
  });
  ok(
    "the tab control entry uses the conversation's session id",
    entries.some((entry) => entry.sessionId === "daemon-takeover" && entry.tabId === fixtureTabId),
    JSON.stringify(entries),
  );
  const banner = await waitFor(
    () => panel.evaluate(() => /In control of/.test(document.body.innerText)),
    10_000,
  );
  ok("the side panel shows the page takeover list", banner);
  ok(
    "the list names the held page",
    (await panel.evaluate(() => document.body.innerText)).includes("takeover fixture"),
  );
  ok(
    "the daemon turn finishes normally",
    await waitFor(() => traceEvents().find((entry) => entry.event === "end" && entry.stopReason === "end_turn"), 25_000),
  );
  const bannerGone = await waitFor(
    () => panel.evaluate(() => !/In control of/.test(document.body.innerText)),
    10_000,
  );
  ok("the takeover list clears when the turn ends", bannerGone);
  const after = await worker.evaluate(async () => (await globalThis.__opensiderControlState()).entries);
  ok("held tabs are parked when the turn ends", after.length === 0, JSON.stringify(after));
} catch (error) {
  ok("verification ran to completion", false, String(error?.message ?? error).slice(0, 240));
} finally {
  await panel?.close().catch(() => undefined);
  await fixturePage?.close().catch(() => undefined);
  await context.close().catch(() => undefined);
  server.close();
}

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
