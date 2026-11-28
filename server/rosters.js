import { RosterError, dateValue, indexCatalog, monthDays } from './calendar.js';
import { solveDay, validPin } from './scheduler.js';
import { reportSummary, validateDay } from './validate.js';
import { staleRoster } from './store.js';
import { describeAudit } from './audit.js';
import { backupTargets } from './backups.js';

export const demoMonth = '2026-11';
export const demoDay = '2026-11-17';

export async function updateWorkspace(store, revision, change, audit) {
  const workspace = await store.read();
  if (workspace.revision !== revision) throw staleRoster();
  const before = structuredClone(workspace);
  const result = await change(workspace);
  if (!result.unchanged) {
    const entry = audit ? describeAudit(audit, before, workspace, result) : undefined;
    await store.commit(revision, workspace, before, entry);
    workspace.revision += 1;
  }
  return { workspace, result };
}

export async function simulateWorkspace(store, revision, change) {
  const workspace = await store.read();
  if (workspace.revision !== revision) throw staleRoster();
  const copy = structuredClone(workspace);
  return { workspace: copy, result: await change(copy) };
}

export async function previewWorkspace(store, revision, change) {
  const { workspace, result } = await simulateWorkspace(store, revision, change);
  const impact = result.impact ?? [];
  const assessed = new Set(impact.map(item => item.day));
  return {
    revision: workspace.revision,
    unchanged: Boolean(result.unchanged),
    impact,
    backups: backupTargets(workspace, impact),
    withoutRoster: (result.changedDates ?? []).filter(day => !assessed.has(day)),
  };
}

function totals(reports) {
  const sum = { required: 0, gaps: 0, missing: 0, errors: 0, preferences: 0 };
  for (const report of reports) {
    for (const field of Object.keys(sum)) sum[field] += report[field];
  }
  return sum;
}

export function summarizeMonth(workspace, month, selected) {
  const days = monthDays(month);
  const day = selected ?? (month === demoMonth ? demoDay : days[0]);
  if (!days.includes(day)) throw new RosterError('Choose a date within the selected roster month.');
  const index = indexCatalog(workspace.catalog);
  const roster = workspace.rosters[month];
  const dayReports = new Map();
  const calendar = days.map(date => {
    const saved = roster?.days[date];
    if (saved) dayReports.set(date, validateDay(index, date, workspace.absences[date] ?? {}, saved.assignments));
    return {
      day: date, holiday: index.holidays[date] ?? null,
      summary: saved ? reportSummary(dayReports.get(date)) : null,
    };
  });
  return {
    revision: workspace.revision, month, day, calendar,
    status: roster?.status ?? 'empty', publishedAt: roster?.publishedAt ?? null,
    exportAvailable: roster?.exportAvailable ?? false, exportPods: roster?.exportPods ?? [],
    summary: totals(calendar.flatMap(item => item.summary ? [item.summary] : [])),
    report: dayReports.get(day) ?? null, pins: roster?.days[day]?.pins ?? {},
    absences: workspace.absences[day] ?? {},
    grid: Object.fromEntries([...dayReports].map(([key, report]) => [
      key, Object.fromEntries(report.people.map(person => [person.id, {
        label: person.work ? 'Working' : person.reasons.join(', ') || 'Available, unassigned',
        brandId: person.work?.brandId, processes: person.work?.processes,
      }])),
    ])),
  };
}

export async function replanDay(index, day, absences, pins) {
  const assignments = await solveDay(index, day, absences, pins);
  const report = validateDay(index, day, absences, assignments);
  if (report.errors.length) throw new RosterError(`Assignments failed validation for ${day}.`, 422);
  return { assignments, pins, report };
}

export function compareDay(before, after, droppedPins = []) {
  const previous = new Map(before.coverage.map(row => [row.processId, row]));
  const next = new Map(after.coverage.map(row => [row.processId, row]));
  const changes = field => [...new Set([...previous.keys(), ...next.keys()])].flatMap(key => {
    const old = previous.get(key);
    const current = next.get(key);
    const before = old?.[field] ?? 0;
    const after = current?.[field] ?? 0;
    return before === after ? [] : [{
      process: key, processName: (current ?? old).processName,
      brandId: (current ?? old).brandId, brandName: (current ?? old).brandName,
      before, after,
    }];
  });
  const priorPeople = new Map(before.people.map(person => [person.id, person]));
  const nextPeople = new Map(after.people.map(person => [person.id, person]));
  const assignments = [...new Set([...priorPeople.keys(), ...nextPeople.keys()])].flatMap(id => {
    const old = priorPeople.get(id);
    const current = nextPeople.get(id);
    const previousWork = old?.work ?? null;
    const currentWork = current?.work ?? null;
    return JSON.stringify(previousWork) === JSON.stringify(currentWork) ? [] : [{
      employeeId: id, name: (current ?? old).name, before: previousWork, after: currentWork,
    }];
  });
  return {
    day: after.day, gaps: changes('missing'), requirements: changes('required'), assignments,
    changedAssignments: assignments.length, droppedPins,
    gapsBefore: before.coverage.filter(row => row.missing).length,
    gapsAfter: after.coverage.filter(row => row.missing).length,
  };
}

