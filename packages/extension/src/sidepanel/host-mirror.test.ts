import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acceptHostMirror, hostAddsHistory, preferHostState, type StateSnapshot } from "./host-mirror.ts";

/**
 * A state as the panel holds it. `messages` decides whether it "has history" (that is what
 * the recovery path keys on) and `savedAt` is what the age comparisons use.
 */
function state(savedAt: string, messages: unknown[] = [{ role: "user" }], provider = "hermes"): StateSnapshot {
  return { savedAt, sessions: [{ messages }], selectedProviderId: provider } as unknown as StateSnapshot;
}

const sessions = (messages: unknown[] = [{ role: "user" }]) => [{ messages }];

describe("acceptHostMirror", () => {
  it("refuses a mirror while a turn is running", () => {
    // The whole point: a running turn's transcript is deliberately not persisted, so any
    // mirror from disk is behind. Applying it mid-turn wipes live output and reverts the
    // agent the user just switched to.
    assert.equal(
      acceptHostMirror({
        host: state("2026-11-17T09:00:10.000Z"),
        local: state("2026-11-17T09:00:00.000Z"),
        memorySessions: sessions(),
        running: 1,
        wroteAt: Date.parse("2026-11-17T09:00:00.000Z"),
        dirty: false,
      }),
      false,
    );
  });

  it("refuses a mirror we already superseded by our own write", () => {
    // A 59MB state takes seconds to land on the host; its echo can still carry the state
    // from before a switch. Newer-than-our-last-write is the only case worth applying.
    assert.equal(
      acceptHostMirror({
        host: state("2026-11-17T09:00:00.000Z"),
        local: state("2026-11-17T08:00:00.000Z"),
        memorySessions: sessions(),
        running: 0,
        wroteAt: Date.parse("2026-11-17T09:00:05.000Z"),
        dirty: false,
      }),
      false,
    );
  });

  it("refuses a mirror while our own write is still in the debounce window", () => {
    assert.equal(
      acceptHostMirror({
        host: state("2026-11-17T09:00:10.000Z"),
        local: state("2026-11-17T08:00:00.000Z"),
        memorySessions: sessions(),
        running: 0,
        wroteAt: Date.parse("2026-11-17T09:00:00.000Z"),
        dirty: true,
      }),
      false,
    );
  });

  it("takes a genuinely newer mirror (another window wrote it)", () => {
    assert.equal(
      acceptHostMirror({
        host: state("2026-11-17T09:00:10.000Z"),
        local: state("2026-11-17T09:00:00.000Z"),
        memorySessions: sessions(),
        running: 0,
        wroteAt: Date.parse("2026-11-17T09:00:00.000Z"),
        dirty: false,
      }),
      true,
    );
  });

  it("still recovers the sessions after a reinstall", () => {
    // Fresh profile: the panel has an empty session, the host mirror carries the history.
    // This is the one thing the mirror exists for, so it must keep working even though the
    // mirror is older than the empty state the panel just wrote.
    assert.equal(
      acceptHostMirror({
        host: state("2026-11-10T09:00:00.000Z"),
        local: state("2026-11-17T09:00:00.000Z", []),
        memorySessions: sessions([]),
        running: 0,
        wroteAt: Date.parse("2026-11-17T09:00:00.000Z"),
        dirty: false,
      }),
      true,
    );
  });

  it("ignores a mirror with no history at all", () => {
    assert.equal(
      acceptHostMirror({
        host: state("2026-11-17T09:00:10.000Z", []),
        local: state("2026-11-17T09:00:00.000Z"),
        memorySessions: sessions(),
        running: 0,
        wroteAt: 0,
        dirty: false,
      }),
      false,
    );
  });

  it("applies the mirror before anything is hydrated", () => {
    assert.equal(
      acceptHostMirror({
        host: state("2026-11-17T09:00:10.000Z"),
        local: null,
        memorySessions: [],
        running: 0,
        wroteAt: 0,
        dirty: false,
      }),
      true,
    );
  });

  it("does not re-apply a mirror whose extra sessions are already in memory", () => {
    const local = {
      savedAt: "2026-11-17T09:00:10.000Z",
      sessions: [
        { id: "feishu-main", messages: [{ role: "user" }] },
        { id: "recovered", acpSessionId: "acp" },
      ],
    } satisfies StateSnapshot;
    const host = {
      savedAt: "2026-11-17T09:00:10.000Z",
      sessions: [
        ...local.sessions,
        { id: "important-group", messages: [{ role: "user" }, { role: "assistant" }] },
      ],
    } satisfies StateSnapshot;
    // A recovery-only push already merged important-group into live memory. The slow
    // full mirror that follows must not replace UI state (drawer pin, draft, active tab).
    assert.equal(
      acceptHostMirror({
        host,
        local,
        memorySessions: host.sessions,
        running: 0,
        wroteAt: Date.parse("2026-11-17T09:00:10.000Z"),
        dirty: false,
      }),
      false,
    );
  });

  it("does not apply a mirror to upgrade a metadata-only recovery placeholder after our write", () => {
    const local = {
      savedAt: "2026-11-17T09:00:10.000Z",
      sessions: [{ id: "feishu-main", messages: [{ role: "user" }] }],
    } satisfies StateSnapshot;
    const memory = [
      ...local.sessions,
      { id: "recovered", archivedAt: "2026-11-17T08:00:00.000Z", messages: [] },
    ];
    const host = {
      savedAt: "2026-11-17T09:00:10.000Z",
      sessions: [
        ...local.sessions,
        { id: "recovered", recoveryPending: true, messages: [{ role: "user" }, { role: "assistant" }] },
      ],
    } satisfies StateSnapshot;
    // The placeholder is already known by id; mergeMissingHostSessions upgrades it
    // without replacing ui.state (drawer pin, draft, active tab).
    assert.equal(
      acceptHostMirror({
        host,
        local,
        memorySessions: memory,
        running: 0,
        wroteAt: Date.parse("2026-11-17T09:00:10.000Z"),
        dirty: false,
      }),
      false,
    );
  });

  it("heals a partial local cache from a host mirror that has strictly more sessions", () => {
    const local = {
      savedAt: "2026-11-17T09:00:10.000Z",
      sessions: [
        { id: "feishu-main", messages: [{ role: "user" }] },
        { id: "recovered", acpSessionId: "acp" },
      ],
    } satisfies StateSnapshot;
    const host = {
      savedAt: "2026-11-17T08:00:00.000Z",
      sessions: [
        ...local.sessions,
        { id: "important-group", messages: [{ role: "user" }, { role: "assistant" }] },
      ],
    } satisfies StateSnapshot;
    assert.equal(preferHostState(local, host), true);
    assert.equal(
      acceptHostMirror({
        host,
        local,
        memorySessions: local.sessions,
        running: 0,
        wroteAt: Date.parse("2026-11-17T09:00:10.000Z"),
        dirty: false,
      }),
      true,
    );
    // A local snapshot with its own extra session is not a strict subset, so the newer
    // savedAt still decides.
    const divergent = { ...local, sessions: [...local.sessions, { id: "local-new", messages: [{ role: "user" }] }] };
    assert.equal(preferHostState(divergent, host), false);
  });
});

