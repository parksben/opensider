import type { ConnectorJournalEvent, FeishuBinding } from "@shared";

type JournalMap = Record<string, ConnectorJournalEvent[]> | null | undefined;

function journalCompletedAt(binding: FeishuBinding, journals: JournalMap): number {
  const events = journals?.[binding.sessionId];
  if (!events) return 0;
  let latest = 0;
  for (const event of events) {
    if (event.type !== "message" || event.role !== "assistant") continue;
    const timestamp = Date.parse(event.createdAt ?? "");
    if (Number.isFinite(timestamp) && timestamp > latest) latest = timestamp;
  }
  return latest;
}

export function feishuBindingCompletedAt(binding: FeishuBinding, journals?: JournalMap): number {
  const stored =
    typeof binding.lastCompletedAt === "number" && Number.isFinite(binding.lastCompletedAt)
      ? binding.lastCompletedAt
      : 0;
  return Math.max(stored, journalCompletedAt(binding, journals));
}

export function sortFeishuBindingsByCompletion(
  bindings: FeishuBinding[],
  journals?: JournalMap,
): FeishuBinding[] {
  return [...bindings].sort((a, b) => {
    const byCompleted = feishuBindingCompletedAt(b, journals) - feishuBindingCompletedAt(a, journals);
    if (byCompleted !== 0) return byCompleted;
    const byUpdated = (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    if (byUpdated !== 0) return byUpdated;
    const byCreated = (b.createdAt ?? 0) - (a.createdAt ?? 0);
    if (byCreated !== 0) return byCreated;
    return a.chatId.localeCompare(b.chatId);
  });
}

export function nextFrozenBindingOrder(
  previous: string[] | null,
  bindings: FeishuBinding[],
  journals?: JournalMap,
): string[] {
  const ids = bindings.map((binding) => binding.chatId);
  if (!previous || (previous.length === 0 && bindings.length > 0)) {
    return sortFeishuBindingsByCompletion(bindings, journals).map((binding) => binding.chatId);
  }
  const known = new Set(previous);
  const additions = ids.filter((id) => !known.has(id));
  return additions.length > 0 ? [...previous, ...additions] : previous;
}

export function orderBindingsByChatIds(bindings: FeishuBinding[], order: string[]): FeishuBinding[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...bindings].sort((a, b) => {
    const ai = rank.get(a.chatId);
    const bi = rank.get(b.chatId);
    if (ai === undefined && bi === undefined) return 0;
    if (ai === undefined) return 1;
    if (bi === undefined) return -1;
    return ai - bi;
  });
}
