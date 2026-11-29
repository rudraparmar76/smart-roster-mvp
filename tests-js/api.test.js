import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../server/app.js';
import { connectWorkspace } from '../server/store.js';
import { finalizeRoster, generateRoster, summarizeMonth } from '../server/rosters.js';
import { seedCatalog } from '../server/calendar.js';

const firstManager = { username: 'owner-test', name: 'Roster Owner', password: 'example-owner-password' };
const reason = 'Verify the scheduling change';

async function testWebsite(t, store, initialCookie, hosted = false) {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const publicOrigin = hosted ? url.replace('http:', 'https:') : undefined;
  server.on('request', createApp(store, { publicOrigin }));
  let cookie = initialCookie;
  const request = async (path, { method = 'GET', data, headers } = {}) => {
    const response = await fetch(url + path, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const session = response.headers.get('set-cookie');
    if (session) cookie = session.split(';')[0];
    const csv = response.headers.get('content-type')?.startsWith('text/csv');
    return {
      code: response.status,
      body: csv ? Buffer.from(await response.arrayBuffer()) : await response.json(),
      headers: response.headers,
    };
  };
  request.cookie = () => cookie;
  request.publicOrigin = publicOrigin;
  return request;
}

test('hosted setup is provisioned once and only the configured website can change a roster', async t => {
  const store = await connectWorkspace();
  t.after(() => store.close());
  const api = await testWebsite(t, store, undefined, true);
  const send = (path, data, headers = {}) => api(path, {
    method: 'POST', data, headers: { Origin: api.publicOrigin, ...headers },
  });
  assert.deepEqual((await api('/api/auth/status')).body, { user: null, needsSetup: false });
  assert.equal((await send('/api/auth/setup', firstManager)).code, 403);
  assert.equal(await store.accounts.needsSetup(), true);
  const credentials = { ownerPassword: firstManager.password, reviewerPassword: 'example-reviewer-password' };
  await Promise.all([store.accounts.provisionHosted(credentials), store.accounts.provisionHosted(credentials)]);
  assert.deepEqual((await store.accounts.list()).map(({ username, owner }) => [username, owner]),
    [['assessor', false], ['workspace-owner', true]]);
  const reviewer = { username: 'assessor', password: credentials.reviewerPassword };
  assert.equal((await send('/api/auth/login', reviewer, { Origin: 'https://another.example.com' })).code, 403);
  const login = await send('/api/auth/login', reviewer);
  assert.equal(login.code, 200);
  assert.match(login.headers.get('set-cookie'), /Secure; HttpOnly; SameSite=Strict|HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await api('/api/catalog')).body.catalog.employees.length, 32);
  assert.equal((await api('/api/auth/managers')).code, 403);
});

