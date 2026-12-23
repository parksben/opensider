import type { SystemPermission, SystemPermissionsReport } from "@shared";
import { Archive, ArchiveRestore, ChevronDown, ChevronRight, GitFork, MessageSquare, Monitor, Moon, Pencil, Pin, Plus, Settings, Sun, Trash2, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { Locale, MessageKey } from "../i18n";
import { t } from "../i18n";
import { clampSessionDrawerWidth, isPlaceholderTitle, SESSION_DRAWER_MAX, SESSION_DRAWER_MIN, type Session } from "../persist";
import { groupSessions, type SessionGroupId } from "../session-groups";
import type { ThemePreference } from "../theme";
import { releaseCheckLabelKey, type ReleaseCheckState } from "../version";
import { ConfirmPopover } from "./ConfirmPopover";
import { IconButton } from "./IconButton";
import { RippleButton } from "./RippleButton";
import { SystemPermissionsPanel } from "./SystemPermissionsPanel";

type DrawerTab = "sessions" | "settings";

const GROUP_KEYS = {
  pinned: "sessionGroupPinned",
  today: "sessionGroupToday",
  lastSevenDays: "sessionGroupLastSevenDays",
  older: "sessionGroupOlder",
  archived: "sessionGroupArchived",
} as const satisfies Record<SessionGroupId, MessageKey>;

/** Undo the body-level styles the resize drag sets, so they cannot outlive it. */
function clearResizeBodyStyles(): void {
  document.body.style.removeProperty("cursor");
  document.body.style.removeProperty("user-select");
}

function displayTitle(session: Session, locale: Locale): string {
  return isPlaceholderTitle(session.title) ? t(locale, "untitled") : session.title.trim();
}

function matchesSession(session: Session, query: string, locale: Locale): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return displayTitle(session, locale).toLowerCase().includes(needle);
}

function formatSessionWhen(iso: string, locale: Locale): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.round((ts - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat(locale === "zh" ? "zh-CN" : "en", { numeric: "auto" });
  if (abs < 45) return rtf.format(diffSec, "second");
  if (abs < 45 * 60) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 22 * 3600) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 26 * 86400) return rtf.format(Math.round(diffSec / 86400), "day");
  if (abs < 8 * 7 * 86400) return rtf.format(Math.round(diffSec / (7 * 86400)), "week");
  return new Date(ts).toLocaleDateString(locale === "zh" ? "zh-CN" : "en", {
    month: "short",
    day: "numeric",
  });
}

