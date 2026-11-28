import itertools
import tempfile
import unittest
from collections import Counter
from dataclasses import replace
from datetime import date
from pathlib import Path
from unittest.mock import patch

from roster.domain import Allocation, Brand, Calendar, Catalog, Employee, Process
from roster.scheduler import SchedulingError, solve_day
from roster.service import generate_month, month_dates, read_roster
from roster.store import connection, initialize, load_catalog


MONDAY = date(2026, 11, 16)


def small_catalog():
    calendar = Calendar(frozenset(range(7)), True)
    employees = {
        "a": Employee("a", "A", "pod", frozenset(), frozenset({0}), False),
        "b": Employee("b", "B", "pod", frozenset(), frozenset(), False),
    }
    brands = {"left": Brand("left", "Left", calendar), "right": Brand("right", "Right", calendar)}
    processes = {
        "x": Process("x", "left", "Messages", None, 1, {}),
        "y": Process("y", "left", "Returns", None, 1, {}),
        "z": Process("z", "right", "Chat", None, 1, {}),
    }
    options = {
        "a-left": Allocation("a-left", "a", ("x", "y"), True),
        "a-right": Allocation("a-right", "a", ("z",), True),
        "b-left": Allocation("b-left", "b", ("x", "y"), True),
    }
    return Catalog(employees, {}, brands, processes, options, {})


def score(catalog, option_ids, day):
    active = catalog.demand(day)
    options = [catalog.allocations[key] for key in option_ids if key]
    assigned = Counter(process for option in options for process in option.process_ids)
    return (
        sum(max(0, need - assigned.get(key, 0)) for key, need in active.items()),
        sum(day.weekday() in catalog.employees[option.employee_id].preferred_off for option in options),
        len(options),
    )


class SolverTests(unittest.TestCase):
    def test_objective_matches_exhaustive_search_and_moves_cross_trained_worker(self):
        catalog = small_catalog()
        scenarios = [
            (catalog, {}),
            (catalog, {"a": "leave"}),
            (catalog, {"b": "comp_off"}),
            (replace(catalog, processes={key: value for key, value in catalog.processes.items() if key != "z"}), {}),
        ]
        for inputs, absences in scenarios:
            with self.subTest(absences=absences, demand=inputs.demand(MONDAY)):
                by_employee = [
                    [None, *[
                        option.id for option in inputs.allocations.values()
                        if option.employee_id == employee.id
                        and inputs.demand(MONDAY).keys() & set(option.process_ids)
                        and not inputs.blocked(employee, MONDAY, absences.get(employee.id))
                    ]]
                    for employee in inputs.employees.values()
                ]
                expected = min(score(inputs, group, MONDAY) for group in itertools.product(*by_employee))
                result = solve_day(inputs, MONDAY, absences)
                self.assertEqual(score(inputs, [item.allocation_id for item in result], MONDAY), expected)
                self.assertEqual(len({item.employee_id for item in result}), len(result))
        self.assertEqual(
            {item.allocation_id for item in solve_day(catalog, MONDAY, {})},
            {"a-right", "b-left"},
        )

    def test_fixed_off_blocks_an_essential_worker_and_preferred_off_can_be_overridden(self):
        catalog = small_catalog()
        self.assertIn("a", {item.employee_id for item in solve_day(catalog, MONDAY, {})})
        employees = {**catalog.employees, "a": replace(catalog.employees["a"], weekly_off=frozenset({0}))}
        result = solve_day(replace(catalog, employees=employees), MONDAY, {})
        self.assertEqual({item.employee_id for item in result}, {"b"})

    def test_zero_time_limit_reports_unconfirmed_solution(self):
        with self.assertRaises(SchedulingError):
            solve_day(small_catalog(), MONDAY, {}, time_limit=0)


class MonthlyRosterTests(unittest.TestCase):
    def test_sample_month_is_fully_covered_and_generation_rolls_back(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, "roster.db")
            initialize(path)
            dates = month_dates("2026-11")
            generate_month(path, "2026-11")
            with connection(path) as db:
                saved = read_roster(db, dates[0], dates[-1])
                catalog = load_catalog(db)
            self.assertEqual(tuple(saved), dates)
            for day, assignments in saved.items():
                self.assertEqual(score(catalog, [item.allocation_id for item in assignments], day)[0], 0, day)
            with patch("roster.service.solve_day", side_effect=[(), SchedulingError("Timeout")]):
                with self.assertRaises(SchedulingError):
                    generate_month(path, "2026-11")
            with connection(path) as db:
                self.assertEqual(read_roster(db, dates[0], dates[-1]), saved)

    def test_month_includes_leap_day_and_rejects_invalid_selection(self):
        self.assertEqual(month_dates("2028-02")[-1], date(2028, 2, 29))
        for invalid in ("2026", "2026-00", "2026-13", "0000-02", "2026-2"):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                month_dates(invalid)
