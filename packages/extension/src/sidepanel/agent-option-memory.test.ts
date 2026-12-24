import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeOptionMemory,
  optionApplyKey,
  optionMemoryFor,
  optionValueAccepted,
  planOptionMemory,
  rememberOption,
} from "./agent-option-memory.ts";

describe("normalizeOptionMemory", () => {
  it("migrates legacy provider memory onto that provider's selected model", () => {
    const memory = normalizeOptionMemory({
      legacyByProvider: { opencode: { effort: "max" }, cursor: { fast: "true" } },
      selectedModelByProvider: { opencode: "deepseek/deepseek-flash" },
    });
    assert.deepEqual(memory.opencode, { "deepseek/deepseek-flash": { effort: "max" } });
    assert.deepEqual(memory.cursor, { "": { fast: "true" } });
  });

  it("ignores stale legacy values once a provider has per-model memory", () => {
    const memory = normalizeOptionMemory({
      byModel: { opencode: { "deepseek/deepseek-flash": { effort: "high" } } },
      legacyByProvider: { opencode: { effort: "max", fast: "true" } },
      selectedModelByProvider: { opencode: "opencode/big-pickle" },
    });
    assert.deepEqual(memory.opencode, { "deepseek/deepseek-flash": { effort: "high" } });
  });
});

describe("per-model lookup", () => {
  it("prefers the exact model and falls back to the wildcard bucket", () => {
    const memory = rememberOption(
      { opencode: { "": { fast: "true" } } },
      "opencode",
      "deepseek/deepseek-flash",
      "effort",
      "max",
    );
    assert.deepEqual(optionMemoryFor(memory, "opencode", "deepseek/deepseek-flash"), {
      fast: "true",
      effort: "max",
    });
    assert.deepEqual(optionMemoryFor(memory, "opencode", "opencode/big-pickle"), { fast: "true" });
    assert.deepEqual(optionMemoryFor(memory, "other", "deepseek/deepseek-flash"), {});
  });

  it("does not mutate the previous memory object", () => {
    const before = { opencode: { "deepseek/deepseek-flash": { effort: "low" } } };
    const after = rememberOption(before, "opencode", "deepseek/deepseek-flash", "effort", "max");
    assert.equal(before.opencode["deepseek/deepseek-flash"].effort, "low");
    assert.equal(after.opencode["deepseek/deepseek-flash"].effort, "max");
  });
});

describe("planOptionMemory", () => {
  const effort = {
    id: "effort",
    type: "select",
    current: "low",
    values: [{ id: "low" }, { id: "high" }, { id: "max" }],
  };

  it("checks accepted values for select and boolean options", () => {
    assert.equal(optionValueAccepted(effort, "max"), true);
    assert.equal(optionValueAccepted(effort, "ultra"), false);
    assert.equal(optionValueAccepted({ id: "fast", type: "boolean" }, "true"), true);
    assert.equal(optionValueAccepted({ id: "fast", type: "boolean" }, "on"), false);
  });

  it("shows the remembered value while queueing and clears the guard once confirmed", () => {
    const applied = new Set<string>();
    const key = (configId: string, value: string) => optionApplyKey("deepseek/deepseek-flash", configId, value);
    const first = planOptionMemory([effort], { effort: "max" }, applied, key);
    assert.equal(first.options[0].current, "max");
    assert.deepEqual(first.apply, [{ configId: "effort", value: "max" }]);
    assert.equal(applied.has("deepseek/deepseek-flash\u0000effort\u0000max"), true);

    const rejected = planOptionMemory([effort], { effort: "max" }, applied, key);
    assert.equal(rejected.options[0].current, "low");
    assert.deepEqual(rejected.apply, []);

    const confirmed = planOptionMemory([{ ...effort, current: "max" }], { effort: "max" }, applied, key);
    assert.equal(confirmed.options[0].current, "max");
    assert.deepEqual(confirmed.apply, []);
    assert.equal(applied.size, 0);

    const reset = planOptionMemory([effort], { effort: "max" }, applied, key);
    assert.deepEqual(reset.apply, [{ configId: "effort", value: "max" }]);
  });

  it("keeps applied guards isolated per model", () => {
    const applied = new Set<string>();
    planOptionMemory([effort], { effort: "max" }, applied, (configId, value) =>
      optionApplyKey("deepseek/deepseek-flash", configId, value),
    );
    const otherModel = planOptionMemory([effort], { effort: "high" }, applied, (configId, value) =>
      optionApplyKey("opencode/big-pickle", configId, value),
    );
    assert.deepEqual(otherModel.apply, [{ configId: "effort", value: "high" }]);
  });
});
