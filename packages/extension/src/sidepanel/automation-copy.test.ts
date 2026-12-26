import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isOnceExpired, localizeAutomationError } from "./automation-copy.ts";

describe("isOnceExpired", () => {
  const now = Date.UTC(2026, 11, 26, 12, 0, 0);

  it("only treats past one-time tasks without an active or successful run as expired", () => {
    assert.equal(isOnceExpired({ scheduleKind: "cron", runAt: now - 1000 }, now), false);
    assert.equal(isOnceExpired({ scheduleKind: "once", runAt: now + 1000 }, now), false);
    assert.equal(isOnceExpired({ scheduleKind: "once", runAt: now - 1000, enabled: true }, now), false);
    assert.equal(isOnceExpired({ scheduleKind: "once", runAt: now - 1000, lastRunStatus: "running" }, now), false);
    assert.equal(
      isOnceExpired({ scheduleKind: "once", runAt: now - 1000, runs: [{ running: true }] }, now),
      false,
    );
    assert.equal(isOnceExpired({ scheduleKind: "once", runAt: now - 1000, lastRunStatus: "ok" }, now), false);
    assert.equal(isOnceExpired({ scheduleKind: "once", runAt: now - 1000 }, now), true);
    assert.equal(isOnceExpired({ scheduleKind: "once", runAt: now - 1000, lastRunStatus: "failed" }, now), true);
  });
});

describe("localizeAutomationError", () => {
  it("maps the expired one-time enable error into Chinese and English", () => {
    assert.equal(
      localizeAutomationError("one-time time must be in the future", "zh"),
      "该一次性任务已过期，请修改执行时间",
    );
    assert.equal(
      localizeAutomationError("one-time time must be in the future", "en"),
      "This one-time task has expired. Edit its time to schedule it again.",
    );
  });

  it("maps validation, scheduler, and runtime errors", () => {
    assert.equal(localizeAutomationError("name is too long (max 120)", "zh"), "名称过长（最多 120 个字符）");
    assert.equal(localizeAutomationError("scheduled task not found", "zh"), "未找到该定时任务");
    assert.equal(localizeAutomationError("a quick command named \"x\" already exists", "en"), "A quick command with this name already exists");
    assert.equal(
      localizeAutomationError("cron expression is too complex to register with launchd; simplify it", "zh"),
      "当前系统无法注册该调度表达式",
    );
    assert.equal(localizeAutomationError("minute: invalid value \"70\"", "en"), "Enter a valid 5-field cron expression");
    assert.equal(localizeAutomationError("execution timed out", "zh"), "执行超时");
    assert.equal(localizeAutomationError("timed out", "zh"), "请求超时");
  });

  it("keeps unknown errors and empty values as-is", () => {
    assert.equal(localizeAutomationError("some unexpected failure", "zh"), "some unexpected failure");
    assert.equal(localizeAutomationError("", "zh"), undefined);
    assert.equal(localizeAutomationError(undefined, "en"), undefined);
  });
});
