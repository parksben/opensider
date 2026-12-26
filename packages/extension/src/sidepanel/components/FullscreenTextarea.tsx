import { Maximize2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { automationText, validateEditorTitle } from "../automation-copy";
import {
  clearEditorSession,
  createEditorSession,
  isEditorSessionDirty,
  onEditorSessionChange,
  writeEditorSession,
  type EditorSession,
  type EditorTitleMode,
} from "../editor-session";
import type { Locale } from "../i18n";
import { RippleButton } from "./RippleButton";

const textareaCls =
  "relative w-full resize-y rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 py-2 pr-28 text-[12px] leading-relaxed text-[var(--text)] outline-none transition-colors focus:border-[var(--brass)] disabled:opacity-50";
const primaryBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-[var(--brass)] px-3 text-[12px] font-medium text-[var(--on-brass)] disabled:opacity-50";
const secondaryBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--panel-2)] px-2.5 text-[12px] text-[var(--text)] transition-colors hover:border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))] disabled:opacity-50";
const dangerBtn =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--bad)_45%,var(--line))] bg-[color-mix(in_oklab,var(--bad)_10%,var(--panel))] px-2.5 text-[12px] text-[var(--bad)] transition-colors hover:border-[color-mix(in_oklab,var(--bad)_65%,var(--line))] hover:bg-[color-mix(in_oklab,var(--bad)_18%,var(--panel))] disabled:opacity-50";

