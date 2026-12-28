import type { AttachmentItem } from "@shared";

const BASE_KEY = "opensiderComposerDraft";
const MAX_DRAFT_ATTACHMENTS = 50;

type StoredComposerDraft = {
  text: string;
  attachments: AttachmentItem[];
  updatedAt: number;
};

function draftKey(): string {
  const scope = (window as unknown as { __opensiderWorkspace?: { key?: string } }).__opensiderWorkspace?.key;
  return scope ? `${BASE_KEY}:${scope}` : BASE_KEY;
}

function validAttachment(value: unknown): value is AttachmentItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.path === "string" && typeof item.name === "string" && typeof item.kind === "string";
}

export function readComposerDraft(): { text: string; attachments: AttachmentItem[] } | undefined {
  try {
    const raw = window.localStorage.getItem(draftKey());
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<StoredComposerDraft>;
    const text = typeof parsed.text === "string" ? parsed.text : "";
    const attachments = Array.isArray(parsed.attachments)
      ? parsed.attachments.filter(validAttachment).slice(0, MAX_DRAFT_ATTACHMENTS)
      : [];
    if (!text && attachments.length === 0) return undefined;
    return { text, attachments };
  } catch {
    return undefined;
  }
}

export function writeComposerDraft(text: string, attachments: AttachmentItem[]): void {
  try {
    if (!text && attachments.length === 0) {
      window.localStorage.removeItem(draftKey());
      return;
    }
    const payload: StoredComposerDraft = {
      text,
      attachments: attachments.slice(0, MAX_DRAFT_ATTACHMENTS),
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(draftKey(), JSON.stringify(payload));
  } catch {
    // Quota or unavailable storage: the in-memory composer still works for this panel.
  }
}
