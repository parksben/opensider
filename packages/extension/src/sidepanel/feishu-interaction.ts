export type FeishuInteraction = {
  id: string;
  sessionId: string;
  kind: string;
  title: string;
  intro?: string;
  plan?: string;
  resolved: boolean;
  summary?: string;
  options?: Array<{ ID: string; Label: string; Kind?: string }>;
  questions?: Array<{ ID: string; Prompt: string; AllowMultiple?: boolean; Options: Array<{ ID: string; Label: string }> }>;
  expiresAt?: number;
};

export function mergeInteractions(current: Record<string, FeishuInteraction>, incoming: unknown): Record<string, FeishuInteraction> {
  const list = Array.isArray(incoming) ? incoming : [incoming];
  const next = { ...current };
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as FeishuInteraction;
    if (!item.id || !item.sessionId || !["permission", "ask_question", "plan"].includes(item.kind)) continue;
    if (next[item.id]?.resolved && !item.resolved) continue;
    next[item.id] = item;
  }
  return next;
}

export function pendingInteractionForSession(
  current: Record<string, FeishuInteraction>,
  sessionId: string,
): FeishuInteraction | undefined {
  const pending = Object.values(current).filter(
    (item) => item.sessionId === sessionId && !item.resolved,
  );
  pending.sort(
    (a, b) => (a.expiresAt ?? Number.MAX_SAFE_INTEGER) - (b.expiresAt ?? Number.MAX_SAFE_INTEGER),
  );
  return pending[0];
}
