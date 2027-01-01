import { acceptsReplayBranch, shouldScrollFeishuAcceptance } from "./replay-boundary";
import { mergeInteractions, pendingInteractionForSession, type FeishuInteraction } from "./feishu-interaction";
import type {
  AgentInfo,
  AgentModeOption,
  AgentModel,
  AgentOption,
  AgentProgress,
  AttachmentItem,
  AutomationState,
  BrowserCommand,
  BrowserResult,
  ConnectorJournalEvent,
  ConnectorOnboarding,
  ConnectorView,
  ContextUsage,
  DaemonStatus,
  FeishuBinding,
  CurrentPage,
  ExtToHost,
  HostToExt,
  HostStatusState,
  FsPickMode,
  SkillItem,
  SystemPermission,
  SystemPermissionsReport,
  TabControlState,
} from "@shared";
import { HANDOFF_CARD_TTL_MS } from "@shared";
import { ChevronRight, MousePointer2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { encodeImageBlob } from "../image-encode";
import { fileToBase64, type DropPlan } from "./file-drop";
import { blobUrlFromBase64Chunks, isAttachedImagePath } from "./image-preview";
import {
  applyAcpUpdate,
  applyBrowserTool,
  createUserMessage,
  usageFromUpdate,
} from "./acp-messages";
import { applyTurnSnapshot } from "./turn-replay";
import { canPreviewArtifact } from "./artifact-preview";
import { browserToolId, browserUpdateAccepted } from "./tool-presence";
import { ARCHIVE_CHECK_MS, ARCHIVE_REQUEST_TIMEOUT_MS, ARCHIVE_RETRY_MS, pickSessionsToArchive } from "./archive";
import { StateChunkSink } from "../state-transfer";
import { mergeMissingHostSessions, mergeRecoveredSessions } from "./recovery-merge";
import {
  filterBuriedSessions,
  filterMessagesAfterDeletion,
  isTimestampAfterDeletion,
  mergeDeletedSessions,
  pruneDeletedSessions,
  sameDeletedSessions,
  type DeletedSessions,
} from "./session-tombstones";
import { checkpointRestoreTarget } from "./checkpoint";
import { connectSidebar } from "./bridge";
import type { ChatMessage, PermissionRequest, PlanPrompt, QuestionPrompt, TodoItem } from "./chat-types";
import { BridgeSetup } from "./components/BridgeSetup";
import { ChatPane } from "./components/ChatPane";
import { CronListPage, QuickListPage } from "./components/AutomationPages";
import { CronHistoryPage } from "./components/AutomationHistoryPage";
import { AutomationModal, type AutomationDialogState, type AutomationMeta, type AutomationRequester } from "./components/AutomationModal";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { ControlBanner, type BorrowRequest } from "./components/ControlBanner";
import {
  FormRequestCard,
  TakeoverCard,
  type FormRequestCardData,
  type TakeoverCardData,
} from "./components/HumanCards";
import { AgentPage } from "./components/AgentPage";
import { AgentNoticeModal } from "./components/AgentNoticeModal";
import { AgentTutorialModal } from "./components/AgentTutorialModal";
import { ConnectorsPage, type ConnectorsData } from "./components/ConnectorsPage";
import { FeishuGroupsPage } from "./components/FeishuGroupsPage";
import { Header } from "./components/Header";
import { NavRail } from "./components/NavRail";
import { consumeDockUnpinned, dockPanelToSidebar, isPanelWindow, openPanelWindow } from "./panel-host";
import { COMPOSER_ACTION_FLAT_PX, ICON_ONLY_MAIN_PX, MODEL_NARROW_MAIN_PX } from "./layout";
import { PermissionBar } from "./components/PermissionBar";
import { SessionDrawer } from "./components/SessionDrawer";
import { SettingsPage } from "./components/SettingsPage";
import { UpdateDialog } from "./components/UpdateDialog";
import { UninstallDialog } from "./components/UninstallDialog";
import { automationText } from "./automation-copy";
import { connectorErrorText } from "./connector-errors";
import { connectorSetupPrompt, type ConnectorSetupOptions } from "./connector-setup";
import { applyLocale, detectBrowserLocale, readCachedLocale, t, type Locale } from "./i18n";
import { settlePeerProbe } from "./peer-probe";
import { displayMentionText, mentionsOf } from "./mentions";
import { buildTitlePrompt, resolveTitleResponse, titleRequestDecision, titleSeed, type TitleJob } from "./title";
import { BindRegistry, findSessionIdByAcpId } from "./session-bind";
import { IDLE_STEER_BOUNDARY, steerBoundaryStep, type SteerBoundaryState } from "./steer-boundary";
import { cardBelongsToSession, sessionAcpIds } from "./session-ids";
import { optionApplyKey, optionMemoryFor, planOptionMemory, rememberOption, type AgentOptionMemory } from "./agent-option-memory";
import { enabledAgents, isLastEnabledAgent, pickAgentCandidate, pickInstallHelper } from "./agent-selection";
import {
  AGENT_INSTALL_POLL_MS,
  AGENT_INSTALL_TIMEOUT_MS,
  agentInstallPrompt,
  clearAgentInstallRecord,
  readAgentInstallRecord,
  saveAgentInstallRecord,
  type AgentInstallRecord,
} from "./agent-install";
import { adoptableCurrentId, modelForSession, withSessionModel } from "./model-memory";
import {
  cloneOptionMemory,
  sessionOptionValues,
  sessionProviderId,
  withSessionModelFor,
  withSessionOption,
  withSessionOptionValues,
  withSessionProvider,
} from "./session-config";
import {
  canAutoPopupRelease,
  displayVersion,
  isNewer,
  parseReleasePopupAt,
  RELEASE_POPUP_KEY,
  type ReleaseCheckState,
} from "./version";
import {
  applyResolvedTheme,
  resolveTheme,
  watchSystemTheme,
  applyThemePreference,
  detectBrowserTheme,
  readCachedTheme,
  type ThemePreference,
} from "./theme";
import type { QueuedMessage } from "./queued-message";
import {
  acceptHostMirror,
  buildForkContext,
  bindAcpSession,
  boundAcpId,
  clampSessionDrawerWidth,
  emptySession,
  loadState,
  parseHostState,
  preferHostState,
  saveStatePatch,
  sessionFingerprint,
  SESSION_DRAWER_DEFAULT,
  settleFinishedContent,
  isPlaceholderTitle,
  stripEnvPrompt,
  toPersistedState,
  wrapUserPrompt,
  wrapForkContext,
  restoreSessionBody,
  textOf,
  type ArchivedSessionBody,
  type LoadedState,
  type MainTab,
  type Session,
} from "./persist";
import { isFeishuGroupWelcomeMessage } from "./feishu-welcome";
import { detachFeishuBinding } from "./feishu-detach";
import { mergeFeishuAssistantMessage, mergeFeishuJournalMessages, parseFeishuStreamEvent } from "./feishu-stream";
import { pickSelectableSessionId } from "./session-selection";

/** 扩展自己的版本（manifest version）。模块级取一次：侧栏多处要拿它和最新 release 比。 */
const EXTENSION_VERSION = chrome.runtime.getManifest().version;
/** How long the bridge may take to answer a file upload before we call it silent. */
const HOST_FILE_TIMEOUT_MS = 20_000;
/** 「暂无新版本」/「检查失败」这类结果提示亮多久。 */
const CHECK_FEEDBACK_MS = 1500;
/** 手点检查后等 Host 回话的上限；超了就当没检查成（离线 / 桥接没起来）。 */
const CHECK_WATCHDOG_MS = 8000;
/** 光标离开自动收起抽屉后的收起延迟：留一点缓冲，快速移回可继续展示。 */
const DRAWER_CLOSE_DELAY_MS = 300;
/**
 * 状态持久化的合并窗口。一次流式回复里 `sessions` 会被改几十次，每次都序列化整份状态
 * （含所有会话正文）并写出去会持续占满主线程；等这一小段时间只写最后一次，内容不变、
 * CPU 从「每字一遍」降到「每 500ms 一遍」。
 */
const PERSIST_DEBOUNCE_MS = 500;
/**
 * 会话相关消息：hydration 完成前先暂存、完成后按序重放。打开面板的头几百毫秒里，后台
 * 任务的补发（`turns.running` / `turn.replay` / 未答交互卡）可能先于本地状态就绪到达
 * ——这些消息都靠 `localIdForAcp` 找归属，提前丢弃就是「重开侧栏看不到实况」。
 */
const SESSION_SCOPED_TYPES: ReadonlySet<string> = new Set([
  "update",
  "turn.replay",
  "turns.running",
  "connectors.feishuReplay",
  "replay.done",
  "turn.end",
  "permission",
  "cursor",
  "browser.command",
  "browser.result",
  "artifacts",
  "sessions.command",
  "session.config",
]);
/** 暂存上限，防止畸形流量把内存撑爆。 */
const MAX_DEFERRED_MESSAGES = 3000;
/** 等 Agent 总结标题的上限；Host 自己 30s 超时，这里只是兜底。 */
const TITLE_REQUEST_TIMEOUT_MS = 45_000;

type TitleRequest = {
  localId: string;
  contentKey: string;
  attemptKey: string;
};

type StreamBatchOptions = { modelId?: string; modelName?: string; assistantId?: string };
type StreamBatchItem = { update: Record<string, unknown>; options?: StreamBatchOptions };

function formatTitleText(text: string): string {
  return displayMentionText(stripEnvPrompt(text)).trim();
}

function selectableFallback(sessions: Session[]): { sessions: Session[]; selectedId: string } {
  const selectedId = pickSelectableSessionId(sessions);
  if (selectedId) return { sessions, selectedId };
  const created = emptySession();
  return { sessions: [...sessions, created], selectedId: created.id };
}

type ProviderSnapshot = {
  models?: AgentModel[];
  modelsCurrentId?: string;
  agentModes?: AgentModeOption[];
  agentModeCurrentId?: string;
  agentOptions?: AgentOption[];
  agentOptionModelId?: string;
};

type TurnBinding = { acpId: string; providerId: string; modelId: string };

export function App() {
  const [hydrated, setHydrated] = useState(false);
  const replayReadyRef = useRef(false);
  const [hostMirrorReady, setHostMirrorReady] = useState(false);
  const loadedRef = useRef<LoadedState | null>(null);
  // 本地热缓存读完之前收到的宿主镜像先存这里：等两边都到齐再按 preferHostState 定胜负，
  // 否则「本地是空、宿主有历史」的恢复场景会被晚到的本地空态盖掉（重装后第一帧就怕这个）。
  const pendingHostStateRef = useRef<Record<string, unknown> | null | undefined>(undefined);
  const hydratedRef = useRef(false);
  /** Host supports `ui.state.set` incremental patches (`hello.uiStatePatch`). */
  const hostSupportsStatePatchRef = useRef(false);
  /** Whether the Host mirror currently holds a state file (patch can merge into it). */
  const hostHasStateRef = useRef(false);
  /** A full-state seed write is queued locally; ignore duplicate empty mirror hellos. */
  const hostMirrorSeedPendingRef = useRef(false);
  /** Fingerprints of the sessions the Host mirror already knows about. */
  const persistedSessionFingerprintsRef = useRef(new Map<string, string>());
  const persistedSessionOrderRef = useRef("");
  /** Local IDB cache lost to a reinstall / lagged behind the host mirror; rewrite it once. */
  const localCacheNeedsSeedRef = useRef(false);
  /** Session ids present in the local IDB cache (sessions added from the host must be copied in). */
  const localCacheSessionIdsRef = useRef(new Set<string>());
  const [locale, setLocale] = useState<Locale>(() => readCachedLocale() ?? detectBrowserLocale());
  const [theme, setTheme] = useState<ThemePreference>(() => readCachedTheme() ?? detectBrowserTheme());
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [models, setModels] = useState<AgentModel[]>([]);
  const [selectedModelId, setSelectedModelId] = useState("");
  const [selectedModelByProvider, setSelectedModelByProvider] = useState<Record<string, string>>({});
  // Agent 自己广告的模式（plan / build / ask…）与用户选中的那个。
  const [agentModes, setAgentModes] = useState<AgentModeOption[]>([]);
  // 本机全局已装的 skill（与连哪个 Agent 无关），斜杠探测菜单列的就是它。
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const skillsRef = useRef<SkillItem[]>([]);
  const [agentModeId, setAgentModeId] = useState("");
  const [agentModeByProvider, setAgentModeByProvider] = useState<Record<string, string>>({});
  // 引擎广告的其它配置项（推理档位 / 模型开关…）与用户选中的值。按
  // provider → model → configId 记，不同模型的同一种档位互不影响。
  const [agentOptions, setAgentOptions] = useState<AgentOption[]>([]);
  // 划词工具条的「引用」：把一段网页原文插进输入框。用 id 区分两次相同的引用（同一段文字
  // 连点两次也要各插一次），插完由 ChatPane 回调清掉。
  const [quoteInsert, setQuoteInsert] = useState<{ id: string; text: string }>();
  const [agentOptionByModel, setAgentOptionByModel] = useState<AgentOptionMemory>({});
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [onboardingCompleted, setOnboardingCompleted] = useState(false);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [sawAgents, setSawAgents] = useState(false);
  const [agentNoticeOpen, setAgentNoticeOpen] = useState(false);
  const [tutorialAgentId, setTutorialAgentId] = useState<string | null>(() => {
    const record = readAgentInstallRecord();
    return record && !record.helperId ? record.targetId : null;
  });
  const [agentInstall, setAgentInstall] = useState<AgentInstallRecord | null>(() => readAgentInstallRecord());
  const agentInstallRef = useRef<AgentInstallRecord | null>(agentInstall);
  agentInstallRef.current = agentInstall;
  const [pendingAgentSwitch, setPendingAgentSwitch] = useState<{
    sessionId: string;
    targetId: string;
    targetName: string;
  } | null>(null);
  const [progress, setProgress] = useState<AgentProgress>();
  const [activeTab, setActiveTab] = useState<MainTab>("sessions");
  const panelDetached = isPanelWindow();
  const [sessionsUnseen, setSessionsUnseen] = useState(false);
  const [automation, setAutomation] = useState<AutomationState>({ crons: [], quicks: [] });
  const [automationMeta, setAutomationMeta] = useState<AutomationMeta>({});
  const [automationDialog, setAutomationDialog] = useState<AutomationDialogState | null>(null);
  const [automationHistoryId, setAutomationHistoryId] = useState<string | null>(null);
  const [connectorsData, setConnectorsData] = useState<ConnectorsData | null>(null);
  const connectorsDataRef = useRef<ConnectorsData | null>(null);
  const feishuGroupsAvailable = Boolean(connectorsData?.feishu.enabled);
  const connectorRequestsRef = useRef(
    new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number }>(),
  );
  const sessionCommandHandlerRef = useRef<(msg: Extract<HostToExt, { type: "sessions.command" }>) => void>(() => undefined);
  const feishuCreatingRef = useRef<Set<string>>(new Set());
  const [feishuCreatingIds, setFeishuCreatingIds] = useState<ReadonlySet<string>>(() => new Set());
  const automationPendingRef = useRef(new Map<string, (msg: HostToExt) => void>());
  const agentPendingRef = useRef(new Map<string, (msg: HostToExt) => void>());
  const [drawerPinned, setDrawerPinned] = useState(panelDetached);
  const [drawerOverlayOpen, setDrawerOverlayOpen] = useState(false);
  const togglePanelWindow = useCallback(() => {
    if (panelDetached) {
      void dockPanelToSidebar().catch((err: unknown) => {
        console.warn("opensider: panel window toggle failed", err);
      });
      return;
    }
    setDrawerPinned(true);
    setDrawerOverlayOpen(false);
    void openPanelWindow().catch((err: unknown) => {
      console.warn("opensider: panel window toggle failed", err);
    });
  }, [panelDetached]);
  const [systemPermissions, setSystemPermissions] = useState<SystemPermissionsReport>();
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  // Bumped on a resend/edit (a replay turn): truncating the tail shrinks the transcript,
  // and the panel releases its height reserve so no blank gap is left behind.
  const [replaySeq, setReplaySeq] = useState(0);
  const [titleRevision, setTitleRevision] = useState(0);
  const [drawerWidth, setDrawerWidth] = useState(SESSION_DRAWER_DEFAULT);
  // 底部操作行那几个下拉是否已收成纯图标。它们比别的控件更早没地方，所以单独一个阈值。
  const [iconOnly, setIconOnly] = useState(false);
  // ≤MODEL_NARROW_MAIN_PX：模型下拉的最大宽度收到 1/3。
  const [modelNarrow, setModelNarrow] = useState(false);
  // ≥COMPOSER_ACTION_FLAT_PX：四个功能钮（附件 / 拾取 / @ / 斜杠）平铺；不然收成一个加号钮。
  const [actionFlat, setActionFlat] = useState(true);
  const mainColumnRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<HostStatusState>("starting");
  const [error, setError] = useState<string>();
  // 与 status 无关的「刚才那一下没成功」：拖入 / 粘贴失败、桥接太旧或没响应。这些必须
  // 在对话区里看得见（status=ready 时 error 只当 tooltip，用户等于什么都没看到）。
  const [notice, setNotice] = useState<string>();
  const [release, setRelease] = useState<{ version: string; latest: string }>();
  // 桥接版本从 `hello` 拿：它每次连上必发，而 `release` 消息在版本检查失败时可能
  // 根本不来（之前就因此一直显示「未知」）。
  const [bridgeVersion, setBridgeVersion] = useState<string>();
  const [updateOpen, setUpdateOpen] = useState(false);
  const [uninstallOpen, setUninstallOpen] = useState(false);
  const [checkState, setCheckState] = useState<ReleaseCheckState>("idle");
  const checkPendingRef = useRef(false);
  const manualCheckIdRef = useRef<string | undefined>(undefined);
  const checkWatchdogRef = useRef(0);
  const checkResetRef = useRef(0);
  const updateOpenRef = useRef(false);
  updateOpenRef.current = updateOpen;
  const releasePopupAtRef = useRef(0);
  const releasePopupReadyRef = useRef(false);
  const pendingReleaseAnnounceRef = useRef<{ version: string; latest: string } | undefined>(undefined);
  const settingsCheckRef = useRef<{ requestId: string; timer: number } | undefined>(undefined);
  const lastObservedTabRef = useRef<MainTab | undefined>(undefined);
  const [page, setPage] = useState<CurrentPage>();
  /** `~/.opensider/ui-state.json`, derived from the host workspace path in `hello`. */
  const [statePath, setStatePath] = useState("");
  /** Agent 上报的上下文用量（按会话保存）；不上报就一直是 undefined，控件不出现。 */
  const [contextUsageBySession, setContextUsageBySession] = useState<Record<string, ContextUsage>>({});
  const [runningIds, setRunningIds] = useState<string[]>([]);
  const [queues, setQueues] = useState<Record<string, QueuedMessage[]>>({});
  /** Deleted session tombstones: id → ISO deletion time (see session-tombstones.ts). */
  const [deletedSessions, setDeletedSessions] = useState<DeletedSessions>({});
  const [feishuInteractions, setFeishuInteractions] = useState<Record<string, FeishuInteraction>>({});
  const [replyingInteractions, setReplyingInteractions] = useState<Set<string>>(new Set());
  const [permissions, setPermissions] = useState<Record<string, PermissionRequest>>({});
  const [questions, setQuestions] = useState<Record<string, QuestionPrompt>>({});
  const [plans, setPlans] = useState<Record<string, PlanPrompt>>({});
  const [pickingElement, setPickingElement] = useState(false);
  /** Tab-control state from the service worker: who holds which tabs, per session. */
  const [controlSessions, setControlSessions] = useState<TabControlState[]>([]);
  /** A pending borrow request (entering a user tab), shown as a card in the banner. */
  const [borrowRequest, setBorrowRequest] = useState<BorrowRequest>();
  /** The Agent handed a step back: it already released the tab, now it waits for the user. */
  const [takeover, setTakeover] = useState<TakeoverCardData>();
  /** Values the Agent must not see: the user types them here, the SW fills the page. */
  const [formRequest, setFormRequest] = useState<FormRequestCardData>();
  const sendRef = useRef<(msg: ExtToHost) => void>(() => undefined);
  const requestAutomation = useCallback<AutomationRequester>((msg, timeoutMs = 15_000) => {
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timer = window.setTimeout(() => {
        automationPendingRef.current.delete(requestId);
        reject(new Error("timed out"));
      }, timeoutMs);
      automationPendingRef.current.set(requestId, (reply) => {
        window.clearTimeout(timer);
        resolve(reply);
      });
      sendRef.current({ ...msg, requestId } as ExtToHost);
    });
  }, []);
  const reconnectRef = useRef<() => void>(() => undefined);
  const pageRef = useRef<CurrentPage | undefined>(undefined);
  const statusRef = useRef(status);
  const selectedIdRef = useRef(selectedId);
  const sessionsRef = useRef(sessions);
  const streamBatchRef = useRef(new Map<string, StreamBatchItem[]>());
  const streamBatchFrameRef = useRef<number>(0);
  const streamBatchTimerRef = useRef<number>(0);
  /** 卡片要跟着「该卡片所属的会话」走，发送/删除时按会话收掉（见 settleCardsForSession）。 */
  const takeoverRef = useRef(takeover);
  const formRequestRef = useRef(formRequest);
  /** 归档检查的节流：hydration + host 镜像就绪后跑第一次，之后每 30 分钟一次。 */
  const lastArchiveCheckRef = useRef(0);
  /**
   * 归档的两段式握手：先 flush 一份当前状态，等 Host 的 `ui.state.saved` 回执确认
   * 这份状态的正文真的落盘了，再发 `session.archive`。回执 / 归档任一环节失败都重试。
   */
  const archiveStageRef = useRef<{
    phase: "saving" | "requesting";
    savedAt: string;
    fingerprint: string;
    ids: string[];
    requestId?: string;
    timer: number;
  } | null>(null);
  const archiveRetryRef = useRef(0);
  /** 正在从 Host 取回的归档正文：requestId → 分片重组器 / 本地会话 id。 */
  const restoreSinks = useRef(new Map<string, StateChunkSink>());
  const restoreTargets = useRef(new Map<string, string>());
  /** 在飞的会话请求（new/use/fork/prompt）：requestId ↔ 本地会话，回执按 id 精确配对。 */
  const bindRegistry = useRef(new BindRegistry());
  /** 等绑定完成后要发的首条消息（按会话存，避免两个会话互相覆盖）。 */
  const pendingRegen = useRef(new Map<string, {
    text: string;
    attachments: AttachmentItem[];
    context?: string;
    messageId?: string;
  }>());
  const localeRef = useRef(locale);
  const modelsRef = useRef<AgentModel[]>([]);
  const modelsRefreshAtRef = useRef<Record<string, { menu?: number; auto?: number; focus?: number }>>({});
  const selectedModelRef = useRef(selectedModelId);
  const selectedModelByProviderRef = useRef(selectedModelByProvider);
  const agentModesRef = useRef<AgentModeOption[]>([]);
  const agentModeByProviderRef = useRef<Record<string, string>>({});
  const agentOptionByModelRef = useRef<AgentOptionMemory>({});
  // 已经发出去的「用户选中的配置项值」（modelId + configId + value），避免 Host 推回的旧值反复重发。
  const appliedAgentOptionRef = useRef<Set<string>>(new Set());
  const selectedProviderRef = useRef(selectedProviderId);
  const onboardingRef = useRef(onboardingCompleted);
  const pendingConnectRef = useRef("");
  const connectedProviderRef = useRef("");
  const connectedProvidersRef = useRef<Set<string>>(new Set());
  const providerCacheRef = useRef<Record<string, ProviderSnapshot>>({});
  const turnBindingsRef = useRef(new Map<string, TurnBinding>());
  const pendingForkContextRef = useRef(new Map<string, string>());
  const rollbackRef = useRef<{ providerId: string; wasReady: boolean } | null>(null);
  const skipIdleConnectRef = useRef(false);
  // Host 是否已经扫完 Agent 列表（agents / idle 任一条到过）。自动连接的判断要等它。
  const hostScannedRef = useRef(false);
  const deletedSessionsRef = useRef<DeletedSessions>({});
  // Sessions with a local reset/regenerate request in flight: journals still show the
  // pre-reset branch until the daemon rewrites them, so don't let connector state events
  // merge old messages back or lower the adopted revision.
  const pendingResetSessionsRef = useRef<Set<string>>(new Set());
  const agentNoticeShownRef = useRef(false);
  const autoConnectTriedRef = useRef<Set<string>>(new Set());
  const pendingConnectViaRef = useRef<"user" | "auto">("user");
  const autoFallbackRef = useRef(false);
  const pendingConnectFallbackRef = useRef(false);
  const installConnectAttemptedRef = useRef<Set<string>>(new Set());
  const installScanPendingRef = useRef(false);
  const fromFirstRunAgentFlowRef = useRef(false);
  const agentsRef = useRef<AgentInfo[]>([]);
  // 已经发出的那次 `agent.connect` 还在进行中。
  //
  // 非有不可：`agents` / `idle` 两条消息与 hydration 之后的判定可能落在同一拍里，各发一次
  // `agent.connect`；Host 每收到一次就 `beginConnect()` 一次并作废上一次，三次并发的结果是
  // 谁都没连完——面板一直停在 `connecting`，模型列表与配置项全空，用户得手动切一次 Agent
  // 才恢复（真实报过，沙箱里能稳定复现）。收到 `connecting` 之外的状态（`ready` / `error` /
  // `missing` / `starting`）就说明这次请求已经结束；`idle` 不算——它只会来自 Host 启动或
  // 我们自己的取消，不代表我们这次请求的结局（否则上面那两条重复的 `idle` 回放又会把门打开）。
  const connectInFlightRef = useRef(false);
  const awaitingCancelRef = useRef(false);
  const pickWaiters = useRef(new Map<string, (items: AttachmentItem[]) => void>());
  // A host older than the extension silently drops commands it does not know, so a stale
  // bridge is worth saying out loud - once, not on every `hello`.
  const hostSkewRef = useRef(false);
  const previewWaiters = useRef(
    new Map<
      string,
      {
        resolve: (url: string) => void;
        reject: (error: Error) => void;
        chunks: string[];
        received: number;
        mime: string;
        timer: ReturnType<typeof setTimeout>;
      }
    >(),
  );
  const appliedModelRef = useRef("");
  // 已经发出去的「用户选中的模式」，避免 Host 推回的旧值把它反复重发。
  const appliedAgentModeRef = useRef("");
  const elementPickId = useRef("");
  const runningIdsRef = useRef<Set<string>>(new Set());
  const activeTabRef = useRef<MainTab>(activeTab);
  activeTabRef.current = activeTab;
  const permissionsRequestRef = useRef("");
  const permissionsRequestSilentRef = useRef(false);
  const permissionsHostReadyRef = useRef(false);
  const permissionsWatchdogRef = useRef(0);
  const drawerCloseTimerRef = useRef(0);
  const drawerPinnedRef = useRef(false);
  const titleJobsRef = useRef(new Map<string, TitleJob>());
  const titleRequestsRef = useRef(new Map<string, TitleRequest>());
  const titleTimersRef = useRef(new Map<string, number>());
  const queuesRef = useRef<Record<string, QueuedMessage[]>>({});
  /** Feishu main session: optimistic user messages not yet journaled, and messages removed by rewind. */
  const feishuMainPendingIdsRef = useRef<Set<string>>(new Set());
  const feishuMainRemovedIdsRef = useRef<Set<string>>(new Set());
  /** In-flight Feishu streamed assistant messages: assistant message id → local session id. */
  const feishuStreamingAssistantIdsRef = useRef<Map<string, string>>(new Map());
  const editingQueueRef = useRef<{ sessionId: string; id: string } | null>(null);
  const flushQueueRef = useRef<(sessionId: string) => void>(() => undefined);
  const flushSteerHoldRef = useRef<(sessionId: string) => void>(() => undefined);
  const steerAvailableRef = useRef(false);
  const holdClaims = useRef<Set<string>>(new Set());
  /** 已注入、等 Agent 确认接手的引导消息：requestId → 那条消息。 */
  const steerOutbox = useRef(new Map<string, { localId: string; messageId: string }>());
  /** 已确认收到、但 Agent 还没读到的引导：会话 → 边界状态 + 那几条消息。 */
  const steerBoundaries = useRef(new Map<string, { state: SteerBoundaryState; ids: Set<string> }>());
  const clearSteerAwaitingRef = useRef<(sessionId: string) => void>(() => undefined);

  const sendToSessionRef = useRef<(localId: string, text: string, attachments?: AttachmentItem[]) => void>(
    () => undefined,
  );
  const turnStartedAt = useRef(new Map<string, number>());
  const interruptReplacement = useRef(new Map<string, "pending" | "ended" | "rejected">());
  pageRef.current = page;
  statusRef.current = status;
  selectedIdRef.current = selectedId;
  sessionsRef.current = sessions;
  takeoverRef.current = takeover;
  formRequestRef.current = formRequest;
  localeRef.current = locale;
  modelsRef.current = models;
  selectedModelRef.current = selectedModelId;
  selectedModelByProviderRef.current = selectedModelByProvider;
  agentModesRef.current = agentModes;
  skillsRef.current = skills;
  agentsRef.current = agents;
  agentModeByProviderRef.current = agentModeByProvider;
  agentOptionByModelRef.current = agentOptionByModel;
  drawerPinnedRef.current = drawerPinned;
  selectedProviderRef.current = selectedProviderId;
  onboardingRef.current = onboardingCompleted;
  connectorsDataRef.current = connectorsData;

  const requestModelsRefresh = useCallback((mode: "menu" | "auto" | "focus") => {
    if (!hydratedRef.current || statusRef.current !== "ready") return;
    const providerId = selectedProviderRef.current;
    if (!providerId) return;
    const now = Date.now();
    const entry = modelsRefreshAtRef.current[providerId] ?? {};
    if (mode === "focus") {
      const lastAny = Math.max(entry.menu ?? 0, entry.auto ?? 0, entry.focus ?? 0);
      if (now - lastAny < 2_000) return;
    }
    const gap = mode === "menu" ? 750 : mode === "focus" ? 8_000 : 15_000;
    if (now - (entry[mode] ?? 0) < gap) return;
    modelsRefreshAtRef.current[providerId] = { ...entry, [mode]: now };
    sendRef.current({ type: "models.refresh", providerId, force: mode !== "auto" });
  }, []);

  const agentsDetectAtRef = useRef(0);
  const requestAgentsDetect = useCallback((force = false) => {
    if (!hydratedRef.current) return;
    const now = Date.now();
    if (!force && now - agentsDetectAtRef.current < 2_000) return;
    agentsDetectAtRef.current = now;
    sendRef.current({ type: "agents.detect" });
  }, []);

  const currentOptionModelId = () => {
    const session = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    return (
      modelForSession(
        session,
        selectedProviderRef.current,
        selectedModelByProviderRef.current,
        selectedModelRef.current,
      ) ||
      selectedModelRef.current ||
      ""
    );
  };

  const updateDeletedSessions = (next: DeletedSessions) => {
    if (sameDeletedSessions(deletedSessionsRef.current, next)) return;
    deletedSessionsRef.current = next;
    setDeletedSessions(next);
  };

  const applyLoaded = (state: LoadedState) => {
    const deleted = pruneDeletedSessions(mergeDeletedSessions(deletedSessionsRef.current, state.deletedSessions));
    const visibleSessions = filterBuriedSessions(state.sessions, deleted);
    const fallback = selectableFallback(visibleSessions.length > 0 ? visibleSessions : [emptySession()]);
    const nextSessions = fallback.sessions;
    const nextSelectedId = pickSelectableSessionId(nextSessions, state.selectedId);
    updateDeletedSessions(deleted);
    applyLocale(state.locale);
    setLocale(state.locale);
    applyThemePreference(state.theme);
    setTheme(state.theme);
    setSessions(current => mergeRecoveredSessions(nextSessions, current, deleted));
    setSelectedId(nextSelectedId);
    // 选中态跟着「这条会话 × 这个 Agent」的记忆走，而不是拿全局那份 last-picked。
    const loadedSelected = nextSessions.find((session) => session.id === nextSelectedId) ?? nextSessions[0];
    const loadedProvider = loadedSelected?.providerId || state.selectedProviderId;
    setSelectedModelId(
      modelForSession(
        loadedSelected,
        loadedProvider,
        state.selectedModelByProvider,
        state.selectedModelId,
      ),
    );
    setSelectedModelByProvider(state.selectedModelByProvider);
    setAgentModeByProvider(state.agentModeByProvider);
    setAgentOptionByModel(state.agentOptionByModel);
    setSelectedProviderId(loadedProvider);
    setOnboardingCompleted(state.onboardingCompleted);
    setActiveTab(state.activeTab);
    setDrawerPinned(panelDetached || state.drawerPinned);
    setDrawerOverlayOpen(false);
    setDrawerWidth(state.sessionDrawerWidth);
    queuesRef.current = state.queues;
    setQueues(state.queues);
    setContextUsageBySession(state.contextUsageBySession ?? {});
    loadedRef.current = { ...state, sessions: nextSessions, selectedId: nextSelectedId, deletedSessions: deleted };
    // 会话列表被整表替换（host 镜像灌回）：悬挂的请求可能指向已不存在的本地会话，清掉。
    bindRegistry.current.clear();
    pendingRegen.current.clear();
  };

  /** 归档请求失败后隔一分钟再试（下一轮定时检查要等 30 分钟，太久了）。 */
  const retryArchiveSoon = () => {
    // 这一轮已经记过检查时间；不复位的话重试会被 30 分钟的节流直接挡掉。
    lastArchiveCheckRef.current = 0;
    window.clearTimeout(archiveRetryRef.current);
    archiveRetryRef.current = window.setTimeout(archiveOldSessions, ARCHIVE_RETRY_MS);
  };

  /** 只覆盖要归档的那几条会话：握手期间正文有没有变过。 */
  const archiveFingerprint = (ids: string[]) =>
    JSON.stringify(
      ids.map((id) => {
        const session = sessionsRef.current.find((item) => item.id === id);
        if (!session) return [id, "gone"];
        return [
          session.id,
          session.updatedAt,
          session.messages.length,
          session.messages[session.messages.length - 1]?.id ?? "",
          session.todos.length,
          session.artifacts?.length ?? -1,
          session.pendingForkContext?.length ?? -1,
        ];
      }),
    );

  /** 握手期间用户可能选中/置顶了其中一条：那就不该再归档它。 */
  const archiveCandidatesStillValid = (ids: string[]) => {
    const still = new Set(
      pickSessionsToArchive({
        sessions: sessionsRef.current,
        selectedId: selectedIdRef.current,
        runningIds: runningIdsRef.current,
      }),
    );
    return ids.every((id) => still.has(id));
  };

  const clearArchiveStage = () => {
    const stage = archiveStageRef.current;
    if (stage) window.clearTimeout(stage.timer);
    archiveStageRef.current = null;
  };

  /**
   * 定期把老会话的正文移出面板状态：只留元数据，正文仍在 Host 的 sessions/<id>.json。
   * 30 天没动过的无条件归档；整份状态估算超过 16MB 时再从老到新归档到 12MB。
   * 当前选中 / 置顶 / 在跑的会话不动，一轮在跑时也不检查（避免和流式写状态抢）。
   *
   * 真正的归档由 Host 落地：面板先把当前状态 flush 一份，等 Host 的落盘回执确认
   * 正文已经在 sessions/<id>.json 里，才发 session.archive。Host 还会再核对文件，
   * 所以即使镜像没写过去（Host 刚启动、正文还没落盘），也不会出现「面板清了、
   * Host 没有」的丢正文。
   */
  const archiveOldSessions = () => {
    if (!hydratedRef.current || runningIdsRef.current.size > 0) return;
    if (archiveStageRef.current) return;
    const now = Date.now();
    if (now - lastArchiveCheckRef.current < ARCHIVE_CHECK_MS) return;
    lastArchiveCheckRef.current = now;
    const ids = pickSessionsToArchive({
      sessions: sessionsRef.current,
      now,
      selectedId: selectedIdRef.current,
      runningIds: runningIdsRef.current,
    });
    if (ids.length === 0) return;
    const savedAt = persistFlush.current(true);
    if (!savedAt) return;
    const timer = window.setTimeout(() => {
      archiveStageRef.current = null;
      lastArchiveCheckRef.current = 0;
      retryArchiveSoon();
    }, ARCHIVE_REQUEST_TIMEOUT_MS);
    archiveStageRef.current = {
      phase: "saving",
      savedAt,
      fingerprint: archiveFingerprint(ids),
      ids,
      timer,
    };
  };

  // 首帧先等一拍：Host 镜像就绪（正文已经写过去）后再检查；turns.running 也要先到，
  // 避免误归档一条后台在跑的会话。Host 重连后重新走一遍。
  useEffect(() => {
    if (!hydrated || !hostMirrorReady) return;
    const initial = window.setTimeout(archiveOldSessions, 3000);
    const timer = window.setInterval(archiveOldSessions, ARCHIVE_CHECK_MS);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [hydrated, hostMirrorReady]);

  useEffect(() => {
    if (!hydrated || status !== "ready") return;
    requestModelsRefresh("auto");
  }, [hydrated, status, selectedProviderId, requestModelsRefresh]);

  useEffect(() => {
    if (!hydrated) return;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      requestModelsRefresh("focus");
      if (activeTabRef.current === "agent") requestAgentsDetect();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [hydrated, requestModelsRefresh, requestAgentsDetect]);

  useEffect(() => {
    if (!hydrated || activeTab !== "agent") return;
    requestAgentsDetect(true);
  }, [activeTab, hydrated, requestAgentsDetect]);

  useEffect(
    () => () => {
      window.clearTimeout(archiveRetryRef.current);
      clearArchiveStage();
    },
    [],
  );

  /**
   * 发一个会话绑定请求（new/use/fork），并登记 requestId ↔ 本地会话的配对。
   * 回执（`session` 消息）只认 requestId 精确命中——不再按到达顺序配对，
   * 一次请求没回也不会让后续绑定错位。
   */
  // Every conversation executes in the connector daemon (single runtime), so the panel no
  // longer provisions ACP sessions in the Host. The Host only supplies models/modes/options
  // and relays daemon events.
  const requestSession = (_kind: "new" | "use" | "fork", _localId: string, _acpId?: string) => {};

  /**
   * 发 prompt 并登记 requestId：Host 若因 `session/load` 失败被迫换新会话，
   * 会带这个 id 回一条 `session` 回执，让本地绑定跟上新会话。
   */
  const sendPrompt = (
    localId: string,
    sessionId: string,
    text: string,
    interrupt = false,
    steer = false,
    anchor = true,
    skillPrefix = "",
    meta?: {
      messageId?: string;
      heldIds?: string[];
      userText?: string;
      userAttachments?: AttachmentItem[];
      steer?: boolean;
      immediate?: boolean;
    },
  ) => {
    const requestId = crypto.randomUUID();
    bindRegistry.current.add(requestId, localId, "prompt", meta);
    const session = sessionsRef.current.find((item) => item.id === localId);
    const providerId = session?.providerId || selectedProviderRef.current;
    const modelId =
      modelForSession(session, providerId, selectedModelByProviderRef.current) ||
      (providerId === selectedProviderRef.current ? selectedModelRef.current : "");
    const optionValues = sessionOptionValues(session, providerId, modelId);
    if (!steer && sessionId) {
      turnBindingsRef.current.set(localId, { acpId: sessionId, providerId, modelId });
    }
    // Anchor the turn to the tab the user is on: the Agent's first write takes that tab
    // over, and a later tab switch by the user will not drag the work somewhere else.
    // Bridge messages (see `sendNudge`) skip this: they are not a new user message.
    if (anchor) {
      sendRef.current({
        type: "control.anchor",
        sessionId: sessionId || undefined,
        tabId: pageRef.current?.tabId,
      });
    }
    sendRef.current({
      type: "prompt",
      text,
      sessionId,
      requestId,
      interrupt,
      localSessionId: localId,
      providerId: providerId || undefined,
      modelId,
      optionValues,
      modeId: agentModeByProviderRef.current[providerId] || undefined,
      ...(meta?.messageId ? { messageId: meta.messageId } : {}),
      ...(meta?.userText !== undefined ? { userText: meta.userText } : {}),
      ...(meta?.userAttachments?.length ? { userAttachments: meta.userAttachments } : {}),
      ...(steer ? { steer } : {}),
      ...(skillPrefix ? { skillPrefix } : {}),
      currentPage: pageRef.current
        ? { title: pageRef.current.title, url: pageRef.current.url }
        : undefined,
    });
    return requestId;
  };

  const tryBindCurrent = () => {
    if (!replayReadyRef.current) return;
    if (statusRef.current !== "ready") return;
    if (bindRegistry.current.hasPendingBinds()) return;
    const list = sessionsRef.current;
    const id = selectedIdRef.current || list[0]?.id;
    const session = list.find((item) => item.id === id);
    if (!session || daemonSession(session) || session.archivedAt) return;
    bindSessionIfNeeded(session.id);
  };

  const requestConnect = (providerId: string, via: "user" | "auto" = "user") => {
    if (!providerId || !enabledAgents(agentsRef.current).some((agent) => agent.id === providerId)) return;
    const allowFallback = via === "auto" && autoFallbackRef.current;
    autoFallbackRef.current = false;
    if (via === "user") {
      skipIdleConnectRef.current = false;
      autoConnectTriedRef.current.clear();
    }
    const currentSession = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    const selectedMatches = selectedProviderRef.current === providerId;
    if (connectedProviderRef.current === providerId && statusRef.current === "ready" && selectedMatches) return;
    if (pendingConnectRef.current === providerId && statusRef.current === "connecting") return;
    if (connectInFlightRef.current && pendingConnectRef.current === providerId) return;
    skipIdleConnectRef.current = false;
    awaitingCancelRef.current = false;
    pendingConnectViaRef.current = via;
    pendingConnectFallbackRef.current = allowFallback;
    if (via === "auto") autoConnectTriedRef.current.add(providerId);
    if (statusRef.current !== "connecting") {
      rollbackRef.current = {
        providerId: connectedProviderRef.current || selectedProviderRef.current,
        wasReady: statusRef.current === "ready" && Boolean(connectedProviderRef.current),
      };
    }
    pendingConnectRef.current = providerId;
    if (!selectedMatches) {
      selectedProviderRef.current = providerId;
      setSelectedProviderId(providerId);
      loadProviderCache(providerId);
    } else if (!providerCacheRef.current[providerId]) {
      loadProviderCache(providerId);
    }
    const targetModel = modelForSession(
      currentSession,
      providerId,
      selectedModelByProviderRef.current,
      selectedMatches ? selectedModelRef.current : "",
    );
    if ((!selectedMatches || targetModel) && targetModel !== selectedModelRef.current) {
      selectedModelRef.current = targetModel;
      setSelectedModelId(targetModel);
    }
    setProgress(undefined);
    connectInFlightRef.current = true;
    const sessionOptionMemory =
      currentSession?.agentOptionByModel?.[providerId] ?? agentOptionByModelRef.current[providerId];
    sendRef.current({
      type: "agent.connect",
      providerId,
      modeId: agentModeByProviderRef.current[providerId] || undefined,
      optionValuesByModel: sessionOptionMemory || undefined,
    });
  };

  /**
   * 自动连上「记得的那家」：只看当前状态快照，不看消息到达顺序。
   *
   * 这个判断原先只写在「收到 agents / idle 那一刻」的分支里，而本地缓存的读取（会话多、
   * 历史长时要慢上不少）与 Host 回放是赛跑的：回放先到的时候 refs 还全是空的（引导状态
   * 还没灌进来、selectedProvider 也空），判断直接跳过，之后就再没人重新判一次——面板看着
   * 正常，模型列表和推理档位却一片空白，得手动切一次 Agent 才醒过来（用户报过，用大
   * 状态的沙箱能稳定复现）。所以：两条消息分支与 hydration 完成之后都调它。
   */
  const autoConnectTarget = (list: AgentInfo[] = agentsRef.current): string => {
    if (!replayReadyRef.current) return "";
    // 用户刚取消过：不要再自动连（这个标记由用户自己的动作解除，见 requestConnect）。
    if (skipIdleConnectRef.current) return "";
    // 已经有一次连接在飞：不要在同一拍里再发一次（见 connectInFlightRef）。
    if (connectInFlightRef.current) return "";
    // Host 还没扫完 Agent 列表（只报过 starting）：这会儿连上去会和它自己的扫描撞车。
    if (!hostScannedRef.current) return "";
    const state = statusRef.current;
    if (state !== "idle" && state !== "starting" && state !== "error") return "";
    const candidates = enabledAgents(list)
      .filter((agent) => !autoConnectTriedRef.current.has(agent.id))
      .sort((a, b) => {
        const aRemembered = a.id === selectedProviderRef.current ? 1 : 0;
        const bRemembered = b.id === selectedProviderRef.current ? 1 : 0;
        if (aRemembered !== bRemembered) return bRemembered - aRemembered;
        const byUsed = (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0);
        if (byUsed !== 0) return byUsed;
        const byName = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
        if (byName !== 0) return byName;
        return a.id.localeCompare(b.id);
      });
    const target = candidates[0]?.id ?? "";
    autoFallbackRef.current = Boolean(target);
    return target;
  };

  /**
   * Header Agent picker: session-scoped and non-blocking. The selected session switches
   * its desired Agent immediately; its current running turn keeps using the old runtime,
   * and other sessions/runtimes are never interrupted.
   */
  const pickAgent = (providerId: string) => {
    if (!providerId || !enabledAgents(agentsRef.current).some((agent) => agent.id === providerId)) return;
    const session = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    if (!session) {
      requestConnect(providerId);
      return;
    }
    const previousProvider = session.providerId || selectedProviderRef.current;
    if (previousProvider === providerId) {
      if (providerId !== selectedProviderRef.current) {
        selectedProviderRef.current = providerId;
        setSelectedProviderId(providerId);
        loadProviderCache(providerId);
      }
      if (connectedProviderRef.current !== providerId || statusRef.current !== "ready") {
        requestConnect(providerId, "user");
      } else if (!runningIdsRef.current.has(session.id)) {
        bindSessionIfNeeded(session.id);
      }
      return;
    }
    const updatedBase = withSessionProvider(session, providerId);
    const targetModel = modelForSession(updatedBase, providerId, selectedModelByProviderRef.current);
    const updated = targetModel ? withSessionModelFor(updatedBase, providerId, targetModel) : updatedBase;
    patchSession(session.id, () => updated);
    sessionsRef.current = sessionsRef.current.map((item) => (item.id === session.id ? updated : item));
    selectedProviderRef.current = providerId;
    setSelectedProviderId(providerId);
    loadProviderCache(providerId);
    if (targetModel !== selectedModelRef.current) {
      selectedModelRef.current = targetModel;
      setSelectedModelId(targetModel);
    }
    sendRef.current({
      type: "session.config",
      localSessionId: session.id,
      providerId,
      modelId: targetModel || undefined,
      optionValues: sessionOptionValues(updated, providerId, targetModel),
      modeId: agentModeByProviderRef.current[providerId] || undefined,
    });
    if (session.feishuMain) {
      // The connector config sync effect pushes the new provider/model/options to the daemon.
      // The Host still needs to connect the chosen provider so the composer can advertise its
      // models, modes and effort options (and show the connecting progress when needed).
      ensureProviderConnected(providerId);
      return;
    }
    const wasActive = connectedProviderRef.current === providerId && statusRef.current === "ready";
    if (!wasActive) requestConnect(providerId, "auto");
    if (!runningIdsRef.current.has(session.id) && wasActive) bondAfterSwitch(updated);
  };

  const bondAfterSwitch = (session: Session) => {
    if (!replayReadyRef.current || statusRef.current !== "ready") return;
    if (bindRegistry.current.hasPendingBinds()) return;
    const provider = session.providerId || selectedProviderRef.current;
    if (provider && provider !== connectedProviderRef.current) {
      ensureProviderConnected(provider);
      return;
    }
    const acpId = boundAcpId(session, provider);
    if (acpId) {
      requestSession("use", session.id, acpId);
      return;
    }
    if (session.messages.length > 0 && !session.pendingForkContext) {
      const context = session.pendingForkContext ?? buildForkContext(session.messages);
      pendingForkContextRef.current.set(session.id, context);
      patchSession(session.id, (item) => ({
        ...item,
        pendingForkContext: item.pendingForkContext ?? context,
      }));
    }
    requestSession("new", session.id);
  };

  const setAgentEnabled = useCallback((id: string, enabled: boolean) => {
    return new Promise<{ ok: boolean; error?: string }>((resolve) => {
      const requestId = crypto.randomUUID();
      const timer = window.setTimeout(() => {
        agentPendingRef.current.delete(requestId);
        resolve({ ok: false, error: "timeout" });
      }, 10_000);
      agentPendingRef.current.set(requestId, (msg) => {
        window.clearTimeout(timer);
        if (msg.type === "agent.enableResult") resolve({ ok: msg.ok, error: msg.error });
        else resolve({ ok: false });
      });
      sendRef.current({ type: "agent.setEnabled", requestId, id, enabled });
    });
  }, []);

  const toggleAgentEnabled = async (id: string, enabled: boolean) => {
    if (!enabled && isLastEnabledAgent(agentsRef.current, id)) return;
    await setAgentEnabled(id, enabled);
  };

  const cancelConnect = () => {
    if (statusRef.current !== "connecting") return;
    connectInFlightRef.current = false;
    const snap = rollbackRef.current;
    pendingConnectRef.current = "";
    awaitingCancelRef.current = true;
    setProgress(undefined);
    setError(undefined);
    if (snap?.wasReady && snap.providerId) {
      skipIdleConnectRef.current = false;
      selectedProviderRef.current = snap.providerId;
      setSelectedProviderId(snap.providerId);
      const session = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
      setSelectedModelId(modelForSession(session, snap.providerId, selectedModelByProviderRef.current));
      loadProviderCache(snap.providerId);
      connectedProviderRef.current = snap.providerId;
      statusRef.current = "ready";
      setStatus("ready");
    } else {
      skipIdleConnectRef.current = true;
      const restoreId = snap?.providerId ?? "";
      selectedProviderRef.current = restoreId;
      setSelectedProviderId(restoreId);
      connectedProviderRef.current = "";
      statusRef.current = "idle";
      setStatus("idle");
    }
    sendRef.current({ type: "agent.cancelConnect" });
  };

  const syncRunning = (next: Set<string>) => {
    runningIdsRef.current = next;
    setRunningIds([...next]);
  };

  /**
   * ACP 会话 id → 本地会话 id。找不到就返回 undefined——调用方必须「找不到就
   * 丢弃」，绝不允许退回当前选中会话（那是旧任务内容串进新会话的通道）。
   */
  const localIdForAcp = (acpId?: string) => {
    if (acpId && sessionsRef.current.some((session) => session.id === acpId)) return acpId;
    if (acpId && sessionsRef.current.some((s) => !acceptsReplayBranch(s.retiredAcpIds,acpId))) return undefined;
    return findSessionIdByAcpId(sessionsRef.current, acpId);
  };

  /**
   * 没有会话标注的事件该落到哪：恰好一个会话在跑就是它；一个都没在跑时用选中会话；
   * 多个在跑返回 undefined（调用方丢弃）。多会话并行时「猜」就是串戏的根源。
   */
  const unattributedSessionId = (): string | undefined => {
    if (runningIdsRef.current.size === 1) return [...runningIdsRef.current][0];
    if (runningIdsRef.current.size === 0) return selectedIdRef.current;
    return undefined;
  };

  const clearHitl = (id: string) => {
    setPermissions((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setQuestions((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setPlans((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  const selected = useMemo(() => {
    const current = sessions.find((session) => session.id === selectedId);
    if (current && !current.archivedAt) return current;
    return sessions.find((session) => !session.archivedAt) ?? sessions[0];
  }, [sessions, selectedId]);

  useEffect(() => {
    if (!hydrated || !selected || selected.id === selectedId) return;
    setSelectedId(selected.id);
  }, [hydrated, selected, selectedId]);

  const selectedAgent = agents.find((agent) => agent.id === selectedProviderId);
  // Steering is a Host-ACP-only feature; the single daemon runtime delivers messages
  // through the queue (or "send now" to interrupt the active turn).
  const steerAvailable = false;
  steerAvailableRef.current = steerAvailable;

  const patchSession = (id: string, updater: (session: Session) => Session) => {
    setSessions((current) => current.map((session) => (session.id === id ? updater(session) : session)));
  };

  const cacheProviderSnapshot = (providerId: string, patch: Partial<ProviderSnapshot>) => {
    if (!providerId) return;
    const next = { ...(providerCacheRef.current[providerId] ?? {}), ...patch };
    providerCacheRef.current = { ...providerCacheRef.current, [providerId]: next };
    if (providerId !== selectedProviderRef.current) return;
    if (patch.models !== undefined) setModels(patch.models);
    if (patch.agentModes !== undefined) setAgentModes(patch.agentModes);
    if (patch.agentOptions !== undefined) setAgentOptions(patch.agentOptions);
  };

  const loadProviderCache = (providerId: string) => {
    const snapshot = providerCacheRef.current[providerId];
    if (snapshot?.models !== undefined) setModels(snapshot.models);
    else setModels([]);
    if (snapshot?.agentModes !== undefined) setAgentModes(snapshot.agentModes);
    else setAgentModes([]);
    setAgentModeId(snapshot?.agentModeCurrentId ?? agentModeByProviderRef.current[providerId] ?? "");
    if (snapshot?.agentOptions !== undefined) setAgentOptions(snapshot.agentOptions);
    else setAgentOptions([]);
    appliedModelRef.current = "";
    appliedAgentModeRef.current = "";
    appliedAgentOptionRef.current.clear();
  };

  const modelNameFor = (providerId: string, modelId: string) => {
    const list = providerCacheRef.current[providerId]?.models ?? modelsRef.current;
    return (
      list.find((item) => item.id === modelId)?.name ||
      (!modelId || modelId === "auto" ? "Auto" : modelId)
    );
  };

  const recordContextUsage = (sessionId: string | undefined, usage: ContextUsage | undefined) => {
    if (!sessionId || !usage) return;
    setContextUsageBySession((current) => ({ ...current, [sessionId]: usage }));
  };

  const ensureProviderConnected = (providerId: string) => {
    if (!providerId) return;
    if (statusRef.current === "missing" || statusRef.current === "error") return;
    if (connectedProviderRef.current === providerId && statusRef.current === "ready") return;
    if (pendingConnectRef.current === providerId && statusRef.current === "connecting") return;
    requestConnect(providerId, "auto");
  };

  const bindSessionIfNeeded = (sessionId: string) => {
    if (!replayReadyRef.current || statusRef.current !== "ready") return;
    if (bindRegistry.current.hasPendingBinds()) return;
    const session = sessionsRef.current.find((item) => item.id === sessionId);
    if (!session || daemonSession(session) || session.archivedAt || runningIdsRef.current.has(sessionId)) return;
    const provider = session.providerId || selectedProviderRef.current;
    if (provider && provider !== connectedProviderRef.current) {
      ensureProviderConnected(provider);
      return;
    }
    const acpId = boundAcpId(session, provider);
    if (acpId) {
      requestSession("use", session.id, acpId);
      return;
    }
    if (session.messages.length > 0 && !session.pendingForkContext) {
      const context = session.pendingForkContext ?? buildForkContext(session.messages);
      pendingForkContextRef.current.set(session.id, context);
      patchSession(session.id, (item) => ({
        ...item,
        pendingForkContext: item.pendingForkContext ?? context,
      }));
    }
    requestSession("new", session.id);
  };

  type SessionConfigPatch = {
    providerId?: string;
    modelId?: string;
    optionValues?: Record<string, string> | null;
    modeId?: string;
    revision?: number;
  };

  const applySessionConfigPatch = (sessionId: string, patch: SessionConfigPatch) => {
    const existing = sessionsRef.current.find((session) => session.id === sessionId);
    if (!existing) return;
    let next = existing;
    const provider = patch.providerId || existing.providerId || selectedProviderRef.current;
    if (patch.providerId && patch.providerId !== existing.providerId) {
      next = withSessionProvider(next, patch.providerId);
    }
    let model = patch.modelId || (provider ? next.modelByProvider?.[provider] : "") || "";
    if (patch.modelId && provider) {
      next = withSessionModelFor(next, provider, patch.modelId);
      model = patch.modelId;
    }
    if (
      patch.optionValues !== undefined &&
      patch.optionValues !== null &&
      provider &&
      model
    ) {
      next = withSessionOptionValues(next, provider, model, patch.optionValues);
    }
    if (typeof patch.revision === "number") {
      next = { ...next, configRevision: patch.revision };
    }
    if (next !== existing) {
      sessionsRef.current = sessionsRef.current.map((session) => (session.id === sessionId ? next : session));
      setSessions((current) => current.map((session) => (session.id === sessionId ? next : session)));
    }
    if (sessionId !== selectedIdRef.current) return;
    const providerChanged = Boolean(patch.providerId && provider && provider !== selectedProviderRef.current);
    if (providerChanged) {
      selectedProviderRef.current = provider;
      setSelectedProviderId(provider);
      loadProviderCache(provider);
    }
    const selectedModel = modelForSession(next, provider, selectedModelByProviderRef.current) || model;
    if (selectedModel) {
      if (selectedModel !== selectedModelRef.current) {
        selectedModelRef.current = selectedModel;
        setSelectedModelId(selectedModel);
      }
    } else if (providerChanged) {
      selectedModelRef.current = "";
      setSelectedModelId("");
    }
    if (patch.modeId) {
      setAgentModeId(patch.modeId);
      if (provider) {
        const modes = { ...agentModeByProviderRef.current, [provider]: patch.modeId };
        agentModeByProviderRef.current = modes;
        setAgentModeByProvider(modes);
      }
    }
    if (providerChanged || patch.optionValues !== undefined) appliedAgentOptionRef.current.clear();
    if (providerChanged && provider) {
      if (existing.feishuMain) ensureProviderConnected(provider);
      else if (runningIdsRef.current.has(sessionId)) ensureProviderConnected(provider);
      else bindSessionIfNeeded(sessionId);
    }
  };

  const adoptExecutionConfig = (sessionId: string, modeId?: string) => {
    if (sessionId !== selectedIdRef.current) return;
    const session = sessionsRef.current.find((item) => item.id === sessionId);
    const provider = session?.providerId || selectedProviderRef.current;
    if (modeId && provider) {
      if (agentModeByProviderRef.current[provider] !== modeId) {
        const modes = { ...agentModeByProviderRef.current, [provider]: modeId };
        agentModeByProviderRef.current = modes;
        setAgentModeByProvider(modes);
      }
      setAgentModeId(modeId);
    }
  };

  const currentTurnBinding = (sessionId: string) => turnBindingsRef.current.get(sessionId);

  const finishPermissionsRequest = () => {
    window.clearTimeout(permissionsWatchdogRef.current);
    permissionsWatchdogRef.current = 0;
    permissionsRequestRef.current = "";
    permissionsRequestSilentRef.current = false;
    setPermissionsLoading(false);
  };

  const requestPermissions = (
    kind: "status" | "open",
    capabilities?: SystemPermission[],
    options?: { silent?: boolean },
  ) => {
    const silent = options?.silent === true;
    if (silent && permissionsRequestRef.current) return;
    const currentStatus = statusRef.current;
    if (currentStatus !== "ready" && currentStatus !== "idle") {
      if (
        !silent &&
        currentStatus !== "starting" &&
        currentStatus !== "connecting"
      ) {
        setSystemPermissions({
          platform: "",
          rows: [],
          error: t(localeRef.current, "permissionsUnavailable"),
        });
        setPermissionsLoading(false);
      }
      return;
    }
    const requestId = crypto.randomUUID();
    permissionsRequestRef.current = requestId;
    permissionsRequestSilentRef.current = silent;
    if (!silent) setPermissionsLoading(true);
    window.clearTimeout(permissionsWatchdogRef.current);
    permissionsWatchdogRef.current = window.setTimeout(() => {
      if (permissionsRequestRef.current !== requestId) return;
      const wasSilent = permissionsRequestSilentRef.current;
      permissionsRequestRef.current = "";
      permissionsRequestSilentRef.current = false;
      if (wasSilent) return;
      setPermissionsLoading(false);
      setSystemPermissions((current) => current ?? {
        platform: "",
        rows: [],
        error: t(localeRef.current, "permissionsUnavailable"),
      });
    }, silent ? 8_000 : 15_000);
    const locale = localeRef.current;
    if (kind === "status") {
      sendRef.current({ type: "permissions.status", requestId, locale });
    } else {
      sendRef.current({ type: "permissions.open", requestId, locale, capabilities });
    }
  };

  const refreshSystemPermissions = (options?: { silent?: boolean }) =>
    requestPermissions("status", undefined, options);
  const openSystemPermissions = (capabilities?: SystemPermission[]) =>
    requestPermissions("open", capabilities);

  useEffect(() => {
    if (status === "ready" || status === "idle") {
      sendRef.current({ type: "automation.list" });
    }
  }, [status]);

  useEffect(() => {
    const hostReady = status === "ready" || status === "idle";
    if (activeTab === "crons" && hostReady && automation.hasUnseenRuns) {
      sendRef.current({ type: "automation.crons.markViewed" });
    }
  }, [activeTab, status, automation.hasUnseenRuns]);

  useEffect(() => {
    if (activeTab === "sessions") setSessionsUnseen(false);
  }, [activeTab]);

  useEffect(() => {
    const hostReady = status === "ready" || status === "idle";
    if (activeTab === "settings" && hostReady && !permissionsHostReadyRef.current) {
      refreshSystemPermissions();
    }
    permissionsHostReadyRef.current = hostReady;
  }, [activeTab, status]);

  useEffect(() => {
    if (activeTab === "settings" && lastObservedTabRef.current !== "settings") {
      requestSettingsReleaseCheck();
    }
    lastObservedTabRef.current = activeTab;
  }, [activeTab]);

  const openSessionDrawer = useCallback(() => {
    window.clearTimeout(drawerCloseTimerRef.current);
    drawerCloseTimerRef.current = 0;
    setDrawerOverlayOpen(true);
  }, []);

  const closeSessionDrawerSoon = useCallback(() => {
    window.clearTimeout(drawerCloseTimerRef.current);
    drawerCloseTimerRef.current = window.setTimeout(() => {
      drawerCloseTimerRef.current = 0;
      setDrawerOverlayOpen(false);
    }, DRAWER_CLOSE_DELAY_MS);
  }, []);

  const closeSessionDrawer = useCallback(() => {
    window.clearTimeout(drawerCloseTimerRef.current);
    drawerCloseTimerRef.current = 0;
    setDrawerOverlayOpen(false);
  }, []);

  const resizeSessionDrawer = useCallback((nextWidth: number) => {
    setDrawerWidth(clampSessionDrawerWidth(nextWidth));
  }, []);

  useEffect(() => {
    if (activeTab !== "sessions" || drawerPinned) closeSessionDrawer();
  }, [activeTab, drawerPinned, closeSessionDrawer]);

  const cancelTitleJob = (localId: string) => {
    const job = titleJobsRef.current.get(localId);
    if (!job) return;
    titleJobsRef.current.delete(localId);
    if (!job.requestId) return;
    titleRequestsRef.current.delete(job.requestId);
    const timer = titleTimersRef.current.get(job.requestId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      titleTimersRef.current.delete(job.requestId);
    }
  };

  const settleTitleRequest = (requestId: string, rawTitle?: string) => {
    const request = titleRequestsRef.current.get(requestId);
    if (!request) return;
    titleRequestsRef.current.delete(requestId);
    const timer = titleTimersRef.current.get(requestId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      titleTimersRef.current.delete(requestId);
    }
    const job = titleJobsRef.current.get(request.localId);
    if (!job || job.requestId !== requestId) return;
    const session = sessionsRef.current.find((item) => item.id === request.localId);
    if (!session) {
      titleJobsRef.current.delete(request.localId);
      return;
    }
    const resolution = resolveTitleResponse({
      sessionTitle: session.title,
      titleManual: session.titleManual,
      archived: Boolean(session.archivedAt),
      currentSeed: titleSeed(session.messages, formatTitleText),
      requestContentKey: request.contentKey,
      requestAttemptKey: request.attemptKey,
      rawTitle,
    });
    if (resolution.action === "ignore") {
      titleJobsRef.current.delete(request.localId);
      return;
    }
    if (resolution.action === "apply" && resolution.title) {
      const title = resolution.title;
      patchSession(request.localId, (item) => {
        if (item.archivedAt || item.titleManual || !isPlaceholderTitle(item.title)) return item;
        return { ...item, title, updatedAt: new Date().toISOString() };
      });
      titleJobsRef.current.delete(request.localId);
      return;
    }
    if (resolution.action === "failed") {
      titleJobsRef.current.set(request.localId, {
        state: "failed",
        contentKey: request.contentKey,
        attemptKey: request.attemptKey,
      });
      return;
    }
    titleJobsRef.current.delete(request.localId);
    setTitleRevision((value) => value + 1);
  };

  const resetPendingTitleJobs = () => {
    for (const timer of titleTimersRef.current.values()) window.clearTimeout(timer);
    titleTimersRef.current.clear();
    titleRequestsRef.current.clear();
    let changed = false;
    for (const [localId, job] of titleJobsRef.current) {
      if (job.state === "pending") {
        titleJobsRef.current.delete(localId);
        changed = true;
      }
    }
    if (changed) setTitleRevision((value) => value + 1);
  };

  const beginTurn = (id: string) => {
    turnStartedAt.current.set(id, Date.now());
    const next = new Set(runningIdsRef.current);
    next.add(id);
    syncRunning(next);
    // A new turn starts with no artifacts. Only Host-collected artifacts from this turn may
    // bring the panel back; otherwise the previous turn's list would read as new output.
    patchSession(id, (session) =>
      session.todos.length === 0 && (session.artifacts?.length ?? 0) === 0
        ? session
        : { ...session, todos: [], artifacts: [] },
    );
  };

  const recordBrowserTool = (command: BrowserCommand, result?: BrowserResult, sessionId?: string) => {
    let localId: string | undefined;
    if (sessionId) {
      // Host 标注了来源会话：只认精确路由，映射不到宁可丢掉（不落到选中会话）。
      localId = localIdForAcp(sessionId);
      if (!localId) return;
    } else {
      // 没有标注（Host 认不出唯一归属）：只在「能确定」时兜底——恰好一个会话在跑就是
      // 它；一个都没在跑（收尾阶段的命令）才用选中的。两个以上在跑就丢掉，绝不猜。
      localId = unattributedSessionId();
      if (!localId) return;
    }
    const session = sessionsRef.current.find((item) => item.id === localId);
    if (!session) return;
    // 浏览器命令是异步的：Agent 在一轮末尾发出的 navigate / runScript，回执常常晚于
    // turn.end。这一轮已经收尾时再往对话里塞新步骤，`lastAssistant` 只能另起一条
    // assistant —— 于是答案下面多出一条「已执行」、只有过程没有正文（用户报过）。已经在
    // 对话里出现过的那条命令照旧更新（它的结果该显示出来），没出现过的一律丢掉。
    const last = session.messages[session.messages.length - 1];
    const live =
      runningIdsRef.current.has(localId) || (last?.role === "assistant" && last.durationMs == null);
    if (!browserUpdateAccepted(session.messages, browserToolId(command.id), live)) return;
    const binding = turnBindingsRef.current.get(localId);
    const providerId = binding?.providerId || session.providerId || selectedProviderRef.current;
    const modelId =
      binding?.modelId ||
      modelForSession(session, providerId, selectedModelByProviderRef.current) ||
      (providerId === selectedProviderRef.current ? selectedModelRef.current : "");
    const modelName = modelNameFor(providerId, modelId);
    updateSessionMessages(localId, (current) => applyBrowserTool(current, command, result, { modelId, modelName }));
  };

  const updateSessionMessages = (id: string, updater: (messages: ChatMessage[]) => ChatMessage[]) => {
    setSessions((current) =>
      current.map((session) => {
        if (session.id !== id) return session;
        const messages = updater(session.messages);
        return {
          ...session,
          messages,
          updatedAt: new Date().toISOString(),
        };
      }),
    );
  };

  // 结算一轮的结果：补时长 + 把没收尾的内容收干净。
  const stampTurnEnd = (target: string, started: number) => {
    const durationMs = Math.max(0, Date.now() - started);
    updateSessionMessages(target, (messages) => {
      const last = messages[messages.length - 1];
      if (last?.role !== "assistant" || last.durationMs != null) return messages;
      if (last.createdAt.getTime() < started - 2000) return messages;
      return [...messages.slice(0, -1), { ...last, durationMs, content: settleFinishedContent(last.content) }];
    });
  };

  const finishTurn = (id?: string) => {
    const target = id ?? selectedIdRef.current;
    if (!target) return;
    const binding = turnBindingsRef.current.get(target);
    const started = turnStartedAt.current.get(target);
    turnStartedAt.current.delete(target);
    interruptReplacement.current.delete(target);
    if (!runningIdsRef.current.has(target) && started == null) return;
    const next = new Set(runningIdsRef.current);
    next.delete(target);
    syncRunning(next);
    if (started != null) stampTurnEnd(target, started);
    turnBindingsRef.current.delete(target);
    if (binding) {
      const session = sessionsRef.current.find((item) => item.id === target);
      const desiredProvider = session?.providerId || selectedProviderRef.current;
      if (session && desiredProvider && binding.providerId && desiredProvider !== binding.providerId) {
        setSessions((current) =>
          current.map((item) => {
            if (item.id !== target) return item;
            const context =
              !item.feishuMain && item.messages.length > 0
                ? buildForkContext(item.messages)
                : item.pendingForkContext;
            if (context) pendingForkContextRef.current.set(target, context);
            return {
              ...item,
              acpSessionId: item.acpByProvider?.[desiredProvider],
              pendingForkContext: context,
            };
          }),
        );
        if (target === selectedIdRef.current && !session.feishuMain) {
          window.setTimeout(() => {
            if (connectedProviderRef.current === desiredProvider && statusRef.current === "ready") {
              bindSessionIfNeeded(target);
            } else {
              ensureProviderConnected(desiredProvider);
            }
          }, 0);
        }
      }
    }
  };

  // 被「立即发送」顶掉的那一轮：只结算它的时长 / 内容，running 留给接上来的新一轮
  // （新消息已经上屏，所以新一轮的流式内容会落到新消息上）。
  const settleSupersededTurn = (target: string) => {
    const started = turnStartedAt.current.get(target);
    if (started == null) return;
    turnStartedAt.current.delete(target);
    stampTurnEnd(target, started);
  };

  const finishAllTurns = () => {
    for (const id of [...runningIdsRef.current]) {
      finishTurn(id);
      clearSteerAwaitingRef.current(id);
    }
  };

  /** hydration 完成前到达的会话消息先存这儿，见 SESSION_SCOPED_TYPES。 */
  const deferredRef = useRef<HostToExt[]>([]);
  const replayingDeferredRef = useRef(false);

  const requeueRejectedPrompt = (requestId: string, steerFailure: boolean) => {
    const ticket = bindRegistry.current.take(requestId);
    if (!ticket || ticket.kind !== "prompt") return;
    const localId = ticket.localId;
    const wasRunning = runningIdsRef.current.has(localId);
    const meta = ticket.meta;
    // Messages that were already on screen (a steer, or a batch of held messages) stay in
    // the transcript: steer mode never turns into a queue card. Put them back to waiting,
    // and if the turn they were aimed at is already gone, deliver them right away.
    if (meta?.steer || meta?.heldIds?.length) {
      const ids = new Set([...(meta.heldIds ?? []), ...(meta.messageId ? [meta.messageId] : [])]);
      steerOutbox.current.delete(requestId);
      steerBoundaries.current.delete(localId);
      if (!wasRunning) {
        const next = new Set(runningIdsRef.current);
        next.add(localId);
        syncRunning(next);
      }
      const exists = sessionsRef.current
        .find((item) => item.id === localId)
        ?.messages.some((item) => ids.has(item.id));
      if (exists) {
        updateSessionMessages(localId, (current) =>
          current.map((item) =>
            ids.has(item.id) ? { ...item, pending: true, awaitingSteer: false } : item,
          ),
        );
      }
      if (!wasRunning) flushSteerHoldRef.current(localId);
      return;
    }
    if (meta?.steer) {
      steerOutbox.current.delete(requestId);
      if (!wasRunning) {
        const next = new Set(runningIdsRef.current);
        next.add(localId);
        syncRunning(next);
      }
      if (meta.messageId) {
        const exists = sessionsRef.current
          .find((item) => item.id === localId)
          ?.messages.some((item) => item.id === meta.messageId);
        if (exists) {
          updateSessionMessages(localId, (current) =>
            current.map((item) =>
              item.id === meta.messageId ? { ...item, pending: true, awaitingSteer: false } : item,
            ),
          );
        }
      }
      if (!wasRunning) flushSteerHoldRef.current(localId);
      return;
    }
    if (!wasRunning && !steerFailure) {
      const next = new Set(runningIdsRef.current);
      next.add(localId);
      syncRunning(next);
    }
    if (!meta?.messageId) return;
    const session = sessionsRef.current.find((item) => item.id === localId);
    if (!session?.messages.some((item) => item.id === meta.messageId)) return;
    updateSessionMessages(localId, (current) => current.filter((item) => item.id !== meta.messageId));
    if (typeof meta.userText === "string") {
      const item: QueuedMessage = {
        id: crypto.randomUUID(),
        text: meta.userText,
        attachments: meta.userAttachments ?? [],
      };
      const queue = queuesRef.current[localId] ?? [];
      setSessionQueue(localId, meta.immediate ? [item, ...queue] : [...queue, item]);
    }
    if (meta.immediate) {
      const state = interruptReplacement.current.get(localId);
      if (state === "ended") {
        interruptReplacement.current.delete(localId);
        turnStartedAt.current.delete(localId);
        finishTurn(localId);
        flushQueueRef.current(localId);
      } else if (state === "pending") {
        interruptReplacement.current.set(localId, "rejected");
      } else if (!wasRunning) {
        flushQueueRef.current(localId);
      }
    }
    // A steering request can lose the race with turn.end. In that case there is no
    // future turn.end to flush the queue, so send the requeued message normally now.
    if (steerFailure && !wasRunning) flushQueueRef.current(localId);
  };

  const flushStreamBatch = () => {
    cancelAnimationFrame(streamBatchFrameRef.current);
    window.clearTimeout(streamBatchTimerRef.current);
    streamBatchFrameRef.current = 0;
    streamBatchTimerRef.current = 0;
    const batch = streamBatchRef.current;
    streamBatchRef.current = new Map();
    if (batch.size === 0) return;
    batch.forEach((items, localId) => {
      const binding = turnBindingsRef.current.get(localId);
      const session = sessionsRef.current.find((item) => item.id === localId);
      const providerId = binding?.providerId || session?.providerId || selectedProviderRef.current;
      const modelId =
        binding?.modelId ||
        modelForSession(session, providerId, selectedModelByProviderRef.current, selectedModelRef.current);
      const defaultModel = { modelId, modelName: modelNameFor(providerId, modelId) };
      updateSessionMessages(localId, (current) => {
        let next = current;
        for (const item of items) {
          next = applyAcpUpdate(next, item.update, item.options ?? defaultModel);
        }
        return next;
      });
    });
  };

  const queueStreamUpdate = (
    localId: string,
    update: Record<string, unknown>,
    options?: StreamBatchOptions,
  ) => {
    const batch = streamBatchRef.current;
    const items = batch.get(localId);
    const item: StreamBatchItem = { update, options };
    if (items) items.push(item);
    else batch.set(localId, [item]);
    if (streamBatchFrameRef.current) return;
    streamBatchFrameRef.current = requestAnimationFrame(flushStreamBatch);
    streamBatchTimerRef.current = window.setTimeout(flushStreamBatch, 100);
  };

  const markQuickCommandsUsed = (text: string) => {
    const names = new Set<string>();
    for (const mention of mentionsOf(text)) {
      if (mention.kind === "quick" && mention.name.trim()) names.add(mention.name.trim());
    }
    for (const name of names) sendRef.current({ type: "automation.quick.used", name });
  };

  const settleAutomationRequest = (requestId: string | undefined, msg: HostToExt) => {
    if (!requestId) return;
    const settle = automationPendingRef.current.get(requestId);
    if (!settle) return;
    automationPendingRef.current.delete(requestId);
    settle(msg);
  };

  const connectorCommand = (command: string, payload?: Record<string, unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      if (statusRef.current === "missing" || statusRef.current === "error") {
        reject(new Error(t(localeRef.current, "offlineSend")));
        return;
      }
      const requestId = crypto.randomUUID();
      const timer = window.setTimeout(() => {
        connectorRequestsRef.current.delete(requestId);
        reject(new Error(t(localeRef.current, "connectorsConnectFailed")));
      }, 70_000);
      connectorRequestsRef.current.set(requestId, { resolve, reject, timer });
      sendRef.current({ type: "connectors.command", requestId, command, payload });
    });

  const journalMessageToChat = (
    event: ConnectorJournalEvent,
    includeSender = false,
  ): ChatMessage | undefined => {
    if (event.type !== "message" || !event.id || !event.role || isFeishuGroupWelcomeMessage(event.id)) return undefined;
    const attachments: AttachmentItem[] = (event.attachments ?? []).map((item) => ({
      path: item.path,
      name: item.name,
      kind: /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(item.path) ? "image" : "file",
    }));
    const sender = event.sender?.trim();
    return {
      id: event.id,
      role: event.role,
      content: [{ type: "text", text: event.text ?? "" }],
      createdAt: new Date(event.createdAt ?? Date.now()),
      attachments: attachments.length ? attachments : undefined,
      sender: includeSender && sender ? sender : undefined,
    };
  };

  const mergeJournalMessages = (existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] =>
    mergeFeishuJournalMessages(existing, incoming);

  const buildFeishuMainSession = (events: ConnectorJournalEvent[], previous?: Session): Session => {
    const removed = feishuMainRemovedIdsRef.current;
    const incoming = events
      .map((event) => journalMessageToChat(event))
      .filter((item): item is ChatMessage => item !== undefined)
      .filter((item) => !removed.has(item.id));
    const incomingIds = new Set(incoming.map((item) => item.id));
    for (const id of [...feishuMainPendingIdsRef.current]) {
      if (incomingIds.has(id)) feishuMainPendingIdsRef.current.delete(id);
    }
    const previousById = new Map((previous?.messages ?? []).map((item) => [item.id, item]));
    const messages = new Map<string, ChatMessage>();
    for (const message of incoming) {
      const existing = previousById.get(message.id);
      if (existing) {
        messages.set(
          message.id,
          message.role === "assistant" ? mergeFeishuAssistantMessage(existing, message) : existing,
        );
      } else {
        messages.set(message.id, message);
      }
    }
    for (const message of previous?.messages ?? []) {
      if (removed.has(message.id) || messages.has(message.id)) continue;
      if (
        feishuMainPendingIdsRef.current.has(message.id) ||
        feishuStreamingAssistantIdsRef.current.get(message.id) === "feishu-main"
      ) {
        messages.set(message.id, message);
      }
    }
    const sorted = [...messages.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const first = sorted[0]?.createdAt;
    const last = sorted[sorted.length - 1]?.createdAt;
    const base = previous ?? emptySession({ id: "feishu-main" });
    return {
      ...base,
      id: "feishu-main",
      feishuMain: true,
      providerId: base.providerId || selectedProviderRef.current || undefined,
      title: "",
      pinnedAt: "9999-12-31T23:59:59.999Z",
      acpSessionId: undefined,
      acpByProvider: undefined,
      createdAt: previous?.createdAt ?? (first ? first.toISOString() : new Date().toISOString()),
      updatedAt: last ? last.toISOString() : (previous?.updatedAt ?? new Date().toISOString()),
      messages: sorted,
      todos: previous?.todos ?? [],
      artifacts: previous?.artifacts ?? [],
      historyRevision: connectorsDataRef.current?.feishu.state?.mainHistoryRevision ?? previous?.historyRevision ?? 0,
    };
  };

  const applyFeishuMainRewind = (fromMessageId: string) => {
    const main = sessionsRef.current.find((item) => item.id === "feishu-main");
    if (main) {
      const index = main.messages.findIndex((item) => item.id === fromMessageId);
      if (index >= 0) {
        for (const message of main.messages.slice(index)) {
          feishuMainRemovedIdsRef.current.add(message.id);
          feishuMainPendingIdsRef.current.delete(message.id);
          feishuStreamingAssistantIdsRef.current.delete(message.id);
        }
      }
    }
    setSessions((current) =>
      current.map((session) => {
        if (session.id !== "feishu-main") return session;
        const index = session.messages.findIndex((item) => item.id === fromMessageId);
        if (index < 0) return session;
        return {
          ...session,
          messages: session.messages.slice(0, index),
          todos: [],
          updatedAt: new Date().toISOString(),
        };
      }),
    );
    if (queuesRef.current["feishu-main"]) {
      const next = { ...queuesRef.current };
      delete next["feishu-main"];
      queuesRef.current = next;
      setQueues(next);
    }
    if (editingQueueRef.current?.sessionId === "feishu-main") editingQueueRef.current = null;
    clearSteerAwaitingRef.current("feishu-main");
  };

  const adoptBinding = (binding: FeishuBinding) => {
    if (!binding.sessionId || binding.sessionId === "feishu-main") return;
    if (binding.origin === "external") return;
    const existingRevision=sessionsRef.current.find((s)=>s.id===binding.sessionId)?.historyRevision ?? 0;
    if ((binding.historyRevision ?? 0)<existingRevision) return;
    const providerId = binding.providerId || binding.acpSessionProvider || "";
    if (binding.optionValues || binding.providerId || binding.modelId || binding.modeId) {
      applySessionConfigPatch(binding.sessionId, {
        providerId: providerId || undefined,
        modelId: binding.modelId || undefined,
        optionValues: binding.optionValues,
        modeId: binding.modeId || undefined,
        revision: binding.configRevision,
      });
    }
    patchSession(binding.sessionId, (s) => ({...s, historyRevision:binding.historyRevision ?? s.historyRevision ?? 0}));
    if (!binding.acpSessionId || runningIdsRef.current.has(binding.sessionId)) return;
    const session = sessionsRef.current.find((item) => item.id === binding.sessionId);
    const targetProvider = providerId || session?.providerId || selectedProviderRef.current;
    const updated = session ? bindAcpSession({ ...session, providerId: targetProvider }, targetProvider, binding.acpSessionId) : undefined;
    if (!updated) return;
    sessionsRef.current = sessionsRef.current.map((item) => (item.id === binding.sessionId ? updated : item));
    setSessions((current) =>
      current.map((session) => (session.id === binding.sessionId ? updated : session)),
    );
  };

  const handleConnectorsState = (msg: Extract<HostToExt, { type: "connectors.state" }>) => {
    const next: ConnectorsData = {
      views: msg.views ?? [],
      secretBackend: msg.secretBackend,
      feishu: msg.feishu ?? { bindings: [], state: null, enabled: false },
      journals: msg.journals ?? {},
      onboarding: msg.onboarding ?? null,
      daemon: msg.daemon,
    };
    connectorsDataRef.current = next;
    setConnectorsData(next);
    if (msg.queues && typeof msg.queues === "object") {
      const snapshot: Record<string, QueuedMessage[]> = {};
      for (const [sessionId, entries] of Object.entries(msg.queues)) {
        if (!Array.isArray(entries)) continue;
        const items: QueuedMessage[] = [];
        for (const entry of entries) {
          if (!entry || typeof entry.messageId !== "string" || !entry.messageId) continue;
          const text = typeof entry.text === "string" ? entry.text : "";
          const attachments = queuedAttachments(entry.attachments);
          if (!text.trim() && attachments.length === 0) continue;
          items.push({
            id: entry.messageId,
            text,
            attachments,
            source: entry.source === "panel" ? "panel" : "feishu",
          });
        }
        if (items.length > 0) snapshot[sessionId] = items;
      }
      queuesRef.current = snapshot;
      setQueues(snapshot);
    }
    for (const binding of next.feishu.bindings ?? []) adoptBinding(binding);
    const externalBindings = new Map(
      (next.feishu.bindings ?? [])
        .filter((binding) => binding.origin === "external")
        .map((binding) => [binding.sessionId, binding]),
    );
    setSessions((current) => {
      const tombstones = deletedSessionsRef.current;
      let list = filterBuriedSessions([...current], tombstones);
      for (const [sessionId, events] of Object.entries(next.journals ?? {})) {
        if (sessionId === "feishu-main") continue;
        const externalBinding = externalBindings.get(sessionId);
        const includeSender = Boolean(externalBinding) || sessionId.startsWith("feishu-group-");
        const deletedAt = tombstones[sessionId];
        const incoming = filterMessagesAfterDeletion(
          events
            .map((event) => journalMessageToChat(event, includeSender))
            .filter((item): item is ChatMessage => Boolean(item)),
          deletedAt,
        );
        let index = list.findIndex((item) => item.id === sessionId);
        if (index < 0) {
          if (!includeSender || incoming.length === 0) continue;
          const title = externalBinding?.name?.trim() || sessionId.replace(/^feishu-group-/, "");
          const first = incoming[0].createdAt.toISOString();
          const last = incoming[incoming.length - 1].createdAt.toISOString();
          list.push(emptySession({ id: sessionId, title, createdAt: first, updatedAt: last }));
          index = list.length - 1;
        }
        const session = list[index];
        if (pendingResetSessionsRef.current.has(sessionId)) continue;
        const bindingRevision=next.feishu.bindings.find((b)=>b.sessionId===sessionId)?.historyRevision ?? next.feishu.state?.panelRevisions?.[sessionId] ?? 0;
        const ownRevision = session.historyRevision ?? 0;
        if (bindingRevision<ownRevision) continue;
        const bindingEvent = [...events].reverse().find(
          (event) =>
            event.type === "binding" &&
            event.acpSessionId &&
            (!deletedAt || isTimestampAfterDeletion(event.createdAt, deletedAt)),
        );
        const newerBranch = bindingRevision > ownRevision;
        let branchMessages: ChatMessage[];
        if (newerBranch) {
          // The daemon reset the branch (restore checkpoint / regenerate / another panel):
          // the journal replaces the old branch instead of unioning with stale local messages.
          const localById = new Map(session.messages.map((message) => [message.id, message]));
          branchMessages = incoming.map((message) => {
            const local = localById.get(message.id);
            return local && local.role === message.role ? local : message;
          });
        } else {
          // Pending user bubbles belong to the retired steer path; the daemon queue lists
          // queued messages now, so any leftover placeholder is stale.
          branchMessages = mergeJournalMessages(session.messages, incoming).filter(
            (message) => !(message.role === "user" && message.pending),
          );
        }
        let updated: Session = {
          ...session,
          historyRevision: newerBranch ? bindingRevision : session.historyRevision,
          ...(newerBranch ? { acpSessionId: undefined, acpByProvider: undefined, todos: [], artifacts: [] } : {}),
          messages: branchMessages,
        };
        const acpSessionId = bindingEvent?.acpSessionId || externalBinding?.acpSessionId;
        if (acpSessionId && !runningIdsRef.current.has(sessionId)) {
          updated = bindAcpSession(
            updated,
            bindingEvent?.providerId || externalBinding?.providerId || selectedProviderRef.current,
            acpSessionId,
          );
        }
        list[index] = updated;
      }
      if (next.feishu.enabled) {
        const previousMain = list.find((item) => item.id === "feishu-main");
        let main = (next.feishu.state?.mainHistoryRevision ?? 0)<(previousMain?.historyRevision ?? 0) && previousMain ? previousMain : buildFeishuMainSession(next.journals?.["feishu-main"] ?? [], previousMain);
        const mainState = next.feishu.state;
        if (mainState?.mainProviderId) {
          main = withSessionProvider(main, mainState.mainProviderId);
          if (mainState.mainModelId) {
            main = withSessionModelFor(main, mainState.mainProviderId, mainState.mainModelId);
          }
          if (mainState.mainOptionValues && mainState.mainModelId) {
            main = withSessionOptionValues(
              main,
              mainState.mainProviderId,
              mainState.mainModelId,
              mainState.mainOptionValues,
            );
          }
        }
        list = [main, ...list.filter((item) => item.id !== "feishu-main")];
      } else if (list.some((item) => item.id === "feishu-main")) {
        list = list.filter((item) => item.id !== "feishu-main");
        const fallback = selectableFallback(list);
        list = fallback.sessions;
        if (selectedIdRef.current === "feishu-main") {
          const target = fallback.selectedId;
          queueMicrotask(() => setSelectedId(target));
        }
      }
      return list;
    });
    if (next.feishu.enabled && next.feishu.state) {
      const state = next.feishu.state;
      adoptExecutionConfig("feishu-main", state.mainModeId || undefined);
      if (state.mainProviderId) {
        queueMicrotask(() =>
          applySessionConfigPatch("feishu-main", {
            providerId: state.mainProviderId,
            modelId: state.mainModelId,
            optionValues: state.mainOptionValues,
            modeId: state.mainModeId || undefined,
            revision: state.mainConfigRevision,
          }),
        );
      }
      for (const [sessionId, cfg] of Object.entries(state.panelConfigs ?? {})) {
        if (!cfg) continue;
        adoptExecutionConfig(sessionId, cfg.modeId || undefined);
        queueMicrotask(() =>
          applySessionConfigPatch(sessionId, {
            providerId: cfg.providerId || undefined,
            modelId: cfg.modelId || undefined,
            optionValues: cfg.optionValues,
            modeId: cfg.modeId || undefined,
            revision: cfg.configRevision,
          }),
        );
      }
      if (selectedIdRef.current === "feishu-main") {
        adoptExecutionConfig("feishu-main", state.mainModeId || undefined);
      }
    }
    for (const binding of next.feishu.bindings ?? []) {
      adoptExecutionConfig(binding.sessionId, binding.modeId || undefined);
    }
  };

  const appendFeishuJournalMessage = (sessionId: string, event: ConnectorJournalEvent) => {
    const externalSession =
      sessionId.startsWith("feishu-group-") ||
      Boolean(
        connectorsDataRef.current?.feishu.bindings.some(
          (binding) => binding.sessionId === sessionId && binding.origin === "external",
        ),
      );
    const message = journalMessageToChat(event, externalSession);
    if (!message) return;
    if (!isTimestampAfterDeletion(message.createdAt, deletedSessionsRef.current[sessionId])) return;
    if (message.role === "assistant") feishuStreamingAssistantIdsRef.current.delete(message.id);
    if (sessionId === "feishu-main") {
      if (feishuMainRemovedIdsRef.current.has(message.id)) return;
      feishuMainPendingIdsRef.current.delete(message.id);
    }
    setSessions((current) => {
      if (sessionId === "feishu-main") {
        const existing = current.find((item) => item.id === "feishu-main");
        const base = existing ?? buildFeishuMainSession([], undefined);
        const kept = base.messages.filter((item) => !feishuMainRemovedIdsRef.current.has(item.id));
        const updated: Session = {
          ...base,
          messages: mergeJournalMessages(kept, [message]),
          updatedAt: message.createdAt.toISOString(),
        };
        return [updated, ...current.filter((item) => item.id !== "feishu-main")];
      }
      const existing = current.find((session) => session.id === sessionId);
      if (existing) {
        return current.map((session) =>
          session.id === sessionId
            ? {
                ...session,
                messages: mergeJournalMessages(session.messages, [message]),
                updatedAt: message.createdAt.toISOString(),
              }
            : session,
        );
      }
      if (!externalSession) return current;
      const binding = connectorsDataRef.current?.feishu.bindings.find((item) => item.sessionId === sessionId);
      const title = binding?.name?.trim() || sessionId.replace(/^feishu-group-/, "");
      const created = emptySession({
        id: sessionId,
        title,
        createdAt: message.createdAt.toISOString(),
        updatedAt: message.createdAt.toISOString(),
        messages: [message],
      });
      return [...current, created];
    });
  };

  const handleConnectorDaemonEvent = (event: string, payload: unknown) => {
    const data = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    if (event === "feishu.executionConfig") {
      const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
      if (!sessionId) return;
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      const provider = session?.providerId || (sessionId === selectedIdRef.current ? selectedProviderRef.current : "");
      const modeId = typeof data.modeId === "string" ? data.modeId : "";
      adoptExecutionConfig(sessionId, modeId || undefined);
      setConnectorsData((current) => {
        if (!current?.feishu.state) return current;
        const state = current.feishu.state;
        if (sessionId === "feishu-main") {
          return {
            ...current,
            feishu: {
              ...current.feishu,
              state: {
                ...state,
                mainModeId: modeId || state.mainModeId,
              },
            },
          };
        }
        const bindings = current.feishu.bindings.map((binding) =>
          binding.sessionId === sessionId
            ? { ...binding, modeId: modeId || binding.modeId }
            : binding,
        );
        const panelConfigs = { ...(state.panelConfigs ?? {}) };
        if (panelConfigs[sessionId] || !bindings.some((binding) => binding.sessionId === sessionId)) {
          const previous = panelConfigs[sessionId];
          panelConfigs[sessionId] = {
            ...(previous ?? { sessionId }),
            sessionId,
            modeId: modeId || previous?.modeId,
            updatedAt: Date.now(),
          };
        }
        return {
          ...current,
          feishu: {
            ...current.feishu,
            bindings,
            state: { ...state, panelConfigs },
          },
        };
      });
      return;
    }
    if (event === "feishu.queued") {
      const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
      const messageId = typeof data.messageId === "string" ? data.messageId : "";
      if (!sessionId || !messageId) return;
      const text = typeof data.text === "string" ? data.text : "";
      const attachments = queuedAttachments(data.attachments);
      upsertQueuedMessage(sessionId, messageId, text, attachments, data.source === "panel" ? "panel" : "feishu");
      // A prompt that raced the running state was optimistically shown as a bubble; it
      // belongs in the queue list until the daemon actually starts it.
      updateSessionMessages(sessionId, (messages) => messages.filter((m) => m.id !== messageId));
      return;
    }
    if (event === "feishu.artifacts") {
      const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
      const items = Array.isArray(data.items) ? (data.items as NonNullable<Session["artifacts"]>) : [];
      if (sessionId && items.length) patchSession(sessionId, (s) => ({ ...s, artifacts: items }));
      return;
    }
    if (event === "feishu.queuedCleared") {
      const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
      const ids = Array.isArray(data.messageIds) ? (data.messageIds as unknown[]).filter((id): id is string => typeof id === "string") : [];
      if (sessionId && ids.length) {
        const cleared = new Set(ids);
        setSessionQueue(sessionId, (queuesRef.current[sessionId] ?? []).filter((item) => !cleared.has(item.id)));
      }
      return;
    }
    if (event === "feishu.historyReset") {
      const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
      const revision = typeof data.revision === "number" ? data.revision : 0;
      const messages = Array.isArray(data.messages) ? data.messages as ConnectorJournalEvent[] : [];
      const source = sessionsRef.current.find((s) => s.id === sessionId);
      if (!source) return;
      const own = source.historyRevision ?? 0;
      if (pendingResetSessionsRef.current.has(sessionId)) {
        // This panel initiated the reset and already holds the richer optimistic branch
        // (tool parts, reasoning, streaming metadata); journal events are plain text.
        if (revision >= own) {
          sessionsRef.current = sessionsRef.current.map((s) => (s.id === sessionId ? { ...s, historyRevision: revision } : s));
          setSessions(sessionsRef.current);
        }
        return;
      }
      if (revision > own) {
        resetReplayState(source);
        const updated={...source,historyRevision:revision,messages:messages.map((e)=>journalMessageToChat(e)).filter((m):m is ChatMessage=>Boolean(m)),acpSessionId:undefined,acpByProvider:undefined,todos:[],artifacts:[]};
        sessionsRef.current=sessionsRef.current.map((s)=>s.id===sessionId?updated:s);setSessions(sessionsRef.current);
      }
      return;
    }
    if (["feishu.update", "feishu.message", "feishu.accepted", "feishu.busy"].includes(event)) {
      const sessionId=typeof data.sessionId === "string" ? data.sessionId : "";
      const revision=typeof data.revision === "number" ? data.revision : 0;
      const own=sessionsRef.current.find((s)=>s.id===sessionId)?.historyRevision ?? 0;
      if (revision<own) return;
    }
    if (event === "feishu.accepted") {
      if (typeof data.sessionId === "string" && typeof data.messageId === "string") {
        updateSessionMessages(data.sessionId, (messages) => messages.map((m) => (m.id === data.messageId ? { ...m, pending: false } : m)));
        removeQueuedMessage(data.sessionId, data.messageId);
      }
      if (shouldScrollFeishuAcceptance(selectedIdRef.current,data.sessionId,data.source)) {
        window.dispatchEvent(new CustomEvent("opensider:feishu-accepted",{detail:{sessionId:data.sessionId,messageId:data.messageId}}));
      }
      return;
    }
    if (event === "feishu.interaction" || event === "feishu.interactions") {
      setFeishuInteractions((current) => mergeInteractions(current, payload));
      return;
    }
    if (event === "daemon.status") {
      setConnectorsData((current) => (current ? { ...current, daemon: data as DaemonStatus } : current));
      return;
    }
    if (event === "feishu.message") {
      const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
      const raw = data.message && typeof data.message === "object" ? (data.message as Record<string, unknown>) : undefined;
      if (!sessionId || !raw) return;
      if (raw.role === "user" && typeof raw.id === "string") removeQueuedMessage(sessionId, raw.id);
      appendFeishuJournalMessage(sessionId, {
        type: "message",
        id: typeof raw.id === "string" ? raw.id : undefined,
        role: raw.role === "assistant" ? "assistant" : "user",
        text: typeof raw.text === "string" ? raw.text : "",
        attachments: Array.isArray(raw.attachments)
          ? (raw.attachments as ConnectorJournalEvent["attachments"])
          : undefined,
        sender: typeof raw.sender === "string" ? raw.sender : undefined,
        source: typeof raw.source === "string" ? raw.source : undefined,
        createdAt: typeof raw.createdAt === "string" ? raw.createdAt : undefined,
      });
      return;
    }
    if (event === "feishu.update") {
      const parsed = parseFeishuStreamEvent(data);
      if (!parsed) return;
      const usage = usageFromUpdate(parsed.update);
      if (usage) {
        recordContextUsage(parsed.sessionId, usage);
        return;
      }
      if (parsed.assistantId) {
        feishuStreamingAssistantIdsRef.current.set(parsed.assistantId, parsed.sessionId);
      }
      const feishuSession = sessionsRef.current.find((item) => item.id === parsed.sessionId);
      const feishuProvider = feishuSession?.providerId || selectedProviderRef.current;
      const modelId =
        parsed.modelId ||
        modelForSession(feishuSession, feishuProvider, selectedModelByProviderRef.current, selectedModelRef.current);
      const modelName = modelNameFor(feishuProvider, modelId);
      queueStreamUpdate(parsed.sessionId, parsed.update, {
        modelId,
        modelName,
        assistantId: parsed.assistantId,
      });
      return;
    }
    if (event === "feishu.busy") {
      const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
      if (!sessionId) return;
      const busy = data.busy === true;
      if (busy) {
        if (!runningIdsRef.current.has(sessionId)) beginTurn(sessionId);
      } else {
        for (const [assistantId, target] of feishuStreamingAssistantIdsRef.current) {
          if (target === sessionId) feishuStreamingAssistantIdsRef.current.delete(assistantId);
        }
        if (data.superseded === true) {
          // 被「立即发送」顶掉的那一轮收尾：只结算它的时长，running 和队列留给接上来的新一轮。
          settleSupersededTurn(sessionId);
          if (runningIdsRef.current.has(sessionId)) turnStartedAt.current.set(sessionId, Date.now());
          else beginTurn(sessionId);
          return;
        }
        finishTurn(sessionId);
        sendRef.current({ type: "control.park", sessionId });
        clearSteerAwaitingRef.current(sessionId);
        if (!takeFromQueue(sessionId)) flushSteerHoldRef.current(sessionId);
      }
      return;
    }
    if (event === "feishu.sessionConfig") {
      const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
      if (!sessionId) return;
      const revision = typeof data.revision === "number" ? data.revision : undefined;
      const providerId = typeof data.providerId === "string" ? data.providerId : undefined;
      const modelId = typeof data.modelId === "string" ? data.modelId : undefined;
      const optionValues =
        data.optionValues && typeof data.optionValues === "object"
          ? (data.optionValues as Record<string, string>)
          : undefined;
      const modeId = typeof data.modeId === "string" ? data.modeId : undefined;
      const availableModes = Array.isArray(data.availableModes)
        ? (data.availableModes as unknown[]).filter((item): item is string => typeof item === "string")
        : undefined;
      applySessionConfigPatch(sessionId, {
        providerId,
        modelId,
        optionValues,
        modeId,
        revision,
      });
      setConnectorsData((current) => {
        if (!current?.feishu.state) return current;
        const state = current.feishu.state;
        if (sessionId === "feishu-main") {
          return {
            ...current,
            feishu: {
              ...current.feishu,
              state: {
                ...state,
                mainProviderId: providerId ?? state.mainProviderId,
                mainModelId: modelId ?? state.mainModelId,
                mainOptionValues: optionValues ?? state.mainOptionValues,
                mainModeId: modeId ?? state.mainModeId,
                mainAvailableModes: availableModes ?? state.mainAvailableModes,
                mainConfigRevision: revision ?? state.mainConfigRevision,
              },
            },
          };
        }
        const hasBinding = current.feishu.bindings.some((binding) => binding.sessionId === sessionId);
        const bindings = hasBinding
          ? current.feishu.bindings.map((binding) =>
              binding.sessionId === sessionId
                ? {
                    ...binding,
                    providerId: providerId ?? binding.providerId,
                    modelId: modelId ?? binding.modelId,
                    optionValues: optionValues ?? binding.optionValues,
                    modeId: modeId ?? binding.modeId,
                    availableModes: availableModes ?? binding.availableModes,
                    configRevision: revision ?? binding.configRevision,
                  }
                : binding,
            )
          : current.feishu.bindings;
        const previous = state.panelConfigs?.[sessionId];
        const panelConfigs =
          hasBinding
            ? state.panelConfigs
            : {
                ...(state.panelConfigs ?? {}),
                [sessionId]: {
                  ...(previous ?? { sessionId }),
                  sessionId,
                  providerId: providerId ?? previous?.providerId,
                  modelId: modelId ?? previous?.modelId,
                  optionValues: optionValues ?? previous?.optionValues,
                  modeId: modeId ?? previous?.modeId,
                  availableModes: availableModes ?? previous?.availableModes,
                  configRevision: revision ?? previous?.configRevision,
                  updatedAt: Date.now(),
                },
              };
        return {
          ...current,
          feishu: {
            ...current.feishu,
            bindings,
            state: { ...state, panelConfigs },
          },
        };
      });
      return;
    }
    if (event === "feishu.mainRewound") {
      const fromMessageId = typeof data.fromMessageId === "string" ? data.fromMessageId : "";
      if (fromMessageId) applyFeishuMainRewind(fromMessageId);
      return;
    }
    if (event === "feishu.binding") {
      const binding = data.binding as FeishuBinding | undefined;
      if (!binding?.chatId) return;
      setConnectorsData((current) => {
        if (!current) return current;
        const existing = current.feishu.bindings;
        const index = existing.findIndex((item) => item.chatId === binding.chatId);
        const bindings =
          index < 0
            ? [...existing, binding]
            : existing.map((item, itemIndex) => (itemIndex === index ? binding : item));
        return { ...current, feishu: { ...current.feishu, bindings } };
      });
      adoptBinding(binding);
      if (binding.origin === "external" && binding.sessionId) {
        const title = binding.name?.trim();
        const fallback = binding.sessionId.replace(/^feishu-group-/, "");
        if (title) {
          setSessions((current) =>
            current.map((session) =>
              session.id === binding.sessionId && (!session.title.trim() || session.title === fallback)
                ? { ...session, title }
                : session,
            ),
          );
        }
      }
      return;
    }
    if (event === "feishu.bindings") {
      const bindings = Array.isArray(data.bindings) ? (data.bindings as FeishuBinding[]) : [];
      setConnectorsData((current) =>
        current ? { ...current, feishu: { ...current.feishu, bindings } } : current,
      );
      bindings.forEach(adoptBinding);
      setSessions((current) => {
        let changed = false;
        const next = current.map((session) => {
          const binding = bindings.find(
            (item) => item.origin === "external" && item.sessionId === session.id,
          );
          const title = binding?.name?.trim();
          const fallback = binding?.sessionId.replace(/^feishu-group-/, "");
          if (!title || (session.title.trim() && session.title !== fallback)) return session;
          changed = true;
          return { ...session, title };
        });
        return changed ? next : current;
      });
      return;
    }
    if (event === "feishu.binding.removed") {
      const chatId = typeof data.chatId === "string" ? data.chatId : "";
      const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
      setConnectorsData((current) =>
        current
          ? {
              ...current,
              feishu: {
                ...current.feishu,
                bindings: current.feishu.bindings.filter((item) => item.chatId !== chatId),
              },
            }
          : current,
      );
      if (data.clearSession === true && sessionId && sessionId !== "feishu-main") {
        setSessions((current) => {
          const fallback = selectableFallback(current.filter((item) => item.id !== sessionId));
          if (selectedIdRef.current === sessionId) {
            const target = fallback.selectedId;
            queueMicrotask(() => setSelectedId(target));
          }
          return fallback.sessions;
        });
      }
    }
  };

  const seedMirrorBaselineFromLoaded = (host: LoadedState | null | undefined) => {
    if (!host) {
      if (hostMirrorSeedPendingRef.current) return;
      hostHasStateRef.current = false;
      persistedSessionFingerprintsRef.current = new Map();
      persistedSessionOrderRef.current = "";
      return;
    }
    hostHasStateRef.current = true;
    persistedSessionFingerprintsRef.current = new Map(
      host.sessions.map((session) => [session.id, sessionFingerprint(session)]),
    );
    persistedSessionOrderRef.current = host.sessions.map((session) => session.id).join("\u0000");
  };

  const handleHost = (msg: HostToExt) => {
    // 本地状态（含会话到 ACP 的绑定）还没读完：会话相关消息先攒着，hydration 后按序重放。
    if (!hydratedRef.current && SESSION_SCOPED_TYPES.has(msg.type)) {
      if (deferredRef.current.length < MAX_DEFERRED_MESSAGES) deferredRef.current.push(msg);
      return;
    }
    if (msg.type === "replay.done") {
      replayReadyRef.current = true;
      if (hydratedRef.current && !replayingDeferredRef.current) {
        tryBindCurrent();
        const target = autoConnectTarget();
        if (target) requestConnect(target, "auto");
      }
      return;
    }
    if (msg.type !== "update" && streamBatchRef.current.size) flushStreamBatch();
    if (msg.type === "sessions.command") {
      sessionCommandHandlerRef.current(msg);
      return;
    }
    if (msg.type === "session.config") {
      applySessionConfigPatch(msg.sessionId, {
        providerId: msg.providerId,
        modelId: msg.modelId,
        optionValues: msg.optionValues,
        modeId: msg.modeId,
        revision: msg.revision,
      });
      return;
    }
    if (msg.type === "permissions.report") {
      if (!msg.requestId || msg.requestId === permissionsRequestRef.current) {
        finishPermissionsRequest();
        setSystemPermissions(msg.report);
      }
      return;
    }
    if (msg.type === "title.generated") {
      settleTitleRequest(msg.requestId, msg.title);
      return;
    }
    if (msg.type === "connectors.state") {
      handleConnectorsState(msg);
      return;
    }
    if (msg.type === "connectors.onboarding") {
      const onboarding = msg.onboarding;
      setConnectorsData((current) => (current ? { ...current, onboarding } : current));
      return;
    }
    if (msg.type === "connectors.actionResult") {
      if (!msg.requestId) return;
      const pending = connectorRequestsRef.current.get(msg.requestId);
      if (!pending) return;
      window.clearTimeout(pending.timer);
      connectorRequestsRef.current.delete(msg.requestId);
      if (msg.ok) {
        pending.resolve(msg.data);
      } else {
        const fallbackKey =
          msg.command === "feishu.createGroup"
            ? "connectorsGroupCreateFailed"
            : msg.command === "feishu.dissolve"
              ? "connectorsDissolveFailed"
              : msg.command === "feishu.mainPrompt" || msg.command === "feishu.panelPrompt"
              ? "connectorsMainSendFailed"
              : msg.command === "save"
                ? "connectorsSaveFailed"
                : msg.command === "delete"
                  ? "connectorsDeleteFailed"
                  : "connectorsConnectFailed";
        const error = new Error(connectorErrorText(localeRef.current, msg.error, fallbackKey));
        if (msg.command === "feishu.mainPrompt" || msg.command === "feishu.panelPrompt") setError(error.message);
        pending.reject(error);
      }
      return;
    }
    if (msg.type === "connectors.daemonEvent") {
      handleConnectorDaemonEvent(msg.event, msg.payload);
      return;
    }
    if (msg.type === "connectors.feishuReplay") {
      const sessionId = msg.sessionId;
      if ((msg.revision ?? 0) < (sessionsRef.current.find((s)=>s.id===sessionId)?.historyRevision ?? 0)) return;
      const groups = new Map<string, { assistantId?: string; modelId?: string; updates: Array<Record<string, unknown>> }>();
      let usage: ReturnType<typeof usageFromUpdate>;
      for (const item of msg.updates) {
        const key = item.assistantId ?? "";
        let group = groups.get(key);
        if (!group) {
          group = { assistantId: item.assistantId, modelId: item.modelId, updates: [] };
          groups.set(key, group);
        }
        group.updates.push(item.update);
        const parsed = usageFromUpdate(item.update);
        if (parsed) usage = parsed;
      }
      setSessions((current) => {
        let list = current;
        let index = list.findIndex((item) => item.id === sessionId);
        if (index < 0) {
          // A replay buffer from the background service worker can outlive a deleted
          // session; never let it recreate a tombstoned conversation.
          if (deletedSessionsRef.current[sessionId]) return current;
          const created =
            sessionId === "feishu-main"
              ? buildFeishuMainSession([], undefined)
              : emptySession({
                  id: sessionId,
                  title: sessionId.replace(/^feishu-group-/, ""),
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                });
          list = [created, ...list];
          index = 0;
        }
        let session = list[index];
        const replayProvider = session.providerId || selectedProviderRef.current;
        let messages = session.messages;
        for (const group of groups.values()) {
          const assistantId = group.assistantId;
          if (assistantId) {
            const before = messages.length;
            messages = messages.filter((item) => item.id !== assistantId);
            if (messages.length === before) {
              const last = messages[messages.length - 1];
              if (last?.role === "assistant" && last.durationMs == null) messages = messages.slice(0, -1);
            }
          } else {
            const last = messages[messages.length - 1];
            if (last?.role === "assistant" && last.durationMs == null) messages = messages.slice(0, -1);
          }
          const modelId =
            group.modelId ||
            modelForSession(session, replayProvider, selectedModelByProviderRef.current, selectedModelRef.current);
          const modelName = modelNameFor(replayProvider, modelId);
          for (const update of group.updates) {
            if (usageFromUpdate(update)) continue;
            messages = applyAcpUpdate(messages, update, { modelId, modelName, assistantId });
          }
        }
        if (!msg.running) {
          const last = messages[messages.length - 1];
          if (last?.role === "assistant" && last.durationMs == null) {
            messages = [
              ...messages.slice(0, -1),
              { ...last, durationMs: msg.durationMs ?? 0, content: settleFinishedContent(last.content) },
            ];
          }
        }
        const updated: Session = { ...session, messages, updatedAt: new Date().toISOString() };
        list = list.map((item, at) => (at === index ? updated : item));
        return list;
      });
      if (usage) recordContextUsage(sessionId, usage);
      wroteAtRef.current = Math.max(wroteAtRef.current, Date.now());
      for (const message of msg.messages ?? []) appendFeishuJournalMessage(sessionId, message);
      for (const group of groups.values()) {
        if (!group.assistantId) continue;
        if (msg.running) feishuStreamingAssistantIdsRef.current.set(group.assistantId, sessionId);
        else feishuStreamingAssistantIdsRef.current.delete(group.assistantId);
      }
      if (msg.running) {
        if (!runningIdsRef.current.has(sessionId)) {
          const next = new Set(runningIdsRef.current);
          next.add(sessionId);
          syncRunning(next);
        }
        if (!turnStartedAt.current.has(sessionId)) {
          turnStartedAt.current.set(sessionId, msg.startedAt ?? Date.now());
        }
      } else {
        for (const [assistantId, target] of feishuStreamingAssistantIdsRef.current) {
          if (target === sessionId) feishuStreamingAssistantIdsRef.current.delete(assistantId);
        }
        if (runningIdsRef.current.has(sessionId)) {
          const next = new Set(runningIdsRef.current);
          next.delete(sessionId);
          syncRunning(next);
          turnStartedAt.current.delete(sessionId);
        }
      }
      return;
    }
    if (msg.type === "peer.probed") {
      settlePeerProbe(msg.requestId, msg.installed);
      return;
    }
    if (msg.type === "skills") {
      setSkills(msg.items);
      return;
    }
    if (msg.type === "automation.state") {
      settleAutomationRequest(msg.requestId, msg);
      setAutomation({
        crons: msg.crons ?? [],
        quicks: msg.quicks ?? [],
        hasUnseenRuns: msg.hasUnseenRuns === true,
      });
      setAutomationMeta({
        agents: msg.agents,
        models: msg.models,
        currentProviderId: msg.currentProviderId,
        defaults: msg.defaults,
        workspace: msg.workspace,
      });
      return;
    }
    if (msg.type === "automation.models") {
      settleAutomationRequest(msg.requestId, msg);
      return;
    }
    if (msg.type === "automation.run") {
      settleAutomationRequest(msg.requestId, msg);
      return;
    }
    if (msg.type === "agent.enableResult") {
      const settle = agentPendingRef.current.get(msg.requestId);
      if (settle) {
        agentPendingRef.current.delete(msg.requestId);
        settle(msg);
      }
      return;
    }
    if (msg.type === "agents") {
      installScanPendingRef.current = false;
      const firstScan = !hostScannedRef.current;
      if (firstScan) autoConnectTriedRef.current.clear();
      setSawAgents(true);
      setAgents(msg.agents);
      agentsRef.current = msg.agents;
      const selectable = enabledAgents(msg.agents);
      const current = selectedProviderRef.current;
      const currentEnabled = Boolean(current) && selectable.some((agent) => agent.id === current);
      const fallback = pickAgentCandidate(selectable, [current]);
      if (!currentEnabled && fallback) {
        const selectedSession = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
        if (selectedSession && (!selectedSession.providerId || selectedSession.providerId === current)) {
          const updated = withSessionProvider(selectedSession, fallback);
          patchSession(selectedSession.id, () => updated);
          sessionsRef.current = sessionsRef.current.map((item) =>
            item.id === selectedSession.id ? updated : item,
          );
        }
        selectedProviderRef.current = fallback;
        setSelectedProviderId(fallback);
        loadProviderCache(fallback);
        if (current && statusRef.current === "ready" && connectedProviderRef.current === current) {
          requestConnect(fallback, "auto");
        }
      }
      // 扫完了（不管扫没扫到 CLI）：从现在起可以按状态快照自动连。
      hostScannedRef.current = true;
      const target = autoConnectTarget(msg.agents);
      if (target) requestConnect(target, "auto");
      return;
    }
    if (msg.type === "agent.progress") {
      if (awaitingCancelRef.current) return;
      setProgress(msg.progress);
      return;
    }
    if (msg.type === "hello") {
      hostSupportsStatePatchRef.current = msg.uiStatePatch === true;
      autoConnectTriedRef.current.clear();
      pendingConnectFallbackRef.current = false;
      const recoveries = (msg as unknown as { recoveries?: unknown[] }).recoveries;
      if (recoveries?.length) {
        const recovered = parseHostState({ version: 1, sessions: recoveries });
        if (recovered) {
          const deleted = deletedSessionsRef.current;
          setSessions(current => mergeRecoveredSessions(current, recovered.sessions, deleted));
        }
      }
      if (msg.workspace) setStatePath(uiStatePath(msg.workspace));
      if (msg.providerId) {
        connectedProviderRef.current = msg.providerId;
        connectedProvidersRef.current.add(msg.providerId);
      }
      // 面板一挂上就把 skill 列表要一份（Host 侧有 5 分钟缓存，不会真去扫）。
      sendRef.current({ type: "skills.refresh" });
      void connectorCommand("state").catch(() => undefined);
      setBridgeVersion(displayVersion(msg.version));
      const host = displayVersion(msg.version);
      const extension = displayVersion(EXTENSION_VERSION);
      // Only compare real versions: a dev build reports something unparseable, and nagging
      // about it would be noise.
      if (host && extension && isNewer(extension, host) && !hostSkewRef.current) {
        hostSkewRef.current = true;
        setNotice(t(localeRef.current, "hostOutdated"));
      }
      return;
    }
    if (msg.type === "ui.state") {
      if (!("state" in msg)) {
        // 分片形态由 SW 重组后才转发（background.ts）；真漏过来的碎片直接忽略。
        return;
      }
      if (msg.state?.recoveryOnly) {
        const recovery = parseHostState(msg.state);
        if (recovery) {
          const deleted = pruneDeletedSessions(mergeDeletedSessions(deletedSessionsRef.current, recovery.deletedSessions));
          updateDeletedSessions(deleted);
          setSessions(current => mergeRecoveredSessions(current, recovery.sessions, deleted));
        }
        return;
      }
      if (!hydratedRef.current) {
        // 本地缓存还没读完：先把镜像存着，由加载完成统一裁决（见下面的加载 effect）。
        pendingHostStateRef.current = msg.state;
        setHostMirrorReady(true);
        return;
      }
      const host = parseHostState(msg.state);
      if (host) {
        const mergedDeleted = pruneDeletedSessions(mergeDeletedSessions(deletedSessionsRef.current, host.deletedSessions));
        const hostFiltered: LoadedState = {
          ...host,
          deletedSessions: mergedDeleted,
          sessions: filterBuriedSessions(host.sessions, mergedDeleted),
        };
        const memoryFiltered = filterBuriedSessions(sessionsRef.current, mergedDeleted);
        if (memoryFiltered !== sessionsRef.current) {
          sessionsRef.current = memoryFiltered;
          setSessions(memoryFiltered);
          if (loadedRef.current) loadedRef.current = { ...loadedRef.current, sessions: memoryFiltered, deletedSessions: mergedDeleted };
        }
        if (!sameDeletedSessions(deletedSessionsRef.current, mergedDeleted)) updateDeletedSessions(mergedDeleted);
        const localWithDeleted = loadedRef.current
          ? { ...loadedRef.current, deletedSessions: mergedDeleted }
          : null;
        // 面板已经起来了：Host 每次 `hello` 都会把手里那份镜像推过来，而它几乎总是比内存旧
        // （一轮在跑时正文不落盘、大状态写盘要几秒）。无脑灌回会把刚切好的 Agent 和正在跑的
        // 正文一起倒回去，所以只接受「确实比我们手里新」的那份（见 persist.acceptHostMirror）。
        if (
          acceptHostMirror({
            host: hostFiltered,
            local: localWithDeleted,
            memorySessions: sessionsRef.current,
            running: runningIdsRef.current.size,
            wroteAt: wroteAtRef.current,
            dirty: persistTimer.current !== 0,
          })
        ) {
          applyLoaded(hostFiltered);
          localCacheNeedsSeedRef.current = true;
        } else {
          const merged = mergeMissingHostSessions(sessionsRef.current, hostFiltered.sessions, mergedDeleted);
          if (merged !== sessionsRef.current) {
            sessionsRef.current = merged;
            if (loadedRef.current) loadedRef.current = { ...loadedRef.current, sessions: merged, deletedSessions: mergedDeleted };
            setSessions(merged);
            localCacheNeedsSeedRef.current = true;
          }
        }
        seedMirrorBaselineFromLoaded(hostFiltered ?? null);
      } else {
        seedMirrorBaselineFromLoaded(null);
      }
      setHostMirrorReady(true);
      return;
    }
    if (msg.type === "status") {
      if (msg.uiStatePatch === true) hostSupportsStatePatchRef.current = true;
      if (msg.state === "starting") {
        hostScannedRef.current = false;
        autoConnectTriedRef.current.clear();
        pendingConnectFallbackRef.current = false;
      }
      if (awaitingCancelRef.current && msg.state === "connecting") return;
      if (msg.state === "idle" || msg.state === "ready" || msg.state === "error" || msg.state === "missing") {
        awaitingCancelRef.current = false;
      }
      // 处理器里必须先把新状态写进 ref：下面 tryBindCurrent 读的就是它，而渲染期的
      // `statusRef.current = status` 要等下一次渲染才生效。不写的话，这次「连接就绪」
      // 的会话绑定会被整条跳过——会话没建起来，依赖会话广告的 Agent 模式下拉就要等到
      // 用户发第一条消息才出现（见 opensider-tech-design skill「同步与记忆」）。
      statusRef.current = msg.state;
      setStatus(msg.state);
      setError(msg.error);
      if (msg.state !== "ready") {
        // 连接未就绪：在飞的绑定 / 首条消息请求都不会再有回执，清掉防残留错配。
        bindRegistry.current.clear();
        pendingRegen.current.clear();
        resetPendingTitleJobs();
        finishPermissionsRequest();
      }
      if (msg.state === "error" || msg.state === "missing") {
        const wasAuto =
          pendingConnectViaRef.current === "auto" && pendingConnectFallbackRef.current;
        pendingConnectFallbackRef.current = false;
        pendingConnectRef.current = "";
        connectedProviderRef.current = "";
        if (msg.state === "error" && wasAuto && !skipIdleConnectRef.current) {
          window.setTimeout(() => {
            if (statusRef.current !== "error" || connectInFlightRef.current) return;
            const target = autoConnectTarget();
            if (target) requestConnect(target, "auto");
          }, 0);
        }
      }
      if (msg.state !== "ready") appliedModelRef.current = "";
      // 连接请求有结果了（成功 / 报错 / SW 重连换了 Host）：解除在飞标记。**不**在
      // `connecting`（那正是「还在连」）与 `idle`（只会来自 Host 启动或我们自己的取消）
      // 上解除，见 connectInFlightRef 的注释。
      if (msg.state !== "connecting" && msg.state !== "idle") connectInFlightRef.current = false;
      if (msg.state === "ready") {
        const live =
          (msg as { providerId?: string }).providerId ||
          pendingConnectRef.current ||
          connectedProviderRef.current ||
          selectedProviderRef.current;
        if (live) connectedProvidersRef.current.add(live);
        connectedProviderRef.current = live;
        pendingConnectRef.current = "";
        if (!selectedProviderRef.current && live) {
          selectedProviderRef.current = live;
          setSelectedProviderId(live);
        }
        if (!onboardingRef.current) setOnboardingCompleted(true);
        setProgress(undefined);
        tryBindCurrent();
      }
      if (msg.state === "idle") {
        // idle 只在 Host 扫完 Agent 列表之后才会报出来。
        hostScannedRef.current = true;
        setProgress(undefined);
        const target = autoConnectTarget();
        if (target) requestConnect(target, "auto");
      }
      return;
    }
    if (msg.type === "session") {
      // 只认 requestId 精确配对的回执；SW 重连回放 / Host 自发消息不带 id，
      // 一律不改动本地绑定（错位配对会把旧任务的内容串进新会话）。
      const ticket = bindRegistry.current.take(msg.requestId);
      if (!ticket) return;
      // fork 失败、以及 use/prompt 走到「session/load 失败 → 新建会话」时，Agent 侧是
      // 空的：不补前文就会断片。新建（kind=new）在发之前就设过 pendingForkContext，不动它。
      const lostHistory =
        (ticket.kind === "fork" && msg.forked === false) ||
        ((ticket.kind === "use" || ticket.kind === "prompt") && msg.created === true);
      patchSession(ticket.localId, (session) => {
        const providerId = session.providerId || selectedProviderRef.current;
        return {
          ...bindAcpSession(session, providerId, msg.sessionId),
          providerId,
          pendingForkContext: lostHistory
            ? (session.pendingForkContext ??
              (session.messages.length > 0 ? buildForkContext(session.messages) : undefined))
            : session.pendingForkContext,
        };
      });
      // Host 说这条会话正在跑（session.use 命中在跑的进程）：补上在跑状态，输入走队列。
      if (msg.running === true && !runningIdsRef.current.has(ticket.localId)) {
        const next = new Set(runningIdsRef.current);
        next.add(ticket.localId);
        syncRunning(next);
      }
      const regen = pendingRegen.current.get(ticket.localId);
      if (regen && ticket.kind === "new") {
        pendingRegen.current.delete(ticket.localId);
        const { skillPrefix, body } = wrapUserPrompt(regen.text, regen.attachments, skillsRef.current);
        markQuickCommandsUsed(regen.text);
        beginTurn(ticket.localId);
        setError(undefined);
        sendPrompt(
          ticket.localId,
          msg.sessionId,
          regen.context ? `${wrapForkContext(regen.context)}\n\n${body}` : body,
          false,
          false,
          true,
          skillPrefix,
          {
            messageId: regen.messageId,
            userText: regen.text,
            userAttachments: regen.attachments,
          },
        );
      }
      return;
    }
    if (msg.type === "session.restore") {
      const requestId = msg.requestId;
      if (msg.error) {
        restoreSinks.current.delete(requestId);
        restoreTargets.current.delete(requestId);
        setNotice(t(localeRef.current, "archiveRestoreFailed"));
        return;
      }
      if (
        typeof requestId !== "string" ||
        typeof msg.index !== "number" ||
        typeof msg.total !== "number" ||
        typeof msg.data !== "string"
      ) {
        return;
      }
      let sink = restoreSinks.current.get(requestId);
      if (!sink) {
        sink = new StateChunkSink();
        restoreSinks.current.set(requestId, sink);
      }
      const joined = sink.push(msg.index, msg.total, msg.data);
      if (joined === undefined) return;
      restoreSinks.current.delete(requestId);
      const localId = restoreTargets.current.get(requestId);
      restoreTargets.current.delete(requestId);
      if (!localId) return;
      const session = sessionsRef.current.find((item) => item.id === localId);
      if (!session) return;
      try {
        const body = JSON.parse(joined) as ArchivedSessionBody;
        const restored = { ...restoreSessionBody(session, body), updatedAt: new Date().toISOString() };
        setSessions((current) => current.map((item) => (item.id === localId ? restored : item)));
        setSelectedId(localId);
      } catch {
        setNotice(t(localeRef.current, "archiveRestoreFailed"));
      }
      return;
    }
    if (msg.type === "ui.state.saved") {
      const stage = archiveStageRef.current;
      if (!stage || stage.phase !== "saving" || !msg.savedAt || msg.savedAt !== stage.savedAt) return;
      if (msg.error) {
        clearArchiveStage();
        lastArchiveCheckRef.current = 0;
        retryArchiveSoon();
        return;
      }
      // 等回执期间正文又变了：这份镜像不是最新的，重新排一轮，别拿旧回执照样归档。
      if (
        runningIdsRef.current.size > 0 ||
        !archiveCandidatesStillValid(stage.ids) ||
        archiveFingerprint(stage.ids) !== stage.fingerprint
      ) {
        clearArchiveStage();
        retryArchiveSoon();
        return;
      }
      stage.phase = "requesting";
      stage.requestId = crypto.randomUUID();
      sendRef.current({ type: "session.archive", requestId: stage.requestId, ids: stage.ids });
      return;
    }
    if (msg.type === "session.archived") {
      const stage = archiveStageRef.current;
      if (!stage || stage.phase !== "requesting" || !msg.requestId || msg.requestId !== stage.requestId) return;
      clearArchiveStage();
      if (msg.error) {
        lastArchiveCheckRef.current = 0;
        retryArchiveSoon();
        return;
      }
      const ids = new Set(msg.ids ?? []);
      // Host 没找到正文文件的（或这一轮一个都没归档成功）：这一轮不清理，过一会儿再试。
      if (msg.skipped?.length || ids.size === 0) retryArchiveSoon();
      if (ids.size === 0) return;
      // 请求在飞的这段时间里正文又被改过：Host 归档的是上一份正文，不能拿它清面板里
      // 更新的那份（下次 flush 会把新正文写回去，Host 那边也会随之翻回未归档）。
      if (!archiveCandidatesStillValid(stage.ids) || archiveFingerprint(stage.ids) !== stage.fingerprint) {
        persistFlush.current();
        return;
      }
      const archivedAt = msg.archivedAt || new Date().toISOString();
      setSessions((current) =>
        current.map((session) =>
          ids.has(session.id)
            ? {
                ...session,
                archivedAt,
                messages: [],
                todos: [],
                artifacts: [],
                pendingForkContext: undefined,
              }
            : session,
        ),
      );
      return;
    }
    if (msg.type === "page") {
      setPage(msg.page);
      return;
    }

    if (msg.type === "control") {
      setControlSessions(msg.sessions);
      return;
    }

    if (msg.type === "control.request") {
      setBorrowRequest({
        requestId: msg.requestId,
        tabId: msg.tabId,
        title: msg.title,
        url: msg.url,
        sessionId: msg.sessionId,
      });
      return;
    }

    if (msg.type === "takeover") {
      setTakeover({
        requestId: msg.requestId,
        sessionId: msg.sessionId,
        reason: msg.reason,
        resumeHint: msg.resumeHint,
      });
      return;
    }

    if (msg.type === "takeover.done") {
      setTakeover((current) => (current?.requestId === msg.requestId ? undefined : current));
      return;
    }

    if (msg.type === "form.request") {
      setFormRequest({
        requestId: msg.requestId,
        sessionId: msg.sessionId,
        title: msg.title,
        fields: Array.isArray(msg.fields) ? msg.fields : [],
      });
      return;
    }

    if (msg.type === "form.done") {
      setFormRequest((current) => (current?.requestId === msg.requestId ? undefined : current));
      if (msg.ok) {
        const count = Array.isArray(msg.filled) ? msg.filled.length : 0;
        setNotice(t(localeRef.current, "formSubmitted").replace("{count}", String(count)));
      } else if (!msg.cancelled) {
        setNotice(t(localeRef.current, "formFailed"));
      }
      return;
    }

    if (msg.type === "control.request.done") {
      setBorrowRequest((current) => (current?.requestId === msg.requestId ? undefined : current));
      return;
    }

    if (msg.type === "release") {
      const next = {
        version: typeof msg.version === "string" ? msg.version : "",
        latest: typeof msg.latest === "string" ? msg.latest : "",
      };
      const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
      const manualMatch = requestId ? manualCheckIdRef.current === requestId : checkPendingRef.current;
      const settingsMatch = requestId
        ? settingsCheckRef.current?.requestId === requestId
        : Boolean(settingsCheckRef.current);
      // 自动检查失败时宿主不发这条。手动检查失败会带 stale：只改按钮文案，不拿旧 tag 改版本行。
      if (msg.stale && !manualMatch) return;
      if (!msg.stale) setRelease(next);
      const newer = isNewer(next.latest, EXTENSION_VERSION) || isNewer(next.latest, next.version);
      // 用户手点的「检查更新」：这条回话就是结果——有新版本直接开提示词模态窗，
      // 没有就短暂亮一下「暂无新版本」，不要默默把按钮改回原样。
      if (manualMatch) {
        checkPendingRef.current = false;
        manualCheckIdRef.current = undefined;
        window.clearTimeout(checkWatchdogRef.current);
        if (msg.stale) {
          // 在线检查失败、这只是旧缓存：如实报失败，不要假装「已是最新」。
          flashCheckState("failed");
          return;
        }
        if (newer) {
          setCheckState("idle");
          openReleaseDialog(true);
        } else {
          flashCheckState("current");
        }
        return;
      }
      // 进入设置页触发的即时检查：有更新就直接弹窗（不受 1 小时节流限制）。
      if (settingsMatch) {
        const pending = settingsCheckRef.current;
        if (pending) window.clearTimeout(pending.timer);
        settingsCheckRef.current = undefined;
        if (!msg.stale && newer) openReleaseDialog(true);
        return;
      }
      // Host 自动检测到新版本（启动 / 轮询 / 面板加载）：按 1 小时节流弹窗。
      if (msg.announce) autoAnnounceRelease(next);
      return;
    }
    if (msg.type === "agentModes") {
      const options = msg.options ?? [];
      const providerId = msg.providerId || selectedProviderRef.current;
      const remembered = agentModeByProviderRef.current[providerId] ?? "";
      const advertised = remembered !== "" && options.some((option) => option.id === remembered);
      const currentMode = advertised ? remembered : msg.currentId || options[0]?.id || "";
      cacheProviderSnapshot(providerId, { agentModes: options, agentModeCurrentId: currentMode });
      if (providerId !== selectedProviderRef.current) return;
      setAgentModes(options);
      setAgentModeId(currentMode);
      if (advertised && remembered !== msg.currentId && appliedAgentModeRef.current !== remembered) {
        appliedAgentModeRef.current = remembered;
        const session = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
        sendRef.current({
          type: "agent.setMode",
          modeId: remembered,
          sessionId: session ? boundAcpId(session, providerId) : undefined,
          providerId,
          localSessionId: session?.id,
        });
      }
      return;
    }
    if (msg.type === "selection.quote") {
      const text = String(msg.text ?? "").trim();
      if (text) setQuoteInsert({ id: crypto.randomUUID(), text });
      return;
    }
    if (msg.type === "agentOptions") {
      const options = msg.options ?? [];
      const providerId = msg.providerId || selectedProviderRef.current;
      const modelId = (typeof msg.modelId === "string" && msg.modelId) || currentOptionModelId();
      const session = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
      const remembered = sessionOptionValues(session, providerId, modelId);
      const applied = appliedAgentOptionRef.current;
      const plan = planOptionMemory(options, remembered, applied, (configId, value) =>
        optionApplyKey(modelId, configId, value),
      );
      cacheProviderSnapshot(providerId, { agentOptions: plan.options, agentOptionModelId: modelId });
      if (providerId !== selectedProviderRef.current) return;
      setAgentOptions(plan.options);
      for (const entry of plan.apply) {
        sendRef.current({
          type: "agent.setOption",
          configId: entry.configId,
          value: entry.value,
          sessionId: session ? boundAcpId(session, providerId) : undefined,
          modelId: modelId || undefined,
          providerId,
          localSessionId: session?.id,
        });
      }
      return;
    }
    if (msg.type === "models") {
      const incoming = msg.models.filter((model, index, all) => all.findIndex((item) => item.id === model.id) === index);
      const providerId = msg.providerId || selectedProviderRef.current;
      cacheProviderSnapshot(providerId, { models: incoming, modelsCurrentId: msg.currentId });
      if (providerId !== selectedProviderRef.current) return;
      if (incoming.length === 0 && statusRef.current !== "ready") {
        return;
      }
      setModels(incoming);
      const session = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
      const desired = modelForSession(
        session,
        providerId,
        selectedModelByProviderRef.current,
        selectedModelRef.current,
      );
      const autoId = incoming.find((model) => model.id === "auto")?.id;
      const known = incoming.some((model) => model.id === desired);
      if (desired && desired !== "auto" && known) {
        if (selectedModelRef.current !== desired) {
          selectedModelRef.current = desired;
          setSelectedModelId(desired);
        }
        if (desired !== msg.currentId && desired !== appliedModelRef.current) {
          appliedModelRef.current = desired;
          sendRef.current({
            type: "model.set",
            modelId: desired,
            sessionId: session ? boundAcpId(session, providerId) ?? "" : "",
            providerId,
            localSessionId: session?.id,
          });
        }
      } else {
        const current = adoptableCurrentId(
          msg.currentId,
          incoming.map((model) => model.id),
        );
        const fallbackModel = autoId || current || incoming[0]?.id || "";
        if (fallbackModel) {
          selectedModelRef.current = fallbackModel;
          setSelectedModelId(fallbackModel);
        }
      }
      return;
    }
    if (
      msg.type === "fs.picked" ||
      msg.type === "fs.saved" ||
      msg.type === "fs.uploaded" ||
      msg.type === "page.picked"
    ) {
      const waiter = pickWaiters.current.get(msg.requestId);
      pickWaiters.current.delete(msg.requestId);
      if (msg.type === "page.picked") setPickingElement(false);
      if (msg.error === "restricted") setError(t(localeRef.current, "pickPageFailed"));
      else if (msg.error === "inject") setError(t(localeRef.current, "pickInjectFailed"));
      else if (msg.error) setError(msg.error);
      waiter?.(msg.items ?? []);
      return;
    }
    if (
      msg.type === "host.unsupported" &&
      (msg.command === "permissions.status" ||
        msg.command === "permissions.open" ||
        msg.requestId === permissionsRequestRef.current)
    ) {
      finishPermissionsRequest();
      setSystemPermissions({
        platform: "",
        rows: [],
        error: t(localeRef.current, "permissionsUnsupported"),
      });
      return;
    }
    if (
      msg.type === "host.unsupported" &&
      (msg.command === "title.generate" || titleRequestsRef.current.has(msg.requestId))
    ) {
      settleTitleRequest(msg.requestId);
      return;
    }
    if (msg.type === "host.unsupported" && msg.command === "peer.probe") {
      settlePeerProbe(msg.requestId, null);
      return;
    }
    if (msg.type === "host.unsupported") {
      // The bridge is older than the extension: it does not have this command. Say so
      // instead of leaving the caller waiting for a reply that is never coming.
      const waiter = pickWaiters.current.get(msg.requestId);
      pickWaiters.current.delete(msg.requestId);
      setNotice(t(localeRef.current, "hostUnsupported"));
      waiter?.([]);
      return;
    }
    if (msg.type === "fs.previewed") {
      const waiter = previewWaiters.current.get(msg.requestId);
      if (!waiter) return;
      const fail = (error: Error) => {
        previewWaiters.current.delete(msg.requestId);
        window.clearTimeout(waiter.timer);
        waiter.reject(error);
      };
      if (msg.error) {
        fail(new Error(msg.error));
        return;
      }
      const index = msg.index ?? 0;
      const total = msg.total ?? 0;
      if (!msg.data || total <= 0 || index < 0 || index >= total) {
        fail(new Error("invalid preview chunk"));
        return;
      }
      if (waiter.chunks.length !== total) waiter.chunks = Array.from({ length: total }, () => "");
      if (!waiter.chunks[index]) {
        waiter.chunks[index] = msg.data;
        waiter.received += 1;
      }
      if (msg.mime) waiter.mime = msg.mime;
      if (waiter.received < total) return;
      previewWaiters.current.delete(msg.requestId);
      window.clearTimeout(waiter.timer);
      try {
        waiter.resolve(blobUrlFromBase64Chunks(waiter.chunks, waiter.mime));
      } catch (error) {
        waiter.reject(error instanceof Error ? error : new Error("preview decode failed"));
      }
      return;
    }
    if (msg.type === "artifacts") {
      let localId: string | undefined;
      if (msg.sessionId) {
        // 有标注：只认精确路由，映射不到宁可丢掉（不落到选中会话）。
        localId = localIdForAcp(msg.sessionId);
        if (!localId) return;
      } else {
        // 没有标注：同上，只认「唯一能确定」的那个会话。以前这里直接落到选中会话，
        // 于是并行跑的时候 B 的产物会写进当前 focus 的 A（用户报过）。
        localId = unattributedSessionId();
      }
      if (!localId) return;
      const items = Array.isArray(msg.items) ? msg.items : [];
      patchSession(localId, (session) => ({ ...session, artifacts: items }));
      return;
    }
    if (msg.type === "fs.revealed") {
      if (!msg.missing || !msg.path) return;
      const path = msg.path;
      for (const session of sessionsRef.current) {
        const items = session.artifacts ?? [];
        if (!items.some((item) => item.path === path && !item.missing)) continue;
        patchSession(session.id, (current) => ({
          ...current,
          artifacts: (current.artifacts ?? []).map((item) =>
            item.path === path ? { ...item, missing: true } : item,
          ),
        }));
      }
      return;
    }
    if (msg.type === "browser.command") {
      recordBrowserTool(msg.command, undefined, msg.sessionId);
      return;
    }
    if (msg.type === "browser.result") {
      recordBrowserTool({ id: msg.result.id, method: msg.result.method }, msg.result, msg.sessionId);
      return;
    }
    if (msg.type === "update") {
      const localId = localIdForAcp(msg.sessionId);
      if (!localId) return;
      if (!runningIdsRef.current.has(localId)) {
        const session = sessionsRef.current.find((item) => item.id === localId);
        const last = session?.messages[session.messages.length - 1];
        const live = last?.role === "assistant" && last.durationMs == null;
        if (!live) return;
      }
      const binding = turnBindingsRef.current.get(localId);
      const updateSession = sessionsRef.current.find((item) => item.id === localId);
      const updateProvider = binding?.providerId || updateSession?.providerId || selectedProviderRef.current;
      const modelId =
        binding?.modelId ||
        modelForSession(updateSession, updateProvider, selectedModelByProviderRef.current, selectedModelRef.current);
      const modelName = modelNameFor(updateProvider, modelId);
      // 上下文用量只更新那个环，不能落进消息列表（否则会多出一条空的 assistant 气泡）。
      const usage = usageFromUpdate(msg.update);
      if (usage) {
        recordContextUsage(localId, usage);
        return;
      }
      if (steerBoundaries.current.has(localId)) flushStreamBatch();
      advanceSteerBoundary(localId, msg.update);
      queueStreamUpdate(localId, msg.update);
      return;
    }
    if (msg.type === "turns.running") {
      // 后台任务：面板打开时对齐「哪些会话正在跑」。只补不删——移除交给 turn.end
      // （本地自己发起的轮次在 SW 眼里可能差一拍，这里不抢它的判断）。
      const next = new Set(runningIdsRef.current);
      let changed = false;
      for (const acpId of msg.sessionIds) {
        const localId = localIdForAcp(acpId);
        if (localId && !next.has(localId)) {
          next.add(localId);
          changed = true;
        }
      }
      if (changed) syncRunning(next);
      return;
    }
    if (msg.type === "turn.replay") {
      if (sessionsRef.current.some((s) => !acceptsReplayBranch(s.retiredAcpIds,msg.sessionId))) return;
      const snapshot = msg.snapshot;
      const fallbackLocal = snapshot?.localSessionId;
      const localId =
        localIdForAcp(msg.sessionId) ??
        (fallbackLocal && sessionsRef.current.some((item) => item.id === fallbackLocal)
          ? fallbackLocal
          : undefined);
      if (!localId) return;
      if (snapshot) {
        const existing = sessionsRef.current.find((item) => item.id === localId);
        if (!existing || existing.archivedAt) return;
        let target = existing;
        const bound = sessionAcpIds(existing);
        const replayProvider = snapshot.providerId || existing.providerId || selectedProviderRef.current;
        if (snapshot.localSessionId === localId && msg.sessionId && !bound.includes(msg.sessionId)) {
          target = bindAcpSession(existing, replayProvider, msg.sessionId);
        } else if (bound.length > 0 && !bound.includes(msg.sessionId)) {
          return;
        }
        const modelId =
          snapshot.modelId ||
          modelForSession(target, replayProvider, selectedModelByProviderRef.current) ||
          selectedModelRef.current;
        const modelName = modelNameFor(replayProvider, modelId);
        const applied = applyTurnSnapshot(target.messages, msg.updates, snapshot, { modelId, modelName });
        const updated: Session = {
          ...target,
          messages: applied.messages,
          updatedAt: new Date().toISOString(),
        };
        const nextSessions = sessionsRef.current.map((item) => (item.id === localId ? updated : item));
        sessionsRef.current = nextSessions;
        setSessions(nextSessions);
        if (applied.usage) recordContextUsage(localId, applied.usage);
        wroteAtRef.current = Math.max(wroteAtRef.current, Date.now());
        if (snapshot.running) {
          if (!runningIdsRef.current.has(localId)) {
            const next = new Set(runningIdsRef.current);
            next.add(localId);
            syncRunning(next);
          }
          if (!turnStartedAt.current.has(localId)) {
            turnStartedAt.current.set(localId, snapshot.startedAt ?? Date.now());
          }
          if (!turnBindingsRef.current.has(localId) && msg.sessionId) {
            turnBindingsRef.current.set(localId, { acpId: msg.sessionId, providerId: replayProvider, modelId });
          }
        } else if (runningIdsRef.current.has(localId)) {
          const next = new Set(runningIdsRef.current);
          next.delete(localId);
          syncRunning(next);
          turnStartedAt.current.delete(localId);
        }
        for (const item of msg.messages ?? []) handleHostRef.current(item);
        return;
      }
      // Legacy delta replay (no snapshot metadata): append to the current transcript.
      const replaySession = sessionsRef.current.find((item) => item.id === localId);
      const replayProvider = replaySession?.providerId || selectedProviderRef.current;
      const modelId =
        modelForSession(replaySession, replayProvider, selectedModelByProviderRef.current) || selectedModelRef.current;
      const modelName = modelNameFor(replayProvider, modelId);
      let usage: ReturnType<typeof usageFromUpdate>;
      for (const item of msg.updates) {
        const parsed = usageFromUpdate(item.update);
        if (parsed) usage = parsed;
      }
      updateSessionMessages(localId, (current) => {
        let next = current;
        for (const item of msg.updates) {
          if (usageFromUpdate(item.update)) continue;
          next = applyAcpUpdate(next, item.update, { modelId, modelName });
        }
        return next;
      });
      if (usage) recordContextUsage(localId, usage);
      for (const item of msg.messages ?? []) handleHostRef.current(item);
      return;
    }
    if (msg.type === "turn.end") {
      const localId = localIdForAcp(msg.sessionId);
      if (!localId) return;
      if (streamBatchFrameRef.current) {
        cancelAnimationFrame(streamBatchFrameRef.current);
        streamBatchFrameRef.current = 0;
      }
      if (streamBatchRef.current.size) flushStreamBatch();
      if (msg.interrupted) {
        // 被「立即发送」顶掉的那一轮：只结算它自己，不清 running、也不 flush 队列 ——
        // 新消息已经带着 interrupt 交给 Host，新一轮正在接上来。
        settleSupersededTurn(localId);
        const replacement = interruptReplacement.current.get(localId);
        if (replacement === "rejected") {
          interruptReplacement.current.delete(localId);
          finishTurn(localId);
          flushQueueRef.current(localId);
        } else {
          if (replacement === "pending") interruptReplacement.current.set(localId, "ended");
          turnStartedAt.current.set(localId, Date.now());
        }
      } else {
        // 该回合已结束，不会再收到这轮 prompt 的绑定修正回执，清掉悬挂项。
        bindRegistry.current.dropPrompts(localId);
        interruptReplacement.current.delete(localId);
        const wasRunning = runningIdsRef.current.has(localId);
        finishTurn(localId);
        if (wasRunning && activeTabRef.current !== "sessions") setSessionsUnseen(true);
        clearSteerAwaiting(localId);
        // 队列优先（队列模式的消息先到先发）；队列为空时再把引导模式下挂着的那条
        // 「等待中」消息作为新一轮发出。
        if (!takeFromQueue(localId)) flushSteerHoldRef.current(localId);
      }
      if (msg.stopReason === "error" && !msg.interrupted && localId === selectedIdRef.current) {
        setError(msg.error?.trim() || t(localeRef.current, "turnError"));
      }
      return;
    }
    if (msg.type === "prompt.steerAccepted") {
      // Agent 只是把这条引导收进缓冲（Hermes 的 `/steer` 不打断当前轮），真正读到它要
      // 等到下一次工具批次结束。先挂着「引导中」，等边界到了再摘（见 steer-boundary.ts）。
      const entry = steerOutbox.current.get(msg.requestId);
      if (!entry) return;
      steerOutbox.current.delete(msg.requestId);
      const armed = steerBoundaries.current.get(entry.localId);
      steerBoundaries.current.set(entry.localId, {
        state: { armed: true, boundary: armed?.state.boundary ?? false },
        ids: new Set([...(armed?.ids ?? []), entry.messageId]),
      });
      return;
    }
    if (msg.type === "prompt.busy" || msg.type === "prompt.steerFailed") {
      // 宿主拒绝这条 prompt：该会话已经有一轮在跑（典型来源是重开面板后本地还没
      // 认定 running，用户直接发了消息），或者 steering 失败（Agent 不支持 / turn
      // 已结束）。把刚上屏的用户消息收回队列，等那一轮 turn.end 后按排队顺序再发。
      requeueRejectedPrompt(msg.requestId, msg.type === "prompt.steerFailed");
      return;
    }
    if (msg.type === "permission") {
      const localId = localIdForAcp(msg.sessionId);
      if (!localId) return;
      const toolCall = msg.params.toolCall as { title?: string } | undefined;
      const options = (msg.params.options as PermissionRequest["options"]) ?? [];
      setPermissions((current) => ({
        ...current,
        [localId]: {
          id: msg.id,
          title: toolCall?.title ?? t(localeRef.current, "wantsTool"),
          options,
        },
      }));
      return;
    }
    if (msg.type === "cursor") {
      const localId = localIdForAcp(msg.sessionId);
      if (msg.method === "cursor/update_todos") {
        if (!localId) return;
        const incoming = (msg.params.todos as TodoItem[]) ?? [];
        const merge = Boolean(msg.params.merge);
        patchSession(localId, (session) => ({
          ...session,
          todos: applyTodos(session.todos, incoming, merge),
        }));
        return;
      }
      if (msg.method === "cursor/ask_question" && msg.id !== undefined && localId) {
        const requestId = msg.id;
        const incoming = (msg.params.questions as QuestionPrompt["questions"]) ?? [];
        setQuestions((current) => ({
          ...current,
          [localId]: {
            id: requestId,
            title: msg.params.title as string | undefined,
            questions: incoming,
          },
        }));
        return;
      }
      if (msg.method === "cursor/create_plan" && msg.id !== undefined && localId) {
        const requestId = msg.id;
        setPlans((current) => ({
          ...current,
          [localId]: {
            id: requestId,
            name: msg.params.name as string | undefined,
            overview: msg.params.overview as string | undefined,
            plan: String(msg.params.plan ?? ""),
          },
        }));
      }
    }
  };

  const handleHostRef = useRef(handleHost);
  handleHostRef.current = handleHost;

  useEffect(() => {
    if (!hydrated) return;
    void connectorCommand("state").catch(() => undefined);
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated || !selected?.feishuMain) return;
    const providerId = selected.providerId || selectedProviderId;
    const modelId =
      modelForSession(selected, providerId, selectedModelByProvider) ||
      (providerId === selectedProviderId ? selectedModelId : "");
    sendRef.current({
      type: "connectors.command",
      command: "clientConfig",
      payload: {
        providerId,
        modelId,
        optionValues: sessionOptionValues(selected, providerId, modelId),
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hydrated,
    selected?.id,
    selected?.feishuMain,
    selected?.providerId,
    selectedProviderId,
    selectedModelId,
    selected?.agentOptionByModel,
  ]);

  useEffect(() => {
    if (activeTab !== "connectors" && activeTab !== "feishuGroups") return;
    void connectorCommand("state").catch(() => undefined);
    if (connectorsDataRef.current?.feishu.enabled) {
      void connectorCommand("feishu.refreshGroups").catch(() => undefined);
    }
  }, [activeTab]);

  useEffect(() => {
    if (connectorsData && activeTab === "feishuGroups" && !feishuGroupsAvailable) {
      setActiveTab("connectors");
    }
  }, [activeTab, connectorsData, feishuGroupsAvailable]);

  useEffect(() => () => {
    cancelAnimationFrame(streamBatchFrameRef.current);
    window.clearTimeout(streamBatchTimerRef.current);
    window.clearTimeout(persistTimer.current);
    for (const timer of titleTimersRef.current.values()) window.clearTimeout(timer);
    titleTimersRef.current.clear();
    window.clearTimeout(permissionsWatchdogRef.current);
    window.clearTimeout(drawerCloseTimerRef.current);
  }, []);

  useEffect(() => {
    const dockUnpinned = panelDetached ? Promise.resolve(false) : consumeDockUnpinned();
    void Promise.all([loadState(), dockUnpinned]).then(([state, unpinned]) => {
      hydratedRef.current = true;
      const pendingHost = pendingHostStateRef.current;
      pendingHostStateRef.current = undefined;
      let loaded = state;
      const pendingHostParsed = pendingHost !== undefined ? parseHostState(pendingHost) : undefined;
      seedMirrorBaselineFromLoaded(pendingHostParsed ?? null);
      if (pendingHost !== undefined) {
        const host = pendingHostParsed;
        if (host) {
          const mergedDeleted = pruneDeletedSessions(mergeDeletedSessions(state.deletedSessions, host.deletedSessions));
          const localSnap = {
            ...state,
            deletedSessions: mergedDeleted,
            sessions: filterBuriedSessions(state.sessions, mergedDeleted),
          };
          const hostSnap = {
            ...host,
            deletedSessions: mergedDeleted,
            sessions: filterBuriedSessions(host.sessions, mergedDeleted),
          };
          const chosenHost = preferHostState(localSnap, hostSnap);
          if (chosenHost) localCacheNeedsSeedRef.current = true;
          const chosen = chosenHost ? hostSnap : localSnap;
          loaded = {
            ...(chosenHost ? host : state),
            sessions: mergeMissingHostSessions(chosen.sessions, hostSnap.sessions, mergedDeleted),
            deletedSessions: mergedDeleted,
          };
        }
      }
      if (unpinned) loaded = { ...loaded, drawerPinned: false };
      localCacheSessionIdsRef.current = new Set(state.sessions.map((session) => session.id));
      applyLoaded(loaded);
      setHydrated(true);
    });
  }, []);

  // hydration 之后按序重放暂存的会话消息：后台任务的补发与本地状态就绪是赛跑，
  // 先到的那些不能丢（见 SESSION_SCOPED_TYPES）。
  useEffect(() => {
    if (!hydrated) return;
    const deferred = deferredRef.current;
    if (deferred.length === 0) return;
    deferredRef.current = [];
    replayingDeferredRef.current = true;
    try {
      for (const msg of deferred) handleHostRef.current(msg);
    } finally {
      replayingDeferredRef.current = false;
    }
  }, [hydrated]);

  useLayoutEffect(() => {
    applyLocale(locale);
  }, [locale]);

  // 持久化是「一次 profile 变更就写一遍」的操作，而 `sessions` 在一次流式回复里能被改几十次
  // （每个 `agent_message_chunk` 都新建一份消息数组）。每改一次就把整份状态序列化、写
  // chrome.storage、再通过 Native Messaging 发一份给 Host 做镜像，是侧栏 CPU 与内存占用的
  // 最大来源——Agent 每吐一个字，主线程就要为几 MB 的 JSON 忙一轮。
  //
  // 两道闸：① 指纹先算、payload 后建（它会把全部消息和部件重建成新对象，只在真要写时做）；
  // ② 一轮进行中不写**正文**——节流治不了「整轮都在变」，合并窗口到点写出去的仍是那个
  // 会持续膨胀的 32MB 镜像（实测每 1.5–10 秒推一次，Chrome 浏览器进程跟着搬几十 MB，是
  // 2026-10-07 浏览器崩溃的直接原因，见 opensider-tech-design skill「性能」）。
  //
  // 「不写正文」不等于什么都不写：模型 / 主题 / 语言这类**设置**是别的消费面的死活线，
  // 用户在一轮进行中改设置必须立刻生效——所以设置指纹一变就照写（payload 仍是整份，但这
  // 是用户动作、频率极低）。回合结束、面板关闭（pagehide / visibilitychange 的 flush）
  // 这两个节点也照写。
  const persistTimer = useRef<number>(0);
  const checkpointRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const timer = window.setInterval(() => checkpointRef.current(), 5000);
    return () => window.clearInterval(timer);
  }, []);
  /** 最近一次写出去的 payload 指纹：没变过就不再写一遍。 */
  const persistDigest = useRef("");
  /** 最近一次写出去的设置指纹：正文在流式、但设置变了时不跟着一起憋着。 */
  const persistSettingsDigest = useRef("");
  /** 立刻写一次（面板要关、切到后台时用），不走合并窗口、也不受「回合进行中」限制。 */
  const persistFlush = useRef<(force?: boolean) => string | undefined>(() => undefined);
  /** 面板最近一次写出去的 savedAt（ms；0 = 还没写过）——回灌镜像时用它判断新旧。 */
  const wroteAtRef = useRef(0);
  /** Host 镜像就绪后强制写一次：否则「镜像就绪」只改依赖、指纹没变，会跳过首次同步。 */
  const mirrorSeeded = useRef(false);
  /** 任意会话有一轮在跑：正文变化这期间不落盘（流式内容每半秒都在变，写出去是纯浪费 + 崩溃源）。 */
  const anyTurnRunning = runningIds.length > 0;

  useEffect(() => {
    if (!hydrated) return;
    // 指纹覆盖「内容会不会变」。savedAt 每次 toPersistedState 都不同，不能进指纹，
    // 否则指纹永远不等、节流就白做了。消息正文逐条哈希比自己写一遍还贵，所以只取
    // 每条会话的条数与最后一条（turn 结束时 durationMs 才落上，正是折叠的信号）。
    const settingsDigest = JSON.stringify([
      locale,
      theme,
      selectedId,
      selectedModelId,
      selectedModelByProvider,
      agentModeByProvider,
      agentOptionByModel,
      selectedProviderId,
      onboardingCompleted,
      activeTab,
      drawerPinned,
      drawerWidth,
      queues,
      deletedSessionsRef.current,
      contextUsageBySession,
      // Artifacts are per turn: clear/report must reach disk even while a turn is
      // streaming, or reopening the panel would bring the previous turn's list back.
      sessions.map((session) => [session.id, (session.artifacts ?? []).map((item) => item.path)]),
    ]);
    const transcriptDigest = JSON.stringify(
      sessions.map((session) => [
        session.id,
        session.title,
        session.titleManual,
        session.updatedAt,
        session.pinnedAt,
        session.messages.length,
        session.todos.length,
        session.artifacts?.length ?? -1,
        session.messages[session.messages.length - 1]?.id ?? "",
        session.messages[session.messages.length - 1]?.durationMs ?? -1,
      ]),
    );
    const digest = JSON.stringify([settingsDigest, transcriptDigest]);
    const buildPayload = (subset: Session[]) =>
      toPersistedState({
        locale,
        theme,
        selectedId,
        selectedModelId,
        selectedModelByProvider,
        agentModeByProvider,
        agentOptionByModel,
        selectedProviderId,
        onboardingCompleted,
        activeTab,
        drawerPinned,
        sessionDrawerWidth: drawerWidth,
        sessions: subset,
        deletedSessions: deletedSessionsRef.current,
        queues,
        contextUsageBySession,
      });
    const sendMirror = (
      payload: ReturnType<typeof toPersistedState>,
      changed: Session[],
      allIds: string[],
    ) => {
      if (!hostMirrorReady) return;
      const removed = Object.keys(deletedSessionsRef.current);
      const removedField = removed.length ? { removedSessionIds: removed } : {};
      if (hostSupportsStatePatchRef.current && hostHasStateRef.current) {
        sendRef.current({
          type: "ui.state.set",
          state: { ...payload, patch: true, sessionOrder: allIds, ...removedField } as Record<string, unknown>,
        });
        return;
      }
      // Old Host (no patch support) or an empty mirror: send one complete state.
      const full = changed.length === sessions.length ? payload : buildPayload(sessions);
      sendRef.current({ type: "ui.state.set", state: { ...full, ...removedField } as Record<string, unknown> });
      hostHasStateRef.current = true;
      hostMirrorSeedPendingRef.current = false;
    };
    const remember = (all: Session[], allIds: string[]) => {
      persistedSessionFingerprintsRef.current = new Map(
        all.map((session) => [session.id, sessionFingerprint(session)]),
      );
      persistedSessionOrderRef.current = allIds.join("\u0000");
    };
    const changedSessions = () =>
      sessions.filter(
        (session) => persistedSessionFingerprintsRef.current.get(session.id) !== sessionFingerprint(session),
      );
    const localEditsFor = (changed: Session[], payload: ReturnType<typeof toPersistedState>) => {
      const changedIds = new Set(changed.map((session) => session.id));
      const local =
        localCacheNeedsSeedRef.current
          ? sessions
          : sessions.filter(
              (session) => changedIds.has(session.id) || !localCacheSessionIdsRef.current.has(session.id),
            );
      const same =
        local.length === changed.length && local.every((session, index) => session === changed[index]);
      return same ? payload : buildPayload(local);
    };
    const write = (force = false) => {
      window.clearTimeout(persistTimer.current);
      persistTimer.current = 0;
      if (!force && digest === persistDigest.current) {
        return hostMirrorReady ? new Date(wroteAtRef.current).toISOString() : undefined;
      }
      const allIds = sessions.map((session) => session.id);
      const changed = changedSessions();
      if (
        hostMirrorReady &&
        hostSupportsStatePatchRef.current &&
        !hostHasStateRef.current &&
        changed.length === sessions.length &&
        sessions.length > 0
      ) {
        hostMirrorSeedPendingRef.current = true;
      }
      const payload = buildPayload(changed);
      const localPayload = localEditsFor(changed, payload);
      // 先把变化会话写本地热缓存，再发 Host 增量镜像。写失败（配额等）只打警告，
      // 绝不能连镜像一起停掉——重装后的恢复靠的就是它（见 persist.saveStatePatch）。
      wroteAtRef.current = Date.parse(payload.savedAt ?? "") || Date.now();
      localCacheNeedsSeedRef.current = false;
      remember(sessions, allIds);
      // The mirror must not wait behind the async IndexedDB/storage write: pagehide and
      // an immediate refresh can unload before those promises settle, and losing the
      // deletion patch would let a pre-deletion mirror resurrect the session.
      sendMirror(payload, changed, allIds);
      void saveStatePatch(localPayload, allIds).then(() => {
        localCacheSessionIdsRef.current = new Set(allIds);
      });
      persistDigest.current = digest;
      persistSettingsDigest.current = settingsDigest;
      // 归档流程用它和 Host 的 ui.state.saved 回执配对（见 archiveOldSessions）。
      return hostMirrorReady ? payload.savedAt : undefined;
    };
    checkpointRef.current = () => {
      if (!anyTurnRunning || !hostMirrorReady) return;
      const allIds = sessions.map((session) => session.id);
      const changed = changedSessions();
      const orderChanged = allIds.join("\u0000") !== persistedSessionOrderRef.current;
      if (changed.length === 0 && !orderChanged) return;
      const payload = buildPayload(changed);
      const localPayload = localEditsFor(changed, payload);
      remember(sessions, allIds);
      sendMirror(payload, changed, allIds);
      void saveStatePatch(localPayload, allIds).then(() => {
        localCacheSessionIdsRef.current = new Set(allIds);
      });
    };
    persistFlush.current = write;
    if (digest === persistDigest.current) return;
    // 一轮进行中：只有设置变了才写（见上面注释）；正文的变化等回合结束时再一次性写出。
    if (anyTurnRunning && settingsDigest === persistSettingsDigest.current) return;
    if (!persistTimer.current) {
      persistTimer.current = window.setTimeout(() => persistFlush.current(), PERSIST_DEBOUNCE_MS);
    }
  }, [
    hydrated,
    hostMirrorReady,
    anyTurnRunning,
    locale,
    theme,
    selectedId,
    selectedModelId,
    selectedModelByProvider,
    agentModeByProvider,
    agentOptionByModel,
    selectedProviderId,
    onboardingCompleted,
    activeTab,
    drawerPinned,
    drawerWidth,
    sessions,
    queues,
    deletedSessions,
    contextUsageBySession,
  ]);

  // 镜像就绪（含 Host 重连）先补一次整份同步：面板可能只读到了本地热缓存，此前没有
  // 任何状态变更，指纹没变过——不强制写一次，Host 那边就一直是空的（归档也就没正文可留）。
  useEffect(() => {
    if (!hostMirrorReady) {
      mirrorSeeded.current = false;
      return;
    }
    if (!hydrated || mirrorSeeded.current) return;
    mirrorSeeded.current = true;
    persistFlush.current(true);
  }, [hostMirrorReady, hydrated]);

  useLayoutEffect(() => {
    applyThemePreference(theme);
    if (theme !== "system") return;
    return watchSystemTheme(() => applyResolvedTheme(resolveTheme("system")));
  }, [theme]);

  useLayoutEffect(() => {
    const node = mainColumnRef.current;
    if (!node) return;
    const update = () => {
      setIconOnly(node.clientWidth <= ICON_ONLY_MAIN_PX);
      setModelNarrow(node.clientWidth <= MODEL_NARROW_MAIN_PX);
      setActionFlat(node.clientWidth >= COMPOSER_ACTION_FLAT_PX);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [hydrated, selectedId]);

  useEffect(() => {
    const { send, reconnect, disconnect } = connectSidebar((msg) => handleHostRef.current(msg));
    sendRef.current = send;
    reconnectRef.current = reconnect;
    // 面板每次加载先查一次。查到新版本才弹窗；限频或失败时宿主不回话，界面不动。
    send({ type: "release.check", announce: true, requestId: crypto.randomUUID() });
    return () => {
      sendRef.current = () => undefined;
      reconnectRef.current = () => undefined;
      disconnect();
    };
  }, []);

  // 检查更新的计时器与弹窗节流：卸载时别留着它们在后台改 state。
  useEffect(
    () => () => {
      window.clearTimeout(checkWatchdogRef.current);
      window.clearTimeout(checkResetRef.current);
      if (settingsCheckRef.current) window.clearTimeout(settingsCheckRef.current.timer);
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    const finish = (stored: unknown) => {
      if (cancelled) return;
      releasePopupAtRef.current = Math.max(releasePopupAtRef.current, parseReleasePopupAt(stored));
      releasePopupReadyRef.current = true;
      const pending = pendingReleaseAnnounceRef.current;
      pendingReleaseAnnounceRef.current = undefined;
      if (pending) autoAnnounceRelease(pending);
    };
    try {
      void Promise.resolve(chrome.storage.local.get(RELEASE_POPUP_KEY))
        .then((raw) => finish((raw as Record<string, unknown> | undefined)?.[RELEASE_POPUP_KEY]))
        .catch(() => finish(undefined));
    } catch {
      finish(undefined);
    }
    return () => {
      cancelled = true;
    };
  }, []);

  // 一张接手卡放太久就不再是「此刻在等你」：到点和 SW 一样作废，别让用户切回旧会话时
  // 看到一张几天前的卡（宿主断开、点继续/稍后、发新消息也都会清，见 settleCardsForSession）。
  useEffect(() => {
    if (!takeover) return;
    const timer = window.setTimeout(() => {
      setTakeover((current) => (current?.requestId === takeover.requestId ? undefined : current));
      sendRef.current({ type: "takeover.done", requestId: takeover.requestId, dismissed: true });
    }, HANDOFF_CARD_TTL_MS);
    return () => window.clearTimeout(timer);
  }, [takeover]);

  // 面板要被收起来（切 tab、关侧栏、锁屏）：合并窗口里那一次可能还没到点，补写一次。
  // 少了它，关面板前 500ms 内的改动只活在内存里，下次打开会看见上一版内容。
  useEffect(() => {
    const flush = () => {
      if (streamBatchRef.current.size) flushStreamBatch();
      persistFlush.current();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);

  useEffect(() => {
    if (hydrated) tryBindCurrent();
  }, [hydrated, selectedId]);

  useEffect(() => {
    if (!hydrated || status !== "ready") return;
    for (const session of sessions) {
      if (session.feishuMain) continue;
      const decision = titleRequestDecision(session, session.messages, {
        job: titleJobsRef.current.get(session.id),
        formatText: formatTitleText,
      });
      if (!decision.request || !decision.seed) continue;
      const seed = decision.seed;
      const requestId = crypto.randomUUID();
      titleRequestsRef.current.set(requestId, {
        localId: session.id,
        contentKey: seed.contentKey,
        attemptKey: seed.attemptKey,
      });
      titleJobsRef.current.set(session.id, {
        state: "pending",
        contentKey: seed.contentKey,
        attemptKey: seed.attemptKey,
        requestId,
      });
      titleTimersRef.current.set(
        requestId,
        window.setTimeout(() => settleTitleRequest(requestId), TITLE_REQUEST_TIMEOUT_MS),
      );
      sendRef.current({ type: "title.generate", requestId, prompt: buildTitlePrompt(seed) });
    }
  }, [hydrated, status, sessions, titleRevision]);

  // 切会话（含删除后自动切换、新建、Fork、镜像灌回）：Agent / 模型 / 配置项都跟着
  // 这条会话自己的配置走。切到另一家 Agent 时立即切 UI 并连接/激活该 provider，但不会
  // 中断其他会话正在跑的 runtime。
  useEffect(() => {
    appliedModelRef.current = "";
    const session = sessionsRef.current.find((item) => item.id === selectedId);
    if (!session) return;
    const provider = session.providerId || selectedProviderRef.current;
    const providerChanged = Boolean(provider && provider !== selectedProviderRef.current);
    if (providerChanged) {
      selectedProviderRef.current = provider;
      setSelectedProviderId(provider);
      loadProviderCache(provider);
    }
    const model = modelForSession(session, provider, selectedModelByProviderRef.current);
    if (model) {
      selectedModelRef.current = model;
      setSelectedModelId(model);
    } else if (providerChanged) {
      selectedModelRef.current = "";
      setSelectedModelId("");
    }
    if (provider) ensureProviderConnected(provider);
    const state = connectorsDataRef.current?.feishu.state;
    if (selectedId === "feishu-main" || session.feishuMain) {
      adoptExecutionConfig(selectedId, state?.mainModeId || undefined);
    } else {
      const binding = connectorsDataRef.current?.feishu.bindings.find((item) => item.sessionId === selectedId);
      const panelConfig = state?.panelConfigs?.[selectedId];
      const modeId = binding?.modeId || panelConfig?.modeId;
      if (modeId) adoptExecutionConfig(selectedId, modeId || undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // Host / Feishu daemon 通过 session.config 改了会话的 Agent（典型是自然语言切换）：
  // 选中会话立即同步 UI；运行中的当前轮保持原 runtime，等轮次结束后再换绑。
  useEffect(() => {
    if (!hydrated || !selected) return;
    const provider = selected.providerId || selectedProviderRef.current;
    if (!provider || provider === selectedProviderRef.current) return;
    selectedProviderRef.current = provider;
    setSelectedProviderId(provider);
    loadProviderCache(provider);
    const model = modelForSession(selected, provider, selectedModelByProviderRef.current);
    if (model) {
      selectedModelRef.current = model;
      setSelectedModelId(model);
    } else {
      selectedModelRef.current = "";
      setSelectedModelId("");
    }
    if (selected.feishuMain) {
      ensureProviderConnected(provider);
      return;
    }
    if (runningIdsRef.current.has(selected.id)) ensureProviderConnected(provider);
    else bindSessionIfNeeded(selected.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, selectedId, selected?.providerId]);

  // Selected session desired config → Host (and from Host → Feishu daemon for bound groups).
  // Feishu main config is synced through the dedicated clientConfig effect below.
  useEffect(() => {
    if (!hydrated || !selected || selected.feishuMain) return;
    const provider = selected.providerId || selectedProviderRef.current;
    if (!provider) return;
    const model = selectedModelId || modelForSession(selected, provider, selectedModelByProviderRef.current);
    sendRef.current({
      type: "session.config",
      localSessionId: selected.id,
      providerId: provider,
      modelId: model || undefined,
      optionValues: sessionOptionValues(selected, provider, model),
      modeId: agentModeByProvider[provider] || undefined,
      availableModes: agentModes.map((mode) => mode.id).filter(Boolean),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hydrated,
    selected?.id,
    selected?.providerId,
    selected?.agentOptionByModel,
    selectedModelId,
    selectedProviderId,
    agentModeByProvider,
    agentModes,
  ]);

  // 自动连接：判定会因为「快照里的四种料」变化而重判——hydration 完成、引导状态与记得的
  // Agent 被 Host 镜像灌进来、Host 报出 agents / 状态变化，都在这些 state 上。
  //
  // 不能只在「消息到达那一刻」判一次：卸载重装后扩展本地缓存是空的（onboardingCompleted
  // false、没有 provider），引导状态只能靠 Host 镜像补，而镜像（1.1MB、分片）往往晚于
  // hydration 到——那一次判定已经跑完了，之后再没人补判，于是首次打开侧栏一直不连，模型
  // 列表就空着（用户报过：关掉侧栏再打开就好，因为那时本地缓存里已经有引导状态了）。
  // 重判是幂等的：在飞标记会挡住重复的 `agent.connect`（见 connectInFlightRef）。
  useEffect(() => {
    if (!hydrated) return;
    const target = autoConnectTarget();
    if (target) requestConnect(target, "auto");
  }, [hydrated, onboardingCompleted, selectedProviderId, sawAgents, status, agents]);

  useEffect(() => {
    if (!hydrated || replayReadyRef.current) return;
    const timer = window.setTimeout(() => {
      if (replayReadyRef.current) return;
      replayReadyRef.current = true;
      tryBindCurrent();
      const target = autoConnectTarget();
      if (target) requestConnect(target, "auto");
    }, 5_000);
    return () => window.clearTimeout(timer);
  }, [hydrated]);

  const setSessionQueue = (sessionId: string, list: QueuedMessage[]) => {
    const next = { ...queuesRef.current };
    if (list.length) next[sessionId] = list;
    else delete next[sessionId];
    queuesRef.current = next;
    setQueues(next);
  };

  const removeQueuedMessage = (sessionId: string, messageId: string) => {
    const list = queuesRef.current[sessionId] ?? [];
    if (!list.some((entry) => entry.id === messageId)) return;
    setSessionQueue(sessionId, list.filter((entry) => entry.id !== messageId));
  };

  const queuedAttachments = (raw: unknown): AttachmentItem[] => {
    if (!Array.isArray(raw)) return [];
    const items: AttachmentItem[] = [];
    for (const entry of raw) {
      const record = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : undefined;
      const path = typeof record?.path === "string" ? record.path : "";
      if (!path) continue;
      const name = typeof record?.name === "string" && record.name ? record.name : path.split("/").pop() || path;
      items.push({ path, name, kind: /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(path) ? "image" : "file" });
    }
    return items;
  };

  // The daemon queue is the single queue: the panel's `queues` map mirrors it. A `queued`
  // event adds/updates an entry (and drops any optimistic bubble for the same message);
  // `accepted` and journal messages remove it once the turn starts.
  const upsertQueuedMessage = (
    sessionId: string,
    messageId: string,
    text: string,
    attachments: AttachmentItem[],
    source: "panel" | "feishu",
  ) => {
    const list = queuesRef.current[sessionId] ?? [];
    const existing = list.find((entry) => entry.id === messageId);
    const item: QueuedMessage = { id: messageId, text, attachments, source: existing?.source ?? source };
    setSessionQueue(sessionId, existing ? list.map((entry) => (entry.id === messageId ? item : entry)) : [...list, item]);
  };

  /**
   * 这条会话发新消息（或要被删掉）：它名下的「等你接手 / 等你填表」已经翻篇。
   * 卡片按 ACP 会话 id 归属——没有 id 的旧卡片才会在任何会话里被收掉。
   */
  const settleCardsForSession = (localId: string) => {
    const session = sessionsRef.current.find((item) => item.id === localId);
    const ids = new Set(session ? [session.id, ...sessionAcpIds(session)] : []);
    const card = takeoverRef.current;
    if (card && (!card.sessionId || ids.has(card.sessionId))) {
      setTakeover((current) => (current?.requestId === card.requestId ? undefined : current));
      sendRef.current({ type: "takeover.done", requestId: card.requestId });
    }
    const form = formRequestRef.current;
    if (form && (!form.sessionId || ids.has(form.sessionId))) {
      setFormRequest((current) => (current?.requestId === form.requestId ? undefined : current));
      sendRef.current({ type: "form.cancel", requestId: form.requestId });
    }
  };

  // Single conversation runtime: Feishu-bound and panel-only conversations alike execute
  // through the connector daemon queue, journal and interaction coordinator.
  const daemonSession = (session: Session | undefined) => Boolean(session);
  const daemonHistory = (messages: ChatMessage[]) => messages.filter((m) => !m.pending && !m.awaitingSteer).map((m) => ({type: "message", id: m.id, role: m.role, text: textOf(m.content), attachments: m.attachments?.map((a) => ({path: a.path, name: a.name})), createdAt: m.createdAt.toISOString()}));
  // The daemon owns the journal revision: adopt what it returns instead of guessing locally.
  const setSessionRevision = (sessionId: string, revision: number) => {
    sessionsRef.current = sessionsRef.current.map((s) => (s.id === sessionId ? { ...s, historyRevision: revision } : s));
    setSessions(sessionsRef.current);
  };
  const sendDaemonTurn = async (session: Session, user: ChatMessage, reset = false, prior = session.messages, options: { interrupt?: boolean; channel?: boolean } = {}) => {
    const provider = session.providerId || selectedProviderRef.current;
    const model = modelForSession(session, provider, selectedModelByProviderRef.current);
    if (!options.channel) {
      sendRef.current({
        type: "control.anchor",
        sessionId: session.id,
        tabId: pageRef.current?.tabId,
      });
    }
    const result = await connectorCommand("feishu.panelPrompt", {
      sessionId: session.id, messageId: user.id, text: textOf(user.content),
      attachments: user.attachments?.map((a) => ({path:a.path,name:a.name})),
      history: daemonHistory(prior), reset, revision: session.historyRevision ?? 0,
      interrupt: options.interrupt === true,
      channel: options.channel === true,
      providerId: provider, modelId: model,
      modeId: agentModeByProviderRef.current[provider] || "",
      optionValues: sessionOptionValues(session, provider, model),
      availableModes: agentModes.map((mode) => mode.id).filter(Boolean),
    }) as {revision?: number};
    if (result?.revision != null) setSessionRevision(session.id, result.revision);
  };

  const sendToSession = (
    localId: string,
    text: string,
    attachments: AttachmentItem[] = [],
    options: { steer?: boolean; interrupt?: boolean; immediate?: boolean; userIds?: string[] } = {},
  ) => {
    if (!localId) return;
    if (streamBatchRef.current.size) flushStreamBatch();
    // Steering targets the running turn, so a permission/form card that turn is
    // waiting on must stay answerable; clearing it here would strand the Agent.
    if (!options.steer) settleCardsForSession(localId);
    const session = sessionsRef.current.find((item) => item.id === localId);
    const sessionProvider = session?.providerId || selectedProviderRef.current;
    const boundAcp = session ? boundAcpId(session, sessionProvider) : undefined;
    const activeAcpId = turnBindingsRef.current.get(localId)?.acpId || boundAcp;
    const priorContext =
      session?.pendingForkContext ??
      pendingForkContextRef.current.get(localId) ??
      (session && !boundAcp && session.messages.length > 0 ? buildForkContext(session.messages) : undefined);
    // Held steer messages are already on screen: adopt them (drop the "waiting" mark)
    // instead of appending the same text a second time.
    const heldIds = options.userIds ?? [];
    const held = heldIds.length > 0 ? session?.messages.filter((item) => heldIds.includes(item.id)) : undefined;
    // 会话还没绑定（刚切 Agent / 刚开面板）时没有「当前这一轮」可注入：引导只能排到
    // 第一条消息后面等，不能覆盖它的 pendingRegen（那条消息才是最该先发的）。
    if (options.steer && !activeAcpId) {
      const waiting = { ...createUserMessage(text, attachments), pending: true };
      updateSessionMessages(localId, (current) => [...current, waiting]);
      return;
    }
    const user = held?.[0] ?? createUserMessage(text, attachments);
    if (session?.feishuMain && !held?.length) {
      feishuMainPendingIdsRef.current.add(user.id);
    }
    if (held?.length) {
      const ids = new Set(heldIds);
      updateSessionMessages(localId, (current) =>
        current.map((item) => (ids.has(item.id) ? { ...item, pending: false } : item)),
      );
    } else {
      updateSessionMessages(localId, (current) => [...current, user]);
    }
    if (session && daemonSession(session)) {
      // 「立即发送」/打断：daemon 先取消当前轮并清掉它那边的排队，再入队新消息，顺序由 daemon 保证。
      const interrupt = options.immediate === true || options.interrupt === true;
      void sendDaemonTurn(session, user, false, session.messages, { interrupt }).catch((error: unknown) => {
        setError(error instanceof Error ? error.message : String(error));
        updateSessionMessages(localId, (messages) => messages.filter((m) => m.id !== user.id));
        // 打断失败时旧轮已被取消，别让会话卡在 running 上：收尾并放行队列。
        if (interrupt) {
          finishTurn(localId);
          if (!takeFromQueue(localId)) flushSteerHoldRef.current(localId);
        }
      });
      return;
    }
    if (session?.feishuMain) {
      const dropOptimistic = () => {
        feishuMainPendingIdsRef.current.delete(user.id);
        updateSessionMessages(localId, (current) => current.filter((item) => item.id !== user.id));
      };
      if (!connectorsDataRef.current?.feishu.enabled) {
        dropOptimistic();
        setError(t(localeRef.current, "connectorsFeishuUnavailable"));
        return;
      }
      if (statusRef.current === "missing" || statusRef.current === "error") {
        dropOptimistic();
        setError(t(localeRef.current, "offlineSend"));
        return;
      }
      const appended = attachments.length
        ? `\n\n${attachments.map((item) => `- ${item.path} (${item.name})`).join("\n")}`
        : "";
      const promptText = `${text}${appended}`.trim();
      if (!promptText) {
        dropOptimistic();
        return;
      }
      if (!runningIdsRef.current.has(localId)) beginTurn(localId);
      setError(undefined);
      const mainProvider = session.providerId || selectedProviderRef.current;
      const mainModel =
        modelForSession(session, mainProvider, selectedModelByProviderRef.current) ||
        (mainProvider === selectedProviderRef.current ? selectedModelRef.current : "");
      void connectorCommand("feishu.mainPrompt", {
        text: promptText,
        messageId: user.id,
        providerId: mainProvider,
        modelId: mainModel,
        optionValues: sessionOptionValues(session, mainProvider, mainModel),
        cwd: "",
      }).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
        dropOptimistic();
        if (runningIdsRef.current.has(localId)) finishTurn(localId);
      });
      return;
    }
    if (statusRef.current !== "ready") {
      setError(t(localeRef.current, "offlineSend"));
      setStatus("error");
      return;
    }
    const context = priorContext;
    if (context) pendingForkContextRef.current.delete(localId);
    if (context && session) {
      patchSession(session.id, (item) => ({ ...item, pendingForkContext: undefined }));
    }
    const { skillPrefix, body } = wrapUserPrompt(text, attachments, skillsRef.current);
    markQuickCommandsUsed(text);
    // Steering belongs to the turn that is already running; resetting its start time
    // would make the turn duration and live-stage bookkeeping wrong.
    const running = runningIdsRef.current.has(localId);
    if (!running || (!options.steer && !options.interrupt)) beginTurn(localId);
    setError(undefined);
    if (!boundAcp) {
      pendingRegen.current.set(localId, { text, attachments, context, messageId: user.id });
      if (context && session) {
        patchSession(session.id, (item) => ({ ...item, pendingForkContext: context }));
      }
      if (!bindRegistry.current.hasLocal(localId)) requestSession("new", localId);
      return;
    }
    if (options.interrupt) interruptReplacement.current.set(localId, "pending");
    const requestId = sendPrompt(
      localId,
      boundAcp,
      context ? `${wrapForkContext(context)}\n\n${body}` : body,
      options.interrupt,
      options.steer,
      true,
      skillPrefix,
      {
        messageId: user.id,
        heldIds,
        userText: text,
        userAttachments: attachments,
        steer: options.steer,
        immediate: options.immediate,
      },
    );
    // 引导消息在 Agent 确认接手之前不切分上面那一轮的回答（见 acp-messages 的
    // lastAssistant）；收到 prompt.steerAccepted 才摘掉这个标记。
    if (options.steer && user.role === "user") {
      steerOutbox.current.set(requestId, { localId, messageId: user.id });
      updateSessionMessages(localId, (current) =>
        current.map((item) => (item.id === user.id ? { ...item, awaitingSteer: true } : item)),
      );
    }
  };

  // 「立即发送」：中断当前 turn 并把这一条顶到队首；其余排队消息保持原顺序继续等。
  const sendQueuedNow = (sessionId: string, item: QueuedMessage) => {
    const list = queuesRef.current[sessionId] ?? [];
    const session = sessionsRef.current.find((entry) => entry.id === sessionId);
    if (session && daemonSession(session)) {
      // The daemon owns the queue: interrupt the running turn and promote this entry to
      // the front (a Feishu-origin entry keeps its origin and reply target).
      setSessionQueue(
        sessionId,
        list.filter((entry) => entry.id !== item.id),
      );
      setError(undefined);
      const queuedUser: ChatMessage = { ...createUserMessage(item.text, item.attachments), id: item.id };
      void sendDaemonTurn(session, queuedUser, false, session.messages, { interrupt: true }).catch((error: unknown) => {
        setError(error instanceof Error ? error.message : String(error));
        setSessionQueue(sessionId, [...(queuesRef.current[sessionId] ?? []), item]);
      });
      return;
    }
    const running = runningIdsRef.current.has(sessionId);
    const binding = turnBindingsRef.current.get(sessionId);
    const sessionProvider = session?.providerId || selectedProviderRef.current;
    const activeAcpId = binding?.acpId || (session ? boundAcpId(session, sessionProvider) : undefined);
    const providerChangedDuringTurn = Boolean(binding && binding.providerId !== sessionProvider);
    const steer =
      running &&
      !providerChangedDuringTurn &&
      steerAvailable &&
      !session?.feishuMain &&
      item.attachments.length === 0 &&
      !wrapUserPrompt(item.text, item.attachments, skillsRef.current).skillPrefix;
    setSessionQueue(
      sessionId,
      list.filter((entry) => entry.id !== item.id),
    );
    sendToSession(sessionId, item.text, item.attachments, {
      steer,
      interrupt: running && !steer && Boolean(activeAcpId),
      immediate: true,
    });
  };
  sendToSessionRef.current = sendToSession;

  // 用户刚在接管卡片上点了「允许 / 拒绝」（或切到了自动档）：把 Agent 带回正轨。
  // 这是一条**通道消息**——只发给 Agent，不进本地消息记录（实时与历史都不显示，
  // 也不污染重新生成 / Fork 的「上一条用户消息」）、不重锚点；会话在跑就打断重来，
  // 不再排队（用户点了卡就是最高优先级）。
  const sendNudge = (localId: string, text: string) => {
    if (statusRef.current !== "ready") {
      setError(t(localeRef.current, "offlineSend"));
      setStatus("error");
      return;
    }
    const session = sessionsRef.current.find((item) => item.id === localId);
    if (session && daemonSession(session)) {
      // Channel message: runs as a daemon turn without a visible user bubble.
      setError(undefined);
      const interrupt = runningIdsRef.current.has(localId);
      if (!interrupt) beginTurn(localId);
      const nudge: ChatMessage = { ...createUserMessage(text), id: crypto.randomUUID() };
      void sendDaemonTurn(session, nudge, false, [], {
        interrupt,
        channel: true,
      }).catch((error: unknown) => {
        setError(error instanceof Error ? error.message : String(error));
        if (!interrupt) finishTurn(localId);
      });
      return;
    }
    const sessionProvider = session?.providerId || selectedProviderRef.current;
    const acpId =
      turnBindingsRef.current.get(localId)?.acpId ||
      (session ? boundAcpId(session, sessionProvider) : undefined);
    if (!acpId) return;
    const interrupt = runningIdsRef.current.has(localId);
    beginTurn(localId);
    setError(undefined);
    sendPrompt(localId, acpId, text, interrupt, false, false);
  };

  const continueAfterBorrow = (request: BorrowRequest, allow: boolean) => {
    const text = t(
      localeRef.current,
      allow ? "controlContinueAllowed" : "controlContinueDenied",
    ).replace("{title}", request.title || request.url);
    const session = request.sessionId
      ? sessionsRef.current.find(
          (item) =>
            item.id === request.sessionId ||
            item.acpSessionId === request.sessionId ||
            Object.values(item.acpByProvider ?? {}).includes(request.sessionId as string),
        )
      : sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    if (!session) return;
    sendNudge(session.id, text);
  };

  /** 用户接手完成：给该会话发一条通道消息，让它从页面当前状态接着干。 */
  const continueAfterTakeover = (card: TakeoverCardData) => {
    setTakeover((current) => (current?.requestId === card.requestId ? undefined : current));
    // 这张卡已经用掉，通知 SW 撤掉补发缓存：重开面板 / 重启扩展都不该再弹回来。
    sendRef.current({ type: "takeover.done", requestId: card.requestId });
    const session = card.sessionId
      ? sessionsRef.current.find(
          (item) => item.id === card.sessionId || sessionAcpIds(item).includes(card.sessionId as string),
        )
      : sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    if (!session) return;
    sendNudge(session.id, t(localeRef.current, "takeoverContinueMessage"));
  };

  /** 「稍后」：只收卡片，但也要让 SW 忘掉它，否则下次重开面板会再弹一遍。 */
  const dismissTakeover = (card: TakeoverCardData) => {
    setTakeover((current) => (current?.requestId === card.requestId ? undefined : current));
    sendRef.current({ type: "takeover.done", requestId: card.requestId, dismissed: true });
  };

  /** Sends the head of the queue as a new turn; returns whether it took one. */
  const takeFromQueue = (sessionId: string): boolean => {
    if (!sessionId || runningIdsRef.current.has(sessionId)) return false;
    const session = sessionsRef.current.find((item) => item.id === sessionId);
    // The daemon drains its own queue; flushing the mirrored list here would double-send.
    if (session && daemonSession(session)) return false;
    const list = queuesRef.current[sessionId] ?? [];
    const first = list[0];
    if (!first) return false;
    const editing = editingQueueRef.current;
    if (editing && editing.sessionId === sessionId && editing.id === first.id) return false;
    setSessionQueue(sessionId, list.slice(1));
    sendToSession(sessionId, first.text, first.attachments);
    return true;
  };

  const flushQueue = (sessionId: string) => {
    takeFromQueue(sessionId);
  };
  flushQueueRef.current = flushQueue;

  const onSend = (text: string, attachments: AttachmentItem[] = []) => {
    const localId = selectedIdRef.current;
    if (localId) sendToSession(localId, text, attachments);
  };

  const onEnqueue = (text: string, attachments: AttachmentItem[] = []) => {
    const sessionId = selectedIdRef.current;
    if (!sessionId) return;
    const session = sessionsRef.current.find((item) => item.id === sessionId);
    const item: QueuedMessage = { id: crypto.randomUUID(), text, attachments, source: "panel" };
    setSessionQueue(sessionId, [...(queuesRef.current[sessionId] ?? []), item]);
    if (!session || !daemonSession(session)) return;
    // Hand the message to the daemon queue right away; the queue list mirrors the daemon.
    const queuedUser: ChatMessage = { ...createUserMessage(item.text, item.attachments), id: item.id };
    void sendDaemonTurn(session, queuedUser, false, session.messages).catch((error: unknown) => {
      setError(error instanceof Error ? error.message : String(error));
      setSessionQueue(sessionId, (queuesRef.current[sessionId] ?? []).filter((entry) => entry.id !== item.id));
    });
  };

  /**
   * Running-turn submit in steer mode: the message always goes on screen as a normal
   * user bubble, never into the queue panel.
   *
   * Text-only messages the Agent can steer are injected into the running turn right
   * away (Hermes `/steer`) and the Agent decides when to pick them up. Everything
   * that cannot ride that channel — attachments, `/skill` prompts, Agents without
   * native steering — is held on screen with a `pending` mark and delivered as the
   * next turn once the current one ends.
   */
  const onSteer = (text: string, attachments: AttachmentItem[] = []) => {
    const localId = selectedIdRef.current;
    if (!localId) return;
    // 先来后到：前面还有没交付的消息时，这条也只能排在它后面一起等。否则「带附件的
    // 那条还在等、后发的纯文本先被 Agent 执行」，顺序就乱了。
    const steerable =
      steerAvailableRef.current &&
      attachments.length === 0 &&
      !wrapUserPrompt(text, [], skillsRef.current).skillPrefix &&
      !hasHeldMessage(localId);
    if (steerable) {
      sendToSession(localId, text, [], { steer: true });
      return;
    }
    holdSteerMessage(localId, text, attachments);
  };

  const hasHeldMessage = (sessionId: string): boolean =>
    Boolean(
      sessionsRef.current
        .find((item) => item.id === sessionId)
        ?.messages.some((item) => item.role === "user" && item.pending),
    );

  /**
   * 推进「Agent 读到引导」的判定：工具批次结束后的第一段正文，才说明它真的读到了。
   * 到了这一步才摘掉 `awaitingSteer`，让后续输出另起一段落在消息下面。
   */
  const advanceSteerBoundary = (sessionId: string, update: Record<string, unknown>) => {
    const armed = steerBoundaries.current.get(sessionId);
    if (!armed) return;
    const step = steerBoundaryStep(armed.state, update);
    if (!step.consumed) {
      armed.state = step.state;
      return;
    }
    steerBoundaries.current.delete(sessionId);
    const ids = armed.ids;
    updateSessionMessages(sessionId, (current) =>
      current.some((item) => ids.has(item.id) && item.awaitingSteer)
        ? current.map((item) => (ids.has(item.id) ? { ...item, awaitingSteer: false } : item))
        : current,
    );
  };

  /** 这一轮结束（或断开）后不再有输出属于任何「还没被读到」的消息，统一摘标记。 */
  const clearSteerAwaiting = (sessionId: string) => {
    steerBoundaries.current.delete(sessionId);
    for (const [requestId, entry] of steerOutbox.current) {
      if (entry.localId === sessionId) steerOutbox.current.delete(requestId);
    }
    updateSessionMessages(sessionId, (current) =>
      current.some((item) => item.awaitingSteer)
        ? current.map((item) => (item.awaitingSteer ? { ...item, awaitingSteer: false } : item))
        : current,
    );
  };
  clearSteerAwaitingRef.current = clearSteerAwaiting;

  /** Show the message now, deliver it when the running turn ends. */
  const holdSteerMessage = (localId: string, text: string, attachments: AttachmentItem[] = []) => {
    const held = { ...createUserMessage(text, attachments), pending: true };
    updateSessionMessages(localId, (current) => [...current, held]);
  };

  /**
   * Deliver every held steer message as ONE new turn, in the order they were typed.
   *
   * Copilot reads whatever arrived while it was busy in a single go, so batching keeps
   * the Agent from answering the first message before it has seen the second. The
   * bubbles stay on screen individually; only the prompt is the concatenation.
   */
  const flushSteerHold = (sessionId: string) => {
    if (!sessionId || runningIdsRef.current.has(sessionId)) return;
    const session = sessionsRef.current.find((item) => item.id === sessionId);
    // Daemon sessions own their queue and never hold pending steer bubbles.
    if (!session || daemonSession(session)) return;
    const held = session.messages.filter(
      (item) => item.role === "user" && item.pending && !holdClaims.current.has(item.id),
    );
    if (held.length === 0) return;
    // turn.end 与「就绪后补发」的 effect 可能同时看到同一批：先认领再清标记，
    // 免得同一批消息被发两次。
    for (const message of held) holdClaims.current.add(message.id);
    const ids = new Set(held.map((item) => item.id));
    updateSessionMessages(sessionId, (current) =>
      current.map((item) => (ids.has(item.id) ? { ...item, pending: false } : item)),
    );
    const text = held
      .map((item) => textOf(item.content))
      .filter((part) => part.trim() !== "")
      .join("\n\n");
    const attachments = held.flatMap((item) => item.attachments ?? []);
    try {
      sendToSession(sessionId, text, attachments, { userIds: held.map((item) => item.id) });
    } finally {
      for (const message of held) holdClaims.current.delete(message.id);
    }
  };
  flushSteerHoldRef.current = flushSteerHold;

  // 重开面板 / 重连后：上一轮已经不在了，把还挂着的引导消息补发出去（一次一条）。
  useEffect(() => {
    if (status !== "ready" || !selectedId) return;
    if (runningIdsRef.current.has(selectedId)) return;
    const session = sessions.find((item) => item.id === selectedId);
    if (!session?.acpSessionId) return;
    if (!session.messages.some((item) => item.role === "user" && item.pending)) return;
    flushSteerHoldRef.current(selectedId);
  }, [status, selectedId, sessions]);

  const onDeletePending = (messageId: string) => {
    const sessionId = selectedIdRef.current;
    if (!sessionId) return;
    updateSessionMessages(sessionId, (current) =>
      current.filter((item) => !(item.id === messageId && item.pending)),
    );
  };

  const onUpdateQueued = (id: string, text: string, attachments: AttachmentItem[]) => {
    const sessionId = selectedIdRef.current;
    if (!sessionId) return;
    const list = queuesRef.current[sessionId] ?? [];
    setSessionQueue(
      sessionId,
      list.map((item) => (item.id === id ? { ...item, text, attachments } : item)),
    );
    if (editingQueueRef.current?.sessionId === sessionId && editingQueueRef.current.id === id) {
      editingQueueRef.current = null;
    }
    const session = sessionsRef.current.find((item) => item.id === sessionId);
    if (session && daemonSession(session)) {
      void connectorCommand("feishu.updateQueued", {
        sessionId,
        messageId: id,
        text,
        attachments: attachments.map((item) => ({ path: item.path, name: item.name })),
      }).catch((error: unknown) => setError(error instanceof Error ? error.message : String(error)));
      return;
    }
    flushQueue(sessionId);
  };

  const onDeleteQueued = (id: string) => {
    const sessionId = selectedIdRef.current;
    if (!sessionId) return;
    setSessionQueue(
      sessionId,
      (queuesRef.current[sessionId] ?? []).filter((item) => item.id !== id),
    );
    if (editingQueueRef.current?.sessionId === sessionId && editingQueueRef.current.id === id) {
      editingQueueRef.current = null;
    }
    const session = sessionsRef.current.find((item) => item.id === sessionId);
    if (session && daemonSession(session)) {
      void connectorCommand("feishu.dropQueued", { sessionId, messageId: id }).catch((error: unknown) =>
        setError(error instanceof Error ? error.message : String(error)),
      );
      return;
    }
    flushQueue(sessionId);
  };

  const onSendQueuedNow = (id: string) => {
    const sessionId = selectedIdRef.current;
    if (!sessionId) return;
    const list = queuesRef.current[sessionId] ?? [];
    const item = list.find((entry) => entry.id === id);
    if (!item) return;
    if (editingQueueRef.current?.sessionId === sessionId && editingQueueRef.current.id === id) {
      editingQueueRef.current = null;
    }
    sendQueuedNow(sessionId, item);
  };

  // 队列内上移 / 下移：把这条和相邻的一条换位，其他会话状态不动。换完照例冲一次队，
  // 免得非运行态下队首已经不是同一条。
  const onMoveQueued = (id: string, delta: -1 | 1) => {
    const sessionId = selectedIdRef.current;
    if (!sessionId) return;
    const list = queuesRef.current[sessionId] ?? [];
    const index = list.findIndex((item) => item.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= list.length) return;
    const next = [...list];
    [next[index], next[target]] = [next[target], next[index]];
    setSessionQueue(sessionId, next);
    const session = sessionsRef.current.find((item) => item.id === sessionId);
    if (session && daemonSession(session)) {
      void connectorCommand("feishu.reorderQueued", { sessionId, messageIds: next.map((item) => item.id) }).catch(
        (error: unknown) => setError(error instanceof Error ? error.message : String(error)),
      );
      return;
    }
    flushQueue(sessionId);
  };

  const onEditingQueued = (id?: string) => {
    const sessionId = selectedIdRef.current;
    if (id) {
      if (sessionId) {
        editingQueueRef.current = { sessionId, id };
        flushQueue(sessionId);
      }
      return;
    }
    const prev = editingQueueRef.current;
    editingQueueRef.current = null;
    if (prev) flushQueue(prev.sessionId);
  };

  const onPickAttachments = (mode: FsPickMode = "mixed") =>
    new Promise<AttachmentItem[]>((resolve) => {
      if (statusRef.current !== "ready") {
        setError(t(localeRef.current, "pickFailed"));
        resolve([]);
        return;
      }
      const requestId = crypto.randomUUID();
      pickWaiters.current.set(requestId, resolve);
      sendRef.current({ type: "fs.pick", requestId, mode });
    });

  const openArtifactPreview = useCallback((item: AttachmentItem) => {
    const params = new URLSearchParams({ path: item.path, name: item.name });
    const panelWindow = isPanelWindow();
    if (panelWindow) {
      params.set("back", "1");
      window.location.assign(chrome.runtime.getURL(`src/preview/index.html?${params.toString()}`));
      return;
    }
    const url = chrome.runtime.getURL(`src/preview/index.html?${params.toString()}`);
    void chrome.tabs.create({ url, active: true });
  }, []);

  const onPreviewImage = useCallback((path: string) => {
    return new Promise<string>((resolve, reject) => {
      if (!isAttachedImagePath(path)) {
        reject(new Error("invalid preview path"));
        return;
      }
      if (statusRef.current === "missing") {
        reject(new Error("native host missing"));
        return;
      }
      const requestId = crypto.randomUUID();
      const timer = window.setTimeout(() => {
        previewWaiters.current.delete(requestId);
        reject(new Error("preview timed out"));
      }, 20_000);
      previewWaiters.current.set(requestId, {
        resolve,
        reject,
        chunks: [],
        received: 0,
        mime: "",
        timer,
      });
      sendRef.current({ type: "fs.preview", requestId, path });
    });
  }, []);

  /**
   * A host reply, or `undefined` when the bridge stayed silent for too long. Without this a
   * request to a bridge that does not know the command (an older host) hangs forever with
   * the UI showing nothing at all.
   */
  const waitForHostReply = (requestId: string, timeoutMs: number) =>
    new Promise<AttachmentItem[] | undefined>((resolve) => {
      let timer: number | undefined;
      const settle = (items: AttachmentItem[]) => {
        if (timer !== undefined) window.clearTimeout(timer);
        resolve(items);
      };
      pickWaiters.current.set(requestId, settle);
      timer = window.setTimeout(() => {
        // The message handler deletes the waiter before calling it, so a missing entry means
        // the reply already landed (or something cancelled it) - do not resolve twice.
        if (pickWaiters.current.get(requestId) !== settle) return;
        pickWaiters.current.delete(requestId);
        resolve(undefined);
      }, timeoutMs);
    });

  const onPasteImages = async (files: File[]) => {
    if (statusRef.current !== "ready") {
      setError(t(localeRef.current, "pasteFailed"));
      return [] as AttachmentItem[];
    }
    const items: AttachmentItem[] = [];
    for (const [index, file] of files.entries()) {
      try {
        const payload = await encodeImageBlob(file);
        const requestId = crypto.randomUUID();
        const pending = waitForHostReply(requestId, HOST_FILE_TIMEOUT_MS);
        sendRef.current({
          type: "fs.save",
          requestId,
          name: `paste-${Date.now()}-${index}.jpg`,
          imageBase64: payload.imageBase64,
          mime: "image/jpeg",
        });
        const saved = await pending;
        if (!saved) {
          setNotice(t(localeRef.current, "hostTimeout"));
          continue;
        }
        items.push(...saved);
        setNotice(undefined);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : t(localeRef.current, "pasteFailed"));
      }
    }
    return items;
  };

  const onUploadFiles = async (plan: DropPlan) => {
    if (statusRef.current !== "ready") {
      setNotice(t(localeRef.current, "uploadFailed"));
      return [] as AttachmentItem[];
    }
    if (plan.files.length === 0) {
      // A drop that attached nothing has to say why - silence here is the bug users report
      // as "the hint appeared but nothing happened".
      if (plan.skipped.tooMany > 0) setNotice(t(localeRef.current, "uploadTooMany"));
      else if (plan.skipped.tooLarge > 0) setNotice(t(localeRef.current, "uploadTooLarge"));
      else if (plan.skipped.unreadable > 0) setNotice(t(localeRef.current, "uploadUnreadable"));
      else setNotice(t(localeRef.current, "uploadEmpty"));
      return [] as AttachmentItem[];
    }
    if (plan.skipped.tooMany > 0) setNotice(t(localeRef.current, "uploadTooMany"));
    else if (plan.skipped.tooLarge > 0) setNotice(t(localeRef.current, "uploadTooLarge"));
    const items: AttachmentItem[] = [];
    for (const dropped of plan.files) {
      try {
        const base64 = await fileToBase64(dropped.file);
        if (!base64) {
          setNotice(t(localeRef.current, "uploadTooLarge"));
          continue;
        }
        const requestId = crypto.randomUUID();
        const pending = waitForHostReply(requestId, HOST_FILE_TIMEOUT_MS);
        sendRef.current({
          type: "fs.upload",
          requestId,
          name: dropped.name,
          dir: dropped.dir,
          base64,
        });
        const saved = await pending;
        if (!saved) {
          setNotice(t(localeRef.current, "hostTimeout"));
          continue;
        }
        // 拖进来的是一整个文件夹：内容只是搬运（浏览器不给本机路径，Agent 读的是
        // uploads/ 下这份副本），附件栏里只挂「文件夹本身」那一条，里面的文件不再各挂
        // 一条芯片（2026-10-09 用户报：拖文件夹会瞬间插入它下面所有文件）。
        items.push(...(dropped.dir ? saved.filter((item) => item.kind === "folder") : saved));
        setNotice(undefined);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : t(localeRef.current, "uploadFailed"));
      }
    }
    return items;
  };

  const onPickElement = () =>
    new Promise<AttachmentItem[]>((resolve) => {
      const requestId = crypto.randomUUID();
      elementPickId.current = requestId;
      setPickingElement(true);
      pickWaiters.current.set(requestId, resolve);
      sendRef.current({
        type: "page.pick",
        requestId,
        hint: `${t(localeRef.current, "pickHint")} · ${t(localeRef.current, "pickHintDetail")}`,
      });
    });

  const onCancelElementPick = () => {
    const requestId = elementPickId.current;
    sendRef.current({ type: "page.pick.cancel", requestId });
    const waiter = pickWaiters.current.get(requestId);
    pickWaiters.current.delete(requestId);
    setPickingElement(false);
    waiter?.([]);
  };

  useEffect(() => {
    if (!pickingElement) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCancelElementPick();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickingElement]);

  useEffect(() => {
    if (!hydrated || !selected) return;
    const provider = selected.providerId || selectedProviderId;
    if (!provider) return;
    const availableModes = agentModes.map((mode) => mode.id).filter(Boolean);
    void connectorCommand("feishu.executionConfig", {
      sessionId: selected.id,
      modeId: agentModeByProvider[provider] || "",
      availableModes,
    }).catch(() => undefined);
  }, [hydrated, selected?.id, selected?.providerId, selectedProviderId, agentModeByProvider, agentModes]);

  const onAgentModeId = (modeId: string) => {
    setAgentModeId(modeId);
    appliedAgentModeRef.current = modeId;
    const session = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    const providerId = session?.providerId || selectedProviderRef.current;
    if (providerId) {
      const modes = { ...agentModeByProviderRef.current, [providerId]: modeId };
      agentModeByProviderRef.current = modes;
      setAgentModeByProvider(modes);
      cacheProviderSnapshot(providerId, { agentModeCurrentId: modeId });
    }
    sendRef.current({
      type: "agent.setMode",
      modeId,
      sessionId: session ? boundAcpId(session, providerId) : undefined,
      providerId,
      localSessionId: session?.id,
    });
  };

  /**
   * 用户选了一个会话配置项的值（推理档位、模型开关…）：先就地更新，再把选择交给 Host。
   * 真正的权威是引擎推回来的状态（换模型可能把档位重置），所以这里只当「马上有反应」。
   */
  const onAgentOption = (configId: string, value: string) => {
    if (!configId || !value) return;
    const session = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    const providerId = session?.providerId || selectedProviderRef.current;
    const modelId = currentOptionModelId();
    appliedAgentOptionRef.current.add(optionApplyKey(modelId, configId, value));
    const nextOptions = agentOptions.map((option) =>
      option.id === configId ? { ...option, current: value } : option,
    );
    cacheProviderSnapshot(providerId, { agentOptions: nextOptions, agentOptionModelId: modelId });
    setAgentOptions(nextOptions);
    if (providerId) {
      setAgentOptionByModel((current) => rememberOption(current, providerId, modelId, configId, value));
    }
    if (session && providerId) {
      const updated = withSessionOption(session, providerId, modelId, configId, value);
      sessionsRef.current = sessionsRef.current.map((item) => (item.id === session.id ? updated : item));
      patchSession(session.id, () => updated);
    }
    sendRef.current({
      type: "agent.setOption",
      configId,
      value,
      sessionId: session ? boundAcpId(session, providerId) : undefined,
      modelId: modelId || undefined,
      providerId,
      localSessionId: session?.id,
    });
  };

  const onModel = (modelId: string) => {
    selectedModelRef.current = modelId;
    setSelectedModelId(modelId);
    appliedModelRef.current = modelId;
    // 切模型后旧模型的未确认值不应影响新模型的重试判断。
    appliedAgentOptionRef.current.clear();
    const session = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    const providerId = session?.providerId || selectedProviderRef.current;
    if (providerId) {
      const byProvider = { ...selectedModelByProviderRef.current, [providerId]: modelId };
      selectedModelByProviderRef.current = byProvider;
      setSelectedModelByProvider(byProvider);
      cacheProviderSnapshot(providerId, { modelsCurrentId: modelId });
    }
    if (session && providerId) {
      const updated = withSessionModelFor(session, providerId, modelId);
      sessionsRef.current = sessionsRef.current.map((item) => (item.id === session.id ? updated : item));
      patchSession(session.id, () => updated);
    }
    if (statusRef.current === "ready" && modelId !== "auto") {
      sendRef.current({
        type: "model.set",
        modelId,
        sessionId: session ? boundAcpId(session, providerId) : "",
        providerId,
        localSessionId: session?.id,
      });
    }
  };

  const onCancel = () => {
    const session = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    if (!session) return;
    if (daemonSession(session)) {
      // 不预设打断成功：等 daemon 确认取消（含等待旧一轮收尾）后再清掉运行态。
      const target = session.id;
      setError(undefined);
      void connectorCommand("feishu.mainCancel", { sessionId: target, waitMs: 5000 })
        .then((result: unknown) => {
          const ack = (result && typeof result === "object" ? result : {}) as { cancelled?: boolean; reason?: string };
          if (ack.cancelled || ack.reason === "idle") finishTurn(target);
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : String(err));
        });
      return;
    }
    const activeAcpId =
      turnBindingsRef.current.get(session.id)?.acpId || boundAcpId(session, session.providerId || selectedProviderRef.current);
    if (activeAcpId) {
      sendRef.current({ type: "cancel", sessionId: activeAcpId });
    } else {
      // 还没发出去（在等绑定）：撤销待发消息与悬挂的 prompt 项，别等停止后又被发出去。
      pendingRegen.current.delete(session.id);
      bindRegistry.current.dropPrompts(session.id);
    }
    finishTurn(session.id);
  };

  const switchSession = (id: string) => {
    if (id === selectedIdRef.current) return;
    setSelectedId(id);
    if (!drawerPinnedRef.current) closeSessionDrawer();
    const session = sessionsRef.current.find((item) => item.id === id);
    if (!session) return;
    const provider = session.providerId || selectedProviderRef.current;
    if (provider && provider !== selectedProviderRef.current) {
      selectedProviderRef.current = provider;
      setSelectedProviderId(provider);
      loadProviderCache(provider);
    }
    // Even under the same agent each conversation owns its model pick; without this the
    // trigger kept showing the last conversation's model after switching back.
    const model = modelForSession(session, provider, selectedModelByProviderRef.current);
    if (model && model !== selectedModelRef.current) {
      selectedModelRef.current = model;
      setSelectedModelId(model);
    }
    if (session.feishuMain) return;
    if (runningIdsRef.current.has(id)) {
      ensureProviderConnected(provider);
      return;
    }
    bindSessionIfNeeded(id);
  };

  const renameSession = (id: string, title: string) => {
    if (sessionsRef.current.find((session) => session.id === id)?.feishuMain) return;
    const next = title.trim();
    const placeholder = isPlaceholderTitle(next);
    cancelTitleJob(id);
    if (placeholder) {
      // Clearing a title back to the default should not immediately regenerate it;
      // keep it reset until a later exchange creates a new retry key.
      const current = sessionsRef.current.find((item) => item.id === id);
      const seed = current ? titleSeed(current.messages, formatTitleText) : undefined;
      if (seed) {
        titleJobsRef.current.set(id, {
          state: "failed",
          contentKey: seed.contentKey,
          attemptKey: seed.attemptKey,
        });
      }
    }
    patchSession(id, (session) => ({
      ...session,
      title: placeholder ? "" : next,
      titleManual: !placeholder,
      updatedAt: new Date().toISOString(),
    }));
  };

  /**
   * 用户点开一条归档会话：让 Host 从 sessions/<id>.json 读回正文，成功后恢复并选中。
   * 恢复是显式动作，不会自动发生；失败只提示，会话保持归档。
   */
  const restoreArchivedSession = (id: string) => {
    const session = sessionsRef.current.find((item) => item.id === id);
    if (!session?.archivedAt) return;
    // 只需要 Native Host，不要求 Agent 已经 ready：重开面板时 Agent 可能还在握手，
    // 但归档正文就在本机磁盘上，没理由让用户等。
    if (statusRef.current === "missing" || statusRef.current === "error") {
      setError(t(localeRef.current, "offlineSend"));
      setStatus("error");
      return;
    }
    const requestId = crypto.randomUUID();
    restoreTargets.current.set(requestId, id);
    sendRef.current({ type: "session.restore", requestId, id });
  };

  const deleteSession = (id: string) => {
    const doomed = sessionsRef.current.find((session) => session.id === id);
    if (doomed?.feishuMain) return;
    updateDeletedSessions(pruneDeletedSessions({ ...deletedSessionsRef.current, [id]: new Date().toISOString() }));
    const binding = connectorsDataRef.current?.feishu.bindings.find((item) => item.sessionId === id);
    if (binding) {
      const currentData = connectorsDataRef.current;
      if (currentData) {
        const updatedData: ConnectorsData = {
          ...currentData,
          feishu: {
            ...currentData.feishu,
            bindings: currentData.feishu.bindings.map((item) =>
              item.chatId === binding.chatId ? detachFeishuBinding(binding) : item,
            ),
          },
        };
        connectorsDataRef.current = updatedData;
        setConnectorsData(updatedData);
      }
    }
    const unbindChatId =
      binding?.chatId || (id.startsWith("feishu-group-") ? id.slice("feishu-group-".length) : "");
    if (unbindChatId) {
      void connectorCommand("feishu.unbind", { sessionId: id, chatId: unbindChatId }).catch(() => undefined);
    }
    if (doomed && runningIdsRef.current.has(id)) {
      if (doomed.acpSessionId) sendRef.current({ type: "cancel", sessionId: doomed.acpSessionId });
      finishTurn(id);
    }
    clearHitl(id);
    // The conversation (and its ACP session) is going away: its handoff / form cards die too.
    settleCardsForSession(id);
    // Drop any tab the Agent was holding for this conversation.
    const releasedAcpId = doomed
      ? boundAcpId(doomed, selectedProviderRef.current) ?? doomed.acpSessionId
      : undefined;
    for (const controlSessionId of new Set([doomed?.id, releasedAcpId].filter((id): id is string => Boolean(id)))) {
      sendRef.current({ type: "control.release", sessionId: controlSessionId });
    }
    if (queuesRef.current[id]) setSessionQueue(id, []);
    if (editingQueueRef.current?.sessionId === id) editingQueueRef.current = null;
    turnBindingsRef.current.delete(id);
    pendingForkContextRef.current.delete(id);
    bindRegistry.current.dropLocal(id);
    pendingRegen.current.delete(id);
    cancelTitleJob(id);
    const remaining = sessionsRef.current.filter((session) => session.id !== id);
    const next = remaining.find((session) => !session.feishuMain && !session.archivedAt);
    if (next) {
      sessionsRef.current = remaining;
      setSessions(remaining);
      if (selectedIdRef.current === id) switchSession(next.id);
      return;
    }
    const created = emptySession();
    const nextSessions = [
      ...remaining.filter((session) => session.feishuMain),
      created,
      ...remaining.filter((session) => !session.feishuMain),
    ];
    sessionsRef.current = nextSessions;
    setSessions(nextSessions);
    setSelectedId(created.id);
    if (statusRef.current === "ready") {
      requestSession("new", created.id);
    }
  };

  const newSession = () => {
    const created = emptySession({
      providerId: selectedProviderRef.current,
      agentOptionByModel: cloneOptionMemory(agentOptionByModelRef.current),
    });
    setSessions((current) => [
      ...current.filter((session) => session.feishuMain),
      created,
      ...current.filter((session) => !session.feishuMain),
    ]);
    setSelectedId(created.id);
    if (statusRef.current === "ready") {
      requestSession("new", created.id);
    }
  };

  const startConnectorSetup = (
    view: ConnectorView,
    displayName: string,
    options?: ConnectorSetupOptions,
  ) => {
    if (statusRef.current !== "ready") {
      setActiveTab("sessions");
      setError(t(localeRef.current, "offlineSend"));
      return;
    }
    const locale = localeRef.current;
    const prompt = connectorSetupPrompt(view.id, displayName, locale, options);
    const initialMessage = createUserMessage(prompt);
    const created = emptySession({
      title: `${t(locale, "connectorsAgentSetupSessionTitle")} · ${displayName}`,
      messages: [initialMessage],
    });
    sessionsRef.current = [
      ...sessionsRef.current.filter((session) => session.feishuMain),
      created,
      ...sessionsRef.current.filter((session) => !session.feishuMain),
    ];
    setSessions(sessionsRef.current);
    setSelectedId(created.id);
    setError(undefined);
    setActiveTab("sessions");
    void sendDaemonTurn(created, initialMessage, false, []).catch((error: unknown) => {
      setError(error instanceof Error ? error.message : String(error));
    });
  };

  const openAgentTutorial = (agent: AgentInfo) => {
    const now = Date.now();
    const record: AgentInstallRecord = {
      targetId: agent.id,
      helperId: "",
      sessionId: "",
      startedAt: now,
      deadline: now + AGENT_INSTALL_TIMEOUT_MS,
    };
    installConnectAttemptedRef.current.clear();
    agentInstallRef.current = record;
    saveAgentInstallRecord(record);
    setAgentInstall(record);
    setTutorialAgentId(agent.id);
  };

  const closeAgentTutorial = () => {
    fromFirstRunAgentFlowRef.current = false;
    installConnectAttemptedRef.current.clear();
    clearAgentInstallRecord();
    agentInstallRef.current = null;
    setAgentInstall(null);
    setTutorialAgentId(null);
  };

  const recheckAgentInstall = () => {
    const targetId = tutorialAgentId || agentInstall?.targetId || "";
    if (targetId) {
      installConnectAttemptedRef.current.delete(targetId);
      autoConnectTriedRef.current.delete(targetId);
    }
    installScanPendingRef.current = false;
    sendRef.current({ type: "agents.detect" });
  };

  const startAgentInstall = (target: AgentInfo) => {
    if (!hydratedRef.current || !hostScannedRef.current || agentInstallRef.current) return;
    const helperId = pickInstallHelper(agentsRef.current, target.id);
    if (!helperId) {
      openAgentTutorial(target);
      return;
    }
    const locale = localeRef.current;
    const initialMessage = createUserMessage(agentInstallPrompt(target, locale));
    const created = emptySession({
      providerId: helperId,
      agentOptionByModel: cloneOptionMemory(agentOptionByModelRef.current),
      title: `${t(locale, "agentGuideSessionTitle")} · ${target.name}`,
      messages: [initialMessage],
    });
    sessionsRef.current = [
      ...sessionsRef.current.filter((session) => session.feishuMain),
      created,
      ...sessionsRef.current.filter((session) => !session.feishuMain),
    ];
    setSessions(sessionsRef.current);
    setSelectedId(created.id);
    setError(undefined);
    setActiveTab("sessions");
    installConnectAttemptedRef.current.clear();
    const now = Date.now();
    const record: AgentInstallRecord = {
      targetId: target.id,
      helperId,
      sessionId: created.id,
      startedAt: now,
      deadline: now + AGENT_INSTALL_TIMEOUT_MS,
    };
    agentInstallRef.current = record;
    saveAgentInstallRecord(record);
    setAgentInstall(record);
    setTutorialAgentId(null);
    void sendDaemonTurn(created, initialMessage, false, []).catch((error: unknown) => {
      setError(error instanceof Error ? error.message : String(error));
      clearAgentInstallRecord();
      agentInstallRef.current = null;
      setAgentInstall(null);
    });
  };

  const switchSessionAgentById = (sessionId: string, providerId: string) => {
    if (!providerId || !enabledAgents(agentsRef.current).some((agent) => agent.id === providerId)) return;
    const session = sessionsRef.current.find((item) => item.id === sessionId);
    if (!session) return;
    const updatedBase = withSessionProvider(session, providerId);
    const targetModel = modelForSession(updatedBase, providerId, selectedModelByProviderRef.current);
    const updated = targetModel ? withSessionModelFor(updatedBase, providerId, targetModel) : updatedBase;
    patchSession(sessionId, () => updated);
    sessionsRef.current = sessionsRef.current.map((item) => (item.id === sessionId ? updated : item));
    sendRef.current({
      type: "session.config",
      localSessionId: sessionId,
      providerId,
      modelId: targetModel || undefined,
      optionValues: sessionOptionValues(updated, providerId, targetModel),
      modeId: agentModeByProviderRef.current[providerId] || undefined,
    });
    void connectorCommand("feishu.executionConfig", {
      sessionId,
      modeId: agentModeByProviderRef.current[providerId] || "",
      availableModes: agentModesRef.current.map((mode) => mode.id).filter(Boolean),
    }).catch(() => undefined);
    if (selectedIdRef.current === sessionId) {
      selectedProviderRef.current = providerId;
      setSelectedProviderId(providerId);
      loadProviderCache(providerId);
      selectedModelRef.current = targetModel;
      setSelectedModelId(targetModel);
      if (connectedProviderRef.current !== providerId || statusRef.current !== "ready") {
        ensureProviderConnected(providerId);
      }
    }
  };

  useEffect(() => {
    if (!hydrated || !sawAgents || !hostScannedRef.current) return;
    if (status !== "idle" && status !== "ready") return;
    if (agentNoticeShownRef.current) return;
    if (enabledAgents(agents).length > 0) return;
    agentNoticeShownRef.current = true;
    setAgentNoticeOpen(true);
  }, [hydrated, sawAgents, status, agents]);

  useEffect(() => {
    if (!agentInstall) return;
    const expire = () => {
      clearAgentInstallRecord();
      agentInstallRef.current = null;
      setAgentInstall(null);
      setTutorialAgentId(null);
      installConnectAttemptedRef.current.clear();
    };
    const timer = window.setInterval(() => {
      if (Date.now() >= agentInstall.deadline) {
        expire();
        return;
      }
      if (hydratedRef.current && !installScanPendingRef.current) {
        installScanPendingRef.current = true;
        sendRef.current({ type: "agents.detect" });
      }
    }, AGENT_INSTALL_POLL_MS);
    const expiry = window.setTimeout(expire, Math.max(0, agentInstall.deadline - Date.now()));
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(expiry);
    };
  }, [agentInstall]);

  useEffect(() => {
    if (!hydrated || !agentInstall || installScanPendingRef.current) return;
    installScanPendingRef.current = true;
    sendRef.current({ type: "agents.detect" });
  }, [hydrated, agentInstall?.targetId, agentInstall?.deadline]);

  useEffect(() => {
    if (!hydrated || !agentInstall) return;
    const target = agents.find((agent) => agent.id === agentInstall.targetId);
    if (!target || !target.installed || target.platformSupported === false) return;
    if (agentInstall.helperId) {
      const record = agentInstall;
      clearAgentInstallRecord();
      agentInstallRef.current = null;
      setAgentInstall(null);
      setTutorialAgentId(null);
      if (record.sessionId && sessionsRef.current.some((session) => session.id === record.sessionId)) {
        setPendingAgentSwitch({ sessionId: record.sessionId, targetId: target.id, targetName: target.name });
      } else if (!installConnectAttemptedRef.current.has(target.id)) {
        installConnectAttemptedRef.current.add(target.id);
        autoConnectTriedRef.current.delete(target.id);
        requestConnect(target.id, "auto");
      }
      return;
    }
    if (installConnectAttemptedRef.current.has(target.id)) return;
    installConnectAttemptedRef.current.add(target.id);
    setTutorialAgentId(null);
    autoConnectTriedRef.current.delete(target.id);
    requestConnect(target.id, "auto");
  }, [hydrated, agents, agentInstall]);

  useEffect(() => {
    if (!agentInstall || agentInstall.helperId) return;
    if (status !== "ready" || connectedProviderRef.current !== agentInstall.targetId) return;
    const target = agents.find((agent) => agent.id === agentInstall.targetId);
    if (!target?.installed) return;
    clearAgentInstallRecord();
    agentInstallRef.current = null;
    setAgentInstall(null);
    setTutorialAgentId(null);
    installConnectAttemptedRef.current.clear();
    if (fromFirstRunAgentFlowRef.current) {
      fromFirstRunAgentFlowRef.current = false;
      setActiveTab("sessions");
    }
  }, [status, agentInstall, agents]);

  const handleSessionCommand = async (msg: Extract<HostToExt, { type: "sessions.command" }>) => {
    let replied = false;
    const reply = (ok: boolean, data?: unknown, error?: string) => {
      if (replied) return;
      replied = true;
      sendRef.current({ type: "sessions.commandResult", id: msg.id, ok, data, error });
    };
    if (!hydratedRef.current) {
      reply(false, undefined, "OpenSider panel is still loading");
      return;
    }
    const action = msg.action;
    const args = (msg.args ?? {}) as Record<string, unknown>;
    const argText = (key: string) => (typeof args[key] === "string" ? (args[key] as string).trim() : "");
    const readBinding = (sessionId: string) => {
      const binding = connectorsDataRef.current?.feishu.bindings.find((item) => item.sessionId === sessionId);
      return binding ? { chatId: binding.chatId, name: binding.name } : null;
    };
    const metadata = (session: Session) => ({
      id: session.id,
      title: session.title.trim() || t(localeRef.current, "untitled"),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      pinnedAt: session.pinnedAt,
      archivedAt: session.archivedAt,
      messageCount: session.messages.length,
      feishu: readBinding(session.id),
    });
    try {
      if (action === "list") {
        reply(true, {
          sessions: sessionsRef.current
            .filter((session) => !session.feishuMain && session.id !== "feishu-main")
            .map(metadata),
        });
        return;
      }
      if (action === "get") {
        const id = argText("id");
        if (!id) {
          reply(false, undefined, "session id is required");
          return;
        }
        const session = sessionsRef.current.find((item) => item.id === id);
        if (!session) {
          reply(false, undefined, `session not found: ${id}`);
          return;
        }
        if (session.feishuMain || session.id === "feishu-main") {
          reply(false, undefined, "the Feishu main session is read-only");
          return;
        }
        reply(true, {
          session: {
            ...metadata(session),
            messages: session.archivedAt
              ? []
              : session.messages.map((message) => ({
                  id: message.id,
                  role: message.role,
                  text: textOf(message.content).trim(),
                  createdAt:
                    message.createdAt instanceof Date ? message.createdAt.toISOString() : String(message.createdAt),
                })),
            ...(session.archivedAt ? { messagesUnavailable: true } : {}),
          },
        });
        return;
      }
      if (action === "create") {
        const title = argText("title");
        const shouldCreateFeishu = args.createFeishuGroup !== false;
        const createdProvider = selectedProviderRef.current;
        const created = emptySession({
          title,
          titleManual: Boolean(title),
          providerId: createdProvider,
          agentOptionByModel: cloneOptionMemory(agentOptionByModelRef.current),
        });
        const createdModel = modelForSession(created, createdProvider, selectedModelByProviderRef.current);
        const current = sessionsRef.current;
        const next = [
          ...current.filter((session) => session.feishuMain),
          created,
          ...current.filter((session) => !session.feishuMain),
        ];
        sessionsRef.current = next;
        setSessions(next);
        let feishu: Record<string, unknown> | null = null;
        if (shouldCreateFeishu) {
          if (connectorsDataRef.current?.feishu.enabled) {
            try {
              const data = (await connectorCommand("feishu.createGroup", {
                sessionId: created.id,
                title: title || t(localeRef.current, "untitled"),
                cwd: "",
                providerId: selectedProviderRef.current,
                modelId: selectedModelRef.current,
                acpSessionId: "",
                acpSessionProvider: selectedProviderRef.current,
                origin: "session",
              })) as { chatId?: string; name?: string; appLink?: string; binding?: FeishuBinding } | undefined;
              const binding: FeishuBinding | undefined =
                data?.binding ??
                (data?.chatId
                  ? {
                      chatId: data.chatId,
                      name: data.name?.trim() || title || t(localeRef.current, "untitled"),
                      sessionId: created.id,
                      origin: "session",
                      canDissolve: true,
                      respondToAll: false,
                      respondToOthers: false,
                      memberCount: 0,
                      createdAt: Date.now(),
                    }
                  : undefined);
              if (binding) {
                const currentData = connectorsDataRef.current;
                if (currentData) {
                  const nextData: ConnectorsData = {
                    ...currentData,
                    feishu: {
                      ...currentData.feishu,
                      bindings: [
                        ...currentData.feishu.bindings.filter((item) => item.chatId !== binding.chatId),
                        binding,
                      ],
                    },
                  };
                  connectorsDataRef.current = nextData;
                  setConnectorsData(nextData);
                }
                feishu = { ok: true, chatId: binding.chatId, name: binding.name, appLink: data?.appLink };
              } else {
                feishu = { ok: false, error: "Feishu group binding was not returned" };
              }
            } catch (err) {
              feishu = { ok: false, error: err instanceof Error ? err.message : String(err) };
            }
          } else {
            feishu = { ok: false, skipped: true, error: "Feishu connector is not enabled" };
          }
        }
        sendRef.current({
          type: "session.config",
          localSessionId: created.id,
          providerId: createdProvider || undefined,
          modelId: createdModel || undefined,
          optionValues: sessionOptionValues(created, createdProvider, createdModel),
          modeId: agentModeByProviderRef.current[createdProvider] || undefined,
        });
        reply(true, { session: metadata(created), feishu });
        return;
      }
      if (action === "update") {
        const id = argText("id");
        const title = argText("title");
        if (!id) {
          reply(false, undefined, "session id is required");
          return;
        }
        if (!title) {
          reply(false, undefined, "title is required");
          return;
        }
        const session = sessionsRef.current.find((item) => item.id === id);
        if (!session) {
          reply(false, undefined, `session not found: ${id}`);
          return;
        }
        if (session.feishuMain || session.id === "feishu-main") {
          reply(false, undefined, "the Feishu main session is read-only");
          return;
        }
        cancelTitleJob(id);
        const updatedAt = new Date().toISOString();
        const next = sessionsRef.current.map((item) =>
          item.id === id ? { ...item, title, titleManual: true, updatedAt } : item,
        );
        sessionsRef.current = next;
        setSessions(next);
        const updated = next.find((item) => item.id === id);
        reply(true, { session: updated ? metadata(updated) : { id, title, updatedAt } });
        return;
      }
      if (action === "delete") {
        const id = argText("id");
        if (!id) {
          reply(false, undefined, "session id is required");
          return;
        }
        const session = sessionsRef.current.find((item) => item.id === id);
        if (!session) {
          reply(false, undefined, `session not found: ${id}`);
          return;
        }
        if (session.feishuMain || session.id === "feishu-main") {
          reply(false, undefined, "the Feishu main session is read-only");
          return;
        }
        deleteSession(id);
        reply(true, { deleted: id });
        return;
      }
      reply(false, undefined, `unknown session action: ${action}`);
    } catch (err) {
      reply(false, undefined, err instanceof Error ? err.message : String(err));
    }
  };
  sessionCommandHandlerRef.current = handleSessionCommand;

  const pinSession = (id: string) => {
    if (sessionsRef.current.find((item) => item.id === id)?.feishuMain) return;
    patchSession(id, (session) =>
      session.archivedAt
        ? session
        : {
            ...session,
            pinnedAt: session.pinnedAt ? undefined : new Date().toISOString(),
          },
    );
  };

  const sessionBusy = (id: string) => runningIdsRef.current.has(id);

  const forkFromMessage = (messageId: string) => {
    const source = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    if (!source) return;
    const index = source.messages.findIndex((message) => message.id === messageId);
    if (index < 0) return;
    const sliced = source.messages.slice(0, index + 1).map((message) => ({
      ...message,
      content: message.content.map((part) => ({ ...part })),
    }));
    const atTip = index === source.messages.length - 1;
    const created = emptySession({
      parentId: source.id,
      forkedFromMessageId: messageId,
      providerId: source.providerId || selectedProviderRef.current,
      agentOptionByModel: cloneOptionMemory(source.agentOptionByModel),
      messages: sliced,
      title: source.title,
      titleManual: source.titleManual,
      pendingForkContext: source.feishuMain || !atTip ? buildForkContext(sliced) : undefined,
    });
    setSessions((current) => [
      ...current.filter((session) => session.feishuMain),
      created,
      ...current.filter((session) => !session.feishuMain),
    ]);
    setSelectedId(created.id);
    setActiveTab("sessions");
    if (statusRef.current !== "ready") return;
    if (atTip && source.acpSessionId) {
      requestSession("fork", created.id, source.acpSessionId);
    } else {
      requestSession("new", created.id);
    }
  };

  const resetReplayState = (source: Session) => {
    const retired = [...new Set([...(source.retiredAcpIds ?? []), ...Object.values(source.acpByProvider ?? {}), ...(source.acpSessionId ? [source.acpSessionId] : [])])];
    streamBatchRef.current.delete(source.id);
    turnBindingsRef.current.delete(source.id);
    bindRegistry.current.dropLocal(source.id);
    pendingRegen.current.delete(source.id);
    pendingForkContextRef.current.delete(source.id);
    clearHitl(source.id);
    clearSteerAwaitingRef.current(source.id);
    if (queuesRef.current[source.id]) setSessionQueue(source.id, []);
    setContextUsageBySession((current) => {const next={...current};delete next[source.id];return next;});
    setFeishuInteractions((current) => Object.fromEntries(Object.entries(current).filter(([,item]) => item.sessionId !== source.id)));
    return retired;
  };

  const startReplayTurn = (source: Session, userIndex: number, user: ChatMessage) => {
    const retiredAcpIds = resetReplayState(source);
    user = {...user, id:crypto.randomUUID(), createdAt:new Date()};
    const kept = [...source.messages.slice(0, userIndex), user];
    const prior = source.messages.slice(0, userIndex);
    const clearsAutomaticTitle = userIndex === 0 && !source.titleManual;
    if (clearsAutomaticTitle) cancelTitleJob(source.id);
    setReplaySeq((value) => value + 1);
    pendingRegen.current.set(source.id, {
      text: textOf(user.content),
      attachments: user.attachments ?? [],
      context: prior.length > 0 ? buildForkContext(prior) : undefined,
      messageId: user.id,
    });
    const updated: Session = {
      ...source, acpSessionId:undefined, acpByProvider:undefined, retiredAcpIds, messages:kept, todos:[], artifacts:[], pendingForkContext:undefined,
    };
    sessionsRef.current=sessionsRef.current.map((s)=>s.id===source.id?updated:s);
    patchSession(source.id, (session) => ({
      ...session,
      acpSessionId: undefined,
      acpByProvider: undefined,
      retiredAcpIds,
      artifacts: [],
      pendingForkContext: undefined,
      messages: kept,
      todos: [],
      title: clearsAutomaticTitle ? "" : session.title,
      updatedAt: new Date().toISOString(),
    }));
    clearHitl(source.id);
    if (statusRef.current !== "ready") {
      pendingRegen.current.delete(source.id);
      setError(t(localeRef.current, "offlineSend"));
      setStatus("error");
      return;
    }
    appliedModelRef.current = "";
    beginTurn(source.id);
    setError(undefined);
    requestSession("new", source.id);
  };

  const replayFeishuMainTurn = async (source: Session, userIndex: number, replacement: ChatMessage) => {
    const prior = source.messages.slice(0, userIndex);
    const user = {...replacement, id: crypto.randomUUID(), createdAt: new Date()};
    const retiredAcpIds=resetReplayState(source);
    const updated = {...source, messages:[...prior,user], acpSessionId:undefined, acpByProvider:undefined, retiredAcpIds, todos:[], artifacts:[], updatedAt:new Date().toISOString()};
    sessionsRef.current=sessionsRef.current.map((s) => s.id===source.id ? updated : s);
    setSessions(sessionsRef.current);
    setReplaySeq((value) => value+1);
    pendingResetSessionsRef.current.add(source.id);
    try {
      await sendDaemonTurn(source, user, true, prior);
    } catch (error) {
      sessionsRef.current=sessionsRef.current.map((s)=>s.id===source.id?source:s);setSessions(sessionsRef.current);
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      pendingResetSessionsRef.current.delete(source.id);
    }
  };

  const regenerateFromMessage = (messageId: string) => {
    if (sessionBusy(selectedIdRef.current)) return;
    const source = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    if (!source) return;
    const assistantIndex = source.messages.findIndex((message) => message.id === messageId);
    if (assistantIndex < 0 || source.messages[assistantIndex]?.role !== "assistant") return;
    let userIndex = -1;
    for (let index = assistantIndex - 1; index >= 0; index -= 1) {
      if (source.messages[index].role === "user") {
        userIndex = index;
        break;
      }
    }
    if (userIndex < 0) return;
    if (daemonSession(source)) {
      void replayFeishuMainTurn(source, userIndex, source.messages[userIndex]);
      return;
    }
    startReplayTurn(source, userIndex, source.messages[userIndex]);
  };

  const reviseFromMessage = (messageId: string, text: string, attachments: AttachmentItem[]) => {
    if (sessionBusy(selectedIdRef.current)) return;
    const source = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    if (!source) return;
    const userIndex = source.messages.findIndex((message) => message.id === messageId);
    if (userIndex < 0 || source.messages[userIndex]?.role !== "user") return;
    const previous = source.messages[userIndex];
    const replacement: ChatMessage = {
      ...previous,
      content: [{ type: "text", text }],
      attachments: attachments.length > 0 ? attachments : undefined,
    };
    if (daemonSession(source)) {
      void replayFeishuMainTurn(source, userIndex, replacement);
      return;
    }
    startReplayTurn(source, userIndex, replacement);
  };

  const restoreCheckpointFromMessage = (messageId: string) => {
    const source = sessionsRef.current.find((item) => item.id === selectedIdRef.current);
    if (!source) return false;
    const target = checkpointRestoreTarget(source.messages, messageId);
    if (!target) return false;
    const { prior } = target;
    if (daemonSession(source)) {
      const retiredAcpIds=resetReplayState(source);
      const updated={...source,messages:prior,acpSessionId:undefined,acpByProvider:undefined,retiredAcpIds,todos:[],artifacts:[]};
      sessionsRef.current=sessionsRef.current.map((s)=>s.id===source.id?updated:s);setSessions(sessionsRef.current);
      pendingResetSessionsRef.current.add(source.id);
      void connectorCommand("feishu.panelPrompt",{sessionId:source.id,reset:true,revision:source.historyRevision ?? 0,history:daemonHistory(prior)}).then((result)=>{const revision=(result as {revision?: number}|undefined)?.revision; if (revision != null) setSessionRevision(source.id, revision);}).catch((error)=>{sessionsRef.current=sessionsRef.current.map((s)=>s.id===source.id?source:s);setSessions(sessionsRef.current);setError(String(error));}).finally(()=>{pendingResetSessionsRef.current.delete(source.id);});
      return true;
    }
    const retiredAcpIds=resetReplayState(source);
    const wasRunning = runningIdsRef.current.has(source.id);
    if (wasRunning) {
      const acpId = boundAcpId(source, selectedProviderRef.current) ?? source.acpSessionId;
      if (acpId) sendRef.current({ type: "cancel", sessionId: acpId });
      finishTurn(source.id);
    }
    clearHitl(source.id);
    settleCardsForSession(source.id);
    if (queuesRef.current[source.id]) setSessionQueue(source.id, []);
    if (editingQueueRef.current?.sessionId === source.id) editingQueueRef.current = null;
    bindRegistry.current.dropLocal(source.id);
    pendingRegen.current.delete(source.id);
    const clearsAutomaticTitle = prior.length === 0 && !source.titleManual;
    if (clearsAutomaticTitle) cancelTitleJob(source.id);
    setReplaySeq((value) => value + 1);
    patchSession(source.id, (session) => ({
      ...session,
      acpSessionId: undefined,
      retiredAcpIds,
      acpByProvider: undefined,
      pendingForkContext: prior.length > 0 ? buildForkContext(prior) : undefined,
      messages: prior,
      todos: [],
      title: prior.length === 0 && !session.titleManual ? "" : session.title,
      updatedAt: new Date().toISOString(),
    }));
    if (statusRef.current === "ready") {
      appliedModelRef.current = "";
      requestSession("new", source.id);
    }
    return true;
  };

  // 「检查更新」的可见结果：checking → 有新版本直接开模态窗；没有则短暂亮「暂无新版本」，
  // 等不到 Host 回话（离线 / 桥接没起来）亮「检查失败」。后两者 1.5s 后回原样。
  // 只用稳定的 setter 与 ref，所以消息处理那边拿旧闭包调用也不会读到过期值。
  const flashCheckState = (state: "current" | "failed") => {
    setCheckState(state);
    window.clearTimeout(checkResetRef.current);
    checkResetRef.current = window.setTimeout(() => setCheckState("idle"), CHECK_FEEDBACK_MS);
  };

  const persistReleasePopupAt = (at: number) => {
    releasePopupAtRef.current = at;
    try {
      void Promise.resolve(chrome.storage.local.set({ [RELEASE_POPUP_KEY]: at })).catch(() => undefined);
    } catch {
      // Storage unavailable (unit/preview contexts): the in-memory throttle still applies.
    }
  };

  const openReleaseDialog = (bypassThrottle: boolean) => {
    if (updateOpenRef.current) return;
    const now = Date.now();
    if (!bypassThrottle && !canAutoPopupRelease(releasePopupAtRef.current, now)) return;
    persistReleasePopupAt(now);
    updateOpenRef.current = true;
    setUpdateOpen(true);
  };

  const autoAnnounceRelease = (next: { version: string; latest: string }) => {
    if (!releasePopupReadyRef.current) {
      pendingReleaseAnnounceRef.current = next;
      return;
    }
    if (!(isNewer(next.latest, EXTENSION_VERSION) || isNewer(next.latest, next.version))) return;
    openReleaseDialog(false);
  };

  const requestSettingsReleaseCheck = () => {
    const current = settingsCheckRef.current;
    if (current) window.clearTimeout(current.timer);
    const requestId = crypto.randomUUID();
    const timer = window.setTimeout(() => {
      if (settingsCheckRef.current?.requestId === requestId) settingsCheckRef.current = undefined;
    }, CHECK_WATCHDOG_MS);
    settingsCheckRef.current = { requestId, timer };
    sendRef.current({ type: "release.check", announce: true, requestId });
  };

  const runCheckUpdate = () => {
    if (checkPendingRef.current) return;
    checkPendingRef.current = true;
    const requestId = crypto.randomUUID();
    manualCheckIdRef.current = requestId;
    setCheckState("checking");
    sendRef.current({ type: "release.check", requestId });
    window.clearTimeout(checkWatchdogRef.current);
    checkWatchdogRef.current = window.setTimeout(() => {
      if (!checkPendingRef.current) return;
      checkPendingRef.current = false;
      manualCheckIdRef.current = undefined;
      flashCheckState("failed");
    }, CHECK_WATCHDOG_MS);
  };

  if (!hydrated || !selected) {
    return <div className="h-full bg-[var(--surface)]" />;
  }
  const selectableAgents = enabledAgents(agents);
  const tutorialAgent = tutorialAgentId ? agents.find((agent) => agent.id === tutorialAgentId) : undefined;

  // 版本信息只算一次：设置页、更新模态窗与导航栏更新徽标都用它。
  // 三行同口径：不带 tag 的 v 前缀（version.ts 的 displayVersion）。
  // Tab control for the selected conversation: the SW keys holders by ACP session id.
  const selectedAcpId = selected
    ? turnBindingsRef.current.get(selected.id)?.acpId ||
      boundAcpId(selected, selected.providerId || selectedProviderId)
    : undefined;
  const controlSessionKeys = new Set([selected.id, selectedAcpId].filter((id): id is string => Boolean(id)));
  const myControlTabs =
    controlSessions.find((item) => controlSessionKeys.has(item.sessionId))?.tabs ?? [];
  // A borrow request is about a tab, not about a chat: show it whichever conversation
  // is on screen, so an ask from another session cannot sit unseen.
  const visibleBorrowRequest = borrowRequest;
  // 接手卡 / 表单卡属于**某一条会话**：只在该会话被选中时显示。卡片留在 SW 缓存里，
  // 切回那条会话还能看到；但一张后台会话的卡不能跳到前台会话里，那会让用户以为
  // 当前这条会话在等他做登录之类的事（真实报过）。没有 sessionId 的旧消息才按当前
  // 会话兜底显示。
  const visibleTakeover =
    takeover && cardBelongsToSession(selected, takeover.sessionId) ? takeover : undefined;
  const visibleFormRequest =
    formRequest && cardBelongsToSession(selected, formRequest.sessionId) ? formRequest : undefined;

  const versionInfo = {
    extension: displayVersion(EXTENSION_VERSION) ?? EXTENSION_VERSION,
    bridge: bridgeVersion ?? displayVersion(release?.version),
    latest: displayVersion(release?.latest),
  };
  const updateAvailable =
    isNewer(release?.latest, EXTENSION_VERSION) || isNewer(release?.latest, release?.version);

  const retryAgents = () => {
    autoConnectTriedRef.current.clear();
    installConnectAttemptedRef.current.clear();
    setSawAgents(false);
    setAgents([]);
    sendRef.current({ type: "agents.detect" });
    reconnectRef.current();
  };

  const retryConnection = () => {
    bindRegistry.current.clear();
    pendingRegen.current.clear();
    pendingConnectRef.current = "";
    connectedProviderRef.current = "";
    autoConnectTriedRef.current.clear();
    installConnectAttemptedRef.current.clear();
    pendingConnectViaRef.current = "user";
    setStatus("starting");
    setSawAgents(false);
    setAgents([]);
    setError(t(locale, "reconnecting"));
    reconnectRef.current();
  };

  const toggleDrawerMode = () => {
    if (drawerPinned) {
      setDrawerPinned(false);
      return;
    }
    setDrawerPinned(true);
    closeSessionDrawer();
  };

  const openExternalUrl = (url: string) => {
    if (!url) return;
    try {
      const tabs = (chrome as unknown as { tabs?: { create?: (props: { url: string }) => Promise<unknown> } }).tabs;
      if (tabs?.create) {
        void tabs.create({ url });
        return;
      }
    } catch {
      // fall through to window.open
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };


  const replyFeishuInteraction = async (item: FeishuInteraction, action: string, optionId?: string, form?: Record<string, string[]>) => {
    if (item.resolved || replyingInteractions.has(item.id)) return;
    setReplyingInteractions((current) => new Set(current).add(item.id));
    try {
      const states = await connectorCommand("feishu.interactionReply", { id: item.id, sessionId: item.sessionId, action, optionId, form });
      setFeishuInteractions((current) => mergeInteractions(current, states));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setReplyingInteractions((current) => { const next = new Set(current); next.delete(item.id); return next; });
    }
  };
  const pendingInteraction = pendingInteractionForSession(feishuInteractions, selected.id);
  const feishuInteractionCards = pendingInteraction ? [pendingInteraction] : [];

  const selectedBinding = connectorsData?.feishu.bindings.find((item) => item.sessionId === selected.id);

  const markFeishuCreating = (sessionId: string, busy: boolean) => {
    const next = new Set(feishuCreatingRef.current);
    if (busy) next.add(sessionId);
    else next.delete(sessionId);
    feishuCreatingRef.current = next;
    setFeishuCreatingIds(next);
  };

  const handleFeishuChat = async (sessionId: string) => {
    const connectors = connectorsDataRef.current;
    const session = sessionsRef.current.find((item) => item.id === sessionId);
    if (!session || !connectors?.feishu.enabled) return;
    if (session.feishuMain) {
      const mainChatId = connectors.feishu.state?.mainChatId?.trim();
      if (!mainChatId) {
        setError(t(localeRef.current, "connectorsFeishuUnavailable"));
        return;
      }
      openExternalUrl(
        `https://applink.feishu.cn/client/chat/open?openChatId=${encodeURIComponent(mainChatId)}`,
      );
      return;
    }
    if (feishuCreatingRef.current.has(sessionId)) return;
    const binding = connectors.feishu.bindings.find((item) => item.sessionId === sessionId);
    const groupName = session.title.trim() || t(localeRef.current, "untitled");
    const providerId = selectedProviderRef.current;
    const modelId = selectedModelRef.current;
    const acpSessionId = session.acpSessionId;
    markFeishuCreating(sessionId, true);
    setError(undefined);
    try {
      const data = (await connectorCommand("feishu.createGroup", {
        sessionId,
        title: groupName,
        cwd: "",
        providerId,
        modelId,
        acpSessionId,
        acpSessionProvider: providerId,
        origin: "session",
      })) as { appLink?: string; chatId?: string } | undefined;
      const url =
        data?.appLink ||
        (data?.chatId
          ? `https://applink.feishu.cn/client/chat/open?openChatId=${encodeURIComponent(data.chatId)}`
          : binding
            ? `https://applink.feishu.cn/client/chat/open?openChatId=${encodeURIComponent(binding.chatId)}`
            : "");
      sendRef.current({
        type: "session.config",
        localSessionId: sessionId,
        providerId: selectedProviderRef.current,
        modelId: selectedModelRef.current || undefined,
        optionValues: sessionOptionValues(session, selectedProviderRef.current, selectedModelRef.current),
        modeId: agentModeByProviderRef.current[selectedProviderRef.current] || undefined,
      });
      if (url) {
        openExternalUrl(url);
      } else {
        setError(t(localeRef.current, "connectorsGroupCreateFailed"));
      }
    } catch (err) {
      if (binding) {
        openExternalUrl(
          `https://applink.feishu.cn/client/chat/open?openChatId=${encodeURIComponent(binding.chatId)}`,
        );
      } else {
        setError(err instanceof Error ? err.message : t(localeRef.current, "connectorsGroupCreateFailed"));
      }
    } finally {
      markFeishuCreating(sessionId, false);
    }
  };

  const scanning = !sawAgents && status !== "idle" && status !== "ready" && status !== "connecting";
  const automationHistoryJob = automationHistoryId
    ? automation.crons.find((entry) => entry.id === automationHistoryId)
    : undefined;
  const inlineAutomationHistory = panelDetached && Boolean(automationHistoryJob);
  const automationHistoryHeader = inlineAutomationHistory && automationHistoryJob
    ? {
        title: `${automationText(locale).cronsTitle}${locale === "zh" ? "：" : ": "}${automationHistoryJob.name}`,
        backLabel: automationText(locale).back,
        onBack: () => setAutomationHistoryId(null),
      }
    : undefined;
  const openAutomationHistory = (id: string) => {
    setAutomationHistoryId(id);
    if (panelDetached) return;
    void chrome.tabs.create({
      url: chrome.runtime.getURL(`src/automation/index.html?${new URLSearchParams({ jobId: id }).toString()}`),
      active: true,
    });
  };

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Header
          locale={locale}
          tab={activeTab}
          status={status}
          error={error}
          progress={progress}
          sessionTitle={selected.feishuMain ? t(locale, "feishuMainTitle") : selected.title}
          count={
            activeTab === "crons"
              ? automation.crons.length
              : activeTab === "quicks"
                ? automation.quicks.length
                : activeTab === "agent"
                  ? agents.length
                  : activeTab === "connectors"
                    ? (connectorsData?.views.length ?? 0)
                    : activeTab === "feishuGroups"
                      ? (connectorsData?.feishu.bindings.length ?? 0)
                      : undefined
          }
          drawerPinned={drawerPinned}
          detailHeader={automationHistoryHeader}
          onRetry={retryConnection}
          onToggleDrawerMode={activeTab === "sessions" ? toggleDrawerMode : undefined}
        />
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {activeTab === "sessions" ? (
            <SessionDrawer
              variant={drawerPinned ? "sidebar" : "overlay"}
              open={drawerPinned || drawerOverlayOpen}
              locale={locale}
              width={drawerWidth}
              sessions={sessions}
              selectedId={selected.id}
              runningIds={runningIds}
              onWidth={resizeSessionDrawer}
              onSelect={switchSession}
              onRename={renameSession}
              onDelete={deleteSession}
              onPin={pinSession}
              onRestore={restoreArchivedSession}
              onNewSession={newSession}
              onClose={drawerPinned ? undefined : closeSessionDrawer}
              onHoverEnter={drawerPinned ? undefined : openSessionDrawer}
              onHoverLeave={drawerPinned ? undefined : closeSessionDrawerSoon}
            />
          ) : null}
          <div
            className="cs-main-pane flex min-h-0 min-w-0 flex-1 flex-col"
            data-drawer-pinned={activeTab === "sessions" && drawerPinned ? "true" : undefined}
            data-fullscreen-detail={inlineAutomationHistory ? "true" : undefined}
          >
          <div
            ref={mainColumnRef}
            className={`${activeTab === "sessions" ? "flex flex-col" : "hidden"} min-h-0 min-w-0 flex-1`}
          >
            <div className="min-h-0 flex-1">
            {status === "missing" ? (
              <BridgeSetup locale={locale} />
            ) : (
            <ChatPane
              locale={locale}
              hostReady={status === "ready"}
              sessionId={selected.id}
              replayKey={replaySeq}
              messages={selected.messages}
              contextUsage={contextUsageBySession[selected.id]}
              isRunning={runningIds.includes(selected.id)}
              pickingElement={pickingElement}
              models={models}
              modelId={selectedModelId}
              onRefreshModels={() => requestModelsRefresh("menu")}
              showModelPicker={status === "ready" && models.length > 0}
              agents={selectableAgents}
              selectedProviderId={selectedProviderId}
              onSelectAgent={pickAgent}
              connecting={status === "connecting"}
              progress={progress}
              onCancelConnect={cancelConnect}
              onSend={onSend}
              onRevise={reviseFromMessage}
              onCancel={onCancel}
              onFork={forkFromMessage}
              onRegenerate={regenerateFromMessage}
              onRestoreCheckpoint={restoreCheckpointFromMessage}
              feishuChat={
                activeTab === "sessions" && connectorsData?.feishu.enabled
                  ? {
                      label: t(locale, "connectorsOpenInFeishu"),
                      active: selected.feishuMain
                        ? Boolean(connectorsData?.feishu.state?.mainChatId)
                        : Boolean(selectedBinding),
                      busy: feishuCreatingIds.has(selected.id),
                      onChat: () => void handleFeishuChat(selectedIdRef.current),
                    }
                  : undefined
              }
              onPickAttachments={onPickAttachments}
              onPasteImages={onPasteImages}
              onUploadFiles={onUploadFiles}
              onPickElement={onPickElement}
              onCancelElementPick={onCancelElementPick}
              onPreviewImage={onPreviewImage}
              onModel={onModel}
              agentModes={agentModes}
              agentModeId={agentModeId}
              onAgentModeId={onAgentModeId}
              agentOptions={agentOptions}
              onAgentOption={onAgentOption}
              insertQuote={quoteInsert}
              onQuoteInserted={(id) => setQuoteInsert((current) => (current?.id === id ? undefined : current))}
              iconOnly={iconOnly}
              narrowModel={modelNarrow}
              flatActions={actionFlat}
              skills={skills}
              onRefreshSkills={() => sendRef.current({ type: "skills.refresh" })}
              quickCommands={automation.quicks}
              statePath={statePath}
              page={page}
              todos={selected.todos}
              artifacts={selected.artifacts ?? []}
              onRevealArtifact={(path) => sendRef.current({ type: "fs.reveal", path })}
              onOpenArtifactDir={(path) => sendRef.current({ type: "fs.openDir", path })}
              onPreviewArtifact={openArtifactPreview}
              canPreviewArtifact={canPreviewArtifact}
              notice={notice}
              onDismissNotice={() => setNotice(undefined)}
              queue={queues[selected.id] ?? []}
              steerAvailable={steerAvailable && !selected.feishuMain}
              onSteer={onSteer}
              onDeletePending={onDeletePending}
              control={
                <>
                  {visibleTakeover ? (
                    <TakeoverCard
                      locale={locale}
                      data={visibleTakeover}
                      onContinue={() => continueAfterTakeover(visibleTakeover)}
                      onLater={() => dismissTakeover(visibleTakeover)}
                    />
                  ) : null}
                  {visibleFormRequest ? (
                    <FormRequestCard
                      locale={locale}
                      data={visibleFormRequest}
                      onCancel={(requestId) => sendRef.current({ type: "form.cancel", requestId })}
                      onSubmit={(requestId, values) => sendRef.current({ type: "form.submit", requestId, values })}
                    />
                  ) : null}
                  <ControlBanner
                    locale={locale}
                    tabs={myControlTabs}
                  request={visibleBorrowRequest}
                  onRelease={() => {
                    for (const controlSessionId of controlSessionKeys) {
                      sendRef.current({ type: "control.release", sessionId: controlSessionId });
                    }
                  }}
                  onReleaseTab={(tabId) => sendRef.current({ type: "control.releaseTab", tabId })}
                  onFocusTab={(tabId) => sendRef.current({ type: "control.focusTab", tabId })}
                    onGrant={(requestId, allow) => {
                      const request = visibleBorrowRequest;
                      sendRef.current({ type: "control.grant", requestId, allow });
                      setBorrowRequest(undefined);
                      if (request) continueAfterBorrow(request, allow);
                    }}
                  />
                </>
              }
              onEnqueue={onEnqueue}
              onUpdateQueued={onUpdateQueued}
              onDeleteQueued={onDeleteQueued}
              onSendQueuedNow={onSendQueuedNow}
              onEditingQueued={onEditingQueued}
              onMoveQueued={onMoveQueued}
              hitl={
                <>
                {feishuInteractionCards.map((item) => (
                  <div key={item.id} aria-busy={replyingInteractions.has(item.id)} className={replyingInteractions.has(item.id) ? "pointer-events-none opacity-60" : ""}>
                    <PermissionBar locale={locale}
                      permission={item.kind === "permission" ? { id: 0, title: item.intro || item.title, options: (item.options ?? []).map((option) => ({ optionId: option.ID, name: option.Label, kind: option.Kind || "allow_once" })) } : undefined}
                      question={item.kind === "ask_question" ? { id: 0, title: item.title, questions: (item.questions ?? []).map((q) => ({ id: q.ID, prompt: q.Prompt, allowMultiple: q.AllowMultiple, options: q.Options.map((o) => ({ id: o.ID, label: o.Label })) })) } : undefined}
                      plan={item.kind === "plan" ? { id: 0, name: item.title, overview: item.intro, plan: item.plan ?? "" } : undefined}
                      onPermission={(optionId) => void replyFeishuInteraction(item, "select", optionId)}
                      onQuestion={(answers) => {
                        const form: Record<string, string[]> = {};
                        for (const [index, q] of (item.questions ?? []).entries()) form[`q_${index}`] = answers.find((a) => a.questionId === q.ID)?.selectedOptionIds ?? [];
                        void replyFeishuInteraction(item, "submit", undefined, form);
                      }}
                      onPlan={(accepted) => void replyFeishuInteraction(item, accepted ? "accept" : "reject")}
                    />
                    <button type="button" onClick={() => void replyFeishuInteraction(item, "cancel")} className="mb-2 rounded-md cs-edge  px-2.5 py-1 text-[12px] text-[var(--muted)]">{t(locale, "connectorsCancel")}</button>
                  </div>
                ))}
                <PermissionBar
                  locale={locale}
                  permission={permissions[selected.id]}
                  question={questions[selected.id]}
                  plan={plans[selected.id]}
                  onPermission={(optionId) => {
                    const current = permissions[selected.id];
                    if (!current) return;
                    sendRef.current({
                      type: "permission.reply",
                      id: current.id,
                      outcome: { outcome: "selected", optionId },
                    });
                    setPermissions((items) => {
                      const next = { ...items };
                      delete next[selected.id];
                      return next;
                    });
                  }}
                  onQuestion={(answers) => {
                    const current = questions[selected.id];
                    if (!current) return;
                    sendRef.current({
                      type: "cursor.reply",
                      id: current.id,
                      result: { outcome: { outcome: "answered", answers } },
                    });
                    setQuestions((items) => {
                      const next = { ...items };
                      delete next[selected.id];
                      return next;
                    });
                  }}
                  page={page}
                  onPlan={(accepted) => {
                    const current = plans[selected.id];
                    if (!current) return;
                    sendRef.current({
                      type: "cursor.reply",
                      id: current.id,
                      result: accepted
                        ? { outcome: { outcome: "accepted" } }
                        : { outcome: { outcome: "rejected", reason: "User rejected the plan" } },
                    });
                    setPlans((items) => {
                      const next = { ...items };
                      delete next[selected.id];
                      return next;
                    });
                  }}
                />
                </>
              }
            />
            )}
            </div>
          </div>
          {activeTab === "connectors" ? (
            <ConnectorsPage
              locale={locale}
              data={connectorsData}
              hostReady={status === "ready" || status === "idle" || status === "starting"}
              onCommand={connectorCommand}
              onOpenUrl={openExternalUrl}
              onAgentSetup={startConnectorSetup}
            />
          ) : null}
          {activeTab === "feishuGroups" && feishuGroupsAvailable ? (
            <FeishuGroupsPage
              locale={locale}
              data={connectorsData}
              hostReady={status === "ready" || status === "idle" || status === "starting"}
              onCommand={connectorCommand}
              onOpenUrl={openExternalUrl}
            />
          ) : null}
          {activeTab === "agent" ? (
            status === "missing" ? (
              <BridgeSetup locale={locale} />
            ) : (
              <AgentPage
                locale={locale}
                status={status}
                agents={agents}
                selectedId={selectedProviderId}
                error={error}
                scanning={scanning}
                installingAgentId={agentInstall?.helperId ? agentInstall.targetId : undefined}
                onToggleAgent={toggleAgentEnabled}
                onInstallAgent={startAgentInstall}
                onOpenTutorial={openAgentTutorial}
                onRetry={retryAgents}
              />
            )
          ) : null}
          {activeTab === "crons" ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {inlineAutomationHistory && automationHistoryJob ? (
                <CronHistoryPage
                  key={automationHistoryJob.id}
                  locale={locale}
                  job={automationHistoryJob}
                  request={requestAutomation}
                />
              ) : (
                <CronListPage
                  locale={locale}
                  crons={automation.crons}
                  hostReady={status === "ready" || status === "idle"}
                  request={requestAutomation}
                  selectedId={automationHistoryId ?? undefined}
                  onNew={() => setAutomationDialog({ kind: "cron" })}
                  onEdit={(id) => setAutomationDialog({ kind: "cron", id })}
                  onOpen={openAutomationHistory}
                />
              )}
            </div>
          ) : null}
          {activeTab === "quicks" ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <QuickListPage
                locale={locale}
                quicks={automation.quicks}
                hostReady={status === "ready" || status === "idle"}
                request={requestAutomation}
                onNew={() => setAutomationDialog({ kind: "quick" })}
                onOpen={(id) => setAutomationDialog({ kind: "quick", id })}
              />
            </div>
          ) : null}
          {activeTab === "settings" ? (
            <SettingsPage
              locale={locale}
              theme={theme}
              onTheme={(next) => {
                applyThemePreference(next);
                setTheme(next);
              }}
              onLocale={(next) => {
                applyLocale(next);
                setLocale(next);
              }}
              versions={versionInfo}
              checkState={checkState}
              onCheckUpdate={runCheckUpdate}
              onShowUninstall={() => setUninstallOpen(true)}
              systemPermissions={systemPermissions}
              permissionsLoading={permissionsLoading}
              permissionsConnecting={status === "starting" || status === "connecting"}
              onRefreshPermissions={refreshSystemPermissions}
              onOpenPermissions={openSystemPermissions}
            />
          ) : null}
          </div>
          {activeTab === "sessions" && !drawerPinned && !drawerOverlayOpen ? (
            <button
              type="button"
              aria-label={t(locale, "expandSessions")}
              title={t(locale, "expandSessions")}
              onPointerEnter={openSessionDrawer}
              onFocus={openSessionDrawer}
              className="group absolute left-0 top-1/2 z-20 flex h-16 w-4 -translate-y-1/2 items-center justify-center rounded-r-md cs-edge-trb bg-[var(--panel)] text-[var(--muted)] shadow-sm transition-colors hover:bg-[var(--hover)] active:bg-[var(--hover-strong)] hover:text-[var(--brass)] focus:outline-none focus-visible:[--cs-edge-color:var(--brass)] focus-visible:text-[var(--brass)]"
            >
              <ChevronRight size={12} />
            </button>
          ) : null}
        </div>
      </div>
      {inlineAutomationHistory ? null : (
        <NavRail
          locale={locale}
          activeTab={activeTab}
          updateAvailable={updateAvailable}
          cronsUnseen={automation.hasUnseenRuns}
          sessionsUnseen={sessionsUnseen}
          detached={panelDetached}
          onToggleDetached={togglePanelWindow}
          showFeishuGroups={feishuGroupsAvailable}
          onSelect={(next) => {
            if (next === "settings" && activeTab === "settings") requestSettingsReleaseCheck();
            if (next !== "crons" || activeTab === "crons") setAutomationHistoryId(null);
            setActiveTab(next);
          }}
        />
      )}
      {pickingElement ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[var(--overlay)] px-5 backdrop-blur-md">
          <div className="flex max-w-[17rem] flex-col items-center gap-2.5 rounded-2xl cs-edge  bg-[var(--panel)]/92 px-5 py-4 text-center shadow-2xl">
            <MousePointer2 size={26} className="text-[var(--brass)]" />
            <p className="text-[13px] leading-relaxed text-[var(--text)]">{t(locale, "pickHint")}</p>
            <p className="text-[11px] text-[var(--muted)]">{t(locale, "pickHintDetail")}</p>
          </div>
        </div>
      ) : null}
      {updateOpen ? (
        <UpdateDialog
          locale={locale}
          versions={versionInfo}
          onClose={() => {
            updateOpenRef.current = false;
            setUpdateOpen(false);
          }}
        />
      ) : null}
      {uninstallOpen ? (
        <UninstallDialog locale={locale} onClose={() => setUninstallOpen(false)} />
      ) : null}
      {agentNoticeOpen ? (
        <AgentNoticeModal
          locale={locale}
          onAction={() => {
            setAgentNoticeOpen(false);
            fromFirstRunAgentFlowRef.current = true;
            setActiveTab("agent");
          }}
          onLater={() => setAgentNoticeOpen(false)}
        />
      ) : null}
      {tutorialAgent ? (
        <AgentTutorialModal
          locale={locale}
          agent={tutorialAgent}
          onOpenDocs={openExternalUrl}
          onRecheck={recheckAgentInstall}
          onClose={closeAgentTutorial}
        />
      ) : null}
      {pendingAgentSwitch ? (
        <ConfirmDialog
          locale={locale}
          title={t(locale, "agentGuideSwitchTitle")}
          message={t(locale, "agentGuideSwitchMessage").replace("{name}", pendingAgentSwitch.targetName)}
          cancelLabel={t(locale, "agentGuideKeep")}
          confirmLabel={t(locale, "agentGuideSwitchAction")}
          onCancel={() => setPendingAgentSwitch(null)}
          onConfirm={() => {
            const pending = pendingAgentSwitch;
            setPendingAgentSwitch(null);
            switchSessionAgentById(pending.sessionId, pending.targetId);
          }}
        />
      ) : null}
      <AutomationModal
        locale={locale}
        automation={automation}
        meta={{
          ...automationMeta,
          agents: selectableAgents,
          modelByProvider: selectedModelByProvider,
          recent: {
            providerId: selectedProviderId,
            modelId: selectedModelId || (selectedProviderId ? selectedModelByProvider[selectedProviderId] || "" : ""),
          },
          feishuEnabled: connectorsData?.feishu.enabled === true,
          feishuGroups: (connectorsData?.feishu.bindings ?? []).map((binding) => ({
            chatId: binding.chatId,
            name: binding.name || binding.chatId,
          })),
        }}
        dialog={automationDialog}
        onClose={() => setAutomationDialog(null)}
        request={requestAutomation}
      />
    </div>
  );
}

/** Host workspace is `~/.opensider/workspace`; the session file sits next to that directory. */
function uiStatePath(workspace: string): string {
  const trimmed = workspace.trim().replace(/[\\/]+$/, "");
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (slash <= 0) return "~/.opensider/ui-state.json";
  return `${trimmed.slice(0, slash)}/ui-state.json`;
}

function todoPlanKey(item: TodoItem): string {
  return `${item.id}\0${item.content}`;
}

function applyTodos(current: TodoItem[], incoming: TodoItem[], merge: boolean): TodoItem[] {
  if (!merge || current.length === 0) return incoming;
  const currentKeys = new Set(current.map(todoPlanKey));
  if (incoming.some((item) => !currentKeys.has(todoPlanKey(item)))) return incoming;
  const map = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()];
}
