import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSandbox, launchSandbox, loadPlaywright, waitForWorker } from './lib/sandbox.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'packages/extension/dist');
const sandbox = createSandbox({ root, dist, prefix: 'opensider-cache-' });
const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, { dist, sandbox, env: { FAKE_ACP_CHUNKS: '100', FAKE_ACP_CHUNK_MS: '100' } });
try {
  const worker = await waitForWorker(context);
  const now = new Date().toISOString();
  const history = 'synthetic history '.repeat(4 * 1024 * 1024);
  await worker.evaluate(async ({ now, history }) => {
    await chrome.storage.local.set({ 'opensider/state': {
      version: 1, savedAt: now, locale: 'en', theme: 'dark', selectedId: 'active',
      selectedProviderId: 'copilot', onboardingCompleted: true, sessionsOpen: false,
      sessions: [
        { id: 'active', title: 'Cache test', createdAt: now, updatedAt: now, messages: [], todos: [] },
        { id: 'history', title: 'Large history', pinnedAt: now, createdAt: now, updatedAt: now, todos: [], messages: [
          { id: 'old', role: 'assistant', createdAt: now, durationMs: 1, content: [{ type: 'text', text: history }] },
        ] },
      ],
    } });
  }, { now, history });
  const panel = await context.newPage();
  panel.on('pageerror', error => console.log('panel error', error.message));
  await panel.addInitScript(() => {
    globalThis.__opensiderReadCache = () => new Promise((resolve, reject) => {
      const open = indexedDB.open('opensider-ui', 1);
      open.onerror = () => reject(String(open.error));
      open.onsuccess = () => {
        const db = open.result;
        const store = db.transaction('state', 'readonly').objectStore('state');
        const metaReq = store.get('meta');
        metaReq.onsuccess = () => {
          const meta = metaReq.result;
          if (!meta || meta.cacheFormat !== 2) {
            const legacy = store.get('current');
            legacy.onsuccess = () => { db.close(); resolve(legacy.result); };
            return;
          }
          const order = Array.isArray(meta.sessionOrder) ? meta.sessionOrder : [];
          if (order.length === 0) {
            db.close();
            resolve({ ...meta, sessions: [] });
            return;
          }
          const sessions = new Array(order.length);
          let remaining = order.length;
          order.forEach((id, index) => {
            const row = store.get('session:' + id);
            row.onsuccess = () => {
              sessions[index] = row.result;
              remaining -= 1;
              if (remaining === 0) {
                db.close();
                resolve({ ...meta, sessions: sessions.filter(Boolean) });
              }
            };
          });
        };
      };
    });
  });
  await panel.goto(`chrome-extension://${sandbox.extensionId}/src/sidepanel/index.html`);
  const composer = panel.locator('[contenteditable="true"]');
  await composer.waitFor({ timeout: 40000 });
  await panel.waitForFunction(async () => {
    const state = (await chrome.storage.local.get('opensider/state'))['opensider/state'];
    return state?.sessions?.length === 0;
  });
  const cacheInfo = () => panel.evaluate(async () => {
    const value = await globalThis.__opensiderReadCache();
    return { sessions: value.sessions.length, historyLength: value.sessions.find(s => s.id === 'history').messages[0].content[0].text.length };
  });
  assert.equal((await cacheInfo()).historyLength, history.length);
  const settings = await worker.evaluate(async () => (await chrome.storage.local.get('opensider/state'))['opensider/state']);
  assert.ok(JSON.stringify(settings).length < 4096);
  console.log(`ok legacy migration: ${history.length} history characters retained; settings ${JSON.stringify(settings).length} bytes`);
  // Wait for the initial Host mirror seed to land before injecting the recovery fixture;
  // otherwise the large state upload can race the reload below and overwrite the mirror.
  for (let i = 0; i < 100; i += 1) {
    const mirror = join(sandbox.home, '.opensider/ui-state.json');
    if (existsSync(mirror)) {
      try {
        const parsed = JSON.parse(readFileSync(mirror, 'utf8'));
        if (parsed.sessions?.some((session) => session.id === 'active')) break;
      } catch {}
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  writeFileSync(join(sandbox.home, '.opensider/recovered-sessions.json'), JSON.stringify({ savedAt: new Date().toISOString(), sessions: [{ id: 'recovered-test', recoveryPending: true, title: 'Recovered fixture', titleManual: true, createdAt: now, updatedAt: now, pinnedAt: now, messages: [{ id: 'recovered-message', role: 'user', createdAt: now, content: [{ type: 'text', text: 'Recovered fixture message' }] }], todos: [], artifacts: [] }] }));
  const persisted = await panel.evaluate(() => globalThis.__opensiderReadCache());
  writeFileSync(join(sandbox.home, '.opensider/ui-state.json'), JSON.stringify(persisted));
  await panel.reload();
  await composer.waitFor({ timeout: 40000 });
  await panel.waitForFunction(() => document.body.innerText.includes('Cache test'));
  await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'reconnect' }));
  await panel.waitForTimeout(2000);
  await panel.evaluate(() => {
    const port = chrome.runtime.connect({ name: 'sidebar' });
    port.postMessage({ type: 'hello' });
    globalThis.testRecoveryPort = port;
  });
  assert.equal((await cacheInfo()).historyLength, history.length);
  await panel.waitForFunction(async () => {
    const value = await globalThis.__opensiderReadCache();
    return value?.sessions?.some(session => session.id === 'recovered-test');
  }, null, { timeout: 30000 });
  await panel.getByRole('button', { name: 'Pin sidebar', exact: true }).click();
  await panel.waitForTimeout(3000);
  await panel.locator('[data-session-id="recovered-test"]').waitFor({ state: 'visible' });
  await panel.locator('[data-session-id="recovered-test"]').getByText('Recovered fixture', { exact: true }).click();
  await panel.getByText('Recovered fixture message', { exact: true }).waitFor({ state: 'visible' });
  await panel.locator('[data-session-id="active"]').getByText('Cache test', { exact: true }).click();
  console.log('ok recovered session is visible and its transcript loads on click');
  console.log('ok recovered session merges into panel state despite existing cached history');
  console.log('ok large history survives reload');
  await panel.evaluate(() => {
    const port = chrome.runtime.connect({ name: 'sidebar' });
    port.postMessage({ type: 'agent.connect', providerId: 'copilot' });
    globalThis.testAgentPort = port;
  });
  await panel.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent.includes('Auto')), null, { timeout: 40000 });
  await composer.fill('Run a streaming turn');
  await panel.keyboard.press('Enter');
  await panel.locator('.cs-composer.is-running').waitFor({ timeout: 30000 });
  // A running turn is checkpointed on a 5s interval; a tick can land during agent
  // startup before the first assistant chunk. Poll across more than one interval while
  // the turn is still running instead of asserting at one fixed wall-clock offset.
  let runningCheckpoint = false;
  for (let i = 0; i < 32 && !runningCheckpoint; i += 1) {
    await panel.waitForTimeout(250);
    try {
      const checkpoint = JSON.parse(readFileSync(join(sandbox.home, '.opensider/sessions/active.json'), 'utf8'));
      runningCheckpoint = checkpoint.messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.content.some((part) => part.type === 'text' && part.text.includes('T1.')),
      );
    } catch {
      // the checkpoint file may not exist yet
    }
  }
  assert.ok(runningCheckpoint, 'running transcript must reach disk before turn end');
  console.log('ok running transcript checkpoint reaches Host disk before turn ends');
  const started = Date.now();
  await composer.fill('Typing while the agent streams');
  assert.equal(await composer.innerText(), 'Typing while the agent streams');
  console.log(`ok input while streaming: ${Date.now() - started}ms`);
  const hostLog = join(sandbox.home, '.opensider/host.log');
  const countWrites = () => (readFileSync(hostLog, 'utf8').match(/ui.state.set/g) || []).length;
  await panel.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await panel.waitForTimeout(1000);
  const writes = countWrites();
  await panel.evaluate(() => { for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('pagehide')); });
  await panel.waitForTimeout(1000);
  assert.ok(countWrites() <= writes + 1, 'repeated flushes must not write unchanged full mirrors');
  console.log('ok repeated hide events do not create duplicate mirror writes');
} finally {
  await context.close();
  rmSync(sandbox.dir, { recursive: true, force: true });
  rmSync(sandbox.profile, { recursive: true, force: true });
}
