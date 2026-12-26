import type { AutomationCronJob, AutomationRunRecord, AutomationRunSummary } from "@shared";
import { ChevronLeft, Clock, LoaderCircle, Repeat, Square, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { automationText, formatAutomationTime, localizeAutomationError } from "../automation-copy";
import { t, type Locale } from "../i18n";
import type { AutomationRequester } from "./AutomationModal";
import { IconButton } from "./IconButton";
import { Markdown } from "./Markdown";
import { OverlayScrollArea } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

const chipCls =
  "rounded-full border border-[var(--line)] bg-[var(--panel-2)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]";
const errorBannerCls =
  "m-0 rounded-md border border-[color-mix(in_oklab,var(--bad)_45%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-2.5 py-2 text-[11.5px] text-[var(--bad)]";
const stopBtnCls =
  "inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--bad)_45%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-2.5 text-[11.5px] text-[var(--bad)] transition-colors hover:border-[color-mix(in_oklab,var(--bad)_65%,var(--line))] hover:bg-[color-mix(in_oklab,var(--bad)_18%,var(--panel))] disabled:opacity-50";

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

function formatRunDuration(ms: number | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${Math.round(seconds % 60)}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function runDuration(run: AutomationRunSummary, now: number): number | undefined {
  if (run.durationMs != null && run.durationMs > 0) return run.durationMs;
  if (run.startedAt && run.finishedAt && run.finishedAt >= run.startedAt) return run.finishedAt - run.startedAt;
  if (run.running) return Math.max(0, now - (run.startedAt || run.at));
  return run.durationMs ?? 0;
}

export function CronHistoryPage({
  locale,
  job,
  request,
  onBack,
}: {
  locale: Locale;
  job: AutomationCronJob;
  request: AutomationRequester;
  onBack: () => void;
}) {
  const text = automationText(locale);
  const runs = useMemo(() => job.runs ?? [], [job.runs]);
  const [selectedRunId, setSelectedRunId] = useState<string | undefined>(() => runs[0]?.id);
  const [records, setRecords] = useState<Record<string, AutomationRunRecord>>({});
  const [loadError, setLoadError] = useState<string>();
  const [stopError, setStopError] = useState<string>();
  const [stopping, setStopping] = useState(false);
  const [clock, setClock] = useState(() => Date.now());

  const selectedSummary = useMemo(
    () => runs.find((run) => run.id === selectedRunId) ?? runs[0],
    [runs, selectedRunId],
  );
  const selectedId = selectedSummary?.id;
  const summaryRunning = Boolean(selectedSummary?.running);
  const record = selectedId ? records[selectedId] : undefined;
  const hasRunning = runs.some((run) => run.running);

  useEffect(() => {
    if (!hasRunning) return;
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasRunning]);

  useEffect(() => {
    if (!selectedRunId || !runs.some((run) => run.id === selectedRunId)) {
      setSelectedRunId(runs[0]?.id);
    }
  }, [runs, selectedRunId]);

  useEffect(() => {
    setStopError(undefined);
  }, [selectedId]);

  const summarySignature = selectedSummary
    ? `${selectedSummary.id}|${selectedSummary.running ? 1 : 0}|${selectedSummary.finishedAt ?? 0}|${selectedSummary.durationMs ?? 0}|${selectedSummary.ok ? 1 : 0}|${selectedSummary.error ?? ""}`
    : "";

  useEffect(() => {
    if (!selectedId) {
      setLoadError(undefined);
      return;
    }
    let cancelled = false;
    let timer = 0;
    const fetchRecord = async () => {
      try {
        const reply = await request({ type: "automation.run.get", jobId: job.id, runId: selectedId });
        if (cancelled) return;
        if (reply.type === "automation.run") {
          if (reply.error) {
            setLoadError(localizeAutomationError(reply.error, locale) ?? reply.error);
          } else {
            setLoadError(undefined);
            if (reply.run) setRecords((prev) => ({ ...prev, [selectedId]: reply.run as AutomationRunRecord }));
          }
        } else if (reply.type === "host.unsupported") {
          setLoadError(localizeAutomationError(reply.error, locale) ?? reply.error);
        }
      } catch (err) {
        if (cancelled) return;
        const raw = err instanceof Error ? err.message : String(err);
        setLoadError(localizeAutomationError(raw, locale) ?? raw);
      }
    };
    void fetchRecord();
    if (summaryRunning) {
      timer = window.setInterval(() => void fetchRecord(), 900);
    }
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
    // summarySignature re-runs this effect when the summary transitions to its final state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id, selectedId, summaryRunning, summarySignature, locale, request]);

  const stopRun = useCallback(async () => {
    if (!selectedId || stopping) return;
    setStopping(true);
    setStopError(undefined);
    try {
      const reply = await request({ type: "automation.run.stop", jobId: job.id, runId: selectedId });
      if (reply.type === "automation.state" && reply.error) {
        setStopError(localizeAutomationError(reply.error, locale) ?? reply.error);
      } else if (reply.type === "host.unsupported") {
        setStopError(localizeAutomationError(reply.error, locale) ?? reply.error);
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      setStopError(localizeAutomationError(raw, locale) ?? raw);
    } finally {
      setStopping(false);
    }
  }, [job.id, locale, request, selectedId, stopping]);

  const totalDurationMs = runs.reduce((sum, run) => sum + (runDuration(run, clock) ?? 0), 0);
  const active = summaryRunning || Boolean(record?.running);
  const displayRun = record ?? selectedSummary;
  const displayMeta = runStatusMeta(displayRun ?? {}, text);
  const DisplayIcon = displayMeta.icon;
  const displayStarted =
    displayRun?.startedAt || displayRun?.at || selectedSummary?.startedAt || selectedSummary?.at;
  const displayDurationMs = active
    ? Math.max(0, clock - (displayStarted ?? clock))
    : (record?.durationMs ??
      (record?.startedAt && record?.finishedAt
        ? record.finishedAt - record.startedAt
        : selectedSummary
          ? runDuration(selectedSummary, clock)
          : undefined));
  const loading = Boolean(selectedId && !record && !loadError);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--line)] px-2.5 py-2">
        <IconButton
          label={text.back}
          ripple={false}
          onClick={onBack}
          className="-ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted)] transition-colors hover:bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))] hover:text-[var(--brass)] focus:outline-none focus-visible:text-[var(--brass)]"
        >
          <ChevronLeft size={16} />
        </IconButton>
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[var(--text)]">{job.name}</span>
      </div>

      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(140px,42%)_minmax(0,1fr)]">
        <section aria-label={text.runHistory} className="flex min-h-0 min-w-0 flex-col border-r border-[var(--line)]">
          <div className="flex shrink-0 items-center justify-between gap-1 border-b border-[var(--line)] px-2.5 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[12px] font-medium text-[var(--text)]">{text.runHistory}</span>
              <span className={chipCls}>{runs.length}</span>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] text-[var(--muted)]">
              <Clock size={11} aria-hidden />
              {formatRunDuration(totalDurationMs)}
            </span>
          </div>
          <OverlayScrollArea wrapperClassName="min-h-0 flex-1">
            <div className="flex flex-col gap-1 p-2">
              {runs.length === 0 ? (
                <p className="m-0 px-1 py-4 text-center text-[11.5px] text-[var(--muted)]">{text.noRuns}</p>
              ) : (
                runs.map((run) => {
                  const meta = runStatusMeta(run, text);
                  const StatusIcon = meta.icon;
                  const selected = run.id === selectedId;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      onClick={() => setSelectedRunId(run.id)}
                      className={`flex w-full min-w-0 flex-col gap-0.5 rounded-lg border px-2 py-1.5 text-left transition-colors focus:outline-none focus-visible:border-[var(--brass)] ${
                        selected
                          ? "border-[color-mix(in_oklab,var(--brass)_50%,var(--line))] bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))]"
                          : "border-[var(--line)] bg-[var(--panel-2)] hover:border-[color-mix(in_oklab,var(--brass)_35%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_5%,var(--panel))]"
                      }`}
                    >
                      <span className={`inline-flex min-w-0 items-center gap-1 text-[11px] font-medium ${meta.cls}`}>
                        <StatusIcon size={12} className={`shrink-0 ${run.running ? "animate-spin" : ""}`} />
                        <span className="truncate">{meta.label}</span>
                      </span>
                      <span className="truncate text-[10px] text-[var(--muted)]">
                        {formatAutomationTime(run.startedAt || run.at, locale)}
                      </span>
                      <span className="truncate text-[10px] text-[var(--muted)]">
                        {formatRunDuration(runDuration(run, clock))}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </OverlayScrollArea>
        </section>

        <section aria-label={text.runDetail} className="flex min-h-0 min-w-0 flex-col">
          {selectedId ? (
            <div className="flex shrink-0 items-start justify-between gap-2 border-b border-[var(--line)] px-3 py-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {selectedSummary ? (
                  <>
                    <span className={`inline-flex items-center gap-1 text-[11.5px] font-medium ${displayMeta.cls}`}>
                      <DisplayIcon size={12} className={active ? "animate-spin" : ""} />
                      {displayMeta.label}
                    </span>
                    <span className={chipCls}>
                      {triggerLabel(displayRun?.trigger || selectedSummary.trigger, text)}
                    </span>
                    <span className="text-[10.5px] text-[var(--muted)]">
                      {formatAutomationTime(displayStarted, locale)}
                    </span>
                    <span className="text-[10.5px] text-[var(--muted)]">
                      {formatRunDuration(displayDurationMs)}
                    </span>
                  </>
                ) : null}
              </div>
              {active ? (
                <RippleButton
                  hoverBg={false}
                  onClick={() => void stopRun()}
                  disabled={stopping}
                  className={stopBtnCls}
                >
                  {stopping ? <LoaderCircle size={12} className="animate-spin" /> : <Square size={11} />}
                  {t(locale, "stop")}
                </RippleButton>
              ) : null}
            </div>
          ) : null}
          <OverlayScrollArea wrapperClassName="min-h-0 flex-1">
            <div className="flex min-h-full min-w-0 flex-col gap-2.5 px-3 py-3">
              {stopError ? <p className={errorBannerCls}>{stopError}</p> : null}
              {!selectedId ? (
                <p className="m-auto text-[11.5px] text-[var(--muted)]">{text.noRuns}</p>
              ) : loading ? (
                <p className="m-0 flex items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
                  <LoaderCircle size={13} className="animate-spin" />
                  {text.loading}
                </p>
              ) : loadError ? (
                <p className={errorBannerCls}>{loadError}</p>
              ) : (
                <>
                  {active ? (
                    <p className="m-0 flex items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
                      <LoaderCircle size={13} className="animate-spin" />
                      {text.runRunning}
                    </p>
                  ) : null}
                  {record?.error ? (
                    <section className="flex flex-col gap-1">
                      <h3 className="m-0 text-[11.5px] font-medium text-[var(--bad)]">{text.runError}</h3>
                      <p className={errorBannerCls}>
                        {localizeAutomationError(record.error, locale) ?? record.error}
                      </p>
                    </section>
                  ) : null}
                  {record?.finalText ? (
                    <section className="flex min-w-0 flex-col gap-1.5">
                      <h3 className="m-0 text-[11.5px] font-medium text-[var(--text)]">{text.runResult}</h3>
                      <div className="min-w-0 rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-3 py-2.5">
                        <Markdown variant="doc" text={record.finalText} />
                      </div>
                    </section>
                  ) : null}
                  {!active && record && !record.error && !record.finalText ? (
                    <p className="m-0 text-[11.5px] text-[var(--muted)]">{text.noResult}</p>
                  ) : null}
                </>
              )}
            </div>
          </OverlayScrollArea>
        </section>
      </div>
    </div>
  );
}
