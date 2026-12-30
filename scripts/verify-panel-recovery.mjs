#!/usr/bin/env node
// Verifies that switching/refreshing the side panel never strands a running turn:
//   refresh mid-turn  -> full streamed content + running state restored, later chunks continue
//   detach mid-turn   -> popup restores the turn, keeps streaming, never cancels the agent
//   draft             -> unsent composer text survives refresh and panel handoff
//   finished turn     -> reopening shortly after completion still shows the whole turn
//
//   HEADLESS=1 node scripts/verify-panel-recovery.mjs
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(import.meta.dirname, "..");
const dist = join(root, "packages", "extension", "dist");
const CHUNKS = 30;
const CHUNK_MS = 250;
const results = [];
const ok = (name, value, detail) => check(name, value, detail, results);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const sandbox = createSandbox({ root, prefix: "opensider-panel-recovery-", dist });
const { tracePath } = sandbox;
const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, {
  dist,
  sandbox,
  env: {
    FAKE_ACP_CHUNKS: String(CHUNKS),
    FAKE_ACP_CHUNK_MS: String(CHUNK_MS),
    FAKE_ACP_TRACE: tracePath,
    FAKE_ACP_TURN_FILE: join(sandbox.dir, "turn.txt"),
    FAKE_MODES: "none",
    FAKE_OPTIONS: "none",
  },
});

const traceEvents = () => {
  if (!existsSync(tracePath)) return [];
  return readFileSync(tracePath, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
};
const waitTrace = async (test, timeoutMs = 25_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = traceEvents().findLast(test);
    if (found) return found;
    await sleep(200);
  }
  return undefined;
};
const bodyText = (panel) => panel.evaluate(() => document.body.innerText);
const chunksSeen = async (panel, label) => {
  const text = await bodyText(panel);
  return [...text.matchAll(new RegExp(`T${label}\\.(\\d+)`, "g"))].map((match) => Number(match[1]));
};
const isRunning = async (panel) => (await panel.locator('button[aria-label="Stop"]').count()) > 0;
const waitRunning = (panel, timeout = 20_000) =>
  panel
    .locator('button[aria-label="Stop"]')
    .waitFor({ state: "visible", timeout })
    .then(() => true)
    .catch(() => false);
const waitPageText = async (page, timeout = 20_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if ((await bodyText(page)).trim().length > 0) return true;
    } catch {
      // the page may still be navigating
    }
    await sleep(100);
  }
  return false;
};
// Popups created by chrome.windows.create do not inherit Playwright's bypassCSP, so
// waitForFunction's page-world eval is rejected by the extension CSP. Poll from Node instead.
const waitBody = async (panel, needle, timeout = 25_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if ((await bodyText(panel)).includes(needle)) return true;
    } catch {
      // the popup may still be navigating or closing
    }
    await sleep(100);
  }
  return false;
};
const draftText = (panel) => panel.locator('[contenteditable="true"]').innerText();

