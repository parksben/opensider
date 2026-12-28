import assert from "node:assert/strict";
import test from "node:test";

import { readComposerDraft, writeComposerDraft } from "./composer-draft.ts";

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

const storage = new MemoryStorage();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: storage,
  __opensiderWorkspace: { key: "workspace-a" },
};

test("round-trips composer text and attachments in shared storage", () => {
  writeComposerDraft("draft text", [{ path: "/tmp/a.png", name: "a.png", kind: "image" }]);
  assert.deepEqual(readComposerDraft(), {
    text: "draft text",
    attachments: [{ path: "/tmp/a.png", name: "a.png", kind: "image" }],
  });
});

test("clearing removes the stored draft", () => {
  writeComposerDraft("", []);
  assert.equal(readComposerDraft(), undefined);
});

test("scopes drafts per workspace", () => {
  writeComposerDraft("workspace a draft", []);
  (window as unknown as { __opensiderWorkspace: { key: string } }).__opensiderWorkspace = { key: "workspace-b" };
  assert.equal(readComposerDraft(), undefined);
  writeComposerDraft("workspace b draft", []);
  (window as unknown as { __opensiderWorkspace: { key: string } }).__opensiderWorkspace = { key: "workspace-a" };
  assert.equal(readComposerDraft()?.text, "workspace a draft");
});
