#!/usr/bin/env node
// A minimal fake ACP agent, used by the queue "send now" end-to-end check
// (scripts/verify-queue-send-now.mjs). It speaks ACP over stdio (one JSON object
// per line) and streams a predictable amount of text so a test can tell turns
// apart and see an interrupt take effect.
//
// Env:
//   FAKE_ACP_CHUNKS            chunks streamed per turn (default 20)
//   FAKE_ACP_CHUNK_MS          delay between chunks in ms (default 300)
//   FAKE_ACP_IGNORE_CANCEL_MS  keep running this long after session/cancel (default 0)
//   FAKE_ACP_TRACE             append a JSON line per prompt/cancel/end to this file
//   FAKE_ACP_FIRST_MS          delay the first chunk of every turn by this many ms
//                              (default 0) — holds the "thinking" stage on screen.
//   FAKE_ACP_INIT_MS           delay every `initialize` reply by this many ms (default 0).
//                              Lets a test hold the panel in "connecting" long enough to
//                              measure the composer while the Agent is still coming up.
//   FAKE_ACP_PERMISSION=1       prompts whose user message mentions "permission" wait 1.5s, then
//                              send a session/request_permission and only continue once
//                              the client answers (scripts/verify-background-task.mjs: the
//                              request lands while the panel is closed)
//   FAKE_ACP_USAGE=used,size[,amount,currency]
//                              emit a usage_update at the end of a turn (and after the
//                              first completed tool in steps mode) to verify the composer
//                              context-usage ring (scripts/verify-context-usage.mjs).
//
// Steps mode (used by scripts/verify-scroll-stability.mjs): a scripted turn shaped like a
// real agent's — thinking, a tool call that runs and completes, reply text, a second tool
// call that completes (announced late, no result), then more text. It exists so render
// stability can be measured against the exact sequence that moves a real transcript:
// the thinking block collapsing when a tool starts, the tool card collapsing when it
// finishes, and the earlier process scrolling away when the next text arrives.
//   FAKE_ACP_STEPS=1           stream the scripted multi-step turn instead of raw chunks
//   FAKE_ACP_STEP_MS           delay between steps in ms (default 90)
//   FAKE_ACP_OUTPUT_FILE       write this file during a matching prompt (automatic artifact checks)
//   FAKE_ACP_OUTPUT_PROMPT     only write when the prompt contains this substring (optional)
//   FAKE_ACP_OUTPUT_CONTENT    body written to FAKE_ACP_OUTPUT_FILE (default "fake output\n")
//
// Agent-mode advertising (used by scripts/verify-agent-modes.mjs). These decide what
// `session/new|load|fork` advertises so one fake agent can stand in for the three real
// CLI shapes we measured. Field names are copied verbatim from those CLIs — do not rename.
//   FAKE_MODES=config          OpenCode 1.18.31: no `modes`, only a `configOptions` mode
//                              select (currentValue "build", options build/plan).
//   FAKE_MODES=legacy          Cursor: `modes.availableModes` (agent/plan/ask), no mode
//                              config option.
//   FAKE_MODES=both            Claude / Copilot: `modes` and the mode `configOptions` item
//                              are both present and kept in sync.
//   FAKE_MODES=none | unset    Advertise nothing (the pre-modes behaviour).
//   FAKE_MODE_URL_IDS=1        With FAKE_MODES=both, use Copilot-style URL ids for the
//                              modes (e.g. "https://…/mode/plan") to prove URL ids work.
//   FAKE_MODE_SWITCH_ON_PROMPT=<id>
//                              On the next prompt, push a `current_mode_update` moving
//                              `currentModeId` to <id> (the "Agent switched its own mode"
//                              path). Only fires once per prompt that carries text.
//
// Session config options beyond mode/model (used by scripts/verify-agent-modes.mjs):
//   FAKE_OPTIONS=claude        `effort [thought_level]` select (default/low/medium/high/max)
//                              + `fast [model_config]` boolean — Claude 0.73.0's shape.
//   FAKE_OPTIONS=cursor        `fast [model_config]` select (false=Off / true=Fast) —
//                              Cursor's shape; no thought_level at all.
//   FAKE_OPTIONS=unknown       a category we do not render (`mystery`) — proves the host
//                              still forwards it and the panel quietly ignores it.
//   FAKE_OPTIONS=opencode      OpenCode model-dependent shape: a model config option
//                              (big-pickle / deepseek-flash) and an effort option only for
//                              deepseek-flash (low/high/max/default). Used to verify
//                              per-model option memory.
//   FAKE_OPTIONS=none | unset  Advertise nothing (Copilot / OpenCode today).
//   FAKE_PERMISSIONS=allow_all  Advertise a Copilot-style `allow_all` select in the
//                               `permissions` category (On/Off), proving the composer's
//                               permission control comes from the Agent itself.
//   FAKE_OPENCODE_RESET_ON_PROMPT=low
//                              With FAKE_OPTIONS=opencode, reset effort to low on every
//                              prompt and emit config_option_update (simulates a turn
//                              resetting the reasoning level).
//   FAKE_OPENCODE_LOAD_RESET=1  On session/load, reset to default model/effort.
//
// Selection-toolbar prompts (used by scripts/verify-selection.mjs). The fake agent answers
// the two hidden-channel prompts deterministically so a test can assert the result text,
// and traces which session each one ran on (the whole point: it must NOT be the chat's):
//   - a prompt starting with "Translate the text below into" -> "[translated] <text>"
//   - a prompt starting with "Search the web for the query below" -> a small Markdown block
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";

