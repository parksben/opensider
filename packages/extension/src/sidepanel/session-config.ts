import type { Session } from "./persist";
import { optionMemoryFor, type AgentOptionMemory } from "./agent-option-memory";

export function sessionProviderId(
  session: Pick<Session, "providerId"> | undefined,
  fallback = "",
): string {
  const own = session?.providerId?.trim();
  return own || fallback;
}

export function withSessionProvider(session: Session, providerId: string): Session {
  if (!providerId) return session;
  return {
    ...session,
    providerId,
    acpSessionId: session.acpByProvider?.[providerId],
  };
}

export function withSessionModelFor(
  session: Session,
  providerId: string,
  modelId: string,
): Session {
  if (!providerId) return session;
  return {
    ...session,
    providerId,
    modelByProvider: { ...session.modelByProvider, [providerId]: modelId },
  };
}

export function sessionOptionValues(
  session: Pick<Session, "agentOptionByModel"> | undefined,
  providerId: string,
  modelId: string,
): Record<string, string> {
  if (!session?.agentOptionByModel) return {};
  return optionMemoryFor(session.agentOptionByModel, providerId, modelId);
}

export function withSessionOptionValues(
  session: Session,
  providerId: string,
  modelId: string,
  values: Record<string, string>,
): Session {
  if (!providerId || !modelId) return session;
  const memory: AgentOptionMemory = { ...(session.agentOptionByModel ?? {}) };
  const provider = { ...(memory[providerId] ?? {}) };
  const cleaned: Record<string, string> = {};
  for (const [configId, value] of Object.entries(values)) {
    if (configId && value) cleaned[configId] = value;
  }
  if (Object.keys(cleaned).length > 0) provider[modelId] = cleaned;
  else delete provider[modelId];
  if (Object.keys(provider).length > 0) memory[providerId] = provider;
  else delete memory[providerId];
  return { ...session, agentOptionByModel: memory };
}

export function withSessionOption(
  session: Session,
  providerId: string,
  modelId: string,
  configId: string,
  value: string,
): Session {
  if (!providerId || !modelId || !configId || !value) return session;
  const current = sessionOptionValues(session, providerId, modelId);
  return withSessionOptionValues(session, providerId, modelId, { ...current, [configId]: value });
}

export function cloneOptionMemory(memory: AgentOptionMemory | undefined): AgentOptionMemory | undefined {
  if (!memory || Object.keys(memory).length === 0) return undefined;
  const out: AgentOptionMemory = {};
  for (const [providerId, models] of Object.entries(memory)) {
    out[providerId] = {};
    for (const [modelId, values] of Object.entries(models)) {
      out[providerId][modelId] = { ...values };
    }
  }
  return out;
}
