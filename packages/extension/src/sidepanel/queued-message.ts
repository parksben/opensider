import type { AttachmentItem } from "@shared";

export type QueuedMessage = {
  id: string;
  text: string;
  attachments: AttachmentItem[];
  /** Origin of the queued message: the panel can edit its own, Feishu-origin entries are read-only. */
  source?: "panel" | "feishu";
};
