export function mergeRecoveredSessions<T extends { id: string; recoveryPending?: boolean }>(
  current: T[], incoming: T[],
): T[] {
  const ids = new Set(current.map(session => session.id));
  const recovered = incoming.filter(session => session.recoveryPending && !ids.has(session.id));
  return recovered.length ? [...recovered, ...current] : current;
}

type HostSessionLike = {
  id: string;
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
export function mergeMissingHostSessions<T extends HostSessionLike>(current: T[], incoming: T[]): T[] {
  const ids = new Set(current.map((session) => session.id));
  const incomingById = new Map(incoming.map((session) => [session.id, session]));
  let upgraded = false;
  const next = current.map((session) => {
    if (!session.recoveryPending || hostSessionHasHistory(session)) return session;
    const host = incomingById.get(session.id);
    if (!host || host.archivedAt || !hostSessionHasHistory(host)) return session;
    upgraded = true;
    return host;
  });
  const additions = incoming.filter(
    (session) =>
      session.id &&
      !ids.has(session.id) &&
      !session.archivedAt &&
      (session.recoveryPending || Boolean(session.pinnedAt) || hostSessionHasHistory(session)),
  );
  if (!upgraded && additions.length === 0) return current;
  return [...additions, ...next];
}
