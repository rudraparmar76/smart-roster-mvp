"""Business inputs shared by the solver, validator, and application."""

import json
from dataclasses import dataclass
from datetime import date
from pathlib import Path


SEED_PATH = Path(__file__).with_name("sample_data.json")
ALL_DAYS = frozenset(range(7))
ABSENCE_LABELS = {
    "leave": "Approved leave",
    "comp_off": "Approved comp-off",
    "unavailable": "Unavailable",
}


@dataclass(frozen=True)
class Calendar:
    weekdays: frozenset[int]
    works_holidays: bool

    def is_open(self, day: date, holiday: bool) -> bool:
        return day.weekday() in self.weekdays and (not holiday or self.works_holidays)


@dataclass(frozen=True)
class Employee:
    id: str
    name: str
    pod_id: str
    weekly_off: frozenset[int]
    preferred_off: frozenset[int]
    holiday_off: bool


@dataclass(frozen=True)
class Pod:
    id: str
    name: str
    lead_id: str


@dataclass(frozen=True)
class Brand:
    id: str
    name: str
    calendar: Calendar


@dataclass(frozen=True)
class Process:
    id: str
    brand_id: str
    name: str
    calendar: Calendar | None
    minimum: int
    weekday_minimum: dict[int, int]


@dataclass(frozen=True)
class Allocation:
    id: str
    employee_id: str
    process_ids: tuple[str, ...]
    regular: bool


@dataclass(frozen=True)
class Catalog:
    employees: dict[str, Employee]
    pods: dict[str, Pod]
    brands: dict[str, Brand]
    processes: dict[str, Process]
    allocations: dict[str, Allocation]
    holidays: dict[date, str]

    def demand(self, day: date) -> dict[str, int]:
        """Map operating processes to their minimum staffing on this date."""
        holiday = day in self.holidays
        return {
            process.id: process.weekday_minimum.get(day.weekday(), process.minimum)
            for process in self.processes.values()
            if (process.calendar or self.brands[process.brand_id].calendar).is_open(day, holiday)
        }

    def blocked(self, employee: Employee, day: date, absence: str | None = None) -> tuple[str, ...]:
        reasons = []
        if absence:
            reasons.append(ABSENCE_LABELS[absence])
        if day.weekday() in employee.weekly_off:
            reasons.append("Weekly off")
        if employee.holiday_off and day in self.holidays:
            reasons.append("Holiday off")
        return tuple(reasons)


def _weekdays(values) -> frozenset[int]:
    days = frozenset(values)
    if any(type(day) is not int or day not in ALL_DAYS for day in days):
        raise ValueError("Weekdays must be numbers from 0 (Monday) to 6 (Sunday).")
    return days


def _calendar(data) -> Calendar:
    return Calendar(_weekdays(data["weekdays"]), data["works_holidays"])


def _by_id(items):
    result = {}
    for item in items:
        if not item.id or item.id in result:
            raise ValueError(f"Blank or repeated ID {item.id!r}.")
        result[item.id] = item
    return result


def decode_seed(raw: str) -> tuple[Catalog, dict[tuple[date, str], str]]:
    config = json.loads(raw)
    pods = _by_id(Pod(**item) for item in config["pods"])
    employees = _by_id(
        Employee(
            item["id"], item["name"], item["pod_id"],
            _weekdays(item["weekly_off"]), _weekdays(item.get("preferred_off", [])),
            item.get("holiday_off", False),
        )
        for item in config["employees"]
    )
    brands = _by_id(
        Brand(item["id"], item["name"], _calendar(item["calendar"]))
        for item in config["brands"]
    )
    processes = _by_id(
        Process(
            item["id"], brand["id"], item["name"],
            _calendar(item["calendar"]) if "calendar" in item else None,
            item.get("minimum", 1),
            {int(day): count for day, count in item.get("weekday_minimum", {}).items()},
        )
        for brand in config["brands"]
        for item in brand["processes"]
    )
    allocations = _by_id(
        Allocation(item["id"], item["employee_id"], tuple(item["process_ids"]), item.get("regular", True))
        for item in config["allocations"]
    )
    holidays = {date.fromisoformat(day): name for day, name in config["holidays"].items()}

    for employee in employees.values():
        if employee.pod_id not in pods:
            raise ValueError(f"Unknown pod for {employee.id}.")
    for pod in pods.values():
        if pod.lead_id not in employees or employees[pod.lead_id].pod_id != pod.id:
            raise ValueError(f"Invalid lead for pod {pod.id}.")
    for process in processes.values():
        _weekdays(process.weekday_minimum)
        if any(type(value) is not int or value <= 0 for value in [process.minimum, *process.weekday_minimum.values()]):
            raise ValueError(f"Minimum staffing must be positive for {process.id}.")
    for allocation in allocations.values():
        members = allocation.process_ids
        if allocation.employee_id not in employees or not members or len(set(members)) != len(members):
            raise ValueError(f"Invalid employee or repeated/empty process list for {allocation.id}.")
        if any(member not in processes for member in members) or len({processes[member].brand_id for member in members}) != 1:
            raise ValueError(f"Allocation {allocation.id} must use known processes within one brand.")

    absences = {}
    for item in config.get("absences", []):
        key = date.fromisoformat(item["day"]), item["employee_id"]
        if key in absences or key[1] not in employees or item["kind"] not in ABSENCE_LABELS:
            raise ValueError(f"Invalid or duplicate absence for {key}.")
        absences[key] = item["kind"]
    return Catalog(employees, pods, brands, processes, allocations, holidays), absences
