import type { AgentInfo, AgentModeOption, AgentModel, AgentOption, AgentProgress, AttachmentItem, AutomationQuickCommand, ContextUsage as ContextUsageValue, CurrentPage, FsPickMode, SkillItem } from "@shared";
import { ArrowDown, AtSign, Bot, BrainCircuit, Check, ChevronDown, ChevronRight, Copy, Clock3, File, FileDown, Folder, FolderPen, GitFork, Hash, Lightbulb, LoaderCircle, MousePointer2, Paperclip, Plus, RefreshCw, RotateCcw, Send, Shield, Slash, Square, Trash2, TriangleAlert, Unlock, X, Zap } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ChatMessage, ChatPart, TodoItem } from "../chat-types";
import { useComposerHistory } from "../composer-history";
import { COMPOSER_ICON_PX, MODEL_MENU_MAX_PX, MODEL_MENU_SAFE_PX, MODEL_NARROW_MAX_PX } from "../layout";
import { AgentOptionSelect } from "./AgentOptionSelect";
import type { Locale } from "../i18n";
import { t } from "../i18n";
import { closeAtMenuLock, installAtMenuGuard, openAtMenuLock, shouldBlockSubmit } from "../at-menu-lock";
import { composerHasContent, displayMentionText, stripAttachmentMentions } from "../mentions";
import { buildHandoffPrompt, handoffCutoff } from "../handoff";
import { groupModelsByPrefix, modelGroupLabel, modelShortName } from "../model-groups";
import { STICKY_PX, useThreadFollow } from "../thread-follow";
import { toolFinished } from "../tool-status";
import { lastSettled, nextStage, shouldShowAwaitingStage, stageVisible, type StageState } from "../turn-stage";
import {
  composerCarryMatches,
  decodeComposerCarry,
  encodeComposerCarry,
  mergeAttachmentItems,
  type ComposerCarry,
} from "../composer-clipboard";
import {
  MAX_DROP_FILES,
  collectDrop,
  emptySkips,
  isTooLarge,
  walkEntry,
  type DropPlan,
  type DroppedFile,
} from "../file-drop";
import { stripEnvPrompt, textOf, type AgentMode } from "../persist";
import { readComposerDraft, writeComposerDraft } from "../composer-draft";
import { detectDesktopOs } from "../platform";
import { isPanelWindow } from "../panel-host";
import { useRipple } from "../useRipple";
import type { QueuedMessage } from "../queued-message";
import { AttachMenu } from "./AttachMenu";
import { AgentModeSelect } from "./AgentModeSelect";
import { AgentSelect } from "./AgentSelect";
import { SendModeSelect } from "./SendModeSelect";
import { AtMenu } from "./AtMenu";
import { automationText } from "../automation-copy";
import { ComposerActionsMenu, type ComposerAction } from "./ComposerActionsMenu";
import { QuickMenu } from "./QuickMenu";
import { SlashMenu } from "./SlashMenu";
import { ComposerEditor, type ComposerHandle } from "./ComposerEditor";
import { ConfirmDialog } from "./ConfirmDialog";
import { ContinueDialog } from "./ContinueDialog";
import { IconButton } from "./IconButton";
import { FeishuIcon } from "./brand-icons";
import { FeishuChatButton } from "./FeishuChatButton";
import { kindIcon, UserRichText } from "./MentionChip";
import { Markdown } from "./Markdown";
import { ImagePreview } from "./ImagePreview";
import { QueuedMessageList } from "./QueuedMessageList";
import { RippleButton } from "./RippleButton";
import { TextFold } from "./TextFold";
import { OverlayScrollbar } from "./OverlayScrollbar";
import { hasThreadNav } from "../thread-nav";
import { ThreadNav } from "./ThreadNav";
import { ArtifactList } from "./ArtifactList";
import { TodoList } from "./TodoList";
import { ToolCard } from "./ToolCard";
import { ContextMenu } from "./ContextMenu";
import { ContextUsage } from "./ContextUsage";
import { progressPercent, progressText } from "../progress-label";

/** Where the "copy/cut carried the attachments" payload waits for its paste. */
const COMPOSER_CARRY_KEY = "opensiderComposerCarry";

