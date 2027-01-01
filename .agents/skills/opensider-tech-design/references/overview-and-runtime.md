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

**UI 与二级页面**：`MainTab` 增加 `crons`/`quicks`，NavRail 按会话 → Agents → 定时任务 → 快捷指令 → 连接器 →（按条件显示的群聊设置）→ 设置排列。列表与表单在侧边栏内完成；App 持有 `automationDialog` 渲染表单模态框（`AutomationModal`/`ModalShell`），并持有 `automationHistoryId` 在定时任务 tab 内渲染 `CronHistoryPage` 二级页面（不再用弹窗展示执行记录）。列表卡片：定时任务标题行展示名称与最右侧开关（不再展示状态 tag；`min-w-0` 标题截断避免与开关换行）；调度摘要行下方另起卡片最后一行：左侧以文字展示最后一次执行时间与结果（`上次执行：<time> · <成功/失败/运行中>`，复用 `lastRun` / `runSuccess` / `runFailed` / `runRunning` 与 `formatAutomationTime`），右侧为纯 icon 无边框/无背景操作按钮（`IconButton`，Lucide `History`/`Play`/`Pencil`/`Trash2`，按钮容器 `gap-0`，启用默认 ripple 点击反馈，hover/focus 应用内 tooltip 显示「查看历史/立即运行/编辑/删除」）；删除按钮图标使用 `var(--bad)`（会话删除、待发送消息删除、排队消息删除与卸载按钮的删除图标同样使用高危色）；点击「立即运行」先用 `ConfirmPopover` 锚定运行按钮弹出确认（`runNowConfirmTitle` / `runNowConfirmDetail`），确认后发送 `automation.cron.run`；定时任务/快捷指令删除确认同样改用 `ConfirmPopover`（保存触发按钮 DOM 作为 anchor 与 `ignoreRef`），不再使用全局 `ConfirmDialog`；点击卡片其余区域或历史 icon 都进入二级页面。定时任务卡片不渲染任务内容预览（仅在存在卡片操作错误或最近执行错误时显示错误行）；快捷指令卡片标题行展示 `#名称` 与最右侧开关，卡片最后一行左侧以文字展示最近一次使用时间（`上次使用：<time>`，复用 `lastUsed` 与 `formatAutomationTime`，`lastUsedAt` 为空时留空），编辑/删除纯 icon 按钮放在最后一行并居右（`gap-0`、默认 ripple），不渲染指令内容预览（仅在存在卡片操作错误时显示错误行）；点击卡片或编辑按钮打开编辑弹窗；删除使用 `ConfirmPopover`。定时任务/快捷指令页顶栏 `Header` 在标题右侧显示数量气泡（App 传入当前列表总数）；列表工具栏左侧取消标题与数量，改为按名称筛选的输入框，右侧为与输入框等高的圆角矩形「新建」按钮（`h-9 rounded-lg`）；筛选按名称不区分大小写实时过滤，无匹配项时展示 `notFound`（「未找到符合条件的内容」/ No matching results）。工具栏移出滚动容器，放在 `shrink-0` 的顶部容器内保持固定；卡片列表单独包在 `OverlayScrollArea`（`cs-overlay-scroll-host` 隐藏原生滚动条 + `OverlayScrollbar` 浮层滑块，与模态框同一组件）中滚动。定时任务列表按最后一次执行完成时间（`runs[0].finishedAt/startedAt/at`，回退 `lastRunAt`）倒序，从未执行的任务排在后；快捷指令列表按 `lastUsedAt` 倒序，未使用过的按更新时间回退。App 在 `activeTab === "crons"` 且 Host 就绪、`automation.hasUnseenRuns` 为 true 时发送 `automation.crons.markViewed`（进入列表页以及停留在列表页期间有新完成记录都立即标为已查看）；NavRail 对 `crons` 入口按 `hasUnseenRuns` 渲染与「设置」更新提示同款的右上角圆点（`data-nav-dot="crons"`，不改变原 tooltip 文案）。执行记录二级页面不再自带顶栏，而是复用 `Header`：`Header` 通过 `detailTitle` / `onBack` 在最左侧渲染返回按钮、居中展示「定时任务：<任务名>」并在详情态隐藏数量气泡；左侧列表只展示状态、执行时间、执行时长（不展示执行结果），列表顶部展示记录数与总时长（汇总各 run 耗时，运行中实时累加）；右侧展示选中记录的完整最终结果（Markdown），运行中的记录在右侧顶部操作栏显示停止按钮（`automation.run.stop`）；点击左侧记录切换右侧内容并调用 `automation.run.get`，运行中记录约每 900ms 轮询刷新，结束后拉取终态。表单与快捷指令表单不渲染启用开关和删除按钮，快捷指令表单不渲染内容字段下方的触发说明提示行；名称输入框分别使用 `cronNamePlaceholder`（「请输入任务名称」/ Enter a task name）与 `quickNamePlaceholder`（「请输入快捷指令名称」/ Enter a quick command name）占位文案；一次性任务在 `runAt` 未到时同样渲染 `AutomationSwitch`；过期/错过的禁用任务在开关位置显示灰色「已过期」/ `Expired`，已完成的一次性任务不展示开关；调度摘要时间行不显示「已停用」。Host 返回的错误经 `localizeAutomationError(message, locale)` 映射后再展示，未知错误原样兜底。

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


## 定时任务通知与表单补充（2026-12-31）

- `AutomationCronJob` / input 协议增加 `notify` 配置，Host `automationCronInput` 原样解码并交给 `SaveCron`；`List` / `normalizeState` 保证旧任务缺省 `bot=true` 后推给 UI。
- `AutomationModal` 增加条件消息推送字段（Feishu enabled 才显示，位于表单最后，风格与其它 `Field` 一致；使用单一多选下拉同时列出机器人与全部群聊，对勾 ICON 选中态），`AutomationMeta` 增加 `feishuEnabled`、`feishuGroups`，App 从 `connectorsData` 传入。
- `AutomationPages.CronListPage` 不再渲染 `job.lastError`，卡片高度缩回；详情页仍展示 run.error。
