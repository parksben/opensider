#!/usr/bin/env node
// Minimal `lark-cli` stand-in for e2e tests that exercise the Feishu side of the connector
// daemon. It answers the handful of subcommands the daemon calls, and turns `event consume`
// into a tail of `$FAKE_LARK_EVENTS` (each line: {key, event_id, event}) so a test can inject
// inbound Feishu messages. Every invocation is appended to `$FAKE_LARK_LOG` as JSON.
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";

const args = process.argv.slice(2);
const logPath = process.env.FAKE_LARK_LOG ?? "";
if (logPath) appendFileSync(logPath, `${JSON.stringify({ at: Date.now(), args })}\n`);

const consume = (() => {
  const index = args.indexOf("event");
  if (index < 0 || args[index + 1] !== "consume") return undefined;
  return args[index + 2] ?? "";
})();

if (consume !== undefined) {
  process.stderr.write("[event] ready\n");
  const eventsPath = process.env.FAKE_LARK_EVENTS ?? "";
  let offset = 0;
  let pending = "";
  const poll = () => {
    if (!eventsPath || !existsSync(eventsPath)) return;
    const size = statSync(eventsPath).size;
    if (size <= offset) return;
    const content = readFileSync(eventsPath, "utf8");
    pending += content.slice(offset);
    offset = content.length;
    let newline = pending.indexOf("\n");
    while (newline >= 0) {
      const line = pending.slice(0, newline).trim();
      pending = pending.slice(newline + 1);
      newline = pending.indexOf("\n");
      if (!line) continue;
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (parsed.key && parsed.key !== consume) continue;
      process.stdout.write(
        `${JSON.stringify({ event_id: parsed.event_id, event_type: parsed.key ?? consume, event: parsed.event })}\n`,
      );
    }
  };
  setInterval(poll, 50);
  poll();
  process.on("SIGTERM", () => process.exit(0));
  process.on("SIGINT", () => process.exit(0));
} else {
  const joined = args.join(" ");
  let output = '{"code":0}';
  if (joined.includes("/open-apis/bot/v3/info")) {
    output = JSON.stringify({ code: 0, bot: { open_id: "ou_bot", app_name: "OpenSider", app_id: "cli_test" } });
  } else if (joined.includes("im +chat-list")) {
    output = process.env.FAKE_LARK_CHATS ?? '{"code":0,"data":{"chats":[]}}';
  } else if (joined.includes("im +chat-members-list")) {
    output =
      process.env.FAKE_LARK_MEMBERS ??
      '{"code":0,"users":[{"member_id":"ou_owner","name":"Owner"}],"bots":[{"member_id":"ou_bot","name":"OpenSider"}]}';
  } else if (joined.includes("api GET /open-apis/im/v1/chats/")) {
    output = '{"code":0,"data":{"chat_mode":"group","name":"Cross End Group"}}';
  } else if (joined.includes("+messages-reply")) {
    output = '{"code":0,"data":{"message_id":"om_reply_stub"}}';
  } else if (joined.includes("+messages-send")) {
    output = '{"code":0,"data":{"message_id":"om_send_stub"}}';
  } else if (joined.includes("im reactions create")) {
    output = '{"code":0,"data":{"reaction_id":"reaction_stub"}}';
  }
  process.stdout.write(`${output}\n`);
}
