export function acceptsReplayBranch(retired: readonly string[] | undefined, acpId: string | undefined): boolean {
  return !acpId || !retired?.includes(acpId);
}

export function shouldScrollFeishuAcceptance(selectedId: string, sessionId: unknown, source: unknown): boolean {
  return source === "feishu" && typeof sessionId === "string" && sessionId === selectedId;
}
