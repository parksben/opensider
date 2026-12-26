import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createEditorSession,
  formatSavedClock,
  isEditorDirty,
  isEditorSessionDirty,
  isEditorTitleDirty,
} from "./editor-session.ts";

describe("editor session helpers", () => {
  it("tracks dirty state against the last saved baseline", () => {
    const session = createEditorSession({ id: "s1", title: "Task prompt", locale: "en", value: "hello" });
    assert.equal(isEditorDirty(session), false);
    assert.equal(session.savedAt, 0);
    assert.equal(isEditorDirty({ ...session, draft: "hello world" }), true);
  });

  it("tracks editable titles alongside the body baseline", () => {
    const quick = createEditorSession({
      id: "q1",
      title: "deploy",
      titleMode: "quick",
      locale: "en",
      value: "ship it",
    });
    assert.equal(quick.titleBaseline, "deploy");
    assert.equal(isEditorTitleDirty(quick), false);
    assert.equal(isEditorSessionDirty(quick), false);
    const renamed = { ...quick, title: "release" };
    assert.equal(isEditorTitleDirty(renamed), true);
    assert.equal(isEditorSessionDirty(renamed), true);
    assert.equal(isEditorSessionDirty({ ...renamed, draft: "ship it now" }), true);
    const staticSession = createEditorSession({ id: "s2", title: "Fixed", locale: "en", value: "body" });
    assert.equal(staticSession.titleMode, "static");
    assert.equal(isEditorTitleDirty({ ...staticSession, title: "Changed" }), false);
    assert.equal(isEditorSessionDirty({ ...staticSession, title: "Changed" }), false);
  });

  it("formats the last saved clock in local time", () => {
    const date = new Date(2026, 11, 26, 9, 5, 0);
    assert.equal(formatSavedClock(date.getTime()), "09:05");
    assert.equal(formatSavedClock(Number.NaN), "");
  });
});
