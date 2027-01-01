import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeMissingHostSessions, mergeRecoveredSessions } from './recovery-merge.ts';

test('adds recovery without replacing current messages or unrelated mirror sessions', () => {
  const active = { id: 'active', text: 'live' };
  const current = [active];
  const result = mergeRecoveredSessions(current, [{ id: 'active', text: 'stale', recoveryPending: true }, { id: 'restored', text: 'history', recoveryPending: true }, { id: 'ordinary', text: 'old' }]);
  assert.deepEqual(result.map(s => s.id), ['restored', 'active']);
  assert.equal(result[1], active);
  assert.equal(mergeRecoveredSessions(result, result), result);
});

test('heals a partial local cache with history-bearing host sessions without replacing live ones', () => {
  const live = { id: 'feishu-main', pinnedAt: '9999-12-31T23:59:59.999Z', messages: [{ id: 'live' }], text: 'live' };
  const result = mergeMissingHostSessions(
    [live],
    [
      live,
      { id: 'lost-group', messages: [{ id: 'history' }] },
      { id: 'lost-empty-pinned', pinnedAt: '2026-12-31T00:00:00.000Z', messages: [] },
      { id: 'empty', messages: [] },
      { id: 'archived', archivedAt: '2026-12-31T00:00:00.000Z', messages: [{ id: 'old' }] },
    ],
  );
  assert.deepEqual(result.map((session) => session.id), ['lost-group', 'lost-empty-pinned', 'feishu-main']);
  assert.equal(result[2], live);
  assert.equal(mergeMissingHostSessions(result, result), result);
});

test('upgrades a metadata-only placeholder when the host mirror carries its transcript', () => {
  const placeholder = { id: 'recovered', recoveryPending: true, archivedAt: '2026-12-31T00:00:00.000Z', messages: [] as unknown[] };
  const host = { id: 'recovered', recoveryPending: true, messages: [{ id: 'history' }] };
  const result = mergeMissingHostSessions([placeholder], [host]);
  assert.equal(result.length, 1);
  assert.equal(result[0], host);
  assert.equal(mergeMissingHostSessions(result, [host]), result);
});

test('does not unarchive an ordinary archived session from a stale mirror', () => {
  const archived = { id: 'old1', archivedAt: '2026-12-31T00:00:00.000Z', messages: [] as unknown[] };
  const staleHost = { id: 'old1', messages: [{ id: 'history' }] };
  const result = mergeMissingHostSessions([archived], [staleHost]);
  assert.equal(result[0], archived);
});

test('never resurrects a tombstoned host session', () => {
  const deletedAt = '2027-01-01T00:10:00.000Z';
  const live = { id: 'live', updatedAt: '2027-01-01T00:00:00.000Z', messages: [{ id: 'm' }] };
  const gone = { id: 'gone', updatedAt: '2027-01-01T00:00:00.000Z', messages: [{ id: 'old' }] };
  const result = mergeMissingHostSessions([live], [live, gone], { gone: deletedAt });
  assert.deepEqual(result.map((session) => session.id), ['live']);
});

test('a host tombstone removes a session from live memory and recovery additions', () => {
  const deletedAt = '2027-01-01T00:10:00.000Z';
  const live = { id: 'live', updatedAt: '2027-01-01T00:00:00.000Z', messages: [{ id: 'm' }] };
  const stale = { id: 'stale', updatedAt: '2027-01-01T00:00:00.000Z', messages: [{ id: 'old' }] };
  const result = mergeMissingHostSessions([live, stale], [live], { stale: deletedAt });
  assert.deepEqual(result.map((session) => session.id), ['live']);
  const recovered = mergeRecoveredSessions(
    [live],
    [{ id: 'recovered', updatedAt: '2027-01-01T00:00:00.000Z', recoveryPending: true }],
    { recovered: deletedAt },
  );
  assert.deepEqual(recovered.map((session) => session.id), ['live']);
});
