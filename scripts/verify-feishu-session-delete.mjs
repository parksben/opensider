#!/usr/bin/env node
// Verifies deleting Feishu group sessions does not resurrect them:
//   - an active external binding's journal still restores its session
//   - an orphan feishu-group-* journal without a binding is not replayed
//   - deleting a journal-backed group session survives a connectors.state refresh/reload
//   - deleting a cached feishu-group-* session without a binding still unbinds/cleans its journal
//   - a genuinely newer journal message after deletion can create a fresh session
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const results = [];
const ok = (name, value, detail = "") => check(name, value, detail, results);

const sandbox = createSandbox({ root, prefix: "opensider-feishu-delete-", dist });
const connectorsDir = join(sandbox.home, ".opensider", "connectors");
const feishuDir = join(connectorsDir, "state", "feishu");
const journalDir = join(feishuDir, "journal");
mkdirSync(journalDir, { recursive: true });
writeFileSync(
  join(connectorsDir, "connectors.json"),
  JSON.stringify({
    version: 1,
    connectors: [
      {
        id: "feishu",
        kind: "builtin",
        enabled: true,
        config: {
          profile: "opensider-test",
          appId: "cli_test",
          authorized: "1",
          authMode: "managed",
          permissionsOk: "1",
        },
      },
    ],
  }),
);

const now = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const OLD = new Date(now - 5 * DAY).toISOString();
const BOUND_SESSION = "feishu-group-oc_bound";
const SAVED_SESSION = "feishu-group-oc_saved";
const ORPHAN_SESSION = "feishu-group-oc_orphan";
const LEGACY_SESSION = "feishu-group-oc_legacy";

writeFileSync(
  join(feishuDir, "state.json"),
  JSON.stringify({
    bindings: {
      oc_bound: {
        chatId: "oc_bound",
        name: "Bound group",
        sessionId: BOUND_SESSION,
        origin: "external",
        canDissolve: true,
        respondToAll: true,
        respondToOthers: false,
        memberCount: 2,
        createdAt: now - 10 * DAY,
        updatedAt: now - DAY,
      },
    },
  }),
);
const writeJournal = (sessionId, rows) =>
  writeFileSync(
    join(journalDir, `${sessionId}.jsonl`),
    rows.map((row) => JSON.stringify(row)).join("\n") + "\n",
  );
writeJournal(BOUND_SESSION, [
  { type: "message", id: "bound-u1", role: "user", text: "bound question", source: "feishu", createdAt: OLD },
  { type: "message", id: "bound-u1-assistant", role: "assistant", text: "bound answer", source: "feishu", createdAt: OLD },
]);
writeJournal(ORPHAN_SESSION, [
  { type: "message", id: "orphan-u1", role: "user", text: "orphan old", source: "feishu", createdAt: OLD },
]);
writeJournal(LEGACY_SESSION, [
  { type: "message", id: "legacy-u1", role: "user", text: "legacy old", source: "feishu", createdAt: OLD },
]);

const defaultSocket = join(connectorsDir, "daemon.sock");
const socketPath =
  defaultSocket.length <= 96
    ? defaultSocket
    : join(tmpdir(), `osd-${createHash("sha256").update(defaultSocket).digest("hex").slice(0, 16)}.sock`);
mkdirSync(dirname(socketPath), { recursive: true });
const clients = new Set();
const unbindRequests = [];
const ipcServer = net.createServer((socket) => {
  clients.add(socket);
  socket.on("close", () => clients.delete(socket));
  socket.setEncoding("utf8");
  let buffer = "";
  socket.on("data", (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (!line.trim()) continue;
      let request;
      try {
        request = JSON.parse(line);
      } catch {
        continue;
      }
      if (request.type === "ping") {
        socket.write(`${JSON.stringify({ type: "response", id: request.id, ok: true })}\n`);
        continue;
      }
      if (request.event === "feishu.unbind") {
        unbindRequests.push(request.payload ?? {});
      }
      const data = request.event === "status" ? { version: "dev", startedAt: Date.now() } : {};
      socket.write(`${JSON.stringify({ type: "response", id: request.id, ok: true, data })}\n`);
    }
  });
});
await new Promise((resolve, reject) => {
  ipcServer.once("error", reject);
  ipcServer.listen(socketPath, resolve);
});
const broadcast = (event, payload) => {
  const line = `${JSON.stringify({ type: "event", event, payload })}\n`;
  for (const socket of clients) socket.write(line);
};

