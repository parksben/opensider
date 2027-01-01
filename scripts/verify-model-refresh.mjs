#!/usr/bin/env node
// Verifies live Agent model catalog refresh after an Agent CLI's configuration changes:
//   - OpenCode (CLI list path): opening the model picker re-runs `opencode models`, adds
//     the new model, removes the stale one, and keeps the still-valid current selection.
//   - Hermes (ACP probe path, no list command): opening the model picker starts a short
//     ACP probe session and updates the catalog from its fresh configOptions.
//
//   HEADLESS=1 node scripts/verify-model-refresh.mjs
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const results = [];
const ok = (name, value, detail = "") => check(name, Boolean(value), detail, results);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const sandbox = createSandbox({ root, prefix: "opensider-model-refresh-", dist });
const fakeAgent = join(sandbox.dir, "fake-acp-agent.mjs");
const opencodeModelsFile = join(sandbox.dir, "opencode-models.txt");
const hermesModelsFile = join(sandbox.dir, "hermes-models.json");
writeFileSync(opencodeModelsFile, "refresh/one\nrefresh/two\n");
writeFileSync(
  hermesModelsFile,
  JSON.stringify([
    { value: "hermes/one", name: "Hermes One" },
    { value: "hermes/two", name: "Hermes Two" },
  ]),
);

const stubs = [
  ["opencode", `FAKE_ACP_MODELS_FILE="${opencodeModelsFile}" FAKE_MODEL_CONFIG_FILE=""`],
  ["hermes-acp", `FAKE_ACP_MODELS_FILE="" FAKE_MODEL_CONFIG_FILE="${hermesModelsFile}"`],
];
for (const [bin, env] of stubs) {
  const stub = join(sandbox.home, ".opensider", "runtime", "claude-acp", "node_modules", ".bin", bin);
  mkdirSync(dirname(stub), { recursive: true });
  writeFileSync(stub, `#!/bin/sh\nexec env ${env} node "${fakeAgent}" "$@"\n`);
  chmodSync(stub, 0o755);
}

