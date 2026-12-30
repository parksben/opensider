import type { AttachmentItem, ContextUsage, SkillItem } from "@shared";
import type { ChatMessage, ChatPart, TodoItem } from "./chat-types";
import { buildForkContext as buildForkContextFrom, textOf } from "./fork-context";
import { detectBrowserLocale, readCachedLocale, type Locale } from "./i18n";
import { displayMentionText, leadingSkillNames, stripLeadingSkills, wrapUserMentions } from "./mentions";
import type { QueuedMessage } from "./queued-message";
import { isBenignStreamCloseText, stripBenignStreamClose } from "./stream-close";
import { stampToolParts } from "./tool-label";
import { detectBrowserTheme, isThemePreference, readCachedTheme, type ThemePreference } from "./theme";

import { normalizeOptionMemory, type AgentOptionMemory } from "./agent-option-memory";
import { isPlaceholderTitle } from "./title";
import { readStateCache, writeStateCachePatch } from "./state-cache";
import { omitFeishuGroupWelcome } from "./feishu-welcome";

export const STATE_KEY = "opensider/state";

export type StoredMessage = {
  id: string;
  role: "user" | "assistant";
  content: ChatPart[];
  createdAt: string;
  attachments?: ChatMessage["attachments"];
  sender?: string;
  modelId?: string;
  modelName?: string;
  durationMs?: number;
  pending?: boolean;
};

export type Session = {
  retiredAcpIds?: string[];
  historyRevision?: number;
  id: string;
  recoveryPending?: boolean;
  /** Virtual top session backed by the Feishu connector daemon; not bound to a local ACP runtime. */
  feishuMain?: boolean;
  acpSessionId?: string;
  acpByProvider?: Record<string, string>;
  /** 这条会话自己的 Agent（会话级隔离；缺省走旧版全局选择迁移）。 */
  providerId?: string;
  /** 这条会话在每个 Agent 下选的模型（会话 × Agent 粒度，见「模型选择」）。 */
  modelByProvider?: Record<string, string>;
  /** 这条会话自己的配置项值（provider → model → configId → value）。 */
  agentOptionByModel?: AgentOptionMemory;
  /** 最近一次从 Host / Feishu daemon 收到的配置版本，用于避免旧 UI 覆盖新配置。 */
  configRevision?: number;
  title: string;
  titleManual?: boolean;
  createdAt: string;
  updatedAt: string;
  pinnedAt?: string;
  /** 已归档：正文在 Host 的 sessions/<id>.json，状态里只留元数据。 */
  archivedAt?: string;
  parentId?: string;
  forkedFromMessageId?: string;
  pendingForkContext?: string;
  messages: ChatMessage[];
  todos: TodoItem[];
  artifacts?: AttachmentItem[];
};

export const SESSION_DRAWER_MIN = 196;
export const SESSION_DRAWER_MAX = 420;
export const SESSION_DRAWER_DEFAULT = 248;
export const SESSION_DRAWER_MAIN_MIN = 220;

export function clampSessionDrawerWidth(width: number, viewportWidth?: number): number {
  const viewport = viewportWidth ?? (typeof window === "undefined" ? 800 : window.innerWidth);
  const max = Math.min(
    SESSION_DRAWER_MAX,
    Math.max(SESSION_DRAWER_MIN, viewport - SESSION_DRAWER_MAIN_MIN),
  );
  if (!Number.isFinite(width)) return Math.min(max, SESSION_DRAWER_DEFAULT);
  return Math.min(max, Math.max(SESSION_DRAWER_MIN, Math.round(width)));
}

export type AgentMode = "ask" | "workspace" | "auto" | "unattended";

export function isAgentMode(value: unknown): value is AgentMode {
  return value === "ask" || value === "workspace" || value === "auto" || value === "unattended";
}

export function isWorkspaceWritePermission(params: Record<string, unknown>): boolean {
  const toolCall = params.toolCall as { kind?: string; title?: string } | undefined;
  const hay = `${toolCall?.kind ?? ""} ${toolCall?.title ?? ""}`.toLowerCase();
  if (/(execute|shell|bash|terminal|command|fetch|http|network|web_search|mcp)/.test(hay)) return false;
  return /(edit|write|delete|move|create|patch|apply)/.test(hay);
}

