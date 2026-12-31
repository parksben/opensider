import type { NativeUiEvent } from "./native-ui";
import type { OverlayReport } from "./overlays";

export const HOST_NAME = "com.opensider.host";
// 未打包 ID（用户实际在用的那个）：由下面 EXTENSION_KEY 决定，改了会让用户丢侧栏数据；
// pack-extension.mjs 会用构建产物 manifest 的 key 校验它
export const EXTENSION_ID = "gcblddgaifebccglndkaccmibhechimj";
// 历史打包 ID：当初 CRX 签名用的 ID。只为兼容曾 sideload 过 CRX 的机器而留在
// allowed_origins 里；已无实际用途（不再出 CRX，仓库也不放密钥）
export const PACKED_EXTENSION_ID = "clnpnldmjaklambmaglpckjlgkicmcpb";
// 未打包 ID 的公钥（写进 manifest 的 key）。它是**公开**的：谁都能照抄拿到同一个 ID，
// 所以它只用于固定身份，不是秘密，也挡不住恶意扩展
export const EXTENSION_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnTBeaC6um/MhTF3PUApwaTJ58DCRUu7bzf8OziNAQTxwrN5MtQNjEdzyJrpTOLdmkIZ57ssbWqGbBpXUSpvNmIFLsp5rENOv8hVvYX8j2vALs5eJbhiKggPuUyYZ+pO7ibQjreLeGzW380iDZjB9pDSjvYERFBoNf+COJTMNd4vQZ3BhBPrYhnct0qEIqTk/050xrqRn/knPnLCOP20FSVMhrvs9u5dSwGJ2mE6g34tfeAof6AL4LCrKgnd8qEtwmeWfRfFWYr6W5UJQficulEHlcUCZUfjN/aro2M2mJXdwaALGPhaYy+q1sqHM3yEEsjI84DStXoGJPpBoqx6u7wIDAQAB";

export const PAGE_METHODS = [
  "getMeta",
  "getReadable",
  "getInteractive",
  "getOverlays",
  "getUnsavedChanges",
  "getSelection",
  "getLinks",
  "getOutline",
  "queryText",
  "queryAll",
  "getAttribute",
  "getValue",
  "exists",
  "click",
  "dblclick",
  "hover",
  "focus",
  "fill",
  "type",
  "clear",
  "fillForm",
  "select",
  "check",
  "press",
  "scroll",
  "scrollIntoView",
  "waitFor",
  "navigate",
  "goBack",
  "goForward",
  "reload",
  "runScript",
  "screenshot",
  "screenshotElement",
  "listTabs",
  "switchTab",
  "openTab",
  "closeTab",
  "moveTabsToWindow",
  "getNativeUi",
  "setDialogPolicy",
] as const;

export const TAB_METHODS = ["navigate", "goBack", "goForward", "reload"] as const;
export const WINDOW_METHODS = ["listTabs", "switchTab", "openTab", "closeTab", "moveTabsToWindow"] as const;
export const CAPTURE_METHODS = ["screenshot", "screenshotElement"] as const;
export const SCRIPT_METHODS = ["runScript"] as const;

/**
 * 接手卡 / 表单卡是「此刻正等你」的提示，不是历史记录。侧栏与 Service Worker 共用
 * 这个时限：超过之后不再补发，已经开着的那张卡也自己收掉。
 */
export const HANDOFF_CARD_TTL_MS = 30 * 60 * 1000;
export const FORM_CARD_TTL_MS = 15 * 60 * 1000;

export const ACTION_METHODS = [
  "click",
  "dblclick",
  "hover",
  "focus",
  "fill",
  "type",
  "clear",
  "fillForm",
  "select",
  "check",
  "press",
  "scroll",
  "scrollIntoView",
  "navigate",
  "goBack",
  "goForward",
  "reload",
  "runScript",
  "switchTab",
  "openTab",
  "closeTab",
  "moveTabsToWindow",
  "getNativeUi",
  "setDialogPolicy",
] as const;

export type PageMethod = (typeof PAGE_METHODS)[number];
export type TabMethod = (typeof TAB_METHODS)[number];
export type WindowMethod = (typeof WINDOW_METHODS)[number];

/** Methods the service worker answers itself by talking to the main-world native UI shim. */
export const NATIVE_UI_METHODS = ["getNativeUi", "setDialogPolicy"] as const;

export function isNativeUiMethod(method: PageMethod): boolean {
  return (NATIVE_UI_METHODS as readonly string[]).includes(method);
}

export function isTabMethod(method: PageMethod): method is TabMethod {
  return (TAB_METHODS as readonly string[]).includes(method);
}

export function isWindowMethod(method: PageMethod): method is WindowMethod {
  return (WINDOW_METHODS as readonly string[]).includes(method);
}

export function isActionMethod(method: PageMethod): boolean {
  return (ACTION_METHODS as readonly string[]).includes(method);
}

