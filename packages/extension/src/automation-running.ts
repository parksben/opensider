import type { AutomationCronJob } from "@shared";

type RunningState = Pick<AutomationCronJob, "runs" | "lastRunStatus">;

/**
 * Count scheduled-task runs that are currently in flight. A job's run summary is
 * authoritative; `lastRunStatus === "running"` covers the brief window before a run
 * summary is visible. Per-job locking means a job normally contributes at most one.
 */
export function runningAutomationCount(crons: ReadonlyArray<RunningState> | undefined): number {
  let total = 0;
  for (const job of crons ?? []) {
    const active = (job.runs ?? []).filter((run) => run.running).length;
    if (active > 0) total += active;
    else if (job.lastRunStatus === "running") total += 1;
  }
  return total;
}
