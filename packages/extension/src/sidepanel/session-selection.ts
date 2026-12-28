import type { Session } from "./persist";

/**
 * Pick a session that can actually be opened. Archived sessions keep only metadata in
 * panel state, so selecting one would show the empty-chat hint despite having history.
 */
export function pickSelectableSessionId(sessions: Session[], preferredId = ""): string {
  const preferred = sessions.find((session) => session.id === preferredId);
  if (preferred && !preferred.archivedAt) return preferred.id;
  return sessions.find((session) => !session.archivedAt)?.id ?? "";
}
