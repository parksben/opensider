import type { FeishuBinding } from "@shared";

/**
 * Convert a session-bound Feishu group into an external binding when its session is
 * deleted. Group metadata and robot response settings are preserved; session-specific
 * routing fields are cleared.
 */
export function detachFeishuBinding(binding: FeishuBinding, now = Date.now()): FeishuBinding {
  return {
    ...binding,
    sessionId: `feishu-group-${binding.chatId}`,
    origin: "external",
    cwd: undefined,
    providerId: undefined,
    modelId: undefined,
    acpSessionId: undefined,
    acpSessionProvider: undefined,
    updatedAt: now,
  };
}
