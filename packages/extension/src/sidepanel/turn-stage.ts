import type { ChatMessage } from "./chat-types";

/**
 * The assistant message that currently owns the live "stage" below the last user message.
 *
 * A stage exists only while the turn is streaming (the last settled assistant has no
 * `durationMs`); once the turn ends it is released so the folded message settles to its real
 * height. A panel opened on history never stages an old turn, even if that turn is missing
 * its duration stamp.
 *
 * `pending` user messages (held in steer mode, not delivered yet) are skipped everywhere:
 * they sit at the end of the list but the running turn before them is still live.
 */
export function liveStageId(messages: ChatMessage[], isRunning: boolean): string | undefined {
  if (!isRunning) return undefined;
  const last = lastSettled(messages);
  return last?.role === "assistant" && last.durationMs == null ? last.id : undefined;
}

/** The last message that has actually been sent (held steer messages do not count). */
export function lastSettled(messages: ChatMessage[]): ChatMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message.pending) return message;
  }
  return undefined;
}

export function shouldShowAwaitingStage(isRunning: boolean, last: ChatMessage | undefined): boolean {
  return isRunning && last?.role === "user" && !last.awaitingSteer;
}
