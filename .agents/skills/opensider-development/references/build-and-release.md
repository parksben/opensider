# OpenSider — 开发文档

> 给改代码的人看。使用者安装请看仓库根目录 [README.md](../../../../README.md)。需求与方案分别在 [opensider-requirements](../../opensider-requirements/SKILL.md)、[opensider-tech-design](../../opensider-tech-design/SKILL.md)。开发协作约定见仓库根 [AGENTS.md](../../../../AGENTS.md)（不是 `~/.opensider/workspace/AGENTS.md`）。README 只写产品、演示和使用者安装/使用，不含开发搭建。

本机需要 Go、Node 22+、pnpm。用户侧不需要这些。

## 本地构建

```bash
pnpm install
pnpm build          # 编扩展 + 打 dist-release/extension.zip
pnpm install-host   # go build 出 ~/.opensider/runtime/opensider，拷 dist，再跑 install
```

`pnpm install-host`（`scripts/dev-host.mjs`）是**开发专用**：它编出真实二进制（不要用 `go run` 当 Native Host，Chrome 保不住这个进程）、把 `packages/extension/dist` 拷到 `paths.ExtensionDir()`（默认家目录下的 `OpenSider`，和用户侧同一个位置），再让该二进制 `install` —— 重写各浏览器的 `com.opensider.host.json`、确保工作区有 `AGENTS.md` / `browser/tools.json` / `outputs/`；若本机已装 Claude Code 或 Codex，还会把对应的 ACP 适配器装到 `~/.opensider/runtime/<agent>-acp`（没有 Node 只提示，不挡注册）。若本机 `~/.opensider` 还留着 Node Host 时代的 `PickFiles.app` / `runtime/packages` / 旧 `session.json`，先备份该目录再跑一次。

用户侧没有这条路径，也没有 `install.sh` / `install.ps1`：他们复制 README 里的一段提示词，由自己在用的 AI Agent 按 [`skills/opensider/`](../../../../skills/opensider/SKILL.md) 执行，安装 / 更新 / 卸载 / 体检都走同一份 skill。改这些 markdown 等于改用户侧的安装行为，改完要在真机上按 skill 走一遍。

1. 浏览器打开扩展页，加载 `packages/extension/dist`
2. 点工具栏图标打开侧栏

```bash
pnpm dev
```

改扩展后在扩展页点刷新。改 Host 后重新 `pnpm install-host`，再重连侧栏。

README 截图见 `scripts/shots.mjs`：它起宣传视频页面（`packages/extension/src/sidepanel/promo.html`），seek 到各场景的指定时刻，用 Playwright 按 2x 截静帧到 `docs/readme/{en,zh}/`。改侧栏后重跑一次即可。不要把侧栏拖成独立窗口。

README 宣传视频见 `scripts/promo.mjs`：同样起 Vite，打开 `promo.html?lang=en|zh` 逐帧截图，用 `scripts/promo-music.py` 合成背景音乐（需要 Python 的 numpy、scipy），再用 ffmpeg 出 `docs/promo/{en,zh}/opensider-promo.mp4` 和 `preview.gif`。`node scripts/promo.mjs [en|zh]`。

README 里的视频通过 GitHub user-attachments 内嵌（GitHub 会过滤指向仓库文件的 `<video>`）：视频更新后要重新上传到 user-attachments，并替换 `README.md` / `README_ZH.md` 里 `<video>` 的 URL。

## 工作区

会话 cwd 固定为 `~/.opensider/workspace`。页面快照、命令和截图都在 `workspace/browser/`。用户可见的任务产物约定写在 `workspace/outputs/`（引导，不拦截 Agent 本地工具）。侧栏会话与偏好的权威副本是 `~/.opensider/ui-state.json`（扩展卸载后仍在）。Host 启动时写入 `AGENTS.md` 与 `browser/tools.json`，并确保 `outputs/` 存在。

布局与协议细节见 [opensider-tech-design](../../opensider-tech-design/SKILL.md) 的 workspace-and-sessions 参考「工作区布局」。

## 打 extension.zip

```bash
pnpm pack-extension
```

把 `packages/extension/dist` 打成 `dist-release/extension.zip`（不写出 CRX）。打包**不需要任何密钥文件**：脚本用构建产物 `manifest.json` 里的 `key` 算出未打包 ID，和常量比对，拦住「误改 key 让用户丢侧栏数据」这种情况。`dist-release/` 不入库。`pnpm build` = 编扩展 + 打包，不再碰本机 Host。

## 发 Release（本地构建，不走 Actions）

发布**全在本机完成**，然后用 `gh release` 把产物推上去。原因写死在 `AGENTS.md`：GitHub 账号被账单锁着，跑 Actions 只会失败，所以 `.github/workflows/release.yml` 现在是参考/备用，不是发版路径（它的触发条件是 `push: tags: v*`，**推 tag 会真的拉起它**，下面的步骤因此要先禁用）。