const chunks = Number(process.env.FAKE_ACP_CHUNKS ?? 20);
const chunkMs = Number(process.env.FAKE_ACP_CHUNK_MS ?? 300);
const ignoreCancelMs = Number(process.env.FAKE_ACP_IGNORE_CANCEL_MS ?? 0);
const initMs = Number(process.env.FAKE_ACP_INIT_MS ?? 0);
const firstMs = Number(process.env.FAKE_ACP_FIRST_MS ?? 0);
const permissionMode = process.env.FAKE_ACP_PERMISSION === "1";
// Dynamic model catalogs for scripts/verify-model-refresh.mjs: the CLI `models`
// subcommand prints this file verbatim, and session configOptions read this JSON array
// as the model option values (names + values). Tests rewrite the file between requests to
// simulate an Agent CLI's model configuration changing while the Host is already connected.
const modelsFile = process.env.FAKE_ACP_MODELS_FILE ?? "";
const modelConfigFile = process.env.FAKE_MODEL_CONFIG_FILE ?? "";
const tracePath = process.env.FAKE_ACP_TRACE ?? "";
// 默认只 trace 前 200 字符（够看开头）；要断言整段提示词时设 FAKE_ACP_TRACE_FULL=1。
const traceFull = process.env.FAKE_ACP_TRACE_FULL === "1";
const modesShape = process.env.FAKE_MODES ?? "none";
const modeUrlIds = process.env.FAKE_MODE_URL_IDS === "1";
const modeSwitchOnPrompt = process.env.FAKE_MODE_SWITCH_ON_PROMPT ?? "";
const optionsShape = process.env.FAKE_OPTIONS ?? "none";
const permissionsShape = process.env.FAKE_PERMISSIONS ?? "none";
const opencodeResetOnPrompt = process.env.FAKE_OPENCODE_RESET_ON_PROMPT ?? "";
const opencodeLoadReset = process.env.FAKE_OPENCODE_LOAD_RESET === "1";
const stepsMode = process.env.FAKE_ACP_STEPS === "1";
// 让 session/load / session/fork 直接失败：用来验证宿主回退到 session/new 时，侧栏会
// 把本地历史补成 pendingForkContext（否则重开侧栏续聊会断片）。
const failLoad = process.env.FAKE_ACP_FAIL_LOAD === "1";
const stepMs = Number(process.env.FAKE_ACP_STEP_MS ?? 90);
// Emit an ACP usage_update at the end of a turn (and after the first completed tool in
// steps mode). Format: used,size[,amount,currency].
const usageSetting = (process.env.FAKE_ACP_USAGE ?? "").trim();
const usageParts = usageSetting ? usageSetting.split(",").map((item) => item.trim()) : [];
const usagePayload = usageParts.length >= 2 && usageParts.every((item, index) => index > 1 || Number.isFinite(Number(item)))
  ? {
      used: Number(usageParts[0]),
      size: Number(usageParts[1]),
      ...(usageParts.length >= 3 && Number.isFinite(Number(usageParts[2]))
        ? { cost: { amount: Number(usageParts[2]), currency: usageParts[3] || "USD" } }
        : {}),
    }
  : null;

// The bridge also runs the CLI once as `<cli> models` before opening a session (see
// internal/models). Answering that here matters: without it the bridge waits out its own
// 20s timeout and only then falls back, which made every panel handshake in these tests
// take ~28s - right at the edge of the scripts' waits, so they failed at random.
if (process.argv.includes("models")) {
  if (modelsFile && existsSync(modelsFile)) {
    process.stdout.write(readFileSync(modelsFile, "utf8"));
    process.exit(0);
  }
  process.stdout.write(
    ["auto - Auto (current)", "claude-sonnet-4 - Claude Sonnet 4", "gpt-5 - GPT-5"].join("\n") + "\n",
  );
  process.exit(0);
}

let sessionId = "";
let turn = 0;
let cancelledAt = 0;
// 服务端→客户端的请求（权限卡）：id 用一个大数段，避开客户端自己的小整数 id。
// Host 侧用 asInt 解析，字符串 id 收不到（会直接丢掉这张卡）。
let permissionSeq = 0;
const pendingPermissions = new Map();

