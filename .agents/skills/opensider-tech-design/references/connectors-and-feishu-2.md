## 飞书任务执行过程流式同步与 Meegle 图标（2026-12-28）

- **无头更新转发**：`internal/agentrun/agentrun.go` 增加 `tailRecorder.recording()`，仅在 `recorder.start()` 之后（prompt 开始后）回调 `Options.OnUpdate`，过滤 `session/load` / `session/new` 回放；`daemon_feishu.go` 的 `processTask` 传入 `OnUpdate`，广播 `feishu.update`（payload：`sessionId`、`messageId`、`assistantMessageId`、`modelId`、`update`）；取消为静默的任务不再广播过程更新。
- **UI 流式应用与收尾**：`App.tsx` 的 `handleConnectorDaemonEvent` 处理 `feishu.update`，复用 `applyAcpUpdate` 与流式批处理；`applyAcpUpdate` / `lastAssistant` 支持指定 `assistantId`（`<messageId>-assistant`），使流式过程与 `finishTask` 的 journal 最终消息落在同一条 assistant 消息 id 上；`mergeJournalMessages` / `buildFeishuMainSession` 合并 assistant 时保留本地流式过程（工具/思考/正文），在流式没有正文时补入最终文本；主会话重建时保留仍在流式中的 assistant 消息；`feishu.busy` 结束仍负责收尾时长与工具状态。飞书客户端卡片逻辑不变。
- **Meegle 图标资源**：官方站点仅提供 PNG（`https://sf3-cn.feishucdn.com/obj/meego-static/front/static/20251121-114942.png`），已下载为 `packages/extension/assets/meegle.png`；`brand-icons.tsx` 的 `MeegleIcon` 改为渲染本地 PNG `<img>`，保留 `size` 宽高、`className` / `style` 和无障碍属性；VS Code webview 的 Vite 配置提高 `assetsInlineLimit`，确保 PNG 以 data URL 内联进 webview bundle（CSP 已允许 `data:` 图片）。

## 面板切换/刷新时的运行态与草稿恢复（2026-12-28）

- **问题根因**：浏览器 `background.ts` 只在 `sidebars.size === 0` 时缓存 `missedTurns`，旧面板端口尚未完成 `onDisconnect` 时新面板已连上，导致中途输出既不广播给新端口也没进补发缓存；同时运行中正文不落盘、`pagehide` flush 为异步，新窗口可能读到旧缓存，并且旧 `turn.replay` 只追加增量，无法与已持久化片段去重。新面板在绑定尚未恢复时还可能触发 `session.new`，让界面觉得正在跑的会话被中断。VS Code 侧没有等价的活动轮次快照/补发，侧栏与独立 webview 各自恢复状态，也会丢失过程。
- **权威活动轮次快照**：浏览器 `background.ts` 在发出 `prompt` 时按 ACP session 建立 turn 缓冲（记录 `localSessionId`、用户消息元数据、`startedAt`、模型及所有 `update`），不再依赖面板是否连接；`turn.end` 标记完成并记录时长，缓冲在运行中持续保留、结束后在补发/短宽限期后清理。新面板端口在 `replay()` 中收到完整 `turn.replay` 快照（带 `snapshot` 元数据）与 `replay.done`。VS Code `extension.ts` 在主进程按同一模型缓存并只向刚 ready 的 webview 定向补发快照与 `replay.done`。
- **幂等重建**：UI 新增 `turn-replay.ts` 的 `applyTurnSnapshot`，收到快照后以该轮用户消息为边界截掉尾部未完成的助手消息，再按顺序重放全部 ACP 更新，最后按 `running` 决定保持流式或落 `durationMs`/结算工具状态，避免与旧缓存片段重复。`replay.done` 之前不执行 `tryBindCurrent` / 自动连接，确保快照先把会话绑定与运行态同步好，不会误发 `session.new` 或 `agent.connect`。
- **飞书任务快照**：`background.ts` 与 VS Code `extension.ts` 同时缓存 `feishu.busy` → `feishu.update` 期间的更新（含固定 assistant 消息 id 与用户消息），新面板连接时补发 `connectors.feishuReplay`；UI 清空同 id 的旧流式消息后重建过程并恢复 running，继续接收实时事件。浏览器端将飞书 busy 计入 keepalive 与运行徽标，避免服务 worker 在长任务中被回收。
- **草稿保留**：新增 `composer-draft.ts`，用同源共享的 `localStorage` 同步保存输入框文本与附件（VS Code 按 workspace key 隔离）；`ChatPane` 初始化时读取、变更时写入、清空/发送时删除，因此侧栏/独立窗口切换与刷新都能立即拿到最新草稿，无需等待异步状态落盘。

## 飞书主会话模型配置项解析与下发（2026-12-28）

