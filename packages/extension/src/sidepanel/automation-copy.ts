import type { Locale } from "./i18n";
import type { EditorTitleMode } from "./editor-session";

const COPY = {
  en: {
    cronsTitle: "Scheduled tasks",
    quicksTitle: "Quick commands",
    newTask: "New",
    filterByName: "Filter by name...",
    emptyCrons: "No scheduled tasks yet",
    emptyCronsHint: "Create a scheduled task and the OS will launch the Agent on time, even when OpenSider is closed.",
    emptyQuicks: "No quick commands yet",
    emptyQuicksHint: "Save reusable prompts, then insert them with # in the composer.",
    enabled: "Enabled",
    disabled: "Disabled",
    nextRun: "Next run",
    lastRun: "Last run",
    lastUsed: "Last used",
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
    runNowConfirmTitle: "Run this scheduled task now?",
    runNowConfirmDetail: "\"{name}\" will run immediately; its schedule will not change.",
    running: "Running...",
    runNowSent: "Run started",
    name: "Name",
    enabledField: "Enabled",
    schedule: "Schedule",
    scheduleRecurring: "Recurring",
    scheduleOnce: "One-time",
    time: "Time",
    cronExpression: "Cron expression (5 fields)",
    scheduleModeRegular: "Regular",
    scheduleModeCron: "Cron expression",
    frequency: "Repeat",
    frequencyMinutes: "Every N minutes",
    frequencyHours: "Every N hours",
    frequencyDaily: "Daily",
    frequencyWeekly: "Weekly",
    frequencyMonthly: "Monthly",
    interval: "Interval",
    weekday: "Weekday",
    monthDay: "Day of month",
    cronEveryMinute: "Every minute",
    cronEveryMinutes: "Every {n} minutes",
    cronEveryHour: "Every hour",
    cronEveryHours: "Every {n} hours",
    cronDailyAt: "Every day at {time}",
    cronWeeklyAt: "Every {days} at {time}",
    cronMonthlyAt: "Monthly on day {day} at {time}",
    cronMonthlyDaysAt: "Monthly on days {days} at {time}",
    cronCustom: "Custom schedule: {cron}",
    cronSentence: "{time} {days}{months}",
    cronCadenceSentence: "{cadence} {days}{months}",
    cronEveryDayScope: "every day",
    cronWeekdayScope: "on {days}",
    cronMonthDayScope: "on day {days}",
    cronMonthDaysScope: "on days {days}",
    cronDayOrWeekdayScope: "on day {monthDays} or {weekdays}",
    cronDaysOrWeekdayScope: "on days {monthDays} or {weekdays}",
    cronInMonthsScope: "in {months}",
    cronAtTimes: "at {times}",
    cronCadenceEveryMinute: "every minute",
    cronCadenceEveryMinutes: "every {n} minutes",
    cronCadenceEveryHour: "every hour",
    cronCadenceEveryHours: "every {n} hours",
    cronHourlyAtMinutes: "every hour at minute {minutes}",
    cronEveryHoursAtMinute: "every {n} hours at minute {minutes}",
    cronRange: "{start} through {end}",
    weeks: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    onceAt: "Date and time",
    prompt: "Task prompt",
    promptPlaceholder: "What should the Agent do when this task runs?",
    agent: "Agent",
    model: "Model",
    messageDelivery: "Message delivery",
    notifyBot: "Bot",
    notifyGroupChats: "Group chats",
    notifyNoGroups: "No group chats available for the bot",
    modelDefault: "Agent default",
    workspace: "Workspace",
    providerRequired: "Choose an Agent",
    promptRequired: "Enter a task prompt",
    nameRequired: "Enter a name",
    cronNamePlaceholder: "Enter a task name",
    quickNamePlaceholder: "Enter a quick command name",
    invalidCron: "Enter a valid 5-field cron expression",
    invalidTime: "Choose a future date and time",
    fullscreenEdit: "Fullscreen edit",
    fullscreenHintPage: "Continue editing in the page on the left. Markdown is supported.",
    fullscreenHintEditor: "Continue editing in the editor on the left. Markdown is supported.",
    exitFullscreen: "Exit fullscreen",
    unsavedChangesTitle: "Unsaved changes",
    unsavedChangesMessage: "Save your changes before exiting fullscreen?",
    discard: "Discard",
    editorNoChanges: "No changes",
    editorUnsaved: "Unsaved changes",
    editorSaved: "Saved",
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
    notFound: "No matching results",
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
    filterByName: "按名称筛选...",
    emptyCrons: "暂无定时任务",
    emptyCronsHint: "创建定时任务后，由操作系统按时拉起 Agent 执行，关闭 OpenSider 也能运行。",
    emptyQuicks: "暂无快捷指令",
    emptyQuicksHint: "保存常用提示词，在输入框中输入 # 即可快速应用。",
    enabled: "已启用",
    disabled: "已停用",
    nextRun: "下次执行",
    lastRun: "上次执行",
    lastUsed: "上次使用",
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
    runNowConfirmTitle: "立即运行该定时任务？",
    runNowConfirmDetail: "将立即执行「{name}」，不会改变原有调度时间。",
    running: "运行中...",
    runNowSent: "已开始运行",
    name: "名称",
    enabledField: "启用",
    schedule: "调度",
    scheduleRecurring: "周期执行",
    scheduleOnce: "一次性",
    time: "时间",
    cronExpression: "Cron 表达式（5 段）",
    scheduleModeRegular: "常规输入",
    scheduleModeCron: "Cron 表达式",
    frequency: "重复频率",
    frequencyMinutes: "每隔 N 分钟",
    frequencyHours: "每隔 N 小时",
    frequencyDaily: "每天",
    frequencyWeekly: "每周",
    frequencyMonthly: "每月",
    interval: "间隔",
    weekday: "星期",
    monthDay: "每月日期",
    cronEveryMinute: "每分钟执行一次",
    cronEveryMinutes: "每隔 {n} 分钟执行一次",
    cronEveryHour: "每小时执行一次",
    cronEveryHours: "每隔 {n} 小时执行一次",
    cronDailyAt: "每天 {time} 执行",
    cronWeeklyAt: "每{days} {time} 执行",
    cronMonthlyAt: "每月 {days} 日 {time} 执行",
    cronMonthlyDaysAt: "每月 {days} 日 {time} 执行",
    cronCustom: "自定义周期：{cron}",
    cronSentence: "{months}{days} {time} 执行",
    cronCadenceSentence: "{months}{days}，{cadence}执行",
    cronEveryDayScope: "每天",
    cronWeekdayScope: "每{days}",
    cronMonthDayScope: "每月 {days} 日",
    cronMonthDaysScope: "每月 {days} 日",
    cronDayOrWeekdayScope: "每月 {monthDays} 日或每{weekdays}",
    cronDaysOrWeekdayScope: "每月 {monthDays} 日或每{weekdays}",
    cronInMonthsScope: "在{months}",
    cronAtTimes: "{times}",
    cronCadenceEveryMinute: "每分钟",
    cronCadenceEveryMinutes: "每隔 {n} 分钟",
    cronCadenceEveryHour: "每小时",
    cronCadenceEveryHours: "每隔 {n} 小时",
    cronHourlyAtMinutes: "每小时 {minutes} 分",
    cronEveryHoursAtMinute: "每隔 {n} 小时 {minutes} 分",
    cronRange: "{start}至{end}",
    weeks: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
    onceAt: "执行时间",
    prompt: "任务内容",
    promptPlaceholder: "到点时 Agent 需要完成什么任务？",
    agent: "Agent",
    model: "模型",
    messageDelivery: "消息推送",
    notifyBot: "机器人",
    notifyGroupChats: "群聊",
    notifyNoGroups: "未找到机器人所在的群聊",
    modelDefault: "Agent 默认模型",
    workspace: "工作区",
    providerRequired: "请选择 Agent",
    promptRequired: "请填写任务内容",
    nameRequired: "请填写名称",
    cronNamePlaceholder: "请输入任务名称",
    quickNamePlaceholder: "请输入快捷指令名称",
    invalidCron: "请输入有效的 5 段 cron 表达式",
    invalidTime: "请选择未来的时间",
    fullscreenEdit: "全屏编辑",
    fullscreenHintPage: "请在左侧页面中编辑内容，支持 Markdown 语法",
    fullscreenHintEditor: "请在左侧编辑器中编辑内容，支持 Markdown 语法",
    exitFullscreen: "退出全屏",
    unsavedChangesTitle: "未保存的修改",
    unsavedChangesMessage: "是否在退出全屏前保存当前内容？",
    discard: "丢弃",
    editorNoChanges: "未修改",
    editorUnsaved: "已修改未保存",
    editorSaved: "已保存",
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
    notFound: "未找到符合条件的内容",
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

type ExpandedCronField = { values: number[]; wildcard: boolean };

function expandCronField(
  field: string,
  min: number,
  max: number,
  names?: Record<string, number>,
): ExpandedCronField | null {
  if (!field) return null;
  const seen = new Set<number>();
  for (const part of field.split(",")) {
    if (!part) return null;
    let base = part;
    let step = 1;
    const slash = part.indexOf("/");
    if (slash >= 0) {
      base = part.slice(0, slash);
      const rawStep = part.slice(slash + 1);
      if (!/^\d+$/.test(rawStep)) return null;
      step = Number(rawStep);
      if (!Number.isSafeInteger(step) || step <= 0) return null;
    }
    if (!base) return null;
    let start: number;
    let end: number;
    if (base === "*") {
      start = min;
      end = max;
    } else if (base.includes("-")) {
      const bounds = base.split("-");
      if (bounds.length !== 2) return null;
      const a = parseCronAtom(bounds[0], names);
      const b = parseCronAtom(bounds[1], names);
      if (a === null || b === null || a < min || b > max || a > b) return null;
      start = a;
      end = b;
    } else {
      const value = parseCronAtom(base, names);
      if (value === null || value < min || value > max) return null;
      start = value;
      end = slash >= 0 ? max : value;
    }
    for (let value = start; value <= end; value += step) seen.add(value);
  }
  if (seen.size === 0) return null;
  return {
    values: [...seen].sort((a, b) => a - b),
    wildcard: field === "*",
  };
}

type ParsedCron = {
  normalized: string;
  fields: string[];
  minutes: ExpandedCronField;
  hours: ExpandedCronField;
  daysOfMonth: ExpandedCronField;
  months: ExpandedCronField;
  weekdays: ExpandedCronField;
};

function parseCronExpression(cron: string | undefined): ParsedCron | null {
  const fields = (cron ?? "").trim().split(/\s+/);
  if (fields.length !== 5 || fields.some((field) => !field)) return null;
  const checks: Array<[string, number, number, Record<string, number>?]> = [
    [fields[0], 0, 59],
    [fields[1], 0, 23],
    [fields[2], 1, 31],
    [fields[3], 1, 12, MONTH_NAMES],
    [fields[4], 0, 7, WEEKDAY_NAMES],
  ];
  const expanded: ExpandedCronField[] = [];
  for (const [field, min, max, names] of checks) {
    const parsed = expandCronField(field, min, max, names);
    if (!parsed) return null;
    expanded.push(parsed);
  }
  const [minutes, hours, daysOfMonth, months, rawWeekdays] = expanded;
  const weekdays = {
    wildcard: rawWeekdays.wildcard,
    values: [...new Set(rawWeekdays.values.map((day) => (day === 7 ? 0 : day)))].sort((a, b) => a - b),
  };
  return {
    normalized: fields.join(" "),
    fields,
    minutes,
    hours,
    daysOfMonth,
    months,
    weekdays,
  };
}

/**
 * Validate a 5-field cron expression with the same grammar as the Go parser in
 * internal/automation/cron.go before inspecting or describing it.
 */
export function validateCronExpression(cron: string | undefined): string | null {
  return parseCronExpression(cron)?.normalized ?? null;
}

export type RegularFrequency = "minutes" | "hours" | "daily" | "weekly" | "monthly";

export type RegularSchedule = {
  frequency: RegularFrequency;
  interval: number;
  hour: number;
  minute: number;
  /** Cron weekday: 0 = Sunday, 1 = Monday, ... 6 = Saturday. */
  weekday: number;
  monthDay: number;
};

/** Weekday options in UI order (Monday first) mapped to cron weekday numbers. */
export const REGULAR_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;

export const DEFAULT_REGULAR_SCHEDULE: RegularSchedule = {
  frequency: "daily",
  interval: 15,
  hour: 9,
  minute: 0,
  weekday: 1,
  monthDay: 1,
};

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizeWeekday(value: number): number {
  const day = clampInt(value, 0, 7);
  return day === 7 ? 0 : day;
}

export function buildRegularCron(schedule: RegularSchedule): string {
  const minute = clampInt(schedule.minute, 0, 59);
  const hour = clampInt(schedule.hour, 0, 23);
  const interval = clampInt(schedule.interval, 1, 59);
  const normalizedHourInterval = clampInt(schedule.interval, 1, 23);
  const monthDay = clampInt(schedule.monthDay, 1, 31);
  switch (schedule.frequency) {
    case "minutes":
      return interval === 1 ? "* * * * *" : `*/${interval} * * * *`;
    case "hours":
      return normalizedHourInterval === 1 ? "0 * * * *" : `0 */${normalizedHourInterval} * * *`;
    case "weekly":
      return `${minute} ${hour} * * ${normalizeWeekday(schedule.weekday)}`;
    case "monthly":
      return `${minute} ${hour} ${monthDay} * *`;
    case "daily":
    default:
      return `${minute} ${hour} * * *`;
  }
}

function parsePlainInt(raw: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

export function parseRegularCron(cron: string | undefined): RegularSchedule | null {
  const normalized = validateCronExpression(cron);
  if (!normalized) return null;
  const [minuteField, hourField, dayField, monthField, weekdayField] = normalized.split(" ");
  const base = { ...DEFAULT_REGULAR_SCHEDULE };
  if (minuteField === "*" && hourField === "*" && dayField === "*" && monthField === "*" && weekdayField === "*") {
    return { ...base, frequency: "minutes", interval: 1 };
  }
  const minuteStep = /^\*\/(\d+)$/.exec(minuteField);
  if (minuteStep && hourField === "*" && dayField === "*" && monthField === "*" && weekdayField === "*") {
    const interval = parsePlainInt(minuteStep[1], 1, 59);
    return interval ? { ...base, frequency: "minutes", interval } : null;
  }
  const hour = parsePlainInt(hourField, 0, 23);
  if (minuteField === "0" && hourField === "*" && dayField === "*" && monthField === "*" && weekdayField === "*") {
    return { ...base, frequency: "hours", interval: 1 };
  }
  const hourStep = /^\*\/(\d+)$/.exec(hourField);
  if (minuteField === "0" && hourStep && dayField === "*" && monthField === "*" && weekdayField === "*") {
    const interval = parsePlainInt(hourStep[1], 1, 23);
    return interval ? { ...base, frequency: "hours", interval } : null;
  }
  if (minuteField === "*" || hour === null) return null;
  const minute = parsePlainInt(minuteField, 0, 59);
  if (minute === null) return null;
  if (dayField === "*" && monthField === "*") {
    if (weekdayField === "*") return { ...base, frequency: "daily", hour, minute };
    const weekday = parsePlainInt(weekdayField, 0, 7);
    if (weekday !== null) {
      return { ...base, frequency: "weekly", hour, minute, weekday: normalizeWeekday(weekday) };
    }
    return null;
  }
  if (monthField === "*" && weekdayField === "*") {
    const monthDay = parsePlainInt(dayField, 1, 31);
    if (monthDay !== null) return { ...base, frequency: "monthly", hour, minute, monthDay };
  }
  return null;
}

function formatTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function formatValueList(labels: string[], locale: Locale): string {
  return labels.join(locale === "zh" ? "、" : ", ");
}

function formatMonthName(month: number, locale: Locale): string {
  if (locale === "zh") return `${month}月`;
  const formatter = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
  return formatter.format(new Date(Date.UTC(2026, month - 1, 1)));
}

function formatWeekdays(values: number[], locale: Locale, text: AutomationText): string | null {
  const set = new Set(values.map((day) => (day === 7 ? 0 : day)));
  const days = REGULAR_WEEKDAYS.filter((day) => set.has(day));
  if (!days.length) return null;
  const label = (day: number) => text.weeks[REGULAR_WEEKDAYS.indexOf(day as (typeof REGULAR_WEEKDAYS)[number])];
  if (days.length === 1) return label(days[0]);
  const positions = days.map((day) => REGULAR_WEEKDAYS.indexOf(day as (typeof REGULAR_WEEKDAYS)[number]));
  const contiguous = positions.every((position, index) => index === 0 || position === positions[index - 1] + 1);
  if (contiguous && days.length >= 3) {
    return text.cronRange.replace("{start}", label(days[0])).replace("{end}", label(days[days.length - 1]));
  }
  return formatValueList(days.map(label), locale);
}

function formatMonthDays(values: number[], locale: Locale, text: AutomationText): string | null {
  const days = [...new Set(values)].sort((a, b) => a - b);
  if (!days.length) return null;
  if (days.length === 1) return String(days[0]);
  const contiguous = days.every((day, index) => index === 0 || day === days[index - 1] + 1);
  if (contiguous && days.length >= 3) {
    return text.cronRange.replace("{start}", String(days[0])).replace("{end}", String(days[days.length - 1]));
  }
  return formatValueList(days.map(String), locale);
}

function formatMonths(values: number[], locale: Locale, text: AutomationText): string {
  const months = [...new Set(values)].sort((a, b) => a - b);
  const labels = months.map((month) => formatMonthName(month, locale));
  if (labels.length <= 1) return labels[0] ?? "";
  const contiguous = months.every((month, index) => index === 0 || month === months[index - 1] + 1);
  if (contiguous && months.length >= 3) {
    return text.cronRange.replace("{start}", labels[0]).replace("{end}", labels[labels.length - 1]);
  }
  return formatValueList(labels, locale);
}

const MAX_CRON_TIMES = 24;
const MAX_CRON_LIST = 8;

export function describeCron(cron: string | undefined, locale: Locale): string {
  const text = automationText(locale);
  const parsed = parseCronExpression(cron);
  if (!parsed) return (cron ?? "").trim() || text.never;
  const custom = () => text.cronCustom.replace("{cron}", parsed.normalized);
  const [minuteField, hourField] = parsed.fields;
  const dowValues = parsed.weekdays.values;
  const domValues = [...new Set(parsed.daysOfMonth.values)].sort((a, b) => a - b);
  const monthValues = [...new Set(parsed.months.values)].sort((a, b) => a - b);
  const dowAll = parsed.weekdays.wildcard || dowValues.length === 7;
  const domAll = parsed.daysOfMonth.wildcard || domValues.length === 31;
  const monthsAll = parsed.months.wildcard || monthValues.length === 12;
  let dayMode: "all" | "dom" | "dow" | "both";
  if (parsed.daysOfMonth.wildcard) {
    dayMode = parsed.weekdays.wildcard || dowAll ? "all" : "dow";
  } else if (parsed.weekdays.wildcard) {
    dayMode = domAll ? "all" : "dom";
  } else if (domAll || dowAll) {
    dayMode = "all";
  } else {
    dayMode = "both";
  }
  const weekdaysActive = dayMode === "dow" || dayMode === "both";
  const monthDaysActive = dayMode === "dom" || dayMode === "both";
  const monthsActive = !monthsAll;
  const domContiguous = domValues.every((day, index) => index === 0 || day === domValues[index - 1] + 1);
  if (monthDaysActive && domValues.length > MAX_CRON_LIST && !domContiguous) return custom();
  const weekdaysText = weekdaysActive ? formatWeekdays(dowValues, locale, text) : null;
  const monthDaysText = monthDaysActive ? formatMonthDays(domValues, locale, text) : null;
  const monthDaysCount = domValues.length;
  let dayScope = "";
  if (weekdaysActive && monthDaysActive) {
    const template = monthDaysCount > 1 ? text.cronDaysOrWeekdayScope : text.cronDayOrWeekdayScope;
    dayScope = template
      .replace("{monthDays}", monthDaysText ?? "")
      .replace("{weekdays}", weekdaysText ?? "");
  } else if (weekdaysActive) {
    dayScope = text.cronWeekdayScope.replace("{days}", weekdaysText ?? "");
  } else if (monthDaysActive) {
    const template = monthDaysCount > 1 ? text.cronMonthDaysScope : text.cronMonthDayScope;
    dayScope = template.replace("{days}", monthDaysText ?? "");
  }
  const monthScope = monthsActive
    ? text.cronInMonthsScope.replace("{months}", formatMonths(monthValues, locale, text))
    : "";
  const dayActive = dayMode !== "all";
  const noScope = !dayActive && !monthsActive;
  const capitalize = (value: string) => (locale === "en" ? value.replace(/^./, (char) => char.toUpperCase()) : value);

  const composeSentence = (timeClause: string, day: string): string => {
    const months = locale === "en" && day && monthScope ? ` ${monthScope}` : monthScope;
    const raw = text.cronSentence
      .replace("{time}", timeClause)
      .replace("{days}", day)
      .replace("{months}", months);
    return capitalize(raw);
  };
  const composeCadence = (phrase: string): string => {
    if (noScope) return capitalize(phrase);
    const months = locale === "en" && dayScope && monthScope ? ` ${monthScope}` : monthScope;
    const raw = text.cronCadenceSentence
      .replace("{cadence}", phrase)
      .replace("{days}", dayScope)
      .replace("{months}", months);
    return capitalize(raw);
  };

  const minutes = parsed.minutes.values;
  const hours = parsed.hours.values;
  const minuteWild = parsed.minutes.wildcard || minutes.length === 60;
  const hourWild = parsed.hours.wildcard || hours.length === 24;
  const minuteStep = /^\*\/(\d+)$/.exec(minuteField);
  const hourStep = /^\*\/(\d+)$/.exec(hourField);

  if (minuteWild && hourWild) {
    if (noScope) return text.cronEveryMinute;
    return composeCadence(text.cronCadenceEveryMinute);
  }
  if (hourWild && minuteStep) {
    const n = parsePlainInt(minuteStep[1], 1, 59);
    if (n) {
      if (n === 1) return noScope ? text.cronEveryMinute : composeCadence(text.cronCadenceEveryMinute);
      if (noScope) return text.cronEveryMinutes.replace("{n}", String(n));
      return composeCadence(text.cronCadenceEveryMinutes.replace("{n}", String(n)));
    }
  }
  if (hourWild) {
    if (minutes.length > MAX_CRON_TIMES) return custom();
    const minuteLabels = formatValueList(minutes.map(String), locale);
    if (minutes.length === 1 && minutes[0] === 0) {
      if (noScope) return text.cronEveryHour;
      return composeCadence(text.cronCadenceEveryHour);
    }
    const phrase = text.cronHourlyAtMinutes.replace("{minutes}", minuteLabels);
    if (noScope) return capitalize(phrase);
    return composeCadence(phrase);
  }
  if (hourStep && minutes.length === 1) {
    const n = parsePlainInt(hourStep[1], 1, 23);
    const minute = minutes[0];
    if (n) {
      if (n === 1) {
        if (minute === 0) return noScope ? text.cronEveryHour : composeCadence(text.cronCadenceEveryHour);
        const phrase = text.cronHourlyAtMinutes.replace("{minutes}", String(minute));
        return noScope ? capitalize(phrase) : composeCadence(phrase);
      }
      if (minute === 0) {
        if (noScope) return text.cronEveryHours.replace("{n}", String(n));
        return composeCadence(text.cronCadenceEveryHours.replace("{n}", String(n)));
      }
      const phrase = text.cronEveryHoursAtMinute.replace("{n}", String(n)).replace("{minutes}", String(minute));
      return noScope ? capitalize(phrase) : composeCadence(phrase);
    }
  }

  const times: string[] = [];
  for (const hour of hours) {
    for (const minute of minutes) times.push(formatTime(hour, minute));
  }
  if (times.length === 0 || times.length > MAX_CRON_TIMES) return custom();
  if (times.length === 1) {
    const time = times[0];
    if (noScope) return text.cronDailyAt.replace("{time}", time);
    if (dayActive && !monthsActive) {
      if (dayMode === "dow" && weekdaysText) {
        return text.cronWeeklyAt.replace("{days}", weekdaysText).replace("{time}", time);
      }
      if (dayMode === "dom" && monthDaysText) {
        const template = monthDaysCount > 1 ? text.cronMonthlyDaysAt : text.cronMonthlyAt;
        return template.replace("{day}", monthDaysText).replace("{days}", monthDaysText).replace("{time}", time);
      }
    }
    const timeClause = text.cronAtTimes.replace("{times}", time);
    return composeSentence(timeClause, dayScope || text.cronEveryDayScope);
  }
  const timeClause = text.cronAtTimes.replace("{times}", formatValueList(times, locale));
  return composeSentence(timeClause, dayScope || text.cronEveryDayScope);
}

export function describeRegularSchedule(schedule: RegularSchedule, locale: Locale): string {
  return describeCron(buildRegularCron(schedule), locale);
}

export function validateEditorTitle(mode: EditorTitleMode, raw: string, locale: Locale): string | undefined {
  if (mode === "static") return undefined;
  const text = automationText(locale);
  const trimmed = raw.trim();
  if (!trimmed) return text.nameRequired;
  if (mode === "quick") {
    if (/[\s#]/.test(trimmed)) return text.quickInvalidName;
    if (Array.from(trimmed).length > 64) return text.errorNameTooLong.replace("{n}", "64");
    return undefined;
  }
  if (new TextEncoder().encode(trimmed).length > 120) return text.errorNameTooLong.replace("{n}", "120");
  return undefined;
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