test('PostgreSQL keeps a monthly draft, validates editing, detects stale saves, and retains it after restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'smart-roster-sql-'));
  let store = await connectWorkspace({ dataDir: directory });
  t.after(async () => { await store.close(); await rm(directory, { recursive: true }); });
  let api = await testWebsite(t, store);
  assert.equal((await api('/api/auth/setup', { method: 'POST', data: firstManager })).code, 200);
  const month = '/api/rosters/2026-11';
  const review = () => api(month);
  const send = (path, method, data) => api(path, { method, data: { reason, ...data } });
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
  api = await testWebsite(t, store, api.cookie());
  assert.equal((await api('/api/auth/status')).body.user.username, firstManager.username);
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
  assert.equal((await api('/api/auth/setup', { method: 'POST', data: firstManager })).code, 200);
  const month = '/api/rosters/2026-11';
  const create = await api(month + '/generate', { method: 'POST', data: { revision: 0, reason } });
  assert.equal(create.code, 200);
  const before = await store.read();
  const historyBefore = await store.audit.list({});
  const leave = { revision: before.revision, start: '2026-11-17', employeeId: 'e01', kind: 'leave' };

  const preview = await api('/api/availability/preview', { method: 'POST', data: leave });
  assert.equal(preview.code, 200);
  assert.equal(preview.body.revision, before.revision);
  assert.deepEqual(preview.body.impact[0].gaps.map(item => item.processName), ['Customer messages', 'Returns']);
  assert.equal(preview.body.impact[0].assignments[0].name, 'Priya Sharma');
  assert.equal(preview.body.impact[0].assignments[0].after, null);
  assert.deepEqual(preview.body.backups.filter(item => item.brandName === 'Juniper & Co').map(item => item.missing), [1, 1]);
  const backup = { day: leave.start, processId: 'b01-rt' };
  const checked = await api('/api/availability/preview/backups', { method: 'POST', data: { ...leave, backup } });
  assert.equal(checked.code, 200);
  assert.deepEqual(checked.body.candidates, []);
  assert.deepEqual(checked.body.unavailable, [{ employeeId: 'e01', name: 'Priya Sharma', reasons: ['Approved leave'] }]);
  const wrongDate = await api('/api/availability/preview/backups', {
    method: 'POST', data: { ...leave, backup: { ...backup, day: '2026-11-18' } },
  });
  assert.equal(wrongDate.code, 422);

  const saturday = '2026-11-21';
  const staffed = summarizeMonth(before, '2026-11', saturday).report.coverage.find(row => row.processId === 'b24-cs');
  const substitute = await api('/api/availability/preview', { method: 'POST', data: {
    revision: before.revision, start: saturday, employeeId: staffed.assigned[0], kind: 'unavailable',
  } });
  assert.equal(substitute.code, 200);
  const covered = substitute.body.backups.find(item => item.processId === 'b24-cs');
  assert.equal(covered.missing, 0);
  assert.equal(covered.required, 2);
  assert.equal(covered.automaticallyAssigned.length, 1);
  assert.deepEqual(await store.read(), before);

  const pin = { revision: before.revision, day: '2026-11-17', employeeId: 'e01', mode: 'off' };
  const manual = await api(month + '/assignment/preview', { method: 'POST', data: pin });
  assert.equal(manual.code, 200);
  assert.equal(manual.body.impact[0].gapsAfter, 2);
  const manualBackup = await api(month + '/assignment/preview/backups', { method: 'POST', data: { ...pin, backup } });
  assert.deepEqual(manualBackup.body.unavailable[0].reasons, ['Manual roster choice on this date']);
  const invalid = await api(month + '/assignment/preview', { method: 'POST', data: {
    ...pin, mode: 'assign', optionId: 'e02-b02-cs',
  } });
  assert.equal(invalid.code, 422);
  const future = await api('/api/availability/preview', { method: 'POST', data: {
    ...leave, start: '2026-12-01', end: '2026-12-02',
  } });
  assert.deepEqual(future.body.withoutRoster, ['2026-12-01', '2026-12-02']);
  assert.deepEqual(await store.read(), before);
  assert.deepEqual(await store.audit.list({}), historyBefore);

  const applied = await api(month + '/assignment', { method: 'PUT', data: { ...pin, reason } });
  assert.equal(applied.code, 200);
  const stale = await api('/api/availability', { method: 'PUT', data: { ...leave, reason } });
  assert.equal(stale.code, 409);
  assert.equal((await api('/api/availability/preview/backups', {
    method: 'POST', data: { ...leave, backup },
  })).code, 409);
  assert.equal((await store.read()).absences['2026-11-17'], undefined);
});