export function ChatPane({
  locale,
  hostReady,
  sessionId,
  replayKey,
  messages,
  isRunning,
  pickingElement,
  models,
  modelId,
  showModelPicker,
  onSend,
  onEnqueue,
  onDeletePending,
  onUpdateQueued,
  onDeleteQueued,
  onSendQueuedNow,
  onEditingQueued,
  onMoveQueued,
  onRevise,
  onCancel,
  onFork,
  onRegenerate,
  onRestoreCheckpoint,
  canPushFeishu,
  onPushFeishu,
  onPickAttachments,
  onPasteImages,
  onUploadFiles,
  onPickElement,
  onCancelElementPick,
  onPreviewImage,
  onModel,
  agentMode,
  onAgentMode,
  agentModes,
  agentModeId,
  onAgentModeId,
  iconOnly,
  narrowModel,
  flatActions,
  skills,
  onRefreshSkills,
  quickCommands,
  agentOptions,
  onAgentOption,
  insertQuote,
  onQuoteInserted,
  page,
  statePath,
  hitl,
  control,
  todos,
  artifacts,
  onRevealArtifact,
  onOpenArtifactDir,
  onPreviewArtifact,
  canPreviewArtifact,
  contextUsage,
  feishuChat,
  notice,
  onDismissNotice,
  queue,
  steerAvailable,
  onSteer,
  agents,
  selectedProviderId,
  onSelectAgent,
  connecting,
  progress,
  onCancelConnect,
}: {
  locale: Locale;
  hostReady: boolean;
  sessionId: string;
  /** Bumped when a resend/edit truncates the tail, so the height reserve releases. */
  replayKey?: number;
  messages: ChatMessage[];
  isRunning: boolean;
  pickingElement: boolean;
  models: AgentModel[];
  modelId: string;
  showModelPicker: boolean;
  hitl?: ReactNode;
  /** Tab-control banner / borrow-request card, stacked above the todo list. */
  control?: ReactNode;
  todos?: TodoItem[];
  artifacts?: AttachmentItem[];
  onRevealArtifact?: (path: string) => void;
  onOpenArtifactDir?: (path: string) => void;
  onPreviewArtifact?: (item: AttachmentItem) => void;
  canPreviewArtifact?: (item: AttachmentItem) => boolean;
  /** Agent 上报的上下文用量；没有就不画那个环。 */
  contextUsage?: ContextUsageValue;
  /** 本机检测到的 Agent 列表与当前选中的那家（工具行左侧的切换钮）。 */
  agents?: AgentInfo[];
  selectedProviderId?: string;
  onSelectAgent?: (id: string) => void;
  /**
   * Host 正在连接。底部那一行整行换成连接进度（不再显示发送方式 / 模式 / 权限），
   * 工具行里的 Agent 钮留在原位只置灰——两侧宽高都不变，输入框位置才不会抖。
   */
  connecting?: boolean;
  progress?: AgentProgress;
  onCancelConnect?: () => void;
  feishuChat?: { label: string; active?: boolean; busy?: boolean; onChat: () => void };
  /** Something the user just tried did not work (a drop, a paste, a stale bridge). */
  notice?: string;
  onDismissNotice?: () => void;
  queue: QueuedMessage[];
  steerAvailable: boolean;
  onSteer: (text: string, attachments: AttachmentItem[]) => void;
  onDeletePending: (messageId: string) => void;
  onSend: (text: string, attachments: AttachmentItem[]) => void;
  onEnqueue: (text: string, attachments: AttachmentItem[]) => void;
  onUpdateQueued: (id: string, text: string, attachments: AttachmentItem[]) => void;
  onDeleteQueued: (id: string) => void;
  onSendQueuedNow: (id: string) => void;
  onEditingQueued: (id?: string) => void;
  /** Reorder one queued message by `delta` (−1 up / +1 down). */
  onMoveQueued: (id: string, delta: -1 | 1) => void;
  onRevise: (messageId: string, text: string, attachments: AttachmentItem[]) => void;
  onCancel: () => void;
  onFork: (messageId: string) => void;
  onRegenerate: (messageId: string) => void;
  onRestoreCheckpoint: (messageId: string) => boolean;
  canPushFeishu?: boolean;
  onPushFeishu?: (messageId: string, markdown: string) => Promise<boolean>;
  onPickAttachments: (mode?: FsPickMode) => Promise<AttachmentItem[]>;
  onPasteImages: (files: File[]) => Promise<AttachmentItem[]>;
  onUploadFiles: (plan: DropPlan) => Promise<AttachmentItem[]>;
  onPickElement: () => Promise<AttachmentItem[]>;
  onCancelElementPick: () => void;
  onPreviewImage: (path: string) => Promise<string>;
  onModel: (modelId: string) => void;
  agentMode: AgentMode;
  onAgentMode: (mode: AgentMode) => void;
  /** 该 Agent 自己广告的会话模式（plan / build / ask…）；少于两项时控件不出现。 */
  agentModes?: AgentModeOption[];
  agentModeId?: string;
  onAgentModeId?: (modeId: string) => void;
  /** ≤448px：底部操作栏按钮收成纯图标（隐藏文案，tooltip 里给全）。 */
  iconOnly?: boolean;
  /** ≥600px：四个功能钮（附件 / 拾取 / @ / 斜杠）平铺；否则收成一个加号钮。 */
  flatActions?: boolean;
  /** 本机全局已装的 skill，斜杠探测菜单列的就是它（与连哪个 Agent 无关）。 */
  skills?: SkillItem[];
  /** 打开探测菜单前要一份最新列表（Host 侧有缓存，不会每次都真扫）。 */
  onRefreshSkills?: () => void;
  quickCommands?: AutomationQuickCommand[];
  /** ≤396px：模型下拉的最大宽度收到常值的 1/3（推理档位钮不设上限，见 AgentOptionSelect）。 */
  narrowModel?: boolean;
  /** 引擎广告的其它会话配置项（推理档位、模型开关…），没广告就是这家不支持。 */
  agentOptions?: AgentOption[];
  onAgentOption?: (configId: string, value: string) => void;
  /** 网页上点了「引用」：往输入框插一枚引文芯片（聚焦就插光标处，否则追加末尾）。 */
  insertQuote?: { id: string; text: string };
  onQuoteInserted?: (id: string) => void;
  page?: CurrentPage;
  /** Absolute path of `~/.opensider/ui-state.json`. */
  statePath?: string;
}) {
  // 引擎广告的其它配置项按类别分流：`thought_level` 是模型钮旁边的推理档位钮，
  // `model_config` 放进模型菜单里——工具栏这一行已经挤不下更多钮了。
  // 引文芯片：插入完就告诉 App 清掉，免得同一段文字被重复插入。
  useEffect(() => {
    if (!insertQuote) return;
    composerRef.current?.appendMention({ kind: "quote", text: insertQuote.text });
    onQuoteInserted?.(insertQuote.id);
    // 只看这一次请求的 id：同一段文字连点两次是两个 id，各插一次。
  }, [insertQuote?.id]);

  const thoughtLevel = (agentOptions ?? []).find((option) => option.category === "thought_level");
  const modelConfigOptions = (agentOptions ?? []).filter((option) => option.category === "model_config");
  const [draft, setDraft] = useState(() => readComposerDraft()?.text ?? "");
  const [attachments, setAttachments] = useState<AttachmentItem[]>(() => readComposerDraft()?.attachments ?? []);
  const [pickingFiles, setPickingFiles] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const paperclipRef = useRef<HTMLSpanElement>(null);
  const [savingPaste, setSavingPaste] = useState(false);
  const [dropping, setDropping] = useState(false);
  const carryRef = useRef<ComposerCarry | null>(null);
  const [editingId, setEditingId] = useState<string>();
  const [editingQueueId, setEditingQueueId] = useState<string>();
  const [stash, setStash] = useState<{ draft: string; attachments: AttachmentItem[] } | null>(null);
  const [atOpen, setAtOpen] = useState(false);
  const [atQuery, setAtQuery] = useState("");
  const composerRef = useRef<ComposerHandle>(null);
  const atButtonRef = useRef<HTMLSpanElement>(null);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState("");
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const quickButtonRef = useRef<HTMLSpanElement>(null);
  const [sendMode, setSendMode] = useState<"steer" | "queue">("steer");
  const slashButtonRef = useRef<HTMLSpanElement>(null);
  /** 工具栏的 `/` 钮打开菜单时不往输入框塞 `/`（塞了会把光标拽到最前），查询为 null 也不能关掉菜单。 */
  const [plusOpen, setPlusOpen] = useState(false);
  const plusButtonRef = useRef<HTMLSpanElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { tabs: historyTabs } = useComposerHistory();
  const threadEndRef = useRef<HTMLDivElement>(null);
  // While a turn runs the transcript is grow-only (see `AssistantMessage`), and the
  // browser itself pins a `column-reverse` pile to its bottom edge, so following needs no
  // per-frame work from us. This hook owns one rule — the moment the reader leaves the
  // bottom, nothing may pull them back — plus the three forced jumps (send, session
  // switch, the button).
  const stickToBottom = useThreadFollow(listRef, sessionId, messages.length > 0, replayKey);
  const [handoff, setHandoff] = useState<{ prompt: string } | null>(null);
  const editingRef = useRef<string | undefined>(undefined);
  const editingQueueRef = useRef<string | undefined>(undefined);
  const onEditingQueuedRef = useRef(onEditingQueued);
  const [preview, setPreview] = useState<{ name: string; path: string }>();
  /** 右键已上屏的用户消息：在光标处给一个「复制完整内容」的小菜单。 */
  const [messageMenu, setMessageMenu] = useState<{ x: number; y: number; message: ChatMessage } | null>(null);
  const [checkpointTarget, setCheckpointTarget] = useState<ChatMessage | null>(null);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  /** 连接未就绪时按下的那次发送：草稿按住，等 hostReady 再补跑一次 submit。 */
  const heldSubmitRef = useRef(false);
  const submitRef = useRef<() => void>(() => {});
  const startEditRef = useRef<(message: ChatMessage) => void>(() => {});
  const onStartEdit = useCallback((message: ChatMessage) => {
    startEditRef.current(message);
  }, []);
  editingRef.current = editingId;
  editingQueueRef.current = editingQueueId;
  onEditingQueuedRef.current = onEditingQueued;
  const label = (key: Parameters<typeof t>[1]) => t(locale, key);
  const canSend = Boolean(composerHasContent(draft) || attachments.length);

  useEffect(() => {
    writeComposerDraft(draft, attachments);
  }, [draft, attachments]);
  const locking = pickingFiles || pickingElement || savingPaste;
  const busy = locking;

  const mergeAttachments = (items: AttachmentItem[]) => {
    setAttachments((current) => mergeAttachmentItems(current, items));
  };

  /**
   * Copy/cut with the whole composer selected also carries the attachment bar, so a draft
   * can be moved to another session without re-uploading its files. The payload goes into
   * extension storage rather than the clipboard (Chromium drops custom clipboard flavours
   * and we must not leak markers into other apps); a later paste of exactly that text
   * restores it. Carrying is all this does: copy and cut both leave the bar alone, and cut
   * only loses the text because that is what the browser's own cut does.
   */
  const carryAttachments = () => {
    if (attachments.length === 0) return;
    const payload = encodeComposerCarry({ text: draft, attachments, at: Date.now() });
    carryRef.current = decodeComposerCarry(payload) ?? null;
    void chrome.storage.session.set({ [COMPOSER_CARRY_KEY]: payload }).catch(() => undefined);
  };

  /**
   * 复制一条已上屏的用户消息。带附件时把同样的 `{text, attachments}` 记进 carry：
   * 粘回输入框时正文和附件芯片一起还原，跟「全选输入框复制」是同一条通路。
   */
  const copyMessage = (message: ChatMessage) => {
    const text = stripEnvPrompt(textOf(message.content));
    const displayed = displayMentionText(text).trim();
    const items = message.attachments ?? [];
    // 只有附件没有正文的消息也要能粘：用附件名当正文，carry 里存同一份字符串。
    const body = displayed || items.map((item) => item.name).join("\n");
    void navigator.clipboard.writeText(body).catch(() => undefined);
    if (items.length > 0) {
      const payload = encodeComposerCarry({ text: body, attachments: items, at: Date.now() });
      carryRef.current = decodeComposerCarry(payload) ?? null;
      void chrome.storage.session.set({ [COMPOSER_CARRY_KEY]: payload }).catch(() => undefined);
    }
    setMessageMenu(null);
  };

  const openMessageMenu = (message: ChatMessage, x: number, y: number) => {
    setMessageMenu({ message, x, y });
  };

  /** A paste whose text is exactly what was copied: bring the attachments along, once. */
  const restoreCarriedAttachments = (pastedText: string) => {
    const apply = (carry: ComposerCarry | null) => {
      if (!composerCarryMatches(carry ?? undefined, pastedText, Date.now())) return;
      carryRef.current = null;
      void chrome.storage.session.remove(COMPOSER_CARRY_KEY).catch(() => undefined);
      mergeAttachments(carry!.attachments);
    };
    if (carryRef.current) {
      apply(carryRef.current);
      return;
    }
    // Another panel page (or a fresh mount) may hold the payload.
    void chrome.storage.session
      .get(COMPOSER_CARRY_KEY)
      .then((raw) => apply(decodeComposerCarry(raw?.[COMPOSER_CARRY_KEY] as string) ?? null))
      .catch(() => undefined);
  };

  const openAtMenu = () => {
    openAtMenuLock();
    setAtOpen(true);
  };

  const closeAtMenu = () => {
    closeAtMenuLock();
    setAtOpen(false);
    setAtQuery("");
  };

  const openSlashMenu = () => {
    openAtMenuLock();
    setSlashOpen(true);
  };

  const closeSlashMenu = () => {
    closeAtMenuLock();
    setSlashOpen(false);
    setSlashQuery("");
  };

  const handleSlashQueryChange = (query: string | null) => {
    if (query === null) {
      closeSlashMenu();
      return;
    }
    setSlashQuery(query);
  };

  const openQuickMenu = () => {
    openAtMenuLock();
    setQuickOpen(true);
  };

  const closeQuickMenu = () => {
    closeAtMenuLock();
    setQuickOpen(false);
    setQuickQuery("");
  };

  const handleQuickQueryChange = (query: string | null) => {
    if (query === null) {
      closeQuickMenu();
      return;
    }
    setQuickQuery(query);
  };

  const startQuickMenu = () => {
    if (quickOpen) {
      closeQuickMenu();
      return;
    }
    if (atOpen) closeAtMenu();
    if (slashOpen) closeSlashMenu();
    composerRef.current?.insertHash();
    openQuickMenu();
  };

  const onQuickTyped = () => {
    if (atOpen) closeAtMenu();
    if (slashOpen) closeSlashMenu();
    openQuickMenu();
  };

  /**
   * 两个菜单互斥：同一个位置不能同时挂两个弹层，而 `@` 与 `/` 又是在同一个输入框里打字。
   */
  const startAtMenu = () => {
    if (atOpen) {
      closeAtMenu();
      return;
    }
    if (slashOpen) closeSlashMenu();
    if (quickOpen) closeQuickMenu();
    composerRef.current?.insertAtStart("@");
    openAtMenu();
  };

  const startSlashMenu = () => {
    if (slashOpen) {
      closeSlashMenu();
      return;
    }
    if (atOpen) closeAtMenu();
    if (quickOpen) closeQuickMenu();
    onRefreshSkills?.();
    composerRef.current?.insertSlash();
    openSlashMenu();
  };

  /** 直接在输入框里敲 `@` / `/` 的路径：只负责打开，不做「再敲一下关掉」。 */
  const onAtTyped = () => {
    if (slashOpen) closeSlashMenu();
    if (quickOpen) closeQuickMenu();
    openAtMenu();
  };

  const onSlashTyped = () => {
    if (atOpen) closeAtMenu();
    if (quickOpen) closeQuickMenu();
    onRefreshSkills?.();
    openSlashMenu();
  };

  const handleAtQueryChange = (query: string | null) => {
    if (query === null) {
      closeAtMenu();
      return;
    }
    setAtQuery(query);
  };

  const submit = (fromEnter = false) => {
    if (fromEnter && shouldBlockSubmit()) return;
    if (!canSend || savingPaste) return;
    if (editingId && isRunning) return;
    if (!hostReady) {
      // 还没就绪：先把草稿按住（不清空、不上屏），就绪后由下面的 effect 补跑一次。上屏再
      // 等连接的话，那条消息没有会话可发，等 Host 连上也不会补发——看起来就是被吞了。
      heldSubmitRef.current = true;
      return;
    }
    const text = draft.trim();
    const files = attachments;
    const reviseId = editingId;
    const queueEditId = editingQueueId;
    setDraft("");
    setAttachments([]);
    setEditingId(undefined);
    setEditingQueueId(undefined);
    setStash(null);
    closeAtMenu();
    if (reviseId) onRevise(reviseId, text, files);
    else if (queueEditId) onUpdateQueued(queueEditId, text, files);
    else if (isRunning) {
      // 引导模式：消息一律上屏（能注入就注入当前轮，注入不了就挂着等本轮结束）。
      // 只有队列模式才进队列卡片。
      if (sendMode === "steer" && steerAvailable) onSteer(text, files);
      else onEnqueue(text, files);
    } else onSend(text, files);
    requestAnimationFrame(() => stickToBottom());
  };

  submitRef.current = submit;

  useEffect(() => {
    if (!isRunning) setSendMode("steer");
    else if (!steerAvailable) setSendMode("queue");
  }, [isRunning, steerAvailable]);
  // 按住的那次发送：Host 一报就绪补发。`submitRef` 比把 submit 写进依赖可靠——它是每次
  // 渲染新建的闭包，直接当依赖会出现「旧闭包把新草稿发出去」这类错位。
  useEffect(() => {
    if (!hostReady || !heldSubmitRef.current) return;
    heldSubmitRef.current = false;
    submitRef.current();
  }, [hostReady]);

  const restoreStash = () => {
    setDraft(stash?.draft ?? "");
    setAttachments(stash?.attachments ?? []);
    setStash(null);
  };

  const cancelEdit = () => {
    restoreStash();
    setEditingId(undefined);
  };

  const cancelQueueEdit = () => {
    restoreStash();
    setEditingQueueId(undefined);
    onEditingQueued();
  };

  const beginComposerEdit = () => {
    if (!editingId && !editingQueueId) setStash({ draft, attachments });
  };

  const startEdit = (message: ChatMessage) => {
    if (isRunning || pickingElement) return;
    beginComposerEdit();
    if (editingQueueId) onEditingQueued();
    setEditingQueueId(undefined);
    setEditingId(message.id);
    setDraft(stripEnvPrompt(textOf(message.content)));
    setAttachments(message.attachments ? [...message.attachments] : []);
    requestAnimationFrame(() => {
      composerRef.current?.focus();
      composerRef.current?.moveCaretToEnd();
    });
  };
  startEditRef.current = startEdit;

  const confirmRestoreCheckpoint = () => {
    const message = checkpointTarget;
    if (!message) return;
    setCheckpointTarget(null);
    if (!onRestoreCheckpoint(message.id)) return;
    setEditingId(undefined);
    setEditingQueueId(undefined);
    setStash(null);
    if (editingQueueId) onEditingQueued();
    setMessageMenu(null);
  };

  const openPreview = useCallback((item: AttachmentItem) => {
    if (item.kind !== "image") return;
    setPreview({ name: item.name, path: item.path });
  }, []);

  const startQueueEdit = (item: QueuedMessage) => {
    if (pickingElement) return;
    beginComposerEdit();
    setEditingId(undefined);
    setEditingQueueId(item.id);
    setDraft(item.text);
    setAttachments(item.attachments ? [...item.attachments] : []);
    onEditingQueued(item.id);
    requestAnimationFrame(() => {
      composerRef.current?.focus();
      composerRef.current?.moveCaretToEnd();
    });
  };

  const removeQueued = (id: string) => {
    if (editingQueueId === id) {
      restoreStash();
      setEditingQueueId(undefined);
    }
    onDeleteQueued(id);
  };

  const sendQueuedNow = (id: string) => {
    if (editingQueueId === id) {
      restoreStash();
      setEditingQueueId(undefined);
    }
    onSendQueuedNow(id);
  };

  useEffect(() => {
    installAtMenuGuard();
  }, []);

  useEffect(() => {
    const wasEditing = editingRef.current;
    const wasQueueEdit = editingQueueRef.current;
    setEditingId(undefined);
    setEditingQueueId(undefined);
    setCheckpointTarget(null);
    setStash(null);
    closeAtMenu();
    if (wasQueueEdit) onEditingQueuedRef.current();
    if (wasEditing || wasQueueEdit) {
      setDraft("");
      setAttachments([]);
    }
    setAwayFromBottom(false);
    setAttachOpen(false);
    setPlusOpen(false);
    closeSlashMenu();
    closeQuickMenu();
    requestAnimationFrame(() => stickToBottom());
  }, [sessionId]);

  // 变宽之后加号钮本身不在了，它的弹层不能再留着（锚点已经失效）。
  useEffect(() => {
    if (flatActions !== false) setPlusOpen(false);
  }, [flatActions]);

  useEffect(() => {
    const root = listRef.current;
    const target = threadEndRef.current;
    if (!root || !target) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        setAwayFromBottom(!entry.isIntersecting);
      },
      { root, rootMargin: `0px 0px ${STICKY_PX}px 0px`, threshold: 0 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [sessionId, messages.length]);

  const addAttachments = async (mode: FsPickMode) => {
    if (busy) return;
    setAttachOpen(false);
    setPickingFiles(true);
    try {
      mergeAttachments(await onPickAttachments(mode));
    } finally {
      setPickingFiles(false);
    }
  };

  const onPaperclip = () => {
    if (busy) return;
    if (!hostReady) {
      void addAttachments("mixed");
      return;
    }
    if (detectDesktopOs() === "macos") {
      void addAttachments("mixed");
      return;
    }
    setAttachOpen((open) => !open);
  };

  // 收起来的加号菜单：Windows 把「文件 / 文件夹」拆成两条（系统框不能混选），其它系统
  // 合成一条「添加附件」（macOS 本来就开一个混选的框，Linux 再弹二级菜单）。
  const actionItems: ComposerAction[] =
    detectDesktopOs() === "windows"
      ? [
          { id: "files", label: label("pickFiles"), icon: File },
          { id: "folders", label: label("pickFolders"), icon: Folder },
          { id: "pick", label: label("pickElement"), icon: MousePointer2 },
          { id: "mention", label: label("mention"), icon: AtSign },
          { id: "slash", label: label("slash"), icon: Slash },
          { id: "quick", label: automationText(locale).quickCommands, icon: Hash },
        ]
      : [
          { id: "attach", label: label("attach"), icon: Paperclip },
          { id: "pick", label: label("pickElement"), icon: MousePointer2 },
          { id: "mention", label: label("mention"), icon: AtSign },
          { id: "slash", label: label("slash"), icon: Slash },
          { id: "quick", label: automationText(locale).quickCommands, icon: Hash },
        ];

  const runAction = (id: string) => {
    setPlusOpen(false);
    if (id === "files" || id === "folders") {
      void addAttachments(id);
      return;
    }
    if (id === "attach") {
      onPaperclip();
      return;
    }
    if (id === "pick") {
      void startElementPick();
      return;
    }
    if (id === "mention") {
      startAtMenu();
      return;
    }
    if (id === "slash") startSlashMenu();
    if (id === "quick") startQuickMenu();
  };

  const addPastedImages = async (files: File[]) => {
    if (files.length === 0 || busy) return;
    setSavingPaste(true);
    try {
      mergeAttachments(await onPasteImages(files));
    } finally {
      setSavingPaste(false);
    }
  };

  /** Drops land here: the bytes go to the host, which writes them into the workspace. */
  const addDroppedFiles = async (plan: DropPlan) => {
    // Even an empty plan is handed over: the uploader is what tells the user why nothing
    // was attached (too large, too many, unreadable, host silent), and a drop that ends in
    // silence is the bug we are not allowed to have.
    mergeAttachments(await onUploadFiles(plan));
  };

  // The whole panel accepts files, not just the composer: dropping one used to hand it to
  // the browser, which opened it and navigated away from the conversation.
  useEffect(() => {
    const hasFiles = (event: DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes("Files");
    let depth = 0;
    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setDropping(true);
    };
    const onOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDropping(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDropping(false);
      // `items` is only readable during the event, so capture the entries now.
      const captured = collectDrop(event.dataTransfer);
      void (async () => {
        const skipped = emptySkips();
        skipped.tooMany += captured.skippedTooMany;
        const files: DroppedFile[] = [];
        for (const item of captured.entries) {
          await walkEntry(item.entry, item.dir, files, skipped, item.fallback);
        }
        for (const file of captured.plainFiles) {
          if (files.length >= MAX_DROP_FILES) {
            skipped.tooMany += 1;
            continue;
          }
          if (isTooLarge(file.size)) {
            skipped.tooLarge += 1;
            continue;
          }
          files.push({ name: file.name, file });
        }
        await addDroppedFiles({ files, skipped });
      })();
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [onUploadFiles]);

  const startElementPick = async () => {
    if (pickingElement) {
      onCancelElementPick();
      return;
    }
    if (pickingFiles || savingPaste) return;
    mergeAttachments(await onPickElement());
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {dropping ? (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[var(--overlay)] p-4 backdrop-blur-[1px]">
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--brass)] bg-[var(--panel)]/85 text-[var(--text)]">
            <FileDown size={28} className="text-[var(--brass)]" />
            <p className="text-[13px] font-medium">{label("dropToAttach")}</p>
          </div>
        </div>
      ) : null}
      {messages.length > 0 ? (
        <div className="cs-thread-viewport relative flex min-h-0 flex-1 flex-col">
          <div
            ref={listRef}
            className="cs-thread cs-overlay-scroll-host flex min-h-0 min-w-0 max-w-full flex-1 flex-col-reverse overflow-x-hidden overflow-y-auto pl-6 pr-8"
          >
            <div aria-hidden className="min-h-0 flex-1" />
            <div data-thread-body="" className="min-w-0 max-w-full shrink-0 py-3">
              <MessageThread
                locale={locale}
                sessionId={sessionId}
                messages={messages}
                isRunning={isRunning}
                editingId={editingId}
                models={models}
                page={page}
                onStartEdit={onStartEdit}
                onMessageMenu={openMessageMenu}
                onPreview={openPreview}
                onFork={onFork}
                onRegenerate={onRegenerate}
                canPushFeishu={canPushFeishu}
                onPushFeishu={onPushFeishu}
                onRestoreCheckpoint={(message) => setCheckpointTarget(message)}
                onDeletePending={onDeletePending}
                onContinue={(messageId) => {
                  const cut = handoffCutoff(messages, messageId);
                  if (!cut) return;
                  const prompt = buildHandoffPrompt({
                    locale,
                    statePath: statePath || "~/.opensider/ui-state.json",
                    sessionId,
                    beforeRound: cut.beforeRound,
                    throughMessageId: cut.throughMessageId,
                    nextRoundMessageId: cut.nextRoundMessageId,
                    pageTitle: page?.title,
                    pageUrl: page?.url,
                  });
                  setHandoff({ prompt });
                }}
              />
              <div ref={threadEndRef} aria-hidden className="h-px w-full" />
            </div>
          </div>
          <OverlayScrollbar scrollerRef={listRef} reversed />
          {hasThreadNav(messages) ? (
            <ThreadNav locale={locale} sessionId={sessionId} messages={messages} threadRef={listRef} />
          ) : null}
        </div>
      ) : null}
      <div className={messages.length === 0
        ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-6 py-4"
        : "sticky bottom-0 bg-gradient-to-t from-[var(--content-surface)] via-[var(--content-surface)] to-transparent px-6 pb-3"}>
        <div className={messages.length === 0 ? "my-auto w-full" : "relative"}>
          {messages.length === 0 ? (
            <p className="mb-6 w-full text-center text-[20px] font-medium leading-snug tracking-tight text-[var(--text)]">
              {label("emptyHint")}
            </p>
          ) : null}
          {awayFromBottom && messages.length > 0 ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-full z-20 mb-4 flex justify-center">
              <IconButton
                side="top"
                label={label("scrollToBottom")}
                onClick={() => {
                  stickToBottom(true);
                  setAwayFromBottom(false);
                }}
                className="cs-jump-bottom pointer-events-auto flex h-[39px] w-[39px] items-center justify-center rounded-full border border-[var(--line)] text-[var(--text)]"
              >
                <ArrowDown size={15} />
              </IconButton>
            </div>
          ) : null}
        {control}
        <TodoList locale={locale} todos={todos ?? []} />
        {hitl}
        <ArtifactList
          locale={locale}
          items={artifacts ?? []}
          onReveal={(path) => onRevealArtifact?.(path)}
          onOpenDirectory={(path) => onOpenArtifactDir?.(path)}
          onPreview={(item) => {
            if (isPanelWindow() && item.kind === "image") {
              setPreview({ name: item.name, path: item.path });
              return;
            }
            onPreviewArtifact?.(item);
          }}
          canPreview={(item) => canPreviewArtifact?.(item) ?? false}
        />
        <QueuedMessageList
          locale={locale}
          items={queue}
          editingId={editingQueueId}
          onSendNow={sendQueuedNow}
          onEdit={startQueueEdit}
          onDelete={removeQueued}
          onMove={onMoveQueued}
        />
        <div className={`cs-composer rounded-xl bg-[var(--panel)] px-2 py-2 ${isRunning ? "is-running" : ""}`}>
          {editingQueueId ? (
            <div className="mb-1.5 flex items-start justify-between gap-2 px-1">
              <p className="min-w-0 flex-1 text-[11px] leading-snug text-[var(--muted)]">
                {label("editQueueHint")}
              </p>
              <RippleButton
                onClick={cancelQueueEdit}
                className="cs-hover-brass shrink-0 rounded px-1.5 py-0.5 text-[11px] text-[var(--brass)]"
              >
                {label("cancelQueueEdit")}
              </RippleButton>
            </div>
          ) : editingId ? (
            <div className="mb-1.5 flex items-start justify-between gap-2 px-1">
              <p className="min-w-0 flex-1 text-[11px] leading-snug text-[var(--muted)]">
                {label("editHistoryHint")}
              </p>
              <RippleButton
                onClick={cancelEdit}
                className="cs-hover-brass shrink-0 rounded px-1.5 py-0.5 text-[11px] text-[var(--brass)]"
              >
                {label("cancelEdit")}
              </RippleButton>
            </div>
          ) : null}
          {notice ? (
            <div className="mb-1.5 flex items-start gap-1.5 px-1 text-[11px] leading-snug text-[var(--warn)]">
              <TriangleAlert size={12} className="mt-[1px] shrink-0" />
              <p className="min-w-0 flex-1">{notice}</p>
              <button
                type="button"
                onClick={onDismissNotice}
                aria-label={label("dismissNotice")}
                title={label("dismissNotice")}
                className="shrink-0 rounded text-[var(--muted)] hover:text-[var(--text)]"
              >
                <X size={12} />
              </button>
            </div>
          ) : null}
          {attachments.length > 0 ? (
            <AttachmentChips
              items={attachments}
              removable
              removeLabel={label("removeAttachment")}
              previewLabel={label("previewImage")}
              onPreview={openPreview}
              onRemove={(path) => {
                setAttachments((current) => current.filter((item) => item.path !== path));
                setDraft((current) => stripAttachmentMentions(current, path));
              }}
              className="mb-1.5 px-1"
            />
          ) : null}
          <ComposerEditor
            ref={composerRef}
            value={draft}
            placeholder={label("placeholder")}
            menuOpen={atOpen}
            slashMenuOpen={slashOpen}
            quickMenuOpen={quickOpen}
            onChange={setDraft}
            onSubmit={() => submit(true)}
            onPasteImages={(files) => void addPastedImages(files)}
            onComposerClipboardCarry={carryAttachments}
            onComposerPastedText={restoreCarriedAttachments}
            onAtTyped={onAtTyped}
            onAtQueryChange={handleAtQueryChange}
            onSlashTyped={onSlashTyped}
            onSlashQueryChange={handleSlashQueryChange}
            onQuickTyped={onQuickTyped}
            onQuickQueryChange={handleQuickQueryChange}
          />
          <div className="flex min-w-0 items-center gap-2">
            <div className="relative flex min-w-0 flex-1 items-center gap-1">
              <div className="flex shrink-0 items-center gap-0">
                {flatActions === false ? (
                  // <600px：四个功能钮收成一个加号钮（**点一下才弹**；悬停弹菜单会误触，
                  // 鼠标扫过就盖住输入框）。
                  <span ref={plusButtonRef}>
                    <IconButton
                      side="top"
                      label={label("moreActions")}
                      // 弹层就在按钮正上方，tooltip 一定盖住菜单内容——这个钮不带 tooltip。
                      tooltip={false}
                      onClick={() => setPlusOpen((open) => !open)}
                      disabled={busy}
                      className={`flex h-7 w-7 items-center justify-center rounded-full hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent ${
                        plusOpen || attachOpen ? "bg-[var(--hover)] text-[var(--brass)]" : "text-[var(--text)]"
                      }`}
                    >
                      {pickingFiles || savingPaste ? (
                        <LoaderCircle size={COMPOSER_ICON_PX} className="animate-spin" />
                      ) : (
                        <Plus size={COMPOSER_ICON_PX} />
                      )}
                    </IconButton>
                  </span>
                ) : (
                  <>
                    <span ref={paperclipRef}>
                      <IconButton
                        side="top"
                        label={label("attach")}
                        // 自己的下拉开着时不画 tooltip（那个下拉也在按钮正上方）。
                        tooltip={attachOpen ? false : undefined}
                        onClick={onPaperclip}
                        disabled={busy}
                        className={`flex h-7 w-7 items-center justify-center rounded-full hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent ${
                          attachOpen ? "bg-[var(--hover)] text-[var(--brass)]" : "text-[var(--text)]"
                        }`}
                      >
                        {pickingFiles || savingPaste ? (
                          <LoaderCircle size={COMPOSER_ICON_PX} className="animate-spin" />
                        ) : (
                          <Paperclip size={COMPOSER_ICON_PX} />
                        )}
                      </IconButton>
                    </span>
                    <IconButton
                      side="top"
                      label={label("pickElement")}
                      onClick={() => void startElementPick()}
                      disabled={locking}
                      className={`flex h-7 w-7 items-center justify-center rounded-full hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent ${
                        pickingElement ? "bg-[var(--hover)] text-[var(--brass)]" : "text-[var(--text)]"
                      }`}
                    >
                      <MousePointer2 size={COMPOSER_ICON_PX} />
                    </IconButton>
                    <span ref={atButtonRef}>
                      <IconButton
                        side="top"
                        label={label("mention")}
                        tooltip={atOpen ? false : undefined}
                        onClick={startAtMenu}
                        disabled={locking}
                        className={`flex h-7 w-7 items-center justify-center rounded-full hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent ${
                          atOpen ? "bg-[var(--hover)] text-[var(--brass)]" : "text-[var(--text)]"
                        }`}
                      >
                        <AtSign size={COMPOSER_ICON_PX} />
                      </IconButton>
                    </span>
                    <span ref={slashButtonRef}>
                      <IconButton
                        side="top"
                        label={label("slash")}
                        tooltip={slashOpen ? false : undefined}
                        onClick={startSlashMenu}
                        disabled={locking}
                        className={`flex h-7 w-7 items-center justify-center rounded-full hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent ${
                          slashOpen ? "bg-[var(--hover)] text-[var(--brass)]" : "text-[var(--text)]"
                        }`}
                      >
                        <Slash size={COMPOSER_ICON_PX} />
                      </IconButton>
                    </span>
                    <span ref={quickButtonRef}>
                      <IconButton
                        side="top"
                        label={automationText(locale).quickCommands}
                        tooltip={quickOpen ? false : undefined}
                        onClick={startQuickMenu}
                        disabled={locking}
                        className={`flex h-7 w-7 items-center justify-center rounded-full hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent ${
                          quickOpen ? "bg-[var(--hover)] text-[var(--brass)]" : "text-[var(--text)]"
                        }`}
                      >
                        <Hash size={COMPOSER_ICON_PX} />
                      </IconButton>
                    </span>
                  </>
                )}
                <ComposerActionsMenu
                  open={plusOpen}
                  items={actionItems}
                  ignoreRef={plusButtonRef}
                  getAnchorRect={() => plusButtonRef.current?.getBoundingClientRect()}
                  onPick={runAction}
                  onClose={() => setPlusOpen(false)}
                />
                <AttachMenu
                  open={attachOpen}
                  locale={locale}
                  ignoreRef={paperclipRef}
                  getAnchorRect={() => (paperclipRef.current ?? plusButtonRef.current)?.getBoundingClientRect()}
                  onPick={(mode) => void addAttachments(mode)}
                  onClose={() => setAttachOpen(false)}
                />
              </div>
              {/* 三个下拉紧跟在功能钮后面：Agent 切换、模型、推理档位。它们之间**不留额外
                  间距**（胶囊自身的 px-2 已经给出视觉间隔），只跟左侧图标钮那一组保持 gap-1。
                  连接中 Agent 钮留在原位只置灰，模型 / 档位随 Host 断开自然消失——
                  这一行的宽高都不变，输入框位置不会跟着抖。 */}
              <div className="flex min-w-0 items-center gap-0">
                {agents && agents.length > 0 && onSelectAgent ? (
                  <AgentSelect
                    locale={locale}
                    agents={agents}
                    selectedId={selectedProviderId ?? ""}
                    disabled={connecting}
                    onSelect={onSelectAgent}
                  />
                ) : null}
                {showModelPicker ? (
                  <ModelSelect
                    locale={locale}
                    models={models}
                    modelId={modelId}
                    narrow={narrowModel}
                    onModel={onModel}
                    modelConfigs={modelConfigOptions}
                    onConfig={onAgentOption}
                  />
                ) : null}
                {/* 推理档位紧跟模型下拉右侧（引擎不广告 thought_level 就整个不出现）。 */}
                <AgentOptionSelect
                  option={thoughtLevel}
                  onValue={(configId, value) => onAgentOption?.(configId, value)}
                />
              </div>
              <AtMenu
                open={atOpen}
                locale={locale}
                query={atQuery}
                tabs={historyTabs}
                attachments={attachments}
                ignoreRef={atButtonRef}
                getAnchorRect={() => composerRef.current?.getCaretRect()}
                onSelect={(mention) => {
                  if (
                    mention.kind === "attachment" &&
                    !attachments.some((item) => item.path === mention.path)
                  ) {
                    return;
                  }
                  composerRef.current?.insertMention(mention);
                }}
                onClose={closeAtMenu}
              />
              <SlashMenu
                open={slashOpen}
                locale={locale}
                query={slashQuery}
                skills={skills ?? []}
                ignoreRef={slashButtonRef}
                getAnchorRect={() => composerRef.current?.getCaretRect()}
                onSelect={(skill) => composerRef.current?.insertSkill({ kind: "skill", name: skill.name })}
                onClose={closeSlashMenu}
              />
              <QuickMenu
                open={quickOpen}
                locale={locale}
                query={quickQuery}
                commands={quickCommands ?? []}
                ignoreRef={quickButtonRef}
                getAnchorRect={() => composerRef.current?.getCaretRect()}
                onSelect={(command) =>
                  composerRef.current?.insertQuick({ kind: "quick", name: command.name, content: command.content })
                }
                onClose={closeQuickMenu}
              />
            </div>
            <div className="flex shrink-0 items-center justify-end gap-1.5">
              {isRunning ? (
                <IconButton
                  side="top"
                  label={label("stop")}
                  onClick={onCancel}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text)] hover:bg-[var(--hover)]"
                >
                  <Square size={COMPOSER_ICON_PX} />
                </IconButton>
              ) : null}
              <IconButton
                side="top"
                label={label("send")}
                onClick={submit}
                disabled={!canSend || savingPaste || Boolean(editingId && isRunning)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text)] hover:bg-[var(--hover)] disabled:opacity-30 disabled:hover:bg-transparent"
              >
                <Send size={COMPOSER_ICON_PX} />
              </IconButton>
            </div>
          </div>
        </div>
        {connecting ? (
          // 连接中：整行换成连接进度。高度与下面那一行完全相同（h-7），否则输入框
          // 会因为底部变高而往上跳——切 Agent 前后最显眼的就是这一下。
          <div className="relative mt-1.5 flex h-7 min-w-0 items-center justify-between gap-2 px-1">
            <div className="absolute inset-x-1 top-0 h-0.5 overflow-hidden rounded-full bg-[var(--panel-2)]">
              {progressPercent(progress) !== undefined ? (
                <div
                  className="h-full bg-[var(--brass)] transition-[width] duration-300"
                  style={{ width: `${progressPercent(progress)}%` }}
                />
              ) : null}
            </div>
            <p className="min-w-0 flex-1 truncate text-[11px] text-[var(--muted)]">{progressText(locale, progress)}</p>
            {onCancelConnect ? (
              <RippleButton
                onClick={onCancelConnect}
                className="cs-hover-brass shrink-0 rounded px-1.5 py-0.5 text-[11px] text-[var(--brass)]"
              >
                {label("cancelConnect")}
              </RippleButton>
            ) : null}
          </div>
        ) : (
          <div className="mt-1.5 flex h-7 min-w-0 items-center justify-between gap-2 px-1">
            <div className="flex min-w-0 items-center gap-0">
              <AgentModeSelect
                locale={locale}
                options={agentModes ?? []}
                currentId={agentModeId ?? ""}
                iconOnly={iconOnly === true}
                onMode={onAgentModeId ?? (() => undefined)}
              />
              <ModeSelect locale={locale} mode={agentMode} iconOnly={iconOnly === true} onMode={onAgentMode} />
              {/* 运行中「引导 / 队列」紧跟权限档右边（同一簇、同样 gap-0），不单独占右侧。 */}
              {isRunning && steerAvailable ? (
                <SendModeSelect
                  locale={locale}
                  mode={sendMode}
                  iconOnly={iconOnly === true}
                  onMode={setSendMode}
                />
              ) : null}
              {feishuChat ? (
                <FeishuChatButton
                  label={feishuChat.label}
                  active={feishuChat.active}
                  busy={feishuChat.busy}
                  iconOnly={iconOnly === true}
                  onChat={feishuChat.onChat}
                />
              ) : null}
            </div>
            <ContextUsage locale={locale} usage={contextUsage} />
          </div>
        )}
        </div>
      </div>
      {checkpointTarget ? (
        <ConfirmDialog
          locale={locale}
          title={label("restoreCheckpointConfirmTitle")}
          message={label("restoreCheckpointConfirmDetail")}
          cancelLabel={label("restoreCheckpointCancel")}
          confirmLabel={label("restoreCheckpointConfirmAction")}
          onCancel={() => setCheckpointTarget(null)}
          onConfirm={confirmRestoreCheckpoint}
        />
      ) : null}
      {messageMenu ? (
        <ContextMenu
          x={messageMenu.x}
          y={messageMenu.y}
          onClose={() => setMessageMenu(null)}
          items={[
            {
              id: "copy-message",
              label: t(locale, "copyMessage"),
              icon: <Copy size={13} />,
              onSelect: () => copyMessage(messageMenu.message),
            },
          ]}
        />
      ) : null}
      {preview ? (
        <ImagePreview
          locale={locale}
          name={preview.name}
          path={preview.path}
          loadSrc={onPreviewImage}
          onClose={() => setPreview(undefined)}
        />
      ) : null}
      {handoff ? (
        <ContinueDialog
          locale={locale}
          title={t(locale, "continueInOtherAgent")}
          hint={t(locale, "continueReadyOtherAgent")}
          prompt={handoff.prompt}
          onClose={() => setHandoff(null)}
        />
      ) : null}
    </div>
  );
}

