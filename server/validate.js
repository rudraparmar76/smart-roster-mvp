import { blocked, demandFor, weekday } from './calendar.js';

export function validateDay(index, day, absences, assignments) {
  const demand = demandFor(index, day);
  const counts = new Map([...demand].map(([key]) => [key, []]));
  const working = new Map();
  const seen = new Set();
  const errors = [];
  for (const { employeeId, optionId } of assignments) {
    const employee = index.employees.get(employeeId);
    const option = index.allocations.get(optionId);
    if (!employee) {
      errors.push(`Unknown employee ${employeeId}.`);
    } else if (seen.has(employeeId)) {
      errors.push(`${employee.name} has more than one daily assignment.`);
    } else {
      seen.add(employeeId);
      const reasons = blocked(index, employee, day, absences[employeeId]);
      const active = option?.process_ids.filter(key => demand.has(key));
      if (!option || option.employee_id !== employeeId) {
        errors.push(`${employee.name} has an ineligible assignment.`);
      } else if (reasons.length) {
        errors.push(`${employee.name} is scheduled while off. ${reasons.join(', ')}.`);
      } else if (!active.length) {
        errors.push(`${employee.name} is assigned to closed work.`);
      } else {
        const brandId = index.processes.get(active[0]).brandId;
        working.set(employeeId, { brandId, processes: active, optionId });
        for (const key of active) counts.get(key).push(employeeId);
      }
    }
  }

  const people = [...index.employees.values()].map(employee => {
    const work = working.get(employee.id) ?? null;
    return {
      id: employee.id, name: employee.name, podId: employee.pod_id, work,
      reasons: blocked(index, employee, day, absences[employee.id]),
      preferenceUsed: Boolean(work && employee.preferred_off.includes(weekday(day))),
    };
  });
  const peopleById = new Map(people.map(person => [person.id, person]));
  const coverage = [...index.processes.values()].map(process => {
    const required = demand.get(process.id) ?? 0;
    const assigned = counts.get(process.id) ?? [];
    const missing = Math.max(0, required - assigned.length);
    const eligible = missing ? new Set([...index.allocations.values()]
      .filter(option => option.process_ids.includes(process.id)).map(option => option.employee_id)) : new Set();
    const candidates = [...eligible].filter(key => !assigned.includes(key)).map(key => {
      const person = peopleById.get(key);
      const booked = person.work && index.brands.get(person.work.brandId).name;
      return {
        id: key, name: person.name,
        reason: booked ? `Assigned to ${booked}` : person.reasons.join(', ') || 'Available, unassigned',
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return {
      processId: process.id, processName: process.name,
      brandId: process.brandId, brandName: index.brands.get(process.brandId).name,
      required, assigned, missing, candidates,
    };
  });
  return { day, people, coverage, errors };
}

export function reportSummary(report) {
  return {
    required: report.coverage.filter(row => row.required).length,
    gaps: report.coverage.filter(row => row.missing).length,
    missing: report.coverage.reduce((sum, row) => sum + row.missing, 0),
    errors: report.errors.length,
    preferences: report.people.filter(person => person.preferenceUsed).length,
  };
}
