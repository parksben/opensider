## 决策记录

| 决策 | 选择 | 原因 |
|---|---|---|
| UI | 自研 ChatPane（lucide） | assistant-ui ExternalStore 的 `useAuiState` 与消息状态不同步，表现为发了没动效、也停不了 |
| 浏览器 | Chromium（Chrome / Edge / Brave 等） | Side Panel + Native Messaging；Firefox / Safari 不做 |
| 与 CLI 的连接 | 预编译 Go 二进制作 Native Host，按需拉起 `agent acp` | 扩展无法 spawn 进程；用户侧不装 Node；每个平台只发一份二进制 |
| 用户安装 | 把一段提示词发给自己在用的本机 AI Agent，由它按仓库 skill 执行 | 用户本来就在用能跑命令的 Agent，不该再让他们自己复制 shell 脚本；脚本也替不了「装扩展、按本机情况分步引导」 |
| 安装壳 | 删掉 `install.sh` / `install.ps1` 与 `install --local` 本地构建入口 | 跨平台分支（TLS / MOTW / arch 判定）维护成本高；壳能做的（下载、校验、注册）skill 都能做，且能把扩展安装和失败引导一起做完 |
| 半自动更新 | 只做版本检查（1h 缓存）+ 顶栏更新图标 + 可复制提示词的模态窗，不做后台静默自我更新 | Chrome 对 unpacked 扩展的热替换不稳，静默改写本机文件也不可解释；更新与安装共用同一套 skill |
| 需要适配器的 CLI（Claude / Codex） | `opensider install` 探测到 CLI 本体后 prefix-local 安装对应 ACP 适配器 | 官方交互式 `claude` / `codex` 都不带 ACP，各有一个官方包（`@agentclientprotocol/claude-agent-acp` / `codex-acp`）；缺适配器时自动装进 `~/.opensider/runtime/<agent>-acp` 并校验；没装该 CLI 跳过，没 Node 只提示。机制对两家通用（一份 `acpAdapterSpec`），以后再添同类 CLI 只需加一份 spec |
| 扩展安装包 | 只发 `extension.zip`，开发者模式 Load unpacked | 不上架；不发 CRX。skill 把它解到**用户选定的扩展目录**（安装时问，建议 `~/OpenSider`；不默认下载目录，也不许放进 `~/.opensider`），用户加载的就是这个目录，更新即覆盖它，zip 留在同级供用户复用 |
| 附件选文件 | macOS 混选；其它系统侧栏先选文件/文件夹 | Windows / Linux 系统框互斥，不自绘资源管理器 |
| 页面工具 | 内容脚本 + 工作区文件 RPC | 读和写都走同一通道，不必上 MCP、不必再开端口 |
| 填表定位 | 编号交互快照 + label/index + fillForm（参考 page-agent / browser-use） | 正文抽取看不到 placeholder；`innerText` 匹配会打到 label/标题，输入框本身填不进去 |
| Agent 操作光标 | 页面内浮动指针滑到目标再点按（参考 page-agent，不做全屏挡操作遮罩） | 用户要看见 Agent 在点哪里；全屏 mask 会挡住 `elementFromPoint` 和真人操作 |
| 页面自动化权限 | 白名单方法默认执行 | 逐步确认会打断自动化；系统页仍然隔离 |
| 页面截图 | 视口 / 元素 JPEG 写入工作区 | Native Messaging 有 1MB 上限，不能传原图；Agent 用 Read 看图片做视觉规划 |
| 能力发现 | 启动时写 AGENTS.md + tools.json | 会话 cwd 里第一眼就能看见全部方法 |
| 产物收集 | Host 每轮快照并对比 `outputs/`，正常结束后自动推送本轮新增/修改文件 | 扩展看不见本机新文件；不另开 MCP，也不依赖 Agent 记得调用上报工具；并发会话按工具线索归属，认不出就跳过；打开位置找不到文件则该项标失效并写入会话 |
| 用户可见产物目录 | 工作区 `outputs/`（AGENTS.md 引导；不拦截 Write/Shell） | 产物散落根目录会和协议文件混在一起；产品决定不限制 Agent 本地工具；Host 负责自动收集 |
| 工作区 | 全局单一目录 | 跨页连续工作，页面工具不跟会话走 |
| 会话 | 多会话 + 本机持久化 + 右侧抽屉分组 / 置顶 | 用户要新建 / 切换 / 置顶 / 保留历史 |
| 许可 | MIT（仓库根 `LICENSE`） | 公开仓库不明示许可，默认「保留所有权利」，别人法律上不能用 / fork / 再分发；MIT 最短、与周边生态兼容，也不强制衍生开源 |
| 删会话确认 | 非阻塞 popover（16px 安全边距） | 避免误删；`window.confirm` 会卡住侧栏，也不像现有弹出层 |
| Fork | 从某一轮 Agent 回复分出新会话 | ACP `session/fork` 目前不能指定消息；节点分叉用新会话 + 首条上下文 |
| 重新生成 | 同一会话丢掉该轮回复再跑 | 旧 ACP 历史含上次回复，所以换 `session/new` + 前文再 prompt |
| 改历史消息 | 点用户气泡带回输入框再发 | 替换该条、截掉之后，复用重新生成的 `session/new` + 前文 |
| 语言 | 英（默认）/ 中，本机记住 | 只要两种，默认英文 |
| 主题 | 浅色模式 / 深色模式 / 跟随设备，本机记住 | 抽屉设置下拉；token 化颜色保证两套对比度 |
| Agent 模式 | `agent`（完整本地工具） | 用户要求本地工具可用，且过程要在 UI 里看见 |
| 会话模式（Agent 自身） | 只显示 Agent 广告出来的模式；广告不足两项或没广告就不显示 | 各家 mode id 没有统一标准（裸字符串 / URL / 配置项三套机制），靠猜的映射只会把权限档误当模式 |
| 权限与模式的关系 | 拆成两个独立控件；权限档不再驱动 plan / build | 权限是我们的拦卡策略，模式是 CLI 自己的工作流；合成一个会让「选默认权限」把 OpenCode 推成 plan，用户既看不见也控制不了 |
| 模式适配策略 | 规范级通用发现优先；确有差异的才进显式适配层（按 CLI 收敛成可审计的小表），不适配就整体不显示 | 泛化能盖住多数 CLI；剩下的是各家怪癖，集中在一个适配层里好审、好删 |
| 模式图标 | 后端给出语义 kind，前端按 kind 映射 lucide 图标 | 分类要用 `_meta.kind` 与关键词，放在一处否则三处各猜一遍 |
| 附件 | 文件只传本机路径；元素只传 CSS selector | 扩展拿不到真路径；元素给 Agent 定位，不必上传 DOM |
| 图片预览 | Host 读字节、分片回传、侧栏 `blob:` | 扩展页拦 `file://`；Native Messaging 单帧 1MB，不能整图一次回 |
| 图片预览交互 | `react-zoom-pan-pinch` + 自绘顶栏（lucide） | 只要缩放/平移，不要为 Image 拉 antd；`react-photo-view` 自带 icon，和 lucide-only 冲突 |
| 提及 | contenteditable 芯片 + 当前打开标签 / 当前输入栏附件 | 要和文字混排，并让 Agent 读懂反序列化后的 tab / 路径 / selector；附件历史会和输入栏不同步 |
| 模型 | 各 CLI 的 list 命令 + ACP `configOptions` / `session.models` | 与当前 Agent 账号可选模型对齐，不写死目录；OpenCode 用 `opencode models` |
| Mermaid | `flowchart`/`graph` 用 dagre SVG；其它类型回退代码块 | mermaid 包太重且会污染 DOM、打字时重绘抖动；扩展 CSP 下 HTML 节点也常画不出来 |
| 标签/窗口 | `tabs.json` + `listTabs` / `switchTab` / `openTab` / `closeTab` / `moveTabsToWindow` | Agent 要先看见全部标签才能切换、新开、关闭或抽成独立窗口；走现有命令文件，不另开 MCP |
| 未保存编辑 | `getUnsavedChanges` + 跳转/关闭软拦截 | 有未提交内容时默认拒 `navigate`/`reload`/前进后退/`closeTab`；旁路查信息用 `openTab`；用户确认后才 `force` |
| 批处理脚本 | `runScript`（ISOLATED / MAIN） | 重复 DOM 操作一次跑完；先探索再写脚本；仅 http(s)，有超时与 JSON 结果限制 |
| Cursor 关流字 | 成功轮次吞掉 `WritableIterable is closed` | 这是 Cursor ACP 在内容流完后的可重试拆流，不是侧栏关 stdin；当失败展示会污气泡 |
| 会话绑定配对 | 每个 `session.new` / `session.use` / `session.fork` / `prompt` 带 `requestId`，`session` 回执按 id 一一配对 | 早期按到达顺序配对，任何一次响应缺失（连接错误、`session/load` 失败换新等）都会让之后所有绑定永久错位：旧任务的内容被写进新会话 |
| 无归属事件 | 丢弃（不落当前选中） | `localIdForAcp` 曾把找不到归属的 `update` / `turn.end` / HITL 落到「当前选中」会话，正是串戏的直接通道 |
| 浏览器工具事件归属 | Host 给命令标注唯一会话，SW 原样带回结果 | 没有标注时侧栏只能在「选中 / 第一个运行中」之间猜，多会话并行时工具调用会记到别的会话里 |
| 主按钮 hover | 强调色自身加深 / 提亮 + 涟漪 | 主按钮套 `--hover` 中性半透明覆盖会被读成禁用态；主按钮与次要按钮用两套 hover 策略 |
| Host 误伤兜底 | `cancel` / `model.set` 找不到目标会话就不动或只记 pending | 早期实现会「随便挑一个 prompting / 空闲的 runtime」下手，B 的停止会杀掉 A 的任务 |
| Agent 标签接管 | 锚点锁定 + 写操作自动接管；跨标签读写要用户批准 | 用户切标签不该带走 Agent 的目标；进入其它标签必须用户知情 |
| 无打扰默认 | `openTab` 后台开 / `switchTab` 只做展示 / 截图守卫式切换 | 用户视野是最高优先级资产；工作对象用 `tabId` 指定，不靠抢视图 |
| 收回与拒绝 | banner 一键收回；收回 / 拒绝后 10 分钟静默冷却 | 控制权必须随时拿得回来，同时不能被重复请求骚扰 |
| 互不影响前置件 | 光标后台瞬移（隔离世界 rAF 兜底）+ `autoDiscardable` 保护 | 主世界 activity shim 盖不到隔离世界；后台标签的 rAF / 回收问题必须先服务化 |
| 接管生命周期 | 回合结束自动归还 + 访问记忆（自建 / 已批准免再询） | 任务做完就该把控制权还回去；每回合重新问一遍同一张标签则是另一种噪音 |
| Skill 别名 | frontmatter `display_name` → 回退 `name` | `description` 实测 395–943 字符、是写给模型的触发说明，当别名读不了；`display_name` 是生态里已有的字段（本机 `水产市场`） |
| Skill 详情展示 | 高亮 / hover 时右侧二级面板给路径 + `description` 全文；窄侧栏折到列表下方 | `description` 是用户判断「这个 skill 干嘛用」的唯一材料，截断就失去意义 |
| Skill 芯片与发出 | 芯片显示 `/name`，正文最前发 `/name` + 附一段说明 | 别名只为好读，CLI 只认 `name`；ACP 里斜杠可能被当纯文本，附说明兜底 |
| Skill 插入位置 | 一律插到输入区最前面，多次选择在最左依次累积 | 斜杠前缀只有出现在最前面才会被 CLI 当 skill 调用 |
| Skill 扫描范围 | 六个全局目录（claude / cursor / codex / agents / cursor 内置 / stepclaw） | 只嗅探全局已装的；项目级与需要跑命令探测的成本高、会拖慢实时加载 |
| 工具栏功能钮 | ≥600px 平铺四个，<600px 收成 `+` 钮 | 窄侧栏放不下四个钮加两个下拉 |