const MessageThread = memo(function MessageThread({
  locale,
  sessionId,
  messages,
  isRunning,
  editingId,
  models,
  page,
  onStartEdit,
  onPreview,
  onFork,
  onRegenerate,
  onRestoreCheckpoint,
  onContinue,
  canPushFeishu,
  onPushFeishu,
  onDeletePending,
  onMessageMenu,
}: {
  locale: Locale;
  sessionId: string;
  messages: ChatMessage[];
  isRunning: boolean;
  editingId?: string;
  models: AgentModel[];
  page?: CurrentPage;
  onStartEdit: (message: ChatMessage) => void;
  onPreview: (item: AttachmentItem) => void;
  onFork: (messageId: string) => void;
  onRegenerate: (messageId: string) => void;
  onRestoreCheckpoint: (message: ChatMessage) => void;
  onContinue: (messageId: string) => void;
  canPushFeishu?: boolean;
  onPushFeishu?: (messageId: string, markdown: string) => Promise<boolean>;
  onDeletePending: (messageId: string) => void;
  onMessageMenu: (message: ChatMessage, x: number, y: number) => void;
}) {
  // The live turn keeps a minimum-height stage until the next user message; see turn-stage.ts.
  const stageRef = useRef<StageState | undefined>(undefined);
  const stage = nextStage(stageRef.current, sessionId, messages, isRunning);
  stageRef.current = stage;
  const stagedId = stageVisible(messages, stage.id) ? stage.id : undefined;
  // 挂着「等待」的引导消息不算已发送：舞台与直播态要按最后一条真正发出去的消息判断。
  const settledLast = lastSettled(messages);
  const awaitingStage = shouldShowAwaitingStage(isRunning, settledLast);
  // 最新一轮对话进行中时隐藏全部恢复检查点，避免运行中误触中断当前轮。
  return (
    <>
      {messages.map((message, index) => {
        const gap = index === 0 || message.role === "user" ? "" : "mt-3";
        const userText = message.role === "user" ? stripEnvPrompt(textOf(message.content)) : "";
        return message.role === "user" ? (
          <div
            key={message.id}
            data-user-turn-id={message.id}
            data-thread-anchor=""
            className={`group/user-turn flex min-w-0 max-w-full flex-col items-end ${gap}`}
          >
            {!message.pending && editingId !== message.id ? (
              <div
                className={`mb-2 flex w-full items-center gap-1.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/user-turn:opacity-100 ${
                  isRunning ? "invisible" : ""
                }`}
              >
                <span aria-hidden className="h-px flex-1 bg-gradient-to-r from-transparent to-[var(--line)]" />
                <RippleButton
                  onClick={() => onRestoreCheckpoint(message)}
                  className="flex shrink-0 select-none items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--muted)] hover:text-[var(--text)]"
                >
                  <RotateCcw size={11} aria-hidden />
                  {t(locale, "restoreCheckpoint")}
                </RippleButton>
                <span aria-hidden className="h-px flex-1 bg-gradient-to-l from-transparent to-[var(--line)]" />
              </div>
            ) : null}
            <div
              role={message.pending || isRunning ? undefined : "button"}
              tabIndex={message.pending || isRunning ? undefined : 0}
              onContextMenu={(event) => {
                event.preventDefault();
                onMessageMenu(message, event.clientX, event.clientY);
              }}
              onClick={() => {
                if (isRunning || message.pending) return;
                // A click that ended a text selection is the user copying, not asking to
                // edit. Dragging across the bubble fires a click too, which used to wipe
                // the selection and jump into edit mode.
                const selection = window.getSelection();
                if (selection && !selection.isCollapsed) return;
                onStartEdit(message);
              }}
              onKeyDown={(event) => {
                if (isRunning || message.pending) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onStartEdit(message);
                }
              }}
              className={`cs-user-bubble ml-auto w-fit min-w-0 max-w-[80%] break-words rounded-2xl rounded-br-sm bg-[var(--user)] px-3 py-2 text-left text-[13.5px] leading-[1.5] ${
                editingId === message.id
                  ? "ring-1 ring-[var(--brass)]"
                  : isRunning || message.pending
                    ? "cursor-default"
                    : "cursor-pointer hover:bg-[var(--user-hover)]"
              }`}
            >
              {userText || message.sender ? <UserRichText text={userText} prefix={message.sender} /> : null}
              {message.attachments?.length ? (
                <AttachmentChips
                  items={message.attachments}
                  previewLabel={t(locale, "previewImage")}
                  onPreview={onPreview}
                  className={userText ? "mt-2" : ""}
                />
              ) : null}
            </div>
            {message.awaitingSteer && !message.pending ? (
              <div className="mt-1 flex items-center gap-1 pr-0.5 text-[11px] text-[var(--muted)]">
                <Clock3 size={12} aria-hidden />
                <span>{t(locale, "steeringPending")}</span>
              </div>
            ) : null}
            {message.pending ? (
              <div className="mt-1 flex items-center gap-1 pr-0.5 text-[11px] text-[var(--muted)]">
                <Clock3 size={12} aria-hidden />
                <span>{t(locale, "pendingSteer")}</span>
                <RippleButton
                  type="button"
                  title={t(locale, "deletePending")}
                  aria-label={t(locale, "deletePending")}
                  onClick={() => onDeletePending(message.id)}
                  className="rounded p-0.5 text-[var(--bad)] hover:opacity-75"
                >
                  <Trash2 size={12} />
                </RippleButton>
              </div>
            ) : null}
          </div>
        ) : (
          <MessageFrame
            key={message.id}
            locale={locale}
            locked={isRunning}
            stage={message.id === stagedId}
            hideActions={isRunning && message.id === settledLast?.id}
            className={gap}
            modelLabel={
              message.modelName ||
              models.find((item) => item.id === message.modelId)?.name ||
              (message.modelId && message.modelId !== "auto" ? message.modelId : "")
            }
            onFork={() => onFork(message.id)}
            onRegenerate={() => onRegenerate(message.id)}
            onContinue={() => onContinue(message.id)}
            canPushFeishu={canPushFeishu}
            onPushFeishu={onPushFeishu ? (markdown) => onPushFeishu(message.id, markdown) : undefined}
            replyMarkdown={replyMarkdown(message.content)}
          >
            <AssistantMessage
              locale={locale}
              content={message.content}
              page={page}
              live={isRunning && message.durationMs == null && message.id === settledLast?.id}
              durationMs={message.durationMs}
            />
          </MessageFrame>
        );
      })}
      {awaitingStage ? (
        // 首帧还没到：舞台顶部先给一句「思考中」，别让用户对着空白等（高度仍由
        // .cs-live-stage 兜住，第一段正文落进来时不会把气泡下面顶动）。
        <div data-live-stage="pending" className="cs-live-stage mt-3">
          <p role="status" className="flex items-center gap-1.5 text-[12px] text-[var(--muted)]">
            <span aria-hidden className="cs-braille-spin" />
            {t(locale, "statusThinking")}
          </p>
        </div>
      ) : null}
    </>
  );
});

