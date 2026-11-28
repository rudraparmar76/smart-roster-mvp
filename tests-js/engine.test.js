import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexCatalog, monthDays, seedCatalog, validateCatalog } from '../server/calendar.js';
import { solveDay } from '../server/scheduler.js';
import { reportSummary, validateDay } from '../server/validate.js';

const seed = seedCatalog(JSON.parse(await readFile(new URL('../server/sample.json', import.meta.url))));
const sample = indexCatalog(seed.catalog);
const date = '2026-11-17';

test('the Node port matches all 840 sample coverage checks', async () => {
  let total = 0;
  for (const day of monthDays('2026-11')) {
    const absences = seed.absences[day] ?? {};
    const assignments = await solveDay(sample, day, absences);
    const summary = reportSummary(validateDay(sample, day, absences, assignments));
    assert.deepEqual([summary.gaps, summary.errors], [0, 0], day);
    total += summary.required;
  }
  assert.equal(total, 840);
  const leave = { e01: 'leave' };
  const report = validateDay(sample, date, leave, await solveDay(sample, date, leave));
  assert.deepEqual(report.coverage.filter(item => item.missing).map(item => item.processId), ['b01-cs', 'b01-rt']);
  assert.equal(report.coverage.find(item => item.processId === 'b01-rt').candidates[0].reason, 'Approved leave');
});

test('a staffed Saturday worker can be replaced and the two-person minimum survives', async () => {
  const day = '2026-11-21';
  const before = validateDay(sample, day, {}, await solveDay(sample, day, {}));
  const role = before.coverage.find(item => item.processId === 'b24-cs');
  assert.equal(role.required, 2);
  assert.equal(role.assigned.length, 2);
  const blocked = role.assigned[0];
  const absence = { [blocked]: 'unavailable' };
  const after = validateDay(sample, day, absence, await solveDay(sample, day, absence));
  const replacements = after.coverage.find(item => item.processId === 'b24-cs').assigned;
  assert.deepEqual(new Set(replacements), new Set(['e27', 'e28', 'e29'].filter(id => id !== blocked)));
  assert.equal(reportSummary(after).gaps, 0);
});

test('the independent validator rejects duplicate and closed assignments', async () => {
  const optionId = 'e01-b01-cs-rt';
  const assignment = { employeeId: 'e01', optionId };
  assert.match(validateDay(sample, date, {}, [assignment, assignment]).errors[0], /more than one/);
  assert.match(validateDay(sample, date, {e01: 'leave'}, [assignment]).errors[0], /scheduled while off/);
  assert.match(validateDay(sample, date, {}, [{ employeeId: 'e02', optionId }]).errors[0], /ineligible/);
  assert.match(validateDay(sample, date, {}, [{ employeeId: 'e01', optionId: 'missing' }]).errors[0], /ineligible/);
  const saturday = '2026-11-21';
  const report = validateDay(sample, saturday, {}, [assignment]);
  assert.equal(report.coverage.find(row => row.processId === 'b01-rt').required, 0);
  const current = structuredClone(seed.catalog);
  current.employees[0].weekly_off = [];
  assert.match(validateDay(indexCatalog(current), '2026-11-22', {}, [assignment]).errors[0], /closed work/);
  await assert.rejects(solveDay(sample, date, { e01: 'leave' }, { e01: optionId }), /not available/);
});

test('the solver objective matches an exhaustive two-person oracle', async () => {
  const calendar = { weekdays: [0, 1, 2, 3, 4, 5, 6], works_holidays: true };
  const work = id => ({ id, name: id, minimum: 1, weekday_minimum: {} });
  const data = {
    pods: [{ id: 'team', name: 'Team', lead_id: null }],
    employees: ['a', 'b'].map(id => ({ id, name: id, pod_id: 'team', weekly_off: [],
      preferred_off: id === 'a' ? [1] : [], holiday_off: false })),
    brands: [{ id: 'left', name: 'Left', calendar, processes: [work('x'), work('y')] },
      { id: 'right', name: 'Right', calendar, processes: [work('z')] }],
    allocations: [['a-left', 'a', ['x', 'y']], ['a-right', 'a', ['z']], ['b-left', 'b', ['x', 'y']]]
      .map(([id, employee_id, process_ids]) => ({ id, employee_id, process_ids, regular: true })),
    holidays: {},
  };
  const index = indexCatalog(validateCatalog(data));
  for (const absence of [{}, { a: 'leave' }, { b: 'comp_off' }]) {
    const score = items => {
      const report = validateDay(index, date, absence, items);
      const { missing, preferences } = reportSummary(report);
      return [report.errors.length, missing, preferences, items.length];
    };
    const candidates = [null, 'a-left', 'a-right'].flatMap(first =>
      [null, 'b-left'].map(second => [first, second].flatMap((item, i) =>
        item ? [{ employeeId: i === 0 ? 'a' : 'b', optionId: item }] : [])));
    const expected = candidates.map(score).sort((a, b) => {
      for (const [i, value] of a.entries()) if (value !== b[i]) return value - b[i];
      return 0;
    })[0];
    assert.deepEqual(score(await solveDay(index, date, absence)), expected);
  }
  assert.deepEqual(await solveDay(index, date, {}), [
    { employeeId: 'a', optionId: 'a-right' }, { employeeId: 'b', optionId: 'b-left' },
  ]);
});

test('date and catalog parsing reject impossible input', () => {
  assert.equal(monthDays('2028-02').at(-1), '2028-02-29');
  for (const month of ['2026-13', '2026-2', '0000-02']) assert.throws(() => monthDays(month), /date/);
  const invalid = structuredClone(seed.catalog);
  invalid.allocations[0].process_ids.push('b02-cs');
  assert.throws(() => validateCatalog(invalid), /from one brand/);
});
