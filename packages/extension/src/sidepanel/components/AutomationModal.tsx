import type {
  AgentInfo,
  AgentModel,
  AutomationCronJob,
  AutomationCronJobInput,
  AutomationQuickCommand,
  AutomationQuickInput,
  AutomationRunRecord,
  AutomationState,
  HostToExt,
} from "@shared";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Hash,
  LoaderCircle,
  Plus,
  Repeat,
  Save,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DEFAULT_REGULAR_SCHEDULE,
  REGULAR_WEEKDAYS,
  automationText,
  buildRegularCron,
  describeCron,
  describeRegularSchedule,
  formatAutomationTime,
  localizeAutomationError,
  parseRegularCron,
  validateCronExpression,
  type RegularSchedule,
} from "../automation-copy";
import type { Locale } from "../i18n";
import { DateTimePicker } from "./DateTimePicker";
import { FullscreenTextarea } from "./FullscreenTextarea";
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
  modelByProvider?: Record<string, string>;
  currentProviderId?: string;
  defaults?: { providerId?: string; modelId?: string };
  workspace?: string;
};

export type AutomationRequester = (
  msg: { type: string; [key: string]: unknown },
  timeoutMs?: number,
) => Promise<HostToExt>;

type ScheduleInputMode = "regular" | "cron";

type CronFormState = {
  name: string;
  prompt: string;
  scheduleKind: "cron" | "once";
  scheduleMode: ScheduleInputMode;
  cron: string;
  regular: RegularSchedule;
  runAtMs: number;
  providerId: string;
  modelId: string;
  workspace: string;
};

type QuickFormState = { name: string; content: string };

function recentModelFor(providerId: string, meta: AutomationMeta): string {
  if (!providerId) return "";
  const recent = meta.modelByProvider?.[providerId];
  if (recent) return recent;
  if (meta.defaults?.providerId === providerId && meta.defaults.modelId) return meta.defaults.modelId;
  return "";
}

function resolveModelSelection(
  providerId: string,
  currentModelId: string,
  options: AgentModel[],
  meta: AutomationMeta,
  existing: boolean,
): string {
  if (existing && currentModelId) return currentModelId;
  const preferred = currentModelId || recentModelFor(providerId, meta);
  if (preferred && options.some((model) => model.id === preferred)) return preferred;
  if (options.length > 0) return options[0].id;
  return preferred;
}

function parseClampedInt(raw: string, min: number, max: number, fallback: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

const inputCls =
  "h-8 w-full rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 text-[12px] text-[var(--text)] outline-none transition-colors focus:border-[var(--brass)] disabled:opacity-50";
const fieldCls = "flex min-w-0 flex-col gap-1 text-[11px] text-[var(--muted)]";
const primaryBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-[var(--brass)] px-3 text-[12px] font-medium text-[var(--on-brass)] disabled:opacity-50";
const secondaryBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 text-[12px] text-[var(--text)] transition-colors hover:border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))] disabled:opacity-50";
const chipCls =
  "rounded-full border border-[var(--line)] bg-[var(--panel-2)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]";