export function boundAcpId(session: Session, providerId?: string): string | undefined {
  const pid = providerId || session.providerId;
  if (pid) {
    if (session.acpByProvider && Object.prototype.hasOwnProperty.call(session.acpByProvider, pid)) {
      return session.acpByProvider[pid];
    }
    if (session.acpByProvider && Object.keys(session.acpByProvider).length > 0) return undefined;
  }
  return session.acpSessionId;
}

export function bindAcpSession(session: Session, providerId: string | undefined, acpSessionId: string): Session {
  const acpByProvider = providerId
    ? { ...session.acpByProvider, [providerId]: acpSessionId }
    : session.acpByProvider;
  return { ...session, acpSessionId, acpByProvider };
}

export function applyProviderBinding(sessions: Session[], providerId: string): Session[] {
  return sessions.map((session) => ({
    ...session,
    acpSessionId: session.acpByProvider?.[providerId],
  }));
}

export function autoPermissionOptionId(
  options: Array<{ optionId: string; name: string; kind?: string }>,
): string | undefined {
  const score = (option: { optionId: string; name: string; kind?: string }) => {
    const text = `${option.optionId} ${option.name} ${option.kind ?? ""}`.toLowerCase();
    if (/(reject|deny|cancel|拒绝)/.test(text)) return 0;
    if (/(always|unrestricted|始终)/.test(text)) return 3;
    if (/(once|allow|approve|yes|允许)/.test(text)) return 2;
    return 1;
  };
  return [...options].sort((a, b) => score(b) - score(a))[0]?.optionId;
}

export function autoQuestionAnswers(
  questions: Array<{ id: string; options: Array<{ id: string }> }>,
): Array<{ questionId: string; selectedOptionIds: string[] }> {
  return questions.map((question) => {
    const first = question.options[0]?.id;
    return { questionId: question.id, selectedOptionIds: first ? [first] : [] };
  });
}

export type MainTab = "sessions" | "crons" | "quicks" | "agent" | "connectors" | "feishuGroups" | "settings";

export function isMainTab(value: unknown): value is MainTab {
  return (
    value === "sessions" ||
    value === "crons" ||
    value === "quicks" ||
    value === "agent" ||
    value === "connectors" ||
    value === "feishuGroups" ||
    value === "settings"
  );
}

export type PersistedState = {
  version: 1;
  savedAt?: string;
  locale: Locale;
  theme: ThemePreference;
  selectedId: string;
  selectedModelId?: string;
  selectedModelByProvider?: Record<string, string>;
  agentMode?: AgentMode;
  /** 用户显式选过的 Agent 模式，按 provider 分开记：模式集合是每家自己的。 */
  agentModeByProvider?: Record<string, string>;
  /** 旧版按 provider → configId 记的配置项值；读取时迁移到当前选中模型下。 */
  agentOptionByProvider?: Record<string, Record<string, string>>;
  /** 用户显式选过的会话配置项值，按 provider → model → configId 记（不同模型互不影响）。 */
  agentOptionByModel?: AgentOptionMemory;
  selectedProviderId?: string;
  onboardingCompleted?: boolean;
  activeTab?: MainTab;
  drawerPinned?: boolean;
  /** @deprecated 旧版抽屉开合状态；没有 drawerPinned 时迁移为常驻。 */
  sessionsOpen?: boolean;
  sessionDrawerWidth?: number;
  /** Unsent messages per local session id. Absent on states written before queues persisted. */
  queues?: Record<string, QueuedMessage[]>;
  /** Last agent-reported context usage per local session id. */
  contextUsageBySession?: Record<string, ContextUsage>;
  sessions: Array<Omit<Session, "messages"> & { messages: StoredMessage[] }>;
};

export function settleFinishedContent(content: ChatPart[]): ChatPart[] {
  const stamped = stampToolParts(content);
  let changed = stamped !== content;
  const next = stamped.flatMap((part) => {
    if (part.type === "tool-call") {
      const status = part.status ?? "pending";
      if (status !== "pending" && status !== "in_progress") return [part];
      changed = true;
      return [{ ...part, status: "completed" as const }];
    }
    if ((part.type === "text" || part.type === "reasoning") && isBenignStreamCloseText(part.text)) {
      const text = stripBenignStreamClose(part.text);
      changed = true;
      return text ? [{ ...part, text }] : [];
    }
    return [part];
  });
  return changed ? next : content;
}

