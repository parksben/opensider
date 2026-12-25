import type { ChatMessage } from "./chat-types";

const PROMPT_USER_CHARS = 1_500;
const PROMPT_ASSISTANT_CHARS = 1_500;
export const TITLE_MAX_CHARS = 60;

export type TitleSeed = {
  /** Identifies the first exchange; used to reject results that no longer match it. */
  contentKey: string;
  /** Also changes when later turns arrive, so a failed title can be retried later. */
  attemptKey: string;
  userText: string;
  assistantText: string;
};

export type TitleJob = {
  state: "pending" | "failed";
  contentKey: string;
  attemptKey: string;
  requestId?: string;
};

export type TitleResolution = "apply" | "failed" | "retry" | "ignore";

export function isPlaceholderTitle(title: string | undefined): boolean {
  const value = title?.trim() ?? "";
  if (!value) return true;
  return /^(new chat|新会话)$/i.test(value);
}

export function titleRequestDecision(
  session: { title: string; titleManual?: boolean; archivedAt?: string },
  messages: ChatMessage[],
  options: {
    job?: TitleJob;
    formatText?: (text: string) => string;
  },
): { request: boolean; seed?: TitleSeed } {
  // 排任务前先确认用户没有改过标题；归档、手改或已有非占位标题都不再总结。
  if (session.archivedAt || session.titleManual || !isPlaceholderTitle(session.title)) {
    return { request: false };
  }
  const seed = titleSeed(messages, options.formatText);
  if (!seed) return { request: false };
  if (options.job?.state === "pending") return { request: false, seed };
  if (options.job?.state === "failed" && options.job.attemptKey === seed.attemptKey) {
    return { request: false, seed };
  }
  return { request: true, seed };
}

export function resolveTitleResponse(input: {
  sessionTitle: string;
  titleManual?: boolean;
  archived?: boolean;
  currentSeed?: TitleSeed;
  requestContentKey: string;
  requestAttemptKey: string;
  rawTitle?: string;
}): { action: TitleResolution; title?: string } {
  if (input.archived || input.titleManual || !isPlaceholderTitle(input.sessionTitle)) {
    return { action: "ignore" };
  }
  const title = input.rawTitle ? cleanGeneratedTitle(input.rawTitle) : "";
  if (title && !isPlaceholderTitle(title) && input.currentSeed?.contentKey === input.requestContentKey) {
    return { action: "apply", title };
  }
  if (
    input.currentSeed?.contentKey === input.requestContentKey &&
    input.currentSeed.attemptKey === input.requestAttemptKey
  ) {
    return { action: "failed" };
  }
  return { action: "retry" };
}

