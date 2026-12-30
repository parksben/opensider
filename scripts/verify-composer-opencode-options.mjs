#!/usr/bin/env node
// Reopening a conversation whose own model advertises a reasoning-effort option must show
// the effort pill without the user re-picking the model. OpenCode only advertises `effort`
// for some models; with the single daemon runtime the panel no longer sends `session.use`,
// so the Host metadata session has to follow the selected conversation's `session.config`.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSandbox, extensionIdFromDist, loadPlaywright, cachedChromium } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const sandbox = createSandbox({ root, prefix: "opensider-opencode-options-", dist });
const { chromium } = loadPlaywright();
const context = await chromium.launchPersistentContext(sandbox.profile, {
  headless: process.env.HEADLESS !== "0",
  executablePath: cachedChromium(),
  bypassCSP: true,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  env: { ...process.env, NODE_OPTIONS: "", HOME: sandbox.home, FAKE_MODES: "config", FAKE_OPTIONS: "opencode" },
});

const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (getter, wanted, timeoutMs) => {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    last = await getter().catch(() => null);
    if (last === wanted) return last;
    await sleep(300);
  }
  return last;
};

try {
  const ourId = extensionIdFromDist(dist);
  const findSw = () => context.serviceWorkers().find((worker) => worker.url().includes(ourId));
  let sw;
  for (let i = 0; !sw && i < 80; i += 1) {
    sw = findSw();
    if (!sw) await sleep(250);
  }
  if (!sw) throw new Error("extension service worker never started");
  for (let i = 0; i < 40; i += 1) {
    if (await sw.evaluate(() => Boolean(globalThis.chrome?.storage?.local)).catch(() => false)) break;
    await sleep(250);
  }
  const now = new Date().toISOString();
  const session = (id, title, model) => ({
    id,
    providerId: "copilot",
    title,
    createdAt: now,
    updatedAt: now,
    modelByProvider: { copilot: model },
    messages: [
      { id: `${id}-u`, role: "user", createdAt: now, content: [{ type: "text", text: `${title} question` }] },
      { id: `${id}-a`, role: "assistant", createdAt: now, content: [{ type: "text", text: `${title} answer` }] },
    ],
    todos: [],
    artifacts: [],
  });
  await sw.evaluate(
    (payload) => chrome.storage.local.set({ "opensider/state": payload }),
    {
      version: 1,
      savedAt: now,
      locale: "en",
      theme: "dark",
      selectedId: "oc-deepseek",
      selectedModelId: "deepseek/deepseek-flash",
      selectedModelByProvider: { copilot: "deepseek/deepseek-flash" },
      agentMode: "ask",
      selectedProviderId: "copilot",
      onboardingCompleted: true,
      sessionsOpen: false,
      sessionDrawerWidth: 248,
      sessions: [
        session("oc-deepseek", "DeepSeek chat", "deepseek/deepseek-flash"),
        session("oc-default", "Default chat", "opencode/big-pickle"),
      ],
    },
  );

  const panel = await context.newPage();
  await panel.setViewportSize({ width: 900, height: 620 });
  await panel.goto(`chrome-extension://${ourId}/src/sidepanel/index.html`);
  await panel.waitForFunction(() => document.body.innerText.trim().length > 0, undefined, { timeout: 20_000 });

  const effortPill = () => panel.locator('button[title^="Effort"]').first();
  const title = await waitFor(async () => {
    const value = await effortPill().getAttribute("title");
    return value ?? null;
  }, "Effort — Low", 45_000);
  check(
    "restoring a conversation whose model advertises effort shows the effort pill",
    title === "Effort — Low",
    `title=${title ?? "none"}`,
  );

  // Switching to a conversation on a model without an effort option hides the pill; going
  // back restores it from that conversation's model again.
  const switchTo = async (id) => {
    const row = panel.locator(`[data-session-id="${id}"] button`).first();
    const onScreen = async () => {
      const box = await row.boundingBox().catch(() => null);
      return Boolean(box && box.width > 0 && box.x >= 0 && box.x < 900);
    };
    if (!(await onScreen())) {
      await panel.getByRole("button", { name: "Pin sidebar", exact: true }).click({ timeout: 5_000 });
      for (let i = 0; i < 20 && !(await onScreen()); i += 1) await sleep(100);
    }
    await row.click({ timeout: 5_000 });
  };
  await switchTo("oc-default");
  const hidden = await waitFor(async () => (await effortPill().count()) === 0, true, 15_000);
  check("a conversation on a model without effort hides the pill", hidden === true, `shown=${hidden !== true}`);
  await switchTo("oc-deepseek");
  const back = await waitFor(async () => {
    const value = await effortPill().getAttribute("title");
    return value ?? null;
  }, "Effort — Low", 15_000);
  check(
    "switching back brings the effort pill back for that conversation's model",
    back === "Effort — Low",
    `title=${back ?? "none"}`,
  );
} catch (error) {
  check("verification ran to completion", false, String(error?.message ?? error).slice(0, 200));
} finally {
  await context.close().catch(() => undefined);
}

const failed = results.filter((entry) => !entry);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 && results.length > 0 ? 0 : 1);
