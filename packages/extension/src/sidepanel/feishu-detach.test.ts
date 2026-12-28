import assert from "node:assert/strict";
import { test } from "node:test";
import type { FeishuBinding } from "@shared";
import { detachFeishuBinding } from "./feishu-detach.ts";

function binding(patch: Partial<FeishuBinding> = {}): FeishuBinding {
  return {
    chatId: "oc_chat",
    name: "Project chat",
    sessionId: "session-1",
    origin: "session",
    canDissolve: true,
    cwd: "/tmp/project",
    providerId: "opencode",
    modelId: "deepseek/deepseek-flash",
    acpSessionId: "ses_1",
    acpSessionProvider: "opencode",
    respondToAll: true,
    respondToOthers: true,
    memberCount: 3,
    humans: ["ou_owner"],
    humanNames: { ou_owner: "Owner" },
    multiUserNotified: true,
    createdAt: 100,
    updatedAt: 200,
    ...patch,
  };
}

test("turns a session binding into an external group and preserves response settings", () => {
  const detached = detachFeishuBinding(binding(), 300);
  assert.equal(detached.origin, "external");
  assert.equal(detached.sessionId, "feishu-group-oc_chat");
  assert.equal(detached.respondToAll, true);
  assert.equal(detached.respondToOthers, true);
  assert.equal(detached.name, "Project chat");
  assert.equal(detached.memberCount, 3);
  assert.deepEqual(detached.humanNames, { ou_owner: "Owner" });
  assert.equal(detached.canDissolve, true);
  assert.equal(detached.cwd, undefined);
  assert.equal(detached.providerId, undefined);
  assert.equal(detached.modelId, undefined);
  assert.equal(detached.acpSessionId, undefined);
  assert.equal(detached.acpSessionProvider, undefined);
  assert.equal(detached.updatedAt, 300);
});

test("keeps an already external binding external with its response settings", () => {
  const detached = detachFeishuBinding(
    binding({
      origin: "external",
      sessionId: "feishu-group-oc_chat",
      cwd: undefined,
      providerId: undefined,
      modelId: undefined,
      acpSessionId: undefined,
      acpSessionProvider: undefined,
    }),
    300,
  );
  assert.equal(detached.origin, "external");
  assert.equal(detached.sessionId, "feishu-group-oc_chat");
  assert.equal(detached.respondToAll, true);
  assert.equal(detached.respondToOthers, true);
});