- **根因**：`feishu-main` 是虚拟会话，`acpSessionId` 为空；`App.tsx` 的 `model.set` / `agent.setOption` 发送空 `sessionId`，Host `runtimeBySession("")` 返回 nil，仅记录 `pendingModelID` / `catalog.CurrentID`，未实际执行 `SetModel` 或 `refreshAgentOptions`。OpenCode 的 prepared 会话仍停留在默认 `opencode/big-pickle`，而 `thought_level` 只在切到 `deepseek/deepseek-flash` 后才被广告；同时 `clientConfig` 不携带配置项值，daemon 无法把 effort 应用到飞书主会话任务。
- **Host 配置项解析**：`model.set` 带空 `sessionId` 时保留 pending 逻辑，优先把模型应用到未绑定的 prepared 会话并刷新 `agentOptions`，同时更新 prepared 会话快照；Host 增加按模型缓存的配置项定义缓存（连接/切换 Agent 时清空，由 `refreshAgentOptions` / `applyModel` 更新）。没有可用 prepared 会话且缓存未命中时，以 single-flight 后台探测创建带新 prepared 会话的运行时，捕获连接代数和当前模型，过期结果丢弃；绝不修改已绑定用户会话的运行时。`agent.setOption` 带空 `sessionId` 时同步更新该虚拟运行时的 pinned 值/缓存并推送确认后的 options。
- **Daemon 配置项同步与执行**：UI `clientConfig` payload 增加当前模型 option values（`configId -> value` map）；Host `syncConnectorMainConfig` 转发到 `feishu.mainConfig`；daemon `syncMainConfig` 持久化 `FeishuState.MainOptionValues`（模型/选择变化时整体替换或清空）；`processTask` 把主会话 option values 传给 `agentrun.Options`；`agentrun.Run` 在 `SetModel` 之后对每项调用 `client.SetConfigOption`（best-effort，引擎不再广告则忽略并记录日志）。浏览器与 VS Code 两仓库同步实现。
- **验证**：扩展 `scripts/verify-agent-modes.mjs`（`FAKE_OPTIONS=opencode`）覆盖空 `sessionId` 切模型、effort 设置/记忆且不修改已绑定会话；扩展 UI 验证覆盖 seeded `feishu-main` 的 effort pill；补充 daemon 状态同步与 `agentrun` 应用配置项的 Go 测试。

## 飞书 UI 来源消息自动回推（2026-12-28 续）

- **卡片构造**：`internal/connectors/card.go` 新增 UI 来源卡片构造器，使用轻量引用样式展示用户消息：不铺底色，左侧 4px 强调色竖线与列内 `<font color='blue'>**用户消息：**</font>` 前缀；下方展示结论/错误正文；保留 `BuildReplyCard` 给飞书来源消息使用。
- **主会话**：`feishu.mainPrompt` 任务带 panel-origin 标记，`finishTask` 对 panel-origin 任务发送彩色用户消息块卡片（正常/失败/取消），飞书来源任务仍走原生 `SendReplyCard`。
- **普通绑定会话**：Host 在 `handlePrompt` 记录 UI 用户文本与本轮最终 assistant 结论（最后工具调用之后的正文，复用 tail 语义），在轮次正常结束/失败/取消后通过新的 `feishu.pushPanelReply`（`sessionId`、`userMessage`、`markdown`）发给 daemon；daemon 解析 `origin` 为 session/bridge 的绑定发送卡片，best-effort 不阻塞 `turn.end`，跳过内部 interrupted 替换轮次。外部群聊不自动推送。
- **移除旧按钮**：删除 `App.tsx` / `ChatPane.tsx` 的 `canPushFeishu`、`pushMessageToFeishu`、hover 按钮、`pushing/pushed` 状态与 `pushToFeishu` / `feishuPushFailed` i18n 键；清理 `feishu.pushMessage` 调用与旧测试。
- **后台连续性**：UI 来源自动回推只在 UI 发起轮次时使用 Host/daemon IPC；飞书来源消息链路保持 daemon 独立执行，不新增对 Host/panel 的依赖。

## 会话级 Agent / LLM / effort 切换（2026-12-28 续）

