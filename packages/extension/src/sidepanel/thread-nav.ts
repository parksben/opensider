export type ThreadNavItem = { id: string; text: string };

/** Collapse whitespace so a transcript preview stays on one line. */
export function threadNavPreview(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Pick the user message whose turn contains the top of the scroll viewport.
 * `tops` are in document order; at the bottom the newest message always wins.
 */
export function activeThreadNavId(
  ids: string[],
  tops: number[],
  threshold: number,
  atBottom: boolean,
): string | undefined {
  if (ids.length === 0) return undefined;
  if (atBottom) return ids[ids.length - 1];
  let active = ids[0];
  for (let index = 0; index < ids.length && index < tops.length; index += 1) {
    if (tops[index] <= threshold) active = ids[index];
    else break;
  }
  return active;
}

/** Whether two transcripts carry the exact same user-message objects in order. */
export function sameUserMessages(
  prev: ReadonlyArray<{ role: string }>,
  next: ReadonlyArray<{ role: string }>,
): boolean {
  let prevIndex = 0;
  let nextIndex = 0;
  for (;;) {
    while (prevIndex < prev.length && prev[prevIndex].role !== "user") prevIndex += 1;
    while (nextIndex < next.length && next[nextIndex].role !== "user") nextIndex += 1;
    if (prevIndex >= prev.length || nextIndex >= next.length) {
      return prevIndex >= prev.length && nextIndex >= next.length;
    }
    if (prev[prevIndex] !== next[nextIndex]) return false;
    prevIndex += 1;
    nextIndex += 1;
  }
}
