## 本地仓库并行开发指引（2026-12-26）

`internal/host/worktree.go` 的 `worktreePromptPreamble()` 返回 `[OpenSider worktree]` 块，由 `handlePrompt` 在每轮 prompt 中注入（顺序：`skillPrefix` → `automationPromptPreamble()` → `worktreePromptPreamble()` → 标签页块 → 用户文本），并同步写入 `internal/workspace/agents.md` 模板生成 `AGENTS.md` / `CLAUDE.md`。内容要求 Agent 修改本地仓库前先检查是否已有其他 Agent 任务在同一工程工作（其他活跃会话、`git worktree list`、未提交改动等）；存在或不确定并发时优先创建独立分支的 `git worktree`，不直接改共享 checkout、不动其他 worktree 及未提交改动；完成后汇报 worktree 路径、分支、改动与测试摘要，并请用户确认是否提交和合并，未经确认不得提交或合并。VS Code 端通过同构的 prompt 指引注入（见 `opensider-vscode` 的 TECH_DESIGN）。


## 连接器（Connectors）与飞书桥（2026-12-27）

- **核心**：`internal/connectors` 管理内置（feishu/meegle/github/gitlab/figma）与自定义连接器配置、`internal/secretstore` 管密钥（系统钥匙串 + AES-GCM 加密文件兜底，权限 0600/0700；env 可覆盖测试用文件后端）；配置文件不存明文。`connectors run <id> -- <cmd>` 仅在子进程 env 注入凭据并脱敏 stdout/stderr、拦截敏感子命令（默认不走 shell）；`connectors request <id> --method ... --url ...` 代发受限 host 的认证 REST 请求（GitHub/GitLab/Figma；Feishu 走隔离 lark-cli profile）。`internal/connectors/skill.go` 生成连接器 Skill 与统一 OpenSider Agent 身份 preamble，在 `host.handlePrompt`（`/skill` 前缀之后）、`automation.buildRunPrompt` 与 daemon 回合统一注入；浏览器 `workspace.Ensure()` 同时刷新 workspace AGENTS/CLAUDE 的动态连接器章节。
- **飞书接入**：一键路径用 `lark-cli config init --new --name <profile> --brand feishu` 解析授权链接，一应用创建后用官方 `/page/launcher?clientID=<appId>&addons=<gzip+base64url>` 链接补齐 scopes/events/callbacks，`lark-cli auth login --recommend --no-wait/--device-code` 自动轮询；手动路径用 `config init --app-id ... --app-secret-stdin --name ...`。lark-cli 独立 profile 不覆盖用户默认 profile；AppSecret 由 lark-cli 钥匙串保存（手动路径另存 secretstore 供 broker 兜底）。权限检查通过 lark-cli preflight/`event consume --dry-run` 验证。
- **守护进程**：host binary 新增 `connectors daemon|service` 子命令；daemon 在数据目录提供仅当前用户可访问的 IPC socket（Windows named pipe），维护单例锁与机器级 Feishu AppID 锁；OS 用户服务沿用 automation 的平台适配模式（LaunchAgent/systemd user/schtasks），稳定路径指向 runtime binary。daemon 消费 `im.message.receive_v1`、成员 added/deleted 事件与 `card.action.trigger`（均 `lark-cli event consume ... --as bot --timeout 7200s`，stdin 保持打开，ready marker），轮询 `im +chat-list --as bot --page-all` 清理已删群。
- **会话执行**：抽出 `internal/agentrun` 封装 ACP 单次无头执行（会话 load/create、model、permissions/ask_question/create_plan 回调、超时与取消）；飞书会话的交互请求交给异步 `InteractionManager` 发送 Card 2.0 并等待 `card.action.trigger` 回调，按 `interaction_id`（写入 callback value）关联 pending 请求，校验 chat/message/operator/expiry 与 event_id 去重；回调后立即 `client.Respond`，用 delayed-update token `POST /open-apis/interactive/v1/card/update` 或消息 PATCH 更新卡片；超时（10m）/取消/进程退出时回填 cancelled 并更新卡片。定时任务仍用自动应答策略。
- **消息流**：群绑定存 `sessionId`、会话元数据、acpSessionId、chatId、来源、`respondToAll`（默认 false）、成员状态、`multiUserNotified`；入站消息先按去重、成员数/@bot/@all 判定（单用户全响应；多用户仅显式 @bot，`respondToAll=true` 时 @all 也触发），加 `OnIt` 表情、下载附件到连接器媒体目录、写 journal；回合结束后移除表情、最终结果以 Markdown 卡片发送（不展示过程）、写 journal 并与插件会话消息按 id 合并。主会话由 daemon 持有并通过 IPC 暴露；群删除按来源清理。journal/绑定/媒体存于数据目录，避免 UI 关闭丢失。
- **通知**：`automation.RunJob` 完成后加载 Feishu 配置，通过共享 lark-cli 封装向 owner 私聊发送结果卡片（幂等键、超时、失败不影响任务），并写入主会话历史；仅定时任务状态通知。
- **UI**：新增 `MainTab "connectors"` 与 `ConnectorsPage`、`FeishuOnboarding`、`MeegleOnboarding`、`ConnectorsPage` 表单；新增官方 SVG 资产；`Header` 支持飞书顶栏按钮（`onFeishuChat`，仅启用且普通会话显示）；`SessionDrawer` 渲染置顶虚拟主会话并禁用改名/删除；App 合并 connector journal 消息与主会话虚拟会话，删除绑定会话时通知 host 解绑；i18n 集中管理全部新文案。
- **测试与验证**：Go 单测覆盖 store/secretstore/broker 脱敏与阻断、Card 2.0 构造/表单解析/回调鉴权/超时、Feishu/Meegle 授权状态机、proactivity/@all、提示词注入、服务文件；用临时 HOME + stub `lark-cli`/`meegle`/假 ACP 集成验证 daemon IPC 与事件流程；两端 build/typecheck 与现有测试；禁止真实凭据进入测试/日志。
- **隔离与图标（2026-12-27）**：`connectorRunEnv` 为 GitHub/GitLab 在连接器数据目录下创建 0700 的独立配置目录并设置 `GH_CONFIG_DIR`/`GLAB_CONFIG_DIR`，同时覆盖/清空用户环境中的 host 与备用 token 变量，确保不改写、不读取用户本地 CLI 登录态；Feishu/Meegle 继续使用 `opensider-*` 专属 profile 并禁止 Agent 执行 auth/config/profile 管理命令。连接器图标采用 iconfont 彩色 SVG（Feishu #35160190、Meegle #43756102）；Connectors 列表顶部筛选与自动化列表共用样式，未配置卡片仅渲染「配置」按钮并垂直居中。
- **Agent 管理（2026-12-27）**：`connectors list|save|enable|disable|delete|connect` 子命令与全量 `ConnectorSkill`；Prompt 始终注入连接器清单、状态与管理指引，仅对 enabled 连接器追加详细用法。`save --stdin` 的 JSON 结构与 Host `connectors.command save` payload 对齐，Agent 直接设置 Feishu/Meegle 授权字段会被拒绝；`connect feishu|meegle` 复用现有 onboarding helper、自动打开浏览器并输出 JSON 步骤结果（`permissions` 步骤支持 `--recheck`）。
- **默认启用与全屏编辑（2026-12-27）**：`SaveBuiltin`/`SaveCustom` 在“未配置 → 已配置”且未显式传入 `enabled:false` 时自动置 `Enabled=true`，后续显式禁用后保存配置保持禁用；自定义连接器 Agent 指令改用共享 `FullscreenTextarea`（与定时任务/快捷指令一致），placeholder 说明 Prompt 驱动连接器的原理。`NavRail` 中 Agents 入口位于 Sessions 之后（第二位），`navAgent` 中英文均为 `Agents`。
- **错误本地化（2026-12-27）**：新增 `connector-errors.ts` 集中映射 Host/Store/Onboarding/服务安装/CLI 常见错误到中英文 i18n 文案；`connectors.actionResult` 在 App 入口统一转换为当前语言，未知错误用本地化的命令级前缀包裹明细；`OnboardingBox` 对 `status.error`/`permissionsError` 应用同一映射。
- **品牌图标（2026-12-27）**：`brand-icons.tsx` 的 Figma 图标改用 figma.com 当前 favicon SVG（核对 iconfont #22994382 同形、颜色以官网最新为准）；新增 `agent-icons.tsx`，按 `AgentInfo.mark` 映射 Cursor/OpenCode/GitHub Copilot/Claude/Codex/Gemini/Qoder/Hermes/Qwen/Kimi/Trae/CodeBuddy 官方 SVG，其余回退 lucide `Bot`。连接器卡片直接渲染 29px 图标、Agent 卡片直接渲染 26px 图标（原尺寸 1.6 倍），移除 `h-8 w-8` 边框/底色包装层，依靠卡片 `items-center` 垂直居中；`AgentSelect` 同步使用官方 Agent 图标。
- **标题计数气泡（2026-12-27）**：复用 `Header` 现有 `count` 徽标，`App` 对 `agent` 传 `agents.length`、对 `connectors` 传 `connectorsData?.views.length ?? 0`（与 crons/quicks 一致）。
- **列表筛选吸顶（2026-12-27）**：`AgentPage` 增加与 `ConnectorsPage` 相同的固定工具栏筛选框（无新增按钮），筛选按 name/id/command，列表空结果复用 `notFound`；筛选/工具栏行放在 `OverlayScrollArea` 之外（`shrink-0`），保证会话抽屉、定时任务、快捷指令、连接器、Agents 与模型菜单等所有列表滚动时输入行不随内容滚动。
- **移除 Agent 当前标签（2026-12-27）**：`AgentPage` 不再渲染名称右侧的 `agentActive` 标签（`data-agent-current-tag` 节点与对应 i18n key 一并移除），保留 `data-agent-active` 供现有定位使用。
- **连接器描述句号（2026-12-27）**：`ConnectorsPage` 列表卡片渲染描述时通过 `withoutTrailingPeriod` 去除末尾 `。` / `.`（同时兼容全角句点），不改变存储或筛选用的原始描述，也不影响详情页文案。
- **连接器卡片交互修复（2026-12-27）**：自定义连接器卡片、未配置卡片的「配置」按钮直接打开 `CustomConnectorModal` 编辑弹窗（移除只读 `CustomSummary` 路径）；`handleConnectorCommand` 的 `save` 对仅传 `id`+`enabled` 的开关切换调用 `store.SetEnabled`，修复自定义连接器开关被误走内置保存而报 unsupported connector 的问题，同时保留已有配置与密钥。