const requestPermission = (title) => {
  const id = 900000 + (permissionSeq += 1);
  write({
    jsonrpc: "2.0",
    id,
    method: "session/request_permission",
    params: {
      sessionId,
      toolCall: { toolCallId: `permission-call-${permissionSeq}`, title, kind: "execute" },
      options: [
        { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
        { optionId: "reject-once", name: "Reject", kind: "reject_once" },
      ],
    },
  });
  return new Promise((resolve) => pendingPermissions.set(id, resolve));
};

const write = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const reply = (id, result) => write({ jsonrpc: "2.0", id, result });
const chunk = (text) =>
  write({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    },
  });
// 工具调用开始。搜索的真实形态是「先说一段我先去搜一下 → 调工具 → 才给结论」，Host 那边
// 就靠这条更新把前面的过程叙述作废（见 internal/host 的 absorbSelectionUpdate），所以
// 这里必须真的演出来，否则那条逻辑在测试里永远跑不到。
const toolStyle = process.env.FAKE_ACP_TOOL_STYLE ?? "raw";
// 工具事件两种形态：
//   raw（默认）  `tool_call` 带 status，结束时 `tool_call_update` 带 rawOutput；
//   hermes       Hermes 的真实形态（2026-11 实测）：`tool_call` **没有 status**，只有
//                `content` 里的命令回显；结束时 `tool_call_update` 带 `status:"completed"`
//                和 `content` 里的输出，**永远没有 rawOutput**。
// 两者的差别正是「卡片直播时看不到内容」的触发条件，测试要能演出来。
const contentBlocks = (text) => [{ type: "content", content: { type: "text", text } }];
const toolCall = (title, id = `call-${turn}`, kind = "fetch") =>
  write({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId,
      update:
        toolStyle === "hermes"
          ? {
              sessionUpdate: "tool_call",
              toolCallId: id,
              title,
              kind,
              content: contentBlocks(`$ ${title}`),
            }
          : {
              sessionUpdate: "tool_call",
              toolCallId: id,
              title,
              kind,
              status: "in_progress",
            },
    },
  });
// 思考（reasoning）流。与 agent_message_chunk 同构，只是 sessionUpdate 换成
// agent_thought_chunk——面板据此把它渲染成「思考」折叠块。
const thought = (text) =>
  write({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId,
      update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text } },
    },
  });
