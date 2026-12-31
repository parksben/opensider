import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectorJournalEvent, FeishuBinding } from "@shared";
import {
  nextFrozenBindingOrder,
  orderBindingsByChatIds,
  sortFeishuBindingsByCompletion,
} from "./feishu-groups-order.ts";

function binding(chatId: string, patch: Partial<FeishuBinding> = {}): FeishuBinding {
  return {
    chatId,
    name: chatId,
    sessionId: `session-${chatId}`,
    origin: "session",
    respondToAll: true,
    memberCount: 2,
    createdAt: 100,
    updatedAt: 100,
    ...patch,
  };
}

test("sorts bindings by stored last completed time descending, with deterministic fallbacks", () => {
  const sorted = sortFeishuBindingsByCompletion([
    binding("a", { lastCompletedAt: 1000, updatedAt: 5000 }),
    binding("b", { lastCompletedAt: 3000, updatedAt: 1000 }),
    binding("c", { lastCompletedAt: 2000, updatedAt: 1000 }),
    binding("d", { lastCompletedAt: 2000, updatedAt: 4000 }),
  ]);
  assert.deepEqual(
    sorted.map((item) => item.chatId),
    ["b", "d", "c", "a"],
  );
  const tied = sortFeishuBindingsByCompletion([
    binding("z", { createdAt: 100, updatedAt: 100 }),
    binding("m", { createdAt: 100, updatedAt: 100 }),
    binding("a", { createdAt: 100, updatedAt: 100 }),
  ]);
  assert.deepEqual(
    tied.map((item) => item.chatId),
    ["a", "m", "z"],
  );
});

test("uses the latest assistant journal message as completion time and ignores user messages", () => {
  const events: ConnectorJournalEvent[] = [
    { type: "message", role: "user", createdAt: "2026-01-01T00:00:09.000Z" },
    { type: "message", role: "assistant", createdAt: "2026-01-01T00:00:01.000Z" },
    { type: "message", role: "assistant", createdAt: "2026-01-01T00:00:05.000Z" },
    { type: "message", role: "assistant", createdAt: "not-a-date" },
  ];
  const sorted = sortFeishuBindingsByCompletion(
    [
      binding("older", { lastCompletedAt: Date.parse("2026-01-01T00:00:02.000Z") }),
      binding("journal", { lastCompletedAt: 1 }),
    ],
    { "session-journal": events },
  );
  assert.deepEqual(
    sorted.map((item) => item.chatId),
    ["journal", "older"],
  );
});

test("freezes existing order on subsequent updates, appends new chats, and filters without resorting", () => {
  const initial = [
    binding("first", { lastCompletedAt: 3000 }),
    binding("second", { lastCompletedAt: 2000 }),
  ];
  const frozen = nextFrozenBindingOrder(null, initial);
  assert.deepEqual(frozen, ["first", "second"]);

  const updated = [
    binding("second", { lastCompletedAt: 9000 }),
    binding("third", { lastCompletedAt: 8000 }),
    binding("first", { lastCompletedAt: 1000 }),
  ];
  const nextOrder = nextFrozenBindingOrder(frozen, updated);
  assert.deepEqual(nextOrder, ["first", "second", "third"]);
  assert.deepEqual(
    orderBindingsByChatIds(updated, nextOrder).map((item) => item.chatId),
    ["first", "second", "third"],
  );
  assert.deepEqual(
    orderBindingsByChatIds([updated[0], updated[2]], nextOrder).map((item) => item.chatId),
    ["first", "second"],
  );
});
