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
.agents/skills/opensider-requirements/   需求：做什么、为什么
.agents/skills/opensider-tech-design/    技术设计：怎么做、为什么选这个方案
.agents/skills/opensider-development/    开发构建、Host 注册、工作区、打 extension.zip、tag 发 Release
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

pnpm workspace 只编扩展。Host 用 Go。扩展用 Vite + `@crxjs/vite-plugin` 打包。README 只写使用者安装/使用，不含开发搭建；开发者看 `opensider-development` skill（含 `pnpm install-host`、加载 `packages/extension/dist`）。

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

**发布在本机做，不走 Actions**（账号被账单锁着，跑起来也只会失败）：`.github/workflows/release.yml` 保留为参考实现与备用路径，触发条件是 `push: tags: v*`，所以本地发版时要先 `gh workflow disable release.yml`，推完 tag、建完 release 再 enable 回来（否则推 tag 就会真的拉起一次注定失败的 run）。逐步命令写在 `opensider-development` skill 的 `references/build-and-release.md`「发 Release（本地构建，不走 Actions）」。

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

