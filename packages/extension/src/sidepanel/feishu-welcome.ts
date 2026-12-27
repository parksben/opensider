export const FEISHU_MAIN_WELCOME_ID = "welcome-main";

export function isFeishuGroupWelcomeMessage(id: unknown): boolean {
  return typeof id === "string" && id.startsWith("welcome-") && id !== FEISHU_MAIN_WELCOME_ID;
}

export function omitFeishuGroupWelcome<T extends { id: string }>(messages: T[]): T[] {
  return messages.filter((message) => !isFeishuGroupWelcomeMessage(message.id));
}
