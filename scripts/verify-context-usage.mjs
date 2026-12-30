#!/usr/bin/env node
// Guards the composer context-usage ring and the tool -> next-output latency:
//   - a large pinned history must not be re-serialized/resent by checkpoints or refresh;
//   - after a tool completes, the next streamed update must land promptly even while a
//     checkpoint fires; the context ring must appear from the agent's usage_update and
//     survive normal streaming without being dropped behind mirror traffic.
import { join } from "node:path";
import { createSandbox, extensionIdFromDist, loadPlaywright, cachedChromium } from "./lib/sandbox.mjs";

const root = process.cwd();
const dist = join(root, "packages", "extension", "dist");
const { chromium } = loadPlaywright();
const sandbox = createSandbox({ root, prefix: "opensider-usage-", dist });
const results = [];
const ok = (name, passed, detail = "") => {
  results.push(Boolean(passed));
  console.log(`${passed ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const context = await chromium.launchPersistentContext(sandbox.profile, {
  headless: process.env.HEADED !== "1",
  executablePath: cachedChromium(),
  bypassCSP: true,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  env: {
    ...process.env,
    NODE_OPTIONS: "",
    HOME: sandbox.home,
    FAKE_MODES: "config",
    FAKE_ACP_STEPS: "1",
    FAKE_ACP_STEP_MS: "110",
    // used,size,cost,currency -> 5% context used
    FAKE_ACP_USAGE: "45000,1000000,0.12,USD",
    FAKE_ACP_TRACE: sandbox.tracePath,
  },
});

const waitFor = async (getter, wanted, timeoutMs) => {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeoutMs) {
    last = await getter().catch(() => undefined);
    if (last === wanted) return { value: last, elapsed: Date.now() - started };
    await sleep(150);
  }
  return { value: last, elapsed: Date.now() - started, timedOut: true };
};

try {
  const id = extensionIdFromDist(dist);
  let sw;
  for (let i = 0; !sw && i < 80; i += 1) {
    sw = context.serviceWorkers().find((worker) => worker.url().includes(id));
    if (!sw) await sleep(250);
  }
  if (!sw) throw new Error("extension service worker never started");
  for (let i = 0; i < 40; i += 1) {
    if (await sw.evaluate(() => Boolean(globalThis.chrome?.storage?.local)).catch(() => false)) break;
    await sleep(250);
  }
  const now = new Date().toISOString();
  const huge = "历史工具输出 ".repeat(2_000_000); // ~14MB of CJK text: a realistic pinned transcript.
  await sw.evaluate(
    (payload) => chrome.storage.local.set({ "opensider/state": payload }),
    {
      version: 1,
      savedAt: now,
      locale: "en",
      theme: "dark",
      selectedId: "usage-active",
      selectedModelId: "",
      selectedModelByProvider: {},
      agentMode: "ask",
      selectedProviderId: "copilot",
      onboardingCompleted: true,
      sessionsOpen: false,
      sessionDrawerWidth: 248,
      sessions: [
        {
          id: "usage-active",
          title: "Usage probe",
          createdAt: now,
          updatedAt: now,
          todos: [],
          artifacts: [],
          messages: [],
        },
        {
          id: "usage-huge",
          title: "Pinned giant history",
          pinnedAt: now,
          createdAt: now,
          updatedAt: now,
          todos: [],
          artifacts: [],
          messages: [
            {
              id: "huge-1",
              role: "assistant",
              createdAt: now,
              durationMs: 1,
              content: [{ type: "text", text: huge }],
            },
          ],
        },
      ],
    },
  );

  const panel = await context.newPage();
  panel.on("pageerror", (error) => console.log("panel pageerror:", String(error).slice(0, 200)));
  await panel.setViewportSize({ width: 900, height: 620 });
  await panel.goto(`chrome-extension://${id}/src/sidepanel/index.html`);
  const composer = panel.locator('[contenteditable="true"]');
  await composer.waitFor({ timeout: 60_000 });
  await panel.getByText(/Build/).first().waitFor({ timeout: 60_000 });

  // Wait for the initial Host mirror seed to settle, then reload and make sure the large
  // unchanged history is not pushed back as a chunked full-state upload.
  const hostLog = join(sandbox.home, ".opensider", "host.log");
  const logText = async () => {
    try {
      return (await import("node:fs")).readFileSync(hostLog, "utf8");
    } catch {
      return "";
    }
  };
  const countChunkedSets = async () => ((await logText()).match(/ui\.state\.set chunks=/g) || []).length;
  const seeded = await waitFor(async () => (await countChunkedSets()) > 0, true, 30_000);
  ok("the initial large history is seeded to the Host mirror", seeded.value === true, seeded.timedOut ? "no seed seen" : "");
  await panel.waitForTimeout(1200);
  const initialSets = await countChunkedSets();
  await panel.reload();
  await composer.waitFor({ timeout: 60_000 });
  await panel.getByText(/Build/).first().waitFor({ timeout: 60_000 });
  await panel.waitForTimeout(1500);
  const afterReloadSets = await countChunkedSets();
  ok(
    "reopening a panel does not resend the unchanged giant history",
    afterReloadSets === initialSets,
    `chunked ui.state.set before=${initialSets} after=${afterReloadSets}`,
  );

  await panel.evaluate(() => {
    window.__maxFrameGap = 0;
    let last = performance.now();
    const loop = (time) => {
      window.__maxFrameGap = Math.max(window.__maxFrameGap, time - last);
      last = time;
      window.__frameRaf = requestAnimationFrame(loop);
    };
    window.__frameRaf = requestAnimationFrame(loop);
  });

  await composer.fill("please inspect the project");
  await panel.keyboard.press("Enter");
  await panel.locator(".cs-composer.is-running").waitFor({ timeout: 30_000 });

  const ring = panel.locator('button[aria-label*="context used"]');
  const ringSeen = await waitFor(async () => (await ring.count()) > 0, true, 20_000);
  ok(
    "the context ring appears from a live usage_update while a turn is running",
    ringSeen.value === true && !ringSeen.timedOut,
    ringSeen.timedOut ? "ring not found" : `appeared after ${ringSeen.elapsed}ms`,
  );
  const label = ringSeen.value ? await ring.first().getAttribute("aria-label") : null;
  ok("the ring shows the reported usage percentage", label === "5% context used", `label=${label ?? "none"}`);

  // The first tool finishes before the step script continues; the next text arrives shortly
  // after. Measure the gap to catch any mirror/persistence stall in the stream path.
  const nextText = panel.getByText(/The transcript uses scrollTop/).first();
  const textSeen = await waitFor(async () => (await nextText.count()) > 0, true, 20_000);
  ok("the stream resumes after the tool completes", textSeen.value === true, textSeen.timedOut ? "no next text" : `${textSeen.elapsed}ms after ring`);

  const finished = await waitFor(
    async () => (await panel.locator(".cs-composer.is-running").count()) === 0,
    true,
    40_000,
  );
  ok("the scripted turn completes", finished.value === true, finished.timedOut ? "turn did not finish" : "");
  const ringAfter = await waitFor(async () => (await ring.count()) > 0, true, 5_000);
  ok("the context ring stays visible after the turn finishes", ringAfter.value === true);
  const maxGap = await panel.evaluate(() => {
    cancelAnimationFrame(window.__frameRaf);
    return Math.round(window.__maxFrameGap);
  });
  ok("streaming does not stall the panel on large-history serialization", maxGap < 2000, `maxFrameGap=${maxGap}ms`);
  const duringTurnSets = await countChunkedSets();
  ok(
    "running checkpoints do not upload the unchanged giant history",
    duringTurnSets === afterReloadSets,
    `before=${afterReloadSets} after=${duringTurnSets}`,
  );

  // Finishing a turn persists the usage snapshot; reopening the panel must keep the ring
  // instead of dropping it until the next agent update.
  await sleep(1400);
  await panel.reload();
  await composer.waitFor({ timeout: 60_000 });
  const ringReloaded = await waitFor(
    async () => (await panel.locator('button[aria-label*="context used"]').count()) > 0,
    true,
    10_000,
  );
  const reloadedLabel = ringReloaded.value
    ? await panel.locator('button[aria-label*="context used"]').first().getAttribute("aria-label")
    : null;
  ok(
    "the context ring survives a panel reload",
    ringReloaded.value === true && reloadedLabel === "5% context used",
    `label=${reloadedLabel ?? "none"}`,
  );
} catch (error) {
  ok("usage verification ran to completion", false, String(error?.message ?? error).slice(0, 300));
} finally {
  await context.close().catch(() => undefined);
}

const failed = results.filter((entry) => !entry);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 && results.length > 0 ? 0 : 1);