const errorBannerCls =
  "m-0 rounded-md border border-[color-mix(in_oklab,var(--bad)_45%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-2.5 py-2 text-[11.5px] text-[var(--bad)]";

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
        if (reply.error) setError(localizeAutomationError(reply.error, locale));
        else {
          setError(undefined);
          if (reply.run) setRecord(reply.run);
        }
      }
    } catch (err) {
      setError(localizeAutomationError(err instanceof Error ? err.message : String(err), locale));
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
          <p className={errorBannerCls}>{localizeAutomationError(record.error, locale)}</p>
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
      const regular = { ...DEFAULT_REGULAR_SCHEDULE };
      return {
        name: "",
        prompt: "",
        scheduleKind: "cron",
        scheduleMode: "regular",
        cron: buildRegularCron(regular),
        regular,
        runAtMs: 0,
        providerId,
        modelId: recentModelFor(providerId, meta),
        workspace: meta.workspace || "",
      };
    }
    const cron = job.cron || buildRegularCron(DEFAULT_REGULAR_SCHEDULE);
    const regular = parseRegularCron(cron);
    return {
      name: job.name,
      prompt: job.prompt,
      scheduleKind: job.scheduleKind,
      scheduleMode: regular ? "regular" : "cron",
      cron,
      regular: regular ?? { ...DEFAULT_REGULAR_SCHEDULE },
      runAtMs: job.runAt ?? 0,
      providerId: job.providerId,
      modelId: job.modelId || "",
      workspace: job.workspace || meta.workspace || "",
    };
  });
  const [modelOptions, setModelOptions] = useState<AgentModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const normalizedCron = validateCronExpression(
    form.scheduleMode === "regular" ? buildRegularCron(form.regular) : form.cron,
  );
  const cronDescription =
    form.scheduleMode === "regular"
      ? describeRegularSchedule(form.regular, locale)
      : normalizedCron
        ? describeCron(normalizedCron, locale)
        : "";
  const modelKnown = modelOptions.some((model) => model.id === form.modelId);
  const providerKnown = Boolean((meta.agents ?? []).some((agent) => agent.id === form.providerId));

  useEffect(() => {
    const providerId = form.providerId;
    if (!providerId) {
      setModelOptions([]);
      setModelsLoading(false);
      setModelsError(undefined);
      return;
    }
    let cancelled = false;
    setModelsLoading(true);
    setModelsError(undefined);
    setModelOptions([]);
    const applyOptions = (options: AgentModel[]) => {
      setModelOptions(options);
      setForm((current) => {
        if (current.providerId !== providerId) return current;
        const nextModel = resolveModelSelection(providerId, current.modelId, options, meta, Boolean(job));
        return nextModel === current.modelId ? current : { ...current, modelId: nextModel };
      });
    };
    request({ type: "automation.models", providerId }, 50_000)
      .then((reply) => {
        if (cancelled) return;
        if (reply.type === "host.unsupported") {
          applyOptions(meta.currentProviderId === providerId ? (meta.models ?? []) : []);
          return;
        }
        if (reply.type !== "automation.models") return;
        let options = reply.models ?? [];
        if (reply.error) {
          setModelsError(localizeAutomationError(reply.error, locale) ?? reply.error);
          if (meta.currentProviderId === providerId && (meta.models?.length ?? 0) > 0) {
            options = meta.models ?? [];
          }
        } else if (options.length === 0 && meta.currentProviderId === providerId && (meta.models?.length ?? 0) > 0) {
          options = meta.models ?? [];
        }
        applyOptions(options);
      })
      .catch((err) => {
        if (cancelled) return;
        const raw = err instanceof Error ? err.message : String(err);
        setModelsError(localizeAutomationError(raw, locale) ?? raw);
        if (meta.currentProviderId === providerId && (meta.models?.length ?? 0) > 0) {
          applyOptions(meta.models ?? []);
        }
      })
      .finally(() => {
        if (!cancelled) setModelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // meta is a render snapshot; re-resolve only when the chosen Agent or locale changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.providerId, job?.id, locale, request]);

  const updateRegular = (patch: Partial<RegularSchedule>) => {
    setForm((current) => {
      const regular = { ...current.regular, ...patch };
      if (patch.frequency && patch.frequency !== current.regular.frequency) {
        if (patch.frequency === "minutes") regular.interval = 15;
        if (patch.frequency === "hours") regular.interval = 1;
      }
      return { ...current, regular };
    });
  };

  const switchScheduleMode = (mode: ScheduleInputMode) => {
    if (mode === form.scheduleMode) return;
    if (mode === "cron") {
      const cron = form.scheduleMode === "regular" ? buildRegularCron(form.regular) : form.cron;
      setForm({ ...form, scheduleMode: "cron", cron });
      return;
    }
    const parsed = parseRegularCron(form.cron);
    setForm({ ...form, scheduleMode: "regular", regular: parsed ?? form.regular });
  };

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
    if (form.scheduleKind === "cron" && !normalizedCron) {
      setError(text.invalidCron);
      return;
    }
    if (form.scheduleKind === "once") {
      if (!form.runAtMs || form.runAtMs <= Date.now()) {
        setError(text.invalidTime);
        return;
      }
    }
    const payload: AutomationCronJobInput = {
      id: job?.id,
      name: form.name.trim(),
      prompt: form.prompt.trim(),
      scheduleKind: form.scheduleKind,
      cron: form.scheduleKind === "cron" ? (normalizedCron ?? undefined) : undefined,
      runAt: form.scheduleKind === "once" ? form.runAtMs : undefined,
      enabled: form.scheduleKind === "once" ? true : (job?.enabled ?? true),
      providerId: form.providerId,
      modelId: form.modelId.trim(),
      workspace: form.workspace.trim(),
    };
    setSaving(true);
    setError(undefined);
    try {
      const reply = await request({ type: "automation.cron.save", job: payload });
      if (reply.type === "automation.state" && reply.error) setError(localizeAutomationError(reply.error, locale));
      else onClose();
    } catch (err) {
      setError(localizeAutomationError(err instanceof Error ? err.message : String(err), locale));
    } finally {
      setSaving(false);
    }
  };

  const modeButtonClass = (active: boolean) =>
    `h-8 rounded-md border px-2.5 text-[11.5px] transition-colors ${
      active
        ? "border-[color-mix(in_oklab,var(--brass)_55%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_14%,var(--panel))] text-[var(--text)]"
        : "border-[var(--line)] bg-[var(--panel-2)] text-[var(--muted)] hover:border-[color-mix(in_oklab,var(--brass)_35%,var(--line))] hover:text-[var(--text)]"
    }`;

  return (
    <ModalShell
      locale={locale}
      title={job ? job.name : `${text.cronsTitle} · ${text.newTask}`}
      onClose={onClose}
    >
      <OverlayScrollArea wrapperClassName="min-h-0 flex-1" scrollerClassName="flex flex-col gap-2.5 px-3 py-3">
        {error ? <p className={errorBannerCls}>{error}</p> : null}
        <Field label={text.name}>
          <input
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            className={inputCls}
          />
        </Field>

        <div className="flex gap-1.5">
          {(["cron", "once"] as const).map((option) => (
            <RippleButton
              key={option}
              hoverBg={false}
              onClick={() => setForm({ ...form, scheduleKind: option })}
              className={modeButtonClass(form.scheduleKind === option)}
            >
              {option === "cron" ? text.scheduleRecurring : text.scheduleOnce}
            </RippleButton>
          ))}
        </div>

        {form.scheduleKind === "cron" ? (
          <div className="flex flex-col gap-2">
            <div className="flex gap-1.5">
              {(["regular", "cron"] as const).map((mode) => (
                <RippleButton
                  key={mode}
                  hoverBg={false}
                  onClick={() => switchScheduleMode(mode)}
                  className={modeButtonClass(form.scheduleMode === mode)}
                >
                  {mode === "regular" ? text.scheduleModeRegular : text.scheduleModeCron}
                </RippleButton>
              ))}
            </div>
            {form.scheduleMode === "regular" ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Field label={text.frequency}>
                    <SelectField
                      value={form.regular.frequency}
                      onChange={(value) =>
                        updateRegular({ frequency: value as RegularSchedule["frequency"] })
                      }
                    >
                      <option value="minutes">{text.frequencyMinutes}</option>
                      <option value="hours">{text.frequencyHours}</option>
                      <option value="daily">{text.frequencyDaily}</option>
                      <option value="weekly">{text.frequencyWeekly}</option>
                      <option value="monthly">{text.frequencyMonthly}</option>
                    </SelectField>
                  </Field>
                  {form.regular.frequency === "minutes" || form.regular.frequency === "hours" ? (
                    <Field label={text.interval}>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={form.regular.frequency === "minutes" ? 59 : 23}
                        value={form.regular.interval}
                        onChange={(event) =>
                          updateRegular({
                            interval: parseClampedInt(
                              event.target.value,
                              1,
                              form.regular.frequency === "minutes" ? 59 : 23,
                              form.regular.interval,
                            ),
                          })
                        }
                        className={inputCls}
                      />
                    </Field>
                  ) : null}
                  {form.regular.frequency === "weekly" ? (
                    <Field label={text.weekday}>
                      <SelectField
                        value={String(form.regular.weekday)}
                        onChange={(value) => updateRegular({ weekday: Number(value) })}
                      >
                        {REGULAR_WEEKDAYS.map((value, index) => (
                          <option key={value} value={value}>
                            {text.weeks[index]}
                          </option>
                        ))}
                      </SelectField>
                    </Field>
                  ) : null}
                  {form.regular.frequency === "monthly" ? (
                    <Field label={text.monthDay}>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={31}
                        value={form.regular.monthDay}
                        onChange={(event) =>
                          updateRegular({
                            monthDay: parseClampedInt(event.target.value, 1, 31, form.regular.monthDay),
                          })
                        }
                        className={inputCls}
                      />
                    </Field>
                  ) : null}
                  {form.regular.frequency !== "minutes" && form.regular.frequency !== "hours" ? (
                    <Field label={text.time}>
                      <div className="flex items-center gap-1.5">
                        <div className="min-w-0 flex-1">
                          <SelectField
                            value={String(form.regular.hour)}
                            onChange={(value) => updateRegular({ hour: Number(value) })}
                          >
                            {Array.from({ length: 24 }, (_, hour) => (
                              <option key={hour} value={hour}>
                                {String(hour).padStart(2, "0")}
                              </option>
                            ))}
                          </SelectField>
                        </div>
                        <span className="text-[12px] text-[var(--muted)]">:</span>
                        <div className="min-w-0 flex-1">
                          <SelectField
                            value={String(form.regular.minute)}
                            onChange={(value) => updateRegular({ minute: Number(value) })}
                          >
                            {Array.from({ length: 60 }, (_, minute) => (
                              <option key={minute} value={minute}>
                                {String(minute).padStart(2, "0")}
                              </option>
                            ))}
                          </SelectField>
                        </div>
                      </div>
                    </Field>
                  ) : null}
                </div>
                <p className="m-0 text-[10.5px] leading-relaxed text-[var(--muted)]">
                  {describeRegularSchedule(form.regular, locale)}
                </p>
              </>
            ) : (
              <div className="flex flex-col gap-1.5">
                <Field label={text.cronExpression}>
                  <input
                    value={form.cron}
                    onChange={(event) => setForm({ ...form, cron: event.target.value })}
                    placeholder="0 9 * * *"
                    spellCheck={false}
                    aria-invalid={!normalizedCron}
                    className={`${inputCls} font-mono`}
                  />
                </Field>
                {normalizedCron ? (
                  <p className="m-0 text-[10.5px] leading-relaxed text-[var(--muted)]">{cronDescription}</p>
                ) : (
                  <p className="m-0 text-[10.5px] leading-relaxed text-[var(--bad)]">{text.invalidCron}</p>
                )}
              </div>
            )}
          </div>
        ) : (
          <Field label={text.onceAt}>
            <DateTimePicker
              value={form.runAtMs}
              onChange={(ms) => setForm({ ...form, runAtMs: ms })}
              locale={locale}
            />
          </Field>
        )}

        <div className="grid grid-cols-2 gap-2">
          <Field label={text.agent}>
            <SelectField
              value={form.providerId}
              disabled={(meta.agents ?? []).length === 0}
              onChange={(value) => {
                setModelOptions([]);
                setModelsLoading(Boolean(value));
                setForm((current) => ({ ...current, providerId: value, modelId: "" }));
              }}
            >
              {(meta.agents ?? []).length === 0 ? <option value="">{text.notFound}</option> : null}
              {(meta.agents ?? []).map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
              {form.providerId && !providerKnown ? <option value={form.providerId}>{form.providerId}</option> : null}
            </SelectField>
          </Field>
          <Field label={text.model}>
            <SelectField
              value={
                modelsLoading
                  ? ""
                  : modelKnown || !form.modelId
                    ? form.modelId
                    : "__stored__"
              }
              disabled={modelsLoading || (modelOptions.length === 0 && !form.modelId)}
              onChange={(value) =>
                setForm({ ...form, modelId: value === "__stored__" ? form.modelId : value })
              }
            >
              {modelsLoading ? <option value="">{text.loading}</option> : null}
              {!modelsLoading && modelOptions.length === 0 && !form.modelId ? (
                <option value="">{text.notFound}</option>
              ) : null}
              {!modelsLoading
                ? modelOptions.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name || model.id}
                    </option>
                  ))
                : null}
              {!modelsLoading && form.modelId && !modelKnown ? (
                <option value="__stored__">{form.modelId}</option>
              ) : null}
            </SelectField>
            {modelsError ? (
              <span className="truncate text-[10px] text-[var(--bad)]" title={modelsError}>
                {modelsError}
              </span>
            ) : null}
          </Field>
        </div>
        <Field label={text.workspace}>
          <input value={form.workspace} readOnly className={`${inputCls} opacity-70`} />
        </Field>
        <Field label={text.prompt}>
          <FullscreenTextarea
            locale={locale}
            title={form.name}
            titleMode="cron"
            value={form.prompt}
            onChange={(next) => setForm({ ...form, prompt: next })}
            onTitleChange={(next) => setForm((current) => ({ ...current, name: next }))}
            placeholder={text.promptPlaceholder}
            fullscreenHint="page"
          />
        </Field>
      </OverlayScrollArea>
      <div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-[var(--line)] px-3 py-2.5">
        <RippleButton hoverBg={false} onClick={onClose} className={secondaryBtn} disabled={saving}>
          {text.cancel}
        </RippleButton>
        <RippleButton variant="primary" hoverBg={false} onClick={() => void save()} className={primaryBtn} disabled={saving}>
          {saving ? <LoaderCircle size={12} className="animate-spin" /> : job ? <Save size={12} /> : <Plus size={12} />}
          {job ? (saving ? text.saving : text.save) : text.create}
        </RippleButton>
      </div>
    </ModalShell>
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
  }));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!form.name.trim()) {
      setError(text.nameRequired);
      return;
    }
    if (!form.content.trim()) {
      setError(text.errorQuickContentRequired);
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
      enabled: item?.enabled ?? true,
    };
    setSaving(true);
    setError(undefined);
    try {
      const reply = await request({ type: "automation.quick.save", item: payload });
      if (reply.type === "automation.state" && reply.error) setError(localizeAutomationError(reply.error, locale));
      else onClose();
    } catch (err) {
      setError(localizeAutomationError(err instanceof Error ? err.message : String(err), locale));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      locale={locale}
      title={item ? `#${item.name}` : `${text.quicksTitle} · ${text.newTask}`}
      onClose={onClose}
    >
      <OverlayScrollArea wrapperClassName="min-h-0 flex-1" scrollerClassName="flex flex-col gap-2.5 px-3 py-3">
        {error ? <p className={errorBannerCls}>{error}</p> : null}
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
        <Field label={text.quickContent}>
          <FullscreenTextarea
            locale={locale}
            title={form.name}
            titleMode="quick"
            value={form.content}
            onChange={(next) => setForm({ ...form, content: next })}
            onTitleChange={(next) => setForm((current) => ({ ...current, name: next }))}
            placeholder={text.quickContentPlaceholder}
            minHeightClass="min-h-[132px]"
            fullscreenHint="page"
          />
        </Field>
        <p className="m-0 text-[10.5px] leading-relaxed text-[var(--muted)]">{text.quickTriggerHint}</p>
      </OverlayScrollArea>
      <div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-[var(--line)] px-3 py-2.5">
        <RippleButton hoverBg={false} onClick={onClose} className={secondaryBtn} disabled={saving}>
          {text.cancel}
        </RippleButton>
        <RippleButton variant="primary" hoverBg={false} onClick={() => void save()} className={primaryBtn} disabled={saving}>
          {saving ? <LoaderCircle size={12} className="animate-spin" /> : item ? <Save size={12} /> : <Plus size={12} />}
          {item ? (saving ? text.saving : text.save) : text.create}
        </RippleButton>
      </div>
    </ModalShell>
  );
}

function CronRunsModal({
  locale,
  job,
  dialog,
  request,
  onDialog,
  onClose,
}: {
  locale: Locale;
  job: AutomationCronJob;
  dialog: Extract<AutomationDialogState, { kind: "cron"; view: "runs" }>;
  request: AutomationRequester;
  onDialog: (next: AutomationDialogState) => void;
  onClose: () => void;
}) {
  const text = automationText(locale);
  const runs = useMemo(() => job.runs ?? [], [job.runs]);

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

  return (
    <ModalShell locale={locale} title={job.name} onClose={onClose}>
      <OverlayScrollArea wrapperClassName="min-h-0 flex-1" scrollerClassName="flex flex-col gap-2.5 px-3 py-3">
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
                      <span className="truncate text-[10.5px] text-[var(--bad)]">
                        {localizeAutomationError(run.error, locale)}
                      </span>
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
      dialog={dialog}
      request={request}
      onDialog={onDialog}
      onClose={onClose}
    />
  );
}
