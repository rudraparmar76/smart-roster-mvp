"""Connect scheduling and database operations through the application's entry points."""

import re
from calendar import monthrange
from dataclasses import dataclass
from datetime import date

from .domain import ABSENCE_LABELS
from .scheduler import Assignment, SchedulingError, solve_day
from .store import connection, load_catalog
from .validation import DayReport, validate_day


DEMO_MONTH = "2026-11"


@dataclass(frozen=True)
class AvailabilityChange:
    employee_name: str
    previous_kind: str | None
    before: DayReport
    after: DayReport

    @property
    def new_gaps(self):
        return sum(
            row.missing > 0 and self.before.coverage[key].missing == 0
            for key, row in self.after.coverage.items()
        )

    @property
    def resolved_gaps(self):
        return sum(
            row.missing > 0 and self.after.coverage[key].missing == 0
            for key, row in self.before.coverage.items()
        )


def month_dates(month: str) -> tuple[date, ...]:
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}", month):
        raise ValueError("Choose a month and year.")
    year, number = map(int, month.split("-"))
    first = date(year, number, 1)
    return tuple(first.replace(day=n) for n in range(1, monthrange(year, number)[1] + 1))


def read_absences(db, first: date, last: date) -> dict[date, dict[str, str]]:
    result = {}
    for row in db.execute("SELECT * FROM absences WHERE day BETWEEN ? AND ?", (first.isoformat(), last.isoformat())):
        result.setdefault(date.fromisoformat(row["day"]), {})[row["employee_id"]] = row["kind"]
    return result


def read_roster(db, first: date, last: date) -> dict[date, tuple[Assignment, ...]]:
    bounds = first.isoformat(), last.isoformat()
    days = {
        row["day"]: []
        for row in db.execute("SELECT day FROM roster_days WHERE day BETWEEN ? AND ? ORDER BY day", bounds)
    }
    for row in db.execute(
        "SELECT * FROM assignments WHERE day BETWEEN ? AND ? ORDER BY day, employee_id", bounds
    ):
        days[row["day"]].append(Assignment(row["employee_id"], row["allocation_id"]))
    return {date.fromisoformat(day): tuple(assignments) for day, assignments in days.items()}


def write_day(db, day: date, assignments: tuple[Assignment, ...]):
    key = day.isoformat()
    db.execute("INSERT OR IGNORE INTO roster_days VALUES (?)", (key,))
    db.execute("DELETE FROM assignments WHERE day = ?", (key,))
    db.executemany(
        "INSERT INTO assignments VALUES (?, ?, ?)",
        [(key, item.employee_id, item.allocation_id) for item in assignments],
    )


def plan_day(catalog, day: date, absences: dict[str, str]):
    assignments = solve_day(catalog, day, absences)
    report = validate_day(catalog, day, absences, assignments)
    if report.errors:
        raise SchedulingError(f"The roster did not pass its checks for {day:%b %d}. Please try again.")
    return assignments, report


def generate_month(db_path, month: str):
    dates = month_dates(month)
    with connection(db_path, write=True) as db:
        catalog = load_catalog(db)
        absences = read_absences(db, dates[0], dates[-1])
        for day in dates:
            assignments, _ = plan_day(catalog, day, absences.get(day, {}))
            write_day(db, day, assignments)


def change_availability(db_path, month: str, day: date, employee_id: str, kind: str | None):
    if day not in month_dates(month):
        raise ValueError("Choose a date in the roster month.")
    if kind is not None and kind not in ABSENCE_LABELS:
        raise ValueError("Choose a valid availability change.")

    with connection(db_path, write=True) as db:
        catalog = load_catalog(db)
        employee = catalog.employees.get(employee_id)
        if not employee:
            raise ValueError("Choose an employee.")
        roster = read_roster(db, day, day)
        if day not in roster:
            raise ValueError("Generate this month’s roster before recording a change.")

        absences = read_absences(db, day, day).get(day, {})
        previous = absences.get(employee_id)
        before = validate_day(catalog, day, absences, roster[day])
        if previous == kind and not before.errors:
            return AvailabilityChange(employee.name, previous, before, before)

        key = day.isoformat(), employee_id
        if kind is None:
            db.execute("DELETE FROM absences WHERE day = ? AND employee_id = ?", key)
            absences.pop(employee_id, None)
        else:
            db.execute(
                """INSERT INTO absences VALUES (?, ?, ?)
                   ON CONFLICT(day, employee_id) DO UPDATE SET kind = excluded.kind""",
                (*key, kind),
            )
            absences[employee_id] = kind
        assignments, after = plan_day(catalog, day, absences)
        write_day(db, day, assignments)
        return AvailabilityChange(employee.name, previous, before, after)
