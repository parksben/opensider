import type { AgentInfo } from "@shared";
import type { Locale } from "../i18n";
import { t } from "../i18n";
import { ModalShell } from "./ModalShell";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

export function AgentTutorialModal({
  locale,
  agent,
  onOpenDocs,
  onRecheck,
  onClose,
}: {
  locale: Locale;
  agent: AgentInfo;
  onOpenDocs: (url: string) => void;
  onRecheck: () => void;
  onClose: () => void;
}) {
  const docsUrl = agent.docsUrl?.trim();
  const steps = [
    t(locale, "agentTutorialStep1"),
    t(locale, "agentTutorialStep2"),
    t(locale, "agentTutorialStep3"),
  ];
  return (
    <ModalShell
      locale={locale}
      title={t(locale, "agentTutorialTitle").replace("{name}", agent.name)}
      onClose={onClose}
    >
      <OverlayScrollArea wrapperClassName="min-h-0" scrollerClassName="flex flex-col gap-3 px-3.5 py-3">
        {agent.description ? (
          <p className="m-0 text-[12px] leading-relaxed text-[var(--muted)]">{agent.description}</p>
        ) : null}
        <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-4 text-[12px] leading-relaxed text-[var(--text)]">
          {steps.map((step, index) => (
            <li key={index}>{step}</li>
          ))}
        </ol>
        {!docsUrl || !/^https?:\/\//i.test(docsUrl) ? (
          <p className="m-0 text-[11.5px] leading-relaxed text-[var(--muted)]">
            {t(locale, "agentTutorialDocsFallback")}
          </p>
        ) : null}
        <div className="flex flex-col gap-1.5 pt-1">
          {docsUrl && /^https?:\/\//i.test(docsUrl) ? (
            <RippleButton
              onClick={() => onOpenDocs(docsUrl)}
              className="rounded-lg cs-edge px-3 py-2 text-[12px] text-[var(--text)] hover:bg-[var(--hover)]"
            >
              {t(locale, "agentTutorialOpenDocs")}
            </RippleButton>
          ) : null}
          <div className="flex justify-end gap-1.5">
            <RippleButton
              onClick={onClose}
              className="rounded-md cs-edge px-2.5 py-1.5 text-[12px] text-[var(--text)] hover:bg-[var(--hover)]"
            >
              {t(locale, "agentTutorialClose")}
            </RippleButton>
            <RippleButton
              onClick={onRecheck}
              className="rounded-md bg-[var(--brass)] px-2.5 py-1.5 text-[12px] text-[var(--on-brass)] hover:bg-[color-mix(in_oklab,var(--brass)_86%,var(--text))]"
            >
              {t(locale, "agentTutorialRecheck")}
            </RippleButton>
          </div>
        </div>
      </OverlayScrollArea>
    </ModalShell>
  );
}