## 连接器一键 Agent 配置（2026-12-27 续）

- **扩展端入口**：`ConnectorsPage` 新增 `onAgentSetup` 回调；未配置的内置卡片主按钮与内置详情弹窗中的主按钮改为「一键连接」（按钮不带装饰图标，加载中保留 spinner）（自定义连接器与手动凭据表单保留为兜底）。`App.tsx` 的 `startConnectorSetup` 构造新会话（标题 + 一条用户配置消息），登记 `pendingRegen` 后调用 `requestSession("new")`，切到会话页并自动发送；Agent 未就绪时沿用现有离线提示。`connector-setup.ts` 按连接器生成引导词：先读工作区浏览器工具，复用 Chrome 登录态和本地 CLI 登录态，优先安全导入，禁止打印凭据，完成后验证并汇报；阻塞场景使用 `requestUserTakeover`/引导用户。Feishu 引导词要求在自动创建页把应用名填为 `OpenSider`；Meegle 可带当前 host。
- **安全导入命令**：`internal/connectors/importauth.go` 新增 `import-auth github|gitlab [--hostname]` 与 `import-clipboard <id> --key token [--hostname] [--clear]`。`import-auth github` 在 host 进程内执行用户本机 `gh auth token`，捕获后直接写入 secretstore；`import-auth gitlab` 解析本机 `glab auth status --show-token` 输出；`import-clipboard` 读取系统剪贴板并默认清空，仅允许 github/gitlab/figma 的 token 键，输出不含明文；保存后自动启用。错误信息不含凭据。
- **分步连接状态机**：`connect_agent.go` 为 Feishu/Meegle 增加 `--start`/`--poll`/`--finish`。Feishu `--start` 后台启动 `lark-cli config init --new` 并落盘日志与 PID，`--poll` 解析 creationUrl/appId 后保存配置并后台启动设备码轮询，`--finish` 检查授权后执行 `finishFeishuConnect`（`permissions` 步骤可重复 `--finish` 重试）；Meegle `--start` 后台启动 device poll，`--poll`/`--finish` 查询状态并落库。状态文件存于 `~/.opensider/connectors/state/*.json`（0600），不经过浏览器打开动作，便于 Agent 非阻塞调用；旧同步 `connect` 路径保持兼容。
- **飞书自动配置与品牌**：`feishu.go` 扩展 `FeishuRequiredScopes`（补充 `im:resource`、`im:chat.members:write_only`、`application:application:patch` 等）并新增用户文档/云盘/知识库只读 scopes；`feishu_setup.go` 通过 `lark-cli api`（bot 身份）依次尝试：上传内置 512px OpenSider logo 并 PATCH `application/v7/applications/:id/base`（zh_cn/en_us 名称 `OpenSider`，仅在自动新建应用时）、PATCH `.../ability` 开启 bot、PATCH `.../config` 写入 scopes/websocket 事件与 `card.action.trigger` 回调、POST `.../publish` 提交发布；全部 best-effort，失败写入 `warnings` 并继续用 `event consume --dry-run` 与 `auth scopes` 检查，未就绪时返回 `permissions` + `permissionLink` 由 Agent 打开权限页引导。手动渠道只执行能力/权限/事件配置，不改名称头像。
- **Agent 提示词与测试**：`prompt.go` 更新连接器 Skill，说明一键配置流程、新命令、凭据红线、分步 connect 用法及各连接器复用登录态路径；Go 单测使用 stub `gh`/`glab`/`lark-cli`/`meegle` 覆盖安全导入、分步状态与自动配置容错，两端同步。

