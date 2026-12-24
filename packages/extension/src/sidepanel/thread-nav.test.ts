import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { activeThreadNavId, hasThreadNav, sameUserMessages, threadNavPreview } from "./thread-nav.ts";

describe("hasThreadNav", () => {
  it("requires at least two user turns", () => {
    assert.equal(hasThreadNav([]), false);
    assert.equal(hasThreadNav([{ role: "user" }]), false);
    assert.equal(hasThreadNav([{ role: "user" }, { role: "assistant" }]), false);
    assert.equal(hasThreadNav([{ role: "user" }, { role: "assistant" }, { role: "user" }]), true);
  });
});

describe("threadNavPreview", () => {
  it("collapses whitespace for a single-line preview", () => {
    assert.equal(threadNavPreview("  first line\n\n second\t line  "), "first line second line");
  });
});

describe("activeThreadNavId", () => {
  it("returns undefined without messages", () => {
    assert.equal(activeThreadNavId([], [], 100, false), undefined);
  });

  it("picks the last message whose top crossed the threshold", () => {
    assert.equal(activeThreadNavId(["a", "b", "c"], [0, 50, 120], 100, false), "b");
    assert.equal(activeThreadNavId(["a", "b", "c"], [0, 50, 80], 100, false), "c");
    assert.equal(activeThreadNavId(["a", "b", "c"], [120, 150, 200], 100, false), "a");
  });

  it("always picks the newest message at the bottom", () => {
    assert.equal(activeThreadNavId(["a", "b", "c"], [0, 50, 120], 100, true), "c");
  });
});

describe("sameUserMessages", () => {
  const user = (id: string) => ({ id, role: "user" });
  const assistant = (id: string) => ({ id, role: "assistant" });

  it("ignores assistant-only changes", () => {
    const first = user("u1");
    assert.equal(sameUserMessages([first, assistant("a1")], [first, assistant("a2")]), true);
  });

  it("detects added or edited user messages", () => {
    assert.equal(sameUserMessages([user("u1")], [user("u1")]), false);
    assert.equal(sameUserMessages([user("u1")], [user("u1"), user("u2")]), false);
  });
});
