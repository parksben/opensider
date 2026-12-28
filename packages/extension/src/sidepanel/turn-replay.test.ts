import assert from "node:assert/strict";
import test from "node:test";

import type { AcpUpdateMessage, TurnReplaySnapshot } from "@shared";
import { applyTurnSnapshot } from "./turn-replay.ts";
import type { ChatMessage } from "./chat-types.ts";

const user = (id: string, text: string): ChatMessage => ({
  id,
  role: "user",
  content: [{ type: "text", text }],
  createdAt: new Date(0),
});

const textUpdate = (sessionId: string, text: string): AcpUpdateMessage => ({
  type: "update",
  sessionId,
  update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
});

const snapshot = (overrides: Partial<TurnReplaySnapshot> = {}): TurnReplaySnapshot => ({
  running: true,
  prompt: { messageId: "u1", text: "hello" },
  ...overrides,
});

test("rebuilds a running turn from its prompt and full update list", () => {
  const stale: ChatMessage[] = [
    user("u1", "hello"),
    { id: "a-stale", role: "assistant", content: [{ type: "text", text: "old" }], createdAt: new Date(1) },
  ];
  const result = applyTurnSnapshot(
    stale,
    [textUpdate("s1", "A"), textUpdate("s1", "B")],
    snapshot({ startedAt: 100 }),
  );
  assert.equal(result.messages.length, 2);
  assert.equal(result.messages[1].content[0]?.type === "text" && result.messages[1].content[0].text, "AB");
  assert.equal(result.messages[1].durationMs, undefined);
});

test("restores a missing prompt message and settles a finished turn", () => {
  const result = applyTurnSnapshot(
    [],
    [textUpdate("s1", "done")],
    snapshot({ running: false, durationMs: 42, startedAt: 123 }),
  );
  assert.equal(result.messages.length, 2);
  assert.equal(result.messages[0].id, "u1");
  assert.equal(result.messages[0].createdAt.getTime(), 123);
  assert.equal(result.messages[1].durationMs, 42);
});

test("keeps history before the turn and does not extend a settled answer", () => {
  const history: ChatMessage[] = [
    user("u0", "earlier"),
    { id: "a0", role: "assistant", content: [{ type: "text", text: "answer" }], createdAt: new Date(1), durationMs: 5 },
  ];
  const result = applyTurnSnapshot(history, [], snapshot({ prompt: undefined, running: false }));
  assert.deepEqual(result.messages, history);
});

test("keeps pending steering bubbles after the rebuilt assistant", () => {
  const current: ChatMessage[] = [
    user("u1", "hello"),
    { id: "a-stale", role: "assistant", content: [{ type: "text", text: "old" }], createdAt: new Date(1) },
    { ...user("u2", "steer later"), pending: true },
  ];
  const result = applyTurnSnapshot(current, [textUpdate("s1", "answer")], snapshot());
  assert.deepEqual(result.messages.map((message) => message.id), ["u1", result.messages[1].id, "u2"]);
  assert.equal(result.messages[1].content[0]?.type === "text" && result.messages[1].content[0].text, "answer");
});
