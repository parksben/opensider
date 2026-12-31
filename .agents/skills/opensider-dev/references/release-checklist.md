# Release preflight checklist

Canonical procedure and exact commands: [opensider-development/build-and-release.md](../../opensider-development/references/build-and-release.md) (`发 Release（本地构建，不走 Actions）`). Do not start a release unless the user explicitly asks, and confirm the hand-written release-note wording with the user before publishing.

## Before building

- [ ] `git status` clean; all intended changes committed and pushed in both plugins if shared behavior changed.
- [ ] User-facing / agent-facing copy changes confirmed with the user.
- [ ] `opensider-requirements` and `opensider-tech-design` skill references updated for all behavior/design changes.
- [ ] All required tests pass, with only documented pre-existing failures (compare against baseline):
  - `go test ./...`
  - `node --experimental-strip-types --test 'packages/extension/src/**/*.test.ts'`
  - `cd packages/extension && npx tsc --noEmit` (VS Code; browser has known pre-existing errors in unrelated files)
  - `npm run build` / `pnpm build`
- [ ] Full conversation lifecycle gates pass: `verify-cross-end.mjs`, `verify-state-cache.mjs` (3×), `verify-archive.mjs` (3×), `verify-restore-checkpoint.mjs`, `verify-panel-recovery.mjs`, `verify-session-recover.mjs`, `verify-first-connect.mjs` (local + mirror).
- [ ] Composer capability gates pass when composer/Agent/connection/session switching changed: `verify-agent-modes-ui.mjs`, `verify-agent-modes.mjs` (default and `FAKE_OPTIONS=opencode FAKE_MODES=config`), `verify-composer-opencode-options.mjs`, `verify-session-model.mjs`.
- [ ] If Agent catalog/onboarding changed: `verify-agent-catalog.mjs` and both first-connect scenarios.

## Browser release build

- [ ] Bump `packages/extension/manifest.config.ts` version so manifest version equals tag without `v`; commit + push.
- [ ] Build extension + zip: `pnpm --filter @opensider/extension build` then `pnpm pack-extension` -> `dist-release/extension.zip`.
- [ ] Build six platform Go binaries with `-ldflags "-X github.com/parksben/opensider/internal/version.Version=$tag"` using `CGO_ENABLED=1` and `MACOSX_DEPLOYMENT_TARGET=13.0` for darwin; `GOOS/GOARCH CGO_ENABLED=0` for linux/windows.
- [ ] Verify `otool -l dist-release/opensider-darwin-*` shows `minos <= 13.0`; if the warning "built for newer 'macOS' version" appears, `go clean -cache` and rebuild.
- [ ] Generate `SHA256SUMS` in the exact order used by the user-facing skill (darwin arm64/x64, linux amd64/arm64, windows amd64/arm64, `extension.zip`).
- [ ] Write hand-written 2–3 line English release summary to `dist-release/NOTES.md`; review `bash scripts/changes-since-tag.sh` as material only, never paste a commit list. Confirm wording with user.
- [ ] Disable `.github/workflows/release.yml` (`gh workflow disable release.yml`) before pushing the tag; create and push the tag; verify no workflow run; `gh release create` with all 8 assets; re-enable workflow.
- [ ] Self-check: `dist-release/opensider-darwin-arm64 version` is tag without `v`; manifest version equals tag; `gh release view "$tag" --json assets` has exactly 8 assets; release body is the hand-written summary; latest release API resolves to the new tag.

## VS Code release build

- [ ] Bump `packages/extension/package.json` version to tag without `v`; commit + push.
- [ ] Build Go host per target (darwin requires cgo + `MACOSX_DEPLOYMENT_TARGET=13.0`; Linux/Windows `CGO_ENABLED=0`), checking darwin `otool` minos.
- [ ] Build extension: `cd packages/extension && npm run build && npx tsc --noEmit`.
- [ ] For each target package the matching host binary into its VSIX (`npx vsce package --allow-missing-repository --target <target> --out ../../dist-release/opensider-vscode-<target>.vsix`); remove other binaries from `packages/extension/bin` between targets and verify each VSIX contains only the matching host binary.
- [ ] Generate `SHA256SUMS` for six VSIX files; write and confirm the hand-written 2–3 line English release notes.
- [ ] Disable workflow, tag/push, `gh release create` with six VSIX + `SHA256SUMS`, re-enable workflow; verify assets/body/latest release.

## Never

- Do not rely on GitHub Actions (billing-locked; pushing a tag only fails the workflow).
- Do not overwrite an existing release silently; use `gh release upload --clobber` for assets and `gh release edit --notes-file` for notes.
- Do not claim a release is complete without verifying asset count, versions, `SHA256SUMS` and release body.
