import type { ChatMessage } from "./chat-types";

export type CheckpointRestoreTarget = {
  /** Messages before the restored user message; they become the fresh ACP session's prior context. */
  prior: ChatMessage[];
  restored: ChatMessage;
};

/**
 * Resolve the restore point for a user message. Restoring removes that message and every
 * later message; assistant messages, unknown ids, and unsent (pending) user messages are
 * not checkpoints.
 */
export function checkpointRestoreTarget(
  messages: ChatMessage[],
  messageId: string,
): CheckpointRestoreTarget | undefined {
  const index = messages.findIndex((message) => message.id === messageId);
  if (index < 0) return undefined;
  const restored = messages[index];
  if (restored.role !== "user" || restored.pending) return undefined;
  return { prior: messages.slice(0, index), restored };
}
