import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const CHUNKS = 4;
const CHUNK_MS = 60;

const results = [];
const ok = (name, value, detail) => check(name, value, detail, results);

const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><head><title>fixture</title></head><body><h1>fixture page</h1></body></html>`);
});
const port = await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

const sandbox = createSandbox({ root, prefix: "opensider-e2e-", dist });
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
  const assistantEvents = () => journalEvents().filter((event) => event.role === "assistant");
  const waitForTurn = (label) =>
    waitFor(() => assistantEvents().some((event) => String(event.text ?? "").includes(`T${label}.${CHUNKS - 1}`)));

  // 1. Two completed exchanges fill the journal and the transcript.
  await send("alpha message");
  ok("the first turn completed", await waitForTurn(1), JSON.stringify(assistantEvents().map((e) => e.text)));

  await send("beta message");
  ok("the second turn completed", await waitForTurn(2));
  ok("the journal holds both exchanges", journalEvents().length === 4, `${journalEvents().length} events`);
  const fullTranscript = await bodyText();
  ok(
    "the transcript shows both exchanges",
    fullTranscript.includes("alpha message") && fullTranscript.includes("beta message"),
  );

  // 2. Restore the checkpoint of the second user message: it removes that message and
  // everything after it, keeping the first exchange as prior context.
  const betaTurn = panel.locator("[data-user-turn-id]", { hasText: "beta message" });
  await betaTurn.hover();
  const checkpointButton = betaTurn.getByRole("button", { name: /Restore Checkpoint|恢复检查点/ });
  await checkpointButton.click();
  const confirmButton = panel.getByRole("button", { name: /^(Confirm|确认)$/ });
  await confirmButton.waitFor({ state: "visible", timeout: 5_000 });
  await confirmButton.click();

  const truncated = await waitFor(async () => {
    const text = await bodyText();
    return !text.includes("beta message") && journalEvents().length === 2;
  });
  ok("restoring the checkpoint drops the later exchange", truncated, `${journalEvents().length} journal events`);

  const restoredTranscript = await bodyText();
  ok(
    "the restored transcript keeps the kept exchange",
    restoredTranscript.includes("alpha message") && /T1\.\d+/.test(restoredTranscript),
  );
  ok(
    "the restored transcript removed the clicked message",
    !restoredTranscript.includes("beta message"),
  );
  ok(
    "the restored transcript no longer shows the dropped reply",
    !/T2\.\d+/.test(restoredTranscript),
    (restoredTranscript.match(/T2\.\d+/g) ?? []).slice(0, 5).join(" "),
  );
  const journalAfterRestore = journalEvents();
  ok(
    "the journal was rewritten to the restored prefix",
    journalAfterRestore.length === 2 &&
      journalAfterRestore[0].role === "user" &&
      journalAfterRestore[0].text === "alpha message" &&
      !journalAfterRestore.some((event) => String(event.text ?? "").includes("beta")),
    journalAfterRestore.map((event) => `${event.role}:${String(event.text).slice(0, 20)}`).join(" | "),
  );

  // 3. A new message after the restore must carry only the restored context.
  await send("gamma message");
  ok("the third turn completed", await waitForTurn(3), JSON.stringify(assistantEvents().map((e) => String(e.text).slice(0, 24))));
  const prompts = trace().filter(
    (event) =>
      event.event === "prompt" && !String(event.text ?? "").startsWith("Write a concise title for this chat"),
  );
  const gammaPrompt = String(prompts[2]?.text ?? "");
  ok("the agent received the post-restore prompt", gammaPrompt.includes("gamma message"), `saw ${prompts.length} prompts`);
  ok(
    "the post-restore prompt carries the kept context",
    gammaPrompt.includes("alpha message") && gammaPrompt.includes("T1."),
    gammaPrompt.slice(0, 120),
  );
  ok("the post-restore prompt dropped the removed context", !gammaPrompt.includes("beta message"));

  // 4. The restore survives a panel reload: the daemon journal is the source of truth.
  await panel.reload();
  await composer.waitFor({ state: "visible", timeout: 30_000 });
  const reloaded = await waitFor(async () => {
    const text = await bodyText();
    return text.includes("alpha message") && text.includes("gamma message");
  });
  ok("the reloaded panel keeps the restored branch", reloaded);
  const reloadedText = await bodyText();
  ok("the reloaded panel never brings back the dropped message", !reloadedText.includes("beta message"));
  ok("the reloaded panel keeps the kept exchange", /T1\.\d+/.test(reloadedText));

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
