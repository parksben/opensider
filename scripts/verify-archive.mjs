#!/usr/bin/env node
// Verifies the session archive end to end: an old conversation's body leaves the
// panel state, stays in `~/.opensider/sessions/<id>.json`, does not come back when
// the panel reloads, and is restored on demand via `session.restore`.
//
//   node scripts/verify-archive.mjs
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const results = [];
const ok = (name, value, detail = "") => check(name, value, detail, results);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const sandbox = createSandbox({ root, prefix: "opensider-archive-", dist });
const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, { dist, sandbox });
try {
  const worker = await waitForWorker(context);
  const extensionId = new URL(worker.url()).host;

  const oldIso = "2026-01-01T00:00:00.000Z";
  const now = new Date().toISOString();
  const message = (id, text) => ({ id, role: "user", content: [{ type: "text", text }], createdAt: now });
  await worker.evaluate((payload) => chrome.storage.local.set({ "opensider/state": payload }), {
    version: 1,
    savedAt: now,
    locale: "en",
    theme: "dark",
    selectedId: "sel",
    selectedModelId: "",
    selectedModelByProvider: {},
    agentMode: "ask",
    selectedProviderId: "copilot",
    onboardingCompleted: true,
    drawerPinned: true,
    sessionDrawerWidth: 248,
    sessions: [
      { id: "sel", title: "selected", createdAt: now, updatedAt: now, messages: [message("sel-m", "selected")], todos: [], artifacts: [] },
      { id: "old1", title: "old1", createdAt: oldIso, updatedAt: oldIso, messages: [message("o1-m", "old one")], todos: [], artifacts: [] },
      { id: "old2", title: "old2", createdAt: oldIso, updatedAt: oldIso, messages: [message("o2-m", "old two")], todos: [], artifacts: [] },
    ],
  });

  const openPanel = async () => {
    const page = await context.newPage();
    page.on("pageerror", (error) => console.log(`[panel] error: ${error.message}`));
    await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
    await page.bringToFront();
    await page.locator('[contenteditable="true"]').waitFor({ state: "visible", timeout: 40_000 });
    return page;
  };
  // The panel keeps transcripts in its local IndexedDB state cache (the Host mirror only
  // holds metadata), so the active state is read from the panel itself.
  const readState = () =>
    panel.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("opensider-ui", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("state");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const store = db.transaction("state", "readonly").objectStore("state");
          const metaReq = store.get("meta");
          metaReq.onsuccess = () => {
            const meta = metaReq.result;
            if (!meta || meta.cacheFormat !== 2) {
              const legacy = store.get("current");
              legacy.onsuccess = () => resolve(legacy.result);
              return;
            }
            const order = Array.isArray(meta.sessionOrder) ? meta.sessionOrder : [];
            if (order.length === 0) {
              resolve({ ...meta, sessions: [] });
              return;
            }
            const sessions = new Array(order.length);
            let remaining = order.length;
            order.forEach((id, index) => {
              const row = store.get("session:" + id);
              row.onsuccess = () => {
                sessions[index] = row.result;
                remaining -= 1;
                if (remaining === 0) resolve({ ...meta, sessions: sessions.filter(Boolean) });
              };
            });
          };
          metaReq.onerror = () => reject(metaReq.error);
        });
      } finally {
        db.close();
      }
    });
  const waitForState = async (predicate, attempts = 120) => {
    for (let i = 0; i < attempts; i += 1) {
      const state = await readState().catch(() => undefined);
      if (state && predicate(state)) return state;
      await sleep(250);
    }
    return readState().catch(() => undefined);
  };

  let panel = await openPanel();
  let state = await waitForState(
    (current) => current.sessions.some((session) => session.id === "old1" && session.archivedAt),
  );
  const old1 = state?.sessions.find((session) => session.id === "old1");
  const selected = state?.sessions.find((session) => session.id === "sel");
  ok("old sessions are archived automatically", Boolean(old1?.archivedAt), JSON.stringify(old1 && { archivedAt: old1.archivedAt, messages: old1.messages.length }));
  ok("archived sessions keep no body in the active state", old1?.messages.length === 0, `${old1?.messages.length} messages`);
  ok("the selected session stays active", !selected?.archivedAt && selected?.messages.length === 1, JSON.stringify(selected && { archivedAt: selected.archivedAt, messages: selected.messages.length }));

  const bodyFile = join(sandbox.home, ".opensider", "sessions", "old1.json");
  ok("the transcript file is kept on disk", existsSync(bodyFile));
  if (existsSync(bodyFile)) {
    const body = JSON.parse(readFileSync(bodyFile, "utf8"));
    ok("the transcript file still has the messages", Array.isArray(body.messages) && body.messages.length === 1);
  }

  // Reloading the panel must not pull the archived body back into the state.
  await panel.close();
  panel = await openPanel();
  await sleep(3000);
  state = await readState();
  const reopened = state?.sessions.find((session) => session.id === "old1");
  ok("reopening keeps the archived session without its body", Boolean(reopened?.archivedAt) && reopened?.messages.length === 0, JSON.stringify(reopened && { archivedAt: reopened.archivedAt, messages: reopened.messages.length }));

  // The archived group is collapsed by default; open it and restore the conversation.
  await panel.getByRole("button", { name: /Archived/ }).first().click();
  await sleep(300);
  await panel.getByRole("button", { name: /old1|old one/ }).first().click();
  state = await waitForState((current) => {
    const restored = current.sessions.find((session) => session.id === "old1");
    return Boolean(restored && !restored.archivedAt && restored.messages.length === 1);
  }, 60);
  const restored = state?.sessions.find((session) => session.id === "old1");
  ok("restoring brings the body back", Boolean(restored && !restored.archivedAt), JSON.stringify(restored && { archivedAt: restored.archivedAt, messages: restored.messages.length }));
  ok("restored session keeps its message", restored?.messages.length === 1);
  ok("restoring selects the conversation", state?.selectedId === "old1", String(state?.selectedId));
} finally {
  await context.close().catch(() => undefined);
}

const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
