import { absenceLabels, indexCatalog } from './calendar.js';

export const auditActions = ['generate', 'finalize', 'availability', 'assignment', 'settings'];
const pageSize = 25;
const entryFields = 'revision, actor_name AS "actorName", actor_username AS "actorUsername", action, target, reason, occurred_at AS "at"';

function catalogRecords(catalog, group) {
  if (group === 'holidays') {
    return Object.entries(catalog.holidays).map(([day, name]) => ({ id: day, day, name }));
  }
  if (group === 'processes') {
    return catalog.brands.flatMap(brand => brand.processes.map(process => ({
      ...process, brandName: brand.name,
    })));
  }
  if (group === 'allocations') {
    const index = indexCatalog(catalog);
    return catalog.allocations.map(item => ({
      id: item.id, employee: index.employees.get(item.employee_id).name,
      workAreas: item.process_ids.map(id => {
        const process = index.processes.get(id);
        return `${index.brands.get(process.brandId).name} · ${process.name}`;
      }),
      relationship: item.regular ? 'Regular assignment' : 'Backup',
    }));
  }
  return catalog[group] ?? [];
}

function settingsChange(before, after, subject) {
  const prior = catalogRecords(before.catalog, subject.group);
  const next = catalogRecords(after.catalog, subject.group);
  const savedIds = new Set(prior.map(item => item.id));
  const old = prior.find(item => item.id === subject.key);
  const current = subject.mode === 'create' ? next.find(item => !savedIds.has(item.id))
    : subject.mode === 'update' ? next.find(item => item.id === (subject.day ?? subject.key)) : null;
  const record = current ?? old;
  const label = {
    employees: 'Employee', pods: 'Pod', brands: 'Brand', processes: 'Work area',
    allocations: 'Work eligibility', holidays: 'Holiday',
  }[subject.group];
  function details(item) {
    if (!item) return null;
    const { id, ...values } = item;
    if (subject.group === 'employees') {
      values.pod = (item === old ? before : after).catalog.pods.find(pod => pod.id === values.pod_id)?.name ?? 'Unassigned';
      delete values.pod_id;
    }
    if (subject.group === 'pods') {
      values.lead = (item === old ? before : after).catalog.employees.find(employee => employee.id === values.lead_id)?.name ?? 'Unassigned';
      delete values.lead_id;
    }
    if (subject.group === 'brands') delete values.processes;
    return values;
  }
  return {
    target: `${label} · ${record?.name ?? record?.employee ?? 'Record'}`,
    before: details(old), after: details(current),
  };
}

function monthState(workspace, month) {
  const roster = workspace.rosters[month];
  if (!roster) return null;
  return {
    status: roster.status === 'published' ? 'Finalized' : 'Draft',
    dates: Object.keys(roster.days).length,
    assignments: Object.values(roster.days).reduce((sum, day) => sum + day.assignments.length, 0),
  };
}

function describeWork(index, work) {
  if (!work) return 'Unassigned';
  return `${index.brands.get(work.brandId)?.name ?? work.brandId} · ${work.processes.map(id => index.processes.get(id)?.name ?? id).join(', ')}`;
}

function explainPin(workspace, subject, index) {
  const pins = workspace.rosters[subject.month]?.days[subject.day]?.pins ?? {};
  if (!Object.hasOwn(pins, subject.employeeId)) return 'Automatic';
  const id = pins[subject.employeeId];
  if (id === null) return 'Keep unassigned';
  const option = index.allocations.get(id);
  const first = index.processes.get(option?.process_ids[0]);
  return first ? describeWork(index, { brandId: first.brandId, processes: option.process_ids }) : 'Manual assignment';
}

function rosterChanges(first, next, month) {
  return Object.entries(next.rosters[month].days).flatMap(([day, saved]) => {
    const before = new Map((first.rosters[month]?.days[day]?.assignments ?? []).map(a => [a.employeeId, a.optionId]));
    const after = new Map(saved.assignments.map(a => [a.employeeId, a.optionId]));
    const changed = [...new Set([...before.keys(), ...after.keys()])]
      .filter(id => before.get(id) !== after.get(id)).length;
    return changed ? [{ day, changedAssignments: changed }] : [];
  });
}

export function describeAudit(event, before, after, result) {
  const { actor, action, reason, subject } = event;
  const oldIndex = indexCatalog(before.catalog);
  const newIndex = indexCatalog(after.catalog);
  let detail;
  let target;
  if (action === 'settings') {
    ({ target, ...detail } = settingsChange(before, after, subject));
  } else if (action === 'availability') {
    const person = newIndex.employees.get(subject.employeeId);
    target = `${person.name} · ${subject.start}${subject.end && subject.end !== subject.start ? ' to ' + subject.end : ''}`;
    const dated = state => (result.changedDates ?? []).map(day => ({
      day, availability: absenceLabels[state.absences[day]?.[subject.employeeId]] ?? 'No recorded absence',
    }));
    detail = { before: dated(before), after: dated(after) };
  } else if (action === 'assignment') {
    target = `${newIndex.employees.get(subject.employeeId).name} · ${subject.day}`;
    detail = { before: { assignmentChoice: explainPin(before, subject, oldIndex) },
      after: { assignmentChoice: explainPin(after, subject, newIndex) } };
  } else {
    target = subject.month;
    detail = { before: monthState(before, subject.month), after: monthState(after, subject.month) };
    if (action === 'generate') detail.generatedDates = rosterChanges(before, after, subject.month);
  }

  const impacts = (result.impact ?? []).map(item => ({
    day: item.day, gaps: item.gaps, requirements: item.requirements, droppedPins: item.droppedPins.map(
      id => oldIndex.employees.get(id)?.name ?? newIndex.employees.get(id)?.name ?? id),
    assignments: item.assignments.map(move => ({
      employeeId: move.employeeId, name: move.name,
      before: describeWork(oldIndex, move.before), after: describeWork(newIndex, move.after),
    })),
  }));
  return { actor, action, reason, target, detail: { ...detail, impact: impacts } };
}

export function auditStore(db) {
  return {
    async list({ action, before }) {
      const { rows } = await db.query(`SELECT ${entryFields} FROM smart_roster_private.audit_entries
        WHERE ($1::text IS NULL OR action = $1) AND ($2::integer IS NULL OR revision < $2)
        ORDER BY revision DESC LIMIT $3`, [action ?? null, before ?? null, pageSize + 1]);
      const entries = rows.slice(0, pageSize);
      return { entries, next: rows.length > pageSize ? entries.at(-1).revision : null };
    },
    async get(revision) {
      return (await db.query(`SELECT ${entryFields}, detail FROM smart_roster_private.audit_entries WHERE revision = $1`, [revision])).rows[0];
    },
  };
}

export async function writeAudit(tx, revision, entry) {
  await tx.query(`INSERT INTO smart_roster_private.audit_entries
    (revision, actor_id, actor_name, actor_username, action, target, reason, detail)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
  [revision, entry.actor.id, entry.actor.name, entry.actor.username, entry.action, entry.target, entry.reason, JSON.stringify(entry.detail)]);
}
