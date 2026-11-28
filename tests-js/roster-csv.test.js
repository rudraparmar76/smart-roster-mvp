import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rosterCsv } from '../server/roster-csv.js';

test('CSV quotes punctuation and treats spreadsheet formulas as literal text', () => {
  const snapshot = {
    pods: [{ id: 'ops', name: 'Équipe / Ops' }],
    rows: [
      { date: '2026-11-01', employee: '=1+2', podId: 'ops', pod: 'Équipe / Ops',
        brand: 'Brand, "quoted"', workAreas: 'Packing\nDispatch', status: 'Working' },
      { date: '2026-11-01', employee: '\tAction', podId: 'ops', pod: 'Équipe / Ops',
        brand: '', workAreas: '', status: 'Available, unassigned' },
    ],
  };
  const { filename, content } = rosterCsv(snapshot, '2026-11', 'ops');
  assert.equal(filename, 'smart-roster-2026-11-equipe-ops.csv');
  assert.equal(content.charCodeAt(0), 0xfeff);
  assert.ok(content.includes("'=1+2"));
  assert.ok(content.includes("'\tAction"));
  assert.ok(content.includes('"Brand, ""quoted""","Packing\nDispatch"'));
  assert.ok(content.endsWith('"Available, unassigned"\r\n'));
});
