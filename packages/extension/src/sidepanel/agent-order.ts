import type { AgentInfo } from "@shared";

function isUsableAgent(agent: AgentInfo): boolean {
  return Boolean(agent.installed) && agent.platformSupported !== false;
}

function sortRank(agent: AgentInfo): number {
  if (isUsableAgent(agent) && !agent.disabled) return 0;
  if (agent.installed) return 1;
  return 2;
}

export function sortAgentsForDisplay(agents: AgentInfo[]): AgentInfo[] {
  return [...agents].sort((a, b) => {
    const byRank = sortRank(a) - sortRank(b);
    if (byRank !== 0) return byRank;
    const byUsed = (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0);
    if (byUsed !== 0) return byUsed;
    const byName = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    if (byName !== 0) return byName;
    return a.id.localeCompare(b.id);
  });
}

export function nextFrozenAgentOrder(previous: string[] | null, agents: AgentInfo[]): string[] {
  if (previous === null) return sortAgentsForDisplay(agents).map((agent) => agent.id);
  const live = new Set(agents.map((agent) => agent.id));
  const kept = previous.filter((id) => live.has(id));
  const known = new Set(kept);
  const additions = sortAgentsForDisplay(agents)
    .map((agent) => agent.id)
    .filter((id) => !known.has(id));
  if (kept.length === previous.length && additions.length === 0) return previous;
  return [...kept, ...additions];
}

export function orderAgentsByIds(agents: AgentInfo[], order: string[]): AgentInfo[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...agents].sort((a, b) => {
    const ai = rank.get(a.id);
    const bi = rank.get(b.id);
    if (ai === undefined && bi === undefined) return 0;
    if (ai === undefined) return 1;
    if (bi === undefined) return -1;
    return ai - bi;
  });
}
