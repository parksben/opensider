import type { AutomationCronJob, AutomationQuickCommand } from "@shared";
import { CalendarClock, Clock, History, LoaderCircle, Pencil, Play, Plus, Repeat, Search, Trash2, Zap } from "lucide-react";
import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { automationText, describeCron, formatAutomationTime, isOnceExpired, localizeAutomationError } from "../automation-copy";
import type { Locale } from "../i18n";
import type { AutomationRequester } from "./AutomationModal";
import { AutomationSwitch } from "./AutomationSwitch";
import { ConfirmPopover } from "./ConfirmPopover";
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
          className="h-9 w-full rounded-lg cs-edge  bg-[var(--panel-2)] pl-8 pr-2.5 text-[12px] text-[var(--text)] outline-none transition-colors placeholder:text-[var(--muted)] focus:[--cs-edge-color:var(--brass)]"
        />
      </div>
      <RippleButton
        hoverBg={false}
        onClick={onNew}
        className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg cs-edge bg-[var(--panel)] px-3 text-[12px] text-[var(--text)] transition-colors hover:bg-[var(--hover)] active:bg-[var(--hover-strong)]"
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
    <p className="m-0 rounded-lg cs-edge  bg-[var(--panel)] px-3 py-2 text-[11.5px] text-[var(--warn)]">
      {automationText(locale).offline}
    </p>
  );
}

const cardClass =
  "group/card flex cursor-default flex-col gap-1.5 rounded-xl cs-edge bg-[var(--panel)] px-3.5 py-3 text-left transition-colors hover:bg-[var(--hover)] active:bg-[var(--hover-strong)] focus:outline-none focus-visible:[--cs-edge-color:var(--brass)]";

