import type {
  AgentInfo,
  AgentModel,
  AutomationCronJob,
  AutomationCronJobInput,
  AutomationQuickCommand,
  AutomationQuickInput,
  AutomationRunRecord,
  AutomationState,
  ExtToHost,
  HostToExt,
} from "@shared";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Hash,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Save,
  Trash2,
  TriangleAlert,
  Wrench,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  automationText,
  buildPresetCron,
  describeCron,
  formatAutomationTime,
  fromLocalInputValue,
  parseCronPreset,
  toLocalInputValue,
  type RecurringPreset,
} from "../sidepanel/automation-copy";
import { connectSidebar } from "../sidepanel/bridge";
import { Markdown } from "../sidepanel/components/Markdown";
import { RippleButton } from "../sidepanel/components/RippleButton";
import { detectBrowserLocale, readCachedLocale, type Locale } from "../sidepanel/i18n";

type AutomationMeta = {
  agents?: AgentInfo[];
  models?: AgentModel[];
  currentProviderId?: string;
  defaults?: { providerId?: string; modelId?: string };
  workspace?: string;
};

type CronFormState = {
  name: string;
  prompt: string;
  enabled: boolean;
  scheduleKind: "cron" | "once";
  preset: RecurringPreset;
  interval: number;
  hour: number;
  minute: number;
  weekday: number;
  monthDay: number;
  customCron: string;
  runAt: string;
  providerId: string;
  modelId: string;
  workspace: string;
};

type QuickFormState = { name: string; content: string; enabled: boolean };

const inputCls =
  "h-9 w-full rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 text-[12.5px] text-[var(--text)] outline-none transition-colors focus:border-[var(--brass)] disabled:opacity-50";
const textareaCls =
  "min-h-[120px] w-full resize-y rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 py-2 text-[12.5px] leading-relaxed text-[var(--text)] outline-none transition-colors focus:border-[var(--brass)] disabled:opacity-50";
const cardCls = "flex flex-col gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-4 py-3.5";
const labelCls = "flex flex-col gap-1 text-[11.5px] text-[var(--muted)]";
const primaryBtn =
  "flex h-8 items-center justify-center gap-1.5 rounded-md bg-[var(--brass)] px-3 text-[12px] font-medium text-[var(--on-brass)] hover:brightness-110 disabled:opacity-50";
const secondaryBtn =
  "flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-3 text-[12px] text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-50";
const dangerBtn =
  "flex h-8 items-center justify-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--bad)_45%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_12%,var(--panel))] px-3 text-[12px] text-[var(--bad)] hover:bg-[color-mix(in_oklab,var(--bad)_20%,var(--panel))] disabled:opacity-50";
