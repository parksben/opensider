#!/usr/bin/env node
// Verifies the "Regenerate" action end to end: clicking regenerate on the second reply
// resets the daemon branch to the prior context, actually invokes the Agent again, keeps
// the regenerated branch across a panel reload and leaves the revision usable for the
// next message.
//
//   node scripts/verify-regenerate.mjs
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const CHUNKS = 4;
const CHUNK_MS = 40;

const results = [];
const ok = (name, value, detail = "") => check(name, value, detail, results);

const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><head><title>fixture</title></head><body><h1>fixture page</h1></body></html>`);
});
const port = await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

const sandbox = createSandbox({ root, prefix: "opensider-regen-", dist });
const { tracePath } = sandbox;
const journalDir = join(sandbox.home, ".opensider", "connectors", "state", "feishu", "journal");
const journalEvents = () => {
  if (!existsSync(journalDir)) return [];
  const events = [];
  for (const name of readdirSync(journalDir).filter((file) => file.endsWith(".jsonl"))) {
    const lines = readFileSync(join(journalDir, name), "utf8").split("\n").filter((line) => line.trim());
    for (const line of lines) events.push(JSON.parse(line));
  }
  return events;
};
const trace = () => {
  if (!existsSync(tracePath)) return [];
  return readFileSync(tracePath, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (predicate, timeout = 30_000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await sleep(100);
  }
  return false;
};

const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, {
  dist,
  sandbox,
  env: {
    FAKE_ACP_CHUNKS: String(CHUNKS),
    FAKE_ACP_CHUNK_MS: String(CHUNK_MS),
    FAKE_ACP_TRACE: tracePath,
    FAKE_ACP_TURN_FILE: join(sandbox.dir, "turn-counter"),
    FAKE_ACP_TRACE_FULL: "1",
  },
});

let panel;
try {
  const worker = await waitForWorker(context);
  const extensionId = new URL(worker.url()).host;
  ok("extension service worker started", Boolean(extensionId));

  const fixture = await context.newPage();
  await fixture.goto(`http://127.0.0.1:${port}/`);
  await fixture.bringToFront();

  panel = await context.newPage();
  if (process.env.E2E_DEBUG) {
    panel.on("console", (msg) => console.log(`[panel] ${msg.type()}: ${msg.text()}`));
    panel.on("pageerror", (error) => console.log(`[panel] error: ${error.message}`));
  }
  await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  await panel.bringToFront();

  const composer = panel.locator('[contenteditable="true"]');
  await composer.waitFor({ state: "visible", timeout: 30_000 });
  ok("the sidepanel connected to the fake agent", true);

  const bodyText = () => panel.evaluate(() => document.body.innerText);
  const send = async (text) => {
    await composer.click();
    await panel.keyboard.type(text);
    await panel.keyboard.press("Enter");
  };
  const assistantEvents = () => journalEvents().filter((event) => event.role === "assistant" && event.text);
  const waitForTurn = (label) =>
    waitFor(() => assistantEvents().some((event) => String(event.text ?? "").includes(`T${label}.${CHUNKS - 1}`)));

  await send("alpha message");
  ok("the first turn completed", await waitForTurn(1), JSON.stringify(assistantEvents().map((e) => e.text)));
  await send("beta message");
  ok("the second turn completed", await waitForTurn(2));

  const beforeRegenerate = await bodyText();
  ok("the transcript shows the second reply", beforeRegenerate.includes(`T2.${CHUNKS - 1}`));

  const betaReply = panel.locator('[data-thread-anchor]', { hasText: `T2.${CHUNKS - 1}` }).last();
  await betaReply.hover();
  const regenerateButton = betaReply.getByRole("button", { name: /Regenerate|重新生成/ });
  await regenerateButton.click();

  ok(
    "regenerate actually invoked the agent again",
    await waitForTurn(3),
    JSON.stringify(assistantEvents().map((e) => String(e.text).slice(0, 30))),
  );
  ok(
    "regenerate succeeded without an error",
    await waitFor(async () => {
      const text = await bodyText();
      return !text.includes("unknown daemon request") && !text.includes("conversation history changed");
    }),
    await bodyText(),
  );

  const regenerated = await bodyText();
  ok("the regenerated reply is visible", regenerated.includes(`T3.${CHUNKS - 1}`), regenerated.slice(0, 400));
  ok("the old reply is gone", !regenerated.includes(`T2.${CHUNKS - 1}`));
  ok(
    "the user message is not duplicated",
    (regenerated.match(/beta message/g) ?? []).length === 1,
    `${(regenerated.match(/beta message/g) ?? []).length} occurrences`,
  );

  const eventsAfter = journalEvents().filter((event) => event.type === "message");
  ok("the journal holds the regenerated branch", eventsAfter.length === 4, `${eventsAfter.length} events`);
  ok(
    "the journal replaced the old reply",
    !eventsAfter.some((event) => String(event.text ?? "").includes(`T2.${CHUNKS - 1}`)) &&
      eventsAfter.some((event) => String(event.text ?? "").includes(`T3.${CHUNKS - 1}`)),
  );

  const prompts = trace().filter(
    (event) =>
      event.event === "prompt" && !String(event.text ?? "").startsWith("Write a concise title for this chat"),
  );
  const regenPrompt = String(prompts[prompts.length - 1]?.text ?? "");
  ok("the agent received the regenerate prompt", regenPrompt.includes("beta message"), `saw ${prompts.length} prompts`);
  ok(
    "the regenerate prompt kept the prior context",
    regenPrompt.includes("alpha message") && regenPrompt.includes("T1."),
    regenPrompt.slice(0, 120),
  );

  await panel.reload();
  await composer.waitFor({ state: "visible", timeout: 30_000 });
  const reloaded = await waitFor(async () => {
    const text = await bodyText();
    return text.includes("alpha message") && text.includes("beta message") && text.includes(`T3.${CHUNKS - 1}`);
  });
  ok("the reloaded panel keeps the regenerated branch", reloaded);
  ok(
    "the reloaded panel never brings back the old reply",
    await waitFor(async () => !(await bodyText()).includes(`T2.${CHUNKS - 1}`)),
  );
  // Let the post-reload connectors.state arrive and adopt the daemon revision.
  await panel.getByRole("button", { name: /GitHub Copilot/ }).first().waitFor({ state: "visible", timeout: 30_000 }).catch(() => undefined);
  await panel.waitForTimeout(500);

  await send("gamma message");
  ok(
    "a follow-up turn works after regenerate",
    await waitForTurn(4),
    JSON.stringify(assistantEvents().map((e) => String(e.text ?? "").slice(0, 24))),
  );

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) {
    console.log(`--- panel text ---\n${await bodyText()}\n------------------`);
  }
  process.exitCode = failed.length > 0 ? 1 : 0;
} catch (error) {
  console.log(`--- panel text ---\n${panel ? await panel.evaluate(() => document.body.innerText) : ""}\n------------------`);
  throw error;
} finally {
  await context.close();
  server.close();
}