const iconActionClass =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-50";
const iconActionNeutralClass = "text-[var(--muted)] hover:text-[var(--text)]";
const iconActionDangerClass = "text-[var(--bad)] hover:opacity-75";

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
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  busy?: boolean;
  danger?: boolean;
}) {
  return (
    <IconButton
      label={label}
      ripple
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick(event);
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
  selectedId,
  onNew,
  onEdit,
  onOpen,
}: {
  locale: Locale;
  crons: AutomationCronJob[];
  hostReady: boolean;
  request: AutomationRequester;
  selectedId?: string;
  onNew: () => void;
  onEdit: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const text = automationText(locale);
  const { pending, errors, run } = useCardActions(request, locale);
  const [deleteTarget, setDeleteTarget] = useState<AutomationCronJob>();
  const [runTarget, setRunTarget] = useState<AutomationCronJob>();
  const actionAnchorRef = useRef<HTMLElement | null>(null);
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const visibleCrons = [...crons]
    .filter((job) => !needle || job.name.toLowerCase().includes(needle))
    .sort((a, b) => lastRunTime(b) - lastRunTime(a) || (b.createdAt ?? 0) - (a.createdAt ?? 0));

  return (
    <>
      <div className="shrink-0 px-3.5 pb-2.5 pt-4">
        <div className="mx-auto w-full max-w-[38rem]">
          <ListToolbar
            filter={filter}
            filterLabel={text.filterByName}
            onFilter={setFilter}
            newLabel={text.newTask}
            onNew={onNew}
          />
        </div>
      </div>
      <OverlayScrollArea scrollerRef={scrollRef} wrapperClassName="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-[38rem] flex-col gap-2.5 px-3.5 pb-4">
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
              const onceFuture = job.scheduleKind === "once" && (job.runAt ?? 0) > Date.now();
              const Icon = job.scheduleKind === "once" ? CalendarClock : Repeat;
              const action = pending[job.id];
              const actionError = errors[job.id];
              const lastRunAt = lastRunTime(job);
              const runResult = running
                ? text.runRunning
                : status === "ok"
                  ? text.runSuccess
                  : status === "failed"
                    ? text.runFailed
                    : "";
              const runResultClass = running
                ? "text-[var(--warn)]"
                : status === "ok"
                  ? "text-[var(--brass)]"
                  : status === "failed"
                    ? "text-[var(--bad)]"
                    : "";
              return (
                <div
                  key={job.id}
                  data-cron-card={job.id}
                  data-active={job.id === selectedId ? "true" : undefined}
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
                  className={`${cardClass} ${
                    job.id === selectedId ? "bg-[var(--hover-strong)]" : ""
                  } ${job.enabled ? "" : "opacity-75"}`}
                >
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <Icon size={15} className="shrink-0 text-[var(--brass)]" />
                      <span className="min-w-0 truncate text-[12.5px] font-medium text-[var(--text)]">{job.name}</span>
                    </div>
                    <div
                      className="flex shrink-0 items-center"
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      {job.scheduleKind === "once" && !onceFuture ? (
                        expired ? (
                          <span className="px-0.5 text-[10.5px] text-[var(--muted)]">{text.expired}</span>
                        ) : null
                      ) : (
                        <div className={!hostReady || action ? "pointer-events-none opacity-60" : ""}>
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
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-[11px] text-[var(--muted)]">
                      {lastRunAt ? (
                        <>
                          {text.lastRun}: {formatAutomationTime(lastRunAt, locale)}
                          {runResult ? (
                            <>
                              {" · "}
                              <span className={runResultClass}>{runResult}</span>
                            </>
                          ) : null}
                        </>
                      ) : null}
                    </span>
                    <div
                      data-card-actions
                      className="invisible flex shrink-0 items-center gap-0 opacity-0 transition-opacity group-focus-within/card:visible group-focus-within/card:opacity-100 group-hover/card:visible group-hover/card:opacity-100"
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
                        onClick={(event) => {
                          actionAnchorRef.current = event.currentTarget;
                          setRunTarget(job);
                        }}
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
                        onClick={(event) => {
                          actionAnchorRef.current = event.currentTarget;
                          setDeleteTarget(job);
                        }}
                      />
                    </div>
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
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </OverlayScrollArea>
      <ConfirmPopover
        open={Boolean(runTarget)}
        title={text.runNowConfirmTitle}
        description={runTarget ? text.runNowConfirmDetail.replace("{name}", runTarget.name) : undefined}
        confirmLabel={text.runNow}
        cancelLabel={text.cancel}
        ignoreRef={actionAnchorRef}
        getAnchorRect={() => actionAnchorRef.current?.getBoundingClientRect()}
        onCancel={() => setRunTarget(undefined)}
        onConfirm={() => {
          const target = runTarget;
          setRunTarget(undefined);
          if (target) void run(target.id, "run", { type: "automation.cron.run", id: target.id });
        }}
      />
      <ConfirmPopover
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `${text.delete} · ${deleteTarget.name}` : text.delete}
        description={deleteTarget ? text.deleteCronMessage : undefined}
        confirmLabel={text.confirmDelete}
        cancelLabel={text.cancel}
        ignoreRef={actionAnchorRef}
        getAnchorRect={() => actionAnchorRef.current?.getBoundingClientRect()}
        onCancel={() => setDeleteTarget(undefined)}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(undefined);
          if (target) void run(target.id, "delete", { type: "automation.cron.delete", id: target.id });
        }}
      />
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
  const actionAnchorRef = useRef<HTMLElement | null>(null);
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
      <div className="shrink-0 px-3.5 pb-2.5 pt-4">
        <div className="mx-auto w-full max-w-[38rem]">
          <ListToolbar
            filter={filter}
            filterLabel={text.filterByName}
            onFilter={setFilter}
            newLabel={text.newTask}
            onNew={onNew}
          />
        </div>
      </div>
      <OverlayScrollArea scrollerRef={scrollRef} wrapperClassName="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-[38rem] flex-col gap-2.5 px-3.5 pb-4">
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
                  data-quick-card={item.id}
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
                  className={`${cardClass} ${item.enabled ? "" : "opacity-75"}`}
                >
                  <div data-quick-row className="flex min-w-0 items-center">
                    <div data-card-content className="flex min-w-0 flex-1 items-center gap-2">
                      <Zap size={14} className="shrink-0 text-[var(--brass)]" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="min-w-0 truncate text-[12.5px] font-medium text-[var(--text)]">
                          #{item.name}
                        </span>
                        {item.lastUsedAt ? (
                          <span className="min-w-0 truncate text-[11px] text-[var(--muted)]">
                            {text.lastUsed}: {formatAutomationTime(item.lastUsedAt, locale)}
                          </span>
                        ) : null}
                      </span>
                    </div>
                    <div
                      data-card-actions
                      className="mx-6 hidden shrink-0 items-center group-hover/card:flex"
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
                        onClick={(event) => {
                          actionAnchorRef.current = event.currentTarget;
                          setDeleteTarget(item);
                        }}
                      />
                    </div>
                    <div
                      data-card-control
                      className={`ml-6 shrink-0 group-hover/card:ml-0 ${!hostReady || action ? "pointer-events-none opacity-60" : ""}`}
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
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
                  {actionError ? (
                    <p className="m-0 truncate text-[11px] text-[var(--bad)]" title={actionError}>
                      {actionError}
                    </p>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </OverlayScrollArea>
      <ConfirmPopover
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `${text.delete} · #${deleteTarget.name}` : text.delete}
        description={deleteTarget ? text.deleteQuickMessage : undefined}
        confirmLabel={text.confirmDelete}
        cancelLabel={text.cancel}
        ignoreRef={actionAnchorRef}
        getAnchorRect={() => actionAnchorRef.current?.getBoundingClientRect()}
        onCancel={() => setDeleteTarget(undefined)}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(undefined);
          if (target) void run(target.id, "delete", { type: "automation.quick.delete", id: target.id });
        }}
      />
    </>
  );
}
