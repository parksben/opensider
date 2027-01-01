#!/usr/bin/env node
// Verifies the Agent catalog page renders bundled catalog entries with official icons,
// offers one-click installation when a usable helper exists, and creates a helper-bound
// guide session without crashing the panel.
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSandbox, extensionIdFromDist, loadPlaywright, cachedChromium } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const { chromium } = loadPlaywright();
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok });
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (fn, timeout = 15_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await sleep(200);
  }
  return false;
};

const sandbox = createSandbox({ root, prefix: "opensider-agent-catalog-", dist });
const context = await chromium.launchPersistentContext(sandbox.profile, {
  headless: process.env.HEADLESS !== "0",
  executablePath: cachedChromium(),
  bypassCSP: true,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  env: { ...process.env, NODE_OPTIONS: "", HOME: sandbox.home },
});

try {
  const ourId = extensionIdFromDist(dist);
  let sw;
  for (let i = 0; !sw && i < 80; i += 1) {
    sw = context.serviceWorkers().find((worker) => worker.url().includes(ourId));
    if (!sw) await sleep(250);
  }
  if (!sw) throw new Error("extension service worker never started");
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 960, height: 700 });
  await panel.goto(`chrome-extension://${ourId}/src/sidepanel/index.html`);
  await panel.getByRole("button", { name: "Agents" }).click({ timeout: 15000 });
  await panel.locator('[data-agent-card="amp-acp"]').waitFor({ timeout: 15000 });

  const ids = await panel.locator("[data-agent-card]").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-agent-card")),
  );
  const beforeOrder = await panel.locator("[data-agent-card]").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-agent-card")),
  );
  check("full catalog is rendered", ids.length >= 30, `${ids.length} cards`);
  check("installed Agent is present", ids.includes("copilot"));
  check("uninstalled registry Agent is present", ids.includes("amp-acp"));
  const officialIcon = await panel.locator('[data-agent-card="amp-acp"] .cs-agent-official svg').count();
  check("official bundled icon renders", officialIcon === 1, `count=${officialIcon}`);
  const action = await panel
    .locator('[data-agent-card="amp-acp"]')
    .getByRole("button", { name: /Install|安装/ })
    .count();
  check("uninstalled entry offers one-click install when helper exists", action === 1, `count=${action}`);

  const ampCard = panel.locator('[data-agent-card="amp-acp"]');
  const stubDir = join(sandbox.home, ".opensider", "runtime", "claude-acp", "node_modules", ".bin");
  const ampStubPath = join(stubDir, "amp-acp");
  const sessionsButton = panel
    .locator('nav[aria-label="OpenSider"]')
    .getByRole("button", { name: /^(Sessions|会话)$/ });
  const setAmpInstalled = (installed) => {
    if (installed) {
      writeFileSync(ampStubPath, "#!/bin/sh\nexit 0\n");
      chmodSync(ampStubPath, 0o755);
    } else {
      rmSync(ampStubPath, { force: true });
    }
  };
  const ampShows = async () =>
    (await ampCard.getByRole("switch").count()) === 0 &&
    (await ampCard.getByRole("button", { name: /Install|安装/ }).count()) === 1;
  setAmpInstalled(true);
  await sleep(2_100);
  await panel.evaluate(() => window.dispatchEvent(new Event("focus")));
  const installedByFocus = await waitFor(async () => (await ampCard.getByRole("switch").count()) === 1);
  check("installing a CLI and refocusing Agents refreshes it to a switch", installedByFocus);

  setAmpInstalled(false);
  await sleep(2_100);
  await panel.evaluate(() => window.dispatchEvent(new Event("focus")));
  const removedByFocus = await waitFor(ampShows);
  check("uninstalling a CLI and refocusing Agents refreshes it to install actions", removedByFocus);
  const orderAfterFocus = await panel.locator("[data-agent-card]").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-agent-card")),
  );
  check("live refresh keeps the open Agents order stable", JSON.stringify(orderAfterFocus) === JSON.stringify(beforeOrder));

  setAmpInstalled(true);
  await sessionsButton.click();
  await panel.getByRole("button", { name: "Agents" }).click();
  const restoredByReentry = await waitFor(async () => (await ampCard.getByRole("switch").count()) === 1);
  check("reinstalling a CLI and re-entering Agents restores the switch", restoredByReentry);

  setAmpInstalled(false);
  await sessionsButton.click();
  await panel.getByRole("button", { name: "Agents" }).click();
  const removedByReentry = await waitFor(ampShows);
  check("uninstalling a CLI and re-entering Agents refreshes it without reload", removedByReentry);

  await panel.locator('[data-agent-card="amp-acp"]').getByRole("button", { name: /Install|安装/ }).click();
  let guideVisible = true;
  try {
    await panel.locator("text=/Install Agent|安装 Agent/").first().waitFor({ timeout: 10000 });
  } catch {
    guideVisible = false;
  }
  check("install creates a helper-bound guide session", guideVisible);
  const afterOrder = await panel.evaluate(() => {
    const saved = localStorage.getItem("opensider.agentInstall.v1");
    return saved ? JSON.parse(saved) : null;
  });
  check("install record is persisted for reload recovery", Boolean(afterOrder?.targetId === "amp-acp" && afterOrder?.helperId), JSON.stringify(afterOrder));
  check("catalog order was stable before navigation", JSON.stringify(beforeOrder) === JSON.stringify(ids));
} finally {
  await context.close();
}

const failed = checks.filter((item) => !item.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
if (failed.length) process.exit(1);