## 飞书 Daemon 反应与 Agent 选择修复（2026-12-27 续）

- **表情时机**：`handleP2PMessage` 创建的 `main` 任务与群聊任务都标记 `UseReaction`，在入队前通过 `startTaskReaction` 异步调用 `AddReaction(..., "OnIt")`，并用任务级 `reactionDone` channel 同步结果；`processTask` 在收尾（含异常早退）通过 `removeTaskReaction` 等待并移除表情。`enqueueMainPrompt`（插件主会话）没有真实飞书消息 ID，不加表情。
- **Provider 同步与兜底**：Host 在 `connectAgent` 就绪前、`clientConfig` 收到变更时、daemon 连接循环同步时，把当前 provider 写入 `connectorClientConfig` 并推给 `feishu.mainConfig`（daemon 未启动时先缓存，连接后再 `feishu.sync`）；daemon 的 `syncMainConfig` 在 provider 变化时清空旧 provider 的 `MainModelID`/`MainACPSessionID`。`resolveAgentForChat` 读取 `~/.opensider/disabled-agents.json`，显式 provider 仅在未被禁用且可解析时使用；否则只遍历未禁用的 `detect.Profiles()` 兜底，若结果与请求 provider 不同则清空 modelId。`processTask` 仅在 ACP 会话归属 provider 与当前解析出的 agent 一致时复用旧 `acpSessionId`。

## 飞书主会话功能对齐实现（2026-12-27 续）

- **Journal 回退与上下文重建**：`state.go` 增加按消息 ID 截断 journal 的原子重写；`FeishuState` 增加 `MainNeedsContext`。Daemon 新增 IPC `feishu.mainRewind`：先撤销并等待当前主会话任务结束、丢弃主会话排队任务及表情，再从目标消息起截断 `feishu-main` journal，清空 `MainACPSessionID/MainACPSessionProvider`，并在仍有历史对话时标记 `MainNeedsContext`；下一次主会话任务会把保留的 User/Assistant 历史按 fork 上下文格式前置注入，随后清除标记。广播 `feishu.mainRewound` 事件让插件 UI 同步截断。
- **停止与运行态**：Daemon 为活动任务登记可取消 context，新增 IPC `feishu.mainCancel`；取消后 `finishTask` 写入「已停止本轮执行」；`feishu.busy` 事件在任务收尾后广播，插件收到 `busy=false` 时与常规 turn.end 一样结算本轮并 flush 队列/挂起的引导消息。主会话在运行中禁用原生 steer，统一走队列模式。
- **插件 UI 对齐**：`App.tsx` 不再因 `feishuMain` 跳过 `restoreCheckpointFromMessage`、`regenerateFromMessage`、`reviseFromMessage`、`forkFromMessage` 与 `onCancel`；主会话的检查点恢复/编辑/重发调用 `feishu.mainRewind` 后由 daemon 重建上下文（编辑/重发在 rewind 成功后重新发送消息），Fork 创建带历史上下文的普通会话，停止调用 `feishu.mainCancel`；主会话不支持重命名，SessionDrawer 不提供重命名入口，标题固定展示本地化默认名。Host 转发新增 `feishu.mainRewind` / `feishu.mainCancel` 命令并在 rewind 后推送最新 connectors state；`buildFeishuMainSession` 把 `feishu.mainRewound` 事件应用到本地消息列表。两端同步并补充 Go 测试。
- **无头执行只记录本轮输出**：`agentrun.Run` 的 `tailRecorder` 在 `session/load` / `session/new` 绑定阶段保持关闭，直到绑定完成、即将调用 `client.Prompt` 时才清空并启用；回放历史产生的 `agent_message_chunk` / `tool_call_update` 不透传给 UI，也不计入 `FinalText`，避免飞书每轮回复把旧助手消息一并返回或把历史过程重复显示到插件会话。
- **「在飞书中聊天」流程**：前端不再根据本地 bindings 快照提前短路打开 applink，而是统一调用 `feishu.createGroup`；daemon 按 `sessionId` 命中 `BindingBySession` 时复用已有群聊并返回其名称与 appLink，否则按会话显示名称创建群聊（≤60 字符）。成功后打开 appLink 并弹出通用 `NoticeDialog`（复用 `ModalShell`，页脚仅一个关闭按钮），正文用返回的群名填充 `{name}`；多语言文案走 i18n。
- **回复卡片无标题**：`card.go` 新增 `BuildReplyCard(markdown)`（`cardWith("", "blue", [markdown])`，Card 2.0 无 `header` 字段），`daemon_feishu.go` 的 `finishTask` 用它发送普通问答结果；`BuildMarkdownCard` 继续用于欢迎/通知等带标题卡片。
- **主会话聊天入口**：`App.tsx` 的 Header `feishuChat` 条件不再排除 `feishuMain`；`handleFeishuChat` 对主会话直接读取 `ConnectorsData.feishu.state.mainChatId` 并调用 `openExternalUrl` 打开 `applink.feishu.cn/client/chat/open?openChatId=...`，同时用 `feishuChatNotice` 的 `main` 类型弹出主会话提示（文案 `connectorsFeishuMainChatNoticeMessage`，`{name}` 取 daemon `botName`，缺省 `OpenSider`），说明在飞书消息列表中找到该应用与 Agent 聊天。普通会话仍走 `feishu.createGroup` 创建/复用群聊与群聊提示弹窗。
- **通知上下文注入**：`NotifyCronResult` 把写入 `feishu-main` journal 的通知消息标记为 `Source: "notification"`（ID 仍为 `cron-msg-*`）。`FeishuState` 增加 `MainLastNoticeID`。主会话 `processTask` 在复用已有 ACP 会话时，从 journal 中收集 `MainLastNoticeID` 之后的通知消息（旧版以 `cron-msg-` 前缀识别），按 6000 字符预算拼成 `[Task result notifications …]` 块前置到本轮 prompt；若本轮处于 `MainNeedsContext` 历史重建，则历史上下文已包含通知，不重复注入，仅记录最新通知 ID。只有主会话回合成功（`result.SessionID != "" && result.Err == nil`）才把 `MainLastNoticeID` 推进到快照中最新的通知 ID；失败/取消保留以便下次重试。

