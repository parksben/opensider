#!/usr/bin/env node
// Cross-end conversation lifecycle: a turn started from one end (Feishu / panel) is
// interrupted from the other end, and queueing, Send now, Stop, queue-list rendering and
// panel reload are checked end to end against the single daemon conversation runtime.
//
// The Feishu side is simulated by scripts/fake-lark-cli.mjs: inbound messages are appended
// to an events file, outbound cards land in an invocation log.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const CHUNKS = 40;
const CHUNK_MS = 100;
const SESSION_ID = "feishu-group-oc_group";
const CHAT_ID = "oc_group";

const results = [];
const ok = (name, value, detail) => check(name, value, detail, results);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><head><title>fixture</title></head><body><h1>fixture page</h1></body></html>`);
});
const port = await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

const sandbox = createSandbox({ root, prefix: "opensider-cross-end-", dist });
const { tracePath } = sandbox;
const home = sandbox.home;
const connectorsDir = join(home, ".opensider", "connectors");
const feishuDir = join(connectorsDir, "state", "feishu");
const journalPath = join(feishuDir, "journal", `${SESSION_ID}.jsonl`);
// The runtime bin dir wins over /opt/homebrew/bin in the binary search order.
const fakeBin = join(home, ".opensider", "runtime", "bin");
const larkLog = join(sandbox.dir, "lark-calls.jsonl");
const larkEvents = join(sandbox.dir, "feishu-events.jsonl");

// --- Feishu connector + bound group conversation (seeded before the host/daemon start) ---
mkdirSync(fakeBin, { recursive: true });
mkdirSync(join(feishuDir, "journal"), { recursive: true });
const fakeLark = join(sandbox.dir, "fake-lark-cli.mjs");
copyFileSync(join(root, "scripts", "fake-lark-cli.mjs"), fakeLark);
writeFileSync(join(fakeBin, "lark-cli"), `#!/bin/sh\nexec node "${fakeLark}" "$@"\n`);
chmodSync(join(fakeBin, "lark-cli"), 0o755);
writeFileSync(larkEvents, "");
const nowIso = new Date().toISOString();
const nowMs = Date.now();
writeFileSync(
  join(connectorsDir, "connectors.json"),
  JSON.stringify(
    {
      version: 1,
      connectors: [
        {
          id: "feishu",
          kind: "builtin",
          name: "Feishu",
          description: "Connect Feishu CLI, messages and group chats to OpenSider.",
          icon: "feishu",
          enabled: true,
          config: {
            profile: "opensider-test",
            appId: "cli_test",
            authMode: "manual",
            authorized: "1",
            permissionsOk: "1",
            ownerOpenId: "ou_owner",
            ownerName: "Owner",
          },
          credentialKeys: ["appSecret"],
        },
      ],
    },
    null,
    2,
  ),
);
writeFileSync(
  join(feishuDir, "state.json"),
  JSON.stringify(
    {
      ownerOpenId: "ou_owner",
      ownerName: "Owner",
      mainChatId: "oc_main",
      mainWelcomeSent: true,
      bindings: {
        [CHAT_ID]: {
          chatId: CHAT_ID,
          name: "Cross End Group",
          sessionId: SESSION_ID,
          origin: "session",
          canDissolve: true,
          respondToAll: false,
          respondToOthers: false,
          memberCount: 1,
          membersCheckedAt: nowMs,
          createdAt: nowMs - 10 * 60_000,
          updatedAt: nowMs,
        },
      },
      panelRevisions: {},
    },
    null,
    2,
  ),
);
writeFileSync(journalPath, "");

