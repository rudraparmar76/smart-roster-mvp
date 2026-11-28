import assert from 'node:assert/strict';
import { startWebsite } from '../server/index.js';

const site = await startWebsite({ port: 0, dataDir: 'memory://' });
try {
  let cookie;
  async function get(path, options = {}) {
    const response = await fetch(site.url + path, {
      ...options, headers: { ...options.headers, ...(cookie ? { Cookie: cookie } : {}) },
    });
    assert.equal(response.status, 200, path);
    const supplied = response.headers.get('set-cookie');
    if (supplied) cookie = supplied.split(';')[0];
    return response;
  }
  async function update(path, method, payload) {
    return (await get(path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'Verify the website', ...payload }),
    })).json();
  }

  const html = await (await get('/')).text();
  const script = html.match(/src="([^"]+\.js)"/)?.[1];
  const style = html.match(/href="([^"]+\.css)"/)?.[1];
  assert.ok(script && style, 'Build the website first with npm run build.');
  const [js, css] = await Promise.all([get(script).then(res => res.text()), get(style).then(res => res.text())]);
  assert.match(js, /Staffing settings/);
  assert.match(js, /Change history/);
  assert.match(css, /\.setup-grid/);
  assert.deepEqual(await (await get('/api/health')).json(), { ready: true });
  const signed = await update('/api/auth/setup', 'POST', {
    username: 'smoke-test', name: 'Smoke Test', password: 'smoke-test-only-password',
  });
  assert.equal(signed.user.owner, true);
  const path = '/api/rosters/2026-11';
  const base = await (await get(path)).json();
  const generated = await update(path + '/generate', 'POST', { revision: base.revision });
  const roster = await (await get(path)).json();
  assert.deepEqual([roster.summary.required, roster.summary.gaps], [840, 0]);
  const record = { start: '2026-11-17', employeeId: 'e01', kind: 'leave' };
  const preview = await update('/api/availability/preview', 'POST', { revision: generated.revision, ...record });
  assert.equal(preview.impact[0].gapsAfter, 2);
  const backs = await update('/api/availability/preview/backups', 'POST', {
    revision: generated.revision, ...record, backup: { day: record.start, processId: 'b01-rt' },
  });
  assert.equal(backs.candidates.length, 0);
  assert.equal(backs.unavailable[0].name, 'Priya Sharma');
  assert.equal((await (await get(path)).json()).summary.gaps, 0);
  assert.equal((await (await get('/api/audit')).json()).entries.length, 1);
  const saved = await update('/api/availability', 'PUT', { revision: generated.revision, ...record });
  assert.equal(saved.impact[0].gaps.length, 2);
  const cleared = await update('/api/availability', 'PUT', { revision: saved.revision, ...record, kind: null });
  assert.equal(cleared.impact[0].gaps.length, 2);
  const holiday = await update('/api/catalog/holidays', 'POST', {
    revision: cleared.revision, record: { name: 'Smoke test holiday', day: '2026-11-17' },
  });
  assert.deepEqual(holiday.impact.map(item => item.day), ['2026-11-17']);
  const finalized = await update(path + '/finalize', 'POST', { revision: holiday.revision });
  assert.match(finalized.message, /finalized/);
  assert.equal((await (await get(path)).json()).status, 'published');
  const csv = await get(path + '/export.csv?pod=pod-1');
  assert.match(csv.headers.get('content-disposition'), /smart-roster-2026-11-customer-experience\.csv/);
  assert.equal((await csv.text()).trimEnd().split('\r\n').length, 241);
  const audit = (await (await get('/api/audit?action=availability')).json()).entries;
  assert.equal(audit.length, 2);
  assert.equal(audit[0].actorUsername, 'smoke-test');
  const detail = await (await get('/api/audit/' + saved.revision)).json();
  assert.equal(detail.detail.after[0].availability, 'Approved leave');
  console.log('Compiled website HTTP flow passed. 840/840 baseline, read-only preview and backup check, named audit history, and finalized CSV download.');
} finally {
  await site.close();
}
