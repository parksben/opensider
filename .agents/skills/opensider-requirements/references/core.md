# OpenSider — 需求文档

> 产品名 **OpenSider**。Chrome 侧栏插件：用侧栏自己的聊天面板与本机 Agent CLI（Claude Code、Copilot、OpenCode、Cursor 等 ACP CLI，不要把 Cursor 写在最前）对话，支持多会话、从节点分叉和中英界面，并让 Agent 读取和操作当前浏览器页面。

## 产品目标

用户在 Chromium 内核浏览器（Chrome / Edge / Brave 等）里打开侧栏，就能和本机 Agent CLI 聊天（Claude Code、Copilot、OpenCode、Cursor 等 ACP CLI）。Agent 继续使用本机全部工具（读文件、改文件、跑命令等）。侧栏实时展示工具调用过程，效果对齐在终端 / IDE 里和 Agent 聊天。

所有网页共用**同一个工作区**，因此可以做跨页面的连续工作。聊天本身是**多会话**：用户可以新建、切换，也可以从某一轮对话之后的位置 fork 出新会话。切换标签时，Agent 能知道用户现在在哪个页面，并能抓取页面信息、直接操作页面完成自动化。

## 文档分层

- **`README.md`**：面向使用者的产品页。顶部放 banner 概念图 `docs/banner.svg`（居中，**不写死 width/height**，靠正文栏宽度缩放），图下方居中只放一句英文 slogan（`Give your browser AI wings`；中文版配 **为你的浏览器插上AI的翅膀**，按意象译、不要逐字硬译），**slogan 下面再接一行居中的徽标**（两个，**同一行不换行**、用一个 `<p>` 包住并排）：release 版本号（`https://img.shields.io/github/v/release/parksben/opensider?label=release`，链到 `/releases/latest`；它展示的是 tag，所以带 `v`，这与「产品里不带 v」的口径不冲突）+ license（`https://img.shields.io/github/license/parksben/opensider?label=license`，链到 `./LICENSE`）；不要中文副标题、不要 h1、不要单独的 96px logo、不要徽标行以外的其它徽章（不要 stars / forks / CI 等）。接着一段产品介绍：OpenSider 是浏览器扩展，支持在浏览器中驱动本地 Agent（Claude Code、Codex、OpenCode、Cursor 等支持 ACP 通信的本地 Agent CLI，不要把 Cursor 写在最前）进行网页信息采集、网页自动化操作等工作。再列 4–6 条加粗的功能亮点（Agent 侧边栏 / 复用浏览器状态 / 页面即上下文 / 可观看的自动化 / 划词工具条 / 拾取元素）；不要单独开「适用场景」。功能亮点列表下方紧跟一段宣传视频（见「宣传视频」），然后围绕这些亮点放演示截图（`docs/readme/{en,zh}/`，由 `scripts/shots.mjs` 从宣传视频页面 `src/sidepanel/promo.html` 截取静帧）。再是「安装使用」一节：`1. 安装` / `2. 更新` / `3. 卸载` 三个小节，每节一句说明 + 一段可复制的**提示词**（安装小节开头先以引文说明适用于 Chrome / Edge / Brave 等 Chromium 内核浏览器、需本机已有 Agent CLI）。三段提示词中英各一份、与侧栏按钮复制到的逐字一致，只含一段说明 + 仓库 skill 的入口 URL + 该动作的要求；不写脚本、不写 SHA256、不写 Host 二进制下载、不写扩展解压目录。最后是「工作区与本地数据」一节：一句话说明应用配置与聊天内容都不上云、数据全在本机 `~/.opensider`、卸载重装后仍能继续使用，再列一张表（表头「文件/目录 | 具体内容」）把 `~/.opensider` 下的目录（`workspace/`、`workspace/browser/`、`workspace/outputs/`、`ui-state.json`、`runtime/`、`host.log`）和下载目录里的扩展目录讲清楚，扩展目录那行要标注**不要移动或删除**，表后补一句 Windows 下的对应路径（`%USERPROFILE%\.opensider` 与 `%USERPROFILE%\OpenSider`）。表格文案按「这是干什么的」写，不复述侧栏交互细节。不写 pnpm / Go、仓库树、开发入口或「见开发文档」，也不把 `packages/extension/dist` 当成用户加载路径。GitHub 仓库简介取这段正文的首句：英文在前、中文在后，中间一个全角「｜」（简介字段只能单行、上限 350 字符；两句逐字保留正好 350，不要再加空格或其他分隔符，也不要只放中文或只放英文）。
- **`README_ZH.md`**（仓库根）：README 的中文版，与英文版同构（**同一张 banner** + 中文 slogan + 同一组功能亮点且顺序一致、演示截图、一步安装提示词）。两版要点集必须同步，一侧增删要点时另一侧同批改掉。两版正文首句前各放一行**居中**的语言切换，固定为 `English | 中文` 的顺序（竖线左右各一个空格，用裸 HTML `<div align="center">`，不要用引文 blockquote）：英文版（`README.md`）是 `English | [中文](./README_ZH.md)`，中文版（`README_ZH.md`）是 `[English](./README.md) | 中文`——**只有非当前语言那一侧带链接**，当前语言是纯文本（点自己的语言不该跳转）。间距：**slogan → 徽标行 → 语言切换**依次相邻（中间都不垫 `<br />`），语言切换与下方正文之间空一行（垫一个 `<br />`）。
- **`AGENTS.md`**（仓库根）：开发协作约定（先文档后代码、小步 commit 等）。**不是** Host 写入的 `~/.opensider/workspace/AGENTS.md`（Agent 工作区页面协议）。
- **`.agents/skills/opensider-development/`**：面向开发。本地构建、`pnpm install-host`、工作区布局、仓库结构、打 `extension.zip`、推 `v*` tag 发 Release。
- **`.agents/skills/opensider-requirements/`**：记产品做什么、为什么（本 skill）。
- **`.agents/skills/opensider-tech-design/`**：记怎么做、为什么选这个方案。README 的 banner 与品牌图标放 `docs/` 第一层（`docs/banner.svg`、`docs/logo.svg`），演示截图放 `docs/readme/{en,zh}/`。不要依赖 `packages/` 路径，也不要再拆 `docs/images/` / `docs/demo/`。