- **UI 会话状态**：`persist.ts` 的 `Session` 增加 `providerId`、`optionValuesByModel`（及必要的 migration）；`App.tsx` 从选中会话派生当前 Agent/model/effort 控件，选中会话切换 Agent 时只更新该会话目标配置并立即更新 UI，同时按 provider 缓存 `models`/`agentOptions`/`agentModes`/连接状态；当前运行轮次保存自身绑定的 ACP session/provider/model/effort 快照，流式标签、停止/取消、replay 路由仍指向原运行时。移除 `agentSwitch` 阻断弹窗与 `finishAllTurns` 路径。
- **Host 多 provider 上下文**：将全局 `currentAgent/catalog/pendingModelID/agentModes/agentOptions/pinnedMode/pinnedOptions` 改为按 provider 索引的 context 注册表，runtimes 记录 `providerId`；协议消息携带 `providerId`，`acquireRuntime`/runtime 选择按 provider 过滤；`session.new/use/fork`、`prompt`、`model.set`、`agent.setOption`、`agent.setMode` 按 provider 路由；后台更新按 provider/sequence 防止非活动 provider 覆盖 UI 目录/配置项。
- **下一轮生效队列**：每会话维护 desired config 与 active-turn bound config；运行中通过 UI 或 Agent CLI 变更时只更新 desired/UI，等当前轮结束（正常/失败/取消，排除内部 interrupted 替换）后、下一轮 prompt 前原子应用（同 provider 延迟 `SetModel`/`SetConfigOption`；换 provider 在轮次结束后连接目标 context、以已落定 transcript 建立 fork context、更新绑定）；队列 drain 等待切换/连接完成，最新操作覆盖旧 pending；目标不可用则回滚并报错。Host 在 prompt preamble 写入当前本地会话 id，并处理 `sessionctl` 的 `config`/`switch` 命令。
- **CLI 与提示词**：`sessionctl` 增加 `sessions config <id>` 与 `sessions switch <id> [--agent <id>] [--model <id>] [--effort <value>]`；普通会话控制目录由 Host 监听，飞书 daemon 在 `RunDaemon` 启动独立控制目录 watcher，并把环境变量传给 `agentrun` 子进程；`agentrun` / prompt preamble 注入当前会话配置与切换指引，成功后 Agent 简短确认并说明下一轮生效。
- **飞书 daemon 配置同步**：`FeishuBinding` 增加 option values（如 `OptionValues`）；UI 的 `clientConfig` / 新 `feishu.sessionConfig` 同步主会话与绑定会话的 provider/model/option values，立即持久化；daemon 对当前任务使用启动时快照，任务结束后应用 pending 切换并更新 `FeishuState.MainProviderID/MainModelID/MainOptionValues` 或 binding 配置、provider 变化时重置存储的 ACP session；广播配置事件给 Host/UI，重连时以 daemon 持久化状态为准并做 revision/equality 校验，防止旧 UI clientConfig 覆盖 daemon 更新。保证浏览器 / VS Code 关闭时飞书来源聊天与切换继续由 daemon 独立工作。
- **验证**：新增 Go 测试覆盖多 provider 隔离、会话配置/option 隔离、pending 切换时序、并发运行/切换、preamble 与内部命令；daemon 测试覆盖配置持久化/事件、主会话/群任务切换、UI 来源卡片（正常/失败/取消）、无 Host/panel 的 daemon-only 流程与重启/重连同步；前端验证覆盖持久化 migration、即时 UI 状态与下一轮生效、旧弹窗/按钮移除。

## 任务详情分栏拖拽（2026-12-28 续）

- `AutomationHistoryPage.tsx` 移除固定 `grid-cols-[minmax(140px,42%)_minmax(0,1fr)]`，改为按持久化宽度动态布局 + 垂直分隔条 handle；左侧最小宽度 140px、右侧最小宽度 200px、handle 命中宽度约 8px，通过 ResizeObserver 按容器宽度 clamp。
- 交互对齐 `SessionDrawer`：hover 高亮线条，拖拽时加粗/高亮并设置 body `cursor: col-resize` / `user-select: none`，使用 pointer capture 与 window `pointerup/pointercancel/blur` 清理；支持 `role="separator"`、`aria-valuenow/min/max` 与方向键调整；宽度持久化到 UI state/shared localStorage，默认 42%。
- 新增无障碍文案：中文「调整执行记录宽度」，英文 `Resize run history`。
## Activate the target provider for Feishu main agent switches (2026-12-29 continued)

- `pickAgent` and the session/config-sync effects must call `ensureProviderConnected` for the target Agent even when the selected session is the virtual `feishu-main` session. Feishu main tasks themselves still run in the connector daemon without a Host ACP session binding, but the Host provider context must be connected (or reactivated if its runtime already exists) so the composer receives that provider's `models`, `agentModes` and `agentOptions` and shows the normal connection progress when a new runtime is needed.
- This also applies when `feishu.sessionConfig` / `session.config` or session selection hydrates a different provider for `feishu-main`; without it the UI kept the previous provider's empty model/effort caches after switching.

## 多会话并发不同 Agent 隔离修复（2026-12-29 续）

