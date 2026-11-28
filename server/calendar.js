import { z } from 'zod';

export class RosterError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function dateValue(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new RosterError('Choose a valid date.');
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    throw new RosterError('Choose a valid date.');
  }
  return date;
}

export function monthDays(month) {
  const first = dateValue(`${month}-01`);
  const result = [];
  const number = first.getUTCMonth();
  for (const day = first; day.getUTCMonth() === number; day.setUTCDate(day.getUTCDate() + 1)) {
    result.push(day.toISOString().slice(0, 10));
  }
  return result;
}

export function weekday(day) {
  return (dateValue(day).getUTCDay() + 6) % 7;
}

export const absenceLabels = {
  leave: 'Approved leave',
  comp_off: 'Approved comp-off',
  unavailable: 'Unavailable',
};
export const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const name = z.string().trim().min(1).max(100);
const days = z.array(z.number().int().min(0).max(6)).max(7)
  .refine(items => new Set(items).size === items.length, 'Choose each weekday only once.');
export const calendarSchema = z.object({ weekdays: days, works_holidays: z.boolean() });
export const employeeSchema = z.object({
  id, name, pod_id: id, weekly_off: days, preferred_off: days, holiday_off: z.boolean(),
});
export const podSchema = z.object({ id, name, lead_id: id.nullable() });
const minimum = z.number().int().min(1).max(1000);
export const processSchema = z.object({
  id, name, calendar: calendarSchema.optional(), minimum,
  weekday_minimum: z.record(z.string().regex(/^[0-6]$/), minimum),
  date_minimum: z.record(z.string(), minimum).default({}),
});
export const brandSchema = z.object({
  id, name, calendar: calendarSchema, processes: z.array(processSchema),
});
export const allocationSchema = z.object({
  id, employee_id: id, process_ids: z.array(id).min(1).max(100), regular: z.boolean(),
});
export const holidaySchema = z.object({ day: z.string(), name });
const catalogSchema = z.object({
  employees: z.array(employeeSchema),
  pods: z.array(podSchema),
  brands: z.array(brandSchema),
  allocations: z.array(allocationSchema),
  holidays: z.record(z.string(), name),
});

export function readInput(schema, input) {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const item = result.error.issues[0];
  const field = item.path.length ? `${item.path.join(' › ')} — ` : '';
  throw new RosterError(`${field}${item.message}`);
}

export function seedCatalog(seed) {
  const { absences, ...input } = seed;
  const catalog = validateCatalog({
    ...input,
    employees: input.employees.map(employee => ({
      holiday_off: false, preferred_off: [], ...employee,
    })),
    brands: input.brands.map(brand => ({
      ...brand,
      processes: brand.processes.map(process => ({ minimum: 1, weekday_minimum: {}, ...process })),
    })),
    allocations: input.allocations.map(allocation => ({ regular: true, ...allocation })),
  });
  return {
    catalog,
    absences: Object.fromEntries(
      [...new Set(absences.map(item => item.day))].map(day => [
        day, Object.fromEntries(absences.filter(item => item.day === day).map(item => [item.employee_id, item.kind])),
      ]),
    ),
  };
}

function byId(items, label) {
  const result = new Map(items.map(item => [item.id, item]));
  if (result.size !== items.length) throw new RosterError(`Duplicate ${label} IDs.`);
  return result;
}

export function indexCatalog(catalog) {
  return {
    employees: byId(catalog.employees, 'employee'),
    pods: byId(catalog.pods, 'pod'),
    brands: byId(catalog.brands, 'brand'),
    processes: byId(catalog.brands.flatMap(brand =>
      brand.processes.map(process => ({ ...process, brandId: brand.id })),
    ), 'work area'),
    allocations: byId(catalog.allocations, 'assignment'),
    holidays: catalog.holidays,
  };
}

export function validateCatalog(input) {
  const catalog = readInput(catalogSchema, input);
  const { employees, pods, processes, allocations } = indexCatalog(catalog);
  for (const employee of employees.values()) {
    if (!pods.has(employee.pod_id)) throw new RosterError(`Choose an existing pod for ${employee.name}.`);
  }
  for (const pod of pods.values()) {
    if (pod.lead_id && employees.get(pod.lead_id)?.pod_id !== pod.id) {
      throw new RosterError(`The lead for ${pod.name} must belong to that pod. Clear the lead before moving or removing them.`);
    }
  }
  for (const option of allocations.values()) {
    if (!employees.has(option.employee_id)) throw new RosterError('Remove or update the affected work eligibility first.');
    const work = option.process_ids.map(key => processes.get(key));
    if (work.some(item => !item) || new Set(work.map(item => item.brandId)).size !== 1
        || new Set(option.process_ids).size !== work.length) {
      throw new RosterError('Each eligible assignment must contain distinct work areas from one brand. Update eligibility before removing its work areas.');
    }
  }
  for (const day of Object.keys(catalog.holidays)) dateValue(day);
  for (const process of processes.values()) {
    for (const day of Object.keys(process.date_minimum)) dateValue(day);
  }
  return catalog;
}

export function demandFor(index, day) {
  const dow = weekday(day);
  const demand = new Map();
  for (const process of index.processes.values()) {
    const calendar = process.calendar ?? index.brands.get(process.brandId).calendar;
    if (calendar.weekdays.includes(dow) && (!Object.hasOwn(index.holidays, day) || calendar.works_holidays)) {
      demand.set(process.id, process.date_minimum?.[day] ?? process.weekday_minimum[dow] ?? process.minimum);
    }
  }
  return demand;
}

export function blocked(index, employee, day, absence) {
  const reasons = [];
  if (absence) reasons.push(absenceLabels[absence]);
  if (employee.weekly_off.includes(weekday(day))) reasons.push('Weekly off');
  if (employee.holiday_off && Object.hasOwn(index.holidays, day)) reasons.push('Holiday off');
  return reasons;
}

export function describeWork(index, work) {
  if (!work) return 'Unassigned';
  return `${index.brands.get(work.brandId)?.name ?? work.brandId} · ${work.processes.map(id => index.processes.get(id)?.name ?? id).join(', ')}`;
}
