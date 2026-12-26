import { redo, undo } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { Redo2, Save, Undo2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { automationText } from "../sidepanel/automation-copy";
import { Markdown } from "../sidepanel/components/Markdown";
import { RippleButton } from "../sidepanel/components/RippleButton";
import {
  formatSavedClock,
  readEditorSession,
  writeEditorSession,
  type EditorSession,
} from "../sidepanel/editor-session";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");

export function EditorPage() {
  const [session, setSession] = useState<EditorSession | null | undefined>(undefined);
  const [doc, setDoc] = useState("");
  const [baseline, setBaseline] = useState("");
  const [savedAt, setSavedAt] = useState(0);

  const sessionRef = useRef<EditorSession | null>(null);
  const docRef = useRef("");
  const baselineRef = useRef("");
  const savedAtRef = useRef(0);
  const persistTimerRef = useRef(0);
  const viewRef = useRef<EditorView | null>(null);

  useEffect(() => {
    let cancelled = false;
    const id = new URLSearchParams(window.location.search).get("id") ?? "";
    void readEditorSession().then((stored) => {
      if (cancelled) return;
      if (!stored || stored.id !== id) {
        window.close();
        setSession(null);
        return;
      }
      sessionRef.current = stored;
      docRef.current = stored.draft;
      baselineRef.current = stored.baseline;
      savedAtRef.current = stored.savedAt;
      setSession(stored);
      setDoc(stored.draft);
      setBaseline(stored.baseline);
      setSavedAt(stored.savedAt);
      document.title = `${stored.title} · OpenSider`;
    });
    return () => {
      cancelled = true;
      window.clearTimeout(persistTimerRef.current);
    };
  }, []);

  const persist = useCallback((nextDoc: string, nextBaseline: string, nextSavedAt: number) => {
    const current = sessionRef.current;
    if (!current) return;
    const next: EditorSession = {
      ...current,
      draft: nextDoc,
      baseline: nextBaseline,
      savedAt: nextSavedAt,
      updatedAt: Date.now(),
    };
    sessionRef.current = next;
    void writeEditorSession(next);
  }, []);

  const handleChange = useCallback(
    (value: string) => {
      docRef.current = value;
      setDoc(value);
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = window.setTimeout(() => {
        persist(value, baselineRef.current, savedAtRef.current);
      }, 120);
    },
    [persist],
  );

  const save = useCallback(() => {
    if (docRef.current === baselineRef.current) return;
    const now = Date.now();
    const nextBaseline = docRef.current;
    window.clearTimeout(persistTimerRef.current);
    baselineRef.current = nextBaseline;
    savedAtRef.current = now;
    setBaseline(nextBaseline);
    setSavedAt(now);
    persist(nextBaseline, nextBaseline, now);
  }, [persist]);

  const doUndo = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    undo(view);
    view.focus();
  }, []);

  const doRedo = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    redo(view);
    view.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        event.stopPropagation();
        save();
        return;
      }
      if (key === "z") {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) doRedo();
        else doUndo();
        return;
      }
      if (key === "y") {
        event.preventDefault();
        event.stopPropagation();
        doRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [doRedo, doUndo, save]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (docRef.current === baselineRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  if (session === undefined) return <div className="editor-shell" />;
  if (!session) return null;

  const text = automationText(session.locale);
  const dirty = doc !== baseline;
  const statusLabel = dirty ? text.editorUnsaved : savedAt ? text.editorSaved : text.editorNoChanges;
  const statusColor = dirty ? "var(--warn)" : savedAt ? "var(--ok)" : "var(--muted)";
  const lastSavedLabel = savedAt
    ? text.editorLastSaved.replace("{time}", formatSavedClock(savedAt))
    : text.editorNotSavedYet;
  const undoShortcut = isMac ? "⌘Z" : "Ctrl+Z";
  const redoShortcut = isMac ? "⇧⌘Z" : "Ctrl+Shift+Z";
  const saveShortcut = isMac ? "⌘S" : "Ctrl+S";

  return (
    <div className="editor-shell">
      <header className="editor-topbar">
        <span className="editor-title" title={session.title}>
          {session.title}
        </span>
        <div className="editor-meta">
          <span className="editor-status" style={{ color: statusColor }}>
            <span className="editor-status-dot" style={{ background: statusColor }} aria-hidden />
            {statusLabel}
          </span>
          <span className="editor-last-saved">{lastSavedLabel}</span>
          <div className="editor-actions">
            <RippleButton
              hoverBg={false}
              className="editor-action"
              onClick={doUndo}
              aria-label={text.undo}
              title={`${text.undo} (${undoShortcut})`}
            >
              <Undo2 size={12} aria-hidden />
              {text.undo}
            </RippleButton>
            <RippleButton
              hoverBg={false}
              className="editor-action"
              onClick={doRedo}
              aria-label={text.redo}
              title={`${text.redo} (${redoShortcut})`}
            >
              <Redo2 size={12} aria-hidden />
              {text.redo}
            </RippleButton>
            <RippleButton
              hoverBg={false}
              className="editor-action editor-action--save"
              onClick={save}
              disabled={!dirty}
              aria-label={text.save}
              title={`${text.save} (${saveShortcut})`}
            >
              <Save size={12} aria-hidden />
              {text.save}
            </RippleButton>
          </div>
        </div>
      </header>
      <main className="editor-panes">
        <section className="editor-pane editor-pane--source">
          <CodeMirror
            value={doc}
            onChange={handleChange}
            onCreateEditor={(view) => {
              viewRef.current = view;
            }}
            extensions={[markdown(), EditorView.lineWrapping]}
            theme="none"
            height="100%"
            className="cs-editor-cm"
            basicSetup={{ foldGutter: false }}
          />
        </section>
        <section className="editor-pane editor-pane--preview">
          <div className="editor-preview">
            <Markdown variant="doc" text={doc} />
          </div>
        </section>
      </main>
    </div>
  );
}