const chipCls = "rounded-full border border-[var(--line)] bg-[var(--panel-2)] px-2 py-0.5 text-[11px] text-[var(--muted)]";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function timeFromHourMinute(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

function hourMinuteFromTime(value: string): { hour: number; minute: number } {
  const [hh, mm] = value.split(":").map((part) => Number(part));
  return {
    hour: Number.isFinite(hh) ? Math.max(0, Math.min(23, hh)) : 0,
    minute: Number.isFinite(mm) ? Math.max(0, Math.min(59, mm)) : 0,
  };
}

function durationLabel(ms: number | undefined): string {
  if (!ms || ms < 0) return "";
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${Math.round(seconds % 60)}s`;
}

function runStatusMeta(run: { running?: boolean; ok?: boolean; skipped?: boolean; error?: string }, text: ReturnType<typeof automationText>) {
  if (run.running) return { label: text.runRunning, cls: "text-[var(--warn)]", icon: LoaderCircle };
  if (run.skipped) return { label: text.runSkipped, cls: "text-[var(--muted)]", icon: Clock };
  if (run.ok) return { label: text.runSuccess, cls: "text-[var(--brass)]", icon: Repeat };
  return { label: text.runFailed, cls: "text-[var(--bad)]", icon: TriangleAlert };
}

function triggerLabel(trigger: string | undefined, text: ReturnType<typeof automationText>): string {
  if (trigger === "manual") return text.runTriggerManual;
  if (trigger === "catchup") return text.runTriggerCatchup;
  return text.runTriggerSchedule;
}

function RunDetailView({
  locale,
  record,
  loading,
  error,
}: {
  locale: Locale;
  record?: AutomationRunRecord;
  loading?: boolean;
  error?: string;
}) {
  const text = automationText(locale);
  if (error) {
    return <p className="m-0 text-[12px] text-[var(--bad)]">{error}</p>;
  }
  if (!record) {
    return (
      <p className="m-0 flex items-center gap-1.5 text-[12px] text-[var(--muted)]">
        {loading ? <LoaderCircle size={13} className="animate-spin" /> : null}
        {text.loading}
      </p>
    );
  }
  const meta = runStatusMeta(record, text);
  const StatusIcon = meta.icon;
  const events = record.events ?? [];
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1 text-[12px] font-medium ${meta.cls}`}>
          <StatusIcon size={13} className={record.running ? "animate-spin" : ""} />
          {meta.label}
        </span>
        <span className={chipCls}>{triggerLabel(record.trigger, text)}</span>
        <span className="text-[11.5px] text-[var(--muted)]">{formatAutomationTime(record.startedAt || record.at, locale)}</span>
        {record.durationMs ? <span className="text-[11.5px] text-[var(--muted)]">{durationLabel(record.durationMs)}</span> : null}
      </div>
      {record.prompt ? (
        <details className="rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-3 py-2">
          <summary className="cursor-pointer text-[11.5px] text-[var(--muted)]">{text.prompt}</summary>
          <pre className="m-0 mt-2 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-[var(--text)]">{record.prompt}</pre>
        </details>
      ) : null}
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-[12px] font-medium text-[var(--text)]">{text.runProcess}</h3>
        {events.length === 0 ? (
          <p className="m-0 flex items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
            {record.running ? <LoaderCircle size={13} className="animate-spin" /> : null}
            {record.running ? text.runRunning : text.noRuns}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {events.map((event, index) => {
              if (event.kind === "text") {
                return (
                  <div
                    key={index}
                    className="whitespace-pre-wrap break-words rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-3 py-2 text-[12px] leading-relaxed text-[var(--text)]"
                  >
                    {event.text}
                  </div>
                );
              }
              if (event.kind === "tool") {
                return (
                  <div key={index} className="flex flex-col gap-1 rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-3 py-2">
                    <div className="flex items-center gap-1.5 text-[12px] text-[var(--text)]">
                      <Wrench size={12} className="shrink-0 text-[var(--brass)]" />
                      <span className="min-w-0 truncate font-medium">{event.title || event.toolName || text.toolCall}</span>
                      {event.status ? <span className="ml-auto shrink-0 text-[10.5px] text-[var(--muted)]">{event.status}</span> : null}
                    </div>
                    {event.detail ? (
                      <details className="text-[11px] text-[var(--muted)]">
                        <summary className="cursor-pointer">detail</summary>
                        <pre className="m-0 mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-all rounded bg-[var(--code)] p-2 font-mono text-[10.5px]">{event.detail}</pre>
                      </details>
                    ) : null}
                  </div>
                );
              }
              if (event.kind === "error") {
                return (
                  <p key={index} className="m-0 rounded-lg border border-[color-mix(in_oklab,var(--bad)_35%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-3 py-2 text-[12px] text-[var(--bad)]">
                    {event.text}
                  </p>
                );
              }
              return (
                <p key={index} className="m-0 px-1 text-[11px] text-[var(--muted)]">
                  {event.text}
                </p>
              );
            })}
          </div>
        )}
      </section>
      {record.error ? (
        <section className="flex flex-col gap-1.5">
          <h3 className="m-0 text-[12px] font-medium text-[var(--bad)]">{text.runError}</h3>
          <p className="m-0 whitespace-pre-wrap break-words rounded-lg border border-[color-mix(in_oklab,var(--bad)_35%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-3 py-2 text-[12px] text-[var(--bad)]">
            {record.error}
          </p>
        </section>
      ) : null}
      {record.finalText ? (
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-[12px] font-medium text-[var(--text)]">{text.runResult}</h3>
          <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-4 py-3">
            <Markdown variant="doc" text={record.finalText} />
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function AutomationDetail() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const kind: "cron" | "quick" = params.get("kind") === "quick" ? "quick" : "cron";
  const initialId = params.get("id") ?? "";
  const initialNew = params.get("mode") === "new" || !initialId;
  const locale: Locale = readCachedLocale() ?? detectBrowserLocale();
  const text = automationText(locale);

  const [jobId, setJobId] = useState(initialId);
  const [isNew, setIsNew] = useState(initialNew);
  const [state, setState] = useState<AutomationState>();
  const [meta, setMeta] = useState<AutomationMeta>({});
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [cronForm, setCronForm] = useState<CronFormState>();
  const [quickForm, setQuickForm] = useState<QuickFormState>();
  const [selectedRunId, setSelectedRunId] = useState<string>();
  const [runRecord, setRunRecord] = useState<AutomationRunRecord>();
  const [runLoading, setRunLoading] = useState(false);
  const [runError, setRunError] = useState<string>();

  const bridgeRef = useRef<ReturnType<typeof connectSidebar> | undefined>(undefined);
  const pendingRef = useRef(new Map<string, (msg: HostToExt) => void>());
  const initializedRef = useRef(false);
  const followLatestRef = useRef(false);

  const send = useCallback((msg: ExtToHost) => {
    bridgeRef.current?.send(msg);
  }, []);

  const request = useCallback((msg: { type: string; [key: string]: unknown }): Promise<HostToExt> => {
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timer = window.setTimeout(() => {
        pendingRef.current.delete(requestId);
        reject(new Error("timed out"));
      }, 15_000);
      pendingRef.current.set(requestId, (reply) => {
        window.clearTimeout(timer);
        resolve(reply);
      });
      bridgeRef.current?.send({ ...msg, requestId } as ExtToHost);
    });
  }, []);

  useEffect(() => {
    const onMessage = (msg: HostToExt) => {
      if (msg.type === "automation.state") {
        setState({ crons: msg.crons ?? [], quicks: msg.quicks ?? [] });
        setMeta({
          agents: msg.agents,
          models: msg.models,
          currentProviderId: msg.currentProviderId,
          defaults: msg.defaults,
          workspace: msg.workspace,
        });
        if (msg.requestId) {
          const settle = pendingRef.current.get(msg.requestId);
          if (settle) {
            pendingRef.current.delete(msg.requestId);
            settle(msg);
          }
        }
        return;
      }
      if (msg.type === "automation.run") {
        const settle = pendingRef.current.get(msg.requestId);
        if (settle) {
          pendingRef.current.delete(msg.requestId);
          settle(msg);
        }
        return;
      }
      if (msg.type === "status" && (msg.state === "ready" || msg.state === "idle")) {
        send({ type: "automation.list" });
      }
    };
    const bridge = connectSidebar(onMessage, "detail");
    bridgeRef.current = bridge;
    bridge.send({ type: "automation.list" });
    return () => {
      bridge.disconnect();
      pendingRef.current.clear();
      bridgeRef.current = undefined;
    };
  }, [send]);

  const job = state?.crons.find((item) => item.id === jobId);
  const quick = state?.quicks.find((item) => item.id === jobId);

  useEffect(() => {
    if (!state || initializedRef.current) return;
    if (kind === "cron") {
      if (isNew) {
        initializedRef.current = true;
        const providerId = meta.defaults?.providerId || meta.currentProviderId || meta.agents?.[0]?.id || "";
        setCronForm({
          name: "",
          prompt: "",
          enabled: true,
          scheduleKind: "cron",
          preset: "daily",
          interval: 15,
          hour: 9,
          minute: 0,
          weekday: 1,
          monthDay: 1,
          customCron: "0 9 * * *",
          runAt: "",
          providerId,
          modelId: meta.defaults?.modelId || "",
          workspace: job?.workspace || meta.workspace || "",
        });
      } else if (job) {
        initializedRef.current = true;
        const preset = parseCronPreset(job.cron);
        setCronForm({
          name: job.name,
          prompt: job.prompt,
          enabled: job.enabled,
          scheduleKind: job.scheduleKind,
          preset: preset.preset,
          interval: preset.interval,
          hour: preset.hour,
          minute: preset.minute,
          weekday: preset.weekday,
          monthDay: preset.monthDay,
          customCron: job.cron || preset.custom,
          runAt: toLocalInputValue(job.runAt),
          providerId: job.providerId,
          modelId: job.modelId || "",
          workspace: job.workspace || meta.workspace || "",
        });
      }
    } else if (isNew || quick) {
      initializedRef.current = true;
      setQuickForm(
        quick
          ? { name: quick.name, content: quick.content, enabled: quick.enabled }
          : { name: "", content: "", enabled: true },
      );
    }
  }, [isNew, job, kind, meta, quick, state]);

  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
    const title = kind === "cron" ? (job?.name || text.cronsTitle) : (quick?.name ? `#${quick.name}` : text.quicksTitle);
    document.title = `${title} · OpenSider`;
  }, [job?.name, kind, locale, quick?.name, text.cronsTitle, text.quicksTitle]);

  const selectedSummary = job?.runs?.find((run) => run.id === selectedRunId);
  const selectedRunning = Boolean(selectedSummary?.running);

  const loadRun = useCallback(
    async (runId: string) => {
      if (!jobId) return;
      setRunLoading(true);
      setRunError(undefined);
      try {
        const reply = await request({ type: "automation.run.get", jobId, runId });
        if (reply.type === "automation.run") {
          if (reply.error) setRunError(reply.error);
          else if (reply.run) setRunRecord(reply.run);
        }
      } catch (err) {
        setRunError(err instanceof Error ? err.message : String(err));
      } finally {
        setRunLoading(false);
      }
    },
    [jobId, request],
  );

  useEffect(() => {
    if (!selectedRunId) {
      setRunRecord(undefined);
      setRunError(undefined);
      return;
    }
    void loadRun(selectedRunId);
    if (!selectedRunning) return;
    const timer = window.setInterval(() => void loadRun(selectedRunId), 900);
    return () => window.clearInterval(timer);
  }, [loadRun, selectedRunId, selectedRunning]);

  useEffect(() => {
    if (!followLatestRef.current) return;
    const latest = job?.runs?.[0];
    if (!latest) return;
    if (latest.id !== selectedRunId) {
      setRunRecord(undefined);
      setSelectedRunId(latest.id);
    }
    if (!latest.running) followLatestRef.current = false;
  }, [job?.runs, selectedRunId]);

  const saveCron = async () => {
    if (!cronForm) return;
    const cronValue =
      cronForm.preset === "custom"
        ? cronForm.customCron.trim()
        : buildPresetCron(cronForm.preset, {
            interval: cronForm.interval,
            hour: cronForm.hour,
            minute: cronForm.minute,
            weekday: cronForm.weekday,
            monthDay: cronForm.monthDay,
            custom: cronForm.customCron,
          });
    if (!cronForm.name.trim()) {
      setError(text.nameRequired);
      return;
    }
    if (!cronForm.prompt.trim()) {
      setError(text.promptRequired);
      return;
    }
    if (!cronForm.providerId) {
      setError(text.providerRequired);
      return;
    }
    if (cronForm.scheduleKind === "cron" && cronValue.split(/\s+/).length !== 5) {
      setError(text.invalidCron);
      return;
    }
    if (cronForm.scheduleKind === "once") {
      const ms = fromLocalInputValue(cronForm.runAt);
      if (!ms || (cronForm.enabled && ms <= Date.now())) {
        setError(text.invalidTime);
        return;
      }
    }
    const payload: AutomationCronJobInput = {
      id: jobId || undefined,
      name: cronForm.name.trim(),
      prompt: cronForm.prompt.trim(),
      scheduleKind: cronForm.scheduleKind,
      cron: cronForm.scheduleKind === "cron" ? cronValue : undefined,
      runAt: cronForm.scheduleKind === "once" ? fromLocalInputValue(cronForm.runAt) : undefined,
      enabled: cronForm.enabled,
      providerId: cronForm.providerId,
      modelId: cronForm.modelId.trim(),
      workspace: cronForm.workspace.trim(),
    };
    setSaving(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const reply = await request({ type: "automation.cron.save", job: payload });
      if (reply.type === "automation.state") {
        if (reply.error) setError(reply.error);
        else {
          if (reply.savedId) {
            setJobId(reply.savedId);
            setIsNew(false);
          }
          setNotice(text.saved);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const deleteCron = async () => {
    if (!jobId) return;
    if (!window.confirm(text.deleteConfirm)) return;
    setSaving(true);
    setError(undefined);
    try {
      const reply = await request({ type: "automation.cron.delete", id: jobId });
      if (reply.type === "automation.state" && reply.error) setError(reply.error);
      else {
        setDeleted(true);
        setNotice(text.deleted);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const runCron = async () => {
    if (!jobId) return;
    setError(undefined);
    setNotice(undefined);
    try {
      const reply = await request({ type: "automation.cron.run", id: jobId });
      if (reply.type === "automation.state" && reply.error) setError(reply.error);
      else {
        followLatestRef.current = true;
        setNotice(text.runNowSent);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const saveQuick = async () => {
    if (!quickForm) return;
    if (!quickForm.name.trim()) {
      setError(text.nameRequired);
      return;
    }
    if (!quickForm.content.trim()) {
      setError(text.quickContentPlaceholder);
      return;
    }
    if (/[\s#]/.test(quickForm.name.trim())) {
      setError(text.quickInvalidName);
      return;
    }
    const payload: AutomationQuickInput = {
      id: jobId || undefined,
      name: quickForm.name.trim(),
      content: quickForm.content.trim(),
      enabled: quickForm.enabled,
    };
    setSaving(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const reply = await request({ type: "automation.quick.save", item: payload });
      if (reply.type === "automation.state") {
        if (reply.error) setError(reply.error);
        else {
          if (reply.savedId) {
            setJobId(reply.savedId);
            setIsNew(false);
          }
          setNotice(text.saved);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const deleteQuick = async () => {
    if (!jobId) return;
    if (!window.confirm(text.deleteConfirm)) return;
    setSaving(true);
    setError(undefined);
    try {
      const reply = await request({ type: "automation.quick.delete", id: jobId });
      if (reply.type === "automation.state" && reply.error) setError(reply.error);
      else {
        setDeleted(true);
        setNotice(text.deleted);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const headerTitle =
    kind === "cron"
      ? isNew
        ? `${text.cronsTitle} · ${text.newTask}`
        : cronForm?.name || job?.name || text.cronsTitle
      : isNew
        ? `${text.quicksTitle} · ${text.newTask}`
        : quickForm?.name
          ? `#${quickForm.name}`
          : text.quicksTitle;

  if (!state) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-[13px] text-[var(--muted)]">
        <LoaderCircle size={16} className="animate-spin" />
        {text.loading}
      </div>
    );
  }

  if (deleted) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="m-0 text-[14px] font-medium text-[var(--text)]">{text.deleted}</p>
        <p className="m-0 text-[12px] text-[var(--muted)]">{text.deleteConfirm}</p>
      </div>
    );
  }

  if (kind === "quick" && !quickForm && !isNew) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-[var(--muted)]">
        {text.notFound}
      </div>
    );
  }
  if (kind === "cron" && !cronForm && !isNew) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-[var(--muted)]">
        {text.notFound}
      </div>
    );
  }

  const runs = job?.runs ?? [];
  const modelOptions = meta.currentProviderId === cronForm?.providerId ? (meta.models ?? []) : [];
  const modelKnown = Boolean(cronForm && modelOptions.some((model) => model.id === cronForm.modelId));

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--ink)] text-[var(--text)]">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--panel)] px-5 py-3">
        <div className="flex min-w-0 items-center gap-2">
          {kind === "cron" ? (
            <Repeat size={16} className="shrink-0 text-[var(--brass)]" />
          ) : (
            <Hash size={16} className="shrink-0 text-[var(--brass)]" />
          )}
          <h1 className="m-0 min-w-0 truncate text-[14px] font-medium">{headerTitle}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {kind === "cron" && !isNew && !deleted ? (
            <RippleButton onClick={() => void runCron()} disabled={saving || Boolean(job?.runs?.some((run) => run.running))} className={secondaryBtn}>
              <Play size={13} />
              {job?.runs?.some((run) => run.running) ? text.running : text.runNow}
            </RippleButton>
          ) : null}
          {!isNew && jobId ? (
            <RippleButton
              onClick={() => void (kind === "cron" ? deleteCron() : deleteQuick())}
              disabled={saving}
              className={dangerBtn}
            >
              <Trash2 size={13} />
              {text.delete}
            </RippleButton>
          ) : null}
          <RippleButton
            onClick={() => void (kind === "cron" ? saveCron() : saveQuick())}
            disabled={saving}
            className={primaryBtn}
          >
            {saving ? <LoaderCircle size={13} className="animate-spin" /> : <Save size={13} />}
            {isNew ? text.create : saving ? text.saving : text.save}
          </RippleButton>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[880px] flex-col gap-3 px-5 py-5">
          {notice ? (
            <p className="m-0 rounded-lg border border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))] px-3 py-2 text-[12px] text-[var(--brass)]">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p className="m-0 rounded-lg border border-[color-mix(in_oklab,var(--bad)_45%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-3 py-2 text-[12px] text-[var(--bad)]">
              {error}
            </p>
          ) : null}

          {kind === "cron" && cronForm ? (
            <>
              <section className={cardCls}>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <label className={labelCls}>
                    {text.name}
                    <input
                      value={cronForm.name}
                      onChange={(event) => setCronForm({ ...cronForm, name: event.target.value })}
                      className={inputCls}
                    />
                  </label>
                  <label className="flex items-center gap-2 self-end pb-2 text-[12px] text-[var(--text)]">
                    <input
                      type="checkbox"
                      checked={cronForm.enabled}
                      onChange={(event) => setCronForm({ ...cronForm, enabled: event.target.checked })}
                      className="h-4 w-4 accent-[var(--brass)]"
                    />
                    {text.enabledField}
                  </label>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(["cron", "once"] as const).map((option) => (
                    <RippleButton
                      key={option}
                      onClick={() => setCronForm({ ...cronForm, scheduleKind: option })}
                      className={`h-8 rounded-md border px-3 text-[12px] ${
                        cronForm.scheduleKind === option
                          ? "border-[color-mix(in_oklab,var(--brass)_55%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_14%,var(--panel))] text-[var(--text)]"
                          : "border-[var(--line)] bg-[var(--panel-2)] text-[var(--muted)] hover:bg-[var(--hover)]"
                      }`}
                    >
                      {option === "cron" ? text.scheduleRecurring : text.scheduleOnce}
                    </RippleButton>
                  ))}
                </div>
                {cronForm.scheduleKind === "cron" ? (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <label className={labelCls}>
                      {text.schedule}
                      <select
                        value={cronForm.preset}
                        onChange={(event) => setCronForm({ ...cronForm, preset: event.target.value as RecurringPreset })}
                        className={inputCls}
                      >
                        <option value="minutes">{text.presetMinutes}</option>
                        <option value="hours">{text.presetHours}</option>
                        <option value="daily">{text.presetDaily}</option>
                        <option value="weekly">{text.presetWeekly}</option>
                        <option value="monthly">{text.presetMonthly}</option>
                        <option value="custom">{text.presetCustom}</option>
                      </select>
                    </label>
                    {cronForm.preset === "minutes" ? (
                      <label className={labelCls}>
                        {text.everyMinutesLabel}
                        <input
                          type="number"
                          min={1}
                          max={59}
                          value={cronForm.interval}
                          onChange={(event) => setCronForm({ ...cronForm, interval: Number(event.target.value) })}
                          className={inputCls}
                        />
                      </label>
                    ) : null}
                    {cronForm.preset === "hours" ? (
                      <label className={labelCls}>
                        {text.everyHoursLabel}
                        <input
                          type="number"
                          min={1}
                          max={23}
                          value={cronForm.interval}
                          onChange={(event) => setCronForm({ ...cronForm, interval: Number(event.target.value) })}
                          className={inputCls}
                        />
                      </label>
                    ) : null}
                    {cronForm.preset === "weekly" ? (
                      <label className={labelCls}>
                        {text.weekday}
                        <select
                          value={cronForm.weekday}
                          onChange={(event) => setCronForm({ ...cronForm, weekday: Number(event.target.value) })}
                          className={inputCls}
                        >
                          {text.weeks.map((name, index) => (
                            <option key={name} value={index}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    {cronForm.preset === "monthly" ? (
                      <label className={labelCls}>
                        {text.monthDay}
                        <input
                          type="number"
                          min={1}
                          max={31}
                          value={cronForm.monthDay}
                          onChange={(event) => setCronForm({ ...cronForm, monthDay: Number(event.target.value) })}
                          className={inputCls}
                        />
                      </label>
                    ) : null}
                    {cronForm.preset === "daily" || cronForm.preset === "weekly" || cronForm.preset === "monthly" ? (
                      <label className={labelCls}>
                        {text.time}
                        <input
                          type="time"
                          value={timeFromHourMinute(cronForm.hour, cronForm.minute)}
                          onChange={(event) => {
                            const { hour, minute } = hourMinuteFromTime(event.target.value);
                            setCronForm({ ...cronForm, hour, minute });
                          }}
                          className={inputCls}
                        />
                      </label>
                    ) : null}
                    {cronForm.preset === "custom" ? (
                      <label className={`${labelCls} md:col-span-3`}>
                        {text.cronExpression}
                        <input
                          value={cronForm.customCron}
                          onChange={(event) => setCronForm({ ...cronForm, customCron: event.target.value })}
                          placeholder="0 9 * * *"
                          className={`${inputCls} font-mono`}
                        />
                      </label>
                    ) : null}
                    <p className="m-0 text-[11.5px] text-[var(--muted)] md:col-span-3">
                      {describeCron(
                        cronForm.preset === "custom"
                          ? cronForm.customCron
                          : buildPresetCron(cronForm.preset, {
                              interval: cronForm.interval,
                              hour: cronForm.hour,
                              minute: cronForm.minute,
                              weekday: cronForm.weekday,
                              monthDay: cronForm.monthDay,
                              custom: cronForm.customCron,
                            }),
                        locale,
                      )}
                      {job?.nextRunAt ? ` · ${text.nextRun}: ${formatAutomationTime(job.nextRunAt, locale)}` : ""}
                    </p>
                  </div>
                ) : (
                  <label className={`${labelCls} max-w-[280px]`}>
                    {text.onceAt}
                    <input
                      type="datetime-local"
                      value={cronForm.runAt}
                      onChange={(event) => setCronForm({ ...cronForm, runAt: event.target.value })}
                      className={inputCls}
                    />
                  </label>
                )}
                <p className="m-0 flex items-center gap-1.5 text-[11.5px] text-[var(--warn)]">
                  <TriangleAlert size={12} />
                  {text.confirmUnsafe}
                </p>
              </section>

              <section className={cardCls}>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <label className={labelCls}>
                    {text.agent}
                    <select
                      value={cronForm.providerId}
                      onChange={(event) => setCronForm({ ...cronForm, providerId: event.target.value, modelId: "" })}
                      className={inputCls}
                    >
                      <option value="">—</option>
                      {(meta.agents ?? []).map((agent) => (
                        <option key={agent.id} value={agent.id}>
                          {agent.name}
                        </option>
                      ))}
                      {cronForm.providerId && !(meta.agents ?? []).some((agent) => agent.id === cronForm.providerId) ? (
                        <option value={cronForm.providerId}>{cronForm.providerId}</option>
                      ) : null}
                    </select>
                  </label>
                  <label className={labelCls}>
                    {text.model}
                    {modelOptions.length > 0 ? (
                      <select
                        value={modelOptions.some((model) => model.id === cronForm.modelId) || !cronForm.modelId ? cronForm.modelId : "__stored__"}
                        onChange={(event) =>
                          setCronForm({ ...cronForm, modelId: event.target.value === "__stored__" ? cronForm.modelId : event.target.value })
                        }
                        className={inputCls}
                      >
                        <option value="">{text.modelDefault}</option>
                        {modelOptions.map((model) => (
                          <option key={model.id} value={model.id}>
                            {model.name || model.id}
                          </option>
                        ))}
                        {cronForm.modelId && !modelKnown ? <option value="__stored__">{cronForm.modelId}</option> : null}
                      </select>
                    ) : (
                      <input
                        value={cronForm.modelId}
                        onChange={(event) => setCronForm({ ...cronForm, modelId: event.target.value })}
                        placeholder={text.modelDefault}
                        className={inputCls}
                      />
                    )}
                  </label>
                  <label className={labelCls}>
                    {text.workspace}
                    <input value={cronForm.workspace} readOnly className={`${inputCls} opacity-70`} />
                  </label>
                </div>
                <label className={labelCls}>
                  {text.prompt}
                  <textarea
                    value={cronForm.prompt}
                    onChange={(event) => setCronForm({ ...cronForm, prompt: event.target.value })}
                    placeholder={text.promptPlaceholder}
                    className={textareaCls}
                  />
                </label>
              </section>

              {!isNew && jobId ? (
                <section className={cardCls}>
                  <div className="flex items-center gap-2">
                    <h2 className="m-0 text-[12.5px] font-medium">{text.runHistory}</h2>
                    <span className={chipCls}>{runs.length}</span>
                    {job?.lastError ? <span className="ml-auto truncate text-[11px] text-[var(--bad)]">{job.lastError}</span> : null}
                  </div>
                  {runs.length === 0 ? (
                    <p className="m-0 text-[11.5px] text-[var(--muted)]">{text.noRuns}</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
                      <div className="flex flex-col gap-1.5">
                        {runs.map((run) => {
                          const metaStatus = runStatusMeta(run, text);
                          const StatusIcon = metaStatus.icon;
                          const active = run.id === selectedRunId;
                          return (
                            <button
                              key={run.id}
                              type="button"
                              onClick={() => {
                                followLatestRef.current = false;
                                if (run.id === selectedRunId) return;
                                setSelectedRunId(run.id);
                                setRunRecord(undefined);
                                setRunError(undefined);
                              }}
                              className={`flex flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                                active
                                  ? "border-[color-mix(in_oklab,var(--brass)_55%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel-2))]"
                                  : "border-[var(--line)] bg-[var(--panel-2)] hover:bg-[var(--hover)]"
                              }`}
                            >
                              <span className="flex items-center gap-1.5 text-[11.5px]">
                                <StatusIcon size={12} className={`${metaStatus.cls} ${run.running ? "animate-spin" : ""}`} />
                                <span className={metaStatus.cls}>{metaStatus.label}</span>
                                {run.durationMs ? <span className="ml-auto text-[10.5px] text-[var(--muted)]">{durationLabel(run.durationMs)}</span> : null}
                              </span>
                              <span className="text-[11px] text-[var(--muted)]">
                                {formatAutomationTime(run.at, locale)} · {triggerLabel(run.trigger, text)}
                              </span>
                              {run.error ? <span className="truncate text-[10.5px] text-[var(--bad)]">{run.error}</span> : null}
                              <span className="flex items-center justify-end">
                                <ChevronRight size={12} className="text-[var(--muted)]" />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="min-w-0 rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-3 py-3">
                        {selectedRunId ? (
                          <RunDetailView locale={locale} record={runRecord} loading={runLoading} error={runError} />
                        ) : (
                          <p className="m-0 flex items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
                            <ChevronDown size={12} />
                            {text.runDetail}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              ) : null}
            </>
          ) : null}

          {kind === "quick" && quickForm ? (
            <section className={cardCls}>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
                <label className={labelCls}>
                  {text.quickName}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] text-[var(--muted)]">#</span>
                    <input
                      value={quickForm.name}
                      onChange={(event) => setQuickForm({ ...quickForm, name: event.target.value })}
                      className={inputCls}
                    />
                  </div>
                </label>
                <label className="flex items-center gap-2 self-end pb-2 text-[12px] text-[var(--text)]">
                  <input
                    type="checkbox"
                    checked={quickForm.enabled}
                    onChange={(event) => setQuickForm({ ...quickForm, enabled: event.target.checked })}
                    className="h-4 w-4 accent-[var(--brass)]"
                  />
                  {text.enabledField}
                </label>
              </div>
              <label className={labelCls}>
                {text.quickContent}
                <textarea
                  value={quickForm.content}
                  onChange={(event) => setQuickForm({ ...quickForm, content: event.target.value })}
                  placeholder={text.quickContentPlaceholder}
                  className={`${textareaCls} min-h-[180px]`}
                />
              </label>
              <p className="m-0 text-[11.5px] text-[var(--muted)]">{text.quickTriggerHint}</p>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
