import { test } from "node:test";
import assert from "node:assert/strict";
import {
  filterBuriedSessions,
  filterMessagesAfterDeletion,
  isSessionBuried,
  mergeDeletedSessions,
  pruneDeletedSessions,
  sameDeletedSessions,
} from "./session-tombstones.ts";

test("tombstones bury sessions at or before the deletion time and keep recreated ones", () => {
  const deletedAt = "2027-01-01T00:10:00.000Z";
  assert.equal(isSessionBuried({ updatedAt: "2027-01-01T00:00:00.000Z" }, deletedAt), true);
  assert.equal(isSessionBuried({ updatedAt: deletedAt }, deletedAt), true);
  assert.equal(isSessionBuried({ updatedAt: "2027-01-01T00:20:00.000Z" }, deletedAt), false);
  assert.equal(isSessionBuried({}, deletedAt), true);
  assert.equal(isSessionBuried({ updatedAt: "2027-01-01T00:00:00.000Z" }, undefined), false);
});

test("filterBuriedSessions removes tombstoned sessions without mutating the input", () => {
  const sessions = [
    { id: "live", updatedAt: "2027-01-01T00:00:00.000Z" },
    { id: "gone", updatedAt: "2027-01-01T00:00:00.000Z" },
  ];
  const filtered = filterBuriedSessions(sessions, { gone: "2027-01-01T00:10:00.000Z" });
  assert.deepEqual(filtered.map((session) => session.id), ["live"]);
  assert.equal(sessions.length, 2);
  assert.equal(filterBuriedSessions(sessions, {}), sessions);
});

test("journal messages at or before a tombstone are dropped while newer ones survive", () => {
  const deletedAt = "2027-01-01T00:10:00.000Z";
  const messages = [
    { id: "old", createdAt: new Date("2027-01-01T00:05:00.000Z") },
    { id: "edge", createdAt: new Date(deletedAt) },
    { id: "invalid", createdAt: new Date("not-a-date") },
    { id: "new", createdAt: new Date("2027-01-01T00:11:00.000Z") },
  ];
  assert.deepEqual(
    filterMessagesAfterDeletion(messages, deletedAt).map((message) => message.id),
    ["new"],
  );
  assert.equal(filterMessagesAfterDeletion(messages, undefined), messages);
  assert.equal(filterMessagesAfterDeletion(messages, "bad-date"), messages);
});

test("mergeDeletedSessions keeps the latest deletion time and prune drops expired entries", () => {
  const now = Date.parse("2027-01-01T00:00:00.000Z");
  assert.deepEqual(
    mergeDeletedSessions(
      { a: "2027-01-01T00:00:00.000Z" },
      { a: "2027-01-01T00:05:00.000Z", b: "2027-01-01T00:01:00.000Z" },
    ),
    { a: "2027-01-01T00:05:00.000Z", b: "2027-01-01T00:01:00.000Z" },
  );
  const pruned = pruneDeletedSessions(
    {
      fresh: "2026-12-31T23:00:00.000Z",
      stale: "2026-11-01T00:00:00.000Z",
      bad: "not-a-date",
    },
    now,
  );
  assert.deepEqual(Object.keys(pruned), ["fresh"]);
  assert.equal(sameDeletedSessions({ a: "x" }, { a: "x" }), true);
  assert.equal(sameDeletedSessions({ a: "x" }, { a: "y" }), false);
});
