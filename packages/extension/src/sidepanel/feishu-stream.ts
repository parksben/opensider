import type { ChatMessage } from "./chat-types";

export type FeishuStreamEvent = {
  sessionId: string;
  assistantId?: string;
  modelId?: string;
  update: Record<string, unknown>;
};

export function parseFeishuStreamEvent(payload: Record<string, unknown>): FeishuStreamEvent | undefined {
  const sessionId = typeof payload.sessionId === "string" ? payload.sessionId.trim() : "";
  const rawUpdate = payload.update;
  const update =
    rawUpdate && typeof rawUpdate === "object" && !Array.isArray(rawUpdate)
      ? (rawUpdate as Record<string, unknown>)
      : undefined;
  if (!sessionId || !update) return undefined;
  const messageId = typeof payload.messageId === "string" ? payload.messageId.trim() : "";
  const explicitAssistantId =
    typeof payload.assistantMessageId === "string" ? payload.assistantMessageId.trim() : "";
  const assistantId = explicitAssistantId || (messageId ? `${messageId}-assistant` : undefined);
  const modelId = typeof payload.modelId === "string" ? payload.modelId.trim() : "";
  return { sessionId, assistantId, modelId: modelId || undefined, update };
}

function textOf(message: ChatMessage): string {
  let text = "";
  for (const part of message.content) {
    if (part.type === "text") text += part.text;
  }
  return text;
}

function hasVisibleContent(message: ChatMessage): boolean {
  return message.content.some((part) => (part.type === "tool-call" ? true : Boolean(part.text.trim())));
}

export function mergeFeishuAssistantMessage(existing: ChatMessage, incoming: ChatMessage): ChatMessage {
  if (incoming.role !== "assistant") return existing;
  if (!hasVisibleContent(existing)) return incoming;
  if (textOf(existing).trim()) return existing;
  const finalText = textOf(incoming);
  if (!finalText.trim()) return existing;
  return { ...existing, content: [...existing.content, { type: "text", text: finalText }] };
}

export function mergeFeishuJournalMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const map = new Map(existing.map((item) => [item.id, item]));
  for (const message of incoming) {
    const current = map.get(message.id);
    if (!current) {
      map.set(message.id, message);
      continue;
    }
    if (message.role === "assistant") {
      map.set(message.id, mergeFeishuAssistantMessage(current, message));
    } else if (current.pending && !message.pending) {
      map.set(message.id, message);
    }
  }
  return [...map.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}
