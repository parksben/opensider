import { ArrowDown, ArrowUp, CornerDownLeft, Paperclip, Pencil, Trash2 } from "lucide-react";
import type { QueuedMessage } from "../queued-message";
import type { Locale } from "../i18n";
import { t } from "../i18n";
import { displayMentionText } from "../mentions";
import { IconButton } from "./IconButton";

export function QueuedMessageList({
  locale,
  items,
  editingId,
  onSendNow,
  onEdit,
  onDelete,
  onMove,
}: {
  locale: Locale;
  items: QueuedMessage[];
  editingId?: string;
  onSendNow: (id: string) => void;
  onEdit: (item: QueuedMessage) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, delta: -1 | 1) => void;
}) {
  if (items.length === 0) return null;

  return (
    <ol className="cs-list-cap mb-2 rounded-lg border border-[var(--line)] bg-[var(--panel-2)] py-0.5">
      {items.map((item, index) => {
        const preview =
          displayMentionText(item.text).replace(/\u200b/g, "").trim() || item.attachments[0]?.name || "";
        const editing = editingId === item.id;
        return (
          <li
            key={item.id}
            className={`group/queue flex items-center gap-1 px-2 py-1.5 ${
              editing ? "bg-[var(--hover-strong)]" : ""
            }`}
          >
            <p className="min-w-0 flex-1 truncate text-[12px] leading-snug text-[var(--text)]" title={preview}>
              {preview}
            </p>
            {item.attachments.length > 0 ? (
              <span className="flex shrink-0 items-center gap-0.5 text-[var(--muted)]" title={item.attachments.map((file) => file.name).join(", ")}>
                <Paperclip size={11} />
                {item.attachments.length > 1 ? (
                  <span className="text-[10px] tabular-nums">{item.attachments.length}</span>
                ) : null}
              </span>
            ) : null}
            {items.length > 1 ? (
              <span className="hidden shrink-0 items-center gap-1 group-hover/queue:flex">
                <IconButton
                  side="top"
                  label={t(locale, "moveQueuedUp")}
                  disabled={index === 0}
                  onClick={() => onMove(item.id, -1)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-30 disabled:hover:text-[var(--muted)]"
                >
                  <ArrowUp size={12} />
                </IconButton>
                <IconButton
                  side="top"
                  label={t(locale, "moveQueuedDown")}
                  disabled={index === items.length - 1}
                  onClick={() => onMove(item.id, 1)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-30 disabled:hover:text-[var(--muted)]"
                >
                  <ArrowDown size={12} />
                </IconButton>
              </span>
            ) : null}
            <IconButton
              side="top"
              label={t(locale, "sendQueuedNow")}
              onClick={() => onSendNow(item.id)}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--muted)] hover:text-[var(--text)]"
            >
              <CornerDownLeft size={12} />
            </IconButton>
            {item.source !== "feishu" ? (
              <IconButton
                side="top"
                label={t(locale, "editQueuedMessage")}
                onClick={() => onEdit(item)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--muted)] hover:text-[var(--text)]"
              >
                <Pencil size={12} />
              </IconButton>
            ) : null}
            <IconButton
              side="top"
              label={t(locale, "removeQueuedMessage")}
              onClick={() => onDelete(item.id)}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--bad)] hover:opacity-75"
            >
              <Trash2 size={12} />
            </IconButton>
          </li>
        );
      })}
    </ol>
  );
}
