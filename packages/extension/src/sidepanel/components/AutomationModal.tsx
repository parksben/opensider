import type {
  AgentInfo,
  AgentModel,
  AutomationCronJob,
  AutomationCronJobInput,
  AutomationQuickCommand,
  AutomationQuickInput,
  AutomationState,
  HostToExt,
} from "@shared";
import { Bot, Check, ChevronDown, Hash, LoaderCircle, Plus, Save, Users } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  DEFAULT_REGULAR_SCHEDULE,
  REGULAR_WEEKDAYS,
  automationText,
  buildRegularCron,
  describeCron,
  describeRegularSchedule,
  localizeAutomationError,
  parseRegularCron,
  validateCronExpression,
  type RegularSchedule,
} from "../automation-copy";
import type { Locale } from "../i18n";
import { enabledAgents, pickAgentCandidate } from "../agent-selection";
import { DateTimePicker } from "./DateTimePicker";
import { FullscreenTextarea } from "./FullscreenTextarea";
import { ModalShell } from "./ModalShell";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

export type AutomationDialogState =
  | { kind: "cron"; id?: string }
  | { kind: "quick"; id?: string };

export type AutomationMeta = {
  agents?: AgentInfo[];
  models?: AgentModel[];
  modelByProvider?: Record<string, string>;
  recent?: { providerId?: string; modelId?: string };
  currentProviderId?: string;
  defaults?: { providerId?: string; modelId?: string };
  workspace?: string;
  feishuEnabled?: boolean;
  feishuGroups?: Array<{ chatId: string; name: string }>;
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
  notifyBot: boolean;
  notifyGroupIds: string[];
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
  "h-8 w-full rounded-md cs-edge  bg-[var(--panel-2)] px-2.5 text-[12px] text-[var(--text)] outline-none transition-colors focus:[--cs-edge-color:var(--brass)] disabled:opacity-50";
const fieldCls = "flex min-w-0 flex-col gap-1 text-[11px] text-[var(--muted)]";
const primaryBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-[var(--brass)] px-3 text-[12px] font-medium text-[var(--on-brass)] disabled:opacity-50";
const secondaryBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md cs-edge  bg-[var(--panel-2)] px-2.5 text-[12px] text-[var(--text)] transition-colors hover:bg-[var(--hover)] active:bg-[var(--hover-strong)] disabled:opacity-50";
const errorBannerCls =
  "m-0 rounded-md cs-edge [--cs-edge-color:color-mix(in_oklab,var(--bad)_45%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-2.5 py-2 text-[11.5px] text-[var(--bad)]";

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

function DeliveryMultiSelect({
  botLabel,
  options,
  botSelected,
  selectedGroups,
  onChangeBot,
  onChangeGroups,
  placeholder,
  noGroupsLabel,
}: {
  botLabel: string;
  options: Array<{ chatId: string; name: string }>;
  botSelected: boolean;
  selectedGroups: string[];
  onChangeBot: () => void;
  onChangeGroups: (next: string[]) => void;
  placeholder: string;
  noGroupsLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);
  const selectedSet = new Set(selectedGroups);
  const selectedLabels = [
    ...(botSelected ? [botLabel] : []),
    ...options.filter((option) => selectedSet.has(option.chatId)).map((option) => option.name),
  ];
  const toggleGroup = (chatId: string) => {
    const next = new Set(selectedGroups);
    if (next.has(chatId)) next.delete(chatId);
    else next.add(chatId);
    onChangeGroups([...next]);
  };
  const rowCls = "flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[12px] text-[var(--text)] hover:bg-[var(--hover)]";
  const checkSlot = (selected: boolean) =>
    selected ? (
      <Check size={13} aria-hidden className="shrink-0 text-[var(--brass)]" />
    ) : (
      <span aria-hidden className="h-[13px] w-[13px] shrink-0" />
    );
  return (
    <div ref={rootRef} className="relative min-w-0" data-delivery-multiselect-open={open ? "true" : undefined}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={placeholder}
        onClick={() => setOpen((value) => !value)}
        className={`${inputCls} flex items-center justify-between gap-2 text-left`}
      >
        <span className={`min-w-0 truncate ${selectedLabels.length > 0 ? "" : "text-[var(--muted)]"}`}>
          {selectedLabels.length > 0 ? selectedLabels.join(", ") : placeholder}
        </span>
        <ChevronDown size={13} aria-hidden className="shrink-0 text-[var(--muted)]" />
      </button>
      {open ? (
        <div
          role="listbox"
          aria-multiselectable="true"
          aria-label={placeholder}
          className="absolute bottom-full left-0 z-[80] mb-1.5 flex max-h-44 w-full flex-col gap-0.5 overflow-y-auto rounded-lg cs-edge bg-[var(--panel)] p-1 shadow-xl"
        >
          <button
            type="button"
            role="option"
            aria-selected={botSelected}
            data-delivery-option="bot"
            onClick={onChangeBot}
            className={rowCls}
          >
            <Bot size={13} aria-hidden className="shrink-0 text-[var(--muted)]" />
            <span className="min-w-0 flex-1 truncate">{botLabel}</span>
            {checkSlot(botSelected)}
          </button>
          {options.map((group) => {
            const selected = selectedSet.has(group.chatId);
            return (
              <button
                key={group.chatId}
                type="button"
                role="option"
                aria-selected={selected}
                data-delivery-option={group.chatId}
                onClick={() => toggleGroup(group.chatId)}
                className={rowCls}
              >
                <Users size={13} aria-hidden className="shrink-0 text-[var(--muted)]" />
                <span className="min-w-0 flex-1 truncate" title={group.name}>{group.name}</span>
                {checkSlot(selected)}
              </button>
            );
          })}
          {options.length === 0 ? (
            <p className="m-0 px-1.5 py-1 text-[11px] text-[var(--muted)]">{noGroupsLabel}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ id: T; name: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex w-full gap-1 rounded-lg bg-[color-mix(in_oklab,var(--panel-2)_70%,transparent)] p-1"
    >
      {options.map((option) => {
        const active = option.id === value;
        return (
          <RippleButton
            key={option.id}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.id)}
            className={`flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-1.5 text-[12px] ${
              active
                ? "bg-[var(--panel)] text-[var(--text)] shadow-[0_1px_4px_rgb(0_0_0/0.14)]"
                : "text-[var(--muted)] hover:text-[var(--text)]"
            }`}
          >
            <span className="min-w-0 truncate">{option.name}</span>
          </RippleButton>
        );
      })}
    </div>
  );
}

function MissingModal({ locale, kind, onClose }: { locale: Locale; kind: "cron" | "quick"; onClose: () => void }) {
  const text = automationText(locale);
  return (
    <ModalShell locale={locale} title={kind === "cron" ? text.cronsTitle : text.quicksTitle} onClose={onClose}>
      <p className="m-0 px-3 py-4 text-[12px] text-[var(--muted)]">{text.notFound}</p>
    </ModalShell>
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
  const selectableAgents = enabledAgents(meta.agents);
  const [form, setForm] = useState<CronFormState>(() => {
    if (!job) {
      const providerId = pickAgentCandidate(selectableAgents, [
        meta.recent?.providerId,
        meta.defaults?.providerId,
        meta.currentProviderId,
      ]);
      const recentModel =
        meta.recent?.providerId === providerId ? (meta.recent?.modelId?.trim() || "") : "";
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
        modelId: recentModel || recentModelFor(providerId, meta),
        workspace: meta.workspace || "",
        notifyBot: true,
        notifyGroupIds: [],
      };
    }
    const cron = job.cron || buildRegularCron(DEFAULT_REGULAR_SCHEDULE);
    const regular = parseRegularCron(cron);
    const providerId = pickAgentCandidate(selectableAgents, [
      job.providerId,
      meta.recent?.providerId,
      meta.defaults?.providerId,
      meta.currentProviderId,
    ]);
    const modelId =
      providerId === job.providerId
        ? job.modelId || ""
        : (meta.recent?.providerId === providerId ? (meta.recent?.modelId?.trim() || "") : "") ||
          recentModelFor(providerId, meta);
    return {
      name: job.name,
      prompt: job.prompt,
      scheduleKind: job.scheduleKind,
      scheduleMode: regular ? "regular" : "cron",
      cron,
      regular: regular ?? { ...DEFAULT_REGULAR_SCHEDULE },
      runAtMs: job.runAt ?? 0,
      providerId,
      modelId,
      workspace: job.workspace || meta.workspace || "",
      notifyBot: job.notify?.bot !== false,
      notifyGroupIds: job.notify?.groupChatIds ?? [],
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
  const providerKnown = Boolean(selectableAgents.some((agent) => agent.id === form.providerId));
  const modelLoadHint =
    !modelsLoading && form.providerId
      ? (modelsError ?? (modelOptions.length === 0 ? text.notFound : undefined))
      : undefined;
  const modelFieldHint =
    modelLoadHint ??
    (!modelsLoading && form.modelId && !modelKnown ? `${text.model}: ${text.notFound}` : undefined);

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
    request({ type: "automation.models", providerId, refresh: true }, 50_000)
      .then((reply) => {
        if (cancelled) return;
        if (reply.type === "host.unsupported") {
          const fallback = meta.currentProviderId === providerId ? (meta.models ?? []) : [];
          if (fallback.length === 0) {
            setModelsError(localizeAutomationError(reply.error, locale) ?? reply.error);
          }
          applyOptions(fallback);
          return;
        }
        if (reply.type !== "automation.models") return;
        let options = reply.models ?? [];
        const fallback = meta.currentProviderId === providerId ? (meta.models ?? []) : [];
        if (reply.error) {
          if (fallback.length > 0) {
            options = fallback;
          } else {
            setModelsError(localizeAutomationError(reply.error, locale) ?? reply.error);
          }
        } else if (options.length === 0 && fallback.length > 0) {
          options = fallback;
        }
        applyOptions(options);
      })
      .catch((err) => {
        if (cancelled) return;
        const raw = err instanceof Error ? err.message : String(err);
        const fallback = meta.currentProviderId === providerId ? (meta.models ?? []) : [];
        if (fallback.length > 0) {
          applyOptions(fallback);
        } else {
          setModelsError(localizeAutomationError(raw, locale) ?? raw);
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
    if (!form.providerId || !providerKnown) {
      setError(text.providerRequired);
      return;
    }
    if (!form.modelId.trim() || !modelKnown) {
      setError(`${text.model}: ${text.notFound}`);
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
    const preservedNotify = !meta.feishuEnabled && job?.notify ? { ...job.notify } : undefined;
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
      notify: preservedNotify ?? {
        bot: form.notifyBot,
        groups: form.notifyGroupIds.length > 0,
        groupChatIds: form.notifyGroupIds,
      },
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

  const groupOptions: Array<{ chatId: string; name: string }> = (() => {
    const options: Array<{ chatId: string; name: string }> = [];
    const seen = new Set<string>();
    for (const group of meta.feishuGroups ?? []) {
      const chatId = String(group.chatId || "").trim();
      if (!chatId || seen.has(chatId)) continue;
      seen.add(chatId);
      options.push({ chatId, name: String(group.name || "").trim() || chatId });
    }
    for (const chatId of form.notifyGroupIds) {
      if (!chatId || seen.has(chatId)) continue;
      seen.add(chatId);
      options.push({ chatId, name: chatId });
    }
    return options;
  })();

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
            placeholder={text.cronNamePlaceholder}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            className={inputCls}
          />
        </Field>

        <SegmentedControl
          label={text.schedule}
          value={form.scheduleKind}
          options={[
            { id: "cron", name: text.scheduleRecurring },
            { id: "once", name: text.scheduleOnce },
          ]}
          onChange={(scheduleKind) => setForm({ ...form, scheduleKind })}
        />

        {form.scheduleKind === "cron" ? (
          <div className="flex flex-col gap-2">
            <SegmentedControl
              label={text.scheduleModeRegular}
              value={form.scheduleMode}
              options={[
                { id: "regular", name: text.scheduleModeRegular },
                { id: "cron", name: text.scheduleModeCron },
              ]}
              onChange={switchScheduleMode}
            />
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
              disabled={selectableAgents.length === 0}
              onChange={(value) => {
                setModelOptions([]);
                setModelsLoading(Boolean(value));
                setForm((current) => ({ ...current, providerId: value, modelId: "" }));
              }}
            >
              {selectableAgents.length === 0 ? <option value="">{text.notFound}</option> : null}
              {selectableAgents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </SelectField>
            {modelLoadHint ? (
              <span className="truncate text-[10px] leading-snug text-[var(--bad)]" title={modelLoadHint}>
                {modelLoadHint}
              </span>
            ) : null}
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
            {modelFieldHint ? (
              <span className="truncate text-[10px] leading-snug text-[var(--bad)]" title={modelFieldHint}>
                {modelFieldHint}
              </span>
            ) : null}
          </Field>
        </div>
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
        {meta.feishuEnabled ? (
          <div className={fieldCls}>
            <span className="truncate">{text.messageDelivery}</span>
            <DeliveryMultiSelect
              botLabel={text.notifyBot}
              options={groupOptions}
              botSelected={form.notifyBot}
              selectedGroups={form.notifyGroupIds}
              onChangeBot={() => setForm((current) => ({ ...current, notifyBot: !current.notifyBot }))}
              onChangeGroups={(next) => setForm((current) => ({ ...current, notifyGroupIds: next }))}
              placeholder={text.messageDelivery}
              noGroupsLabel={text.notifyNoGroups}
            />
          </div>
        ) : null}
      </OverlayScrollArea>
      <div className="flex shrink-0 items-center justify-end gap-1.5 cs-edge-t  px-3 py-2.5">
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
              placeholder={text.quickNamePlaceholder}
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
      </OverlayScrollArea>
      <div className="flex shrink-0 items-center justify-end gap-1.5 cs-edge-t  px-3 py-2.5">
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

export function AutomationModal({
  locale,
  automation,
  meta,
  dialog,
  onClose,
  request,
}: {
  locale: Locale;
  automation: AutomationState;
  meta: AutomationMeta;
  dialog: AutomationDialogState | null;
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
