import tempfile
import unittest
from dataclasses import replace
from datetime import date
from pathlib import Path
from unittest.mock import patch

from roster.domain import SEED_PATH, decode_seed
from roster.scheduler import Assignment, SchedulingError
from roster.service import generate_month, read_roster
from roster.store import connection, initialize
from roster.validation import validate_day
from test_scheduler import MONDAY, small_catalog


class ValidationTests(unittest.TestCase):
    def test_duplicate_ineligible_and_blocked_assignments_do_not_count(self):
        report = validate_day(
            small_catalog(), MONDAY, {"b": "comp_off"},
            (
                Assignment("a", "a-left"),
                Assignment("a", "a-right"),
                Assignment("b", "b-left"),
                Assignment("unknown", "b-left"),
            ),
        )
        self.assertEqual(len(report.errors), 3)
        self.assertEqual(report.coverage["x"].assigned, ("A",))
        self.assertEqual(report.coverage["z"].missing, 1)
        self.assertEqual(report.coverage["z"].candidates, (("A", "Assigned to Left — Messages, Returns"),))
        self.assertEqual(report.preference_count, 1)
        self.assertIn("ineligible", validate_day(
            small_catalog(), MONDAY, {}, (Assignment("b", "a-left"),)
        ).errors[0])

    def test_group_counts_only_open_processes_and_flags_sole_owners_leave(self):
        catalog, _ = decode_seed(SEED_PATH.read_text(encoding="utf-8"))
        priyas_group = Assignment("e01", "e01-b01-cs-rt")
        saturday = validate_day(catalog, date(2026, 11, 21), {}, (priyas_group,))
        self.assertEqual(saturday.coverage["b01-cs"].assigned, ("Priya Sharma",))
        self.assertNotIn("b01-rt", saturday.coverage)
        sunday = validate_day(catalog, date(2026, 11, 22), {}, (priyas_group,))
        self.assertIn("Weekly off", sunday.errors[0])
        weekday = validate_day(catalog, date(2026, 11, 17), {"e01": "leave"}, ())
        for process in ("b01-cs", "b01-rt"):
            self.assertEqual(weekday.coverage[process].candidates, (("Priya Sharma", "Approved leave"),))
        employee = replace(catalog.employees["e01"], weekly_off=frozenset())
        allowed_sunday = replace(catalog, employees={**catalog.employees, "e01": employee})
        self.assertIn("closed work", validate_day(
            allowed_sunday, date(2026, 11, 22), {}, (priyas_group,)
        ).errors[0])

    def test_invalid_solver_output_leaves_no_draft(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, "roster.db")
            initialize(path)
            with patch("roster.service.solve_day", return_value=(Assignment("e01", "e01-b01-cs-rt"),)):
                with self.assertRaisesRegex(SchedulingError, "did not pass"):
                    generate_month(path, "2026-11")
            with connection(path) as db:
                self.assertFalse(read_roster(db, date(2026, 11, 1), date(2026, 11, 30)))
