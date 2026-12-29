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
