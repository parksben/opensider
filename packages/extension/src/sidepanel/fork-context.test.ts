import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChatMessage } from "./chat-types.ts";
import { buildForkContext } from "./fork-context.ts";

function user(id: string, text: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role: "user", content: [{ type: "text", text }], createdAt: new Date(), ...extra };
}

function assistant(id: string, text: string): ChatMessage {
  return { id, role: "assistant", content: [{ type: "text", text }], createdAt: new Date() };
}

describe("buildForkContext", () => {
  it("keeps the newest turns when a long session exceeds the budget", () => {
    const messages: ChatMessage[] = [];
    for (let index = 0; index < 30; index += 1) {
      messages.push(user(`u-old-${index}`, `old question ${index} ` + "x".repeat(2000)));
      messages.push(assistant(`a-old-${index}`, `old answer ${index} ` + "y".repeat(2000)));
    }
    messages.push(user("u-current", "the current task"));
    messages.push(assistant("a-current", "where the current task stands"));

    const context = buildForkContext(messages);

    assert.ok(context.includes("the current task"));
    assert.ok(context.includes("where the current task stands"));
    assert.ok(!context.includes("old question 0"));
    assert.ok(context.length <= 20_000);
    assert.match(context, /^(?:User|Assistant): /);
  });

  it("leaves pending steer messages out of the prior context", () => {
    const context = buildForkContext([
      user("u1", "done question"),
      user("u2", "still waiting", { pending: true }),
    ]);
    assert.ok(context.includes("done question"));
    assert.ok(!context.includes("still waiting"));
  });

  it("clips huge tool commands and keeps the latest tool markers", () => {
    const tools = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-call" as const,
      toolCallId: `call-${index}`,
      toolName: `command-${index} ` + "z".repeat(500),
      args: {},
      status: "completed" as const,
    }));
    const message: ChatMessage = {
      id: "a1",
      role: "assistant",
      content: [...tools, { type: "text", text: "finished the inspection" }],
      createdAt: new Date(),
    };

    const context = buildForkContext([message]);

    assert.ok(context.includes("finished the inspection"));
    assert.ok(context.includes("command-11"));
    assert.ok(!context.includes("command-0 "));
    assert.ok(!context.includes("z".repeat(500)));
    assert.ok(context.length <= 4_100);
  });

  it("lets the caller format mention text", () => {
    const context = buildForkContext(
      [user("u1", "open «@tab:1»")],
      (text) => text.replace("«@tab:1»", "Dashboard"),
    );
    assert.equal(context, "User: open Dashboard");
  });
});
