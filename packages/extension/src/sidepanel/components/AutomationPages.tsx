import type { AutomationCronJob, AutomationQuickCommand } from "@shared";
import { CalendarClock, Clock, Plus, Repeat, Zap } from "lucide-react";
import { useRef } from "react";
import { automationText, describeCron, formatAutomationTime } from "../automation-copy";
import type { Locale } from "../i18n";
import { openAutomationDetail } from "../open-link";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

function ToggleSwitch({
  enabled,
  label,
  onChange,
}: {
  enabled: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!enabled);
      }}
      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
        enabled
          ? "border-[color-mix(in_oklab,var(--brass)_55%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_35%,var(--panel))]"
          : "border-[var(--line)] bg-[var(--panel-2)]"
      }`}
    >
      <span
        className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-[var(--text)] transition-transform ${
          enabled ? "translate-x-[1.1rem]" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

function ListToolbar({
  title,
  count,
  newLabel,
  onNew,
}: {
  title: string;
  count: number;
  newLabel: string;
  onNew: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-0.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate text-[12px] font-medium text-[var(--text)]">{title}</span>
        <span className="rounded-full bg-[var(--hover)] px-1.5 py-0.5 text-[10.5px] text-[var(--muted)]">{count}</span>
      </div>
      <RippleButton
        onClick={onNew}
        className="flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--panel)] px-2.5 text-[11.5px] text-[var(--text)] hover:bg-[var(--hover)]"
      >
        <Plus size={12} />
        {newLabel}
      </RippleButton>
    </div>
  );
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      <p className="m-0 text-[13px] font-medium text-[var(--text)]">{title}</p>
      <p className="m-0 max-w-[19rem] text-[11.5px] leading-relaxed text-[var(--muted)]">{hint}</p>
    </div>
  );
}

function hostStatusHint(locale: Locale, hostReady: boolean) {
  if (hostReady) return null;
  return (
    <p className="m-0 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-2 text-[11.5px] text-[var(--warn)]">
      {automationText(locale).offline}
    </p>
  );
}

export function CronListPage({
  locale,
  crons,
  hostReady,
  onToggle,
}: {
  locale: Locale;
  crons: AutomationCronJob[];
  hostReady: boolean;
  onToggle: (id: string, enabled: boolean) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const text = automationText(locale);
  return (
    <OverlayScrollArea scrollerRef={scrollRef} wrapperClassName="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-[38rem] flex-col gap-2.5 px-3.5 py-4">
        <ListToolbar
          title={text.cronsTitle}
          count={crons.length}
          newLabel={text.newTask}
          onNew={() => openAutomationDetail("cron", undefined, "new")}
        />
        {hostStatusHint(locale, hostReady)}
        {!hostReady && crons.length === 0 ? null : crons.length === 0 ? (
          <EmptyState title={text.emptyCrons} hint={text.emptyCronsHint} />
        ) : (
          crons.map((job) => {
            const status = job.lastRunStatus;
            const running = status === "running" || job.runs?.some((run) => run.running);
            const Icon = job.scheduleKind === "once" ? CalendarClock : Repeat;
            return (
              <div
                key={job.id}
                role="button"
                tabIndex={0}
                onClick={() => openAutomationDetail("cron", job.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    openAutomationDetail("cron", job.id);
                  }
                }}
                className="flex cursor-pointer flex-col gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3.5 py-3 text-left transition-colors hover:bg-[var(--hover)] focus:outline-none focus-visible:border-[var(--brass)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Icon size={15} className="shrink-0 text-[var(--brass)]" />
                    <span className="min-w-0 truncate text-[12.5px] font-medium text-[var(--text)]">{job.name}</span>
                  </div>
                  <ToggleSwitch
                    enabled={job.enabled}
                    label={job.enabled ? text.enabled : text.disabled}
                    onChange={(next) => onToggle(job.id, next)}
                  />
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--muted)]">
                  {job.scheduleKind === "once" ? (
                    <span className="inline-flex items-center gap-1">
                      <Clock size={11} />
                      {formatAutomationTime(job.runAt, locale)}
                    </span>
                  ) : (
                    <span className="min-w-0 truncate">{describeCron(job.cron, locale)}</span>
                  )}
                  {job.enabled ? (
                    <span>
                      {text.nextRun}: {formatAutomationTime(job.nextRunAt, locale)}
                    </span>
                  ) : (
                    <span>{text.disabled}</span>
                  )}
                  {running ? (
                    <span className="text-[var(--warn)]">{text.statusRunning}</span>
                  ) : status === "ok" ? (
                    <span className="text-[var(--brass)]">{text.runSuccess}</span>
                  ) : status === "failed" ? (
                    <span className="text-[var(--bad)]">{text.runFailed}</span>
                  ) : null}
                </div>
                {job.lastError ? (
                  <p className="m-0 truncate text-[11px] text-[var(--bad)]" title={job.lastError}>
                    {job.lastError}
                  </p>
                ) : (
                  <p className="m-0 line-clamp-2 text-[11.5px] leading-snug text-[var(--muted)]">{job.prompt}</p>
                )}
              </div>
            );
          })
        )}
      </div>
    </OverlayScrollArea>
  );
}

export function QuickListPage({
  locale,
  quicks,
  hostReady,
  onToggle,
}: {
  locale: Locale;
  quicks: AutomationQuickCommand[];
  hostReady: boolean;
  onToggle: (id: string, enabled: boolean) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const text = automationText(locale);
  return (
    <OverlayScrollArea scrollerRef={scrollRef} wrapperClassName="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-[38rem] flex-col gap-2.5 px-3.5 py-4">
        <ListToolbar
          title={text.quicksTitle}
          count={quicks.length}
          newLabel={text.newTask}
          onNew={() => openAutomationDetail("quick", undefined, "new")}
        />
        {hostStatusHint(locale, hostReady)}
        {!hostReady && quicks.length === 0 ? null : quicks.length === 0 ? (
          <EmptyState title={text.emptyQuicks} hint={text.emptyQuicksHint} />
        ) : (
          quicks.map((item) => (
            <div
              key={item.id}
              role="button"
              tabIndex={0}
              onClick={() => openAutomationDetail("quick", item.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  openAutomationDetail("quick", item.id);
                }
              }}
              className="flex cursor-pointer flex-col gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3.5 py-3 text-left transition-colors hover:bg-[var(--hover)] focus:outline-none focus-visible:border-[var(--brass)]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Zap size={14} className="shrink-0 text-[var(--brass)]" />
                  <span className="min-w-0 truncate text-[12.5px] font-medium text-[var(--text)]">#{item.name}</span>
                </div>
                <ToggleSwitch
                  enabled={item.enabled}
                  label={item.enabled ? text.enabled : text.disabled}
                  onChange={(next) => onToggle(item.id, next)}
                />
              </div>
              <p className="m-0 line-clamp-2 text-[11.5px] leading-snug text-[var(--muted)]">{item.content}</p>
            </div>
          ))
        )}
      </div>
    </OverlayScrollArea>
  );
}
