/**
 * Deleted-session tombstones (id → ISO deletion time).
 *
 * The Host mirror and the background service worker can replay snapshots taken before a
 * deletion. Recording the deletion itself is what stops those stale copies from bringing
 * the session back during hydration or a live mirror merge.
 */
export type DeletedSessions = Record<string, string>;

export const DELETED_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function pruneDeletedSessions(input: unknown, now = Date.now()): DeletedSessions {
  if (!input || typeof input !== "object") return {};
  const cutoff = now - DELETED_SESSION_TTL_MS;
  const out: DeletedSessions = {};
  for (const [id, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!id || typeof raw !== "string") continue;
    const at = Date.parse(raw);
    if (!Number.isFinite(at) || at < cutoff) continue;
    out[id] = raw;
  }
  return out;
}

export function mergeDeletedSessions(...maps: Array<DeletedSessions | undefined | null>): DeletedSessions {
  const out: DeletedSessions = {};
  for (const map of maps) {
    if (!map) continue;
    for (const [id, raw] of Object.entries(map)) {
      if (!id || typeof raw !== "string") continue;
      const next = Date.parse(raw);
      if (!Number.isFinite(next)) continue;
      const previous = out[id] ? Date.parse(out[id]) : Number.NaN;
      if (!Number.isFinite(previous) || next >= previous) out[id] = raw;
    }
  }
  return out;
}

export function sameDeletedSessions(a: DeletedSessions, b: DeletedSessions): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => a[key] === b[key]);
}

/**
 * A tombstone outranks a session whose `updatedAt` is at or before the deletion time.
 * A session without a usable timestamp loses (the deletion is an explicit user action);
 * a session recreated later with a newer timestamp survives.
 */
export function isSessionBuried(
  session: { updatedAt?: unknown } | undefined | null,
  deletedAt: string | undefined | null,
): boolean {
  if (!session || !deletedAt) return false;
  const deleted = Date.parse(deletedAt);
  if (!Number.isFinite(deleted)) return false;
  const updated = typeof session.updatedAt === "string" ? Date.parse(session.updatedAt) : Number.NaN;
  if (!Number.isFinite(updated)) return true;
  return updated <= deleted;
}

export function filterBuriedSessions<T extends { id?: string; updatedAt?: unknown }>(
  sessions: T[],
  deleted: DeletedSessions | undefined | null,
): T[] {
  if (!deleted || Object.keys(deleted).length === 0) return sessions;
  let changed = false;
  const out = sessions.filter((session) => {
    const id = typeof session?.id === "string" ? session.id : "";
    if (!id || !deleted[id]) return true;
    if (isSessionBuried(session, deleted[id])) {
      changed = true;
      return false;
    }
    return true;
  });
  return changed ? out : sessions;
}

/**
 * A journal/chat message survives a deletion tombstone only when its timestamp is usable
 * and strictly after the deletion time. Missing/invalid timestamps lose, matching
 * isSessionBuried.
 */
export function isTimestampAfterDeletion(
  createdAt: Date | string | number | undefined | null,
  deletedAt: string | undefined | null,
): boolean {
  if (!deletedAt) return true;
  const deleted = Date.parse(deletedAt);
  if (!Number.isFinite(deleted)) return true;
  let at = Number.NaN;
  if (createdAt instanceof Date) at = createdAt.getTime();
  else if (typeof createdAt === "number") at = createdAt;
  else if (typeof createdAt === "string") at = Date.parse(createdAt);
  return Number.isFinite(at) && at > deleted;
}

export function filterMessagesAfterDeletion<T extends { createdAt?: Date | string | null }>(
  messages: T[],
  deletedAt: string | undefined | null,
): T[] {
  if (!deletedAt) return messages;
  if (!Number.isFinite(Date.parse(deletedAt))) return messages;
  return messages.filter((message) => isTimestampAfterDeletion(message.createdAt, deletedAt));
}
