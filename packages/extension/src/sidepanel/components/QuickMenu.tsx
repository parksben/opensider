import type { AutomationQuickCommand } from "@shared";
import { Zap } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  armEnterSuppress,
  atMenuLock,
  blockEnterEvent,
  closeAtMenuLock,
  isEnterKey,
  openAtMenuLock,
  releaseEnterSuppress,
} from "../at-menu-lock";
import { automationText } from "../automation-copy";
import type { Locale } from "../i18n";
import { OverlayScrollbar } from "./OverlayScrollbar";
import { RippleButton } from "./RippleButton";

const SAFE = 16;
const GAP = 6;
const WIDTH = 248;
const MAX_HEIGHT = 240;

type MenuPos = { top?: number; bottom?: number; left: number; width: number; maxHeight: number; ready: boolean };

function placeMenu(anchor: DOMRect, vw: number, vh: number): Omit<MenuPos, "ready"> {
  const width = Math.min(WIDTH, Math.max(120, vw - SAFE * 2));
  const spaceAbove = Math.max(0, anchor.top - SAFE - GAP);
  const spaceBelow = Math.max(0, vh - SAFE - anchor.bottom - GAP);
  const above = spaceAbove >= 120 || spaceAbove > spaceBelow;
  const available = above ? spaceAbove : spaceBelow;
  const maxHeight = Math.max(72, Math.min(MAX_HEIGHT, available));
  let left = anchor.left;
  if (left + width > vw - SAFE) left = vw - SAFE - width;
  if (left < SAFE) left = SAFE;
  if (above) return { bottom: vh - anchor.top + GAP, left, width, maxHeight };
  return { top: anchor.bottom + GAP, left, width, maxHeight };
}

