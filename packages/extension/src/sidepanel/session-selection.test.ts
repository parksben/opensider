import assert from "node:assert/strict";
import { test } from "node:test";
import { pickSelectableSessionId } from "./session-selection.ts";
import type { Session } from "./persist.ts";

function session(id: string, patch: Partial<Session> = {}): Session {
  return {
    id,
    title: id,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    messages: [],
    todos: [],
    ...patch,
  };
}

test("skips archived sessions when falling back", () => {
  const sessions = [
    session("archived", { archivedAt: "2026-01-01T00:00:00.000Z" }),
    session("active"),
  ];
  assert.equal(pickSelectableSessionId(sessions), "active");
});

test("keeps a preferred selectable session", () => {
  assert.equal(pickSelectableSessionId([session("one"), session("two")], "two"), "two");
});

test("rejects a preferred archived session", () => {
  const sessions = [
    session("archived", { archivedAt: "2026-01-01T00:00:00.000Z" }),
    session("active"),
  ];
  assert.equal(pickSelectableSessionId(sessions, "archived"), "active");
});

test("returns empty when only archived sessions remain", () => {
  assert.equal(
    pickSelectableSessionId([session("archived", { archivedAt: "2026-01-01T00:00:00.000Z" })]),
    "",
  );
});
