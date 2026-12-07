import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeRecoveredSessions } from './recovery-merge';

test('adds recovery without replacing current messages or unrelated mirror sessions', () => {
  const active = { id: 'active', text: 'live' };
  const current = [active];
  const result = mergeRecoveredSessions(current, [{ id: 'active', text: 'stale', recoveryPending: true }, { id: 'restored', text: 'history', recoveryPending: true }, { id: 'ordinary', text: 'old' }]);
  assert.deepEqual(result.map(s => s.id), ['restored', 'active']);
  assert.equal(result[1], active);
  assert.equal(mergeRecoveredSessions(result, result), result);
});
