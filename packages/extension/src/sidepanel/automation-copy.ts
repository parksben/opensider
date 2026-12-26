import cronstrue from "cronstrue/i18n";
import type { Locale } from "./i18n";

const COPY = {
  en: {
    cronsTitle: "Scheduled tasks",
    quicksTitle: "Quick commands",
    newTask: "New",
    emptyCrons: "No scheduled tasks yet",
    emptyCronsHint: "Create a scheduled task and the OS will launch the Agent on time, even when OpenSider is closed.",
    emptyQuicks: "No quick commands yet",
    emptyQuicksHint: "Save reusable prompts, then insert them with # in the composer.",
    enabled: "Enabled",
    disabled: "Disabled",
    nextRun: "Next run",
    lastRun: "Last run",
    never: "Not scheduled",
    noRuns: "No runs yet",
    quickHint: "Type # in the composer",
    offline: "OpenSider host is not connected",
    create: "Create",
    save: "Save",
    saving: "Saving...",
    saved: "Saved",
    delete: "Delete",
    deleteConfirm: "Delete this item? This cannot be undone.",
    confirmDelete: "Delete",
    cancel: "Cancel",
    runNow: "Run now",
    running: "Running...",
    runNowSent: "Run started",
    name: "Name",
    enabledField: "Enabled",
    schedule: "Schedule",
    scheduleRecurring: "Recurring",
    scheduleOnce: "One-time",
    presetDaily: "Every day",
    presetWeekly: "Every week",
    presetMonthly: "Every month",
    presetMinutes: "Every N minutes",
    presetHours: "Every N hours",
    presetCustom: "Custom cron",
    everyMinutesLabel: "Interval (minutes)",
    everyHoursLabel: "Interval (hours)",
    weekday: "Weekday",
    monthDay: "Day of month",
    time: "Time",
    cronExpression: "Cron expression (5 fields)",
    onceAt: "Date and time",
    prompt: "Task prompt",
    promptPlaceholder: "What should the Agent do when this task runs?",
    agent: "Agent",
    model: "Model",
    modelDefault: "Agent default",
    workspace: "Workspace",
    providerRequired: "Choose an Agent",
    promptRequired: "Enter a task prompt",
    nameRequired: "Enter a name",
    invalidCron: "Enter a valid 5-field cron expression",
    invalidTime: "Choose a future date and time",
    fullscreenEdit: "Fullscreen edit",
    fullscreenHintPage: "Continue editing in the page on the left",
    fullscreenHintEditor: "Continue editing in the editor on the left",
    exitFullscreen: "Exit fullscreen",
    unsavedChangesTitle: "Unsaved changes",
    unsavedChangesMessage: "Save your changes before exiting fullscreen?",
    saveAndExit: "Save & exit",
    discardAndExit: "Discard & exit",
    editorNoChanges: "No changes",
    editorUnsaved: "Unsaved",
    editorSaved: "Saved",
    editorLastSaved: "Last saved {time}",
    editorNotSavedYet: "Not saved yet",
    undo: "Undo",
    redo: "Redo",
    dateTimePlaceholder: "Select date and time",
    previousMonth: "Previous month",
    nextMonth: "Next month",
    selectTime: "Select time",
    close: "Close",
    quickName: "Name",
    quickContent: "Command content",
    quickContentPlaceholder: "The reusable instruction sent to the Agent",
    quickTriggerHint: "Inserted in the composer as a # chip; text typed after the chip is passed as its arguments.",
    quickInvalidName: "Name must be a single word without spaces or #",
    runHistory: "Run history",
    runDetail: "Run detail",
    runResult: "Result",
    runError: "Error",
    runSkipped: "Skipped",
    runSuccess: "Succeeded",
    runFailed: "Failed",
    runRunning: "Running",
    runTriggerSchedule: "Scheduled",
    runTriggerManual: "Manual",
    runTriggerCatchup: "Catch-up",
    loading: "Loading...",
    notFound: "Not found",
    deleted: "Deleted",
    edit: "Edit",
    back: "Back",
    noResult: "No result",
    deleteCronMessage: "Delete this scheduled task? All run history and the task's session context will be permanently removed.",
    deleteQuickMessage: "Delete this quick command? This cannot be undone.",
    backToTasks: "Back",
    confirmUnsafe: "Scheduled runs are unattended and use the Allow all policy.",
    quickCommands: "Quick commands",
    noQuickCommands: "No quick commands",
    noQuickCommandsHint: "Create one in the Quick commands list.",
    scheduleInvalid: "This schedule cannot be registered on this OS",
    savedRunQueued: "Task started",
    expired: "Expired",
    errorExpiredOnce: "This one-time task has expired. Edit its time to schedule it again.",
    errorTimeRequired: "Choose a time for this one-time task",
    errorTaskNotFound: "Scheduled task not found",
    errorQuickNotFound: "Quick command not found",
    errorNameTooLong: "Name is too long (max {n})",
    errorQuickDuplicate: "A quick command with this name already exists",
    errorQuickNameHash: "Name must not start with #",
    errorQuickContentRequired: "Enter command content",
    errorInvalidScheduleKind: "Invalid schedule type",
    errorExecutionTimeout: "Execution timed out",
    errorRunInterrupted: "Run interrupted",
    errorPreviousRun: "The previous run is still in progress",
    errorMissingPayload: "Missing request data",
    errorRequestTimeout: "Request timed out",
    errorAgentMissing: "The selected Agent is not available on this machine",
    weeks: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    statusOk: "OK",
    statusFailed: "Failed",
    statusRunning: "Running",
    statusDisabled: "Disabled",
    historyChars: "Context usage",
    memory: "Task memory",
    memoryEmpty: "Compacted context will appear here after enough runs.",
  },
  zh: {
    cronsTitle: "定时任务",
    quicksTitle: "快捷指令",
    newTask: "新建",
    emptyCrons: "暂无定时任务",
    emptyCronsHint: "创建定时任务后，由操作系统按时拉起 Agent 执行，关闭 OpenSider 也能运行。",
    emptyQuicks: "暂无快捷指令",
    emptyQuicksHint: "保存常用提示词，在输入框中输入 # 即可快速应用。",
    enabled: "已启用",
    disabled: "已停用",
    nextRun: "下次执行",
    lastRun: "上次执行",
    never: "未安排",
    noRuns: "暂无执行记录",
    quickHint: "在输入框中输入 # 使用",
    offline: "OpenSider 宿主未连接",
    create: "创建",
    save: "保存",
    saving: "保存中...",
    saved: "已保存",
    delete: "删除",
    deleteConfirm: "确认删除？删除后不可恢复。",
    confirmDelete: "确认删除",
    cancel: "取消",
    runNow: "立即运行",
    running: "运行中...",
    runNowSent: "已开始运行",
    name: "名称",
    enabledField: "启用",
    schedule: "调度",
    scheduleRecurring: "周期执行",
    scheduleOnce: "一次性",
    presetDaily: "每天",
    presetWeekly: "每周",
    presetMonthly: "每月",
    presetMinutes: "每隔 N 分钟",
    presetHours: "每隔 N 小时",
    presetCustom: "自定义 cron",
    everyMinutesLabel: "间隔（分钟）",
    everyHoursLabel: "间隔（小时）",
    weekday: "星期",
    monthDay: "每月日期",
    time: "时间",
    cronExpression: "Cron 表达式（5 段）",
    onceAt: "执行时间",
    prompt: "任务内容",
    promptPlaceholder: "到点时 Agent 需要完成什么任务？",
    agent: "Agent",
    model: "模型",
    modelDefault: "Agent 默认模型",
    workspace: "工作区",
    providerRequired: "请选择 Agent",
    promptRequired: "请填写任务内容",
    nameRequired: "请填写名称",
    invalidCron: "请输入有效的 5 段 cron 表达式",
    invalidTime: "请选择未来的时间",
    fullscreenEdit: "全屏编辑",
    fullscreenHintPage: "请在左侧页面中编辑内容",
    fullscreenHintEditor: "请在左侧编辑器中编辑内容",
    exitFullscreen: "退出全屏",
    unsavedChangesTitle: "未保存的修改",
    unsavedChangesMessage: "是否在退出全屏前保存当前内容？",
    saveAndExit: "保存并退出",
    discardAndExit: "丢弃并退出",
    editorNoChanges: "未修改",
    editorUnsaved: "未保存",
    editorSaved: "已保存",
    editorLastSaved: "最近保存 {time}",
    editorNotSavedYet: "尚未保存",
    undo: "撤销",
    redo: "重做",
    dateTimePlaceholder: "选择日期和时间",
    previousMonth: "上个月",
    nextMonth: "下个月",
    selectTime: "选择时间",
    close: "关闭",
    quickName: "名称",
    quickContent: "指令内容",
    quickContentPlaceholder: "发送给 Agent 的可复用指令正文",
    quickTriggerHint: "在输入框中以 # 芯片显示；芯片后输入的文字会作为入参一起发送。",
    quickInvalidName: "名称须为单个词，不能包含空格或 #",
    runHistory: "执行记录",
    runDetail: "执行详情",
    runResult: "结果",
    runError: "错误",
    runSkipped: "已跳过",
    runSuccess: "成功",
    runFailed: "失败",
    runRunning: "运行中",
    runTriggerSchedule: "定时触发",
    runTriggerManual: "手动运行",
    runTriggerCatchup: "启动补跑",
    loading: "加载中...",
    notFound: "未找到",
    deleted: "已删除",
    edit: "编辑",
    back: "返回",
    noResult: "暂无结果",
    deleteCronMessage: "删除该定时任务？所有历史执行记录和任务会话上下文将一并永久删除，无法恢复。",
    deleteQuickMessage: "删除该快捷指令？删除后无法恢复。",
    backToTasks: "返回",
    confirmUnsafe: "定时任务无人值守执行，权限固定为「允许一切操作」。",
    quickCommands: "快捷指令",
    noQuickCommands: "暂无快捷指令",
    noQuickCommandsHint: "可在右侧「快捷指令」列表中创建。",
    scheduleInvalid: "当前系统无法注册该调度表达式",
    savedRunQueued: "已开始运行",
    expired: "已过期",
    errorExpiredOnce: "该一次性任务已过期，请修改执行时间",
    errorTimeRequired: "请选择一次性任务的执行时间",
    errorTaskNotFound: "未找到该定时任务",
    errorQuickNotFound: "未找到该快捷指令",
    errorNameTooLong: "名称过长（最多 {n} 个字符）",
    errorQuickDuplicate: "已存在同名快捷指令",
    errorQuickNameHash: "名称不能以 # 开头",
    errorQuickContentRequired: "请填写指令内容",
    errorInvalidScheduleKind: "无效的调度类型",
    errorExecutionTimeout: "执行超时",
    errorRunInterrupted: "执行中断",
    errorPreviousRun: "上一次执行尚未结束",
    errorMissingPayload: "请求数据缺失",
    errorRequestTimeout: "请求超时",
    errorAgentMissing: "所选 Agent 在本机不可用",
    weeks: ["周日", "周一", "周二", "周三", "周四", "周五", "周六"],
    statusOk: "成功",
    statusFailed: "失败",
    statusRunning: "运行中",
    statusDisabled: "已停用",
    historyChars: "上下文用量",
    memory: "任务记忆",
    memoryEmpty: "执行足够多次后，这里会出现自动压缩的任务记忆。",
  },
} as const;