## Connector CLI Gatekeeper / quarantine fix (2026-12-27 continued)

- **Root cause**: Our auto-installed npm packages (`@lark-project/meegle`, `@larksuite/cli`) are created under the Chrome-launched Host quarantine chain, so their native Mach-O files carry `com.apple.quarantine` (`0081;…;Chrome;`). Meegle's `bin/meegle.js` wrapper spawns sibling `bin/meegle-darwin-arm64`, which is only linker-signed/adhoc and rejected by `spctl`; macOS blocks the exec with the "cannot verify / not opened" dialog, and `runMeegle(... "config init" ...)` hits its 20s timeout (or the dismissed prompt cancels the launch), surfacing `meegle config init --host timed out after 20s`. Feishu's npm-installed `lark-cli` binary has the same quarantine attribute even though it is Developer ID signed, so Feishu manual setup/auto-creation has the same risk. GitHub, GitLab, and Figma manual token forms do not launch a native CLI in Host; later wrapper execution of `gh` / `glab` can face the same issue if those binaries are quarantined.
- **Fix**: Add platform-specific `internal/connectors/binary_trust_darwin.go` / `binary_trust_other.go`. `resolveBinary` calls `prepareConnectorBinary(command, path)` before returning for official connector CLIs (`lark-cli`, `lark`, `meegle`, `gh`, `glab`). On macOS it resolves symlinks with `filepath.EvalSymlinks`, removes `com.apple.quarantine` from the real binary with `xattr -d` (best-effort), and for `meegle` also removes quarantine from sibling `meegle-*` native binaries in the same directory (e.g. `meegle-darwin-arm64`) because the Node wrapper spawns them; for `lark-cli` it also clears `../bin/lark-cli` because `@larksuite/cli`'s `scripts/run.js` wrapper spawns that native binary. Non-darwin platforms are a no-op. Binaries are not rewritten or re-signed (avoids modifying user CLIs and Apple Silicon signing issues). Cleanup happens on every resolution before execution, so existing installations are fixed without reinstall; `EnsureMeegleCLI` / `EnsureLarkCLI` resolve again after `npm install -g`, covering fresh installs too. Timeout/error handling stays unchanged.
- **Tests**: darwin-only `binary_trust_darwin_test.go` creates a fake `meegle` symlink plus sibling `meegle-darwin-arm64` and `lark-cli` files with `com.apple.quarantine`, runs `resolveBinary`, and asserts quarantine is removed from the target and sibling; non-darwin builds use the no-op stub.

## Connector site pre-collection and switch visual parity (2026-12-27 continued)

- **Site helpers**: Add `packages/extension/src/sidepanel/connector-site.ts` with `connectorSiteField(id)` (`gitlab` → `baseUrl`, `meegle` → `host`, others → `undefined`), `normalizeGitLabBaseUrl` (prefix `https://` when missing, allow only `http(s)`, reject credentials, trim trailing slashes and query/hash) and `normalizeMeegleHost` (accept plain host or URL, strip scheme/trailing slash, reject paths/queries/credentials, return `url.host`). These mirror Go `validateBaseURL` / `validateHost`; validation errors reuse existing `connectorsErrBaseUrlInvalid` / `connectorsErrHostInvalid` copy.
- **UI collection**: `ConnectorsPage` adds a `ConnectorSiteDialog` (inside `ModalShell`) opened when the list-card "One-click connect" action targets GitLab or Meegle. It renders the existing site label (`connectorsBaseUrlLabel` / `connectorsMeegleHostLabel`) and placeholder (`https://gitlab.com` / `project.feishu.cn`), starts empty for unconfigured GitLab and prefilled for Meegle/configured values, normalizes on submit, saves `{ config: { baseUrl|host } }` through `onCommand("save")`, then calls `onAgentSetup` with the saved site option. `TokenDetail` for unconfigured GitLab starts with an empty `baseUrl`, validates/normalizes in both manual Save and Agent setup (pre-saving `baseUrl` before opening the Agent session); `MeegleDetail` validates/normalizes `host` for manual `meegle.start` and Agent setup (pre-saving `host`). Other built-ins keep their existing setup action; GitHub remains `github.com` only.
- **Agent setup prompt**: `connector-setup.ts` derives the GitLab host from the collected `baseUrl`; for non-`gitlab.com` sites it appends `--hostname <host>` to both `connectors import-auth gitlab` and `connectors import-clipboard gitlab --key token`, and uses the collected `baseUrl` for browser and verification URLs. Meegle continues using `options.host` in `connectors connect meegle --host <host> --start`.
- **Switch style**: The connector list switch (`ConnectorsPage`) remains the visual reference: track `border-[var(--brass)] bg-[var(--brass)]` when on and `border-[var(--line)] bg-[var(--panel-2)]` when off; knob `bg-white shadow` moving between `left-0.5` and `left-[1.15rem]`. Apply the same classes to `AutomationSwitch` and the Agents page switch while keeping their labels, click handlers, tooltips and disabled states.

## Feishu message push and Agent session CRUD (2026-12-27 continued)

- **Feishu push IPC**: Add daemon `feishu.pushMessage` (`internal/connectors/daemon.go`, helper near `createGroup` in `daemon_feishu.go`) accepting `{ sessionId, markdown }`. It requires an enabled/configured Feishu connector, resolves target chat ID from `state.MainChatID` for `feishu-main` or `BindingBySession(state, sessionId)` for regular sessions, and sends `BuildReplyCard(markdown)` via `SendCard` (no journal mutation, so UI history is not duplicated). Host `internal/host/connectors.go` forwards it with a 40s daemon timeout.
- **Message action button**: `ChatPane` / `MessageThread` / `MessageFrame` gain `canPushFeishu` plus `onPushFeishu(messageId, markdown): Promise<boolean>` (excluded from `sameMessageFrame` callback comparison; `canPushFeishu` included). The button renders before Copy using existing `FeishuIcon`, uses a local pushing/pushed state (Feishu icon / Check) and disables for empty markdown or in-flight push. `App.tsx` computes `canPushFeishu` from enabled Feishu plus `mainChatId` (main session) or `selectedBinding` (regular), and calls `connectorCommand("feishu.pushMessage", { sessionId, markdown })`; errors reuse the ChatPane notice bar with localized prefix copy.
- **Session control channel**: Add `internal/sessionctl` (both repos) with command/result JSON files under `paths.SessionControlRoot()` (`session-commands/`, `session-results/`; env override `OPENSIDER_SESSION_CONTROL_DIR` set by Host in ACP launch env). CLI subcommand `sessions list|get|create|update|delete` writes a command JSON, polls for result JSON and prints it. Host starts a lightweight polling watcher on startup, relays `sessions.command` HostToExt to the panel, waits for `sessions.commandResult`, and writes the result file; timeout/no response returns `{ok:false,error}`. `paths.SessionControlRoot` is per-workspace in VS Code (`WorkspaceStateDir()` or `SidebarHome()` fallback) and `SidebarHome()` in browser.
- **Panel CRUD handler**: `protocol.ts` adds `sessions.command` / `sessions.commandResult` (and `feishu.pushMessage` remains a connector command). `App.tsx` installs a ref-backed handler invoked from `handleHost`, rejects `feishu-main` for update/delete, returns list/get metadata (list excludes main; get includes text parts when hydrated), creates a new `emptySession` inserted at top of regular sessions without selecting it, updates title via `renameSession`-equivalent metadata (`titleManual: true`), deletes via existing `deleteSession` cleanup (cancel running turn, release control, unbind Feishu, queues, title jobs), and optionally calls `feishu.createGroup` for create (default on when Feishu enabled, `--no-feishu-group` to skip), adding the returned binding to in-memory connectors state immediately. All mutations update `sessionsRef.current`/`connectorsDataRef.current` synchronously before replying so back-to-back commands see fresh state.
- **Agent context and CLI docs**: Host injects an English `## OpenSider sessions` preamble via a lightweight summary read of `ui-state` (regular sessions only, bounded list with id/title/updatedAt/message count/Feishu group name) plus CLI usage/default semantics. `IdentityPrompt` adds regular-session management capability in zh/en. CLI help/errors are concise English JSON-compatible messages.

