#!/usr/bin/env node
// Verifies the Feishu group settings list ordering:
//   - sort on load by each binding's last completed conversation time
//   - freeze existing card positions while the page stays open
//   - append newly discovered groups and keep search filtered order stable
//   - re-sort by the latest completion time on the next page entry
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const results = [];
const ok = (name, value, detail) => check(name, value, detail, results);
const sandbox = createSandbox({ root, prefix: "opensider-groups-order-", dist });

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
const baseBinding = (chatId, sessionId, patch = {}) => ({
  chatId,
  name: chatId,
  sessionId,
  origin: "session",
  respondToAll: true,
  respondToOthers: false,
  memberCount: 2,
  createdAt: now - 600_000,
  updatedAt: now - 600_000,
  ...patch,
});
const bindings = {
  "oc-old": baseBinding("oc-old", "session-old"),
  "oc-mid": baseBinding("oc-mid", "session-mid"),
  "oc-new": baseBinding("oc-new", "session-new"),
};
const writeState = (extra = {}) =>
  writeFileSync(
    join(feishuDir, "state.json"),
    JSON.stringify({ bindings: { ...bindings, ...extra } }),
  );
const writeJournal = (sessionId, createdAt) =>
  writeFileSync(
    join(journalDir, `${sessionId}.jsonl`),
    `${JSON.stringify({ type: "message", id: `${sessionId}-a`, role: "assistant", text: "done", createdAt })}\n`,
  );
writeState();
writeJournal("session-old", new Date(now - 30_000).toISOString());
writeJournal("session-mid", new Date(now - 20_000).toISOString());
writeJournal("session-new", new Date(now - 10_000).toISOString());

const defaultSocket = join(connectorsDir, "daemon.sock");
const socketPath =
  defaultSocket.length <= 96
    ? defaultSocket
    : join(tmpdir(), `osd-${createHash("sha256").update(defaultSocket).digest("hex").slice(0, 16)}.sock`);
mkdirSync(dirname(socketPath), { recursive: true });
const clients = new Set();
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
      const data = request.event === "status" ? { version: "dev", startedAt: Date.now() } : {};
      socket.write(
        `${JSON.stringify({ type: "response", id: request.id, ok: true, data })}\n`,
      );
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

const waitFor = async (getter, timeoutMs = 20_000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await Promise.resolve().then(getter).catch(() => null);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return null;
};

