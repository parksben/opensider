import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChatMessage } from "./chat-types.ts";
import {
  buildTitlePrompt,
  cleanGeneratedTitle,
  isPlaceholderTitle,
  resolveTitleResponse,
  titleRequestDecision,
  titleSeed,
  TITLE_MAX_CHARS,
} from "./title.ts";

function user(id: string, text: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role: "user", content: [{ type: "text", text }], createdAt: new Date(), ...extra };
}

function assistant(id: string, text: string): ChatMessage {
  return { id, role: "assistant", content: [{ type: "text", text }], createdAt: new Date() };
}

describe("titleSeed", () => {
  it("seeds from the first user message without waiting for a reply and ignores pending messages", () => {
    const firstTurn = titleSeed([user("u1", "fix the build")]);
    assert.ok(firstTurn);
    assert.equal(firstTurn.userText, "fix the build");
    assert.equal(firstTurn.assistantText, "");

    assert.equal(
      titleSeed([
        user("u-pending", "not sent yet", { pending: true }),
        assistant("a0", "old answer"),
      ]),
      undefined,
    );

    const seed = titleSeed([
      user("u-pending", "not sent yet", { pending: true }),
      user("u1", "fix the build"),
      assistant("a1", "I fixed the release script."),
    ]);
    assert.ok(seed);
    assert.equal(seed.contentKey, firstTurn.contentKey);
    assert.equal(seed.userText, "fix the build");
    assert.equal(seed.assistantText, "I fixed the release script.");
  });

  it("formats text, falls back to attachment names, and changes attemptKey on later turns", () => {
    const first = titleSeed(
      [
        user("u1", "open «@tab:1»", {
          attachments: [{ id: "att", name: "screenshot.png", kind: "image" }],
        }),
        assistant("a1", "Here is the result."),
      ],
      (text) => text.replace("«@tab:1»", "Dashboard"),
    );
    assert.ok(first);
    assert.equal(first.userText, "open Dashboard");

    const fallback = titleSeed([
      user("u1", "", { attachments: [{ id: "att", name: "diagram.png", kind: "image" }] }),
      assistant("a1", "I inspected the diagram."),
    ]);
    assert.ok(fallback);
    assert.equal(fallback.userText, "diagram.png");

    const later = titleSeed([
      user("u1", "open Dashboard"),
      assistant("a1", "Here is the result."),
      user("u2", "follow up"),
      assistant("a2", "Another reply."),
    ]);
    assert.ok(later);
    assert.equal(later.contentKey, first.contentKey);
    assert.notEqual(later.attemptKey, first.attemptKey);

    const streaming = titleSeed([
      user("u1", "open Dashboard"),
      assistant("a1", "Here is the result."),
    ]);
    assert.ok(streaming);
    assert.equal(streaming.attemptKey, first.attemptKey);
    const edited = titleSeed([user("u1", "open Settings")]);
    assert.ok(edited);
    assert.notEqual(edited.contentKey, first.contentKey);
  });
});

describe("buildTitlePrompt", () => {
  it("includes both sides of the first exchange and omits an empty reply", () => {
    const prompt = buildTitlePrompt({ userText: "fix login", assistantText: "Updated the OAuth flow." });
    assert.match(prompt, /User message:\nfix login/);
    assert.match(prompt, /Assistant reply:\nUpdated the OAuth flow\./);
    assert.doesNotMatch(
      buildTitlePrompt({ userText: "fix login", assistantText: "" }),
      /Assistant reply:/,
    );
  });
});

describe("cleanGeneratedTitle", () => {
  it("strips fences, labels, quotes, and trailing punctuation", () => {
    assert.equal(
      cleanGeneratedTitle('```text\nTitle: "Fix login flow."\n```'),
      "Fix login flow",
    );
    assert.equal(cleanGeneratedTitle("标题：修复登录流程。\n说明"), "修复登录流程");
    assert.equal(cleanGeneratedTitle("**Here's a short title:** Refactor session titles"), "Refactor session titles");
    assert.equal(cleanGeneratedTitle("# Title\nFix login flow"), "Fix login flow");
    assert.equal(cleanGeneratedTitle("  \n```\n```"), "");
  });

  it("caps long titles and collapses whitespace", () => {
    const cleaned = cleanGeneratedTitle(`  ${"A very   long ".repeat(20)}title  `);
    assert.ok(cleaned.length <= TITLE_MAX_CHARS + 1);
    assert.ok(cleaned.endsWith("…"));
    assert.doesNotMatch(cleaned, /  /);
  });
});