function truncatePart(part: ChatPart): ChatPart {
  if (part.type !== "tool-call") return part;
  const result = part.result;
  if (typeof result === "string" && result.length > 8000) {
    return { ...part, result: `${result.slice(0, 8000)}…` };
  }
  try {
    const raw = JSON.stringify(result);
    if (raw && raw.length > 8000) {
      return { ...part, result: `${raw.slice(0, 8000)}…` };
    }
  } catch {
    // keep as-is
  }
  return part;
}

/**
 * Cheap identity for deciding whether a session needs to be persisted. It deliberately
 * avoids serializing the transcript body: unchanged large sessions stay untouched, while
 * every live update changes `updatedAt` (and the tail/config fields cover metadata edits).
 */
export function sessionFingerprint(input: Session | PersistedState["sessions"][number]): string {
  type Part = { type?: string; toolCallId?: unknown; status?: unknown; result?: unknown; text?: string };
  type Message = {
    id?: unknown;
    role?: unknown;
    durationMs?: unknown;
    pending?: unknown;
    awaitingSteer?: unknown;
    content?: Part[];
  };
  const session = input as unknown as {
    id: string;
    updatedAt?: string;
    title?: string;
    titleManual?: boolean;
    pinnedAt?: string;
    archivedAt?: string;
    providerId?: string;
    feishuMain?: boolean;
    acpSessionId?: string;
    acpByProvider?: unknown;
    modelByProvider?: unknown;
    agentOptionByModel?: unknown;
    configRevision?: number;
    historyRevision?: number;
    recoveryPending?: boolean;
    pendingForkContext?: string;
    todos?: unknown[];
    artifacts?: Array<{ path?: string }>;
    messages?: Message[];
  };
  const messages = session.messages ?? [];
  const last = messages[messages.length - 1];
  const parts = (last?.content ?? []).map((part) => {
    if (part.type === "tool-call") {
      let resultSize = -1;
      if (typeof part.result === "string") resultSize = part.result.length;
      else if (part.result != null) {
        try {
          resultSize = JSON.stringify(part.result)?.length ?? -1;
        } catch {
          resultSize = -2;
        }
      }
      return ["tool", part.toolCallId, part.status ?? "", resultSize];
    }
    if (part.type === "text" || part.type === "reasoning") return [part.type, part.text?.length ?? 0];
    return [part.type];
  });
  return JSON.stringify([
    session.id,
    session.updatedAt,
    session.title,
    session.titleManual ?? false,
    session.pinnedAt ?? "",
    session.archivedAt ?? "",
    session.providerId ?? "",
    session.feishuMain ?? false,
    session.acpSessionId ?? "",
    session.acpByProvider ?? null,
    session.modelByProvider ?? null,
    session.agentOptionByModel ?? null,
    session.configRevision ?? 0,
    session.historyRevision ?? 0,
    session.recoveryPending ?? false,
    session.pendingForkContext?.length ?? 0,
    session.todos?.length ?? 0,
    (session.artifacts ?? []).map((item) => item?.path ?? ""),
    messages.length,
    last?.id ?? "",
    last?.role ?? "",
    last?.durationMs ?? -1,
    last?.pending ?? false,
    last?.awaitingSteer ?? false,
    last?.content?.length ?? 0,
    parts,
  ]);
}

export function serializeSession(session: Session): PersistedState["sessions"][number] {
  return {
    ...session,
    messages: session.messages.map((message) => ({
      ...message,
      createdAt: message.createdAt instanceof Date ? message.createdAt.toISOString() : String(message.createdAt),
      content: message.content.map(truncatePart),
      // 「等 Agent 接手」只对正在跑的这一轮有意义，重开面板后没有那一轮了。
      awaitingSteer: undefined,
    })),
  };
}

const CURRENT_TAB_PREFIX = /^\[Current tab\] [^\n]*(?:\n\n)?/;
const FORK_WRAP_PREFIX = /^\[Forked thread context[^\]]*\]\s*(?:\n\n)?/;

export function stripEnvPrompt(text: string): string {
  return text.replace(CURRENT_TAB_PREFIX, "").replace(FORK_WRAP_PREFIX, "").trimStart();
}

function looksCollapsed(text: string): boolean {
  return (
    CURRENT_TAB_PREFIX.test(text) ||
    FORK_WRAP_PREFIX.test(text) ||
    (/\n\nUser: /.test(text) && /\n(?:\n)?Assistant: /.test(text))
  );
}

