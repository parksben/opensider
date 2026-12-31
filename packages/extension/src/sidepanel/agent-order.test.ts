import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentInfo } from "@shared";
import { nextFrozenAgentOrder, orderAgentsByIds, sortAgentsForDisplay } from "./agent-order.ts";
import { enabledAgents, isLastEnabledAgent, pickAgentCandidate, pickInstallHelper } from "./agent-selection.ts";

const caps = { models: true, questions: false, plans: false, todos: false, steer: false };

function agent(id: string, patch: Partial<AgentInfo> = {}): AgentInfo {
  return {
    id,
    name: id,
    mark: "generic",
    installed: true,
    platformSupported: true,
    caps,
    ...patch,
  };
}

test("sort puts usable installed first, then other installed, then uninstalled, with recent usage first", () => {
  const list = [
    agent("uninstalled", { installed: false }),
    agent("disabled", { disabled: true }),
    agent("old", { lastUsedAt: 100 }),
    agent("recent", { lastUsedAt: 300 }),
  ];
  assert.deepEqual(
    sortAgentsForDisplay(list).map((item) => item.id),
    ["recent", "old", "disabled", "uninstalled"],
  );
});

test("freezes order after first load: live usage updates do not reorder, new entries append, removed entries disappear", () => {
  const initial = [
    agent("alpha", { lastUsedAt: 100 }),
    agent("beta", { lastUsedAt: 200 }),
  ];
  const frozen = nextFrozenAgentOrder(null, initial);
  assert.deepEqual(frozen, ["beta", "alpha"]);

  const updated = [
    agent("alpha", { lastUsedAt: 900 }),
    agent("beta", { lastUsedAt: 200 }),
    agent("gamma", { lastUsedAt: 500 }),
  ];
  const next = nextFrozenAgentOrder(frozen, updated);
  assert.deepEqual(next, ["beta", "alpha", "gamma"]);

  const removed = [agent("alpha", { lastUsedAt: 900 }), agent("gamma", { lastUsedAt: 500 })];
  assert.deepEqual(nextFrozenAgentOrder(next, removed), ["alpha", "gamma"]);
  assert.deepEqual(
    orderAgentsByIds([updated[2], updated[0], updated[1]], next).map((item) => item.id),
    ["beta", "alpha", "gamma"],
  );
});

test("runtime guards exclude uninstalled and platform-unsupported catalog entries", () => {
  const list = [
    agent("installed"),
    agent("uninstalled", { installed: false }),
    agent("unsupported", { platformSupported: false }),
    agent("last"),
  ];
  assert.deepEqual(enabledAgents(list).map((item) => item.id), ["installed", "last"]);
  assert.equal(isLastEnabledAgent(list, "installed"), false);
  assert.equal(pickAgentCandidate(list, ["uninstalled", "missing"]), "installed");
  assert.equal(
    pickInstallHelper(
      [...list, agent("recent", { lastUsedAt: 300 }), agent("older", { lastUsedAt: 100 })],
      "uninstalled",
    ),
    "recent",
  );
  assert.equal(
    pickInstallHelper([agent("uninstalled", { installed: false }), agent("disabled", { disabled: true })], "x"),
    "",
  );
});