```bash
# 1. 版本号：扩展 manifest 必须等于 tag（去掉 v），侧栏拿它和最新 tag 比。
#    改 packages/extension/manifest.config.ts 的 version，commit + push。

# 2. 扩展 + 打包
pnpm --filter @opensider/extension build   # vite build + page-hooks
pnpm pack-extension                        # dist-release/extension.zip

# 3. 六个平台二进制（版本号用 ldflags 注进去，手编不带就是 dev）
tag=v0.4.0
ldflags="-X github.com/parksben/opensider/internal/version.Version=$tag"
# darwin 经 cgo 由系统 clang 链接；固定部署目标为 13.0（与 Helper Info.plist 的
# LSMinimumSystemVersion 一致），否则在较新 macOS 上构建会继承构建机 SDK 的 minos，
# 导致较老 macOS 的 LaunchServices 以 -10825 拒绝启动 Helper。
CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=13.0 \
  go build -ldflags "$ldflags" -o dist-release/opensider-darwin-arm64 ./cmd/opensider
CGO_ENABLED=1 GOARCH=amd64 CC="clang -arch x86_64" MACOSX_DEPLOYMENT_TARGET=13.0 \
  go build -ldflags "$ldflags" -o dist-release/opensider-darwin-amd64 ./cmd/opensider
for target in linux/amd64 linux/arm64; do
  GOOS=${target%/*} GOARCH=${target#*/} CGO_ENABLED=0 \
    go build -ldflags "$ldflags" -o "dist-release/opensider-${target%/*}-${target#*/}" ./cmd/opensider
done
for arch in amd64 arm64; do
  GOOS=windows GOARCH=$arch CGO_ENABLED=0 \
    go build -ldflags "$ldflags" -o "dist-release/opensider-windows-$arch.exe" ./cmd/opensider
done
chmod +x dist-release/opensider-darwin-* dist-release/opensider-linux-*
# 发版前检查 darwin 二进制的最低系统版本（必须 <= 13.0；若见 "built for newer 'macOS' version"
# 的链接警告，先 `go clean -cache` 再重编）
for bin in dist-release/opensider-darwin-*; do
  otool -l "$bin" | grep -A3 LC_BUILD_VERSION
done

# 4. 校验和（顺序照抄上一次，skill 按名字取）
cd dist-release && shasum -a 256 opensider-darwin-* opensider-linux-* opensider-windows-* extension.zip > SHA256SUMS
cd ..

# 5. Release 正文：**手写**一段 2–3 行的英文摘要，说清这一版最大的变更是什么。
#    先回顾素材（脚本只列上个 v* tag 以来的 commit 标题、不带 hash，是给人看的，不要贴进正文）：
bash scripts/changes-since-tag.sh
#    写完存 dist-release/NOTES.md。文案先跟用户确认可行，再发。

# 6. 发上去（先禁掉 workflow，免得推 tag 触发它）
gh workflow disable release.yml
git tag -a $tag -m $tag && git push origin $tag
gh run list --limit 3                 # 应当看不到新 run
gh release create $tag --title $tag --notes-file dist-release/NOTES.md \
  dist-release/opensider-darwin-* dist-release/opensider-linux-* \
  dist-release/opensider-windows-* dist-release/extension.zip dist-release/SHA256SUMS
gh workflow enable release.yml         # 恢复仓库状态
```

发完自查：`dist-release/opensider-darwin-arm64 version` 应是 `0.4.0`（`internal/version.Display()` 剥掉 `v`）；`node -p "require('./packages/extension/dist/manifest.json').version"` 要和 tag 一致；`gh release view $tag --json assets` 应当正好 8 个（六个二进制 + `extension.zip` + `SHA256SUMS`）；`gh release view $tag --json body` 应当是人写的 2–3 行摘要，不是一串 commit；`https://api.github.com/repos/parksben/opensider/releases/latest` 刷新到新 tag（侧栏的更新提示就看它，缓存 TTL 一小时）。

踩过的坑：资产已经存在时上传会被拒，补传用 `gh release upload $tag <file> --clobber`；正文写废了用 `gh release edit $tag --notes-file dist-release/NOTES.md` 覆盖，不用重建 Release；`dist-release/` 不入库（只提交 manifest 版本号和文档）；darwin 开 cgo 是为了 `internal/pick` 的 AppKit 与 `internal/sysperm` 权限 Helper，x86_64 那条靠 `CC="clang -arch x86_64"`，SDK 不支持时宁可少了 amd64 也不能发个不能跑的；cgo 构建必须显式设置 `MACOSX_DEPLOYMENT_TARGET=13.0`，否则会继承构建机 SDK 的默认 minos（例如 macOS 26 机器会把二进制打成 minos 26.0，较老 macOS 上 LaunchServices 启动 Helper 报 -10825，权限页全部显示不可用）；本地开发想要同样的版本号，`pnpm install-host` 会自动取最近一个 `v*` tag 注进二进制（没有 tag 就是 `dev`）。

Release 资产名必须和 skill 一致，见 TECH_DESIGN「发布与 skill 安装」。