function trySplitForkTranscript(text: string): ChatMessage[] | undefined {
  const body = stripEnvPrompt(text);
  const chunks = body.split(/\n\n(?=(?:User|Assistant): )/);
  if (chunks.length < 2) return undefined;
  const messages: ChatMessage[] = [];
  const now = Date.now();
  for (const [index, chunk] of chunks.entries()) {
    const match = chunk.match(/^(User|Assistant):\s*/);
    if (!match) {
      const leftover = chunk.trim();
      if (!leftover) continue;
      const last = messages[messages.length - 1];
      if (last?.role === "assistant") {
        messages.push({
          id: crypto.randomUUID(),
          role: "user",
          content: [{ type: "text", text: leftover }],
          createdAt: new Date(now + index),
        });
      } else if (last) {
        const part = last.content[0];
        if (part?.type === "text") {
          messages[messages.length - 1] = {
            ...last,
            content: [{ type: "text", text: `${part.text}\n\n${leftover}` }],
          };
        }
      }
      continue;
    }
    messages.push({
      id: crypto.randomUUID(),
      role: match[1] === "User" ? "user" : "assistant",
      content: [{ type: "text", text: chunk.slice(match[0].length).trim() }],
      createdAt: new Date(now + index),
    });
  }
  return messages.length >= 2 ? messages : undefined;
}

export function repairCollapsedMessages(messages: ChatMessage[]): ChatMessage[] {
  if (messages.length === 0) return messages;
  const firstUser = messages.find((message) => message.role === "user");
  const raw = firstUser ? textOf(firstUser.content) : "";
  if (firstUser && messages.filter(message => message.role === "user").length === 1 && looksCollapsed(raw)) {
    const split = trySplitForkTranscript(raw);
    if (split) {
      const rest = messages.filter((message) => message.id !== firstUser.id);
      const lastSplit = split[split.length - 1];
      const lastRest = rest[rest.length - 1];
      if (lastRest?.role === "assistant" && lastSplit?.role === "assistant") {
        return [...split.slice(0, -1), lastRest];
      }
      if (lastRest?.role === "assistant" && lastSplit?.role === "user") {
        return [...split, lastRest];
      }
      return split;
    }
  }
  return messages.map((message) => {
    if (message.role !== "user") return message;
    const rawText = textOf(message.content);
    const stripped = stripEnvPrompt(rawText);
    if (!stripped || stripped === rawText) return message;
    return {
      ...message,
      content: [{ type: "text", text: stripped }, ...message.content.filter((part) => part.type !== "text")],
    };
  });
}

export function hydrateSession(session: PersistedState["sessions"][number]): Session {
  const messages = (session.recoveryPending ? (messages: ChatMessage[]) => messages : repairCollapsedMessages)(
    omitFeishuGroupWelcome(session.messages).map((message) => {
      const next = {
        ...message,
        createdAt: new Date(message.createdAt),
      };
      const stamped = stampToolParts(next.content);
      const settled =
        next.role === "assistant" && next.durationMs != null ? settleFinishedContent(stamped) : stamped;
      return settled === next.content ? next : { ...next, content: settled };
    }),
  );
  const strippedTitle = stripEnvPrompt(typeof session.title === "string" ? session.title : "");
  const title = isPlaceholderTitle(strippedTitle) ? "" : strippedTitle;
  return {
    ...session,
    title,
    messages,
    todos: session.todos ?? [],
    artifacts: Array.isArray(session.artifacts) ? session.artifacts : [],
  };
}

/** 归档会话从 Host 取回的正文；字段都按可选处理，坏文件不至于把面板打崩。 */
export type ArchivedSessionBody = {
  messages?: StoredMessage[];
  todos?: TodoItem[];
  artifacts?: AttachmentItem[];
  pendingForkContext?: string;
};

export function restoreSessionBody(session: Session, body: ArchivedSessionBody): Session {
  const restored = hydrateSession({
    ...session,
    messages: Array.isArray(body.messages) ? body.messages : [],
    todos: Array.isArray(body.todos) ? body.todos : [],
    artifacts: Array.isArray(body.artifacts) ? body.artifacts : [],
    pendingForkContext: typeof body.pendingForkContext === "string" ? body.pendingForkContext : undefined,
  });
  return { ...restored, archivedAt: undefined };
}

export function emptySession(partial?: Partial<Session>): Session {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: "",
    createdAt: now,
    updatedAt: now,
    messages: [],
    todos: [],
    artifacts: [],
    ...partial,
  };
}

