import type { AgentProgress, HostStatusState } from "@shared";
import { ChevronLeft, RotateCw, Unplug } from "lucide-react";
import type { Locale } from "../i18n";
import { t } from "../i18n";
import { isPlaceholderTitle, type MainTab } from "../persist";
import { FeishuIcon } from "./brand-icons";
import { IconButton } from "./IconButton";
import { RippleButton } from "./RippleButton";

// VS Code Codicon layout-sidebar-right, mirrored so the filled pane sits on the left
// to match the left-docked session drawer.
function LayoutSidebarLeftIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
      <path transform="translate(16 0) scale(-1 1)" d="M12.5 1C13.881 1 15 2.119 15 3.5V12.5C15 13.881 13.881 15 12.5 15H3.5C2.119 15 1 13.881 1 12.5V3.5C1 2.119 2.119 1 3.5 1H12.5ZM9 14V2H3.5C2.672 2 2 2.672 2 3.5V12.5C2 13.328 2.672 14 3.5 14H9Z" />
    </svg>
  );
}

// VS Code Codicon layout-sidebar-right-off, mirrored so the pane sits on the left.
function LayoutSidebarLeftOffIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
      <path transform="translate(16 0) scale(-1 1)" d="M12.5 1H3.5C2.122 1 1 2.122 1 3.5V12.5C1 13.879 2.122 15 3.5 15H12.5C13.878 15 15 13.879 15 12.5V3.5C15 2.122 13.878 1 12.5 1ZM2 12.5V3.5C2 2.673 2.673 2 3.5 2H9V14H3.5C2.673 14 2 13.327 2 12.5ZM14 12.5C14 13.327 13.327 14 12.5 14H10V2H12.5C13.327 2 14 2.673 14 3.5V12.5Z" />
    </svg>
  );
}

export function Header({
  locale,
  tab,
  status,
  error,
  progress,
  sessionTitle,
  count,
  drawerPinned,
  detailHeader,
  feishuChat,
  onRetry,
  onToggleDrawerMode,
}: {
  feishuChat?: { label: string; active?: boolean; busy?: boolean; onChat: () => void };
  locale: Locale;
  tab: MainTab;
  status: HostStatusState;
  error?: string;
  progress?: AgentProgress;
  sessionTitle: string;
  count?: number;
  drawerPinned?: boolean;
  detailHeader?: { title: string; backLabel: string; onBack: () => void };
  onRetry?: () => void;
  onToggleDrawerMode?: () => void;
}) {
  const label = (key: Parameters<typeof t>[1]) => t(locale, key);
  const unnamed = isPlaceholderTitle(sessionTitle);
  const title =
    detailHeader?.title ??
    (tab === "sessions"
      ? unnamed
        ? label("untitled")
        : sessionTitle.trim()
      : tab === "crons"
        ? label("navCrons")
        : tab === "quicks"
          ? label("navQuicks")
          : tab === "agent"
            ? label("navAgent")
            : tab === "connectors"
              ? label("navConnectors")
              : label("drawerTabSettings"));
  // Agent 切换钮在输入框里；顶栏保留最小的连接状态提示与重试。
  const showStatus = status !== "ready";

  const statusChip = showStatus ? (
    <div className="flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-[11px]" title={error}>
      <Unplug
        size={13}
        className={status === "error" || status === "missing" ? "text-[var(--bad)]" : "text-[var(--warn)]"}
      />
      <span className="text-[var(--muted)]">
        {status === "starting"
          ? label("starting")
          : status === "connecting"
            ? progress
              ? `${progress.index}/${progress.total}`
              : label("connecting")
            : label("offline")}
      </span>
    </div>
  ) : null;

  const retryButton =
    (status === "error" || status === "missing") && onRetry ? (
      <RippleButton
        onClick={onRetry}
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--text)]"
      >
        <RotateCw size={12} />
        {label("retry")}
      </RippleButton>
    ) : null;

  const drawerButton =
    tab === "sessions" && onToggleDrawerMode ? (
      <IconButton
        label={drawerPinned ? label("autoHideSessions") : label("pinSessions")}
        onClick={onToggleDrawerMode}
        aria-pressed={drawerPinned === true}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-[var(--hover)] ${
          drawerPinned ? "bg-[var(--hover)] text-[var(--brass)]" : "text-[var(--text)]"
        }`}
      >
        {drawerPinned ? <LayoutSidebarLeftIcon /> : <LayoutSidebarLeftOffIcon />}
      </IconButton>
    ) : null;

  const backButton = detailHeader ? (
    <IconButton
      label={detailHeader.backLabel}
      onClick={detailHeader.onBack}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text)] hover:bg-[var(--hover)]"
    >
      <ChevronLeft size={16} />
    </IconButton>
  ) : null;

  const leftControl = backButton ?? drawerButton;
  const hasLeftControl = Boolean(leftControl);

  return (
    <header className="relative z-40 bg-[var(--surface)] px-3 py-2.5">
      <div
        className={`grid min-h-7 min-w-0 items-center gap-2 ${
          hasLeftControl
            ? "grid-cols-[1.75rem_minmax(0,1fr)_minmax(1.75rem,auto)]"
            : "grid-cols-[minmax(0,1fr)_auto]"
        }`}
      >
        {hasLeftControl ? <div className="flex items-center justify-start">{leftControl}</div> : null}
        <div className="relative flex min-w-0 items-center justify-center px-5">
          <div className="flex min-w-0 max-w-full items-center justify-center gap-1.5">
            <div
              title={title}
              className="min-w-0 truncate whitespace-nowrap text-center text-[14px] font-medium tracking-tight text-[var(--text)]"
            >
              {title}
            </div>
            {!detailHeader && typeof count === "number" ? (
              <span className="shrink-0 rounded-full bg-[var(--hover)] px-1.5 py-0.5 text-[10.5px] leading-none text-[var(--muted)]">
                {count}
              </span>
            ) : null}
            {!detailHeader && feishuChat ? (
              <IconButton
                label={feishuChat.label}
                tooltip={feishuChat.label}
                disabled={feishuChat.busy}
                onClick={feishuChat.onChat}
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--hover)] ${
                  feishuChat.active ? "text-[var(--brass)]" : ""
                } disabled:opacity-50`}
              >
                <FeishuIcon size={14} />
              </IconButton>
            ) : null}
          </div>
        </div>
        <div className="flex min-w-0 shrink-0 items-center justify-end gap-1.5">
          {statusChip}
          {retryButton}
        </div>
      </div>

      {error && status === "error" ? (
        <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--bad)]">{error}</p>
      ) : null}
    </header>
  );
}