export function isCaptureMethod(method: PageMethod): boolean {
  return (CAPTURE_METHODS as readonly string[]).includes(method);
}

export function isScriptMethod(method: PageMethod): boolean {
  return (SCRIPT_METHODS as readonly string[]).includes(method);
}

export type FormFieldArg = {
  index?: number;
  selector?: string;
  text?: string;
  label?: string;
  name?: string;
  value?: string;
  checked?: boolean;
};

export type BrowserCommandArgs = {
  selector?: string;
  text?: string;
  value?: string;
  url?: string;
  key?: string;
  attribute?: string;
  timeoutMs?: number;
  x?: number;
  y?: number;
  nth?: number;
  index?: number;
  label?: string;
  name?: string;
  checked?: boolean;
  width?: number;
  height?: number;
  tabId?: number;
  tabIds?: number[];
  windowId?: number;
  force?: boolean;
  code?: string;
  world?: "ISOLATED" | "MAIN";
  fields?: FormFieldArg[];
  /** setDialogPolicy: `observe` (default) or `answer` with the per-kind answers. */
  policy?: unknown;
  /** setDialogPolicy / getNativeUi: how long an answer policy stays armed. */
  expiresAt?: number;
};

export type TabRecord = {
  tabId: number;
  windowId: number;
  index: number;
  title: string;
  url: string;
  active: boolean;
  pinned: boolean;
  restricted: boolean;
  /** Who may work in this tab right now: the user, or an OpenSider session. */
  control?: "user" | "agent";
};

export type WindowRecord = {
  windowId: number;
  focused: boolean;
  state?: string;
  tabs: TabRecord[];
};

export type TabsSnapshot = {
  updatedAt: string;
  windows: WindowRecord[];
};

export type ClipRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  dpr: number;
  viewportWidth: number;
  viewportHeight: number;
};

export type ScreenshotPayload = {
  imageBase64: string;
  mime: "image/jpeg";
  width: number;
  height: number;
};

export type CurrentPage = {
  tabId: number;
  url: string;
  title: string;
  updatedAt: string;
  readable?: string;
  interactive?: string;
  favIconUrl?: string;
  /**
   * The tab the Agent's browser commands route to right now (see tab-control in the SW).
   * May differ from the tab above, which is what the *user* is looking at.
   */
  target?: { tabId: number; url: string; title: string };
};

export type BrowserCommand = {
  id: string;
  method: PageMethod;
  args?: BrowserCommandArgs;
};

/**
 * One field of a `requestUserInput` hand-off. The agent only maps the field: the value is
 * typed by the user in the side panel and filled straight into the page by the extension,
 * so it never reaches the agent (nor the host).
 */
export type FormField = {
  /** Stable key for the value map (`f0`, `f1`, …). */
  key: string;
  label: string;
  type?: string;
  placeholder?: string;
  note?: string;
  required?: boolean;
  secret?: boolean;
  index?: number;
  selector?: string;
  targetLabel?: string;
};

export type BrowserResult = {
  id: string;
  ok: boolean;
  method: PageMethod;
  data?: unknown;
  error?: string;
  /** Machine-readable cause for control gates: borrow_required / borrow_denied / borrow_held / needs_focus / needs_visible / revoked. */
  reason?: string;
  /** One line the Agent can act on (e.g. what to do after a borrow request). */
  hint?: string;
};

export type TodoItem = {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed" | "cancelled";
};

/** One tab a session may work in (borrowed anchor or self-created). */
export type ControlTab = {
  tabId: number;
  title: string;
  url: string;
  /** A command is executing in this tab right now. */
  acting: boolean;
};

/** Tab control state for one session, as shown in the side panel banner. */
export type TabControlState = {
  sessionId: string;
  tabs: ControlTab[];
};

export type PermissionOption = {
  optionId: string;
  name: string;
  kind?: string;
};

export type AttachmentKind = "image" | "file" | "folder" | "element";

/** Runtime list of the kinds above, for validation outside the type system. */
export const ATTACHMENT_KINDS: readonly AttachmentKind[] = ["image", "file", "folder", "element"];

export type AttachmentItem = {
  path: string;
  name: string;
  kind: AttachmentKind;
  missing?: boolean;
};

export type AgentModel = {
  id: string;
  name: string;
};

/** Agent 报上来的上下文用量（ACP `usage_update`）。不报就没有这个控件。 */
export type ContextUsage = {
  /** 当前上下文里的 token 数。 */
  used: number;
  /** 上下文窗口总量。 */
  size: number;
  /** 本次会话累计花费，引擎给了才有。 */
  cost?: { amount: number; currency?: string };
};

export type AgentPolicy = "ask" | "workspace" | "auto" | "unattended";

/**
 * Where a session's mode comes from: a config option (the spec-preferred shape) or the
 * legacy `modes` list. The panel renders both the same way; only the set path differs.
 */
export type AgentModeSource = "config" | "modes";

/**
 * Semantic class of a mode. Used **only** to pick an icon — never to decide behavior, so
 * a misclassification costs nothing but a wrong glyph.
 */
