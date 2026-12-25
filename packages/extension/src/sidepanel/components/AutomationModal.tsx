import type {
  AgentInfo,
  AgentModel,
  AutomationCronJob,
  AutomationCronJobInput,
  AutomationQuickCommand,
  AutomationQuickInput,
  AutomationRunEvent,
  AutomationRunRecord,
  AutomationState,
  HostToExt,
} from "@shared";
import {
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Hash,
  LoaderCircle,
  Pencil,
  Play,
  Plus,
  Repeat,
  Save,
  Trash2,
  TriangleAlert,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  automationText,
  buildPresetCron,
  describeCron,
  formatAutomationTime,
  fromLocalInputValue,
  parseCronPreset,
  toLocalInputValue,
  type RecurringPreset,
} from "../automation-copy";
import type { Locale } from "../i18n";
import { AutomationSwitch } from "./AutomationSwitch";
import { ConfirmDialog } from "./ConfirmDialog";
import { Markdown } from "./Markdown";
import { ModalShell } from "./ModalShell";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

export type AutomationDialogState =
  | { kind: "cron"; view: "form"; id?: string }
  | { kind: "cron"; view: "runs"; id: string; runId?: string }
  | { kind: "quick"; view: "form"; id?: string };

export type AutomationMeta = {
  agents?: AgentInfo[];
  models?: AgentModel[];
  currentProviderId?: string;
  defaults?: { providerId?: string; modelId?: string };
  workspace?: string;
};

export type AutomationRequester = (msg: { type: string; [key: string]: unknown }) => Promise<HostToExt>;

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
  "h-8 w-full rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 text-[12px] text-[var(--text)] outline-none transition-colors focus:border-[var(--brass)] disabled:opacity-50";
const textareaCls =
  "min-h-[96px] w-full resize-y rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--text)] outline-none transition-colors focus:border-[var(--brass)] disabled:opacity-50";
const fieldCls = "flex min-w-0 flex-col gap-1 text-[11px] text-[var(--muted)]";
const primaryBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-[var(--brass)] px-3 text-[12px] font-medium text-[var(--on-brass)] disabled:opacity-50";
const secondaryBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 text-[12px] text-[var(--text)] transition-colors hover:border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))] disabled:opacity-50";
const dangerBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--bad)_45%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-2.5 text-[12px] text-[var(--bad)] transition-colors hover:border-[color-mix(in_oklab,var(--bad)_65%,var(--line))] hover:bg-[color-mix(in_oklab,var(--bad)_18%,var(--panel))] disabled:opacity-50";
const chipCls =
  "rounded-full border border-[var(--line)] bg-[var(--panel-2)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]";
const errorBannerCls =
  "m-0 rounded-md border border-[color-mix(in_oklab,var(--bad)_45%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-2.5 py-2 text-[11.5px] text-[var(--bad)]";
const noticeBannerCls =
  "m-0 rounded-md border border-[color-mix(in_oklab,var(--brass)_40%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))] px-2.5 py-2 text-[11.5px] text-[var(--brass)]";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className={fieldCls}>
      <span className="truncate">{label}</span>
      {children}
    </label>
  );
}

function SelectField({
  value,
  onChange,
  children,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="relative min-w-0">
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={`${inputCls} appearance-none pr-7`}
      >
        {children}
      </select>
      <ChevronDown
        size={13}
        aria-hidden
        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)]"
      />
    </div>
  );
}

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

