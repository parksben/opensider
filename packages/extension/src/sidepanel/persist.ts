import type { AttachmentItem, SkillItem } from "@shared";
import type { ChatMessage, ChatPart, TodoItem } from "./chat-types";
import { detectBrowserLocale, readCachedLocale, type Locale } from "./i18n";
import { displayMentionText, leadingSkillNames, stripLeadingSkills, wrapUserMentions } from "./mentions";
import type { QueuedMessage } from "./queued-message";
import { isBenignStreamCloseText, stripBenignStreamClose } from "./stream-close";
import { stampToolParts } from "./tool-label";
import { detectBrowserTheme, isThemePreference, readCachedTheme, type ThemePreference } from "./theme";

import { readStateCache, writeStateCache } from "./state-cache";

export const STATE_KEY = "opensider/state";

export type StoredMessage = {
  id: string;
  role: "user" | "assistant";
  content: ChatPart[];
  createdAt: string;
  attachments?: ChatMessage["attachments"];
  modelId?: string;
  modelName?: string;
  durationMs?: number;
  pending?: boolean;
};

export type Session = {
  id: string;
  recoveryPending?: boolean;
  acpSessionId?: string;
  acpByProvider?: Record<string, string>;
  /** 这条会话在每个 Agent 下选的模型（会话 × Agent 粒度，见「模型选择」）。 */
  modelByProvider?: Record<string, string>;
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
  if (providerId && session.acpByProvider?.[providerId]) return session.acpByProvider[providerId];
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
  /** 用户显式选过的会话配置项值（推理档位、模型开关…），按 provider → configId 分开记。 */
  agentOptionByProvider?: Record<string, Record<string, string>>;
  selectedProviderId?: string;
  onboardingCompleted?: boolean;
  sessionsOpen?: boolean;
  sessionDrawerWidth?: number;
  /** Unsent messages per local session id. Absent on states written before queues persisted. */
  queues?: Record<string, QueuedMessage[]>;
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
    session.messages.map((message) => {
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
  const title = nextSessionTitle(session, messages);
  return {
    ...session,
    title: stripEnvPrompt(title) || title,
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

export function isPlaceholderTitle(title: string | undefined): boolean {
  const value = title?.trim() ?? "";
  if (!value) return true;
  return /^(new chat|新会话)$/i.test(value);
}

export function nextSessionTitle(
  session: Pick<Session, "title" | "titleManual">,
  messages: ChatMessage[],
): string {
  if (session.titleManual && !isPlaceholderTitle(session.title)) return session.title;
  return titleFromMessages(messages) || (isPlaceholderTitle(session.title) ? "" : session.title);
}

export function titleFromMessages(messages: ChatMessage[]): string {
  const first = messages.find((message) => message.role === "user" && !message.pending);
  const text = stripEnvPrompt(
    first?.content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("")
      .trim() ?? "",
  );
  const source = displayMentionText(text) || first?.attachments?.[0]?.name || "";
  return summarizeTitle(source);
}

function summarizeTitle(raw: string): string {
  const line =
    raw
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((part) => part.trim())
      .find(Boolean) ?? "";
  const cleaned = line.replace(/^#{1,6}\s+/, "").replace(/\s+/g, " ").trim();
  return cleaned;
}

export function textOf(content: ChatPart[]): string {
  return content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

export function buildForkContext(messages: ChatMessage[]): string {
  const body = messages
    // 还没发出去的引导消息不属于历史，不能被带进 fork 的前文。
    .filter((message) => !message.pending)
    .map((message) => {
      const text = displayMentionText(textOf(message.content)).trim();
      const tools = message.content
        .filter((part) => part.type === "tool-call")
        .map((part) => `[${part.toolName} ${part.status ?? ""}]`)
        .join(" ");
      const line = [text, tools].filter(Boolean).join(" ");
      return `${message.role === "user" ? "User" : "Assistant"}: ${line}`;
    })
    .join("\n\n");
  return body.length > 12_000 ? `${body.slice(0, 12_000)}…` : body;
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
  agentOptionByProvider: Record<string, Record<string, string>>;
  selectedProviderId: string;
  onboardingCompleted: boolean;
  sessionsOpen: boolean;
  sessionDrawerWidth: number;
  sessions: Session[];
  queues: Record<string, QueuedMessage[]>;
};

function migrateSessionBindings(session: Session, providerId: string): Session {
  if (session.acpByProvider?.[providerId]) {
    return { ...session, acpSessionId: session.acpByProvider[providerId] };
  }
  if (!session.acpSessionId) return session;
  return {
    ...session,
    acpByProvider: { ...session.acpByProvider, [providerId]: session.acpSessionId },
  };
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
    agentOptionByProvider: {},
    selectedProviderId: "",
    onboardingCompleted: false,
    sessionsOpen: false,
    sessionDrawerWidth: SESSION_DRAWER_DEFAULT,
    sessions: [],
    queues: {},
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
      items.push({
        id: typeof item.id === "string" && item.id ? item.id : `queue-${Date.now()}-${items.length}`,
        text,
        attachments,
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
  const sessions = data.sessions
    .map(hydrateSession)
    .map((session) => (selectedProviderId ? migrateSessionBindings(session, selectedProviderId) : session));
  const selectedId = sessions.some((session) => session.id === data.selectedId)
    ? data.selectedId
    : (sessions[0]?.id ?? "");
  const selectedModelByProvider = data.selectedModelByProvider ?? {};
  const agentModeByProvider = data.agentModeByProvider ?? {};
  const agentOptionByProvider = data.agentOptionByProvider ?? {};
  const selectedModelId =
    (selectedProviderId && selectedModelByProvider[selectedProviderId]) || data.selectedModelId || "";
  return {
    savedAt: data.savedAt,
    locale: data.locale === "zh" || data.locale === "en" ? data.locale : (readCachedLocale() ?? detectBrowserLocale()),
    theme: isThemePreference(data.theme) ? data.theme : (readCachedTheme() ?? detectBrowserTheme()),
    selectedId,
    selectedModelId,
    selectedModelByProvider,
    agentMode: isAgentMode(data.agentMode) ? data.agentMode : "ask",
    agentModeByProvider,
    agentOptionByProvider,
    selectedProviderId,
    onboardingCompleted,
    sessionsOpen: data.sessionsOpen === true,
    sessionDrawerWidth: clampSessionDrawerWidth(data.sessionDrawerWidth ?? SESSION_DRAWER_DEFAULT),
    sessions,
    queues: hydrateQueues(data.queues, sessions),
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
  agentOptionByProvider: Record<string, Record<string, string>>;
  selectedProviderId: string;
  onboardingCompleted: boolean;
  sessionsOpen: boolean;
  sessionDrawerWidth: number;
  sessions: Session[];
  queues: Record<string, QueuedMessage[]>;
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
    agentOptionByProvider: Object.keys(state.agentOptionByProvider).length ? state.agentOptionByProvider : undefined,
    selectedProviderId: state.selectedProviderId || undefined,
    onboardingCompleted: state.onboardingCompleted || undefined,
    sessionsOpen: state.sessionsOpen,
    sessionDrawerWidth: clampSessionDrawerWidth(state.sessionDrawerWidth),
    ...(Object.keys(state.queues).length ? { queues: state.queues } : {}),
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

export function saveState(payload: PersistedState): Promise<void> {
  const write = async () => {
    try {
      // Commit the full cache before replacing a legacy storage value with settings.
      await writeStateCache(payload);
      await chrome.storage.local.set({ [STATE_KEY]: stateSettings(payload) });
    } catch (error) {
      console.warn("opensider: local state write failed", error);
    }
  };
  cacheWrites = cacheWrites.then(write, write);
  return cacheWrites;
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
