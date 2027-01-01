#!/usr/bin/env node
// Verifies the UI polish pass: neutral list hover/active states, disabled card treatment,
// default cursors, 0.5px shadow hairlines, connector/quick/cron card actions, and the
// scheduled-task run-history page (split bounds, hairline-free headers, independent tab).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const results = [];
const ok = (name, value, detail) => check(name, value, detail, results);

const now = Date.now();
const feishuEnabled = process.env.VERIFY_FEISHU !== "0";
const sandbox = createSandbox({ root, prefix: "opensider-ui-polish-", dist });
const automationDir = join(sandbox.home, ".opensider", "automation");
mkdirSync(join(automationDir, "runs", "cron-enabled"), { recursive: true });
writeFileSync(
  join(automationDir, "crons.json"),
  JSON.stringify([
    {
      id: "cron-enabled",
      name: "Daily report",
      prompt: "Summarize today",
      scheduleKind: "cron",
      cron: "0 0 * * *",
      enabled: true,
      providerId: "copilot",
      createdAt: now - 300_000,
      updatedAt: now - 300_000,
      lastRunAt: now - 60_000,
      lastRunStatus: "failed",
      lastError: "execution timed out",
      runs: [
        {
          id: "run-1",
          at: now - 60_000,
          startedAt: now - 60_000,
          finishedAt: now - 4_000,
          trigger: "schedule",
          ok: false,
          error: "execution timed out",
          durationMs: 56_000,
        },
        {
          id: "run-2",
          at: now - 86_400_000,
          startedAt: now - 86_400_000,
          finishedAt: now - 86_339_000,
          trigger: "manual",
          ok: true,
          durationMs: 61_000,
        },
      ],
    },
    {
      id: "cron-disabled",
      name: "Paused task",
      prompt: "Paused",
      scheduleKind: "cron",
      cron: "0 1 * * *",
      enabled: false,
      providerId: "copilot",
      createdAt: now - 600_000,
      updatedAt: now - 600_000,
    },
  ]),
);
writeFileSync(
  join(automationDir, "runs", "cron-enabled", "run-1.json"),
  JSON.stringify({
    id: "run-1",
    jobId: "cron-enabled",
    jobName: "Daily report",
    prompt: "Summarize today",
    trigger: "schedule",
    at: now - 60_000,
    startedAt: now - 60_000,
    finishedAt: now - 4_000,
    ok: false,
    error: "execution timed out",
    durationMs: 56_000,
    finalText: "# Result\n\nAll good.",
  }),
);
writeFileSync(
  join(automationDir, "quicks.json"),
  JSON.stringify([
    { id: "quick-on", name: "hello", content: "say hello", enabled: true, createdAt: now - 10, updatedAt: now - 10, lastUsedAt: now - 5 },
    { id: "quick-off", name: "paused", content: "paused content", enabled: false, createdAt: now - 20, updatedAt: now - 20 },
  ]),
);
mkdirSync(join(sandbox.home, ".opensider", "connectors"), { recursive: true });
writeFileSync(
  join(sandbox.home, ".opensider", "connectors", "connectors.json"),
  JSON.stringify({
    version: 1,
    connectors: [
      {
        id: "custom-active",
        kind: "custom",
        name: "Static Deploy",
        description: "Deploy builds",
        instructions: "Use static-deploy",
        icon: "🚀",
        enabled: true,
        credentialKeys: [],
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "custom-paused",
        kind: "custom",
        name: "Paused Connector",
        description: "Paused connector",
        instructions: "Paused connector instructions",
        icon: "🧩",
        enabled: false,
        credentialKeys: [],
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: "feishu",
        kind: "builtin",
        name: "Feishu",
        enabled: feishuEnabled,
        config: {
          profile: "opensider-test",
          appId: "cli_test",
          authMode: "managed",
          ownerOpenId: "ou_owner",
          ownerName: "Owner",
          authorized: "1",
          permissionsOk: "1",
        },
        createdAt: 3,
        updatedAt: 3,
      },
    ],
  }),
);
if (feishuEnabled) {
  const feishuDir = join(sandbox.home, ".opensider", "connectors", "state", "feishu");
  mkdirSync(feishuDir, { recursive: true });
  writeFileSync(
    join(feishuDir, "state.json"),
    JSON.stringify({
      ownerOpenId: "ou_owner",
      ownerName: "Owner",
      mainChatId: "oc_main",
      bindings: {
        "s-g1": {
          chatId: "oc_g1",
          name: "Ops Group",
          sessionId: "s-g1",
          origin: "session",
          providerId: "copilot",
          createdAt: now - 20_000,
          updatedAt: now - 20_000,
        },
        "s-g2": {
          chatId: "oc_g2",
          name: "Design Group",
          sessionId: "s-g2",
          origin: "session",
          providerId: "copilot",
          createdAt: now - 10_000,
          updatedAt: now - 10_000,
        },
      },
    }),
  );
}

