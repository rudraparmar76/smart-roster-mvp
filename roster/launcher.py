"""Start the local website and open it in the user's default browser."""

import argparse
import sqlite3
import sys
import webbrowser
from pathlib import Path
from threading import Thread

from waitress import create_server

from .domain import SEED_PATH
from .web import create_app


def default_database() -> Path:
    base = Path(sys.executable).parent if getattr(sys, "frozen", False) else Path.cwd()
    return base / "data" / "roster.sqlite3"


def start_browser(url: str):
    try:
        if webbrowser.open(url):
            return
    except (OSError, webbrowser.Error):
        pass
    print(f"Open this address in your browser: {url}", flush=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Run the Smart Roster website on this computer.")
    parser.add_argument("--db", type=Path, default=default_database(), help="Location for saved rosters")
    parser.add_argument("--seed", type=Path, default=SEED_PATH, help="Catalog to use with a new database")
    parser.add_argument("--port", type=int, default=0, help="Local website port. Defaults to a free port.")
    parser.add_argument("--no-browser", action="store_true", help="Start without opening a browser window")
    args = parser.parse_args(argv)
    if not 0 <= args.port <= 65535:
        parser.error("Choose a port from 0 to 65535.")

    try:
        site = create_app(args.db, args.seed)
        server = create_server(site, host="127.0.0.1", port=args.port, threads=4)
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error) as error:
        message = f"Smart Roster couldn't start.\n\n{error}"
        print(message, file=sys.stderr, flush=True)
        if getattr(sys, "frozen", False) and sys.platform == "win32" and not args.no_browser:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, message, "Smart Roster", 0x10)
        return 1

    url = f"http://127.0.0.1:{server.effective_port}/"
    print(f"Smart Roster is ready at {url}", flush=True)
    print("Keep this window open while you use the website. Close it to stop.", flush=True)
    if not args.no_browser:
        Thread(target=start_browser, args=(url,), daemon=True).start()
    try:
        server.run()
    except KeyboardInterrupt:
        pass
    finally:
        server.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