export type AgentModeKind =
  | "plan"
  | "build"
  | "ask"
  | "agent"
  | "edits"
  | "auto"
  | "full_access"
  | "unknown";

/**
 * One mode the agent advertises. `name` and `desc` are the agent's own words — passed
 * through verbatim, never translated, because every CLI names its modes differently.
 */
export type AgentModeOption = {
  id: string;
  name: string;
  desc?: string;
  kind: AgentModeKind;
};

/**
 * One value of a session config option. `name` is the agent's own wording (e.g. Cursor
 * sends `Off` / `Fast`) — passed through verbatim, never translated.
 */
export type AgentOptionValue = {
  id: string;
  name: string;
  desc?: string;
};

/**
 * A session config option the agent advertises beyond `mode` / `model` — spec categories
 * `thought_level` (the engine's own reasoning effort) and `model_config` (per-model
 * switches such as Claude's `Fast mode` or Cursor's `Fast`). The host pushes the whole
 * list verbatim; the panel renders only the categories it knows, so a category we have
 * never seen simply does not show up.
 *
 * Boolean options (`type: "boolean"`) have no `values` list; their `current` is the
 * string `"true"` / `"false"`.
 */
export type AgentOption = {
  id: string;
  category?: string;
  name: string;
  type?: string;
  current?: string;
  values?: AgentOptionValue[];
};

/**
 * The two things the selection toolbar can ask the agent for. The third action (quote) never
 * reaches the host: it only drops a chip into the composer.
 *
 * Both run on a hidden channel — a dedicated process with a fresh ACP session per request —
 * so they never enter the conversation the user is having (`internal/host/selection.go`).
 */
export type SelectionMode = "translate" | "search";

/** Host → extension, one way or another, for a single selection request. */
export type SelectionResult =
  | { type: "selection.delta"; requestId: string; tabId: number; text: string }
  /** Agent 正在做的步骤（工具调用摘要），只用于等待期展示。 */
  | { type: "selection.activity"; requestId: string; tabId: number; steps: { title: string; status?: string }[] }
  | { type: "selection.done"; requestId: string; tabId: number; text: string }
  | { type: "selection.failed"; requestId: string; tabId: number; error: string };

export type AgentMark =
  | "cursor"
  | "opencode"
  | "copilot"
  | "codebuddy"
  | "claude"
  | "codex"
  | "gemini"
  | "qwen"
  | "kimi"
  | "iflow"
  | "trae"
  | "qoder"
  | "hermes"
  | "generic";

export type AgentCaps = {
  models: boolean;
  questions: boolean;
  plans: boolean;
  todos: boolean;
  /** The Agent can absorb a message into its running turn (native steering). */
  steer: boolean;
};

export type AgentSource = "official" | "builtin" | "local";

export type AgentInfo = {
  id: string;
  name: string;
  mark: AgentMark;
  command?: string;
  installed: boolean;
  hint?: string;
  caps: AgentCaps;
  disabled?: boolean;
  description?: string;
  source?: AgentSource;
  iconKey?: string;
  docsUrl?: string;
  platformSupported?: boolean;
  lastUsedAt?: number;
};

export type AgentProgress = {
  phase: string;
  index: number;
  total: number;
  label: string;
};

/**
 * One globally installed skill: found by scanning the global skill directories and reading
 * the header of its `SKILL.md` (see internal/skills).
 *
 * `name` is the identifier the CLIs know, and the only thing we put in an outgoing prompt;
 * `alias` is what the probe menu lists (the skill's own `display_name` — e.g. `水产市场` —
 * falling back to `name`). `description` is the skill's own wording, kept verbatim for the
 * detail panel and for search.
 */
export type SkillItem = {
  name: string;
  alias: string;
  source: SkillSource;
  /** Absolute path of the skill's SKILL.md. */
  path: string;
  description: string;
};

/** Which global directory a skill came from: the small tag next to its name in the menu. */
export type SkillSource =
  | "claude"
  | "cursor"
  | "agents"
  | "codex"
  | "stepclaw"
  | "cursor_builtin";

export type ConnectorView = {
  id: string;
  kind: "builtin" | "custom";
  name: string;
  description: string;
  instructions?: string;
  icon: string;
  enabled: boolean;
  configured: boolean;
  config: Record<string, string>;
  credentialKeys?: string[];
  credentialSet?: Record<string, boolean>;
  createdAt?: number;
  updatedAt?: number;
};

export type FeishuBinding = {
  historyRevision?: number;
  chatId: string;
  name: string;
  sessionId: string;
  origin: "session" | "bridge" | "external" | string;
  canDissolve?: boolean;
  cwd?: string;
  providerId?: string;
  modelId?: string;
  optionValues?: Record<string, string>;
  modeId?: string;
  policy?: AgentPolicy;
  availableModes?: string[];
  configRevision?: number;
  acpSessionId?: string;
  acpSessionProvider?: string;
  respondToAll: boolean;
  respondToOthers?: boolean;
  memberCount: number;
  humans?: string[];
  humanNames?: Record<string, string>;
  bots?: string[];
  multiUserNotified?: boolean;
  createdAt: number;
  updatedAt?: number;
  lastCompletedAt?: number;
};

