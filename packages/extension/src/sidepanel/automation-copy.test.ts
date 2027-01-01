import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_REGULAR_SCHEDULE,
  buildRegularCron,
  describeCron,
  describeRegularSchedule,
  isOnceExpired,
  localizeAutomationError,
  parseRegularCron,
  validateCronExpression,
  validateEditorTitle,
} from "./automation-copy.ts";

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


describe("cron expression helpers", () => {
  it("validates standard 5-field cron syntax like the host parser", () => {
    assert.equal(validateCronExpression(" 0   9 * * * "), "0 9 * * *");
    assert.equal(validateCronExpression("*/15 * * * *"), "*/15 * * * *");
    assert.equal(validateCronExpression("0 9 * * 1-5"), "0 9 * * 1-5");
    assert.equal(validateCronExpression("0 9 * JAN MON"), "0 9 * JAN MON");
    assert.equal(validateCronExpression("5,10-20/2 * * * *"), "5,10-20/2 * * * *");
    assert.equal(validateCronExpression("0 9 * * 7"), "0 9 * * 7");
  });

  it("rejects invalid or unsupported expressions", () => {
    for (const cron of [
      "",
      "0 9 * *",
      "0 9 * * * *",
      "70 9 * * *",
      "0 24 * * *",
      "0 9 L * *",
      "0 9 ? * *",
      "0 9 * * 8",
      "0 9 * * 1#2",
      "*/0 * * * *",
      "5-3 * * * *",
      "0 9 * JANUARY *",
    ]) {
      assert.equal(validateCronExpression(cron), null, cron);
    }
  });

  it("describes valid cron expressions in natural language", () => {
    assert.equal(describeCron("0 9 * * *", "en"), "Every day at 09:00");
    assert.equal(describeCron("0 9 * * *", "zh"), "每天 09:00 执行");
    assert.equal(describeCron("*/15 * * * *", "en"), "Every 15 minutes");
    assert.equal(describeCron("*/15 * * * *", "zh"), "每隔 15 分钟执行一次");
    assert.equal(describeCron("0 */2 * * *", "en"), "Every 2 hours");
    assert.equal(describeCron("0 */2 * * *", "zh"), "每隔 2 小时执行一次");
    assert.equal(describeCron("0 8 * * 1", "en"), "Every Monday at 08:00");
    assert.equal(describeCron("0 8 * * 1", "zh"), "每周一 08:00 执行");
    assert.equal(describeCron("0 8 * * 1-5", "en"), "Every Monday through Friday at 08:00");
    assert.equal(describeCron("0 8 * * 1-5", "zh"), "每周一至周五 08:00 执行");
    assert.equal(describeCron("5 10 15 * *", "en"), "Monthly on day 15 at 10:05");
    assert.equal(describeCron("5 10 15 * *", "zh"), "每月 15 日 10:05 执行");
    assert.equal(describeCron("0 9 1,15 * *", "en"), "Monthly on days 1, 15 at 09:00");
    assert.equal(describeCron("0 9 1,15 * *", "zh"), "每月 1、15 日 09:00 执行");
    assert.equal(describeCron("0 9 * * MON-FRI", "en"), "Every Monday through Friday at 09:00");
    assert.equal(describeCron("0 9 * * MON-FRI", "zh"), "每周一至周五 09:00 执行");
    assert.equal(describeCron("bad", "en"), "bad");
  });

  it("describes named fields, month filters, OR days, steps and multiple times", () => {
    const cases: Array<[string, string, string]> = [
      ["0 9 1 JAN *", "At 09:00 on day 1 in January", "在1月每月 1 日 09:00 执行"],
      ["0 9 1 * 1", "At 09:00 on day 1 or Monday", "每月 1 日或每周一 09:00 执行"],
      ["0 9 1,15 * 1-5", "At 09:00 on days 1, 15 or Monday through Friday", "每月 1、15 日或每周一至周五 09:00 执行"],
      ["0 9 * JAN MON", "At 09:00 on Monday in January", "在1月每周一 09:00 执行"],
      ["0 9 * JAN-MAR 1-5/2", "At 09:00 on Monday, Wednesday, Friday in January through March", "在1月至3月每周一、周三、周五 09:00 执行"],
      ["0 9 * * 7", "Every Sunday at 09:00", "每周日 09:00 执行"],
      ["0 9 * * 1,3,5", "Every Monday, Wednesday, Friday at 09:00", "每周一、周三、周五 09:00 执行"],
      ["*/15 * * * MON-FRI", "Every 15 minutes on Monday through Friday", "每周一至周五，每隔 15 分钟执行"],
      ["5,35 * * * *", "Every hour at minute 5, 35", "每小时 5、35 分"],
      ["30 */2 * * *", "Every 2 hours at minute 30", "每隔 2 小时 30 分"],
      ["0 9,18 * * *", "At 09:00, 18:00 every day", "每天 09:00、18:00 执行"],
      ["0 */2 * * MON", "Every 2 hours on Monday", "每周一，每隔 2 小时执行"],
      ["0 9 1-5 * *", "Monthly on days 1 through 5 at 09:00", "每月 1至5 日 09:00 执行"],
      ["*/15 9-17 * * *", "Custom schedule: */15 9-17 * * *", "自定义周期：*/15 9-17 * * *"],
      ["0 9 */1 * *", "Every day at 09:00", "每天 09:00 执行"],
      ["0 9 * */1 *", "Every day at 09:00", "每天 09:00 执行"],
      ["0 9 * * */1", "Every day at 09:00", "每天 09:00 执行"],
      ["0 9 */1 * 1", "Every day at 09:00", "每天 09:00 执行"],
      ["0 9 1-31 * *", "Every day at 09:00", "每天 09:00 执行"],
      ["0 9 * * 0-6", "Every day at 09:00", "每天 09:00 执行"],
      ["0 9 1 */1 *", "Monthly on day 1 at 09:00", "每月 1 日 09:00 执行"],
      ["0 9 * */1 1", "Every Monday at 09:00", "每周一 09:00 执行"],
      ["0-59 * * * *", "Every minute", "每分钟执行一次"],
      ["0 0-23 * * *", "Every hour", "每小时执行一次"],
      ["0 9 */2 * *", "Custom schedule: 0 9 */2 * *", "自定义周期：0 9 */2 * *"],
    ];
    for (const [cron, en, zh] of cases) {
      assert.equal(describeCron(cron, "en"), en, cron);
      assert.equal(describeCron(cron, "zh"), zh, cron);
    }
  });
});

