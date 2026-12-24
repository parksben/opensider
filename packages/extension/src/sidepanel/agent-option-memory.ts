export type AgentOptionMemory = Record<string, Record<string, Record<string, string>>>;

export type OptionLike = {
  id: string;
  type?: string;
  current?: string;
  values?: ReadonlyArray<{ id: string }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanOptionValues(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [configId, item] of Object.entries(raw)) {
    if (configId && typeof item === "string" && item) out[configId] = item;
  }
  return out;
}

function cleanMemory(raw: unknown): AgentOptionMemory {
  if (!isRecord(raw)) return {};
  const out: AgentOptionMemory = {};
  for (const [providerId, rawModels] of Object.entries(raw)) {
    if (!providerId || !isRecord(rawModels)) continue;
    const models: Record<string, Record<string, string>> = {};
    for (const [modelId, rawValues] of Object.entries(rawModels)) {
      const values = cleanOptionValues(rawValues);
      if (Object.keys(values).length > 0) models[modelId] = values;
    }
    if (Object.keys(models).length > 0) out[providerId] = models;
  }
  return out;
}

/**
 * Hydrate the per-model option memory. States written before per-model memory carried a
 * flat provider → configId map; attach each provider's legacy values to the model that
 * provider had selected when the state was saved.
 */
export function normalizeOptionMemory(input: {
  byModel?: unknown;
  legacyByProvider?: unknown;
  selectedModelByProvider?: Record<string, string>;
}): AgentOptionMemory {
  const out = cleanMemory(input.byModel);
  if (!isRecord(input.legacyByProvider)) return out;
  for (const [providerId, rawValues] of Object.entries(input.legacyByProvider)) {
    if (!providerId) continue;
    // Once a provider has per-model memory, the stale flat map is leftover state from an
    // older mirror / window and must not leak onto whichever model is selected now.
    if (out[providerId] && Object.keys(out[providerId]).length > 0) continue;
    const values = cleanOptionValues(rawValues);
    if (Object.keys(values).length === 0) continue;
    const modelId = (input.selectedModelByProvider?.[providerId] ?? "").trim();
    out[providerId] = { [modelId]: values };
  }
  return out;
}

export function optionMemoryFor(
  memory: AgentOptionMemory,
  providerId: string,
  modelId: string,
): Record<string, string> {
  const provider = memory[providerId];
  if (!provider) return {};
  const model = modelId.trim();
  const fallback = provider[""] ?? {};
  if (!model) return fallback;
  const exact = provider[model];
  return exact ? { ...fallback, ...exact } : fallback;
}

export function rememberOption(
  memory: AgentOptionMemory,
  providerId: string,
  modelId: string,
  configId: string,
  value: string,
): AgentOptionMemory {
  if (!providerId || !configId || !value) return memory;
  const model = modelId.trim();
  const provider = { ...(memory[providerId] ?? {}) };
  provider[model] = { ...(provider[model] ?? {}), [configId]: value };
  return { ...memory, [providerId]: provider };
}

export function optionValueAccepted(option: OptionLike, value: string): boolean {
  if (option.type === "boolean") return value === "true" || value === "false";
  return Boolean(option.values?.some((item) => item.id === value));
}

export function optionApplyKey(modelId: string, configId: string, value: string): string {
  return `${modelId}\u0000${configId}\u0000${value}`;
}

/**
 * Reconcile the engine's advertised options with the remembered value for this model.
 * Returns the options to display (remembered values shown optimistically while a request
 * is pending) and the set of values that still need to be sent to the Host.
 */
export function planOptionMemory<O extends OptionLike>(
  options: readonly O[],
  remembered: Record<string, string>,
  applied: Set<string>,
  keyFor: (configId: string, value: string) => string,
): { options: O[]; apply: Array<{ configId: string; value: string }> } {
  const next: O[] = [];
  const apply: Array<{ configId: string; value: string }> = [];
  for (const option of options) {
    const value = remembered[option.id];
    if (!value || !optionValueAccepted(option, value)) {
      next.push(option);
      continue;
    }
    const key = keyFor(option.id, value);
    if (option.current === value) {
      applied.delete(key);
      next.push(option);
      continue;
    }
    if (applied.has(key)) {
      next.push(option);
      continue;
    }
    applied.add(key);
    next.push({ ...option, current: value });
    apply.push({ configId: option.id, value });
  }
  return { options: next, apply };
}
