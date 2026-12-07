export function mergeRecoveredSessions<T extends { id: string; recoveryPending?: boolean }>(
  current: T[], incoming: T[],
): T[] {
  const ids = new Set(current.map(session => session.id));
  const recovered = incoming.filter(session => session.recoveryPending && !ids.has(session.id));
  return recovered.length ? [...recovered, ...current] : current;
}