describe("regular schedule helpers", () => {
  it("builds and parses every regular frequency", () => {
    const cases = [
      { frequency: "minutes", interval: 15, hour: 9, minute: 0, weekday: 1, monthDay: 1, cron: "*/15 * * * *" },
      { frequency: "hours", interval: 2, hour: 9, minute: 0, weekday: 1, monthDay: 1, cron: "0 */2 * * *" },
      { frequency: "daily", interval: 15, hour: 9, minute: 30, weekday: 1, monthDay: 1, cron: "30 9 * * *" },
      { frequency: "weekly", interval: 15, hour: 8, minute: 0, weekday: 0, monthDay: 1, cron: "0 8 * * 0" },
      { frequency: "monthly", interval: 15, hour: 10, minute: 5, weekday: 1, monthDay: 15, cron: "5 10 15 * *" },
    ] as const;
    for (const item of cases) {
      const { cron, ...values } = item;
      const schedule = { ...DEFAULT_REGULAR_SCHEDULE, ...values };
      assert.equal(buildRegularCron(schedule), cron);
      assert.deepEqual(parseRegularCron(cron), schedule);
    }
    assert.equal(buildRegularCron({ ...DEFAULT_REGULAR_SCHEDULE, frequency: "minutes", interval: 1 }), "* * * * *");
    assert.equal(buildRegularCron({ ...DEFAULT_REGULAR_SCHEDULE, frequency: "hours", interval: 1 }), "0 * * * *");
    assert.deepEqual(parseRegularCron("* * * * *"), {
      ...DEFAULT_REGULAR_SCHEDULE,
      frequency: "minutes",
      interval: 1,
    });
    assert.equal(parseRegularCron("0 9 * * MON-FRI"), null);
    assert.equal(parseRegularCron("bad"), null);
  });

  it("describes regular presets the same way as the cron input", () => {
    const schedule = { ...DEFAULT_REGULAR_SCHEDULE, frequency: "daily" as const, hour: 9, minute: 0 };
    assert.equal(describeRegularSchedule(schedule, "zh"), "每天 09:00 执行");
    assert.equal(describeRegularSchedule(schedule, "en"), "Every day at 09:00");
  });
});

describe("validateEditorTitle", () => {
  it("validates quick command and scheduled task titles", () => {
    assert.equal(validateEditorTitle("static", "", "en"), undefined);
    assert.equal(validateEditorTitle("quick", "deploy app", "zh"), "名称须为单个词，不能包含空格或 #");
    assert.equal(validateEditorTitle("quick", "#deploy", "en"), "Name must be a single word without spaces or #");
    assert.equal(validateEditorTitle("quick", "", "zh"), "请填写名称");
    assert.equal(validateEditorTitle("quick", "a".repeat(65), "zh"), "名称过长（最多 64 个字符）");
    assert.equal(validateEditorTitle("cron", "a".repeat(121), "en"), "Name is too long (max 120)");
    assert.equal(validateEditorTitle("cron", "每日巡检", "zh"), undefined);
  });
});
