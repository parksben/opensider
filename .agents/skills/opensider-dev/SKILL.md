---
name: opensider-dev
description: OpenSider repository development and change-safety guide. Use when modifying, reviewing, testing, or releasing the browser extension, Go Host, or connector daemon in this repository, especially state persistence/mirrors, session lifecycle, Agent catalog/onboarding, connectors/Feishu, composer, automation, or release work.
---

# OpenSider development

Use this skill together with the repository root `AGENTS.md`.

## Workflow

1. Read root `AGENTS.md` (collaboration rules and critical user-data safety rules).
2. Load the canonical project knowledge skills before editing:
   - **What and why** -> [opensider-requirements](../opensider-requirements/SKILL.md) (references are the canonical requirements; formerly `docs/REQUIREMENTS.md`).
   - **How and why this approach** -> [opensider-tech-design](../opensider-tech-design/SKILL.md) (references are the canonical tech design; formerly `docs/TECH_DESIGN.md`).
   - **Build, test and release** -> [opensider-development](../opensider-development/SKILL.md) plus [release-checklist.md](./references/release-checklist.md) (formerly `docs/DEVELOPMENT.md`).
3. Before touching code, read [regression-checklist.md](./references/regression-checklist.md). For any state, mirror, archive, recovery, persistence or migration change, also read [state-mirror-safety.md](./references/state-mirror-safety.md).
4. Follow docs-before-code: before editing production code, add or update the matching dated section/reference in `opensider-requirements` (what/why) and `opensider-tech-design` (how/why); update them again if implementation reveals a changed contract. Do not recreate `docs/REQUIREMENTS.md`, `docs/TECH_DESIGN.md`, or `docs/DEVELOPMENT.md`.
5. Implement focused, complete changes. Confirm any new user-facing or agent-facing wording with the user before landing it.
6. Validate with the smallest useful tests first, then the required verify harnesses and release gates for the change surface. Rebuild `packages/extension/dist` after the final source edit before running browser harnesses.
7. Commit in English (Conventional Commits) and push immediately; keep commits small.

## Non-negotiable invariants

- Never lose user data during updates, migrations, state writes or manual recovery; see `AGENTS.md` and [state-mirror-safety.md](./references/state-mirror-safety.md).
- Never run destructive commands against live `~/.opensider*` state; verification harnesses use sandboxed temporary HOME directories.
- Partial or stale state must never delete Host sessions, reset panel UI state, unarchive ordinary archived sessions, or discard unknown fields.
- Keep the browser extension and the VS Code sibling repository in parity for shared panel rules; mirror shared fixes and verify both repositories.
- Treat pre-existing test failures honestly: establish a baseline, distinguish them from your change, and never weaken or skip assertions to get green.
- Do not publish a release unless the user explicitly asks; a release requires the full gates in [release-checklist.md](./references/release-checklist.md).
