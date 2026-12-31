---
name: opensider-requirements
description: OpenSider product requirements and behavior decisions (what and why). Use when changing or reviewing user-visible behavior, feature scope, or expected behavior in chat, sessions, state persistence, Agent connections, browser page tools, connectors/Feishu, automation, or UI.
---

# OpenSider requirements

This skill replaces the former `docs/REQUIREMENTS.md` and is the canonical source of product requirements (**what and why**). Read the relevant reference before changing behavior and update it before changing code.

## References

- [core.md](./references/core.md) — product goals, document layering, non-goals.
- [runtime-and-sessions.md](./references/runtime-and-sessions.md) — install/update, large state, recovery completeness, long-task history, context rebuild, cache, chat, restore checkpoints, session titles.
- [ui-browser-and-state.md](./references/ui-browser-and-state.md) — permissions, scheduled tasks, navigation/UI, workspace, logs, language/theme, page awareness, background tasks, cross-page work, README banner/screenshots/video, state persistence, brand icons, connector overview.
- [decisions-and-worktree.md](./references/decisions-and-worktree.md) — decision record and local repository parallel development guidance.
- [connectors-and-feishu.md](./references/connectors-and-feishu.md) — connector and Feishu bridge requirements and fixes (2026-12-27 through 2026-12-28).
- [agent-switch-and-composer.md](./references/agent-switch-and-composer.md) — session-scoped Agent/LLM/effort switching, task detail, concurrent Agent isolation, Hermes fix, composer popup, Feishu parity.
- [releases-and-recent-features.md](./references/releases-and-recent-features.md) — release records from 0.11.2 through 0.11.7 and 2026-12-30/31 features including Agent catalog and state preservation.

## Rules

- Do not recreate `docs/REQUIREMENTS.md`; this skill is the source of truth.
- For a behavior change or follow-up, add a new dated section to the most relevant reference (or add a new reference file and list it here) before changing code. Do not rewrite historical dated entries.
- `opensider-tech-design` records **how and why this approach**; `opensider-development` records build/test/release. The VS Code counterpart lives in `../opensider-vscode/.agents/skills/opensider-requirements/`; update both when behavior applies to both plugins.
