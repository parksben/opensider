import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { ChatMessage } from "../chat-types";
import type { Locale, MessageKey } from "../i18n";
import { t } from "../i18n";
import { displayMentionText } from "../mentions";
import { stripEnvPrompt, textOf } from "../persist";
import { atThreadBottom } from "../thread-follow";
import { activeThreadNavId, sameUserMessages, threadNavPreview, type ThreadNavItem } from "../thread-nav";
import { OverlayScrollArea } from "./OverlayScrollbar";

const CLOSE_DELAY_MS = 140;
const JUMP_MARGIN_PX = 16;
const ACTIVE_THRESHOLD_PX = 24;

function ThreadNavView({
  locale,
  sessionId,
  messages,
  threadRef,
}: {
  locale: Locale;
  sessionId: string;
  messages: ChatMessage[];
  threadRef: RefObject<HTMLDivElement | null>;
}) {
  const label = (key: MessageKey) => t(locale, key);
  const items = useMemo<ThreadNavItem[]>(
    () =>
      messages
        .filter((message) => message.role === "user")
        .map((message) => {
          const text = threadNavPreview(displayMentionText(stripEnvPrompt(textOf(message.content))));
          const attachments = (message.attachments ?? []).map((item) => item.name).join(", ");
          return { id: message.id, text: text || threadNavPreview(attachments) };
        }),
    [messages],
  );
  const signature = items.map((item) => item.id).join("|");
  const [activeId, setActiveId] = useState<string | undefined>(items[0]?.id);
  const [hoveredId, setHoveredId] = useState<string | undefined>();
  const [open, setOpen] = useState(false);
  const closeTimerRef = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
    setHoveredId(undefined);
  }, [sessionId]);

  useEffect(() => {
    if (!open) setHoveredId(undefined);
  }, [open]);

  useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);

  useEffect(() => {
    const scroller = threadRef.current;
    if (!scroller) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const nodes = Array.from(scroller.querySelectorAll<HTMLElement>("[data-user-turn-id]"));
      if (nodes.length === 0) return;
      const ids = nodes.map((node) => node.dataset.userTurnId ?? "");
      if (atThreadBottom(scroller.scrollTop)) {
        setActiveId(ids[ids.length - 1]);
        return;
      }
      const threshold = scroller.getBoundingClientRect().top + ACTIVE_THRESHOLD_PX;
      const tops = nodes.map((node) => node.getBoundingClientRect().top);
      setActiveId(activeThreadNavId(ids, tops, threshold, false));
    };
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    const body = scroller.querySelector<HTMLElement>("[data-thread-body]");
    if (body) observer.observe(body);
    return () => {
      window.cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      observer.disconnect();
    };
  }, [signature, sessionId, threadRef]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Keep the active entry visible inside the scrollable list. Adjust the list's own
  // scrollTop instead of scrollIntoView so the transcript behind it never scrolls.
  useLayoutEffect(() => {
    if (!open || !activeId) return;
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>(
      `[data-thread-nav-item="${CSS.escape(activeId)}"]`,
    );
    if (!list || !item) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    list.scrollTop += itemRect.top - listRect.top - (listRect.height - itemRect.height) / 2;
  }, [open, activeId]);

  useLayoutEffect(() => {
    if (!open || !hoveredId) return;
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>(
      `[data-thread-nav-item="${CSS.escape(hoveredId)}"]`,
    );
    if (!list || !item) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    if (itemRect.top >= listRect.top && itemRect.bottom <= listRect.bottom) return;
    const margin = 4;
    if (itemRect.top < listRect.top) {
      list.scrollTop += itemRect.top - listRect.top - margin;
    } else {
      list.scrollTop += itemRect.bottom - listRect.bottom + margin;
    }
  }, [open, hoveredId]);

  if (items.length === 0) return null;

  const openNav = () => {
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = 0;
    setOpen(true);
  };
  const closeNavSoon = () => {
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = 0;
      setOpen(false);
    }, CLOSE_DELAY_MS);
  };

  const jumpTo = (id: string) => {
    const scroller = threadRef.current;
    const target = scroller?.querySelector<HTMLElement>(
      `[data-user-turn-id="${CSS.escape(id)}"]`,
    );
    if (!scroller || !target) return;
    const scrollerRect = scroller.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const fits = targetRect.height <= scroller.clientHeight - JUMP_MARGIN_PX * 2;
    const desiredTop = fits ? JUMP_MARGIN_PX : 0;
    const delta = targetRect.top - scrollerRect.top - desiredTop;
    if (Math.abs(delta) > 1) {
      scroller.scrollBy({ top: delta, behavior: "smooth" });
    }
    setActiveId(id);
  };

  return (
    <div className="pointer-events-none absolute inset-y-0 right-2.5 z-20 flex items-center">
      <div
        role="navigation"
        aria-label={label("threadNav")}
        data-thread-nav=""
        tabIndex={0}
        onPointerEnter={openNav}
        onPointerLeave={closeNavSoon}
        onFocus={openNav}
        onBlur={closeNavSoon}
        className="cs-thread-nav pointer-events-auto flex max-h-[min(22rem,60vh)] flex-col items-center gap-[3px] overflow-y-auto px-[5px] py-[9px] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--brass)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-label={item.text || label("threadNavJump")}
            aria-current={item.id === activeId ? "true" : undefined}
            data-thread-nav-dot={item.id}
            data-active={item.id === activeId ? "true" : undefined}
            onClick={() => jumpTo(item.id)}
            onPointerEnter={() => {
              openNav();
              setHoveredId(item.id);
            }}
            onPointerLeave={() =>
              setHoveredId((current) => (current === item.id ? undefined : current))
            }
            onFocus={() => {
              openNav();
              setHoveredId(item.id);
            }}
            onBlur={() =>
              setHoveredId((current) => (current === item.id ? undefined : current))
            }
            className="cs-thread-nav-dot"
          />
        ))}
      </div>
      {open ? (
        <div
          role="tooltip"
          data-thread-nav-list=""
          aria-label={label("threadNav")}
          onPointerEnter={openNav}
          onPointerLeave={closeNavSoon}
          onFocus={openNav}
          onBlur={closeNavSoon}
          className="pointer-events-auto absolute right-full top-1/2 z-30 mr-2 flex max-h-[70%] w-64 max-w-[calc(100vw-3rem)] -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)] py-1 shadow-lg"
        >
          <OverlayScrollArea scrollerRef={listRef} wrapperClassName="min-h-0 flex-1">
            {items.map((item) => {
              const active = item.id === activeId;
              const preview = !active && item.id === hoveredId;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.text}
                  data-thread-nav-item={item.id}
                  data-preview={preview ? "true" : undefined}
                  aria-current={active ? "true" : undefined}
                  onClick={() => jumpTo(item.id)}
                  className={`block w-full truncate px-3 py-1.5 text-left text-[12px] ${
                    active
                      ? "bg-[var(--hover)] text-[var(--text)]"
                      : preview
                        ? "bg-[var(--hover-strong)] text-[var(--text)]"
                        : "text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
                  }`}
                >
                  {item.text || label("threadNavJump")}
                </button>
              );
            })}
          </OverlayScrollArea>
        </div>
      ) : null}
    </div>
  );
}

export const ThreadNav = memo(ThreadNavView, (prev, next) => {
  if (prev.locale !== next.locale || prev.sessionId !== next.sessionId || prev.threadRef !== next.threadRef) {
    return false;
  }
  return sameUserMessages(prev.messages, next.messages);
});