- **Host provider 路由修复**：`openAndAnnounce` 与 `handlePrompt` 的新会话分支改用目标 `runtimeProviderID` 的 `providerState.catalog` 判断空目录并调用 `refreshModelsFor`/`applyFallbackModelsFor`；`connectInvalid` 按目标 provider 的 `connectSeq` 判断，连接期间切回另一个 provider 不会误取消仍在进行的连接；`openPrepared` 纳入 `enqueueSessionOp` 串行化，避免与 `session/use` 竞争预建会话。
- **并发状态与锁**：`handlePrompt` 所有分支在 `h.mu` 内同时设置 `prompting` 与 `turnDone`；runtime 的 `prompting/binding` 读取改用持锁 helper（`runtimePhase`/`isPrompting`），`withBinding` 经 `h.mu` 维护 flag；`sessionConfigStore` 指针初始化与读取受 `h.mu` 保护，避免并发配置更新丢写；`model.set`/`agent.setMode`/`agent.setOption`/`applySessionDesiredToRuntime`/`applyPendingModel`/`acquireRuntime` 不再裸读运行态或抢用运行中的 runtime。
- **浏览器后台与 UI**：`background.ts` 不再因 `status` 从 `ready` 变为 `connecting`/`error` 就调用 `clearLiveTracking()`（这些状态只属于当前活动 provider，其他 provider 的 runtime 仍在运行）；仅原生命令端口真正断开时清理跟踪并在清理前按丢失会话广播 `turn.end`。UI 的上下文用量改为 `contextUsageBySession` 按本地会话保存；流式/工具/回放与 Feishu replay 的模型名按该会话/turn binding 的 provider 解析；`TurnReplaySnapshot`/`TurnReplayBuffer` 增加 `providerId`，刷新后用正确的 provider 恢复 ACP 绑定、model 与 `turnBindingsRef`。
- **VS Code 同步**：扩展进程 `onExit` 先对运行中的 replay buffer 补发按会话的 `turn.end` 再清理并报告 status error，面板不再在任意 `status=error/missing`（例如连接另一个 Agent 失败）时 `finishAllTurns()`；其余 Host/UI 修复与浏览器仓库一致。
- **验证**：新增 `internal/host/concurrency_test.go`（两仓库）：用内置假 ACP 脚本让两个不同 provider 的会话同时进入 prompting，等双方都在执行后再释放，断言各自 trace 只包含本会话的 model/effort/prompt、无对方串入，且运行后会话绑定未漂移；现有 Host/前端构建与聚焦测试通过。

## 定时任务飞书推送标题与执行信息（2026-12-29 续）

- `automation/schedule_copy.go` 新增 `DescribeJobSchedule(job CronJob)`：一次性任务格式化为 `仅一次 · YYYY-MM-DD HH:mm`；cron 支持每分钟/每隔 n 分钟/每小时/每隔 n 小时/每天/每周（含连续区间）/每月（含多日）常见形态，其余回退原始 cron。
- `connectors.CronNotification` 携带任务名、状态/结论、执行周期、`StartedAt`（unix ms）与 `DurationMs`；`BuildCronResultCard` 生成标题 `⏰ <name>` 与四行头部（执行周期/开始时间/本次耗时/状态），正文与尾部链接保持原样；journal 通知标记逻辑不变。
- `automation.RunJob` 在 `FinishRun` 后把 `DescribeJobSchedule(*job)` 与 `snapshot.StartedAt/DurationMs` 传入 `NotifyCronResult`；两仓库实现一致。

## Hermes 切换卡在 2/6 拉起阶段修复（2026-12-29 续）

- **根因**：`acp.Client.Start()` → `addonenv.Prepare("hermes", ...)` → `trustHermesRuntime()` 同步执行：`disableCharSetNormalizerNative` 对整个 `hermesRuntimeRoots()`（`tools`、`installs`、`cache/uv/archive-v0`、`wheels-v7`）做 `filepath.Walk`，随后 `walkSignable` 再全量遍历；本机这些根目录约 29 万文件/668 个原生文件，且每次新 Host 进程 `trustedNative` 内存缓存为空，逐个 `codesign --verify`/`xattr -cr` 耗时可达数分钟。本地 Hermes ACP `initialize` 实测约 2.2s 正常响应，因此是 OpenSider 的启动准备阻塞。
- **修复**（`internal/addonenv/filter.go`、`sweep_darwin.go`）：
  - `signableName` 拆出按文件名快速过滤，`WalkDir` 仅对候选原生扩展名调用 `Info()`/`shouldSign`。
  - `disableCharSetNormalizerNative` 不再全量 Walk，改为检查根目录及其一级子目录、`installs/*/environments/*/venv`、`installs/*/venv`、`pm-runtime/generations/*` 等已知布局，并复用 `disableCharSetNormalizerInVenv`/`disableCharSetNormalizerDir`。
  - `collectHermesNativeFiles` 并行收集：`installs` 读取 `facts.json` 中 `packages.venv.environment` 只扫描活动 venv 的 `site-packages`/`lib-dynload`（无 `facts.json` 时回退所有 venv）；`tools`/uv 缓存按原生候选扫描；路径去重后稳定排序。
  - `trustFilesParallel` 以 6 个 worker 并行 `trustFile`；`trustFile` 将全局锁替换为按路径互斥（`trustFileMu sync.Map`），避免并行与后台 sweep 冲突。
  - 新增持久指纹缓存 `runtime/addonenv-trusted.json`（路径→size+mtime，原子写，`persistentTrust` 互斥）：命中时直接跳过 `codesign`/`xattr`；指纹变化时重新信任；`trustHermesRuntime` 结束与 sweep 结束时 flush。
  - 日志记录 `addonenv hermes trust files=N took=...`；本机实测首次约 4.4s、缓存命中约 3.4s（修复前数分钟），连接可正常推进到握手阶段。
- **验证**：`internal/addonenv` 新增嵌套 layout（venv + uv archive）禁用 charset native 测试与「仅扫描活动环境」测试；两仓库 `go test ./internal/addonenv` 通过，本地 Hermes ACP `initialize` 探针 2.2s 正常返回。

