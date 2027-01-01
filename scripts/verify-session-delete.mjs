#!/usr/bin/env node
// Verifies session deletion durability end to end: deleting a session removes it from
// the panel and the Host mirror, and a stale pre-deletion Host mirror + body file written
// back to disk before a panel reload cannot resurrect it (the persisted tombstone wins
// and the Host is cleaned up again).
//
//   node scripts/verify-session-delete.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const CHUNKS = 3;
const CHUNK_MS = 30;

const results = [];
const ok = (name, value, detail = "") => check(name, value, detail, results);

const sandbox = createSandbox({ root, prefix: "opensider-delete-", dist });
const opensiderDir = join(sandbox.home, ".opensider");
const indexFile = join(opensiderDir, "ui-state.json");
const bodyFile = (id) => join(opensiderDir, "sessions", `${id}.json`);
const journalDir = join(opensiderDir, "connectors", "state", "feishu", "journal");
const hasAssistantReplyFor = (userText) => {
  if (!existsSync(journalDir)) return false;
  for (const name of readdirSync(journalDir).filter((file) => file.endsWith(".jsonl"))) {
    const events = readFileSync(join(journalDir, name), "utf8")
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line));
    const user = events.find((event) => event.role === "user" && event.text === userText);
    if (user && events.some((event) => event.id === `${user.id}-assistant`)) return true;
  }
  return false;
};
const readIndex = () => {
  try {
    return JSON.parse(readFileSync(indexFile, "utf8"));
  } catch {
    return undefined;
  }
};
const indexIds = (index) => {
  const rows = Array.isArray(index?.sessions) ? index.sessions : [];
  return rows.map((row) => (row && typeof row === "object" ? row.id : "")).filter(Boolean);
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
    FAKE_ACP_TURN_FILE: join(sandbox.dir, "turn-counter"),
  },
});

let panel;
try {
  const worker = await waitForWorker(context);
  const extensionId = new URL(worker.url()).host;
  ok("extension service worker started", Boolean(extensionId));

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

  const pinSidebar = panel.getByRole("button", { name: /Pin sidebar|列表常驻/ });
  if (await pinSidebar.count()) {
    await pinSidebar.first().click().catch(() => undefined);
  }

  const bodyText = () => panel.evaluate(() => document.body.innerText);
  const send = async (text) => {
    await composer.click();
    await panel.keyboard.type(text);
    await panel.keyboard.press("Enter");
  };
  const waitForText = (needle) => waitFor(async () => (await bodyText()).includes(needle));
  const sessionIds = () =>
    panel.evaluate(() =>
      [...document.querySelectorAll("[data-session-id]")]
        .map((node) => node.getAttribute("data-session-id") || "")
        .filter(Boolean),
    );
  const readCacheMeta = () =>
    panel.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open("opensider-ui", 1);
          open.onerror = () => resolve({});
          open.onsuccess = () => {
            const db = open.result;
            const request = db.transaction("state", "readonly").objectStore("state").get("meta");
            request.onsuccess = () => {
              db.close();
              resolve({
                deletedSessions: request.result?.deletedSessions ?? {},
                sessionOrder: request.result?.sessionOrder ?? [],
              });
            };
            request.onerror = () => {
              db.close();
              resolve({});
            };
          };
        }),
    );
  const readCacheDeleted = async () => (await readCacheMeta()).deletedSessions ?? {};

  await send("keep this session");
  ok("the first session turn completed", await waitFor(() => hasAssistantReplyFor("keep this session")));
  const firstIds = await sessionIds();

  await panel.getByRole("button", { name: /^(New chat|新会话)$/ }).click();
  await send("delete this session");
  ok("the second session turn completed", await waitFor(() => hasAssistantReplyFor("delete this session")));
  const allIds = await sessionIds();
  const doomedId = allIds.find((id) => !firstIds.includes(id)) ?? "";
  ok("the new session is listed", Boolean(doomedId), JSON.stringify(allIds));

  ok(
    "the Host mirror contains the new session before deletion",
    await waitFor(() => indexIds(readIndex()).includes(doomedId) && existsSync(bodyFile(doomedId))),
  );
  const staleIndex = readFileSync(indexFile, "utf8");
  const staleBody = readFileSync(bodyFile(doomedId), "utf8");

  const doomedRow = panel.locator(`[data-session-id="${doomedId}"]`);
  await doomedRow.hover();
  await doomedRow.getByRole("button", { name: /^(Delete|删除)$/ }).click();
  const confirm = panel.getByRole("dialog").getByRole("button", { name: /^(Delete|删除)$/ });
  await confirm.waitFor({ state: "visible", timeout: 5_000 });
  await confirm.click();
  ok("the deleted session disappears from the panel", await waitFor(async () => !(await sessionIds()).includes(doomedId)));

  ok(
    "the deletion reaches the Host mirror",
    await waitFor(() => !indexIds(readIndex()).includes(doomedId)),
    `index=${JSON.stringify(indexIds(readIndex()))}`,
  );
  ok("the deleted session body file is cleaned up", await waitFor(() => !existsSync(bodyFile(doomedId))));
  ok(
    "the tombstone is persisted in the local cache",
    await waitFor(async () => Boolean((await readCacheDeleted())[doomedId])),
  );

  // Simulate a stale mirror replay (pre-deletion index + body written back to disk)
  // before the panel reloads. The persisted tombstone must still win.
  writeFileSync(indexFile, staleIndex);
  await panel.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
  if (!existsSync(bodyFile(doomedId))) {
    writeFileSync(bodyFile(doomedId), staleBody);
  }
  ok("stale mirror fixture restored", indexIds(readIndex()).includes(doomedId));

  await panel.reload();
  await composer.waitFor({ state: "visible", timeout: 30_000 });
  await waitForText("keep this session");
  await panel.waitForTimeout(300);
  const cacheAfterReload = await readCacheMeta();
  ok(
    "the reloaded cache still carries the tombstone",
    Boolean(cacheAfterReload.deletedSessions?.[doomedId]),
    JSON.stringify(cacheAfterReload.deletedSessions),
  );
  ok(
    "the deleted session does not come back after reload",
    !(await sessionIds()).includes(doomedId),
    `sessions=${JSON.stringify(await sessionIds())} cacheOrder=${JSON.stringify(cacheAfterReload.sessionOrder)}`,
  );
  ok(
    "the Host mirror is cleaned again after reload",
    await waitFor(() => !indexIds(readIndex()).includes(doomedId)),
    `index=${JSON.stringify(indexIds(readIndex()))}`,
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
}