// 工具调用状态更新：中间态只带 status（无输出，卡片一直转），结束态带 rawOutput。
// hermes 形态下结束态的 rawOutput 改放到 `content` 里，跟真实 Hermes 一致。
const usageUpdate = () => {
  if (!usagePayload) return;
  write({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId,
      update: { sessionUpdate: "usage_update", ...usagePayload },
    },
  });
  trace({ event: "usage_update", turn, ...usagePayload });
};
const toolUpdate = (toolCallId, patch) => {
  let update = patch;
  if (toolStyle === "hermes") {
    const { rawOutput, ...rest } = patch;
    update = {
      ...rest,
      ...(rawOutput !== undefined ? { content: contentBlocks(String(rawOutput)) } : {}),
    };
  }
  write({
    jsonrpc: "2.0",
    method: "session/update",
    params: { sessionId, update: { sessionUpdate: "tool_call_update", toolCallId, ...update } },
  });
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const trace = (entry) => {
  if (!tracePath) return;
  try {
    appendFileSync(tracePath, `${JSON.stringify({ at: Date.now(), ...entry })}\n`);
  } catch {
    // Tracing is best effort; never break the agent over it.
  }
};

trace({ event: "start", pid: process.pid, argv: process.argv.slice(2), path: process.env.PATH ?? "" });

// -------------------------------------------------------------------- agent modes
// modeConfigId 是 mode 配置项的 configId：既真实（OpenCode 用 "mode"），也让
// session/set_config_option 能按它命中并改状态。
const modeConfigId = "mode";
// URL 形式的 id 用来演 Copilot 那种把 mode 命名成一个 URL 的情况；只在 FAKE_MODE_URL_IDS 时用。
const withUrlId = (id) => (modeUrlIds ? `https://opensider.test/mode/${id}` : id);

// 当前模式只有一个来源，两种广告形态都从它取值（both 形态下两边必须同步，否则真实
// 会话里会出现「configOptions 说 build、modes 说 plan」这种漂移）。
// config 形态的初值是 build（OpenCode 默认），其余形态是 agent（legacy 的初值）。
let currentMode = modesShape === "config" ? "build" : "agent";

// legacy `modes.availableModes`：Cursor 那一路。带 currentModeId + 每项 id/name/description。
let legacyModes =
  modesShape === "legacy" || modesShape === "both"
    ? {
        currentModeId: withUrlId("agent"),
        availableModes: [
          { id: withUrlId("agent"), name: "Agent", description: "Full agent, edits and runs freely." },
          { id: withUrlId("plan"), name: "Plan", description: "Read-only; drafts a plan before acting." },
          { id: withUrlId("ask"), name: "Ask", description: "Answers questions without touching files." },
        ],
      }
    : null;

// `configOptions` mode select：OpenCode（config）与 Claude/Copilot（both）那一路。
// currentValue 是当前选中值，options[].value 是可选值 —— Host 的 modeConfigID/advertisedModeIDs
// 就是读这些字段（见 internal/acp/mode.go），字段名务必逐字对齐。
function modeConfigOption() {
  if (modesShape === "config") {
    return {
      id: modeConfigId,
      name: "Mode",
      category: "mode",
      type: "select",
      currentValue: currentMode,
      options: [
        { value: "build", name: "Build", description: "Edits and runs freely." },
        { value: "plan", name: "Plan", description: "Read-only; drafts a plan first." },
      ],
    };
  }
  if (modesShape === "both") {
    // both：configOptions 的可选值必须与 legacy.availableModes 同步。
    return {
      id: modeConfigId,
      name: "Mode",
      category: "mode",
      type: "select",
      currentValue: legacyModes.currentModeId,
      options: legacyModes.availableModes.map((m) => ({
        value: m.id,
        name: m.name,
        description: m.description,
      })),
    };
  }
  return null;
}

// OpenCode 的模型配置项：只有切到 deepseek/deepseek-flash 才会额外广告 effort。
const opencodeModelIDs = ["opencode/big-pickle", "deepseek/deepseek-flash"];
let opencodeModel = opencodeModelIDs[0];
let opencodeEffort = "low";
const opencodeEffortValues = [
  { value: "low", name: "Low" },
  { value: "high", name: "High" },
  { value: "max", name: "Max" },
  { value: "default", name: "Default" },
];

function dynamicModelConfigOption() {
  if (!modelConfigFile || !existsSync(modelConfigFile)) return null;
  try {
    const raw = JSON.parse(readFileSync(modelConfigFile, "utf8"));
    if (!Array.isArray(raw)) return null;
    const values = raw
      .map((item) => {
        if (typeof item === "string") return { value: item, name: item };
        const value = String(item?.value ?? item?.id ?? "");
        const name = String(item?.name ?? value);
        return { value, name };
      })
      .filter((item) => item.value);
    if (values.length === 0) return null;
    return {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: values[0].value,
      options: values,
    };
  } catch {
    return null;
  }
}

function modelConfigOption() {
  const dynamic = dynamicModelConfigOption();
  if (dynamic) return dynamic;
  if (optionsShape !== "opencode") return null;
  return {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: opencodeModel,
    options: [
      { value: "opencode/big-pickle", name: "Big Pickle" },
      { value: "deepseek/deepseek-flash", name: "DeepSeek Flash" },
    ],
  };
}

let permissionValue = "off";

function permissionConfigOption() {
  if (permissionsShape !== "allow_all") return null;
  return {
    id: "allow_all",
    name: "Approval mode",
    category: "permissions",
    type: "select",
    currentValue: permissionValue,
    options: [
      { value: "on", name: "On", description: "Run tools without asking." },
      { value: "off", name: "Off", description: "Ask before running tools." },
    ],
  };
}

// 组装一次 session/new|load|fork 的返回：按形态决定广告什么。
function sessionResult(sid) {
  const result = { sessionId: sid, models: null };
  result.configOptions = configOptions();
  if (legacyModes) result.modes = legacyModes;
  return result;
}

// ------------------------------------------------------------------ config options
// mode / model 之外的会话配置项。初值取自真机 probe：Claude 的 effort 是 xhigh、fast 是
// false；Cursor 的 fast 是字符串 "false"（select，不是 boolean）。断言这些初值能让测试
// 发现「广告被吞掉了」这类问题。
let thoughtLevel = "xhigh";
let fastBoolean = false;
let fastSelect = "false";
let mysteryValue = "a";

// extraConfigOptions 只说真话：形态决定了这家广告什么，别家没有的项一律不出现。
function extraConfigOptions() {
  if (optionsShape === "claude") {
    return [
      {
        id: "effort",
        name: "Effort",
        category: "thought_level",
        type: "select",
        currentValue: thoughtLevel,
        options: [
          { value: "default", name: "Default" },
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
          { value: "xhigh", name: "Xhigh" },
          { value: "max", name: "Max" },
        ],
      },
      {
        id: "fast",
        name: "Fast mode",
        category: "model_config",
        type: "boolean",
        currentValue: fastBoolean,
      },
    ];
  }
  if (optionsShape === "cursor") {
    return [
      {
        id: "fast",
        name: "Fast",
        category: "model_config",
        type: "select",
        currentValue: fastSelect,
        options: [
          { value: "false", name: "Off" },
          { value: "true", name: "Fast" },
        ],
      },
    ];
  }
  if (optionsShape === "opencode") {
    if (opencodeModel !== "deepseek/deepseek-flash") return [];
    return [
      {
        id: "effort",
        name: "Effort",
        category: "thought_level",
        type: "select",
        currentValue: opencodeEffort,
        options: opencodeEffortValues,
      },
    ];
  }
  if (optionsShape === "unknown") {
    return [
      {
        id: "mystery",
        name: "Mystery",
        category: "mystery",
        type: "select",
        currentValue: mysteryValue,
        options: [
          { value: "a", name: "A" },
          { value: "b", name: "B" },
        ],
      },
    ];
  }
  return [];
}

// 规范说设置成功后要回**完整**的 configOptions，这里照做（Host 就以它为准）。
function configOptions() {
  const mode = modeConfigOption();
  const model = modelConfigOption();
  const permission = permissionConfigOption();
  return [
    ...(mode ? [mode] : []),
    ...(model ? [model] : []),
    ...extraConfigOptions(),
    ...(permission ? [permission] : []),
  ];
}

// 设置必须真的改状态，否则「设了没生效」这种问题在测试里看不出来。
function setExtraOption(configId, value, type) {
  if (configId === "allow_all" && permissionsShape === "allow_all") {
    const next = String(value);
    if (next !== "on" && next !== "off") return false;
    permissionValue = next;
    trace({ event: "set_extra_option", configId, value: next, type: type ?? "" });
    return true;
  }
  if (optionsShape === "opencode") {
    if (configId === "model") {
      const model = String(value);
      if (!opencodeModelIDs.includes(model)) return false;
      opencodeModel = model;
      // OpenCode 切模型后会把该模型的档位重置成默认值。
      opencodeEffort = "low";
      trace({ event: "set_extra_option", configId, value, type: type ?? "" });
      return true;
    }
    if (configId === "effort") {
      if (opencodeModel !== "deepseek/deepseek-flash") return false;
      const effort = String(value);
      if (!opencodeEffortValues.some((item) => item.value === effort)) return false;
      opencodeEffort = effort;
      trace({ event: "set_extra_option", configId, value, type: type ?? "" });
      return true;
    }
    return false;
  }
  if (optionsShape === "claude" && configId === "effort") thoughtLevel = String(value);
  else if (optionsShape === "claude" && configId === "fast") fastBoolean = value === true || value === "true";
  else if (optionsShape === "cursor" && configId === "fast") fastSelect = String(value);
  else if (optionsShape === "unknown" && configId === "mystery") mysteryValue = String(value);
  else if (!extraConfigOptions().some((item) => item.id === configId)) return false;
  trace({ event: "set_extra_option", configId, value, type: type ?? "" });
  return true;
}

// current_mode_update 必须把两边（legacy currentModeId + config currentValue）一起改，
// 保证 both 形态下两个来源不会漂移。
function setCurrentMode(id) {
  currentMode = id;
  if (legacyModes) legacyModes.currentModeId = id;
}

// ------------------------------------------------------------- selection prompts
// 划词工具条的隐藏通道发来的两种提示词。识别前缀就够了：文案在 internal/selection 里
// 定稿，这里只需要能把「翻译 / 搜索」与普通聊天分开。
const TRANSLATE_PREFIX = "Translate the text below into";
const SEARCH_PREFIX = "Search the web for the query below";
// fixture 里那行触发「长回答」的标记（见 scripts/verify-selection-ui.mjs）。
const SEARCH_TALL_MARK = "长内容";

function selectionKind(text) {
  const trimmed = text.trimStart();
  if (trimmed.startsWith(TRANSLATE_PREFIX)) return "translate";
  if (trimmed.startsWith(SEARCH_PREFIX)) return "search";
  return "";
}

/** 提示词最后一段就是用户选中的原文（见 internal/selection 的拼装）。 */
function selectionInput(text) {
  const parts = text.split("\n\n");
  const tail = parts[parts.length - 1] ?? "";
  return tail.replace(/^Query:\s*/, "").trim();
}

function selectionReply(kind, input) {
  if (kind === "translate") return `[translated] ${input}`;
  // 专门用来把结果层撑高的长回答（fixture 里那行「长内容」），验高度上限与内部滚动。
  if (kind === "search" && input.includes(SEARCH_TALL_MARK)) {
    const sections = [];
    for (let index = 1; index <= 15; index += 1) {
      sections.push(`### 第 ${index} 节\n\n${"这一段用来把结果层撑高，看它能不能长到该有的高度。".repeat(4)}`);
    }
    return [
      "## Summary",
      `- searched for: ${input}`,
      "",
      sections.join("\n\n"),
      "",
      "**Sources**",
      "- [example](https://example.com/source)",
    ].join("\n");
  }
  return [
    "## Summary",
    `- searched for: ${input}`,
    "",
    "**Sources**",
    "- [example](https://example.com/source)",
  ].join("\n");
}

/** 按小块流式吐出固定回复，好让「增量、取消」这两条路都能被测到。 */
async function streamSelectionReply(id, kind, input) {
  if (kind === "search") {
    // 过程叙述：不该出现在结果层里（只该看到工具调用之后的结论）。
    for (const piece of ["I'll search the web for ", input, " and summarise it."]) {
      chunk(piece);
      await sleep(20);
    }
    toolCall(`search: ${input}`);
    await sleep(20);
  }
  const replyText = selectionReply(kind, input);
  const size = 12;
  for (let at = 0; at < replyText.length; at += size) {
    if (cancelledAt) {
      trace({ event: "end", turn, stopReason: "cancelled", sessionId });
      reply(id, { stopReason: "cancelled" });
      return;
    }
    chunk(replyText.slice(at, at + size));
    await sleep(30);
  }
  trace({ event: "end", turn, stopReason: "end_turn", sessionId });
  reply(id, { stopReason: "end_turn" });
}

/**
 * 脚本化的一轮：思考 → 工具 1（中途完成）→ 正文 → 工具 2（声明很久后才完成）→ 正文。
 * 顺序故意选成最折腾渲染的那种：每个转折都恰好会触发面板的收起 / 删除动作——
 * 思考结束收起、工具完成收起、下一段正文出现时把前面过程换掉。
 */
async function runSteps(id, label) {
  const cancelled = () => cancelledAt && Date.now() - cancelledAt >= ignoreCancelMs;
  const finish = (stopReason) => {
    trace({ event: "end", turn: label, stopReason });
    reply(id, { stopReason });
  };

  const dig = [
    "The user is asking about the scroll behaviour of the transcript. ",
    "Let me re-read how the live region tracks its bottom: scrollTop === 0 ",
    "is the bottom in a column-reverse box, and any growth while the view ",
    "is pinned there should leave the offset alone... ",
    "But a tool card that collapses right at the bottom edge would move ",
    "everything above it, because the freed height sits below the reader. ",
    "That is the jitter they keep reporting. I should confirm with a probe ",
    "that measures the user bubble position frame by frame while a turn ",
    "streams, then decide what to keep open and what to fold. ",
    "First, let me look at the tool status helper and the card itself.\n",
  ];
  for (const piece of dig) {
    if (cancelled()) return finish("cancelled");
    thought(piece);
    await sleep(stepMs);
  }

  if (cancelled()) return finish("cancelled");
  toolCall("read: thread-follow.ts", `call-${turn}-1`, "read");
  await sleep(stepMs * 4);
  if (cancelled()) return finish("cancelled");
  toolUpdate(`call-${turn}-1`, {
    status: "completed",
    rawOutput: [
      "export function useThreadFollow(listRef, endRef, sessionId, active, ...) {",
      "  const forceFollow = useRef(false);",
      "  const stick = useCallback((smooth = false) => {",
      "    forceFollow.current = true;",
      "    node.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });",
      "  }, [listRef]);",
      "  // ... 12 more lines of the hook, including the observers it wires up",
      "  // ... and the effects that keep them pointed at the live body",
      "}",
      "// 180 lines of the file follow, quoted here so the card has real height",
      "// to lose when it folds, the way a real read of this file would.",
    ].join("\n"),
  });
  usageUpdate();
  await sleep(stepMs * 2);

  const replyOne = [
    "The transcript uses scrollTop as the source of truth: zero is the ",
    "bottom, and the browser's scroll anchoring holds whatever is on ",
    "screen while new output arrives. What still moves the reader is ",
    "anything that shrinks *below* the text they are watching — a card ",
    "folding up at the bottom edge pulls the whole column down.\n",
  ];
  for (const piece of replyOne) {
    if (cancelled()) return finish("cancelled");
    chunk(piece);
    await sleep(stepMs);
  }

  if (cancelled()) return finish("cancelled");
  toolCall("run: node --test thread-follow.test.ts", `call-${turn}-2`, "execute");
  await sleep(stepMs * 5);
  if (cancelled()) return finish("cancelled");
  // 后一个工具已经宣告，前一个却迟迟不回来——真实 CLI 里这样「无输出完成」很常见，
  // 靠后续 tool_call 的先后顺序才能判定它真的结束了。
  toolUpdate(`call-${turn}-2`, { status: "in_progress" });
  await sleep(stepMs * 3);

  // 第三个工具：把整轮内容抬高到确实把最早那些步骤挤出视口上面（收起棘轮的触发条件）。
  if (cancelled()) return finish("cancelled");
  toolCall("search: sandbox probe", `call-${turn}-3`, "search");
  await sleep(stepMs * 4);
  if (cancelled()) return finish("cancelled");
  toolUpdate(`call-${turn}-3`, {
    status: "completed",
    rawOutput: [
      "browser/commands/cc109.json: 693 B",
      "browser/commands/cc110.json: 1.0 KB",
      "browser/commands/cc111.json: 1.0 KB",
      "browser/commands/cc112.json: 1.1 KB",
      "browser/commands/cc113.json: 1.5 KB",
      "browser/commands/cc114.json: 1.8 KB",
      "browser/results/cs1.json: 204 B",
      "browser/results/cs2.json: 188 B",
      "browser/results/cs3.json: 176 B",
      "done — 5 matches in 4 files",
    ].join("\n"),
  });
  await sleep(stepMs * 2);

  const replyTwo = [
    "So the fix is to make the running turn grow-only: nothing that has ",
    "already been shown to the reader may shrink or disappear while the ",
    "turn is still running. Cards stay at their height once they finish, ",
    "and the fold at the end of the turn is the one moment the transcript ",
    "is allowed to give the space back.\n",
  ];
  for (const piece of replyTwo) {
    if (cancelled()) return finish("cancelled");
    chunk(piece);
    await sleep(stepMs);
  }
  if (cancelled()) return finish("cancelled");
  finish("end_turn");
}

async function runPrompt(id, text) {
  // The daemon starts a fresh ACP process per turn, so an in-process counter would label every
  // turn 1. FAKE_ACP_TURN_FILE shares the counter across processes for multi-turn checks
  // (title summaries keep their own label: they never touch the transcript).
  const titlePrompt = /^Write a concise title/.test(text.trimStart());
  const turnFile = process.env.FAKE_ACP_TURN_FILE ?? "";
  if (turnFile && !titlePrompt) {
    let previous = 0;
    if (existsSync(turnFile)) previous = Number.parseInt(readFileSync(turnFile, "utf8").trim(), 10) || 0;
    turn = previous + 1;
    writeFileSync(turnFile, String(turn));
  } else {
    turn += 1;
  }
  const label = turn;
  cancelledAt = 0;
  const outputFile = process.env.FAKE_ACP_OUTPUT_FILE ?? "";
  const outputPrompt = process.env.FAKE_ACP_OUTPUT_PROMPT ?? "";
  if (outputFile && (!outputPrompt || text.includes(outputPrompt))) {
    mkdirSync(dirname(outputFile), { recursive: true });
    writeFileSync(outputFile, process.env.FAKE_ACP_OUTPUT_CONTENT ?? "fake output\n");
    trace({ event: "output_written", turn: label, path: outputFile });
  }
  if (process.env.FAKE_ACP_SILENT_SELECTION === "1" && selectionKind(text)) {
    // 模拟「模型坏了」的真实形态：收下 prompt，一条 update 都不发，也不返回。
    // 划词通道的静默看门狗就是为这个场景写的（见 internal/host/selection.go）。
    trace({ event: "selection_silent", sessionId });
    await new Promise((resolve) => {
      const timer = setInterval(() => {
        if (cancelledAt) {
          clearInterval(timer);
          resolve();
        }
      }, 100);
    });
    return;
  }
	  const kind = selectionKind(text);
	  if (kind) {
	  	// 隐藏通道：记一笔它在哪个会话上跑（这条正是「不进当前会话」的判据）。
	  	// 隐藏通道：记一笔它在哪个会话上跑（这条正是「不进当前会话」的判据）。
	// text 是提取出来的查询尾段；prompt 是提示词开头——答案语言那句写在前面。
	trace({
		event: "selection_prompt",
		kind,
		sessionId,
		text: selectionInput(text).slice(0, 120),
		prompt: text.slice(0, 200),
	});
	  	await streamSelectionReply(id, kind, selectionInput(text));
	  	return;
	  }
	  trace({ event: "prompt", turn: label, text: traceFull ? text : text.slice(0, 200), sessionId });
  trace({
    event: "state",
    turn: label,
    sessionId,
    model: opencodeModel,
    effort: optionsShape === "opencode" ? opencodeEffort : "",
  });
  const browserCommandId = process.env.FAKE_ACP_BROWSER_COMMAND_ID ?? "";
  if (browserCommandId) {
    write({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: `browser-cmd-${turn}`,
          title: "bash",
          kind: "execute",
          status: "in_progress",
          rawInput: { command: `cat > browser/commands/${browserCommandId}.json <<EOF` },
        },
      },
    });
    trace({ event: "browser_command_tool", turn: label, commandId: browserCommandId });
  }
  if (
    optionsShape === "opencode" &&
    opencodeResetOnPrompt &&
    opencodeModel === "deepseek/deepseek-flash" &&
    opencodeEffort !== opencodeResetOnPrompt
  ) {
    opencodeEffort = opencodeResetOnPrompt;
    write({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "config_option_update", configOptions: configOptions() },
      },
    });
    trace({ event: "config_option_update", turn: label, configId: "effort", value: opencodeEffort });
  }
  if (text.trimStart().startsWith("/steer")) {
    // Hermes 的 `/steer` 是一条「注入当前轮」的命令：只回一句 ack，不会再开一轮输出。
    trace({ event: "steer_ack", turn: label, sessionId });
    reply(id, { stopReason: "end_turn" });
    return;
  }
  // 「Agent 自己换模式」：收到带文本的 prompt 时主动推一条 current_mode_update。
  if (modeSwitchOnPrompt && text.trim()) {
    const target = modeUrlIds ? withUrlId(modeSwitchOnPrompt) : modeSwitchOnPrompt;
    setCurrentMode(target);
    write({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "current_mode_update", currentModeId: target },
      },
    });
    trace({ event: "current_mode_update", turn: label, currentModeId: target });
  }
  // Only the user's own message decides: the daemon preamble also mentions connector
  // permissions, which used to trigger this on every prompt.
  const permissionProbe = text.trim().split(/\n\s*\n/).pop() ?? text;
  if (permissionMode && /permission/i.test(permissionProbe)) {
    // 真实形态：动手前先要权限，拿到答复才继续这一轮。晚 1.5s 再发，让测试有机会先关掉
    // 面板——「请求到达时面板已经关了」正是要验的场景（后台任务卡在权限卡上）。
    await sleep(1500);
    trace({ event: "permission_requested", turn: label });
    const count = /permission stack/i.test(permissionProbe) ? 3 : 1;
    await Promise.all(
      Array.from({ length: count }, (_, index) =>
        requestPermission(count === 1 ? "Run the risky tool" : `Run the risky tool ${index + 1}`).then((outcome) => {
          trace({ event: "permission_outcome", turn: label, outcome });
          return outcome;
        }),
      ),
    );
  }
  if (firstMs > 0) {
    trace({ event: "first_chunk_delay", turn: label, ms: firstMs });
    await sleep(firstMs);
  }
  if (stepsMode) {
    await runSteps(id, label);
    return;
  }
  for (let i = 0; i < chunks; i += 1) {
    if (cancelledAt && Date.now() - cancelledAt >= ignoreCancelMs) {
      trace({ event: "end", turn: label, stopReason: "cancelled" });
      reply(id, { stopReason: "cancelled" });
      return;
    }
    chunk(`T${label}.${i} `);
    await sleep(chunkMs);
  }
  usageUpdate();
  trace({ event: "end", turn: label, stopReason: "end_turn" });
  reply(id, { stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 } });
}

