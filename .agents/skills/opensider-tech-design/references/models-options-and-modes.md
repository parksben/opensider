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

OpenSider 不再自带四档权限菜单，也不再持久化或向 Host/daemon 传递 `agentMode` policy。权限能力完全来自 ACP 广告：

- `configOptions` 中 `category: "permissions"` 的 select 项（如 Copilot `allow_all` on/off）由 `PermissionOptionSelect` 渲染：触发钮显示 `option.name: 当前值 name`，菜单逐字展示 Agent 的 value name/description；选择走 `agent.setOption` → `session/set_config_option`，Host 按 provider/model 记住 `OptionValues`，daemon 每轮应用。不得自造档位或文案。
- 未广告 `category: "permissions"`、或可选值少于 2 个时不渲染权限控件。`AgentModeSelect` 仍只展示 Agent 自己的 workflow mode，与 permissions 选项正交，互不覆盖。
- 无显式 policy 时 `acp.applySessionModes` 不推 `modes.Plan`（也不写权限 config），保留 Agent 自己当前的模式/权限值；用户显式通过 `agent.setOption` / `agent.setMode` 选择的值仍按 pinned option / mode 应用。
- 面板权限/提问/计划交互始终交给人（三张卡），不再由 policy 自动放行或自动作答；浏览器 SW 的标签借用闸门也不再读取 `agentMode` 自动接管，始终先弹借用卡。
- Feishu-origin 任务、automation、utility 与 title 生成保留显式 policy（以及仅面向 Feishu/CLI 兼容的 `SessionConfigSkill --permission`）；面板 prompt 的通用 `SessionSkill` 与 Host `sessionConfigPromptPreamble` 不再宣传 `--permission`。

### 两个正交的轴

Agent 自己的 workflow mode（`plan` / `build` / `ask` / `autopilot`…）与 ACP permissions 配置项（如 `allow_all`）是两个独立的轴：mode 由 `internal/modes` 统一发现与归类，UI 只显示 Agent **真广告过**的值；permissions 配置项原样透传为 `AgentOption(category="permissions")`，由 Agent 决定名称、可选值与当前值。两者都不得互相代表，也不得在无用户选择时由 OpenSider 静默改写。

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

`SendModeSelect`、`AgentModeSelect` 与 ACP 权限 `PermissionOptionSelect` 同构（同一套 pill、弹出层、涟漪、tooltip、`bottom-full` 定位规则；权限项仅在 Agent 广告 `category: "permissions"` 且可选值 ≥2 时渲染），三者与 `ContextUsage` 放在输入框**外侧底部**的单独一行：左簇是 Agent 模式 → ACP 权限项 → 发送方式（左对齐、紧挨着），右簇只剩上下文环。左簇内相邻胶囊**只去水平间距**（`gap-0`，视觉间隔由胶囊自身内边距提供），行与行之间的垂直间距不动；「引导」只在运行中出现，多出来时接在权限档右边，右侧的上下文环位置不变；该行与输入框间距 6px、与视口底边间距 12px（`mt-1.5` + 外层 `pb-3`），顶部是底部的一半。`SendModeSelect` 只在运行中且 Agent 声明支持 steering 时出现（引导 / 队列），选项来自当前 sendMode。`options.length < 2` → **整个控件不渲染**；名称用 Agent 给的 `name`（**不翻译、不换词**，渲染时只把首字母大写——opencode 那类只给 `id` 的引擎会返回 `build` / `plan`，直接画出来全是小写；已有的驼峰 / 句首大写不受影响），说明用 `description`（没有就不画第二行）。图标按 `kind` 映射（只准用 lucide）：`plan`→`ClipboardList`、`build`→`Hammer`、`ask`→`MessageCircleQuestion`、`agent`→`Bot`、`edits`→`FolderPen`、`auto`→`Zap`、`full_access`→`Unlock`、`unknown`→`Workflow`。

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


## ACP permissions 选项与四档 policy 退役（2026-12-31）