## Composer popup stacking

- The sticky composer creates a stacking context that traps its absolute menus below the session drawer (z-index 20/30). Add a `cs-composer-layer` class to the composer wrapper and elevate that context to z-index 40 only while it contains an expanded control. Keep the main pane unisolated so the wrapper can stack above the sibling drawer; do not raise the transcript or permanently raise the composer.

## Native Feishu quote and custom connector emoji

- Replace the empty 4px column in BuildPanelReplyCard with a Markdown block using `> ` on every line of the escaped user text; retain the colored prefix and separate conclusion block.
- SaveCustom validates emoji against the supported choices and persists Icon rather than hardcoding custom; omitted icon preserves an existing selection. ConnectorIcon renders custom emoji with a legacy fallback. CustomConnectorModal provides an accessible selected-button grid and includes icon in save payload; add localized Icon / 图标 labels.

## Run-history divider hover width

- Remove group-hover/group-focus-visible width overrides from the non-dragging divider span in AutomationHistoryPage. Retain the existing dragging width and 8px hit target.

## Feishu interactive cards synchronized with panel

- Daemon retains bounded interaction snapshots and broadcasts feishu.interaction on creation/resolution; feishu.interactions reads snapshots and feishu.interactionReply validates a session-scoped action using the same validator as Feishu callbacks. Resolve uses once for first-response-wins and broadcasts the confirmed summary.
- Host forwards both IPC commands and emits a snapshot event on panel state refresh. Panel merges snapshots by interaction ID, ignores stale pending events after resolution, and renders daemon cards separately from numeric Host permission/cursor IDs. Responses keep the card pending until daemon confirmation; snapshot fetch after response handles event/reply ordering.

- Custom connector icon selection is forwarded through Host save payload into CustomInput.Icon; otherwise form selection never reaches persistent storage.

## Direct conversation startup

- Remove the onboarding-based AgentSetup rendering branch and onboarding gate in autoConnectTarget. Keep legacy onboarding persistence for compatibility, but no longer let it control startup UI/connection. Browser missing-host BridgeSetup remains; VS Code retains status/error recovery and Agent settings without a welcome list.

## Feishu permission routing correction

- Interaction hooks must use the local session ID rather than main/group task kind. UI-origin main prompts carry the selected permission policy into the task snapshot; auto/unattended policies bypass permission cards while questions/plans remain interactive. Feishu-origin tasks default to ask.

## UI-origin bound-group interaction parity

- Host-generated permissions/questions/plans in Feishu-bound ordinary sessions delegate to the same daemon interaction coordinator. A dedicated IPC connection waits for the result without blocking the main event/control connection; unbound sessions retain their existing UI route. Auto permission policy is handled before delegating.

## Feishu Agent workflow mode parity

- Persist workflow ModeID independently from permission Policy for main/group sessions. UI config sync updates desired mode/policy; running tasks retain their snapshot and subsequent tasks apply pinned mode before session creation and prompt. Plan must not be overridden by automatic permissions.

## Expanded custom connector emoji picker

- Store the emoji catalog as embedded JSON in internal/connectors and import the same file into the panel so backend validation and UI choices cannot drift. Default to 🌿 and retain older choices. Extract a portal picker with viewport-constrained positioning, tab keyboard navigation and selected-button focus. CustomConnectorModal sends the selected icon through its existing save flow.

## Patch release 0.11.2

- Publish the accumulated per-session configuration, Feishu interaction/settings synchronization, connector emoji, and startup refinements as 0.11.2. Build all platform artifacts locally, publish checksums with GitHub Release, then install the local macOS arm64 build.

## Edit-resend and cross-end ordered conversation history

- Editing preserves only the prefix before the replaced user message; discard obsolete ACP bindings, queued messages, streams, artifacts and interactions. Never restore old snapshots into a new branch. Apply to both plugins and Feishu main/bound groups.
- UI-origin prompts for Feishu-bound sessions are executed by the same daemon queue as Feishu-origin prompts. Seed retained UI history with stable message IDs before the first cross-end turn, invalidate outdated ACP context when history adds missing UI messages, and rebuild from prior journal messages when needed. Same-session turns serialize; unrelated sessions remain parallel.
- Incoming Feishu messages scroll only the selected conversation when the scheduler accepts execution, not when queued or replayed. Acceptance carries stable message ID for deduplication.
- Add a branch revision to daemon task/event snapshots and a reset endpoint for group/main journal history. Reset only idle queues (reject concurrent reset), clear old ACP context, and ignore obsolete revisions in the panel. Non-Feishu edit resets clear provider bindings and reject retired ACP replay.
- Delivery changed by user request: after verification publish browser v0.11.3 and VS Code v0.6.3, then locally install both releases.

- Daemon turns use a fresh ACP session and reconstruct prior conversation from the ordered journal (existing context budget applies), avoiding stale shared ACP persistence or session/load fallback. This intentionally prioritizes cross-end history correctness over reuse; retained user/assistant history is canonical, while transient tool traces are not replayed to the Agent.

