#!/usr/bin/env node
// Verifies the live turn's minimum-height stage:
//
//   while a turn streams, the area under the user's message reserves a stage height that
//   only grows: steps can get taller, but replacing a tall step with a shorter one must not
//   shrink the stage and pull history / the user message back down. When the turn ends the
//   live class and inline floor are released so the folded message settles to its real height.
//
//   node scripts/verify-live-stage.mjs
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const results = [];
const ok = (name, value, detail = "") => check(name, value, detail, results);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sandbox = createSandbox({ root, prefix: "opensider-stage-", dist });
const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, {
  dist,
  sandbox,
  env: {
    FAKE_ACP_STEPS: "1",
    FAKE_ACP_STEP_MS: "300",
    FAKE_ACP_TRACE: sandbox.tracePath,
    // 首帧故意晚到 1.2s：这段时间舞台里应该写着「思考中」。
    FAKE_ACP_FIRST_MS: "1200",
  },
});
try {
  const worker = await waitForWorker(context, 60_000);
  for (let i = 0; i < 40; i += 1) {
    if (await worker.evaluate(() => Boolean(globalThis.chrome?.storage?.local)).catch(() => false)) break;
    await sleep(250);
  }
  const now = new Date().toISOString();
  await worker.evaluate((payload) => chrome.storage.local.set({ "opensider/state": payload }), {
    version: 1, savedAt: now, locale: "en", theme: "dark", selectedId: "s1",
    selectedModelId: "", selectedModelByProvider: {}, agentMode: "ask",
    selectedProviderId: "copilot", onboardingCompleted: true, sessionsOpen: false,
    sessionDrawerWidth: 248,
    sessions: [{ id: "s1", title: "stage", createdAt: now, updatedAt: now, todos: [], artifacts: [], messages: [] }],
  });

  const panel = await context.newPage();
  panel.on("pageerror", (error) => console.log(`[panel] ${error.message}`));
  await panel.setViewportSize({ width: 420, height: 820 });
  await panel.goto(`chrome-extension://${sandbox.extensionId}/src/sidepanel/index.html`);
  await panel.bringToFront();
  const composer = panel.locator('[contenteditable="true"]');
  await composer.waitFor({ state: "visible", timeout: 40_000 });

  const hostLog = join(sandbox.home, ".opensider", "host.log");
  const ready = () => existsSync(hostLog) && readFileSync(hostLog, "utf8").includes("acp runtime ready");
  // The panel's auto-connect races the first host scan in a fresh profile; a reload after
  // the scan has been cached is the same nudge the other verification scripts use.
  for (let attempt = 0; attempt < 4 && !ready(); attempt += 1) {
    for (let i = 0; i < 50 && !ready(); i += 1) await sleep(300);
    if (ready()) break;
    await panel.reload();
    await composer.waitFor({ state: "visible", timeout: 30_000 });
  }
  ok("runtime ready", ready());
  if (!ready()) throw new Error("agent runtime did not come up");

  await panel.evaluate(() => {
    window.__liveSamples = [];
    const sample = () => {
      const stage = document.querySelector(".cs-live-stage");
      if (stage) {
        const bubbles = [...document.querySelectorAll(".cs-user-bubble")];
        const user = bubbles[bubbles.length - 1];
        const content = stage.firstElementChild;
        window.__liveSamples.push({
          t: performance.now(),
          h: Math.round(stage.getBoundingClientRect().height * 10) / 10,
          ch: content ? Math.round(content.getBoundingClientRect().height * 10) / 10 : null,
          ut: user ? Math.round(user.getBoundingClientRect().top * 10) / 10 : null,
          pending: stage.hasAttribute("data-live-stage"),
        });
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

  await composer.click();
  await panel.keyboard.type("First turn: show the stage.");
  await panel.keyboard.press("Enter");
  await panel.locator(".cs-user-bubble").first().waitFor({ state: "visible", timeout: 15_000 });
  await panel.locator(".cs-live-stage").first().waitFor({ state: "attached", timeout: 15_000 });
  ok("a stage appears as soon as the turn starts", (await panel.locator(".cs-live-stage").count()) >= 1);
  const pending = panel.locator('[data-live-stage="pending"]');
  const pendingShown = await pending
    .waitFor({ state: "visible", timeout: 6000 })
    .then(() => true)
    .catch(() => false);
  ok("the pending stage shows a thinking label", pendingShown && /Thinking/.test(await pending.innerText()), pendingShown ? (await pending.innerText()).trim() : "no pending stage");
  ok(
    "the thinking label carries the spinner",
    pendingShown && (await pending.locator(".cs-braille-spin").count()) === 1,
  );
  // The pending placeholder is replaced by the assistant frame once the first chunk lands;
  // measure the frame, not the detached placeholder.
  const stage = panel.locator('.cs-live-stage:not([data-live-stage="pending"])').first();
  await stage.waitFor({ state: "visible", timeout: 15_000 });
  const height = await stage.evaluate((el) => el.offsetHeight);
  ok("the stage reserves a minimum height", height >= 180, `${height}px`);

  const positions = [];
  for (let i = 0; i < 24; i += 1) {
    positions.push(await panel.evaluate(() => {
      const bubbles = [...document.querySelectorAll(".cs-user-bubble")];
      const user = bubbles[bubbles.length - 1];
      return user ? Math.round(user.getBoundingClientRect().top * 10) / 10 : null;
    }));
    await sleep(50);
  }
  const tops = positions.filter((value) => typeof value === "number");
  const spread = Math.max(...tops) - Math.min(...tops);
  ok("the user message does not jitter while the turn streams", spread <= 4, `${spread}px spread`);

  const trace = () => {
    if (!existsSync(sandbox.tracePath)) return [];
    return readFileSync(sandbox.tracePath, "utf8").split("\n").filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return {}; } });
  };
  for (let i = 0; i < 200 && !trace().some((entry) => entry.event === "end" && entry.turn === 1); i += 1) await sleep(150);
  ok("turn 1 ended", trace().some((entry) => entry.event === "end" && entry.turn === 1));

  let stageReleased = false;
  for (let i = 0; i < 40; i += 1) {
    if ((await panel.locator(".cs-live-stage").count()) === 0) {
      stageReleased = true;
      break;
    }
    await sleep(100);
  }
  ok("the finished turn releases its live stage", stageReleased);

  const finished = await panel.evaluate(() => {
    const frames = [...document.querySelectorAll("[data-thread-anchor]")];
    const last = frames[frames.length - 1];
    if (!last) return null;
    return {
      staged: last.classList.contains("cs-live-stage"),
      minHeight: last.style.minHeight,
      height: Math.round(last.getBoundingClientRect().height * 10) / 10,
    };
  });
  ok(
    "the finished message has no live class or inline floor",
    finished && !finished.staged && finished.minHeight === "",
    JSON.stringify(finished),
  );

  const liveSamples = await panel.evaluate(() => window.__liveSamples ?? []);
  let maxStageDrop = 0;
  let maxUserDown = 0;
  let maxStageHeight = 0;
  let maxContentHeight = 0;
  let contentDrops = 0;
  let maxContentDrop = 0;
  for (let index = 0; index < liveSamples.length; index += 1) {
    const sample = liveSamples[index];
    const previous = liveSamples[index - 1];
    maxStageHeight = Math.max(maxStageHeight, sample.h);
    if (typeof sample.ch === "number") maxContentHeight = Math.max(maxContentHeight, sample.ch);
    if (!previous) continue;
    maxStageDrop = Math.max(maxStageDrop, previous.h - sample.h);
    if (typeof sample.ut === "number" && typeof previous.ut === "number") {
      maxUserDown = Math.max(maxUserDown, sample.ut - previous.ut);
    }
    if (typeof sample.ch === "number" && typeof previous.ch === "number") {
      const contentDrop = previous.ch - sample.ch;
      if (contentDrop > 4 && sample.h >= previous.h - 1) {
        contentDrops += 1;
        maxContentDrop = Math.max(maxContentDrop, contentDrop);
      }
    }
  }
  ok("the live stage was sampled across the turn", liveSamples.length >= 60, `${liveSamples.length} frames`);
  ok(
    "the live stage height never shrinks while the turn runs",
    maxStageDrop <= 1,
    `max drop ${maxStageDrop.toFixed(1)}px, max height ${maxStageHeight.toFixed(1)}px`,
  );
  ok(
    "the user message never moves down while the turn runs",
    maxUserDown <= 1,
    `max downward move ${maxUserDown.toFixed(1)}px`,
  );
  ok(
    "a shorter step was held by the live floor instead of shrinking the stage",
    contentDrops > 0 && maxStageHeight > height + 8,
    `content drops ${contentDrops} (max ${maxContentDrop.toFixed(1)}px), content max ${maxContentHeight.toFixed(1)}px, stage max ${maxStageHeight.toFixed(1)}px vs base ${height}px`,
  );
  ok(
    "the folded message settles smaller than the live stage",
    finished && finished.height < maxStageHeight,
    `${finished?.height ?? "?"}px vs ${maxStageHeight.toFixed(1)}px`,
  );

  const firstFrame = await panel.locator("[data-thread-anchor]").last().elementHandle();
  await composer.click();
  await panel.keyboard.type("Second turn: keep the old message settled.");
  await panel.keyboard.press("Enter");
  await sleep(800);
  const oldStillStaged = await firstFrame.evaluate((el) => el.classList.contains("cs-live-stage"));
  ok("the previous turn's message stays settled when the next turn starts", !oldStillStaged);
  ok("the new turn has its own stage", (await panel.locator(".cs-live-stage").count()) >= 1);
} finally {
  await context.close().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
