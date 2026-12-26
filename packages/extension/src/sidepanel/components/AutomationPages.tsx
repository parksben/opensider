import type { AutomationCronJob, AutomationQuickCommand } from "@shared";
import { CalendarClock, Clock, History, LoaderCircle, Pencil, Play, Plus, Repeat, Search, Trash2, Zap } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { automationText, describeCron, formatAutomationTime, isOnceExpired, localizeAutomationError } from "../automation-copy";
import type { Locale } from "../i18n";
import type { AutomationRequester } from "./AutomationModal";
import { AutomationSwitch } from "./AutomationSwitch";
import { ConfirmDialog } from "./ConfirmDialog";
import { IconButton } from "./IconButton";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

function ListToolbar({
  filter,
  filterLabel,
  onFilter,
  newLabel,
  onNew,
}: {
  filter: string;
  filterLabel: string;
  onFilter: (value: string) => void;
  newLabel: string;
  onNew: () => void;
}) {
  return (
    <div className="flex items-center gap-2 px-0.5">
      <div className="relative min-w-0 flex-1">
        <Search
          size={13}
          aria-hidden
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
        />
        <input
          value={filter}
          onChange={(event) => onFilter(event.target.value)}
          placeholder={filterLabel}
          aria-label={filterLabel}
          className="h-9 w-full rounded-lg border border-[var(--line)] bg-[var(--panel-2)] pl-8 pr-2.5 text-[12px] text-[var(--text)] outline-none transition-colors placeholder:text-[var(--muted)] focus:border-[var(--brass)]"
        />
      </div>
      <RippleButton
        hoverBg={false}
        onClick={onNew}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 text-[12px] text-[var(--text)] transition-colors hover:border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))]"
      >
        <Plus size={13} />
        {newLabel}
      </RippleButton>
    </div>
  );
}