function AttachmentChips({
  items,
  removable,
  removeLabel,
  previewLabel,
  onPreview,
  onRemove,
  className = "",
}: {
  items: AttachmentItem[];
  removable?: boolean;
  removeLabel?: string;
  previewLabel?: string;
  onPreview?: (item: AttachmentItem) => void;
  onRemove?: (path: string) => void;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`}>
      {items.map((item) => {
        const Icon = kindIcon(item.kind);
        const previewable = item.kind === "image" && Boolean(onPreview);
        return (
          <span
            key={item.path}
            title={item.path}
            className="inline-flex max-w-[200px] items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--panel-2)] py-0.5 pl-1.5 pr-1 text-[11px] text-[var(--muted)]"
          >
            <RippleButton
              type="button"
              disabled={!previewable}
              title={previewable ? previewLabel : item.path}
              aria-label={previewable ? previewLabel : undefined}
              onClick={(event) => {
                event.stopPropagation();
                if (previewable && onPreview) onPreview(item);
              }}
              className={`inline-flex min-w-0 flex-1 items-center gap-1 rounded-full text-left disabled:hover:bg-transparent ${
                previewable ? "cursor-pointer" : "cursor-default"
              }`}
            >
              <Icon size={12} className="shrink-0 opacity-80" />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
            </RippleButton>
            {removable && onRemove ? (
              <RippleButton
                title={removeLabel}
                aria-label={removeLabel}
                onClick={(event) => {
                  event.stopPropagation();
                  onRemove(item.path);
                }}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[var(--muted)] hover:text-[var(--text)]"
              >
                <X size={10} />
              </RippleButton>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

function ModeSelect({
  locale,
  mode,
  iconOnly,
  onMode,
}: {
  locale: Locale;
  mode: AgentMode;
  iconOnly: boolean;
  onMode: (mode: AgentMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const { ripples, spawn, done } = useRipple();
  const current =
    mode === "unattended"
      ? { icon: Unlock, name: t(locale, "modeUnattended"), hint: t(locale, "modeUnattendedHint") }
      : mode === "auto"
        ? { icon: Zap, name: t(locale, "modeAuto"), hint: t(locale, "modeAutoHint") }
        : mode === "workspace"
          ? { icon: FolderPen, name: t(locale, "modeWorkspace"), hint: t(locale, "modeWorkspaceHint") }
          : { icon: Shield, name: t(locale, "modeAsk"), hint: t(locale, "modeAskHint") };
  const CurrentIcon = current.icon;
  // 窄宽度只留图标，所以 tooltip 必须自带含义（「名称 — 含义」）。
  const tip = `${current.name} — ${current.hint}`;
  const options: Array<{ id: AgentMode; icon: typeof Shield; name: string; hint: string }> = [
    { id: "ask", icon: Shield, name: t(locale, "modeAsk"), hint: t(locale, "modeAskHint") },
    { id: "workspace", icon: FolderPen, name: t(locale, "modeWorkspace"), hint: t(locale, "modeWorkspaceHint") },
    { id: "auto", icon: Zap, name: t(locale, "modeAuto"), hint: t(locale, "modeAutoHint") },
    { id: "unattended", icon: Unlock, name: t(locale, "modeUnattended"), hint: t(locale, "modeUnattendedHint") },
  ];

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    // 不参与撑开：两个下拉与左侧三个图标钮紧挨成一组居左，多余空间留给右侧的
    // 模型选择 / 发送（所以不要 flex-1，否则会被拉宽推到中间）。
    <div ref={rootRef} className={`relative min-w-0 shrink ${iconOnly ? "" : "min-w-[5rem] max-w-full"}`}>
      <button
        type="button"
        title={tip}
        aria-label={tip}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onPointerDown={(event) => spawn(event)}
        // 内边距对称 px-2，与模式钮一致；收起态（只画图标）必须是**正圆**：h-7 配 w-7、
        // 不加内边距、图标居中——否则宽 30 高 28 的“圆”在 hover 时会露出椭圆底。
        className={`relative flex h-7 items-center gap-1 overflow-hidden whitespace-nowrap rounded-full text-[11px] hover:bg-[var(--hover)] ${
          iconOnly ? "w-7 justify-center px-0" : "max-w-full min-w-0 px-2"
        } ${mode === "ask" ? "text-[var(--muted)]" : "text-[var(--brass)]"}`}
      >
        <CurrentIcon size={COMPOSER_ICON_PX} className="shrink-0" />
        {iconOnly ? null : <span className="min-w-0 truncate">{current.name}</span>}
        {ripples.map((ripple) => (
          <span
            key={ripple.id}
            className="cs-ripple"
            style={{ left: ripple.x, top: ripple.y, width: ripple.size, height: ripple.size }}
            onAnimationEnd={() => done(ripple.id)}
          />
        ))}
      </button>
      {open ? (
        <div className="absolute bottom-full left-0 z-[80] mb-1.5 w-64 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)] py-1 shadow-xl">
          {options.map((option) => {
            const Icon = option.icon;
            const active = option.id === mode;
            return (
              <RippleButton
                key={option.id}
                onClick={() => {
                  onMode(option.id);
                  setOpen(false);
                }}
                className={`flex w-full flex-col items-start gap-0.5 px-2.5 py-1.5 text-left ${
                  active ? "bg-[var(--hover-strong)]" : ""
                }`}
              >
                <span className={`flex items-center gap-1.5 text-[12px] ${active ? "text-[var(--text)]" : "text-[var(--muted)]"}`}>
                  <Icon size={COMPOSER_ICON_PX} />
                  {option.name}
                </span>
                <span className="pl-[22px] text-[11px] leading-snug text-[var(--muted)]">{option.hint}</span>
              </RippleButton>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function matchesModel(model: AgentModel, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return model.name.toLowerCase().includes(needle) || model.id.toLowerCase().includes(needle);
}

function ModelSelect({
  locale,
  models,
  modelId,
  disabled,
  narrow,
  onModel,
  modelConfigs,
  onConfig,
}: {
  locale: Locale;
  models: AgentModel[];
  modelId: string;
  disabled?: boolean;
  /** ≤MODEL_NARROW_MAIN_PX：最大宽度收到常值的 1/3。 */
  narrow?: boolean;
  onModel: (modelId: string) => void;
  /**
   * `model_config` 类配置项（Claude 的 `Fast mode`、Cursor 的 `Fast`…）。它们不是独立
   * 控件，而是排在模型菜单底部：这一行已经挤不下更多钮，而这几个开关本来就是「模型
   * 自身的设置」，跟着模型菜单走最自然。
   */
  modelConfigs?: AgentOption[];
  onConfig?: (configId: string, value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightId, setHighlightId] = useState(modelId);
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  // 菜单锚在模型钮右缘、又会随最长的模型名撑宽（w-max）。窄面板里它会越过左边界，把筛选框
  // 的起点和光标推到屏幕外，点起来像是根本没聚焦。量一下钮右缘到安全边的距离，给菜单一个上限。
  const [menuMax, setMenuMax] = useState(MODEL_MENU_MAX_PX);
  // 这一行到 396px 时已经挤了五个控件，模型名是唯一能让位的：上限从 9.5rem 收到 80px。
  // 宽度用常量（而不是这里写死一个类），保证这个数值在代码里只有一个来源。
  const shellMax = narrow ? undefined : "max-w-[9.5rem]";
  const shellStyle = narrow ? { maxWidth: MODEL_NARROW_MAX_PX } : undefined;
  const rootRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { ripples, spawn, done } = useRipple();
  const current = models.find((model) => model.id === modelId) ?? models[0];
  const fullName = current?.name || modelId || t(locale, "model");
  const label = current?.name ? modelShortName(current.name) : fullName;
  const visible = models.filter((model) => matchesModel(model, query));
  const searching = query.trim().length > 0;
  const groupExpanded = (groupLabel: string) => !groupLabel || searching || !collapsedGroups.has(groupLabel);
  const listed = groupModelsByPrefix(visible).flatMap((group) => (groupExpanded(group.label) ? group.items : []));
  // 只画「有值可切」的项：布尔项（开关）或至少两个值的选择项。
  const configs = (modelConfigs ?? []).filter(
    (option) => option.type === "boolean" || (option.values?.length ?? 0) >= 2,
  );

  const pick = (id: string) => {
    onModel(id);
    setOpen(false);
  };

  const moveHighlight = (delta: number) => {
    if (listed.length === 0) return;
    const idx = listed.findIndex((model) => model.id === highlightId);
    const from = idx >= 0 ? idx : 0;
    setHighlightId(listed[(from + delta + listed.length) % listed.length].id);
  };

  const onFilterKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveHighlight(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveHighlight(-1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const chosen = listed.find((model) => model.id === highlightId) ?? listed[0];
      if (chosen) pick(chosen.id);
    }
  };

  const onFilterChange = (value: string) => {
    setQuery(value);
    const next = models.filter((model) => matchesModel(model, value));
    setHighlightId((id) => (next.some((model) => model.id === id) ? id : (next[0]?.id ?? "")));
  };

  useLayoutEffect(() => {
    if (!open) return;
    const fit = () => {
      const right = rootRef.current?.getBoundingClientRect().right;
      if (right == null) return;
      setMenuMax(Math.max(0, Math.min(MODEL_MENU_MAX_PX, right - MODEL_MENU_SAFE_PX)));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    setHighlightId(current?.id ?? models[0]?.id ?? "");
    const selectedGroup = current?.name ? modelGroupLabel(current.name) : "";
    if (selectedGroup) {
      setCollapsedGroups((groups) => {
        if (!groups.has(selectedGroup)) return groups;
        const next = new Set(groups);
        next.delete(selectedGroup);
        return next;
      });
    }
    const focusFilter = () => filterRef.current?.focus();
    focusFilter();
    const frame = requestAnimationFrame(focusFilter);
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !highlightId) return;
    const item = listRef.current?.querySelector<HTMLElement>(`[data-model-id="${CSS.escape(highlightId)}"]`);
    item?.scrollIntoView({ block: "nearest" });
  }, [open, highlightId]);

  return (
    <div ref={rootRef} className={`relative min-w-0 ${shellMax ?? ""}`} style={shellStyle}>
      <button
        type="button"
        title={fullName}
        aria-label={t(locale, "model")}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        onPointerDown={(event) => {
          if (!disabled) spawn(event);
        }}
        style={shellStyle}
        className={`relative flex h-7 w-fit min-w-0 ${shellMax ?? ""} items-center gap-1 overflow-hidden whitespace-nowrap rounded-full px-2 text-[11px] hover:bg-[var(--hover)] disabled:opacity-40 disabled:hover:bg-transparent ${
          open ? "bg-[var(--hover)] text-[var(--text)]" : "text-[var(--muted)]"
        }`}
      >
        {/* 与底部操作行同一套形态：无边框、无底色、无箭头，只有图标 + 文案。 */}
        <BrainCircuit size={COMPOSER_ICON_PX} className="shrink-0" />
        <span className="min-w-0 truncate">{label}</span>
        {ripples.map((ripple) => (
          <span
            key={ripple.id}
            className="cs-ripple"
            style={{ left: ripple.x, top: ripple.y, width: ripple.size, height: ripple.size }}
            onAnimationEnd={() => done(ripple.id)}
          />
        ))}
      </button>
      {open ? (
        <div
          className="absolute right-0 bottom-full z-30 mb-1.5 flex w-max flex-col overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)] shadow-xl"
          style={{ maxWidth: menuMax }}
        >
          <input
            ref={filterRef}
            type="text"
            value={query}
            autoComplete="off"
            spellCheck={false}
            aria-label={t(locale, "filterModels")}
            placeholder={t(locale, "filterModels")}
            className="cs-model-filter shrink-0 bg-transparent px-2.5 py-1.5 text-[12px] text-[var(--text)] placeholder:text-[var(--muted)]"
            onChange={(event) => onFilterChange(event.target.value)}
            onPaste={(event) => event.stopPropagation()}
            onKeyDown={onFilterKeyDown}
          />
          <div className="relative">
          <div ref={listRef} className="cs-overlay-scroll-host max-h-56 overflow-y-auto py-1">
            {visible.length === 0 ? (
              <p className="px-2.5 py-1.5 text-[12px] text-[var(--muted)]">{t(locale, "noMatchingModels")}</p>
            ) : (
              groupModelsByPrefix(visible).map((group) => {
                const expanded = groupExpanded(group.label);
                return (
                <div key={group.label || "ungrouped"}>
                  {group.label ? (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={`${group.label}. ${expanded ? t(locale, "collapseSessionGroup") : t(locale, "expandSessionGroup")}`}
                      onClick={() => {
                        setCollapsedGroups((groups) => {
                          const next = new Set(groups);
                          if (next.has(group.label)) next.delete(group.label);
                          else next.add(group.label);
                          return next;
                        });
                      }}
                      className="flex w-full items-center gap-1 px-2.5 pb-0.5 pt-1.5 text-left text-[11px] font-medium text-[var(--muted)] hover:text-[var(--text)]"
                    >
                      {expanded ? (
                        <ChevronDown size={12} className="shrink-0" />
                      ) : (
                        <ChevronRight size={12} className="shrink-0" />
                      )}
                      <span className="min-w-0 truncate">{group.label}</span>
                    </button>
                  ) : null}
                  {expanded
                    ? group.items.map((model) => {
                        const highlighted = model.id === highlightId;
                        const selected = model.id === modelId;
                        return (
                          <RippleButton
                            key={model.id}
                            data-model-id={model.id}
                            title={model.name}
                            onPointerEnter={() => setHighlightId(model.id)}
                            onClick={() => pick(model.id)}
                            className={`flex w-full items-center gap-1.5 py-1.5 text-left text-[12px] ${
                              group.label ? "pl-7 pr-2.5" : "px-2.5"
                            } ${
                              selected || highlighted
                                ? "bg-[var(--hover-strong)] text-[var(--text)]"
                                : "text-[var(--muted)] hover:text-[var(--text)]"
                            }`}
                          >
                            <Check size={COMPOSER_ICON_PX} className={selected ? "shrink-0" : "shrink-0 opacity-0"} />
                            <span className="min-w-0 whitespace-normal break-words">{modelShortName(model.name)}</span>
                          </RippleButton>
                        );
                      })
                    : null}
                </div>
                );
              })
            )}
          </div>
          <OverlayScrollbar scrollerRef={listRef} />
          </div>
          {configs.length > 0 ? (
            <div className="shrink-0 border-t border-[var(--line)] py-1">
              {configs.map((option) => (
                <ModelConfigRow key={option.id} option={option} onConfig={onConfig} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 模型菜单底部的一行 `model_config`：布尔项画成开关（引擎没给值名，开关正好不需要文案），
 * 多值项逐个列出引擎给的值名并给当前值打勾。名称一律用引擎自己的，不翻译。
 */
function ModelConfigRow({
  option,
  onConfig,
}: {
  option: AgentOption;
  onConfig?: (configId: string, value: string) => void;
}) {
  const boolean = option.type === "boolean";
  const values = option.values ?? [];
  if (!boolean && values.length < 2) return null;
  const on = option.current === "true";
  return (
    <div>
      {boolean ? (
        <button
          type="button"
          title={option.name}
          aria-pressed={on}
          onClick={() => onConfig?.(option.id, on ? "false" : "true")}
          className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] text-[var(--muted)] hover:text-[var(--text)]"
        >
          <span className="min-w-0 truncate">{option.name}</span>
          <span
            aria-hidden
            className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${
              on ? "bg-[var(--brass)]" : "bg-[var(--line)]"
            }`}
          >
            <span
              className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-[var(--panel)] transition-transform ${
                on ? "translate-x-3" : "translate-x-0"
              }`}
            />
          </span>
        </button>
      ) : (
        <>
          <p className="px-2.5 py-1 text-[11px] text-[var(--muted)]">{option.name}</p>
          {values.map((value) => {
            const active = value.id === option.current;
            return (
              <RippleButton
                key={value.id}
                title={value.desc ? `${value.name || value.id} — ${value.desc}` : undefined}
                onClick={() => onConfig?.(option.id, value.id)}
                className={`flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[12px] ${
                  active ? "bg-[var(--hover-strong)] text-[var(--text)]" : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                <Check size={COMPOSER_ICON_PX} className={active ? "shrink-0" : "shrink-0 opacity-0"} />
                <span className="min-w-0 truncate">{value.name || value.id}</span>
              </RippleButton>
            );
          })}
        </>
      )}
    </div>
  );
}