## Release 0.11.3

Publish verified conversation branch isolation, ordered UI/Feishu history and accepted-message scrolling using local multi-platform builds; install macOS arm64 locally.

## Feishu/UI concurrency hotfix

Root cause chain (code inspection plus the 2026-12-30 incident journal):

- `groupPollLoop` calls `syncGroups` every 30s and `syncGroups` held `d.groupMu` across `ChatList` and `ChatMembersList` lark-cli calls (each up to 30s). `submitPanelConversation` (`feishu.panelPrompt`) takes the same `groupMu`, so a panel send could block for an entire poll.
- Daemon IPC (`ipc.go handleConn`) handled requests serially per connection. The Host shares one connection for every connector command, so a blocked `feishu.panelPrompt` queued `feishu.mainCancel` behind it. The Host relay times out at 10s; the panel had already called `finishTurn` and later sends rolled back their optimistic message on the rejected promise. The Feishu turn then ran to its own 15-minute timeout and the panel stayed silent.
- `feishu.mainCancel` only cancelled the active task, never dropped queued daemon tasks, never notified the panel, and silently returned `cancelled:false` when it could not resolve the chat key.
- For daemon-bound sessions, panel "send now" bypassed interrupt handling and appended to the daemon queue only.
- `drainQueue` had no panic recovery and `q.running` was cleared only by the loop exit, so a panic left the queue permanently running.

Fixes (Phase 0, both plugins):

- `handleConn` serves every request in its own goroutine, so long handlers (interactions, cancel waits) never stall other commands on the same connection.
- `syncGroups` and `handleMemberEvent` fetch chat lists and members outside `groupMu` and apply member snapshots to freshly loaded state; the periodic poll no longer blocks conversation commands.
- `feishu.mainCancel` resolves the chat key from `chatKey`, the session binding, or the active task's session; cancels the active task; drops queued tasks (default, opt out with `dropQueued:false`); waits for the active task up to `waitMs`; broadcasts `feishu.busy{cancelled}` and `feishu.queuedCleared`; and returns `{cancelled, reason, chatKey, activeMessageId, droppedQueued, droppedMessageIds, revision}`.
- `feishu.panelPrompt` accepts `interrupt:true`: drops queued daemon tasks, cancels and waits for the active turn, then enqueues the new prompt. Panel "send now" uses it; Stop awaits the cancel ack before clearing its running state.
- `drainQueue` guards a single draining loop, recovers per-task panics, and a 30s watchdog recovers `running && !draining` queues.
- Host relay timeouts are raised for prompt and cancel commands; the panel surfaces `feishu.panelPrompt` and `feishu.mainCancel` failures and drops optimistic revision bumps in edit-resend and checkpoint restore.
- Daemon logs cancel, interrupt, queue-drop and rejected-prompt outcomes so `daemon.log`/`host.log` carry the state transitions needed for future diagnosis.

Phase 1 (unified single-runtime daemon) remains the structural fix; this hotfix removes the failure modes without changing ownership yet.

## Release 0.11.4

Publish the Feishu/UI concurrency hotfix that keeps daemon cancel and panel prompts responsive under in-flight turns, via local multi-platform builds; install macOS arm64 locally.

## Single conversation runtime

- `feishu.panelPrompt` accepts panel-only sessions (no binding): `submitPanelConversation` maps them to kind `panel`, queues by session ID and stores per-session revisions in `FeishuState.panelRevisions`. Panel history seeds the journal only while the journal is empty; afterwards the journal is authoritative. Resets replace the branch, and edit-resend/regenerate keep the replacement user message in the new branch immediately (`feishu.historyReset` carries it so the panel and journal agree).
- `processTask` handles `panel` tasks without requiring Feishu configuration: no group/main state defaults, no Feishu card or reaction; the prompt rebuilds context from the journal (`BuildJournalContext`), streams `feishu.update`/`feishu.accepted`/`feishu.busy`/`feishu.message` keyed by the local session ID, and interactions publish snapshots only (`makeInteractionHook` skips `SendCard` when profile or chat ID is empty). Channel prompts (`channel:true`) run a turn without journaling a visible user message (takeover/bridge nudges).
- Daemon artifacts: `processTask` snapshots the workspace outputs directory around a turn and broadcasts `feishu.artifacts` when a single turn is active; the panel patches `session.artifacts`.
- Host: `connectorDaemonLoop`/`connectorDaemonCall` always ensure the daemon service (15s backoff) instead of only when Feishu is configured. `sendConnectorsState` includes all journal sessions (`JournalSessionIDs`) so a reopened panel resyncs from the journal; the panel's journal merge uses `panelRevisions` when no binding exists.
- Panel: `requestSession` is a no-op and every session uses the daemon paths (`daemonSession` always true): edit/regenerate/restore use `feishu.panelPrompt` resets, stop uses `feishu.mainCancel` with the acknowledgement, send-now passes `interrupt`, and steering is disabled.
- `agentrun`: workspace policy auto-approves file-edit permissions (`workspaceWritePermission`), unattended auto-answers cursor questions and plans with `autoCursorResult`.

