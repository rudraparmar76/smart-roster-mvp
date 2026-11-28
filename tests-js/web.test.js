import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { generateRoster, summarizeMonth } from '../server/rosters.js';
import { connectWorkspace } from '../server/store.js';

test('the React workspace renders a first visit and the five roster views', async t => {
  const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom' });
  t.after(() => vite.close());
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
});

test('React setup shows each editable catalog section', async t => {
  const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom' });
  t.after(() => vite.close());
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
