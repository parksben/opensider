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
- **已知代价**：注入之前（页面刚打开、Agent 还没碰过）弹的原生对话框不会被记录、也不会被代答；`file-chooser` 拦截同理。这是「不给没在用的页面留痕」换来的，写进 opensider-requirements skill 的对应边界与 `agents.md`。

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


## 面板状态字段移除（2026-12-31）

- `persist.ts` 移除 `AgentMode` / `agentMode` 默认值、读取、序列化与镜像字段；旧存储含 `agentMode` 时忽略，不迁移成任何策略。`agentModeByProvider` / `agentModeId`（引擎 mode）保持原样。
- 该变更仅删除设置字段，不改变 session 索引/正文/归档/journal 合并；需重跑 state mirror/cache/archive 安全门禁。