let panel;
let popup;
let nextPanel;
try {
  const worker = await waitForWorker(context);
  const extensionId = new URL(worker.url()).host;
  ok("extension service worker started", Boolean(extensionId));

  let storageReady = false;
  for (let i = 0; i < 40 && !storageReady; i += 1) {
    storageReady = await worker.evaluate(() => Boolean(globalThis.chrome?.storage?.local)).catch(() => false);
    if (!storageReady) await sleep(250);
  }
  const now = new Date().toISOString();
  await worker.evaluate((payload) => chrome.storage.local.set({ "opensider/state": payload }), {
    version: 1,
    savedAt: now,
    locale: "en",
    theme: "dark",
    selectedId: "bg-1",
    selectedModelId: "",
    selectedModelByProvider: {},
    agentMode: "ask",
    selectedProviderId: "copilot",
    onboardingCompleted: true,
    sessionsOpen: false,
    sessionDrawerWidth: 248,
    sessions: [{ id: "bg-1", title: "background", createdAt: now, updatedAt: now, messages: [], todos: [], artifacts: [] }],
  });
  const hostLog = join(sandbox.home, ".opensider", "host.log");
  let hostIdle = false;
  for (let i = 0; i < 120 && !hostIdle; i += 1) {
    hostIdle = existsSync(hostLog) && /idle agents=/.test(readFileSync(hostLog, "utf8"));
    if (!hostIdle) await sleep(250);
  }
  ok("the host is up and idle before the panel opens", hostIdle);

  const openPanel = async (query = "") => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 900, height: 640 });
    await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html${query}`);
    await page.waitForFunction(() => document.body.innerText.trim().length > 0, undefined, { timeout: 20_000 });
    await page.locator('[contenteditable="true"]').waitFor({ state: "visible", timeout: 60_000 });
    return page;
  };
  const send = async (page, text) => {
    const composer = page.locator('[contenteditable="true"]');
    await composer.click();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  };

  // --- 1. Refresh mid-turn restores every chunk + running state ---------------------
  panel = await openPanel();
  await send(panel, "refresh run");
  ok("first turn is streaming", await waitBody(panel, "T1.5"));
  ok("stop button is visible while streaming", await isRunning(panel));
  await panel.reload({ waitUntil: "domcontentloaded" });
  await panel.waitForFunction(() => document.body.innerText.trim().length > 0, undefined, { timeout: 20_000 });
  await panel.locator('[contenteditable="true"]').waitFor({ state: "visible", timeout: 60_000 });
  await sleep(300);
  ok("refresh keeps the running state", await waitRunning(panel, 10_000));
  ok("refresh keeps the user message", (await bodyText(panel)).includes("refresh run"));
  const afterRefresh = await chunksSeen(panel, 1);
  ok(
    "refresh restores earlier chunks without a gap",
    afterRefresh.length > 0 && afterRefresh[0] === 0 && afterRefresh.every((value, index) => value === index),
    `chunks=${JSON.stringify(afterRefresh)}`,
  );
  const refreshContinued = await waitBody(panel, `T1.${CHUNKS - 1}`, 25_000);
  ok("the rest of the turn keeps streaming after refresh", refreshContinued, `last=${Math.max(...(await chunksSeen(panel, 1)), -1)}`);
  const firstEnd = await waitTrace((entry) => entry.event === "end" && entry.turn === 1, 20_000);
  ok("first turn finished normally without cancellation", firstEnd?.stopReason === "end_turn", JSON.stringify(firstEnd ?? {}));
  await sleep(300);
  ok("stop button clears when the refreshed turn settles", !(await isRunning(panel)));

  // --- 2. Detach to a popup mid-turn keeps the turn and draft ----------------------
  await send(panel, "detach run");
  ok("second turn is streaming", await waitBody(panel, "T2.4"));
  const draftBeforeDetach = "unsent sidebar draft";
  await panel.locator('[contenteditable="true"]').click();
  await panel.keyboard.type(draftBeforeDetach);
  const popupPromise = context.waitForEvent("page", { timeout: 10_000 });
  await panel.evaluate(async () => {
    const current = await chrome.windows.getCurrent();
    return chrome.runtime.sendMessage({
      type: "panel.detach",
      originWindowId: current.id,
      workArea: { left: 100, top: 100, width: 900, height: 640 },
    });
  });
  popup = await popupPromise.catch(() => undefined);
  for (let i = 0; i < 30 && !popup; i += 1) {
    popup = context.pages().find((page) => page !== panel);
    if (!popup) await sleep(200);
  }
  ok("detach opened the popup window", Boolean(popup));
  await waitPageText(popup, 20_000);
  await popup.locator('[contenteditable="true"]').waitFor({ state: "visible", timeout: 60_000 });
  await sleep(300);
  ok("popup adopts the running state", await waitRunning(popup, 10_000));
  const afterDetach = await chunksSeen(popup, 2);
  ok(
    "popup restores all chunks produced before detach",
    afterDetach.length > 0 && afterDetach[0] === 0 && afterDetach.every((value, index) => value === index),
    `chunks=${JSON.stringify(afterDetach)}`,
  );
  ok("popup keeps the user message", (await bodyText(popup)).includes("detach run"));
  ok("unsent composer draft survives detach", (await draftText(popup)).includes(draftBeforeDetach), JSON.stringify(await draftText(popup)));
  const detachContinued = await waitBody(popup, `T2.${CHUNKS - 1}`, 25_000);
  ok("popup keeps receiving streamed output", detachContinued, `last=${Math.max(...(await chunksSeen(popup, 2)), -1)}`);
  const secondEnd = await waitTrace((entry) => entry.event === "end" && entry.turn === 2, 20_000);
  ok("second turn finished normally after detach", secondEnd?.stopReason === "end_turn", JSON.stringify(secondEnd ?? {}));
  ok(
    "switching panels never sends session/cancel to the agent",
    !traceEvents().some((entry) => entry.event === "cancel"),
    JSON.stringify(traceEvents().filter((entry) => entry.event === "cancel")),
  );

  // --- 3. Finished turn + draft survive a refresh ----------------------------------
  await popup.reload({ waitUntil: "domcontentloaded" });
  await waitPageText(popup, 20_000);
  await popup.locator('[contenteditable="true"]').waitFor({ state: "visible", timeout: 60_000 });
  await sleep(400);
  ok("finished turn is restored after refresh", (await bodyText(popup)).includes(`T2.${CHUNKS - 1}`));
  ok("refreshed finished turn is not shown as running", !(await isRunning(popup)));
  ok("composer draft survives refresh", (await draftText(popup)).includes(draftBeforeDetach), JSON.stringify(await draftText(popup)));

  // --- 4. Switching back to another panel mid-turn keeps running + draft -----------
  const popupComposer = popup.locator('[contenteditable="true"]');
  await popupComposer.click();
  await popup.keyboard.press("Meta+A");
  await popup.keyboard.press("Backspace");
  await send(popup, "switch run");
  ok("third turn is streaming in the popup", await waitBody(popup, "T3.4"));
  const switchDraft = "unsent popup draft";
  await popupComposer.click();
  await popup.keyboard.type(switchDraft);
  nextPanel = await openPanel();
  await popup.close();
  popup = undefined;
  ok("new panel adopts the running state after switching back", await waitRunning(nextPanel, 10_000));
  const afterSwitch = await chunksSeen(nextPanel, 3);
  ok(
    "new panel restores all chunks produced before switching back",
    afterSwitch.length > 0 && afterSwitch[0] === 0 && afterSwitch.every((value, index) => value === index),
    `chunks=${JSON.stringify(afterSwitch)}`,
  );
  ok("new panel keeps the user message", (await bodyText(nextPanel)).includes("switch run"));
  ok("composer draft survives switching back", (await draftText(nextPanel)).includes(switchDraft), JSON.stringify(await draftText(nextPanel)));
  ok("third turn keeps streaming in the new panel", await waitBody(nextPanel, `T3.${CHUNKS - 1}`, 25_000), `last=${Math.max(...(await chunksSeen(nextPanel, 3)), -1)}`);
  const thirdEnd = await waitTrace((entry) => entry.event === "end" && entry.turn === 3, 20_000);
  ok("third turn finished normally after switching back", thirdEnd?.stopReason === "end_turn", JSON.stringify(thirdEnd ?? {}));
  ok(
    "switching back still never sends session/cancel",
    !traceEvents().some((entry) => entry.event === "cancel"),
    JSON.stringify(traceEvents().filter((entry) => entry.event === "cancel")),
  );
} catch (error) {
  ok("verification ran to completion", false, String(error?.message ?? error).slice(0, 240));
} finally {
  await panel?.close().catch(() => undefined);
  await popup?.close().catch(() => undefined);
  await nextPanel?.close().catch(() => undefined);
  await context.close().catch(() => undefined);
}

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
