import { LoaderCircle } from "lucide-react";
import { COMPOSER_ICON_PX } from "../layout";
import { useRipple } from "../useRipple";
import { FeishuIcon } from "./brand-icons";

export function FeishuChatButton({
  label,
  active,
  busy,
  iconOnly,
  onChat,
}: {
  label: string;
  active?: boolean;
  busy?: boolean;
  iconOnly: boolean;
  onChat: () => void;
}) {
  const { ripples, spawn, done } = useRipple();
  return (
    <div className={`relative min-w-0 shrink ${iconOnly ? "" : "max-w-full"}`}>
      <button
        type="button"
        title={label}
        aria-label={label}
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={onChat}
        onPointerDown={(event) => {
          if (!busy) spawn(event);
        }}
        className={`relative flex h-7 items-center gap-1 overflow-hidden whitespace-nowrap rounded-full text-[11px] hover:bg-[var(--hover)] disabled:opacity-50 ${
          iconOnly ? "w-7 justify-center px-0" : "max-w-full min-w-0 px-2"
        } ${active ? "text-[var(--brass)]" : "text-[var(--muted)]"}`}
      >
        {busy ? (
          <LoaderCircle size={COMPOSER_ICON_PX} className="shrink-0 animate-spin" aria-hidden="true" />
        ) : (
          <FeishuIcon size={COMPOSER_ICON_PX} className="shrink-0" />
        )}
        {iconOnly ? null : <span className="min-w-0 truncate">{label}</span>}
        {ripples.map((ripple) => (
          <span
            key={ripple.id}
            className="cs-ripple"
            style={{ left: ripple.x, top: ripple.y, width: ripple.size, height: ripple.size }}
            onAnimationEnd={() => done(ripple.id)}
          />
        ))}
      </button>
    </div>
  );
}