## 本地仓库并行开发指引

- 内置 Agent 指引必须要求：当用户让 Agent 修改本地代码仓库时，先判断是否有其他 Agent 任务正在同一工程里做修改（例如其他活跃会话、`git worktree list`、未提交改动等）。若存在或不确定是否有并发修改，优先为本任务创建独立分支的 `git worktree` 进行并行开发，不直接改共享 checkout，也不动其他 worktree 及其未提交改动。开发完成后汇报 worktree 路径、分支、改动与测试摘要，再请用户确认是否提交和合并；未经用户确认不得自行提交或合并。
- 浏览器端把该指引同时写入生成的 workspace `AGENTS.md` / `CLAUDE.md`，并在每轮 prompt 中由 Host 注入（不主动读取工作区指引的 Agent 也能收到）；VS Code 端在每轮 ACP prompt 中前置注入同等指引，不修改用户项目 `AGENTS.md`。


## 权限与模式关系（2026-12-31 更新）

| 主题 | 决定 | 原因 |
| --- | --- | --- |
| 权限控件来源 | Agent 自己的 mode 权限档 + ACP `category: "permissions"` 配置项；不再显示 OpenSider 四档菜单 | 四档与 Agent 自身权限能力重复，且会隐式改写 Agent 模式/选项 |
| Panel 权限策略 | 面板不再持久化/发送 policy；panel-origin 任务始终走交互卡片；Feishu-origin / automation / utility / title 保留既有显式策略 | 避免隐藏的自动放行状态和失控的权限升级，同时不破坏已有非面板功能 |
| 无 Agent 权限选项时 | 不显示权限下拉；权限/提问/计划全部以卡片确认 | 不发明 Agent 没广告的选项，也不提供不可见自动授权 |
