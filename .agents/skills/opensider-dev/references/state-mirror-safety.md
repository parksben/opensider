# State mirror and recovery safety

Use this reference for any change touching `internal/uistate`, `host-mirror.ts`, `recovery-merge.ts`, `persist.ts`, `state-cache.ts`, background state replay, archive/restore, recovery imports, or migrations.

## Layer responsibilities

| Layer | Files | Contract |
| --- | --- | --- |
| Host index + bodies | `internal/uistate/uistate.go`, `patch.go`, `sessions.go` | Index (`ui-state.json`) carries session metadata; bodies live in `sessions/<id>.json`. `Save`/`savePatch` union existing sessions, preserve unknown fields, honor explicit `removedSessionIds`, keep archived bodies untouched, write atomically via temp+rename, and prune orphans only after the index is written. |
| Host wire | `internal/host/uistate_wire.go`, `host.go` | `ui.state` is chunked above ~700KB; `ui.state.set` accepts full state or `patch: true` + `sessionOrder` + changed sessions; Host `hello` includes recovery metadata and snapshot push; `session.archive`/`session.restore` verify the body file before dropping/reloading a body. |
| Service worker | `packages/extension/src/background.ts` | Frames/chunks `ui.state` and `ui.state.set`, relays messages, and caches `lastUiState` for replay to a newly connected panel. Replaying a cached mirror is a known stale-state source; never let a stale replay overwrite live memory. |
| Panel cache | `packages/extension/src/sidepanel/persist.ts`, `state-cache.ts` | IndexedDB stores `meta` + one record per session under `session:<id>`; legacy `chrome.storage.local` state migrates after the cache writes. `saveStatePatch(payload, sessionOrder)` must only delete cache records absent from `sessionOrder` for deliberate deletion. Cache writes are serialized; a reload must not seed a giant history back to Host unless needed. |
| Panel mirror decisions | `host-mirror.ts`, `recovery-merge.ts`, `App.tsx` | `preferHostState`/`acceptHostMirror` decide whether a Host mirror replaces local state; `mergeMissingHostSessions` heals missing sessions without replacing live ones. `App.tsx` tracks `removedSessionIdsRef`, `loadedRef`, `sessionsRef`, `wroteAtRef` and persist debounce state. |
| Daemon/journal | `internal/connectors` | Journals are the last-resort recovery source for bound conversations. Recovered sessions must match binding `historyRevision` so normal sends pass revision validation. |

## Hard invariants

1. **Additive saves only.** Full and patch saves must preserve existing sessions missing from incoming state unless the caller explicitly lists them for removal. `sessionOrder` is never a deletion instruction on the Host side. Unknown/custom fields on sessions and top-level state must survive merges.
2. **Explicit deletion only.** Browser panel records deletions in `removedSessionIdsRef` and sends `removedSessionIds` with the next mirror write; VS Code Host uses `deletedSessions` tombstones. Never infer deletion from absence in a partial state.
3. **Archived bodies are immutable from panel data.** When a session has `archivedAt`, the panel sends an empty body; Host `savePatch`/`writeSplit` must preserve `bodyHash` and keep `sessions/<id>.json`. Archive only after verifying the body file exists. Restore reads the exact body.
4. **Hydration vs live memory.**
   - `preferHostState(local, host)` runs at hydration: richer Host history / newer savedAt can replace the local snapshot, but a local snapshot with extra history is not a strict subset.
   - `acceptHostMirror` runs after the panel is live: apply the full mirror only for true recovery (`!local`, `hostHas && !memoryHas`, or a genuinely newer mirror not superseded by our own write). A running turn or pending write blocks it.
   - `hostAddsHistory` must compare against **live memory** (`sessionsRef.current`), not just the hydration snapshot, and must require a history-bearing session id the local state does **not** know at all. A same-id metadata-only placeholder is not a missing session id.
5. **Recovery placeholders.** `hello.recoveries` can add an archived metadata-only placeholder (`recoveryPending: true`, empty messages, `archivedAt = updatedAt`). When a full Host transcript arrives for the same id, `mergeMissingHostSessions` may upgrade that placeholder in place only if `session.recoveryPending` is true and the incoming host session has history and is not archived. Ordinary archived sessions must never be unarchived by a stale mirror. After any merge into live state, keep `loadedRef.current.sessions` in sync with `sessionsRef.current`.
6. **Stale replay protection.** Background `lastUiState` can replay an older full mirror to a new panel. It must not reset panel UI state (drawer pin, active tab, draft, queued state) or unarchive sessions. When a stale mirror is rejected, still run `mergeMissingHostSessions` to heal truly missing sessions without replacing UI state.
7. **Saved revision consistency.** After manual recovery, set `historyRevision` to match the daemon binding/journal (and panel-only revisions as appropriate). Verify with a real prompt/revision path; never assume UI display means sending works.
8. **Sandbox only.** All harnesses use `scripts/lib/sandbox.mjs` with temp HOME/profile. Never edit live `~/.opensider` state while Host/daemon is writing; back up and stop writers before any manual recovery.

## Required tests and harnesses

Browser repo:
- Go: `go test ./internal/uistate/...` (plus `go test ./...` when Host behavior changes).
- Unit: `node --experimental-strip-types --test packages/extension/src/sidepanel/host-mirror.test.ts packages/extension/src/sidepanel/recovery-merge.test.ts` and any persist/state-cache tests.
- E2E, sequential: `verify-state-mirror.mjs`, `verify-state-cache.mjs` ×3, `verify-archive.mjs` ×3, `verify-session-recover.mjs`, `verify-panel-recovery.mjs`, `verify-restore-checkpoint.mjs`, `verify-cross-end.mjs`, `verify-first-connect.mjs` (local + `SCENARIO=mirror`).
- Inspect sandbox `ui-state.json` index, `sessions/<id>.json`, and journals after reopen. Assertions alone can miss a silent state reset.

VS Code repo:
- `go test ./...`; `npx tsc --noEmit`; `npm run build`; TS unit tests including `host-mirror.test.ts` and `recovery-merge.test.ts`.
- `node scripts/verify-state-cache.mjs` when available (requires Playwright browser binary).
- Keep shared `host-mirror.ts`, `recovery-merge.ts`, `App.tsx` state handling and protocol types in parity with the browser repo; run both suites after mirroring.