describe("titleRequestDecision", () => {
  const messages = [user("u1", "fix login"), assistant("a1", "done")];

  it("does not duplicate pending or failed work for the same exchange", () => {
    const seed = titleSeed(messages);
    assert.ok(seed);
    const pending = titleRequestDecision({ title: "" }, messages, {
      running: false,
      job: { state: "pending", contentKey: seed.contentKey, attemptKey: seed.attemptKey },
    });
    assert.equal(pending.request, false);

    const failed = titleRequestDecision({ title: "" }, messages, {
      running: false,
      job: { state: "failed", contentKey: seed.contentKey, attemptKey: seed.attemptKey },
    });
    assert.equal(failed.request, false);

    const nextMessages = [...messages, user("u2", "more"), assistant("a2", "more done")];
    const retry = titleRequestDecision({ title: "" }, nextMessages, {
      running: false,
      job: { state: "failed", contentKey: seed.contentKey, attemptKey: seed.attemptKey },
    });
    assert.equal(retry.request, true);
  });

  it("stays idle when manual, archived, titled, or without a user message", () => {
    assert.equal(titleRequestDecision({ title: "My title" }, messages, {}).request, false);
    assert.equal(titleRequestDecision({ title: "", titleManual: true }, messages, {}).request, false);
    assert.equal(titleRequestDecision({ title: "", archivedAt: "2026-01-01" }, messages, {}).request, false);
    assert.equal(titleRequestDecision({ title: "" }, [], {}).request, false);
    // 首条用户消息发出后即可开始总结，不再等 assistant 回复或首轮结束。
    assert.equal(titleRequestDecision({ title: "" }, [user("u1", "fix login")], {}).request, true);
    assert.equal(
      titleRequestDecision({ title: "New Chat" }, messages, {}).request,
      true,
    );
    assert.equal(isPlaceholderTitle("新会话"), true);
    assert.equal(isPlaceholderTitle("Fix login"), false);
  });
});

describe("resolveTitleResponse", () => {
  const seed = titleSeed([user("u1", "fix login"), assistant("a1", "done")])!;
  const base = {
    sessionTitle: "",
    currentSeed: seed,
    requestContentKey: seed.contentKey,
    requestAttemptKey: seed.attemptKey,
  };

  it("applies a cleaned title even when later turns arrived", () => {
    const laterSeed = titleSeed([
      ...seedMessages(),
      user("u2", "more"),
      assistant("a2", "more"),
    ]);
    assert.ok(laterSeed);
    assert.deepEqual(
      resolveTitleResponse({ ...base, currentSeed: laterSeed, rawTitle: 'Title: "Fix login."' }),
      { action: "apply", title: "Fix login" },
    );
  });

  it("never overwrites a manual or existing title", () => {
    assert.deepEqual(resolveTitleResponse({ ...base, sessionTitle: "My name", rawTitle: "Fix login" }), {
      action: "ignore",
    });
    assert.deepEqual(resolveTitleResponse({ ...base, titleManual: true, rawTitle: "Fix login" }), {
      action: "ignore",
    });
    assert.deepEqual(resolveTitleResponse({ ...base, archived: true, rawTitle: "Fix login" }), {
      action: "ignore",
    });
  });

  it("marks empty or placeholder results as failed for the same attempt", () => {
    assert.deepEqual(resolveTitleResponse({ ...base, rawTitle: "New Chat" }), { action: "failed" });
    assert.deepEqual(resolveTitleResponse({ ...base }), { action: "failed" });
  });

  it("treats results for an outdated first exchange as retry", () => {
    const editedSeed = titleSeed([user("u1", "fix signup"), assistant("a1", "done")]);
    assert.ok(editedSeed);
    assert.deepEqual(resolveTitleResponse({ ...base, currentSeed: editedSeed, rawTitle: "Fix login" }), {
      action: "retry",
    });
  });
});

function seedMessages(): ChatMessage[] {
  return [user("u1", "fix login"), assistant("a1", "done")];
}