function replyMarkdown(content: ChatPart[]): string {
  const cut = lastTextIndex(content);
  if (cut < 0) return "";
  const folded = cut > 0;
  const source = folded ? content.slice(cut) : content;
  return source
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n\n")
    .trim();
}

async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.left = "-9999px";
    document.body.appendChild(field);
    field.select();
    const ok = document.execCommand("copy");
    field.remove();
    if (!ok) throw new Error("copy failed");
  }
}

/**
 * 深比较一条气泡的 props：一次流式输出只会动最后一条消息，整个列表却会跟着重渲染
 * （`MessageThread` 只做浅比较，`messages` 每个片段都是新数组）。没有这层比较，
 * markdown 解析、`ToolJsonView` 的 JSON 拆分会把列表里每条历史气泡都跑一遍，正文越长越卡。
 *
 * 回调**不进比较**：调用方每次渲染都新建箭头函数（`onFork={() => …}`），比了就永远不等。
 * 回调只由用户点击触发，晚一拍拿到新闭包没有可感知的后果（MessageThread 本身已经 memo，
 * props 引用没变时它连渲染都不会发生）。
 * `children` 是下方那个 `AssistantMessage`（它自己也 memo），引用变了就跟着重渲。
 */
function sameMessageFrame(prev: MessageFrameProps, next: MessageFrameProps): boolean {
  return (
    prev.locale === next.locale &&
    prev.locked === next.locked &&
    prev.stage === next.stage &&
    prev.hideActions === next.hideActions &&
    prev.className === next.className &&
    prev.modelLabel === next.modelLabel &&
    prev.replyMarkdown === next.replyMarkdown &&
    prev.canPushFeishu === next.canPushFeishu &&
    prev.children === next.children
  );
}

