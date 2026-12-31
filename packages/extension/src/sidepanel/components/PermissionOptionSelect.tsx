import type { AgentOption } from "@shared";
import { Check, Shield } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { COMPOSER_ICON_PX } from "../layout";
import { RippleButton } from "./RippleButton";
import { useRipple } from "../useRipple";

/**
 * Permission selector driven entirely by an ACP session config option advertised with
 * `category: "permissions"` (for example Copilot's `allow_all`). Labels, values and
 * descriptions are rendered from the Agent's payload verbatim — OpenSider never invents
 * permission tiers here. Missing category or fewer than two select values renders nothing.
 */

function displayName(name: string) {
  const trimmed = (name || "").trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() + trimmed.slice(1) : "";
}

export function PermissionOptionSelect({
  option,
  iconOnly,
  onValue,
}: {
  option: AgentOption | undefined;
  iconOnly: boolean;
  onValue: (configId: string, value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const { ripples, spawn, done } = useRipple();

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

  const values = option?.values ?? [];
  if (!option || option.category !== "permissions" || values.length < 2) return null;

  const currentId = option.current ?? values[0].id;
  const current = values.find((value) => value.id === currentId) ?? values[0];
  const label = displayName(option.name || option.id);
  const currentLabel = displayName(current.name || current.id);
  const tip = currentLabel ? `${label} — ${currentLabel}` : label;

  return (
    <div ref={rootRef} className="relative min-w-0 shrink max-w-full">
      <button
        type="button"
        title={tip}
        aria-label={tip}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onPointerDown={(event) => spawn(event)}
        className={`relative flex h-7 items-center gap-1 overflow-hidden whitespace-nowrap rounded-full text-[11px] text-[var(--muted)] hover:bg-[var(--hover)] ${
          iconOnly ? "w-7 justify-center px-0" : "w-fit max-w-full min-w-0 px-2"
        }`}
      >
        <Shield size={COMPOSER_ICON_PX} className="shrink-0" />
        {iconOnly ? null : (
          <span className="min-w-0 truncate">
            {label}
            {currentLabel ? `: ${currentLabel}` : ""}
          </span>
        )}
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
        <div className="absolute bottom-full left-0 z-[80] mb-1.5 w-64 rounded-lg cs-edge bg-[var(--panel)] py-1 shadow-xl">
          <p className="px-2.5 py-1 text-[11px] text-[var(--muted)]">{label}</p>
          {values.map((value) => {
            const active = value.id === current.id;
            const name = displayName(value.name || value.id);
            return (
              <RippleButton
                key={value.id}
                title={value.desc ? `${name} — ${value.desc}` : undefined}
                onClick={() => {
                  onValue(option.id, value.id);
                  setOpen(false);
                }}
                className={`flex w-full items-start gap-1.5 px-2.5 py-1.5 text-left text-[12px] ${
                  active ? "bg-[var(--hover-strong)] text-[var(--text)]" : "text-[var(--muted)] hover:text-[var(--text)]"
                }`}
              >
                <Check size={COMPOSER_ICON_PX} className={`mt-0.5 shrink-0 ${active ? "" : "opacity-0"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{name}</span>
                  {value.desc ? (
                    <span className="mt-0.5 block text-[11px] leading-snug text-[var(--muted)]">{value.desc}</span>
                  ) : null}
                </span>
              </RippleButton>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