- 删除前端 `ModeSelect` 组件、`agentMode`/`onAgentMode` props、四档 i18n 文案与 `persist.ts` 的 `agentMode` 字段；保留 `agentModeByProvider` / `agentModeId`。
- 前端从 `agentOptions` 中按数组顺序取第一个 `category === "permissions"` 的 select 配置项，渲染 `PermissionOptionSelect`（Shield 图标 + Agent 选项名/当前值，向上弹出，`iconOnly` 窄宽度正圆 + tooltip）。`values.length >= 2` 才渲染；全部 label/value/desc 来自 ACP，不新增硬编码档位。选择调用现有 `onAgentOption -> agent.setOption -> Host session/set_config_option`，option memory/`OptionValues` 照旧传入 daemon。
- 移除前端的 policy 自动放行分支（`msg.type === "permission"`、`cursor/ask_question`、`cursor/create_plan` 及切换档位清卡）；panel 交互始终走 `PermissionBar` 卡片。
- `acp.Client.policy` 默认空；`applySessionModes` 在 policy 为空时只应用 pinned mode，不调用 `modes.Plan`，不推 native mode/config。`agentrun` 仅在 `PermissionPolicy != ""` 时调用 `SetPolicy`；空 policy + Interactive 保持交互卡片；非交互空 policy 仍回退 unattended。
- daemon panel-origin 请求不再写入/继承/应用 policy（不写 `PanelConfigs.Policy`、不覆盖 main/binding policy，不 fallback binding/state policy），`agentrun.PermissionPolicy` 为空且 interaction hook 接收 permission/ask/plan；Feishu-origin 任务继续从 binding/state 继承 Policy、使用 `--permission` 与 `SessionConfigSkill`（panel-origin 任务不输出 --permission 指引）。
- Host `currentPolicy` / `providerState.policy` 默认空；`connectAgent` 空 policy 清空旧值；`attachClient`/`startProbeClient` 仅在非空时 `SetPolicy`；`applySessionDesiredToRuntime` 不把持久化 `entry.Policy` 应用到 Host 探测/面板 runtime；Host `sessionConfigPromptPreamble` 与通用 `connectors.SessionSkill` 去掉 `--permission` 指引；协议字段和 `sessions switch --permission` 解析保留兼容。
- Feishu-origin 任务、automation unattended、utility 隐藏通道、title 生成保持既有显式 policy 行为。

## 模型目录刷新策略（2026-12-31）

- 协议新增 panel→Host `models.refresh`（`providerId?`、`force?`）。Host 在 providerState 上维护 `modelsRefreshActive` / `modelsRefreshQueued` / `modelsRefreshedAt`：请求按 provider 合并并发，自动刷新受 15s TTL 约束，显式 `force` 绕过 TTL；连接切换/重连通过 `connectSeq` 丢弃过期结果，不触碰当前 runtime 或用户状态。
- 刷新来源：profile 配置了 `ListModels`（Cursor / OpenCode）时优先跑 CLI list 命令（新进程读取最新配置）；没有 list 命令或返回空时通过 `startProbeClient` 启动短生命 ACP probe client，`Initialize + session/new` 读取最新 `configOptions` / `session.models` 后立即停止。Copilot 空目录继续走 fallback。
- `models.ReconcileCatalog(previous, fresh)`：fresh 非空时以 fresh 的成员关系与顺序为准；同 ID 在 fresh 名字为空或退化为 ID 时保留 previous 的更友好展示名；`CurrentID` 优先保留 previous 中仍在 fresh 的值，否则用 fresh.CurrentID / 首项；fresh 为空返回 previous，避免失败清空。刷新结果写回 providerState 并 `sendModelsFor` 广播。
- 侧栏 `ModelSelect` 打开时调用 `ChatPane.onRefreshModels`（`menu`：force，750ms 去重）；App 在 window `focus` / 可见 `visibilitychange` 时发 `focus` 刷新（force，2s 内任意刷新/8s focus 去重，绕过 Host TTL，面板切回即更新），在 `hydrated && ready` 时发 `auto` 刷新（非 force，15s 去重）。`refreshModelsFor`、`absorbSessionOptions`、`absorbConfigUpdate` 更新目录时记录刷新时间。
- `automation.models` 增加 `refresh?: boolean`：Host 的 `listAutomationModels` 在 refresh 时绕过 5 分钟缓存并回填最新目录；`AutomationModal` 加载模型时携带 refresh，确保定时任务表单不展示旧配置。
