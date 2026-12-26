import type { Locale } from "./i18n";

export const EDITOR_SESSION_KEY = "opensider/editorSession";

export type EditorTitleMode = "static" | "cron" | "quick";

export type EditorSession = {
  id: string;
  title: string;
  titleBaseline: string;
  titleMode: EditorTitleMode;
  locale: Locale;
  draft: string;
  baseline: string;
  savedAt: number;
  updatedAt: number;
};

export function createEditorSession(input: {
  id: string;
  title: string;
  titleMode?: EditorTitleMode;
  locale: Locale;
  value: string;
}): EditorSession {
  const now = Date.now();
  return {
    id: input.id,
    title: input.title,
    titleBaseline: input.title,
    titleMode: input.titleMode ?? "static",
    locale: input.locale,
    draft: input.value,
    baseline: input.value,
    savedAt: 0,
    updatedAt: now,
  };
}

export function isEditorDirty(session: Pick<EditorSession, "draft" | "baseline">): boolean {
  return session.draft !== session.baseline;
}

export function isEditorTitleDirty(
  session: Pick<EditorSession, "title" | "titleBaseline" | "titleMode">,
): boolean {
  return session.titleMode !== "static" && session.title !== session.titleBaseline;
}

export function isEditorSessionDirty(
  session: Pick<EditorSession, "draft" | "baseline" | "title" | "titleBaseline" | "titleMode">,
): boolean {
  return isEditorDirty(session) || isEditorTitleDirty(session);
}

export function formatSavedClock(ms: number): string {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseEditorSession(value: unknown): EditorSession | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.id !== "string" ||
    typeof raw.title !== "string" ||
    (raw.locale !== "en" && raw.locale !== "zh") ||
    typeof raw.draft !== "string" ||
    typeof raw.baseline !== "string" ||
    typeof raw.savedAt !== "number" ||
    typeof raw.updatedAt !== "number"
  ) {
    return undefined;
  }
  const titleMode: EditorTitleMode =
    raw.titleMode === "cron" || raw.titleMode === "quick" ? raw.titleMode : "static";
  return {
    id: raw.id,
    title: raw.title,
    titleBaseline: typeof raw.titleBaseline === "string" ? raw.titleBaseline : raw.title,
    titleMode,
    locale: raw.locale,
    draft: raw.draft,
    baseline: raw.baseline,
    savedAt: raw.savedAt,
    updatedAt: raw.updatedAt,
  };
}

export async function readEditorSession(): Promise<EditorSession | undefined> {
  try {
    const stored = await chrome.storage.session.get(EDITOR_SESSION_KEY);
    return parseEditorSession(stored?.[EDITOR_SESSION_KEY]);
  } catch {
    return undefined;
  }
}

export async function writeEditorSession(session: EditorSession): Promise<void> {
  try {
    await chrome.storage.session.set({ [EDITOR_SESSION_KEY]: session });
  } catch {
    // The editor can still work in memory if session storage is unavailable.
  }
}

export async function clearEditorSession(): Promise<void> {
  try {
    await chrome.storage.session.remove(EDITOR_SESSION_KEY);
  } catch {
    // ignore cleanup failures
  }
}

export function onEditorSessionChange(
  listener: (session: EditorSession | undefined) => void,
): () => void {
  const handler = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName !== "session" || !(EDITOR_SESSION_KEY in changes)) return;
    listener(parseEditorSession(changes[EDITOR_SESSION_KEY]?.newValue));
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}
