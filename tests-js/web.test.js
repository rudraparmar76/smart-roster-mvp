import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { generateRoster, summarizeMonth } from '../server/rosters.js';
import { connectWorkspace } from '../server/store.js';

async function renderServer(t) {
  const vite = await createServer({
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  });
  t.after(() => vite.close());
  return vite;
}

test('the React workspace renders a first visit and the five roster views', async t => {
  const vite = await renderServer(t);
  const { Roster } = await vite.ssrLoadModule('/client/Roster.jsx');
  const store = await connectWorkspace();
  t.after(() => store.close());
  const workspace = await store.read();
  const draw = () => renderToStaticMarkup(React.createElement(Roster, {
    data: { catalog: workspace.catalog, roster: summarizeMonth(workspace, '2026-11') },
    pending: false,
  }));
  assert.match(draw(), /Generate your first roster/);
  await generateRoster(workspace, '2026-11');
  const html = draw();
  for (const text of ['Company', 'Pod', 'Brand', 'Work area', 'Employee', 'Finalize roster',
    'Daily coverage', 'Edit a daily assignment', 'Record availability', 'View the whole month']) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /840/);
  assert.match(html, /Priya Sharma/);
  assert.doesNotMatch(html, /Download CSV/);
  const published = renderToStaticMarkup(React.createElement(Roster, {
    data: { catalog: workspace.catalog, roster: {
      ...summarizeMonth(workspace, '2026-11'), status: 'published', exportAvailable: true,
      exportPods: [{ id: 'pod-1', name: 'Customer Experience' }],
    } },
    pending: false,
  }));
  assert.match(published, /Download CSV/);
  assert.match(published, /Full company/);
  assert.match(published, /Customer Experience/);
  const { exportFilename } = await vite.ssrLoadModule('/client/RosterExport.jsx');
  for (const header of ['attachment; filename=smart-roster-2026-11-ops.csv',
    'attachment; filename="smart-roster-2026-11-ops.csv"']) {
    assert.equal(exportFilename(header, '2026-11'), 'smart-roster-2026-11-ops.csv');
  }
});

test('React setup shows each editable catalog section', async t => {
  const vite = await renderServer(t);
  const { Setup } = await vite.ssrLoadModule('/client/Setup.jsx');
  const store = await connectWorkspace();
  t.after(() => store.close());
  const { catalog } = await store.read();
  const html = renderToStaticMarkup(React.createElement(Setup, { catalog, pending: false }));
  for (const label of ['Employees', 'Pods and leads', 'Brands', 'Work areas', 'Work eligibility',
    'Holidays', 'Add employee', 'Priya Sharma', 'Fixed days off']) {
    assert.ok(html.includes(label), label);
  }
});

test('the what-if panel shows unsaved impacts and distinct apply and cancel actions', async t => {
  const vite = await renderServer(t);
  const { ImpactPreview } = await vite.ssrLoadModule('/client/ImpactPreview.jsx');
  const store = await connectWorkspace();
  t.after(() => store.close());
  const { catalog } = await store.read();
  const html = renderToStaticMarkup(React.createElement(ImpactPreview, {
    catalog, preview: { fields: { employeeId: 'e01', start: '2026-11-17', kind: 'leave' }, result: {
      withoutRoster: [], impact: [{ day: '2026-11-17', gapsBefore: 0, gapsAfter: 1, assignments: [], droppedPins: [],
        gaps: [{ process: 'b01-rt', brandName: 'Juniper & Co', processName: 'Returns', before: 0, after: 1 }] }],
      backups: [
        { day: '2026-11-17', processId: 'b01-rt', brandName: 'Juniper & Co', processName: 'Returns',
          missing: 1, assigned: 0, required: 1, automaticallyAssigned: [] },
        { day: '2026-11-17', processId: 'b21-cs', brandName: 'Harbor Home', processName: 'Customer messages',
          missing: 0, assigned: 1, required: 1, automaticallyAssigned: ['Tara Bhat'] },
      ],
    } },
  }));
  for (const text of ['Unsaved preview', 'Priya Sharma', 'Returns', '0 missing before, 1 after', 'Check backups',
    'Tara Bhat would help cover this work', 'Covered in this preview', 'Reason for change', 'Apply change', 'Cancel preview']) {
    assert.ok(html.includes(text), text);
  }
});

test('the first-run account, sign-in and history screens render the expected controls', async t => {
  const vite = await renderServer(t);
  const { SignInPage } = await vite.ssrLoadModule('/client/Accounts.jsx');
  const { AuditHistory } = await vite.ssrLoadModule('/client/AuditHistory.jsx');
  const setup = renderToStaticMarkup(React.createElement(SignInPage, { needsSetup: true }));
  const login = renderToStaticMarkup(React.createElement(SignInPage, { needsSetup: false }));
  const history = renderToStaticMarkup(React.createElement(AuditHistory));
  assert.match(setup, /Create the first manager account/);
  assert.match(setup, /Display name/);
  assert.match(login, /Sign in to Smart Roster/);
  assert.match(login, /type="password"/);
  assert.match(history, /Change type/);
  assert.match(history, /Assignment changed/);
});