function contentText(content: ChatMessage["content"]): string {
  return content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

function clipText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1))}…`;
}

function hashText(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function titleSeed(
  messages: ChatMessage[],
  formatText: (text: string) => string = (text) => text,
): TitleSeed | undefined {
  let firstUser: ChatMessage | undefined;
  let firstAssistant: ChatMessage | undefined;
  let lastUser: ChatMessage | undefined;
  let userCount = 0;
  for (const message of messages) {
    if (message.role === "user") {
      if (message.pending) continue;
      if (!firstUser) firstUser = message;
      lastUser = message;
      userCount += 1;
      continue;
    }
    if (message.role === "assistant" && !firstAssistant) firstAssistant = message;
  }
  if (!firstUser) return undefined;

  const rawUser = formatText(contentText(firstUser.content)).trim();
  const attachmentNames = (firstUser.attachments ?? [])
    .map((item) => item.name)
    .filter(Boolean)
    .join(", ");
  const userSource = rawUser || attachmentNames;
  if (!userSource) return undefined;

  const userText = clipText(userSource, PROMPT_USER_CHARS);
  const assistantText = firstAssistant
    ? clipText(formatText(contentText(firstAssistant.content)).trim(), PROMPT_ASSISTANT_CHARS)
    : "";
  // contentKey 只由首条用户消息决定：首轮进行中就能发总结，assistant 回复稍后到达
  // 不会让在飞的结果被误判过期；attemptKey 按用户消息计数/末尾用户消息变化，流式更新
  // 不会触发重试，后续用户消息（下一轮）才会换 key 重试失败任务。
  const contentKey = `${firstUser.id}:${hashText(userText)}`;
  const attemptKey = `${contentKey}:${userCount}:${lastUser?.id ?? ""}`;
  return { contentKey, attemptKey, userText, assistantText };
}

export function buildTitlePrompt(seed: Pick<TitleSeed, "userText" | "assistantText">): string {
  const lines = [
    "Write a concise title for this chat in the same language as the user.",
    "Return only the title, with no quotes, markdown, label, or ending punctuation.",
    "Use 3-8 words, or at most 20 Chinese characters. Describe the user's task or topic.",
    "",
    "User message:",
    seed.userText,
  ];
  if (seed.assistantText) {
    lines.push("", "Assistant reply:", seed.assistantText);
  }
  return lines.join("\n");
}

const QUOTE_PAIRS: Array<[string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ["“", "”"],
  ["‘", "’"],
  ["「", "」"],
  ["『", "』"],
  ["`", "`"],
];

function stripWrappingMarkdown(value: string): string {
  let title = value.trim();
  for (let round = 0; round < 2; round += 1) {
    if ((title.startsWith("**") && title.endsWith("**")) || (title.startsWith("__") && title.endsWith("__"))) {
      title = title.slice(2, -2).trim();
      continue;
    }
    if (title.startsWith("*") && title.endsWith("*") && title.length > 2) {
      title = title.slice(1, -1).trim();
      continue;
    }
    if (title.startsWith("_") && title.endsWith("_") && title.length > 2) {
      title = title.slice(1, -1).trim();
      continue;
    }
    break;
  }
  return title;
}

export function cleanGeneratedTitle(raw: string): string {
  let text = raw.replace(/\r\n?/g, "\n").trim();
  if (!text) return "";
  text = text
    .replace(/^```[^\n]*\n?/i, "")
    .replace(/\n?```\s*$/, "")
    .trim();

  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return "";

  let title = lines[0];
  if (/[:：]$/.test(title) && lines.length > 1) title = lines[1];
  title = title.replace(/^[-*•]\s+/, "");
  title = title.replace(/^#{1,6}\s+/, "");
  title = title
    .replace(
      /^(?:\*\*|__)?(?:(?:conversation|chat)\s+)?(?:title|标题)(?:\*\*|__)?\s*[:：]\s*(?:\*\*|__)?/i,
      "",
    )
    .trim();
  title = title
    .replace(
      /^(?:\*\*|__)?here(?:'s| is)\s+(?:a\s+|the\s+)?(?:short\s+|concise\s+)?title(?:\s+for\s+(?:this|the)\s+(?:chat|conversation))?(?:\*\*|__)?\s*[:：]\s*(?:\*\*|__)?/i,
      "",
    )
    .trim();
  if ((!title || /^(?:title|标题)$/i.test(title)) && lines.length > 1) {
    title = lines[1].replace(/^[-*•]\s+/, "").replace(/^#{1,6}\s+/, "").trim();
  }
  title = stripWrappingMarkdown(title);
  for (let round = 0; round < 2; round += 1) {
    const pair = QUOTE_PAIRS.find(
      ([open, close]) =>
        title.length >= open.length + close.length &&
        title.startsWith(open) &&
        title.endsWith(close),
    );
    if (!pair) break;
    title = title.slice(pair[0].length, title.length - pair[1].length).trim();
  }
  title = stripWrappingMarkdown(title);
  title = title.replace(/\s+/g, " ").replace(/[.。]+$/u, "").trim();
  if (!title) return "";

  const chars = Array.from(title);
  if (chars.length > TITLE_MAX_CHARS) {
    title = `${chars.slice(0, TITLE_MAX_CHARS - 1).join("").trimEnd()}…`;
  }
  return title;
}
