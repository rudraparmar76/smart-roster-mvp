import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/app.js';
import { connectWorkspace } from '../server/store.js';
import { summarizeMonth } from '../server/rosters.js';

export async function testWebsite(t, store) {
  const server = createApp(store).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  return async (path, { method = 'GET', data, headers } = {}) => {
    const response = await fetch(url + path, {
      method, headers: { 'Content-Type': 'application/json', ...headers },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    return { code: response.status, body: await response.json() };
  };
}

test('PostgreSQL keeps a monthly draft, validates editing, detects stale saves, and retains it after restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'smart-roster-sql-'));
  let store = await connectWorkspace({ dataDir: directory });
  t.after(async () => { await store.close(); await rm(directory, { recursive: true }); });
  const api = await testWebsite(t, {
    read: () => store.read(), commit: (...args) => store.commit(...args), ping: () => store.ping(),
  });
  const month = '/api/rosters/2026-11';
  const review = () => api(month);
  const send = (path, method, data) => api(path, { method, data });
  let state = (await review()).body;
  assert.equal(state.status, 'empty');
  const generated = await send(month + '/generate', 'POST', { revision: state.revision });
  assert.equal(generated.code, 200, JSON.stringify(generated.body));
  state = (await review()).body;
  assert.equal(state.day, '2026-11-17');
  assert.deepEqual([state.summary.required, state.summary.gaps], [840, 0]);
  assert.equal((await send(month + '/finalize', 'POST', { revision: state.revision })).code, 200);
  const published = (await review()).body;
  assert.equal(published.status, 'published');

  const leave = { start: '2026-11-17', employeeId: 'e01', kind: 'leave', revision: published.revision };
  const saved = await send('/api/availability', 'PUT', leave);
  assert.equal(saved.code, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.impact[0].gaps.map(row => row.after), [1, 1]);
  state = (await review()).body;
  assert.equal(state.status, 'draft');
  assert.equal(state.summary.gaps, 2);
  assert.deepEqual(state.grid['2026-11-18'], published.grid['2026-11-18']);
  assert.equal((await send('/api/availability', 'PUT', leave)).code, 409);
  assert.equal((await send(month + '/finalize', 'POST', { revision: state.revision })).code, 422);
  const invalid = await send(month + '/assignment', 'PUT', {
    revision: state.revision, day: state.day, employeeId: 'e01', mode: 'assign', optionId: 'e01-b01-cs-rt',
  });
  assert.equal(invalid.code, 422);
  assert.equal((await review()).body.revision, state.revision);

  await store.close();
  store = await connectWorkspace({ dataDir: directory });
  assert.equal((await store.read()).absences['2026-11-17'].e01, 'leave');
  const cleared = await send('/api/availability', 'PUT', { ...leave, revision: state.revision, kind: null });
  assert.equal(cleared.code, 200);
  assert.equal((await review()).body.summary.gaps, 0);
  state = (await review()).body;
  const pin = { revision: state.revision, day: state.day, employeeId: 'e01', mode: 'off' };
  assert.equal((await send(month + '/assignment', 'PUT', pin)).code, 200);
  state = (await review()).body;
  assert.equal(state.pins.e01, null);
  assert.equal(state.summary.gaps, 2);
  assert.equal((await send(month + '/generate', 'POST', { revision: state.revision })).code, 200);
  state = (await review()).body;
  assert.equal(state.pins.e01, null);
  assert.equal((await send(month + '/assignment', 'PUT', { ...pin, mode: 'auto', revision: state.revision })).code, 200);
  assert.equal((await review()).body.summary.gaps, 0);
  const final = await store.read();
  await store.close();
  store = await connectWorkspace({ dataDir: directory });
  assert.equal(summarizeMonth(await store.read(), '2026-11').summary.gaps, 0);
  assert.equal((await store.read()).revision, final.revision);
});

test('the database rolls a failed date update back, including the revision', async t => {
  const store = await connectWorkspace();
  t.after(() => store.close());
  const before = await store.read();
  const broken = structuredClone(before);
  broken.absences['2026-11-17'] = { e01: 'invalid' };
  await assert.rejects(store.commit(before.revision, broken, before));
  assert.deepEqual(await store.read(), before);
});

test('what-if requests leave the database unchanged and an old preview cannot be applied', async t => {
  const store = await connectWorkspace();
  t.after(() => store.close());
  const api = await testWebsite(t, store);
  const month = '/api/rosters/2026-11';
  const create = await api(month + '/generate', { method: 'POST', data: { revision: 0 } });
  assert.equal(create.code, 200);
  const before = await store.read();
  const leave = { revision: before.revision, start: '2026-11-17', employeeId: 'e01', kind: 'leave' };

  const preview = await api('/api/availability/preview', { method: 'POST', data: leave });
  assert.equal(preview.code, 200);
  assert.equal(preview.body.revision, before.revision);
  assert.deepEqual(preview.body.impact[0].gaps.map(item => item.processName), ['Customer messages', 'Returns']);
  assert.equal(preview.body.impact[0].assignments[0].name, 'Priya Sharma');
  assert.equal(preview.body.impact[0].assignments[0].after, null);
  assert.deepEqual(await store.read(), before);

  const pin = { revision: before.revision, day: '2026-11-17', employeeId: 'e01', mode: 'off' };
  const manual = await api(month + '/assignment/preview', { method: 'POST', data: pin });
  assert.equal(manual.code, 200);
  assert.equal(manual.body.impact[0].gapsAfter, 2);
  const invalid = await api(month + '/assignment/preview', { method: 'POST', data: {
    ...pin, mode: 'assign', optionId: 'e02-b02-cs',
  } });
  assert.equal(invalid.code, 422);
  const future = await api('/api/availability/preview', { method: 'POST', data: {
    ...leave, start: '2026-12-01', end: '2026-12-02',
  } });
  assert.deepEqual(future.body.withoutRoster, ['2026-12-01', '2026-12-02']);
  assert.deepEqual(await store.read(), before);

  const applied = await api(month + '/assignment', { method: 'PUT', data: pin });
  assert.equal(applied.code, 200);
  const stale = await api('/api/availability', { method: 'PUT', data: leave });
  assert.equal(stale.code, 409);
  assert.equal((await store.read()).absences['2026-11-17'], undefined);
});
