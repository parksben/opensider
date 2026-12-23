import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChatMessage } from "./chat-types.ts";
import { checkpointRestoreTarget } from "./checkpoint.ts";
import { buildForkContext } from "./fork-context.ts";

function user(id: string, text: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role: "user", content: [{ type: "text", text }], createdAt: new Date(), ...extra };
}

function assistant(id: string, text: string): ChatMessage {
  return { id, role: "assistant", content: [{ type: "text", text }], createdAt: new Date() };
}

describe("checkpointRestoreTarget", () => {
  it("keeps only the turns before the clicked user message", () => {
    const messages = [
      user("u1", "first question"),
      assistant("a1", "first answer"),
      user("u2", "second question"),
      assistant("a2", "second answer"),
      user("u3", "third question"),
    ];

    const target = checkpointRestoreTarget(messages, "u2");

    assert.ok(target);
    assert.equal(target.restored.id, "u2");
    assert.deepEqual(target.prior.map((message) => message.id), ["u1", "a1"]);
    const context = buildForkContext(target.prior);
    assert.ok(context.includes("first question"));
    assert.ok(context.includes("first answer"));
    assert.ok(!context.includes("second question"));
  });

  it("returns an empty prior for the first user message", () => {
    const target = checkpointRestoreTarget(
      [user("u1", "only question"), assistant("a1", "answer")],
      "u1",
    );
    assert.ok(target);
    assert.deepEqual(target.prior, []);
  });

  it("rejects assistant messages, unknown ids, and pending user messages", () => {
    const messages = [
      user("u1", "sent"),
      assistant("a1", "answer"),
      user("u2", "waiting", { pending: true }),
    ];
    assert.equal(checkpointRestoreTarget(messages, "a1"), undefined);
    assert.equal(checkpointRestoreTarget(messages, "missing"), undefined);
    assert.equal(checkpointRestoreTarget(messages, "u2"), undefined);
  });
});