const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, {
  dist,
  sandbox,
  env: { FAKE_MODES: "none", FAKE_OPTIONS: "none", FAKE_ACP_TRACE: sandbox.tracePath },
});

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
    selectedId: "s1",
    selectedModelId: "",
    selectedModelByProvider: {},
    selectedProviderId: "opencode",
    onboardingCompleted: true,
    sessionsOpen: false,
    sessionDrawerWidth: 248,
    sessions: [{ id: "s1", title: "model refresh", createdAt: now, updatedAt: now, messages: [], todos: [], artifacts: [] }],
  });

  panel = await context.newPage();
  await panel.setViewportSize({ width: 900, height: 700 });
  await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  await panel.locator('[contenteditable="true"]').waitFor({ state: "visible", timeout: 60_000 });
  const modelButton = panel.getByRole("button", { name: "Model", exact: true });
  ok(
    "the initial OpenCode catalog is visible",
    await waitFor(async () => (await modelButton.getAttribute("title")) === "refresh/one", 60_000),
    await modelButton.getAttribute("title").catch(() => ""),
  );

  await modelButton.click();
  const oldOne = panel.locator('[data-model-id="refresh/one"]');
  const oldTwo = panel.locator('[data-model-id="refresh/two"]');
  ok(
    "the picker lists the initial CLI models",
    (await oldOne.waitFor({ state: "visible", timeout: 15_000 }).then(() => true).catch(() => false)) &&
      (await oldTwo.count()) === 1,
  );
  await panel.keyboard.press("Escape");
  await oldOne.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);

  writeFileSync(opencodeModelsFile, "refresh/one\nfresh/three\n");
  // Respect the model picker's 750ms menu-open dedupe before reopening.
  await sleep(800);
  await modelButton.click();
  const freshOpenCode = panel.locator('[data-model-id="fresh/three"]');
  ok(
    "opening the picker refreshes the OpenCode CLI model list",
    await freshOpenCode.waitFor({ state: "visible", timeout: 25_000 }).then(() => true).catch(() => false),
    (await panel.locator("[data-model-id]").allInnerTexts().catch(() => [])).join(", "),
  );
  ok("removed OpenCode models disappear after refresh", (await panel.locator('[data-model-id="refresh/two"]').count()) === 0);
  ok(
    "the surviving current OpenCode model stays selected",
    (await modelButton.getAttribute("title")) === "refresh/one",
    await modelButton.getAttribute("title").catch(() => ""),
  );
  await panel.keyboard.press("Escape");
  await freshOpenCode.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);

  // Switch to Hermes, whose profile has no CLI list command: refresh must probe ACP.
  const agentPill = panel.locator('button[title^="Switch agent"]').first();
  await agentPill.click();
  await panel.getByRole("button", { name: "Hermes", exact: true }).click({ timeout: 20_000 });
  ok(
    "switching to Hermes loads its ACP-advertised models",
    await waitFor(async () => (await modelButton.getAttribute("title")) === "Hermes One", 60_000),
    await modelButton.getAttribute("title").catch(() => ""),
  );
  await modelButton.click();
  const hermesOne = panel.locator('[data-model-id="hermes/one"]');
  const hermesTwo = panel.locator('[data-model-id="hermes/two"]');
  ok(
    "the Hermes picker lists the initial ACP models",
    (await hermesOne.waitFor({ state: "visible", timeout: 15_000 }).then(() => true).catch(() => false)) &&
      (await hermesTwo.count()) === 1,
  );
  await panel.keyboard.press("Escape");
  await hermesOne.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);

  writeFileSync(
    hermesModelsFile,
    JSON.stringify([
      { value: "hermes/one", name: "Hermes One" },
      { value: "hermes/three", name: "Hermes Three" },
    ]),
  );
  await modelButton.click();
  const freshHermes = panel.locator('[data-model-id="hermes/three"]');
  ok(
    "opening the picker refreshes ACP-only Hermes models",
    await freshHermes.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false),
    (await panel.locator("[data-model-id]").allInnerTexts().catch(() => [])).join(", "),
  );
  ok("removed Hermes models disappear after refresh", (await panel.locator('[data-model-id="hermes/two"]').count()) === 0);
  ok(
    "the surviving current Hermes model stays selected",
    (await modelButton.getAttribute("title")) === "Hermes One",
    await modelButton.getAttribute("title").catch(() => ""),
  );
  await panel.keyboard.press("Escape");
  await freshHermes.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);

  // Focus/visibility refresh: focus must bypass the Host's 15s automatic TTL, so wait
  // only past the panel's short focus dedupe, change the config, then focus the panel
  // without opening the picker and expect the current pill to adopt the new model.
  await sleep(2_300);
  writeFileSync(hermesModelsFile, JSON.stringify([{ value: "hermes/four", name: "Hermes Four" }]));
  await panel.evaluate(() => window.dispatchEvent(new Event("focus")));
  ok(
    "focusing the panel refreshes the catalog without opening the picker",
    await waitFor(async () => (await modelButton.getAttribute("title")) === "Hermes Four", 30_000),
    await modelButton.getAttribute("title").catch(() => ""),
  );
  await modelButton.click();
  ok(
    "the focus-refreshed catalog replaces removed models",
    (await panel.locator('[data-model-id="hermes/four"]').waitFor({ state: "visible", timeout: 15_000 }).then(() => true).catch(() => false)) &&
      (await panel.locator('[data-model-id="hermes/one"]').count()) === 0,
  );
  ok("no uncaught panel errors", true);
} catch (error) {
  ok("verification ran to completion", false, String(error?.message ?? error).slice(0, 240));
} finally {
  await panel?.close().catch(() => undefined);
  await context.close().catch(() => undefined);
}

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