const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, { dist, sandbox });
context.addInitScript(() => {
  try {
    localStorage.setItem("opensider/locale", "en");
    localStorage.setItem("opensider/theme", "light");
  } catch {
    // not an extension document yet
  }
});

const parseColor = (value) => {
  const match = String(value).match(/rgba?\(([^)]+)\)/);
  if (!match) return undefined;
  return match[1].split(/[,\s/]+/).filter(Boolean).map(Number);
};
const color = (value) => parseColor(value) ?? [];
const neutral = (value) => {
  const [r, g, b] = color(value);
  return Number.isFinite(r) && r === g && g === b;
};

try {
  const worker = await waitForWorker(context);
  const extensionId = new URL(worker.url()).host;
  await worker.evaluate(async (stamp) => {
    await chrome.storage.local.set({
      "opensider/state": {
        version: 1,
        savedAt: new Date(stamp).toISOString(),
        locale: "en",
        theme: "light",
        selectedId: "active",
        selectedProviderId: "copilot",
        onboardingCompleted: true,
        sessionsOpen: true,
        sessions: [
          { id: "active", title: "Active session", createdAt: new Date(stamp).toISOString(), updatedAt: new Date(stamp).toISOString(), messages: [], todos: [] },
          { id: "other", title: "Other session", createdAt: new Date(stamp).toISOString(), updatedAt: new Date(stamp).toISOString(), messages: [], todos: [] },
        ],
      },
    });
  }, now);

  const panel = await context.newPage();
  await panel.setViewportSize({ width: 960, height: 860 });
  const panelErrors = [];
  panel.on("pageerror", (error) => panelErrors.push(error.message));
  await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  await panel.getByRole("button", { name: "Agents" }).waitFor({ state: "visible", timeout: 30_000 });
  ok("the panel opened", true);

  const computed = (locator, props) =>
    locator.evaluate((node, list) => {
      const style = getComputedStyle(node);
      return Object.fromEntries(list.map((prop) => [prop, style[prop]]));
    }, props);

  // 1. Session list: pseudo-element hover/active stays neutral.
  await panel.getByRole("button", { name: "Pin sidebar" }).click().catch(() => undefined);
  const activeRow = panel.locator('[data-session-id="active"] .cs-session-row');
  await activeRow.waitFor({ state: "visible", timeout: 15_000 });
  const otherRow = panel.locator('[data-session-id="other"] .cs-session-row');
  const activeBg = await activeRow.evaluate((node) => getComputedStyle(node, "::before").backgroundColor);
  await otherRow.hover();
  await panel.waitForTimeout(120);
  const hoverBg = await otherRow.evaluate((node) => getComputedStyle(node, "::before").backgroundColor);
  ok("session row active uses a neutral gray pseudo-element", neutral(activeBg) && color(activeBg)[3] > 0, activeBg);
  ok("session row hover uses a lighter neutral gray pseudo-element", neutral(hoverBg) && color(hoverBg)[3] > 0 && color(hoverBg)[3] < color(activeBg)[3], `${hoverBg} vs ${activeBg}`);
  ok("session row keeps the pseudo-element implementation (no bg utility)", !(await otherRow.getAttribute("class") ?? "").includes("bg-["));

  // 2. Agents list: hairline shadow, neutral hover/active, default cursor.
  await panel.getByRole("button", { name: "Agents" }).click();
  const agentCard = panel.locator("[data-agent-card]").first();
  await agentCard.waitFor({ state: "visible", timeout: 15_000 });
  const agentStyle = await computed(agentCard, ["borderTopWidth", "boxShadow", "cursor", "backgroundColor"]);
  ok("agent card uses a 0.5px shadow edge instead of a 1px border", agentStyle.borderTopWidth === "0px" && agentStyle.boxShadow.includes("0.5px"), JSON.stringify(agentStyle));
  await agentCard.hover();
  await panel.waitForTimeout(300);
  const agentHover = await computed(agentCard, ["backgroundColor", "cursor"]);
  ok("agent card hover is neutral gray", neutral(agentHover.backgroundColor) && color(agentHover.backgroundColor)[3] > 0, JSON.stringify(agentHover));
  const navCursor = await panel.getByRole("button", { name: "Agents" }).evaluate((node) => getComputedStyle(node).cursor);
  ok("clickable elements keep the default cursor", (agentHover.cursor === "default" || agentHover.cursor === "auto") && navCursor === "default", `${agentHover.cursor}/${navCursor}`);
  await panel.mouse.down();
  await panel.waitForTimeout(300);
  const agentActive = await computed(agentCard, ["backgroundColor"]);
  await panel.mouse.up();
  ok("agent card active is a slightly heavier neutral gray", neutral(agentActive.backgroundColor) && color(agentActive.backgroundColor)[3] > color(agentHover.backgroundColor)[3], `${agentActive.backgroundColor} vs ${agentHover.backgroundColor}`);

  // 3. Connectors list: disabled treatment, hover-only actions with 24px gaps, built-in edit only, red delete.
  await panel.getByRole("button", { name: "Connectors" }).click();
  const activeConnector = panel.locator('[data-connector-card="custom-active"]');
  await activeConnector.waitFor({ state: "visible", timeout: 15_000 });
  const pausedConnector = panel.locator('[data-connector-card="custom-paused"]');
  const pausedStyle = await computed(pausedConnector, ["opacity"]);
  ok("disabled connector card uses the agents disabled treatment", pausedStyle.opacity === "0.75", pausedStyle.opacity);
  ok("connector card uses a 0.5px shadow edge", (await activeConnector.evaluate((node) => getComputedStyle(node).borderTopWidth)) === "0px");
  const customActions = activeConnector.locator("[data-card-actions]");
  ok("connector actions are hidden before hover", !(await customActions.getByRole("button", { name: "Edit" }).isVisible()));
  await activeConnector.hover();
  await customActions.getByRole("button", { name: "Edit" }).waitFor({ state: "visible", timeout: 5_000 });
  ok("custom connector shows edit and delete on hover", (await customActions.getByRole("button").count()) === 2);
  const connectorGeometry = await activeConnector.evaluate((card) => {
    const content = card.querySelector("[data-card-content]").getBoundingClientRect();
    const actions = card.querySelector("[data-card-actions]");
    const actionRect = actions.getBoundingClientRect();
    const buttons = [...actions.querySelectorAll("button")].map((button) => button.getBoundingClientRect());
    const control = card.querySelector("[data-card-control]").getBoundingClientRect();
    const style = getComputedStyle(actions);
    return {
      contentRight: content.right,
      actionsLeft: actionRect.left,
      actionsRight: actionRect.right,
      buttons,
      controlLeft: control.left,
      actionMarginLeft: style.marginLeft,
      actionMarginRight: style.marginRight,
      actionGap: style.columnGap,
    };
  });
  ok("connector action group keeps 24px margins on both sides", connectorGeometry.actionMarginLeft === "24px" && connectorGeometry.actionMarginRight === "24px", JSON.stringify(connectorGeometry));
  ok("connector action buttons have no gap between them", Math.abs(connectorGeometry.buttons[1].left - connectorGeometry.buttons[0].right) < 1, JSON.stringify(connectorGeometry.buttons));
  ok("connector content → actions → switch gaps are 24px", Math.abs(connectorGeometry.actionsLeft - connectorGeometry.contentRight - 24) < 1 && Math.abs(connectorGeometry.controlLeft - connectorGeometry.actionsRight - 24) < 1, JSON.stringify(connectorGeometry));
  const deleteColor = await customActions.getByRole("button", { name: "Delete" }).evaluate((node) => getComputedStyle(node).color);
  const badColor = await panel.evaluate(() => {
    const span = document.createElement("span");
    span.style.color = "var(--bad)";
    document.body.append(span);
    const value = getComputedStyle(span).color;
    span.remove();
    return value;
  });
  ok("connector delete icon uses the danger color", deleteColor === badColor, `${deleteColor} vs ${badColor}`);
  const customDelete = customActions.getByRole("button", { name: "Delete" });
  const customDeleteBox = await customDelete.boundingBox();
  await customDelete.click();
  const deletePopover = panel.locator('[role="dialog"][aria-modal="false"]');
  await deletePopover.waitFor({ state: "visible", timeout: 5_000 });
  const deletePopoverText = await deletePopover.innerText();
  const deletePopoverBox = await deletePopover.boundingBox();
  const deletePopoverTitle = await deletePopover.getAttribute("aria-label");
  ok(
    "custom connector delete uses the adjacent confirmation popover with explicit consequences",
    deletePopoverTitle === "Delete · Static Deploy" &&
      deletePopoverText.includes("saved credentials") &&
      deletePopoverText.includes("cannot be undone") &&
      Boolean(customDeleteBox && deletePopoverBox && deletePopoverBox.y > customDeleteBox.y - 4),
    `${deletePopoverTitle} ${JSON.stringify(deletePopoverBox)} vs ${JSON.stringify(customDeleteBox)}`,
  );
  await panel.keyboard.press("Escape");
  await deletePopover.waitFor({ state: "hidden", timeout: 5_000 });
  await activeConnector.locator("[data-card-content]").click();
  await panel.waitForTimeout(150);
  ok("clicking a connector card does not open edit or detail", (await panel.getByRole("dialog").count()) === 0);
  const builtinCard = panel.locator('[data-connector-card="github"]');
  await builtinCard.hover();
  await builtinCard.locator("[data-card-actions]").getByRole("button", { name: "Edit" }).waitFor({ state: "visible", timeout: 5_000 });
  ok("built-in connector exposes edit but no delete", (await builtinCard.locator("[data-card-actions]").getByRole("button").count()) === 1);
  await panel.mouse.move(0, 0);
  ok("connector actions disappear and no longer occupy space after hover", !(await customActions.isVisible()));

  // 4. Quick commands: one vertically centered row of content / actions / switch with 24px gaps.
  await panel.getByRole("button", { name: "Quick commands" }).click();
  const quickCard = panel.locator('[data-quick-card="quick-on"]');
  await quickCard.waitFor({ state: "visible", timeout: 15_000 });
  ok("disabled quick command uses the shared disabled treatment", (await computed(panel.locator('[data-quick-card="quick-off"]'), ["opacity"])).opacity === "0.75");
  const quickGeometryBefore = await quickCard.evaluate((card) => {
    const row = card.querySelector("[data-quick-row]").getBoundingClientRect();
    const content = card.querySelector("[data-card-content]").getBoundingClientRect();
    const control = card.querySelector("[data-card-control]").getBoundingClientRect();
    const actions = card.querySelector("[data-card-actions]");
    return {
      rowTop: row.top,
      rowBottom: row.bottom,
      height: card.getBoundingClientRect().height,
      contentRight: content.right,
      controlLeft: control.left,
      actionsVisible: actions.getClientRects().length > 0,
      contentCenterOffset: Math.abs((content.top + content.bottom) / 2 - (row.top + row.bottom) / 2),
      controlCenterOffset: Math.abs((control.top + control.bottom) / 2 - (row.top + row.bottom) / 2),
    };
  });
  ok("quick actions are hidden before hover", !quickGeometryBefore.actionsVisible);
  ok("quick switch keeps a 24px gap from content without hover", Math.abs(quickGeometryBefore.controlLeft - quickGeometryBefore.contentRight - 24) < 1, JSON.stringify(quickGeometryBefore));
  ok("quick switch is vertically centered in the row", quickGeometryBefore.controlCenterOffset < 1, JSON.stringify(quickGeometryBefore));
  await quickCard.hover();
  await quickCard.locator("[data-card-actions]").getByRole("button", { name: "Edit" }).waitFor({ state: "visible", timeout: 5_000 });
  const quickGeometry = await quickCard.evaluate((card) => {
    const row = card.querySelector("[data-quick-row]").getBoundingClientRect();
    const content = card.querySelector("[data-card-content]").getBoundingClientRect();
    const actions = card.querySelector("[data-card-actions]");
    const actionRect = actions.getBoundingClientRect();
    const control = card.querySelector("[data-card-control]").getBoundingClientRect();
    const buttons = [...actions.querySelectorAll("button")].map((button) => button.getBoundingClientRect());
    return {
      height: card.getBoundingClientRect().height,
      contentRight: content.right,
      actionsLeft: actionRect.left,
      actionsRight: actionRect.right,
      controlLeft: control.left,
      buttons,
      contentCenterOffset: Math.abs((content.top + content.bottom) / 2 - (row.top + row.bottom) / 2),
      rowCenterOffset: Math.abs((control.top + control.bottom) / 2 - (content.top + content.bottom) / 2),
    };
  });
  ok("quick hover shows edit and delete with no gap between buttons", (await quickCard.locator("[data-card-actions]").getByRole("button").count()) === 2 && Math.abs(quickGeometry.buttons[1].left - quickGeometry.buttons[0].right) < 1, JSON.stringify(quickGeometry));
  ok("quick content → actions → switch gaps are 24px", Math.abs(quickGeometry.actionsLeft - quickGeometry.contentRight - 24) < 1 && Math.abs(quickGeometry.controlLeft - quickGeometry.actionsRight - 24) < 1, JSON.stringify(quickGeometry));
  ok("quick card height does not change on hover", Math.abs(quickGeometry.height - quickGeometryBefore.height) < 1, `${quickGeometryBefore.height} -> ${quickGeometry.height}`);
  ok("quick content stays vertically centered before and after hover", quickGeometryBefore.contentCenterOffset < 1 && quickGeometry.contentCenterOffset < 1, `${quickGeometryBefore.contentCenterOffset} / ${quickGeometry.contentCenterOffset}`);
  await quickCard.locator("[data-card-content]").click();
  await panel.waitForTimeout(150);
  ok("clicking a quick command card does not open edit", (await panel.getByRole("dialog").count()) === 0);
  const quickOff = panel.locator('[data-quick-card="quick-off"]');
  const quickOffBefore = await quickOff.evaluate((card) => {
    const row = card.querySelector("[data-quick-row]").getBoundingClientRect();
    const content = card.querySelector("[data-card-content]").getBoundingClientRect();
    const actions = card.querySelector("[data-card-actions]");
    return {
      height: card.getBoundingClientRect().height,
      actionsVisible: actions.getClientRects().length > 0,
      contentCenterOffset: Math.abs((content.top + content.bottom) / 2 - (row.top + row.bottom) / 2),
    };
  });
  ok("quick card without last-used time is stable before hover", !quickOffBefore.actionsVisible && quickOffBefore.contentCenterOffset < 1, JSON.stringify(quickOffBefore));
  await quickOff.hover();
  await quickOff.locator("[data-card-actions]").getByRole("button", { name: "Edit" }).waitFor({ state: "visible", timeout: 5_000 });
  const quickOffAfter = await quickOff.evaluate((card) => {
    const row = card.querySelector("[data-quick-row]").getBoundingClientRect();
    const content = card.querySelector("[data-card-content]").getBoundingClientRect();
    const actions = card.querySelector("[data-card-actions]");
    return {
      height: card.getBoundingClientRect().height,
      actionsVisible: actions.getClientRects().length > 0,
      contentCenterOffset: Math.abs((content.top + content.bottom) / 2 - (row.top + row.bottom) / 2),
    };
  });
  ok("quick card without last-used time keeps its height on hover", quickOffAfter.actionsVisible && Math.abs(quickOffAfter.height - quickOffBefore.height) < 1, `${JSON.stringify(quickOffBefore)} -> ${JSON.stringify(quickOffAfter)}`);
  ok("quick card content without last-used time stays vertically centered", quickOffAfter.contentCenterOffset < 1, JSON.stringify(quickOffAfter));

  // 5. Scheduled task list: disabled treatment, hover-only actions without layout shift.
  await panel.getByRole("button", { name: "Scheduled tasks" }).click();
  const cronCard = panel.locator('[data-cron-card="cron-enabled"]');
  await cronCard.waitFor({ state: "visible", timeout: 15_000 });
  ok("disabled scheduled task uses the shared disabled treatment", (await computed(panel.locator('[data-cron-card="cron-disabled"]'), ["opacity"])).opacity === "0.75");
  const cronBefore = await cronCard.evaluate((card) => {
    const actions = card.querySelector("[data-card-actions]");
    return { visible: getComputedStyle(actions).visibility, height: card.getBoundingClientRect().height };
  });
  ok("scheduled task actions are hidden before hover", cronBefore.visible === "hidden");
  await cronCard.hover();
  await panel.waitForTimeout(80);
  const cronAfter = await cronCard.evaluate((card) => {
    const actions = card.querySelector("[data-card-actions]");
    return { visible: getComputedStyle(actions).visibility, height: card.getBoundingClientRect().height };
  });
  ok("scheduled task actions show on hover without changing card layout", cronAfter.visible === "visible" && Math.abs(cronAfter.height - cronBefore.height) < 1, `${JSON.stringify(cronBefore)} → ${JSON.stringify(cronAfter)}`);

  // 5b. The card hides the last error line; the detail page still shows the real error.
  const cronCardText = await cronCard.innerText();
  ok(
    "scheduled task card keeps the status but hides the last error",
    /Failed/.test(cronCardText) && !/execution timed out/i.test(cronCardText),
    cronCardText.replace(/\s+/g, " ").slice(0, 160),
  );

  // 5c. Message delivery form: shown only when Feishu is enabled; one multi-select
  // dropdown combines Bot and every group chat with check icons instead of checkboxes.
  await cronCard.hover();
  await cronCard.locator("[data-card-actions]").getByRole("button", { name: "Edit" }).click();
  const cronDialog = panel.getByRole("dialog");
  await cronDialog.waitFor({ state: "visible", timeout: 10_000 });
  const deliveryVisible = (await cronDialog.getByText("Message delivery", { exact: true }).count()) > 0;
  if (feishuEnabled) {
    const deliveryTrigger = cronDialog.getByRole("combobox", { name: "Message delivery" });
    ok(
      "Feishu enabled shows the unified message delivery multi-select",
      deliveryVisible &&
        (await deliveryTrigger.count()) === 1 &&
        (await cronDialog.getByRole("checkbox").count()) === 0,
    );
    const deliveryBelowPrompt = await cronDialog.evaluate((dialog) => {
      const prompt = dialog.querySelector("textarea");
      const label = [...dialog.querySelectorAll("span")].find((span) => span.textContent?.trim() === "Message delivery");
      return Boolean(prompt && label && label.getBoundingClientRect().top > prompt.getBoundingClientRect().bottom);
    });
    ok("message delivery is the last form field", deliveryBelowPrompt);
    ok("delivery trigger defaults to bot", (await deliveryTrigger.innerText()).includes("Bot"));
    await deliveryTrigger.click();
    const botOption = cronDialog.getByRole("option", { name: "Bot" });
    const opsOption = cronDialog.getByRole("option", { name: "Ops Group" });
    const designOption = cronDialog.getByRole("option", { name: "Design Group" });
    ok(
      "opening the delivery dropdown lists the bot and groups with bot preselected",
      (await botOption.count()) === 1 &&
        (await opsOption.count()) === 1 &&
        (await designOption.count()) === 1 &&
        (await botOption.getAttribute("aria-selected")) === "true" &&
        (await opsOption.getAttribute("aria-selected")) === "false" &&
        (await designOption.getAttribute("aria-selected")) === "false",
    );
    await opsOption.click();
    await designOption.click();
    ok(
      "selecting delivery rows shows check icons and updates aria-selected",
      (await opsOption.getAttribute("aria-selected")) === "true" &&
        (await designOption.getAttribute("aria-selected")) === "true" &&
        (await opsOption.locator("svg.lucide-check").count()) === 1 &&
        (await designOption.locator("svg.lucide-check").count()) === 1 &&
        (await botOption.locator("svg.lucide-check").count()) === 1,
    );
    await deliveryTrigger.click();
    await cronDialog.getByRole("button", { name: "Save" }).click();
    await cronDialog.waitFor({ state: "hidden", timeout: 10_000 });
    const savedCrons = JSON.parse(readFileSync(join(sandbox.home, ".opensider", "automation", "crons.json"), "utf8"));
    const savedNotify = savedCrons.find((job) => job.id === "cron-enabled")?.notify;
    ok(
      "saving persists bot + selected group chats",
      savedNotify?.bot === true && savedNotify?.groups === true &&
        Array.isArray(savedNotify?.groupChatIds) &&
        savedNotify.groupChatIds.includes("oc_g1") && savedNotify.groupChatIds.includes("oc_g2"),
      JSON.stringify(savedNotify),
    );
    await cronCard.hover();
    await cronCard.locator("[data-card-actions]").getByRole("button", { name: "Edit" }).click();
    await cronDialog.waitFor({ state: "visible", timeout: 10_000 });
    const reopenedTrigger = cronDialog.getByRole("combobox", { name: "Message delivery" });
    const reopenedTriggerText = await reopenedTrigger.innerText();
    ok(
      "reopening keeps the saved notification selection",
      reopenedTriggerText.includes("Bot") &&
        reopenedTriggerText.includes("Ops Group") &&
        reopenedTriggerText.includes("Design Group") &&
        (await cronDialog.getByRole("checkbox").count()) === 0,
    );
    await reopenedTrigger.click();
    const reopenedBot = cronDialog.getByRole("option", { name: "Bot" });
    const reopenedOps = cronDialog.getByRole("option", { name: "Ops Group" });
    const reopenedDesign = cronDialog.getByRole("option", { name: "Design Group" });
    ok(
      "reopened dropdown shows the saved check states",
      (await reopenedBot.getAttribute("aria-selected")) === "true" &&
        (await reopenedOps.getAttribute("aria-selected")) === "true" &&
        (await reopenedDesign.getAttribute("aria-selected")) === "true" &&
        (await reopenedOps.locator("svg.lucide-check").count()) === 1 &&
        (await reopenedDesign.locator("svg.lucide-check").count()) === 1,
    );
    await panel.keyboard.press("Escape");
    await cronDialog.getByRole("listbox").waitFor({ state: "hidden", timeout: 5_000 });
    ok(
      "Escape closes the delivery dropdown without closing the form",
      await cronDialog.isVisible() && (await reopenedTrigger.getAttribute("aria-expanded")) === "false",
    );
    await panel.keyboard.press("Escape");
    await cronDialog.waitFor({ state: "hidden", timeout: 10_000 });
  } else {
    ok("Feishu disabled hides the message delivery form", !deliveryVisible);
    await panel.keyboard.press("Escape");
    await cronDialog.waitFor({ state: "hidden", timeout: 10_000 });
  }

  // 6. Clicking the task opens an independent detail tab and leaves the row selected.
  const [detail] = await Promise.all([
    context.waitForEvent("page", { timeout: 15_000 }),
    cronCard.click(),
  ]);
  await detail.waitForLoadState("domcontentloaded");
  await detail.locator("[data-history-row]").first().waitFor({ state: "visible", timeout: 20_000 });
  ok("scheduled task opens an independent browser tab", detail.url().includes(`src/automation/index.html?jobId=cron-enabled`), detail.url());
  ok("the task list keeps the clicked row selected", (await cronCard.getAttribute("data-active")) === "true");
  ok("the independent detail tab has no back button", (await detail.locator('button[aria-label="Back"]').count()) === 0);

  const listHeaderStyle = await computed(detail.locator("[data-history-list-header]"), ["borderBottomWidth", "boxShadow"]);
  const detailHeaderStyle = await computed(detail.locator("[data-history-detail-header]"), ["borderBottomWidth", "boxShadow"]);
  ok(
    "run-history header bars have no bottom rule",
    listHeaderStyle.borderBottomWidth === "0px" && listHeaderStyle.boxShadow === "none" && detailHeaderStyle.borderBottomWidth === "0px" && detailHeaderStyle.boxShadow === "none",
    `${JSON.stringify(listHeaderStyle)} ${JSON.stringify(detailHeaderStyle)}`,
  );

  const historySection = detail.locator('section[aria-label="Run history"]');
  const initialHistory = await detail.evaluate(() => {
    const section = document.querySelector('section[aria-label="Run history"]');
    const rootElement = section.parentElement;
    return {
      width: section.getBoundingClientRect().width,
      total: rootElement.getBoundingClientRect().width,
      rows: [...document.querySelectorAll("[data-history-row]")].map((row) => ({
        id: row.getAttribute("data-history-row"),
        active: row.getAttribute("data-active") === "true",
      })),
    };
  });
  ok("run-history list defaults to 160px", Math.abs(initialHistory.width - 160) < 1, JSON.stringify(initialHistory));
  const selectedRow = detail.locator('[data-history-row="run-1"]');
  const otherRun = detail.locator('[data-history-row="run-2"]');
  const historyActiveBg = await selectedRow.evaluate((node) => getComputedStyle(node, "::before").backgroundColor);
  await otherRun.hover();
  await detail.waitForTimeout(120);
  const historyHoverBg = await otherRun.evaluate((node) => getComputedStyle(node, "::before").backgroundColor);
  ok("run-history rows reuse neutral pseudo-element hover/active", neutral(historyActiveBg) && neutral(historyHoverBg) && color(historyHoverBg)[3] > 0 && color(historyHoverBg)[3] < color(historyActiveBg)[3] && initialHistory.rows.some((row) => row.active && row.id === "run-1"), `${historyHoverBg} vs ${historyActiveBg}`);
  ok("run-history row has no 1px border utility", !(await otherRun.getAttribute("class") ?? "").split(/\s+/).includes("cs-edge"));

  const separator = detail.locator('[role="separator"][aria-label="Resize run history"]');
  const separatorBox = await separator.boundingBox();
  const totalWidth = await detail.evaluate(() => document.querySelector('section[aria-label="Run history"]').parentElement.getBoundingClientRect().width);
  if (separatorBox) {
    const splitLine = separator.locator("span");
    const lineWidth = () => splitLine.evaluate((node) => node.getBoundingClientRect().width);
    const restLineWidth = await lineWidth();
    await detail.mouse.move(separatorBox.x + separatorBox.width / 2, separatorBox.y + separatorBox.height / 2);
    await detail.waitForTimeout(150);
    const hoverLineWidth = await lineWidth();
    ok("run-history divider is 0.5px at rest and on hover", Math.abs(restLineWidth - 0.5) < 0.1 && Math.abs(hoverLineWidth - 0.5) < 0.1, `${restLineWidth} / ${hoverLineWidth}`);
    await detail.mouse.down();
    await detail.waitForTimeout(150);
    const dragLineWidth = await lineWidth();
    ok("run-history divider highlight expands to 3px while dragging", Math.abs(dragLineWidth - 3) < 0.5, `${dragLineWidth}`);
    await detail.mouse.move(separatorBox.x + totalWidth + 200, separatorBox.y + separatorBox.height / 2, { steps: 5 });
    await detail.mouse.up();
    const maxWidth = await historySection.evaluate((node) => node.getBoundingClientRect().width);
    ok("run-history width cannot exceed half of the content width", maxWidth <= Math.floor(totalWidth * 0.5) + 1, `width=${maxWidth} total=${totalWidth}`);
    const nextSeparator = await separator.boundingBox();
    if (nextSeparator) {
      await detail.mouse.move(nextSeparator.x + nextSeparator.width / 2, nextSeparator.y + nextSeparator.height / 2);
      await detail.mouse.down();
      await detail.mouse.move(-200, nextSeparator.y + nextSeparator.height / 2, { steps: 5 });
      await detail.mouse.up();
    }
    const minWidth = await historySection.evaluate((node) => node.getBoundingClientRect().width);
    ok("run-history width cannot drop below 160px", minWidth >= 159.5, `width=${minWidth}`);
  } else {
    ok("run-history width cannot exceed half of the content width", false, "separator not found");
    ok("run-history width cannot drop below 160px", false, "separator not found");
  }

  ok("the detail tab loaded its run result", await detail.getByText("All good.").isVisible());
  ok("the detail tab shows the concrete run error", await detail.getByText("Execution timed out").first().isVisible());

  // 7. Detached panel window: clicking a task opens the detail full-screen without the nav rail.
  const detached = await context.newPage();
  await detached.setViewportSize({ width: 960, height: 860 });
  await detached.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html?panel=window`);
  await detached.getByRole("button", { name: "Scheduled tasks" }).waitFor({ state: "visible", timeout: 30_000 });
  await detached.getByRole("button", { name: "Scheduled tasks" }).click();
  const detachedCard = detached.locator('[data-cron-card="cron-enabled"]');
  await detachedCard.waitFor({ state: "visible", timeout: 15_000 });
  await detachedCard.click();
  await detached.locator("[data-history-row]").first().waitFor({ state: "visible", timeout: 20_000 });
  const detachedLayout = await detached.evaluate(() => {
    const pane = document.querySelector('[data-fullscreen-detail="true"]');
    const style = pane ? getComputedStyle(pane) : undefined;
    return {
      pane: Boolean(pane),
      navRail: document.querySelectorAll('nav[aria-label="OpenSider"]').length,
      marginRight: style?.marginRight,
      marginLeft: style?.marginLeft,
      marginBottom: style?.marginBottom,
      back: Boolean(document.querySelector('button[aria-label="Back"]')),
    };
  });
  ok(
    "detached window opens the detail full-screen without the right nav rail",
    detachedLayout.pane && detachedLayout.navRail === 0 && detachedLayout.marginRight === "4px" && detachedLayout.marginLeft === "4px" && detachedLayout.marginBottom === "4px" && detachedLayout.back,
    JSON.stringify(detachedLayout),
  );
  await detached.getByRole("button", { name: "Back" }).click();
  await detachedCard.waitFor({ state: "visible", timeout: 10_000 });
  ok("the full-screen detail back button returns to the task list", (await detached.locator('[data-fullscreen-detail="true"]').count()) === 0);

  ok("no uncaught panel errors", panelErrors.length === 0, panelErrors.join(" | "));
} finally {
  await context.close().catch(() => undefined);
}

const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.error(`\n${failed.length}/${results.length} checks failed`);
  process.exit(1);
}
console.log(`\n${results.length}/${results.length} checks passed`);