test('audit records the signed-in author, time, reason, exact changes and one entry per saved revision', async t => {
  const store = await connectWorkspace();
  t.after(() => store.close());
  const api = await testWebsite(t, store);
  const send = (path, data, method = 'POST') => api(path, { method, data });
  assert.equal((await api('/api/audit')).code, 401);
  assert.equal((await api('/api/catalog')).code, 401);
  assert.equal((await api('/api/auth/status')).body.needsSetup, true);
  const signed = await send('/api/auth/setup', firstManager);
  assert.equal(signed.body.user.owner, true);
  assert.equal((await send('/api/auth/setup', firstManager)).code, 409);
  const manager = { username: 'shift-manager', name: 'Shift Manager', password: 'example-shift-password' };
  assert.equal((await send('/api/auth/managers', manager)).code, 201);
  const generation = await send('/api/rosters/2026-11/generate', { revision: 0, reason: 'Prepare the monthly draft' });
  assert.equal(generation.code, 200, JSON.stringify(generation.body));
  const previousCookie = api.cookie();
  assert.equal((await send('/api/auth/logout')).code, 200);
  assert.equal((await api('/api/audit', { headers: { Cookie: previousCookie } })).code, 401);
  assert.equal((await send('/api/auth/login', { ...manager, password: 'wrong-password' })).code, 401);
  assert.equal((await send('/api/auth/login', manager)).body.user.owner, false);
  assert.equal((await send('/api/auth/managers', firstManager)).code, 403);
  const leave = { revision: generation.body.revision, start: '2026-11-17', employeeId: 'e01', kind: 'leave' };
  assert.equal((await send('/api/availability', leave, 'PUT')).code, 400);
  assert.equal((await send('/api/availability/preview', leave)).code, 200);
  assert.equal((await api('/api/audit')).body.entries.length, 1);
  const applied = await send('/api/availability', {
    ...leave, actor: { name: 'Wrong actor' }, reason: 'Approved time off',
  }, 'PUT');
  assert.equal(applied.code, 200, JSON.stringify(applied.body));
  const history = (await api('/api/audit')).body;
  assert.deepEqual(history.entries.map(item => item.actorName), [manager.name, firstManager.name]);
  assert.equal(history.entries[0].actorUsername, manager.username);
  assert.equal(history.entries[0].reason, 'Approved time off');
  assert.ok(Number.isFinite(Date.parse(history.entries[0].at)));
  assert.equal((await api('/api/audit?action=availability')).body.entries.length, 1);
  const details = (await api('/api/audit/' + applied.body.revision)).body.detail;
  assert.deepEqual(details.before, [{ day: leave.start, availability: 'No recorded absence' }]);
  assert.deepEqual(details.after, [{ day: leave.start, availability: 'Approved leave' }]);
  assert.equal(details.impact[0].assignments[0].before, 'Juniper & Co · Customer messages, Returns');
  assert.equal(details.impact[0].gaps.length, 2);

  const noChange = await send('/api/availability', { ...leave, revision: applied.body.revision, reason }, 'PUT');
  assert.equal(noChange.body.revision, applied.body.revision);
  assert.equal((await send('/api/availability', { ...leave, reason }, 'PUT')).code, 409);
  assert.equal((await api('/api/audit')).body.entries.length, 2);
  const holiday = await send('/api/catalog/holidays', {
    revision: applied.body.revision, reason: 'An additional client closure', record: { name: 'Client closure', day: '2026-12-11' },
  });
  assert.equal(holiday.code, 200, JSON.stringify(holiday.body));
  const setting = (await api('/api/audit/' + holiday.body.revision)).body;
  assert.equal(setting.target, 'Holiday · Client closure');
  assert.deepEqual(setting.detail.after, { day: '2026-12-11', name: 'Client closure' });
});

test('a failed audit insert rolls back the roster data as well as the revision', async t => {
  const store = await connectWorkspace();
  t.after(() => store.close());
  const before = await store.read();
  const proposed = structuredClone(before);
  proposed.absences['2026-11-17'] = { e01: 'leave' };
  await assert.rejects(store.commit(before.revision, proposed, before, {
    actor: { id: 'does-not-exist', username: 'missing', name: 'Unknown manager' },
    action: 'availability', target: 'Priya Sharma', reason, detail: {},
  }), error => error.code === '23503');
  assert.deepEqual(await store.read(), before);
  assert.deepEqual((await store.audit.list({})).entries, []);
});

