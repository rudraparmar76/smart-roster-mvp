import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  RosterError, allocationSchema, brandSchema, dateValue, employeeSchema, holidaySchema, indexCatalog,
  podSchema, processSchema, readInput, validateCatalog,
} from './calendar.js';
import { clearInvalidPins, compareDay, replanDay } from './rosters.js';
import { inputSignature } from './scheduler.js';
import { validateDay } from './validate.js';

const records = {
  employees: employeeSchema.omit({ id: true }),
  pods: podSchema.omit({ id: true }),
  brands: brandSchema.omit({ id: true, processes: true }),
  allocations: allocationSchema.omit({ id: true }),
};

function findRecord(list, key) {
  const item = list.find(entry => entry.id === key);
  if (!item) throw new RosterError('That record was removed or could not be found.', 404);
  return item;
}

function updateList(list, key, mode, details) {
  if (mode === 'create') {
    list.push({ id: randomUUID(), ...details });
    return;
  }
  const item = findRecord(list, key);
  if (mode === 'delete') list.splice(list.indexOf(item), 1);
  else Object.assign(item, details);
}

function applyCatalogEdit(catalog, group, key, mode, raw) {
  if (Object.hasOwn(records, group)) {
    const detail = mode === 'delete' ? {} : readInput(records[group], raw);
    if (group === 'brands' && mode === 'create') detail.processes = [];
    updateList(catalog[group], key, mode, detail);
    return;
  }
  if (group === 'processes') {
    const existing = mode === 'create' ? null : catalog.brands.find(brand => brand.processes.some(process => process.id === key));
    if (mode !== 'create' && !existing) throw new RosterError('That work area could not be found.', 404);
    if (mode === 'delete') {
      updateList(existing.processes, key, mode);
      return;
    }
    const body = readInput(processSchema.omit({ id: true }), raw);
    const brand = existing ?? findRecord(catalog.brands, raw.brandId);
    if (existing && raw.brandId !== existing.id) throw new RosterError('Keep an existing work area in its original brand.');
    if (existing && !body.calendar) delete findRecord(existing.processes, key).calendar;
    updateList(brand.processes, key, mode, body);
    return;
  }
  if (group === 'holidays') {
    if (mode !== 'create' && !Object.hasOwn(catalog.holidays, key)) throw new RosterError('That holiday could not be found.', 404);
    if (mode === 'delete') {
      delete catalog.holidays[key];
      return;
    }
    const { day, name } = readInput(holidaySchema, raw);
    dateValue(day);
    if (day !== key && Object.hasOwn(catalog.holidays, day)) throw new RosterError('A holiday is already recorded on that date.');
    if (mode === 'update') delete catalog.holidays[key];
    catalog.holidays[day] = name;
    return;
  }
  throw new RosterError('This settings section could not be found.', 404);
}

export async function editCatalog(workspace, { group, key, mode, record }) {
  const catalog = structuredClone(workspace.catalog);
  const previous = indexCatalog(workspace.catalog);
  applyCatalogEdit(catalog, group, key, mode, record);
  const updated = validateCatalog(catalog);
  if (isDeepStrictEqual(workspace.catalog, updated)) {
    return { message: 'These settings already match the saved record.', unchanged: true, impact: [] };
  }
  workspace.catalog = updated;
  const next = indexCatalog(workspace.catalog);
  const impact = [];

  const removingEmployee = group === 'employees' && mode === 'delete';
  const beforeAbsences = removingEmployee ? structuredClone(workspace.absences) : workspace.absences;
  if (removingEmployee) {
    for (const [day, entries] of Object.entries(workspace.absences)) {
      delete entries[key];
      if (!Object.keys(entries).length) delete workspace.absences[day];
    }
  }

  for (const roster of Object.values(workspace.rosters)) {
    for (const [day, saved] of Object.entries(roster.days)) {
      const oldAbsences = beforeAbsences[day] ?? {};
      const absences = workspace.absences[day] ?? {};
      const { kept, dropped } = clearInvalidPins(next, day, absences, saved.pins);
      if (!dropped.length && inputSignature(previous, day, oldAbsences, saved.pins) === inputSignature(next, day, absences, kept)) {
        continue;
      }
      const before = validateDay(previous, day, oldAbsences, saved.assignments);
      const planned = await replanDay(next, day, absences, kept);
      roster.days[day] = { assignments: planned.assignments, pins: kept };
      roster.status = 'draft';
      roster.publishedAt = null;
      impact.push(compareDay(before, planned.report, dropped));
    }
  }
  return { message: `Settings saved. ${impact.length} roster dates rechecked.`, impact };
}
