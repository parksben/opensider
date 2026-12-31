import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage } from "./chat-types.ts";
import { lastSettled, liveStageId, shouldShowAwaitingStage } from "./turn-stage.ts";

function message(id: string, role: "user" | "assistant", durationMs?: number): ChatMessage {
  return { id, role, content: [], createdAt: new Date("2026-01-01T00:00:00Z"), durationMs };
}

test("a live assistant turn is staged as soon as it starts streaming", () => {
  const messages = [message("u1", "user"), message("a1", "assistant")];
  assert.equal(liveStageId(messages, true), "a1");
});

test("a steer message does not show a new-turn placeholder before it is read", () => {
  const steering = { ...message("u2", "user"), awaitingSteer: true };
  assert.equal(shouldShowAwaitingStage(true, steering), false);
  assert.equal(shouldShowAwaitingStage(true, message("u2", "user")), true);
});

test("a finished turn releases its stage", () => {
  const finished = [message("u1", "user"), message("a1", "assistant", 1200)];
  assert.equal(liveStageId(finished, false), undefined);

  const nextTurn = [...finished, message("u2", "user"), message("a2", "assistant")];
  assert.equal(liveStageId(nextTurn, true), "a2");
});

test("a held pending message does not clear the live stage", () => {
  const held = { ...message("u2", "user"), pending: true };
  const messages = [message("u1", "user"), message("a1", "assistant"), held];
  assert.equal(lastSettled(messages)?.id, "a1");
  assert.equal(liveStageId(messages, true), "a1");
});

test("a panel opened on finished history does not stage an old turn", () => {
  const withDuration = [message("u1", "user"), message("a1", "assistant", 1200)];
  assert.equal(liveStageId(withDuration, false), undefined);

  // A turn that finished while the panel was closed never got durationMs; it is not live.
  const unstamped = [message("u1", "user"), message("a1", "assistant")];
  assert.equal(liveStageId(unstamped, false), undefined);
});

test("a copied finished turn in a forked session has no stage", () => {
  const copy = [message("u1", "user"), message("a1", "assistant", 1200)];
  assert.equal(liveStageId(copy, false), undefined);

  // The fork's own next live turn stages as usual.
  const live = [...copy, message("u2", "user"), message("a2", "assistant")];
  assert.equal(liveStageId(live, true), "a2");
});

test("a staged message that was edited away is no longer live", () => {
  const messages = [message("u1", "user"), message("a2", "assistant", 900)];
  assert.equal(liveStageId(messages, true), undefined);
});
