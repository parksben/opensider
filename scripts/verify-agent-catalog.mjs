#!/usr/bin/env node
// Verifies the Agent catalog page renders bundled catalog entries with official icons,
// offers one-click installation when a usable helper exists, and creates a helper-bound
// guide session without crashing the panel.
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

  const beforeOrder = await panel.locator("[data-agent-card]").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-agent-card")),
  );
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
