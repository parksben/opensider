import type { AgentInfo } from "@shared";

export function enabledAgents(agents: AgentInfo[] | undefined): AgentInfo[] {
  return (agents ?? []).filter((agent) => !agent.disabled);
}

export function fallbackAgentId(agents: AgentInfo[], excludeId?: string): string {
  return enabledAgents(agents).find((agent) => agent.id !== excludeId)?.id ?? "";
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
  return enabled[0]?.id ?? "";
}
