import { RosterError, indexCatalog, monthDays } from './calendar.js';
import { validateDay } from './validate.js';

const fields = ['Date', 'Employee', 'Pod', 'Brand', 'Work areas', 'Status'];

export function snapshotRoster(workspace, month) {
  const roster = workspace.rosters[month];
  const index = indexCatalog(workspace.catalog);
  const pods = [...index.pods.values()].map(({ id, name }) => ({ id, name })).sort((a, b) =>
    a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id));
  const rows = [];
  for (const date of monthDays(month)) {
    const saved = roster?.days[date];
    if (!saved) return null;
    const report = validateDay(index, date, workspace.absences[date] ?? {}, saved.assignments);
    if (report.errors.length || report.coverage.some(work => work.missing)) return null;
    const people = [...report.people].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id));
    for (const person of people) {
      const { work } = person;
      rows.push({
        date,
        employee: person.name,
        podId: person.podId,
        pod: index.pods.get(person.podId)?.name ?? '',
        brand: work ? index.brands.get(work.brandId).name : '',
        workAreas: work ? work.processes.map(id => index.processes.get(id).name).join(' | ') : '',
        status: work ? 'Working' : person.reasons.join(' / ') || 'Available, unassigned',
      });
    }
  }
  return { pods, rows };
}

function csvCell(value) {
  const string = String(value ?? '');
  // Quoting a CSV field does not prevent spreadsheets from interpreting a formula.
  const literal = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(string) ? "'" + string : string;
  return '"' + literal.replaceAll('"', '""') + '"';
}

function podSlug(name) {
  return name.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'pod';
}

export function rosterCsv(snapshot, month, podId) {
  const pod = podId ? snapshot.pods.find(entry => entry.id === podId) : null;
  if (podId && !pod) throw new RosterError('That pod is not part of this finalized roster.', 404);
  const rows = pod ? snapshot.rows.filter(row => row.podId === pod.id) : snapshot.rows;
  const lines = [fields.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push([row.date, row.employee, row.pod, row.brand, row.workAreas, row.status].map(csvCell).join(','));
  }
  const suffix = pod ? '-' + podSlug(pod.name) : '';
  return { filename: `smart-roster-${month}${suffix}.csv`, content: '\uFEFF' + lines.join('\r\n') + '\r\n' };
}