## Feishu quoted replies and push icon styling (2026-12-28 continued)

- **Feishu icon states**: `FeishuIcon` gains a `mono` prop that renders all paths with `currentColor`. The message action button in `ChatPane` renders a muted monochrome icon by default and overlays the colored Feishu mark on `group-hover/push`, keeping the pushed Check state and tooltip unchanged.
- **Quoted reply sending**: `feishu.go` adds `SendReplyCard(profile, messageID, card, idempotencyKey)` invoking `lark-cli im +messages-reply --as bot --msg-type interactive --content <card> --message-id <id>` (idempotency key truncated to 50 chars like `SendCard`). `chatTask` adds `ReplyToMessage`, set true for tasks created from incoming Feishu p2p/group message events and false for `enqueueMainPrompt` from the panel UI. `finishTask` sends the final reply card via `SendReplyCard` when the flag is set and falls back to `SendCard` if the reply call fails, so replies are never lost.
- **Tests**: update the Lark stub to handle `+messages-reply` and assert incoming Feishu tasks use the reply endpoint with the original `om_` message ID while panel-originated main prompts still use `+messages-send`.

## Chat-in-Feishu footer pill (2026-12-28 continued)

- **Component move**: remove `feishuChat` from `Header`; add a `FeishuChatButton` component matching the footer pills (`h-7`, `rounded-full`, `text-[11px]`, `hover:bg-[var(--hover)]`, `useRipple`, `COMPOSER_ICON_PX` FeishuIcon, `text-[var(--brass)]` when active otherwise muted). `ChatPane` renders it after the mode/permission/send-mode controls in the footer left group and passes `iconOnly` so the text hidden state matches the other pills; `title`/`aria-label` carry the label for the collapsed tooltip.
- **Per-session action state**: replace the single global `feishuCreating` boolean with a per-session `Set` (ref-backed for immediate guards plus state for render). `handleFeishuChat(sessionId)` resolves the session from `sessionsRef`, captures its title/binding/provider/model/acp id before awaiting `feishu.createGroup`, marks busy only for that session, and opens/notices using the captured group result, so switching sessions during an in-flight request cannot target or mark the newly selected session. App passes `busy: creatingIds.has(selected.id)`, `active` from current selected binding/mainChatId, and `onChat` using `selectedIdRef.current`.

## Push icon brightness and spinner state (2026-12-28 continued)

- The message action push button's monochrome `FeishuIcon` uses `brightness-150` in the default state to compensate for its filled-block optical weight; the colored hover overlay remains unchanged.
- While `pushing` is true, the button renders `LoaderCircle` with `animate-spin` instead of the pulsing Feishu mark; the button's disabled opacity only applies to the empty-markdown case so the spinner stays clearly visible during the request.

## Group welcome stays Feishu-only (2026-12-28 continued)

- `createGroup` stops calling `appendJournalMessage` for the group welcome card (the card is still sent via `SendCard` to the new Feishu group). Add a `feishu-welcome.ts` helper identifying group welcome IDs (`welcome-*` except `welcome-main`); `persist.hydrateSession` filters them from persisted/restored sessions and `App.journalMessageToChat` skips them from `connectors.state`/daemon journal merges, so both new and existing group welcome rows disappear from the OpenSider UI. Update the daemon integration test to assert no group welcome is journaled.

## Feishu group owner on creation (2026-12-28 continued)

- `CreateChat` passes `--owner <owner open_id>` together with `--users <owner open_id>` while keeping `--set-bot-manager`; Feishu's `POST /open-apis/im/v1/chats` then creates the group with the authorized user as `owner_id` and the bot as manager. Update the daemon integration test to assert the create command includes both flags. Existing bindings are reused unchanged.

## Other-user access toggle and Feishu group card layout (2026-12-28 continued)

- `FeishuBinding` adds `respondToOthers` (Go + TS shared type), default false; daemon IPC `feishu.respondToOthers` updates and broadcasts the binding, Host forwards it like `feishu.respondToAll`. In `handleGroupMessage`, resolve owner open_id/name from connector config then Feishu state; if `senderID` is another user and `respondToOthers` is false, return before task enqueue/reaction (when the message explicitly mentions the bot, send the plain-text denial with owner name, fallback `管理员`); owner/unknown-owner/empty-sender remain allowed. Add Go tests for the access rule and denial text plus an integration test asserting the denial is sent and no task is queued.
- Connectors page renders both checkboxes before their labels and uses `justify-end` for the open/unbind action row; new i18n key `connectorsRespondToOthers` (`是否响应其他用户` / `Respond to other users`); fallback binding in `App.tsx` sets `respondToOthers: false`.

## Standalone Feishu groups page and member count icon (2026-12-28 continued)

- Add `feishuGroups` to `MainTab`/`isMainTab`; `NavRail` appends a divider and a full-color `FeishuIcon` entry after Settings (label `connectorsGroups`); `Header` titles the tab with `connectorsGroups` and `App` renders `FeishuGroupsPage` with shared `connectorsData`, `connectorCommand`, and `openExternalUrl`, refreshing groups when the tab opens.
- New `FeishuGroupsPage` reuses connectors list layout (`max-w-[38rem]`, top `Search` filter + refresh button, `OverlayScrollArea`, `rounded-xl border bg-[var(--panel)]` cards) and owns the Feishu group controls (two response checkboxes + open/unbind buttons); remove the group management block from `FeishuDetail`. Group card member count shows `Users` lucide icon at 11px before the 10.5px count (human member count, excluding bots). Update `connectorsRespondToAll` copy to `是否响应 @所有人` / `Respond to @all`.
- NavRail divider spacing: `my-0.5` -> `my-1` (4px vertical margin, double the previous 2px).