export { isPlaceholderTitle };
export { textOf } from "./fork-context";

export function buildForkContext(messages: ChatMessage[]): string {
  return buildForkContextFrom(messages, displayMentionText);
}

export function wrapForkContext(context: string): string {
  return `[Forked thread context — prior messages only. Do not mention this wrapper. Wait for the user's question below.]\n\n${context}`;
}

export type LoadedState = {
  savedAt?: string;
  locale: Locale;
  theme: ThemePreference;
  selectedId: string;
  selectedModelId: string;
  selectedModelByProvider: Record<string, string>;
  agentMode: AgentMode;
  agentModeByProvider: Record<string, string>;
  agentOptionByModel: AgentOptionMemory;
  selectedProviderId: string;
  onboardingCompleted: boolean;
  activeTab: MainTab;
  drawerPinned: boolean;
  sessionDrawerWidth: number;
  sessions: Session[];
  queues: Record<string, QueuedMessage[]>;
  contextUsageBySession: Record<string, ContextUsage>;
};

function migrateSessionBindings(session: Session, fallbackProviderId: string): Session {
  const providerId = session.providerId || fallbackProviderId;
  let next: Session = providerId ? { ...session, providerId } : session;
  if (!providerId) return next;
  if (next.acpByProvider?.[providerId]) {
    return { ...next, acpSessionId: next.acpByProvider[providerId] };
  }
  if (!next.acpSessionId) return next;
  return {
    ...next,
    acpByProvider: { ...next.acpByProvider, [providerId]: next.acpSessionId },
  };
}

function mergeOptionMemoryDefaults(own: AgentOptionMemory, defaults: AgentOptionMemory): AgentOptionMemory {
  const out: AgentOptionMemory = {};
  for (const [providerId, models] of Object.entries(defaults)) {
    out[providerId] = {};
    for (const [modelId, values] of Object.entries(models)) {
      out[providerId][modelId] = { ...values };
    }
  }
  for (const [providerId, models] of Object.entries(own)) {
    if (!out[providerId]) out[providerId] = {};
    for (const [modelId, values] of Object.entries(models)) {
      out[providerId][modelId] = { ...(out[providerId][modelId] ?? {}), ...values };
    }
  }
  return out;
}

function emptyLoaded(savedAt?: string): LoadedState {
  return {
    savedAt,
    locale: readCachedLocale() ?? detectBrowserLocale(),
    theme: readCachedTheme() ?? detectBrowserTheme(),
    selectedId: "",
    selectedModelId: "",
    selectedModelByProvider: {},
    agentMode: "ask",
    agentModeByProvider: {},
    agentOptionByModel: {},
    selectedProviderId: "",
    onboardingCompleted: false,
    activeTab: "sessions",
    drawerPinned: false,
    sessionDrawerWidth: SESSION_DRAWER_DEFAULT,
    sessions: [],
    queues: {},
    contextUsageBySession: {},
  };
}

function isAttachmentItem(value: unknown): value is AttachmentItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.path === "string" && item.path.length > 0 && typeof item.name === "string";
}

/** Restore only queue entries that still belong to a live session and carry usable content. */
function hydrateQueues(raw: unknown, sessions: Session[]): Record<string, QueuedMessage[]> {
  if (!raw || typeof raw !== "object") return {};
  const live = new Set(sessions.map((session) => session.id));
  const result: Record<string, QueuedMessage[]> = {};
  for (const [sessionId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!live.has(sessionId) || !Array.isArray(value)) continue;
    const items: QueuedMessage[] = [];
    for (const entry of value) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      const text = typeof item.text === "string" ? item.text : "";
      const attachments = Array.isArray(item.attachments)
        ? item.attachments.filter(isAttachmentItem)
        : [];
      if (!text.trim() && attachments.length === 0) continue;
      const source = item.source === "panel" || item.source === "feishu" ? item.source : undefined;
      items.push({
        id: typeof item.id === "string" && item.id ? item.id : `queue-${Date.now()}-${items.length}`,
        text,
        attachments,
        ...(source ? { source } : {}),
      });
    }
    if (items.length > 0) result[sessionId] = items;
  }
  return result;
}

