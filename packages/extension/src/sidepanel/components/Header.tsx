import type { AgentProgress, HostStatusState } from "@shared";
import { Bot, MessageSquare, Pin, PinOff, RotateCw, Settings, Unplug } from "lucide-react";
import type { Locale } from "../i18n";
import { t } from "../i18n";
import { isPlaceholderTitle, type MainTab } from "../persist";
import { COMPOSER_ICON_PX } from "../layout";
import { IconButton } from "./IconButton";
import { RippleButton } from "./RippleButton";

export function Header({
  locale,
  tab,
  status,
  error,
  progress,
  sessionTitle,
  drawerPinned,
  onRetry,
  onToggleDrawerMode,
}: {
  locale: Locale;
  tab: MainTab;
  status: HostStatusState;
  error?: string;
  progress?: AgentProgress;
  sessionTitle: string;
  drawerPinned?: boolean;
  onRetry?: () => void;
  onToggleDrawerMode?: () => void;
}) {
  const label = (key: Parameters<typeof t>[1]) => t(locale, key);
  const unnamed = isPlaceholderTitle(sessionTitle);
  const title =
    tab === "sessions"
      ? unnamed
        ? label("untitled")
        : sessionTitle.trim()
      : tab === "agent"
        ? label("navAgent")
        : label("drawerTabSettings");
  const TitleIcon = tab === "sessions" ? MessageSquare : tab === "agent" ? Bot : Settings;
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
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--line)] ${
          drawerPinned ? "bg-[var(--hover-strong)] text-[var(--brass)]" : "text-[var(--text)]"
        }`}
      >
        {drawerPinned ? <Pin size={14} /> : <PinOff size={14} />}
      </IconButton>
    ) : null;

  return (
    <header className="relative z-40 border-b border-[var(--line)] bg-[color-mix(in_oklab,var(--panel)_88%,transparent)] px-3 py-2.5 backdrop-blur">
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <TitleIcon
            size={COMPOSER_ICON_PX}
            aria-hidden
            className="shrink-0 text-[var(--muted)] opacity-80"
          />
          <div
            title={title}
            className="min-w-0 flex-1 truncate whitespace-nowrap text-left text-[14px] font-medium tracking-tight text-[var(--text)]"
          >
            {title}
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-1.5">
          {statusChip}
          {retryButton}
          {drawerButton}
        </div>
      </div>

      {error && status === "error" ? (
        <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--bad)]">{error}</p>
      ) : null}
    </header>
  );
}