## New-session empty state centering (2026-12-28 continued)

- In `ChatPane`, omit the thread viewport when `messages.length === 0` and turn the bottom composer wrapper into a `flex-1` scroll container with an inner `my-auto w-full` block; render the greeting `<p>` above the existing composer stack so the greeting, input, and footer actions stay together vertically centered. Keep the shared composer JSX for both states, guard `awayFromBottom` to non-empty threads, remove the empty logo (`logoUrl` import), and update `emptyHint` to `今天一起做点什么？` / `What shall we build today?`.

## Placeholder quick-command hint (2026-12-28 continued)

- Append `输入#使用快捷指令` / `Type # to use a quick command` to the `placeholder` i18n entries in both locales, matching the existing `@` and `/` hint style.

## Header title row-centered (2026-12-28 continued)

- `Header` uses an absolute-centered title overlay over a flex row of left/right control groups; measure both groups via refs + `ResizeObserver`, set symmetric inline padding to `max(leftWidth, rightWidth) + 24px` so the title stays truly centered with ≥24px clearance and ellipsizes via `min-w-0 truncate`.
- Empty-state greeting spacing: `mb-4` -> `mb-6` (16px -> 24px) above the centered composer.
- Header title overlay expands to viewport bounds using measured horizontal overflow (including the right NavRail), with symmetric padding derived from side control widths + overflow + 24px so the title centers on the full window/viewport rather than the header row alone.

## Nav rail two-tone icons (2026-12-28 continued)

- Add `nav-icons.tsx` with six iconfont SVG components: sessions `#45168322`, crons `#45168326`, quicks `#45168360`, connectors `#45168717`, agent `#45168739`, settings `#45168372`. Drop the `#D8D8D8` transparent boundary rects; paint primary paths with `currentColor` and accent paths with `var(--brass)` so light/dark themes and active states stay legible.
- `NavRail` switches `ITEMS` icon type from `LucideIcon` to a local SVG component typed with `size`/`className`, keeping 18px sizing, active background/text color, unread dots, tooltips, aria attributes, the divider and full-color `FeishuIcon` entry unchanged.

## Nav rail two-tone icon optical sizing (2026-12-28 continued)

- The iconfont set draws its artwork at ~65% of the 1024 viewBox (181–843), so rendering at 18px yielded ~12px visible glyphs versus the full-bleed 18px Feishu mark. Bump the NavRail lucide-replacement icons to 28px inside the unchanged 36px buttons so the visible glyph is ~18px and optically matches the Feishu entry; keep stroke weight close to lucide's 1.75px.

## Group settings page copy (2026-12-28 continued)

- Update the shared `connectorsGroups` i18n entry from `飞书群聊` / `Feishu group chats` to `群聊设置` / `Group chat settings`. Both `Header` (page title) and the `FeishuIcon` `NavRail` entry (tooltip/aria label) consume this key, so no component changes are needed.

## Compact Feishu footer button label (2026-12-28 continued)

- Update the Chinese `connectorsOpenInFeishu` i18n value from `在飞书中聊天` to `飞书聊天`; `App.tsx` passes this key to `ChatPane`'s footer `feishuChat.label`, so only the footer pill text changes while its icon-only narrow behavior, tooltip and other Feishu copy keys remain untouched.

## Feishu operations stay on wrapped lark-cli (2026-12-28 continued)

- Rewrite the `IDFeishu` branch in `internal/connectors/prompt.go`: require every Feishu operation to run through `connectors run feishu -- lark-cli ...` (shortcuts > typed commands > `lark-cli api`), explicitly forbid curl/raw OpenAPI and `connectors request feishu` while lark-cli is available, require inspecting `lark-cli --help` / `skills` / `schema` before claiming unsupported, list common IM shortcuts, document user-confirmed group dissolve via `lark-cli api DELETE /open-apis/im/v1/chats/<chat_id> --as bot`, and remove the Feishu REST fallback line. The text is injected through `PromptPreamble` (host/daemon/automation) and `WorkspaceAppendix`.
- Add a Go unit test enabling Feishu and asserting the skill contains the CLI-only policy, capability-discovery rule, group dissolve command, and no `connectors request feishu` fallback; mirror both repos.

## Dissolve Feishu group from chat settings (2026-12-28 continued)

- `internal/connectors/feishu.go` adds `DissolveChat(profile, chatID)` invoking `lark-cli api DELETE /open-apis/im/v1/chats/<chat_id> --as bot` via `runLark`, treating non-zero JSON `code`/`ok:false` as an error.
- Daemon IPC adds `feishu.dissolve` (`chatId`, `sessionId`): locate binding in `FeishuState`, resolve profile via `feishuConnector()`, call `DissolveChat` first; only on success remove the binding, save state, clear journal for `bridge` bindings and broadcast `feishu.binding.removed`. Failures return an error without touching state. Host forwards `feishu.dissolve` to the daemon and sends updated connector state/action result; no local-only unbind fallback.
- `FeishuGroupsPage` replaces the `Unplug` button with `Trash2` + `connectorsDissolveGroup`, tracks confirm target + anchor ref and in-flight chat id, renders `ConfirmPopover` like `SessionDrawer`, and calls `feishu.dissolve` on confirm; disable/show spinner during the request. Add i18n keys `connectorsDissolveGroup`, `connectorsDissolveConfirmTitle`, `connectorsDissolveConfirmDetail`, `connectorsDissolveFailed` (en/zh), remove `connectorsUnbind`, and map `feishu.dissolve` failures to the new fallback in `App.tsx`.
- Tests: extend the stub `lark-cli` with a fail switch for chat delete; add daemon IPC integration tests asserting success logs the DELETE command, removes the binding and failure keeps it.

## Discover all bot group chats and add owner as manager (2026-12-28 continued)