export function QuickMenu({
  open,
  locale,
  query,
  commands,
  ignoreRef,
  getAnchorRect,
  onSelect,
  onClose,
}: {
  open: boolean;
  locale: Locale;
  query: string;
  commands: AutomationQuickCommand[];
  ignoreRef?: RefObject<HTMLElement | null>;
  getAnchorRect?: () => DOMRect | undefined;
  onSelect: (command: AutomationQuickCommand) => void;
  onClose: () => void;
}) {
  const text = automationText(locale);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [keyboardIndex, setKeyboardIndex] = useState(0);
  const [pointerIndex, setPointerIndex] = useState<number | null>(null);
  const [pos, setPos] = useState<MenuPos>({ left: 0, width: WIDTH, maxHeight: MAX_HEIGHT, ready: false });

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return commands
      .filter((item) => item.enabled)
      .filter((item) => {
        if (!needle) return true;
        return item.name.toLowerCase().includes(needle) || item.content.toLowerCase().includes(needle);
      });
  }, [commands, query]);
  const activeIndex = pointerIndex ?? keyboardIndex;
  const active = matches[activeIndex];

  const matchesRef = useRef(matches);
  const activeIndexRef = useRef(activeIndex);
  const onSelectRef = useRef(onSelect);
  const onCloseRef = useRef(onClose);
  const getAnchorRectRef = useRef(getAnchorRect);
  matchesRef.current = matches;
  activeIndexRef.current = activeIndex;
  onSelectRef.current = onSelect;
  onCloseRef.current = onClose;
  getAnchorRectRef.current = getAnchorRect;
  const pendingCloseRef = useRef(false);

  const pick = (command: AutomationQuickCommand, fromKeyboard = false) => {
    if (fromKeyboard) {
      pendingCloseRef.current = true;
      armEnterSuppress();
    } else {
      pendingCloseRef.current = false;
      releaseEnterSuppress();
      closeAtMenuLock();
      onCloseRef.current();
    }
    onSelectRef.current(command);
  };

  const confirmHighlight = (event?: Event) => {
    if (pendingCloseRef.current) return;
    if (event && atMenuLock.lastEnter === event) return;
    if (event) atMenuLock.lastEnter = event;
    const chosen = matchesRef.current[activeIndexRef.current];
    if (!chosen) return;
    pick(chosen, true);
  };

  if (open) atMenuLock.confirm = confirmHighlight;

  useEffect(() => {
    setKeyboardIndex(0);
    setPointerIndex(null);
  }, [open, query]);

  useLayoutEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-quick-index="${activeIndex}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, query]);

  useLayoutEffect(() => {
    if (!open) {
      setPos((current) => (current.ready ? { ...current, ready: false } : current));
      return;
    }
    const update = () => {
      const menu = rootRef.current;
      if (!menu) return;
      const anchor = getAnchorRectRef.current?.();
      const fallback = new DOMRect(SAFE, window.innerHeight - 120, 0, 0);
      const next = placeMenu(anchor && (anchor.top || anchor.left) ? anchor : fallback, window.innerWidth, window.innerHeight);
      setPos({ ...next, ready: true });
    };
    update();
    const frame = requestAnimationFrame(update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, query, commands]);

  useLayoutEffect(() => {
    if (!open) return;
    openAtMenuLock();
    pendingCloseRef.current = false;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || ignoreRef?.current?.contains(target)) return;
      pendingCloseRef.current = false;
      releaseEnterSuppress();
      closeAtMenuLock();
      onCloseRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        pendingCloseRef.current = false;
        releaseEnterSuppress();
        closeAtMenuLock();
        onCloseRef.current();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        const total = matchesRef.current.length;
        if (total === 0) return;
        setPointerIndex(null);
        setKeyboardIndex((index) => (event.key === "ArrowDown" ? (index + 1) % total : (index - 1 + total) % total));
        return;
      }
      if (isEnterKey(event)) {
        blockEnterEvent(event);
        confirmHighlight(event);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!isEnterKey(event) || !pendingCloseRef.current) return;
      pendingCloseRef.current = false;
      releaseEnterSuppress();
      closeAtMenuLock();
      onCloseRef.current();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("keyup", onKeyUp, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("keyup", onKeyUp, true);
      if (!pendingCloseRef.current) {
        releaseEnterSuppress();
        closeAtMenuLock();
      }
    };
  }, [ignoreRef, open]);

  if (!open) return null;

  return createPortal(
    <div
      ref={rootRef}
      role="menu"
      aria-label={text.quickCommands}
      data-quick-menu=""
      style={{
        top: pos.top,
        bottom: pos.bottom,
        left: pos.left,
        width: pos.width,
        maxHeight: pos.maxHeight,
        opacity: pos.ready ? 1 : 0,
      }}
      className="fixed z-[80] flex flex-col overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)] shadow-xl"
    >
      <div ref={listRef} className="cs-overlay-scroll-host min-h-0 flex-1 overflow-y-auto py-1">
        {matches.length === 0 ? (
          <div className="px-3 py-3 text-center">
            <p className="m-0 text-[12px] text-[var(--text)]">{text.noQuickCommands}</p>
            <p className="m-0 mt-1 text-[11px] leading-snug text-[var(--muted)]">{text.noQuickCommandsHint}</p>
          </div>
        ) : (
          matches.map((command, index) => (
            <RippleButton
              key={command.id}
              role="menuitem"
              data-quick-menu-item=""
              data-quick-index={index}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setPointerIndex(index)}
              onClick={() => pick(command)}
              title={`#${command.name}\n${command.content}`}
              hoverBg={false}
              className={`flex w-full items-start gap-2 px-2.5 py-1.5 text-left ${
                index === activeIndex ? "bg-[var(--hover-strong)]" : "hover:bg-[var(--hover)]"
              }`}
            >
              <Zap size={13} className="mt-0.5 shrink-0 text-[var(--brass)]" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="block truncate text-[12px] font-medium text-[var(--text)]">#{command.name}</span>
                <span className="block truncate text-[11px] leading-snug text-[var(--muted)]">{command.content}</span>
              </span>
            </RippleButton>
          ))
        )}
      </div>
      <OverlayScrollbar scrollerRef={listRef} />
    </div>,
    document.body,
  );
}
