# Smart Roster

Smart Roster is a browser-based tool that generates a monthly staff roster, checks whether client work is covered, and updates the draft when someone becomes unavailable. The local MVP ships with 32 fictional employees, 25 brands, four pods, and a sample holiday.

## Start using the website

On Windows, extract the full download and double-click **Start Smart Roster.exe**. The launcher opens the website in your default browser. Keep the launcher window open while you use the site. The included **START HERE.txt** walks through the example.

1. Leave **November 2026** selected and click **Generate roster**. The sample starts with zero staffing gaps.
2. Pick **Tuesday, November 17**. In **Daily coverage**, filter for **Juniper & Co**. Priya Sharma covers Customer messages and Returns.
3. Under **Change availability**, choose Priya Sharma and **Approved leave**. Click **Save and check coverage**. The two work areas show a shortage because Priya is their only eligible employee.
4. Choose **Clear recorded absence** and save. Both shortages are resolved. Choose a month and **View saved roster** to open a draft again later.

Use the **Team schedule** pod filter to review a team. Expand **View the whole month for these employees** to see the month in one grid.

The Windows app creates a `data` folder next to the launcher. Keep that folder when moving the app to retain saved data. The website listens only on this computer.

## Run or build from source

Use Python 3.12 and a virtual environment.

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m roster.launcher
.venv\Scripts\python -m unittest discover -s tests -v
```

To create the self-contained Windows x64 bundle, run on Windows using the same Python environment.

```powershell
.venv\Scripts\python -m pip install -r requirements-build.txt
.venv\Scripts\python -m PyInstaller --noconfirm SmartRoster.spec
Copy-Item -LiteralPath 'START HERE.txt' -Destination 'dist/Smart Roster'
```

Distribute the full `dist/Smart Roster` folder. For a second sample setup, edit a copy of `roster/sample_data.json` and pass `--seed` and a new `--db` path to the launcher. Existing databases retain their saved staffing catalog and dated changes.

## Assignment breakdown

| Assessment requirement | Scheduling MVP |
| --- | --- |
| 3A. Team, brand, and process management | Validated sample catalog with regular owners, backup eligibility, pods and leads. Full browser catalog editing follows in a later milestone. |
| 3B. Client-specific operating rules | Independent operating calendars, holidays, employee availability and weekday minimums. |
| 3C. Monthly roster generation | Month picker, optimized draft generation and SQLite persistence. |
| 3D. Conflict detection and validation | Independent eligibility and coverage checks, missing headcounts and reasons, and preferred-day warnings. |
| 3E. Roster views and editing | Company roster, pod filter, daily coverage by brand and process, daily employee statuses, monthly employee grid, and a dated availability form. Dedicated stakeholder views and manual assignment editing follow later. |
| 3F. Handling changes | Record or clear an absence and recheck all brands for that date. |
| 4. Sample data and assumptions | 32 people, 25 brands, three operating calendars, and fixed and preferred days off. |
| 7–9. Submission | The private source repo and documentation are ready for review. Public hosting and the final assessment submission materials follow after the scheduling MVP. |

## How the scheduling decisions work

1. **Employees, brands, and pods.** Every employee belongs to a pod with a named lead. Each brand owns work areas with calendars and staffing targets. An allocation says what work an employee is eligible to do. A cross-trained employee can have multiple eligible options.
2. **Generation and validation.** Each date is solved independently. CP-SAT tries to cover the most required headcount, honor preferred days off, then minimize how many assignments it uses. A separate validator counts the actual assignments and checks for conflicts. Fixed weekly offs and approved absences always block work.
3. **Solo and multi-employee brands.** An approved group lets one employee cover compatible work on a single brand on the same day. A process minimum of two still means two distinct employees. For teams, each available person can be selected for one eligible daily assignment.
4. **Sole owner unavailable.** The solver uses any configured eligible backup or shows which work is short and why the eligible employees are unavailable. In the November 17 example, both Juniper work areas need coverage after Priya goes on leave.
5. **Conflicting requirements.** The app saves the best valid draft with specific remaining gaps. Mandatory availability and capacity rules still apply. A solver result whose optimum cannot be confirmed is reported separately, and the saved draft is retained.
6. **Automation and human control.** The app generates, validates, and rechecks schedules after an edit. The manager chooses staffing rules and which availability changes to apply. The MVP stores drafts for review.
7. **Doubling the team.** Measure time and quality on larger inputs first. If daily solving becomes slow, solve groups of brands independently where their eligible employees never overlap. Introduce concurrent solves only after verifying the same outcomes.
8. **One extra week.** Add a browser editor for eligibility and coverage rules, with previews of affected dates. This would let the manager act on the shortages surfaced by the MVP.

See [DECISIONS.md](DECISIONS.md) for the rationale, behavior changes, alternatives, and verification for each decision. See [VERIFICATION.md](VERIFICATION.md) for the checks run.