function UnsavedExitDialog({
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
      className="fixed inset-0 z-[130] flex items-center justify-center bg-[var(--overlay)] p-4 backdrop-blur-[2px]"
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
          <div className="flex flex-wrap justify-end gap-1.5">
            <RippleButton hoverBg={false} autoFocus onClick={onCancel} className={secondaryBtn}>
              {text.cancel}
            </RippleButton>
            <RippleButton hoverBg={false} onClick={onDiscard} className={dangerBtn}>
              {text.discardAndExit}
            </RippleButton>
            <RippleButton variant="primary" hoverBg={false} onClick={onSave} className={primaryBtn}>
              {text.saveAndExit}
            </RippleButton>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function FullscreenTextarea({
  locale,
  title,
  titleMode = "static",
  value,
  onChange,
  onTitleChange,
  placeholder,
  minHeightClass = "min-h-[96px]",
  fullscreenHint = "page",
}: {
  locale: Locale;
  title: string;
  titleMode?: EditorTitleMode;
  value: string;
  onChange: (value: string) => void;
  onTitleChange?: (title: string) => void;
  placeholder?: string;
  minHeightClass?: string;
  fullscreenHint?: "page" | "editor";
}) {
  const text = automationText(locale);
  const [session, setSession] = useState<EditorSession | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const activeIdRef = useRef<string | null>(null);
  const tabIdRef = useRef<number | null>(null);
  const sessionRef = useRef<EditorSession | null>(null);
  const onChangeRef = useRef(onChange);
  const onTitleChangeRef = useRef(onTitleChange);
  onChangeRef.current = onChange;
  onTitleChangeRef.current = onTitleChange;

  useEffect(() => {
    const off = onEditorSessionChange((next) => {
      const activeId = activeIdRef.current;
      if (!activeId) return;
      if (!next || next.id !== activeId) {
        activeIdRef.current = null;
        sessionRef.current = null;
        setSession(null);
        setConfirmOpen(false);
        return;
      }
      const previous = sessionRef.current;
      sessionRef.current = next;
      setSession(next);
      if (previous && next.baseline !== previous.baseline) {
        onChangeRef.current(next.baseline);
      }
      if (previous && next.titleMode !== "static" && next.titleBaseline !== previous.titleBaseline) {
        onTitleChangeRef.current?.(next.titleBaseline);
      }
    });
    return off;
  }, []);

  useEffect(() => {
    const onRemoved = (tabId: number) => {
      if (tabId !== tabIdRef.current) return;
      tabIdRef.current = null;
      if (!activeIdRef.current) return;
      activeIdRef.current = null;
      sessionRef.current = null;
      setSession(null);
      setConfirmOpen(false);
      void clearEditorSession();
    };
    chrome.tabs.onRemoved.addListener(onRemoved);
    return () => chrome.tabs.onRemoved.removeListener(onRemoved);
  }, []);

  useEffect(() => {
    return () => {
      if (!activeIdRef.current) return;
      activeIdRef.current = null;
      sessionRef.current = null;
      const tabId = tabIdRef.current;
      tabIdRef.current = null;
      void clearEditorSession();
      if (tabId != null) {
        void chrome.tabs.remove(tabId).catch(() => undefined);
      }
    };
  }, []);

  const start = useCallback(async () => {
    if (activeIdRef.current) return;
    const id = crypto.randomUUID();
    const next = createEditorSession({ id, title, titleMode, locale, value });
    activeIdRef.current = id;
    sessionRef.current = next;
    setSession(next);
    await writeEditorSession(next);
    try {
      const tab = await chrome.tabs.create({
        url: chrome.runtime.getURL(`src/editor/index.html?${new URLSearchParams({ id }).toString()}`),
        active: true,
      });
      tabIdRef.current = tab.id ?? null;
    } catch {
      activeIdRef.current = null;
      tabIdRef.current = null;
      sessionRef.current = null;
      setSession(null);
      await clearEditorSession();
    }
  }, [locale, title, titleMode, value]);

  const closeEditor = useCallback(async (commit: boolean) => {
    const current = sessionRef.current;
    const tabId = tabIdRef.current;
    if (commit && current && validateEditorTitle(current.titleMode, current.title, locale)) {
      setConfirmOpen(false);
      return;
    }
    activeIdRef.current = null;
    tabIdRef.current = null;
    sessionRef.current = null;
    setConfirmOpen(false);
    setSession(null);
    if (commit && current) {
      onChangeRef.current(current.draft);
      if (current.titleMode !== "static") onTitleChangeRef.current?.(current.title.trim());
    }
    await clearEditorSession();
    if (tabId != null) {
      try {
        await chrome.tabs.remove(tabId);
      } catch {
        // tab already closed
      }
    }
  }, [locale]);

  const onExit = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    if (isEditorSessionDirty(current)) {
      setConfirmOpen(true);
      return;
    }
    void closeEditor(false);
  }, [closeEditor]);

  const hint = fullscreenHint === "editor" ? text.fullscreenHintEditor : text.fullscreenHintPage;

  return (
    <div className="relative min-w-0">
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={`${textareaCls} ${minHeightClass}`}
      />
      <div className="absolute right-1.5 top-1.5 z-10">
        <RippleButton
          hoverBg={false}
          className="inline-flex h-6 items-center gap-1 rounded border border-[var(--line)] bg-[color-mix(in_oklab,var(--panel)_88%,transparent)] px-1.5 text-[10.5px] text-[var(--muted)] transition-colors hover:border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] hover:text-[var(--text)]"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void start();
          }}
        >
          <Maximize2 size={11} aria-hidden />
          {text.fullscreenEdit}
        </RippleButton>
      </div>
      {session
        ? createPortal(
            <>
              <div
                data-fullscreen-editor-active=""
                className="fixed inset-0 z-[120] flex items-center justify-center bg-[var(--overlay)] p-6 backdrop-blur-[8px]"
                role="dialog"
                aria-modal="true"
                aria-label={hint}
              >
                <div className="flex flex-col items-center gap-4 px-4 text-center">
                  <p className="m-0 max-w-[18rem] text-[12px] leading-relaxed text-[var(--text)]">{hint}</p>
                  <RippleButton
                    hoverBg={false}
                    className="inline-flex h-8 items-center justify-center rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 text-[12px] text-[var(--text)] shadow-sm transition-colors hover:border-[color-mix(in_oklab,var(--brass)_45%,var(--line))] hover:bg-[color-mix(in_oklab,var(--brass)_10%,var(--panel))]"
                    onClick={onExit}
                  >
                    {text.exitFullscreen}
                  </RippleButton>
                </div>
              </div>
              {confirmOpen ? (
                <UnsavedExitDialog
                  locale={locale}
                  onCancel={() => setConfirmOpen(false)}
                  onDiscard={() => void closeEditor(false)}
                  onSave={() => void closeEditor(true)}
                />
              ) : null}
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