function savedDay(planned) {
  return { assignments: planned.assignments, pins: planned.pins };
}

export function clearInvalidPins(index, day, absences, pins) {
  const kept = {};
  const dropped = [];
  for (const [employee, option] of Object.entries(pins)) {
    if (validPin(index, day, absences, employee, option)) dropped.push(employee);
    else kept[employee] = option;
  }
  return { kept, dropped };
}

export async function generateRoster(workspace, month) {
  const index = indexCatalog(workspace.catalog);
  const previous = workspace.rosters[month];
  const days = {};
  for (const date of monthDays(month)) {
    const absences = workspace.absences[date] ?? {};
    const { kept } = clearInvalidPins(index, date, absences, previous?.days[date]?.pins ?? {});
    days[date] = savedDay(await replanDay(index, date, absences, kept));
  }
  workspace.rosters[month] = { status: 'draft', publishedAt: null, days };
  return { message: 'Roster generated. Review the coverage before finalizing.' };
}

export function datesInRange(start, end) {
  const cursor = dateValue(start);
  const finish = dateValue(end ?? start);
  if (cursor > finish) throw new RosterError('The end date must be on or after the start date.');
  const dates = [];
  for (; cursor <= finish; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    if (dates.length >= 366) throw new RosterError('Record a maximum of 366 dates at a time.');
    dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
}

export async function changeAvailability(workspace, { start, end, employeeId, kind }) {
  const index = indexCatalog(workspace.catalog);
  const employee = index.employees.get(employeeId);
  if (!employee) throw new RosterError('Choose an existing employee.');
  const impact = [];
  const changedDates = [];
  for (const day of datesInRange(start, end)) {
    const absences = workspace.absences[day] ?? {};
    if ((absences[employeeId] ?? null) === kind) continue;
    changedDates.push(day);
    const roster = workspace.rosters[day.slice(0, 7)];
    const saved = roster?.days[day];
    const before = saved ? validateDay(index, day, absences, saved.assignments) : null;
    const updated = { ...absences };
    if (kind === null) delete updated[employeeId];
    else updated[employeeId] = kind;
    if (Object.keys(updated).length) workspace.absences[day] = updated;
    else delete workspace.absences[day];
    if (saved) {
      const { kept, dropped } = clearInvalidPins(index, day, updated, saved.pins);
      const planned = await replanDay(index, day, updated, kept);
      roster.days[day] = savedDay(planned);
      roster.status = 'draft';
      roster.publishedAt = null;
      impact.push(compareDay(before, planned.report, dropped));
    }
  }
  return {
    message: changedDates.length ? `Availability saved for ${employee.name}. ${impact.length} roster dates rechecked.`
      : 'This availability was already recorded.',
    unchanged: changedDates.length === 0, impact, changedDates,
  };
}

export async function editAssignment(workspace, month, { day, employeeId, mode, optionId }) {
  if (!monthDays(month).includes(day)) throw new RosterError('Choose a date in the roster month.');
  const roster = workspace.rosters[month];
  const old = roster?.days[day];
  if (!old) throw new RosterError('Generate this roster before editing an assignment.');
  const index = indexCatalog(workspace.catalog);
  if (!index.employees.has(employeeId)) throw new RosterError('Choose an existing employee.');
  const absences = workspace.absences[day] ?? {};
  const before = validateDay(index, day, absences, old.assignments);
  const pins = { ...old.pins };
  if (mode === 'auto') {
    if (!Object.hasOwn(pins, employeeId)) return { message: 'This employee is already scheduled automatically.', unchanged: true };
    delete pins[employeeId];
  } else {
    const requested = mode === 'off' ? null : optionId;
    const reason = validPin(index, day, absences, employeeId, requested);
    if (reason) throw new RosterError(reason, 422);
    if (Object.hasOwn(pins, employeeId) && pins[employeeId] === requested) {
      return { message: 'This assignment was already recorded.', unchanged: true };
    }
    pins[employeeId] = requested;
  }
  const planned = await replanDay(index, day, absences, pins);
  roster.days[day] = savedDay(planned);
  roster.status = 'draft';
  roster.publishedAt = null;
  return { message: 'Assignment saved and the date rechecked.', impact: [compareDay(before, planned.report)] };
}

export function finalizeRoster(workspace, month) {
  const days = monthDays(month);
  const roster = workspace.rosters[month];
  if (!roster || days.some(day => !roster.days[day])) {
    throw new RosterError('Generate the full month before finalizing it.');
  }
  const { summary } = summarizeMonth(workspace, month);
  if (summary.gaps || summary.errors) {
    throw new RosterError(`Resolve ${summary.gaps} staffing gaps and ${summary.errors} assignment errors before finalizing.`, 422);
  }
  if (roster.status === 'published') return { message: 'This roster is already finalized.', unchanged: true };
  roster.status = 'published';
  roster.publishedAt = new Date().toISOString();
  return { message: 'Roster finalized. Later scheduling edits return it to draft.' };
}
