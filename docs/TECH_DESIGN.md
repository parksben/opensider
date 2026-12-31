# OpenSider — 技术设计

> 产品名 OpenSider。Chromium 扩展通过 Native Messaging 托管 `agent acp`；页面感知用内容脚本 + 工作区文件，不使用 MCP，不运行常驻本地服务。Host 是一份预编译 Go 二进制（`cmd/opensider`：无参=Host，`install`，`uninstall`，`version`，`extension-dir`，`pick`）。对外名称、包名、Native Host、本机目录和 storage key 都用 `opensider` / `com.opensider.host` / `~/.opensider`。不迁旧目录 `~/.cursor-sidebar`。

## 浏览器阻塞排查（2026-11-27）

本机 Host 日志显示整份 UI 镜像达到约 65MB；网页划词工具条监听 `chrome.storage.onChanged`，导致全量聊天缓存写入也向网页派发大对象。运行中设置、产物与隐藏事件仍可触发整份写入，上一版仅合并 React 更新并未隔离此跨进程负载。

完整热缓存迁到扩展源 IndexedDB；`opensider/state` 只保存小型设置以兼容 SW 与内容脚本消费者。读取优先 IndexedDB，缺失时迁移旧 Chrome storage 历史；只有完整缓存成功后才替换旧值，失败保持恢复路径。全文镜像继续交给 Host，重复 flush 按指纹跳过。流式边界副作用留在接收事件时执行，不放入 React updater；非流式事件与发送前结清增量，定时器提供后台帧暂停时的兜底。

## 长任务检查点与恢复（2026-12-07）

恢复可见性：`recoveryPending` 会话在镜像拒绝分支按 id 增量合并，hydration 也做同样合并，避免新的 IndexedDB 缓存挡住恢复侧车。合并只添加缺失 id，运行中消息和设置仍以内存为准。

旧规则在任意任务运行时禁止正文持久化，导致下午长任务在 19:03 Host 重启后回退到旧镜像。每 5 秒保存运行会话的 IndexedDB 最新快照，并以 `ui.state.checkpoint` 发小型会话补丁；Host 合并会话而非替换整份历史，检查点可分片通过现有 state 通道。恢复导入单独标记为待面板接收；旧面板整份保存必须保留尚未见过的恢复会话。

## 大镜像下的侧栏端口（0.8.21 热修复）

恢复后镜像约 71MB，SW 将 Native 分片重组后单条广播，超过扩展端口上限并移除 sidebar 订阅。SW 对 ui.state 广播与回放均分片，侧栏 bridge 重组后再交给 React，保留订阅和连接事件。验证必须超过 64MiB，而非只测试小型恢复记录。

## Fork 历史修复边界

`repairCollapsedMessages` 旧分支从首条 fork prompt 拆历史后只保留 rest 最后一条 assistant，导致恢复记录 50/12 条用户输入被裁掉。存在多条结构化 user 消息时仅剥离环境包装，不执行旧单 prompt 迁移；恢复 session 显式跳过折叠修复。完整恢复件使用独立 id 重新导入，保留旧恢复会话以免覆盖用户在其上新增的内容；置顶完整恢复件，旧件解除置顶。

## 长会话重建前文（2026-12-22）

本地记录核对：2026-12-21 长会话（opensider session `c19726e8…`）在 OpenCode 自动压缩后，用户重新发送「请继续」触发重新生成；旧版 `buildForkContext` 把整段历史从最前面截 12,000 字符交给新建的 ACP 会话（12,295 字符的首条 prompt），新会话看到的是 12-15 的旧任务，回答随之串戏。OpenCode 自身的上下文自动汇总与续跑（含溢出时重放本轮用户消息）正常，不是压缩本身的问题。

`buildForkContext` 改为从最新消息往前装填，总预算 20,000 字符；单条消息正文 + 工具标记裁到 4,000 字符（保留首尾），工具调用只取最后 8 条、每条标题裁到 120 字符。保持 `User:` / `Assistant:` 转录格式和 `pendingForkContext` / `wrapForkContext` 不变，`repairCollapsedMessages` 的解析不受影响。重新生成、改历史、fork、切换 Agent 或 `session/load` 失败回退时都带当前任务的最近状态。

**输入框 Agent 菜单定位冲突（2026-12-26）**：`AgentSelect` 的弹出菜单通过 `createPortal` 挂到 `document.body`，className 同时写了 `fixed` 与 `relative`（统一遮罩滚动条时加 `relative` 引入）。Tailwind v4 产物里 `.relative` 排在 `.fixed` 之后，计算后的 `position` 变成 `relative`，`top` / `left` 于是按 body 文档流偏移，菜单落到视口外（860px 高视口实测 `top≈1471px`），点击 Agent 胶囊看不到任何菜单。移除菜单上的 `relative`，只保留 `fixed` 与 `z-[70]`；`verify-agent-switch.mjs` 增加弹出层计算定位与视口可见性断言，避免回归。

**Helper TCC 清理时机与存量修复（2026-12-26）**：`tccutil reset` 依赖 LaunchServices 解析 bundle ID；新建/替换后的 Helper 在首次被 `open -n` 启动前，`tccutil` 会返回 OSStatus -10814（`No such bundle identifier`）。原逻辑把该错误当作「没有旧记录」静默跳过并写入迁移标记，导致旧 cdhash 的 `kTCCServiceAccessibility` 记录残留，`tccd` 日志持续 `Failed to match existing code requirement`，用户在系统设置里反复开关也无法匹配新 Helper。修复：`ensureHelperApp` 替换 Helper 后先以状态查询模式启动一次完成 LaunchServices 注册，再执行 `tccutil reset`；`resetHelperTCC` 不再把 `No such bundle identifier` 当成功跳过而是返回错误（未成功不写标记，后续可重试）；将 `helperTCCResetVersion` 升为 `2`，让已有安装在下一次状态查询后对当前 `needs_action` 能力做一次清理（`granted` 不动）。**授权前的残留清理（2026-12-26 补充）**：用户每次点击未授权项的授权按钮或自动引导打开 Helper 时，`platformOpen` 还会对本次请求且当前 `needs_action` 的能力执行 `/usr/bin/tccutil reset <service> com.opensider.permission-helper`（`staleTCCServicesFor`）；系统设置里旧 cdhash 的开关可能显示为已打开，用户无法再次「打开」它，导致设置页永远收不到 `granted`，先清掉残留记录让开关从关闭状态重新授权即可匹配当前 Helper；`granted` / `unknown` 能力不走这条清理。

**权限引导窗口层级与单实例**：Helper 引导窗口的 `NSWindow.level` 使用 `NSNormalWindowLevel`（移除 `NSFloatingWindowLevel` 常驻置顶），普通聚焦窗口可以遮挡它。`helperUIFromArgs` 显示窗口前对 `~/.opensider/runtime/permission-helper-ui.lock` 做非阻塞 `flock`，已有引导窗口时重复启动直接退出；`platformOpen` 也先探测同一把锁，已打开则跳过再次 `open -n`。这样自动 `Ensure`、CLI 多次调用或用户重复点击都只保留一个引导窗口，避免多个窗口和系统授权提示叠加。

## 窄容器滚动与 macOS Helper 部署目标（2026-12-26）

`OverlayScrollArea` 作为横向 flex 子项时，wrapper 默认 `min-width: auto` 会按内容最小宽度撑开；AgentPage 卡片里的长命令路径虽然内部 `truncate`，整页仍会被撑到约 553px（375px 侧栏、主区 331px），内容溢出到右侧 NavRail 下方并被外层裁掉。共享 wrapper（`OverlayScrollbar.tsx`）补 `min-w-0` 后可由 flex 正常压缩，卡片内命令路径按预期省略；所有使用 `OverlayScrollArea` 的页面一起受益。

macOS 发布二进制经 cgo 由系统 clang 链接，未设置部署目标时会继承构建机 SDK 的默认值：macOS 26.1 SDK 构建机产出 `LC_BUILD_VERSION minos 26.0`，与 Helper Info.plist 声明的 `LSMinimumSystemVersion 13.0` 冲突，LaunchServices 在 macOS 15 上以 `kLSIncompatibleSystemVersionErr`（-10825）拒绝 `open -n` 启动 Helper。所有 darwin 构建（发版命令、`scripts/dev-host.mjs`、备用 workflow）必须设置 `MACOSX_DEPLOYMENT_TARGET=13.0`，发版前用 `otool -l` 校验 `minos <= 13.0`。Helper 可执行文件是 Host 二进制的拷贝，因此存量 v0.9.8 用户磁盘上已有 minos 26.0 的 Helper：`ensureHelperApp` 复用前读取 Helper 的 Mach-O `LC_BUILD_VERSION`/`LC_VERSION_MIN_MACOSX` 与 `kern.osproductversion` 比较，仅在 Helper 最低系统版本高于当前系统时重建（走原有签名与 TCC 清理流程）；兼容的 Helper 继续复用，`helperProtocolVersion` 不变，保证 macOS 26 用户已有 TCC 授权不受影响。

## 定时任务与快捷指令（2026-12-26）

**存储与协议**：`internal/automation` 统一管理 `<home>/automation/{crons.json,quicks.json,runs/<jobId>/<runId>.json,last-selection.json,viewed.json,locks/}`，原子写 + 目录锁串行；浏览器使用 `~/.opensider` 与全局 workspace，VS Code 使用 `~/.opensider-vscode` 并在任务中快照保存时的工作区。新增 `automation.*` 消息（list/save/delete/setEnabled/run/run.get/run.stop/automation.quick.used/automation.crons.markViewed/automation.models + state 广播）；`viewed.json` 持久化 `runsViewedAt`，`automation.crons.markViewed` 调用 `automation.MarkRunsViewed` 写入当前时间；`automation.State.hasUnseenRuns` 按所有任务中已完成且未跳过（非 running、非 skipped、完成时间晚于 `runsViewedAt`）的执行记录计算，并由 `automation.state` 下发，用于 NavRail 定时任务入口圆点；旧数据无 `viewed.json` 时视为从未查看，存在已完成记录即显示圆点，进入列表页后清除。`automation.models` 按 `providerId` 返回该 Agent 支持的模型与 currentId：当前已连接 Agent 直接复用宿主 catalog，其他 Agent 先走 `models.ListCLIModels`，否则启动带超时的一次性 ACP 会话读取 `configOptions`/`models` 并缓存（约 5 分钟；Copilot 无结果时用 fallback catalog）。Host 定时对比文件签名并广播跨进程（OS CLI / Agent CLI）修改。`automation.quick.used{name}` 由 Host 调用 `automation.MarkQuickUsed` 更新 `QuickCommand.lastUsedAt`（保存编辑时保留该字段，用于快捷指令列表排序）；`automation.run.stop` 由 Host 调用 `automation.StopRun(jobId, runId)`：优先调用同进程 active run 的取消回调，同时向 `<home>/automation/locks/cancel-<jobId>-<runId>` 写取消标记文件供外部 scheduler runner 轮询；runner 轮询到标记或注册回调后调用 `client.Cancel()` 并在 3 秒后兜底 `client.Stop()`，把该 run 记为失败 `run interrupted` 并清理标记文件。

**OS 级调度**：保存/启用时由 `internal/automation` 按平台注册：macOS 写 `~/Library/LaunchAgents/com.opensider.automation.<id>.plist` 并 `launchctl bootstrap/bootout`（cron 展开为 `StartCalendarInterval` 数组）；Windows 写 Task Scheduler XML 并 `schtasks /Create /XML`；Linux 写 systemd user service/timer（`OnCalendar`）并 `systemctl --user`，无 systemd 时用 crontab 托管块。调度器只调用稳定二进制（浏览器 `~/.opensider/runtime/opensider`；VS Code 激活时复制到 `~/.opensider-vscode/runtime/bin/opensider-vscode-host`），参数 `automation run <jobId>`，不依赖浏览器/VS Code 进程。复杂/不可映射表达式保存时拒绝；一次性任务完成后自动禁用并注销 OS 项。

**无头执行与上下文**：`automation run` 与宿主「立即运行」共用 `RunJob`：per-job 锁避免重入；`detect.ResolveProfile` 启动独立一次性 ACP 客户端（不加入聊天 runtime），固定 `PolicyUnattended`，自动回答权限/交互卡。任务保存 `sessionId`/`sessionProvider`/`memory`/`historyChars` 与执行记录；优先 `session/load` 续接同一 ACP 会话，失败或换 Agent 时用 memory + 最近记录重建上下文；历史字符超过阈值时自动调用 Agent 摘要压缩为 memory 并滚动重建会话。执行历史不记录过程事件：`runRecorder` 只累积最后一次工具调用之后的最终文本，完成时把最终结果与状态/耗时写入 run 文件；`RunRecord.events` 仅为兼容旧数据保留空数组。删除任务时删除 runs 目录与 memory/session 映射并尽力清理 Agent 侧会话。任务会话不出现在普通会话列表。`StopRun` 支持停止正在执行的记录：Host 同进程手动运行直接触发取消回调，OS 调度器拉起的 `automation run` 进程通过取消标记文件感知停止，最终 run 记录为 `run interrupted`（本地化展示为「执行中断」）。

**快捷指令**：`#` 查询逻辑同 `/`（行首/空白后触发、空白关闭），`QuickMenu` 复用 SlashMenu 交互；选择后插入 `QuickMention` 芯片（序列化保存名称与内容快照）。发送时把消息整理为「快捷指令正文块 + 用户输入整段入参块」并附简短格式提示；Host 在每次 prompt 前注入精简的自动能力说明（两插件通用），浏览器同时写入 workspace `AGENTS.md`。工具栏 `/` 后加 `Hash` 按钮；窄宽度 `+` 弹出层加第五项；空列表显示空态。

**UI 与二级页面**：`MainTab` 增加 `crons`/`quicks`，NavRail 按会话 → 定时任务 → 快捷指令 → Agent → 设置排列。列表与表单在侧边栏内完成；App 持有 `automationDialog` 渲染表单模态框（`AutomationModal`/`ModalShell`），并持有 `automationHistoryId` 在定时任务 tab 内渲染 `CronHistoryPage` 二级页面（不再用弹窗展示执行记录）。列表卡片：定时任务标题行展示名称与最右侧开关（不再展示状态 tag；`min-w-0` 标题截断避免与开关换行）；调度摘要行下方另起卡片最后一行：左侧以文字展示最后一次执行时间与结果（`上次执行：<time> · <成功/失败/运行中>`，复用 `lastRun` / `runSuccess` / `runFailed` / `runRunning` 与 `formatAutomationTime`），右侧为纯 icon 无边框/无背景操作按钮（`IconButton`，Lucide `History`/`Play`/`Pencil`/`Trash2`，按钮容器 `gap-0`，启用默认 ripple 点击反馈，hover/focus 应用内 tooltip 显示「查看历史/立即运行/编辑/删除」）；删除按钮图标使用 `var(--bad)`（会话删除、待发送消息删除、排队消息删除与卸载按钮的删除图标同样使用高危色）；点击「立即运行」先用 `ConfirmPopover` 锚定运行按钮弹出确认（`runNowConfirmTitle` / `runNowConfirmDetail`），确认后发送 `automation.cron.run`；定时任务/快捷指令删除确认同样改用 `ConfirmPopover`（保存触发按钮 DOM 作为 anchor 与 `ignoreRef`），不再使用全局 `ConfirmDialog`；点击卡片其余区域或历史 icon 都进入二级页面。定时任务卡片不渲染任务内容预览（仅在存在卡片操作错误或最近执行错误时显示错误行）；快捷指令卡片标题行展示 `#名称` 与最右侧开关，卡片最后一行左侧以文字展示最近一次使用时间（`上次使用：<time>`，复用 `lastUsed` 与 `formatAutomationTime`，`lastUsedAt` 为空时留空），编辑/删除纯 icon 按钮放在最后一行并居右（`gap-0`、默认 ripple），不渲染指令内容预览（仅在存在卡片操作错误时显示错误行）；点击卡片或编辑按钮打开编辑弹窗；删除使用 `ConfirmPopover`。定时任务/快捷指令页顶栏 `Header` 在标题右侧显示数量气泡（App 传入当前列表总数）；列表工具栏左侧取消标题与数量，改为按名称筛选的输入框，右侧为与输入框等高的圆角矩形「新建」按钮（`h-9 rounded-lg`）；筛选按名称不区分大小写实时过滤，无匹配项时展示 `notFound`（「未找到符合条件的内容」/ No matching results）。工具栏移出滚动容器，放在 `shrink-0` 的顶部容器内保持固定；卡片列表单独包在 `OverlayScrollArea`（`cs-overlay-scroll-host` 隐藏原生滚动条 + `OverlayScrollbar` 浮层滑块，与模态框同一组件）中滚动。定时任务列表按最后一次执行完成时间（`runs[0].finishedAt/startedAt/at`，回退 `lastRunAt`）倒序，从未执行的任务排在后；快捷指令列表按 `lastUsedAt` 倒序，未使用过的按更新时间回退。App 在 `activeTab === "crons"` 且 Host 就绪、`automation.hasUnseenRuns` 为 true 时发送 `automation.crons.markViewed`（进入列表页以及停留在列表页期间有新完成记录都立即标为已查看）；NavRail 对 `crons` 入口按 `hasUnseenRuns` 渲染与「设置」更新提示同款的右上角圆点（`data-nav-dot="crons"`，不改变原 tooltip 文案）。执行记录二级页面不再自带顶栏，而是复用 `Header`：`Header` 通过 `detailTitle` / `onBack` 在最左侧渲染返回按钮、居中展示「定时任务：<任务名>」并在详情态隐藏数量气泡；左侧列表只展示状态、执行时间、执行时长（不展示执行结果），列表顶部展示记录数与总时长（汇总各 run 耗时，运行中实时累加）；右侧展示选中记录的完整最终结果（Markdown），运行中的记录在右侧顶部操作栏显示停止按钮（`automation.run.stop`）；点击左侧记录切换右侧内容并调用 `automation.run.get`，运行中记录约每 900ms 轮询刷新，结束后拉取终态。表单与快捷指令表单不渲染启用开关和删除按钮，快捷指令表单不渲染内容字段下方的触发说明提示行；名称输入框分别使用 `cronNamePlaceholder`（「请输入任务名称」/ Enter a task name）与 `quickNamePlaceholder`（「请输入快捷指令名称」/ Enter a quick command name）占位文案；一次性任务在 `runAt` 未到时同样渲染 `AutomationSwitch`；过期/错过的禁用任务在开关位置显示灰色「已过期」/ `Expired`，已完成的一次性任务不展示开关；调度摘要时间行不显示「已停用」。Host 返回的错误经 `localizeAutomationError(message, locale)` 映射后再展示，未知错误原样兜底。

**调度收尾与卡死恢复**：一次性任务由 OS 调度器执行成功后，`FinishRun` 先持久化禁用状态、摘要与 run 文件，再由 `Scheduler.Disarm` 移除持久化调度定义而不 `bootout/stop` 当前自身进程（避免 runner 被自己杀掉、状态永远停在 running）；CLI 在 `RunScheduled` 返回、锁释放后再清理已加载的 OS 项。目录锁与 per-job run 锁写入 owner pid；`List`/`RecoverStaleRuns` 会发现锁主已退出（或旧锁超过宽限时间）的 running 记录并标记为 interrupted/failed，超过 10 分钟仍启用的一次性任务自动禁用，避免 launchd 年度日历项一年后误触发；历史 run 文件同步修正。

**表单控件与全屏编辑（2026-12-27）**：日期时间控件使用 `react-datepicker` + `date-fns`（中英文 locale），弹层 portal 到模态滚动容器外、`z-index` 高于 `ModalShell`，颜色/圆角/焦点态走主题变量；一次性任务以本地时间毫秒值提交，保存时 Host 仍校验未来时间。周期调度类型（周期执行 / 一次性）与周期性调度输入方式（`常规输入` / `Cron 表达式`）都使用与设置页一致的全宽分段按钮组 / tab 样式（`SegmentedControl`：`role="radiogroup"`、等宽 `flex-1` 选项）切换；输入方式默认常规，Cron 作为兜底：常规输入支持 `每天` / `每周` / `每月` / `每隔 N 分钟` / `每隔 N 小时`，对应时间、星期（周一…周日）、每月日期、间隔控件；`buildRegularCron` / `parseRegularCron` 负责与 5 段 cron 的互转，编辑已有任务时若可识别为常规规则则进入常规模式，否则进入 Cron 模式。`describeCron` 优先输出确认过的自然语言句式（`每天 09:00 执行`、`每周一 09:00 执行`、`每月 1 日 09:00 执行`、`每隔 15 分钟执行一次`、`每隔 2 小时执行一次`，英文对应 `Every day at 09:00` 等；支持常见列表/范围），复杂表达式回退 `自定义周期：<Cron>` / `Custom schedule: <cron>`；表单输入框下方和列表摘要复用同一描述；前端 5 段语法校验与 `internal/automation/cron.go` 保持一致，非法时显示本地化 `invalidCron`。表单不再展示工作区字段（仍保留/提交 workspace 值）。首次新建任务默认取 App 传入的最近会话 `recent`（当前会话的 Agent 与模型，按 `meta.recent` 传入 `AutomationModal`），缺失时回退 Host `last-selection` / 当前连接 Agent / 列表首个；模型列表加载失败（有错误或结果为空）时在 Agent 与模型字段下方各显示一行本地化小字错误提示（Host 明确错误优先，空列表回退 `notFound`）；保存前校验 Agent 在可用列表内且模型非空并存在于已加载模型列表，不满足时阻断并提示。`ExpandableTextarea` 在 textarea 右上角展示带 Lucide 图标的「全屏编辑」按钮（外层绝对定位容器 `absolute right-1.5 top-1.5 z-10` 包住 `RippleButton`）。浏览器全屏编辑器是独立扩展页 `src/editor/index.html`（Vite `rollupOptions.input` 登记），CodeMirror 6（`@uiw/react-codemirror` + `@codemirror/lang-markdown`）负责左侧编辑区，右侧复用 `Markdown variant="doc"`；VS Code 端用编辑器区 `WebviewPanel` + extension host 转发 `editor.*` 消息实现同构体验。全屏编辑器顶栏左侧标题默认只读展示当前定时任务名称 / 快捷指令名称（快捷指令带 `#` 前缀，按名称规则校验；定时任务非空且在长度限制内），`EditorPage` 维护 `editingTitle` 状态：编辑按钮（与返回按钮共用无边框圆角图标样式，复用 `text.edit`）仅通过 `.editor-topbar:hover` / `:focus-within` 显示，点击后切为收窄的 `.editor-title-input`，回车（忽略输入法组合态）或失焦退出编辑态；标题通过 `titleBaseline`/`titleMode` 与正文一起决定脏状态并参与保存/丢弃；独立窗口返回按钮改用 `ChevronLeft` 并与 Header 返回按钮统一为无边框圆角图标按钮样式；顶栏仅展示单一状态 `未修改` / `已修改未保存` / `已保存`（英文 `No changes` / `Unsaved changes` / `Saved`），不再展示“最近保存时间 / 尚未保存”，并移到顶栏右侧 `.editor-actions` 内、撤销按钮左侧，与撤销按钮保持约 24px 间距（`gap:5px` + `margin-right:19px`）。右侧撤销/重做/保存按钮、快捷键与自定义 tooltip 保持不变；独立 popup 窗口（`isPanelWindow()`）下不走 `chrome.tabs.create`：`FullscreenTextarea` 把 `EditorPage` 通过 `inline` 模式直接渲染在当前窗口的固定全屏 portal 中（带 `data-fullscreen-editor-active`，外层为确定层级），且 `EditorPage.tsx` 自身引入 `editor.css`，保证侧栏入口加载该组件时同步打包编辑器样式，不会出现独立窗口内嵌编辑器无样式、不覆盖窗口的问题；顶栏最左渲染返回按钮并复用 `text.back` 文案；点击返回时由 `EditorPage` 按当前 refs 判断脏状态，未保存则打开共享的 `UnsavedEditorDialog`（保存 / 丢弃 / 取消（操作行中丢弃按钮居左，取消与保存按钮居右）），确认后通过 `onInlineExit` 把 `{commit, draft, title}` 交回 `FullscreenTextarea` 更新表单并清理 session；普通侧栏仍保持外部编辑器标签页 + 模糊蒙层；顶栏保存把标题与正文写回侧栏表单并更新状态，退出/直接关闭未保存时仍询问「保存 / 丢弃 / 取消（操作行中丢弃按钮居左，取消与保存按钮居右）」。

**快捷指令菜单与控件样式**：App 在发送消息（`sendToSession` 与重新生成路径）时解析文本中的快捷指令芯片并发送 `automation.quick.used`，使 Host 记录最后使用时间。`QuickMenu` 以输入框光标 `getCaretRect()` 为锚点，用 `bottom`/`top` 直接贴住锚点（不再用固定 `MAX_HEIGHT` 空出大段距离）；工具栏与窄 `+` 菜单的快捷指令入口调用 `ComposerEditor.insertHash()` 插入 `#` 后打开菜单。菜单标题与内容均单行截断。表单 `<select>` 用 `appearance-none` + Lucide `ChevronDown` 保证箭头内边距；`AutomationSwitch` 显式 `left` 与行程避免滑块溢出；`RippleButton` 在调用方已提供 `hover:bg-*` 时不再叠加中性灰 hover，避免实心/描边按钮 hover 变灰像禁用。

**Agent CLI**：`opensider automation cron|quick ...`（VS Code 为稳定 host 的同命令）供 Agent 通过 shell 做 CRUD、启停、立即运行、sync/cleanup；默认 Agent/模型取 `last-selection.json`（Host 在连接/切模型时写入）。浏览器能力说明来自生成的 `workspace/AGENTS.md`，VS Code 不修改用户项目文件，而是在 ACP prompt 前注入同样的精简说明。

## 总览

```
Chrome Side Panel (ChatPane)
        │ chrome.runtime
Service Worker
        │ Native Messaging (stdio, Chrome 按需拉起)
Native Host
        ├─ child process: `agent acp`   (JSON-RPC over stdio)
        └─ 工作区文件: ~/.opensider/workspace
               browser/current.json
               browser/snapshot.md
               browser/interactive.md
               browser/commands/*.json
               browser/results/*.json
               AGENTS.md
               outputs/              # 用户可见产物（引导，不拦截写入）

Content Script  ←── 当前标签的读取 / 操作方法
Service Worker  ←── navigate / goBack / goForward / reload
```

浏览器扩展不能 spawn 本机进程。Cursor CLI 的自定义客户端协议是 ACP（`agent acp`，stdio JSON-RPC）。二者之间只加一层 **Chrome Native Messaging Host**（Go 二进制 `opensider`）：浏览器在扩展连接时启动它，断开后退出。用户不必先开一个 Node 服务，本机也不需要 Node。

## Agent 接入边界

OpenSider 自己承担 ACP Client：侧栏把操作交给 Native Host，Host 再以子进程方式启动 Agent，并通过 stdio 上的 ACP JSON-RPC 处理会话、流式消息、工具调用、权限请求和取消。因此可接入对象必须同时具备两个条件：

1. 有一个能由 Host 非交互式启动和管理生命周期的本机命令；
2. 该命令直接提供 ACP，或存在能把它转换为 ACP 的适配器。

“本机装有 Agent”或“该产品有桌面 UI”本身都不满足这两个条件。Claude、Codex 等桌面应用把会话与运行时封装在自己的 UI 和私有进程边界内，没有向第三方浏览器扩展暴露稳定的 ACP 子进程入口。通过辅助功能或坐标点击去遥控桌面 UI，不仅依赖易变的界面结构，也无法可靠映射 ACP 的流式事件、工具状态、权限和会话生命周期，所以不作为接入方案。同品牌的 CLI 是另一套入口：README 对所有产品采用同一套三步引导——从产品官网找到官方 Agent CLI、按官方文档安装并登录、重新执行 OpenSider 安装提示词以完成探测与可用的 ACP 适配。Claude Code 与 Codex 只作为带官方文档链接的示例；安装流程探测到 `claude` / `codex` 后，负责安装或校验对应 ACP 适配器。README 不复制易过期的平台命令，也不让用户手工拼接适配器；没有 CLI、ACP 接口或可用适配器的产品仍明确判定为不可接入。

README 的修复提示词统一进入 `skills/opensider/SKILL.md` 的 doctor 分支。诊断顺序是：确认桥接与扩展版本及注册状态 → 找到 CLI 的真实路径和启动命令 → 确认 ACP 入口 → 安装缺失的 Claude Code / Codex 适配器 → 重跑 `opensider install` → 以侧栏名单和 `host.log` 验证。内置 Profile 与 ACP Registry 都找不到可用入口时，结论应是“该 CLI 当前没有可用的 ACP 接入”，不能把普通 TUI 或桌面应用进程当作兼容入口。

## 为什么不用 MCP

ACP 的 `session/new` 可以带 `mcpServers`，这是给 Agent 加工具的官方方式。页面读写和自动化都走同一套工作区命令文件，不必再加 MCP。

Cursor Agent 在 ACP 模式下仍然自己执行本地工具（读文件、写文件、Shell 等）。Client 的 `fs` / `terminal` capability 只是让 IDE 代管文件，不是 Agent 用工具的前提。因此：

- 本地工具：什么都不加，`mcpServers: []`，模式用 `agent`。
- 页面工具：内容脚本提供方法；Host 把「当前页」写成工作区文件；Agent 用已有 Read/Write 读写这些文件。工作区里的 `AGENTS.md` 告诉 Agent 协议。

这不是通用工具总线，但够用，也避免再跑一个 MCP 进程。

备选（未采用）：在 Host 进程内嵌 stdio MCP。能力更「正式」，但多一套握手，和「尽量不增加东西」冲突。

## 进程职责

### Side Panel

- 消息列表、输入框、进行中状态由侧栏自己的 React state 驱动（不依赖 assistant-ui 的 `useAuiState` 选择器，避免和 ExternalStore 不同步：表现为发了消息没动效、也没有停止按钮）
- 会话列表、当前选中会话、语言也由 App state 驱动，写入 `chrome.storage.local`
- 工具调用、思考、markdown 由侧栏自己的折叠行 / Markdown 组件展示
- 发出用户输入（可带本机附件路径）、取消、权限决定、提问/计划回答、新建 / 切换 / fork 会话、选模型；进行中再发送的消息按 Agent 能力 native steering；不支持时进该会话内存队列，`turn.end` 后按序发出
- 展示进行中的页面命令、无边框连接状态、连接进度条（文案右侧「取消 / Cancel」）、输入框上方的 todo、消息队列与权限/提问/计划卡片、输入栏附件芯片、`@` 提及菜单、元素拾取蒙层与模型下拉。顶栏不放当前页 favicon。
- 离线发送会立刻报错；Service Worker 断开时显示原因（含扩展 ID / `lastError`）并允许重试
- 侧栏先 `sendMessage({ type: "ping" })` 唤醒 SW，再 `connect`。React StrictMode 卸载只摘监听器，不拆端口。端口若在 SW 还在加载时空断，自动重连，避免永远停在 Lost connection。**端口发送失败必须先拆掉旧端口**：`postMessage` 抛错（最常见的是整份 `ui.state.set` 超过扩展端口 64MiB 上限）时端口通常还连着，SW 的 `sidebars` 仍会把它当成一个活动连接广播；不清掉的话面板会从 N 条端口各收一份，同一段流式回复就被应用 N 遍（真实事故：每个 token 重复约 13 遍，且 N 随每次失败增长）。现在失败的端口进 `retiredPorts`、立即 `disconnect()`，它的迟到消息也不再 `emit`；超过上限的消息本身不重试（重试只会再拆一条端口），只补一条警告并重连保持通道可用。
- 不再挂载 assistant-ui runtime；旧的 `ExternalStoreThreadRuntimeCore` 会在端口断开后抛错，把扩展标红

### Service Worker

- Service Worker 一启动就 `connectNative`，不依赖侧栏先连上；`ping` / `onConnect` 也会再拉一次，避免第一次 `connect` 落在 listener 注册之前
- `chrome.runtime.connectNative` 连接 Host；重试时强制拆掉旧端口再连，避免僵尸 `nativePort` 让 `if (nativePort) return` 直接跳过
- `starting` 有看门狗：连上后约 10s 还没离开 starting，广播 `error`（附 `~/.opensider/host.log`），避免点 Connection 空转。若已经收到非空 `agents`，看门狗直接当 detect 完成（回放名单并视为 idle），不要再报 starting。侧栏「没有找到 CLI」只在收到过 `agents` 且为空时出现。
- 往 Native / 侧栏端口发消息一律 try/catch，断开时清掉引用并写出 `chrome.runtime.lastError`
- 缓存最近一次 `status` / `session` / `page` / `models`，侧栏 `onConnect` 或 `ping` 时立即回放，避免 Host 已 ready 但面板因 React StrictMode 重挂而一直显示离线。连接中的空 `models` 不写入缓存（那是还在加载，不是确认空名单）。Host 在 `hello` 且已 `ready` 时再推一次 catalog。**回放和侧栏读本地缓存是赛跑的**（会话多、历史长时 `loadState` 明显更慢），所以「要不要自动连上记得的那家」不能只在收到 `agents` / `idle` 那一刻判一次：回放先到时侧栏的 refs 还全是空的（引导状态没灌进来、`selectedProvider` 也空），判断被跳过就再没人补一次——面板看着正常，模型列表和推理档位却一片空白，要手动切一次 Agent 才醒过来（用户报过；大状态的沙箱能稳定复现）。现在抽成一个 `autoConnectTarget()`（引导已完成 + 记得是哪家或名单里有第一家 + Host 已扫完 Agent 列表 + 状态是 `idle`/`starting`），两条消息分支与 `hydrated` 之后各判一次；`scripts/verify-first-connect.mjs` 守着这条竞态。**判断放在多处就必须幂等**：`agents` / `idle` 两条回放与 hydration 之后那次判定很容易落在同一拍，各发一次 `agent.connect` 会让 Host 把连接一次次 `beginConnect()` 作废重来，最后谁都没连完——面板停在 `connecting`，模型列表与配置项全空（真实报过，沙箱能稳定复现）。所以侧栏额外记一个「连接在飞」标记：发出 `agent.connect` 就置位，收到 `connecting` 之外的状态（`ready` / `error` / `missing` / `starting`）才解除（`idle` 刻意不算——它只会来自 Host 启动或我们自己的取消），在飞期间自动路径不再发。`verify-first-connect.mjs` 里「只发一次」那条断言就是守它的。**“快照里的料”必须能晚到**：卸载重装后扩展本地缓存是空的（`onboardingCompleted` 与记得的 Agent 都空），这两样只能靠 Host 镜像补，而镜像（1MB 上下、分片）往往晚于 hydration 到——所以判定不能只在「消息到达那一刻」或「hydration 完成」各判一次，而是挂在快照本身的那几个 state（`hydrated` / `onboardingCompleted` / `selectedProviderId` / `sawAgents` / `status` / `agents`）上重判。不重判的话，镜像把料补齐之后没人再问一句，首次打开就一直不连（真机日志：hydration 19:44:47、镜像随后落地、直到 19:44:55 才因为一次迟到广播醒过来——用户感觉就是「等好几秒还是空，关掉重开就好了」；沙箱里用 `SCENARIO=mirror` 跑这条路径）。重判靠 `connectInFlightRef` 保持幂等。
- 在 Side Panel、Content Script、Host 之间转发消息；`page.pick` 只走内容脚本，不进 Native Host。内容脚本 `run_at: document_start`，避免 YouTube `/watch` 迟迟不到 `document_idle`。先在活动主框探测 `__opensiderPage` API，失败则 `executeScript` 补注入（`injectImmediately`，先 `allFrames` 再退回主框），并轮询等到 CRXJS loader 的 `import()` 挂上 API。**页面命令、快照、量测、未保存探测与拾取走同一通道**：就绪后在**当前活动文档的主框**里直接调用 `runCommand` / `snapshot` / `measure` / `viewport` / `startPick`。不用 `tabs.sendMessage` 做页面 RPC：扩展重载后旧标签内容脚本已成孤儿、CRXJS loader 尚未 `import`、YouTube 预渲染文档都会变成 `Receiving end does not exist`。`dispatchCommand` 的目标标签默认是焦点普通窗口的活动标签（不用 Service Worker 的 `currentWindow`）；存在接管 / 锚点 / 显式 `tabId` 时按「Agent 标签接管」一节的路由规则解析。YouTube / youtu.be 是普通 http(s)，不当系统页。系统页不注入，命令回明确 restricted 错误；http(s) 注入失败则 `ok: false` 并写清原因。`requestPage` 同样先 ensure 再 snapshot，避免 `snapshot.md` / `interactive.md` 只剩 url/title。
- 监听 `tabs.onActivated` / `onUpdated` / `onRemoved` / `onReplaced` / `onCreated` / `onMoved` / `onAttached` / `onDetached` 以及 `windows.onFocusChanged` / `onRemoved`。活动标签可能变化时，解析焦点普通窗口里当前 `active` 的标签（不要用刚关掉的 tabId），立刻并在 250ms 防抖后再推 `page.update`，同时防抖写 `tabs.update`。Chrome 关掉活动标签后不一定再发 `onActivated`，所以 `onRemoved` 必须自己跟上替换标签，禁止 `current.json` 停在已关闭 tabId
- 点击工具栏图标打开 Side Panel（`setPanelBehavior({ openPanelOnActionClick: true })`）。manifest **没有** `default_popup`：工具栏点击不会弹出独立 action 窗，侧栏画在当前浏览器窗口里。录演示时禁止把 Side Panel 拖出窗口。
- Go Host 一启动就往 `~/.opensider/host.log` 打一行，便于判断 Chrome 有没有真正拉起 Host（该文件按大小与日期轮转，见下）

### 后台任务（侧栏关闭后任务继续跑）

关 UI ≠ 取消任务：侧栏收起后，正在执行的一轮要继续跑到完成。四件事各就各位：

- **SW 生命周期**：`chrome.runtime.connectNative` 的端口在很多 Chrome 版本上确实会让 MV3 SW 保活（Chrome 105+ 曾明确：连接原生消息宿主期间 SW 不会被回收），但**不能把它当唯一保证**：不同版本 / 打包策略下 SW 仍可能被空闲回收，而 SW 一挂 Native 端口就断、Host 因 stdin EOF 退出、正在跑的任务随之腰斩。所以 `liveTurns` 非空或 `automationRunning > 0`（从 `automation.state` 统计的执行中定时任务数）时 SW 自己起一个 20s 的轻量心跳（`chrome.runtime.getPlatformInfo()`，纯扩展 API、不发网络请求），全部清空即停——只在真有任务在跑时保活，空闲不占资源。Host 自己崩仍走 `onDisconnect` → 广播 `error`，并一并清空在跑集合与徽标。
- **在跑集合与图标状态**（`background.ts`）：SW 按 ACP `sessionId` 维护 `liveTurns`——发出 `prompt` 加入；收到 `turn.end` 移除（`interrupted:true` 不算结束，新一轮已经接上）；`status` 离开 `ready` 或 Native 端口断开时清空（此时任务已不可能还在跑）。集合变化时广播 `{type:"turns.running", sessionIds}`（`replay` 也带，供重开的面板对齐进行中状态）。定时任务执行数 `automationRunning` 由 SW 在每条 `automation.state` 中统计 `crons[].runs` 里 `running` 的 run 数（`lastRunStatus === "running"` 兜底）；SW 在 `connectNative` 后主动发送 `automation.list` 获取初始状态，Host `watchAutomation` 的变更广播持续刷新；Native 端口断开 / `clearLiveTracking` 时归零。工具栏徽标按总数 `liveTurns.size + automationRunning` 更新：>0 时绿底 `#34A853` 徽标（总数，>9 显示 `9+`）+ 白色数字（`chrome.action.setBadgeTextColor({ color: "#FFFFFF" })`）+ 标题「OpenSider - 任务运行中 / Task running」，空时清徽标、恢复标题；语言跟 `chrome.storage` 里的界面语言（`opensider/state.locale`，存储变化即时跟）。侧栏是否打开不影响徽标计数。
- **重开侧栏看实况**：面板关着时消息只发给零个端口，全丢——SW 做两层补发：
  - `update` 在「无面板 + 该会话在跑」时按会话按序缓存（约 4MB 上限），首个面板连上后作为**一条** `{type:"turn.replay", sessionId, updates}` 补发（面板侧整批 `applyAcpUpdate`，绕过「只有进行中才收增量」的门；usage 只更新上下文环，不落成消息），补发一次即清。
  - 待答的 `permission` / `cursor`（带 `id` 的）按 `id` 常驻一个小表（不论面板在不在都记），任何面板连上都重发**尚未回执**的那些；回执经过 SW（`permission.reply` / `cursor.reply`）、该会话 `turn.end`、或状态清空时删掉——后台任务卡在权限卡上时，重开面板就能接着答。
  - 面板侧对「还没 hydration 完就先到的会话消息」（`update` / `turn.end` / `turns.running` / `turn.replay` / `permission` / `cursor` / `browser.command` / `browser.result` / `artifacts`）做一次性暂存（按 ACP id 入队、上限保护），hydration 完成后按序重放，仍映射不到才丢弃——否则打开面板的头几百毫秒里到达的补发会因 `localIdForAcp` 还是空被丢掉。
  - **在跑状态的双保险**：`turns.running` 是按 ACP id 的集合，只能覆盖「面板本地绑定已经指向同一个 ACP id」的情况；重开后本地绑定晚到、或宿主刚把会话换到新 id 时会漏。于是 `session.use` 命中「已在跑」时回执里额外带 `running: true`，面板收到就直接把该本地会话标成在跑（显示停止钮、输入按 steering 能力注入或走队列）。两者都是「加」不是「减」，`turn.end` 才清。
- **在跑时新消息不丢**：面板把自己的 ACP id 发给宿主 prompt 后，宿主发现该会话已经在跑（典型来源：重开面板时本地还没认定 running，用户直接发了消息）时，不再 `log("prompt ignored")` 了事，而是回 `{type:"prompt.busy", requestId, sessionId}`；steering 失败则回 `{type:"prompt.steerFailed", requestId, sessionId, reason}`。面板按 `requestId` 找到刚才登记的 prompt 票据，把那条用户消息从消息流里收回、放进该会话的 `queues`，并保持 running；宿主那一轮 `turn.end` 到达时 `flushQueue` 按顺序把它发出去。这样用户看到的是「消息在队列里等」，而不是「消息消失、Agent 随后莫名其妙串戏」。
- **页面能力不停**：活动态武装与两个主世界钩子的注入门控从「`sidebars.size > 0`」放宽为「`sidebars.size > 0 || liveTurns.size > 0`」；最后一个面板断开时若还有任务在跑就**不**执行 `releaseActivity()`，等最后一轮 `turn.end` 且面板仍关着时再释放——与「侧栏一关就还原」的承诺只差「任务收工后」这一拍，页面最终照样回到原生行为。

### Content Script

运行在隔离世界，不往页面 `window` 挂 API，也不执行任意 JS。模块加载后把 `__opensiderPage` 挂到隔离世界 `globalThis`：`ping` / `startPick` / `stopPick` / `snapshot` / `viewport` / `measure` / `runCommand`。SW 用 `executeScript` 调这些方法，不依赖 `onMessage` 是否已经挂上。元素定位优先级：`args.index`（`interactive.md` 里从 1 起的编号）→ `args.label` / `args.name`（对到控件本身，不是 label 节点）→ `args.selector`（CSS）→ `args.text`（先按控件标签 / placeholder / name 匹配，再退回可见文本包含），可选 `args.nth`。侧栏发起 `page.pick` 时进入拾取：悬停高亮、点击生成全局唯一 CSS selector（id 优先，否则 `tag:nth-of-type` 路径，并校验 `querySelectorAll` 唯一），Esc 取消。拾取层挂 closed Shadow + 尽量 `popover` 进顶层，避免压在 YouTube `#movie_player` 下面；遮罩自己吃指针（再 `elementsFromPoint` 看底下节点），忽略开拾取后约 200ms 内的残留 pointerdown，并在 `yt-navigate-*` / `fullscreenchange` 时把层补回去。预渲染文档上的 `startPick` 直接 return。

交互快照（对齐 page-agent 的 numbered interactive elements，不引入他们的 DOM walker / 任意 JS）：

- 收集可见的 a / button / input / textarea / select / summary / contenteditable，以及 button、textbox、combobox、listbox、option、checkbox、radio、switch、tab、menuitem、slider 等 ARIA 角色；开放 Shadow Root 与同源 iframe 一并走进去。
- 过滤 `display:none` / `visibility:hidden` / `aria-hidden` / 无盒模型的节点；去掉套在已收录控件里的装饰节点；`<label>` 只在没有关联控件时单独编号。
- 每条写成 `[index] role "label" value=… placeholder=…`，并带上是否在视口内。内容脚本模块里保留 `index → HTMLElement`；元素被卸掉时按 role+label+name 回配。
- 标签切换和操作成功后写入 `browser/interactive.md`，同时叠进 `snapshot.md` 的 Interactive 段。`click` / `fill` / `fillForm` 的结果 JSON 也带最新列表，避免 Agent 复用过期编号。
- 操作光标：内容脚本在页面上挂 `#opensider-agent-cursor`（closed Shadow，`pointer-events: none`，z-index 低于拾取层）。`click` / `fill` / `hover` / `check` 等先 `scrollIntoView`，再把光标从上次位置（第一次从视口中心）按 0.2 插值滑到元素中心，到位或约 450ms 后再派发事件；点按播放涟漪并画一圈目标高亮。不引入 page-agent 的全屏拦截遮罩。`prefers-reduced-motion` 时瞬移。交互收集忽略该节点。空闲约 1.6s 后淡出。

读取：

| 方法 | 作用 |
|---|---|
| `getMeta` | url、title、description、canonical |
| `getReadable` | 正文纯文本（简单可读性抽取，截断） |
| `getInteractive` | 刷新并返回编号交互控件（text + elements） |
| `getUnsavedChanges` | 探测表单 / contenteditable / beforeunload 是否有未提交编辑 |
| `runScript` | 在当前 http(s) 标签执行 `args.code`（async 函数体）；`world` 默认 ISOLATED，可 MAIN；SW `chrome.scripting.executeScript`，超时与 JSON 结果封顶 |
| `getSelection` | 当前选区 |
| `getLinks` | 同源链接（text + href，截断条数） |
| `getOutline` | h1–h3 文本 |
| `queryText` | 一个节点的 textContent |
| `queryAll` | 匹配节点摘要；不带定位参数时等于当前交互列表 |
| `getAttribute` | `args.attribute` 对应属性 |
| `getValue` | input / textarea / select / 可填控件的当前值与标签 |
| `exists` | 是否找得到匹配节点 |

操作：

| 方法 | 作用 |
|---|---|
| `click` / `dblclick` | 滚入视口、Agent 光标滑到中心并涟漪、再按坐标派发 pointer/mouse 后点击 |
| `hover` / `focus` | 悬停或聚焦 |
| `fill` / `type` / `clear` | 填值 / 追加 / 清空：原生 setter + beforeinput/input/change；contenteditable 失败则 `execCommand`；combobox 点开再选 |
| `fillForm` | 一次填多个字段：`args.fields` 每项 `index` / `label` / `name` / `selector` + `value` |
| `select` / `check` | 原生 `<select>` 按 value 或 option 文本；自定义下拉同 `fill`；checkbox / radio / switch |
| `press` | 对焦点或指定元素派发按键（如 Enter） |
| `scroll` / `scrollIntoView` | 窗口滚动或滚到元素 |
| `waitFor` | 轮询直到元素出现，默认 8s，最长 20s |

视觉（Service Worker 截图，内容脚本只负责量元素）：

| 方法 | 作用 |
|---|---|
| `screenshot` | 当前可见视口；可选 `x,y,width,height` 裁切视口区域 |
| `screenshotElement` | 滚入视口后按元素包围盒裁切 |

`chrome.tabs.captureVisibleTab` 得到 JPEG，按 devicePixelRatio 裁切，最长边压到约 1280，质量约 0.72，保证 Native Messaging 帧小于 1MB。Host 把 base64 落成 `browser/screenshots/<id>.jpg`，结果 JSON 只保留绝对路径、宽高、mime。Agent 用已有 Read 打开该图片做视觉分析。v1 不拼整页长截图。

标签级操作由 Service Worker 执行：`navigate`（仅 http(s)）、`goBack`、`goForward`、`reload`。窗口级也走 SW（不经内容脚本）：`listTabs`、`switchTab`（`args.tabId` + 聚焦窗口）、`openTab`（`args.url` 新开标签，仅 http(s)）、`closeTab`（`args.tabId?`，默认当前活动标签）、`moveTabsToWindow`（`args.tabIds`，可选 `args.windowId`；没有则 `chrome.windows.create` 再 `tabs.move`）。`navigate` / `goBack` / `goForward` / `reload` / `closeTab` 执行前 SW 向目标标签发 `getUnsavedChanges`；若 `dirty` 且未带 `args.force=true`，返回失败并附上未保存字段摘要，迫使 Agent 改用 `openTab` 或先 `cursor/ask_question` 确认。`runScript` 由 SW 直接 `chrome.scripting.executeScript`（不经内容脚本 RPC）：`args.code` 最大约 80KB，默认 `world: "ISOLATED"`（可 `"MAIN"`），超时默认 10s、上限 20s；注入体包一层 async 函数，返回值 `JSON.stringify` 后回传，不可序列化则改成字符串。完成后刷新 `current.json`，并重写 `browser/tabs.json`。manifest 加 `windows`。

### Native Host

- Chrome / Edge / Brave 拉起 Host 时会把调用方 origin 放进 `argv`（macOS/Linux 为 `chrome-extension://<id>/`，Windows 再加窗口句柄）。`cmd/opensider` 只把 `install` / `pick` 当子命令；**剥掉 origin / `--parent-window=` / 纯数字句柄之后若没有子命令，就进 Host**。禁止把 origin 当成 unknown command 写 stderr 再 `exit 2`——那会让 Chrome 秒杀进程，侧栏永远收不到 `idle` / `agents`。
- 解析 Chrome Native Messaging 长度前缀帧（**禁止往 stdout 打日志**）
- 启动后立刻 `status=starting` 并应答 `hello`；CLI 探测在后台跑，**不得**挡住读循环或把 `hello` 拖到探测结束。探测有总时限（约 8s）；超时仍按已找到的二进制列名单并转 `idle`。一帧 header+body 一次 `Write`，避免半帧卡死 Chrome。
- spawn `~/.local/bin/agent acp`（PATH 不足时用绝对路径）
- 作为 ACP Client：`initialize`（声明 `parameterizedModelPicker`）→ `authenticate(cursor_login)` → 按侧栏指令 `session/load`、`session/new` 或尝试 `session/fork`
- 每个 `AcpClient` 是一条 `agent acp` 进程，同一时刻只能跑一轮 `session/prompt`。要并行跑多个会话时，Host 再拉一条进程（initialize + authenticate），按 ACP `sessionId` 把 `update` / 权限 / Cursor 方法 / `turn.end` 标回去。空闲进程复用，不在一轮结束后立刻杀掉。
- 禁止对正在 prompt 的进程再发 `session/load` / `session/new` / `session/fork`：切走或新建时用空闲进程（没有就新开）。
- 把 Side Panel 的 prompt/cancel/permission、会话新建 / 切换 / fork、模型切换转成 ACP；`cancel` / `permission.reply` / `cursor.reply` 打到发出该请求的那条进程
- 用本机系统对话框选出文件/文件夹的绝对路径（Chrome `<input type=file>` 给不出真路径）
- 用 `agent models` 列出账号可选模型，并结合 `session/new` 的 `configOptions`
- 把 Agent 的 `session/update`、权限请求、Cursor 扩展方法推给扩展
- 把页面快照和 `browser/tools.json` 写入工作区；监视 `browser/commands/`，转给扩展，再把结果写回 `browser/results/`（截图另存 `browser/screenshots/`）。`requestUserTakeover` / `requestUserInput` 由 Host 自己消化，不得把页面方法拦下。页面命令发出后若约 30s 还没有 `browser.result`，Host 仍写 `results/<id>.json`（`ok: false`，说明等扩展超时），避免 Agent 空等。

Host 是一份 Go 二进制（`cmd/opensider` + `internal/`）。`browser/tools.json` 由 `internal/protocol.ToolCatalog` 在启动时写入，不在 TS 里再维护一份。stdout 只给 Chrome，ACP 走子进程管道，日志只写 `~/.opensider/host.log`。`fs.pick` 时 exec 自己的 `pick` 子命令（独立进程才能把系统对话框拉到前台）。`hello` 不带 os；选文件分流用侧栏 UA。`page.pick` 到不了 Host。

### 产物目录与浏览（浏览器 / VS Code 策略）

产物列表的目录按钮走新命令 `fs.openDir`：Host 校验绝对路径并确认是目录后用系统文件管理器打开目录本身（macOS `open <dir>`、Windows `explorer <dir>`、Linux `xdg-open`），与「打开文件位置」的 `reveal`（选中文件）分开，避免目录按钮只把父目录选中。

「浏览」不把本机文件路径直接交给浏览器（`file://` 既不可靠也不安全），而是打开扩展自己的预览页 `src/preview/index.html?path=…&name=…`。普通侧边栏模式仍用 `chrome.tabs.create` 新标签打开；独立窗口（`isPanelWindow()`）下，非图片产物用 `window.location.assign` 在当前 popup 窗口内进入预览页并带 `back=1`，预览页在该参数存在时于 `.preview-header` 标题左侧渲染与会话详情/编辑器一致的无边框圆角 `ChevronLeft` 返回按钮（复用现有「返回 / Back」文案），点击执行 `history.back()`（无历史时 `window.close()`）回到原会话视图；图片产物（`item.kind === "image"`）不进入预览页，`ChatPane` 直接写入其现有 `preview` state，复用已有 `ImagePreview` 遮罩与 `onPreviewImage`（`fs.preview`）在当前会话上方预览，与点击图片附件完全一致，不新增查看器能力。预览页用 `preview` 端口连 Service Worker，发 `fs.read`；Host 用 `preview.ReadFile` 读文件（上限 32MB，按 512KiB 原始字节分片、每片独立 base64 编码，和图片预览共用分片协议）；预览页解码时复用 `image-preview.ts` 的 `bytesFromBase64Chunks`（逐片 `atob` 后拼字节，禁止把 base64 文本直接拼接再 `atob`——512KiB = 524288 字节不是 3 的倍数，每片有独立 `=` 填充，拼接后会 `InvalidCharacterError` 导致大文件加载失败），再按 MIME 渲染 markdown（复用侧栏 `Markdown`）、纯文本/代码、图片、PDF、沙箱化 HTML、音频/视频；图片分支复用侧栏 `ImageViewer`（见「图片预览」），在 `.preview-main.is-image` 的满高主体区里提供与会话预览一致的缩放 / 平移 / 复位 / 右键与快捷键复制；平移在任意缩放比（含适应窗口的初始比例）都生效，且始终夹在舞台边界内。只有 `artifact-preview.ts` 里的白名单扩展名会显示浏览按钮；不在白名单的文件即使能被 Host 读出也不显示入口。

产物列表是**逐轮**的：`beginTurn` 先把该会话的 `artifacts` 清空，只有本轮 Host 自动收集到非空列表才重新出现；因此没有产出的轮次不会继续挂着上一轮面板。列表整行标题栏用一个绝对定位的 `RippleButton` 铺满（标题文字和右侧按钮在上层），hover、点击和涟漪都覆盖整个顶栏；文件夹 / 箭头按钮各自 `stopPropagation` 或作为覆盖层之上的独立按钮，不触发折叠。

VS Code 面板当前**没有产物列表**（`App`/`ChatPane` 只渲染 `FilesChanged`，`uistate` 透传 `artifacts` 但没有 UI 消费），所以这次浏览器端落地后，VS Code 端没有可挂按钮的列表。后续若补产物列表，markdown 用 VS Code 原生 `markdown.showPreview`（已确认内置支持，无需额外扩展），其余文本/图片用 `vscode.open` 在新标签打开，目录用 `revealFileInOS`/`env.openExternal` 打开；不要为 VS Code 再造一个浏览器式预览页。

### 跨 Agent 续聊

消息上的「在其他 Agent 中继续」不再绑定 VS Code：不探测另一端是否安装，也不在文案或提示词里出现 VS Code / OpenSider / ui-state.json。生成的提示词只说明会话文件位置、如何按轮次截断，并明确「读不到就让我粘贴记录」，这样本地 CLI 和网页版 Agent 都能用。提示词本身不内嵌整段对话（体积不可控），读不到文件时由用户手动粘贴记录。

### Host 请求的可靠性与版本错配

扩展与本机 Host 是**两份各自更新的东西**：扩展随 release 走，Host 只在用户跑安装 / 更新 skill 时才被覆盖。于是「新扩展 + 旧 Host」是常态，而旧 Host 对不认识的消息只有一句 `default: return nil`——静默丢掉。用户看到的就是「拖进去了（提示都弹了）但附件栏没变化」，没有任何线索。三道门都要堵上：

- **Host 必须应答**（`internal/host/host.go`）：带 `requestId` 的消息走 `default` 分支时，回一条 `{type: "host.unsupported", requestId, command, error}`，侧栏当普通失败处理（`hostUnsupported` 文案 + 指向更新 Host）。新命令遇上旧 Host 从此是「一句明确的错」，不是无限等。
- **侧栏侧超时**（`App.tsx`）：`fs.save` / `fs.upload` 这类「发出去等回执」的请求带超时（20s），超时即报错并让那次调用返回空——不能让 `await` 悬死。`fs.pick` / `page.pick` 要等人操作（系统选择器、页面上点元素），不设超时。判定用「回调身份比对」：回执先 `delete` 再调回调，超时回调发现自己的函数已经不在表里就直接返回，不会双次结算。
- **版本错配要明说**：Host 的 `hello` 带 `version`；侧栏用 `isNewer(EXTENSION_VERSION, hostVersion)` 判断 Host 落后，落后就报一次（只报一次，避免刷屏），文案指向更新 Host / 看 `~/.opensider/host.log`。两边版本任何一边解析不出数字（本地 dev 构建）时就闭嘴。
- **提示要看得见**：上面这些失败都走侧栏的 `notice`（输入框上方一条可关闭的提示条），**不是** `error`——`error` 只在 `status === "error"` 时作为正文渲染，`ready` 时只是状态药丸的 `title` tooltip，而拖入 / 粘贴失败恰恰发生在 `ready` 状态下，用 `error` 等于没提示（用户的原话是「拖进去了但附件栏没变化」）。文案口径见 REQUIREMENTS「聊天」第 16 条：按钮叫它自己的名字（「添加附件 / Add attachments」）、位置写「输入框底部 / under the input field」、不出现「回形针」这类图标外号，面向用户也不出现 `Host`（统一叫「本地桥接程序 / the local bridge」，`versionBridge` 与 `hello` 版本错配提示同一套词）。

拖入文件的取数链路也按「不许只有一条路」重写（`packages/extension/src/sidepanel/file-drop.ts`）：每个 `item` 先试 `webkitGetAsEntry()`，拿不到 entry 就用同一个 item 的 `getAsFile()`；**有 entry 时也把 `getAsFile()` 的结果带着**，作为 `entry.file()` 失败或迟迟不回调（3s 超时）时的兜底；一个 entry 都没有、item 也拿不到文件时，才退回 `dataTransfer.files`（放在最后是为了不重复：真拖拽里 `files` 与 `getAsFile()` 是同一批对象，两边都收会变成两份附件）。整条链路跑完一个文件都没有、也没跳过任何文件时，侧栏报「读不出拖入的文件」——用户至少知道拖拽这条路没通。

### 日志轮转（host.log）

`internal/log` 每次写之前先看两件事：当前文件加上这一行会不会超过 `MaxBytes`（2MB），以及文件的修改日期是不是还停在「今天」（本机时区）。任一不成立就把 `host.log` 改名成 `host.log.<YYYYMMDD-HHMMSS>`，再按名字倒序只留最近 `MaxFiles`（5）份。**正在写的那份路径永不变**，所以 README 表格、`doctor`、skill 里的 `tail -n 12 ~/.opensider/host.log` 都不受影响；日期规则保证长期挂着的 Host 跨天也会切片，不会把几天混在一个文件里。

几个不动声色的细节：改名失败（Windows 上用户可能正用编辑器占着这个文件）时记一个 60s 的退避时间戳，期间不再尝试——否则每写一行都要失败一次；调用方完全无感，切片不影响当次写入；历史片只按名字删，不做「按内容/时间排序」的重活（`internal/log/log_test.go` 覆盖大小切片、跨天切片、保留份数、以及切片不丢行）。

## 工作区布局

```
~/.opensider/
  runtime/
    opensider                # 唯一 Go 二进制（Windows 为 opensider.exe）
    claude-acp/              # prefix-local @agentclientprotocol/claude-agent-acp（无 admin）
      node_modules/.bin/     # claude-agent-acp；已在 AgentSearchDirs
    codex-acp/               # 同理存 @agentclientprotocol/codex-acp
      node_modules/.bin/     # codex-acp；同样在 AgentSearchDirs
  workspace/                 # ACP session cwd
    AGENTS.md                # 页面协议说明，会话开始就会被读到
    outputs/                 # 用户会打开的任务产物；Ensure() 每次 0755 创建
    browser/
      tools.json             # 机器可读方法目录，Host 启动时写入（含 outputsDir）
      current.json           # 当前标签：tabId, url, title, updatedAt, target（Agent 的命令路由目标）
      tabs.json              # 全部普通窗口/标签：tabId, windowId, title, url, active, pinned, restricted, control
      snapshot.md            # 交互控件列表 + 可读正文
      interactive.md         # 仅编号交互控件，填表/点击先读这份
      commands/<id>.json     # Agent 写入的页面命令
      results/<id>.json      # 扩展写回的结果
      screenshots/<id>.jpg   # 视口 / 元素截图
      pasted/<id>.jpg        # 用户从输入框粘贴的截图
      uploads/<name>         # 拖进侧栏的文件 / 文件夹（复制一份，浏览器不给本机路径）
      native-ui.json         # 最近 50 条原生 UI 事件（alert/confirm/...）
  session.json               # 最近一次选中的 ACP sessionId（兼容旧版）
  ui-state.json              # 侧栏权威状态（会话列表/消息/偏好）；扩展卸载后仍在
  extension-path             # 用户选定的扩展目录（单行绝对路径，`opensider extension-dir` 读写）
  release-check.json         # 最新 Release tag 的 30 分钟缓存
  host.log                   # 正在写的那份；历史片是同目录的 host.log.<YYYYMMDD-HHMMSS>
```

### `opensider result <id>`（阻塞等结果）

Agent 写完 `browser/commands/<id>.json` 后要等结果。过去只能靠提示词里的「文件还没出来就等一下再读」，实际表现就是 Agent 手写 `sleep 5; cat ...` 轮询，一个简单任务也要等上十几秒。现在二进制多一个子命令：

```
opensider result <id> [--timeout 120]
```

它在进程内等 `browser/results/<id>.json` 出现（150ms 一次，默认超时 120s，超时退出码 64 并打印一行错误），出现就把文件原样打到 stdout。Agent 用一条命令就能「写命令 → 拿到结果」，不必再拼 sleep 轮询；`AGENTS.md` 里明确要求这样做，并禁止 `sleep` 等等待写法。它只读文件、不碰 Host，也不改变命令协议。

解压后的扩展**不在** `~/.opensider` 下：它的位置由用户在安装时选定（skill 先问，建议 `~/OpenSider`，`paths.DefaultExtensionDir()` 只在没读过记录时兜底），并记在 `~/.opensider/extension-path`（`opensider extension-dir` 读写）。不默认放下载目录：那是「清理下载」和清理工具的常客，删了扩展就一直失效到重新加载。点目录在系统文件选择器里默认不可见，而「加载已解压的扩展程序」是用户手动的一步，放在看得见的地方才做得下去。

侧栏状态（语言、会话目录、消息、选中项、权限模式、模型、抽屉）写两份：`chrome.storage.local` key `opensider/state` 是热缓存；权威副本是 `~/.opensider/ui-state.json`（不进 workspace，免得和 Agent 文件混在一起）。Host `hello` 之后发 `{ type: "ui.state", state }`（没有文件则 `state: null`）。侧栏 `ui.state.set` 把同一份 JSON 交给 Host 落盘，带 `savedAt`。扩展存储为空或 `savedAt` 更旧时用 Host 灌回；**空会话表不得覆盖已有镜像**（避免重装后首帧空态把历史写丢）。Host 只另记 ACP `sessionId` 到 `session.json`，方便 `session/load`。

`hello` 之后的每一次镜像推送由 `host-mirror.ts` 的 `acceptHostMirror` 单独裁决，和 hydration 时那次 `preferHostState` 不是一回事：hydration 比的是「镜像」与「**那一刻**的本地快照」，所以镜像只要在 hydration 之后写过一次就永远显得更新，于是每次 SW / Host 重连都会把内存整份倒回旧镜像（刚切好的 Agent 变回上一家、正在流的正文和刚发的消息一起消失，2026-11-17 用户报过）。现在只有三种情况接受回灌：面板还没有 hydration 快照（重装 / 换机器）、镜像有历史而内存没有、镜像确实比面板最近一次写出的 `savedAt` 新；内存有一轮在跑（正文故意没落盘）或有改动还在防抖窗口里，一律拒绝。另一侧也补了一道：`status: ready` 时「谁真的连着」以 Host 报的 `hello.providerId` / 刚发出的连接请求为准，不信任可能被旧镜像改写过的选中态；点已连着的那家 Agent 时会自己把显示纠正回来，而不是因为 `requestConnect` 直接 return 而「点了没反应」。

状态随历史膨胀（工具输出虽先截到 8KB 再写入，很多条消息加起来仍会远超 1MB），而 Native Messaging 单帧上限 1MB——所以两个方向都做了分片：镜像 JSON 超过单帧阈值（700KB）时不再发整条 `ui.state` / `ui.state.set`，改发同类型消息的切片形态 `{ index, total, data }`（每片原始文本 256KB，按 UTF-8 / 代理对边界切；wire 上经 JSON 转义后仍远低于 1MB）。**阈值与片大小一律按 UTF-8 字节计**：扩展侧 `utf8Length` 自己数字节（JS 的 `length` 是 UTF-16 码元数，中文按字符数估会低估到三分之一）；Go 侧发送改用 `native.Marshal`（不转义 HTML——默认 `json.Marshal` 把 `<` 撑成 `\u003c`，事故当天 1,048,513B 的状态正是这样被顶到 1,099,121B 越过上限）。Host→扩展的分片由 SW（`background.ts` + `state-transfer.ts`）重组，重组完成才 `broadcast` 并写入 `lastUiState` 回放缓存；扩展→Host 的分片由 Host（`internal/host/uistate_wire.go`）重组后走同一个 `uistate.Save` 守卫。小状态保持单帧原样（两种形态字段互斥：带 `total` 即切片）。配套三处加固：(1) `internal/native` 读取循环遇到超限帧时**按声明长度跳过**而不是清空缓冲——清空会让后续字节按错位的长度前缀解析、流永久错乱（2026-09-18 事故：镜像从此静默停更），跳过则下一帧自动对齐；超过 64MB 的荒谬帧头直接断开连接让 SW 重连。(2) 读取侧单帧上限放宽到 16MB（浏览器→Host 方向 Chrome 没有 1MB 限制，旧版扩展还在发 >1MB 的单帧状态，先收下、由空态守卫兜底）。(3) 扩展本地热缓存写失败（配额等）只打警告，不阻断向 Host 的镜像写入——`chrome.storage.local` 只是缓存；同时给扩展加 `unlimitedStorage` 权限，大历史本来就不是缓存该被截断的理由。

`current.json` 示例：

```json
{
  "tabId": 128,
  "url": "https://example.com/docs",
  "title": "Example Docs",
  "updatedAt": "2026-08-26T03:40:00.000Z"
}
```

命令文件：

```json
{
  "id": "cmd_01",
  "method": "click",
  "args": { "text": "Sign in", "nth": 0 }
}
```

结果文件：

```json
{
  "id": "cmd_01",
  "ok": true,
  "method": "getReadable",
  "data": { "text": "..." }
}
```

命令默认超时 20s（`waitFor` / 导航可能更久）。失败结果带 `ok: false` 和错误信息。Host 在约 30s 仍未收到扩展回包时也会写一份失败结果，避免 `results/<id>.json` 缺失。文本结果约 200KB 截断。截图走 JPEG 压缩，结果 JSON 不内嵌像素。操作类命令成功后刷新 `current.json` / `snapshot.md` / `interactive.md`。侧栏把 `browser.command` / `browser.result` 写成当前轮 assistant 的 `tool-call`（`toolCallId` 为 `browser:<id>`），跟 ACP 工具同一套 `ToolCard`，不挂 Header。

Host 在 `session/new` 之前写好 `AGENTS.md` 和 `browser/tools.json`，这样 Agent 一进工作区就能感知读、操作、视觉、交互快照、标签/窗口方法和手动接管/提问。`workspace.Ensure()` 在 Host 启动和 `install` 时创建 `browser/` 子目录以及 `outputs/`（0755），并重写 `AGENTS.md` / `CLAUDE.md` / `browser/tools.json`。`tools.json` 的 `version` 随协议字段变更递增（现为 17），并带 `outputsDir: "outputs"`；不再包含 `reportArtifacts`。Agent 应把用户会打开的 html / pdf / md / 图片写到 `outputs/`（相对工作区 cwd），不要丢在根目录；草稿和临时文件不限。Host **不**拦截 Write / Shell，也不把根目录写入改写到 `outputs/`——这是 AGENTS.md + 目录布局引导，不是写拒绝列表。SW 在标签/窗口变化时（250ms 防抖）发 `tabs.update`，Host 写 `browser/tabs.json`。`listTabs` 结果与该文件同形，给需要立刻拿到列表的命令用。`page.update` 同时写 `interactive.md`。

产物不再由 Agent 上报：Host 不再把 `reportArtifacts` 登记为 Host 方法、不写入 `tools.json`，命令监视也会忽略旧的 `reportArtifacts` 命令文件。产物由 Host 代码在每轮 `prompt` 前后自动收集：prompt 前递归快照工作区 `outputs/`（仅普通文件，跳过隐藏文件/目录和符号链接，记录文件大小与修改时间）；prompt 正常返回（非错误、未被 `interrupt` 顶掉）后再次扫描，挑出新增或大小/修改时间发生变化的文件，按修改时间倒序取前 30 个，转为与附件同规则的 `{path, name, kind}` 列表。多会话并行的归属：prompt 开始和结束时若观察到其他非 utility runtime 也处于 `prompting`，或这一轮期间 `promptGen` 因别的轮次开始而变化，则视为重叠轮次，只保留路径（工作区相对或绝对形式）在该 runtime 本轮工具调用线索（`turnMentions`）中被提到过的文件，其余跳过。结果在 `turn.end` 之前以 `{ type: "artifacts", items, sessionId }` 推给侧栏，`sessionId` 是发起这一轮的 ACP 会话；侧栏按 `localIdForAcp` 精确映射后 **整表覆盖** `Session.artifacts`（新表不含 `missing`，上次打开位置失败留下的失效标记一起清掉）。空列表不发送，侧栏继续隐藏；错误/打断轮次不发送，`beginTurn` 已清空上一轮产物。侧栏 `fs.reveal` 让 Host 调系统文件管理器打开目录并选中该文件。路径不存在时 Host 回 `{ type: "fs.revealed", path, missing: true, error }`，不能只打日志；侧栏按 `path` 把该条 `missing: true` 写进 `Session.artifacts` 并随会话持久化。其它 reveal 失败（空路径、非绝对路径、系统文件管理器报错）也回 `fs.revealed` + `error`，但不标 `missing`，按钮保留。成功打开不回结果。

reveal 的平台实现分在 `internal/reveal/reveal_{darwin,linux,windows}.go`：macOS `open -R <path>`；Linux 先 `dbus-send … FileManager1.ShowItems`（path 转 `file://` URI），失败退 `xdg-open <dir>`；Windows 用 `explorer.exe /select,"<path>"`。**Windows 这条不能交给 Go 拼参数**：`explorer.exe` 不按 `CommandLineToArgvW` 解析命令行，而 `os/exec` 只要参数里含空格就把整串加引号，拼出来是 `explorer "/select,C:\a b\c.txt"`——explorer 认不出 `/select` 开关，只会弹一个与目标无关的窗口。路径带空格时必现，而 Windows 主目录/用户名带空格极常见，所以这不是边角。做法是自己拼命令行（`SysProcAttr.CmdLine` 原样交给 `CreateProcess`），等价于手敲 `explorer.exe /select,"C:\a b\c.txt"`。拼装函数 `explorerSelectCmdLine` 与断言放在**不带 build tag** 的 `reveal.go` / `reveal_test.go` 里：写进 windows-only 文件就只有 Windows 跑得到，本机与 CI 都测不了。explorer 成功也常返回 1，按老规矩容忍；`CmdLine` 真起不来（含双引号等非法情形）才退到打开所在目录。

**主世界钩子的注入时机（native UI 与页面活动态共用）**：这两层都必须改**页面自己的 JS 世界**（主世界）里的原生 API，而主世界一旦被动过，页面就能探测到——`Function.prototype.toString` 不再是 `[native code]`、`HTMLDocument.prototype` 上多出自有的 `hidden` / `visibilityState` / `hasFocus`、`window` 上多出 `__opensiderNativeUi` / `__opensiderActivity` 两个不可配置全局。实测（`scripts/verify-page-tamper.mjs`，干净 Chromium vs. 装了扩展的 Chromium 逐项对比）这就是 11 个非原生入口 + 2 个全局的「篡改指纹」，而抖音这类站点在加载期做环境自检、判定环境脏就拒绝初始化自己的播放器。所以：

- **不声明成常驻 `content_scripts`，也不交给 CRXJS 的 ESM loader**。两个钩子由 `packages/extension/scripts/build-page-hooks.mjs` 单独编成**经典脚本**（IIFE、无 import/export、固定名 `page-hooks/native-ui-hook.js` / `page-hooks/activity-hook.js`）。为什么非得这样：CRXJS 给内容脚本生成的是 `assets/xxx-loader-*.js` + `await import("…")`，而**同一个模块在同一个文档里只会求值一次**——面板关掉我们卸载钩子之后，再注入就是空转，Agent 在页面刷新前一直失明（实测：`getNativeUi` 直接报「could not be installed」）；loader 还是异步的，`executeScript` 返回时钩子尚未在听，紧接着的那次调用会把钩子装成「没有 caller token」的状态。经典脚本两个问题一起没了（固定名也顺带干掉了原来那条「登记进 manifest 只为回读 hash 文件名」的 `exclude_matches` 写法）。
- **按需注入**：`background.ts` 的 `injectPageHook(tabId, name)` 用 `chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: "MAIN", files: ["page-hooks/…js"] })` 注入，经典脚本在 `executeScript` resolve 时就已落位；钩子自身的 `if (host[KEY]) return` 保证重复注入幂等。触发点是「侧栏开着（或该标签正被一个后台任务使用）+ Agent 触及该标签」：`port.onConnect`（面板打开时的活动标签）、`dispatchCommand`（每条命令都先 `armActivity`，读完原生 UI 事件后按需补注入 native UI 钩子）、`runNativeUiMethod`（`getNativeUi` / `setDialogPolicy` 不再报「reload the tab」，而是先补注入再重试）。
- **为什么不再靠 `run_at: document_start`**：内容脚本是经典脚本，CRXJS 会把它们编成 loader + `await import("…")`，真正的代码要等模块 fetch + 编译。实测（改之前）页面自身首个 `<script>` 已经在 ~18ms 跑完，钩子到 ~39ms 才落地，等于在页面初始化**进行到一半**时把 API 换掉，比 `document_start` 更糟。按需注入没有这个尴尬：装上时页面早就初始化完了，我们只在「Agent 要动手」的语义下改环境。现在钩子是经典脚本，真要回到早注入也已经能真「早」了。
- **感知不受影响**：`browser/tabs.json` / `current.json` / 「当前活动标签」全部来自 SW 的 `chrome.tabs` / `chrome.windows`，以及隔离世界的内容脚本；主世界注入范围收窄不会动到它们。
- **未触及的页面必须逐项一致**：`scripts/verify-page-tamper.mjs` 把「什么都别动」变成 CI 能查的断言（未触碰页面 0 个非原生入口 / 0 个全局 / `Object.getOwnPropertyNames(HTMLDocument.prototype) === ["constructor"]`；触及后钩子到位；释放后还原到与未触碰时**完全一致**；再触及能第二次装上；页面抢走钩子时扩展自愈）。
- **释放即卸载**：`releaseActivity()`（侧栏收起且任务已收工 / 最后一个面板端口断开且无后台任务 / 扩展重置）除了解除武装，还会调 `releasePageHooks()`：两个钩子把包过的入口换回捕获到的原函数、`EventTarget.prototype` 与 `document` 原型上的补丁移除、并把各自挂在 `window` 上的全局删掉（所以是 `configurable: true`）。因为钩子是经典脚本，之后再次触及会**重新执行**并重新装上。
- **caller token 与自愈**：钩子里的 token 认领逻辑收在 `packages/extension/src/hook-caller.ts`（单测覆盖）——`handshake` 把「没装」「被页面拿了」「就是你」三件事分清楚（第一个长得像 token 的调用者拿到它；`release` 永远不认领）。SW 每次调用前先 `handshake`，拿到 `authorized: false` 就知道页面抢了钩子，于是 `reseatPageHook()`：删掉旧实例 + 重新注入，下一次调用即可认领（有界：每次调用最多重新装一回，不会被来回拖住）。代价写在明处：页面抢走的那一层包装会留在页面上（原函数在它的闭包里，我们无法替它还原），行为仍是透传；活动态那层补丁属于我们持有的实例，照旧能还原。
- **已知代价**：注入之前（页面刚打开、Agent 还没碰过）弹的原生对话框不会被记录、也不会被代答；`file-chooser` 拦截同理。这是「不给没在用的页面留痕」换来的，写进 `REQUIREMENTS.md` 第 15 条的边界与 `agents.md`。

**原生 UI 感知与代答**：页面调 `alert` / `confirm` / `prompt` / `print()` / `window.open()`，或点 `<input type=file>` 唤出系统选择器时，扩展要把这件事变成 Agent 能读的事件，并在被授权时同步代答。这些 API 全在页面的 JS 线程里，Chrome 扩展没有别的入口，所以做法是**主世界注入 + 预推策略**：

- `src/native-ui-hook.ts` 是主世界钩子（按上面的「主世界钩子的注入时机」按需注入，`all_frames: true`），在闭包里包住那几个入口，只往 `window` 挂一个不可配置、带 token 校验的 `__opensiderNativeUi`（token 只走 `chrome.scripting.executeScript` 的 args，页面拿不到）。每次调用先生成事件，再决定「放行（调原生）/ 代答（直接返回策略值）」。
- **拉取式，不走 postMessage**：主世界没有 `chrome.*`，所以钩子只负责缓冲事件和持有策略，SW 在命令前后用 `executeScript` 在 `allFrames` 里读回来（`read` / `setPolicy`，token 校验）——没有 relay 文件，也不需要页面配合。
- **默认 `observe`**：只记录、真弹窗照旧。因为放行后我们拿到返回值，所以**用户自己答案是 true/false 还是那段文本都能记下来**。`answer` 模式必须 Agent 显式 `setDialogPolicy` 打开，带过期时间（默认 120s），过期自动回 `observe`——否则用户之后正常浏览时的弹窗会被静默吞掉。
- **为什么不能「挂起等答复」**：`confirm` / `prompt` 是同步 API，代答必须在调用当帧返回，所以策略只能提前推下去缓存。这也决定了工具面的形状：先 `setDialogPolicy`，再触发那一下点击，而不是弹出来再回答。
- 事件汇总：SW 按 tab 留最近 50 条并转发 Host（`browser/native-ui.json`）；命令执行期间到达的事件**并进该命令的结果**（`data.nativeUi`），Agent 点一下就知道弹了什么，不必再读文件。
- 覆盖与边界：JS 弹窗（alert/confirm/prompt）、`print()`、`window.open()`（含被拦下时返回 null）、`<input type=file>` 的 `click()` / `showPicker()` 都能感知，除文件选择器外都能代答。**真正的浏览器 / 系统 UI 做不到**——权限授权框、HTTP 认证框、下载气泡、系统文件选择器窗口、证书警告。只有 `chrome.debugger`（CDP 的 `Page.handleJavaScriptDialog`、`Page.fileChooserOpened` + `DOM.setFileInputFiles`、`Browser.setPermission`）能看能操作，代价是「正在调试此浏览器」横幅 + 与 DevTools 互斥 + `debugger` 权限。做与不做都要写进 `agents.md`，别让 Agent 去猜一个不存在的能力。
- 工具面：新增 `getNativeUi`（事件 + 权限状态 + visibility/fullscreen/beforeunload）与 `setDialogPolicy`，`browser/tools.json` 的 `version` 8 → 9。

**页面活动态（可见 / 有焦点）**：浏览器窗口被盖住、被最小化、或标签不在前台时，Chrome 把页面标成 `hidden`：`document.visibilityState === "hidden"`、`document.hasFocus()` 为假、`requestAnimationFrame` 不再回调、定时器降频（hidden 1/秒，5 分钟后 1/分钟）。不少站点据此自行暂停（懒加载、动画组件、把点击挡在「未激活」遮罩后面），后台跑页面自动化就卡住。扩展侧的处理是把「页面读到的状态」改掉，而不是去动窗口：

- `src/activity-hook.ts` 同样按需注入的主世界钩子（`world: MAIN`、`allFrames: true`），**默认完全惰性**，只往 `window` 挂一个不可配置、带 token 校验的 `__opensiderActivity`（与 native UI 钩子同一套 caller-token 风格；token 只走 `chrome.scripting.executeScript` 的 args，页面拿不到，所以页面无法自己开关）。被武装后：`document.visibilityState` → `visible`、`document.hidden` → `false`、`document.hasFocus()` → `true`；在 `EventTarget.prototype` 上拦掉 `visibilitychange` / `blur` / `pagehide` / `freeze` 的监听注册（含 `document.onvisibilitychange` 访问器），页面因此不会自己暂停；真的被隐藏时把 `requestAnimationFrame` 回退成 ~16ms 定时器（等帧的页面/脚本才会继续跑）。解除武装即**还原原始 descriptor 与函数**，不留常驻 hack。
- 生命周期由 SW 定：只要还有侧栏端口（`sidebars` 非空），就对「Agent 正在动的标签」武装——面板打开时的活动标签、以及 `requestPage` / `dispatchCommand` 每次触及的标签（`openTab` / `switchTab` 换页自然跟上），同时把这些标签的 `autoDiscardable` 置 false，避免后台被 Chrome 直接丢弃。**最后一个侧栏端口断开**（侧栏收起）就把全部标签解除武装、`autoDiscardable` 还原。SW 重启或页面导航会丢掉武装状态，靠「用到就重新武装」自愈（注入是幂等的）。
- 不抢焦点：不 `windows.update({ focused: true })`、不取消最小化、不主动 `tabs.update({ active: true })`——用户看得见的窗口行为一点不变。
- 边界（写进 `agents.md`，不许吹）：这层只改**页面可见的 API**，让页面自己认为可见；Chrome 自己的后台降频 / 渲染降级取消不掉（只有 `chrome.debugger` 的 CDP 能，代价同第 15 条），所以后台执行可能比前台慢，不等于「强制前台渲染」。另外**武装之前**页面已经注册好的 `visibilitychange` 监听会照旧收到事件——钩子是「用到才注入」，页面大概率早就注册完了，所以这条不是边角而是常态；`window.onblur` 这种 `on*` 属性我们只托管 `document.onvisibilitychange`。
- 工具面：`browser/tools.json` 加静态说明项 `pageActivity`（「面板开着时，Agent 在动的标签被强制为可见 / 有焦点；窗口不被抢焦点」），`version` 9 → 10；`getNativeUi` 报的 `visibility` 就是强制后的值。

**页面自己的浮层（模态框 / 抽屉 / 遮罩）**：点一下按钮之后，站点常常不是在原地变，而是弹一个**页面自己**的层（`role=dialog`、`aria-modal`、`<dialog open>`、高 z-index 且 fixed/absolute 盖住可观察面积的容器）。这层不在浏览器原生弹窗那套里，Agent 很容易把「弹了模态框」当成「点了没反应」，重复点或直接告诉用户没效果。做法：

- 页面方法 `getOverlays`：在开放 Shadow DOM 与同源 iframe 里找出上面那几类层，每条带 `role` / 可读标题 / 正文摘录 / `zIndex` / 盖住视口的比例 / 是否几乎铺满，以及背景被 `inert` 或 `aria-hidden` 的迹象。判定逻辑抽在纯函数里（拿样式与属性喂它），DOM 收集部分在 `interactive.ts` 旁边的 `overlays.ts`，跟交互快照一样忽略我们自己的光标与拾取层。
- **操作类命令自动带上**：SW 在 `isActionMethod` 的命令跑完后再拉一次浮层快照，把结果挂进 `data.overlays`——但只在**集合出现或变化**时挂（按 tab 记上一份签名），没变化就不往结果里塞噪音。它和 `data.nativeUi`（浏览器原生弹窗）互补，看局面时两个都要看。
- 同一份快照发给 Host 落盘 `browser/overlays.json`（没有浮层就写空表，不留下上一次的旧值），Agent 随时可读。
- 工具面：`browser/tools.json` 的 `version` 10 → 11；`agents.md` 里写清「动作后先确认预期变化有没有发生」的整套流程。

## 多会话与 fork

工作区仍是一个。ACP 会话可以有多条，侧栏用本地 `id` 和 `acpSessionId` 对应。

**列表排序按 `createdAt` 倒序**（置顶组按 `pinnedAt`），分组归属也看 `createdAt`，不看 `updatedAt`：多个会话并行时每一轮流式都会刷新 `updatedAt`，按它排序会让列表在会话之间来回换位（用户报的「一直闪动」）。会话卡片上显示的时间仍是 `updatedAt`（「最近用过」才是用户要看的那个时间）。

**工作区命令的会话归属**（`browser.*` / `requestUserTakeover` / `requestUserInput`）以及自动产物的重叠归属多会话并行时不能靠「谁在跑」猜：

- 每个 runtime 记一份最近工具调用的文本环形缓冲（`tool_call` / `tool_call_update` 的 `title` + `rawInput`，最多 24 条、5 分钟有效），只在它 `prompting` 时累积；
- 命令文件到达时，用命令 `id` 在缓冲里找：**只有一个 runtime 提到过这个 id** → 就是它；都没提到就退一步看谁最近碰过 `browser/commands` —— 仍然只有一个 → 就是它；
- 还是认不出（≥2 个候选）就**不认领**（不推 `sessionId`），侧栏在「只有一个会话在跑」时才兜底，绝不把产物写给当前选中的会话；
- 认领结果用于 `artifacts` / `browser.command` / `browser.result` 三条消息的 `sessionId`。

```
chrome.storage.local 与 ~/.opensider/ui-state.json（同形）
  savedAt?: ISO time           # 镜像比较用
  locale: "en" | "zh"          # 首次无偏好：浏览器 UI 中文→zh，否则 en
  theme: "light" | "dark" | "system"  # 首次无偏好：system；system 跟 prefers-color-scheme
  selectedId: <local session id>
  selectedModelId?: string     # 具体模型 id；auto / 空 = 不指定，不调用 set_model
  agentMode: "ask" | "workspace" | "auto" | "unattended"  # 默认 ask
  selectedProviderId?: string
  onboardingCompleted?: boolean
  selectedModelByProvider?: { [providerId]: modelId }
  sessionsOpen?: boolean       # 右侧会话抽屉是否展开
  sessionDrawerWidth?: number  # 抽屉宽度，默认 248
  sessions[]:
    id, acpSessionId?, title, titleManual?, createdAt, updatedAt
    pinnedAt?                  # ISO；有值即置顶
    archivedAt?                # ISO；有值即已归档，正文在 sessions/<id>.json
    artifacts[]?               # Host 自动收集覆盖写入 {path,name,kind,missing?}；missing 在 reveal 找不到文件后写入，下一轮自动收集整表覆盖会清掉
    parentId?, forkedFromMessageId?
    pendingForkContext?        # 下一条 prompt 要带的节点前文
    acpByProvider?             # { [providerId]: acpSessionId }；换 Agent 不丢本地消息
    messages[]               # assistant 带 modelId / modelName，首段流式写入时盖上；结束时写 durationMs
```

### 会话归档（状态体积的硬上限）

侧栏状态是「全部会话正文」一份 JSON，历史越长越危险：它既在面板内存里，也要经扩展端口发给 Service Worker（单条消息上限 64MiB），再分片镜像到 `~/.opensider/ui-state.json`。2026-11 的真实事故就是状态涨到 60MB+ 后端口发送失败，旧端口没拆，整轮回复被重复渲染。归档解决的是**体积**，不是删除：

- **触发**：面板 hydration 且 Host 镜像就绪后 3 秒、以及之后每 30 分钟检查一次（`ARCHIVE_CHECK_MS`），一轮在跑时跳过。候选 = 非置顶、非当前选中、非在跑、且正文非空的会话。
  - 先归档 `updatedAt` 超过 30 天的（`ARCHIVE_AFTER_MS`）；
  - 再按 `updatedAt` 从老到新归档，直到整份状态估算体积 ≤ `ARCHIVE_TARGET_BYTES`（12MB）；只有估算 > `ARCHIVE_BUDGET_BYTES`（16MB）才触发这一步。体积按每条消息的文本 / 工具参数 / 结果长度估算，不为了量体积去 `JSON.stringify` 整份状态。
- **归档动作**：面板先把当前状态 flush 一份，等 Host 的 `ui.state.saved` 回执确认这份状态的正文已经落盘，再发 `session.archive{requestId,ids}`。Host 只在 `sessions/<id>.json` 确实存在时才给该会话写 `archivedAt`、把 `messages` / `todos` / `artifacts` / `pendingForkContext` 从索引里清空（正文仍在 `sessions/<id>.json`，`writeSplit` 对 `archivedAt` 非空的会话**跳过正文写入并保留旧文件**，`hydrate` 也**不**把旧正文灌回侧栏），并回 `session.archived{requestId,archivedAt,ids,skipped}`；面板按 `ids` 清空自己的正文。没有正文文件的会话进 `skipped`，面板**不清**（宁可这一轮不归档，也不能丢正文）。会话元数据留在列表里，侧栏抽屉底部出现「已归档」分组（默认折叠）。
- **恢复**：侧栏发 `session.restore{requestId,id}`；Host 从 `sessions/<id>.json` 读回正文，按 256KB 分片回 `session.restore{requestId,index,total,data}`（沿用 `ui.state` 的分片切法，Host→扩展单帧 1MB 限制下也安全）；面板用 `StateChunkSink` 重组、`hydrateSession` 解析后写回会话，清掉 `archivedAt`，`updatedAt` 置为当前时间（避免下一轮检查立刻又把它归档）。恢复失败（文件丢了）显示一条 i18n 提示，会话保持归档。
- **不变式**：归档不删除任何文件；置顶 / 当前选中 / 在跑的会话永远不会被自动归档；归档后的会话仍可删除（删除时才随索引移除而清理正文文件）。恢复是显式用户动作，不自动发生。

协议：

| 侧栏 → Host | Host 行为 |
|---|---|
| `agent.connect` | 按 `providerId` 拉起对应 ACP：先握手新进程，成功后再停旧 runtime；进行中报 `connecting` + `agent.progress` |
| `agent.cancelConnect` | 取消进行中的 `agent.connect`（`ready` 时空操作）。杀掉正在握手的新进程，不拆已 ready 的旧 runtime；有旧 runtime 则恢复 `currentAgent` 并报 `ready`，否则回 `idle`。用 `connectSeq` 作废进行中的 connect，避免取消后迟到的 `ready` |
| `session.new` + `requestId` | 在空闲（或新开的）ACP 进程上 `session/new`，回 `session` 时原样带回 `requestId`。不打断正在跑的进程 |
| `session.use` + `sessionId` + `requestId` | 该会话已在某进程上且正在跑则只回 `session`（replay，带 `requestId` + **`running: true`**），不 `session/load`；否则在空闲进程上 `session/load`，失败则 `session/new`（回执带新 id + `requestId` + `created: true`）。**面板看到 `created: true` 必须把本地历史写成 `pendingForkContext`**（同 fork 失败那条路），否则下一条消息不带前文，Agent 会「断片」 |
| `session.fork` + `sessionId` + `requestId` | 在空闲进程上先试不稳定的 `session/fork`（整段历史）；失败则 `session/new`；回执带 `requestId` |
| `session.archive` + `requestId` + `ids` | 逐条确认 `sessions/<id>.json` 存在后写 `archivedAt` 并清空索引正文，回 `session.archived{requestId,archivedAt,ids,skipped}`。文件不在的 id 进 `skipped`，绝不归档 |
| `prompt` 可带 `sessionId` + `requestId` | 绑到已持有该会话的进程，或空闲进程 `session/load` 后再 prompt。同一会话已有一轮在跑且 Agent 支持 native steering 时走 `steer`（见「运行中消息」）；否则拒绝并回 `{type:"prompt.busy", requestId, sessionId}`。不同会话并行。**拒绝不得静默**：面板把刚上屏的那条用户消息收回队列、保持 running，等 `turn.end` 后按排队顺序再发（见「后台任务」）。若 `session/load` 失败被迫换新会话，用带该 `requestId` 的 `session` 回执（`created: true`）通知侧栏更新绑定并补前文 |
| `prompt` + `steer: true` | 运行中发送且消息可 native steering 时使用：Host 调 `acp.Client.Steer` 注入当前 turn，不取消原 turn；附件 / skill / 不支持时由侧栏保留在队首，等 `turn.end` 后按正常队列发出。 |
| `prompt` + `interrupt: true` | 仅保留给内部通道消息（如接管卡片后的 control nudge）与旧客户端兼容，用户发送不再使用。Host 先对在跑的 runtime 发 `session/cancel`，**等那一轮 return**（有上限，超时就照样往下走）再开始新的一轮；被顶掉那轮结束时 `turn.end` 带 `interrupted: true`，侧栏只结算时长与内容、**不清 running、不 flush 队列**（新一轮已经在跑） |
| `cancel` 可带 `sessionId` | 只取消该 ACP 会话所在进程的一轮；**找不到该会话就不动手**（早期会「随便挑一个 prompting 的进程」取消，导致 B 的停止杀掉 A 的任务） |
| `update` / `turn.end` / `permission` / `cursor` 带 `sessionId` | 侧栏按 ACP id 精确映射到本地会话，**不按当前选中项；映射不到就丢弃**（不允许落到「当前选中」，那是串戏的主要通道）。`turn.end` 在 `stopReason=error` 时带 `error` 原文（Host 已改写成可执行的登录提示），侧栏顶栏直接显示，不要换成一句笼统的「这一轮以错误结束」 |
| `fs.pick` | Host 弹出本机选文件/文件夹对话框，回 `fs.picked`（绝对路径 + kind） |
| `fs.save` | Host 把侧栏压好的 JPEG 写到 `browser/pasted/`，回 `fs.saved`（绝对路径 + kind=image） |
| `fs.upload` + `name` + `dir?` + `base64` | 拖进来的文件：Host 校验并写到 `browser/uploads/<dir?>/<name>`（逐段 sanitize，不许 `..` / 绝对路径），回 `fs.uploaded`；`dir` 非空时**每次**响应都带回顶层文件夹项（侧栏只收它那一条，见下文「拖文件夹」） |
| `fs.uploaded`（Host → 侧栏） | 拖入的文件 / 文件夹写盘结果：`items`（绝对路径 + kind，`dir` 非空时含文件夹那张）+ 可选 `error`；侧栏按 `path` 去重合并进输入框附件栏 |
| `fs.reveal` + `path` | Host 打开系统文件管理器并选中该文件；路径不存在则回 `fs.revealed`（`missing: true` + error），其它失败也回 error 但不标 missing；成功不回 |
| `fs.revealed`（Host → 侧栏） | reveal 失败时带 `path` / `error` / 可选 `missing`；侧栏只在 `missing` 时按 path 把该条产物标失效并持久化 |
| `fs.preview` + `path` + `requestId` | Host 读本机图片（绝对路径、常规文件、图像类型、上限 32MB），按 512KiB 原文分片 base64 回多条 `fs.previewed` |
| `fs.previewed`（Host → 侧栏） | 成功：`mime` / `size` / `index` / `total` / `data`；失败：`error`。侧栏拼 `blob:`；失败文案走 i18n，不加句号 |
| `artifacts`（Host → 侧栏） | 每轮正常结束后 Host 自动收集 `outputs/` 新增/修改文件并整表覆盖该会话产物列表；带 `sessionId` 时侧栏精确匹配，找不到就丢弃 |
| `page.pick` | SW 让当前标签内容脚本拾取元素，回 `page.picked`（CSS selector，kind=element）；不转发 Host |
| `model.set` | 非 `auto` 时 `session/set_config_option`（`category: model`）；失败再试 `session/set_model`。**只作用于已持有该会话的进程**；找不到就只记 `pendingModelID`（下次打开该会话时应用）并回 `models`——不得抢别的空闲进程做 `session/load`（会静默漂移绑定、换掉别人会话） |

从某一轮之后 fork：

1. 新本地会话，复制该消息及之前的气泡，原会话不动。
2. 若 fork 的是**最后一条**且 Agent 支持 `session/fork`，用 ACP fork，Agent 历史与 UI 对齐，不必再灌上下文。
3. 否则 `session/new`。Agent 是空会话，把截断后的对话写成 `pendingForkContext`，**下一条用户消息**前缀带上（UI 不显示这段包装）。这样 Agent 不会为了灌上下文先回一嘴。

侧栏用 `runningIds`（不持久化）记哪些本地会话有一轮在飞，不再用全局一把锁。`isRunning` 只表示**当前选中**会话在跑（输入框描边、停止钮、该会话的重生成 / 改历史）。历史轮次底部的复制与 Fork **不**跟 `isRunning` 禁用；只有重新生成（`RefreshCw`）吃 `locked={isRunning}`。`forkFromMessage` 也不再因 `sessionBusy` 早退（Fork 开新本地会话，历史轮 fork 走 `session/new`，不碰正在 prompt 的进程）。新建和切换始终允许；流式 `update` / `turn.end` / HITL 按消息上的 ACP `sessionId` 写回对应本地会话。**会话绑定不用「到达顺序」配对**：侧栏每次 `session.new` / `session.use` / `session.fork` / `prompt` 生一个 `requestId` 存进 `Map<requestId, {localId, kind}>`，`session` 回执只认 `requestId` 精确命中（命不中不改绑定、直接忽略）；不带 `requestId` 的回执（SW 重连回放、Host 自发消息）不参与绑定。缓冲随连接错误 / 连接重置整体清空，避免残留项吞掉后续回执。`localIdForAcp` 只做精确映射，从 `sessionAcpIds` 里找不到就返回 undefined；`update` / `turn.end` / `permission` / `cursor` / `artifacts` 拿到 undefined 一律丢弃——宁可少画，不许落到当前选中会话。浏览器工具（`browser.command` / `browser.result`）没有 ACP `sessionId` 可用：Host 在转发 `browser.command` 时尽力标注会话（恰好一个进程在 `prompt` 时标它的会话；多进程同时跑或都在空闲时不标），SW 执行完把同一标注带回 `browser.result` 一起广播；侧栏有标注就精确路由（映射不到丢弃），没标注才退回「选中 / 唯一运行中」启发式。切到别的会话时，若目标自己正在跑则不要再 `session.use`。权限 / 提问 / 计划按会话存放，只在看着该会话时画出来；「允许工具调用」仍会自动回掉所有会话里待批的权限；「允许一切操作」还会立刻回掉待批的提问和计划。切走后不再自动过。页面工具仍共用一个工作区，两条 Agent 同时改页面时可能打架，这是并行的取舍。会话列表里进行中的卡片左侧用六点盲文字符（`⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`）CSS `content` 循环代替圆点，不要再在标题旁挂 `LoaderCircle`。

重新生成（同一会话抽卡）：

1. 只挂在 Agent 回复底部，和 Fork 同一行，整行居左（Fork 左、刷新右）。用户气泡不放这两个按钮。
2. 截掉该条 assistant 及之后的消息，保留对应的用户气泡和附件。
3. 当前会话 `session/new` 换一条空 ACP 会话：旧会话里已有上次回复，再 prompt 会叠一层，抽卡不干净。
4. 该用户消息之前的记录写成 `pendingForkContext` 同款前文（从最近消息往前装填，见《长会话重建前文》），立刻把同一条用户正文 / 附件再 `prompt`。新会话上重套当前模型（清掉 `appliedModelRef`，等 `models` 再 `model.set`）。
5. 界面不新增用户气泡，等流式 `update` 长出新的 assistant。

改已发送的用户消息：

1. 点用户气泡（`isRunning` 时忽略）把 `textOf` + `attachments` 填回 composer，并记住 `editingId`。若输入栏里已有未发送草稿，先 stash，取消时还原。
2. composer 顶部一行：左 muted 提示，右 `RippleButton` 黄铜字「取消修改 / Cancel edit」。
3. 再发送走同一套 `startReplayTurn`：用新正文/附件替换该 user，截掉其后，`session/new` + 前文再 prompt。不另开本地会话。
4. 切会话时退出编辑态；当前会话进行中不允许进入。

恢复检查点（用户消息上方一行）：

1. `checkpoint.ts` 的 `checkpointRestoreTarget(messages, messageId)` 只接受一条非 `pending` 的 user 消息，返回 `{ prior: messages.slice(0, index), restored }`；assistant、未知 id、pending 一律返回 undefined。
2. `App.restoreCheckpointFromMessage(messageId)`：若该会话在跑，先按绑定发 `cancel` 并 `finishTurn`；随后 `clearHitl` / `settleCardsForSession` / 清空该会话队列与 `editingQueueRef`、`bindRegistry.dropLocal`、`pendingRegen.delete`。一次性 patch 会话：`messages: prior`、`acpSessionId: undefined`、`acpByProvider: undefined`（旧绑定都带着被截掉的轮次，任何 Agent 的旧 ACP 会话都不能再 load 回来）、`pendingForkContext: prior.length > 0 ? buildForkContext(prior) : undefined`、`todos: []`、`prior` 非空时保留现有标题、`prior` 为空且非手写时把自动标题清回占位、bump `replaySeq`。就绪时立刻 `requestSession("new")` 并清空 `appliedModelRef`，等 `models` 回来按会话原选择重发 `model.set`；离线时交给 `tryBindCurrent`。下一次发送沿用 `pendingForkContext` 包装前文，不自动重发被移除的消息。
3. `ChatPane` 把每条非 `pending` 用户消息包成 `group/user-turn`，上方渲染 checkpoint 行（`opacity-0` 占位，hover / `focus-within` 渐显；编辑该消息时隐藏）；只要会话 `isRunning`（最新一轮对话正在执行尚未结束），所有用户消息的 checkpoint 行统一加 `invisible`（`visibility: hidden`），保留占位高度但 hover / 键盘聚焦都不显示、不可交互；非首条用户 turn 不再加外层 `mt-6`，避免 checkpoint 行上方形成不可 hover 的空隙（气泡与检查点行之间仍保留 `mb-2`）；按钮用 lucide `RotateCcw` 图标 +「恢复检查点 / Restore Checkpoint」文案。点击打开 `ConfirmDialog`，确认后调用 `onRestoreCheckpoint(messageId)` 并返回是否成功。
4. 确认成功时 ChatPane 只退出编辑 / 队列编辑态并保留输入框里已有的草稿；不把被移除消息的正文或附件回填到 composer，也不自动聚焦。确认按钮文案使用 `restoreCheckpointConfirmAction`（「确认」/ `Confirm`）。工作区文件本身不回滚。

### 会话标题（Agent 总结）

- `title.ts`（纯模块）：`titleSeed(messages, formatText)` 只要存在非 `pending` 首条 user 就返回 `{ contentKey, attemptKey, userText, assistantText }`，assistant 可选（首轮进行中尚未回复时 `assistantText` 为空）；文本先走 `stripEnvPrompt` / `displayMentionText`，空正文回退附件名；user / assistant 各自裁剪后再拼 prompt。`buildTitlePrompt` 要求 Agent 用对话语言只输出简短标题；`cleanGeneratedTitle` 去代码块、引号、`Title:` / `标题：` 前缀，取首行、压缩空白、去尾标点并限制长度。`contentKey` 只由首条 user 的 id 与文本决定（assistant 回复到达不改变 contentKey，避免首轮并行生成的晚到结果被误判过期）；`attemptKey` 由 `contentKey` 加上非 `pending` 用户消息数与最后一条用户消息 id 组成，流式回复不改变它，后续用户消息（下一轮）才产生新 `attemptKey` 供失败重试。
- `App` 不在 `updateSessionMessages` 或 `hydrateSession` 派生标题：`hydrateSession` 只把占位标题归一化为空，旧的非空标题保留。标题任务在 hydrated、Host `ready`、非归档、`!titleManual`、标题仍是占位且 `titleSeed` 有值时启动（不再等首轮 assistant 回复，也不再要求会话不在运行，因此发出首条用户消息后即可与首轮对话并行总结）；每会话只有一个 pending 任务（`titleJobsRef` + `titleRequestsRef` + 定时器）。发送 `title.generate{requestId,prompt}`；收到 `title.generated` 前先校验 requestId，并确认会话仍占位、未归档、`!titleManual`（用户已改名则丢弃晚到结果），当前 seed 的 `contentKey` 未变，再把 `cleanGeneratedTitle` 结果（仍为占位值时拒绝）写入并更新 `updatedAt`；真正写入的 `patchSession` updater 里再次校验占位/非手写，防止与同一拍的用户重命名竞争。失败、空值、超时、旧 Host `host.unsupported` 都静默记为该 `attemptKey` 失败，保持默认标题；下一次用户消息产生新的 `attemptKey` 才重试。断线清 pending，重连后重判。
- 边界：`renameSession` 取消 pending 并设 `titleManual`（晚到结果因 request / 标题校验被丢弃）；`deleteSession`、清空首条消息、恢复检查点到空历史取消 pending 并清空自动标题；`forkFromMessage` 复制源标题与 `titleManual`；`startReplayTurn` 只有重写首条 user 且非手写时才清空标题；`restoreCheckpointFromMessage` 只在 `prior` 为空且非手写时清空；其它情况保留标题。用户清空手写标题则回到占位，并在下一次首轮用户消息发出后重新生成。
- Host（Go）：`title.go` 处理 `title.generate`，在 `titleMu` 下用一次性 `acp.Client`（独立进程，**不**加入 `h.runtimes`，不广播任何 `update` / `turn.end`）：Start → Initialize → CreateSession → 应用当前模型（非 unset）→ Prompt → 收集 `agent_message_chunk` 文本（工具调用清空之前的过程文本）→ Stop；权限请求明确取消，Cursor 交互与终端请求也直接回取消或错误，避免工具副作用。总超时 30s（`OPENSIDER_TITLE_TIMEOUT_MS` 可缩短用于测试），超时先 `Cancel`，宽限期后 `Stop` 杀进程。结果以 `title.generated{requestId,title?,error?}` 回给扩展；空 prompt、未连接 Agent 或空结果回 `error`，不返回 dispatch error，以免污染 Host 全局状态。

消息队列（进行中再发送）：

1. 队列按本地会话 id 存在 `App` 内存里（`queues`），并随整份 UI state 持久化到 `chrome.storage.local` 与 Host 镜像的 `queues` 字段；hydrate 时按当前会话 id 过滤、校验正文 / 附件后恢复。队列变化算「紧急设置变化」，即使某一轮正在流式也要立刻写入，避免运行中重启丢队列。切走会话不丢；删会话时一并丢掉。
2. `onSend` 抽成 `sendToSession(localId, text, attachments)`。自动发出后台会话的队首时必须带上该会话 id，不得再用 `selectedId`。
3. `ChatPane` 提交：改历史仍走 `onRevise`（进行中拒绝）；改队列项走 `onUpdateQueued`（覆盖后清编辑态再 flush）；否则进行中且 Agent 支持 steering 时按输入区切换走 `onSteer` / `onEnqueue`；不支持或有附件 / skill 时 `onEnqueue`，空闲 `onSend`。进行中 `Stop` 与 `Send` 并存；回形针 / 拾取 / `@` 不再因 `isRunning` 禁用，方便组 steering 或队列消息。
4. 只在 Host `turn.end` 里 `finishTurn` 之后 `flushQueue`。队空或该会话仍在跑则 return；`editingQueueRef` 指向队首则按住，等用户点发送覆盖后再发。改的不是队首则队首照常 shift。`cancel` 立刻 `finishTurn` 但不 flush，等这条 `turn.end`，避免旧结束事件误结束下一条。连接 `error` / `finishAllTurns` 不自动 flush。
5. 取消队列编辑、删掉一项、或覆盖保存之后，若该会话已空闲，再 `flushQueue` 一次，避免队首解按后卡住。`QueuedMessageList` 画在 composer 上方：左 `displayMentionText`（过长省略，没有正文则附件名），右 `CornerDownLeft`（立即发送）/ `Pencil` / `Trash2`。
6. 立即发送：从队列摘掉这一条（可插队）。该会话若在跑且消息是纯文本、无 skill、所选 Agent 支持 native steering，直接走 steering 注入当前 turn；否则显式请求 Host 中断当前 turn 并发送这一条，其他队列项保持原顺序，等新 turn 正常结束后再 flush。Host 若仍判定 prompt busy，则把被拒消息重新放回队首。空闲则当场发出。正在改这一条则退出编辑、还原草稿，不把未保存的改动发出去。引导中的 steer 消息下方不显示新 turn 的首帧占位。

旧的 `session.json` `{ sessionId }` 在侧栏还没有本地目录时，迁成第一条会话。

## 语言

`packages/extension/src/sidepanel/i18n.ts` 提供 `en` / `zh` 词条。首次无镜像、无 `chrome.storage` / Host 偏好时，`detectBrowserLocale()` 读 `chrome.i18n.getUILanguage()`（备 `navigator.language`）：`zh*` → `zh`，否则 `en`。已有偏好不再重探测。完整 state 仍写 `chrome.storage.local`；切换时同步镜像 `localStorage` 的 `opensider/locale`。`theme-boot.js` 同时读这份镜像并设 `document.documentElement.lang`；无镜像时当场按浏览器 UI 语言设 lang，避免先闪英文。React 初始 state 也从镜像或探测结果读。连接错误原文（Host / Chrome `lastError`）不翻译。composer `placeholder` 在发送提示后补一句 `@` 引用：中「输入@可引用内容」、英「Type @ to mention」。输入框上方 todo 标题走 `todoList`：英「Todo List - {done}/{total}」，中「待办项 - {done}/{total}」。

## 主题

`theme.ts`：偏好 `light | dark | system`，解析后给 `document.documentElement.dataset.theme`。`system` 时听 `prefers-color-scheme`。Chrome 不向扩展暴露外观三项（浅色 / 深色 / 设备），所以首次无偏好时 `detectBrowserTheme()` 固定为 `system`：浏览器设为跟随系统时设置项也是跟随设备；实际明暗仍跟 `prefers-color-scheme`（Chrome 锁浅色/深色时该查询也会变）。已有偏好不再重探测。完整 state 仍写 `chrome.storage.local`（`theme` 必填）；切换时同步镜像 `localStorage` 的 `opensider/theme`。`index.html` 只在 `<head>` 用 `<script src="./theme-boot.js">` 加载同目录的 `src/sidepanel/theme-boot.js`（独立 classic script、非 inline，避免 MV3 CSP），在 React 之前读这份镜像并设 `data-theme`；无镜像时按 `system` 解析，避免每次打开先闪默认深色。不要放进 `public/`，也不要从 React/TS `import`：Vite 7 + CRXJS serve 会把 HTML script 转成 `import()`，而 public 资源禁止被 import，dev 会 Internal server error、侧栏白屏。构建时 Vite 不会打包无 `type="module"` 的 script，所以 `vite.config.ts` 把同一份文件发到 `dist/src/sidepanel/theme-boot.js`，与 HTML 相对路径对齐。React 初始 state 也从镜像读，`useLayoutEffect` 再 apply。颜色全走 CSS 变量：`:root` / `[data-theme=dark]` 是现有橄榄黑；`[data-theme=light]` 是中性浅灰层次（画布 `--ink` `#f3f4f6` → 抬升 `--panel` 近白 → 凹陷 `--panel-2`），少蓝、少脏；外壳统一使用 `--surface: color-mix(in oklab, var(--panel) 88%, var(--ink))` 作为背景（`body`、顶栏、右侧导航栏、会话抽屉一致），去掉 body 的 `--ink-top` 渐变；主要内容区使用略深一档的 `--content-surface`（暗色 `#11130d`、亮色 `#f6f7f8`）作为卡片底色，底部输入渐变与滚动遮罩也改用 `var(--content-surface)` 以匹配该底色；`--ink` 保留给输入框等凹陷表面；正文冷灰黑（muted 用石板灰）+ 钢蓝强调（仍走 `--brass` token）。`--hover` / `--code` / `--user` / `--on-brass` / `--overlay` / `--thread-nav-bg`（hover 底色透明度进一步降低）/ `--scrollbar-thumb` / `--scrollbar-thumb-hover` / `--scrollbar-thumb-active` 两套分开，组件不再写死 `#161910` 这类只适合深色的底。除会话消息区外的 UI 滚动条仍走标准 `scrollbar-color: transparent transparent` + `scrollbars.ts` 的 `installScrollbarAutoHide()`（`data-scrolling` 时改为 `var(--scrollbar-thumb) transparent`，约 900ms 后移除属性），在 Chromium / macOS 保持原生 overlay 滚动条、空闲隐藏且不占布局宽度。会话消息区 `.cs-thread` 隐藏原生滚动条（`scrollbar-width: none` + `.cs-thread::-webkit-scrollbar { display: none }`），由 `OverlayScrollbar` 组件绝对定位渲染完全自定义的 8px 宽轨道与 6px 宽圆角滑块（主题变量着色、滚动或 hover/drag 时显示、停止约 900ms 后淡出、可拖拽与点击轨道跳转），不占据任何布局宽度。`ThreadNav` 圆点容器已有 `[scrollbar-width:none]` / `[&::-webkit-scrollbar]:hidden` 仍隐藏；`.cs-thread` 右侧留白改 `pr-8`（32px），容纳 8px 自定义滚动条与 14px 宽圆点条且不覆盖正文。`preview` / `selection` 复用同一份 `styles.css` 和安装函数。图走 CSS 变量配色，不跑 mermaid `initialize`。顶栏 `Sun` / `Moon` / `Monitor` 循环三态。

## 附件（只传路径）

Chrome 的文件选择器不会给出本机绝对路径。加号发给 Host `fs.pick`（带 `mode`: `mixed` | `files` | `folders`）。侧栏用 UA 判断：macOS 直接 `mixed`（`NSOpenPanel` 一次混选）；其它系统在回形针上方弹出「多选文件 / 多选文件夹」再发对应 mode。Host **exec 自己**加 `pick`（Chrome 子进程里直接弹框经常出不来）。Windows `IFileOpenDialog` 与 Linux zenity/kdialog/portal 都是文件或文件夹二选一：选项为 `FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_ALLOWMULTISELECT`，文件再或 `FOS_FILEMUSTEXIST`、文件夹再或 `FOS_PICKFOLDERS`；多选连着 `FOS_ALLOWMULTISELECT`，所以结果必须走 `IFileOpenDialog::GetResults`（`IShellItemArray`）而不是 `IFileDialog::GetResult`，否则拿不到用户选的项。取消时 `Show` 返回 `HRESULT_FROM_WIN32(ERROR_CANCELLED)`，按「用户取消」回空列表，不当错误。`fs.stat` 分成 `image` / `file` / `folder`。侧栏芯片只展示 `basename`，`title` 是全路径。未连上就点加号，侧栏写明确错误。

剪贴板里的截图同样没有本机路径，不能当文件选。composer `paste` 若带 `image/*`，先按页面截图那套压成 JPEG（最长边约 1280、质量约 0.72、base64 &lt; 700KB，以免 Native Messaging 超 1MB），再 `fs.save` 落到 `~/.opensider/workspace/browser/pasted/`。回包后当普通 `kind: image` 芯片，走同一套 `wrapAttachments`。Chrome 会把同一张图同时挂在 `clipboardData.files` 和 `items` 上，且 `getAsFile()` 的 `lastModified` 往往对不上，按 name/size/mtime 去重会漏。`clipboardImages` 只读 `files` 里的图片；没有才退到 `items`。有图时 `preventDefault`，避免二进制糊进 textarea；若同时带纯文本则插到光标处。落盘完成前不让发送，以免消息先走、图还没进附件。未连上或压图/写盘失败写明确错误。

拖进来的文件同样没有本机路径，做法是把字节送到 Host 写盘再当普通附件（`TypeScript` 侧拿不到路径，`File.path` 在 Chrome 里不存在）：

- 面板根部（`ChatPane`）挂一个 `dropTarget`：`dragenter` / `dragover` 上判断 `dataTransfer.types` 是否含 `Files`，含就 `preventDefault`（这一步是基础——不做的话浏览器会直接导航/打开那个文件，就是用户看到的现象），并显示盖满整屏的提示层；`dragleave`（计数归零）/ `drop` 收掉。不带 `Files` 的拖拽（文本、面板内 `draggable`）一概不碰。
- `drop` 里先同步抓 `dataTransfer.items` 的 entry（异步之后 `items` 就失效了），用 `webkitGetAsEntry()` 区分文件 / 文件夹：文件直接用 `File`，文件夹递归读子树（上限：单文件 ≤ 480KiB 原文、整次拖拽 ≤ 200 个文件，超了报错并提示改用回形针，那条走系统选择器直接拿路径、无大小限制）。符号链接 / 读不出来的项跳过。
- 每个文件读成 base64（分块 `btoa`，别用 `String.fromCharCode(...bytes)` 爆栈），发 `{ type: "fs.upload", requestId, name, dir?, base64 }`（`dir` 为拖进来的文件夹名，文件在子目录时带上相对路径）。Host 写 `browser/uploads/`，回 `fs.uploaded`，侧栏 `mergeAttachments` 去重后落进输入框附件栏。进行中同样可拖（跟附件栏其它入口一致）。
- **拖文件夹只挂文件夹本身（2026-10-09 用户报后定型）**：内容是必要的（浏览器不给本机路径，Agent 读到的就是 `browser/uploads/<文件夹>/` 这份副本），但附件栏里只出现**文件夹那一条**——`dir` 非空的上传响应里，侧栏只收 `kind: folder` 的项，文件项丢弃（它们只是搬运过程）；Host 对 `dir` 非空的每次响应都回一条文件夹项（不再只在「本次新建了目录」时回——目录已存在时也要能挂上；侧栏 `mergeAttachmentItems` 按 path 去重，重复无害）。
- 限制在两侧都做：侧栏先拦（超限不上传、给文案），Host 复核（base64 长度、段级 sanitize、`..` 与绝对路径一律拒），不信任侧栏。

剪切 / 复制整个输入框时把附件栏一起带走（跨会话搬草稿不用重上传）：

- **载荷不走剪贴板**：Chromium 只把一小撮标准风味（`text/plain`、`text/html`、`image/png`…）真正写进系统剪贴板，自定义 MIME 出不了本文档，而且把标记塞进 HTML / 文本里会污染粘到别的应用的内容。所以改成**扩展自己记一小段时间**：全选 `copy` / `cut` 时把 `{text, attachments, at}` 写进 `chrome.storage.session`（key `opensiderComposerCarry`），下次 `paste` 的**纯文本与它规范化后完全相等**时把附件还原（按 `path` 去重），并立刻清掉这份载荷（一次性）。TTL 90s，防止很久之后的巧合粘贴意外带出附件；文本不一致（部分选中、粘贴的是别的内容）一律不还原。
- `src/sidepanel/composer-clipboard.ts` 是纯逻辑：`encode/decodeComposerCarry`（校验版本、条数上限、每条的 `path` / `name` / `kind`，坏数据整份丢掉）、`composerCarryMatches`（TTL + 规范化文本相等）、`mergeAttachmentItems`、`normalizeComposerText`。
- `ComposerEditor` 在 `copy` / `cut` 上用 `coversWholeEditor` 判断「选区是否覆盖输入框全部内容」：拿选区**渲染文本**与编辑器 `innerText` 规范化后对比（芯片两边都是文件名，能对上），**不用** `selectNodeContents` 的边界点——实测 `Cmd+A` 选中的是文本，边界点比它靠里一位，拿边界点会直接把真正的全选判掉；同时仍然要求选区两端都在编辑器里，避免误判整页全选。判中才回调 `ChatPane`；不是就一步不多做（`copy` / `cut` 走同一个回调，回调**只负责把载荷记下来**，附件栏一律不动：`cut` 后面板里少掉的是正文，那本来就是浏览器自己剪的）。
- `paste` 顺序不变：先 `clipboardImages`（图片照旧进附件栏，这条不能被抢），再插正文（并把正文交给 `ChatPane` 去做还原判定），最后才看有没有待还原的附件。

`session/prompt` 在用户正文后追加：

```
[Attachments]
Local paths. Read these files or folders if needed.
- /abs/path/photo.png
- /abs/path/src
```

发给 Agent 仍只传路径，不把附件字节塞进 prompt。预览必须走 Host：Chrome 扩展页（`chrome-extension://`）即使 CSP `img-src` 写了 `file:` 也加载不了 `file://`，这就是旧方案从未真正显示出图的原因。侧栏只对已经挂上的 `kind: image` 芯片发 `{ type: "fs.preview", requestId, path }`，拒绝 `http(s)` / 相对路径 / 元素 selector。Host `internal/preview` 校验绝对路径、常规文件、图像类型（魔数优先，扩展名兜底 HEIC/AVIF/SVG），超过 32MB 回错误；字节按 512KiB 切，每片独立 base64，整帧低于 Native Messaging 1MB，连续回 `{ type: "fs.previewed", requestId, mime, size, index, total, data }`。读文件在 goroutine 里做，避免堵住 Native 读循环。侧栏按片 `atob` 再拼 `blob:` 给 `<img>`，关掉预览 `revokeObjectURL`。等 `onLoad` 再藏转圈、再挂变换层；任何失败（离线、超时、非图、读盘、`onError`）都居中显示 `previewImageFailed`（中「无法加载这张图片」/ 英「Couldn't load this image」，无句号），不要静默没反应。`ImagePreview` portal 到 `document.body`：`fixed inset-0`、`--overlay` + `blur(2px)`。变换用 `react-zoom-pan-pinch`（`TransformWrapper` / `TransformComponent` / `useControls`）：滚轮与捏合缩放、拖拽平移、复位；`centerOnInit`，弹层里图仍 `max-width: 80vw`、`max-height: 100vh`。为让适合窗口 / 缩小状态下也能平移，`TransformWrapper` 设 `centerZoomedOut={false}`（默认 `true` 会把放得下的内容钉死在中心，拖不动）并配 `autoAlignment={{ sizeX: 0, sizeY: 0 }}`（默认 100% 会额外给拖拽加一整个舞台的 padding，内容能被拖出可视区）；缩放动画关闭（`zoomAnimation={{ disabled: true }}`、`doubleClick.animationTime: 0`），因为库的 `handlePanningStart` 会取消进行中的缩放动画并停在中间比例，紧接着拖拽时图像仍接近适应比例、看起来平移失灵；复位按钮调 `centerView(1, 0)` 而不是 `resetTransform(0)`（后者在状态恰好是初始 `{scale:1,x:0,y:0}` 时会提前返回、不重新居中）。缩放/平移舞台抽成导出的 `ImageViewer`（`components/ImagePreview.tsx`），内部统一管理顶栏（放大 / 缩小 / 复位，`onClose` 传入时追加关闭钮）、右键「复制图片」菜单、`⌘/Ctrl+C` 复制与轻提示；会话里的 `ImagePreview` 弹层负责异步读图/加载失败/遮罩关闭并渲染 `ImageViewer`（传 `onClose`），产物预览页的图片也渲染同一个 `ImageViewer`（不传 `onClose`，保留页面 header 和路径），两者缩放、拖拽、复制体验一致；独立窗口模式下的图片产物则直接复用 `ChatPane` 的 `ImagePreview` 遮罩与 `fs.preview` 加载路径。不引入 antd `Image`，也不用 `react-photo-view`——后者自带一套 icon，和 lucide-only 冲突，为换 icon 再去 restyle 不划算。顶栏自绘在遮罩上：lucide `ZoomIn` / `ZoomOut` / `RotateCcw` / `X`，底用 `--panel`、边 `--line`、字 `--text`，tooltip 走现有 `IconButton`（z 要高于预览层）。点遮罩、点关闭或 Esc 退出；点图或顶栏不关。库给 `img` 设了 `pointer-events: none`，命中的是变换内容盒（`.cs-preview-image`），关闭判定两者都认。按下后移动超过约 4px 当成拖拽，松手不当点遮罩。`isPreviewBackdropClose` 抽在 `image-preview.ts` 里测。转圈用 `.cs-preview-spin`，不依赖 Tailwind `animate-spin`。用户气泡改成外层 `div` 点空白处改历史，图片芯片 `stopPropagation`，进行中也能预览。非图片芯片不可点预览。未发送的芯片只活在输入栏 state 里，不写 `opensider/attachment-history`。附件栏 `onRemove` 按 `path` 从 `attachments` 去掉，并用 `stripAttachmentMentions` 清掉正文里同一路径的 `@att` 芯片，避免栏里删了还能从 `@` 菜单或已插入芯片把路径发给 Agent。

## 提及芯片（`@`）

输入区不用 textarea，改成 contenteditable（对齐 `react-plug-editor` 的 Plug 节点思路，不引入该包）：正文和 `contentEditable=false` 的芯片流式混排。芯片 DOM 用 `data-token` 存序列化值，React root 渲 icon + 标题。占位用 `::before` 绝对定位叠在空编辑器上（不进文档流），避免 caret 落到占位文案后面；删到空时清掉残留 `br` / zwsp，caret 重置到内容区开头。

**光标跟随滚动**（REQUIREMENTS「聊天」第 2 条的「始终把光标所在行滚进可视区」）：`scrollCaret` 按折叠 Range 的矩形判断要不要滚，而折叠 Range 恰恰在三种最需要滚动的时刻给出**全 0** 的矩形——刚敲回车产生的空行、停在元素边界（两枚芯片之间）、以及内容末尾。早先写成「全 0 就返回」，等于把这三种情形全放过了（表现为打到第 11 行光标就跑到可视区外面）。`caretRect(range)` 因此改成**借相邻内容量一次**：先取 `getClientRects()` 的最后一项；文本节点里 `offset > 0` 就往前借一个字符、取它的右边缘当光标位置；元素边界上取光标偏移前后那个子节点的矩形；最后退到所在行的容器矩形。**不许为了测量往 DOM 里插标记节点**：这段跑在 `selectionchange` 上（每移动一次光标就跑一次），`insertNode` 会拆开用户正在编辑的那个文本节点。另外 `scrollCaret` 不能只挂在输入事件上——方向键与鼠标点击移动光标不产生 `input`，所以 `saveRange()` 里也调一次。`getCaretRect`（`@` / `/` 菜单的锚点）复用同一个 `caretRect`，空行上就不会把菜单甩回编辑器左上角。

本地 token（只存在用户气泡 / 草稿，UI 不展示原文）：

```
«@tab:<url-encoded JSON {id,title,url,icon?}>»
«@att:<url-encoded JSON {path,name,kind}>»
```

`wrapUserPrompt` 在发给 Agent 之前把 token 展开：正文里的芯片变成 `@标题`，并追加 Agent 能读的块：

```
[Mentioned tabs]
The user @-mentioned these browser tabs inline. @names match the titles below.
If the tab is still in browser/tabs.json, switchTab with that tabId; otherwise openTab the URL.
- React Docs — https://react.dev (tabId: 42)

[Mentioned attachments]
The user @-mentioned these previously attached items. @names match the names below.
Read file/folder/image paths. For kind=element, use page tools with args.selector.
- shot.jpg — /abs/path/shot.jpg (image)
```

`AGENTS.md` 同步写明这两块。用户气泡和改历史回填都走同一套 parse → 芯片。会话标题用去掉 token、换成 `@标题` 后的纯文本。

`@` 菜单标签页不写历史存储。侧栏启动时 `chrome.tabs.query({ windowType: "normal" })`，并听 `onCreated` / `onUpdated` / `onActivated` / `onRemoved` / `onReplaced` / `onAttached` / `onDetached` 防抖重查；只展示当前仍打开、且有 URL 的标签（按 `lastAccessed` / 当前活动优先）。关掉即消失。菜单第一 tab 用这份列表（左 favicon，失败则 Lucide `Globe`）。`chrome.tabs.favIconUrl` 在 MV3 常是 `chrome://favicon` / `chrome://favicon2/`，侧栏 CSP `img-src` 只有 `'self' data: blob: file: https:`，扩展页拦 `chrome:` 和 `http:`；CSP 拦截还不保证触发 `onError`，于是行里只剩标题、连 Globe 都不出。不把 `chrome:` 写进 CSP。manifest 加 `favicon` 权限，`<img>` 先用已放行的 `https`/`data`/`blob`/`file` favIconUrl（`referrerPolicy=no-referrer`，避免 CDN 拒扩展页 Referer）；否则走官方 `chrome.runtime.getURL("/_favicon/?pageUrl=&size=32")`（`chrome-extension://` 算 `'self'`）。候选都失败再退 Lucide `Globe`。顶栏仍然不画当前页 favicon。附件 tab 直接用当前输入栏 `attachments`（按 `path` 去重）。启动时顺手清掉旧版 `opensider/*-history` 与 `cursor-sidebar/*-history`。

`@` 按钮：focus 编辑器、caret 移到最前、插入 `@`、打开菜单。`AtMenu` portal 到 `document.body`，`position: fixed`，锚点用编辑器上次 range 的 caret 盒；优先放在光标上方（底边 = caret.top - 6），四边夹在视口内缩 16px，高度按上方可用空间收缩，列表 `flex-1 min-h-0` 滚动。mousedown `preventDefault` 以免抢焦点，插入前恢复上次 range。键盘与模型下拉同一套循环高亮 + `scrollIntoView({ block: "nearest" })`；Tab / 左右键切「标签页 / 附件」两个页。回车 / 点击只 `insertMention`。上次没兜住：AtMenu 的 `document` capture 把 `onSelect` 放进 effect 依赖，每次 ChatPane 渲染都拆掉重绑；`stopImmediatePropagation` 拦不住 React 根节点委托；`menuOpen` / `atOpen` 是异步 state，打开菜单的同一拍或 `flushSync` 插芯片之后 Composer 仍会 `onSubmit`；`submit()` 自己也不看菜单。现在用模块级同步锁 `atMenuLock`：输入 `@` 或点 `@` 的当帧就 `open=true`；`installAtMenuGuard` 在 `window` capture 常驻，Enter 只 `confirm` 插芯片；Composer 原生 capture + React `onKeyDown` + `beforeinput` 都认锁；`submit(fromEnter)` 见锁直接 return；菜单在该记 Enter 的 `keyup` 才关，避免同一记回车落到发送。芯片高度跟所在行行高对齐：`.cs-mention-wrap` / `.cs-mention-chip` 继承正文的 `font-size` 和 `line-height`，再 `height: 1lh`。上次写成芯片自己 `font-size: 11px` + `line-height: 1`，`1lh` 就变成 11px，视觉上塌成字高。标签仍 11px，内容 `align-items: center`。padding `0 12px 0 8px`。选中后用芯片替换光标前的 `@` 及紧跟搜索词（`readAtQuery` / `consumeAtBeforeCaret` 共用同一 text-node 规则：caret 须在 `@` 之后，query 不含换行）。**内联搜索**：菜单打开时 `ComposerEditor.getAtQuery()` 读 caret 前 `@` 到 caret 的文本作为 `query` 传给 `AtMenu`；`readAtQuery` 返回 `null`（删了 `@`、caret 移出触发区）则 `closeAtMenu`。`at-menu-search.ts`：`filterAtTabs` / `filterAtAttachments` 对 title+url / name+path 做 `toLowerCase().includes`；标题 / 名称命中排前，仅 URL / 路径命中排后；空 query 不过滤。`HighlightText` + `.cs-at-match` 把匹配子串改成 `color: var(--brass)`，无背景、无选中块。`insertMention` 在插入点看前后第一个非 zwsp 字符：不是空格（` ` / `nbsp`）就在芯片左/右各插一个普通空格，已有则不重复；光标仍落在芯片后的 zwsp 上。点芯片时 `mousedown` `preventDefault`，caret 放到 wrap 后的 zwsp；`.cs-mention-wrap` / `.cs-mention-chip` 及子孙 `user-select: none`，`selectstart` 也拦住，避免光标进芯片或划词。

拾取元素不经过 Host：侧栏 `page.pick` → SW → 当前标签内容脚本。侧栏遮罩挂在 `App` 根上（`fixed inset-0` + `backdrop-blur`），盖住顶栏和会话列表，不因 ChatPane 高度裁切；点遮罩不取消。SW 用 `lastFocusedWindow` 找普通 http(s) 标签（YouTube 不算 restricted）；内容脚本探测失败则立刻 `executeScript`（`injectImmediately: true`，避免 YouTube 视频页长期 `loading` 时等到 `document_idle` 挂死），并等到 CRXJS loader 真正就绪。开拾取走活动主框的隔离世界函数调用，不群发 `tabs.sendMessage`。点中后回 `page.picked`，芯片 `kind: element`，`path`/`name` 都是唯一 CSS selector。Prompt 另附：

```
[Picked page elements]
The user picked these elements on the current browser tab. Inspect or operate
on them with page tools using args.selector.
- html > body > main > button:nth-of-type(2)
```

## Skill 探测菜单（`/`）

1. **发现**：Host 侧新增 `internal/skills`，扫六个全局目录（`~/.claude/skills`、`~/.cursor/skills`、`~/.codex/skills`、`~/.agents/skills`、`~/.cursor/skills-cursor`、`~/.stepclaw/skills`），每个子目录找 `SKILL.md`，**只读文件头部**（8KiB 上限）解析 frontmatter 的 `name` / `display_name` / `description`（要处理 `>-` / `|` 折叠块与引号）。纯文件 IO、不起子进程：本机 36 个 skill 的实测总耗时在毫秒级，所以允许按需重扫（列表超 5 分钟由侧栏发 `skills.refresh`）。
2. **来源**：记住目录来源（claude / cursor / codex / agents / cursorBuiltin / stepclaw），用于列表项右侧小标签与左侧 lucide 图标。按 `name` 折叠同名，优先级 claude > cursor > agents > codex > stepclaw > cursorBuiltin（本机 `cli-model-alias-mapper` 同时装在 `~/.claude/skills` 与 `~/.cursor/skills`，列表里只应出现一条）。
3. **别名与名称**：`Alias` = `display_name`（有值就用），否则 `Name`；`Name` 缺 frontmatter 时回退目录名，两者都没有则跳过该目录。**芯片与发给 Agent 的一律是 `Name`**，别名只用于列表展示与搜索（`description` 不当别名：实测 395–943 字符，是写给模型的触发说明）。
4. **线格式**：Host → 侧栏 `{type:"skills", items:[{name, alias, source, path, description}]}`（`path` 是 `SKILL.md` 绝对路径）；侧栏 → Host `{type:"skills.refresh"}`。与 `agentModes` 同一套：不持久化，连接就绪后推一次，面板按需刷新。
5. **触发与搜索**：`@` 只要敲到就唤起；`/` 多一道限制——只在**行首或空白之后**才算触发（`slash-query.ts` 的 `readSlashQuery` 直接把这个判断当触发条件用），否则 `/usr/local/bin` 这种路径打到一半就弹菜单，纯属噪声。而且**斜杠后的查询词里出现任何空白字符（空格 / Tab 等）时 `readSlashQuery` 返回 null**：`ComposerEditor.syncAtQuery` 立刻把 null 交给 `handleSlashQueryChange` → `closeSlashMenu()`（关锁并清空 query），弹层卸载，键盘事件不再被菜单拦截，后面的参数照常输入。菜单打开期间焦点留在输入框（不抢焦点到弹层），继续打字就是内联搜索词（与 `@` 同一套内联查询），匹配 `name` / `alias` / `description` 三处，命中高亮只标在别名上；删光 `/`（包括输入框变空时也要同步查询并关闭菜单）、光标移出触发区、Esc 都会关闭菜单；左右方向键在输入框内正常移动光标并重算查询；匹配规则见 `scripts/verify-skill-menu.mjs` 覆盖的那几条（中文别名、大小写、仅说明命中）。
6. **插入位置**：芯片沿用 `@` 的 token 机制（token 形如 `«/skill:name»`，展示为 `/name`），与 `MentionChip` 并列解析，所以用户气泡、复制粘贴、队列编辑都天然复用。插入**不走 `insertMention`**（那是插到光标处），而是自己算位置：前导区 = 开头的连续 skill 芯片及其间的空白/空文本节点（吃掉触发用的 `/` 会留下空节点，不跳过就会把新芯片插到最前面、顺序反了），新芯片插在**最后一个前导芯片之后**、正文之前；左侧补空格（草稿不以空格起头）、右侧只在紧跟正文时补。连选多个按选择顺序从左到右累积，按 `name` 去重（再选同一个只把光标放到已有芯片后面）。
7. **发给 Agent**：正文里 token 反序列化成 `/name`，再按 `@` 提及的 appendix 写法附一段说明（放在正文之后），兜底不认识斜杠语法的 CLI：

```
[Skills requested by the user]
The user explicitly asked to use these skills. Read each skill's SKILL.md and follow it.
- coding-plan — /Users/…/.claude/skills/coding-plan/SKILL.md
```

斜杠前缀走**单独的协议字段** `prompt.skillPrefix`，由 Host 拼在**所有东西之前**（含 Host 自己加的 `[Current tab] …` 块）：斜杠调用只有落在最前才会被 CLI 当 skill 用，而 Host 是在收到 prompt 后才把当前标签页拼进去的（`prefix + text`），侧栏无法自己抢到头几位。侧栏只负责把 display 开头连续的 `/name /name` 切出来（`splitSkillPrefix`），正文里保留同样的 `/name` 供人阅读。
8. **弹层**：复用 `@` 菜单的定位（跟光标、优先上方、四边 16px）与键盘逻辑（上下循环高亮、回车只插入不发送、Esc 关闭），但布局两列：左列列表（≥`SKILL_LIST_MIN_PX` 224px）+ 右列详情（`SKILL_DETAIL_PX` 240px）。`vw < 224 + 240 + 32`（即 496px）时改成上下两段（列表在上、详情在下，详情 `overflow-y-auto`）；单列时宽度回到 `@` 菜单的 256px。弹层内不再放筛选输入框（i18n 的 `skillFilter` 词条一并移除），`SlashMenu` 不抢焦点、不在弹层内渲染任何输入控件；焦点与内联查询全程留在输入框，`ComposerEditor` 的 `emit()`/`saveRange()` 把光标前的 `/query` 同步给 `SlashMenu`。工具栏 `/` 钮与加号菜单的「指定 skill」走 `ComposerEditor.insertSlash()`：若光标已在合法 `/` 查询中就复用现有 `/query`，否则在当前光标处插入 `/`、聚焦并把光标放到 `/` 后，避免取消后再次点钮变成 `//` 让查询失效。详情面板顶部是别名 /（别名≠name 时）`/name` / 来源 / 路径，正文是 `description` 全文；高亮项由「键盘」与「hover」两个来源合成，后发生的覆盖。
9. **`+` 收起**：`layout.ts` 加 `COMPOSER_ACTION_FLAT_PX = 600`。≥600 平铺四个钮；**<600 只画一个 `Plus` 钮，点一下才弹 `ComposerActionsMenu`（`AttachMenu` 同款定位；悬停不弹——鼠标扫过就弹菜单会直接盖住输入框），非 Windows 四项（添加附件 / 拾取 / 提及 / 指定 skill）、Windows 五项（文件 / 文件夹拆开）。Linux 上「添加附件」仍旧转出二级的 `AttachMenu`，URL 与以前完全一致。点层里的 `@` / `/` 以 `+` 钮为锚点唤起各自菜单；在输入框里敲 `@` / `/` 的键盘路径不受收起影响。两个菜单互斥：`startAtMenu` / `startSlashMenu` 会先关掉另一个（`@` 与 `/` 本来就在同一个输入框里打字）。
10. **tooltip 不许盖菜单**：`+` 钮传 `tooltip={false}`（`IconButton` 的类型因此是 `ReactNode | false`：`false` 表示不画 tooltip，但 `label` 仍作用在 `aria-label` 上）；`@` / `/` / Windows 下的回形针在**自己的菜单开着时**也把 tooltip 关掉（`tooltip={open ? false : undefined}`）。原因是这些弹层都长在按钮正上方，而 tooltip 也是往上弹的，两者必然重叠——截图里 `更多操作` 压住菜单就是这一条。

## 模型选择

1. Host 按 Profile `ListModels` 拉 CLI 目录，目录初始为空，不预置 Auto、不编假名单。Cursor：`agent models`（与 `agent --list-models` 相同），解析 `id - name` 行。OpenCode：`opencode models`，每行一条 `provider/model`（没有 ` - name`，`ParseAgentModels` 会得到空表）。其它 CLI 不跑 list 命令。
2. `initialize` 一律带 `_meta.parameterizedModelPicker: true`，便于返回 `configOptions`。探测阶段不再对每家做 ACP 握手，所以 OpenCode 的模型**不会**在 Host 进 idle 时出现，只能在连上之后拉。
3. `session/new|load|fork` 合并模型来源：`configOptions` 里 `category/id/configId` 为 `model` 的选项，以及 ACP `models.availableModels`（Copilot 用 `modelId`）。之后的 `config_option_update` 同样合并。OpenCode 现代版会在 `session/new|load` 同步带回 `id=model` 的 `configOptions`，但 provider 快照有时仍空；旧版可能完全不带。会话起来后若目录仍空：再等约 1.2s 收迟到的 `config_option_update`，并再跑一次该 CLI 的 list 命令。Copilot 1.0.x 在 CAPI `/models` 为空时 `session/new` 只回 mode / allow_all，不带 model 选项；`session/set_model` 仍可用。此时 Host 用 Copilot CLI 内置公开模型表（`auto` + sonnet/opus/gpt 等）兜底，好让侧栏画出下拉。**确认**没有模型列表才不画下拉。
4. 换 Agent 时立刻清空 Host catalog，但**不要**在握手前推一条空 `models`（否则 SW `lastModels` 和侧栏会把「还在加载」当成空名单）。握手后、`ready` 之前先跑 list 命令再 `sendModels`。侧栏 `hello` 且已 `ready` 时 Host 再推一次当前 catalog，避免 SW 重挂丢掉列表。侧栏在 `status !== ready` 时忽略空 `models`，避免把连接中的空槽当成最终态。
5. 用户改模型：`session/set_config_option`（发现的 `configId`，通常是 `model`）；失败则 `session/set_model`。`auto` / 空不是合法 ACP 值，跳过 RPC。
6. 侧栏只在 `status === ready` 且列表非空时渲染下拉。连上后若列表含 `auto` 且用户没有已记住的具体模型，选中态为 `auto`。仅当选的是具体模型时再 `model.set`。
6b. **记忆粒度是「会话 × Agent」（2026-10-09 用户报隔离缺失后定型）**：会话对象新增 `modelByProvider: Record<providerId, modelId>`（随会话持久化）。选模型时同时写三处：`selectedModelId`（当前显示）、`selectedModelByProvider[providerId]`（该 Agent 的默认，新建会话用）、`session.modelByProvider[providerId]`（这条会话的选择）。取选中态时按「会话记录 → 该 Agent 默认 → 当前值」的链推（`modelForSession`）：切会话（`switchSession`）与换 Agent（`requestConnect`）都立即用这条链更新下拉；`applyLoaded` 同理。`models` 消息的 `desired` 也从这条链取——Host 每次 `session/new|load|fork` 后都补发一条 `models`，所以「切回 A 会话」会自动把引擎纠回 A 的模型（desired ≠ `currentId` 时发 `model.set`）；反过来若 `currentId` 不在新列表里（上个 Agent / 上个会话残留），**不得**把它当选中态（只认列表内的 id）；换 Agent 时 `setModels([])` 清掉旧列表。`appliedModelRef` 的「发过就不再发」守卫在切会话时要清掉（同一模型在另一个会话里仍需重发）。
7. 下拉外壳不滚：顶部是固定筛选 `input`（无边框 / outline / ring），`open` 后 `focus()`；下面才是 `overflow-y-auto` 的条目。筛选只对已加载的 `models` 做 `name` / `id` 的 `toLowerCase().includes`，不另发请求。关掉下拉清空关键词。`ArrowDown` / `ArrowUp` 在 `visible` 上取模换 `highlightId`（打开时落在当前模型），`scrollIntoView({ block: "nearest" })` 跟滚；`Enter` 对高亮项 `onModel` 并关下拉。中文 placeholder 为「筛选...」。

## 上下文用量环

1. 数据只来自 ACP `usage_update`（`session/update` 的普通一种）：`used`（当前上下文里的 token 数）、`size`（上下文窗口总量）、可选 `cost`。Host 把 `session/update` 原样转发（`internal/acp` 的 `OnUpdate` → `internal/host` 的 `{ type: "update", update, sessionId }`），SW 广播时也不按类型筛，所以这个功能**不需要 Go 侧任何改动**。
2. 侧栏 `acp-messages.ts` 的 `usageFromUpdate(update)` 只认这一种：`sessionUpdate` 不是 `usage_update`、`used` / `size` 不是有限数、或 `size <= 0`，一律返回 `undefined`。`App.tsx` 的 `update` 分支**先问它**，命中就 `setContextUsage` 并 `return`——不能让它接着走 `applyAcpUpdate`，否则这条上报会变成一条空的 assistant 消息。用量存在 `App` 的 `contextUsage` state，不持久化（重连后等 Agent 再报一次）。
3. `ContextUsage.tsx`：`usage` 为空或 `size <= 0` 时 **`return null`**——「不估算、不画假控件」就落在这一行，与 `AgentOptionSelect` 同一套判断。SVG 环边长取 `COMPOSER_ICON_PX`，`strokeWidth` 2，底圈 `var(--line)`、进度 `var(--brass)`，比例 ≥ 0.9 换 `var(--bad)`；进度用 `strokeDasharray` / `strokeDashoffset` 加 `rotate(-90)`，从正上方起画。
4. 外壳直接用 `IconButton`（`side="top"`、`ripple={false}`、`cursor-default`）：tooltip 的定位、`whitespace-pre-line` 的多行渲染、无障碍名称都已经在那儿了，不必为一个不可点的控件另造一层。三行 tooltip 用 `\n` 拼，没有 `cost` 就不拼那一行。
5. 数字缩写在组件内：`short()` ≥1M 写 `1.2M`（≥10M 去掉小数位）、≥1K 写 `514K`、更小写原数；`money()` 小于 1 保留三位小数、否则两位，引擎给了 `currency` 就跟在数字后面，没给按 `$` 前缀。

## 权限模式

`agentMode` 四档，写入 `chrome.storage.local`，默认 `ask`。前三档语义不变，第四档才是真正无人值守：

| id | 中 / 英 | 自动过什么 |
|---|---|---|
| `ask` | 默认权限 / Ask every time | 无。每次 `request_permission` 弹卡 |
| `workspace` | 允许文件修改 / Allow workspace edits | 仅编辑/写入类工具回 always/once；Shell / 网络仍弹卡 |
| `auto` | 允许工具调用 / Auto-run tools | 全部工具权限回 always/once。**提问和计划仍要人点** |
| `unattended` | 允许一切操作 / Allow all | 工具同 `auto`；`cursor/create_plan` 自动 `accepted`；`cursor/ask_question` 确定性作答（每题选第一项，没有选项则空数组）。三张 HITL 卡都不留着等人 |

不要把 `auto` 改名叫 Allow all。切到更宽的档位时，已弹出且符合该档的卡立刻回：`auto` / `workspace` 只冲权限卡；`unattended` 同时冲权限、提问、计划。切走 `unattended` 后新到的卡不再自动过。

Host 推 policy 对应的 mode 时先看这次 `session/new|load|fork` 广告出来的值（`configOptions` 里 `id/category=mode` 的选项优先，其次 `modes`），只在**适配器候选与广告集合的交集**里试，且候选只能是权限档类模式（`plan` / `build` 一律不推）；没有广告过的 id 一律不发。先 `session/set_config_option`，失败再 `session/set_mode`（OpenCode 1.18+ 的 mode 只走前者，选项是 `build` / `plan`）。**Cursor ACP 没有第四种 session mode**：四个权限档都不推，真正的「允许一切」只在侧栏拦卡。提问/计划自动答不经过 Host，侧栏直接 `cursor.reply`。

侧栏 `ModeSelect` 外壳与 `ModelSelect` 一样**不要** `overflow-hidden`：省略只写在触发钮的 `truncate` 上。菜单用 `absolute bottom-full`（或 portal + `fixed`）画在按钮上方；外壳一裁，点击就像没反应（模型下拉能开、权限下拉不能，就是这个差）。文案走 `i18n`，按系统设置口吻写（短标题 + 一句说明，不要营销句）：`ask`「默认权限 / Ask every time」灰字「用户确认后方可调用工具 / Confirm each tool」；`workspace`「允许文件修改 / Allow workspace edits」灰字「允许工作区内文件修改，执行命令、联网操作仍需确认 / Workspace file edits skip confirmation; commands and network still ask」；`auto`「允许工具调用 / Auto-run tools」灰字「直接执行工具调用，问题和计划仍需确认 / Tools skip confirmation; questions and plans still need a click」；`unattended`「允许一切操作 / Allow all」灰字「工具、问题、计划无需确认 / Don't ask about tools, questions, or plans」。图标：`Shield` / `FolderPen` / `Zap` / `Unlock`。`isWorkspaceWritePermission` 按 `toolCall.kind` / `title` 启发式：命中 execute/shell/bash/terminal/command/fetch/http/network/web_search/mcp 则仍弹卡，命中 edit/write/delete/move/create/patch/apply 才自动过。客户端不按路径判断是否出目录；出目录仍问靠 Agent 的 `acceptEdits`。`autoQuestionAnswers`：每题取 `options[0].id`，没有则 `selectedOptionIds: []`。

### 两个正交的轴

`policy`（上面的四档）是我们的**拦卡策略**；`agentMode`（Agent 自己的 `plan` / `build` / `ask` / `autopilot`…）是 CLI 的**工作流模式**。两者不得互相代表：曾经把 `policy=ask` 映射到 OpenCode 的 `plan`，结果用户只是想要「每次都问」，就被静默切成了计划模式——既不可发现也不诚实。`agentMode` 由 `internal/modes` 统一发现与归类，UI 只显示 Agent **真广告过**的值。

### 发现（泛化优先）

`modes.Discover(configOptions, modes)` 按规范取值：先在 `configOptions` 里找 `category=mode`（其次 `id` / `configId` 为 `mode`）的 select 项——规范明确 **Config Options 取代 Session Modes**，两者都发时客户端 SHOULD **只用 configOptions 并忽略 `modes`**；没有再回退 `modes.availableModes`（`currentModeId` + `availableModes[].id/name/description`）。只认规范字段：值取 `value`/`id`，名字取 `name`，说明取 `description`（可选）；`options[]` 允许是分组（`group`+`options`），**必须摊平**。产出 `Target{Source, ConfigID, Current, Options}`。

宁可没有也不猜：`options` 少于两项就不产生 `Target`（无从切换）；解析不出来就是「没有模式可切」，UI 整个控件不画。**没有「什么都没广告也照样发」的回退**——那是旧代码 `pickModeCandidates` 的行为（空广告集合时返回未过滤的猜测 id），会对 gemini 这种不给模式的 CLI 白发 RPC 并刷日志。

### 归类（只为了选图标）

`modes.Kind(option)` 返回 `plan` / `build` / `ask` / `agent` / `auto` / `full_access` / `edits` / `unknown`，优先级：Agent 自己给的 `_meta.kind`（Codex / Claude 会带 `plan` / `auto_review` / `full_access` / `standard`，不是官方字段但可用）→ 该 CLI 适配器的显式表 → 保守关键词启发式（`plan` / `build` / `ask` / `yolo` / `bypass`…）。认不出来给 `unknown`，前端回落中性图标。**分类只影响图标，不影响任何行为**，所以猜错的代价只是图标不准。

### 适配层（唯一允许写各家差异的地方）

`internal/modes.Adapter` 按 `AgentProfile.ID` 注册，查不到就用 `genericAdapter`。它只解决泛化拿不到的两件事：

1. `PolicyCandidates(policy)`——该权限档在这家对应哪个 id。**只允许返回「权限档类」模式**（`acceptEdits` / `bypassPermissions` / `agent-full-access` / `#autopilot` 之类），**不许**返回 `plan` / `build` 这类工作流模式；确实没有权限档类的家返回空（那就只在客户端拦卡，不动 CLI）。
2. `PermissionOption(policy)`——有的 CLI 把权限放在**独立的配置项**里而不是 mode（Copilot 是 `{id:"allow_all", category:"permissions", options:[on,off]}`），这种就映射成配置项值，不去动它的 mode。

外加 `Kind` 覆盖。**泛化能解决的都不许写进适配器**：适配器里每一条都得是实测验证过的，删掉即回落泛化。

### 设置

`acp.SetSessionMode(target, id)` 按 `Target.Source` 分派：配置项走 `session/set_config_option{sessionId, configId, value}`，否则 `session/set_mode{sessionId, modeId}`（`session/set_mode` 在新版规范里会被移除，所以配置项优先）。只发广告集合内的值；失败只记日志（`session/set_mode X skipped: …`），不改本地状态、不阻断会话。

### 同步与记忆

`session/new|load|fork` 回来后吸收一次；`config_option_update` 与 **`current_mode_update`**（`{currentModeId}`，Agent 从内部「退出 plan 模式」工具切走时会发）都要更新当前值并重推侧栏。

模式是**会话级**的（`session/new|load` 的返回里才带），而侧栏绑会话是它自己的节奏（连接就绪、切会话、发消息都会触发），所以**不能把「模式可见」挂在侧栏那次绑定上**：`connectAgent` 成功后就由 Host 预建一个会话（`runtime.prepared`）并把模式推出去，侧栏随后的 `session.new` 直接**采用**它（`takePrepared`：`session.new` 无条件采用；`session.use` 只在 id 相同时采用，否则丢弃；`session.fork` 永不采用，必须真的 fork）——不预建的话，连接/切换 Agent 后模式下拉要等用户发第一条消息才出现（真实出现过的现象）。`requestConnect` 的回滚分支（`statusRef.current = "ready" / "idle"`）那种「消息处理器里先把新状态写进 ref」的写法也要遵守：`tryBindCurrent()` 读的是 ref。以前全仓库没人处理 `current_mode_update`，Agent 自己换了模式 UI 还停在旧值。用户的选择按 **Agent id** 记在 `chrome.storage.local`（与 `selectedModelId` 同路子，并一起镜像进 `ui-state.json`）；下个会话若仍在广告集合内就沿用，否则回到 Agent 的默认。切换 Agent 时清空。

### 权限档与模式的边界

policy 只在「该 CLI 适配器声明了这个权限档」且「用户没显式选过模式」时才推 native mode；用户选过就以用户为准（客户端拦卡照旧按 policy 生效）。这样「允许一切」仍能在有 autopilot / bypassPermissions 的家真正放开 CLI 侧，而不会把用户手选的 plan 拽走。

### 线格式与侧栏渲染

Host → 侧栏 `{type:"agentModes", source:"config"|"modes", configId?, currentId, options:[{id,name,desc,kind}]}`（发现不到就发空 `options`，等同「不显示」）；侧栏 → Host `{type:"agent.setMode", modeId}`。都按会话路由（带 `sessionId`），与 `models` / `model.set` 同一套。

`SendModeSelect`、`AgentModeSelect` 与权限 `ModeSelect` 同构（同一套 pill、弹出层、涟漪、tooltip、`bottom-full` 定位规则），三者与 `ContextUsage` 放在输入框**外侧底部**的单独一行：左簇是 Agent 模式 → 权限档 → 发送方式（左对齐、紧挨着），右簇只剩上下文环。左簇内相邻胶囊**只去水平间距**（`gap-0`，视觉间隔由胶囊自身内边距提供），行与行之间的垂直间距不动；「引导」只在运行中出现，多出来时接在权限档右边，右侧的上下文环位置不变；该行与输入框间距 6px、与视口底边间距 12px（`mt-1.5` + 外层 `pb-3`），顶部是底部的一半。`SendModeSelect` 只在运行中且 Agent 声明支持 steering 时出现（引导 / 队列），选项来自当前 sendMode。`options.length < 2` → **整个控件不渲染**；名称用 Agent 给的 `name`（**不翻译、不换词**，渲染时只把首字母大写——opencode 那类只给 `id` 的引擎会返回 `build` / `plan`，直接画出来全是小写；已有的驼峰 / 句首大写不受影响），说明用 `description`（没有就不画第二行）。图标按 `kind` 映射（只准用 lucide）：`plan`→`ClipboardList`、`build`→`Hammer`、`ask`→`MessageCircleQuestion`、`agent`→`Bot`、`edits`→`FolderPen`、`auto`→`Zap`、`full_access`→`Unlock`、`unknown`→`Workflow`。

**Agent 切换钮住在输入框工具行里**（`AgentSelect`，紧跟在功能钮之后、模型下拉左侧），顶栏不再有它；同一行从左到右是「功能钮 → Agent → 模型 → 推理档位」，右侧只剩停止与发射。三颗 pill 与底部操作行同一套外观：**默认无边框、无胶囊底色、无展开箭头**，只有图标 + 文案（`Bot` / `Cpu` / 档位图标，尺寸统一 `COMPOSER_ICON_PX`），悬停或展开时才挂 `hover:bg-[var(--hover)]` 的胶囊底色（`rounded-full px-2 text-[11px]`、`w-fit max-w-[9.5rem]`、`min-w-0` 可省略），所以窄宽度下是**一起省略**而不是把发送钮挤出去；三颗之间同样 `gap-0`。菜单原本朝下展开（顶栏里够用），到了输入框底部会掉出视口，因此改成「下方放不下就向上、左右夹在视口内」，并在菜单挂载后按真实高度再校正一次（首帧只有估算高度）。

`connecting` 时整行底部操作行换成进度：`mt-1.5 flex h-7` 容器里放 2px 进度条（绝对定位在行顶，不占额外高度）+ `progressText()` + 「取消」。**两套内容的容器高度必须一致（都是 `h-7`）**，否则输入框会随连接状态上下跳——切 Agent 时最显眼。`progressText` / `progressPercent` 抽在 `progress-label.ts`，`Header` 与 `AgentSetup` 用同一份 phase 映射，不再各写一套。

**输入栏工具栏与底部操作行的图标尺寸只有一个来源：`layout.ts` 的 `COMPOSER_ICON_PX`**（回形针 / 拾取 / `@` / `/` / 发送方式 / 模式 / 权限 / 停止 / 发送、模型下拉的箭头，以及各下拉菜单里的图标；推理档位钮是**纯文本**，它不带图标，理由见「其它配置项」那一节）。不要给某个图标单独写一个“光学尺寸”——同行并排的东西，代码里的数值一致才是在屏幕上的尺寸一致；按墨迹 `getBBox()` 去逐个调是治不完的（同尺寸下实心块就是比细线显大）。宽度 ≤ 448px 时发送方式、模式与权限三个钮只画图标，tooltip 给「名称 — 含义」或完整模式名，**而且这时它必须是正圆**
（`h-7` 配 `w-7`、不加内边距、图标居中）：宽 30 高 28 的「圆」hover 起来是个椭圆，用户报过。

**工具栏的宽度断点也都住在 `layout.ts`**，组件里不许再写魔法数字：`COMPOSER_ACTION_FLAT_PX = 600`（≥600 平铺四个功能钮，<600 收成一个 `+` 钮，见「Skill 探测菜单」末条）、`ICON_ONLY_MAIN_PX = 448`（底部操作行三个下拉收成图标；工具行里的 Agent / 模型 / 推理档位 pills 靠 `min-w-0` + 省略自己让位）、`MODEL_NARROW_MAIN_PX = 396` / `MODEL_NARROW_MAX_PX = 80`。

### 各家情况（适配器只写差异）

| Agent | 泛化发现（实测/文档） | 适配器要写的差异 |
|---|---|---|
| OpenCode 1.18+ | `configOptions.mode` = `build` / `plan`（**无** `modes`） | 无权限档类模式：policy 不推 native mode |
| Cursor | `modes` + `configOptions.mode` = `agent` / `plan` / `ask` | 四个权限档都不映射（没有权限档类模式） |
| Copilot | `modes`（URL id）`#agent` / `#plan` / `#autopilot` + 独立 `allow_all` | `auto`/`unattended` → `allow_all: on`；权限档模式用 `#agent` |
| Claude | 5 个 `modes`（带 `_meta.kind`）+ `configOptions.mode` | `workspace`→`acceptEdits`、`auto`/`unattended`→`bypassPermissions` |
| Codex | `modes` = `read-only` / `agent` / `agent-full-access` + 独立 `collaboration_mode` | `auto`/`unattended` → `agent-full-access`（待真机 probe 复核） |
| Hermes 0.23.1 | `configOptions.edit_approval_policy` = `ask` / `workspace_session` / `session`（config 优先）；同时广告 `modes` = `default` / `accept_edits` / `dont_ask` | `ask`→`ask`/`default`、`workspace`→`workspace_session`/`accept_edits`、`auto`/`unattended`→`session`/`dont_ask`；两套候选都列，`Resolve` 只发当前广告过的那套 |
| Gemini / Qwen / Kimi / iFlow / Trae / Qoder / CodeBuddy | 未实测到可靠模式广告 | **不画控件**；先真机 probe，确有关系再补适配器 |
| ——（配置项实况，供上面这张表参考） | | Claude `effort [thought_level]` + `fast [model_config] boolean`；Cursor `fast [model_config] select`；Copilot / OpenCode **无** |

### 其它配置项（思考档位 / `model_config`）

`mode` / `model` 之外，规范还允许引擎广告别的配置项。我们只认**两类有明确定义的类别**，其余一律不画（只记日志）——类别是 UX 元数据，规范要求客户端**缺省时也能优雅降级**，各家不一定发、发了也不一定同名：

| 类别 | 处理 |
|---|---|
| `thought_level` | 输入栏里**模型下拉右侧**画一个 pill（引擎自己的推理档位，Claude 是 `Effort`） |
| `model_config` | **不占工具栏**，列进模型下拉菜单里的一个小节（Cursor 的 `Fast`、Claude 的 `Fast mode`） |
| 其它 | 不渲染，仅在收到时记一条日志 |

解析统一走 `internal/sessioncfg`：把 `session/new|load|fork` 返回的 `configOptions` 一次解析成 `[]Option{ID, Category, Name, Type, Current, Values[]}`——**保持数组顺序**（规范说顺序即优先级，所以同类多项只取第一项）；`options[]` 允许 `{group, options}` 分组，**必须摊平**；值取 `value`/`id` + `name`，布尔项的值就是 `true`/`false`。`internal/modes` 不再自己解析，改为消费它的结果：一套解析只留一处，`modes` 那批基于真机 payload 的单测就是这条重构的回归网。

**设置**：`session/set_config_option{sessionId, configId, value}`。规范要求布尔值**必须**带 `type: "boolean"`（否则引擎按字符串处理），`internal/acp` 的 `setConfigValue` 按解析出的 `Type` 决定带不带。只发广告集合内的值（`false` / `off` 这类字符串也必须在集合里，不许自己造）。

**以引擎为准**：设置成功后返回的完整 `configOptions`、以及 `config_option_update`（引擎自己换模型后可能重置档位）都是权威状态；Host 吸收后原样重推侧栏。侧栏点选时**就地更新**当前值（与模式钮同一套做法，否则一次往返之内界面像没反应），但引擎推回来的状态随时把它纠正过来。

**记忆**：按 `Agent id × 配置项 id` 记（与模式记忆同一路子，一起镜像进 `ui-state.json`）。只在「下次连同一个 Agent」且「记住的值仍在广告集合内」时下发，否则等引擎给的当前值。侧栏在 `agent.connect` 里把这份记忆一起带上（`optionValues`），Host 建立会话后落下去；侧栏还会在收到广告时补一次「记住了但当前值还不是它」的项——同一个 `configId=value` 只补一次（引擎报回同一个值后再解除），免得和服务端来回拉锯。

**线格式**：Host → 侧栏 `{type:"agentOptions", modelId, options:[{id, category, name, type, current, values:[{id,name}]}]}`；侧栏 → Host `{type:"agent.setOption", configId, value, modelId}`，都按会话路由（带 `sessionId`）；`agent.connect` 另带 `optionValuesByModel`（modelId → configId → value）。两类选项都在 `agentOptions` 里，侧栏按 `category` 分流渲染；一项都没有就发空数组（等同不显示）。

**按模型记忆**：`agent-option-memory.ts` 管理 `agentOptionByModel`（provider → modelId → configId → value，旧 `agentOptionByProvider` 在 hydration 时迁移到该 provider 当前选中的模型；该 provider 已有 per-model 记忆时忽略遗留扁平值，避免旧值泄漏到后来切换的模型）。`planOptionMemory` 用 `agentOptions.modelId` 选对应模型的记忆：值已合法且不再是 current 时，先乐观显示并带 `modelId` 发 `agent.setOption`；Host 侧 `pinnedOptions` 同样是 modelId → configId → value，`acp.Client` 的 `pinnedOptions` 也按模型存并在 `CreateSession / UseSession / ForkSession / SetModel` 后按当前模型落到会话上（`SetModel` 吸收返回的 configOptions 后 `ApplyPinnedOptions`，Host 再推 `agentOptions`），因此会话重新加载、切换模型或消息发送后的引擎默认回报都不会把用户选过的 max 丢回 low。重试集合 `appliedAgentOptionRef` 的 key 含 `modelId + configId + value`，引擎确认 current 等于该值即删除；某次未确认只拦同模型同值的重复发送，不跨模型也不永久卡死。

**少于两项不画**（一项等于没得选），与模式控件同一条规矩。**不猜**：引擎不广告就没有——Copilot CLI 1.0.86 的 ACP 至今只发 `mode` + `allow_all`，OpenCode 只发 `model` + `mode`；硬造一个档位下拉只会白发 RPC。

**渲染**：`AgentOptionSelect`（思考档位钮）与模式 / 权限下拉同构（同一套弹出层、涟漪、`bottom-full` 定位），但**不带图标**：档位名（`Xhigh` / `Medium`）就是用户唯一要看的信息，图标只会跟另外两个下拉抢地方、还把标签挤成硬切；名称用引擎的 `name`（不翻译，只首字母大写），菜单项用引擎给的值名（`Low` / `High` / `Max`…），当前值打 `Check`，tooltip 给「选项名 — 当前值名」。`model_config` 那部分在 `ModelSelect` 菜单底部画一个分组：选项名 + 值名，当前值打 `Check`，点选即设（布尔项按 `Off` / `On` 两项列）。

### 各家情况（适配器只写差异）

Host 是通用 ACP Client + 数据驱动 `AgentProfile`（启动命令、鉴权、modeMap、contextFiles、gates）。不经 acpx。探测：内置名单（Cursor / OpenCode / Copilot / CodeBuddy / Claude 适配器 / Codex 适配器 / Gemini / Qwen / Kimi / iFlow / Trae / Qoder / Hermes 等）+ Chrome 传入的 PATH + 本机常见 bin（`~/.local/bin`、`~/.opencode/bin`、`~/.npm-global/bin`、`~/.bun/bin`、nvm / fnm / volta / asdf）+ ACP Registry。Chrome Native Messaging 的 PATH 不含 nvm，只搜系统目录会漏掉 `copilot` 这类 `#!/usr/bin/env node` 安装。`AgentSearchDirs` 固定包含 `~/.opensider/runtime/claude-acp/node_modules/.bin`（`paths.ClaudeACPBinDir`），即使目录刚创建也能搜到。Claude Code 只认 `claude-agent-acp` / `claude-code-acp`（含该 prefix），不把交互式 `claude` 当成 ACP（`--acp` 不存在，硬加会把 TUI 当已安装）。**只剩适配器、CLI 本体已卸载的不列名**：Claude / Codex 的 profile 带 `CLINames`（`claude` / `codex`），`resolveLaunch` 先过一道 `hostCLIPresent`——用 `ResolveHostCLI` 在 `paths.HostSearchDirs()`（版本管理器目录 + 进程 PATH，**不含** `ClaudeACPBinDir` / `CodexACPBinDir`）里核实本体还在，找不到就按 miss 处理，不列名也不可连接。判本体不能走 `AgentSearchDirs`：`codex-acp` 的 `node_modules` 里内嵌着一份 `codex`（`.bin/codex`），通用解析会把「用户已卸载」顶成「还在」。`opensider install` 的 `findHostCLI` 同理改走 `ResolveHostCLI`，与探测口径一致。`opensider install` 在 Host 注册之后跑 `EnsureClaudeACP()`：探测 `claude`（`ResolveHostCLI` + 显式 `~/.local/bin/claude` / Windows `%USERPROFILE%\.local\bin\claude.exe`，PATH 漏掉 `.local\bin` 也能找到）；已有适配器则校验路径并打印；Claude 在而适配器不在则用 npm（优先）/ pnpm / bun 把 `@agentclientprotocol/claude-agent-acp` 装进 `~/.opensider/runtime/claude-acp`（约 5 分钟超时，stdout/stderr 直接给用户）。装进自有 prefix 而不是 `npm i -g`：不需要 sudo/admin、bin 路径稳定、且已在探测搜索路径上。Windows 的 `npm.cmd` / `pnpm.cmd` 必须走 `cmd /c`（`ComSpec`），不能直接 `CreateProcess`。没有 Claude 就跳过；没有 Node 18+ 只提示。失败不挡 Host 注册，也不要求 `ProbeACP` / `claude` 登录成功。安装逻辑只在 Go（skill 只做编排与引导），跨平台差异不写进提示词。探测在 Host 进 `idle` 之前于后台完成，而且**只看二进制在不在**（`ResolveOnPath`；Claude / Codex 先过 `hostCLIPresent` 确认本体还在），启动阶段不再对每家跑 `initialize`——握手会把 `agent acp` / `copilot` 的 stdout 弄脏 Native Messaging 管道，hello/status 就被堵住。同一绝对路径不重复列。真正点连接再走完整握手。ProbeACP 仍给按需解析用：子进程必须自建 stdin/stdout、不能继承 Host 管道，超时后杀进程组且 `Wait` 有上限。Registry HTTP 在本地名单已经 `idle` 之后再补，失败就跳过。拉起子进程时把该 CLI 所在目录和上述 bin 预进 PATH，避免 `env node` 找不到。Copilot 的 `modeMap` 用 ACP session-modes URL（`#agent` / `#plan` / `#autopilot`），不要发 `default`/`ask`。`~/.gemini` 属 root 时 Gemini `session/new` 会 EACCES，Host 把错误改写成 chown 说明。OpenCode 常见安装是 Bun 打成的单文件（`~/.opencode/bin/opencode`），`acp.Client.Start` 只 `exec` 探测到的绝对路径加 `acp`，不复制、不重签该大文件。拉起时带上 `natives.Prepare(agentID)`：`TMPDIR` 钉在 `~/.opensider/runtime/natives/opencode`，并对解出的小型 `.node` 清 quarantine + adhoc 签名（见上表）。OpenCode 1.18+ `session/new` 的 mode 在 `configOptions`（`build` / `plan`），`initialize` 的 `authMethods` 指向 `opencode auth login`；`modeMap` 用这两档，鉴权失败由 `hostErrorText` 改写成登录命令。侧栏会话自己持有消息；`Session.acpByProvider` 记各家 ACP id。换 Agent 不删本地历史；该家没有绑定则 `session/new` 并带本地前文。模型列表按当前 provider 的 `configOptions` / `session.models` / list 命令刷新（OpenCode 为 `opencode models`），Copilot 空名单走内置公开表。引导是标题栏下方内容区垂直居中的纯文本按钮，点即连接。顶栏 Agent 下拉 portal 到 `document.body`，避免被消息盖住。会话标题相对 header 居中，左右各留 32px。引导完成前 Host 不拉起 Agent 进程。换 Agent（或首次点连接）时 Host **先**握手新进程、成功后再 `Stop` 旧 runtime，这样取消只需停新进程、旧会话还在。侧栏在 `requestConnect` 之前记下上一份 `providerId` 与是否 `ready`；点取消发 `agent.cancelConnect`，立刻还原 `selectedProviderId` / 会话绑定，清掉进度，且不再把随后的 `idle` 自动连到被取消的那一家。已 `ready` 不画取消钮。Service Worker 若约 10s 仍停在 `starting`（Host 没回 `idle` / `ready` / `error`），改报 error 并写 `~/.opensider/host.log`，不要转圈到永远。

## 标签切换

活动标签以浏览器焦点普通窗口里 `active: true` 的标签为准，不以「上次成功抓过快照的 tabId」为准。Chrome 在关掉当前活动标签并激活另一张已打开标签时，**不保证**再发 `tabs.onActivated`；只听激活事件会把 `current.json` 留在已关闭的 tabId，而 `tabs.json` 已经是新列表。因此关标签、换窗、移动/挂接都必须自己解析替换后的活动标签。

1. SW 在这些事件上认为活动标签可能变了：`tabs.onActivated`、`tabs.onRemoved`（尤其是关掉当前活动标签）、`tabs.onReplaced`、`tabs.onCreated`（新标签常被激活）、`tabs.onMoved` / `onAttached` / `onDetached`、`windows.onFocusChanged` / `onRemoved`，以及活动标签的完整 URL `onUpdated`
2. 不要用事件里的 tabId 当最终写入目标（它可能刚被关掉）。先立刻 `windows.getAll({ populate, windowTypes: ["normal"] })` 解析焦点窗口的活动标签并 `requestPage`，再按与 `tabs.json` 相同的 250ms 防抖再解析一次，避免关掉当前标签后丢掉随后才稳定的激活。进行中的旧 `requestPage` 用代数作废，禁止晚到的关标签快照盖住新页
3. 向该 tab 的内容脚本要 `getMeta` + `getReadable` + 交互控件列表。http(s) 页先 `ensureContent`（等 `__opensiderPage`），再在主框调 `snapshot`；系统页或不允许注入时仍写 url/title（更新身份，不注入）
4. 发给 Host：`page.update`
5. Host 写 `browser/current.json`、`browser/snapshot.md` 和 `browser/interactive.md`
6. Side Panel 仍收 `CurrentPage`（`favIconUrl` 由 SW 从 `chrome.tabs` 并进，不写进 workspace），但顶栏不再画 favicon
7. 下一条 `session/prompt` 在用户文本前加一行 `[Current tab] {title} — {url}`（UI 不显示这行）
8. 若有文件附件，再追加 `[Attachments]` 绝对路径；若有拾取的元素，再追加 `[Picked page elements]` 和 CSS selector，并写明用页面工具的 `args.selector` 去查看或操作。正文里的 `@` 芯片先展开成 `@标题`，再按种类追加 `[Mentioned tabs]` / `[Mentioned attachments]`（UI 气泡里只显示用户正文和芯片，不显示这些块）
9. 同时防抖写 `browser/tabs.json`。若当前 tabId 已不在打开集合里，立刻清掉 `current.json` 里的旧 tabId（空 url/title），不得停在已关闭标签。Agent `switchTab` / `moveTabsToWindow` 成功后再抓当前页快照

不在切换时往会话里塞一条用户消息，以免污染对话。Agent 需要更多页面内容时，按 `AGENTS.md` 读 snapshot 或写命令文件。跨标签先读 `tabs.json`（或 `listTabs`）拿 `tabId`，然后在命令里带 `tabId` 直接操作（`switchTab` 只用于把标签展示给用户，不再作为选工作对象的手段；规则见「Agent 标签接管」）。同域链接点击规则不变（见聊天正文链接）：这套同步管的是标签身份 / 当前页，不是页内链接点击。

## Agent 标签接管（借用 / 收回）

让「Agent 在干活」与「用户在用浏览器」互不打扰：命令路由与用户焦点**解耦**；进入用户标签要过闸；状态处处可见、随时可收回。

**状态（SW，`chrome.storage.session`）**：`entries[]`（tabId → `{ sessionId, startedAt, lastUsedAt }`，一张标签同时只属一个会话）、`anchors{}`（sessionId → 锚点 tabId）、`targets{}`（sessionId → 无 `tabId` 命令的路由目标：新消息时指回锚点，之后跟随写命令）、`origins{}` / `trusted{}`（**访问记忆**：本会话自建 / 用户批准过的标签，回合结束后再进入免审批）、`blocked{}`（`sessionId:tabId` → 时间戳，10 分钟冷却）、`pending`（借用请求，同时最多一条）。`sessionId` 用 Host 打在 `browser.command` 上的 ACP 会话标注；锚点由侧栏在 `sendPrompt` 时通过 `control.anchor` 上报（新会话还没有 acpId 时先记「最近锚点」，命令到达时兜底认领）。TTL 30 分钟，惰性清理（下次命令 / 广播 / 面板连接时判），仅覆盖 `entries` 兜底。没有 `sessionId` 的命令（verify 脚本、`__opensiderDispatch` 测试通道）不启用闸门，行为同今天。

**路由（`dispatchCommand` 前置闸门）**：目标解析顺序 = `args.tabId` → 本会话路由目标（`targets`）→ 焦点活动标签。写类（act / 导航）落点若是路由目标或锚点 → **自动接管**（`autoDiscardable:false`、推标题徽标、广播 control），接管前先过 `blocked` 冷却；若是未接管的其它用户标签 → 未阻塞则建借用请求（`control.request`，侧栏弹卡）并返回 `reason=borrow_required` + `hint`，冷却中则 `borrow_denied` 静默拒绝，被别的会话持有则 `borrow_held`。读类在锚点 / 路由目标 / 自建 / 已接管上直通，其它标签同样过闸。每次写命令成功后把该会话的 `targets` 指向该标签——Agent 去哪干活，之后的省略式命令就跟到哪；新消息再把它拉回锚点。

**档位放行（借用闸门的策略分支）**：侧栏把当前权限档位存在 `chrome.storage.local[opensider/state].agentMode`；SW 在模块启动时读一次、并用 `chrome.storage.onChanged` 跟住。策略为 `auto` / `unattended` 时，`resolveCommandTab` 不调 `requestBorrow`，而是直接 `adoptTab`（不建 pending、不广播卡片、**不写 `trusted` 记忆**）；「拒绝」的冷却（`blocked`）与「别的会话持有」仍分别返回 `borrow_denied` / `borrow_held`（显式意图优先于档位）。档位从侧栏读取而不是走消息通道，是为了即使没有消息往来（SW 刚启动、命令先到）也能生效。

**回合结束（`turn.end`）**：SW 在转发 Host 消息的同一路挂勾——park 掉该会话的持有（徽标 / banner 收起、`autoDiscardable` 复位），保留访问记忆与待答卡片；下一次写命令对记忆内标签静默再接管。**用户主动终止也算「回合结束」的立即版**：侧栏发 `cancel` 时 SW 先转发给 Host，随即就地 `parkControlFor(sessionId)`——不依赖 Agent 愿不愿意/何时回 `turn.end`（旧实现只靠 turn.end，遇到不响应取消的 CLI 时接管态与标题前缀会一直挂着，用户报过）；取消路上 Agent 若还有命令到达，park 过的标签会走「锚点 / 记忆」路径静默再接管，不受影响。`openTab` 自建的记入 `origins`，用户批准借用时记入 `trusted`；标签关闭 / `onReplaced` 同步清理。用户收回与会话删除则连访问记忆一起清空。

**收尾之后的迟到命令（`endedTurns`）**：命令是异步的——Agent 在回合末尾发一条 `navigate` / `runScript`，回执（以及紧随其后的另一条命令）常常在 `turn.end` 之后才到 SW。以前这些命令会照常 `adoptTab`：`takeover` 写回一条持有、`autoDiscardable` 又锁上、广播 control，于是**回复已经结束，接管卡却又冒出来**（2026-11-17 用户报过），侧栏那边还会因为「已经结算的回答不能续写」而在答案下面另起一条「已执行」气泡。现在 SW 维护一个「这一轮已经收尾、还没开始下一轮」的集合 `endedTurns`：`turn.end`（非 `interrupted`）与 `cancel`（`handleTurnCancel`）写入，`prompt`（`sendNative` 里发出去的每一条新消息）与 `clearLiveTracking` 清掉。落在集合里的会话：

- `adoptTab` 直接返回——不接管、不广播、不碰 `autoDiscardable`，卡片不会跟回来；
- `requestBorrow` 不再建借用请求（那会弹一张没人能答、也无从续跑的卡），命令照常执行。**代价**：显式指定 `args.tabId`、且该标签在本会话里既不是锚点也没有访问记忆的迟到写命令，会绕过借用卡执行一次；窗口很窄（命令必须正好在回合收尾的瞬间在飞），要收紧的话在这里改成回一条 `turn_ended` 失败结果即可。

侧栏侧的同一道闸门在 `tool-presence.ts`：`browserUpdateAccepted(messages, toolCallId, live)` 只在「这一轮还在跑（`runningIds`，或最后一条是没结算的 assistant）」或「这条命令的卡片已经在对话里」时放行，否则整个回执丢掉——已经在屏幕上的卡照旧更新结果，没出现过的不会再长出一条只有过程的助手消息。ACP 的 `update` 本来就有等价判断（见 `App` 的 `msg.type === "update"` 分支），这次把浏览器命令补成同一套。


**答卡续跑（侧栏侧）**：用户点「允许 / 拒绝」后，侧栏除了回 `control.grant`，还给该请求归属的会话发一条**通道消息**（`i18n.controlContinueAllowed` / `controlContinueDenied`，带 `[OpenSider]` 前缀与标签标题）把 Agent 带回正轨——不等用户再打一条，也不进本地消息记录：`sendPrompt(..., { anchor: false })`，不过 `updateSessionMessages` / `wrapUserPrompt`，重新生成 / Fork 的「上一条用户消息」不被污染（Agent 自己的会话历史里保留这条）。会话正在跑时带 `interrupt: true`：Host 先停旧一轮并等它收尾（`turn.end{interrupted}` 走 `settleSupersededTurn`），新一轮接上——**不再进待发队列**，用户点了卡就是最高优先级。档位切到 `auto` / `unattended` 时若还有未答卡片，侧栏按「允许」走同一条路径，但 `control.grant` 带 `auto:true`，`resolveBorrow` 据此跳过 `rememberTrusted`（策略放行不等于用户批准）。

**状态 UI（侧栏）**：状态面板与借用卡同为 `ControlBanner` 组件，插在 `ChatPane` 输入区堆叠的顶部（`control` 属性，渲染在 `<TodoList>` 之前），用统一的卡片族样式（`mb-2 rounded-lg border border-[var(--line)] bg-[var(--panel-2)]`），不再占用 header 下方那条横带。持有状态是一个**列表面板**：表头（状态点 + 「正在操作 / 已接管」+ 数量 + 「全部收回」）下面**每个被接管的标签一行**（行内状态点 + 标题 + 域名），行尾两个 **hover（或键盘聚焦）才出现**的 icon 按钮（`opacity-0 group-hover:opacity-100 group-focus-within:opacity-100`，与产物列表同族）：**聚焦**（Lucide `LocateFixed`，把该标签切到前台并聚焦其窗口）与**收回**（Lucide `Undo2`）。列表套 `cs-list-cap`（max-height 30vh、内部滚动）——标签多时逐行可认、逐行可聚焦 / 收回（2026-10-07 用户要求列表化；2026-10-13 用户要求改 hover icon 并加聚焦）。被接管标签的状态由 SW 广播，卡片在渲染时读快照里的标题——新开（自建）标签被接管那一刻通常还没加载完、标题为空，所以 `tabs.onUpdated` 对「已持有标签」的 `status/title/url` 变化会防抖重广播（`publishControlIfHeld` → `scheduleControlPublish`，150ms），卡片随页面标题自动更新；实在没有标题时兜底显示域名。

**聚焦（`control.focusTab`）**：侧栏行的「聚焦」发 `control.focusTab{tabId}`（新增的侧栏 → SW 控制消息），SW `chrome.tabs.update(tabId,{active:true})` + `chrome.windows.update(windowId,{focused:true})`——这是**展示**语义（与 `switchTab` 一致），不改接管、不写目标、不动记忆；标签已关就静默失败（列表随下一次 `control` 广播刷新）。

**收回（`control.release` / `control.releaseTab`）**：`control.release` 释放该会话全部接管（连同锚点、路由目标与访问记忆），广播状态、撤徽标；侧栏在会话删除时也发这条。`control.releaseTab`（2026-10-07 新增）只释放一个标签：`releaseTab(controlState, tabId)` 清掉该标签的持有、目标、锚点与记忆，`autoDiscardable` 复位、徽标撤下、广播新快照，其余标签不受影响。**两个收回都走就地 popover 二次确认**（2026-10-13 新增，复用 `ConfirmPopover`，锚在对应按钮旁；Esc / 点外面取消，只有点确认才真发消息）——单行确认标题「收回这个网页？」、表头「全部收回」确认标题「收回全部网页？」，正文都说明「Agent 会立即停止操作，之后需要时会重新向你申请」，避免误触。**收回不写 `blocked`**：下次进入该标签照常走闸门（询问档弹卡、自动档放行）——`blocked` 只由「拒绝」写入（静默拒绝一段时间，防止弹卡骚扰）。已派发的动作不回滚。

**Agent 主动交还（`requestUserTakeover`）**：自动化遇到必须人来的环节（登录 / 验证码 / 密码或短信校验 / 必须本人确认的授权），Agent 写一条 `{"method":"requestUserTakeover","args":{"reason":"…","resumeHint":"…"}}`。Host 自己消化这条命令（不过扩展），做三件事：写 `browser/results/<id>.json`（`ok:true`，回 `{released:true}`）、向扩展发 `control.release{sessionId}`（先把接管交还——标题前缀、banner、页面活性一并收回）、再发 `takeover{requestId, sessionId, reason, resumeHint}` 给侧栏。侧栏在输入区上方渲染一张「需要你接手」卡（`ControlBanner` 同一族），用户处理完点「继续」→ 侧栏给该会话发一条通道消息（`[OpenSider]` 前缀，不进本地消息记录）让 Agent 从当前页面状态接着干；点「稍后」只收起卡片。释放走的是现成的 `control.release`，所以 Agent 之后的下一条写命令会重新按借用闸门接管，语义与「回合结束」完全一致。

**接手卡的生命周期**：卡片按 `sessionId` 归属——侧栏只在该 ACP 会话被选中时显示（`session-ids.ts` 的 `cardBelongsToSession`，覆盖 `acpSessionId` 与 `acpByProvider` 记忆），切到别的会话不弹。SW 里仍保留一份 `lastTakeover` 供面板重开时补发，但它是「此刻在等」而不是历史：面板点「继续」/「稍后」会发 `takeover.done{requestId}` 让 SW 立刻删掉；该会话发出新 prompt、宿主断开 / 换 Agent（`clearLiveTracking`）、或超过 30 分钟 TTL，也会清掉并广播 `takeover.done` 让还开着的面板收卡。这样插件重启 / 面板重开都不会把一张几天前的卡片重新唤起（真实报过；旧实现只把卡片存在 SW 内存里、永不清除，且不按会话过滤）。表单卡共用同一套归属与 TTL；Host 在表单超时或会话被删时补发 `form.done`，扩展据此收卡（用户主动提交时扩展已自己收过，Host 不再回一条，避免重复提示）。

**窗口方法**：`openTab` 改为 `active:false` + 不聚焦窗口 + 开在目标标签旁（拿不到目标则焦点窗口），成功后自动接管（自建）；`switchTab` 保留原语义，只当展示动作（`agents.md` 写明不要用它选工作对象）；`closeTab` 目标是未接管的用户标签 → `borrow_required`（未保存拦截照旧）。

**截图**：`runCapture` 前守卫式激活——目标窗口最小化 → `needs_visible`；目标已是活动标签 → 直接拍；否则 `tabs.update({active:true})`（不碰窗口焦点）→ 拍 → 仅在活动标签仍是它时还原原活动标签。`captureVisibleTab` 抓的是**窗口的活动标签**，不做这层会拍到用户正看的页；它只认 `<all_urls>` 或 activeTab 授权，所以 `host_permissions` 用 `<all_urls>`（页面能力仍只对 http(s) 下发，代码把关）。

**标题徽标（隔离世界）**：内容脚本 `control-badge.ts` 维护 `document.title` 的状态前缀（中文界面 `[接管中] `、英文界面 `[Agent] `，按浏览器 UI 语言；不用符号）——SPA 改写标题时用 MutationObserver 维持，释放时只剥离自己加的那一个；经 `callPageApi("setControlBadge")` 推送，接管 / 释放时各推一次，`tabs.onUpdated`（接管中的标签）再推一次兜住导航重建。**前缀只存在浏览器标签上**：所有我们自己的消费面经 `stripControlMark` 去掉它——SW 的 control payload / 借用卡 / `current.json.target` / `tabs.json`、内容脚本的 `getMeta` / `snapshot`、侧栏 @ 提及菜单（`composer-history.ts`）。

**互不影响的前置修复**：`agent-cursor` 的逐帧动画在后台标签会**永久挂起**——activity shim 是主世界补丁，盖不到隔离世界。做法：`document.visibilityState === "hidden"` 时走瞬移（与 `REDUCED` 同路径），并给 `moveTo` 加兜底计时器（动画中途被隐藏也能 resolve）。命令 in-flight 置 `acting` 标记，供 banner 区分「正在操作」与「已接管」。

**工作区文件**：`current.json`（`CurrentPage`）新增 `target`（当前命令路由目标，可能不同于用户视点）；`tabs.json`（`TabRecord`）新增 `control: "user" | "agent"`；`BrowserResult` 新增 `reason` / `hint`（Host 原样透传进结果文件）。`tools.json` version 11 → 12；`agents.md` 写清路由规则、`borrow_required` 后的做法（提醒用户看侧栏卡片、允许后重试一次、被拒绝就停）与 `switchTab` / `openTab` 新语义；**收尾规则（2026-10-13）**：任务结束时用 `closeTab` 关掉只作临时查看 / 中转的标签，用户可能要看的保留并简短说明——「临时标签由 Agent 自己收尾」的实现就是这条（用户明确选择只做 AGENTS.md 约定，不加自动补消息）。

**侧栏**：`ControlBanner`（Header 之下）从 SW 广播 `control` 取状态（按选中会话的 acpId 匹配），带「收回」；借用请求卡在同一区域渲染（`control.request` → 允许 / 拒绝 → `control.grant`）。`sendPrompt` 时上报锚点；会话删除时发 `control.release`。

## 表单代填（用户输入不进 Agent）

账号、密码、验证码、支付信息这类值**不许经过 Agent**：Agent 上下文里出现过的秘密等于已经被上传给模型服务商。做法是把「建立映射」和「填值」拆开，Host 只做中转，值走浏览器内部一条独立通路：

1. Agent 发 `requestUserInput`（Host 自己消化的 Host 方法）：`args{title?, fields:[{index|selector|label, label?, type?, placeholder?, required?, secret?, note?}]}`。字段描述里**只有定位信息与提示**，没有值。
2. Host 把这条转成 `form.request{requestId, sessionId?, title, fields[]}` 推给侧栏，并登记一个 pending（10 分钟）。同时**先把标签接管保持不动**——用户要看的还是 Agent 正在操作的那一页。
3. 侧栏在输入区上方渲染表单卡：按字段渲染输入框（`secret` 用密码框 + 显示切换），提交时把 `{requestId, values:{<fieldKey>: <value>}}` 发回 **扩展内部**（`form.submit`，走 `chrome.runtime` 消息，不经过 Host 的 native 端口）。
4. 扩展拿着 `requestId` → 目标标签页（Host 登记时带上的 tabId 快照，缺省用该会话的路由目标）→ 对每个字段直接调页面 API 的填值通路（与 `fillForm` 同一个函数，`screenshot`/`fill` 同一套原生 setter）。填完把 `{requestId, ok, filled:[labels], missing:[labels]}`（**只有字段名与计数，没有值**）回给侧栏，侧栏再转发 `form.result` 给 Host。
5. Host 把结果写进 `browser/results/<id>.json`（`ok`、`filled`、`missing`；取消是 `cancelled`），Agent 那边一条命令就拿到了「填了哪几个、还缺哪几个」。值从头到尾没进过 Host 的日志、结果文件和 Agent 上下文。

超时（10 分钟）或用户点取消 → 同样写结果并回 `form.result`，Agent 得到明确的失败，改为提示用户而不是重试填入。Host 在超时 / 会话被删时会**补发** `form.done`（用户主动提交时扩展已经自己收过卡，Host 不再回，避免同一条「已填入」提示弹两次），扩展据此收卡、清掉 SW 里的补发缓存；表单卡和接手卡一样按 `sessionId` 归属、只在 15 分钟内补发，不能跳到别的会话里。

## 划词工具条（选中文本的翻译 / 搜索 / 引用）

侧栏开着、Agent 正常连上时，用户在网页上划选一段文字，就在选区附近浮出一条横向工具条（品牌标记 + 翻译 / 搜索 / 引用三个按钮）。它是纯辅助入口，**门控不成立就等于不存在**。

### 门控（谁说了算）

两个条件都在 service worker 里判定，页面侧不做任何推测：

| 条件 | 判据 |
|---|---|
| 侧栏已展开 | `sidebars.size > 0`（侧栏的 `chrome.runtime.connect({name:"sidebar"})` 长连接，SW 已在用这个集合做「最后一个面板关掉就释放页面活性」） |
| Agent 已就绪 | SW 缓存的 `lastStatus.state === "ready"` |

任一变化就向所有 http(s) 标签页推 `selection.gate{enabled}`（界面语言的来源是页面自己读 `chrome.storage` 里的面板状态，推送里不带）；推送**只负责把已经弹出的收掉**（转关时页面侧立即拆工具条与结果层、取消在飞请求），**不负责允许展示**：内容脚本每次「即将展示」前都要现场 `selection.gate.get` 复核一次（带序号防串台；复核是异步的，回来要重读一次选区，变了/没了就不展示）——缓存说可用不算数，推送丢了、SW 被回收重建、标签页当时没收到这三类窗口都会让缓存里的 `true` 变成谎言（2026-10-13 用户报「UI 关了划词还出组件」，根因就是旧实现只在**缓存为 false** 时才复核）。SW 侧的推送也无序化防护：`publishSelectionGate` 串成 promise 链，避免开着 / 关着两次并发推送在标签页那头颠倒到达。**门控由关转开时还要补一次判定**——用户可能正选着一段文字（甚至从侧栏还没连上时就选着了），不补的话他得再划一次才看得见。

### 页面内的注入

沿 `picker.ts` 那套（**隔离世界**，页面看不见我们，符合「不给没在用的页面留痕」）：

- host `<div>` + `attachShadow({mode:"open"})` + `all:initial; display:block; position:fixed; width:max-content` + `popover="manual"`，挂到 `document.fullscreenElement ?? documentElement`（shadow 用 **open**：工具条要能被无障碍工具和自动化测试按名字点到，样式隔离靠 shadow 边界照样成立——「不给页面留痕」那条硬约束针对的是主世界注入，内容脚本的 DOM 不在其列）；
- **样式必须用构造式样式表**（`new CSSStyleSheet()` + `shadow.adoptedStyleSheets`），不要往 shadow 里塞 `<style>` 元素：注入到页面文档里的 `<style>` 归**页面自己的 CSP** 管，`style-src` 只放行自己 nonce 的站点（YouTube 那类）会把它整份拦掉——现象就是「工具条出现在选区旁边，但完全没样式：图标按原图大小、三个按钮竖着排」。CSSOM 构造出来的样式表不受 CSP 约束，这正是它存在的意义；旧内核没有 `adoptedStyleSheets` 时再退回 `<style>`；
- **层级走顶层**（`popover="manual"` + `showPopover()`，`picker.ts` 同款），不要跟页面拼 z-index：Google 翻译那类气泡常用到 z-index 上限（2147483647），拼不过。拿不到顶层（旧内核 / 全屏）时才退回 `z-index: 2147483647`。顶层内部也有先后（后 showPopover 的在上），所以结果层每次展开都会重新抬一次（hide + show），保证用户正在看的结果在气泡之上；
- **DOM 结构：三个按钮挂在 `.bar` 里**，不许挂到 shadow root 上（出过事故：按钮成了 host 的直接子节点 → 跑到整条工具条的上方、三行排开，没有条的内边距与圆角，也拿不到条上的调色板）。调色板（`--panel` / `--muted` …）挂在 **`:host`** 而不是 `.root` 上：自定义属性照常往 shadow 树里继承，整棵树（包括以后可能漏在 `.root` 外的节点）都拿得到。`color: var(--muted)` 一旦解不出来就回落到 `initial`，而深色系统下那是 canvastext 的**白**——浅色页面上就是白字白底，看着像没渲染（同一事故的另一半）；
- `MutationObserver` 盯 host 的父节点：被站点清掉或 SPA 换页（含 YouTube 的 `yt-navigate-*`）就重挂；`fullscreenchange` 同样处理；
- 品牌标记用 `chrome.runtime.getURL("icons/icon32.png")`，因此 manifest 要加一条 `web_accessible_resources`（只放这一个图标与结果层页面），不要为了省一次声明把品牌 path 复制进 TS。

### 位置与跟随滚动

- 锚点 = `selection.getRangeAt(0)` 的所有 `clientRect` 并集（多行选区不会只贴最后一行）；
- 方向与溢出：优先选「整条（工具条 + 结果层）都放得下」的那一边；上下都放不下就选空间更大的那边，**允许超出视口**——结果层自己会滚、页面也能滚，不值得为了塞进视口把工具条挤到用户看不见的地方。**只有工具条时（首次布局）无论空间多紧都要它完整可见**（它就是用户要点的东西），所以那一次仍按 `SAFE_MARGIN` 夹进视口；结果层一展开就按实际空间重算方向。摆在选区上方时结果层放到工具条**上面**（`.root` 切 `column-reverse`）：工具条始终紧贴选区那一侧，结果层再高也顶不掉它。量的是 **host** 的实测尺寸而不是 `.bar`（host 才是那个盒子：结果层可能更宽，也有过节点漏在条外面的情况）；
- **跟随滚动，不随视口退出而消失**：host 是 `position: fixed`，滚动时按锚点的**最新** client 矩形重算坐标（`scroll` capture，内层滚动容器也收；`resize` / `orientationchange` / `fullscreenchange` 同样重算），所以视觉上就是跟着选区一起滚——包括一起滚出视口。锚点已经不在视口里时**不再往视口里夹**（上下都不夹、也不再居中夹），否则会被硬拽回视口里、看着像没跟随；**「交集为空」不再是关闭条件**：只要用户没取消这段选区，滚回来时工具条与结果层原样还在（结果层内容也不会因滚动丢失）。夹紧只在锚点还在视口里时生效；
- 关闭：Esc、`selectionchange` 变成空选区（点空白处）、选区文本变化、门控转关、页面导航、`visibilitychange` 到 hidden 之外的场景不需要（页面被隐藏时浏览器本来就不会让用户划词）。

### 数据通路

| 方向 | 消息 |
|---|---|
| 内容脚本 → SW | `selection.run{requestId, mode:"translate"\|"search", text, targetLang?, title?, url?}` / `selection.cancel{requestId}` |
| SW → Host | 同上（原样转发，Host 是唯一执行者） |
| Host → SW → 发起标签页 | `selection.delta{requestId, text}`（增量）/ `selection.activity{requestId, steps[]}`（过程，见下）/ `selection.done{requestId, text, stopReason}` / `selection.failed{requestId, error}` |
| SW → 侧栏 | `selection.quote{text, title?, url?, tabId}` |
| SW → 所有标签页 | `selection.gate{enabled, locale}` |

增量只发给**发起请求的那个 tabId**（SW 记住 requestId → tabId），不广播给侧栏：这条链上侧栏完全不需要知道。

### 隐藏通道（Host 侧）

「不进当前会话上下文」靠一个专用 runtime 实现，而不是靠提示词：

- `h.utility` 懒建：`spawnRuntime(false)` + `CreateSession()`；打 `utility` 标记，让聊天侧**绝不**复用它——`acquireRuntime` 的空闲扫描、`runtimeBySession` 的用户会话匹配、`replyClient` 的兜底都要跳过它（否则权限 / cursor 回执可能投到错误的进程）。
- **每次请求在这个进程上新开一个 ACP 会话**再 prompt，结束即弃：进程复用（不重复起进程）＋上下文干净（这次划词不受上次影响）。用户要求的「固定会话」就是这条固定通道，而不是一个会累积上下文的会话。
- 它的 `session/update` **一条都不广播**：`OnUpdate` 里按 runtime 分流，utility 的文本只累积进本次请求的缓冲，按增量推给发起标签页；`turn.end` 同样不发侧栏。也不写 `workspace.WriteSessionID`、不进会话列表。
- 权限：客户端固定用**自动放行**策略（复用现有 `unattended` 语义里「工具权限回 always」的那部分，只作用于这个 runtime）。否则一张无人应答的权限卡会把这一轮永远卡住。它**不 anchor 标签页**，所以扩展那边的浏览器控制闸门天然不放行——它拿不到标签页。
- 单飞：同时只允许一个 utility 请求；新请求先 `session/cancel` 旧的。取消 / 超时的触发点：用户关工具条、门控转关、**发起页导航走或标签被关**（页面没了就没人收结果，谁也不会再取消，那一轮会白跑到说完；所以 SW 按 tabId 记一份在飞请求，`tabs.onUpdated(loading)` / `onRemoved` 时替它取消）、请求超过 **180s**（搜索要联网，60s 对慢模型常常不够）。
- **一定收尾**：超时 / 被取消 / 正文为空这三种情况以前都只是「不发消息」，页面就永远停在「翻译中…」（用户报过「一直出不来内容」）。现在除「发起页自己取消」之外一律发终态：`selection.failed` 带上人话原因（`timed out` / `the agent returned nothing` / CLI 报错原文），`selection.done` 只在真拿到正文时发；`run.cancelled()` 只用来防止重复发送。
- **过程可见**：等待期间把工具调用推给结果层——每个 `tool_call` / `tool_call_update` 收成一条 `{title, status}`（最多 8 条，`title` 取自 ACP 的 `title` 或 `kind`），合成 `selection.activity{requestId, steps}` 下发（只在条数或状态变化时发，不跟着流式正文刷）。它只用于「让用户知道 Agent 在跑」，**不进**结果正文、不进复制内容；结论到达后前端把过程折起。
- **只留结论**：过程叙述不该落到结果层。**搜索整轮都不推增量**——Agent 会先说一段「我先去搜一下…」、两次搜索之间还会再插一段中间正文，这些都会先出现、再被最终正文刷掉（用户报过），所以只攒着，这一轮结束时一次性给结论，那段时间结果层老实停在「搜索中」。累积以**工具调用**为界：收到 `tool_call` 就把已累积的正文挪作兜底、清空累积，最后交出去的是最后一次调用之后的正文（工具调用之后一个字都没说的极端情况才退回被清掉的那段，宁可给过程，也别给一层空白）；没有任何工具调用时就整段用，把「只要结论」交给提示词。翻译没工具可调、正文也短，照常逐字流（结果层立刻有反馈）。
- **模型跟着用户选的走**：每次 `session/new` 之后立刻把用户当前选的模型（`catalog.CurrentID`）落到这条会话上。2026-10-29 事故就是这里吃的是 CLI 默认模型——opencode 的默认模型（`opencode/big-pickle`）在本机一条 `session/update` 都不吐，划词永远停在「翻译中…」；换成用户当前选的模型后翻译 10.5s、搜索 28.5s 就有结果。设模型失败只记日志，不拦这一轮（还有看门狗兜底）。
- **静默看门狗**：`session/prompt` 之后 45s 内一条输出都没有（正文或工具调用）就取消并把 `selection.failed`（`the agent sent nothing for 45s`）推给结果层。ACP 里坏掉的模型不会报错、只会永远不回，没有这道闸，用户只能自己点掉（这以前就是「点了没反应」的形态）。总超时仍是 180s；`OPENSIDER_SELECTION_SILENT_MS` 只给验证脚本缩短用。

### 提示词

三条文案（英文原文，已定稿）写在 `internal/selection/prompt.go` 里，纯函数、可直接单测：

- 翻译：`Translate the text below into {target}. Output only the translation — no preamble, no notes, no quotes. If it is already in {target}, return it unchanged.`
- 搜索：`Search the web for the query below and answer in Markdown only, written in {答案语言} — only the final answer: no preamble, no notes about what you are about to do, no step-by-step narration. Speed matters most: run every search you need in one batch (parallel tool calls — not one query at a time), start writing as soon as the first results that come back give you enough, and skip follow-up searches and opening individual pages unless what you got is useless. Prefer encyclopedic sources (Wikipedia, Britannica, official sites) and list the links you actually used under "Sources". Keep it short: a summary, then the key facts. If you cannot search the web with your tools, say so in one line instead of guessing — then give what you know from training data and label it as such.`
- 引用展开（发消息时把芯片 token 换成这个）：`> {原文}`

`{target}` 由 BCP-47 标签映射成英文语言名（常见标签走一张小表：`zh-CN` → Simplified Chinese、`zh-TW` → Traditional Chinese、`ja` → Japanese…），表里没有的标签就把标签本身交给模型。**两个语言来源不一样，别混**：翻译的目标语言取**浏览器语言**（内容脚本读 `navigator.language`）；搜索的 `{答案语言}` 取**扩展界面语言**（`uiLocale`，界面是中文就不该还给用户一屏英文），它为空（旧扩展不带这个字段）时整句不加、不强行指定英语。

### 结果层（iframe 复用侧栏渲染）

搜索引擎返回的是 Markdown，而渲染器（含代码高亮 / mermaid）在侧栏的 React 包里，所以结果层**不是一个自研渲染器**：

- 新增扩展页 `src/selection/index.html`：**除了**挂进 `web_accessible_resources`，还要在 `vite.config.ts` 的 `build.rollupOptions.input` 里显式登记——crxjs 只自动处理 manifest 里登记的页面（侧栏那种），漏登记的话构建产物里留下的是没打包的 `./main.tsx`，iframe 一加载就 404（踩过），它只做一件事：接收 `{kind:"translate"|"search", state, markdown|text}` 的 postMessage，用与侧栏同一套 `Markdown` 组件渲染，在末尾放「复制 / 已复制」；
- 工具条在 shadow DOM 里用 `<iframe src=chrome-extension://…/src/selection/index.html>` 装它：两个方向都隔离样式，主题跟随（页面 `dark`/`light` 由 postMessage 告知，默认跟随浏览器）；
- 结果层顶部的标题栏**固定**：布局是「卡片撑满 iframe + 标题栏在滚动容器之外 + 正文区（`.cs-selection-body`，`flex: 1 1 auto; min-height: 0; overflow-y: auto`）自己滚」。**不要用 `position: sticky` + 背景色**：吸顶会把卡片顶部那 10px 内边距一起滚走，标题栏跟着跳一截（用户报过「padding 消失、布局变了」），而且必须拿背景色去盖正文（那条色带同样难看）。现在标题栏与四周内边距都不随滚动变化，也不需要背景色。
- 高度：**按文字行数**，不按视口比例——正文最少 10 行、最多 20 行（行高对齐 `.cs-selection-body` 的 12.5px × 1.55，再加标题行与上下 padding；常量在 `selection-toolbar.ts`）；内容不足 10 行由内容撑高（只有加载中用 10 行占位，免得先一条小窄条、结果一到又跳成一大块），超过 20 行交给结果层自滚。iframe 内容用 `ResizeObserver` 量高后 postMessage 给父层（量的是「上/下 padding + gap + 标题栏高 + 正文内容高」，**不能**量 `root.scrollHeight`——卡片占满 100%，那个值恒等于 iframe 高度，父层就再也长不高也缩不回去），父层只封顶不拉高。结果层页面**不要再设自己的高度上限**：设了父层想让框长高也长不动（踩过：那里卡着 `min(52vh, 26rem)`，于是「框永远很小」）；超出部分由结果层**文档自己滚动**（`src/selection/result.css` 把共享样式里 `html/body/#root` 的 `overflow: hidden` 打开，结果层是独立文档，不会污染侧栏）。

### 引用芯片

- 在现有 `MentionChip` 体系里加 `{kind:"quote", text}`（token `«@quote:{…}»`，与 `@tab` / `@att` / `/skill` 同一套序列化与解析），因此编辑框、用户气泡、持久化三处都不用特判；
- 渲染与附件 / 技能芯片同族（`cs-mention-chip` 外壳），图标用 lucide `Quote`，文本用**排版引号**包住（`“原文”`）——引号是**展示层**加的，token 里的原文一字不改；tooltip 给引用全文；
- 插入：`ComposerHandle` 加一个「插到光标处 / 未聚焦则追加末尾」的入口（现有 `insertMention` 会抢焦点，这里要保留用户当前的聚焦状态）；插入后不抢焦点——用户可能还在页面上看。
- 发送时把 token 展开成 `> 原文`（见上），并**照旧**从输入框内容里保留其余文本。

### 文案与语言来源

- 页面里的工具条与结果层文案：内容脚本自带一份小表（它不在 React 里），语言取 `selection.gate` 带来的扩展界面语言（与侧栏同一来源，SW 从 `ui-state` / `chrome.storage` 取）；
- 结果层页面（iframe）直接用侧栏的 `i18n.ts`，不重复一套。

### 验证

- 宿主级（`scripts/verify-selection.mjs`）：隐藏通道真的不进侧栏（整轮里没有任何 `update` / `turn.end` 发给扩展）、结果文本正确、取消生效、`utility` runtime 不被聊天复用、它拿不到标签页控制；
- 页面级（`scripts/verify-selection-ui.mjs`，真 Chromium + 本地 fixture 页）：门控关掉时不出现、**额度边界**（480 个汉字出、520 个汉字不出；190 个英文单词出、210 个不出）、**结构**（三个按钮都在 `.bar` 里、排成一行、shadow 里没有漏在条外面的节点、host 高度就是条的高度、按钮上解析得出工具条自己的调色板）、四边安全边距（把选区放到视口四角各试一次）、选区滚出视口即隐藏、翻译与搜索的结果层（Markdown 要真渲染成 `h2/ul/a`，不是贴纯文本）、**结果层里没有过程叙述**（假引擎照真实形态先演一遍「过程叙述 → 工具调用 → 结论」）、**长结果把框撑到 10 行以上且封顶 20 行、再高也顶不掉工具条、超出部分自己滚动**、**选区贴着视口底部时工具条翻到上方且完整可见**、**选区滚出视口时工具条跟着滚出去而不是消失、滚回来还在原位**、**结果层标题栏固定且无背景色、正文滚动时标题位置不变**、**复制钮是图标 + 文案**、引用后输入框里出现引文芯片；
- 同一条脚本里还有两个**针对上面两条教训的回归**：fixture 用 `Content-Security-Policy: style-src 'self'` 提供一份严格 CSP 页面（样式仍要生效），并在页面上盖一层 `position:fixed; z-index:2147483647` 的全屏浮层（`elementFromPoint` 打到的必须还是我们的 host，即我们真的在顶层）；
- Go 单测：`internal/selection` 的提示词拼装与语言映射表。

## ACP 映射

Host 是 ACP Client，`clientCapabilities` 关闭 `fs` / `terminal`，让 Agent 自己在工作区里用本地工具。

| ACP | 侧栏 |
|---|---|
| `agent_message_chunk` | 只追加到**末尾**的 assistant；若末尾是 user 则先新建一条。禁止写进上一轮 assistant（否则新用户气泡会被往下挤） |
| `agent_thought_chunk` | reasoning part；展示时去掉空行，原文仍按流式存 |
| `tool_call` / `tool_call_update` | tool-call part（title、kind、status、input、output、diff） |
| `session/request_permission` | 权限卡片（输入框上方，正文 `max-height: 9.5lh`） |
| `cursor/ask_question` | 选择题 |
| `cursor/create_plan` | 计划审批 |
| `cursor/update_todos` | 输入框上方可折叠 TodoList。新一轮 `beginTurn` 先清空 `session.todos`。下发时若 `merge` 且只是已有 id+文案的状态更新则合并；一旦出现新的 id/文案则整表覆盖，不保留上一轮条目 |
| `cursor/task` | 子任务卡片 |
| `usage_update` | 模型上下文用量环（模型下拉左侧，见「上下文用量环」）。**不进消息列表**：`usageFromUpdate` 命中就只更新 state 并 return |
| `session/prompt` 结束 | 对应本地会话移出 `runningIds`，给**该会话**末尾 assistant 打上 `durationMs`。Cursor 在正文/工具已经流完后，偶尔用 JSON-RPC error `RetriableError: WritableIterable is closed` 收尾，或再推一段同样文案的 `agent_message_chunk` / `agent_thought_chunk`。这是 CLI 自己的流拆掉，不是 Host 提前关了 stdin。Host 若本轮已经转发过正文、思考或工具，把该 error 记日志并按 `end_turn` 结束，不发 `stopReason: error`。转发 update 前丢掉整段（或首尾整行 / 句末）的这一句。侧栏 `applyAcpUpdate` / `settleFinishedContent` 同样剥，避免旧 Host 或已落盘记录再画出来。空轮（只有这句、没有任何内容）仍当失败；鉴权 / 崩溃 / 其它 RPC error 照旧 `turn.end` + 顶栏错误 |

消息状态由 Side Panel 持有并持久化。Host 重启后 `session/load` 只负责恢复 Agent 侧上下文；Panel 以本地存储的消息为准，不因为 `replay` 清空界面。`session/load` / `session/new` / `session/fork` 以及为了切会话而做的 `session/load` 期间，Agent 会把历史当 `session/update` 回放（常常是一整段带 `[Current tab]` 前缀的 `user_message_chunk`）。三层拦住：

1. Host 在该进程 `binding` 且未 `prompting` 时丢掉这些 update（`config_option_update` 除外）。
2. 侧栏只在该本地会话 `runningIds` 有一轮、或末尾 assistant 还没有 `durationMs`（重连赶上直播）时才 `applyAcpUpdate`。`user_message_chunk` 一律忽略：气泡是发送时自己加的。
3. `lastAssistant` 只续写没有 `durationMs` 的末尾 assistant，避免回放把多轮 Agent 正文叠进上一条。

`hydrateSession` 对已落盘的坍缩记录跑 `repairCollapsedMessages`：去掉 `[Current tab]` / fork 包装，能按 `User:` / `Assistant:` 切开的就拆回多轮。展示和标题种子走 `stripEnvPrompt`。

### 运行中消息（Steering）

ACP 标准没有「向正在跑的 turn 注入用户消息」的请求，因此 steering 必须按 Agent 能力走，不能对所有 Agent 发第二个 `session/prompt`。

- **能力声明**：`AgentCaps.steer` 只有明确支持 native steering 的 Agent 才为 true；当前先接 Hermes。UI 在运行中显示「引导 / Steer」「队列 / Queue」切换，默认 Enter 走 steering；附件和 skill 仍走队列（Hermes 的 `/steer` 是 text-only）。
- **Hermes**：它的 ACP server 在 `is_running` 时接受第二个 `/steer <text>` prompt，调用 `agent.steer()`，把内容加到当前 turn 的下一次模型调用，然后返回 `end_turn` 但不结束原 turn。Host 只在 `runtime.steer` 为 true 时调用 `acp.Client.Steer`，不修改 `prompting` / `turnDone`，原 `session/prompt` 的返回仍然是唯一的 `turn.end`。
- **边界**：`endPrompt` 先拿 `runtime.steerMu` 再清 `prompting`，避免 steer RPC 和 turn 收尾竞态；同一会话的多次 steering 用这个锁 FIFO 串行。若 steer 失败（Agent 不支持、原 turn 已结束、ACP 报错），Host 回 `prompt.steerFailed`，面板把消息收回队列；原 turn 仍在跑就等它结束再发，已经结束就立即按普通 prompt 重发。
- **其它 Agent**：Copilot 的 ACP `session/prompt` 每次会先 abort 当前 turn，不能 native steer（它的 SDK 有 `mode: "immediate"`，但 OpenSider 当前走 ACP）；OpenCode V2 源码有 `delivery: "steer"`，ACP 入口还需实测；Claude / Codex / Cursor 等没有统一能力，默认安全回退到队列。后续可在 `AgentCaps` / 适配层逐家扩展，不把 agent-specific 逻辑塞进 UI。

### 直播区只画一步（以及它为什么不立刻消失）

流式期间 `AssistantMessage` 的 live 分支只画**最后一个 part**（正文例外：已写出的正文全画），这是「一次一步」的全部实现，也是贴底稳定性的关键（见 `verify-scroll-stability.mjs`：可见步骤数恒为 1，步骤离场的那一帧被当成布局位移、单独放行）。

2026-11-16 修掉的两个坑，都是「受控但没有让用户接管」：

- **做完的工具卡不能立刻下场**。以前 `lastBusy` 为 false 就把卡片从 live 区摘掉；而真实 Agent 恰恰只在**结束这条工具的那次更新**里带回输出（Hermes 实测：`tool_call` 只带命令，`tool_call_update` 带 `status:"completed"` + `content` 里的结果，永远没有 `rawOutput`），于是 400 ms 的卡片一闪而过、内容一秒都没上屏，整轮看起来只有思考在直播。现在做完的步骤留在原位，直到**下一个 part**（新的思考 / 新的工具 / 正文）宣告才离场——「一步」的语义不变，只是这一步活到被下一步替换为止。
- **流式期间标题必须是真开关**。`TextFold` 的 `open` 受控时只有传了 `onOpenChange` 才可点；思考块以前传了 `open={true}` 却没传回调（点了没反应），工具卡把 `onOpenChange` 接到一个「只有 false 一种结果」的 `pinned` 上（点完还是 `open=true`）。现在两处都用 `override: boolean | null`：`null` = 跟随默认（运行中展开），用户点过之后就是他的选择，后续片段不再把它弹回展开；工具卡每次**重新开跑**时把 `override` 清回 `null`。

工具输出取 `rawOutput`，没有则取 `content` 里的**纯文本块**（`acpToolOutput` 去掉 `{type:"content", content:{type:"text"}}` 这层壳再按行拼接）；只要有一块不是文本（diff / 终端 / 图片），就原样保留块结构，别把 diff 卡片要用的信息吃掉。

## 扩展身份

未打包扩展的 ID 必须稳定，Native Messaging 的 `allowed_origins` 才能写死。`manifest.json` 带固定 `key`，未打包 ID 为 `gcblddgaifebccglndkaccmibhechimj`。

历史上用 `scripts/keys/extension.pem` 签过 CRX3，打包 ID 为 `clnpnldmjaklambmaglpckjlgkicmcpb`。当初生成 `key` 时私钥没有留档，不能用同一把钥匙再签，否则会改未打包 ID、侧栏 `chrome.storage` 会丢。因此打包 ID 与未打包 ID 不同，Host 清单 `allowed_origins` 仍同时写这两个 origin（兼容曾经 sideload 过打包扩展的机器）。**不再把 CRX 当作安装路径，Release 也不再上传 `opensider.crx`，仓库里也不再放任何密钥**（`scripts/keys/` 整目录已 gitignore，本机留档）：既然不出 CRX，签名密钥就没有用途——算 ID 只要公钥，而公钥本来就不是秘密。打包脚本改去校验**真正要紧的那个 ID**：读构建产物 `dist/manifest.json` 的 `key` 算出未打包 ID，与常量比对；它才是决定用户身份、改了就丢侧栏数据的值，比过去那个空转的「打包 ID 自检」有意义。

历史遗留：那把私钥在**历史提交**里存在过（改公开仓库时未重写历史），仍可 `git log --all -- scripts/keys/extension.pem` 取回。影响评估：它只解锁「签出 ID 为 `clnpnldmjaklambmaglpckjlgkicmcpb` 的 CRX」，而 (1) 稳定版 Chrome 基本不允许商店外装 CRX，(2) 项目不分发 CRX、也没有 `update_url` 或已安装基数可搭车，(3) **同样的能力本来就不需要私钥**——`manifest.json` 的 `key` 是公开的，任何人照抄即可拿到未打包 ID 去连 Host。要出事得用户主动装一个冒名扩展，这把钥匙不构成额外风险，因此没有为它重写历史。

Host 注册名：`com.opensider.host`  
macOS 清单路径：`~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.opensider.host.json`

使用者主路径：把**安装提示词**发给自己在用的本机 AI Agent，由它按 `skills/opensider/` 的 skill 执行（流程见本文件「发布与 skill 安装」）。清单 `path` 指向 `~/.opensider/runtime/opensider`。README 只写产品、演示和这一步，不含开发搭建。开发：`pnpm install-host`（dev-only）= `go build -o ~/.opensider/runtime/opensider ./cmd/opensider` + 拷 `packages/extension/dist` 到下载目录下的 `OpenSider` + 跑该二进制 `install`；**禁止**把 `go run` 写成 Native Host path，Chrome 保不住这个进程。`install` 同时 `workspace.Ensure()`，马上就有 `AGENTS.md` / `browser/tools.json` / `outputs/`。macOS TCC 仍要求二进制不在 Desktop / Documents / Downloads。Host 日志只写 `~/.opensider/host.log`，不写 stderr。从 Node 时代留下的 `~/.opensider`（`PickFiles.app`、`runtime/packages`、旧 `session.json`）可能和 Go Host 打架；skill 的 doctor 要能识别这类残留并先备份再重建，开发机重新 `pnpm install-host`。推送 `v*` tag 触发 Actions：darwin 在 macOS 开 cgo 编，linux/windows 交叉编译；Release 说明只列最近 3 个 commit。桥接未注册时 SW 轮询 `connectNative`。不迁旧目录。

### 系统权限与原生 Helper（`internal/sysperm`）

- **为什么不能直接授权 Host 二进制**：Host 是裸 CLI 且 ad-hoc/linker-signed（`Info.plist=not bound`、`Identifier=a.out`），且进程链是 Chrome/VS Code → Host → Agent CLI → shell 子进程。TCC 看稳定的 App/bundle 身份与负责进程，录音/录屏/自动化经常由 Agent 子进程发起；授权裸 Host 既不稳定也覆盖不到这些调用。需要稳定 bundle ID + Info.plist 用途说明 + 代码签名（理想为 Developer ID；无证书时 ad-hoc 并接受升级后重授权）。
- **共用 Helper**：`~/.opensider/runtime/OpenSider Permission Helper.app`，两端插件共用该路径，避免一次权限授权两遍。Helper 可执行文件由当前 Host 二进制复制到 `Contents/MacOS/opensider-permission-helper`，写入 `Info.plist`（`CFBundleIdentifier=com.opensider.permission-helper`、`NSMicrophoneUsageDescription`、`NSScreenCaptureUsageDescription`、`NSAppleEventsUsageDescription`、`NSCameraUsageDescription`、`LSUIElement=true`、图标）、`Contents/Resources/AppIcon.icns`，用 `codesign --force --sign - --identifier com.opensider.permission-helper` 对 bundle 签名。包内写 `helper-version`；同一版本两端直接复用，避免互相覆盖导致 TCC 身份漂移。**签名替换完成后必须对 bundle 递归清 `com.apple.quarantine`**：当 Host 由 Chrome（或 VS Code）拉起时，子进程创建/重签的包会继承隔离属性，首次 `open` 被 LaunchServices 迁移到 AppTranslocation 并由 Gatekeeper 卡死；清理必须放在 `codesign` 之后、`open` 之前，已有 helper 复用时也要顺手清一次。
- **Helper 模式**：Host 入口在任何 Native Messaging/VSCode 逻辑之前识别 `--permission-helper`（以及以 helper 可执行名启动）并交给 `sysperm.HelperMain`：`--status-file <path>` 写回各权限状态 JSON 后退出；`--ui --caps ... --lang ...` 创建 AppKit 窗口；`--exec-request <json>` 在 Helper 进程内运行子命令并写回 stdout/stderr/exit code。窗口和状态查询通过 `open -n -W <Helper.app> --args --permission-helper ...`（LaunchServices 启动，获得 Helper 的 App 身份）；UI 用 `open -n` 不阻塞 Host。
- **macOS 权限 API（Objective-C/cgo）**：麦克风 `AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio` + `requestAccessForMediaType:completionHandler:`；屏幕 `CGPreflightScreenCaptureAccess` / `CGRequestScreenCaptureAccess`；辅助功能 `AXIsProcessTrusted` / `AXIsProcessTrustedWithOptions(prompt=YES)`；自动化通过 `AEDeterminePermissionToAutomateTarget` 探测 System Events；该 API 要求目标 App 已在运行（否则返回 `procNotFound` → unknown 且 `askUserIfNeeded=true` 也不会弹框），而 macOS「自动化」面板不接受拖入 App、只在 Helper 真正发起 Apple Events 请求后才把 Helper 列进去；因此 Host 在 `helperStatusMap` 启动状态 Helper 前与 `platformOpen` 打开 Helper UI 前调用 `ensureAutomationTargetRunning()`（`/usr/bin/open -g -a "System Events"`，并用 `/usr/bin/pgrep -x "System Events"` 轮询最多约 1.5s），确保 System Events 后台运行后再查询/触发；用户点击授权或自动打开缺失权限时以 `askUserIfNeeded=true` 调用，系统弹出授权请求并把 Helper 注册进「自动化」列表，随后再打开对应隐私面板（自动化不依赖拖拽，拖拽图标仍服务于支持拖入的列表）。此修复只在 Host 侧进行，不重建/替换 Helper，保持 Helper cdhash 与已有 TCC 授权不变。`NSWorkspace openURL:` 打开 `x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone|Privacy_ScreenCapture|Privacy_Accessibility|Privacy_Automation`；窗口图标是自定义 `NSView`，`mouseDown` 用 `NSDraggingSession` + `NSPasteboardTypeFileURL` 拖出 Helper.app 文件 URL。按需自动触发 API 后打开第一个缺失权限对应面板。
- **行内描述文案**：macOS `detailText` 的已授权行只描述权限状态（如「已获麦克风权限。」），不重复写 `OpenSider Permission Helper`；授权对象仅在底部 `note` 统一说明。
- **侧栏 / 协议 / CLI**：共享协议新增 `permissions.status` / `permissions.open` 与 `permissions.report`（platform、helperPath、rows: capability/status/detail/action、note、opened、error）。两个 Host 都处理并自行回报错误，不污染 Host 全局状态；旧 Host 返回 `host.unsupported` 时侧栏静默收起加载态。CLI `opensider permissions status [--json]`、`open [caps]`、`ensure [caps]`、`run -- <command>` 与协议复用同一实现（vscode host 也注册该子命令）；`run` 在 macOS 经 Helper 执行，在其他平台直接执行。
- **TCC 身份与状态查询**：ad-hoc 签名 Helper 的 designated requirement 是 `cdhash`（`codesign -d -r-` 可见），重建/重签后 cdhash 变化会让 macOS TCC 无法匹配旧授权（`tccd` 日志表现是 `Failed to match existing code requirement for subject com.opensider.permission-helper`），于是系统设置里旧条目看似开启、`permissions.status` 却一直返回 `needs_action`。修复策略：① `helperProtocolVersion` 只在 Helper 代码变化时递增，纯 Host 更新继续复用已有 Helper（同 cdhash），已授权的 TCC 记录可长期保留；② `ensureHelperApp` 真正创建/替换 Helper 后调用 `tccutil reset <service> com.opensider.permission-helper` 清理 Microphone / ScreenCapture / Accessibility / AppleEvents 旧记录并写入一次性迁移标记；③ 对旧安装做一次性迁移：在运行时目录写入 `helper-tcc-reset` 标记，首次查询状态后对当前 `needs_action` 的能力执行同样的 `tccutil reset`（不动 `granted` / `unknown`，避免误清有效授权），之后不再重复；每次用户显式请求授权时 `platformOpen` 也对本次请求且当前 `needs_action` 的能力执行 `tccutil reset`（清掉系统设置里旧 cdhash 残留的「已打开」开关，避免无法重新授权）；④ `helperStatusMap` 通过 `open -n <Helper.app> --args --permission-helper --status-file <tmp>` 启动并轮询状态文件，**不再用 `open -W`**（快速退出的 Helper 在新版 macOS 上会报 `Unable to block on applications` / kevent 错误），也**删除直接执行 `Contents/MacOS/opensider-permission-helper` 的回退**——直接执行会归因到 Host/VS Code/Chrome 的 responsible process，导致把别的进程的授权当成本 Helper 的授权；超时直接报错并展示在权限页。⑤ 复用已有 Helper 前还要校验其 Mach-O 最低系统版本（`LC_BUILD_VERSION` / `LC_VERSION_MIN_MACOSX`）不高于当前 `kern.osproductversion`：高于当前系统时按重建流程替换（会清理旧 TCC），兼容时继续复用同一 cdhash；详见上文「窄容器滚动与 macOS Helper 部署目标」。
- **自动触发**：Host 在 ACP `tool_call` 更新里提取命令（优先 `rawInput.command`，忽略编辑/读取类工具；兼容字符串/数组），按命令特征识别 `ffmpeg -f avfoundation`、`screencapture`、`x11grab/gdigrab/kmsgrab`、`arecord/parecord/sox coreaudio`、`osascript`（含 `System Events` 时同时要求辅助功能）等；仅在当前正在运行的 prompt（`runtime.prompting && !runtime.binding`）中收到新 `tool_call` 时才按能力去重（约 45s）并调用 `sysperm.Ensure`：仅当状态为 `needs_action` 时打开 Helper UI，已授权不弹；非 macOS 不做自动弹窗。`session/load` / `session/new` / `session/fork` 绑定阶段的回放更新、插件启动/重载/切换会话（`binding` 或未 `prompting`）一律跳过，绝不自动弹权限引导。`agent_modes.go` 的 `tool_call` 分支调用，不阻塞更新流。
- **跨平台**：Windows 通过 `reg query` 读取麦克风 ConsentStore 状态并给出 `ms-settings:privacy-microphone` 深链，屏幕/辅助功能/自动化标为无需系统授权（说明 UAC）；Linux 根据 X11/Wayland、`xdg-desktop-portal`、`ydotool`、PipeWire/PulseAudio 探测生成诊断/指引，不尝试伪造授权窗口。
- **平台化 Agent 指引**：`internal/sysperm/guidance.go` 提供 `PromptGuidance(goos, cli)`（单行 `[System permissions]`，供每轮 prompt 前缀）和 `WorkspaceGuidance(goos, cli)`（Markdown 段落，供工作区指令），按 darwin / windows / linux 分别生成准确策略；`DefaultCLI(goos)` 给出浏览器桥接的 CLI 路径（Windows 为 `%USERPROFILE%\.opensider\runtime\opensider.exe permissions`）。`workspace.Ensure` 把 `agents.md` 中的占位符替换为当前 `runtime.GOOS` 的段落后再写入 `AGENTS.md` / `CLAUDE.md`：macOS 说明 Helper App 归属、`ensure` 弹窗、等待用户拖拽/点击打开设置后重试、`run` 保持 TCC 身份与升级可能重授；Windows 说明无按应用录屏/自动化授权、`status` 与 `open microphone` 深链、UAC；Linux 说明 X11 / Wayland、`xdg-desktop-portal`、`ydotool`、PipeWire/PulseAudio 诊断。安装 / 体检 skill 的 `references/platforms.md` 同步三平台权限模型；`guidance_test.go` 覆盖三平台内容与单行格式，`workspace` 测试覆盖占位符注入。
- **设置页面权限 UI**：`SettingsPage` 渲染 `SystemPermissionsPanel`：外框复用设置页统一卡片样式（`rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3.5 py-3`），标题行与内容区留 `gap-3`，最后一条 note 上方用分隔线 + padding 拉开距离；设置页按钮统一带点击涟漪：常规与权限按钮用 `RippleButton`，顶部「刷新」使用 `IconButton` 的纯 icon 形态（h-7 / w-7 / rounded-full / 无边框 / hover 背景 `var(--hover)`，lucide `RefreshCw` 14px，`side="top"` tooltip 与 aria-label 均为「刷新 / Refresh」，loading 或连接中（`connecting`）时图标旋转并 disabled 且点击无效，内置 ripple），与输入框底部功能区图标钮一致；`SettingsPage` 接收 `permissionsConnecting`（`status === "starting" || status === "connecting"`）并传给 `SystemPermissionsPanel`：连接/初始化过程不渲染红色错误，改为展示灰色小字 `permissionsLoading`（zh「正在加载中...」/ en `Loading...`），刷新 icon 保持 spin 且禁用；App 的 `requestPermissions` 仅在 Host `ready` / `idle` 时发送请求，`starting` / `connecting` 时静默不合成 `permissionsUnavailable` 错误 report，并在 Host 进入 `ready` / `idle` 且停留在设置页时自动刷新；已有权限列表时手动刷新只保留 icon spin 与禁用，不在「权限申请引导」按钮下方渲染 loading 文字行，避免卡片高度抖动；mac 底部「权限申请引导」（`permissionsOpenHelper`，en `Permission request guide`）继续使用 h-8 / rounded-md / border / 半透明 panel-2 底色 / 相同 hover 的常规带文字按钮（不允许仅 icon 的小点击区）。每行用 `flex items-center gap-1.5` 布局：左侧 `min-w-0 flex-1 flex-col gap-1` 放能力图标 + 标题行与缩进描述，右侧为合并状态与入口的按钮，因此按钮相对左侧标题 + 描述整体垂直居中而非只对齐标题顶部；授权按钮统一 h-7（比常规按钮小一号）、左右内边距 `px-4`（各 16px）、不设 `min-w` 或固定 `w`（宽度随文本自适应，窄宽仅 `max-w-[55%]` 截断）、无边框、纯色底 + `--on-brass` 反差文字且不带尾部 icon；`needs_action` 文案「点击授权 / Authorize」、`unknown` 文案「打开设置 / Open Settings」，二者使用 `bg-[var(--brass)] text-[var(--on-brass)]` 并通过 `RippleButton variant="primary"` 调用 `permissions.open`；`granted` 显示 disabled 的「已授权 / Authorized」，使用 `bg-[var(--ok)] text-[var(--on-brass)]`；`unsupported` 使用 `bg-[var(--bad)] text-[var(--on-brass)]`；`not_required` 使用 `bg-[var(--panel-2)] text-[var(--muted)]`；所有非可操作状态 disabled 且 `hoverBg={false}`，所有能力共用同一套样式。页面挂载、locale 变化、`window.focus` / `visibilitychange` 立即刷新，且在存在 `needs_action` / `unknown` 行时每约 1.2s 静默轮询（`requestPermissions` 支持 silent，不切换 loading，也不打断已有请求；requestId 防过期回包）。原生 Helper 弹窗每行同样只渲染一个状态+入口按钮，`granted` / `not_required` / `unsupported` disabled；点击可操作行时先触发对应授权请求（含自动化 Apple Events 请求），再延迟打开 System Settings 面板。请求仍有超时与旧 Host `host.unsupported` 静默降级。
- **验证**：`sysperm` 命令识别单测、Go 构建（darwin cgo / linux / windows cross compile）、CLI 在本机生成并签名 Helper、`permissions status --json` 返回 helper 状态、`permissions run -- printf` 验证 Helper 执行通路；`autoEnsureAllowed` 单测覆盖 binding/prompting/utility/nil 组合；两端 TS 测试/tsc/build。

## 界面导航与布局

- **右侧导航**：`NavRail`（`components/NavRail.tsx`）是主列右侧贴边的固定窄列，不画左边框，背景使用与 `Header`、内容区一致的 `var(--surface)`（未读圆点 ring 用 `var(--surface)` 遮罩）；顶部绝对定位 `h-12` 槽位居中渲染独立窗口切换按钮（与 `Header` 的 `min-h-7` 行中线对齐，水平与导航 icon 列同轴）：未拆分用 `PictureInPicture2` +「在独立窗口中打开」，点击由 `panel-host.ts` 向后台发 `panel.detach`，后台读取 `chrome.system.display`（manifest 增加 `system.display` 权限）当前屏工作区，用 `panel-window.ts` 的 `fitDetachedPanelWindow()` 生成横向:纵向 = 3:2 的窗口尺寸并在工作区内居中（留 24px 边距、不超过工作区，避免移出屏幕），再以 `focused: true` 创建 `?panel=window` popup 窗口、调用 `chrome.sidePanel.close` 关闭侧栏，并在关闭后再延时调用 `chrome.windows.update(popupId, { focused: true })` 把焦点交还给 popup（避免关侧栏把焦点带回浏览器窗口，也不使用始终置顶）；点击拆分前先 `setDrawerPinned(true)`，detached popup 在 hydration 时也强制以常驻态启动，保证切换为独立窗口时会话列表自动常驻；从独立窗口点击恢复到侧边栏时，popup 在打开侧栏前写入 `opensider/panel-dock-unpinned` 的 `chrome.storage.session` 标记，重新打开的侧栏在 hydration 时读取并清除该标记，强制 `drawerPinned=false`，保证切回侧边栏后列表自动恢复非常驻态；拆分态用 `ArrowRightToLine` + 普通样式（无 active 高亮）+「恢复到侧边栏」，点击调用 `chrome.sidePanel.open` 在原窗口恢复侧栏并关闭 popup；`MessagesSquare` / `Bot` / `Settings` 三个 icon 按钮对应 `sessions | agent | settings`，按钮组在窄列内垂直居中（`flex-col items-center justify-center`），不贴顶；`activeTab` 持久化到状态（默认 `sessions`），旧状态无该字段时回落 `sessions`。active 态不再画左侧装饰条，只使用主题强调色 icon + `bg-[var(--hover-strong)]` 灰色圆角矩形；有可用更新时在设置按钮右上角画提示圆点，`IconButton` 的 `tooltip` 用现有 `updateDialogTitle`（「发现新版本」/「Update available」），`aria-label` 保留设置语义并带更新提示；App 持有瞬态 `sessionsUnseen`：`turn.end` 正常结束一个运行中的会话且 `activeTabRef.current !== "sessions"` 时置为 true（`interrupted` 的顶替轮次不算），`activeTab` 切到 `sessions` 时清除；NavRail 在 `sessions` 入口按该标记渲染同款右上角圆点（`data-nav-dot="sessions"`），进入会话页后消失；`NavRail` 的 icon 按钮统一传 `side="left"`，`IconButton.placeTooltip` 扩展 left/right 分支：tooltip 放按钮左侧并垂直居中，自动夹紧视口并在左侧空间不足时翻到右侧；顶栏移除原 `updateButton`，`release.check` 自动/手动弹窗逻辑不变。
- **Header**：按 `activeTab` 显示当前会话标题或 `navAgent` / `drawerTabSettings` 标题与对应 icon（无底边分隔线，去掉 `border-b`）；标题区域在 header 中间居中（`min-w-0` + `truncate`，左右留安全 padding）。保留右侧 status chip、错误文案与重试按钮。会话 tab 的抽屉模式切换按钮移到顶部左侧列（与标题分隔，避免长标题贴到按钮）；按钮是 `IconButton` 的无边框纯 icon 圆钮（`h-7 w-7 rounded-full`、无 border、hover 浅底，常驻态 `bg-[var(--hover)] text-[var(--brass)]`，与输入框底部功能按钮一致）；图标使用内联 VS Code Codicon `layout-sidebar-right` / `layout-sidebar-right-off` SVG，并水平镜像（`transform: scaleX(-1)`），让填充侧栏落在左侧以匹配左停靠的会话抽屉；`aria-pressed` 表示常驻（常驻态填充左栏图标，自动收起态空心双栏图标）：点击在 `drawerPinned` 与自动收起之间切换；其他 tab 不渲染该按钮。中文 tooltip 文案：未常驻（`pinSessions`）为「列表常驻」，已常驻（`autoHideSessions`）为「自动收起」；英文保持 `Pin sidebar` / `Auto-hide`。
- **会话抽屉状态**：`drawerPinned`（常驻）与 `drawerWidth` 持久化；`drawerOpen` 自动收起浮层状态仅内存态。状态 schema 读取 `drawerPinned ?? sessionsOpen === true`，写回 `drawerPinned`，新用户默认自动收起；`clampSessionDrawerWidth` 保持宽度约束，浮层额外用 `max-w-[calc(100%-16px)]` 防遮满整个内容区。切到非会话 tab 时关闭浮层。
- **自动收起交互**：会话内容容器 `relative`，左边缘渲染贴边纯 icon 按钮（Lucide `ChevronRight`，按钮尺寸即贴边手柄 `h-16 w-4`、垂直居中，初始可见）。hover 唤出区只绑在该按钮本身的 mouseenter（`onPointerEnter`）上，整条左边缘不再有全高热区，也不绑定 click；按钮的无障碍焦点触发可保留（`onFocus`），抽屉 `drawerOverlayOpen` 变 true 后按钮立即隐藏。抽屉根节点 `onPointerEnter` 保持展开并取消关闭定时器、`onPointerLeave` 延迟 300ms（`DRAWER_CLOSE_DELAY_MS = 300`）收起，期间重新进入可取消；另在 overlay 展开时监听 `window pointermove` 做边界兜底（指针在 root 外且超出右侧 4px 悬停扩展区才视为离开、回到 root 或扩展区内即取消），保证刚打开尚未触发抽屉 `pointerenter` 就快速移开也能可靠启动收起；Esc 收起。确认删除 popover、重命名编辑或拖拽宽度期间通过 interaction hold 暂停收起，结束后若指针不在抽屉内再触发收起。浮层使用 `fixed inset-y-0 left-0` 占满视口全高（`max-w-[calc(100%-60px)]` 避开右侧导航栏并留 16px），`.cs-drawer-overlay` 顶部 `3rem` 透明（`padding-top:3rem` + 透明到 `--surface` 的渐变）露出标题栏，使鼠标在顶部透明桥接区活动时仍落在抽屉 `getBoundingClientRect()` 内、`pointermove` / `onPointerLeave` 都判定为 inside 而不触发自动收起；`.cs-drawer-overlay::after` 另在右缘外扩 4px 透明悬停区（`right: -4px; width: 4px`），`onPointerLeave` 与 `window pointermove` 的 inside 判定同时把 `rect.right` 放宽 4px（`OVERLAY_HOVER_RIGHT_BLEED = 4`），鼠标稍微移出抽屉右缘不超过 4px 时不触发收起，方便抓取右缘拖拽手柄；`Header` 的 `z-40` 高于浮层抽屉 `z-30`，常驻态切换按钮保持可点；浮层用 `-translate-x-full opacity-0` ↔ `translate-x-0 opacity-100` 过渡并设 `aria-hidden` / `inert`，避免隐藏时被 Tab 聚焦；Tailwind v4 的 `translate-x-*` 写的是 CSS `translate` 属性，因此过渡属性必须包含 `translate` 而非只写 `transform`；统一用 300ms ease-out 平移（无弹性阻尼、无回弹 overshoot：translate 从 -100% 单调趋近 0，不回弹到正值，展开过程中抽屉左缘不会越过视口左侧留出空隙），opacity 同步 300ms ease-out。常驻模式抽屉位于聊天列左侧同一 flex row 占位，不覆盖内容；常驻/自动收起共用同一个 `SessionDrawer` 实例（`variant` 随 `drawerPinned` 切换、`open` 随 `drawerPinned || drawerOverlayOpen`），使切换常驻态也能沿同一 `translate` 过渡平滑展开/收起。非暂驻态下 `switchSession(id)` 先判断 `id !== selectedIdRef.current`（准确识别真正切换，重复点当前会话不触发），确认切换后调用 `closeSessionDrawer()` 自动收起；常驻态不收起。右缘拖拽手柄的宽度增量改为 `clientX - startX`，键盘左右方向同步按左侧布局反转。拖拽性能：`SessionDrawer` 维护 `dragRef`（`startX` / `startWidth` / `latestWidth` / `frame` / `pointerId` / `handle`），`pointermove` 只做 clamp 与一次 `requestAnimationFrame` 合并写入（直接改 `aside.style.width` 与分隔条 `aria-valuenow`），拖拽期间不调用 `onWidth`、不 setState 父组件，避免每个指针事件触发整个 App / 会话树重渲染；松手 / `pointercancel` / `blur` 时取消挂起帧、应用最后宽度并调用一次 `onWidth(latestWidth)` 提交持久化。组件渲染宽度取 `dragRef.current?.latestWidth ?? width`，这样拖拽中即使父级因流式消息等重渲染，React 也不会把 DOM 宽度写回拖拽前的 prop。`App` 传入的 `onWidth` 用 `useCallback` 稳定，拖拽监听 effect 通过 `onWidthRef` 只注册一次（不再因父级重渲染反复解绑/绑定 window 监听），并按 `pointerId` 忽略其它指针；卸载时取消 rAF 并清理 body cursor / user-select。`interactionHold` 与 overlay 的 `window pointermove` 兜底同时检查 `dragRef.current`，拖拽中不触发离开收起。抽屉内部删除 `sessions/settings` tab。
- **会话页面保活**：`ChatPane` / `AgentSetup` 所在的会话内容在切换 tab 时用 `hidden` 类保持挂载（不卸载），确保草稿、滚动和运行中状态不丢失；Agent / 设置页面在对应 tab 才挂载。`mainColumnRef` 留在聊天内容列，使输入框的窄宽响应式阈值仍按聊天区宽度计算。`App` 把全部 tab 的主内容统一包在 `.cs-main-pane` flex 列里：`margin: 0 0 4px 4px`（上/右 0、左/下 4px），`border-radius: 5px`，`background: var(--content-surface)`，并用 `::after` 覆盖层设置 `box-shadow: inset 0 0 0 0.5px var(--line)`（`pointer-events: none`、`border-radius: inherit`），确保 0.5px 描边不被子元素渐变/遮罩盖住且跟随圆角；会话抽屉仍在该面板之外。会话 tab 且 `drawerPinned` 为真时给面板加 `data-drawer-pinned="true"`（CSS `margin-left: 0`），`.cs-main-pane` 使用 `transition: margin-left 300ms ease-out`，与会话抽屉 300ms ease-out 的弹出/收起时长一致。
- **消息宽度约束**：`.cs-thread` 设置 `overflow-x: hidden` 且消息主体/气泡/文本包裹层补齐 `min-w-0 max-w-full`；`.markdown` 设 `min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word`，inline `code` 与链接允许任意断行，`pre code` 用 `white-space: pre-wrap` 保留换行同时强制断行；表格 `.cs-md-table` 与 Mermaid 容器限制在 `max-width: 100%` 内各自横向滚动，图片 `max-width: 100%`，避免外层会话容器被撑出横向滚动条。`.cs-thread` 与底部输入区外框使用 `px-6`（24px）左右留白，覆盖左侧 20px 热区/贴边按钮宽度并留出安全间距，同时避免右侧正文贴边。
- **消息宽度与滚动条**：`ChatPane` 用 `cs-thread-viewport relative flex min-h-0 flex-1` 包裹消息滚动区并渲染 `OverlayScrollbar`（`components/OverlayScrollbar.tsx`）与 `ThreadNav`；`.cs-thread-viewport::before/::after` 为上下各 36px 的渐变遮罩（`pointer-events: none`、`z-index: 5`、默认 `opacity: 0`；多段缓动曲线：边沿不透明 → 38% 约 82% → 70% 约 34% → 末端透明；顶部与底部都用 `var(--content-surface)` 匹配主内容区底色）；`OverlayScrollbar` 计算滚动状态后写入容器的 `data-fade-top` / `data-fade-bottom`（`column-reverse` 下 `scrollTop=0` 为底部：`|scrollTop|<=2` 底部无遮罩、`scrollTop<=-max+2` 顶部无遮罩；不可滚动时均为 false，组件卸载时清理属性），CSS 按 `[data-fade-top="true"]` / `[data-fade-bottom="true"]` 显示对应遮罩。输入区外层去掉 `pt-2`，让消息滚动区下边沿紧贴输入框。`ChatPane` 用该 wrapper 包裹消息滚动区并渲染 `OverlayScrollbar`（`components/OverlayScrollbar.tsx`）与 `ThreadNav`；`.cs-thread` 使用 `pl-6 pr-8`（左 24px / 右 32px）留白，隐藏原生滚动条（`scrollbar-width:none` + `::-webkit-scrollbar{display:none}`）。`OverlayScrollbar` 位于容器右侧 `right-0`、`inset-y-1`、宽 8px 的绝对定位轨道，不占布局宽度；滑块宽 6px、圆角 9999px，使用 `--scrollbar-thumb`，hover 用 `--scrollbar-thumb-hover`、拖动用 `--scrollbar-thumb-active`；`data-visible`（滚动/拖动/点击）与容器 `:hover` 控制淡入淡出，停止滚动约 900ms 后移除 `data-visible` 自动隐藏，不可滚动时 `data-scrollable=false` 隐藏。组件通过 `scroll` 事件（rAF 合并）、`ResizeObserver`（scroller 与 `[data-thread-body]`）及轻量 `MutationObserver` 更新滑块高度与位置；`.cs-thread` 为 `flex-col-reverse`，进度用 `(scrollTop + maxScroll) / maxScroll`（scrollTop=0 为底部，负值为向上），拖动时按 `dy / thumbTravel * maxScroll` 修改 `scrollTop`，使用 `setPointerCapture`；点击轨道按点击位置居中跳转。`.cs-overlay-scrollbar` 的 hover 热区只在最右侧 8px，与 `right-2.5` 的 14px 宽圆点条（占 10–26px）不重叠。 统一改造后，除会话消息区外的可滚动表面也改用同一套浮层组件：`OverlayScrollbar` 的 `scrollerRef` 放宽为 `RefObject<HTMLElement | null>`（兼容 `<pre>` 等元素），新增 `OverlayScrollArea`（`relative flex flex-col` 包裹层 + `.cs-overlay-scroll-host` 内层 + 浮层滚动条，可选 `scrollerRef`）。`.cs-overlay-scroll-host` 统一隐藏原生滚动条（`scrollbar-width: none` 与 `::-webkit-scrollbar { display: none; width: 0; height: 0 }`），替代原先只作用于 `.cs-thread` 的隐藏规则；`.cs-thread` 自身也挂该类。已接入的区域包括 `ThreadNav` tooltip 列表、`SessionDrawer`、`SettingsPage`、`AgentPage`、`AtMenu`、`SlashMenu`（列表与详情）、`AgentSelect` 下拉、`ChatPane` 模型菜单、`ConfirmDialog`、`PromptDialog`（内容与 pre）、`ConfirmPopover`、`PermissionBar` 的 HITL 区、`AgentSetup` 与浏览器 `BridgeSetup`。内容级滚动区（`.cs-composer-input`、`.cs-fold-scroll`、`.cs-process-scroll`、`.cs-list-cap`、`.markdown pre`、`.cs-md-table`、`.cs-mermaid`、`.cs-selection-body`、`BridgeSetup` pre 横向滚动、VS Code `TerminalCard` 等）暂保留原生滚动条，继续走 `styles.css` 的全局透明轨道 + `installScrollbarAutoHide()` 着色与自动隐藏，避免与自定义浮层混用导致布局/类型问题。
- **会话消息导航**：`ChatPane` 用 `cs-thread-viewport relative flex min-h-0 flex-1` 包裹消息滚动区并渲染 `ThreadNav`（`components/ThreadNav.tsx`）；每条用户消息 turn 增加 `data-user-turn-id={message.id}`。只有当前会话至少包含 2 条用户消息（`hasThreadNav(messages)`）时才由 `ChatPane` 挂载 `ThreadNav`，组件内部也以 `items.length < 2` 作防御性返回，避免 0/1 轮时渲染无意义的单圆点与控制热区。`ThreadNav` 从 `messages` 派生用户消息条目（文本经 `stripEnvPrompt` + `displayMentionText` 并折叠空白，无正文时退回附件名），在右侧 `right-2.5` 的贴边热区（14px 宽；`.cs-thread-nav` 用 `px-[5px] py-[9px]`（左右 5px、上下 9px）、`border-radius: 3px`、`gap-[3px]`）内渲染 4px 圆点，落在 `pr-8` 右侧留白中不覆盖正文；活跃容器 hover / `focus-visible` 时背景显示 `--thread-nav-bg` 半透明暗色。圆点是 `<button type="button">`（`data-thread-nav-dot`），`cursor: pointer`，hover 时 `transform: scale(1.25)` 就地放大到 5px、变为 brass 强调色且不改变其他圆点布局；点击调用 `jumpTo(id)`。容器支持 `tabIndex=0` 聚焦以打开列表，保证键盘可达。滚动监听（`requestAnimationFrame` 节流）配合 `ResizeObserver` 更新 active 圆点：`atThreadBottom(scrollTop)` 时选最后一条，否则用 `thread-nav.ts` 的 `activeThreadNavId(ids, tops, scrollerTop + 24, false)` 取最后一个顶部越过阈值的用户消息。hover / focus 圆点条时打开列表，离开后 140ms 延迟关闭；hover / focus 具体圆点设置 `hoveredId`，列表对应条目显示较淡的预览选中态（非 active：`bg-[var(--hover-strong)] text-[var(--text)]`；active 仍 `bg-[var(--hover)]`）。列表作为 `inset-y-0` 外层容器（高度等于会话区域）的子元素，以 `right-full top-1/2 -translate-y-1/2 mr-2` 定位在左侧并垂直居中，固定 `w-64`，`max-h-[70%] overflow-y-auto`（百分比相对会话区域高度），条目 `truncate` 单行省略并带 `title`；`role="tooltip"`。打开或 active 变化时用 `useLayoutEffect` 找到当前项，直接调整列表滚动容器的 `scrollTop` 将其居中（不用 `scrollIntoView`，避免带动外层会话滚动）；`[open, hoveredId]` 变化时若预览条目不在列表视口内，最小调整 `list.scrollTop` 使其完整露出（预留 4px 边距）。点击条目或圆点计算目标 turn 与滚动容器 rect 的差值，用 `scroller.scrollBy({ top: delta, behavior: "smooth" })` 让目标 turn 顶部落在视口顶部 16px 处（目标高于视口时顶部对齐），并立即同步 active。Esc 或切换会话关闭列表；会话切换 / 用户消息集合变化时重算并重新订阅。
- **Agent 页面**：`AgentPage`（`components/AgentPage.tsx`）使用 Host 的 `agents` 列表与 `selectedProviderId`，卡片展示 icon/名称/command，所有卡片使用统一样式、不再为当前 Agent 添加选中高亮，也不渲染右侧「当前使用」文字或名称右侧的「当前」/ Current 标签；顶部不再渲染 `agentPageHint`，卡片不再响应点击切换。每张卡片最右侧渲染启用/禁用开关（基于 `IconButton`，`role="switch"`/`aria-checked` 与卡片 `items-center` 垂直居中），开关触发 `agent.setEnabled`；Host 在 `~/.opensider` / `~/.opensider-vscode` 的 `disabled-agents.json` 持久化禁用 id，`AgentInfo.disabled` 随 `agents` 与 `automation.state` 下发，`agent.enableResult` 回执；仅剩最后一个启用 Agent 时该启用开关走 `aria-disabled` 禁用态且 hover/focus tooltip 显示 `agentKeepOne`（「至少保留一个可用 Agent」/ "Keep at least one Agent enabled"），点击不发送请求。App 用 `agent-selection.ts` 过滤禁用 Agent，并把启用列表传给 `AgentSetup`、`ChatPane`/`AgentSelect` 与 `AutomationModal`；`autoConnectTarget` 只选启用 Agent；`agents` 更新时若当前选中/连接项被禁用则自动切到首个可用 Agent（运行中任务复用现有 `ConfirmDialog`，取消时自动重新启用原 Agent）；禁用当前 Agent 后 `AutomationModal` 会为绑定到禁用 Agent 的旧任务选择可用回落项。连接中展示现有进度条与 `cancelConnect`，错误文案展示在页面内；空列表/扫描中复用现有 setup 文案并提供重新扫描。首次未完成 onboarding 时会话 tab 仍按现有逻辑渲染只包含启用 Agent 的 `AgentSetup`。
- **设置页面**：`SettingsPage`（`components/SettingsPage.tsx`）承载原 `SessionDrawer` 中的设置内容；所有板块统一卡片样式（`rounded-xl border bg-[var(--panel)] px-3.5 py-3`）；所有可点击按钮统一带点击涟漪（常规/权限按钮用 `RippleButton`，刷新 icon 按钮用 `IconButton`）；常规操作按钮（权限申请引导、检查更新、一键卸载）共用 h-8 / rounded-md / border / 半透明 panel-2 底色 / 统一 hover；顶部刷新为 h-7 纯 icon 圆按钮（无边框、hover 底色、tooltip）；主题与语言用 `SegmentedControl`（`role='radiogroup'`，横向等宽按钮 + lucide 图标）替代 `PrefixedSelect`，外层无边框、使用 `p-1`（比原 `p-0.5` 多约 2px）并给选项容器加 `gap-1`，选项按钮统一 h-8 高度，内部 active 项不设 border，仅用 `bg-[var(--panel)]` + 投影和 inactive 区分；4 个授权按钮按权限区块方案用小一号的 h-7 纯色反差不带边框按钮；保留 `SystemPermissionsPanel`（进入页面、locale 变化、窗口 focus/visibility 恢复及需要授权期间静默轮询刷新）与版本信息；版本区内「检查更新」/「一键卸载」用两列同一行布局，窄宽仍保持并排；保留 `checkState` 的 checking/current/failed 反馈与卸载模态窗入口。
- **测试/验证**：新增纯状态迁移/宽度 clamping 测试（如有必要）、组件行为检查；更新 headless UI 验证脚本的导航与 settings 入口选择器，验证左侧三 icon、会话抽屉 hover/常驻切换、Agent active 切换确认、设置页横向按钮组与更新徽标。

## UI

- **Markdown 渲染**：渲染器仍是 `react-markdown` + `remark-gfm`（生态标准，链接接管 / 表格横向滚动 / mermaid 围栏都挂在同一处）。`Markdown` 组件有一个 `variant`：默认 `chat`，样式完全沿用原来的紧凑规则（标题与正文同号、不加 `prose`，消息列表、计划卡、划词结果的观感不变）；只有产物预览页传 `variant="doc"`（`ArtifactPreview`），这时容器额外带 `prose md-doc`，由 Tailwind 官方的 `@tailwindcss/typography` 提供文档节奏——`@plugin` 构建期出 CSS、无运行时代码；`.md-doc` 里把 `--tw-prose-*` 全接到本项目主题变量，再覆盖出标题阶梯（h1 24px 带 `var(--line)` 细线、h2 18.5、h3 16、h4 14.5，h5/h6 为小号大写）与引用、分隔线、列表间距，并关掉 Typography 给行内代码加的反引号伪元素。`remark-gfm` 传 `{ singleTilde: false }`（两种 variant 共用）：GFM 规范只认 `~~`，而 micromark 默认把单个 `~` 也当删除线，会把「约 2~3 个工作日 … 再 2~3 个工作日」整段划掉。端到端：聊天侧断言在 `scripts/verify-markdown-typo.mjs`（单个 `~` 原样、`~~` 仍生效、聊天仍是紧凑样式），预览侧断言在 `scripts/verify-artifact-preview.mjs`（标题阶梯、细线、引用竖线、无代码反引号）。
- Agent 回复链接：`Markdown` 自定义 `a`，一律 `preventDefault`（侧栏是扩展页，默认点击会把面板自己导航走）。解析 `href`（相对地址相对当前页），只放行 `http(s)`。把主机名小写、去掉末尾 `.`、剥一层前导 `www.` 后和当前标签 `page.url` 比；相同且 `page.tabId` 仍在则 `chrome.tabs.update`，否则 `chrome.tabs.create`。`www.example.com` 与 `example.com` 算同域，`docs.example.com` 与 `example.com` 不算。侧栏已有 `tabs` 权限，不经 Host。计划条里的 Markdown 同一套逻辑。
- 聊天：`ChatPane` 由当前会话的 `messages` / `isRunning` 驱动；消息列表滚动容器 `flex-col-reverse` + 内层正序消息（工业界贴底：`scrollTop === 0` 就是底部，流式长高不必每帧 `scrollTo`；用户上翻后 `scrollTop` 变负，不再被新内容拽走；只有他滚回精确底部才恢复跟随，见下「不预留高度」一节）。`column-reverse` 会把唯一子项吸在底：在消息块**之前**插一个 `flex-1 min-h-0` 占位（DOM 里先写占位、后写消息，视觉上占位在下、消息在上），内容不够高时把第一条顶到消息区顶部；撑满后占位收成 0，恢复贴底滚动。「回到底部」不读 `scrollTop` 正负（`col-reverse` 贴底是 0、上翻变负、外滚变正，经过 0 会先显后隐再显）。消息列末尾放 1px sentinel，`IntersectionObserver` 以 `.cs-thread` 为 root、`rootMargin` 底部扩 96px：相交则贴底附近，不相交才稳定显示按钮。离开底部才在输入区上方绝对定位一层 `ArrowDown` 圆钮（约 39px，原 56 的 0.7）：外包一层 `absolute inset-x-0 bottom-full` 居中，避免 `IconButton` 自带的 `relative` 把 `absolute` 顶掉、占满一行。半透明 `--panel` 底、轻投影，hover 提高不透明度，沿用 `IconButton` 涟漪。用户气泡 `w-fit max-w-[80%] ml-auto`，相对消息列表内容区收缩；工具调用和思考不再用带边框的 `details` 卡片，与过程收起同一套 `TextFold`：灰字 + 可选 lucide 图标（`text-[var(--muted)]`）+ 紧挨着的箭头。点开后 `FadeScroll` 用 `max-height` 限高、内容不够则贴内容（过程区 `max-h-[min(36vh,16rem)]`，工具 / 思考 `max-height: 5lh`，约 5 行 11px 灰字），`mix-blend-mode` 上下遮罩。`flex-col-reverse` 下展开用 `scrollTop` 把灰字钉住。markdown 仍是现有组件。`Markdown` 对 ` ```mermaid ` 围栏走自研 `flowchart-svg`：只认 `flowchart`/`graph`（含 TD/TB/BT/LR/RL），`@dagrejs/dagre` 算坐标，同步吐出带 CSS 变量的 SVG（`text` 节点、无 `foreignObject`、不往 `document` 插临时节点）。其它图种或解析失败仍走 `pre > code`。Tailwind preflight 会把 `table` 边框清掉，所以 GFM 表外包 `.cs-md-table`（`overflow-x: auto`），`th`/`td` 用 `color-mix(text 22%, line)` 画 1px 边框（浅色下纯 `--line` 几乎看不见）。`ChatPane` 把消息列抽成 `memo` 的 `MessageThread`，`draft` 只活在输入区，打字不重绘历史消息。`body` 仍 `overflow: hidden`。进行中不再在消息底插「Agent is working」转圈，只靠 `.cs-composer.is-running` 描边。权限 / 提问 / 计划走 `PermissionBar`，作为 `hitl` 插在消息列表和输入框之间（不在输入框下面）；正文 `max-height: 9.5lh` 可滚，按钮露在外面。`TodoList` 同样插在输入框上方（`hitl` 之上）：标题「Todo List - done/total」，整行切换折叠，右侧 `ChevronRight` / `ChevronDown`；完成项右侧 `CircleCheck`（`--ok`）。用 `id+content` 签名检测新规划，变化则 `open=true`，只改 status 不弹开。输入区：可选附件芯片 → `ComposerEditor` contenteditable（默认 `2lh + padding`，封顶 `10lh + padding` 后滚动；`@` 芯片 `height: 1lh`、`max-width: 200px`、与文字混排）→ 第二行 `flex min-w-0`：左簇 `flex-1 min-w-0`（Lucide `Paperclip` / `MousePointer2` / `AtSign` 三钮 `gap-0 shrink-0`，与后面两个下拉以及两个下拉彼此之间都是 `gap-1`）+ 会话模式 / 权限两个下拉（内边距一律对称 `px-2`，不做内侧收窄）+ 会话模式（`AgentModeSelect`：`shrink min-w-0 max-w-full`——**不要**给最小宽度，否则内容比它窄时钮内会多出一段空白、看起来像两个钮之间还有间距；位置在权限下拉**左侧**，两者与图标钮共用 `gap-1` 的间距节奏，内边距对称 `px-2`）+ 权限模式（`ModeSelect`：同样 `shrink min-w-[5rem] max-w-full`，`Shield` 默认权限 / `FolderPen` 允许文件修改 / `Zap` 允许工具调用 / `Unlock` 允许一切；触发钮单行 `whitespace-nowrap`，文案 `truncate`，`title` 仍是全名；菜单项含灰色解释且不省略，`agentMode` 写入 storage）+ 右簇 `min-w-0 shrink`：模型下拉（仅 `ready` 且列表非空；外壳 `min-w-0 max-w-[9.5rem]`，**`≤396px` 时上限改成 `MODEL_NARROW_MAX_PX = 80`（px 常量，不走 Tailwind 类，保证数值只有一个来源）**，触发钮同样单行 `truncate`；顶部固定筛选框，打开即聚焦，不区分大小写过滤已加载列表；上下键循环高亮并滚入视口，回车切换）+ 思考档位 pill（`AgentOptionSelect`，紧跟模型下拉右侧，仅当引擎广告了 `thought_level`；名称用引擎原名、值名也用引擎给的）+ `Send` 小飞机 / 停止（14px，`shrink-0`，与顶栏 icon 同大；hover 半透明白圆）。进行中多出停止钮时先挤权限文案；权限触达 5rem 后才 `shrink` 模型钮。`AtMenu` 两 tab（当前打开的标签 / 最近 20 条附件），点选项插入芯片；用户气泡 `UserRichText` 按同一 token 渲芯片。`isRunning` 时 `.cs-composer` 用 `@property --cs-spin`：圆锥渐变经 mask 只画 1px 描边，opacity 淡入铺满 360°，再 4s linear 转一圈；结束只淡出 opacity，sweep 保持满圈以免描边收起。未进行中且 `:focus-within` 时四边 `border-color` 都改成 `--line-focus`（深色把 `--line` 往白混约 22%，浅色往正文混约 22%），`transition` 用 160ms 不要 480ms。`prefers-reduced-motion` 时只铺满不转。工具卡片标题用 `toolTitle(locale, part)`：按 `kind` 与常见英文前缀映射到 i18n，后面的路径/查询不翻译。拾取时 `App` 全栏模糊遮罩 + 居中提示，完成或 Esc 才收。`IconButton` 的 tooltip 用 `position: fixed` 挂到 `document.body`，按锚点测量后翻边/平移，与视口保持 8px。除顶栏外，按钮统一 `hover:bg-[var(--hover)]` + CSS 涟漪（`RippleButton` / `IconButton`）。芯片统一 `max-width: 200px`（文件 / 文件夹 / 图片 / 拾取元素 / `@` 提及相同），文案 `truncate`，`title` 为完整路径、selector 或标签标题。
- 顶栏一行 `flex`：左簇是 `MessageSquare` icon + 会话标题（`min-w-0 flex-1 truncate`、`text-left`），右簇是「未就绪时的连接状态 + 更新钮 + 抽屉钮」（`shrink-0`）。标题曾经绝对居中（`TITLE_GAP` + 左右簇实测宽 + `ResizeObserver` 重算 inset），Agent 下拉搬走后左簇只剩状态，居中也就不再有任何收益，于是删掉整套测量逻辑：标题直接左对齐，状态钉在右侧，连接 / 重连都推不动标题左缘；面板再窄也只是省略标题，右侧按钮永远完整。开关灯和语言不在顶栏。`App` 仍对会话主体（不含抽屉）做 `ResizeObserver`，但只用来切输入框那几个断点（`ICON_ONLY_MAIN_PX` / `MODEL_NARROW_MAIN_PX` / `COMPOSER_ACTION_FLAT_PX`）；顶栏不再有窄栏分支，也没有 `compact` 状态。另有 `ICON_ONLY_MAIN_PX = 448`：宽度 ≤ 448 时输入栏里的会话模式与权限两个下拉就收成纯图标（**不隐藏**，tooltip 给出「名称 — 含义」）；`MODEL_NARROW_MAIN_PX = 396`：宽度 ≤ 396 时模型下拉的最大宽度收到 `MODEL_NARROW_MAX_PX = 80px`（这一行那时已挤了五个控件，模型名是唯一能让位的；1/3 约 51px 试过，太窄），**思考档位钮不跟着改版**：它跟着内容走（`w-fit`）、不设人为上限。曾经给它定过 48px 上限，实测那是自找的：≤448px 时左侧两个下拉已收成纯图标，右侧整簇只要约 150px，而容器有近 400px；48px 里再扣掉内边距 16 + 图标 14 + 间距 4，标签只剩 14px，连一个省略号都排不下，看着就是硬切。这几个阈值分开是有意的：下拉该早收，其它元素不必跟着早改版。回形针 / 拾取 / `@` 始终留着。拖 Chrome 侧栏或打开/拖宽抽屉都会改主体宽度，同一套阈值。顶栏标题只展示：标题容器 `min-w-0 flex-1 truncate` + `text-left`（不要 `w-max`：flex 项会收成 0，未命名的「新会话」就看不见）。没有铅笔、没有顶栏 `input`；改名只走 `SessionDrawer` 卡片上的 `Pencil`。标题 `truncate`，过长省略。`isPlaceholderTitle`（空 / `新会话` / `New Chat`）只在展示层换成 i18n `untitled`（中「新会话」、英「New Chat」），**不写入** `session.title`。标题不再从首条用户正文机械截取，而由 Agent 总结生成（见《会话标题（Agent 总结）》）。顶栏不再放 `MessageSquarePlus` / `History` / 开关灯 / 语言。抽屉关闭态入口是 `ChevronsLeft`，展开后换成 `ChevronsRight`。tooltip 用 i18n `expandSessions` / `collapseSessions`（中「展开」「收起」，英 Expand / Collapse）。顶栏按钮不加涟漪。
- 会话列表是右侧抽屉 `SessionDrawer`，不是遮罩模态；抽屉右缘不画常驻边框（去掉 `border-r`）；只有自动收起（`overlay`）状态下拖拽手柄 hover 或拖拽宽度时才显示 brass 竖线，常驻（`sidebar`）状态下不显示高亮线；常驻 `aside` 与拖拽手柄/高亮线使用 `z-20`（高于 `.cs-thread-viewport` 遮罩 `z-index: 5` 与自定义滚动条 `z-index: 10`），避免高亮线被会话区滚动遮罩或内容遮盖。`App` 根节点 `flex` 横排：左侧 `flex-1 min-w-0` 是顶栏 + 聊天 + 输入，右侧抽屉 `shrink-0`，打开时把主体往左挤。宽度默认 248px，左缘 6px 拖拽条 `cursor-col-resize`，`pointermove` 时 `newWidth = startWidth + (startX - clientX)`，夹在 196px 与 `min(420, viewport-220)` 之间；拖的时候同样挤压主体。`sessionsOpen` 与 `sessionDrawerWidth` 写入 `PersistedState`。抽屉顶部两个 tab（`会话` 左 `MessageSquare` / `设置` 左 `Settings`，样式对齐 `AtMenu` 顶栏：`flex` + `border-b`，选中 `bg-[var(--hover-strong)] text-[var(--text)]`，未选 `text-[var(--muted)]`）。会话 tab 自上而下：全宽筛选（中文 placeholder「输入关键字以筛选会话...」，英「Filter sessions...」，`py-3` 比原先 `py-1` 上下各多 8px）→ 全宽「新会话」`RippleButton`（Lucide `Plus` + 文案）→ 分组列表。设置 tab 两行 `PrefixedSelect`：左 Prefix `text-[var(--muted)]`（主题 / 语言），右触发钮展示当前值 + `ChevronDown`，菜单向下展开（不要 `overflow-hidden` 裁掉）。主题选项 `light` / `dark` / `system`，文案走 i18n：`themeLight` / `themeDark` / `themeSystem`（中「浅色模式」「深色模式」「跟随设备」，英 Light / Dark / Device），每项左侧 `Sun` / `Moon` / `Monitor`（触发钮也带当前项图标）；语言 `zh` / `en`，选项文案固定「简体中文」/ `English`，不走 i18n 翻译。`App` 把 `theme` / `onTheme` / `onLocale` 传给抽屉，不再传给 `Header`。`groupSessions`：有 `pinnedAt` 的进 Pinned（按 `pinnedAt` 倒序）；其余按本地零点分成 Today / Last 7 days（今天之前、零点往回 6 天）/ Older；空组不渲染。组头是全宽 `button`：左簇为标题 + 紧贴的 `ChevronDown` / `ChevronRight`（展开向下、收起向右），右簇仍是该组条数；`pt-2.5 pb-1.5`（比原先 `pt-1.5 pb-0.5` 上下各多 4px）。点整行切换 `collapsed`（按 `group.id` 记在抽屉 state，默认全开）。英文组名 `uppercase`。键盘上下键只走展开组里的会话。筛选按标题包含、组内 `updatedAt` 倒序。`ArrowUp`/`ArrowDown` 在摊平后的可见列表循环高亮并 `scrollIntoView({ block: "nearest" })`，`Enter` 切换且不关抽屉；Esc 在非输入框时收起。卡片 `py-3.5`（比原先 `py-1.5` 上下各多 8px）。第一行：左侧指示（空闲圆点 / 进行中 `.cs-braille-spin`）+ 标题 `flex-1 truncate` + hover 才 `flex` 出的 `Pin` / `Pencil` / `Trash2`（与标题 `items-center`）。未 hover 时按钮 `hidden`，标题吃满剩余宽度。点 `Trash2` 不立刻删：`ConfirmPopover` portal 到 `document.body`，无遮罩，锚在删除钮。优先下方、右对齐（抽屉在右侧），四边夹 16px，不够翻到上方或压 `max-width` / `max-height`；标题 `truncate`。Esc / 点外面取消；确认才 `onDelete`。确认中该行操作钮保持 `flex`，避免锚点随 hover 卸掉。置顶写 `pinnedAt`，取消则清掉，不改 `updatedAt`。`titleManual` 为真且标题不是占位时不再用首条消息改标题 会话列表项改为 `.cs-session-row`：选中态（`data-active`）与 hover/键盘高亮态（`data-highlighted`）的背景不再直接画在行元素上，而由行内 `::before` 伪元素绘制（`position:absolute; z-index:-1; pointer-events:none`，行设置 `isolation:isolate`，保证位于文案/操作按钮下方且不拦截事件）；背景块默认 `left/right/top/bottom:0`、`border-radius:0`，常驻抽屉（`.cs-drawer-sidebar`）下变为 `left/right:4px`、`top/bottom:2px`（相邻卡片背景块之间形成 4px 间距）、`border-radius:5px`，并以 `transition: top 300ms ease-out, right 300ms ease-out, bottom 300ms ease-out, left 300ms ease-out, border-radius 300ms ease-out` 过渡；内容保持原布局不位移；伪元素整体 `opacity: 0.8`，常驻/抽屉一致。
- 空会话：消息区垂直居中，外层 `select-none`（`user-select: none`），logo 和引导文案都不能划词选中。`<img>` 引用 `packages/extension/assets/icon.svg`（`?url` 打包），约 120×120、`opacity-30 saturate-[.2]`（`filter: saturate(20%)`，不改 SVG 源文件），装饰图 `alt=""` / `aria-hidden`；下面一行淡灰提示。不再用 Lucide `MessageSquareMore`。提示 `w-full` + `padding-inline: min(200px, max(1rem, 50% - 12rem))`：宽时两侧约 200px、一句不折；窄侧栏再收 padding 并允许换行
- 一轮开始记 `turnStartedAt`；`turn.end` / 停止 / 连接报错结束时，若末尾 assistant 的 `createdAt` 不早于开始时间，写入 `durationMs` 并持久化。`AssistantMessage`：找最后一段 `type=text`，它之前是过程。`isRunning` 且该条是最后一条时不收成耗时行：`liveVisibleParts` 把连续的 `reasoning` / `tool-call`（中间没有 `text`）收成只渲最后一条，同一行被新步骤替换。结束后默认收起过程，只留正文；用户展开耗时行时再按原顺序把每一步各占一行。耗时行、思考、工具调用共用 `TextFold`：无底透明全宽 `button`，muted 12px 文案 + 可选 kind 图标 + 紧挨着的箭头（`inline-flex`，不要 `justify-between`）。收起时 `ChevronRight` 仅该行 hover 出现（`group/fold`，避免吃到 `MessageFrame` 的 `group`）；展开后换成 `ChevronDown`。过程区走 `.cs-process-scroll`（只设 `max-height`），思考 / 工具内容走 `max-height: 5lh` 的 `.cs-fold-scroll`。线程是 `flex-col-reverse` 贴底，展开会长高把灰字顶上去：toggle 前记下 `getBoundingClientRect().top`，`useLayoutEffect` 里给 `.cs-thread` 的 `scrollTop` 加上位移，把灰字钉回原处，看起来是向下展开。滚动盒由 `FadeScroll` 包一层 `isolation: isolate`，上下各一条 `mix-blend-mode` 渐变（深色 `multiply`、浅色 `lighten`，色用 `--surface`）；`scrollTop>2` 才显示顶遮罩，距底 `>2` 才显示底遮罩。没有过程（只有正文）不渲染这一行。
- **消息列表的性能预算**（侧栏 CPU / 内存占用的几个固定来源，都是真实报过卡的痛点）：
  - Host 的 ACP 流式帧不是 React 状态边界：`App` 按本地会话收集 `update`，合并到下一帧一次更新；同一帧内的多个工具 / 思考片段按顺序应用，`usage_update` 不进入消息数组，`turn.end` 强制先结清待批增量再结束回合。
  1. 状态持久化必须节流。`sessions` 在一次流式回复里会被改几十次（每个 `agent_message_chunk` 都新建一份消息数组），早期实现是「每改一次就 `toPersistedState` 整份状态 → 写 `chrome.storage.local` → `ui.state.set` 发 Host 落盘」。那意味着 Agent 每吐一个字，主线程就要为一份几 MB 的 JSON 序列化一遍、跨进程传一遍，Host 还要 sha256 + 重写索引——是侧栏占满主线程的头号来源。现在 `App.tsx` 的持久化 effect 挂一个 `PERSIST_DEBOUNCE_MS = 500` 的合并窗口，流式期间的几十次变更合成一次写；指纹（不含 `savedAt`；消息正文逐条哈希比自己写一遍还贵，只取每条会话的条数 + 最后一条的 id 与 `durationMs`）相同就整段跳过。`pagehide` / `visibilitychange` 时补写一次，避免关面板丢掉最后 500ms 的内容。

     **2026-10-07 补强（浏览器崩溃的直接修复）**：节流还不够——只要一轮在跑，状态就会一直在变，合并窗口到点仍会写出**整份 32MB 镜像**（实测 `ui.state.set chunks=122 bytes≈32MB`，每 1.5–10 秒一次，每次都要 `chrome.storage.local` + Native Messaging 各走一遍、浏览器进程跟着搬几十 MB）。本机崩溃链：12:20:12 最后一次 32MB 推送，**12:20:14 Chrome 浏览器进程 EXC_BREAKPOINT 崩溃**（`Google Chrome-2026-10-07-122017.ips`），Host 随浏览器一起消失 56 分钟。现在的规则：
     - 指纹先算、payload 后建：`toPersistedState`（会重建全部消息与部件对象）**只在真要写的那一刻**执行，不再每次依赖变化都全量构建；
     - **一轮进行中不写正文**：`runningIds` 非空、且变的只是正文 / 会话内容时连定时器都不挂——流式期间零落盘、零镜像；**设置类**变化（权限档、模型、主题、选中会话等，单独一个设置指纹）不受这条限制：指纹一变照写，因为 SW 的借用闸门是从 `chrome.storage` 读 `agentMode` 的，用户在一轮进行中切「允许一切」必须立刻生效（`verify-tab-control.mjs` 的档位段就守这条）。回合结束（`durationMs` 落上、`runningIds` 清空）后由同一 effect 把正文一次性写出；
     - `pagehide` / `visibilitychange` 的补写保留（关面板 / 切走时兜底一次）；
     - 代价说明：浏览器在回合中途崩溃时，**这一轮的半截内容**不在镜像里（上一轮及更早都在）；这换掉了「每 2 秒 32MB」的持续压力，是崩溃修复的交换条件。
     - Host 侧 `sessions.go` 的会话体落盘用紧凑 JSON（`json.Marshal`），索引仍带缩进便于人工查看——同一份状态少写 ~30% 字节。
  2. 气泡要逐条 memo。`MessageThread` 是浅比较 memo，`messages` 每片段都是新数组，所以整列都会重渲染；候选方案「历史气泡裁掉不渲染」会丢滚动位置，不取。现在给 `MessageFrame` 与 `AssistantMessage` 加自定义比较：`AssistantMessage` 逐项比 `content` 的 text / reasoning / tool-call 字段，`MessageFrame` 比足以决定外观的那几个 prop。**回调不进比较**：调用方每次渲染都新建箭头函数（`onFork={() => …}`），比了就永远不等，反而一点都跳不过。
  3. 离屏气泡**不使用** `content-visibility`（v0.5.4 修正）。曾经用 `.cs-thread-bubble`（`content-visibility: auto` + `contain-intrinsic-size: auto 160px`）让屏外气泡只算盒子，真机逐帧实测反而制造了最典型的抖动：新增气泡挂载的那几帧里，跳过 / 恢复会用 160px 占位顶掉真实高度（面板探针日志里是一条 57px 的用户气泡 `57px -> 160px -> 57px` 来回切换），把消息区整体推动约 ±100px——与「运行中不许有东西移动」直接冲突。去掉后长会话的渲染成本由前两条（节流 + 逐条 memo）兜底。
- **「这个工具跑完了吗」不看 `status`**（v0.5.4 修）：ACP 的 `tool_call` / `tool_call_update` 里 `status` 是**可选**的，Cursor / Copilot / OpenCode 普遍只发「事件 + 结果」而不回填状态，前端那条 `status ?? "pending"` 的兜底就永远停住——于是整条过程里每个工具都在转圈，看着像「同时有十几个在跑」，而且运行结束也不会收起。判定收在 `tool-status.ts` 的 `toolFinished`：**有结果就是跑完**（`status` 只在没有结果时参与，`completed` / `failed` 都算完）。`content` 增量块（diff / terminal 文本）不算结果——那是"还在跑"。`ToolCard` 与 VS Code 侧 `TerminalCard` 都用它。

- **运行中只增高、不缩小**（v0.5.4 定稿）：一轮跑起来时，`AssistantMessage` 不再把连续的 reasoning / tool-call 收成「只显示最后一条」（旧 `liveVisibleParts`），也不在每段正文出现时把上方过程换掉（旧「正文独占屏幕」过滤）——两种做法都会在运行中途从读者眼前抽走高度，真机逐帧实测单次整体下移可达 +125px（探针日志：思考块写完时 `-DIV.cs-process` 被收起那一帧）。现在的准则是**一轮期间消息区只许变高**：已出现的思考 / 工具 / 正文全部留在原位，**工具调用开跑后整个 turn 期间保持展开**（`ToolCard` 的 `open` 直接吃 `live`，不受卡片 `status` 影响——出结果就塌高度会把用户正在读的内容往下拽），**思考块写完也保持展开**（转圈换成静态图标）。正在流式的那段思考 / 工具结果由 `pane-follow.ts` 的 `paneFollowsBottom` 贴底跟随；用户一往上滚就松开，且只有滚回**精确底部**（≤2px）才重新跟随（旧的 32px 粘性带会把用户按在带里反复回拉）。- **运行中只显示当前一步**（v0.5.4 定稿）：live 分支只渲染「全部正文 + 最后一个非正文步骤」，且最后一个步骤完成（有结果 / 被后续接替）后也立即不再渲染——**直接卸载，不保留占位**。曾经的两种替代都被否决：完成即留一行标题 = 屏幕堆墙（用户 R7/R8）；隐藏但保留高度占位 = 步骤间出现空白（用户 2026-10-06 明确不接受）。代价要说清：步骤卸载的瞬间，它上方的内容会随之落位一个步骤高度（正在输出的内容不动）；这是「不留空白」的另一面。步骤之间的空档由一行既有 waiting 文案补位。完成的步骤进行中无处可查，整轮结束才从顶部「耗时」行展开查看。滚动稳定性由 `scripts/verify-scroll-stability.mjs` 在真实面板上逐帧把关（门禁：同时可见步骤 ≤1、多个步骤在运行中出现又消失、除步骤切换帧外无可见下移、无滚动拉回、最新内容钉住底边、轮末全部折叠）。
- **消息列表不预留高度**（v0.5.4）：`flex-col-reverse` 让 `scrollTop === 0` 就是底部，而浏览器在**追加 / 删除 / 改高**行时都自己稳住 `scrollTop`（真机实测，三种操作的位移都是 0），所以流式期间任何追加都不需要任何 prop 去"钉住"高度。曾经的实现是给消息容器钉一个只升不降的 `min-height`，真机量到的后果是：**预留全部落在消息上方**，800px 的预留就是 800px 滚不过去的死空间（1201px 内容给出 1701px 的最大上滚距离，滚到最顶时屏幕上一条消息都没有），且 sentinel 被顶出视口、让"是否在底部"的几何判据持续答是，用户每上滚一格就被拽回底部。**跟随判定收紧为「精确在底部」**（`thread-follow.ts` 的 `atThreadBottom`，`|scrollTop| <= 2`）：只要用户把位置留在底部以外——哪怕只滚了几像素——就一概视为「用户在读」，新内容不得回拉，直到他自己滚回底部（或按「回到底部」钮；`stick()` 的强制跟随只服务发送 / 切会话 / 按钮这三个入口）。旧实现里「钉在上滚尽头也算跟随」的条款实测会把读到 -241px 的用户一次性拉回 0（`scrollTop` 整跳 214px），已删除。「回到底部」按钮的显隐仍以 96px（`STICKY_PX`）为界，与跟随判定无关。
- **直播舞台的最小高度**（v0.7.0 引入，后续改为单调抬升）：与上一条「消息列表不预留高度」刻意区分——预留只挂在**当前这一轮**的 assistant 气泡（首帧还没到时是紧跟用户消息的空占位块）上，不挂在消息容器上，因此不会制造容器级死空间或破坏贴底判定。基础高度仍是 `clamp(180px, 32vh, 300px)`，但运行中内容超过它后再变矮（例如思考块换成较矮的工具卡）时，舞台不能跟着缩：`useLiveStageFloor` 用 `ResizeObserver` 观察舞台根节点，把已观察到的最大高度（向上取整）写成 inline `minHeight`，只增不减；pending 占位与正式气泡各自挂载时都重新从当前高度起算，待办/引导消息不参与。轮次结束（`isRunning` 为假或该条已有 `durationMs`）时移除直播 stage 标记并在 layout 阶段清掉 inline `minHeight`，折叠成真实消息高度只发生这一次；新轮次从头计高。端到端：`scripts/verify-live-stage.mjs` 逐帧断言直播期间舞台高度不回落、轮末释放。
- **首帧前的「思考中」占位**：用户消息发出、模型第一帧正文还没到之前，舞台里先把 `[data-live-stage="pending"]` 渲染成一行 `role="status"` 的状态提示（`cs-braille-spin` 转圈 + `statusThinking`「思考中」/“Thinking…”），首帧一到就整块被正式气泡替换。它只是给等待期一个可见信号，不进持久化内容、不额外显示模型名或耗时；高度仍由 `.cs-live-stage` 的 `min-height` 兜住，所以占位换正片不会顶动上面的消息。端到端断言在 `scripts/verify-live-stage.mjs`（假 Agent 用 `FAKE_ACP_FIRST_MS` 拖住首帧）。
- Agent 回复底部 hover 才出现一行（`MessageFrame` 用 `group/msg`，避免和折叠箭头抢未命名 `group`）：左灰色「由 {name} 生成 / Generated by {name}」，右无边框 `Copy` + `GitFork` + `RefreshCw`（`justify-between`）。复制取 `lastTextIndex` 之后的 `type=text`（有过程折起时就是可见正文），先 `navigator.clipboard.writeText`，失败再临时 `textarea` + `execCommand("copy")`，不含 reasoning / tool-call。成功后 `copied`：该行强制 `opacity-100`（避免移开鼠标就看不见），icon 原地换 `Check` 并用 `--ok`，1.5s 后还原。`isRunning` 且该条是最后一条时不渲染这一行。历史轮次在会话进行中仍渲染该行：`Copy` / `GitFork` 不吃 `locked`（复制仅在无正文时 `disabled`），只有 `RefreshCw` 用 `disabled={locked}`。用户气泡 `mt-6`，其余消息 `mt-3`。用户气泡不放操作钮。模型名在本轮第一条 assistant 落盘时写入 `modelId` / `modelName`
- 视觉：窄侧栏（约 380px）、深色橄榄黑 / 浅色中性浅灰层次、深色黄铜 / 浅色钢蓝强调；图标只用 `lucide-react`
- **复制图片内容**：`src/image-clipboard.ts` 的 `writeImageToClipboard(src)` 先 `fetch` 成 blob，非 PNG 用 `createImageBitmap` + canvas 导出 PNG，再 `navigator.clipboard.write([new ClipboardItem({ "image/png": png })])`——剪贴板只吃位图，SVG 之类导出失败就让调用方提示。两处入口共用它：面板里的 `ImagePreview`（右键任意位置或 `⌘/Ctrl+C`）与产物预览页的 `ArtifactPreview`（右键图片）。提示走 `copiedReply` / `copyImageFailed` 两个既有文案，1.6s 自动消失。
- **右键菜单只有一处实现**：`components/ContextMenu.tsx`——贴光标弹出、按视口夹紧、点别处 / `Escape` / 滚动 / 缩放都关；消息气泡的「复制完整内容」与图片预览的「复制图片」都用它。
- **复制一条用户消息**（`ChatPane` 的 `copyMessage`）：右键气泡弹一个 `role="menu"` 的小层（`position: fixed`、按视口夹紧、点别处 / `Escape` / 滚动 / 缩放都关），点「复制完整内容」时把正文（`stripEnvPrompt` + `displayMentionText`，引用芯片展开成可读文本）写进系统剪贴板；带附件时再把 `{text, attachments}` 按 `encodeComposerCarry` 记进 `chrome.storage.session`，和「全选输入框复制」用同一个 carry 键与同一套匹配规则，所以粘回输入框时 `restoreCarriedAttachments` 会把附件芯片一起还原。只有附件没有正文的消息用附件名当正文，保证粘贴有可匹配的文字。
- 按钮 hover 分两套，由 `RippleButton` 的 `variant` 决定：ghost（默认，描边 / 透明底）走 `--hover` 中性半透明覆盖；primary（强调色实心：权限条「接受计划」「继续」、删除确认的确认钮等）走 `hover:bg-[color-mix(in_oklab,var(--brass)_86%,var(--text))]` + `active:` 再深一档——深色下变亮、浅色下变深，像「可选中的活动状态」，不能被读成禁用态。**不要在 primary 按钮的 className 里再写 `hover:bg-[var(--brass)]` 这类同属性工具类**：两个 hover 工具类同属 utilities 层，谁生效由 Tailwind 的生成顺序定（实测中性灰赢），这正是旧版「hover 变灰像禁用」的根源。带 `--brass` 弱底的特殊 hover（取消 / 跳过这类文字钮）用 `styles.css` 里的 `.cs-hover-brass`——它不落 `@layer`，优先级高于所有工具类，能稳定生效。主按钮点击同样走 `useRipple`（`.cs-ripple` 用 `currentColor`，在实心底上可见）。
- 字体：IBM Plex Sans / Mono（中英都不用衬线体）。Google Fonts 只拉 400/500。`html`/`body` 默认 `font-weight: 400`；`b`/`strong`/标题/`th`、Markdown 标题与表头、以及 Tailwind `font-medium`/`semibold`/`bold` 一律 500（`@theme` 把更重的 weight token 压到 500），避免浏览器 `bolder` 或 preflight 跳出 600/700。
- 工具行左侧按 ACP `kind` 换 lucide 图标：read / edit / execute / search / fetch 等，颜色跟灰字走。`pending` / `in_progress` 时只渲 `LoaderCircle`，结束后才换回 kind 图标，二者不同时出现。标题始终用 `toolLiveHeadline`：短名（`toolLabel`）+ 全角 `：` + `primaryArg`。`tool_call` / 更新时 `withPrimaryArg` 把关键参数写进 `ToolPart.primaryArg` 并落盘；hydrate 时缺了再补算。二次进会话只读已存的 `primaryArg`，不因 args 形态变化丢掉拼接。`TextFold` 一行：外层 `w-full min-w-0`，内层簇 `max-w-full` 随文案变窄；文案 `min-w-0 truncate`（不要 `flex-1`），箭头 `shrink-0` 紧贴文案，只有标题被省略时才顶到行尾。展开后的入参 / 返回走 `ToolJsonView`：字符串以 `{`/`[` 包住才 `JSON.parse`，失败则原文；对象 / 数组直接拆。最外层单 key 只渲 value；其余层每项一段 `key：value`，复合 value 先写 `key：` 再以 `padding-left: 1em` 递进。`formatScalar` / 原文把 `\n{2,}` 压成 `\n`，只空白的段不渲。不再 `JSON.stringify` 进 `pre`。

## 运行中发消息：引导（上屏等待）与队列

发出消息时 `ChatPane.submit` 只看发送模式：`queue` → 队列卡片（`queues`，跨重启持久化）；`steer` → **一律上屏**，由 `App.onSteer` 决定怎么交给 Agent。

- **能 steer**（`steerAvailableRef` 为真、`attachments.length === 0`、`wrapUserPrompt(...).skillPrefix` 为空）：直接 `sendToSession(..., { steer: true })`，Host 走 Hermes 的 `/steer`（`internal/acp` 的 `Client.Steer`，把消息作为 `session/prompt` 的 `/steer <text>` 注入当前轮）。消息同时已经写进消息列表。
- **不能 steer**：`holdSteerMessage()` 把消息以 `pending: true` 追加进会话，气泡下方渲染「等待 Agent 处理」+ 撤回按钮。它不参与轮次与直播舞台判定（`turn-stage.ts` 的 `lastSettled()` / `stageVisible()` 都跳过 `pending`），所以挂着等待时当前这一轮的舞台不会被顶掉。
- **先来后到**：`onSteer` 先用 `hasHeldMessage()` 检查这个会话还有没有没交付的消息——有的话，新消息即便能 steer 也只挂起，不许后发先至（否则「带附件的那条在等、后发的纯文本先被 Agent 执行」）。
- **「读到」的判定（`steer-boundary.ts`）**：Hermes 的 `/steer` 只是**缓冲**（源码：deliver *after the current tool batch finishes (no interrupt)*），ACP 没有「已注入」事件。所以 `prompt.steerAccepted` 只表示「已排队」：面板把它记成 armed，回答继续长在消息上面；等这次之后**第一次工具调用结束**（completed / failed）再记 boundary；boundary 之后的第一段正文才判定为「Agent 读到了」——摘掉 `awaitingSteer`，后续输出另起一段落在消息下面。没有工具调用的轮次走不到 boundary，由 `turn.end` 兜底（Hermes 会把没消费的引导留成下一轮，输出自然在下面）。这也解释了为什么不能在 ack 时就切段：那会在 Agent 还没读到时就把正在跑的回答切到消息下面，看起来就是「打断并继续」。
- **会话未绑定时的引导**：`sendToSession` 发现 `steer` 但会话还没有 `acpSessionId` 时，把消息挂成 `pending` 排队，而不是覆盖第一条消息的 `pendingRegen`（以前会把先发的那条静默丢掉）。
- **交付时机（批量）**：`turn.end` 先尝试队列（`takeFromQueue` 返回是否发了一条），队列为空时 `flushSteerHold()` 把**所有**挂着消息**按输入顺序拼成一条** prompt（正文用空行相连、附件合在一起），作为新一轮发出；`sendToSession(..., { userIds })` 复用这些已上屏的气泡，只清 `pending`，不重复追加。这与 Copilot 一致：Agent 忙完之后一次读到你排的所有消息，而不是一条一轮。
- **竞态**：宿主报 `prompt.busy` / `prompt.steerFailed` 时，`BindMeta.steer` 让 `requeueRejectedPrompt` 认出「这是 steering」——消息留在列表里、重新挂 `pending`；若那一轮已经结束就立刻 `flushSteerHold()`，绝不从列表撤掉转成队列卡。非 steering 的 prompt 被拒仍是原逻辑（撤下上屏消息、转队列）。
- **重开面板 / 重连**：`pending` 落盘在 `StoredMessage` 上；状态回到 `ready` 且该会话已绑定、又没有任务在跑时，`useEffect` 补发最老的一条。
- **撤回**：`onDeletePending` 只删 `pending` 的消息，已发出的气泡仍然走原来的「点气泡回填编辑」。
- **输出挂在谁下面（与 Copilot 一致的舞台顺序）**：`assistant-append.ts` 的 `lastAssistant()` 在找「这段输出该写进哪条回答」时，会跳过末尾 `pending` / `awaitingSteer` 的用户消息——Agent 还没读到的那条消息不该把正在跑的回答顶到它下面。注入成功时 Host 回一条 `prompt.steerAccepted`，面板才把 `awaitingSteer` 摘掉；从那一刻起的新输出才会另起一段、渲染在那条用户消息之后。已经结算（`durationMs` 有值）的回答永远不会被续写，避免「轮次结束后又长高」。`awaitingSteer` 是运行期状态，落盘时清掉（`pending` 照常持久化）。

端到端：`scripts/verify-steer-hold.mjs`（纯文本 steer 立即上屏且 trace 里是 `/steer`；带附件的那条挂「等待」、不进队列卡，本轮结束后以普通 prompt 发出且列表里只有一份）。

## 有任务在跑时切 Agent（确认弹窗）

切 Agent 会换掉本机 runtime：Host 先把旧 runtime 拆掉（`finishAllTurns()` → kill），正在跑的那几轮随即断在半路。这是**用户点一下就可能丢掉活儿**的动作，所以只在这一个入口拦一次。

- **拦的只有顶栏那一处**：`App` 的 `pickAgent(providerId)` 是 header Agent 选择器唯一的回调。目标就是当前这家（重连，例如模型掉线后重来）则直接 `requestConnect()`，不弹；否则数一下「还在跑的会话」——侧栏自己的 `runningIdsRef`（每个会话的 `isRunning` 集合），**不额外问 Host**，因为这本来就是侧栏已经知道的事实。
- **不拦自动路径**：启动时的自动连接（`autoConnectTarget()`）不是用户切换，也不能弹窗——那时用户还没表达任何意图。拦在这里会变成「一打开侧栏就弹一个框」。
- **弹窗形态**：抽了 `ModalShell`（遮罩 + `role="dialog"` 面板 + 标题栏 + Esc / 点遮罩关闭 + `stopImmediatePropagation`）出来，`PromptDialog`（更新 / 卸载）与新的 `ConfirmDialog` 共用同一套外壳——样式一致不是靠「照着再写一遍」，而是同一份组件。`ConfirmDialog` 固定「取消 + 一个动作」，取消 `autoFocus`：这是会打断任务的确认，回车不能等于「切」。
- **高危色用 `--bad`**：主题里已有语义色（浅色深红 `#b63d45` / 深色亮橙红 `#e07a5c`），文字用 `--on-brass`（它就是「饱和色上的文字」），hover 走 `color-mix(in oklab, var(--bad) 86%, var(--text))`，跟 `RippleButton` 的 primary 同一套加深逻辑。另起的 `--danger` 变量已删，避免两套语义色并存。
- **确认之后的顺序**：`finishAllTurns()` 把在跑的会话全部收尾（Host 侧 kill 旧 runtime），再 `requestConnect(新的)`。顺序反过来会让 Host 起来新 runtime 又被旧的收尾动作带掉。被 kill 的那一轮 Host 随后还会补一条 `turn.end{stopReason:"error"}` 作为兜底，侧栏按会话写回，所以「取消之后那一轮不再显示为进行中」不需要侧栏自己造状态。
- **文案单复数分开**：i18n 两条 key（`switchAgentRunningOne` / `switchAgentRunningMany`，后者带 `{n}` 占位符），不用复数规则拼接——中英都不需要「1 tasks」。
- **验证**：`scripts/verify-agent-switch-guard.mjs`（12 项）跑真 Chromium + 假 Agent：有任务在跑 → 弹窗、文案数量正确、按钮与高危色就位；取消 → Host 侧没有新 runtime、弹窗收起；确认 → Host 起了新 runtime、那一轮不再显示为进行中；没有任务在跑 → 不弹、直接切。

## 连接未就绪时的发送（草稿按住，就绪后补发）

面板在 `connecting` / `starting` 时输入框就已经可以打字了，而 `sendToSession` 要 `status === "ready"` 才发得出去。旧代码的写法是「先把用户气泡上屏，发现没就绪就报 `offlineSend` 并停在那里」——消息看着发出去了，prompt 却没有会话可发，等 Host 连上也不会补发，用户看到的就是「消息被吞了」。

- **拦在输入区，不在发送函数里**：`ChatPane.submit()` 在 `!hostReady` 时先把这次发送记下来（`heldSubmitRef`）并**直接 return，不清草稿、不上屏**，`hostReady` 翻真后由 effect 补跑一次同一个 `submit()`。这样「按住」的是一份草稿，不是一条半成品消息：连接失败、用户切走、面板关掉，都只是草稿还在，没有需要回收的幽灵气泡。
- **为什么不用「连接中禁用发送」**：禁用后回车一点反应都没有，用户会以为键盘坏了；草稿留着则什么都没丢，就绪后自动发出，也省掉一句解释为什么要等的文案。
- **为什么不上屏再补发**：上屏意味着得把这条挂在某个会话上并自己维护「还没发出去」的状态，而 App 里 `status !== "ready"` 的分支会 `bindRegistry` / `pendingRegen` 全清（那本来就是「连接没成就没有回执」的正确处理），补发路径要额外绕开这些清理，投入与收益不成比例。
- **真实离线也是按住，不是报错**：`status` 落在 `error`（连接失败、用户准备重连）时草稿同样留在输入框，重连成功即自动发出——连接本身的错误已经由错误条告知，再叠一句「离线发送」只会让人以为草稿也废了（与旧行为不同，旧行为是报错+丢消息）。`missing`（桥接没装）整块换成引导页，输入区不渲染，轮不到这条。真正无法「按住」的是历史消息上的入口（重新生成 / 重跑），它们仍走 `offlineSend`。
- **验证**：`scripts/verify-held-send.mjs`（9 项）在 runtime 还没就绪时就发消息——草稿必须还在、不能出现离线发送的报错、也不能已经上屏；Host 报 ready 之后那条 prompt 必须真的到达假 Agent（trace 里有且只有一条 `prompt`，内容就是草稿），随后正常流式出正文，草稿被消费掉。

## 品牌图标

- 源文件 `packages/extension/assets/icon.svg` 由 `scripts/generate_icon.py` 生成，勿手改：Cursor 官方 CUBE_2D 六边形路径做 clipPath 外轮廓；镂空为圆角等腰三角形（`TRI_VERTICES` + `CORNER_R`，经 `ARROW_SCALE`=√3/2 缩放、净逆时针 90° 旋转）；360 个 1° 扇形逼近 conic 渐变，红→黄→绿顺时针风车、交界 40° smoothstep 平滑过渡，整体 `GRADIENT_ROTATE_DEG`=30° 顺时针旋转。空会话占位图直接引用这份 SVG，不另做淡色线稿
- PNG 用 `rsvg-convert` 从 SVG 导出（16/32/48/128，保留透明），放 `packages/extension/public/icons/`，crxjs 构建时拷到 `dist/icons/`
- manifest 的 `icons` 与 `action.default_icon` 都指向这四张图

### README Banner

- 成片 `docs/banner.svg`，由 `scripts/generate_banner.py` 生成（勿手改）。画布 **1600×488**，README 里靠容器宽度缩放
- 图上不画分区标签（原 BROWSER / LOCAL AGENTS 已去掉）：少一行文字就能把画布从 520 收到 488，上下留白（56）与左右一致。除背景以外的内容整体包在 `<g transform="translate(0 CONTENT_DY)">` 里上移（`CONTENT_DY = -20`），改版式时只动这一个数，不用逐个改坐标
- 只有一份自包含矢量：不引外链图片、不嵌位图、不依赖字体文件。README 只给 `<img>`，外部引用在 `img` 上下文里根本不加载；位图在高 DPI 下糊。文字用 `IBM Plex Sans` → 系统无衬线兜底，不转路径（转路径要打包字体，收益只在字体缺省时的度量差异，且中文字重不可控）
- 中段图标不复制几何：`generate_banner.py` 直接 `import generate_icon`，复用同一套 `color_at` conic 算法、立方体 clipPath 与扇形半径，只把扇形步长从 1° 放到 2°（banner 里图标约 164px，1° 与 2° 肉眼无差，文件小一半）。侧栏面板顶栏那颗小图标走同一个 `icon_group()`，只把步长再放到 6°（20px 下多边形数量比像素还多没意义）
- 五家 Agent 的标记用**各品牌官方矢量**，上游文件整份存 `scripts/brand/`，`generate_banner.py` 生成时按 `fill` 认出要哪几条 `<path>` 再套自己的变换与填充色——不手工抄 path（抄 2400 字符必错），也不改上游形状。取法与来源：
  | 标记 | 上游文件 | 取哪条 path | 填色 |
  |---|---|---|---|
  | Claude Code | `claude-code.svg`（Claude Code 官方文档站 `docs.claude.com` 的 logo/light） | `fill="#D97757"` 那条（星标；同文件其余 path 是 "Claude Code" 字标，不用） | 保留官方橙 `#D97757` |
  | Codex | `codex.svg`（LobeHub icons 的 `codex-color.svg`，MIT 汇集；商标归 OpenAI） | 渐变填充那条 path（云形 + 终端提示符），丢掉白色圆角底板；渐变本身从上游 `<linearGradient>` 搬进 defs（只换 id 为 `codex-mark`） | 保留官方蓝紫渐变 |
  | GitHub Copilot | `github-copilot.svg`（GitHub 官方 Octicons `copilot-24`，MIT） | 全部（头部轮廓 + 两只眼） | 主题前景色 |
  | OpenCode | `opencode.svg`（opencode 仓库 `packages/ui/src/assets/favicon/favicon-v3.svg`） | 两条（外框 + 内方块），丢掉深色底板 `<rect>` | 外框前景色、内方块次要色 |
  | Cursor | `cursor.svg`（cursor.com 官方 favicon） | `fill="#edecec"` 那条立方体，丢掉圆角底板与描边层 | 主题前景色 |

- GitHub Copilot 保持**官方单色标**。GitHub 的 logo 包（`brand.github.com` 的 `GitHub_Logos.zip`）只给黑白两版，官方品牌站也写明 Copilot 主题色是「黑或白为主 + 少量绿 / 紫点缀」；唯一的官方彩色版只存在于它的 App 图标里（蓝色渐变瓦片 + 白护目镜，取自官方仓库 `github/CopilotForXcode` 的 AppIcon）。那种「瓦片 + 小护目镜」缩小到 banner 的 26px 后护目镜只剩几像素，辨识度反而不如单色标（试过一版，见 `2745a7e`，随后回退）——所以这里仍用单色标 + 主题前景色
- 各标记不按 viewBox 直接缩放，而是按**实测 bbox** 归一。bbox 是离线用 M/L/H/V/C/Z 解析器量的（Octicon 全是小写相对曲线，只做 min/max 会错位），数字作为常量留在脚本里，并用 OpenCode / Cursor 上游自带坐标交叉验证过——不在运行时猜
- 标记的变换必须把 **bbox 中心**对到卡片中线：`translate(cx,cy) scale(s) translate(-(bx+w/2),-(by+h/2))`。早先写成对齐 bbox 左上角，标记整体下沉半个身高、跟名字错位，右边距也被吃掉。尺寸：标记目标高 34、标记列宽 40、列距卡片左边 22、名字距列 16——四个名字靠固定列宽左对齐，不跟各自标记的实际宽度跑
- 右段是**一个**圆角容器（`PANEL_X 1192` / `PANEL_W 348` / `PANEL_H 376` / `rx 20`，与左侧浏览器窗口等高、上下边缘对齐），内部 5 行 Agent（行高 54，行间一条细线，**不画每行的圆角矩形**），末行再留 44 高给「三颗点 + `and more local agents`」提示——一行一卡片的写法既占地方，也说不清「支持的不止这些」。容器宽 348、右边缘离画布 60（与左边缘 56 呼应）：按最长名字实测宽度定，不留大片虚空。名字字号 24、`CLI` 后缀用 `<tspan dx>` + 次要色，**不另设 font-size**（继承品牌名的字号，改 `.chipname` 不会脱节）——改文案或字号后要在浏览器里量一次 `getBBox()` 复核，别让文字压到容器右边
- 标记尺寸：目标高 **26**（比早先的 34 小，一行 54 放得下）、标记列宽 34、列距容器左边 24、名字距列 14；五个名字靠固定列宽左对齐，不跟各自标记的实际宽度跑
- 商标：这四份素材的版权与商标归各品牌，仓库内保留只为说明可连接的 Agent，不表示背书；README 正文也不要写合作口径。素材整份入库（而非只存抽出的 path）是为了来源可核对——想验证可以直接 diff 上游 URL
- README 用法：`<div align="center">` 里放 `<img alt="OpenSider" src="./docs/banner.svg">`，**不写 width/height**（靠正文栏宽度缩放，SVG 自带 1600×488 保证比例），slogan 作为图下方居中的 `<p>`，再下一行是居中的徽标行（release 版本 + license，两个 `<a><img></a>` 并排在同一个 `<p>` 里，天然一行；shields.io 图片必须在仓库自己的 README 里，不要引到侧栏或文档其它位置）；原来那颗 96px 的 `docs/logo.svg` 与 `<h1>` 一并撤掉。中文版与英文版共用这一张图——图里只有产品名、五家英文名与末行那句英文提示，没有中文字，也没有分区标签，所以不需要出两张
- 双主题在 SVG 内部用 CSS 变量 + `@media (prefers-color-scheme: dark)` 切换。GitHub 不会把页面主题告诉 `<img>`，也没有 `#gh-dark-mode-only` 这种片段可用，只能跟系统；两套调色板都按可读对比度给，不依赖背景色
- 连接关系用视觉表达：左右各一条基线与一条 `.flow` 覆盖线，靠 `stroke-dasharray` + `stroke-linecap: round` 得到流动光点，动画只改 `stroke-dashoffset`；`prefers-reduced-motion: reduce` 下关掉动画，静态圆点仍在，**语义不依赖动画**

## 仓库结构

```
AGENTS.md           仓库根开发协作约定。不是 ~/.opensider/workspace/AGENTS.md（Host 写入的页面协议）
README.md           面向使用者的产品页（英文，仓库默认）：英文 slogan + 扩展介绍（CLI 顺序 Claude Code / Codex / OpenCode / Cursor）+ 7 条要点（与中文版同一组、同序）、演示、一步安装提示词（不写开发搭建，不单独开适用场景）
README_ZH.md        README 的中文版；顶部与英文版各放一行居中 `中文 | English` 切换，只非当前语言那侧带链接
docs/REQUIREMENTS.md  需求：做什么、为什么
docs/TECH_DESIGN.md   本文件：怎么做、为什么选这个方案
docs/DEVELOPMENT.md   开发构建、Host 注册、工作区、打 extension.zip、tag 发 Release
docs/logo.svg         品牌图标单图（512，源自 generate_icon；README 顶部已改用 banner，此文件保留备用）
docs/banner.svg       README banner 概念图（由 scripts/generate_banner.py 生成）
docs/readme/          README 演示截图（`scripts/shots.mjs` 从 promo 页面截静帧，`{en,zh}/`）
docs/promo/           README 宣传视频（`scripts/promo.mjs` 渲染，`{en,zh}/opensider-promo.mp4` + `preview.gif`）
cmd/opensider       唯一 Go 入口（host / install / pick）
internal/           Host / install / pick / ACP
packages/shared     扩展 ↔ Host 消息类型（TS）
packages/extension  Chrome MV3（background / content / sidepanel）
skills/opensider     skill：安装 / 更新 / 卸载 / 体检（提示词指向它，agent 用 GitHub CDN 并发拉）
scripts/brand/      五家 Agent 的官方矢量素材原文件（只给 banner 生成脚本读，见「README Banner」）
scripts/pack-extension.mjs  把 dist 打成 extension.zip（用构建产物 manifest 的 key 校验未打包 ID）
.github/workflows   tag 发 Release
```

pnpm workspace 只编扩展。Host 用 Go。扩展用 Vite + `@crxjs/vite-plugin` 打包。README 只写使用者安装/使用，不含开发搭建；开发者看 `docs/DEVELOPMENT.md`（含 `pnpm install-host`、加载 `packages/extension/dist`）。

## 演示录制

产品侧栏 = Chrome **Side Panel**（manifest `side_panel` + `sidePanel` 权限 + `openPanelOnActionClick`），不是 `default_popup`。README「演示」只写视频在演示什么：OpenSider 会话里让 Agent 提炼网页信息、生成资讯榜单并在浏览器打开。不要把分辨率、加速、IME 等录制规格写进 README。

### 宣传视频

`scripts/promo.mjs` 起 Vite（复用 `vite.shots.config.ts`，root 为 `src/sidepanel`），打开 `promo.html?lang=en|zh`。`promo.tsx` 把整段视频写成「时间 → 画面」的纯函数：页面暴露 `window.__promoSeek(t)`，脚本按 30fps 逐帧 seek + 截图，所以成片与机器快慢无关、可复现。侧栏部分直接渲染真实的 `ChatPane` / 工具卡片，与产品外观一致。

光标、选区环、划词工具条的位置不写死：场景给目标元素标 `data-a`，`useAnchors` 在每次渲染的 layout effect 里量出相对页面区域的矩形。中英文布局不同，写死坐标必然错位；量取在 `flushSync` 内同步完成，所以逐帧截图拿到的一定是贴合后的画面。

背景音乐由 `scripts/promo-music.py`（numpy + scipy）按同一时间轴合成：120 BPM，段落切换点与场景切换对齐，属原创、无版权问题。ffmpeg 合成 H.264 + AAC 的 MP4（`+faststart`），再从中段截几秒用 palettegen / paletteuse 出 GIF 预览。

为什么 README 用 GIF 链 MP4：GitHub 的 Markdown 只对 `user-attachments` 上传地址内联播放 `<video>`；指向仓库文件、raw、jsDelivr、Release 资产的 `<video>` 都会被过滤成空白。上传地址需要网页登录手动拖拽，不适合脚本化，故用 GIF 预览 + 点击打开仓库内 MP4（GitHub 文件页可直接播放）。

## 发布与 skill 安装

用户侧不克隆仓库，也没有任何本地构建入口：安装 / 更新 / 卸载由「**一段提示词 + 仓库里的 skill**」完成——用户把提示词发给自己在用的本机 AI Agent（Claude Code / Copilot CLI / Cursor / Codex 等），Agent 按 skill 分步执行、每步验证、失败给可执行的修复动作。仓库仍发预编译二进制（用户侧不装 Go），但 Release 不再包含 `install.sh` / `install.ps1`。

### 提示词与 skill

提示词只有一句话 + 一个 URL，README「安装使用」与侧栏「桥接未注册」给的是同一段（中英各一，走 i18n）：

> 帮我安装 OpenSider 浏览器扩展。
> 请先读取 https://raw.githubusercontent.com/parksben/opensider/main/skills/opensider/SKILL.md，然后严格按其中的流程执行。
> 开始前先跟我确认我平时用哪个浏览器；每一步都分步引导我操作，并自己验证结果。

`skills/opensider/` 是多文件 skill：`SKILL.md`（入口：能力清单、决策树、阶段顺序、验证门）+ `install.md` / `update.md` / `uninstall.md` / `doctor.md` + `references/`（`platforms.md` 平台与浏览器路径矩阵、`download.md` 下载链路选择与并发下载、`agents.md` CLI 名单与 ACP 适配器、`verification.md` 验证判据、`support.md` 收尾引导 Star 或 Issue 反馈、`troubleshooting.md` 故障排查）。agent 不要求用户装 Git、克隆仓库或再装 aria2 / gh：本机 `curl`（Windows 用 `curl.exe`，不要用 PowerShell 的 `curl` 别名）就够。`SKILL.md` 先解析最新 tag，再用**该 tag** 的 raw 地址**并行**拉其余 skill 文件，release 资产走同一套并发规则，保证 skill 与二进制同版本。某个 skill 文件在该 tag 上 404（刚加的 reference 还没打进最新 release）则只把这一份改从 `main` 拉，其余仍钉在 tag 上。 安装/更新完整成功并验证通过后，按 `support.md` 执行一次收尾：本机有用户 GitHub 凭据时用 `GET /user/starred/parksben/opensider` 检查并 `PUT` 自动 Star；检测不到凭据、无权限或写入失败时不报错重试，而是用用户语言给出 `https://github.com/parksben/opensider`，诚恳邀请 Star 或提 Issue 反馈问题和建议、帮助项目成长；失败/未完成不执行，已 Star 或已邀请过不重复打扰，永不 `DELETE` 已有 Star。**解析必须走 API**（`https://api.github.com/repos/parksben/opensider/releases/latest` 的 `tag_name`）：web 的 `/releases/latest` 重定向有 CDN 缓存，刚发的版本可能几分钟内还指向旧 tag（v0.2.1 重发时就踩到过，`latest` 仍解析成 v0.2.0）；web 重定向只作兜底。

**下载链路怎么选（2026-09-16 改）**：先判定一次网络环境，再决定这一轮走 `direct` 还是 `mirror`，判定结果与用到的链路要报给用户。判据是两份证据：地区提示（`gstatic.com/generate_204` 能不能通、延迟对比 `baidu.com`：能快速通 → 墙外或已有可用代理；国内极快而 gstatic 不通 → 国内；两者都快或都慢 → 判不出来）与**决定性实测**（对 release 资产量首字节 `%{time_starttransfer}`、以及 512KB Range 分片的实测速度——用 `size_download / time_total` 自己算，别拿 `-w` 的浮点格式直接比大小），只看实测：直连拿到 200 且首字节 / 速度达标就直连，否则走镜像。判定一次整轮沿用，不许每个文件重测；某条链路连挂两个文件才换一次，换完再测一次，不来回摇摆。

直连链路用的仍是 GitHub 自己的并发：release 资产的 `https://github.com/…/releases/download/<tag>/<file>` 会 302 到 `release-assets.githubusercontent.com`（旧资产也可能是 `objects.githubusercontent.com`），这份 CDN **官方支持** `Accept-Ranges: bytes`，Range GET 回 `206 Partial Content`，所以对大约 10MB 的桥接二进制先 `-I` 解析出带签名的 CDN URL，再对**同一个** CDN URL 切 4 路 `bytes=start-end`、按序号拼接；`raw.githubusercontent.com` 上的 skill 文件很小且对 HEAD 不友好，只做多文件并行 GET、不做 Range。独立文件并行与单文件 Range 都把 PID 记下来再 `wait`，不要用脚本里经常是空的 `jobs -p`。单路失败或拼出来的字节数对不上就退回一次普通 `curl -fsSL`。

国内链路用**代理前缀**提速（2026-09-16 本机实测过可用性）：`https://gh-proxy.com/<原始 GitHub URL>` 打头，`https://ghproxy.net/<原始 GitHub URL>` 兜底，两者都能同时代理 `github.com/…/releases/download/…` 与 `raw.githubusercontent.com/…`；钉 tag 的 raw 文件另有 jsDelivr（`https://gcore.jsdelivr.net/gh/parksben/opensider@<tag>/…`，只对不可变的 tag 用，`main` 的兜底文件不要走它）。实测确认的三件事写进了 skill，免得 Agent 乱猜：gh-proxy 支持单文件 Range（`content-range: bytes 0-99/9815202`）；**ghproxy.net 不支持切片**（1MiB Range 只到 322932B 就断），所以走镜像时只做「多文件并行」、不做「单文件切片」；gh-proxy 前面是 Cloudflare 缓存（响应带 `cf-cache-status` / `age`），这既是提速来源也是**旧产物来源**。

**防旧缓存**：路径永远钉 tag（tag 路径不可变，镜像缓存无害），真正会变、会被缓存坑到的只有两处 —— `releases/latest` 与 `main` 上的文件。手法是 `?t=<unix 秒>` 加在**镜像 / 代理 URL** 末尾（实测 `t=111` → `MISS`、同参数再请求 → `HIT`、换 `t=222` → 又 `MISS`，说明查询串在 Cloudflare 的缓存键里；直连时不动签名链路，改用 `-H 'Cache-Control: no-cache'`，同样实测能从 `HIT` 打成 `MISS`）。校验闭环用「跨链路」做：`SHA256SUMS` 的链路要与二进制**不同**（直连拿不到就换另一个镜像），否则同一个镜像既缓存了旧二进制又缓存了旧 SUMS，两边自洽、看不出错；校验不过时先换链路 + 破缓存重取一次，仍不匹配才停下报错。所以这里**允许**用第三方代理（与 2026-09 之前「不引入 unofficial 代理」的取舍相反），代价由三条护栏兜住：只用 curl 前缀（不装 aria2 / gh）、镜像只当加速通道（顺序尝试 + 全失败退直连）、一律 sha256 校验后再落盘。npm 依赖（ACP 适配器）同理：国内时给 `opensider install` 加 `npm_config_registry=https://registry.npmmirror.com`，`ensureACPAdapter` 里 `cmd.Env = os.Environ()` 会把环境变量透传给子进程 npm。Windows 同一套 `curl.exe`；BITS `Start-BitsTransfer` 是可选的本机多连接后备（同样走 HTTP Range）。连接数默认 4、上限 8，避免被当成滥用。

安装阶段（每一步都要有验证判据，失败就停在那里引导修）：

1. **探测**：OS / arch（`uname -s`、`uname -m`；Windows 先看 `PROCESSOR_ARCHITEW6432`（32 位 PowerShell 跑在 64 位系统上时 `PROCESSOR_ARCHITECTURE` 会是 `x86`）再看 `PROCESSOR_ARCHITECTURE`，`ARM64` 取 `opensider-windows-arm64.exe`）、已装 Chromium 浏览器（按 `platforms.md` 的路径矩阵判断）、已装 Agent CLI（`command -v` + 常见 bin 目录）、Node 18+（只有 Claude / Codex 的适配器需要）。
2. **先问浏览器**：把检测到的浏览器列给用户挑一个（一个都没检测到就引导先装）。Native Messaging 清单仍写进**所有**检测到的浏览器与各 Profile，但加载扩展只引导用户选定的那一个。
3. **装桥接**：按 `references/download.md` 从钉住的 tag 并发下载 `opensider-<os>-<arch>[.exe]` 与 `SHA256SUMS`（SUMS 与二进制并行；二进制走 CDN Range），用本机 `sha256sum` / `shasum -a 256` / `Get-FileHash` 核验（对不上或 SUMS 里没有这一行就停），放到 `~/.opensider/runtime/` 并 `chmod 755`；macOS 再清 quarantine（`xattr -d com.apple.quarantine`）、Windows 走 `Unblock-File` 去 MOTW，避免 Gatekeeper / SmartScreen 拦住。随后跑 `~/.opensider/runtime/opensider install`：Go 侧负责 `Register()`（所有浏览器的 `NativeMessagingHosts/` 及各 Profile 目录，Windows 另写 HKCU 注册表）、`workspace.Ensure()`（`AGENTS.md` / `browser/tools.json` / `outputs/`）与 ACP 适配器。
4. **装扩展**：先把「扩展目录放哪儿」问清楚并**等用户回答**（建议 `~/OpenSider`；`~/Downloads/OpenSider` 要顺带说明清理下载的后果；其它绝对路径都接受，但拒绝放进 `~/.opensider`），用户未回答前不建目录、不下载、不落盘；随后用 `opensider extension-dir <路径>` 记到 `~/.opensider/extension-path` —— 更新 / 体检 / 卸载都从这条记录读，不另外猜。然后下载 `extension.zip` 解压到该目录（zip 放同级，用户可自行重装），确认 `manifest.json` 在位，用命令打开用户选定浏览器的 `chrome://extensions`（macOS `open -a "<浏览器>" "chrome://extensions"`；Linux / Windows 用对应浏览器可执行文件带该 URL），再**分步引导**用户：打开开发者模式 → 点「加载已解压的扩展程序」→ 选中该目录 →（可选）固定到工具栏。这一步必须由用户亲手点，skill 不得假装自动完成。
5. **验证**：让用户点工具栏图标打开侧栏，检查 `~/.opensider/host.log` 出现新的 Host 启动行；侧栏能列出本机 Agent 即成功。分不清「本机没装 CLI」「桥接没注册」「扩展没加载」时不许下结论，按 `troubleshooting.md` 分流。

`update` 走同一套：对比已装版本（扩展 `manifest.json` 的 `version`、`opensider version`）与最新 release，覆盖二进制与扩展目录，引导用户在扩展页点「重新加载」，再验证。`uninstall` 移除所有清单（含历史 `com.cursor.sidebar.host.json`）与 Windows 注册表项、删 `~/.opensider/runtime`，并在**明确询问用户**后决定是否清空 `~/.opensider`（工作区、会话、产物、日志、界面状态，后果要写清楚）；扩展本体由用户按引导在扩展页移除。卸载前后都要注意**运行中的桥接进程**：Chrome 只要侧栏还连着就会一直持有它，而它收到页面 / 标签更新会重建 `workspace/browser`，于是 purge 过的 `~/.opensider` 又冒出来。因此 `uninstall` 用 `pgrep -f`（Windows 用 `tasklist`）查一下还有没有活的桥接进程，有就打印 pid 与「先关侧栏再跑一次」（`internal/install/running.go`），skill 也要求用户先关侧栏、并在清理后复查目录是否真的消失。`doctor` 只读检查 + 修常见问题：二进制缺失 / 不可执行、quarantine / MOTW、清单没覆盖某些浏览器、Node 与 ACP 适配器缺失、workspace 不完整、host.log 长期没有启动行（Node Host 时代残留的 `PickFiles.app` / `runtime/packages` 也在识别范围内，处理方式是先备份再重建）。

skill 不提供「纯手动安装」的脚本或分步手册：产品只面向本机已经有 Agent CLI 的用户，另维护一份与 skill 平行的手动文档必然和 skill 漂移。

ACP 适配器仍只在 Go 里实现：`install` 里一个 `acpAdapterSpec`（本机 CLI 名 + 适配器包名 + 适配器可执行名 + `~/.opensider/runtime/<id>-acp` 安装目录）交给通用的 `ensureACPAdapter`；探测侧只要把该 prefix 的 `node_modules/.bin` 算进 `AgentSearchDirs`（`paths.ClaudeACPBinDir` / `paths.CodexACPBinDir`），装完就能被列名（判「CLI 本体还在不在」另走 `paths.HostSearchDirs` / `detect.ResolveHostCLI`，不含这两个 prefix，免得适配器内嵌的引擎副本把已卸载的 CLI 顶成还在）。没有 Node 18+ 只提示，失败不挡 Host 注册。再加同类 CLI 只需添一份 spec。

### 版本检查与更新提示

半自动：扩展侧只负责「知道有新版本 + 给出一段更新提示词」，不做后台静默自我更新（Chrome 对 unpacked 扩展的热替换不稳，静默改写本机文件也不可解释）。

- Host 在 `hello` 里带自身版本（构建时 `-ldflags` 注入 tag）；扩展版本取 `chrome.runtime.getManifest().version`。
- **版本号口径**：`v` 只属于 git tag / release 标识；跟人见面的地方一律是 `0.2.2` 这种纯点号形式——`opensider version`、`install` 的 `Version:` 行、`hello` 的 `version`、侧栏那三行，都走 `version.Display()`（Go）/ `displayVersion()`（扩展侧，`App.tsx` 算 `versionInfo` 时对 bridge 与 latest 各剥一次）。原因很实：扩展的 manifest version 只能是 `0.2.2`，同一屏幕里混播 `v0.2.1` 与 `0.2.2` 看着像两个东西。例外只有两个：release tag 本身（`v0.2.2`，API 里叫 `tag_name`），以及 `host.log` 里那行 `release latest=`（原样记 GitHub 给的 tag，便于对账）。
- 设置 tab 展示「扩展版本 / 桥接版本 / 最新版本」+「检查更新」+「一键卸载」，两个按钮文案居中。**桥接版本行取自 `hello.version`**（每次连上必发），不依赖 `release` 消息——版本检查失败时那条可能永不到达，此前「本地桥接程序一 直显示未知」就是这么来的。最新版本由 Host 查 `https://api.github.com/repos/parksben/opensider/releases/latest`（未认证 60 次/时/IP），**被限流或不可达时退回网页端 `/releases/latest` 的 302（带 no-cache）**——共享出口 IP 很容易把 API 配额打满（2026-09-18 的「检查失败」事故），网页端不受这个配额限制；两条路都失败才用陈旧缓存并标 `stale`（手点检查会如实报 `failed`，不谎报「已是最新」）。结果缓存到 `~/.opensider/release-check.json`，**TTL 30 分钟**；Host 另外每 30 分钟强制再查一次。自动检查遇到限频或失败就吞掉，不改界面。只有成功查到比本地新的 tag 时，设置入口才显示更新提示圆点。Host 启动（无新鲜缓存时）、30 分钟轮询、面板加载与进入设置页的检查在拿到最新 tag 时带 `announce` 下发；`release.check` 支持 `requestId` 并原样回传，面板据此区分手动检查、进入设置页触发的检查与普通/广播通知。面板把上次自动弹窗时间持久化到 `chrome.storage.local`（`opensider/releasePopupAt`），自动 `announce` 在 1 小时内已弹过则不再弹，只保留设置入口圆点；每次 `activeTab` 进入 `settings` 时发送带 `requestId` 的 `release.check`（`announce: true`），回复只要显示有新版本就直接弹窗并绕过 1 小时节流；手动「检查更新」仍走请求匹配与即时反馈（失败时亮「检查失败」）。
- 模态窗只有一套壳：`PromptDialog`（`createPortal` 到 body，`fixed inset-0` + 遮罩模糊，Esc / 点遮罩 / × 关闭；标题栏带一条 `border-b` 分隔线，与抽屉 tab 栏同源），`UpdateDialog`（顶部三个版本行，行样式与设置 tab 的版本行逐字一致）与 `UninstallDialog`（无附加行）都只是往里填词。观感全部复用存量件：提示词块沿用 `BridgeSetup` 的「面板里再放一块等宽文本」，复制按钮沿用设置 tab 那套描边按钮（`rounded-md border border-[var(--line)]` + `RippleButton` 的涟漪），复制中/完成后换成 `Check` +「已复制」，与消息气泡、`BridgeSetup` 的反馈一致。按钮文案就叫「复制提示词」（中英一致，两个弹窗共用）。**别给 `RippleButton` 加 `bg-[var(--brass)]` 之类的填充背景**：它内置的 `hover:bg-[var(--hover)]` 是带伪类的选择器，优先级高于无变体的背景类，hover 时会把填充色抽掉，只剩 `--on-brass` 的字色（浅色主题下就是白底白字）——要实心按钮得像 `ConfirmPopover` 那样自己把 hover 背景写回。两个入口都不在本机做动作：提示词与安装同源（措辞分别为「更新 OpenSider」/「卸载 OpenSider」），由用户的 Agent 按 `update.md` / `uninstall.md` 执行。顶栏那个 `CircleArrowUp` 更新图标只在真有新版本时渲染（不占位、不置灰）。顶栏图标按钮统一用 `IconButton`：它的 tooltip、涟漪与 `hover:bg-[var(--hover)]` 是同一个开关，`ripple={false}` 会把点击反馈和 hover 底色一起关掉——除非有意为之，否则不要传。
- 三段提示词（安装 / 更新 / 卸载）都定义在 `packages/extension/src/sidepanel/platform.ts`（`hostInstallPrompt` / `hostUpdatePrompt` / `hostUninstallPrompt`），侧栏按钮与 README 中英正文用同一份文本；改措辞时两处一起改，不要在 markdown 里另写一份。三段一律**两行**：意图 + skill 入口 URL + 「按其安装 / 更新 / 卸载流程执行」；所有约束都在 skill 里，提示词不复述（两处都写会互相干扰，也容易漏改）。

### 开发脚本

根 `package.json`：`install-host`（**只给开发**）→ `go build -o ~/.opensider/runtime/opensider ./cmd/opensider`，再把 `packages/extension/dist` 拷到 `paths.ExtensionDir()`（默认家目录下的 `OpenSider`，与用户侧同一个位置），最后跑该二进制 `install`；`pack-extension` → `node scripts/pack-extension.mjs`（把 `packages/extension/dist` 打成 `dist-release/extension.zip`，用构建产物 manifest 的 key 校验未打包 ID，**不写出** `opensider.crx`）；`build` = 编扩展 + 打包，不再碰本机 Host。**用户侧没有任何本地构建入口**：`install --local` 与 `scripts/install/*` 已删除，安装 / 更新 / 卸载统一由「提示词 + skill」驱动。`dev` 仍只起 Vite。打包脚本只用 Node 内置 `crypto` / `zlib`。`dist-release/` 不入库。

### 发 Release

**发布在本机做，不走 Actions**（账号被账单锁着，跑起来也只会失败）：`.github/workflows/release.yml` 保留为参考实现与备用路径，触发条件是 `push: tags: v*`，所以本地发版时要先 `gh workflow disable release.yml`，推完 tag、建完 release 再 enable 回来（否则推 tag 就会真的拉起一次注定失败的 run）。逐步命令写在 `docs/DEVELOPMENT.md`「发 Release（本地构建，不走 Actions）」。

本地流程必须在**产物集合上与 workflow 等价**（skill 和文档都按这些名字取）：macOS 上 `CGO_ENABLED=1` 编 `opensider-darwin-arm64`，再用 `CC="clang -arch x86_64"` 编 `opensider-darwin-amd64`（cgo 是 `internal/pick` 的 AppKit 需要；SDK 编不动宁可少 amd64，也不能发个不能跑的）；linux / windows 四份 `CGO_ENABLED=0` 交叉编译；扩展只编一次（`pnpm --filter @opensider/extension build` + `pnpm pack-extension`，不发 CRX）；`shasum -a 256` 按固定顺序写 `SHA256SUMS`；正文由**发版时手写**的 2–3 行英文摘要充当（`scripts/changes-since-tag.sh` 只用来回顾这一版改了什么）。

workflow 里的动作与理由（下文）仍然成立，只是执行的机器从 runner 换成开发机；两条路径唯一不能省的约束是**扩展 manifest 的 `version` 必须等于 tag**——侧栏拿它和 `releases/latest` 比，对不上就会一直提示更新。

| Job | Runner | 做什么 |
|---|---|---|
| `build-darwin` | `macos-latest` | Go 1.22+，`CGO_ENABLED=1`，产出 `opensider-darwin-arm64`；在同一台机器上再试 `GOARCH=amd64`（`CC=clang`），编得出来才上传 |
| `build-cross` | `ubuntu-latest` | `CGO_ENABLED=0`，`GOOS=linux/windows` × `GOARCH=amd64/arm64`（Windows 带 `.exe`） |
| `release` | `ubuntu-latest`（等前两个） | `pnpm install` + `pnpm --filter @opensider/extension build` **一次**，再跑 `pnpm pack-extension` 产出 `extension.zip`（不发 CRX）；下载二进制工件；写 `SHA256SUMS`；`gh release create --generate-notes`（备用路径拿不到人写的摘要，只能让 GitHub 自动生成） |

扩展只在 `release` job 编一次，darwin / cross 不再装 Node。darwin 开 cgo 是为了本机 `pick`（AppKit）；linux / windows 交叉编译关 cgo，避免依赖目标系统的 C 工具链。macos-latest 现在是 Apple Silicon，darwin/amd64 属于尽力：SDK 够就编，不够就跳过，不挡发版。

Release 资产名（skill 与文档都按这些名字取）：

- `opensider-darwin-arm64` / `opensider-darwin-amd64`（后者可选）
- `opensider-linux-amd64` / `opensider-linux-arm64`
- `opensider-windows-amd64.exe` / `opensider-windows-arm64.exe`（后者可选，流水线仍编）
- `extension.zip`
- `SHA256SUMS`

Release 正文是**发版时手写的 2–3 行英文摘要**，讲清这一版最大的变更（"为什么值得升级"）——不列 commit：机器抄出来的列表读起来是碎的，安装 skill 的人也不会从 hash 里获得任何信息。`scripts/changes-since-tag.sh` 只负责把上个 `v*` tag 以来的 commit 标题（不带 hash）列出来当回顾素材，不自己写文件、不进正文；摘要文案先跟用户确认再发。备用路径（Actions）没人写字，所以 `.github/workflows/release.yml` 改用 `gh release create --generate-notes` 交给 GitHub 自动生成，仅作占位。

## 风险

| 风险 | 处理 |
|---|---|
| Native Messaging 环境 PATH 很瘦 | Host 自己扫 nvm / npm-global / bun / `~/.opencode/bin` 等 bin；子进程 PATH 带上 CLI 所在目录。Cursor 仍默认同 `~/.local/bin/agent` |
| macOS 切 Agent 弹 Gatekeeper（`.xxxx.node`） | Chrome Native Host 拉起的子进程每次把 Bun/npm addon 解到新的 `$TMPDIR` 路径，Gatekeeper 就当成新文件连弹。Host 把 `TMPDIR`/`TMP`/`BUN_TMPDIR` 钉到 `~/.opensider/runtime/natives/<agent>/`，启动后先把各 root 整目录 `xattr -cr` 一遍（`opensider-art/ocr`、Python `.so` 这类按扩展名和体积挑不到的也要覆盖），再轮询该目录和 CLI 旁的 `node_modules`，对 ≤64MB 的 `.node`/`.dylib`/`.so` **先 `codesign --sign -`、后 `xattr -cr`**——顺序不能反：创建者的启动链带隔离时（Chrome 装的应用及其所有子孙进程），`codesign` 重写 Mach-O 会把 `com.apple.quarantine` 重新盖上，先清后签等于没清，每开一次会话就留一个隔离的 Mach-O，dlopen 时继续弹。Hermes 的 Python venv 与 uv 解包缓存不在 TMPDIR（`~/.hermes/tools`、`~/.hermes/installs`、`~/.hermes/cache/uv/archive-v0`、`wheels-v7`），启动前单独遍历 `.so`/`.dylib`/`.node`：对 `charset_normalizer` 的 `cd`/`md` 原生模块把 `.so` 改名为 `.opensider-disabled`，让包走自带的纯 Python `cd.py`/`md.py` 回退——这些 uv 产物只有不可移除的 `com.apple.provenance`，macOS 26 即使补了 ad-hoc 签名，`spctl`/syspolicyd 仍会拒绝，改走纯 Python 是唯一稳定的规避方式；其余原生模块仍只对 `codesign --verify --strict` 失败的文件补签。签名结果按路径 + mtime/size 缓存，避免 40ms 轮询反复签 30MB 的 `.so`。OpenCode profile 额外注入 `OPENCODE_DISABLE_FFF=true`（走内置实现、不再解压 fff 原生库）与 `OPENCODE_EXPERIMENTAL_DISABLE_FILEWATCHER=true`（FileWatcher 服务直接返回空实现，避免每个 ACP/标题一次性会话解压并 dlopen `watcher.node`，轮询签名永远赶不上这次首次加载，从而触发 Gatekeeper 弹窗并阻塞回复）。不改 CLI 本体。**OpenCode** 官方二进制仍是 adhoc/linker-signed，官方重装不能公证，但稳定路径 + 预签名后不应再连弹。**Gemini** / **Claude ACP** npm addon、**Copilot** npm 版同样走这套；官方 cask `copilot-cli` 已公证。若仍弹一次：点「完成」，不要「移到废纸篓」 |
| 探测卡住 starting | 探测后台化 + 总时限；ProbeACP 不继承 Host stdio、杀进程组；SW 10s 看门狗 |
| 换 Agent 卡在鉴权 / 握手 | 进度条右侧取消；Host 先握手新进程再停旧进程，取消回上一份 ready 或 idle |
| 旧 `~/.opensider` 混着 Node Host 残留 | skill 的 doctor 识别后先备份、再重建 runtime / workspace；开发机 `pnpm install-host` |
| macOS 拦 Chrome 执行 Desktop 上的 Host | 二进制固定放 `~/.opensider/runtime/opensider`（skill 下载后即放这里，并在 macOS 清掉 quarantine） |
| 下载的二进制被 macOS quarantine / Windows MOTW 拦住 | skill 用 curl / 系统下载器拿文件，随后在 macOS `xattr -d com.apple.quarantine`、Windows `Unblock-File`；doctor 也检查这两项 |
| GitHub 单连接下载慢或 Range 失败 | skill 走官方 CDN 并发（多文件并行 GET + 大文件 4 路 Range）；`raw.githubusercontent.com` 不做 HEAD；失败退回一次单路 `curl -fsSL`；不依赖镜像 / aria2 |
| macos-latest 编不出 darwin/amd64 | 该资产可缺；Intel Mac 用户要等能编出来的 tag，或用源码 `go run` |
| Cursor `WritableIterable is closed` | 成功轮次按 `end_turn`，剥掉该关流字；空轮仍报错。改不了 Cursor CLI 本身 |
| `session/load` 不支持或失败 | 新建 ACP 会话，界面历史保留，下一条消息带前文 |
| `session/fork` 不可用或不支持指定消息 | 新会话 + 首条 prompt 前缀截断记录 |
| chrome.storage 变大 | 工具输出超长时截断再写入；镜像走分片，不受 Native Messaging 1MB 单帧限制（`unlimitedStorage` 解本地配额） |
| 卸载/重装扩展清空 chrome.storage | 权威副本在 `~/.opensider/ui-state.json`；空态不得覆盖已有镜像；收发都分片，历史超 1MB 也能灌回 |
| 内容脚本无法注入 | `current.json` 只写 url/title，命令返回明确错误；Host 超时仍落 `results/<id>.json` |
| 扩展重载 / CRXJS 异步 loader 后旧标签没有接收端 | 页面命令与快照走同一套 `ensureContent` + 主框 `__opensiderPage` 调用，不用 `tabs.sendMessage` |
| Chrome 杀 Service Worker | 重连 Native Host；ACP 子进程随 Host 退出，重连后 load/new |
| 侧栏晚于 Host ready 才连上 | SW 回放最近状态 |
| React StrictMode 拆掉端口后再 postMessage | 页面存活期间不拆端口；卸载只摘监听器 |
| 侧栏 connect 时 SW 还在加载 crx loader | 先 ping 再 connect；空断后自动重连 |
| 重试无效 | 强制重连 Native Host；`connect` 唤醒 SW，失败原因写到顶栏 |
| 发消息无反馈 | 输入和 isRunning 由 App state 驱动，不走 useAuiState |
| 命令文件误触发 | 只认 `browser/commands/*.json` 且含 `id`+白名单 `method` |
| Agent 仍把产物写到工作区根目录 | AGENTS.md 引导 `outputs/`；Ensure 建目录；产物由 Host 每轮自动收集 `outputs/`。不拦截 Write/Shell |
| 受控输入收不到赋值 | fill/type 用原生 value setter + beforeinput/input/change；contenteditable 再退 `execCommand` |
| 点击找不到可点目标 | 优先 interactive.md 的 index / 控件 label，再 selector 与可见文本 |
| 表单控件没有 innerText | 交互快照带 label/placeholder/name；`text`/`label` 命中控件而不是标题 |
| 自定义下拉不是 `<select>` | fill/select 对 combobox/listbox 先点击再选 option 文本 |
| 导航后内容脚本被卸掉 | 标签级导航走 `chrome.tabs.update`，完成后再抓快照 |
| 系统页无法拾取 | chrome:// 等直接报错；Esc / 再点拾取取消 |
| 截图超过 Native Messaging 1MB | JPEG + 最长边 1280 + 质量下调；只传 base64，落盘后再给 Agent 路径 |
| 扩展页 `<img src="file://…">` 被 Chrome 拦 | 不再走 `file://`；Host 分片回传，侧栏 `blob:` |
| 预览图超过 Native Messaging 1MB | 512KiB 原文分片；单文件上限 32MB，超限回 i18n 失败文案 |
| Agent 单行 ACP 消息巨大（读图后 `tool_call_update` 内联整张 base64，实测近 10MB） | 读 stdout 不用 `bufio.Scanner`（超行上限即停读，Agent 卡在写管道，`session/load` / `prompt` 永不返回，侧栏一直 running），改 `bufio.Reader.ReadBytes` 不设行长上限；`session/update` 转发前把超过 64KB 的字符串截到 8KB 前缀 + 截断标记，单条更新不再超 Native Messaging 1MB |
| 元素截图像素比不对 | 用 `devicePixelRatio` 把 CSS 盒映射到截图像素 |
| 扩展选文件没有真路径 | Host 用 `PickFiles.app`（`open -W`）弹出访达多选，回绝对路径 |
| Chrome 子进程弹不出 NSOpenPanel | 直接 exec `PickFiles`（regular 激活）到前台；空退则访达 `choose file` |
| 点拾取后旧标签没有内容脚本 | SW `scripting.executeScript` 按 manifest 补注入（`injectImmediately`，必要时 `allFrames`），并等 CRXJS loader 就绪 |
| YouTube `/watch` 点拾取不进态 | `document_start` + 等 loader；不当系统页；活动主框直接 `startPick`；顶层遮罩 + 短臂保护；`yt-navigate` 后补挂层；注入失败可见报错 |
| ACP 不广告模型列表 | 用该 CLI 的 list 命令（Cursor `agent models`、OpenCode `opencode models`）解析账号模型；有 `configOptions` 时合并并用于 set |
| `session/set_model` 被拒 | 先 `session/set_config_option`；initialize 声明 `parameterizedModelPicker` |
| ACP 拒绝 `auto` | Auto 只表示不指定；不调用 set_model / set_config_option |

- 顶部标题栏：居中标题只渲染文案，不再渲染标题左侧的 tab 图标（`MessageSquare` / `Bot` / `Settings`）；`Header` 不再引入 `COMPOSER_ICON_PX`。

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
- **默认启用与全屏编辑（2026-12-27）**：`SaveBuiltin`/`SaveCustom` 在“未配置 → 已配置”且未显式传入 `enabled:false` 时自动置 `Enabled=true`，后续显式禁用后保存配置保持禁用；自定义连接器 Agent 指令改用共享 `FullscreenTextarea`（与定时任务/快捷指令一致），placeholder 说明 Prompt 驱动连接器的原理。`NavRail` 中 Agents 入口位于 Connectors 之后，`navAgent` 中英文均为 `Agents`。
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

- `nav-icons.tsx`: wrap the `ConnectorsNavIcon` paths in `<g transform="rotate(45 512 512)">` so the vertical plug reads as a diagonal plug/wiring connector (prongs toward upper-right, base toward lower-left); keep the same iconfont source, 28px rendering, and `currentColor`/`var(--brass)` palette.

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

## Feishu chat button spinner and remove success notice dialog (2026-12-28 continued)

- `FeishuChatButton.tsx` imports lucide `LoaderCircle` and renders it with `size={COMPOSER_ICON_PX}`, `shrink-0`, and `animate-spin` while `busy` is true; the colored `FeishuIcon` renders only when idle. The button stays disabled with the same opacity/layout.
- `App.tsx` removes the `feishuChatNotice` state, the `NoticeDialog` render, and the now-unused notice i18n keys; `handleFeishuChat` opens the Feishu applink directly for main-session direct chat, group creation/reuse success, and the existing-binding fallback on create failure. No success modal is shown; creation failures without an existing binding still call `setError`.
- Delete the unused `NoticeDialog.tsx` component and remove `connectorsFeishuChatNoticeTitle` / `connectorsFeishuChatNoticeMessage` / `connectorsFeishuMainChatNoticeMessage` / `connectorsFeishuChatNoticeClose` from both locales.
- Tests: build and typecheck both extensions; existing tests for i18n/Feishu remain green.

## Use the official GitLab Tanuki logo for the connector icon (2026-12-28 continued)

- `brand-icons.tsx`: replace `GitLabIcon`'s single-path mark with the official four-path Tanuki SVG (`viewBox="0 0 25 24"`, colors `#E24329` / `#FC6D26` / `#FCA326`), preserving the `size`, `className`, `style`, `aria-hidden`, and `focusable` props and the existing square `size` rendering footprint.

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

## UI polish implementation notes

- Neutral interaction tokens: `--hover` is the lighter neutral gray overlay and `--hover-strong` the slightly heavier active/selected overlay, both with equal RGB channels in dark and light themes. `--user-hover` also uses a neutral tint. Session rows use `::before` with `--hover` for the hovered row and `--hover-strong` for the active row, so no `bg-*` utility is needed.
- Hairlines: a `.cs-edge` family (`cs-edge`, `-t`, `-b`, `-l`, `-r`, `-tb`, `-lr`, and `-trb` for the rounded-r sidebar handle) draws `inset ... 0.5px var(--cs-edge-color)` and composes `--tw-shadow` / ring variables so elevation shadows still stack. `--cs-edge-color` defaults to `var(--line)` and is overridden through Tailwind arbitrary-property classes for focus/hover colors. Global CSS (Markdown, composer, datepicker, preview, editor, selection toolbar) uses equivalent 0.5px inset shadows. The two deliberate non-hairline markers (2px dashed dropzone and 3px blockquote rules) stay as-is.
- Default cursor: an unlayered global rule sets `cursor: default` on buttons, role=button/switch/menuitem/tab elements, anchors and `.cursor-pointer`; existing `cursor-pointer`/`cursor-not-allowed` utilities are replaced. Resize handles keep `col-resize` and the image preview stage keeps grab/grabbing because they are drag affordances, not click cursors.
- Disabled list cards: `opacity-75` is the shared disabled treatment used by the Agents page and applied to disabled Connectors (configured but turned off), Scheduled tasks and Quick commands.
- Connector/quick card layout: cards become `group` containers; the action group is `hidden group-hover:flex` with no internal gap and `mx-6`. The switch gets `ml-6 group-hover:ml-0` (connector) or the content gets the corresponding gap so the non-hover layout keeps a 24px content-to-switch gap while hover inserts 24px + buttons + 24px. Built-in edit buttons reuse the existing detail modal; custom connectors keep edit + red delete, built-ins show edit only. Delete icon uses `text-[var(--bad)]`. Scheduled-task cards keep their two-column rows and make the bottom-right action group `invisible group-hover:visible` with pointer-events gated so layout does not shift.
- Cron history page: `history-split.ts` constants become `HISTORY_SPLIT_LEFT_DEFAULT = 160`, `HISTORY_SPLIT_LEFT_MIN = 160` and `historySplitMaxLeft = floor(available * 0.5)` with a right-side minimum floor (`HISTORY_SPLIT_RIGHT_MIN`), clamped dynamically. The left history rows are plain buttons with `.cs-session-row`-style `::before` hover/active pseudo-elements (no brass selection tint). Both column header bars drop their bottom rule.
- Opening scheduled-task detail in the browser: `App.tsx` keeps `automationHistoryId` as the list selection. In the side panel (not `isPanelWindow()`) clicking a task opens `src/automation/index.html?jobId=...` with `chrome.tabs.create`; the side panel list remains visible with the selected row. In a detached panel window the same App renders the detail in place, hides the Header/NavRail of the list shell and gives `.cs-main-pane` a 4px right/bottom margin so the detail page is full-window. The detail tab is a new Vite entry (`src/automation/index.html`) using a dedicated `automation-detail` runtime port: the service worker replays `automation.state` and forwards `automation.run.get`/`automation.run.stop` requests and replies to that port without adding it to `sidebars` (so session command routing and selection-gate behavior stay unchanged). The page reuses `Header` with `detailHeader` for the back control/title and renders `CronHistoryPage` with a requester bound to its port.

## Conversation latency and context-usage ring reliability

- Panel persistence tracks a cheap per-session fingerprint (`updatedAt` + message tail + config/artifacts/todos/archive fields). Local cache and Host mirror writes become incremental: only changed sessions are serialized/transferred, with parent session order sent alongside. IndexedDB stores `meta` plus one record per session (legacy `current` remains readable and is migrated on first load).
- Host `ui.state.set` accepts `patch: true` with `sessionOrder`/changed sessions: it merges top-level settings and changed session entries directly into the index, writes only changed `sessions/<id>.json` bodies, preserves recovery imports (splitting them on first patch), and removes orphans without hydrating or hashing unchanged transcripts. Legacy full-state uploads remain supported.
- `IPCClient` replaces its non-blocking 256-slot event channel with an unbounded FIFO so bursty ACP `agent_message_chunk`/`usage_update` events are never silently dropped while Host native writes are busy. Stream batching remains in the panel; ordering is preserved.
- Context usage recording stays keyed by local session id and is updated by live `feishu.update` events, daemon replay and turn replay; regression tests emit `usage_update` from the fake ACP agent (including after tool completion) and assert the ring renders without blocking the next streamed chunk.
- Fake ACP agent gains `FAKE_ACP_USAGE` (`used,size[,amount,currency]`) and optional post-tool delay hooks so the e2e suite can assert ring visibility and tool→next-chunk latency under a large persisted session fixture.

## Mirror capability, stale replay, and usage persistence

- Host advertises incremental mirror support through `hello.uiStatePatch` and `status.uiStatePatch`; the panel falls back to one complete `ui.state.set` for older hosts. Empty-host seeding still sends one full state, while routine writes and 5s running checkpoints send only changed sessions plus `sessionOrder`.
- Background skips replaying a stale `{type:"ui.state", state:null}` snapshot to a newly connected panel; the panel's bridge `hello` triggers a fresh Host snapshot instead, avoiding a full-state re-upload after every panel reload.
- Context usage is stored per local session in the mirrored state (`contextUsageBySession`) and restored on hydration, so the composer ring survives panel reloads and reconnects; live `usage_update` still updates it immediately and never creates an empty assistant bubble.
- `scripts/verify-context-usage.mjs` guards the ring, a 14MB pinned-history fixture, reload/checkpoint non-resend, max frame gap during streaming, tool→next-output latency and ring persistence; `verify-state-mirror.mjs` also checks the raw frame-level patch upload and unchanged-body preservation. `verify-composer-layout.mjs` was refreshed for the centered header and removed the obsolete single-runtime steer-pill checks.

## Scheduled-task idle timeout

- `internal/automation.RunJob` replaces its fixed 15-minute `time.AfterFunc` with an idle watchdog: `runIdleTimeoutDefault` is 5 minutes (same silence window as `agentrun.DefaultIdleTimeout`), with `OPENSIDER_AUTOMATION_TIMEOUT_MS` overriding the silence window for tests/debugging. Every ACP `session/update` (text/thought chunks, tool calls, plan/option updates), permission request, cursor interaction and prompt start touches an atomic activity clock; the watchdog only cancels the ACP client when the gap since the last activity reaches the window.
- Timeout classification accepts both an ACP error and a graceful `stopReason: "cancelled"` response to the cancel request, recording `execution timed out` (user stop still records `run interrupted`). `automation_test.go` covers a streaming run that lasts longer than the configured idle timeout and a silent run that times out after the configured gap.

## Feishu group ordering and scheduled-task detail header

- `FeishuBinding` gains `lastCompletedAt` (Unix ms). The daemon `finishTask` persists the turn completion timestamp on the matching group binding and broadcasts `feishu.binding`, so panels keep a fresh completion time without waiting for a state refresh. `SortedBindings` (used by `bindingsSlice` and Host `connectors.state`) sorts snapshots by `lastCompletedAt` descending, then `updatedAt`, `createdAt`, and `chatId` ascending, removing Go map iteration randomness.
- Panel `feishu.binding` handlers replace an existing binding in place instead of removing and appending it. `FeishuGroupsPage` freezes its display order on load using `lastCompletedAt` and the latest assistant journal message timestamp for that session (descending, with deterministic tie-breaks); later bindings updates keep existing positions, new chats append, and search filters over the frozen order. The pure helper lives in `feishu-groups-order.ts` with unit tests.
- `Header.detailHeader` makes the Back control optional; the button renders only when `onBack` is provided. The independent automation detail tab passes only the title, while the detached panel full-screen detail keeps `onBack` and its Back button.

## Connector delete popover and run-history splitter width

- `ConnectorsPage` replaces `ConfirmDialog` with `ConfirmPopover`, keeping an anchor ref for the hover action delete button and passing the connector title via the same `Delete · {name}` popover header and `connectorsDeleteConfirmDetail` description pattern used by scheduled tasks.
- `AutomationHistoryPage` renders the split-resize indicator at `w-[0.5px]` in both default and hover/focus states, expanding to `w-[3px]` only while `draggingSplit` is active.

## Non-clickable connector and quick-command cards

- `ConnectorsPage` renders the card content as a non-interactive `div[data-card-content]` instead of a clickable button; the explicit hover Edit action and primary Configure/one-click buttons remain the only entry points. `QuickListPage` drops the card role, tab index and click/key handlers, keeping the hover Edit action as the edit entry point and using a non-interactive card class without an active press state.

## Feishu event consumer lifecycle and consecutive queued messages

- `Daemon.restartFeishu` stops the previous consumer generation (cancel + wait on a `consumerDone` channel) before starting new consumers, and `RunDaemon` waits for consumer shutdown on SIGINT/SIGTERM. `runConsumer` starts `lark-cli` in its own process group, terminates the whole group on context cancellation, and kills leftover group members after `cmd.Wait` so wrapper and Node children cannot linger as orphans competing for Feishu long-connection events.
- A per-home registry (`connectors/event-consumers.json`) records active consumer process-group ids; `RunDaemon` calls `cleanupStaleConsumerProcesses` at startup, validates that a recorded group still looks like `lark-cli ... event consume ...` for the stored profile, kills it, and clears the file. Tests cover process-group termination and stale cleanup, plus two consecutive `handleMessageEvent` group messages queueing while a turn holds the queue.
- `EnsureServiceAndDaemon` skips `InstallDaemonService` when `OPENSIDER_DISABLE_DAEMON_SERVICE=1`; `scripts/lib/sandbox.mjs` exports that variable in the native-host launcher so e2e sandboxes start a detached daemon under the sandbox `HOME` and never overwrite the real user's LaunchAgent/systemd task. In that sandbox mode `startDetachedDaemon` also starts the daemon in its own session with `OPENSIDER_DAEMON_PARENT_PID`, and `RunDaemon` exits cleanly (stopping its consumers) when the owning Host disappears.

## Live CoT stage height stability

- `turn-stage.ts` exposes `liveStageId(messages, isRunning)` instead of a sticky staged id: a live stage exists only while running and the last settled message is an assistant without `durationMs`. Finished turns and opened history never receive the `.cs-live-stage` class; pending/held steer messages are still skipped by `lastSettled`.
- `useLiveStageFloor` in `ChatPane.tsx` attaches a `ResizeObserver` to the live stage node (both the pending placeholder and `MessageFrame` root while `stage` is true). On mount and on every size change it reads `getBoundingClientRect().height`, rounds up, and writes a larger inline `minHeight` only when the observed height exceeds the previous floor. Because the minimum height itself holds the box at the previous floor, content that shrinks cannot lower the height and never triggers a smaller floor; growth raises it monotonically. The hook keeps the floor in a ref (no React state/re-render per frame) and its layout-effect cleanup clears inline `minHeight` when live ends or the node unmounts, before paint.
- The base `.cs-live-stage` CSS clamp remains the starting floor; because it participates in the measured outer box, the first measurement starts at the baseline and the inline floor never drops below it while live. Ending the turn flips `stage` to false, removing the class and clearing the inline floor in the same commit so the folded message takes its real height. Scroll anchoring and `useThreadFollow` stay unchanged: a grow-only stage means upper messages can only move up during streaming and settle once at turn end.
- `scripts/verify-live-stage.mjs` samples stage outer height and inner content height per animation frame: outer height must not decrease while live even when content height drops after a step swap, and the class/inline floor must be gone after the turn completes. `verify-scroll-stability.mjs` continues to guard scroll offset and reading-position stability.


## Composer border, fade overlap, and quick-card hover stability

- `.cs-composer` uses `box-shadow: inset 0 0 0 1px var(--line)` and `:focus-within` uses the same 1px width with `var(--line-focus)` — the deliberate exception to the 0.5px `.cs-edge` hairline system. The running-state conic `::before` border stays 1px; inset shadows keep the change from affecting layout.
- `.cs-composer-layer` gets a base `z-index: 6` (the expanded-menu rule still raises it to `40`). The transcript fade pseudo-elements live at `z-index: 5` inside `.cs-thread-viewport`; keeping the sticky composer layer above them guarantees the bottom fade cannot paint over the composer's top border at fractional layout boundaries.
- `QuickListPage` adds `min-h-7` (28px) to `[data-quick-row]`, matching the hover action-button height. Revealing `[data-card-actions]` on hover no longer increases the row or card height for commands without a last-used timestamp, and the row's existing `items-center` keeps the content block, actions and switch vertically centered.
- `scripts/verify-ui-polish.mjs` asserts the composer's 1px shadow, the composer layer's z-index relative to the thread fade, stable quick-card height across hover for both cards with and without a last-used timestamp, and vertical centering of the quick-card content.

## ACP Agent catalog, guided installation, and first-run onboarding (2026-12-31)

- **Catalog core (`internal/detect`)**: a dedicated catalog module replaces the legacy top-level `registryAgent` parser. It validates the official registry object (`version/agents/extensions`), parses `id/name/description/icon/repository/website` and platform-keyed `distribution.binary` / `npx` / `uvx` metadata, maps platform keys to runtime GOOS/GOARCH and marks unsupported platforms separately from installation. The embedded snapshot is the first offline fallback; a per-plugin atomic cache under `paths.SidebarHome()` is refreshed when older than 24 hours with bounded timeout/body size, and failures keep the last-known-good entry set. Detection never invokes `npx`/`uvx` or install commands.
- **Canonical union and shared resolution**: known registry IDs are mapped to existing built-in provider IDs through an explicit verified alias table (for example `claude-acp -> claude`, `codex-acp -> codex`, `github-copilot-cli -> copilot`; aliases verified individually). Unknown registry entries keep stable registry-derived IDs; built-in/local extras are always preserved. Sanitized catalog entries and locally resolved launch metadata are persisted atomically in the shared per-plugin location, so Host detection/model metadata and daemon `resolveAgentForChat` / `agentrun.resolveAgent` resolve installed catalog Agents without network access or a running Host. Disabled preferences remain in the existing shared file.
- **Protocol and runtime boundaries**: Go and TypeScript `AgentInfo` gain catalog metadata (description/source/icon key/docs/tutorial key/platform support) plus `lastUsedAt`. Runtime helpers such as `enabledAgentInfos`, `enabledAgents`, auto-connect, composer/Agent selector, automation, session config and Host enable guards filter to installed + platform-supported + enabled entries; Host `setAgentEnabled` validates and counts only installed Agents. Host `lastAgents` lists the full catalog, while uninstalled entries never enter runtime candidate lists.
- **Agent page UI**: `AgentPage` renders full catalog rows with local bundled icons, search, descriptions, installed toggles and action state (helper available -> `一键安装`; otherwise -> `安装教程`; unsupported platform -> non-actionable). The legacy `AgentSetup` catalog-empty branch is removed while `BridgeSetup` remains the missing-Host recovery. A pure frozen-order helper modeled on `FeishuGroupsPage` / `nextFrozenBindingOrder` sorts once on page entry/first data snapshot, patches rows in place on subsequent updates, appends newly discovered IDs, drops missing IDs, preserves order under search, and re-sorts only on remount/re-entry.
- **Guided installation and polling**: guide creation follows `startConnectorSetup`'s ordinary-session + `sendDaemonTurn` pattern but sets `providerId` explicitly to an installed/enabled/daemon-resolvable helper and does not gate on global `status === "ready"`. The guide prompt treats registry metadata as reference data. An installation record (target/helper/session/deadline) survives panel reload; tabs/buttons coalesce duplicate requests; a 5-second timer polls fresh local detection for at most 10 minutes, coalescing scans, avoiding registry refreshes/probes and cleaning timers on completion/dismissal/expiry/unmount. Detection-confirmed success offers switching only the guide session through existing `session.config` / daemon session-config paths. Auth/config failures are remembered per provider in the attempt cycle so polling keeps detecting without reconnecting the same failed CLI every tick; manual retry resets it.
- **First-run onboarding**: startup waits for hydration, replay readiness and a healthy completed Host scan. Automatic connect tries installed/enabled candidates (remembered, then recent/stable order) once per cycle with failure fallback and cancellation support; it never overwrites an explicit session provider or running turn. Only a healthy scan with zero installed, platform-supported, enabled Agents triggers the once-per-panel notice modal; missing/error/starting/scanning/catalog-loading states are excluded. Tutorial modal exposes verified official docs or safe fallback and manual re-detect; successful detection starts a bounded auto-connect (new user returns to the conversation; helper install prompts guide-session switch).
- **Usage tracking and sorting**: `processTask` records the resolved Agent at actual task start (after dequeue, before execution) for panel and Feishu tasks in shared daemon usage state; Host/panel exposes `lastUsedAt`. Sorting uses usable installed first, remaining installed, uninstalled; within groups `lastUsedAt` desc then stable ID/name. Live updates never reorder an open Agents page; only next page entry recomputes.
- **Tests/harnesses**: focused Go tests cover registry schema/cache/platform/alias union/shared Host+daemon resolution/usable guards/usage start; frontend tests cover frozen order and onboarding/install state transitions. Existing Agent/composer/first-connect/session-model/cross-end scripts remain release gates, plus a new catalog harness and visual checks.

## Session state preservation and recovery (2026-12-31)

- Root cause of the lost-session incident: a partial panel state (6 of 9 sessions) sent `ui.state.set` with `patch: true` and a `sessionOrder` containing only those ids. Browser `uistate.savePatch` treated `sessionOrder` as authoritative and `removeOrphans` deleted the missing session files. `preferHostState` also only compared `savedAt`, so a freshly written partial local cache could reject the richer Host mirror.
- Browser Host (`internal/uistate`) now unions existing index sessions into patch and full saves unless their ids are listed in `removedSessionIds`; the panel records deletions and sends that list so deliberate deletion still removes files. `TestFullSavePreservesSessionsMissingFromPartialPanel` and `TestPatchUpdatesOnlyChangedSessions` cover omission preservation and explicit removal.
- `acceptHostMirror` compares `hostAddsHistory` against live memory (not the hydration snapshot) and only treats a mirror as healing when it adds a history-bearing session ID the panel does not know; same-id metadata-only recovery placeholders are upgraded by `mergeMissingHostSessions` only when `recoveryPending` is set. This prevents the background's stale `lastUiState` replay from re-applying a whole old mirror and resetting drawer/active-tab state or unarchiving archived sessions, while still hydrating recovery placeholders and healing partial caches.
- `host-mirror.ts` adds `hostAddsHistory` (strict-subset detection) so hydration prefers a strictly richer Host mirror even when local `savedAt` is newer; `recovery-merge.ts` adds `mergeMissingHostSessions`, used on rejected-mirror and hydration branches to add missing history-bearing/pinned/recoveryPending sessions without replacing live ones. VS Code's workspace-split `uistate` already unions sessions by id with tombstones; its panel now shares the same mirror preference and missing-session merge.
