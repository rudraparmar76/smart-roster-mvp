# Smart Roster

Smart Roster is a React and Node website for generating, reviewing, and managing monthly staff rosters. Express serves the roster API. PostgreSQL stores the catalog, availability, roster dates, and saved drafts. The sample workspace has 32 fictional employees, 25 brands, and four pods.

## Run the website locally

Use Node.js 22.13 or newer. In the project folder, run:

```sh
npm ci
npm run dev
```

Open **http://127.0.0.1:4173** in your browser. Leave the command window open while you work. The app creates an embedded PostgreSQL database in `data/postgres` and loads the sample workspace on first run. Saved changes stay in that folder.

To connect to a PostgreSQL server, copy `.env.example` to `.env` and set `DATABASE_URL` for a database dedicated to Smart Roster. The app creates its tables there. The earlier Windows MVP and its SQLite database use their own storage. The new website starts with the seeded PostgreSQL workspace.

See [the hosted demo guide](DEPLOYMENT.md) for deploying the compiled app and letting reviewers use the fictional data.

## Manager access and history

On the first visit, create the workspace owner's manager account. The owner can add more people from **Managers**. Each manager signs in with their own username and password. An existing roster stays in the same database when the sign-in and history tables are added.

Use **History** to filter saved changes and open their details. Each entry shows the manager, time, reason, and what changed. History begins with changes saved after this update. A preview, cancellation, or rejected save leaves history untouched.

## Export a finalized roster

Open a finalized month, choose **Full company** or a pod under **Export scope**, and click **Download CSV**. The file has one row per employee per date, with the pod, brand, work areas, and status from the finalized schedule. Open it in Excel or import it into Google Sheets.

Finalizing captures the data used by the export. Later name-only updates leave that file's contents intact. Regenerating or editing the schedule reopens the draft, and finalizing again makes the updated CSV available. For months finalized before this feature, the app captures the data it can still read when it first opens the upgraded database.

## Try the sample

1. Sign in, then click **Generate roster** with **November 2026** selected. Enter a short reason and confirm. The sample should show 840 of 840 coverage checks passed.
2. Choose **November 17**, select **Brand**, and choose **Juniper & Co**. Priya Sharma covers Customer messages and Returns.
3. Under **Record availability**, choose Priya, enter November 17, and select **Approved leave**. Click **Preview impact**, then **Check backups** next to either affected work area. The sample shows why no one else can cover. Enter a reason to apply, or cancel the proposal. If you apply it, preview and apply **Clear recorded absence** to restore coverage. Open **History** to see both saved changes.
4. Use **Edit a daily assignment** and **Preview impact** to see the effect of a manual choice. The manager can finalize the roster once staffing and assignment errors are cleared.
5. In **Settings**, edit the employees, pods and leads, brands, work areas, eligibility, or holidays. A work area can inherit its brand calendar or use its own. Enter a staffing minimum for a weekday or an exact date. Saving a rule rechecks affected roster dates.

## Required-feature breakdown

| Assessment requirement | Website behavior |
| --- | --- |
| 3A. Staff, brands, and processes | Add, edit, and remove staff, pods, leads, brands, processes, and eligible assignments from Settings. A person may cover more than one compatible process within one brand. |
| 3B. Client-specific working rules | Configure brand and process days, holiday rules, weekly offs, and default, weekday, or date-specific staffing minimums. |
| 3C. Monthly generation | Generate and reopen a month. The solver accounts for hard availability, eligibility, open work, and preferred days off. |
| 3D. Conflict detection | Review missing headcount, why an eligible employee could not cover, and any preferred day overridden. Validation checks that an employee has at most one assignment per day. |
| 3E. Views and editing | Switch among company, pod, brand, process, and employee views. Edit a person's assignment on a date and validate the resulting coverage before finalizing. |
| 3F. Handling changes | Record one or several availability dates or edit a staffing rule. The app rechecks affected dates and describes the saved impact. |
| 4. Representative sample | Includes solo and multi-person brands, staggered weekly offs, shared processes, a cross-brand allocation, and a sample holiday. |

## How I approached the assessment

1. **Data model.** A validated catalog connects brands to work areas and staff to pods and assignments. Dated absence, draft, and roster rows are stored in PostgreSQL.
2. **Solver and checker.** HiGHS optimizes each date for headcount coverage, then preferences, then the number of assignments. A separate validator recomputes actual coverage and checks schedule constraints.
3. **Solo and team accounts.** A single person may cover a configured group of open work areas within their brand. Two people are still needed where the minimum is two.
4. **Sole owner unavailable.** Use any eligible substitution that the scheduler can find. If a role remains short, the draft shows the affected work, the count, and the available explanation.
5. **Conflicting needs.** Hard capacity and availability rules apply to every draft. A valid partial draft can be saved for review, and unresolved shortages block finalization.
6. **Manager control.** The manager controls setup, time-off records, manual assignments, and finalization. Automatic changes are limited to dates affected by the edit.
7. **Larger teams.** Measure solve time and data access at larger sizes. Independent dates, or groups of work without shared employees, are natural units to solve separately.
8. **Another week.** Add pod-lead approval so each lead can review their team's roster before finalization.

To see a successful replacement, preview unavailability for a scheduled **Stone & Stem** worker on **November 21**. The preview names the worker who would step in and shows that its two-person minimum remains covered. For an open gap, **Check backups** tests eligible moves across the whole day and identifies any shortage a move would create elsewhere.

The daily model treats work as one assignment per person per date. Approved compatible tasks can share that assignment within one brand. [Decision log](DECISIONS.md)

## Features beyond the core requirements

- **What-if impact simulator.** Preview approved leave, unavailability, or a manual assignment against the saved roster. See which assignments and staffing gaps would change before deciding whether to apply the proposal.
- **Audit trail.** History records who saved a change, when they saved it, and why. Open an entry to see the before-and-after values and the affected assignments and coverage.
- **Owner and manager accounts.** Each manager signs in with their own account so history attributes their changes correctly. The workspace owner can also create manager accounts and view the manager list. The assessor login uses standard manager permissions in the hosted demo.

### Implemented assessment bonuses

- **Backup recommendations.** Test an eligible replacement against the whole day. The preview shows whether the move fixes the shortage or creates another one on a different brand or work area.
- **Finalized CSV export.** Download the company roster or one pod. The export preserves employee names, assignments, and statuses as they were when the roster was finalized.
- **Preference-aware scheduling and targeted updates.** The solver keeps preferred days off when coverage allows. After a saved availability or staffing-rule change, it recalculates only the affected dates.

## Verify locally

```sh
npm test
npm run build
npm run verify:site
```

To serve the compiled website after building, run `npm start`. See [verification results](VERIFICATION.md) for the checks run.