describe("tombstoned sessions", () => {
  it("ignores a tombstoned host-only session when detecting missing history", () => {
    const deletedAt = "2027-01-01T00:10:00.000Z";
    const live = { id: "live", updatedAt: "2027-01-01T00:00:00.000Z", messages: [{ role: "user" }] };
    const gone = { id: "gone", updatedAt: "2027-01-01T00:00:00.000Z", messages: [{ role: "user" }] };
    const local = { savedAt: "2027-01-01T00:09:00.000Z", deletedSessions: { gone: deletedAt }, sessions: [live] } as StateSnapshot;
    const host = { savedAt: "2027-01-01T00:12:00.000Z", sessions: [live, gone] } as StateSnapshot;
    assert.equal(hostAddsHistory(local, host), false);
  });

  it("does not treat a host mirror's tombstoned copy as recovery history", () => {
    const deletedAt = "2027-01-01T00:10:00.000Z";
    const live = { id: "live", updatedAt: "2027-01-01T00:00:00.000Z", messages: [{ role: "user" }] };
    const gone = { id: "gone", updatedAt: "2027-01-01T00:00:00.000Z", messages: [{ role: "user" }] };
    const local = { savedAt: "2027-01-01T00:09:00.000Z", deletedSessions: { gone: deletedAt }, sessions: [live] } as StateSnapshot;
    const host = { savedAt: "2027-01-01T00:05:00.000Z", sessions: [live, gone] } as StateSnapshot;
    assert.equal(
      acceptHostMirror({
        host,
        local,
        memorySessions: local.sessions,
        running: 0,
        wroteAt: Date.parse("2027-01-01T00:09:00.000Z"),
        dirty: false,
      }),
      false,
    );
  });
});
