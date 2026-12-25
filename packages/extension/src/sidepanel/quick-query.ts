/**
 * Inline `#` quick-command search text before the caret.
 * Mirrors slash-query: a `#` only starts a probe at line start or after whitespace, so C# or
 * URL fragments in normal text never pop the menu. Whitespace after `#` closes it.
 */
export function readQuickQuery(range: Range): string | null {
  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) return null;
  const text = node.textContent ?? "";
  const offset = range.startOffset;
  const before = text.slice(0, offset);
  const hash = before.lastIndexOf("#");
  if (hash < 0 || offset <= hash) return null;
  if (hash > 0 && !isTriggerSpace(before[hash - 1])) return null;
  const query = before.slice(hash + 1);
  if (/\s/.test(query)) return null;
  return query;
}

function isTriggerSpace(ch: string | undefined): boolean {
  return ch === " " || ch === "\t" || ch === "\u00a0" || ch === "\n";
}

/** Remove `#` and inline search text before the caret: the inserted chip replaces them. */
export function consumeQuickBeforeCaret(range: Range): void {
  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) return;
  const text = node.textContent ?? "";
  const offset = range.startOffset;
  const before = text.slice(0, offset);
  const hash = before.lastIndexOf("#");
  if (hash < 0 || offset <= hash) return;
  if (hash > 0 && !isTriggerSpace(before[hash - 1])) return;
  range.setStart(node, hash);
  range.deleteContents();
}
