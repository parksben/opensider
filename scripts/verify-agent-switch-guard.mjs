#!/usr/bin/env node
// Switching the Agent from the composer is per-conversation and non-blocking in the single
// conversation runtime: the running turn keeps its current runtime to completion, the UI
// switches immediately for the next turn, and no interrupt confirmation dialog is shown.
//
//   ok 有运行中任务 → 切换立即生效，不弹窗，运行中的这一轮继续跑
//   ok 切到的新 Agent 连接成功（Host runtime ready 增加）
//   ok 没有任务在跑 → 切换同样不弹窗
import { join } from "node:path";
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createSandbox, check, extensionIdFromDist, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(import.meta.dirname, "..");
const dist = join(root, "packages", "extension", "dist");
const results = [];
const ok = (name, passed, detail = "") => check(name, passed, detail, results);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const sandbox = createSandbox({ root, prefix: "opensider-switch-guard-", dist });
const hostLog = join(sandbox.home, ".opensider", "host.log");
const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, {
  dist,
  sandbox,
  env: {
    FAKE_ACP_CHUNKS: "200",
    FAKE_ACP_CHUNK_MS: "300",
    FAKE_ACP_TRACE: sandbox.tracePath,
    FAKE_ACP_TURN_FILE: join(sandbox.dir, "turn.txt"),
  },
});
// A second runnable agent so the switch target really handshakes in this sandbox.
const geminiStub = join(sandbox.home, ".opensider", "runtime", "claude-acp", "node_modules", ".bin", "gemini");
const fakeAgent = join(sandbox.dir, "fake-acp-agent.mjs");
copyFileSync(join(root, "scripts", "fake-acp-agent.mjs"), fakeAgent);
writeFileSync(geminiStub, `#!/bin/sh\nexec node "${fakeAgent}" "$@"\n`);
chmodSync(geminiStub, 0o755);

const ourId = extensionIdFromDist(dist);
const runtimeReady = () => {
  if (!existsSync(hostLog)) return 0;
  return readFileSync(hostLog, "utf8").split("\n").filter((line) => line.includes("acp runtime ready")).length;
};
const traceHasCancel = () => {
  if (!existsSync(sandbox.tracePath)) return false;
  return readFileSync(sandbox.tracePath, "utf8").includes('"event":"cancel"');
};

try {
  const worker = await waitForWorker(context, 60_000);
  let storageReady = false;
  for (let i = 0; i < 40 && !storageReady; i += 1) {
    storageReady = await worker.evaluate(() => Boolean(globalThis.chrome?.storage?.local)).catch(() => false);
    if (!storageReady) await sleep(250);
  }
  const now = new Date().toISOString();
  await worker.evaluate(
    (payload) => chrome.storage.local.set({ "opensider/state": payload }),
    {
      version: 1,
      savedAt: now,
      locale: "en",
      theme: "dark",
      selectedId: "s1",
      selectedModelId: "",
      selectedModelByProvider: {},
      agentMode: "ask",
      selectedProviderId: "copilot",
      onboardingCompleted: true,
      sessionsOpen: false,
      sessionDrawerWidth: 248,
      sessions: [{ id: "s1", title: "guard", createdAt: now, updatedAt: now, messages: [], todos: [], artifacts: [] }],
    },
  );

  const panel = await context.newPage();
  await panel.setViewportSize({ width: 900, height: 700 });
  await panel.goto(`chrome-extension://${ourId}/src/sidepanel/index.html`);
  let ready = 0;
  for (let i = 0; i < 120 && ready === 0; i += 1) {
    ready = runtimeReady();
    if (ready === 0) await sleep(250);
  }
  ok("the host runtime is ready before typing", ready > 0);

  const composer = panel.locator('[contenteditable="true"]');
  await composer.waitFor({ state: "visible", timeout: 60_000 });
  const switcher = panel.locator('button[aria-label="Switch agent"]');
  const dialog = panel.getByRole("dialog");
  const pickOtherAgent = async () => {
    const before = (await switcher.innerText()).trim();
    await switcher.click({ timeout: 10_000 });
    const menu = panel.locator("div.fixed.z-\\[70\\]");
    await menu.waitFor({ state: "visible", timeout: 10_000 });
    const items = menu.locator("button");
    const count = await items.count();
    for (let i = 0; i < count; i += 1) {
      const text = (await items.nth(i).innerText()).trim();
      if (text && text !== before) {
        await items.nth(i).click();
        return { before, after: text };
      }
    }
    throw new Error(`no other agent to switch to (menu: ${count} items)`);
  };

  await composer.click();
  await panel.keyboard.type("hold the turn open");
  await panel.keyboard.press("Enter");
  const stopButton = panel.locator('button[aria-label="Stop"]');
  const runningAppeared = await stopButton
    .waitFor({ state: "visible", timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  ok("a turn is running", runningAppeared);

  const beforeSwitch = runtimeReady();
  const picked = await pickOtherAgent();
  await sleep(700);
  ok("switching with a task running asks nothing", (await dialog.count()) === 0, `${await dialog.count()} dialogs`);
  ok(
    "the composer reflects the newly selected Agent immediately",
    await (async () => {
      for (let i = 0; i < 20; i += 1) {
        if ((await switcher.innerText()).trim() !== picked.before) return true;
        await sleep(150);
      }
      return false;
    })(),
    `${picked.before} -> ${await switcher.innerText()}`,
  );
  ok("the running turn is still running after the switch", await stopButton.isVisible().catch(() => false));
  ok("the switch did not cancel the running turn", !traceHasCancel());
  let connected = false;
  for (let i = 0; i < 40 && !connected; i += 1) {
    connected = runtimeReady() > beforeSwitch;
    if (!connected) await sleep(250);
  }
  ok("the new Agent runtime connects for the next turn", connected, `runtime ready ${beforeSwitch} → ${runtimeReady()}`);

  await stopButton.click({ timeout: 10_000 });
  const stopped = await stopButton.waitFor({ state: "detached", timeout: 15_000 }).then(() => true).catch(() => false);
  ok("the running turn can still be stopped normally", stopped);

  await pickOtherAgent();
  await sleep(1200);
  ok("switching with nothing running asks nothing either", (await dialog.count()) === 0, `${await dialog.count()} dialogs`);
} catch (error) {
  ok("verification ran to completion", false, String(error?.message ?? error).slice(0, 200));
} finally {
  await context.close().catch(() => undefined);
}

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