- `FeishuBinding` adds `canDissolve` (bool, omitempty) and documents origin `external`; shared TS `FeishuBinding` mirrors it. `internal/connectors/daemon_feishu.go` `syncGroups` iterates all `ChatList(profile)` chats: creates discovered bindings for chats not in state with synthetic session id `feishu-group-<chatID>`, origin `external`, empty response toggles, refreshed member counts; updates names on change; sets `canDissolve = origin is session|bridge || (botOpenID != "" && chat.OwnerID == botOpenID)`; removes chat-disappeared bindings and broadcasts the full bindings list.
- Group messages/toggles work for discovered bindings because `handleGroupMessage` and `updateFeishuBinding` use `BindingByChat`/synthetic session id; no real OpenSider session is created, and `clearSession` stays limited to `origin == bridge`.
- `feishu.go`: `CreateChat` no longer passes `--owner` (so bot remains group owner) while still inviting the authorized app owner via `--users`; add `AddChatManager(profile, chatID, ownerOpenID)` calling `lark-cli im chat.managers add_managers --as bot --chat-id ... --member-id-type open_id --data '{"manager_ids":["..."]}'` and invoke it best-effort after group creation (log failures, keep binding). `FeishuRequiredScopes` adds `im:chat.managers:write_only`, `im:chat:operate_as_owner`, and `im:chat:delete`. Extend `DissolveChat`/response validation helper if needed.
- `FeishuGroupsPage` renders the dissolve button (and inline confirm) only for bindings with `canDissolve === true`; other cards keep open-in-Feishu + both response toggles.
- Tests: extend stub `lark-cli` for chat-list; add `syncGroups` test covering session-created, bot-owned external and user-owned external chats with expected `canDissolve` flags; assert group creation logs manager addition for `ou_owner` and does not pass `--owner`; run Go tests + both extension builds.

## External Feishu chats create UI sessions and label senders (2026-12-28 continued)

- `FeishuBinding` adds `humanNames` (member open_id → display name); `refreshBindingMembersLocked`, `createGroup` and external discovery populate it; `newExternalFeishuBinding(chatID, chat, bot)` centralizes synthetic `feishu-group-<chatID>` external binding creation (`origin: external`, `multiUserNotified: true`, `canDissolve` only if bot owns the chat).
- `daemon_feishu.go`: `ensureExternalBinding(profile, state, chatID, bot)` creates an external binding on demand when a group message arrives for an unknown chat (best-effort `GetChatInfo` for name/owner/mode, reject `p2p`, refresh members, persist and broadcast `feishu.binding`). For external bindings `handleGroupMessage` resolves the sender display name from `humanNames` (refresh members on miss, fallback to owner name / sender id) and writes it to `task.SenderName`; `runTask` persists `sender` in the user journal event and broadcasts it in `feishu.message`.
- Shared protocol types add `FeishuBinding.humanNames`; UI `ChatMessage`/`StoredMessage` add `sender`. `App.tsx` `journalMessageToChat(event, includeSender)` keeps `sender` only for external group sessions (`feishu-group-*` or external binding), and `handleConnectorsState` / `appendFeishuJournalMessage` create a session from journal/user messages when an external chat has history but no UI session (title from binding name, fallback chat id), while existing session/bridge/main sessions keep current behavior. `feishu.binding(s)` events refresh titles of external sessions when the group name resolves.
- `ChatPane` passes `message.sender` as `prefix` to `UserRichText`, which renders `<span>{prefix}:</span>` before the message body; only external group messages carry `sender`.

## Navigation rail quick and connector icon replacements (2026-12-28 continued)

- `nav-icons.tsx`: replace `QuicksNavIcon` with iconfont `#45168319` (`基础图标-极速`, lightning) and `ConnectorsNavIcon` with `#45168744` (`设备与通讯-链接`, connected hub/nodes), both from the same repo 264199 two-tone line set as the other rail icons.
- Recolor the primary path to `currentColor` and accent path to `var(--brass)` (the lightning icon has only a primary path), drop the transparent boundary rects, and keep 28px rendering inside the 36px rail buttons so glyph coverage matches the existing icons.

## Spin the Feishu chat button icon while pending (2026-12-28 continued)

- `FeishuChatButton` keeps rendering `FeishuIcon` and adds `animate-spin` to it while `busy` is true (group creation/binding pending); the button stays disabled with its existing opacity and layout unchanged.

## Inject current Feishu group context into group prompts (2026-12-28 continued)

- `daemon_feishu.go` adds `feishuGroupPromptContext(task, binding)` and prepends it to group task prompts in `processTask`: `[Current Feishu group chat]` with `chat_id`, `chat_name` (`task.ChatName` with `binding.Name` fallback), and a rule that references such as "this group"/"当前群"/"这个群"/"本群" mean this chat and should use its `chat_id` directly without listing unrelated groups unless the user names one.
- `prompt.go` Feishu connector skill adds the same current-chat rule so actions like dissolve/rename/members operate on the supplied current `chat_id` instead of enumerating all bound sessions.
- Tests cover the group context helper (group/main/empty), binding-name fallback, and the Feishu skill wording.

## Replace connectors nav icon with puzzle piece (2026-12-28 continued)

- `nav-icons.tsx`: update `ConnectorsNavIcon` to iconfont `#45168373` (`基础图标-拼图`), with primary path `currentColor` and accent `var(--brass)`; replace the `#45168744` node-network icon that users found too abstract to recognize as connectors, keeping 28px rendering and the existing rail button layout.

## Restore plug icon for connectors nav entry (2026-12-28 continued)

- `nav-icons.tsx`: restore `ConnectorsNavIcon` to iconfont `#45168717` (`设备与通讯-插头`) after both the node-network and puzzle icons proved insufficiently recognizable for connectors; keep primary `currentColor` and accent `var(--brass)` and 28px rendering.

## Tilt connectors plug icon diagonally (2026-12-28 continued)

- `nav-icons.tsx`: redraw `ConnectorsNavIcon` from lucide `plug`, tilted 45 degrees from lower-left cord to upper-right prongs, with `currentColor` body/cord and `var(--brass)` seam + cord-collar strokes, keeping 28px rendering and the two-tone palette. The group-chat settings rail entry uses a two-tone `GroupChatsNavIcon` modeled on lucide `messages-square` and sits directly above Settings without a divider. Center and scale both lucide path sets to the same ~18px visual bounds and ~1.75px main stroke as the other rail icons instead of letting their 24-unit artwork fill the 1024 viewBox.

## Preserve and repair Feishu session group bindings (2026-12-28 continued)

- Root cause: `createGroup` and other Feishu state mutations wrote the whole state without the `groupMu` used by `syncGroups`, and `syncGroups` removed bindings missing from a temporarily stale `ChatList`; a session-created group could be replaced by an `external` synthetic binding (`feishu-group-<chatId>`), so the UI lost `selectedBinding` and hid the push-to-Feishu and dissolve actions.
- Serialize Feishu state mutations (`createGroup`, `handleP2PMessage`, `syncMainConfig`, `unbind`, `dissolveGroup`, `updateFeishuBinding`, `updateChatSessionID`, main task state updates) with `groupMu`; keep bindings whose `CreatedAt` is within a 2-minute grace window when missing from `ChatList`.
- Add `repairExternalBindingsLocked`: scan session journals' `binding` events and migrate an external synthetic binding back to the journal's real session ID/origin session (`canDissolve=true`, backfill provider/model/ACP metadata); run on Feishu reload and in every `syncGroups`. Tests cover repair, metadata preservation, fresh-binding retention and stale removal.

