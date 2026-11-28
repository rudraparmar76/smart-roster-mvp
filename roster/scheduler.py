"""Find provably optimal eligible daily assignments for the draft roster."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date

from ortools.sat.python import cp_model

from .domain import Catalog


class SchedulingError(RuntimeError):
    """No verified optimum was produced. Callers must retain the prior draft."""


@dataclass(frozen=True)
class Assignment:
    employee_id: str
    allocation_id: str


def solve_day(
    catalog: Catalog, day: date, absences: dict[str, str], *, time_limit: float = 1.0
) -> tuple[Assignment, ...]:
    demand = catalog.demand(day)
    if not demand:
        return ()

    model = cp_model.CpModel()
    variables = {}
    by_employee = defaultdict(list)
    by_process = defaultdict(list)
    work_costs = []
    employee_count = len(catalog.employees)
    preference_weight = employee_count + 1
    shortage_weight = employee_count * (preference_weight + 1) + 1

    for option in sorted(catalog.allocations.values(), key=lambda allocation: allocation.id):
        employee = catalog.employees[option.employee_id]
        if catalog.blocked(employee, day, absences.get(employee.id)):
            continue
        open_processes = demand.keys() & set(option.process_ids)
        if not open_processes:
            continue
        variable = model.new_bool_var(option.id)
        variables[option.id] = variable
        by_employee[employee.id].append(variable)
        for process_id in open_processes:
            by_process[process_id].append(variable)
        cost = 1 + (preference_weight if day.weekday() in employee.preferred_off else 0)
        work_costs.append(cost * variable)

    for choices in by_employee.values():
        if len(choices) > 1:
            model.add_at_most_one(choices)

    gaps = []
    for process_id, minimum in demand.items():
        gap = model.new_int_var(0, minimum, f"gap_{process_id}")
        model.add(sum(by_process[process_id]) + gap >= minimum)
        gaps.append(gap)

    model.minimize(shortage_weight * sum(gaps) + sum(work_costs))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 0
    status = solver.solve(model)
    if status != cp_model.OPTIMAL:
        raise SchedulingError(f"The best roster could not be confirmed for {day:%b %d}. Please try again.")
    return tuple(
        Assignment(catalog.allocations[allocation_id].employee_id, allocation_id)
        for allocation_id, variable in variables.items()
        if solver.boolean_value(variable)
    )
