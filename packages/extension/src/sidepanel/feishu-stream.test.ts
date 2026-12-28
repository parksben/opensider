import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ChatMessage, ChatPart } from "./chat-types.ts";
import { mergeFeishuJournalMessages, parseFeishuStreamEvent } from "./feishu-stream.ts";

const user = (id: string, text: string): ChatMessage => ({
  id,
  role: "user",
  content: [{ type: "text", text }],
  createdAt: new Date(1),
});

const assistant = (id: string, text: string): ChatMessage => ({
  id,
  role: "assistant",
  content: [{ type: "text", text }],
  createdAt: new Date(2),
});

const streamed = (id: string, content: ChatPart[]): ChatMessage => ({
  id,
  role: "assistant",
  content,
  createdAt: new Date(2),
});

describe("parseFeishuStreamEvent", () => {
  it("parses the target session, update and fixed assistant id", () => {
    assert.deepEqual(
      parseFeishuStreamEvent({
        sessionId: "feishu-main",
        messageId: "u1",
        assistantMessageId: "u1-assistant",
        modelId: "m1",
        update: { sessionUpdate: "agent_message_chunk" },
      }),
      {
        sessionId: "feishu-main",
        assistantId: "u1-assistant",
        modelId: "m1",
        update: { sessionUpdate: "agent_message_chunk" },
      },
    );
  });

  it("falls back to the message id suffix and rejects malformed payloads", () => {
    assert.equal(
      parseFeishuStreamEvent({ sessionId: "s1", messageId: "u2", update: {} })?.assistantId,
      "u2-assistant",
    );
    assert.equal(parseFeishuStreamEvent({ sessionId: "", update: {} }), undefined);
    assert.equal(parseFeishuStreamEvent({ sessionId: "s1", update: [] }), undefined);
  });
});

describe("Feishu streamed assistant merge", () => {
  it("keeps reasoning and tools while merging the final journal answer into one bubble", () => {
    const messages = [
      user("u1", "run it"),
      streamed("u1-assistant", [
        { type: "reasoning", text: "thinking" },
        { type: "tool-call", toolCallId: "t1", toolName: "shell", args: {}, status: "completed" },
        { type: "text", text: "done" },
      ]),
    ];

    const merged = mergeFeishuJournalMessages(messages, [assistant("u1-assistant", "done")]);
    assert.equal(merged.length, 2);
    assert.equal(merged[1].id, "u1-assistant");
    assert.deepEqual(
      merged[1].content.map((part) => part.type),
      ["reasoning", "tool-call", "text"],
    );
  });

  it("appends the journal text when streaming produced only a tool step", () => {
    const messages = [
      user("u1", "run it"),
      streamed("u1-assistant", [
        { type: "tool-call", toolCallId: "t1", toolName: "shell", args: {}, status: "completed" },
      ]),
    ];
    const merged = mergeFeishuJournalMessages(messages, [assistant("u1-assistant", "failed")]);
    assert.equal(merged.length, 2);
    assert.deepEqual(merged[1].content.map((part) => part.type), ["tool-call", "text"]);
    assert.equal(merged[1].content[1].type === "text" ? merged[1].content[1].text : "", "failed");
  });
});
