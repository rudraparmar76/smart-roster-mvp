import tempfile
import unittest
from datetime import date
from pathlib import Path

from roster.domain import SEED_PATH, decode_seed
from roster.store import connection, initialize, load_catalog


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.raw = SEED_PATH.read_text(encoding="utf-8")
        self.catalog, self.absences = decode_seed(self.raw)

    def test_sample_staffing_has_twenty_solo_brands_and_five_teams(self):
        owners = {brand: set() for brand in self.catalog.brands}
        for option in self.catalog.allocations.values():
            if option.regular:
                brand = self.catalog.processes[option.process_ids[0]].brand_id
                owners[brand].add(option.employee_id)
        self.assertEqual(len(self.catalog.employees), 32)
        self.assertEqual(len(self.catalog.pods), 4)
        self.assertEqual(sorted(map(len, owners.values())), [1] * 20 + [2, 2, 2, 3, 3])
        self.assertEqual(len(self.absences), 2)

    def test_operating_calendars_and_minimums_are_independent(self):
        sunday = self.catalog.demand(date(2026, 11, 15))
        holiday = self.catalog.demand(date(2026, 11, 12))
        saturday = self.catalog.demand(date(2026, 11, 21))
        self.assertNotIn("b01-cs", sunday)
        self.assertIn("b22-cs", sunday)
        self.assertNotIn("b22-cs", holiday)
        self.assertIn("b21-cs", holiday)
        self.assertNotIn("b21-ac", holiday)
        self.assertIn("b01-cs", saturday)
        self.assertNotIn("b01-rt", saturday)
        self.assertEqual(saturday["b24-cs"], 2)
        self.assertEqual(self.catalog.blocked(self.catalog.employees["e01"], date(2026, 11, 12)), ("Holiday off",))
        self.assertEqual(self.catalog.blocked(self.catalog.employees["e22"], date(2026, 11, 12)), ())

    def test_cross_brand_group_is_rejected(self):
        broken = self.raw.replace('"process_ids":["b01-cs","b01-rt"]', '"process_ids":["b01-cs","b02-cs"]')
        with self.assertRaisesRegex(ValueError, "within one brand"):
            decode_seed(broken)

    def test_seeding_keeps_live_changes(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, "test.db")
            initialize(path)
            with connection(path, write=True) as db:
                db.execute("DELETE FROM absences WHERE employee_id = 'e30'")
            initialize(path)
            with connection(path) as db:
                self.assertEqual(db.execute("SELECT count(*) FROM absences").fetchone()[0], 1)
                self.assertEqual(load_catalog(db).employees["e01"].name, "Priya Sharma")
