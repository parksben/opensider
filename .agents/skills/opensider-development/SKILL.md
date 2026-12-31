---
name: opensider-development
description: OpenSider build, local development, repository structure, verification harness and release workflow. Use when setting up the repo, building the extension or Host, locating scripts, running verification, or preparing a local release.
---

# OpenSider development

This skill replaces the former `docs/DEVELOPMENT.md` and is the canonical source for build, local development, verification commands and release procedure.

## References

- [build-and-release.md](./references/build-and-release.md) — local build, workspace, extension packaging, local release procedure (six binaries + zip + checksums), pitfalls.
- [repo-structure-and-verification.md](./references/repo-structure-and-verification.md) — repository tree, script and verification-harness catalog, test commands and sandbox notes.

## Quick commands

```bash
pnpm install
pnpm --filter @opensider/extension build   # extension dist
pnpm build                                 # extension + dist-release/extension.zip
pnpm install-host                          # dev-only local Host install
go test ./...
node --experimental-strip-types --test 'packages/extension/src/**/*.test.ts'
```

Before any behavior/code change also load `../opensider-dev/SKILL.md` and follow `../opensider-dev/references/regression-checklist.md`; release work must pass `../opensider-dev/references/release-checklist.md`.

## Rules

- Do not recreate `docs/DEVELOPMENT.md`; this skill is the source of truth.
- Update the relevant reference here when build, test, harness or release procedure changes.
- The VS Code counterpart lives in `../opensider-vscode/.agents/skills/opensider-development/`.