export type ConnectorPanelSessionConfig = {
  sessionId: string;
  providerId?: string;
  modelId?: string;
  optionValues?: Record<string, string>;
  modeId?: string;
  policy?: AgentPolicy;
  availableModes?: string[];
  configRevision?: number;
  updatedAt?: number;
};

export type FeishuState = {
  mainHistoryRevision?: number;
  ownerOpenId?: string;
  ownerName?: string;
  mainChatId?: string;
  mainWelcomeSent?: boolean;
  mainProviderId?: string;
  mainModelId?: string;
  mainOptionValues?: Record<string, string>;
  mainModeId?: string;
  mainPolicy?: AgentPolicy;
  mainAvailableModes?: string[];
  mainConfigRevision?: number;
  mainAcpSessionId?: string;
  mainAcpSessionProvider?: string;
  mainNeedsContext?: boolean;
  mainLastNoticeId?: string;
  bindings?: Record<string, FeishuBinding>;
  /** Branch revisions of panel-only conversations owned by the daemon runtime. */
  panelRevisions?: Record<string, number>;
  panelConfigs?: Record<string, ConnectorPanelSessionConfig>;
};

export type ConnectorJournalAttachment = { name: string; path: string };

export type ConnectorJournalEvent = {
  type: "message" | "binding";
  id?: string;
  role?: "user" | "assistant";
  text?: string;
  attachments?: ConnectorJournalAttachment[];
  sender?: string;
  source?: string;
  createdAt?: string;
  sessionId?: string;
  acpSessionId?: string;
  acpSessionProvider?: string;
  providerId?: string;
  modelId?: string;
  cwd?: string;
  chatId?: string;
  removedChatIds?: string[];
};

export type ConnectorQueuedMessage = {
  sessionId?: string;
  messageId: string;
  text: string;
  source?: string;
  attachments?: ConnectorJournalAttachment[];
  revision?: number;
};

export type ConnectorOnboarding = {
  connector: "feishu" | "meegle";
  step: string;
  mode?: string;
  appId?: string;
  profile?: string;
  host?: string;
  creationUrl?: string;
  permissionLink?: string;
  authUrl?: string;
  userCode?: string;
  error?: string;
  permissionsError?: string;
  daemonWarning?: string;
  warnings?: string[];
  manual?: boolean;
  ownerName?: string;
  updatedAt?: number;
};

export type DaemonStatus = {
  running?: boolean;
  startedAt?: number;
  feishu?: {
    enabled?: boolean;
    configured?: boolean;
    profile?: string;
    ready?: Record<string, boolean>;
    error?: string;
    botOpenId?: string;
    botName?: string;
    botAppId?: string;
  };
};

