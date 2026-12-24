import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { consumeSlashBeforeCaret, readSlashQuery } from "./slash-query.ts";

(globalThis as unknown as { Node?: { TEXT_NODE: number } }).Node ??= { TEXT_NODE: 3 };

function fakeRange(text: string, offset: number) {
  const node = { nodeType: 3, textContent: text };
  const range: Record<string, unknown> = {
    startContainer: node,
    startOffset: offset,
  };
  range.setStart = (_node: unknown, at: number) => {
    range.startOffset = at;
  };
  range.deleteContents = () => undefined;
  return range as unknown as Range;
}

describe("readSlashQuery", () => {
  it("reads an empty or partial query at the line start or after whitespace", () => {
    assert.equal(readSlashQuery(fakeRange("/", 1)), "");
    assert.equal(readSlashQuery(fakeRange("/lar", 4)), "lar");
    assert.equal(readSlashQuery(fakeRange("hello /lark", 11)), "lark");
    assert.equal(readSlashQuery(fakeRange("hello\t/", 7)), "");
  });

  it("closes as soon as the query contains whitespace", () => {
    assert.equal(readSlashQuery(fakeRange("/lark ", 6)), null);
    assert.equal(readSlashQuery(fakeRange("/lark arg", 9)), null);
    assert.equal(readSlashQuery(fakeRange("hello /lark\targ", 15)), null);
    assert.equal(readSlashQuery(fakeRange("/lark\u00a0arg", 9)), null);
    assert.equal(readSlashQuery(fakeRange("/lark\nfoo", 9)), null);
  });

  it("rejects paths, non-trigger slashes and a caret before the slash", () => {
    assert.equal(readSlashQuery(fakeRange("/usr/local", 10)), null);
    assert.equal(readSlashQuery(fakeRange("hello/foo", 9)), null);
    assert.equal(readSlashQuery(fakeRange("/lark", 0)), null);
  });
});

describe("consumeSlashBeforeCaret", () => {
  it("deletes from the trigger slash to the caret", () => {
    const root = fakeRange("/lark", 5);
    consumeSlashBeforeCaret(root);
    assert.equal(root.startOffset, 0);
    const mid = fakeRange("hello /lark", 11);
    consumeSlashBeforeCaret(mid);
    assert.equal(mid.startOffset, 6);
  });

  it("leaves non-trigger slashes untouched", () => {
    const path = fakeRange("hello/foo", 9);
    consumeSlashBeforeCaret(path);
    assert.equal(path.startOffset, 9);
    const nested = fakeRange("/usr/local", 10);
    consumeSlashBeforeCaret(nested);
    assert.equal(nested.startOffset, 10);
  });
});
