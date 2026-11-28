import initHighs from 'highs';
import { RosterError, blocked, demandFor, weekday } from './calendar.js';

const solver = initHighs();

export function dayInputs(index, day, absences, pins = {}) {
  const demand = demandFor(index, day);
  const choices = [];
  for (const option of [...index.allocations.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const employee = index.employees.get(option.employee_id);
    const pinned = Object.hasOwn(pins, employee.id) ? pins[employee.id] : undefined;
    if (pinned !== undefined && pinned !== option.id) continue;
    if (blocked(index, employee, day, absences[employee.id]).length) continue;
    const active = option.process_ids.filter(key => demand.has(key));
    if (active.length) {
      choices.push({
        option, active, preferred: employee.preferred_off.includes(weekday(day)), forced: pinned === option.id,
      });
    }
  }
  return { demand, choices };
}

export function inputSignature(index, day, absences, pins = {}) {
  const { demand, choices } = dayInputs(index, day, absences, pins);
  return JSON.stringify([
    [...demand].sort(([a], [b]) => a.localeCompare(b)),
    choices.map(({ option, active, preferred, forced }) => [
      option.id, option.employee_id, [...active].sort(), preferred, forced,
    ]),
  ]);
}

export function validPin(index, day, absences, employeeId, optionId) {
  const employee = index.employees.get(employeeId);
  if (!employee) return 'Choose an existing employee.';
  if (optionId === null) return '';
  const option = index.allocations.get(optionId);
  if (!option || option.employee_id !== employeeId) return 'Choose a work assignment the employee is eligible for.';
  const reasons = blocked(index, employee, day, absences[employeeId]);
  if (reasons.length) return `${employee.name} is not available. ${reasons.join(', ')}.`;
  const active = demandFor(index, day);
  if (!option.process_ids.some(key => active.has(key))) return 'That work is closed on the selected date.';
  return '';
}

export async function solveDay(index, day, absences, pins = {}, { coverageFloor = new Map() } = {}) {
  for (const [employee, option] of Object.entries(pins)) {
    const reason = validPin(index, day, absences, employee, option);
    if (reason) throw new RosterError(reason, 422);
  }
  const { demand, choices } = dayInputs(index, day, absences, pins);
  if (!choices.length) return coverageFloor.size ? null : [];
  const byEmployee = new Map();
  const byProcess = new Map([...demand.keys()].map(key => [key, []]));
  const preferredWeight = index.employees.size + 1;
  const shortageWeight = index.employees.size * (preferredWeight + 1) + 1;
  const cost = [];
  const rows = [];
  const bounds = [];
  const columns = [];

  for (const [i, choice] of choices.entries()) {
    const variable = `x${i}`;
    columns.push(variable);
    cost.push(`${choice.preferred ? preferredWeight + 1 : 1} ${variable}`);
    const key = choice.option.employee_id;
    if (!byEmployee.has(key)) byEmployee.set(key, []);
    byEmployee.get(key).push(variable);
    for (const process of choice.active) byProcess.get(process).push(variable);
    if (choice.forced) rows.push(`${variable} = 1`);
  }
  for (const variables of byEmployee.values()) rows.push(`${variables.join(' + ')} <= 1`);
  for (const [i, [key, minimum]] of [...demand].entries()) {
    const slack = `s${i}`;
    cost.push(`${shortageWeight} ${slack}`);
    rows.push(`${[slack, ...byProcess.get(key)].join(' + ')} >= ${minimum}`);
    bounds.push(`0 <= ${slack} <= ${minimum}`);
  }
  for (const [key, minimum] of coverageFloor) {
    const variables = byProcess.get(key) ?? [];
    if (variables.length < minimum) return null;
    rows.push(`${variables.join(' + ')} >= ${minimum}`);
  }
  const model = [
    'Minimize', `cost: ${cost.join(' + ')}`, 'Subject To',
    ...rows.map((row, i) => `r${i}: ${row}`),
    'Bounds', ...bounds, 'Binary', ...columns, 'End',
  ].join('\n');
  const result = (await solver).solve(model, {
    time_limit: 1, mip_rel_gap: 0, mip_abs_gap: 0, output_flag: false, threads: 1,
  });
  if (coverageFloor.size && result.Status === 'Infeasible') return null;
  if (result.Status !== 'Optimal') {
    throw new RosterError(`The best roster could not be confirmed for ${day}. Please try again.`, 503);
  }
  return choices.flatMap(({ option }, i) => result.Columns[columns[i]].Primal > 0.5
    ? [{ employeeId: option.employee_id, optionId: option.id }] : []);
}
