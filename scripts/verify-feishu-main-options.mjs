#!/usr/bin/env node
// Verifies that the Feishu main session (a virtual session without an ACP session id)
// shows the selected model's effort option and sends the selected value to the connector
// daemon, while the fake ACP agent advertises OpenCode's model-dependent option shape.
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createSandbox,
  extensionIdFromDist,
  loadPlaywright,
  cachedChromium,
  check as checkRaw,
} from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const { chromium } = loadPlaywright();

const sandbox = createSandbox({ root, prefix: "os-fm-", dist });
const results = [];
const check = (name, ok, detail = "") => checkRaw(name, ok, detail, results);

// The host would otherwise try to install/start the real connector background service
// when Feishu is enabled. Give it a tiny fake IPC daemon inside the sandbox instead.
// Mirror ConnectorDaemonSocketPath(): deep home directories fall back to a short alias.
const defaultSocket = join(sandbox.home, ".opensider", "connectors", "daemon.sock");
const socketPath =
  defaultSocket.length <= 96
    ? defaultSocket
    : join(tmpdir(), `osd-${createHash("sha256").update(defaultSocket).digest("hex").slice(0, 16)}.sock`);
mkdirSync(dirname(socketPath), { recursive: true });
mkdirSync(join(sandbox.home, ".opensider", "connectors"), { recursive: true });
const daemonRequests = [];
const ipcServer = net.createServer((socket) => {
  let buffer = "";
  socket.setEncoding("utf8");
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
      daemonRequests.push(request);
      const response = { type: "response", id: request.id, ok: true };
      if (request.event === "status") response.data = {};
      if (request.event === "feishu.sync") response.data = { status: {}, bindings: [] };
      socket.write(`${JSON.stringify(response)}\n`);
    }
  });
});
await new Promise((resolve, reject) => {
  ipcServer.once("error", reject);
  ipcServer.listen(socketPath, resolve);
});

const connectorsPath = join(sandbox.home, ".opensider", "connectors", "connectors.json");
writeFileSync(
  connectorsPath,
  JSON.stringify(
    {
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
    },
    null,
    2,
  ),
);

const context = await chromium.launchPersistentContext(sandbox.profile, {
  headless: process.env.HEADLESS !== "0",
  executablePath: cachedChromium(),
  bypassCSP: true,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  env: {
    ...process.env,
    NODE_OPTIONS: "",
    HOME: sandbox.home,
    FAKE_MODES: "both",
    FAKE_OPTIONS: "opencode",
  },
});

const waitFor = async (getter, timeoutMs = 30_000) => {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    last = await Promise.resolve().then(getter).catch(() => null);
    if (last) return last;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return last;
};

try {
  const ourId = extensionIdFromDist(dist);
  const findSw = () => context.serviceWorkers().find((worker) => worker.url().includes(ourId));
  let sw;
  for (let i = 0; !sw && i < 80; i += 1) {
    sw = findSw();
    if (!sw) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!sw) throw new Error("extension service worker never started");
  let storageReady = false;
  for (let i = 0; i < 40 && !storageReady; i += 1) {
    storageReady = await sw.evaluate(() => Boolean(globalThis.chrome?.storage?.local)).catch(() => false);
    if (!storageReady) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  check("the sandboxed extension is up", storageReady);

  const now = new Date().toISOString();
  await sw.evaluate(
    (payload) => chrome.storage.local.set({ "opensider/state": payload }),
    {
      version: 1,
      savedAt: now,
      locale: "en",
      theme: "dark",
      selectedId: "feishu-main",
      selectedProviderId: "copilot",
      selectedModelId: "deepseek/deepseek-flash",
      selectedModelByProvider: { copilot: "deepseek/deepseek-flash" },
      agentMode: "unattended",
      agentModeByProvider: { copilot: "unattended" },
      agentOptionByModel: { copilot: { "deepseek/deepseek-flash": { effort: "max" } } },
      onboardingCompleted: true,
      activeTab: "sessions",
      sessions: [
        {
          id: "feishu-main",
          feishuMain: true,
          title: "",
          createdAt: now,
          updatedAt: now,
          modelByProvider: { copilot: "deepseek/deepseek-flash" },
          messages: [],
          todos: [],
          artifacts: [],
        },
      ],
    },
  );

  const panel = await context.newPage();
  await panel.setViewportSize({ width: 900, height: 620 });
  await panel.goto(`chrome-extension://${ourId}/src/sidepanel/index.html`);
  await panel.waitForFunction(() => document.body.innerText.trim().length > 0, undefined, { timeout: 20_000 });

  const effortPill = () => panel.locator('button[title^="Effort"]').first();
  const waitForEffortTitle = async (wanted) => {
    const started = Date.now();
    while (Date.now() - started < 30_000) {
      const title = await effortPill().getAttribute("title").catch(() => null);
      if (title && title.includes(wanted)) return title;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return await effortPill().getAttribute("title").catch(() => null);
  };

  const initialTitle = await waitForEffortTitle("Max");
  check(
    "the Feishu main session shows the selected model's effort option",
    initialTitle === "Effort — Max",
    `title=${initialTitle ?? "none"}`,
  );

  const daemonGotMax = await waitFor(() =>
    daemonRequests.some(
      (request) =>
        (request.event === "feishu.mainConfig" || request.event === "feishu.sync") &&
        request.payload?.optionValues?.effort === "max",
    ),
  );
  check("the selected effort is synced to the connector daemon", Boolean(daemonGotMax));

  if (initialTitle) {
    await effortPill().click({ timeout: 10_000 });
    await panel.getByRole("button", { name: /^High$/ }).first().click({ timeout: 10_000 });
    const changedTitle = await waitForEffortTitle("High");
    check(
      "changing effort in the Feishu main session updates the control",
      changedTitle === "Effort — High",
      `title=${changedTitle ?? "none"}`,
    );
    const daemonGotHigh = await waitFor(() =>
      daemonRequests.some(
        (request) =>
          (request.event === "feishu.mainConfig" || request.event === "feishu.sync") &&
          request.payload?.optionValues?.effort === "high",
      ),
    );
    check("the changed effort reaches the connector daemon", Boolean(daemonGotHigh));
  }
} finally {
  await context.close().catch(() => undefined);
  await new Promise((resolve) => ipcServer.close(resolve));
}

const passed = results.filter((entry) => entry.ok).length;
console.log(`\n${passed}/${results.length} checks passed`);
if (passed !== results.length) process.exit(1);
