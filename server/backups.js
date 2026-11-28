import { RosterError, blocked, describeWork, indexCatalog } from './calendar.js';
import { solveDay } from './scheduler.js';
import { validateDay } from './validate.js';

// Evaluate a date and one work area at a time. Each assignment option can need two solves.
const pageSize = 6;

function proposedDay(workspace, index, day) {
  const plan = workspace.rosters[day.slice(0, 7)]?.days[day];
  const absences = workspace.absences[day] ?? {};
  if (!plan) throw new RosterError('This date has no roster to check.', 422);
  const report = validateDay(index, day, absences, plan.assignments);
  if (report.errors.length) throw new RosterError('Resolve the assignment errors before checking backups.', 422);
  return { plan, absences, report };
}

export function backupTargets(workspace, impact) {
  if (!impact.length) return [];
  const index = indexCatalog(workspace.catalog);
  return impact.flatMap(item => {
    const { report } = proposedDay(workspace, index, item.day);
    const lostWork = new Set();
    const newWorkers = new Map();
    for (const move of item.assignments) {
      const previous = new Set(move.before?.processes ?? []);
      const next = new Set(move.after?.processes ?? []);
      for (const key of previous) if (!next.has(key)) lostWork.add(key);
      for (const key of next) if (!previous.has(key)) {
        if (!newWorkers.has(key)) newWorkers.set(key, []);
        newWorkers.get(key).push(move.name);
      }
    }
    const targets = report.coverage.filter(row => row.required && (row.missing || lostWork.has(row.processId)));
    return targets.map(row => ({
      day: item.day, processId: row.processId, processName: row.processName, brandName: row.brandName,
      assigned: row.assigned.length, required: row.required, missing: row.missing,
      automaticallyAssigned: newWorkers.get(row.processId) ?? [],
    }));
  });
}

async function evaluateOption(index, context, option, employee, day, target, preserveCoverage) {
  const pins = { ...context.plan.pins, [employee.id]: option.id };
  const workAreas = option.process_ids.filter(key => context.openWork.has(key));
  const person = context.people.get(employee.id);
  const common = {
    id: option.id, employeeId: employee.id, name: employee.name,
    currentWork: describeWork(index, person.work),
    proposedWork: describeWork(index, { brandId: target.brandId, processes: workAreas }),
  };
  // First look for an extra person without reducing coverage anywhere else.
  // If that is impossible, allow a trade-off so the manager can see where the shortfall moves.
  try {
    const assignments = await solveDay(index, day, context.absences, pins, { coverageFloor: preserveCoverage })
      ?? await solveDay(index, day, context.absences, pins, { coverageFloor: new Map([
        [target.processId, target.assigned.length + 1],
      ]) });
    if (!assignments) return { ...common, outcome: 'cannot-improve' };

    const alternative = validateDay(index, day, context.absences, assignments);
    if (alternative.errors.length) return { ...common, outcome: 'unconfirmed' };
    const otherGaps = alternative.coverage.flatMap(row => {
      const before = context.coverage.get(row.processId).missing;
      return row.processId !== target.processId && row.missing > before ? [{
        processId: row.processId, processName: row.processName, brandName: row.brandName,
        before, after: row.missing,
      }] : [];
    });
    const missing = alternative.coverage.find(row => row.processId === target.processId).missing;
    return {
      ...common, outcome: otherGaps.length ? 'trade-off' : 'adds-coverage', otherGaps,
      missing, preferredOffUsed: alternative.people.find(item => item.id === employee.id).preferenceUsed,
    };
  } catch (error) {
    if (error instanceof RosterError && error.status === 503) return { ...common, outcome: 'unconfirmed' };
    throw error;
  }
}

export async function assessBackups(workspace, { day, processId, offset = 0 }) {
  const index = indexCatalog(workspace.catalog);
  const { plan, absences, report } = proposedDay(workspace, index, day);
  const target = report.coverage.find(row => row.processId === processId && row.missing);
  if (!target) throw new RosterError('Choose a work area with a staffing gap in the preview.', 422);

  const coveredPeople = new Set(target.assigned);
  const unavailable = new Map();
  const options = [];
  for (const option of index.allocations.values()) {
    if (!option.process_ids.includes(processId) || coveredPeople.has(option.employee_id)) continue;
    const employee = index.employees.get(option.employee_id);
    const reasons = blocked(index, employee, day, absences[employee.id]);
    if (Object.hasOwn(plan.pins, employee.id)) reasons.push('Manual roster choice on this date');
    if (reasons.length) unavailable.set(employee.id, { employeeId: employee.id, name: employee.name, reasons });
    else options.push({ employee, option });
  }
  options.sort((a, b) => a.employee.name.localeCompare(b.employee.name) || a.option.id.localeCompare(b.option.id));

  const openRows = report.coverage.filter(row => row.required);
  const preserveCoverage = new Map(openRows.filter(row => row.assigned.length).map(row => [
    row.processId, Math.min(row.assigned.length, row.required),
  ]));
  preserveCoverage.set(processId, target.assigned.length + 1);
  const context = {
    plan, absences, openWork: new Set(openRows.map(row => row.processId)),
    people: new Map(report.people.map(person => [person.id, person])),
    coverage: new Map(report.coverage.map(row => [row.processId, row])),
  };
  const candidates = [];
  for (const { option, employee } of options.slice(offset, offset + pageSize)) {
    candidates.push(await evaluateOption(index, context, option, employee, day, target, preserveCoverage));
  }
  return {
    candidates, missing: target.missing,
    unavailable: [...unavailable.values()].sort((a, b) => a.name.localeCompare(b.name)),
    nextOffset: offset + pageSize < options.length ? offset + pageSize : null,
  };
}
