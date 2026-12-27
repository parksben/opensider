import type { AgentProgress, HostStatusState } from "@shared";
import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, RotateCw, Unplug } from "lucide-react";
import type { Locale } from "../i18n";
import { t } from "../i18n";
import { isPlaceholderTitle, type MainTab } from "../persist";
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
  onRetry,
  onToggleDrawerMode,
}: {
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
              : tab === "feishuGroups"
                ? label("connectorsGroups")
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
  const rowRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const [titleLayout, setTitleLayout] = useState({ leftOverflow: 0, rightOverflow: 0, inset: 24 });

  useLayoutEffect(() => {
    const update = () => {
      const row = rowRef.current;
      if (!row) return;
      const rect = row.getBoundingClientRect();
      const viewport = window.innerWidth;
      const leftOverflow = Math.max(0, Math.round(rect.left));
      const rightOverflow = Math.max(0, Math.round(viewport - rect.right));
      const left = leftRef.current?.offsetWidth ?? 0;
      const right = rightRef.current?.offsetWidth ?? 0;
      const inset = Math.max(leftOverflow + left, rightOverflow + right) + 24;
      setTitleLayout((current) =>
        current.leftOverflow === leftOverflow &&
        current.rightOverflow === rightOverflow &&
        current.inset === inset
          ? current
          : { leftOverflow, rightOverflow, inset },
      );
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (rowRef.current) observer?.observe(rowRef.current);
    if (leftRef.current) observer?.observe(leftRef.current);
    if (rightRef.current) observer?.observe(rightRef.current);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [hasLeftControl, showStatus, Boolean(retryButton)]);

  return (
    <header className="relative z-40 bg-[var(--surface)] px-3 py-2.5">
      <div ref={rowRef} className="relative flex min-h-7 min-w-0 items-center">
        {hasLeftControl ? (
          <div ref={leftRef} className="flex shrink-0 items-center justify-start">
            {leftControl}
          </div>
        ) : null}
        <div
          className="pointer-events-none absolute top-1/2 flex -translate-y-1/2 justify-center"
          style={{
            left: -titleLayout.leftOverflow,
            right: -titleLayout.rightOverflow,
            paddingLeft: titleLayout.inset,
            paddingRight: titleLayout.inset,
          }}
        >
          <div className="pointer-events-none flex w-full min-w-0 items-center justify-center gap-1.5">
            <div
              title={title}
              className="pointer-events-auto min-w-0 truncate whitespace-nowrap text-center text-[14px] font-medium tracking-tight text-[var(--text)]"
            >
              {title}
            </div>
            {!detailHeader && typeof count === "number" ? (
              <span className="pointer-events-auto shrink-0 rounded-full bg-[var(--hover)] px-1.5 py-0.5 text-[10.5px] leading-none text-[var(--muted)]">
                {count}
              </span>
            ) : null}
          </div>
        </div>
        <div ref={rightRef} className="ml-auto flex shrink-0 items-center justify-end gap-1.5">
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
