import type { Locale } from "../i18n";
import { t } from "../i18n";
import { ModalShell } from "./ModalShell";
import { RippleButton } from "./RippleButton";

export function AgentNoticeModal({
  locale,
  onAction,
  onLater,
}: {
  locale: Locale;
  onAction: () => void;
  onLater: () => void;
}) {
  return (
    <ModalShell locale={locale} title={t(locale, "agentNoticeTitle")} onClose={onLater}>
      <div className="flex flex-col gap-3 px-3.5 py-3">
        <p className="m-0 text-[12px] leading-relaxed text-[var(--text)]">{t(locale, "agentNoticeBody")}</p>
        <div className="flex justify-end gap-1.5">
          <RippleButton
            onClick={onLater}
            className="rounded-md cs-edge px-2.5 py-1.5 text-[12px] text-[var(--text)] hover:bg-[var(--hover)]"
          >
            {t(locale, "agentNoticeLater")}
          </RippleButton>
          <RippleButton
            autoFocus
            onClick={onAction}
            className="rounded-md bg-[var(--brass)] px-2.5 py-1.5 text-[12px] text-[var(--on-brass)] hover:bg-[color-mix(in_oklab,var(--brass)_86%,var(--text))]"
          >
            {t(locale, "agentNoticeAction")}
          </RippleButton>
        </div>
      </div>
    </ModalShell>
  );
}