## Release 0.11.5

Publish the single conversation runtime (panel and Feishu conversations execute in the connector daemon) using local multi-platform builds; install macOS arm64 locally.

## Cross-end queue and interrupt consistency

- The daemon queue is the single queue for every conversation. Panel submissions made while a turn is running go through `feishu.panelPrompt` right away and are queued by the daemon (`feishu.queued` broadcast carrying `source` and attachments). The panel keeps `queues` as a view of that queue: `feishu.queued` adds or updates entries, `feishu.accepted` and user journal messages (`feishu.message`) remove them when the task starts, `feishu.queuedCleared` removes dropped ones, and `connectors.state` includes a `queues` snapshot (`feishu.queuedSnapshot`) so a reopened panel restores the list. The panel no longer flushes a local queue on `feishu.busy:false`, and Feishu-queued messages are no longer `pending` chat messages, so `flushSteerHold` cannot resend them as panel prompts.
- `feishu.panelPrompt` with `interrupt:true` (Send now) holds the conversation queue (`chatQueue.hold`) while it cancels the running turn (`interruptConversation` keeps queued tasks and marks the cancelled turn superseded). When the request's `messageId` matches a queued task, the daemon promotes that task to the front instead of creating a duplicate, preserving its origin (a promoted Feishu message is still replied to as a Feishu reply); otherwise the new prompt is prepended. The hold keeps `drainOnce` from starting the next queued task until the replacement is in place, so Send now runs next while other queued entries stay queued behind it.
- `feishu.updateQueued`, `feishu.dropQueued` and `feishu.reorderQueued` edit, drop and reorder queued tasks for the panel queue list; `feishu.queuedSnapshot` returns the current queue per session for `connectors.state`.
- `feishu.mainCancel` keeps its default drop-queue semantics: Stop cancels the active turn, drops the pending queue (now including panel-queued tasks) and broadcasts `feishu.queuedCleared` so the panel's queue list clears in sync.

## Idle-based execution timeout

- `agentrun.Run` replaces the fixed 15-minute `context.WithTimeout` with an idle watchdog: a child context is cancelled only after `DefaultIdleTimeout` (5 minutes; `Options.Timeout` overrides it in tests) passes with no activity. Every ACP `session/update` (message/thought chunks, tool calls, plan/option updates) and every permission/question/plan request resets the timer.
- Pending interactive prompts hold `activeInteractions` while the user answers; the watchdog treats that period as activity, so waiting on an interaction card never times out a turn. The timer is touched again right before `session/prompt` is sent, and a timeout is still reported as `execution timed out` while parent cancellation reports `context.Canceled`.

## Release 0.11.6

Publish cross-end queue mirroring (Feishu entries shown in the panel queue list), the idle-based turn timeout, and the pinned option / per-conversation model fixes; build locally for six platforms and reinstall locally.

## Composer capabilities follow the selected conversation

- `session.config` from the panel now applies the selected conversation's model to the Host metadata ACP session (`Host.applyDesiredConfigToPrepared`): it updates `pendingModelID`/`catalog.CurrentID`, calls `applyVirtualModel` and republishes models/options. With the single daemon runtime the panel no longer sends `session.use`, so without this step OpenCode's prepared metadata session stayed on its default model and its model-specific `thought_level` option disappeared from the composer when opening or switching to an existing conversation.
- `verify-agent-modes.mjs` covers a `session.config` model switch on the OpenCode shape, `verify-composer-opencode-options.mjs` reproduces the restored-conversation effort pill end to end, and `verify-agent-modes-ui.mjs` asserts the agent switcher, model picker, engine mode switch and permission mode switch are present and switchable.

## Agent-initiated switching for Agent / model / effort / engine mode / permission

- `sessionctl` CLI adds `--mode <mode-id>` and `--permission <ask|workspace|auto|unattended>` to `sessions switch`; daemon `handleFeishuSessionConfigCommand`/host `handleSessionConfigCommand` accept them with the same "at least one of" rule and validate permission values against `protocol.AgentPolicy` (engine modes are validated against synced `availableModes` when present). Both `config` responses now include `modeId`, `policy`, `availableModes` and `availablePermissions`.
- Daemon `FeishuState` gains `panelConfigs` (per-panel-session desired provider/model/optionValues/modeId/policy/availableModes/revision). `submitPanelConversation` snapshots the panel request's configuration there for panel-only conversations; `feishu.executionConfig` and `sessions switch` update main/binding/panel records in one place and broadcast `feishu.sessionConfig` with the full configuration. `switch` also updates pending queued tasks for that session so the next queued turn uses the new desired config while the active task's snapshot stays untouched.
- `connectors.SessionConfigSkill` and host `sessionConfigPromptPreamble` include Mode, Permission, permission values, engine mode ids (when known) and the expanded `sessions switch` usage/instructions; `daemon_feishu.go` passes `task.ModeID`/`task.Policy` into the prompt. Host/daemon `session.config` sync carries `modeId`/`policy` end to end.
- Panel `applySessionConfigPatch` handles `policy` alongside `modeId`; daemon `feishu.sessionConfig`/`feishu.executionConfig` events update the selected session's controls immediately and refresh connector caches. `handleConnectorsState` adopts `panelConfigs`/binding/main mode/policy for the selected session, and selection effects re-adopt stored per-session execution config; `ui-state`/panel persistence stays the source for UI controls while `feishu.sessionConfig` remains the daemon authority.

