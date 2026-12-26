import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEditorSession, formatSavedClock, isEditorDirty } from "./editor-session.ts";

describe("editor session helpers", () => {
  it("tracks dirty state against the last saved baseline", () => {
    const session = createEditorSession({ id: "s1", title: "Task prompt", locale: "en", value: "hello" });
    assert.equal(isEditorDirty(session), false);
    assert.equal(session.savedAt, 0);
    assert.equal(isEditorDirty({ ...session, draft: "hello world" }), true);
  });

  it("formats the last saved clock in local time", () => {
    const date = new Date(2026, 11, 26, 9, 5, 0);
    assert.equal(formatSavedClock(date.getTime()), "09:05");
    assert.equal(formatSavedClock(Number.NaN), "");
  });
});