export function fromPersisted(data: PersistedState | undefined | null): LoadedState {
  if (!data || data.version !== 1 || !Array.isArray(data.sessions)) {
    return emptyLoaded(data?.savedAt);
  }
  const hasHistory = hasSessionHistory(data.sessions);
  const onboardingCompleted = data.onboardingCompleted === true || hasHistory;
  const selectedProviderId = data.selectedProviderId || (onboardingCompleted ? "cursor" : "");
  const selectedModelByProvider = data.selectedModelByProvider ?? {};
  const agentModeByProvider = data.agentModeByProvider ?? {};
  const agentOptionByModel = normalizeOptionMemory({
    byModel: data.agentOptionByModel,
    legacyByProvider: data.agentOptionByProvider,
    selectedModelByProvider,
  });
  const sessions = data.sessions
    .map(hydrateSession)
    .map((session) => (selectedProviderId ? migrateSessionBindings(session, selectedProviderId) : session))
    .map((session) => {
      const own = normalizeOptionMemory({ byModel: session.agentOptionByModel });
      const merged = mergeOptionMemoryDefaults(own, agentOptionByModel);
      return Object.keys(merged).length > 0 ? { ...session, agentOptionByModel: merged } : session;
    });
  const selectedId = sessions.some((session) => session.id === data.selectedId)
    ? data.selectedId
    : (sessions[0]?.id ?? "");
  const selectedModelId =
    (selectedProviderId && selectedModelByProvider[selectedProviderId]) || data.selectedModelId || "";
  const contextUsageBySession: Record<string, ContextUsage> = {};
  const rawUsage = data.contextUsageBySession as Record<string, unknown> | undefined;
  if (rawUsage && typeof rawUsage === "object") {
    for (const [sessionId, value] of Object.entries(rawUsage)) {
      if (!sessionId || !value || typeof value !== "object") continue;
      const entry = value as { used?: unknown; size?: unknown; cost?: { amount?: unknown; currency?: unknown } };
      const used = Number(entry.used);
      const size = Number(entry.size);
      if (!Number.isFinite(used) || !Number.isFinite(size) || size <= 0) continue;
      const amount = Number(entry.cost?.amount);
      contextUsageBySession[sessionId] = {
        used,
        size,
        cost: Number.isFinite(amount)
          ? { amount, currency: typeof entry.cost?.currency === "string" ? entry.cost.currency : undefined }
          : undefined,
      };
    }
  }
  return {
    savedAt: data.savedAt,
    locale: data.locale === "zh" || data.locale === "en" ? data.locale : (readCachedLocale() ?? detectBrowserLocale()),
    theme: isThemePreference(data.theme) ? data.theme : (readCachedTheme() ?? detectBrowserTheme()),
    selectedId,
    selectedModelId,
    selectedModelByProvider,
    agentMode: isAgentMode(data.agentMode) ? data.agentMode : "ask",
    agentModeByProvider,
    agentOptionByModel,
    selectedProviderId,
    onboardingCompleted,
    activeTab: isMainTab(data.activeTab) ? data.activeTab : "sessions",
    drawerPinned: data.drawerPinned !== undefined ? data.drawerPinned === true : data.sessionsOpen === true,
    sessionDrawerWidth: clampSessionDrawerWidth(data.sessionDrawerWidth ?? SESSION_DRAWER_DEFAULT),
    sessions,
    queues: hydrateQueues(data.queues, sessions),
    contextUsageBySession,
  };
}

export function parseHostState(raw: Record<string, unknown> | null): LoadedState | undefined {
  if (!raw || raw.version !== 1 || !Array.isArray(raw.sessions)) return undefined;
  return fromPersisted(raw as PersistedState);
}

import { hasSessionHistory } from "./host-mirror";

export { acceptHostMirror, hasSessionHistory, preferHostState } from "./host-mirror";

