"""Recompute staffing from assignments independently of the optimization model."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date

from .domain import Catalog
from .scheduler import Assignment


@dataclass(frozen=True)
class Work:
    brand: str
    processes: tuple[str, ...]

    @property
    def description(self):
        return f"{self.brand} — {', '.join(self.processes)}"


@dataclass(frozen=True)
class PersonStatus:
    work: Work | None
    reasons: tuple[str, ...]
    preferred_off_used: bool

    @property
    def label(self):
        if self.work:
            return "Working"
        if self.reasons:
            return " · ".join(self.reasons)
        return "Available, unassigned"


@dataclass(frozen=True)
class Coverage:
    required: int
    assigned: tuple[str, ...]
    candidates: tuple[tuple[str, str], ...]

    @property
    def missing(self):
        return max(0, self.required - len(self.assigned))


@dataclass(frozen=True)
class DayReport:
    coverage: dict[str, Coverage]
    people: dict[str, PersonStatus]
    errors: tuple[str, ...]

    @property
    def gap_count(self):
        return sum(row.missing > 0 for row in self.coverage.values())

    @property
    def missing_count(self):
        return sum(row.missing for row in self.coverage.values())

    @property
    def preference_count(self):
        return sum(person.preferred_off_used for person in self.people.values())


def validate_day(
    catalog: Catalog,
    day: date,
    absences: dict[str, str],
    assignments: tuple[Assignment, ...],
) -> DayReport:
    demand = catalog.demand(day)
    blocks = {
        employee.id: catalog.blocked(employee, day, absences.get(employee.id))
        for employee in catalog.employees.values()
    }
    work_by_employee = {}
    people_by_process = defaultdict(list)
    seen = set()
    errors = []

    for assignment in assignments:
        employee = catalog.employees.get(assignment.employee_id)
        allocation = catalog.allocations.get(assignment.allocation_id)
        if not employee:
            errors.append(f"Unknown employee: {assignment.employee_id}.")
            continue
        if employee.id in seen:
            errors.append(f"{employee.name} has more than one daily assignment.")
            continue
        seen.add(employee.id)
        if not allocation or allocation.employee_id != employee.id:
            errors.append(f"{employee.name} has an ineligible assignment.")
            continue
        if blocks[employee.id]:
            errors.append(f"{employee.name} is assigned while off: {', '.join(blocks[employee.id])}.")
            continue
        active = tuple(catalog.processes[key] for key in allocation.process_ids if key in demand)
        if not active:
            errors.append(f"{employee.name} is assigned to closed work.")
            continue
        work_by_employee[employee.id] = Work(
            catalog.brands[active[0].brand_id].name, tuple(process.name for process in active)
        )
        for process in active:
            people_by_process[process.id].append(employee.id)

    people = {
        employee.id: PersonStatus(
            work_by_employee.get(employee.id), blocks[employee.id],
            employee.id in work_by_employee and day.weekday() in employee.preferred_off,
        )
        for employee in catalog.employees.values()
    }

    coverage = {}
    for process_id, required in demand.items():
        assigned_ids = set(people_by_process[process_id])
        assigned = tuple(sorted(catalog.employees[employee_id].name for employee_id in assigned_ids))
        candidates = []
        if len(assigned) < required:
            eligible = {
                option.employee_id for option in catalog.allocations.values()
                if process_id in option.process_ids
            }
            for employee_id in eligible - assigned_ids:
                employee = catalog.employees[employee_id]
                status = people[employee_id]
                reason = f"Assigned to {status.work.description}" if status.work else status.label
                candidates.append((employee.name, reason))
        coverage[process_id] = Coverage(required, assigned, tuple(sorted(candidates)))
    return DayReport(coverage, people, tuple(errors))