test('an existing workspace keeps its catalog and roster when the audit tables are installed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'smart-roster-upgrade-'));
  t.after(() => rm(directory, { recursive: true }));
  const oldDb = new PGlite(directory);
  try {
    const schema = await readFile(new URL('../server/schema.sql', import.meta.url), 'utf8');
    await oldDb.exec(schema.split('CREATE SCHEMA IF NOT EXISTS smart_roster_private')[0]);
    const sample = JSON.parse(await readFile(new URL('../server/sample.json', import.meta.url), 'utf8'));
    const { catalog } = seedCatalog(sample);
    catalog.employees[0].name = 'Existing employee record';
    await oldDb.query('INSERT INTO smart_roster_workspaces (id, revision, catalog) VALUES ($1, $2, $3)',
      ['operations', 7, JSON.stringify(catalog)]);
    await oldDb.exec(`INSERT INTO smart_roster_months (workspace_id, month, status) VALUES ('operations', '2026-11', 'draft');
      INSERT INTO smart_roster_days (workspace_id, month, day, assignments, pins) VALUES
      ('operations', '2026-11', '2026-11-17', '[{"employeeId":"e01","optionId":"e01-b01-cs-rt"}]', '{}');`);
  } finally {
    await oldDb.close();
  }
  const store = await connectWorkspace({ dataDir: directory });
  try {
    const state = await store.read();
    assert.equal(state.revision, 7);
    assert.equal(state.catalog.employees[0].name, 'Existing employee record');
    assert.equal(state.rosters['2026-11'].days['2026-11-17'].assignments[0].employeeId, 'e01');
    assert.equal(await store.accounts.needsSetup(), true);
    assert.deepEqual((await store.audit.list({})).entries, []);
  } finally {
    await store.close();
  }
});

