import type { AgentInfo, AgentProgress, HostStatusState } from "@shared";
import { LoaderCircle, Search } from "lucide-react";
import { useRef, useState } from "react";
import { automationText } from "../automation-copy";
import { hasInstallHelper, isUsableAgent } from "../agent-selection";
import { nextFrozenAgentOrder, orderAgentsByIds } from "../agent-order";
import type { Locale, MessageKey } from "../i18n";
import { t } from "../i18n";
import { progressPercent, progressText } from "../progress-label";
import { AgentIcon } from "./agent-icons";
import { IconButton } from "./IconButton";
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
  installingAgentId,
  onToggleAgent,
  onInstallAgent,
  onOpenTutorial,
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
  installingAgentId?: string;
  onToggleAgent: (id: string, enabled: boolean) => Promise<void> | void;
  onInstallAgent: (agent: AgentInfo) => void;
  onOpenTutorial: (agent: AgentInfo) => void;
  onCancel?: () => void;
  onRetry: () => void;
}) {
  const label = (key: MessageKey) => t(locale, key);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pendingId, setPendingId] = useState<string>();
  const [filter, setFilter] = useState("");
  const frozenOrderRef = useRef<string[] | null>(null);
  frozenOrderRef.current = nextFrozenAgentOrder(frozenOrderRef.current, agents);
  const orderedAgents = orderAgentsByIds(agents, frozenOrderRef.current ?? []);
  const connecting = status === "connecting";
  const selected = orderedAgents.find((item) => item.id === selectedId);
  const enabledCount = orderedAgents.filter((agent) => isUsableAgent(agent) && !agent.disabled).length;
  const helperAvailable = hasInstallHelper(agents);
  const automationCopy = automationText(locale);
  const needle = filter.trim().toLowerCase();
  const visibleAgents = orderedAgents.filter((agent) => {
    if (!needle) return true;
    return `${agent.name}\n${agent.id}\n${agent.command ?? ""}\n${agent.description ?? ""}`
      .toLowerCase()
      .includes(needle);
  });

  if (!connecting && (scanning || agents.length === 0)) {
    return (
      <OverlayScrollArea
        scrollerRef={scrollRef}
        wrapperClassName="h-full min-h-0 flex-1"
        scrollerClassName="flex flex-col items-center justify-center px-5 py-8"
      >
        <div className="flex w-full max-w-[22rem] flex-col items-center gap-3 rounded-xl cs-edge bg-[var(--panel)] px-4 py-6 text-center">
          {scanning ? (
            <>
              <LoaderCircle size={16} className="animate-spin text-[var(--muted)]" />
              <p className="m-0 text-[12.5px] leading-relaxed text-[var(--muted)]">{label("setupScanning")}</p>
            </>
          ) : (
            <>
              <p className="m-0 text-[12.5px] leading-relaxed text-[var(--muted)]">{label("setupEmpty")}</p>
              <RippleButton
                onClick={onRetry}
                className="rounded-full cs-edge px-3 py-1.5 text-[12px] text-[var(--text)] hover:bg-[var(--hover)]"
              >
                {label("retry")}
              </RippleButton>
            </>
          )}
        </div>
        {error ? <p className="mt-3 text-center text-[12px] leading-relaxed text-[var(--bad)]">{error}</p> : null}
      </OverlayScrollArea>
    );
  }

  return (
    <>
      <div className="shrink-0 px-3.5 pb-2.5 pt-4">
        <div className="mx-auto w-full max-w-[36rem]">
          <div className="relative min-w-0">
            <Search
              size={13}
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
            />
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={automationCopy.filterByName}
              aria-label={automationCopy.filterByName}
              className="h-9 w-full rounded-lg cs-edge  bg-[var(--panel-2)] pl-8 pr-2.5 text-[12px] text-[var(--text)] outline-none transition-colors placeholder:text-[var(--muted)] focus:[--cs-edge-color:var(--brass)]"
            />
          </div>
        </div>
      </div>
      <OverlayScrollArea scrollerRef={scrollRef} wrapperClassName="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-[36rem] flex-col gap-2.5 px-3.5 pb-4">
          {connecting ? (
            <div className="flex flex-col gap-2 rounded-xl cs-edge  bg-[var(--panel)] px-3.5 py-3">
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

          {visibleAgents.length === 0 ? (
            <p className="m-0 px-4 py-8 text-center text-[11.5px] text-[var(--muted)]">{automationCopy.notFound}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {visibleAgents.map((agent) => {
                const active = status === "ready" && agent.id === selectedId;
                const usable = isUsableAgent(agent);
                const locked = usable && !agent.disabled && enabledCount <= 1;
                const busy = connecting || pendingId === agent.id;
                const switchLabel = locked ? label("agentKeepOne") : agent.name;
                const installing = installingAgentId === agent.id;
                const unsupported = agent.platformSupported === false;
                return (
                  <div
                    key={agent.id}
                    data-agent-card={agent.id}
                    data-agent-active={active ? "true" : undefined}
                    className={`flex w-full items-center gap-3 rounded-xl cs-edge bg-[var(--panel)] px-3 py-2.5 transition-colors hover:bg-[var(--hover)] active:bg-[var(--hover-strong)] ${
                      agent.disabled ? "opacity-75" : ""
                    }`}
                  >
                    <AgentIcon
                      mark={agent.mark}
                      iconKey={agent.iconKey}
                      size={26}
                      className="shrink-0 text-[var(--text)]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block min-w-0 truncate text-[13px] font-medium text-[var(--text)]">
                        {agent.name}
                      </span>
                      {agent.description ? (
                        <span className="mt-0.5 block line-clamp-2 text-[11px] leading-snug text-[var(--muted)]">
                          {agent.description}
                        </span>
                      ) : null}
                      {usable && agent.command ? (
                        <span className="mt-0.5 block truncate font-mono text-[10.5px] text-[var(--muted)]">
                          {agent.command}
                        </span>
                      ) : null}
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      {usable ? (
                        <IconButton
                          label={switchLabel}
                          tooltip={locked ? label("agentKeepOne") : false}
                          side="left"
                          ripple={false}
                          role="switch"
                          aria-checked={!agent.disabled}
                          aria-disabled={locked || busy || undefined}
                          disabled={connecting || pendingId === agent.id}
                          onClick={() => {
                            if (locked || busy) return;
                            setPendingId(agent.id);
                            void Promise.resolve(onToggleAgent(agent.id, Boolean(agent.disabled))).finally(() =>
                              setPendingId((current) => (current === agent.id ? undefined : current)),
                            );
                          }}
                          className={`relative h-5 w-9 shrink-0 rounded-full cs-edge transition-colors ${
                            !agent.disabled
                              ? "[--cs-edge-color:var(--brass)] bg-[var(--brass)]"
                              : " bg-[var(--panel-2)]"
                          } ${locked ? "cursor-default opacity-60" : ""}`}
                        >
                          <span
                            aria-hidden
                            className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow transition-all ${
                              !agent.disabled ? "left-[1.15rem]" : "left-0.5"
                            }`}
                          />
                        </IconButton>
                      ) : unsupported ? (
                        <span className="text-[11px] text-[var(--muted)]">{label("agentUnsupportedPlatform")}</span>
                      ) : helperAvailable ? (
                        <RippleButton
                          disabled={Boolean(installingAgentId)}
                          onClick={() => onInstallAgent(agent)}
                          className="flex items-center gap-1.5 rounded-full cs-edge px-2.5 py-1.5 text-[11.5px] text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-50"
                        >
                          {installing ? <LoaderCircle size={12} className="animate-spin" /> : null}
                          {label(installing ? "agentInstalling" : "agentInstall")}
                        </RippleButton>
                      ) : (
                        <RippleButton
                          onClick={() => onOpenTutorial(agent)}
                          className="rounded-full cs-edge px-2.5 py-1.5 text-[11.5px] text-[var(--text)] hover:bg-[var(--hover)]"
                        >
                          {label("agentInstallTutorial")}
                        </RippleButton>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {error ? <p className="m-0 text-[11.5px] leading-relaxed text-[var(--bad)]">{error}</p> : null}
        </div>
      </OverlayScrollArea>
    </>
  );
}