export type ExtToHost =
  | { type: "hello" }
  | { type: "connectors.command"; requestId?: string; command: string; payload?: Record<string, unknown> }
  | { type: "agents.detect" }
  | { type: "agent.setEnabled"; requestId: string; id: string; enabled: boolean }
  | { type: "skills.refresh" }
  | {
      type: "agent.connect";
      providerId: string;
      policy?: AgentPolicy;
      modeId?: string;
      /** Legacy flat remembered values (configId → value); sent by older panels. */
      optionValues?: Record<string, string>;
      /** Remembered config-option values per model (modelId → configId → value). */
      optionValuesByModel?: Record<string, Record<string, string>>;
    }
  | { type: "agent.cancelConnect" }
  | { type: "agent.setPolicy"; policy: AgentPolicy }
  | { type: "agent.setMode"; modeId: string; sessionId?: string; providerId?: string; localSessionId?: string }
  | {
      type: "agent.setOption";
      configId: string;
      value: string;
      sessionId?: string;
      modelId?: string;
      providerId?: string;
      localSessionId?: string;
    }
  /**
   * 划词工具条：翻译 / 搜索。`tabId` 由 service worker 按发送方标签页填上（Host 只把它
   * 原样带回来，好让结果能回到发起请求的那一页）。
   *
   * `targetLang` 是**浏览器语言**（翻译的目标语言，与界面语言无关）；`uiLocale` 是**扩展
   * 界面语言**（搜索结果要用它输出，中文界面就不该还给用户一屏英文）。
   */
  | {
      type: "selection.run";
      requestId: string;
      mode: SelectionMode;
      text: string;
      targetLang?: string;
      uiLocale?: string;
      title?: string;
      url?: string;
      tabId?: number;
    }
  | { type: "selection.cancel"; requestId: string }
  /** A submitted (or cancelled) form. Only labels and counts — never the values. */
  | {
      type: "form.result";
      requestId: string;
      ok: boolean;
      filled: string[];
      missing: string[];
      cancelled?: boolean;
      error?: string;
    }
  | {
      type: "prompt";
      text: string;
      sessionId?: string;
      requestId?: string;
      /**
       * Leading `/skill-name` list the panel asks for. The host prepends it in front of
       * everything else (including the current-tab block): a slash invocation only counts
       * when it is the very first thing the CLI reads.
       */
      skillPrefix?: string;
      currentPage?: { title: string; url: string };
      /** 「立即发送」：该会话正在跑就先取消它，等它收尾再开始这一轮（顺序由 Host 定）。 */
      interrupt?: boolean;
      /**
       * Steering：该会话正在跑时把这条消息注入当前 turn，而不是开新一轮。
       * Host 只在 Agent 声明 `caps.steer` 时接受；不支持时回 `prompt.steerFailed`。
       */
      steer?: boolean;
      /** Extension-only metadata used to rebuild the active turn after a panel refresh/detach. */
      localSessionId?: string;
      messageId?: string;
      userText?: string;
      userAttachments?: AttachmentItem[];
      modelId?: string;
      providerId?: string;
      optionValues?: Record<string, string>;
      modeId?: string;
    }
  | { type: "cancel"; sessionId?: string }
  | { type: "session.new"; requestId?: string; localSessionId?: string; providerId?: string }
  | { type: "session.use"; sessionId: string; requestId?: string; localSessionId?: string; providerId?: string }
  | { type: "session.fork"; sessionId: string; requestId?: string; localSessionId?: string; providerId?: string }
  | {
      type: "session.config";
      localSessionId: string;
      providerId?: string;
      modelId?: string;
      optionValues?: Record<string, string>;
      modeId?: string;
      policy?: AgentPolicy;
      availableModes?: string[];
    }
  /** 恢复一条已归档的会话：Host 从 sessions/<id>.json 读回正文并分片返回。 */
  | { type: "session.restore"; requestId: string; id: string }
  /**
   * 归档一批会话。由 Host 落地：只有 `sessions/<id>.json` 真的存在时才会把正文从
   * 索引里摘掉，所以面板不必（也无法）自己判断正文有没有镜像过去。
   */
  | { type: "session.archive"; requestId: string; ids: string[] }
  | { type: "fs.pick"; requestId: string; mode?: FsPickMode }
  | { type: "fs.save"; requestId: string; name?: string; imageBase64: string; mime: "image/jpeg" }
  | {
      type: "fs.upload";
      requestId: string;
      /** File name, or the path inside the dropped folder when `dir` is set. */
      name: string;
      /** Set when the file came from a dropped folder: the dropped folder's own name. */
      dir?: string;
      base64: string;
    }
  | { type: "fs.reveal"; path: string }
  | { type: "fs.openDir"; path: string }
  | { type: "fs.preview"; requestId: string; path: string }
  | { type: "fs.read"; requestId: string; path: string }
  | { type: "page.pick"; requestId: string; hint?: string }
  | { type: "page.pick.cancel"; requestId?: string }
  | { type: "control.anchor"; sessionId?: string; tabId?: number }
  | { type: "control.park"; sessionId?: string }
  | { type: "control.release"; sessionId?: string }
  | { type: "control.releaseTab"; tabId: number }
  /** 把某个被接管的标签切到前台并聚焦其窗口（展示语义，不改接管状态）。 */
  | { type: "control.focusTab"; tabId: number }
  /** `auto` marks a grant that came from the permission mode, not from a click: it must not
   * be remembered as a user approval (`trusted`). */
  | { type: "control.grant"; requestId: string; allow: boolean; auto?: boolean }
  /**
   * Values the user typed for a `form.request`. Stays inside the extension: the service
   * worker fills the page itself and only reports which fields were filled.
   */
  | { type: "form.submit"; requestId: string; values: Record<string, string> }
  | { type: "form.cancel"; requestId: string }
  /**
   * The panel resolved or dismissed a takeover card. The service worker drops its replay
   * copy so reopening the panel (or restarting the extension) cannot bring the old card
   * back for a request the user already handled.
   */
  | { type: "takeover.done"; requestId: string; dismissed?: boolean }
  | { type: "release.check"; announce?: boolean; requestId?: string }
  /** 侧栏问本机有没有装上 VS Code 端扩展。旧 Host 会回 `host.unsupported`。 */
  | { type: "peer.probe"; requestId: string; target?: "vscode" }
  /**
   * 让 Host 用一次性隐藏 ACP 会话总结会话标题；结果以 `title.generated` 回。
   * 旧 Host 会回 `host.unsupported`，扩展静默按失败处理。
   */
  | { type: "title.generate"; requestId: string; prompt: string }
  | { type: "automation.list"; requestId?: string }
  | { type: "automation.models"; requestId: string; providerId: string; refresh?: boolean }
  | { type: "automation.cron.save"; requestId?: string; job: AutomationCronJobInput }
  | { type: "automation.cron.delete"; requestId?: string; id: string }
  | { type: "automation.cron.setEnabled"; requestId?: string; id: string; enabled: boolean }
  | { type: "automation.crons.markViewed"; requestId?: string }
  | { type: "automation.cron.run"; requestId?: string; id: string }
  | { type: "automation.run.get"; requestId: string; jobId: string; runId: string }
  | { type: "automation.run.stop"; requestId?: string; jobId: string; runId: string }
  | { type: "automation.quick.save"; requestId?: string; item: AutomationQuickInput }
  | { type: "automation.quick.delete"; requestId?: string; id: string }
  | { type: "automation.quick.setEnabled"; requestId?: string; id: string; enabled: boolean }
  | { type: "automation.quick.used"; requestId?: string; name: string }
  | { type: "permissions.status"; requestId: string; locale?: string }
  | {
      type: "permissions.open";
      requestId: string;
      locale?: string;
      capabilities?: SystemPermission[];
    }
  | { type: "models.refresh"; providerId?: string; force?: boolean }
  | { type: "model.set"; modelId: string; sessionId?: string; providerId?: string; localSessionId?: string }
  | { type: "page.update"; page: CurrentPage }
  | { type: "tabs.update"; snapshot: TabsSnapshot }
  | { type: "browser.result"; result: BrowserResult }
  | { type: "native.ui"; tabId: number; url: string; events: NativeUiEvent[] }
  | { type: "overlays"; tabId: number; url: string; overlays: OverlayReport[]; modal: boolean }
  | {
      type: "permission.reply";
      id: number;
      outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" };
    }
  | { type: "cursor.reply"; id: number; result: unknown }
  | { type: "ui.state.set"; state: Record<string, unknown> }
  | { type: "ui.state.set"; index: number; total: number; data: string }
  | { type: "sessions.commandResult"; id: string; ok: boolean; data?: unknown; error?: string };

