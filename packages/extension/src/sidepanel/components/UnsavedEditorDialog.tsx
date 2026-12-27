import { useEffect } from "react";
import { createPortal } from "react-dom";
import { automationText } from "../automation-copy";
import type { Locale } from "../i18n";
import { RippleButton } from "./RippleButton";

const primaryBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-[var(--brass)] px-3 text-[12px] font-medium text-[var(--on-brass)] disabled:opacity-50";
const secondaryBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 text-[12px] text-[var(--text)] transition-colors hover:border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))] disabled:opacity-50";
const dangerBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--bad)_45%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-2.5 text-[12px] text-[var(--bad)] transition-colors hover:border-[color-mix(in_oklab,var(--bad)_65%,var(--line))] hover:bg-[color-mix(in_oklab,var(--bad)_18%,var(--panel))] disabled:opacity-50";

export function UnsavedEditorDialog({
  locale,
  onCancel,
  onDiscard,
  onSave,
}: {
  locale: Locale;
  onCancel: () => void;
  onDiscard: () => void;
  onSave: () => void;
}) {
  const text = automationText(locale);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      onCancel();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onCancel]);
  return createPortal(
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center bg-[var(--overlay)] p-4 backdrop-blur-[2px]"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={text.unsavedChangesTitle}
        onClick={(event) => event.stopPropagation()}
        className="flex w-full max-w-[22rem] flex-col overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel)] shadow-xl"
      >
        <div className="flex shrink-0 items-center border-b border-[var(--line)] px-3 py-2.5">
          <span className="min-w-0 truncate text-[12.5px] font-medium text-[var(--text)]">
            {text.unsavedChangesTitle}
          </span>
        </div>
        <div className="flex flex-col gap-3 px-3 py-3">
          <p className="m-0 text-[12px] leading-relaxed text-[var(--text)]">{text.unsavedChangesMessage}</p>
          <div className="flex items-center justify-between gap-1.5">
            <RippleButton hoverBg={false} onClick={onDiscard} className={dangerBtn}>
              {text.discard}
            </RippleButton>
            <div className="flex items-center gap-1.5">
              <RippleButton hoverBg={false} autoFocus onClick={onCancel} className={secondaryBtn}>
                {text.cancel}
              </RippleButton>
              <RippleButton variant="primary" hoverBg={false} onClick={onSave} className={primaryBtn}>
                {text.save}
              </RippleButton>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
