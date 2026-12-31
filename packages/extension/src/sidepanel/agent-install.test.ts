import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearAgentInstallRecord,
  readAgentInstallRecord,
  saveAgentInstallRecord,
  type AgentInstallRecord,
} from "./agent-install.ts";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
}

test("install records survive reload and expire at the persisted deadline", () => {
  const storage = memoryStorage();
  const now = 1_000_000;
  const record: AgentInstallRecord = {
    targetId: "amp-acp",
    helperId: "opencode",
    sessionId: "session-1",
    startedAt: now,
    deadline: now + 60_000,
  };
  saveAgentInstallRecord(record, storage);
  assert.deepEqual(readAgentInstallRecord(now + 1000, storage), record);
  assert.equal(readAgentInstallRecord(now + 60_000, storage), null);
  assert.equal(storage.getItem("opensider.agentInstall.v1"), null);
  clearAgentInstallRecord(storage);
});

test("malformed install records are discarded instead of crashing the panel", () => {
  const storage = memoryStorage();
  storage.setItem("opensider.agentInstall.v1", "{not-json");
  assert.equal(readAgentInstallRecord(1000, storage), null);
  storage.setItem(
    "opensider.agentInstall.v1",
    JSON.stringify({ targetId: "amp-acp", helperId: "", sessionId: "", startedAt: 100, deadline: 500 }),
  );
  assert.equal(readAgentInstallRecord(1000, storage), null);
});