type MessageFrameProps = {
  locale: Locale;
  locked: boolean;
  stage?: boolean;
  hideActions?: boolean;
  className?: string;
  modelLabel?: string;
  replyMarkdown: string;
  onFork: () => void;
  onRegenerate: () => void;
  onContinue: () => void;
  canPushFeishu?: boolean;
  onPushFeishu?: (markdown: string) => Promise<boolean>;
  children: ReactNode;
};

const MessageFrame = memo(
  function MessageFrame({
    locale,
    locked,
    stage = false,
    hideActions,
    className = "",
    modelLabel,
    replyMarkdown: markdown,
    onFork,
    onRegenerate,
    onContinue,
    canPushFeishu,
    onPushFeishu,
    children,
  }: MessageFrameProps) {
  const [copied, setCopied] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pushed, setPushed] = useState(false);
  const copiedTimer = useRef<number>(0);
  const pushedTimer = useRef<number>(0);
  useEffect(
    () => () => {
      window.clearTimeout(copiedTimer.current);
      window.clearTimeout(pushedTimer.current);
    },
    [],
  );
  const pushMessage = async () => {
    if (!markdown || !onPushFeishu || pushing) return;
    setPushing(true);
    try {
      const ok = await onPushFeishu(markdown);
      if (ok) {
        setPushed(true);
        window.clearTimeout(pushedTimer.current);
        pushedTimer.current = window.setTimeout(() => setPushed(false), 1500);
      }
    } catch {
      setPushed(false);
    } finally {
      setPushing(false);
    }
  };
  const copyReply = async () => {
    if (!markdown) return;
    try {
      await writeClipboard(markdown);
      setCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div data-thread-anchor="" className={`group/msg relative min-w-0 max-w-full ${className}${stage ? " cs-live-stage" : ""}`}>
      {children}
      {hideActions ? null : (
        <div
          className={`mt-1 flex items-center justify-between gap-2 transition-opacity ${
            copied || pushing || pushed
              ? "opacity-100"
              : "pointer-events-none opacity-0 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100"
          }`}
        >
          {modelLabel ? (
            <span className="min-w-0 truncate text-[11px] text-[var(--muted)]">
              {t(locale, "generatedBy").replace("{name}", modelLabel)}
            </span>
          ) : (
            <span />
          )}
          <div className="flex shrink-0 items-center gap-1">
            {canPushFeishu ? (
              <IconButton
                label={t(locale, "pushToFeishu")}
                disabled={!markdown || pushing}
                onClick={() => void pushMessage()}
                className={`group/push rounded p-1 ${
                  pushed ? "text-[var(--ok)]" : "text-[var(--muted)] hover:text-[var(--text)]"
                } ${markdown ? "" : "opacity-40"}`}
              >
                {pushed ? (
                  <Check size={12} />
                ) : pushing ? (
                  <LoaderCircle size={12} className="animate-spin" aria-hidden="true" />
                ) : (
                  <span className="relative block h-3.5 w-3.5" aria-hidden="true">
                    <FeishuIcon size={14} mono className="absolute inset-0 brightness-150" />
                    <FeishuIcon
                      size={14}
                      className="absolute inset-0 opacity-0 transition-opacity group-hover/push:opacity-100"
                    />
                  </span>
                )}
              </IconButton>
            ) : null}
            <IconButton
              label={copied ? t(locale, "copiedReply") : t(locale, "copyReply")}
              disabled={!markdown}
              onClick={() => void copyReply()}
              className={`rounded p-1 disabled:opacity-40 ${
                copied ? "text-[var(--ok)]" : "text-[var(--muted)] hover:text-[var(--text)]"
              }`}
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
            </IconButton>
            <IconButton
              label={t(locale, "continueInOtherAgent")}
              onClick={onContinue}
              className="rounded p-1 text-[var(--muted)] hover:text-[var(--text)]"
            >
              <Bot size={14} />
            </IconButton>
            <IconButton
              label={t(locale, "fork")}
              onClick={onFork}
              className="rounded p-1 text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-40"
            >
              <GitFork size={12} />
            </IconButton>
            <IconButton
              label={t(locale, "regenerate")}
              disabled={locked}
              onClick={onRegenerate}
              className="rounded p-1 text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-40"
            >
              <RefreshCw size={12} />
            </IconButton>
          </div>
        </div>
      )}
    </div>
  );
  },
  sameMessageFrame,
);

