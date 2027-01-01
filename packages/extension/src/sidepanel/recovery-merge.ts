type DeletedSessions = Record<string, string>;

function filterBuriedSessions<T extends { id?: string; updatedAt?: unknown }>(
  sessions: T[],
  deleted?: DeletedSessions,
): T[] {
  if (!deleted || Object.keys(deleted).length === 0) return sessions;
  let changed = false;
  const out = sessions.filter((session) => {
    const id = typeof session?.id === "string" ? session.id : "";
    const deletedAt = id ? deleted[id] : undefined;
    if (!deletedAt) return true;
    const grave = Date.parse(deletedAt);
    if (!Number.isFinite(grave)) return true;
    const updated = typeof session.updatedAt === "string" ? Date.parse(session.updatedAt) : Number.NaN;
    if (Number.isFinite(updated) && updated > grave) return true;
    changed = true;
    return false;
  });
  return changed ? out : sessions;
}

export function mergeRecoveredSessions<T extends { id: string; updatedAt?: unknown; recoveryPending?: boolean }>(
  current: T[],
  incoming: T[],
  deleted?: DeletedSessions,
): T[] {
  const visibleCurrent = filterBuriedSessions(current, deleted);
  const ids = new Set(visibleCurrent.map(session => session.id));
  const recovered = filterBuriedSessions(incoming, deleted).filter(session => session.recoveryPending && !ids.has(session.id));
  return recovered.length ? [...recovered, ...visibleCurrent] : visibleCurrent;
}

type HostSessionLike = {
  id: string;
  updatedAt?: unknown;
  archivedAt?: string;
  recoveryPending?: boolean;
  pinnedAt?: string;
  messages?: unknown[];
  acpSessionId?: string;
  acpByProvider?: Record<string, string>;
};

function hostSessionHasHistory(session: HostSessionLike): boolean {
  return (
    (session.messages?.length ?? 0) > 0 ||
    Boolean(session.acpSessionId) ||
    Boolean(session.acpByProvider && Object.keys(session.acpByProvider).length)
  );
}

/**
 * Adds sessions the host mirror carries but the local snapshot is missing (a stale or
 * partial cache after reinstall), and upgrades a metadata-only local placeholder when
 * the host mirror carries its transcript. Existing history-bearing local sessions always
 * win, so live turns and fresher local edits are never rolled back.
 */
export function mergeMissingHostSessions<T extends HostSessionLike>(
  current: T[],
  incoming: T[],
  deleted?: DeletedSessions,
): T[] {
  const visibleCurrent = filterBuriedSessions(current, deleted);
  const visibleIncoming = filterBuriedSessions(incoming, deleted);
  const ids = new Set(visibleCurrent.map((session) => session.id));
  const incomingById = new Map(visibleIncoming.map((session) => [session.id, session]));
  let upgraded = false;
  const next = visibleCurrent.map((session) => {
    if (!session.recoveryPending || hostSessionHasHistory(session)) return session;
    const host = incomingById.get(session.id);
    if (!host || host.archivedAt || !hostSessionHasHistory(host)) return session;
    upgraded = true;
    return host;
  });
  const additions = visibleIncoming.filter(
    (session) =>
      session.id &&
      !ids.has(session.id) &&
      !session.archivedAt &&
      (session.recoveryPending || Boolean(session.pinnedAt) || hostSessionHasHistory(session)),
  );
  if (!upgraded && additions.length === 0) return visibleCurrent;
  return [...additions, ...next];
}