const readJournal = () => {
  if (!existsSync(journalPath)) return [];
  return readFileSync(journalPath, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
};
const transcript = () => readJournal().filter((event) => event.type === "message");
const trace = () => {
  if (!existsSync(tracePath)) return [];
  return readFileSync(tracePath, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
};
const larkCalls = () => {
  if (!existsSync(larkLog)) return [];
  return readFileSync(larkLog, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
};
const feishuInbound = (messageId, text) => {
  appendFileSync(
    larkEvents,
    `${JSON.stringify({
      key: "im.message.receive_v1",
      event_id: `evt-${messageId}`,
      event: {
        message_id: messageId,
        chat_id: CHAT_ID,
        chat_type: "group",
        message_type: "text",
        sender_id: "ou_owner",
        content: JSON.stringify({ text }),
      },
    })}\n`,
  );
};
const repliedTo = (messageId, needle) =>
  larkCalls().some((call) => {
    const joined = call.args.join(" ");
    return joined.includes("+messages-reply") && joined.includes(messageId) && joined.includes(needle);
  });
const sentToChat = (needle) =>
  larkCalls().some((call) => {
    const joined = call.args.join(" ");
    return joined.includes("+messages-send") && joined.includes(CHAT_ID) && joined.includes(needle);
  });
const lastAssistant = (messageId) => transcript().find((event) => event.id === `${messageId}-assistant`);
const userSource = (messageId) => transcript().find((event) => event.role === "user" && event.id === messageId)?.source;

const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, {
  dist,
  sandbox,
  env: {
    OPENSIDER_SECRET_BACKEND: "file",
    FAKE_LARK_LOG: larkLog,
    FAKE_LARK_EVENTS: larkEvents,
    // The daemon's 30s group sync prunes bindings whose chat is missing from the chat list.
    FAKE_LARK_CHATS: JSON.stringify({
      code: 0,
      data: {
        chats: [{ chat_id: CHAT_ID, name: "Cross End Group", owner_id: "ou_bot", chat_mode: "group" }],
      },
    }),
    FAKE_ACP_CHUNKS: String(CHUNKS),
    FAKE_ACP_CHUNK_MS: String(CHUNK_MS),
    FAKE_ACP_TRACE: tracePath,
    FAKE_ACP_TURN_FILE: join(sandbox.dir, "turn-counter"),
    FAKE_ACP_TRACE_FULL: "1",
  },
});

let panel;
const openPanel = async (extensionId) => {
  const page = await context.newPage();
  page.on("pageerror", (error) => console.log(`[panel] error: ${error.message}`));
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  await page.bringToFront();
  await page.locator('[contenteditable="true"]').waitFor({ state: "visible", timeout: 40_000 });
  return page;
};

let bodyText;
let waitFor;
let waitForText;
let send;
let queueRow;
let composer;
let stopButton;
let waitRunning;

try {
  const worker = await waitForWorker(context);
  const extensionId = new URL(worker.url()).host;
  ok("extension service worker started", Boolean(extensionId));

  await worker.evaluate(
    (payload) => chrome.storage.local.set({ "opensider/state": payload }),
    {
      version: 1,
      savedAt: nowIso,
      locale: "zh",
      theme: "dark",
      selectedId: SESSION_ID,
      selectedModelId: "",
      selectedModelByProvider: {},
      agentMode: "ask",
      selectedProviderId: "copilot",
      onboardingCompleted: true,
      drawerPinned: true,
      sessionDrawerWidth: 248,
      sessions: [
        {
          id: SESSION_ID,
          title: "Cross End Group",
          createdAt: nowIso,
          updatedAt: nowIso,
          messages: [],
          todos: [],
          artifacts: [],
        },
      ],
    },
  );

  const fixture = await context.newPage();
  await fixture.goto(`http://127.0.0.1:${port}/`);
  await fixture.bringToFront();

  panel = await openPanel(extensionId);
  composer = panel.locator('[contenteditable="true"]');
  bodyText = () => panel.evaluate(() => document.body.innerText);
  waitFor = async (predicate, timeout = 30_000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await predicate()) return true;
      await sleep(100);
    }
    return Boolean(await predicate());
  };
  waitForText = (needle, timeout = 30_000) => waitFor(async () => (await bodyText()).includes(needle), timeout);
  send = async (text) => {
    await composer.click();
    await panel.keyboard.type(text);
    await panel.keyboard.press("Enter");
  };
  queueRow = (text) => panel.locator("ol.cs-list-cap li", { hasText: text });
  stopButton = () => panel.getByRole("button", { name: /^(停止|Stop)$/ });
  waitRunning = (running, timeout = 15_000) =>
    waitFor(async () => ((await stopButton().count()) > 0) === running, timeout);

  // -----------------------------------------------------------------------------------
  // 1. Feishu starts a turn; the panel stops it; the panel continues the conversation.
  // -----------------------------------------------------------------------------------
  feishuInbound("om_f1", "来自飞书的任务一");
  ok("the panel shows the Feishu-originated message", await waitForText("来自飞书的任务一", 25_000));
  ok("the Feishu-originated turn is streaming in the panel", await waitForText("T1.1", 20_000));
  ok("the panel reflects the running Feishu turn", await waitRunning(true));

  await stopButton().click();
  const stopped = await waitFor(
    () => transcript().some((event) => event.role === "assistant" && event.id === "om_f1-assistant"),
    20_000,
  );
  ok("the panel stop ends the Feishu-originated turn", stopped);
  ok("the panel returns to idle after stopping", await waitRunning(false, 15_000));
  const stoppedAssistant = lastAssistant("om_f1");
  ok(
    "the stopped turn kept only the partial streamed text",
    Boolean(stoppedAssistant?.text) && !String(stoppedAssistant.text).includes(`T1.${CHUNKS - 1}`),
    String(stoppedAssistant?.text ?? "").slice(0, 80),
  );
  ok(
    "the stopped turn was cancelled on the agent side",
    await waitFor(() => trace().some((event) => event.event === "cancel"), 10_000),
  );
  ok(
    "Feishu received the stopped turn's reply card",
    await waitFor(() => repliedTo("om_f1", "T1.0"), 10_000),
    larkCalls()
      .filter((call) => call.args.join(" ").includes("om_f1"))
      .map((call) => call.args.join(" ").slice(0, 120))
      .join(" | "),
  );

  await send("面板接续任务一");
  ok("the panel follow-up turn completed", await waitForText(`T2.${CHUNKS - 1}`, 30_000));
  ok("the panel follow-up turn settled to idle", await waitRunning(false, 15_000));
  ok(
    "Feishu received the panel follow-up reply card",
    await waitFor(() => sentToChat(`T2.${CHUNKS - 1}`), 10_000),
    larkCalls()
      .filter((call) => call.args.join(" ").includes("+messages-send"))
      .map((call) => call.args.join(" ").slice(0, 120))
      .join(" | "),
  );

  // -----------------------------------------------------------------------------------
  // 2. Panel starts a turn; Feishu and the panel queue messages; the panel sends its queued
  //    message now. The Feishu-queued entry stays queued in the same queue list and runs
  //    after the replacement, keeping its Feishu origin.
  // -----------------------------------------------------------------------------------
  await send("面板长任务三");
  ok("the panel long turn is streaming", await waitForText("T3.1", 20_000));

  feishuInbound("om_f2", "飞书排队任务二");
  const feishuRow = await (async () => {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if ((await queueRow("飞书排队任务二").count()) > 0) return true;
      await sleep(100);
    }
    return false;
  })();
  ok("the Feishu queued message lands in the panel queue list", feishuRow);
  ok(
    "the Feishu queued message is not rendered as a pending chat bubble",
    !(await bodyText()).includes("等待 Agent 处理"),
  );

  await send("面板排队任务三");
  ok(
    "the panel queued message lands in the same queue list",
    await queueRow("面板排队任务三").waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false),
  );
  await sleep(400);
  ok(
    "each queued message is listed once",
    (await queueRow("飞书排队任务二").count()) === 1 && (await queueRow("面板排队任务三").count()) === 1,
    `${await queueRow("飞书排队任务二").count()} / ${await queueRow("面板排队任务三").count()}`,
  );

  await queueRow("面板排队任务三").getByRole("button", { name: /Send now|立即发送/ }).click();
  ok("the immediate panel message starts before the long turn completes", await waitForText("T4.1", 20_000));
  ok(
    "the immediate queue entry is consumed",
    await queueRow("面板排队任务三").waitFor({ state: "detached", timeout: 15_000 }).then(() => true, () => false),
  );
  ok(
    "the Feishu queue entry stays queued while the replacement runs",
    (await queueRow("飞书排队任务二").count()) === 1,
  );

  ok("the replacement panel turn completed", await waitForText(`T4.${CHUNKS - 1}`, 30_000));
  ok("the queued Feishu message ran after the replacement turn", await waitForText(`T5.${CHUNKS - 1}`, 40_000));
  ok(
    "the Feishu queue entry is consumed when it starts",
    await waitFor(async () => (await queueRow("飞书排队任务二").count()) === 0, 10_000),
  );
  ok(
    "the queued Feishu message got a quoted reply card",
    await waitFor(() => repliedTo("om_f2", `T5.${CHUNKS - 1}`), 15_000),
    larkCalls()
      .filter((call) => call.args.join(" ").includes("om_f2"))
      .map((call) => call.args.join(" ").slice(0, 120))
      .join(" | "),
  );
  ok("the queued Feishu message kept its Feishu origin", userSource("om_f2") === "feishu", String(userSource("om_f2")));
  ok("the conversation settles to idle", await waitRunning(false, 20_000));

  const scenario2Users = transcript()
    .filter((event) => event.role === "user")
    .slice(2)
    .map((event) => String(event.text ?? "").slice(0, 10))
    .join(" | ");
  ok(
    "the journal order follows the queue order",
    scenario2Users === "面板长任务三 | 面板排队任务三 | 飞书排队任务二",
    scenario2Users,
  );

  // -----------------------------------------------------------------------------------
  // 3. Send now on a Feishu-origin queue entry promotes it (interrupting the panel turn)
  //    while the panel's queued message stays queued behind it.
  // -----------------------------------------------------------------------------------
  await send("面板长任务四");
  ok("the second panel long turn is streaming", await waitForText("T6.1", 20_000));
  feishuInbound("om_f3", "飞书插队任务三");
  ok(
    "the Feishu send-now candidate lands in the queue list",
    await queueRow("飞书插队任务三").waitFor({ state: "visible", timeout: 15_000 }).then(() => true, () => false),
  );
  await send("面板排队任务四");
  await queueRow("面板排队任务四").waitFor({ state: "visible", timeout: 10_000 });

  await queueRow("飞书插队任务三").getByRole("button", { name: /Send now|立即发送/ }).click();
  ok("send now on the Feishu entry starts it before the turn completes", await waitForText("T7.1", 20_000));
  ok("the promoted Feishu turn completed", await waitForText(`T7.${CHUNKS - 1}`, 30_000));
  ok(
    "the promoted Feishu message is replied to in Feishu",
    await waitFor(() => repliedTo("om_f3", `T7.${CHUNKS - 1}`), 15_000),
    larkCalls()
      .filter((call) => call.args.join(" ").includes("om_f3"))
      .map((call) => call.args.join(" ").slice(0, 120))
      .join(" | "),
  );
  ok(
    "the promoted Feishu message kept its origin",
    userSource("om_f3") === "feishu",
    String(userSource("om_f3")),
  );
  ok(
    "the panel queue entry behind it stays queued and then runs",
    (await waitForText(`T8.${CHUNKS - 1}`, 40_000)) &&
      (await waitFor(async () => (await queueRow("面板排队任务四").count()) === 0, 10_000)),
  );
  ok("the third scenario settles to idle", await waitRunning(false, 20_000));
  const scenario3Users = transcript()
    .filter((event) => event.role === "user")
    .slice(-3)
    .map((event) => String(event.text ?? "").slice(0, 10))
    .join(" | ");
  ok("send now put the Feishu message ahead of the panel queue", scenario3Users === "面板长任务四 | 飞书插队任务三 | 面板排队任务四", scenario3Users);

  // -----------------------------------------------------------------------------------
  // 4. Stop clears both pending queue entries; the conversation stays usable afterwards.
  // -----------------------------------------------------------------------------------
  await send("面板长任务五");
  ok("the third panel long turn is streaming", await waitForText("T9.1", 20_000));
  feishuInbound("om_f4", "飞书排队任务四");
  await queueRow("飞书排队任务四").waitFor({ state: "visible", timeout: 15_000 });
  await send("面板排队任务五");
  await queueRow("面板排队任务五").waitFor({ state: "visible", timeout: 10_000 });

  await stopButton().click();
  ok(
    "stop clears the Feishu queue entry",
    await queueRow("飞书排队任务四").waitFor({ state: "detached", timeout: 15_000 }).then(() => true, () => false),
  );
  ok(
    "stop clears the panel queue entry",
    await queueRow("面板排队任务五").waitFor({ state: "detached", timeout: 15_000 }).then(() => true, () => false),
  );
  ok("stop settles the panel to idle", await waitRunning(false, 15_000));
  await sleep(1200);
  ok("the cleared Feishu message never ran", userSource("om_f4") === undefined && !(await bodyText()).includes(`T10.`));
  ok("the cleared panel message never ran", !(await bodyText()).includes("面板排队任务五"));

  await send("面板收尾任务六");
  ok("the panel can keep chatting after stop", await waitForText(`T10.${CHUNKS - 1}`, 30_000));
  ok("the post-stop turn settles to idle", await waitRunning(false, 15_000));

  // -----------------------------------------------------------------------------------
  // 5. A panel reload mid-turn restores the queue list from the daemon and keeps draining.
  // -----------------------------------------------------------------------------------
  await send("面板长任务七");
  ok("the fourth panel long turn is streaming", await waitForText("T11.1", 20_000));
  feishuInbound("om_f5", "飞书排队任务五");
  await queueRow("飞书排队任务五").waitFor({ state: "visible", timeout: 15_000 });
  await send("面板排队任务六");
  await queueRow("面板排队任务六").waitFor({ state: "visible", timeout: 10_000 });

  await panel.close();
  panel = await openPanel(extensionId);
  composer = panel.locator('[contenteditable="true"]');
  bodyText = () => panel.evaluate(() => document.body.innerText);
  ok(
    "the queue list is restored from the daemon after a panel reload",
    (await queueRow("飞书排队任务五").waitFor({ state: "visible", timeout: 20_000 }).then(() => true, () => false)) &&
      (await queueRow("面板排队任务六").count()) === 1,
  );
  ok("the queued Feishu message still runs after the reload", await waitForText(`T12.${CHUNKS - 1}`, 45_000));
  ok("the queued panel message still runs after the reload", await waitForText(`T13.${CHUNKS - 1}`, 45_000));
  ok(
    "both queued messages are consumed from the restored queue list",
    await waitFor(async () => (await queueRow("飞书排队任务五").count()) === 0 && (await queueRow("面板排队任务六").count()) === 0, 10_000),
  );
  ok("the reload scenario settles to idle", await waitRunning(false, 20_000));

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) {
    console.log(`--- panel text ---\n${await bodyText()}\n------------------`);
    console.log(`--- journal ---\n${transcript().map((event) => `${event.role}:${event.id}:${String(event.text).slice(0, 40)}`).join("\n")}\n------------------`);
  }
  process.exitCode = failed.length > 0 ? 1 : 0;
} catch (error) {
  console.log(`--- panel text ---\n${panel ? await panel.evaluate(() => document.body.innerText) : ""}\n------------------`);
  console.log(`--- journal ---\n${transcript().map((event) => `${event.role}:${event.id}:${String(event.text).slice(0, 40)}`).join("\n")}`);
  throw error;
} finally {
  await context.close();
  server.close();
}
