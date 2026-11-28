"""Verify the packaged site over HTTP after extracting the final Windows ZIP."""

import argparse
import http.cookiejar
import os
import queue
import re
import subprocess
import tempfile
import threading
import urllib.parse
import urllib.request
import zipfile
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def website(executable, database):
    # Run without access to a Python installation through the caller's PATH.
    environment = dict(os.environ)
    environment.pop("PYTHONPATH", None)
    environment.pop("PYTHONHOME", None)
    environment["PATH"] = str(Path(os.environ["SystemRoot"], "System32"))
    process = subprocess.Popen(
        [str(executable), "--db", str(database), "--no-browser"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        env=environment,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    output = queue.Queue()
    threading.Thread(
        target=lambda: output.put(process.stdout.readline().rstrip()), daemon=True
    ).start()
    try:
        line = output.get(timeout=15)
        if not line.startswith("Smart Roster is ready at "):
            raise RuntimeError(f"Launcher did not start the site. {line}")
        origin = line.removeprefix("Smart Roster is ready at ").rstrip("/")
        opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        )

        def request(path, fields=None):
            body = urllib.parse.urlencode(fields).encode() if fields is not None else None
            with opener.open(origin + path, data=body, timeout=15) as response:
                return response.read().decode()

        yield request
    finally:
        process.terminate()
        process.wait(timeout=10)
        process.stdout.close()


def token(page):
    match = re.search(r'name="csrf_token" value="([^"]+)"', page)
    if not match:
        raise RuntimeError("The packaged page is missing its form token.")
    return match[1]


def smoke(archive):
    with tempfile.TemporaryDirectory(prefix="smart-roster-package-") as directory:
        folder = Path(directory)
        with zipfile.ZipFile(archive) as bundle:
            # The input is the build produced by this project's packaging step.
            bundle.extractall(folder)
        executable = folder / "Smart Roster" / "Start Smart Roster.exe"
        database = folder / "test-draft.sqlite3"
        with website(executable, database) as request:
            assert '"ready":true' in request("/health")
            home = request("/")
            assert "Generate your first roster" in home
            assert 'value="2026-11"' in home
            assert ".summary-grid" in request("/static/roster.css")
            generated = request("/generate", {"month": "2026-11", "csrf_token": token(home)})
            covered = re.search(r"Coverage checks passed</span>\s*<strong>(\d+) <small>/ (\d+)", generated)
            assert covered and covered[1] == covered[2]
            print(f"November baseline: {covered[1]}/{covered[2]} coverage checks passed.")
            changed = request("/availability", {
                "month": "2026-11", "day": "2026-11-17", "employee": "e01", "kind": "leave",
                "csrf_token": token(generated),
            })
            assert "2 staffing gaps remain for this day." in changed
            assert "Priya Sharma · Approved leave" in changed
            print("Sole-owner leave: two explained staffing gaps.")
        with website(executable, database) as request:
            reopened = request("/?month=2026-11&date=2026-11-17&employee=e01&coverage=gaps")
            assert "2 staffing gaps" in reopened and "Priya Sharma · Approved leave" in reopened
            cleared = request("/availability", {
                "month": "2026-11", "day": "2026-11-17", "employee": "e01", "kind": "clear",
                "csrf_token": token(reopened),
            })
            assert "2 resolved." in cleared and "All required work is covered" in cleared
            print("Restart: leave persisted. Clearing it restored both work areas.")
        print("Packaged Windows website smoke check passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("archive", type=Path)
    smoke(parser.parse_args().archive)
