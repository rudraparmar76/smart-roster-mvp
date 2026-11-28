import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessBackups } from '../server/backups.js';
import { validateCatalog } from '../server/calendar.js';

const day = '2026-11-17';
const month = '2026-11';

function workplace({ spare = false, pin = false } = {}) {
  const open = { weekdays: [0, 1, 2, 3, 4, 5, 6], works_holidays: true };
  const employee = (id, name, options = {}) => ({ id, name, pod_id: 'team',
    weekly_off: [], preferred_off: [], holiday_off: false, ...options });
  const work = (id, name) => ({ id, name, minimum: 1, weekday_minimum: {} });
  const option = (id, employee_id, task) => ({ id, employee_id, process_ids: [task], regular: true });
  const catalog = validateCatalog({
    employees: [
      employee('alex', 'Alex', { preferred_off: [1] }), employee('riley', 'Riley', { weekly_off: [1] }),
      ...(spare ? [employee('kai', 'Kai')] : []),
    ],
    pods: [{ id: 'team', name: 'Team', lead_id: null }],
    brands: [{ id: 'north', name: 'North', calendar: open, processes: [work('calls', 'Calls')] },
      { id: 'south', name: 'South', calendar: open, processes: [work('returns', 'Returns')] }],
    allocations: [option('alex-calls', 'alex', 'calls'), option('alex-returns', 'alex', 'returns'),
      option('riley-returns', 'riley', 'returns'), ...(spare ? [option('kai-calls', 'kai', 'calls')] : [])],
    holidays: {},
  });
  return {
    catalog, absences: {},
    rosters: { [month]: { days: { [day]: {
      assignments: [{ employeeId: 'alex', optionId: 'alex-calls' }],
      pins: pin ? { alex: 'alex-calls' } : {},
    } } } },
  };
}

test('checking a backup proves the gap moves to North when its only worker is transferred', async () => {
  const workspace = workplace();
  const before = structuredClone(workspace);
  const result = await assessBackups(workspace, { day, processId: 'returns' });
  assert.deepEqual(result.unavailable, [{ employeeId: 'riley', name: 'Riley', reasons: ['Weekly off'] }]);
  assert.deepEqual(result.candidates.map(item => [item.name, item.outcome, item.currentWork, item.proposedWork]), [
    ['Alex', 'trade-off', 'North · Calls', 'South · Returns'],
  ]);
  assert.deepEqual(result.candidates[0].otherGaps, [
    { processId: 'calls', processName: 'Calls', brandName: 'North', before: 0, after: 1 },
  ]);
  assert.equal(result.candidates[0].missing, 0);
  assert.equal(result.candidates[0].preferredOffUsed, true);
  assert.deepEqual(workspace, before);
});

test('whole-day validation finds a safe reassignment when another worker can cover the vacated role', async () => {
  const available = await assessBackups(workplace({ spare: true }), { day, processId: 'returns' });
  assert.equal(available.candidates[0].outcome, 'adds-coverage');
  assert.deepEqual(available.candidates[0].otherGaps, []);
  assert.equal(available.candidates[0].missing, 0);
  const fixed = await assessBackups(workplace({ spare: true, pin: true }), { day, processId: 'returns' });
  assert.deepEqual(fixed.candidates, []);
  assert.deepEqual(fixed.unavailable[0], {
    employeeId: 'alex', name: 'Alex', reasons: ['Manual roster choice on this date'],
  });
});
