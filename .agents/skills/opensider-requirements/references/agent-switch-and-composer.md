## 会话级 Agent / LLM / effort 实时切换与下一轮生效（2026-12-28 续）

- **每个会话独立使用 Agent**：普通会话、飞书主会话、飞书群绑定会话都可拥有独立的 Agent / 模型 / effort 配置；切换当前会话的 Agent 不影响其他正在运行或空闲的会话。
- **UI 立即更新，当前轮不受影响**：无论是 UI 控件直接切换，还是用户用自然语言让 Agent 切换，UI 状态都实时切换显示；当前正在执行的轮次继续使用切换前的 Agent / 模型 / effort，不中断、不改写标签、不影响停止/取消目标，新配置只在后续轮次生效。
- **自然语言切换**：Agent 可通过新增的会话配置 CLI 查看和请求切换当前会话的 Agent / 模型 / effort；请求成功后 Agent 简短告知用户变更内容与「下一轮生效」，不声称当前轮已使用新配置。
- **非阻塞切换**：移除运行中切换 Agent 的阻断确认弹窗与「中断所有轮次」逻辑；直接切换始终非阻塞，按最新一次用户操作生效，若目标配置连接/校验失败则保留或回滚到之前可用配置并给出错误。
- **飞书会话切换在 daemon 完成**：飞书主会话与群绑定任务的 Agent 切换由连接器 daemon 自己监听/持久化，浏览器或 VS Code 关闭也能继续生效；面板重连后从 daemon 持久化状态回填 UI。
- **后台连续性**：飞书连接器启用并配置后，其独立 OS 服务（浏览器 `com.opensider.connectors` / VS Code `com.opensider.vscode.connectors`）在插件进程关闭后继续消费飞书事件、执行任务并发送结果；Agent 自然语言切换通过 daemon 自己的控制通道处理，不依赖 Host/panel。

## 任务详情页分栏拖拽（2026-12-28 续）

- **可拖拽分栏**：任务详情页左侧执行记录列表与右侧执行结果区域之间的分栏线支持鼠标拖拽调整宽度，并持久化用户选择的宽度。
- **边界合理**：左侧列表最小宽度约 140px，右侧结果区域最小宽度约 200px；窄面板下按容器宽度约束，保证两栏都可用。
- **交互反馈**：hover 分栏线时线条高亮，拖拽时加粗并高亮，释放后恢复常驻/悬停样式；拖拽时设置列宽调整光标并禁止选中文本，风格与会话侧栏宽度拖拽一致。支持键盘方向键调整与无障碍分隔条语义。

## 多会话并发使用不同 Agent 的隔离修复（2026-12-29 续）

- **并行运行互不中断**：两个会话绑定不同 Agent 时可以同时执行任务；连接、切换或回放其中一个 Agent 的会话不得中断、清空或误判另一个正在运行的会话及其后台回放/保活状态，宿主进程真正退出时才按会话结束运行态。
- **目录与配置按 provider 隔离**：新会话/会话重载时检查并刷新目标 provider 自己的模型目录与 fallback，不使用当前选中 provider 的目录或 pending 状态；每个会话的 desired 配置独立持久化，宿主并发读写不丢配置。
- **UI 按会话路由实时状态**：上下文用量环、工具/重放标签的 provider/model 以及流式/结束事件按会话和该轮绑定路由，后台会话更新不污染当前选中会话；刷新页面时按快照中的 provider 恢复运行中轮次的绑定。
- **验证**：新增宿主并发测试，两个不同 Agent 的会话同时提示并互相验证模型/effort/prompt 只到达各自运行时；保留既有单会话行为。

## 定时任务飞书推送标题与执行信息（2026-12-29 续）

- **标题表情前缀**：定时任务结果飞书卡片标题不再使用「定时任务：」文字前缀，改为 `⏰ <任务名>`。
- **结构化头部**：正文头部用固定四行展示执行周期、本次开始时间、本次耗时与执行状态，下方再展示结论/错误正文与「打开 OpenSider 查看完整结果。」。
- **执行周期可读化**：常见 cron 用自然语言描述（如 `每天 09:00`、`每隔 15 分钟`、`每周一至周五 08:00`、`每月 15 日 10:05`），一次性任务显示 `仅一次 · YYYY-MM-DD HH:mm`，复杂表达式回退原始 cron；开始时间按本地时间 `YYYY-MM-DD HH:mm:ss`，耗时 1 分钟内保留 1 位小数秒、更长时用分/秒或小时/分/秒。

## Hermes 切换卡在 2/6 拉起阶段修复（2026-12-29 续）

- **连接 Hermes 不再长时间卡在拉起阶段**：本机 Hermes ACP 本身可在约 2 秒内完成 initialize（1.1.2，仅本地插件加载），卡顿来自 OpenSider 在拉起前同步遍历整个 `~/.hermes`（工具、历史环境、uv 缓存等约 29 万文件/11GB）并逐个 `codesign`/`xattr` 原生模块。
- **快速且仍保留 Gatekeeper 防护**：启动前只扫描当前活动 Hermes 环境、必要工具与 uv 缓存中的原生模块；已信任文件按路径+大小+mtime 持久缓存，未变化时不再重复调用 `codesign`/`xattr`；并发签名与收集，使首次连接在数秒内、后续连接更快完成，连接进度能正常进入握手阶段。
- **取消与失败安全**：缓存指纹不匹配（Hermes 更新/文件变更）时重新信任；写入采用临时文件+rename，目录不存在时不影响连接。