try {
  const worker = await waitForWorker(context);
  const extensionId = new URL(worker.url()).host;
  await worker.evaluate(async (stamp) => {
    await chrome.storage.local.set({
      "opensider/state": {
        version: 1,
        savedAt: new Date(stamp).toISOString(),
        locale: "en",
        theme: "light",
        selectedId: "session-active",
        selectedProviderId: "copilot",
        onboardingCompleted: true,
        activeTab: "sessions",
        sessions: [
          {
            id: "session-active",
            title: "Active session",
            createdAt: new Date(stamp).toISOString(),
            updatedAt: new Date(stamp).toISOString(),
            messages: [],
            todos: [],
          },
        ],
      },
    });
  }, now);

  const panel = await context.newPage();
  await panel.setViewportSize({ width: 960, height: 860 });
  await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  const groupsButton = panel.getByRole("button", { name: "Group chat settings" });
  await groupsButton.waitFor({ state: "visible", timeout: 30_000 });
  const navInfo = await panel.locator('nav[aria-label="OpenSider"]').evaluate((nav) => {
    const buttons = [...nav.querySelectorAll(":scope > button")];
    return {
      labels: buttons.map((button) => button.getAttribute("aria-label") ?? ""),
      divider: nav.querySelectorAll(':scope > div[aria-hidden][class*="h-px"]').length,
      groupHtml: buttons.find((button) => button.getAttribute("aria-label") === "Group chat settings")?.innerHTML ?? "",
      connectorHtml: buttons.find((button) => button.getAttribute("aria-label") === "Connectors")?.innerHTML ?? "",
      iconBounds: buttons.map((button) => {
        const box = button.querySelector("svg")?.getBBox();
        return {
          label: button.getAttribute("aria-label") ?? "",
          w: box?.width ?? 0,
          h: box?.height ?? 0,
          cx: box ? box.x + box.width / 2 : 0,
          cy: box ? box.y + box.height / 2 : 0,
        };
      }),
    };
  });
  const settingsIndex = navInfo.labels.findIndex((label) => /Settings/.test(label));
  ok(
    "Agents is the second nav entry and group settings sits directly above Settings",
    navInfo.labels[0] === "Sessions" &&
      navInfo.labels[1] === "Agents" &&
      settingsIndex > 1 &&
      navInfo.labels[settingsIndex - 1] === "Group chat settings",
    JSON.stringify(navInfo.labels),
  );
  ok("group settings has no divider and uses the message-bubble icon", navInfo.divider === 0 && navInfo.groupHtml.includes("var(--brass)") && !navInfo.groupHtml.includes("#3370FF"));
  ok(
    "connectors uses the two-tone magnet icon rotated toward upper-right",
    navInfo.connectorHtml.includes("var(--brass)") &&
      navInfo.connectorHtml.includes("rotate(180)") &&
      navInfo.connectorHtml.includes("M2.352 10.648") &&
      navInfo.connectorHtml.includes("m12 15 4 4") &&
      navInfo.connectorHtml.includes("m5 8 4 4"),
  );
  ok(
    "all rail icons match the same visual scale and center",
    navInfo.iconBounds.every(({ w, h, cx, cy }) => w >= 560 && w <= 680 && h >= 560 && h <= 680 && Math.abs(cx - 512) <= 8 && Math.abs(cy - 512) <= 8),
    JSON.stringify(navInfo.iconBounds),
  );
  await groupsButton.click();

  const cardOrder = () =>
    panel
      .locator("[data-feishu-group-card]")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-feishu-group-card")));
  await waitFor(async () => (await cardOrder()).length === 3);
  const initial = await cardOrder();
  ok(
    "group list loads sorted by last completed conversation time",
    JSON.stringify(initial) === JSON.stringify(["oc-new", "oc-mid", "oc-old"]),
    JSON.stringify(initial),
  );

  broadcast("feishu.binding", {
    chatId: "oc-old",
    sessionId: "session-old",
    binding: baseBinding("oc-old", "session-old", {
      lastCompletedAt: now + 1,
      respondToAll: false,
    }),
  });
  const toggled = await waitFor(async () => {
    const checked = await panel
      .locator('[data-feishu-group-card="oc-old"] input[type="checkbox"]')
      .first()
      .isChecked();
    return checked === false;
  });
  const afterBinding = await cardOrder();
  ok("binding update applies in place without reordering", Boolean(toggled) && JSON.stringify(afterBinding) === JSON.stringify(initial), JSON.stringify(afterBinding));

  writeState({
    "oc-old": baseBinding("oc-old", "session-old", { lastCompletedAt: now + 10_000 }),
    "oc-added": baseBinding("oc-added", "session-added", { lastCompletedAt: now + 20_000 }),
  });
  await panel.getByRole("button", { name: "Reconnect" }).click();
  const added = await waitFor(
    async () => (await cardOrder()).includes("oc-added"),
  );
  const afterRefresh = await cardOrder();
  ok(
    "refreshing appends new groups without reordering existing cards",
    Boolean(added) && JSON.stringify(afterRefresh) === JSON.stringify(["oc-new", "oc-mid", "oc-old", "oc-added"]),
    JSON.stringify(afterRefresh),
  );

  const filterInput = panel.locator("[data-feishu-groups-toolbar] input").first();
  await filterInput.fill("oc-");
  const filtered = await cardOrder();
  ok(
    "search filtering preserves the frozen card order",
    JSON.stringify(filtered) === JSON.stringify(afterRefresh),
    JSON.stringify(filtered),
  );
  await filterInput.fill("");

  await panel.getByRole("button", { name: "Agents" }).click();
  await groupsButton.click();
  await waitFor(async () => (await cardOrder()).length === 4);
  const reentered = await cardOrder();
  ok(
    "re-entering the list re-sorts by the latest completion time",
    JSON.stringify(reentered) === JSON.stringify(["oc-added", "oc-old", "oc-new", "oc-mid"]),
    JSON.stringify(reentered),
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
