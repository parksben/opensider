import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runningAutomationCount } from "./automation-running.ts";

describe("runningAutomationCount", () => {
  it("counts jobs with active run summaries and falls back to lastRunStatus", () => {
    assert.equal(runningAutomationCount(undefined), 0);
    assert.equal(runningAutomationCount([]), 0);
    assert.equal(
      runningAutomationCount([
        { runs: [{ running: true }, { running: false }], lastRunStatus: "running" },
        { runs: [], lastRunStatus: "ok" },
      ]),
      1,
    );
    assert.equal(
      runningAutomationCount([
        { runs: [{ running: true }] },
        { runs: [{ running: true }] },
        { lastRunStatus: "running" },
      ]),
      3,
    );
    assert.equal(runningAutomationCount([{ runs: [], lastRunStatus: "running" }]), 1);
    assert.equal(runningAutomationCount([{ runs: [], lastRunStatus: "ok" }]), 0);
  });
});