async function handle(msg) {
  const { id, method, params } = msg;
  // 我们自己发出的权限请求的回执（id 落在 900000+ 段）：解析等待中的那个 promise，
  // 千万别落到文件末尾的 `reply(id, {})`——那会给「回执」再回一条回执，流就乱了。
  if (id !== undefined && pendingPermissions.has(id)) {
    const resolve = pendingPermissions.get(id);
    pendingPermissions.delete(id);
    trace({ event: "permission_answered", id, result: msg.result ?? msg.error ?? null });
    resolve(msg.result);
    return;
  }
  if (method === "initialize") {
    trace({ event: "initialize" });
    if (initMs > 0) await sleep(initMs);
    reply(id, { protocolVersion: 1, agentCapabilities: {} });
    return;
  }
  if (method === "session/new") {
    sessionId = `fake-${Date.now().toString(36)}`;
    // A fresh session starts from the engine defaults, not from whatever an earlier
    // session on the same process last selected (opencode resets its model there).
    if (optionsShape === "opencode") {
      opencodeModel = opencodeModelIDs[0];
      opencodeEffort = "low";
    }
    if (permissionsShape === "allow_all") {
      permissionValue = "off";
    }
    reply(id, sessionResult(sessionId));
    return;
  }
  if (method === "session/load" || method === "session/fork") {
    if (failLoad) {
      trace({ event: "load_failed", method, sessionId: params?.sessionId ?? "" });
      reply(id, undefined, { code: -32601, message: "session/load is not supported" });
      return;
    }
    sessionId = params?.sessionId || sessionId || `fake-${Date.now().toString(36)}`;
    if (optionsShape === "opencode" && opencodeLoadReset && method === "session/load") {
      opencodeModel = opencodeModelIDs[0];
      opencodeEffort = "low";
    }
    reply(id, sessionResult(sessionId));
    return;
  }
  if (method === "session/prompt") {
    const text = (params?.prompt ?? [])
      .map((block) => block?.text ?? "")
      .join("\n");
    // Reply later on purpose: the host must be able to cancel a turn that is in flight.
    void runPrompt(id, text);
    return;
  }
  if (method === "session/set_config_option") {
    // 真的改状态：configId=mode 时把当前值写进去，再按规范回完整的 configOptions 数组。
    if (params?.configId === modeConfigId && typeof params?.value === "string") {
      setCurrentMode(params.value);
    }
    setExtraOption(params?.configId, params?.value, params?.type);
    // type 也 trace：布尔项必须带 "boolean"，那是规范要求、也是这条链上最容易漏的一环。
    // sessionId 同样记上：模型按会话隔离的验证要靠它区分是给哪条会话切的。
    trace({
      event: "set_config_option",
      configId: params?.configId,
      value: params?.value,
      type: params?.type ?? "",
      sessionId,
    });
    reply(id, { configOptions: configOptions() });
    return;
  }
  if (method === "session/set_mode") {
    // 真的改 currentModeId，成功回 {}。
    if (typeof params?.modeId === "string") setCurrentMode(params.modeId);
    trace({ event: "set_mode", modeId: params?.modeId });
    reply(id, {});
    return;
  }
  if (method === "session/cancel") {
    if (!cancelledAt) cancelledAt = Date.now();
    trace({ event: "cancel", sessionId });
    return;
  }
  if (id !== undefined) reply(id, {});
}

createInterface({ input: process.stdin, crlfDelay: Infinity })
  .on("line", (line) => {
    const text = line.trim();
    if (!text) return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      process.stderr.write(`fake-acp-agent: unparsable line\n`);
      return;
    }
    void handle(msg);
  })
  .on("close", () => process.exit(0));