const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, { dist, sandbox });
context.addInitScript(() => {
  try {
    localStorage.setItem("opensider/locale", "en");
    localStorage.setItem("opensider/theme", "light");
  } catch {
    // not an extension document yet
  }
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (getter, timeout = 20_000) => {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await Promise.resolve().then(getter).catch(() => false);
    if (value) return value;
    await sleep(150);
  }
  return false;
};

let panel;
try {
  const worker = await waitForWorker(context);
  const extensionId = new URL(worker.url()).host;
  await worker.evaluate(
    async ({ stamp, legacyDeletedAt, savedId }) => {
      await chrome.storage.local.set({
        "opensider/state": {
          version: 1,
          savedAt: new Date(stamp).toISOString(),
          locale: "en",
          theme: "light",
          selectedId: savedId,
          selectedProviderId: "copilot",
          onboardingCompleted: true,
          activeTab: "sessions",
          drawerPinned: true,
          deletedSessions: { [legacyDeletedAt.id]: legacyDeletedAt.at },
          sessions: [
            {
              id: savedId,
              title: "Saved orphan",
              createdAt: new Date(stamp - 60_000).toISOString(),
              updatedAt: new Date(stamp - 60_000).toISOString(),
              messages: [],
              todos: [],
            },
          ],
        },
      });
    },
    {
      stamp: now,
      legacyDeletedAt: { id: LEGACY_SESSION, at: new Date(now - 60_000).toISOString() },
      savedId: SAVED_SESSION,
    },
  );

  panel = await context.newPage();
  await panel.setViewportSize({ width: 960, height: 860 });
  panel.on("pageerror", (error) => {
    if (process.env.E2E_DEBUG) console.log(`[panel] error: ${error.message}`);
  });
  await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  const composer = panel.locator('[contenteditable="true"]');
  await composer.waitFor({ state: "visible", timeout: 30_000 });
  const pinSidebar = panel.getByRole("button", { name: /Pin sidebar|列表常驻/ });
  if (await pinSidebar.count()) {
    await pinSidebar.first().click().catch(() => undefined);
  }

  const sessionIds = () =>
    panel.evaluate(() =>
      [...document.querySelectorAll("[data-session-id]")]
        .map((node) => node.getAttribute("data-session-id") || "")
        .filter(Boolean),
    );
  const bodyText = () => panel.evaluate(() => document.body.innerText);
  const readCacheDeleted = () =>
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
              resolve(request.result?.deletedSessions ?? {});
            };
            request.onerror = () => {
              db.close();
              resolve({});
            };
          };
        }),
    );
  const waitForSession = (id) => waitFor(async () => (await sessionIds()).includes(id));

  ok("active external-binding journal restores its group session", await waitForSession(BOUND_SESSION));
  ok("cached external group session without a binding is present before deletion", await waitForSession(SAVED_SESSION));
  const initialIds = await sessionIds();
  ok(
    "orphan and legacy-tombstoned group journals do not create sessions",
    !initialIds.includes(ORPHAN_SESSION) && !initialIds.includes(LEGACY_SESSION),
    JSON.stringify(initialIds),
  );

  const deleteRow = async (id) => {
    const row = panel.locator(`[data-session-id="${id}"]`);
    await row.waitFor({ state: "visible", timeout: 10_000 });
    await row.hover();
    await row.getByRole("button", { name: /^(Delete|删除)$/ }).click();
    const confirm = panel.getByRole("dialog").getByRole("button", { name: /^(Delete|删除)$/ });
    await confirm.waitFor({ state: "visible", timeout: 5_000 });
    await confirm.click();
    return waitFor(async () => !(await sessionIds()).includes(id));
  };

  ok("deleting the bound group session removes it from the panel", await deleteRow(BOUND_SESSION));
  ok(
    "deleting the bound group session requests feishu.unbind",
    await waitFor(() =>
      unbindRequests.some(
        (payload) => payload.sessionId === BOUND_SESSION && payload.chatId === "oc_bound",
      ),
    ),
    JSON.stringify(unbindRequests),
  );

  ok("deleting the cached group session without a binding removes it", await deleteRow(SAVED_SESSION));
  ok(
    "no-binding group deletion still requests feishu.unbind with the chat id from the session id",
    await waitFor(() =>
      unbindRequests.some(
        (payload) => payload.sessionId === SAVED_SESSION && payload.chatId === "oc_saved",
      ),
    ),
    JSON.stringify(unbindRequests),
  );

  ok(
    "both deletions are persisted as tombstones before reload",
    await waitFor(async () => {
      const deleted = await readCacheDeleted();
      return Boolean(deleted[BOUND_SESSION]) && Boolean(deleted[SAVED_SESSION]);
    }),
    JSON.stringify(await readCacheDeleted()),
  );

  // Reload to hydrate tombstones + receive a fresh connectors.state carrying the old journal.
  await panel.reload();
  await composer.waitFor({ state: "visible", timeout: 30_000 });
  await sleep(800);
  const afterReload = await sessionIds();
  ok(
    "deleted group sessions do not come back after reload and connectors.state refresh",
    !afterReload.includes(BOUND_SESSION) &&
      !afterReload.includes(SAVED_SESSION) &&
      !afterReload.includes(ORPHAN_SESSION) &&
      !afterReload.includes(LEGACY_SESSION),
    JSON.stringify(afterReload),
  );

  const newerAt = new Date(Date.now() + 60_000).toISOString();
  broadcast("feishu.message", {
    sessionId: BOUND_SESSION,
    message: {
      id: "bound-new-1",
      role: "user",
      text: "new message after delete",
      source: "feishu",
      createdAt: newerAt,
    },
  });
  ok(
    "a message newer than the tombstone can still create a fresh external group session",
    await waitForSession(BOUND_SESSION),
  );
  await panel.locator(`[data-session-id="${BOUND_SESSION}"]`).click();
  ok(
    "the recreated group session contains only the newer message",
    await waitFor(async () => {
      const text = await bodyText();
      return text.includes("new message after delete") && !text.includes("bound question");
    }),
    (await bodyText()).slice(0, 1200),
  );
  const cacheDeleted = await readCacheDeleted();
  ok(
    "both deletions remain persisted as tombstones in the local cache",
    Boolean(cacheDeleted[BOUND_SESSION]) && Boolean(cacheDeleted[SAVED_SESSION]),
    JSON.stringify(cacheDeleted),
  );
} finally {
  await context.close().catch(() => undefined);
  await new Promise((resolve) => ipcServer.close(resolve));
  rmSync(sandbox.dir, { recursive: true, force: true });
  rmSync(sandbox.profile, { recursive: true, force: true });
}

const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.error(`\n${failed.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nAll ${results.length} checks passed.`);
