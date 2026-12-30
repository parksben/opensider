import { useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRipple } from "../useRipple";

const SAFE = 8;
const GAP = 6;

type TooltipSide = "top" | "bottom" | "left" | "right";

function placeTooltip(
  anchor: DOMRect,
  tip: { width: number; height: number },
  prefer: TooltipSide,
): { top: number; left: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxLeft = Math.max(SAFE, vw - SAFE - tip.width);
  const maxTop = Math.max(SAFE, vh - SAFE - tip.height);

  if (prefer === "left" || prefer === "right") {
    const leftCandidate = anchor.left - tip.width - GAP;
    const rightCandidate = anchor.right + GAP;
    let left = prefer === "left" ? leftCandidate : rightCandidate;
    if (prefer === "left" && left < SAFE && rightCandidate + tip.width <= vw - SAFE) left = rightCandidate;
    if (prefer === "right" && rightCandidate + tip.width > vw - SAFE && leftCandidate >= SAFE) left = leftCandidate;
    left = Math.min(Math.max(left, SAFE), maxLeft);
    const top = Math.min(Math.max(anchor.top + anchor.height / 2 - tip.height / 2, SAFE), maxTop);
    return { top, left };
  }

  const above = anchor.top - tip.height - GAP;
  const below = anchor.bottom + GAP;
  let top = prefer === "top" ? above : below;
  if (prefer === "top" && above < SAFE && below + tip.height <= vh - SAFE) top = below;
  if (prefer === "bottom" && below + tip.height > vh - SAFE && above >= SAFE) top = above;
  top = Math.min(Math.max(top, SAFE), maxTop);

  let left = anchor.left + anchor.width / 2 - tip.width / 2;
  left = Math.min(Math.max(left, SAFE), maxLeft);
  return { top, left };
}

export function IconButton({
  label,
  tooltip,
  side = "bottom",
  ripple = true,
  className = "",
  children,
  onPointerDown,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  /**
   * Tooltip text; defaults to `label`. Pass `false` to render no tooltip at all — used by the
   * buttons whose own popup sits right above them (the tooltip would cover the menu).
   */
  tooltip?: ReactNode | false;
  side?: TooltipSide;
  ripple?: boolean;
  children: ReactNode;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0, ready: false });
  const { ripples, spawn, done } = useRipple();
  const tipEnabled = tooltip !== false;

  useLayoutEffect(() => {
    if (!open) {
      setPos((current) => (current.ready ? { ...current, ready: false } : current));
      return;
    }
    const button = buttonRef.current;
    const tip = tipRef.current;
    if (!button || !tip) return;
    const next = placeTooltip(button.getBoundingClientRect(), tip.getBoundingClientRect(), side);
    setPos({ ...next, ready: true });
  }, [open, side, label]);

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      className={`relative overflow-hidden ${ripple ? "hover:bg-[var(--hover)] active:bg-[var(--hover-strong)]" : ""} ${className}`}
      onPointerEnter={() => tipEnabled && setOpen(true)}
      onPointerLeave={() => setOpen(false)}
      onFocus={() => tipEnabled && setOpen(true)}
      onBlur={() => setOpen(false)}
      onPointerDown={(event) => {
        if (ripple && !props.disabled) spawn(event);
        onPointerDown?.(event);
      }}
      {...props}
    >
      {children}
      {ripples.map((ripple) => (
        <span
          key={ripple.id}
          className="cs-ripple"
          style={{ left: ripple.x, top: ripple.y, width: ripple.size, height: ripple.size }}
          onAnimationEnd={() => done(ripple.id)}
        />
      ))}
      {tipEnabled && open
        ? createPortal(
            <span
              ref={tipRef}
              role="tooltip"
              className="pointer-events-none fixed z-[110] max-w-[calc(100vw-16px)] whitespace-pre-line rounded-md cs-edge  bg-[var(--panel)] px-2 py-1 text-left text-[11px] text-[var(--text)] shadow-lg"
              style={{
                top: pos.ready ? pos.top : 0,
                left: pos.ready ? pos.left : 0,
                opacity: pos.ready ? 1 : 0,
              }}
            >
              {tooltip ?? label}
            </span>,
            document.body,
          )
        : null}
    </button>
  );
}