export type SystemPermission = "microphone" | "screen" | "accessibility" | "automation";
export type SystemPermissionStatus =
  | "granted"
  | "needs_action"
  | "not_required"
  | "unknown"
  | "unsupported";

export type SystemPermissionRow = {
  capability: SystemPermission;
  status: SystemPermissionStatus;
  detail?: string;
  action?: string;
};

export type SystemPermissionsReport = {
  platform: string;
  helperPath?: string;
  nativeHelper?: boolean;
  rows: SystemPermissionRow[];
  note?: string;
  opened?: boolean;
  error?: string;
};

export type AutomationScheduleKind = "cron" | "once";

export type AutomationRunSummary = {
  id: string;
  at: number;
  startedAt?: number;
  finishedAt?: number;
  trigger?: string;
  running?: boolean;
  ok?: boolean;
  skipped?: boolean;
  error?: string;
  durationMs?: number;
  finalText?: string;
};

export type AutomationNotifyConfig = {
  bot?: boolean;
  groups?: boolean;
  groupChatIds?: string[];
};

export type AutomationCronJob = {
  id: string;
  name: string;
  prompt: string;
  scheduleKind: AutomationScheduleKind;
  cron?: string;
  runAt?: number;
  enabled: boolean;
  providerId: string;
  modelId?: string;
  workspace?: string;
  createdAt?: number;
  updatedAt?: number;
  runCount?: number;
  lastRunAt?: number;
  lastRunStatus?: string;
  lastError?: string;
  nextRunAt?: number;
  notify?: AutomationNotifyConfig;
  runs?: AutomationRunSummary[];
};

export type AutomationCronJobInput = {
  id?: string;
  name: string;
  prompt: string;
  scheduleKind: AutomationScheduleKind;
  cron?: string;
  runAt?: number;
  enabled: boolean;
  providerId: string;
  modelId?: string;
  workspace?: string;
  notify?: AutomationNotifyConfig;
};

export type AutomationQuickCommand = {
  id: string;
  name: string;
  content: string;
  enabled: boolean;
  createdAt?: number;
  updatedAt?: number;
  lastUsedAt?: number;
};

export type AutomationQuickInput = {
  id?: string;
  name: string;
  content: string;
  enabled: boolean;
};

export type AutomationState = {
  crons: AutomationCronJob[];
  quicks: AutomationQuickCommand[];
  hasUnseenRuns?: boolean;
};

export type AutomationRunEvent = {
  kind: "text" | "tool" | "status" | "error" | string;
  at?: number;
  text?: string;
  title?: string;
  status?: string;
  toolCallId?: string;
  toolName?: string;
  detail?: string;
};

export type AutomationRunRecord = {
  id: string;
  jobId: string;
  jobName?: string;
  prompt?: string;
  trigger?: string;
  at: number;
  startedAt?: number;
  finishedAt?: number;
  running?: boolean;
  ok?: boolean;
  skipped?: boolean;
  error?: string;
  durationMs?: number;
  finalText?: string;
  events: AutomationRunEvent[];
};

