import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repairCollapsedMessages, hydrateSession } from './persist';
import type { ChatMessage } from './chat-types';

const messages: ChatMessage[] = [
  { id: 'u1', role: 'user', content: [{ type: 'text', text: '[Forked thread context]\n\nUser: inherited question\n\nAssistant: inherited answer' }], createdAt: new Date() },
  { id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'first answer' }], createdAt: new Date() },
  { id: 'u2', role: 'user', content: [{ type: 'text', text: 'second question' }], createdAt: new Date() },
  { id: 'a2', role: 'assistant', content: [{ type: 'text', text: 'second answer' }], createdAt: new Date() },
];
test('fork wrapper cannot discard subsequent structured conversation turns', () => {
  assert.deepEqual(repairCollapsedMessages(messages).map(m => m.id), ['u1', 'a1', 'u2', 'a2']);
});
test('recovery hydration preserves all original message IDs and first prompt', () => {
  const session = hydrateSession({ id: 'r', recoveryPending: true, title: 'Recovery', createdAt: '', updatedAt: '', todos: [], messages: messages.map(m => ({ ...m, createdAt: m.createdAt.toISOString() })) });
  assert.deepEqual(session.messages.map(m => m.id), messages.map(m => m.id));
  assert.deepEqual(session.messages[0].content, messages[0].content);
});