function runStatusMeta(
  run: { running?: boolean; ok?: boolean; skipped?: boolean },
  text: ReturnType<typeof automationText>,
) {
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

function MissingModal({ locale, kind, onClose }: { locale: Locale; kind: "cron" | "quick"; onClose: () => void }) {
  const text = automationText(locale);
  return (
    <ModalShell locale={locale} title={kind === "cron" ? text.cronsTitle : text.quicksTitle} onClose={onClose}>
      <p className="m-0 px-3 py-4 text-[12px] text-[var(--muted)]">{text.notFound}</p>
    </ModalShell>
  );
}

function ProcessEvents({ locale, events }: { locale: Locale; events: AutomationRunEvent[] }) {
  const text = automationText(locale);
  return (
    <div className="flex flex-col gap-1.5">
      {events.map((event, index) => {
        if (event.kind === "text") {
          return (
            <div
              key={index}
              className="whitespace-pre-wrap break-words rounded-md border border-[var(--line)] bg-[var(--panel)] px-2 py-1.5 text-[11.5px] leading-relaxed text-[var(--text)]"
            >
              {event.text}
            </div>
          );
        }
        if (event.kind === "tool") {
          return (
            <div key={index} className="flex flex-col gap-1 rounded-md border border-[var(--line)] bg-[var(--panel)] px-2 py-1.5">
              <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--text)]">
                <Wrench size={11} className="shrink-0 text-[var(--brass)]" />
                <span className="min-w-0 truncate font-medium">{event.title || event.toolName || text.toolCall}</span>
                {event.status ? <span className="ml-auto shrink-0 text-[10px] text-[var(--muted)]">{event.status}</span> : null}
              </div>
              {event.detail ? (
                <details className="text-[10.5px] text-[var(--muted)]">
                  <summary className="cursor-pointer">{text.toolCall}</summary>
                  <pre className="m-0 mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-[var(--code)] p-1.5 font-mono text-[10px]">
                    {event.detail}
                  </pre>
                </details>
              ) : null}
            </div>
          );
        }
        if (event.kind === "error") {
          return (
            <p key={index} className="m-0 rounded-md border border-[color-mix(in_oklab,var(--bad)_35%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-2 py-1.5 text-[11.5px] text-[var(--bad)]">
              {event.text}
            </p>
          );
        }
        return (
          <p key={index} className="m-0 px-1 text-[10.5px] text-[var(--muted)]">
            {event.text}
          </p>
        );
      })}
    </div>
  );
}

function RunDrilldown({
  locale,
  job,
  runId,
  request,
}: {
  locale: Locale;
  job: AutomationCronJob;
  runId: string;
  request: AutomationRequester;
}) {
  const text = automationText(locale);
  const [record, setRecord] = useState<AutomationRunRecord>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const summary = job.runs?.find((run) => run.id === runId);
  const summaryRunning = Boolean(summary?.running);
  const wasRunningRef = useRef(summaryRunning);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const reply = await request({ type: "automation.run.get", jobId: job.id, runId });
      if (reply.type === "automation.run") {
        if (reply.error) setError(reply.error);
        else {
          setError(undefined);
          if (reply.run) setRecord(reply.run);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [job.id, request, runId]);

  useEffect(() => {
    setRecord(undefined);
    setError(undefined);
  }, [runId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!summaryRunning) {
      if (wasRunningRef.current) void load();
      wasRunningRef.current = false;
      return;
    }
    wasRunningRef.current = true;
    const timer = window.setInterval(() => void load(), 900);
    return () => window.clearInterval(timer);
  }, [load, summaryRunning]);

  const active = Boolean(record?.running ?? summary?.running);
  const statusRun = record ?? summary;
  const meta = runStatusMeta(statusRun ?? {}, text);
  const StatusIcon = meta.icon;
  const events = record?.events ?? [];
  const startedAt = record?.startedAt || summary?.startedAt || record?.at || summary?.at;
  const durationMs = record?.durationMs || summary?.durationMs;

  return (
    <OverlayScrollArea wrapperClassName="min-h-0 flex-1" scrollerClassName="flex flex-col gap-2.5 px-3 py-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`inline-flex items-center gap-1 text-[11.5px] font-medium ${meta.cls}`}>
          <StatusIcon size={12} className={active ? "animate-spin" : ""} />
          {meta.label}
        </span>
        <span className={chipCls}>{triggerLabel(record?.trigger || summary?.trigger, text)}</span>
        <span className="text-[10.5px] text-[var(--muted)]">{formatAutomationTime(startedAt, locale)}</span>
        {durationMs ? <span className="text-[10.5px] text-[var(--muted)]">{durationLabel(durationMs)}</span> : null}
      </div>
      {error ? <p className={errorBannerCls}>{error}</p> : null}
      {loading && !record ? (
        <p className="m-0 flex items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
          <LoaderCircle size={13} className="animate-spin" />
          {text.loading}
        </p>
      ) : null}
      {active ? (
        <p className="m-0 flex items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
          <LoaderCircle size={13} className="animate-spin" />
          {text.runRunning}
        </p>
      ) : null}
      {record?.error ? (
        <section className="flex flex-col gap-1">
          <h3 className="m-0 text-[11.5px] font-medium text-[var(--bad)]">{text.runError}</h3>
          <p className={errorBannerCls}>{record.error}</p>
        </section>
      ) : null}
      {!active && record?.finalText ? (
        <section className="flex flex-col gap-1.5">
          <h3 className="m-0 text-[11.5px] font-medium text-[var(--text)]">{text.runResult}</h3>
          <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-3 py-2.5">
            <Markdown variant="doc" text={record.finalText} />
          </div>
        </section>
      ) : null}
      {!active && record && !record.error && !record.finalText ? (
        <p className="m-0 text-[11.5px] text-[var(--muted)]">{text.noResult}</p>
      ) : null}
      {events.length > 0 ? (
        <details className="group rounded-lg border border-[var(--line)] bg-[var(--panel-2)]">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-2 text-[11.5px] text-[var(--muted)] hover:text-[var(--text)]">
            <span>
              {text.runProcess} ({events.length})
            </span>
            <ChevronDown size={13} className="shrink-0 transition-transform group-open:rotate-180" />
          </summary>
          <div className="border-t border-[var(--line)] px-2 py-2">
            <ProcessEvents locale={locale} events={events} />
          </div>
        </details>
      ) : null}
    </OverlayScrollArea>
  );
}