function lastRunTime(job: AutomationCronJob): number {
  const latest = job.runs?.[0];
  return latest?.finishedAt || latest?.startedAt || latest?.at || job.lastRunAt || 0;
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

const cardClass =
  "flex cursor-pointer flex-col gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3.5 py-3 text-left transition-colors hover:border-[color-mix(in_oklab,var(--brass)_35%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_5%,var(--panel))] focus:outline-none focus-visible:border-[var(--brass)]";

const iconActionClass =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors disabled:opacity-50";
const iconActionNeutralClass =
  "border-[var(--line)] bg-[var(--panel-2)] text-[var(--muted)] hover:border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))] hover:text-[var(--text)]";
const iconActionDangerClass =
  "border-[var(--line)] bg-[var(--panel-2)] text-[var(--muted)] hover:border-[color-mix(in_oklab,var(--bad)_55%,var(--line))] hover:bg-[color-mix(in_oklab,var(--bad)_12%,var(--panel))] hover:text-[var(--bad)]";

type CardAction = "toggle" | "run" | "delete";

function useCardActions(request: AutomationRequester, locale: Locale) {
  const [pending, setPending] = useState<Record<string, CardAction>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const run = async (
    id: string,
    action: CardAction,
    msg: { type: string; [key: string]: unknown },
  ) => {
    setPending((prev) => ({ ...prev, [id]: action }));
    setErrors((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const reply = await request(msg);
      if (reply.type === "automation.state" && reply.error) {
        setErrors((prev) => ({
          ...prev,
          [id]: localizeAutomationError(reply.error, locale) ?? reply.error ?? "",
        }));
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      setErrors((prev) => ({ ...prev, [id]: localizeAutomationError(raw, locale) ?? raw }));
    } finally {
      setPending((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };
  return { pending, errors, run };
}

function CardActionIconButton({
  label,
  icon,
  onClick,
  disabled,
  busy,
  danger,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  danger?: boolean;
}) {
  return (
    <IconButton
      label={label}
      ripple={false}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={`${iconActionClass} ${danger ? iconActionDangerClass : iconActionNeutralClass}`}
    >
      {busy ? <LoaderCircle size={13} className="animate-spin" /> : icon}
    </IconButton>
  );
}

export function CronListPage({
  locale,
  crons,
  hostReady,
  request,
  onNew,
  onEdit,
  onOpen,
}: {
  locale: Locale;
  crons: AutomationCronJob[];
  hostReady: boolean;
  request: AutomationRequester;
  onNew: () => void;
  onEdit: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const text = automationText(locale);
  const { pending, errors, run } = useCardActions(request, locale);
  const [deleteTarget, setDeleteTarget] = useState<AutomationCronJob>();
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const visibleCrons = [...crons]
    .filter((job) => !needle || job.name.toLowerCase().includes(needle))
    .sort((a, b) => lastRunTime(b) - lastRunTime(a) || (b.createdAt ?? 0) - (a.createdAt ?? 0));

  return (
    <>
      <OverlayScrollArea scrollerRef={scrollRef} wrapperClassName="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-[38rem] flex-col gap-2.5 px-3.5 py-4">
          <ListToolbar
            filter={filter}
            filterLabel={text.filterByName}
            onFilter={setFilter}
            newLabel={text.newTask}
            onNew={onNew}
          />
          {hostStatusHint(locale, hostReady)}
          {!hostReady && crons.length === 0 ? null : crons.length === 0 ? (
            <EmptyState title={text.emptyCrons} hint={text.emptyCronsHint} />
          ) : visibleCrons.length === 0 ? (
            <p className="m-0 px-4 py-8 text-center text-[11.5px] text-[var(--muted)]">{text.notFound}</p>
          ) : (
            visibleCrons.map((job) => {
              const status = job.lastRunStatus;
              const running = status === "running" || job.runs?.some((item) => item.running);
              const expired = isOnceExpired(job);
              const Icon = job.scheduleKind === "once" ? CalendarClock : Repeat;
              const action = pending[job.id];
              const actionError = errors[job.id];
              const statusTag = running
                ? {
                    label: text.runRunning,
                    cls: "border-[color-mix(in_oklab,var(--warn)_40%,var(--line))] bg-[color-mix(in_oklab,var(--warn)_12%,var(--panel))] text-[var(--warn)]",
                  }
                : status === "ok"
                  ? {
                      label: text.runSuccess,
                      cls: "border-[color-mix(in_oklab,var(--brass)_40%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_12%,var(--panel))] text-[var(--brass)]",
                    }
                  : status === "failed"
                    ? {
                        label: text.runFailed,
                        cls: "border-[color-mix(in_oklab,var(--bad)_40%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_12%,var(--panel))] text-[var(--bad)]",
                      }
                    : null;
              return (
                <div
                  key={job.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpen(job.id)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpen(job.id);
                    }
                  }}
                  className={cardClass}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <Icon size={15} className="shrink-0 text-[var(--brass)]" />
                      <span className="min-w-0 truncate text-[12.5px] font-medium text-[var(--text)]">{job.name}</span>
                      {statusTag ? (
                        <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${statusTag.cls}`}>
                          {statusTag.label}
                        </span>
                      ) : null}
                    </div>
                    <div
                      className="flex shrink-0 items-center gap-1"
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      <CardActionIconButton
                        label={text.runHistory}
                        icon={<History size={13} />}
                        onClick={() => onOpen(job.id)}
                      />
                      <CardActionIconButton
                        label={text.runNow}
                        icon={<Play size={13} />}
                        busy={action === "run" || running}
                        disabled={!hostReady || Boolean(action) || running}
                        onClick={() => void run(job.id, "run", { type: "automation.cron.run", id: job.id })}
                      />
                      <CardActionIconButton
                        label={text.edit}
                        icon={<Pencil size={13} />}
                        disabled={!hostReady || Boolean(action)}
                        onClick={() => onEdit(job.id)}
                      />
                      <CardActionIconButton
                        label={text.delete}
                        danger
                        icon={<Trash2 size={13} />}
                        disabled={!hostReady || Boolean(action)}
                        onClick={() => setDeleteTarget(job)}
                      />
                      {job.scheduleKind === "once" ? (
                        expired ? (
                          <span className="ml-1 px-0.5 text-[10.5px] text-[var(--muted)]">{text.expired}</span>
                        ) : null
                      ) : (
                        <div className={`ml-1 ${!hostReady || action ? "pointer-events-none opacity-60" : ""}`}>
                          <AutomationSwitch
                            enabled={job.enabled}
                            label={job.enabled ? text.enabled : text.disabled}
                            onChange={(next) =>
                              void run(job.id, "toggle", {
                                type: "automation.cron.setEnabled",
                                id: job.id,
                                enabled: next,
                              })
                            }
                          />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--muted)]">
                    {job.scheduleKind === "once" ? (
                      <span className="inline-flex items-center gap-1">
                        <Clock size={11} />
                        {formatAutomationTime(job.runAt, locale)}
                      </span>
                    ) : (
                      <>
                        <span className="min-w-0 truncate">{describeCron(job.cron, locale)}</span>
                        {job.enabled && job.nextRunAt ? (
                          <span>
                            {text.nextRun}: {formatAutomationTime(job.nextRunAt, locale)}
                          </span>
                        ) : null}
                      </>
                    )}
                  </div>
                  {actionError ? (
                    <p className="m-0 truncate text-[11px] text-[var(--bad)]" title={actionError}>
                      {actionError}
                    </p>
                  ) : job.lastError ? (
                    <p
                      className="m-0 truncate text-[11px] text-[var(--bad)]"
                      title={localizeAutomationError(job.lastError, locale)}
                    >
                      {localizeAutomationError(job.lastError, locale)}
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
      {deleteTarget ? (
        <ConfirmDialog
          locale={locale}
          title={`${text.delete} · ${deleteTarget.name}`}
          message={text.deleteCronMessage}
          cancelLabel={text.cancel}
          confirmLabel={text.confirmDelete}
          onCancel={() => setDeleteTarget(undefined)}
          onConfirm={() => {
            const target = deleteTarget;
            setDeleteTarget(undefined);
            void run(target.id, "delete", { type: "automation.cron.delete", id: target.id });
          }}
        />
      ) : null}
    </>
  );
}

export function QuickListPage({
  locale,
  quicks,
  hostReady,
  request,
  onNew,
  onOpen,
}: {
  locale: Locale;
  quicks: AutomationQuickCommand[];
  hostReady: boolean;
  request: AutomationRequester;
  onNew: () => void;
  onOpen: (id: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const text = automationText(locale);
  const { pending, errors, run } = useCardActions(request, locale);
  const [deleteTarget, setDeleteTarget] = useState<AutomationQuickCommand>();
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase().replace(/^#/, "");
  const visibleQuicks = [...quicks]
    .filter((item) => !needle || item.name.toLowerCase().includes(needle))
    .sort(
      (a, b) =>
        (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) ||
        (b.updatedAt ?? 0) - (a.updatedAt ?? 0) ||
        (b.createdAt ?? 0) - (a.createdAt ?? 0),
    );

  return (
    <>
      <OverlayScrollArea scrollerRef={scrollRef} wrapperClassName="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-[38rem] flex-col gap-2.5 px-3.5 py-4">
          <ListToolbar
            filter={filter}
            filterLabel={text.filterByName}
            onFilter={setFilter}
            newLabel={text.newTask}
            onNew={onNew}
          />
          {hostStatusHint(locale, hostReady)}
          {!hostReady && quicks.length === 0 ? null : quicks.length === 0 ? (
            <EmptyState title={text.emptyQuicks} hint={text.emptyQuicksHint} />
          ) : visibleQuicks.length === 0 ? (
            <p className="m-0 px-4 py-8 text-center text-[11.5px] text-[var(--muted)]">{text.notFound}</p>
          ) : (
            visibleQuicks.map((item) => {
              const action = pending[item.id];
              const actionError = errors[item.id];
              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpen(item.id)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpen(item.id);
                    }
                  }}
                  className={cardClass}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Zap size={14} className="shrink-0 text-[var(--brass)]" />
                      <span className="min-w-0 truncate text-[12.5px] font-medium text-[var(--text)]">#{item.name}</span>
                    </div>
                    <div
                      className="flex shrink-0 items-center gap-1"
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      <CardActionIconButton
                        label={text.edit}
                        icon={<Pencil size={13} />}
                        disabled={!hostReady || Boolean(action)}
                        onClick={() => onOpen(item.id)}
                      />
                      <CardActionIconButton
                        label={text.delete}
                        danger
                        icon={<Trash2 size={13} />}
                        disabled={!hostReady || Boolean(action)}
                        onClick={() => setDeleteTarget(item)}
                      />
                      <div className={`ml-1 ${!hostReady || action ? "pointer-events-none opacity-60" : ""}`}>
                        <AutomationSwitch
                          enabled={item.enabled}
                          label={item.enabled ? text.enabled : text.disabled}
                          onChange={(next) =>
                            void run(item.id, "toggle", {
                              type: "automation.quick.setEnabled",
                              id: item.id,
                              enabled: next,
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>
                  {actionError ? (
                    <p className="m-0 truncate text-[11px] text-[var(--bad)]" title={actionError}>
                      {actionError}
                    </p>
                  ) : (
                    <p className="m-0 line-clamp-2 text-[11.5px] leading-snug text-[var(--muted)]">{item.content}</p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </OverlayScrollArea>
      {deleteTarget ? (
        <ConfirmDialog
          locale={locale}
          title={`${text.delete} · #${deleteTarget.name}`}
          message={text.deleteQuickMessage}
          cancelLabel={text.cancel}
          confirmLabel={text.confirmDelete}
          onCancel={() => setDeleteTarget(undefined)}
          onConfirm={() => {
            const target = deleteTarget;
            setDeleteTarget(undefined);
            void run(target.id, "delete", { type: "automation.quick.delete", id: target.id });
          }}
        />
      ) : null}
    </>
  );
}