export type HostStatusState = "starting" | "idle" | "connecting" | "ready" | "error" | "missing";

export type FsPickMode = "mixed" | "files" | "folders";

/** 一条 ACP 会话增量（`session/update` 原样转发）。单独取名字是为了 `turn.replay` 能引用它。 */
export type AcpUpdateMessage = { type: "update"; update: Record<string, unknown>; sessionId?: string };

export type TurnReplayPrompt = {
  messageId?: string;
  text?: string;
  attachments?: AttachmentItem[];
};

export type TurnReplaySnapshot = {
  localSessionId?: string;
  providerId?: string;
  running: boolean;
  startedAt?: number;
  durationMs?: number;
  modelId?: string;
  prompt?: TurnReplayPrompt;
};

export type FeishuReplayUpdate = {
  revision?: number;
  assistantId?: string;
  modelId?: string;
  update: Record<string, unknown>;
};

export type HostToExt =
  | { type: "hello"; workspace: string; agentPath: string; providerId?: string; version?: string; uiStatePatch?: boolean }
  | { type: "ui.state"; state: Record<string, unknown> | null }
  // 镜像超过 Native Messaging 单帧上限时的切片形态（见 internal/host/uistate_wire.go）
  | { type: "ui.state"; index: number; total: number; data: string }
  /** 镜像落盘回执：`savedAt` 原样带回面板写的那份状态的时间戳，用来配对归档请求。 */
  | { type: "ui.state.saved"; savedAt?: string; ok?: boolean; error?: string }
  | { type: "status"; state: HostStatusState; error?: string; providerId?: string; uiStatePatch?: boolean }
  | { type: "agents"; agents: AgentInfo[]; selectedId?: string }
  | { type: "agent.enableResult"; requestId: string; id: string; enabled: boolean; ok: boolean; error?: string }
  | { type: "agent.progress"; progress: AgentProgress }
  | { type: "session"; sessionId: string; replay?: boolean; created?: boolean; forked?: boolean; running?: boolean; requestId?: string }
  /** 归档正文分片；error 非空时没有 data。拼法同 ui.state 的 StateChunkSink。 */
  | {
      type: "session.restore";
      requestId: string;
      index?: number;
      total?: number;
      data?: string;
      error?: string;
    }
  /** 归档结果：`ids` 已落地；`skipped` 是 Host 没有正文文件、拒绝归档的会话。 */
  | {
      type: "session.archived";
      requestId: string;
      archivedAt?: string;
      ids?: string[];
      skipped?: string[];
      error?: string;
    }
  | AcpUpdateMessage
  /** 侧栏关闭/重建期间跑出的整轮增量：SW 或 VS Code 主进程缓存后补发给新面板（见 background.ts / extension.ts）。 */
  | {
      type: "turn.replay";
      sessionId: string;
      updates: AcpUpdateMessage[];
      messages?: HostToExt[];
      /** Present when this is a complete active/recent turn snapshot that should rebuild the tail. */
      snapshot?: TurnReplaySnapshot;
    }
  /** 当前有轮次在飞的会话（ACP sessionId 列表）；用于徽标与重开面板的进行中状态对齐。 */
  | { type: "turns.running"; sessionIds: string[] }
  /** All updates/messages of a Feishu main/group task for rebuilding it in a new panel. */
  | {
      type: "connectors.feishuReplay";
      revision?: number;
      sessionId: string;
      running: boolean;
      startedAt?: number;
      durationMs?: number;
      updates: FeishuReplayUpdate[];
      messages?: ConnectorJournalEvent[];
    }
  /** All session-scoped replay messages were posted before this. */
  | { type: "replay.done" }
  | { type: "permission"; id: number; params: Record<string, unknown>; sessionId?: string }
  | { type: "cursor"; id?: number; method: string; params: Record<string, unknown>; sessionId?: string }
  | { type: "turn.end"; stopReason: string; sessionId?: string; error?: string; interrupted?: boolean }
  /** 宿主没有接受这条 prompt：该会话已经有一轮在跑。面板据此把消息收回队列。 */
  | { type: "prompt.busy"; requestId: string; sessionId?: string }
  /** 注入当前 turn 失败（Agent 不支持、turn 已结束或 ACP 报错）；面板收回队列。 */
  | { type: "prompt.steerFailed"; requestId: string; sessionId?: string; reason?: string }
  /**
   * 注入成功：Agent 已经确认接手这条引导消息。面板据此把「还没被读到」的标记摘掉，
   * 之后到达的输出才开始渲染在那条用户消息之后。
   */
  | { type: "prompt.steerAccepted"; requestId: string; sessionId?: string }
  | { type: "page"; page: CurrentPage }
  | { type: "control"; sessions: TabControlState[] }
  | {
      type: "control.request";
      requestId: string;
      tabId: number;
      title: string;
      url: string;
      sessionId?: string;
    }
  | { type: "control.request.done"; requestId: string; allow?: boolean }
  | { type: "browser.command"; command: BrowserCommand; sessionId?: string }
  | { type: "browser.result"; result: BrowserResult; sessionId?: string }
  | {
      type: "fs.picked";
      requestId: string;
      items: AttachmentItem[];
      cancelled?: boolean;
      error?: string;
    }
  | {
      type: "fs.saved";
      requestId: string;
      items: AttachmentItem[];
      error?: string;
    }
  | {
      type: "fs.uploaded";
      requestId: string;
      items: AttachmentItem[];
      error?: string;
    }
  | { type: "models"; models: AgentModel[]; currentId: string; providerId?: string }
  | {
      type: "agentModes";
      source: AgentModeSource;
      configId?: string;
      currentId: string;
      options: AgentModeOption[];
      pinned?: string;
      /** False when there is nothing to switch (fewer than two modes advertised). */
      available: boolean;
      providerId?: string;
    }
  | { type: "agentOptions"; modelId?: string; options: AgentOption[]; providerId?: string }
  | SelectionResult
  /** SW → 侧栏：用户点了「引用」，把这段网页文字插进输入框（不走 Host）。 */
  | { type: "selection.quote"; text: string; title?: string; url?: string; tabId?: number }
  | { type: "skills"; items: SkillItem[] }
  | {
      type: "automation.state";
      requestId?: string;
      crons: AutomationCronJob[];
      quicks: AutomationQuickCommand[];
      hasUnseenRuns?: boolean;
      agents?: AgentInfo[];
      models?: AgentModel[];
      currentProviderId?: string;
      defaults?: { providerId?: string; modelId?: string };
      workspace?: string;
      error?: string;
      savedId?: string;
    }
  | {
      type: "automation.models";
      requestId: string;
      providerId: string;
      models: AgentModel[];
      error?: string;
    }
  | {
      type: "automation.run";
      requestId: string;
      jobId: string;
      runId: string;
      run?: AutomationRunRecord;
      error?: string;
    }
  | { type: "title.generated"; requestId: string; title?: string; error?: string }
  | {
      type: "connectors.state";
      views: ConnectorView[];
      secretBackend: string;
      feishu: { bindings: FeishuBinding[]; state: FeishuState | null; enabled: boolean };
      journals: Record<string, ConnectorJournalEvent[]>;
      queues?: Record<string, ConnectorQueuedMessage[]>;
      onboarding?: ConnectorOnboarding | null;
      daemon?: DaemonStatus;
    }
  | {
      type: "connectors.actionResult";
      requestId?: string;
      command?: string;
      ok: boolean;
      data?: unknown;
      error?: string;
    }
  | { type: "connectors.onboarding"; onboarding: ConnectorOnboarding }
  | { type: "connectors.daemonEvent"; event: string; payload?: unknown }
  | {
      type: "session.config";
      sessionId: string;
      providerId?: string;
      modelId?: string;
      optionValues?: Record<string, string>;
      modeId?: string;
      policy?: AgentPolicy;
      revision?: number;
      pending?: boolean;
    }
  | { type: "sessions.command"; id: string; action: string; args?: Record<string, unknown> }
  | { type: "permissions.report"; requestId?: string; report: SystemPermissionsReport }
  | { type: "fs.revealed"; path: string; missing?: boolean; error?: string }
  // An older host replying to a command it does not implement: see internal/host/host.go.
  | { type: "host.unsupported"; requestId: string; command?: string; error?: string }
  | {
      type: "fs.previewed";
      requestId: string;
      mime?: string;
      size?: number;
      index?: number;
      total?: number;
      data?: string;
      error?: string;
    }
  | {
      type: "fs.read";
      requestId: string;
      mime?: string;
      size?: number;
      index?: number;
      total?: number;
      data?: string;
      error?: string;
    }
  | { type: "artifacts"; items: AttachmentItem[]; sessionId?: string }
  /**
   * The agent asked the user to take over this step. The extension releases the tab hold
   * first, then the panel shows the card; the user's "continue" sends a message back.
   */
  | { type: "takeover"; requestId: string; sessionId?: string; reason: string; resumeHint?: string }
  /** The takeover request is no longer live (resolved / dismissed / host went away). */
  | { type: "takeover.done"; requestId: string; dismissed?: boolean }
  /** Field mapping for a user-typed form; values never travel in this direction. */
  | { type: "form.request"; requestId: string; sessionId?: string; title?: string; fields: FormField[] }
  /** The form is settled (submitted / cancelled / timed out): the panel drops its card. */
  | {
      type: "form.done";
      requestId: string;
      ok: boolean;
      filled: string[];
      missing: string[];
      cancelled?: boolean;
    }
  | { type: "release"; version: string; latest: string; checkedAt?: string; stale?: boolean; announce?: boolean; requestId?: string }
  | { type: "peer.probed"; requestId: string; installed: boolean; target?: string }
  | {
      type: "page.picked";
      requestId: string;
      items: AttachmentItem[];
      cancelled?: boolean;
      error?: string;
    };
