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
 * partial cache after reinstall). Existing local sessions always win, so live turns
 * and fresher local edits are never rolled back.
 */
export function mergeMissingHostSessions<T extends HostSessionLike>(current: T[], incoming: T[]): T[] {
  const ids = new Set(current.map((session) => session.id));
  const additions = incoming.filter(
    (session) =>
      session.id &&
      !ids.has(session.id) &&
      !session.archivedAt &&
      (session.recoveryPending || Boolean(session.pinnedAt) || hostSessionHasHistory(session)),
  );
  return additions.length ? [...additions, ...current] : current;
}