## Daemon session attribution and tool discoverability

- Daemon `processTask` records each `tool_call`/`tool_call_update` tool trail per local session (`command_attribution.go`). `feishu.resolveCommandSession` lets the Host resolve a browser command id (falling back to `browser/commands`, then a single active task) to the local session id, so page commands, artifacts and takeover cards carry the local conversation id instead of relying on Host-side ACP runtimes that no longer execute daemon turns.
- Panel page-tool and card matching accept the local session id as well as legacy ACP ids (`localIdForAcp`, `cardBelongsToSession`, `continueAfterBorrow`, `continueAfterTakeover`); daemon turns send `control.anchor` for the local session id, panel `feishu.busy:false` sends `control.park` to park holds when a turn ends, and the control list looks up the selected conversation by local id first.
- `sessionctl` CLI adds `sessions help`/`--help` and documents the mode/permission flags, values and the panel-open requirement for management commands. The Host writes a heartbeat file (`host.alive`) while watching session commands; the daemon checks it before forwarding and fails fast when the Host is gone. The browser service worker and VS Code extension immediately answer `sessions.commandResult {ok:false}` with a clear error when no panel/webview is open.
- Tests cover mode/permission switching (panel-only and bound), queued task adoption, daemon command attribution, CLI help/config fields, and the sandbox e2e flows `verify-session-switch.mjs` and `verify-page-takeover-daemon.mjs` in addition to the existing conversation lifecycle suite.


## Release 0.11.7

Publish the Agent session-switching tools (mode/permission support end to end), daemon page-command session attribution and tab-control parking, and fast-failing session management commands; verify with the full conversation lifecycle and composer capability regression suites.


## 定时任务通知配置与多群推送（2026-12-31）

- `automation.CronJob` 新增 `Notify *CronNotificationConfig`（JSON `notify,omitempty`）：`bot bool`（旧任务/缺省 true）、`groups bool`、`groupChatIds []string`。`ValidateCronJob` / `normalizeState` 为 nil 补默认机器人开启并清洗群 ID（trim、去空、去重）；`SaveCron` 更新时输入 `notify == nil` 保留 existing.Notify；`automationCronInput` / TS protocol `AutomationCronJob` / `AutomationCronJobInput` 透传该字段。
- `connectors.CronNotification` 增加零值向后兼容的 `DisableBot bool` 与 `GroupChatIDs []string`；`RunJob` 从 job notify 填充。`NotifyCronResult` 在 Feishu connector 未启用/未配置时继续静默返回；`!DisableBot` 时发送现有 robot 私聊卡片并写 main journal；对 `GroupChatIDs` 每个去重群调用 `SendCard(profile, chatID, "", card, ...)` 推送同一结果卡，单群失败不阻止其余目标，错误汇总返回后仅记日志；群推送不写 main journal。
- `AutomationModal` 仅当 `meta.feishuEnabled`（`connectorsData.feishu.enabled`）时在**任务内容字段之后**渲染「消息推送」：使用与其它字段一致的 `Field` 标签与统一多选下拉（触发钮复用 `inputCls` + `ChevronDown`，弹层向上展开可滚动，列表首位为机器人、其后为群聊；点击行切换选中，右侧用 lucide `Check` 对勾 ICON 表示选中态，不使用复选框）。选项来自 `meta.feishuGroups` 即 `connectorsData.feishu.bindings` 映射，并保留已保存但当前列表缺失的 chatId；所选状态保存回 `notify.bot / groups / groupChatIds`。字段隐藏时编辑保存保留 job 原 notify 配置。
- 卡片 `AutomationPages.tsx` 删除 `job.lastError` 渲染分支，保留状态行与 `actionError`；详情页错误展示不变。

## 面板交互卡片收缩（2026-12-31）

- App 继续通过 `mergeInteractions` 在状态中保留已解决记录（用于阻止旧的 pending 快照把已解决卡片复活），但渲染时只选择当前会话中最早的未解决交互（按 `expiresAt` 排序，复用 `feishu-interaction.ts` 的 `pendingInteractionForSession`），不再把 resolved 状态渲染为摘要；回复返回 resolved 快照后卡片立即消失，并发挂起的后续交互逐个露出。
- 背景：面板 origin 回合不再继承旧权限策略（`PermissionPolicy` 为空），OpenCode 等 Agent 的 `session/request_permission` 会进入 daemon 交互卡片；此前把全部 resolved 状态持续渲染为摘要，连续权限确认会堆叠多条。