## Feishu empty copy, model picker icon, and permission detail punctuation (2026-12-28 continued)

- `packages/extension/src/sidepanel/i18n.ts`: update `connectorsNoGroups` zh copy to point at the composer's 「飞书聊天」 action and align the English copy with `connectorsOpenInFeishu` ("Chat in Feishu").
- `packages/extension/src/sidepanel/components/ChatPane.tsx`: replace the model selector button's lucide `Cpu` icon with `BrainCircuit` and remove the unused `Cpu` import.
- `internal/sysperm/platform_*.go`: strip trailing `。`/`.` from every permission row `Detail` string (granted/needs-action, zh/en, all platforms); keep `Report.Note` wording and punctuation unchanged.

## Show the Feishu groups rail entry only when Feishu is connected (2026-12-28 continued)

- `NavRail.tsx`: accept `showFeishuGroups` and conditionally render the divider and Feishu groups button only when true; when hidden they take no layout space.
- `App.tsx`: derive `feishuGroupsAvailable = Boolean(connectorsData?.feishu.enabled)` from the same host flag used by the composer's Feishu chat button, pass it to `NavRail`, guard the `FeishuGroupsPage` render, and add an effect that redirects `activeTab === "feishuGroups"` to `"connectors"` once connector state resolves with Feishu disabled/unconfigured.

## Sync Feishu connection state and main-session model config (2026-12-28 continued)

- Root cause: built-in connector setup runs in a separate Agent session through CLI (`connectors connect feishu --finish`), so the running browser host never receives an onboarding completion push; and `connectorDaemonLoop` could connect to a freshly started daemon before `restartFeishu()` set `feishuEnabled`/`profile`, causing `feishu.sync` to silently skip `syncMainConfig`. The main session then fell back to OpenCode's default `opencode/big-pickle` model, which hits the free-usage limit and leaves OpenCode ACP hanging without a prompt response.
- `internal/connectors/daemon.go`: `feishu.sync` always calls `syncMainConfig` with the provided owner/provider/model/cwd fields regardless of whether startup `restartFeishu` has finished yet.
- `internal/host/connectors.go`: after `connectorDaemonLoop` connects/reconnects and sends `feishu.sync`/`status`, call `sendConnectorsState()` so UIs refresh `feishu.enabled`/`views` even for out-of-process CLI/Agent setup; `afterFeishuChanged()` re-sends cached client provider/model/cwd after `feishu.reload` so UI-driven setup also captures the current selection.

## Avoid archived sessions when falling back selection (2026-12-28 continued)

- Root cause: toggling the Feishu connector off removes the virtual `feishu-main` session; when it was selected, `handleConnectorsState` fell back to `list[0]`. Archived sessions keep only metadata in panel state while their bodies live in `sessions/<id>.json` (`messages: []`, `archivedAt` set), so that fallback could select an archived session and `ChatPane` rendered the empty-chat hint (`messages.length === 0`) until the row was clicked to restore.
- Add `session-selection.ts` (`pickSelectableSessionId`) to choose a preferred or fallback session that is not archived.
- `App.tsx`: use the helper in `applyLoaded`, the Feishu-off fallback, Feishu binding removal fallback, and session deletion; create an empty session when only archived rows remain; guard the `selected` memo and reconcile `selectedId` via an effect so a stale archived selection cannot leave `ChatPane` empty.

## Detach Feishu group binding as external on session deletion (2026-12-28 continued)

- Root cause: `deleteSession` called `feishu.unbind`, which removed the binding and only cleared journals for `origin == bridge`; the next `syncGroups` rediscovered the still-existing chat as an external binding and `repairExternalBindingsLocked` then reattached it to the deleted session from the leftover journal. Re-discovering the chat also reset `respondToAll` / `respondToOthers`.
- Add `connectors.DetachBindingFromSession`: convert the binding in place to `origin="external"` and `sessionId="feishu-group-<chatId>"`, preserve group metadata and `RespondToAll` / `RespondToOthers`, clear session-specific routing fields (`cwd`, `providerId`, `modelId`, `acpSessionId`, `acpSessionProvider`), and keep the binding rather than removing it.
- Daemon `feishu.unbind` uses the helper, saves state, clears the old session journal, and broadcasts `feishu.binding` (detached) instead of `feishu.binding.removed`; host fallback applies the same helper/state/journal cleanup and returns the detached binding.
- UI: add `feishu-detach.ts` (`detachFeishuBinding`) and use it in `deleteSession` so the optimistic local `connectorsData` keeps the group card as an external binding with its response toggles intact.
- Tests cover session-bound and existing external bindings: conversion preserves response config, clears session routing fields/journal, and `repairExternalBindingsLocked` no longer reattaches the detached group to the deleted session.
- Follow-up for orphan journal resurrection: `deleteSession` sends `feishu.unbind` for `feishu-group-*` even when no local binding exists; daemon `unbind` and Host fallback clear the supplied `sessionId` journal when no binding is found; Host `sendConnectorsState` skips unreferenced `feishu-group-*` journals in the generic journal loop; panel `handleConnectorsState`/`appendFeishuJournalMessage` filter journal messages at or before the tombstone time so only newer events can recreate an external group session.

## Feishu chat button spinner and remove success notice dialog (2026-12-28 continued)

- `FeishuChatButton.tsx` imports lucide `LoaderCircle` and renders it with `size={COMPOSER_ICON_PX}`, `shrink-0`, and `animate-spin` while `busy` is true; the colored `FeishuIcon` renders only when idle. The button stays disabled with the same opacity/layout.
- `App.tsx` removes the `feishuChatNotice` state, the `NoticeDialog` render, and the now-unused notice i18n keys; `handleFeishuChat` opens the Feishu applink directly for main-session direct chat, group creation/reuse success, and the existing-binding fallback on create failure. No success modal is shown; creation failures without an existing binding still call `setError`.
- Delete the unused `NoticeDialog.tsx` component and remove `connectorsFeishuChatNoticeTitle` / `connectorsFeishuChatNoticeMessage` / `connectorsFeishuMainChatNoticeMessage` / `connectorsFeishuChatNoticeClose` from both locales.
- Tests: build and typecheck both extensions; existing tests for i18n/Feishu remain green.

## Use the official GitLab Tanuki logo for the connector icon (2026-12-28 continued)

- `brand-icons.tsx`: replace `GitLabIcon`'s single-path mark with the official four-path Tanuki SVG (`viewBox="0 0 25 24"`, colors `#E24329` / `#FC6D26` / `#FCA326`), preserving the `size`, `className`, `style`, `aria-hidden`, and `focusable` props and the existing square `size` rendering footprint.

