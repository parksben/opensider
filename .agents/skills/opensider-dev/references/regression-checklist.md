# Regression audit checklist

Use this before and after every code change. It distills the verification steps that caught the state-loss and stale-mirror regressions; adapt the scope to the change surface, but never skip the baseline/after comparison.

## 1. Before editing

- Read root `AGENTS.md` and the relevant canonical project-skill references (`opensider-requirements`, `opensider-tech-design`, `opensider-development`). If a requirement/copy is new, confirm the wording with the user first.
- **Docs gate (before source edits)**: finish the `opensider-requirements` and `opensider-tech-design` reference updates first. Add a dated section to the most relevant reference (or create a new reference file and list it in that skill's `SKILL.md`), and record the updated reference paths in your final summary. Do not defer this to the commit step.
- Inspect `git status --short` and recent history. Note uncommitted work; never overwrite unrelated changes.
- Reproduce the symptom with a focused test or existing sandbox harness when fixing a bug. For state/mirror issues, inspect the actual sandbox `ui-state.json`, `sessions/<id>.json`, and journal files before/after reopen, not just UI assertions.
- Record a baseline for the validation commands you will run:
  - `go test ./...` (if Go code or Host behavior is touched; run both repos if shared rules changed).
  - Full frontend TS tests: `node --experimental-strip-types --test 'packages/extension/src/**/*.test.ts'`; note failure names. Known historical failures include extensionless-import tests (`bridge.test.ts`, `persist-recovery.test.ts`, `turn-replay.test.ts`) and `BindRegistry` drift; verify they are unchanged rather than assuming.
  - `cd packages/extension && npx tsc --noEmit` for typecheck (VS Code must be clean; browser has pre-existing unrelated errors).
  - Rebuild `packages/extension/dist` after the final source edit before running browser harnesses.
- Never attribute a new failure to "pre-existing" or "environment" unless you verified it against the baseline; never weaken, skip or delete an assertion to make a test green.

## 2. Change-surface verification matrix

| Change surface | Required focused checks | Required end-to-end / regression checks |
| --- | --- | --- |
| State persistence, mirror, patch/full save, recovery merge, archive, split files (`internal/uistate`, `host-mirror.ts`, `recovery-merge.ts`, `persist.ts`, `state-cache.ts`, `App.tsx` state effects, VS Code uistate) | Host `uistate` Go tests; `host-mirror.test.ts`; `recovery-merge.test.ts`; `agent-*`/persist tests as applicable; `go test ./...` | `verify-state-mirror.mjs`; `verify-state-cache.mjs` **3× sequentially**; `verify-archive.mjs` **3× sequentially**; `verify-session-recover.mjs`; `verify-panel-recovery.mjs`; `verify-restore-checkpoint.mjs`; `verify-cross-end.mjs`; `verify-first-connect.mjs` (local + mirror); inspect sandbox files before/after reopen |
| Conversation lifecycle: queue, send now, stop, continue, restore checkpoint, edit-resend, cross-end Feishu, panel reload/archive | Focused unit tests for changed helpers; `App.tsx`/daemon tests if touched | `verify-cross-end.mjs`; `verify-restore-checkpoint.mjs`; `verify-panel-recovery.mjs`; `verify-session-recover.mjs`; `verify-queue-send-now.mjs`/`verify-steer-*`/`verify-stop*` when touched; `verify-archive.mjs` when state or restore paths change |
| Composer, model/option discovery, Agent switch/mode/permission, session model | Any changed option-memory/mode tests; `tsc --noEmit` | `verify-agent-modes-ui.mjs`; `verify-agent-modes.mjs` (default **and** `FAKE_OPTIONS=opencode FAKE_MODES=config`); `verify-composer-opencode-options.mjs`; `verify-session-model.mjs`; `verify-first-connect.mjs`; `verify-agent-switch.mjs`/`verify-agent-switch-guard.mjs` when switching/guards change |
| Agent catalog, guided install, onboarding, Agent order/icons/i18n | `agent-order.test.ts`; `agent-install.test.ts`; `agent-selection`/order tests; `go test ./internal/detect/... ./internal/host/...`; `tsc --noEmit` to catch missing i18n keys | `verify-agent-catalog.mjs`; `verify-first-connect.mjs` (local + `SCENARIO=mirror`); composer gates above; check runtime candidate lists exclude uninstalled/unsupported/disabled Agents |
| Connectors / Feishu / automation / UI pages | Focused Go tests; frontend unit tests for changed helpers | Relevant `scripts/verify-feishu-*.mjs`, `verify-taxonomy`/`verify-connectors` if present, `verify-archive.mjs`, `verify-restore-checkpoint.mjs`, `verify-cross-end.mjs`; search `scripts/verify-*.mjs` for the affected surface |
| Release artifacts | Full Go tests; full TS tests; `npm run build` / `pnpm build`; `npx tsc --noEmit` where clean | All conversation-lifecycle gates + composer gates above + [release-checklist.md](./release-checklist.md) |

When a harness does not exist for a changed edge, add focused unit tests (prefer existing test files) that fail before the fix and cover the edge, and consider adding a new sandbox assertion if the edge is user-visible.

## 3. State and data-safety checks

For any touch to state writes, merges, mirrors, archives, recovery or migrations, explicitly verify all of these:

- A partial or stale panel snapshot cannot delete Host-mirrored sessions. Host patch/full saves preserve sessions absent from incoming state unless explicitly listed as removed (`removedSessionIds` in browser, tombstones in VS Code); unknown fields are preserved.
- Local cache deletion only follows explicit user deletion; `sessionOrder`/partial lists are never authoritative for deletion on the Host side.
- A stale mirror replay (for example background `lastUiState`) cannot re-apply an old full mirror on top of a live panel: it must not reset drawer/active-tab/draft state or unarchive ordinary archived sessions.
- `hostAddsHistory` compares against live memory and only counts history-bearing session IDs the local state does not already know. Same-id metadata-only recovery placeholders are upgraded only when marked `recoveryPending`; ordinary archived sessions are never unarchived by a stale mirror.
- Archived sessions keep their body file and never get overwritten by empty panel bodies; restore brings the exact body back.
- Recovery imports/restored sessions include full validation metadata, especially `historyRevision` matching the daemon binding/journal. Verify the normal send path (revision acceptance), not just UI display.
- Work only in a temp/sandbox HOME. Never run `rm`, truncation or overwrite against live `~/.opensider*`; never stop/restart the connector daemon during an active turn.
- After harness runs, inspect actual sandbox files before and after reopen (`ui-state.json` index, `sessions/<id>.json` bodies, journal) to catch silent preservation bugs.

Detailed invariants and layer boundaries are in [state-mirror-safety.md](./state-mirror-safety.md). The VS Code repo has the same shared panel files and its own Host merge semantics; apply the same checks there.

## 4. Execution discipline

- Use `PATH="/opt/homebrew/bin:$PATH"` if `go` is missing in the non-login shell.
- Run race-prone state/cache/archive harnesses sequentially (3 repeats) instead of parallel batches; parallel Chromium/Host load causes timeout flakes that hide real races.
- After the final source edit, rebuild artifacts and rerun the affected harnesses. Do not claim completion from a build made before later edits.
- Browser harnesses use `packages/extension/dist`; edit `src`, rebuild, then run.
- VS Code checks: `go test ./...`; `cd packages/extension && npx tsc --noEmit && npm run build`; `node --experimental-strip-types --test 'packages/extension/src/**/*.test.ts'`; run `node scripts/verify-state-cache.mjs` when the VS Code state cache is touched (it needs Playwright; if the cached browser binary is missing, report the environment limitation explicitly rather than claiming a pass).
- If a harness fails, inspect the call log, screenshot/DOM, and sandbox files. Distinguish a stale selector/environment failure from a product regression by checking the baseline commit or the aria/role contract; report honestly.
- Clean up temp scripts/logs/screenshots you created and verify `git status` is clean after committing.

## 5. Final diff audit before committing

- Review `git diff` for accidental debug `console.log`, temp files, generated artifacts, or unrelated changes.
- Check both repositories for parity when shared panel logic, protocol fields, Agent UI/i18n or state merge rules changed; mirror fixes and rerun the counterpart's tests/build/typecheck.
- Confirm no new user/agent-facing copy slipped in without user approval.
- Confirm the canonical skill references were updated: `opensider-requirements` and `opensider-tech-design` for behavior/design changes, and `opensider-development` for build/test/harness/release changes. Do not recreate the removed `docs/*.md` files.
- Re-run the affected bare `go test ./...` / TS suite / `tsc` / build after the final edit; compare failure names with baseline.
- Commit in English with Conventional Commits, include the required trailer, and push immediately. Do not release unless explicitly requested and all release gates pass.