export function toPersistedState(state: {
  locale: Locale;
  theme: ThemePreference;
  selectedId: string;
  selectedModelId: string;
  selectedModelByProvider: Record<string, string>;
  agentMode: AgentMode;
  agentModeByProvider: Record<string, string>;
  agentOptionByModel: AgentOptionMemory;
  selectedProviderId: string;
  onboardingCompleted: boolean;
  activeTab: MainTab;
  drawerPinned: boolean;
  sessionDrawerWidth: number;
  sessions: Session[];
  queues: Record<string, QueuedMessage[]>;
  contextUsageBySession?: Record<string, ContextUsage>;
}): PersistedState {
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    locale: state.locale,
    theme: state.theme,
    selectedId: state.selectedId,
    selectedModelId: state.selectedModelId,
    selectedModelByProvider: state.selectedModelByProvider,
    agentMode: state.agentMode,
    agentModeByProvider: Object.keys(state.agentModeByProvider).length ? state.agentModeByProvider : undefined,
    agentOptionByModel: Object.keys(state.agentOptionByModel).length ? state.agentOptionByModel : undefined,
    selectedProviderId: state.selectedProviderId || undefined,
    onboardingCompleted: state.onboardingCompleted || undefined,
    activeTab: state.activeTab,
    drawerPinned: state.drawerPinned,
    sessionDrawerWidth: clampSessionDrawerWidth(state.sessionDrawerWidth),
    ...(Object.keys(state.queues).length ? { queues: state.queues } : {}),
    ...(state.contextUsageBySession && Object.keys(state.contextUsageBySession).length
      ? { contextUsageBySession: state.contextUsageBySession }
      : {}),
    sessions: state.sessions.map(serializeSession),
  };
}

export async function loadState(): Promise<LoadedState> {
  try {
    const cached = await readStateCache<PersistedState>();
    if (cached) return fromPersisted(cached);
  } catch (error) {
    console.warn("opensider: state cache read failed", error);
  }
  const raw = await chrome.storage.local.get(STATE_KEY);
  const legacy = raw[STATE_KEY] as PersistedState | undefined;
  if (legacy?.sessions?.length) await saveState(legacy);
  return fromPersisted(legacy);
}

export function stateSettings(payload: PersistedState): PersistedState {
  return { ...payload, sessions: [], queues: undefined };
}

let cacheWrites: Promise<void> = Promise.resolve();

/**
 * Persist profile meta plus only the changed sessions (payload.sessions is the changed
 * subset). `sessionOrder` is the complete ordered id list so the cache can rebuild the
 * original sessions array and remove deleted records.
 */
export function saveStatePatch(payload: PersistedState, sessionOrder: string[]): Promise<void> {
  const write = async () => {
    try {
      const { sessions, ...meta } = payload;
      // Commit the cache before replacing a legacy storage value with settings.
      await writeStateCachePatch(meta, sessions, sessionOrder);
      await chrome.storage.local.set({ [STATE_KEY]: stateSettings(payload) });
    } catch (error) {
      console.warn("opensider: local state write failed", error);
    }
  };
  cacheWrites = cacheWrites.then(write, write);
  return cacheWrites;
}

export function saveState(payload: PersistedState): Promise<void> {
  return saveStatePatch(payload, payload.sessions.map((session) => session.id));
}

export function wrapAttachments(text: string, items: AttachmentItem[]): string {
  const files = items.filter((item) => item.kind !== "element");
  const elements = items.filter((item) => item.kind === "element");
  const parts: string[] = [];
  if (text) parts.push(text);
  if (files.length > 0) {
    parts.push(
      `[Attachments]\nLocal paths. Read these files or folders if needed.\n${files
        .map((item) => `- ${item.path}`)
        .join("\n")}`,
    );
  }
  if (elements.length > 0) {
    parts.push(
      `[Picked page elements]\nThe user picked these elements on the current browser tab. They want you to inspect and/or operate on them. Use page tools with args.selector set to the exact CSS selector below (or match the same control in browser/interactive.md and use args.index). Do not treat these as files.\n${elements
        .map((item) => `- ${item.path}`)
        .join("\n")}`,
    );
  }
  return parts.join("\n\n");
}

/**
 * `/a /b` 前缀：斜杠语法只有落在**整个提示词**的最前面才会被 CLI 当 skill 调用，而 Host
 * 还会在正文前面拼当前标签页信息，所以这一段要单独交给 Host 去拼（见 internal/host 的 prompt
 * 分发）。正文里保留同样的 `/name`，人看着也一致。
 *
 * 前缀只从**芯片**推导，不去认用户手打的文本：`/usr/local/bin is broken` 这种正文不能被当成
 * skill。
 */
export function wrapUserPrompt(
  text: string,
  items: AttachmentItem[],
  skills: SkillItem[] = [],
): { skillPrefix: string; body: string } {
  const { display, appendix } = wrapUserMentions(text, skills);
  const names = leadingSkillNames(text);
  const skillPrefix = names.map((name) => `/${name}`).join(" ");
  const body = wrapAttachments(stripLeadingSkills(display, names), items);
  return { skillPrefix, body: [body, appendix].filter(Boolean).join("\n\n") };
}
