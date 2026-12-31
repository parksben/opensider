import type { AgentInfo } from "@shared";

export function isUsableAgent(agent: AgentInfo): boolean {
  return Boolean(agent.installed) && agent.platformSupported !== false;
}

export function enabledAgents(agents: AgentInfo[] | undefined): AgentInfo[] {
  return (agents ?? []).filter((agent) => isUsableAgent(agent) && !agent.disabled);
}

export function hasInstallHelper(agents: AgentInfo[] | undefined): boolean {
  return enabledAgents(agents).length > 0;
}

function recentFirst(a: AgentInfo, b: AgentInfo): number {
  const byUsed = (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0);
  if (byUsed !== 0) return byUsed;
  const byName = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  if (byName !== 0) return byName;
  return a.id.localeCompare(b.id);
}

export function fallbackAgentId(agents: AgentInfo[], excludeId?: string): string {
  const enabled = [...enabledAgents(agents)].sort(recentFirst);
  return enabled.find((agent) => agent.id !== excludeId)?.id ?? "";
}

export function isLastEnabledAgent(agents: AgentInfo[], id: string): boolean {
  const enabled = enabledAgents(agents);
  return enabled.length <= 1 && enabled.some((agent) => agent.id === id);
}

export function pickAgentCandidate(
  agents: AgentInfo[] | undefined,
  candidates: Array<string | undefined>,
): string {
  const enabled = enabledAgents(agents);
  for (const candidate of candidates) {
    const id = candidate?.trim();
    if (id && enabled.some((agent) => agent.id === id)) return id;
  }
  return [...enabled].sort(recentFirst)[0]?.id ?? "";
}

export function pickInstallHelper(agents: AgentInfo[] | undefined, targetId: string): string {
  const candidates = enabledAgents(agents)
    .filter((agent) => agent.id !== targetId)
    .sort(recentFirst);
  return candidates[0]?.id ?? "";
}