## Composer popup stacking

- Composer menus must appear above both pinned and overlay session lists. Closing a menu restores the normal composer/list stacking without changing copy or interaction.

## Native Feishu quote and custom connector emoji

- UI-origin Feishu replies use a native Markdown quote with the blue user-message prefix and no simulated column or extra padding. Multiline user text stays quoted.
- Custom connectors use selectable emoji icons, defaulting to 🔌. Creation and editing expose an Icon / 图标 selector with 🔌, 🧩, 🛠️, ⚙️, 🤖, 📡, 🌐, 📦, 🗂️, 💡; built-in icons remain unchanged and legacy custom icons fall back to 🔌.

## Run-history divider hover width

- Hover and keyboard focus highlight the divider while keeping its width at 1px. Only active pointer dragging thickens it; release restores 1px.

## Feishu interactive cards synchronized with panel

- Main and group daemon tasks expose permission, question, and plan requests in both Feishu and the panel. One successful response settles the request exactly once and marks the other card operated; expired/cancelled requests cannot be revived.
- Reopening the panel retrieves daemon interaction snapshots, including recent resolved states, scoped by local session. Ordinary Host interactions keep their existing route and must not collide with daemon IDs or silently auto-authorize daemon requests.

- Custom connector icon selection is forwarded through Host save payload into CustomInput.Icon; otherwise form selection never reaches persistent storage.

## Direct conversation startup

- Startup opens the conversation instead of the legacy Agent welcome list. Agent detection and automatic connection work on fresh and existing installations; connection progress stays in the composer. Preserve explicit missing-host guidance and existing Agent settings/retry/cancel paths.

## Feishu permission routing correction

- Interaction hooks must use the local session ID rather than main/group task kind. UI-origin main prompts carry the selected permission policy into the task snapshot; auto/unattended policies bypass permission cards while questions/plans remain interactive. Feishu-origin tasks default to ask.

## UI-origin bound-group interaction parity

- Host-generated permissions/questions/plans in Feishu-bound ordinary sessions delegate to the same daemon interaction coordinator. A dedicated IPC connection waits for the result without blocking the main event/control connection; unbound sessions retain their existing UI route. Auto permission policy is handled before delegating.

## Feishu Agent workflow mode parity

- Persist workflow ModeID independently from permission Policy for main/group sessions. UI config sync updates desired mode/policy; running tasks retain their snapshot and subsequent tasks apply pinned mode before session creation and prompt. Plan must not be overridden by automatic permissions.

## Expanded custom connector emoji picker

- New and legacy-unset custom connectors default to 🌿; preserve saved emoji including 🔌. Choose icons from a categorized popup with Tools / 工具, Technology / 科技, Office / 办公, Nature / 自然, Creative / 创意, Symbols / 符号 tabs. Provide approximately 100 options, selection feedback, scroll, Escape and outside-click dismissal. Built-in icons remain unchanged.

## 面板交互卡片生命周期（2026-12-31）

- 面板中由 daemon 交互协调器同步的权限 / 提问 / 计划卡片，在用户确认后必须立即消失，不再渲染「已选择：…」之类的已解决摘要卡片。
- 同一本地会话一次只展示一个未处理交互卡片；多个同时挂起的请求按先后顺序逐个展示，确认当前卡片后再露出下一条。已解决状态只用于防止旧快照复活，不参与界面展示。

## 模型目录即时刷新（2026-12-31）

- Agent CLI 的模型配置在连接后发生变化（新增、移除或更新模型）时，用户不需要断开重连或重启 Host：打开模型选择菜单时立即刷新当前 Agent 的模型目录，面板重新获得焦点或重新可见时也立即强制刷新（短时去重）；刷新期间继续展示已有列表，结果返回后实时更新菜单、分组与新模型。
- 刷新成功时按最新完整目录更新模型集合与顺序：新配置的模型立即可见可选，已移除的模型不再展示，仍存在的模型保留既有展示名与当前选择（当前选择被移除时回退到新目录的有效默认模型）。刷新失败或返回空结果时保留现有列表，不得让模型下拉变空或闪过空态；刷新不得影响当前轮次、会话绑定或用户数据。
- 并发刷新按 Agent 合并并去重，过期的连接/切换结果必须丢弃；打开菜单的显式刷新应绕过自动刷新的冷却时间，确保修改 CLI 配置后第一时间看到新模型。定时任务表单的模型下拉同样在打开/切换 Agent 时获取最新目录，不再受长 TTL 缓存影响。

## Cron description coverage (2027-01-01)

- The semantic description in Cron input mode (and list-card schedule summaries) covers the full 5-field parser grammar: English month/weekday names, month restrictions, DOM + DOW expressions using cron's OR semantics, minute/hour lists, ranges, steps and multiple times, and cadence expressions scoped by day/month. Existing simple descriptions remain unchanged; only expressions too large to describe naturally fall back to the raw cron.