test('CSV export is signed-in, scoped, fixed at finalization, and removed when the month becomes a draft', async t => {
  const store = await connectWorkspace();
  t.after(() => store.close());
  const api = await testWebsite(t, store);
  const month = '/api/rosters/2026-11';
  const path = month + '/export.csv';
  const send = (url, data, method = 'POST') => api(url, { method, data: { reason, ...data } });
  assert.equal((await api(path)).code, 401);
  await send('/api/auth/setup', firstManager);
  assert.equal((await api(path)).code, 409);
  const generated = await send(month + '/generate', { revision: 0 });
  assert.equal(generated.code, 200);
  assert.equal((await api(path)).code, 409);
  const finalized = await send(month + '/finalize', { revision: generated.body.revision });
  assert.equal(finalized.code, 200, JSON.stringify(finalized.body));
  const state = (await api(month)).body;
  assert.equal(state.exportAvailable, true);
  assert.equal(state.exportPods.find(pod => pod.id === 'pod-1').name, 'Customer Experience');

  const historyBefore = await store.audit.list({});
  const company = await api(path);
  assert.equal(company.code, 200);
  assert.match(company.headers.get('content-type'), /^text\/csv;\s*charset=utf-8$/i);
  assert.match(company.headers.get('content-disposition'), /attachment; filename=("?)smart-roster-2026-11\.csv\1$/);
  assert.deepEqual([...company.body.subarray(0, 3)], [239, 187, 191]);
  const lines = company.body.toString('utf8').slice(1).trimEnd().split('\r\n');
  assert.equal(lines[0], '"Date","Employee","Pod","Brand","Work areas","Status"');
  assert.equal(lines.length, 1 + 30 * 32);
  assert.ok(lines.includes('"2026-11-17","Priya Sharma","Customer Experience","Juniper & Co","Customer messages | Returns","Working"'));
  assert.ok(lines.includes('"2026-11-12","Priya Sharma","Customer Experience","","","Holiday off"'));
  assert.ok(lines.some(row => row.endsWith(',"Approved leave"')));

  const scoped = await api(path + '?pod=pod-1');
  assert.match(scoped.headers.get('content-disposition'), /smart-roster-2026-11-customer-experience\.csv/);
  const scopedRows = scoped.body.toString('utf8').trimEnd().split('\r\n').slice(1);
  assert.equal(scopedRows.length, 30 * 8);
  assert.ok(scopedRows.every(row => row.includes(',"Customer Experience",')));
  assert.equal((await api(path + '?pod=missing')).code, 404);
  assert.deepEqual(await store.audit.list({}), historyBefore);

  const catalog = (await store.read()).catalog;
  const renamed = await send('/api/catalog/employees/e01', {
    revision: state.revision, record: { ...catalog.employees.find(person => person.id === 'e01'), name: 'New display name' },
  }, 'PUT');
  assert.equal(renamed.code, 200);
  const podName = await send('/api/catalog/pods/pod-1', {
    revision: renamed.body.revision, record: { name: 'Customer Operations', lead_id: 'e01' },
  }, 'PUT');
  assert.equal(podName.code, 200);
  assert.equal((await api(month)).body.exportPods.find(pod => pod.id === 'pod-1').name, 'Customer Experience');
  assert.deepEqual((await api(path)).body, company.body);
  assert.deepEqual((await api(path + '?pod=pod-1')).body, scoped.body);

  const draft = await send(month + '/generate', { revision: podName.body.revision });
  assert.equal(draft.code, 200);
  assert.equal((await api(path)).code, 409);
  assert.equal((await api(month)).body.exportAvailable, false);
  assert.equal((await send(month + '/finalize', { revision: draft.body.revision })).code, 200);
  const newCsv = await api(path + '?pod=pod-1');
  assert.match(newCsv.headers.get('content-disposition'), /smart-roster-2026-11-customer-operations\.csv/);
  assert.match(newCsv.body.toString('utf8'), /"New display name","Customer Operations"/);
});

test('startup captures an export for a roster finalized before CSV was introduced', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'smart-roster-export-upgrade-'));
  t.after(() => rm(directory, { recursive: true }));
  const oldDb = new PGlite(directory);
  try {
    const schema = await readFile(new URL('../server/schema.sql', import.meta.url), 'utf8');
    await oldDb.exec(schema.split('CREATE TABLE IF NOT EXISTS smart_roster_private.roster_exports')[0]);
    const sample = JSON.parse(await readFile(new URL('../server/sample.json', import.meta.url), 'utf8'));
    const { catalog } = seedCatalog(sample);
    const workspace = { catalog, absences: {}, rosters: {} };
    await generateRoster(workspace, '2026-11');
    finalizeRoster(workspace, '2026-11');
    const state = workspace.rosters['2026-11'];
    await oldDb.query('INSERT INTO smart_roster_workspaces (id, revision, catalog) VALUES ($1, $2, $3)',
      ['operations', 8, JSON.stringify(catalog)]);
    await oldDb.query(`INSERT INTO smart_roster_months (workspace_id, month, status, finalized_at)
      VALUES ('operations', '2026-11', 'published', $1)`, [state.publishedAt]);
    await oldDb.query(`INSERT INTO smart_roster_days (workspace_id, month, day, assignments, pins)
      SELECT 'operations', '2026-11', dates.day, dates.assignments, dates.pins
      FROM jsonb_to_recordset($1::jsonb) AS dates(day date, assignments jsonb, pins jsonb)`,
    [JSON.stringify(Object.entries(state.days).map(([day, entry]) => ({ day, ...entry })))]);
  } finally {
    await oldDb.close();
  }

  const store = await connectWorkspace({ dataDir: directory });
  try {
    const state = await store.read();
    assert.equal(state.revision, 8);
    assert.equal(state.rosters['2026-11'].exportAvailable, true);
    assert.equal((await store.readFinalizedExport('2026-11')).rows.length, 30 * 32);
    assert.deepEqual((await store.audit.list({})).entries, []);
  } finally {
    await store.close();
  }
});
