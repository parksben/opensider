import type { Locale } from "../i18n";
import { ModalShell } from "./ModalShell";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

export function NoticeDialog({
  locale,
  title,
  message,
  closeLabel,
  onClose,
}: {
  locale: Locale;
  title: string;
  message: string;
  closeLabel: string;
  onClose: () => void;
}) {
  return (
    <ModalShell locale={locale} title={title} onClose={onClose}>
      <OverlayScrollArea wrapperClassName="min-h-0" scrollerClassName="flex flex-col gap-3 px-3 py-3">
        <p className="m-0 text-[12px] leading-relaxed text-[var(--text)]">{message}</p>
        <div className="flex shrink-0 justify-end">
          <RippleButton
            autoFocus
            onClick={onClose}
            className="rounded-md border border-[var(--line)] px-2.5 py-1.5 text-[12px] text-[var(--text)]"
          >
            {closeLabel}
          </RippleButton>
        </div>
      </OverlayScrollArea>
    </ModalShell>
  );
}