### README FAQ

中英文 README 的最底部追加同构 FAQ，排在「工作区与本地数据」之后，先回答两件事：

1. **为什么只支持可通过 CLI 接入的 Agent，不支持带 UI 的桌面 Agent 应用**：OpenSider 的侧栏是 Agent 客户端，不是桌面应用的遥控器。它需要本机桥接程序拉起一个可编程的 Agent 进程，并通过 ACP 完成会话、流式消息、工具调用和权限交互。只有直接提供 ACP，或能通过适配器转换成 ACP 的 CLI 才具备这个接入边界。Claude、Codex 等桌面应用即使与同名 CLI 共用品牌或账号，也没有向 OpenSider 暴露可稳定调用的 ACP 进程接口；模拟点击其 UI 不可靠，也无法完整承载上述语义，因此不支持桌面应用本身。FAQ 给所有产品一条统一迁移路径：到对应产品的官方网站寻找其官方 Agent CLI，按官方文档安装并登录，再重新执行 OpenSider 安装提示词，由安装流程完成探测和可用的 ACP 适配；随后以 Claude Code 与 Codex 为具体示例，分别链接其官方 CLI 文档。不能暗示只装桌面应用即可复用，也不要求用户手工安装适配器；若某产品没有 CLI、ACP 接口或可用适配器，则不能接入。
2. **本机已有 CLI，但侧栏里不能选择时怎么办**：说明“已安装 CLI”不等于“已具备 ACP 接入”；常见原因包括 CLI 不提供 ACP、缺适配器、启动命令不在桥接程序可见的 PATH、或安装状态不完整。给出一段可复制给本地 Agent 的修复提示词，让它读取 OpenSider skill，按 doctor 流程检查、修复并验证。若目标 CLI 没有 ACP 接口或可用适配器，Agent 必须明确说明限制，不得假装已接入。

中文版提示词固定为：

```
帮我排查并修复：本机已经安装的 Agent CLI 没有出现在 OpenSider 侧边栏中。
请先读取 https://raw.githubusercontent.com/parksben/opensider/main/skills/opensider/SKILL.md，按其中的体检与修复流程检查该 CLI 的 ACP 接入方式、启动命令、PATH 和所需适配器，完成可修复项后验证它已出现在侧边栏；如果它没有 ACP 接口或可用适配器，请明确说明。
```

英文版提示词固定为：

```
Help me diagnose and fix an installed Agent CLI that does not appear in the OpenSider side panel.
First read https://raw.githubusercontent.com/parksben/opensider/main/skills/opensider/SKILL.md, then follow its doctor and repair flow to check the CLI's ACP entry point, launch command, PATH, and required adapter. Fix what can be fixed and verify that it appears in the side panel; if it has no ACP interface or usable adapter, say so clearly.
```

## 非目标（v1）

- 不另起用户需要手动启动的本地 HTTP / WebSocket 服务（ACP / 附件仍由 Native Host 按需拉起）
- 用户侧不要求安装 Node / pnpm / Git，也不要求克隆本仓库；安装只保留「把提示词发给自己在用的本机 AI Agent，由它按仓库 skill 执行」这一条路径，不提供 install.sh / install.ps1 之类的手动壳脚本，也不写独立于 skill 的手动安装手册
- 不通过 MCP 暴露页面能力
- 不支持 Firefox / Safari（本机 Core 与浏览器扩展分离，Firefox 后做）
- 不通过页面脚本开放无约束的 Chrome 扩展 API；`runScript` 仅在 http(s) 页内跑、有超时与结果大小限制
- 不把聊天同步到云端
- 不上架 Chrome Web Store。扩展只以 `extension.zip` 分发，用户解压后用开发者模式「加载已解压的扩展程序」（不走商店，不发 CRX）
- 不接入 Claude Cowork（没有 CLI / ACP）

