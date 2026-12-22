import type { ChatMessage, ChatPart } from "./chat-types";

const FORK_CONTEXT_CHARS = 20_000;
const FORK_MESSAGE_CHARS = 4_000;
const FORK_TOOL_LABEL_CHARS = 120;
const FORK_TOOL_MARKERS = 8;

export function textOf(content: ChatPart[]): string {
  return content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

function clipForkText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  if (limit <= 1) return "…";
  const head = Math.ceil((limit - 1) * 0.6);
  const tail = limit - 1 - head;
  if (tail <= 0) return `${text.slice(0, limit - 1)}…`;
  return `${text.slice(0, head)}…${text.slice(-tail)}`;
}

function forkMessageLine(message: ChatMessage, displayText: (text: string) => string): string {
  const text = displayText(textOf(message.content)).trim();
  const tools = message.content
    .filter((part) => part.type === "tool-call")
    .slice(-FORK_TOOL_MARKERS)
    .map((part) => {
      const raw = (part.toolName || part.kind || "tool").replace(/\s+/g, " ").trim() || "tool";
      const label = raw.length > FORK_TOOL_LABEL_CHARS ? `${raw.slice(0, FORK_TOOL_LABEL_CHARS)}…` : raw;
      return `[${label} ${part.status ?? ""}]`;
    })
    .join(" ");
  const body = clipForkText([text, tools].filter(Boolean).join(" "), FORK_MESSAGE_CHARS);
  return body ? `${message.role === "user" ? "User" : "Assistant"}: ${body}` : "";
}

export function buildForkContext(
  messages: ChatMessage[],
  displayText: (text: string) => string = (text) => text,
): string {
  // 还没发出去的引导消息不属于历史，不能被带进 fork 的前文。
  const lines = messages
    .filter((message) => !message.pending)
    .map((message) => forkMessageLine(message, displayText))
    .filter(Boolean);
  const kept: string[] = [];
  let used = 0;
  // 从最新消息往前装填：长会话里真正要保留的是当前任务，而不是最早那几轮。
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    const extra = kept.length > 0 ? 2 : 0;
    if (kept.length > 0 && used + extra + line.length > FORK_CONTEXT_CHARS) break;
    kept.push(line);
    used += extra + line.length;
  }
  kept.reverse();
  return kept.join("\n\n");
}