export type AutomationText = (typeof COPY)["en"] | (typeof COPY)["zh"];

export function automationText(locale: Locale): AutomationText {
  return COPY[locale] ?? COPY.en;
}

export function formatAutomationTime(ms: number | undefined, locale: Locale): string {
  if (!ms) return automationText(locale).never;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return automationText(locale).never;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const MONTH_NAMES: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const WEEKDAY_NAMES: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

function parseCronAtom(raw: string, names?: Record<string, number>): number | null {
  const lower = raw.trim().toLowerCase();
  if (names && Object.prototype.hasOwnProperty.call(names, lower)) return names[lower];
  if (!/^[+-]?\d+$/.test(lower)) return null;
  const value = Number(lower);
  return Number.isFinite(value) ? value : null;
}

function parseCronField(field: string, min: number, max: number, names?: Record<string, number>): boolean {
  if (!field) return false;
  let matched = false;
  for (const part of field.split(",")) {
    if (!part) return false;
    let base = part;
    let step = 1;
    const slash = part.indexOf("/");
    if (slash >= 0) {
      base = part.slice(0, slash);
      const rawStep = part.slice(slash + 1);
      if (!/^\d+$/.test(rawStep)) return false;
      step = Number(rawStep);
      if (!Number.isSafeInteger(step) || step <= 0) return false;
    }
    if (!base) return false;
    let start: number;
    let end: number;
    if (base === "*") {
      start = min;
      end = max;
    } else if (base.includes("-")) {
      const bounds = base.split("-");
      if (bounds.length !== 2) return false;
      const a = parseCronAtom(bounds[0], names);
      const b = parseCronAtom(bounds[1], names);
      if (a === null || b === null || a < min || b > max || a > b) return false;
      start = a;
      end = b;
    } else {
      const value = parseCronAtom(base, names);
      if (value === null || value < min || value > max) return false;
      start = value;
      end = slash >= 0 ? max : value;
    }
    if (start <= end) matched = true;
  }
  return matched;
}

/**
 * Validate a 5-field cron expression with the same grammar as the Go parser in
 * internal/automation/cron.go. cronstrue intentionally accepts richer syntax (L, 6 fields),
 * so it is used only for the human-readable description after this gate.
 */
export function validateCronExpression(cron: string | undefined): string | null {
  const fields = (cron ?? "").trim().split(/\s+/);
  if (fields.length !== 5 || fields.some((field) => !field)) return null;
  const checks: Array<[string, number, number, Record<string, number>?]> = [
    [fields[0], 0, 59],
    [fields[1], 0, 23],
    [fields[2], 1, 31],
    [fields[3], 1, 12, MONTH_NAMES],
    [fields[4], 0, 7, WEEKDAY_NAMES],
  ];
  for (const [field, min, max, names] of checks) {
    if (!parseCronField(field, min, max, names)) return null;
  }
  return fields.join(" ");
}

export function describeCron(cron: string | undefined, locale: Locale): string {
  const text = automationText(locale);
  const normalized = validateCronExpression(cron);
  if (!normalized) return (cron ?? "").trim() || text.never;
  try {
    return cronstrue.toString(normalized, {
      locale: locale === "zh" ? "zh_CN" : "en",
      use24HourTimeFormat: true,
      throwExceptionOnParseError: true,
    });
  } catch {
    return normalized;
  }
}

export type OnceExpiryInput = {
  scheduleKind?: string;
  runAt?: number;
  enabled?: boolean;
  lastRunStatus?: string;
  runs?: Array<{ running?: boolean }>;
};

/** A disabled one-time task is expired once its scheduled moment has passed without a running or successful run. */
export function isOnceExpired(job: OnceExpiryInput, now = Date.now()): boolean {
  if (job.scheduleKind !== "once") return false;
  if (job.enabled === true) return false;
  if (!job.runAt || job.runAt > now) return false;
  if (job.lastRunStatus === "running" || job.lastRunStatus === "ok") return false;
  if (job.runs?.some((run) => run.running)) return false;
  return true;
}

/** Map the host's fixed automation errors to localized copy; unknown messages fall back to raw text. */
export function localizeAutomationError(raw: string | undefined, locale: Locale): string | undefined {
  const message = (raw ?? "").trim();
  if (!message) return undefined;
  const text = automationText(locale);
  const lower = message.toLowerCase();
  if (lower === "one-time time must be in the future") return text.errorExpiredOnce;
  if (lower === "one-time time is required" || lower === "empty one-time schedule") return text.errorTimeRequired;
  if (lower === "invalid one-time time" || lower.startsWith("invalid one-time time ")) return text.invalidTime;
  if (lower === "scheduled task not found") return text.errorTaskNotFound;
  if (lower === "quick command not found") return text.errorQuickNotFound;
  if (lower === "name is required") return text.nameRequired;
  if (lower === "prompt is required") return text.promptRequired;
  if (lower === "agent is required") return text.providerRequired;
  if (lower.startsWith("name is too long")) {
    const match = /\(max (\d+)\)/.exec(lower);
    return text.errorNameTooLong.replace("{n}", match?.[1] ?? "");
  }
  if (lower === "name must not start with #") return text.errorQuickNameHash;
  if (lower === "name must be a single word without spaces or #") return text.quickInvalidName;
  if (lower === "content is required") return text.errorQuickContentRequired;
  if (lower.startsWith("a quick command named")) return text.errorQuickDuplicate;
  if (lower === "invalid schedule kind") return text.errorInvalidScheduleKind;
  if (lower === "execution timed out") return text.errorExecutionTimeout;
  if (lower === "run interrupted") return text.errorRunInterrupted;
  if (lower === "the previous run is still in progress") return text.errorPreviousRun;
  if (lower === "missing payload" || lower === "missing job id") return text.errorMissingPayload;
  if (lower === "timed out") return text.errorRequestTimeout;
  if (lower.startsWith("could not find an acp cli")) return text.errorAgentMissing;
  if (
    lower.startsWith("cron expression must have") ||
    /^(minute|hour|day of month|month|day of week):/.test(lower) ||
    lower === "empty field" ||
    lower === "empty list item" ||
    lower.startsWith("invalid step") ||
    lower.startsWith("invalid range") ||
    lower.startsWith("invalid value") ||
    lower === "field matches nothing" ||
    lower.startsWith("invalid atom")
  ) {
    return text.invalidCron;
  }
  if (
    lower.includes("too complex to register") ||
    lower === "schedule has no runnable entries" ||
    lower === "could not compute the next run" ||
    lower.startsWith("monthly wildcard-day cron is not supported") ||
    lower.startsWith("one-time tasks need systemd user timers") ||
    lower === "os-level scheduling is not supported on this platform" ||
    lower.startsWith("launchctl bootstrap failed") ||
    lower.startsWith("crontab install failed") ||
    (lower.startsWith("systemctl ") && lower.includes(" failed")) ||
    lower.startsWith("schtasks create failed")
  ) {
    return text.scheduleInvalid;
  }
  return message;
}
