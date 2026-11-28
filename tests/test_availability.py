import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from roster.scheduler import SchedulingError
from roster.service import DEMO_MONTH, change_availability, generate_month, read_absences, read_roster
from roster.store import connection, initialize, load_catalog


FIRST = date(2026, 11, 1)
LAST = date(2026, 11, 30)
DEMO_DAY = date(2026, 11, 17)


class AvailabilityTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name, "roster.db")
        initialize(self.path)
        generate_month(self.path, DEMO_MONTH)

    def read(self):
        with connection(self.path) as db:
            return read_roster(db, FIRST, LAST), read_absences(db, FIRST, LAST)

    def test_solo_brand_leave_and_clear_recheck_only_one_date(self):
        original, _ = self.read()
        change = change_availability(self.path, DEMO_MONTH, DEMO_DAY, "e01", "leave")
        self.assertEqual(change.after.gap_count, 2)
        self.assertEqual(change.new_gaps, 2)
        self.assertEqual(change.after.coverage["b01-rt"].candidates, (("Priya Sharma", "Approved leave"),))
        initialize(self.path)
        revised, absences = self.read()
        self.assertEqual(absences[DEMO_DAY]["e01"], "leave")
        self.assertNotIn("e01", {item.employee_id for item in revised[DEMO_DAY]})
        self.assertEqual([day for day in original if original[day] != revised[day]], [DEMO_DAY])
        repeated = change_availability(self.path, DEMO_MONTH, DEMO_DAY, "e01", "leave")
        self.assertEqual(repeated.new_gaps, 0)
        self.assertEqual(self.read()[0], revised)
        cleared = change_availability(self.path, DEMO_MONTH, DEMO_DAY, "e01", None)
        self.assertEqual(cleared.resolved_gaps, 2)
        self.assertEqual(cleared.after.gap_count, 0)
        self.assertEqual(self.read()[0], original)

    def test_remaining_team_can_fill_a_two_person_minimum(self):
        day = date(2026, 11, 21)
        with connection(self.path) as db:
            catalog = load_catalog(db)
            assignments = read_roster(db, day, day)[day]
        before_ids = {
            item.employee_id for item in assignments
            if "b24-cs" in catalog.allocations[item.allocation_id].process_ids
        }
        self.assertEqual(len(before_ids), 2)
        absent = sorted(before_ids)[0]
        change = change_availability(self.path, DEMO_MONTH, day, absent, "unavailable")
        self.assertEqual(change.after.gap_count, 0)
        expected = tuple(sorted(catalog.employees[key].name for key in {"e27", "e28", "e29"} - {absent}))
        self.assertEqual(change.after.coverage["b24-cs"].assigned, expected)

    def test_failed_change_leaves_both_absence_and_old_assignments_intact(self):
        original = self.read()
        with patch("roster.service.solve_day", side_effect=SchedulingError("Time limit")):
            with self.assertRaises(SchedulingError):
                change_availability(self.path, DEMO_MONTH, DEMO_DAY, "e01", "comp_off")
        for month, day, employee, value in (
            ("2026-12", DEMO_DAY, "e01", "leave"),
            ("2026-12", date(2026, 12, 1), "e01", "leave"),
            (DEMO_MONTH, DEMO_DAY, "unknown", "leave"),
            (DEMO_MONTH, DEMO_DAY, "e01", "unknown"),
        ):
            with self.subTest(employee=employee, day=day, value=value), self.assertRaises(ValueError):
                change_availability(self.path, month, day, employee, value)
        self.assertEqual(self.read(), original)
