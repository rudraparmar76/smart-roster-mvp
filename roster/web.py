"""Browser entry points and view data for the local operations workspace."""

import secrets
import sqlite3
from calendar import Calendar
from datetime import date
from pathlib import Path

from flask import Flask, abort, flash, redirect, render_template, request, session, url_for

from .domain import SEED_PATH
from .scheduler import SchedulingError
from .service import DEMO_MONTH, generate_month, month_dates, read_absences, read_roster
from .store import connection, initialize, load_catalog
from .validation import validate_day


DEMO_DAY = date(2026, 11, 17)


def display_date(day: date) -> str:
    return f"{day:%A, %B} {day.day}"


def selected_date(value: str, dates: tuple[date, ...]) -> date:
    try:
        day = date.fromisoformat(value)
        if day in dates:
            return day
    except ValueError:
        pass
    return DEMO_DAY if DEMO_DAY in dates else dates[0]


def create_app(db_path: Path, seed_path: Path = SEED_PATH) -> Flask:
    initialize(db_path, seed_path)
    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=secrets.token_bytes(32),
        SESSION_COOKIE_SAMESITE="Strict",
        TRUSTED_HOSTS=["localhost", "127.0.0.1"],
        MAX_CONTENT_LENGTH=16_384,
    )
    app.jinja_env.globals["display_date"] = display_date

    def csrf_token():
        if "csrf_token" not in session:
            session["csrf_token"] = secrets.token_urlsafe(24)
        return session["csrf_token"]

    app.jinja_env.globals["csrf_token"] = csrf_token

    @app.before_request
    def protect_forms():
        if request.method == "POST":
            received = request.form.get("csrf_token", "")
            if not secrets.compare_digest(received.encode(), csrf_token().encode()):
                abort(400, "This form has expired. Reload the roster and try again.")

    @app.get("/health")
    def health():
        return {"ready": True}

    @app.get("/")
    def index():
        try:
            dates = month_dates(request.args.get("month", DEMO_MONTH))
        except ValueError:
            dates = month_dates(DEMO_MONTH)
        day = selected_date(request.args.get("date", ""), dates)
        month = dates[0].isoformat()[:7]

        with connection(db_path) as db:
            catalog = load_catalog(db)
            roster = read_roster(db, dates[0], dates[-1])
            absences = read_absences(db, dates[0], dates[-1])
        reports = {
            scheduled_day: validate_day(catalog, scheduled_day, absences.get(scheduled_day, {}), assignments)
            for scheduled_day, assignments in roster.items()
        }
        pod_id = request.args.get("pod", "")
        if pod_id not in catalog.pods:
            pod_id = ""
        brand_id = request.args.get("brand", "")
        if brand_id not in catalog.brands:
            brand_id = ""
        report = reports.get(day)
        coverage_filter = request.args.get("coverage", "all")
        if coverage_filter not in {"all", "gaps", "closed"}:
            coverage_filter = "all"
        rows = []
        if report:
            for process in sorted(
                catalog.processes.values(), key=lambda item: (catalog.brands[item.brand_id].name, item.name)
            ):
                row = report.coverage.get(process.id)
                if brand_id and process.brand_id != brand_id:
                    continue
                if coverage_filter == "gaps" and (not row or not row.missing):
                    continue
                if coverage_filter == "closed" and row:
                    continue
                rows.append((catalog.brands[process.brand_id], process, row))
        employees = sorted(
            (person for person in catalog.employees.values() if not pod_id or person.pod_id == pod_id),
            key=lambda person: person.name,
        )
        weeks = [
            [dates[number - 1] if number else None for number in week]
            for week in Calendar().monthdayscalendar(day.year, day.month)
        ]
        first_gap = next((item for item, detail in reports.items() if detail.gap_count), None)
        return render_template(
            "index.html", catalog=catalog, employees=employees, dates=dates, day=day, month=month,
            weeks=weeks, reports=reports, report=report, rows=rows, pod_id=pod_id, brand_id=brand_id,
            coverage_filter=coverage_filter, first_gap=first_gap,
            total_checks=sum(len(detail.coverage) for detail in reports.values()),
            total_gaps=sum(detail.gap_count for detail in reports.values()),
            total_preferences=sum(detail.preference_count for detail in reports.values()),
            dirty_days=sum(bool(detail.errors) for detail in reports.values()),
        )

    @app.post("/view-month")
    def view_month():
        month = request.form.get("month", "")
        try:
            month_dates(month)
        except ValueError:
            flash("Choose a valid month and year, then try again.", "error")
            return redirect(url_for("index"))
        return redirect(url_for("index", month=month))

    @app.post("/generate")
    def generate():
        month = request.form.get("month", "")
        try:
            dates = month_dates(month)
        except ValueError:
            flash("Choose a valid month and year, then try again.", "error")
            return redirect(url_for("index"))
        try:
            generate_month(db_path, month)
        except SchedulingError as error:
            flash(str(error), "error")
        except sqlite3.Error:
            app.logger.exception("Could not save the roster.")
            flash("The roster could not be saved. Try again in a moment.", "error")
        else:
            flash(f"Roster generated for {dates[0]:%B %Y}. Review coverage below.", "success")
        return redirect(url_for("index", month=month))

    return app
