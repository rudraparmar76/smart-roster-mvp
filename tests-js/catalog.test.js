import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editCatalog } from '../server/catalog.js';
import { editAssignment, finalizeRoster, generateRoster, summarizeMonth, updateWorkspace } from '../server/rosters.js';
import { connectWorkspace } from '../server/store.js';

test('specific-date rules and holidays recheck only affected dates and preserve valid pins', async t => {
  const store = await connectWorkspace();
  t.after(() => store.close());
  const month = '2026-11';
  const monday = '2026-11-16';
  const tuesday = '2026-11-17';
  const mutate = async action => updateWorkspace(store, (await store.read()).revision, action);
  await mutate(ws => generateRoster(ws, month));
  await mutate(ws => editAssignment(ws, month, { day: monday, employeeId: 'e01', mode: 'assign', optionId: 'e01-b01-cs-rt' }));
  await mutate(ws => finalizeRoster(ws, month));
  const before = await store.read();
  const process = before.catalog.brands[0].processes[0];
  const changed = await mutate(ws => editCatalog(ws, {
    group: 'processes', key: process.id, mode: 'update', record: { ...process, brandId: 'b01', date_minimum: { [tuesday]: 2 } },
  }));
  assert.deepEqual(changed.result.impact.map(row => row.day), [tuesday]);
  assert.deepEqual(changed.result.impact[0].requirements.map(row => [row.before, row.after]), [[1, 2]]);
  const after = await store.read();
  assert.deepEqual(after.rosters[month].days[monday], before.rosters[month].days[monday]);
  assert.equal(after.rosters[month].status, 'draft');
  assert.equal(summarizeMonth(after, month, tuesday).summary.gaps, 1);
  const holiday = await mutate(ws => editCatalog(ws, {
    group: 'holidays', mode: 'create', record: { day: monday, name: 'Sample operating change' },
  }));
  assert.deepEqual(holiday.result.impact.map(row => row.day), [monday]);
  assert.deepEqual(holiday.result.impact[0].droppedPins, ['e01']);
  const review = summarizeMonth(await store.read(), month, monday);
  assert.equal(review.report.coverage.find(row => row.processId === 'b01-cs').required, 0);
  assert.equal(review.report.coverage.find(row => row.processId === 'b21-cs').required, 1);
});

test('setup CRUD enforces relationships and prevents losing eligible work by mistake', async t => {
  const store = await connectWorkspace();
  t.after(() => store.close());
  const edit = async (group, mode, record, key) => {
    return updateWorkspace(store, (await store.read()).revision, ws => editCatalog(ws, { group, mode, key, record }));
  };
  await edit('pods', 'create', { name: 'New pod', lead_id: null });
  let catalog = (await store.read()).catalog;
  const pod = catalog.pods.find(item => item.name === 'New pod');
  await edit('employees', 'create', {
    name: 'New employee', pod_id: pod.id, weekly_off: [6], preferred_off: [], holiday_off: false,
  });
  catalog = (await store.read()).catalog;
  const employee = catalog.employees.find(item => item.name === 'New employee');
  await edit('pods', 'update', { name: pod.name, lead_id: employee.id }, pod.id);
  await assert.rejects(edit('employees', 'delete', undefined, employee.id), /lead for New pod/);
  await edit('brands', 'create', { name: 'New brand', calendar: { weekdays: [0, 1, 2, 3, 4], works_holidays: false } });
  catalog = (await store.read()).catalog;
  const brand = catalog.brands.find(item => item.name === 'New brand');
  await edit('processes', 'create', { brandId: brand.id, name: 'Returns', minimum: 1, weekday_minimum: {} });
  catalog = (await store.read()).catalog;
  const process = catalog.brands.find(item => item.id === brand.id).processes[0];
  const beforeNoOp = (await store.read()).revision;
  const noOp = await edit('processes', 'update', { ...process, brandId: brand.id }, process.id);
  assert.equal(noOp.result.unchanged, true);
  assert.equal((await store.read()).revision, beforeNoOp);
  await edit('allocations', 'create', { employee_id: employee.id, process_ids: [process.id], regular: true });
  catalog = (await store.read()).catalog;
  const allocation = catalog.allocations.find(item => item.employee_id === employee.id);
  await assert.rejects(edit('processes', 'delete', undefined, process.id), /Update eligibility/);
  await edit('allocations', 'update', { employee_id: employee.id, process_ids: [process.id], regular: false }, allocation.id);
  await edit('allocations', 'delete', undefined, allocation.id);
  await edit('processes', 'delete', undefined, process.id);
  await edit('brands', 'delete', undefined, brand.id);
  assert.equal((await store.read()).catalog.brands.some(item => item.id === brand.id), false);
});
