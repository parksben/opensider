---
name: opensider-tech-design
description: OpenSider technical design and implementation decisions (how and why this approach). Use when modifying or reviewing the Go Host, state mirror, ACP/Agent runtime, session lifecycle, composer/model/mode handling, browser page tools, connectors/Feishu, automation, UI architecture, or release/packaging design.
---

# OpenSider technical design

This skill replaces the former `docs/TECH_DESIGN.md` and is the canonical source of technical design decisions (**how and why this approach**). Read the relevant reference before changing code and update it before implementing.

## Architecture quick map

- Entry point: `cmd/opensider` (Host, `install`, `uninstall`, `version`, `pick`).
- Native Host and protocol: `internal/host` (`host.go`, `uistate_wire.go`, `sessions.go`, `session_config.go`, `archive.go`, `agent_prefs.go`, `connectors.go`, `automation.go`).
- State mirror persistence: `internal/uistate` (`uistate.go`, `patch.go`, `sessions.go`).
- ACP client/runtime: `internal/acp`, `internal/adapter`, `internal/agentrun`, `internal/sessionctl`.
- Agent discovery/catalog: `internal/detect` (`detect.go`, `catalog.go`, `resolved_store.go`, `usage.go`, `registry_snapshot.json`).
- Connectors and daemon: `internal/connectors` (`daemon_feishu.go`, `session_control.go`); automation: `internal/automation`, `internal/host/automation.go`.
- Extension: `packages/extension/src/background.ts` (framing, `lastUiState` replay), `sidepanel/App.tsx`, `persist.ts`, `state-cache.ts`, `host-mirror.ts`, `recovery-merge.ts`, components/i18n; shared protocol `packages/shared/src/protocol.ts`.

## References

- [overview-and-runtime.md](./references/overview-and-runtime.md) — browser blocking investigation, checkpoints, large-state ports, fork/rebuild history, narrow UI/helper deployment, automation, overview, Agent boundary, why not MCP, process roles.
- [workspace-and-sessions.md](./references/workspace-and-sessions.md) — workspace layout, `opensider result`, multi-session/fork, archive (state-size cap), session titles.
- [models-options-and-modes.md](./references/models-options-and-modes.md) — language/theme, attachments, `@` mentions, skill menu, model picker, context ring, permission/mode axes, tab switching, tab take-over, forms.
- [browser-tools-and-ui.md](./references/browser-tools-and-ui.md) — selection toolbar, ACP mapping, extension identity, navigation/UI, running-turn messaging, Agent switch confirmation, held send.
- [branding-repo-and-release.md](./references/branding-repo-and-release.md) — brand icons, repository layout, demo video, release/skill installation, risks, worktree guidance.
- [connectors-and-feishu-1.md](./references/connectors-and-feishu-1.md) — connectors/Feishu bridge design and fixes (2026-12-27 through 2026-12-28).
- [connectors-and-feishu-2.md](./references/connectors-and-feishu-2.md) — connectors/Feishu continued design through Hermes fix and release 0.11.2–0.11.6.
- [recent-design-2026-12-30-31.md](./references/recent-design-2026-12-30-31.md) — UI polish notes, context-usage ring, mirror/stale replay, Agent catalog/onboarding, state preservation.
- [recent-design-2027-01-01.md](./references/recent-design-2027-01-01.md) — stale connector daemon handshake/auto-replacement, restore-checkpoint/regenerate revision sync, session deletion tombstones.

## Rules

- Do not recreate `docs/TECH_DESIGN.md`; this skill is the source of truth.
- For a design change or follow-up, add a new dated section to the most relevant reference (or add a new reference file and list it here) before changing code. Do not rewrite historical dated sections.
- `opensider-requirements` records **what and why**; `opensider-development` records build/test/release. The VS Code counterpart lives in `../opensider-vscode/.agents/skills/opensider-tech-design/`; mirror shared panel rules there.