function compactReasoning(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .join("\n");
}

function lastTextIndex(parts: ChatPart[]): number {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (parts[index].type === "text") return index;
  }
  return -1;
}

/**
 * Whether a tool call was announced after `index` in the same message.
 *
 * ACP runs tool calls one after another, so the arrival of a later `tool_call` is proof the
 * earlier one returned. That matters because `status` and `rawOutput` are both optional in
 * practice: a command that produced no output at all arrives with neither, leaving the card
 * spinning forever — and it shows up as "the previous tool is still running even though the
 * next one finished". The order of the events is the one signal an agent cannot fake.
 */
function hasToolCallAfter(parts: ChatPart[], index: number): boolean {
  for (let next = index + 1; next < parts.length; next += 1) {
    if (parts[next].type === "tool-call") return true;
  }
  return false;
}

function formatTurnDuration(ms: number, locale: Locale): string {
  const total = Math.max(1, Math.round(ms / 1000));
  if (total < 60) return locale === "zh" ? `${total} 秒` : `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (locale === "zh") return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function processLabel(locale: Locale, durationMs?: number): string {
  const time = durationMs != null ? formatTurnDuration(durationMs, locale) : "";
  return time ? t(locale, "ranFor").replace("{time}", time) : t(locale, "ran");
}

function renderAssistantPart(
  part: ChatPart,
  index: number,
  locale: Locale,
  page?: CurrentPage,
  live?: boolean,
  lastIndex?: number,
  /** A later tool call has already been announced after this one. */
  superseded?: boolean,
) {
  if (part.type === "text") return <Markdown key={index} text={part.text} page={page} />;
  if (part.type === "reasoning") {
    return (
      <ReasoningRow
        key={index}
        locale={locale}
        text={part.text}
        live={live}
        thinking={Boolean(live && lastIndex != null && index === lastIndex)}
      />
    );
  }
  return (
    <ToolCard
      key={part.toolCallId}
      locale={locale}
      part={part}
      live={live}
      superseded={superseded}
    />
  );
}

/**
 * One reasoning block. Only the block being written is ever on screen while the turn runs
 * (once anything after it arrives, the live branch drops it); inside the end-of-turn fold
 * it is a collapsed single line, the way it always was.
 *
 * While live it opens itself so the thought can be read as it lands, but the title stays a
 * real toggle: `override` is the reader's own choice and outranks the default. (It used to
 * be a controlled fold with no `onOpenChange`, so a click did nothing at all.)
 */
function ReasoningRow({
  locale,
  text,
  live,
  thinking,
}: {
  locale: Locale;
  text: string;
  live?: boolean;
  thinking: boolean;
}) {
  const [override, setOverride] = useState<boolean | null>(null);
  return (
    <TextFold
      label={t(locale, "thinking")}
      paneClass="cs-fold-scroll"
      open={live ? (override ?? true) : undefined}
      onOpenChange={live ? setOverride : undefined}
      follow={thinking}
      icon={
        <span className="inline-flex shrink-0 text-[var(--muted)]">
          {thinking ? <LoaderCircle size={12} className="animate-spin" /> : <Lightbulb size={12} strokeWidth={1.75} />}
        </span>
      }
    >
      <div className="whitespace-pre-wrap text-[11px] leading-relaxed text-[var(--muted)]">
        {compactReasoning(text)}
      </div>
    </TextFold>
  );
}

/**
 * 同 `MessageFrame`：一条气泡的 props 没变就整段跳过。`content` 是同一个 message 对象
 * 在流式期间每片段新建的数组引用，浅比较会判「变了」，所以这里逐项比 parts。
 */
function sameAssistantContent(a: ChatPart[], b: ChatPart[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (left === right) continue;
    if (left.type !== right.type) return false;
    if (left.type === "text" && right.type === "text") {
      if (left.text !== right.text) return false;
      continue;
    }
    if (left.type === "reasoning" && right.type === "reasoning") {
      if (left.text !== right.text) return false;
      continue;
    }
    // tool-call：比 Agent 关心的那几个字段（标题 / 参数 / 结果 / 状态）。
    if (left.type === "tool-call" && right.type === "tool-call") {
      if (
        left.toolCallId !== right.toolCallId ||
        left.toolName !== right.toolName ||
        left.status !== right.status ||
        left.primaryArg !== right.primaryArg ||
        left.kind !== right.kind
      ) {
        return false;
      }
      if (left.args !== right.args || left.result !== right.result) return false;
      continue;
    }
    return false;
  }
  return true;
}

function sameAssistant(
  prev: { locale: Locale; content: ChatPart[]; page?: CurrentPage; live?: boolean; durationMs?: number },
  next: { locale: Locale; content: ChatPart[]; page?: CurrentPage; live?: boolean; durationMs?: number },
): boolean {
  return (
    prev.locale === next.locale &&
    prev.live === next.live &&
    prev.durationMs === next.durationMs &&
    prev.page?.tabId === next.page?.tabId &&
    prev.page?.url === next.page?.url &&
    sameAssistantContent(prev.content, next.content)
  );
}

const AssistantMessage = memo(
  function AssistantMessage({
    locale,
    content,
    page,
    live,
    durationMs,
  }: {
    locale: Locale;
    content: ChatPart[];
    page?: CurrentPage;
    live?: boolean;
    durationMs?: number;
  }) {
  if (content.length === 0) {
    return <div className="text-[12px] text-[var(--muted)]">{t(locale, "waiting")}</div>;
  }
  const cut = lastTextIndex(content);
  const process = cut > 0 ? content.slice(0, cut) : cut < 0 ? content : [];
  const body = cut >= 0 ? content.slice(cut) : [];
  const fold = !live && process.length > 0;
  const lastIndex = content.length - 1;
  if (!fold) {
    // While the turn runs the message shows only what is happening right now: the reply
    // text written so far, and the single step currently on — the block being written, the
    // tool call most recently announced. "Currently on" deliberately includes a step that
    // has just **finished**: real agents report a tool's output only in the update that
    // closes it (Hermes: `tool_call` carries the command, `tool_call_update` carries the
    // result 400 ms later), so dropping the card the moment it completes means its content
    // is never on screen at all — the run looks like it is only thinking. The card leaves
    // when the next step is announced, which is also the one moment the content above it
    // settles down by that height. The whole run — every step in order, plus the text
    // between them — comes back behind the worked-for fold once the turn ends.
    const last = content[lastIndex];
    return (
      <div className="min-w-0 max-w-full space-y-1">
        {content.map((part, index) => {
          if (part.type === "text") {
            return renderAssistantPart(part, index, locale, page, live, lastIndex, false);
          }
          if (index !== lastIndex) return null;
          return (
            <div key={index} data-live-step="visible">
              {renderAssistantPart(part, index, locale, page, live, lastIndex, hasToolCallAfter(content, index))}
            </div>
          );
        })}
        {last.type === "tool-call" && toolFinished(last) ? (
          <div className="text-[12px] text-[var(--muted)]">{t(locale, "waiting")}</div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="min-w-0 max-w-full space-y-1">
      <TextFold label={processLabel(locale, durationMs)} paneClass="cs-process-scroll space-y-1">
        {process.map((part, index) =>
          renderAssistantPart(part, index, locale, page, undefined, undefined, hasToolCallAfter(content, index)),
        )}
      </TextFold>
      {body.map((part, index) =>
        renderAssistantPart(part, cut + index, locale, page, undefined, undefined, false),
      )}
    </div>
  );
  },
  sameAssistant,
);
