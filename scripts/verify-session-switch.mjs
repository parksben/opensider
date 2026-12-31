#!/usr/bin/env node
// Verifies Agent-initiated session switching through the real `sessions config|switch` CLI:
//   - `sessions config` still reports the current mode and legacy CLI permission values
//   - `sessions switch --mode --permission` updates a panel-only conversation's daemon state
//   - the panel updates its engine mode immediately while a turn is running; the retired
//     four-tier policy pill never appears
//   - the running turn finishes untouched; the next turn picks up the new engine mode and
//     waits for the user on a permission request instead of auto-approving from policy
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(import.meta.dirname, "..");
const dist = join(root, "packages", "extension", "dist");
const results = [];
const ok = (name, value, detail = "") => check(name, Boolean(value), detail, results);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const sandbox = createSandbox({ root, prefix: "opensider-session-switch-", dist });
const { tracePath } = sandbox;
const hostLog = join(sandbox.home, ".opensider", "host.log");
const controlRoot = join(sandbox.home, ".opensider", "connectors", "session-control");
const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, {
  dist,
  sandbox,
  env: {
    FAKE_MODES: "both",
    FAKE_OPTIONS: "none",
    FAKE_ACP_PERMISSION: "1",
    FAKE_ACP_CHUNKS: "120",
    FAKE_ACP_CHUNK_MS: "200",
    FAKE_ACP_TRACE: tracePath,
    FAKE_ACP_TRACE_FULL: "1",
    FAKE_ACP_TURN_FILE: join(sandbox.dir, "turn.txt"),
    NODE_OPTIONS: "",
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
const waitFor = async (test, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await Promise.resolve().then(test).catch(() => undefined);
    if (last) return last;
    await sleep(200);
  }
  return undefined;
};
const cli = (args) => {
  const raw = execFileSync(sandbox.hostBin, ["sessions", ...args], {
    env: { ...process.env, HOME: sandbox.home, OPENSIDER_SESSION_CONTROL_DIR: controlRoot, NODE_OPTIONS: "" },
    encoding: "utf8",
  });
  const text = raw.trim();
  const start = text.indexOf("{");
  return start >= 0 ? JSON.parse(text.slice(start)) : {};
};

let panel;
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
    selectedId: "switch-1",
    selectedModelId: "",
    selectedModelByProvider: {},
    agentMode: "ask",
    selectedProviderId: "copilot",
    onboardingCompleted: true,
    sessionsOpen: false,
    sessionDrawerWidth: 248,
    sessions: [{ id: "switch-1", title: "switch", createdAt: now, updatedAt: now, messages: [], todos: [], artifacts: [] }],
  });

  panel = await context.newPage();
  await panel.setViewportSize({ width: 900, height: 640 });
  await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  await panel.locator('[contenteditable="true"]').waitFor({ state: "visible", timeout: 60_000 });
  ok(
    "the panel connected and shows the engine mode control",
    await waitFor(async () => panel.getByRole("button", { name: /^Agent —/ }).count(), 60_000),
  );

  const composer = panel.locator('[contenteditable="true"]');
  await composer.click();
  await panel.keyboard.type("hold the first turn open");
  await panel.keyboard.press("Enter");
  const stop = panel.locator('button[aria-label="Stop"]');
  ok("the first turn is running", await stop.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false));
  ok(
    "the first turn reached the agent",
    await waitFor(() => traceEvents().some((entry) => entry.event === "prompt" && entry.turn === 1), 20_000),
  );

  const config = cli(["config", "switch-1"]);
  ok("sessions config succeeds without the panel being involved", config.ok === true, JSON.stringify(config).slice(0, 200));
  const configData = config.data ?? {};
  ok(
    "sessions config advertises modes and permission values",
    Array.isArray(configData.availableModes) && configData.availableModes.includes("plan") &&
      Array.isArray(configData.availablePermissions) && configData.availablePermissions.includes("auto"),
    JSON.stringify({ modes: configData.availableModes, permissions: configData.availablePermissions }),
  );

  const switched = cli(["switch", "switch-1", "--mode", "plan", "--permission", "auto"]);
  const switchedData = switched.data ?? {};
  const switchedCfg = switchedData.config ?? {};
  ok(
    "sessions switch accepts --mode and --permission",
    switched.ok === true && switchedData.effective === "next_turn" &&
      switchedCfg.modeId === "plan" && switchedCfg.policy === "auto",
    JSON.stringify(switchedData).slice(0, 240),
  );

  // The current turn is still running; its controls in the panel must update right away.
  ok("the first turn is still running after the switch", await stop.isVisible().catch(() => false));
  ok(
    "the panel shows the new engine mode immediately",
    await waitFor(async () => (await panel.getByRole("button", { name: /^Plan —/ }).count()) > 0, 8_000),
  );
  ok(
    "the retired permission policy pill never appears in the panel",
    (await panel.locator('button[aria-label^="Auto-run tools —"]').count()) === 0 &&
      (await panel.locator('button[aria-label^="Ask every time —"]').count()) === 0,
  );

  const beforeEnd = traceEvents();
  const firstEnd = await waitFor(() => traceEvents().find((entry) => entry.event === "end" && entry.turn === 1 && entry.stopReason === "end_turn"), 40_000);
  ok("the running turn finishes normally after the switch", Boolean(firstEnd), JSON.stringify(firstEnd ?? {}));
  const modeAppliedAsPlan = (entry) =>
    (entry.event === "set_mode" && entry.modeId === "plan") ||
    (entry.event === "set_config_option" && entry.configId === "mode" && entry.value === "plan");
  ok(
    "the running turn was not switched mid-flight",
    !beforeEnd.some(modeAppliedAsPlan),
    JSON.stringify(beforeEnd.filter((entry) => entry.event === "set_mode" || entry.event === "set_config_option")),
  );

  const beforeSecond = traceEvents().filter(modeAppliedAsPlan).length;
  await composer.click();
  await panel.keyboard.type("check permission stack on the next turn");
  await panel.keyboard.press("Enter");
  const secondPrompt = await waitFor(
    () => traceEvents().find((entry) => entry.event === "prompt" && entry.turn === 2),
    30_000,
  );
  ok("the second turn reaches the agent", Boolean(secondPrompt), JSON.stringify(secondPrompt ?? {}).slice(0, 200));
  const allowButtons = () => panel.getByRole("button", { name: /^Allow once$|^允许一次$/ });
  const allowButton = allowButtons().first();
  ok(
    "the next turn waits for the user on the permission request",
    await allowButton.waitFor({ state: "visible", timeout: 20_000 }).then(() => true).catch(() => false),
  );
  const permissionTitles = () => panel.getByText(/^Run the risky tool \d$/).allInnerTexts();
  const seenTitles = new Set();
  for (let index = 1; index <= 3; index += 1) {
    const title = await waitFor(async () => {
      const titles = await permissionTitles();
      return titles.length === 1 && !seenTitles.has(titles[0]) ? titles[0] : undefined;
    }, 15_000);
    ok(`pending permission ${index} is shown one at a time`, Boolean(title), `visible=${JSON.stringify(await permissionTitles())}`);
    if (title) seenTitles.add(title);
    ok(
      `permission stack shows only one card (${index})`,
      (await allowButtons().count()) === 1 && (await permissionTitles()).length === 1,
      `buttons=${await allowButtons().count()} titles=${JSON.stringify(await permissionTitles())}`,
    );
    ok(
      `no resolved permission summary is rendered (${index})`,
      (await panel.getByText(/已选择：|Selected:/).count()) === 0,
    );
    await allowButtons().first().click();
    const answered = await waitFor(
      () => traceEvents().filter((entry) => entry.event === "permission_outcome" && entry.turn === 2).length >= index,
      20_000,
    );
    ok(`permission ${index} response reaches the agent`, Boolean(answered));
  }
  ok(
    "all confirmed permission cards disappear",
    await waitFor(async () => (await allowButtons().count()) === 0 && (await panel.getByText(/Run the risky tool/).count()) === 0, 15_000),
  );
  const secondPermission = traceEvents().find((entry) => entry.event === "permission_outcome" && entry.turn === 2);
  const permissionResult = secondPermission?.outcome?.outcome ?? secondPermission?.outcome;
  ok(
    "answering the panel card approves the permission (no policy auto-approve)",
    permissionResult?.outcome === "selected" && permissionResult?.optionId === "allow-once",
    JSON.stringify(secondPermission ?? {}),
  );
  ok(
    "the next turn uses the switched engine mode",
    await waitFor(() => traceEvents().filter(modeAppliedAsPlan).length > beforeSecond, 5_000),
  );
} catch (error) {
  ok("verification ran to completion", false, String(error?.message ?? error).slice(0, 240));
} finally {
  await panel?.close().catch(() => undefined);
  await context.close().catch(() => undefined);
}

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
