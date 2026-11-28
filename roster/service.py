"""Connect scheduling and database operations through the application's entry points."""

import re
from calendar import monthrange
from datetime import date

from .scheduler import Assignment, SchedulingError, solve_day
from .store import connection, load_catalog
from .validation import validate_day


DEMO_MONTH = "2026-11"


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