function CronFormModal({
  locale,
  job,
  meta,
  request,
  onClose,
}: {
  locale: Locale;
  job?: AutomationCronJob;
  meta: AutomationMeta;
  request: AutomationRequester;
  onClose: () => void;
}) {
  const text = automationText(locale);
  const [form, setForm] = useState<CronFormState>(() => {
    if (!job) {
      const providerId = meta.defaults?.providerId || meta.currentProviderId || meta.agents?.[0]?.id || "";
      return {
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
        workspace: meta.workspace || "",
      };
    }
    const preset = parseCronPreset(job.cron);
    return {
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
    };
  });
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const cronPreview =
    form.preset === "custom"
      ? form.customCron.trim()
      : buildPresetCron(form.preset, {
          interval: form.interval,
          hour: form.hour,
          minute: form.minute,
          weekday: form.weekday,
          monthDay: form.monthDay,
          custom: form.customCron,
        });
  const modelOptions = meta.currentProviderId === form.providerId ? (meta.models ?? []) : [];
  const modelKnown = Boolean(modelOptions.some((model) => model.id === form.modelId));
  const providerKnown = Boolean((meta.agents ?? []).some((agent) => agent.id === form.providerId));

  const save = async () => {
    if (!form.name.trim()) {
      setError(text.nameRequired);
      return;
    }
    if (!form.prompt.trim()) {
      setError(text.promptRequired);
      return;
    }
    if (!form.providerId) {
      setError(text.providerRequired);
      return;
    }
    if (form.scheduleKind === "cron" && cronPreview.split(/\s+/).length !== 5) {
      setError(text.invalidCron);
      return;
    }
    if (form.scheduleKind === "once") {
      const ms = fromLocalInputValue(form.runAt);
      if (!ms || (form.enabled && ms <= Date.now())) {
        setError(text.invalidTime);
        return;
      }
    }
    const payload: AutomationCronJobInput = {
      id: job?.id,
      name: form.name.trim(),
      prompt: form.prompt.trim(),
      scheduleKind: form.scheduleKind,
      cron: form.scheduleKind === "cron" ? cronPreview : undefined,
      runAt: form.scheduleKind === "once" ? fromLocalInputValue(form.runAt) : undefined,
      enabled: form.enabled,
      providerId: form.providerId,
      modelId: form.modelId.trim(),
      workspace: form.workspace.trim(),
    };
    setSaving(true);
    setError(undefined);
    try {
      const reply = await request({ type: "automation.cron.save", job: payload });
      if (reply.type === "automation.state" && reply.error) setError(reply.error);
      else onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!job) return;
    setSaving(true);
    setError(undefined);
    try {
      const reply = await request({ type: "automation.cron.delete", id: job.id });
      if (reply.type === "automation.state" && reply.error) setError(reply.error);
      else {
        setConfirmDelete(false);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ModalShell
        locale={locale}
        title={job ? job.name : `${text.cronsTitle} · ${text.newTask}`}
        onClose={onClose}
      >
        <OverlayScrollArea wrapperClassName="min-h-0 flex-1" scrollerClassName="flex flex-col gap-2.5 px-3 py-3">
          {error ? <p className={errorBannerCls}>{error}</p> : null}
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Field label={text.name}>
                <input
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  className={inputCls}
                />
              </Field>
            </div>
            <div className="flex shrink-0 items-center gap-1.5 self-end pb-1 text-[11.5px] text-[var(--text)]">
              <AutomationSwitch
                enabled={form.enabled}
                label={text.enabledField}
                onChange={(next) => setForm({ ...form, enabled: next })}
              />
              <span>{text.enabledField}</span>
            </div>
          </div>

          <div className="flex gap-1.5">
            {(["cron", "once"] as const).map((option) => (
              <RippleButton
                key={option}
                hoverBg={false}
                onClick={() => setForm({ ...form, scheduleKind: option })}
                className={`h-8 rounded-md border px-2.5 text-[11.5px] transition-colors ${
                  form.scheduleKind === option
                    ? "border-[color-mix(in_oklab,var(--brass)_55%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_14%,var(--panel))] text-[var(--text)]"
                    : "border-[var(--line)] bg-[var(--panel-2)] text-[var(--muted)] hover:border-[color-mix(in_oklab,var(--brass)_35%,var(--line))] hover:text-[var(--text)]"
                }`}
              >
                {option === "cron" ? text.scheduleRecurring : text.scheduleOnce}
              </RippleButton>
            ))}
          </div>

          {form.scheduleKind === "cron" ? (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-2">
                <Field label={text.schedule}>
                  <SelectField
                    value={form.preset}
                    onChange={(value) => setForm({ ...form, preset: value as RecurringPreset })}
                  >
                    <option value="minutes">{text.presetMinutes}</option>
                    <option value="hours">{text.presetHours}</option>
                    <option value="daily">{text.presetDaily}</option>
                    <option value="weekly">{text.presetWeekly}</option>
                    <option value="monthly">{text.presetMonthly}</option>
                    <option value="custom">{text.presetCustom}</option>
                  </SelectField>
                </Field>
                {form.preset === "minutes" ? (
                  <Field label={text.everyMinutesLabel}>
                    <input
                      type="number"
                      min={1}
                      max={59}
                      value={form.interval}
                      onChange={(event) => setForm({ ...form, interval: Number(event.target.value) })}
                      className={inputCls}
                    />
                  </Field>
                ) : null}
                {form.preset === "hours" ? (
                  <Field label={text.everyHoursLabel}>
                    <input
                      type="number"
                      min={1}
                      max={23}
                      value={form.interval}
                      onChange={(event) => setForm({ ...form, interval: Number(event.target.value) })}
                      className={inputCls}
                    />
                  </Field>
                ) : null}
                {form.preset === "weekly" ? (
                  <Field label={text.weekday}>
                    <SelectField
                      value={String(form.weekday)}
                      onChange={(value) => setForm({ ...form, weekday: Number(value) })}
                    >
                      {text.weeks.map((name, index) => (
                        <option key={name} value={index}>
                          {name}
                        </option>
                      ))}
                    </SelectField>
                  </Field>
                ) : null}
                {form.preset === "monthly" ? (
                  <Field label={text.monthDay}>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={form.monthDay}
                      onChange={(event) => setForm({ ...form, monthDay: Number(event.target.value) })}
                      className={inputCls}
                    />
                  </Field>
                ) : null}
                {form.preset === "daily" || form.preset === "weekly" || form.preset === "monthly" ? (
                  <Field label={text.time}>
                    <input
                      type="time"
                      value={timeFromHourMinute(form.hour, form.minute)}
                      onChange={(event) => {
                        const { hour, minute } = hourMinuteFromTime(event.target.value);
                        setForm({ ...form, hour, minute });
                      }}
                      className={inputCls}
                    />
                  </Field>
                ) : null}
              </div>
              {form.preset === "custom" ? (
                <Field label={text.cronExpression}>
                  <input
                    value={form.customCron}
                    onChange={(event) => setForm({ ...form, customCron: event.target.value })}
                    placeholder="0 9 * * *"
                    className={`${inputCls} font-mono`}
                  />
                </Field>
              ) : null}
              {cronPreview.split(/\s+/).length === 5 ? (
                <p className="m-0 text-[10.5px] text-[var(--muted)]">{describeCron(cronPreview, locale)}</p>
              ) : null}
            </div>
          ) : (
            <Field label={text.onceAt}>
              <input
                type="datetime-local"
                value={form.runAt}
                onChange={(event) => setForm({ ...form, runAt: event.target.value })}
                className={inputCls}
              />
            </Field>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Field label={text.agent}>
              <SelectField
                value={form.providerId}
                onChange={(value) => setForm({ ...form, providerId: value, modelId: "" })}
              >
                <option value="">—</option>
                {(meta.agents ?? []).map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
                {form.providerId && !providerKnown ? <option value={form.providerId}>{form.providerId}</option> : null}
              </SelectField>
            </Field>
            <Field label={text.model}>
              {modelOptions.length > 0 ? (
                <SelectField
                  value={modelOptions.some((model) => model.id === form.modelId) || !form.modelId ? form.modelId : "__stored__"}
                  onChange={(value) =>
                    setForm({ ...form, modelId: value === "__stored__" ? form.modelId : value })
                  }
                >
                  <option value="">{text.modelDefault}</option>
                  {modelOptions.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name || model.id}
                    </option>
                  ))}
                  {form.modelId && !modelKnown ? <option value="__stored__">{form.modelId}</option> : null}
                </SelectField>
              ) : (
                <input
                  value={form.modelId}
                  onChange={(event) => setForm({ ...form, modelId: event.target.value })}
                  placeholder={text.modelDefault}
                  className={inputCls}
                />
              )}
            </Field>
          </div>
          <Field label={text.workspace}>
            <input value={form.workspace} readOnly className={`${inputCls} opacity-70`} />
          </Field>
          <Field label={text.prompt}>
            <textarea
              value={form.prompt}
              onChange={(event) => setForm({ ...form, prompt: event.target.value })}
              placeholder={text.promptPlaceholder}
              className={textareaCls}
            />
          </Field>
        </OverlayScrollArea>
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-t border-[var(--line)] px-3 py-2.5">
          <div>
            {job ? (
              <RippleButton hoverBg={false} onClick={() => setConfirmDelete(true)} className={dangerBtn} disabled={saving}>
                <Trash2 size={12} />
                {text.delete}
              </RippleButton>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5">
            <RippleButton hoverBg={false} onClick={onClose} className={secondaryBtn} disabled={saving}>
              {text.cancel}
            </RippleButton>
            <RippleButton variant="primary" hoverBg={false} onClick={() => void save()} className={primaryBtn} disabled={saving}>
              {saving ? <LoaderCircle size={12} className="animate-spin" /> : job ? <Save size={12} /> : <Plus size={12} />}
              {job ? (saving ? text.saving : text.save) : text.create}
            </RippleButton>
          </div>
        </div>
      </ModalShell>
      {confirmDelete && job ? (
        <ConfirmDialog
          locale={locale}
          title={`${text.delete} · ${job.name}`}
          message={text.deleteCronMessage}
          cancelLabel={text.cancel}
          confirmLabel={text.confirmDelete}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void remove()}
        />
      ) : null}
    </>
  );
}

function QuickFormModal({
  locale,
  item,
  request,
  onClose,
}: {
  locale: Locale;
  item?: AutomationQuickCommand;
  request: AutomationRequester;
  onClose: () => void;
}) {
  const text = automationText(locale);
  const [form, setForm] = useState<QuickFormState>(() => ({
    name: item?.name ?? "",
    content: item?.content ?? "",
    enabled: item?.enabled ?? true,
  }));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async () => {
    if (!form.name.trim()) {
      setError(text.nameRequired);
      return;
    }
    if (!form.content.trim()) {
      setError(text.quickContentPlaceholder);
      return;
    }
    if (/[\s#]/.test(form.name.trim())) {
      setError(text.quickInvalidName);
      return;
    }
    const payload: AutomationQuickInput = {
      id: item?.id,
      name: form.name.trim(),
      content: form.content.trim(),
      enabled: form.enabled,
    };
    setSaving(true);
    setError(undefined);
    try {
      const reply = await request({ type: "automation.quick.save", item: payload });
      if (reply.type === "automation.state" && reply.error) setError(reply.error);
      else onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!item) return;
    setSaving(true);
    setError(undefined);
    try {
      const reply = await request({ type: "automation.quick.delete", id: item.id });
      if (reply.type === "automation.state" && reply.error) setError(reply.error);
      else {
        setConfirmDelete(false);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ModalShell
        locale={locale}
        title={item ? `#${item.name}` : `${text.quicksTitle} · ${text.newTask}`}
        onClose={onClose}
      >
        <OverlayScrollArea wrapperClassName="min-h-0 flex-1" scrollerClassName="flex flex-col gap-2.5 px-3 py-3">
          {error ? <p className={errorBannerCls}>{error}</p> : null}
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Field label={text.quickName}>
                <div className="flex items-center gap-1.5">
                  <Hash size={13} className="shrink-0 text-[var(--muted)]" />
                  <input
                    value={form.name}
                    onChange={(event) => setForm({ ...form, name: event.target.value })}
                    className={inputCls}
                  />
                </div>
              </Field>
            </div>
            <div className="flex shrink-0 items-center gap-1.5 self-end pb-1 text-[11.5px] text-[var(--text)]">
              <AutomationSwitch
                enabled={form.enabled}
                label={text.enabledField}
                onChange={(next) => setForm({ ...form, enabled: next })}
              />
              <span>{text.enabledField}</span>
            </div>
          </div>
          <Field label={text.quickContent}>
            <textarea
              value={form.content}
              onChange={(event) => setForm({ ...form, content: event.target.value })}
              placeholder={text.quickContentPlaceholder}
              className={`${textareaCls} min-h-[132px]`}
            />
          </Field>
          <p className="m-0 text-[10.5px] leading-relaxed text-[var(--muted)]">{text.quickTriggerHint}</p>
        </OverlayScrollArea>
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-t border-[var(--line)] px-3 py-2.5">
          <div>
            {item ? (
              <RippleButton hoverBg={false} onClick={() => setConfirmDelete(true)} className={dangerBtn} disabled={saving}>
                <Trash2 size={12} />
                {text.delete}
              </RippleButton>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5">
            <RippleButton hoverBg={false} onClick={onClose} className={secondaryBtn} disabled={saving}>
              {text.cancel}
            </RippleButton>
            <RippleButton variant="primary" hoverBg={false} onClick={() => void save()} className={primaryBtn} disabled={saving}>
              {saving ? <LoaderCircle size={12} className="animate-spin" /> : item ? <Save size={12} /> : <Plus size={12} />}
              {item ? (saving ? text.saving : text.save) : text.create}
            </RippleButton>
          </div>
        </div>
      </ModalShell>
      {confirmDelete && item ? (
        <ConfirmDialog
          locale={locale}
          title={`${text.delete} · #${item.name}`}
          message={text.deleteQuickMessage}
          cancelLabel={text.cancel}
          confirmLabel={text.confirmDelete}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void remove()}
        />
      ) : null}
    </>
  );
}

function CronRunsModal({
  locale,
  job,
  meta,
  dialog,
  request,
  onDialog,
  onClose,
}: {
  locale: Locale;
  job: AutomationCronJob;
  meta: AutomationMeta;
  dialog: Extract<AutomationDialogState, { kind: "cron"; view: "runs" }>;
  request: AutomationRequester;
  onDialog: (next: AutomationDialogState) => void;
  onClose: () => void;
}) {
  const text = automationText(locale);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const runs = useMemo(() => job.runs ?? [], [job.runs]);
  const runningNow = runs.some((run) => run.running);
  const agentName = meta.agents?.find((agent) => agent.id === job.providerId)?.name || job.providerId;
  const modelName = job.modelId
    ? meta.models?.find((model) => model.id === job.modelId)?.name || job.modelId
    : text.modelDefault;
  const toggle = async (enabled: boolean) => {
    setError(undefined);
    setNotice(undefined);
    try {
      const reply = await request({ type: "automation.cron.setEnabled", id: job.id, enabled });
      if (reply.type === "automation.state" && reply.error) setError(reply.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const runNow = async () => {
    setError(undefined);
    setNotice(undefined);
    setStarting(true);
    try {
      const reply = await request({ type: "automation.cron.run", id: job.id });
      if (reply.type === "automation.state" && reply.error) setError(reply.error);
      else setNotice(text.runNowSent);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  const remove = async () => {
    setError(undefined);
    try {
      const reply = await request({ type: "automation.cron.delete", id: job.id });
      if (reply.type === "automation.state" && reply.error) setError(reply.error);
      else {
        setConfirmDelete(false);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (dialog.runId) {
    return (
      <ModalShell
        locale={locale}
        title={`${job.name} · ${text.runDetail}`}
        onClose={onClose}
        leading={
          <button
            type="button"
            aria-label={text.back}
            title={text.back}
            onClick={() => onDialog({ kind: "cron", view: "runs", id: job.id })}
            className="-ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--brass)] focus:outline-none focus-visible:text-[var(--brass)]"
          >
            <ChevronLeft size={15} />
          </button>
        }
      >
        <RunDrilldown locale={locale} job={job} runId={dialog.runId} request={request} />
      </ModalShell>
    );
  }

  const Icon = job.scheduleKind === "once" ? CalendarClock : Repeat;
  return (
    <>
      <ModalShell locale={locale} title={job.name} onClose={onClose}>
        <OverlayScrollArea wrapperClassName="min-h-0 flex-1" scrollerClassName="flex flex-col gap-2.5 px-3 py-3">
          {notice ? <p className={noticeBannerCls}>{notice}</p> : null}
          {error ? <p className={errorBannerCls}>{error}</p> : null}
          <div className="flex flex-col gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-3 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2">
                <Icon size={14} className="mt-0.5 shrink-0 text-[var(--brass)]" />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[11.5px] text-[var(--text)]">
                    {job.scheduleKind === "once"
                      ? formatAutomationTime(job.runAt, locale)
                      : describeCron(job.cron, locale)}
                  </span>
                  <span className="min-w-0 truncate text-[10.5px] text-[var(--muted)]">
                    {[
                      job.enabled ? `${text.nextRun}: ${formatAutomationTime(job.nextRunAt, locale)}` : text.disabled,
                      agentName,
                      modelName,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
              </div>
              <AutomationSwitch
                enabled={job.enabled}
                label={job.enabled ? text.enabled : text.disabled}
                onChange={(next) => void toggle(next)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <RippleButton
                hoverBg={false}
                onClick={() => void runNow()}
                disabled={starting || runningNow}
                className={secondaryBtn}
              >
                {starting || runningNow ? <LoaderCircle size={12} className="animate-spin" /> : <Play size={12} />}
                {starting || runningNow ? text.running : text.runNow}
              </RippleButton>
              <RippleButton
                hoverBg={false}
                onClick={() => onDialog({ kind: "cron", view: "form", id: job.id })}
                className={secondaryBtn}
              >
                <Pencil size={12} />
                {text.edit}
              </RippleButton>
              <RippleButton hoverBg={false} onClick={() => setConfirmDelete(true)} className={dangerBtn}>
                <Trash2 size={12} />
                {text.delete}
              </RippleButton>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[12px] font-medium text-[var(--text)]">{text.runHistory}</span>
            <span className={chipCls}>{runs.length}</span>
          </div>
          {runs.length === 0 ? (
            <p className="m-0 py-4 text-center text-[11.5px] text-[var(--muted)]">{text.noRuns}</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {runs.map((run) => {
                const status = runStatusMeta(run, text);
                const StatusIcon = status.icon;
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => onDialog({ kind: "cron", view: "runs", id: job.id, runId: run.id })}
                    className="flex w-full items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-2.5 py-2 text-left transition-colors hover:border-[color-mix(in_oklab,var(--brass)_40%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_6%,var(--panel))] focus:outline-none focus-visible:border-[var(--brass)]"
                  >
                    <StatusIcon size={13} className={`shrink-0 ${status.cls} ${run.running ? "animate-spin" : ""}`} />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className={`shrink-0 text-[11.5px] font-medium ${status.cls}`}>{status.label}</span>
                        <span className="min-w-0 truncate text-[10.5px] text-[var(--muted)]">
                          {formatAutomationTime(run.at, locale)} · {triggerLabel(run.trigger, text)}
                        </span>
                      </div>
                      {run.error ? (
                        <span className="truncate text-[10.5px] text-[var(--bad)]">{run.error}</span>
                      ) : run.finalText ? (
                        <span className="truncate text-[10.5px] text-[var(--muted)]">{run.finalText}</span>
                      ) : null}
                    </div>
                    {run.durationMs ? (
                      <span className="shrink-0 text-[10px] text-[var(--muted)]">{durationLabel(run.durationMs)}</span>
                    ) : null}
                    <ChevronRight size={13} className="shrink-0 text-[var(--muted)]" />
                  </button>
                );
              })}
            </div>
          )}
        </OverlayScrollArea>
      </ModalShell>
      {confirmDelete ? (
        <ConfirmDialog
          locale={locale}
          title={`${text.delete} · ${job.name}`}
          message={text.deleteCronMessage}
          cancelLabel={text.cancel}
          confirmLabel={text.confirmDelete}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void remove()}
        />
      ) : null}
    </>
  );
}

export function AutomationModal({
  locale,
  automation,
  meta,
  dialog,
  onDialog,
  onClose,
  request,
}: {
  locale: Locale;
  automation: AutomationState;
  meta: AutomationMeta;
  dialog: AutomationDialogState | null;
  onDialog: (next: AutomationDialogState) => void;
  onClose: () => void;
  request: AutomationRequester;
}) {
  if (!dialog) return null;
  if (dialog.kind === "quick") {
    const item = dialog.id ? automation.quicks.find((entry) => entry.id === dialog.id) : undefined;
    if (dialog.id && !item) return <MissingModal locale={locale} kind="quick" onClose={onClose} />;
    return (
      <QuickFormModal
        key={dialog.id ?? "new-quick"}
        locale={locale}
        item={item}
        request={request}
        onClose={onClose}
      />
    );
  }
  if (dialog.view === "form") {
    const job = dialog.id ? automation.crons.find((entry) => entry.id === dialog.id) : undefined;
    if (dialog.id && !job) return <MissingModal locale={locale} kind="cron" onClose={onClose} />;
    return (
      <CronFormModal
        key={dialog.id ?? "new-cron"}
        locale={locale}
        job={job}
        meta={meta}
        request={request}
        onClose={onClose}
      />
    );
  }
  const job = automation.crons.find((entry) => entry.id === dialog.id);
  if (!job) return <MissingModal locale={locale} kind="cron" onClose={onClose} />;
  return (
    <CronRunsModal
      key={job.id}
      locale={locale}
      job={job}
      meta={meta}
      dialog={dialog}
      request={request}
      onDialog={onDialog}
      onClose={onClose}
    />
  );
}
