import type { AcpUpdateMessage, ContextUsage, TurnReplaySnapshot } from "@shared";
import { applyAcpUpdate, createUserMessage, usageFromUpdate } from "./acp-messages";
import type { ChatMessage } from "./chat-types";
import { settleFinishedContent } from "./persist";

export type TurnSnapshotApplyResult = {
  messages: ChatMessage[];
  usage?: ContextUsage;
};

function trailingLiveAssistant(messages: ChatMessage[]): number {
  const last = messages[messages.length - 1];
  return last?.role === "assistant" && last.durationMs == null ? messages.length - 1 : messages.length;
}

/**
 * Rebuild a turn from a background snapshot. Existing partial tail is discarded so replaying
 * the complete update list never duplicates chunks persisted before the panel reloaded.
 */
export function applyTurnSnapshot(
  current: ChatMessage[],
  updates: AcpUpdateMessage[],
  snapshot: TurnReplaySnapshot,
  model?: { modelId?: string; modelName?: string; fallbackPromptId?: string },
): TurnSnapshotApplyResult {
  const prompt = snapshot.prompt;
  let next: ChatMessage[];
  let trailingSteers: ChatMessage[] = [];
  if (prompt?.messageId) {
    const existing = current.findIndex((message) => message.id === prompt.messageId);
    if (existing >= 0) {
      trailingSteers = current
        .slice(existing + 1)
        .filter((message) => message.role === "user" && (message.pending || message.awaitingSteer));
      next = current.slice(0, existing + 1);
    } else {
      next = current.slice(0, trailingLiveAssistant(current));
      if (prompt.text !== undefined) {
        const created = createUserMessage(prompt.text, prompt.attachments);
        next = [
          ...next,
          {
            ...created,
            id: prompt.messageId,
            createdAt: new Date(snapshot.startedAt ?? created.createdAt.getTime()),
          },
        ];
      }
    }
  } else {
    next = current.slice(0, trailingLiveAssistant(current));
  }

  let usage: ContextUsage | undefined;
  const effectiveModel = {
    modelId: snapshot.modelId ?? model?.modelId,
    modelName: model?.modelName,
  };
  for (const item of updates) {
    const parsed = usageFromUpdate(item.update);
    if (parsed) {
      usage = parsed;
      continue;
    }
    next = applyAcpUpdate(next, item.update, effectiveModel);
  }

  if (trailingSteers.length > 0) next = [...next, ...trailingSteers];

  if (!snapshot.running) {
    const last = next[next.length - 1];
    if (last?.role === "assistant" && last.durationMs == null) {
      next = [
        ...next.slice(0, -1),
        {
          ...last,
          durationMs: snapshot.durationMs ?? 0,
          content: settleFinishedContent(last.content),
        },
      ];
    }
  }
  return { messages: next, ...(usage ? { usage } : {}) };
}