export function SessionDrawer({
  locale,
  theme,
  width,
  sessions,
  selectedId,
  runningIds,
  onWidth,
  onSelect,
  onRename,
  onDelete,
  onPin,
  onRestore,
  onNewSession,
  onClose,
  onLocale,
  onTheme,
  versions,
  checkState,
  onCheckUpdate,
  onShowUninstall,
  systemPermissions,
  permissionsLoading,
  onRefreshPermissions,
  onOpenPermissions,
}: {
  locale: Locale;
  theme: ThemePreference;
  width: number;
  sessions: Session[];
  selectedId: string;
  runningIds: string[];
  onWidth: (width: number) => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onPin: (id: string) => void;
  onRestore: (id: string) => void;
  onNewSession: () => void;
  onClose: () => void;
  onLocale: (locale: Locale) => void;
  onTheme: (theme: ThemePreference) => void;
  /** 扩展自身版本、桥接版本与最新 release 的 tag（桥接/最新未知时缺省）。 */
  versions: { extension: string; bridge?: string; latest?: string };
  /** 手动检查更新的可见状态。 */
  checkState: ReleaseCheckState;
  onCheckUpdate: () => void;
  /** 开卸载模态窗。 */
  onShowUninstall: () => void;
  systemPermissions?: SystemPermissionsReport;
  permissionsLoading: boolean;
  onRefreshPermissions: () => void;
  onOpenPermissions: (capabilities?: SystemPermission[]) => void;
}) {
  const label = (key: MessageKey) => t(locale, key);
  const [tab, setTab] = useState<DrawerTab>("sessions");
  const [query, setQuery] = useState("");
  const [highlightId, setHighlightId] = useState(selectedId);
  const [editingId, setEditingId] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<SessionGroupId>>(
    () => new Set<SessionGroupId>(["archived"]),
  );
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; title: string }>();
  const filterRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const confirmIgnoreRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{ startX: number; startWidth: number } | undefined>(undefined);

  const refreshPermissionsRef = useRef(onRefreshPermissions);
  refreshPermissionsRef.current = onRefreshPermissions;
  useEffect(() => {
    if (tab === "settings") refreshPermissionsRef.current();
  }, [tab, locale]);

  const deleteAnchor = (id?: string) =>
    (id ? listRef.current?.querySelector<HTMLElement>(`[data-delete-anchor="${CSS.escape(id)}"]`) : null) ?? null;

  const groups = useMemo(() => {
    return groupSessions(sessions.filter((session) => matchesSession(session, query, locale)));
  }, [locale, query, sessions]);

  const visible = useMemo(
    () => groups.flatMap((group) => (collapsed.has(group.id) ? [] : group.sessions)),
    [collapsed, groups],
  );

  const toggleGroup = (id: SessionGroupId) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const moveHighlight = (delta: number) => {
    if (visible.length === 0) return;
    const idx = visible.findIndex((session) => session.id === highlightId);
    const from = idx >= 0 ? idx : 0;
    setHighlightId(visible[(from + delta + visible.length) % visible.length].id);
  };

  const onFilterChange = (value: string) => {
    setQuery(value);
    const next = groupSessions(sessions.filter((session) => matchesSession(session, value, locale))).flatMap(
      (group) => group.sessions,
    );
    setHighlightId((id) => (next.some((session) => session.id === id) ? id : (next[0]?.id ?? "")));
  };

  useEffect(() => {
    if (tab !== "sessions") return;
    const focus = () => filterRef.current?.focus();
    const frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [tab]);

  useEffect(() => {
    setHighlightId((id) => (visible.some((session) => session.id === id) ? id : (selectedId || visible[0]?.id || "")));
  }, [selectedId, visible]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      const inDrawer = target instanceof Node && !!rootRef.current?.contains(target);
      const inField =
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLInputElement && target !== filterRef.current);
      if (event.key === "Escape") {
        if (confirmDelete) {
          event.preventDefault();
          setConfirmDelete(undefined);
          return;
        }
        if (inField) return;
        event.preventDefault();
        if (query && inDrawer && target === filterRef.current) {
          onFilterChange("");
          return;
        }
        if (!inField) onClose();
        return;
      }
      if (tab !== "sessions" || !inDrawer || editingId) return;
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
      if (event.key === "Enter" && target === filterRef.current) {
        event.preventDefault();
        const chosen = visible.find((session) => session.id === highlightId) ?? visible[0];
        if (chosen) onSelect(chosen.id);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [confirmDelete, editingId, highlightId, onClose, onSelect, query, tab, visible]);

  useEffect(() => {
    if (confirmDelete && !sessions.some((session) => session.id === confirmDelete.id)) {
      setConfirmDelete(undefined);
    }
    confirmIgnoreRef.current = deleteAnchor(confirmDelete?.id);
  }, [confirmDelete, sessions]);

  useLayoutEffect(() => {
    if (!highlightId) return;
    const item = listRef.current?.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(highlightId)}"]`);
    item?.scrollIntoView({ block: "nearest" });
  }, [highlightId]);

  useEffect(() => {
    const onResize = () => onWidth(clampSessionDrawerWidth(width));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [onWidth, width]);

  useEffect(() => clearResizeBodyStyles, []);

  useEffect(() => {
    const move = (event: globalThis.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      onWidth(clampSessionDrawerWidth(drag.startWidth + (drag.startX - event.clientX)));
    };
    const stop = () => {
      if (!dragRef.current) return;
      dragRef.current = undefined;
      setDragging(false);
      clearResizeBodyStyles();
    };
    // 拖拽期间 body 上的 `user-select: none` 必须能收回来。指针移出 iframe（拖进编辑器/窗口外）
    // 时本帧收不到 pointerup，样式就永久留在 body 上，之后整个面板都划不了词。pointer capture
    // 会把后续事件重定向回分隔条，blur 兜住窗口失焦，卸载时由上面那个 effect 清一次。
    const onBlur = () => {
      if (!dragRef.current) return;
      dragRef.current = undefined;
      setDragging(false);
      clearResizeBodyStyles();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("blur", onBlur);
    };
  }, [onWidth]);

  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragRef.current = { startX: event.clientX, startWidth: width };
    setDragging(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    // 没有 capture 时，指针一旦移出 iframe，上面所有 window 监听都收不到收尾事件。
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // capture 不可用：仍靠 window/blur 兜底。
    }
  };

  return (
    <aside
      ref={rootRef}
      role="complementary"
      aria-label={tab === "settings" ? label("drawerTabSettings") : label("drawerTabSessions")}
      style={{ width }}
      className={`relative flex h-full min-h-0 shrink-0 flex-col border-l border-[var(--line)] bg-[var(--panel)] ${
        dragging ? "" : "transition-[width] duration-150 ease-out"
      }`}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={label("resizeSessionSidebar")}
        aria-valuenow={width}
        aria-valuemin={SESSION_DRAWER_MIN}
        aria-valuemax={SESSION_DRAWER_MAX}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            onWidth(clampSessionDrawerWidth(width + 16));
          }
          if (event.key === "ArrowRight") {
            event.preventDefault();
            onWidth(clampSessionDrawerWidth(width - 16));
          }
        }}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none before:absolute before:inset-y-0 before:left-[3px] before:w-px before:bg-transparent hover:before:bg-[var(--brass)]"
      />
      <div
        className={`pointer-events-none absolute inset-y-0 left-0 w-px ${
          dragging ? "bg-[var(--brass)]" : "bg-transparent"
        }`}
      />
      <div className="flex shrink-0 border-b border-[var(--line)]">
        {(["sessions", "settings"] as const).map((id) => {
          const active = tab === id;
          return (
            <RippleButton
              key={id}
              onClick={() => setTab(id)}
              aria-selected={active}
              className={`flex flex-1 items-center justify-center gap-1 px-2.5 py-1.5 text-[12px] ${
                active ? "bg-[var(--hover-strong)] text-[var(--text)]" : "text-[var(--muted)]"
              }`}
            >
              {id === "sessions" ? <MessageSquare size={13} /> : <Settings size={13} />}
              {label(id === "sessions" ? "drawerTabSessions" : "drawerTabSettings")}
            </RippleButton>
          );
        })}
      </div>
      {tab === "settings" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2.5 py-3">
          <PrefixedSelect
            label={label("settingTheme")}
            value={theme}
            options={[
              { id: "light", name: label("themeLight"), icon: Sun },
              { id: "dark", name: label("themeDark"), icon: Moon },
              { id: "system", name: label("themeSystem"), icon: Monitor },
            ]}
            onChange={onTheme}
          />
          <PrefixedSelect
            label={label("settingLanguage")}
            value={locale}
            options={[
              { id: "zh", name: "简体中文" },
              { id: "en", name: "English" },
            ]}
            onChange={onLocale}
          />
          <SystemPermissionsPanel
            locale={locale}
            report={systemPermissions}
            loading={permissionsLoading}
            onRefresh={onRefreshPermissions}
            onOpen={onOpenPermissions}
          />
          <VersionPanel
            label={label}
            versions={versions}
            checkState={checkState}
            onCheckUpdate={onCheckUpdate}
            onShowUninstall={onShowUninstall}
          />        </div>
      ) : (
        <>
      <div className="flex shrink-0 items-center px-2.5 pt-2">
        <input
          ref={filterRef}
          type="text"
          value={query}
          autoComplete="off"
          spellCheck={false}
          aria-label={label("filterSessions")}
          placeholder={label("filterSessions")}
          className="cs-model-filter w-full min-w-0 bg-transparent py-3 text-[12px] text-[var(--text)] placeholder:text-[var(--muted)]"
          onChange={(event) => onFilterChange(event.target.value)}
        />
      </div>
      <div className="shrink-0 px-2.5 pb-1.5 pt-1">
        <RippleButton
          onClick={onNewSession}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--line)] bg-[color-mix(in_oklab,var(--panel-2)_80%,transparent)] px-2.5 py-1.5 text-[12.5px] text-[var(--text)]"
        >
          <Plus size={14} />
          {label("newChat")}
        </RippleButton>
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pb-2">
        {groups.length === 0 ? (
          <p className="px-2.5 py-1.5 text-[12px] text-[var(--muted)]">{label("noMatchingSessions")}</p>
        ) : (
          groups.map((group) => {
            const open = !collapsed.has(group.id);
            return (
            <section key={group.id} className="pt-1">
              <RippleButton
                type="button"
                aria-expanded={open}
                aria-label={`${label(GROUP_KEYS[group.id])}. ${open ? label("collapseSessionGroup") : label("expandSessionGroup")}`}
                onClick={() => toggleGroup(group.id)}
                className="flex w-full items-center justify-between gap-2 px-2.5 pb-1.5 pt-2.5 text-left"
              >
                <span className="flex min-w-0 items-center gap-0.5">
                  <span
                    className={`text-[10px] font-medium tracking-[0.08em] text-[var(--muted)] ${
                      locale === "en" ? "uppercase" : ""
                    }`}
                  >
                    {label(GROUP_KEYS[group.id])}
                  </span>
                  {open ? (
                    <ChevronDown size={10} className="shrink-0 text-[var(--muted)]" />
                  ) : (
                    <ChevronRight size={10} className="shrink-0 text-[var(--muted)]" />
                  )}
                </span>
                <span className="text-[10px] tabular-nums text-[var(--muted)]">{group.sessions.length}</span>
              </RippleButton>
              {open ? (
              <ul>
                {group.sessions.map((session) => {
                  const active = session.id === selectedId;
                  const highlighted = session.id === highlightId;
                  const editing = editingId === session.id;
                  const running = runningIds.includes(session.id);
                  const pinned = Boolean(session.pinnedAt);
                  const archived = Boolean(session.archivedAt);
                  return (
                    <li key={session.id} className="group/session" data-session-id={session.id}>
                      <div
                        className={`flex w-full items-start gap-1.5 px-1.5 py-3.5 ${
                          highlighted ? "bg-[var(--hover-strong)]" : ""
                        } ${active && !highlighted ? "bg-[color-mix(in_oklab,var(--brass)_16%,transparent)]" : ""}`}
                        onPointerEnter={() => setHighlightId(session.id)}
                      >
                        <span className="flex h-6 w-3.5 shrink-0 items-center justify-center">
                          {running ? (
                            <span className="cs-braille-spin" aria-label={label("sessionRunning")} />
                          ) : archived ? (
                            <Archive size={11} className="text-[var(--muted)]" aria-label={label("sessionGroupArchived")} />
                          ) : (
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                active ? "bg-[var(--brass)]" : "bg-[var(--line)]"
                              }`}
                            />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          {editing ? (
                            <div className="flex h-6 min-w-0 items-center">
                              <SessionTitleInput
                                initial={isPlaceholderTitle(session.title) ? "" : session.title}
                                placeholder={label("untitled")}
                                onCancel={() => setEditingId(undefined)}
                                onCommit={(title) => {
                                  onRename(session.id, title);
                                  setEditingId(undefined);
                                }}
                              />
                            </div>
                          ) : (
                            <div className="flex min-w-0 items-start">
                              <button
                                type="button"
                                onClick={() => (archived ? onRestore(session.id) : onSelect(session.id))}
                                title={displayTitle(session, locale)}
                                className="min-w-0 flex-1 text-left"
                              >
                                <span className="block h-6 truncate text-[12.5px] leading-6">
                                  {displayTitle(session, locale)}
                                </span>
                                <SessionMeta locale={locale} running={running} session={session} />
                              </button>
                              <div
                                className={`h-6 shrink-0 items-center ${
                                  confirmDelete?.id === session.id ? "flex" : "hidden group-hover/session:flex"
                                }`}
                              >
                                {archived ? (
                                  <IconButton
                                    side="top"
                                    label={label("restoreSession")}
                                    onClick={() => onRestore(session.id)}
                                    className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] disabled:opacity-40"
                                  >
                                    <ArchiveRestore size={12} />
                                  </IconButton>
                                ) : (
                                  <>
                                    <IconButton
                                      side="top"
                                      label={pinned ? label("unpinSession") : label("pinSession")}
                                      onClick={() => onPin(session.id)}
                                      className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] disabled:opacity-40"
                                    >
                                      <Pin size={12} className={pinned ? "fill-current" : undefined} />
                                    </IconButton>
                                    <IconButton
                                      side="top"
                                      label={label("rename")}
                                      onClick={() => setEditingId(session.id)}
                                      className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] disabled:opacity-40"
                                    >
                                      <Pencil size={12} />
                                    </IconButton>
                                  </>
                                )}
                                <span data-delete-anchor={session.id}>
                                  <IconButton
                                    side="top"
                                    label={label("deleteSession")}
                                    aria-haspopup="dialog"
                                    aria-expanded={confirmDelete?.id === session.id}
                                    onClick={(event) => {
                                      event.currentTarget.blur();
                                      setConfirmDelete((current) =>
                                        current?.id === session.id
                                          ? undefined
                                          : { id: session.id, title: displayTitle(session, locale) },
                                      );
                                    }}
                                    className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] disabled:opacity-40"
                                  >
                                    <Trash2 size={12} />
                                  </IconButton>
                                </span>
                              </div>
                            </div>
                          )}
                          {editing ? <SessionMeta locale={locale} running={running} session={session} /> : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              ) : null}
            </section>
            );
          })
        )}
      </div>
        </>
      )}
      <ConfirmPopover
        open={Boolean(confirmDelete)}
        title={label("deleteSessionConfirmTitle")}
        description={
          confirmDelete ? (
            <>
              <p className="truncate" title={confirmDelete.title}>
                {confirmDelete.title}
              </p>
              <p className="mt-0.5">{label("deleteSessionConfirmDetail")}</p>
            </>
          ) : null
        }
        confirmLabel={label("deleteSessionConfirmAction")}
        cancelLabel={label("deleteSessionCancel")}
        ignoreRef={confirmIgnoreRef}
        getAnchorRect={() =>
          deleteAnchor(confirmDelete?.id)?.getBoundingClientRect()
        }
        onCancel={() => setConfirmDelete(undefined)}
        onConfirm={() => {
          const id = confirmDelete?.id;
          setConfirmDelete(undefined);
          if (id) onDelete(id);
        }}
      />
    </aside>
  );
}

function VersionPanel({
  label,
  versions,
  checkState,
  onCheckUpdate,
  onShowUninstall,
}: {
  label: (key: MessageKey) => string;
  versions: { extension: string; bridge?: string; latest?: string };
  /** 手动检查更新的状态：检查中 / 暂无新版本 / 检查失败都由它驱动按钮文案。 */
  checkState: ReleaseCheckState;
  onCheckUpdate: () => void;
  /** 开卸载模态窗（提示词在 platform.ts 里，与 README 逐字一致）。 */
  onShowUninstall: () => void;
}) {
  const unknown = label("versionUnknown");
  const feedback = checkState === "current" || checkState === "failed";
  const buttonClass =
    "rounded-md border border-[var(--line)] px-2.5 py-1.5 text-center text-[12px] text-[var(--text)] hover:bg-[var(--hover)]";

  return (
    <div className="mt-1 flex flex-col gap-1.5 rounded-lg border border-[var(--line)] px-2.5 py-2.5">
      <span className="text-[12px] text-[var(--muted)]">{label("settingVersions")}</span>
      <VersionRow name={label("versionExtension")} value={versions.extension || unknown} />
      <VersionRow name={label("versionBridge")} value={versions.bridge || unknown} />
      <VersionRow name={label("versionLatest")} value={versions.latest || unknown} />
      <RippleButton onClick={onCheckUpdate} className={`mt-1 ${buttonClass}`}>
        <span className={feedback ? (checkState === "failed" ? "text-[var(--bad)]" : "text-[var(--ok)]") : ""}>
          {label(releaseCheckLabelKey(checkState))}
        </span>
      </RippleButton>
      <RippleButton onClick={onShowUninstall} className={buttonClass}>
        {label("uninstallAction")}
      </RippleButton>
    </div>
  );
}

function VersionRow({ name, value }: { name: string; value: string }) {
  return (
    <span className="flex items-center gap-2 text-[12px]">
      <span className="shrink-0 text-[var(--muted)]">{name}</span>
      <span className="min-w-0 flex-1 truncate text-right text-[var(--text)]">{value}</span>
    </span>
  );
}

function PrefixedSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ id: T; name: string; icon?: LucideIcon }>;
  onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = options.find((option) => option.id === value);
  const current = selected?.name ?? value;
  const CurrentIcon = selected?.icon;

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <RippleButton
        type="button"
        aria-label={`${label}: ${current}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-[var(--line)] bg-[color-mix(in_oklab,var(--panel-2)_80%,transparent)] px-2.5 text-left"
      >
        <span className="shrink-0 text-[12px] text-[var(--muted)]">{label}</span>
        {CurrentIcon ? <CurrentIcon size={14} className="shrink-0 text-[var(--text)]" /> : null}
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--text)]">{current}</span>
        <ChevronDown size={14} className="shrink-0 text-[var(--muted)]" />
      </RippleButton>
      {open ? (
        <div className="absolute left-0 right-0 top-full z-[80] mt-1 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)] py-1 shadow-xl">
          {options.map((option) => {
            const active = option.id === value;
            const Icon = option.icon;
            return (
              <RippleButton
                key={option.id}
                onClick={() => {
                  onChange(option.id);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[12.5px] ${
                  active ? "bg-[var(--hover-strong)] text-[var(--text)]" : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                {Icon ? <Icon size={14} className="shrink-0" /> : null}
                {option.name}
              </RippleButton>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function SessionMeta({
  locale,
  session,
  running,
}: {
  locale: Locale;
  session: Session;
  running?: boolean;
}) {
  return (
    <span className="mt-0.5 flex items-center gap-1 text-[10.5px] text-[var(--muted)]">
      {running ? (
        t(locale, "sessionRunning")
      ) : session.parentId ? (
        <>
          <GitFork size={10} />
          {t(locale, "forked")}
        </>
      ) : (
        formatSessionWhen(session.updatedAt, locale)
      )}
    </span>
  );
}

function SessionTitleInput({
  initial,
  placeholder,
  onCommit,
  onCancel,
}: {
  initial: string;
  placeholder?: string;
  onCommit: (title: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial);
  const skipBlur = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  return (
    <input
      ref={ref}
      value={value}
      placeholder={placeholder}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        if (skipBlur.current) return;
        onCommit(value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          skipBlur.current = true;
          onCommit(value);
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          skipBlur.current = true;
          onCancel();
        }
      }}
      className="w-full rounded border border-[var(--line)] bg-[var(--ink)] px-1 py-0.5 text-[12.5px] text-[var(--text)] outline-none"
    />
  );
}
