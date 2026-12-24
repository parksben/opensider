import type { AgentInfo, AgentProgress, HostStatusState } from "@shared";
import { Bot, Check, LoaderCircle } from "lucide-react";
import { useRef } from "react";
import type { Locale, MessageKey } from "../i18n";
import { t } from "../i18n";
import { progressPercent, progressText } from "../progress-label";
import { AgentSetup } from "./AgentSetup";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

export function AgentPage({
  locale,
  status,
  agents,
  selectedId,
  progress,
  error,
  scanning,
  onSelect,
  onCancel,
  onRetry,
}: {
  locale: Locale;
  status: HostStatusState;
  agents: AgentInfo[];
  selectedId: string;
  progress?: AgentProgress;
  error?: string;
  scanning?: boolean;
  onSelect: (id: string) => void;
  onCancel?: () => void;
  onRetry: () => void;
}) {
  const label = (key: MessageKey) => t(locale, key);
  const scrollRef = useRef<HTMLDivElement>(null);
  const connecting = status === "connecting";
  const selected = agents.find((item) => item.id === selectedId);

  if (!connecting && (scanning || agents.length === 0)) {
    return (
      <AgentSetup
        locale={locale}
        agents={agents}
        selectedId={selectedId}
        connecting={false}
        scanning={scanning}
        progress={progress}
        error={error}
        onSelect={onSelect}
        onRetry={onRetry}
      />
    );
  }

  return (
    <OverlayScrollArea scrollerRef={scrollRef} wrapperClassName="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-[36rem] flex-col gap-2.5 px-3.5 py-4">
        <p className="m-0 px-0.5 text-[11.5px] text-[var(--muted)]">{label("agentPageHint")}</p>
        {connecting ? (
          <div className="flex flex-col gap-2 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3.5 py-3">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-[12.5px] text-[var(--text)]">
                {label("setupConnecting").replace("{name}", selected?.name ?? selectedId)}
              </p>
              {onCancel ? (
                <RippleButton
                  onClick={onCancel}
                  className="cs-hover-brass shrink-0 rounded px-1.5 py-0.5 text-[11px] text-[var(--brass)]"
                >
                  {label("cancelConnect")}
                </RippleButton>
              ) : null}
            </div>
            {progress ? (
              <>
                <div className="h-1 overflow-hidden rounded-full bg-[var(--panel-2)]">
                  <div
                    className="h-full bg-[var(--brass)] transition-[width] duration-300"
                    style={{ width: `${progressPercent(progress)}%` }}
                  />
                </div>
                <p className="min-w-0 truncate text-[11px] text-[var(--muted)]">
                  {progressText(locale, progress)}
                </p>
              </>
            ) : (
              <LoaderCircle size={15} className="animate-spin text-[var(--muted)]" />
            )}
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          {agents.map((agent) => {
            const active = status === "ready" && agent.id === selectedId;
            return (
              <RippleButton
                key={agent.id}
                disabled={connecting}
                aria-pressed={active}
                onClick={() => onSelect(agent.id)}
                className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left disabled:opacity-60 ${
                  active
                    ? "border-[color-mix(in_oklab,var(--brass)_55%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_11%,var(--panel))]"
                    : "border-[var(--line)] bg-[var(--panel)] hover:bg-[var(--hover)]"
                }`}
              >
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                    active
                      ? "border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] text-[var(--brass)]"
                      : "border-[var(--line)] bg-[var(--panel-2)] text-[var(--muted)]"
                  }`}
                >
                  <Bot size={16} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-[var(--text)]">
                    {agent.name}
                  </span>
                  {agent.command ? (
                    <span className="mt-0.5 block truncate font-mono text-[10.5px] text-[var(--muted)]">
                      {agent.command}
                    </span>
                  ) : null}
                </span>
                {active ? (
                  <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--brass)]">
                    <Check size={13} />
                    {label("agentActive")}
                  </span>
                ) : null}
              </RippleButton>
            );
          })}
        </div>

        {error ? <p className="m-0 text-[11.5px] leading-relaxed text-[var(--bad)]">{error}</p> : null}
      </div>
    </OverlayScrollArea>
  );
}
