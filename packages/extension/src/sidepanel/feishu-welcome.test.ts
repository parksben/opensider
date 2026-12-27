import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isFeishuGroupWelcomeMessage, omitFeishuGroupWelcome } from './feishu-welcome.ts';

test('identifies group welcome messages but keeps main welcome', () => {
  assert.equal(isFeishuGroupWelcomeMessage('welcome-oc_123'), true);
  assert.equal(isFeishuGroupWelcomeMessage('welcome-main'), false);
  assert.equal(isFeishuGroupWelcomeMessage('message-1'), false);
});

test('filters historical group welcome messages', () => {
  const messages = [
    { id: 'welcome-oc_123' },
    { id: 'welcome-main' },
    { id: 'user-1' },
    { id: 'welcome-oc_456' },
  ];
  assert.deepEqual(omitFeishuGroupWelcome(messages).map((item) => item.id), ['welcome-main', 'user-1']);
});
