# Decision log

Each entry records the choice, alternatives, why it matters, and how we checked it.

Decisions 001–010 describe the original local MVP. Decisions 011 onward describe the React, Node, and PostgreSQL website.

## 001. Ship a browser-first scheduling milestone

- **Choice.** Start with sample rules, monthly generation, coverage review, and a date-specific availability change. Run the website locally for this milestone.
- **Why and alternatives.** Full admin screens and hosting were considered. The first review needs a complete scheduling demonstration with fewer setup and screen decisions.
- **Effect and trade-off.** The operations manager can generate and adjust a draft with sample staff. Editing the entire staffing catalog takes an updated seed and a fresh database.
- **Verification.** The quick-start scenario and browser workflow are the acceptance checks for this decision.

## 002. Store a stable input catalog and separate live schedule records

- **Choice.** Seed SQLite with a validated catalog snapshot. Store dated absences and roster assignments separately. Use stable IDs to connect employees, pods, brands, processes, and allocations.
- **Why and alternatives.** A spreadsheet or live seed-file reads could change eligibility underneath a saved roster. A fully editable catalog adds workflow and migration decisions. A seed snapshot gives the initial draft stable inputs.
- **Effect and trade-off.** Relaunching uses the same staffing rules and retains user-entered changes. To try an edited catalog, start with a fresh database path. Catalog editing later will need a versioned migration or editable tables.
- **Verification.** Seed tests check relationships and that reinitializing an existing database preserves its data.

## 003. Use operating calendars and explicit same-brand work groups

- **Choice.** Calendar overrides belong to brand processes. Employee days off belong to employees. Every allocation states which tasks one person can cover in a daily work assignment, including any approved group of tasks.
- **Why and alternatives.** A uniform calendar would miss client obligations. Exclusive task-only assignments would make common solo-brand coverage impossible. Unrestricted sharing would overstate coverage.
- **Effect and trade-off.** One support employee can count once in each open task in an approved group. A group never spans brands. Workload within a group and within-day shift timing remain business assumptions.
- **Verification.** Input tests check that cross-brand groups are rejected and client holidays and employee holiday offs can differ.

## 004. Optimize coverage before preferences and assignment count

- **Choice.** Use OR-Tools CP-SAT to minimize uncovered headcount, then preferred days off assigned, then number of people scheduled. Hard blocks remove assignment options. Solve dates independently with a fixed search seed and one worker.
- **Why and alternatives.** First-available scheduling can strand a brand while a feasible reassignment exists. A simple person-to-task matching model misses approved multi-task groups. The objective weights make each priority dominate all lower priorities.
- **Effect and trade-off.** Genuine shortages can remain in the best available draft. Each missing person at each process has equal priority. Scheduling limits are daily, so weekly workload balancing and preference fairness across the month need a later model.
- **Verification.** An exhaustive small fixture checks the objective, alongside sample-month, hard-block, and timeout tests.

## 005. Store month generation in one transaction

- **Choice.** Store one record per generated date, even if it has no assignments. All days of a generation request are committed together. Keep any existing absences.
- **Why and alternatives.** Independent daily saves could leave a half-generated month after a timeout or exception. Deriving generated dates from assignments would hide valid empty dates.
- **Effect and trade-off.** A failed generation retains the original draft. One SQLite write transaction also serializes concurrent schedule changes; the local MVP suits one operations manager.
- **Verification.** Tests simulate a failed re-generation, then reopen the database and compare the saved dates and assignments.

## 006. Validate coverage from the actual work roster

- **Choice.** Recount distinct employees per open process in an independent validator. Report hard assignment errors separately from shortages and preferred-day warnings.
- **Why and alternatives.** Solver slack values describe the model. An independent count also catches duplicate, ineligible, closed-work, and off-day assignments from any future editor or import.
- **Effect and trade-off.** A valid partial draft can explain a shortage. The save gate rejects invalid assignments. A candidate's reason describes the displayed draft. Other equally good drafts may assign that person differently.
- **Verification.** Tests supply deliberately invalid assignments, check a grouped assignment on a day when one task is closed, and verify candidate reasons including approved leave and current bookings.

## 007. Put the roster, day navigation, and coverage in one workspace

- **Choice.** Start with one visible generation action, a month calendar, plain-language coverage counts, and a daily team table. Offer a whole-month employee grid and filters within the same workflow.
- **Why and alternatives.** A spreadsheet-only grid makes shortages and who can cover them hard to discover. Five separate pages would add navigation before the core workflow is familiar.
- **Effect and trade-off.** New users can start from one page and follow the example. Coverage and pod filters are scoped to their own panels. The workspace is optimized for reviewing one date at a time.
- **Verification.** Web tests exercise first use, saved-month loading, daily brand and pod filters, the monthly grid, and form protection.

## 008. Treat availability changes as a day-wide transaction

- **Choice.** Ask which employee and change to record on the day already selected. Apply or clear it, solve all brands for that date, validate, and save together. Report new and resolved staffing gaps.
- **Why and alternatives.** A single-brand patch can send a cross-trained employee to two places. Rebuilding every date would create unnecessary review work. The daily model makes a date-wide check sufficient.
- **Effect and trade-off.** Other dates keep their saved assignments. Equally good assignments within the edited date may shift. Repeated identical changes preserve their saved result. A timed-out edit rolls back both the change and its roster.
- **Verification.** Tests cover Priya's two shortages and restoration, backup coverage on a day needing two people, invalid changes, retry, restart, and atomic rollback.

## 009. Open a local website from a portable Windows launcher

- **Choice.** Package the Python runtime, solver, templates, and sample data together. Use a loopback-only WSGI server and open the default browser. Keep the user database beside the executable.
- **Why and alternatives.** Manual package setup creates a barrier for first-time users, and public hosting is a later milestone. A portable folder keeps the local setup to extraction and one launch.
- **Effect and trade-off.** The full scheduling experience runs in the browser, with a small launcher window for its lifetime. The bundle targets Windows x64. Source remains available for other development environments.
- **Verification.** The package needs to generate a month and save and clear a dated absence after extraction. See the release checks in VERIFICATION.md.

## 010. Version the work using one private pull request per feature

- **Choice.** Split data and policies, scheduling, validation, browser workflow, availability edits, and packaging into separate PRs. Merge each after its checks pass.
- **Why and alternatives.** A single large PR would make behavior and tests harder to audit. This sequence follows the dependencies and gives the owner a working default branch at handoff.
- **Effect and trade-off.** Each feature includes its own evidence and decision-log changes. The private repository keeps the application source within the owner's access settings.
- **Verification.** Confirm repository visibility, merged PR status, and the final default branch tree.

## 011. Port the verified scheduling model to Node

- **Choice.** Run an exact mixed-integer model in Node through HiGHS WebAssembly. Keep the previously agreed daily capacity, grouped work, calendar precedence, and preference priorities.
- **Why and alternatives.** The original CP-SAT wrapper runs in Python. A first-fit JavaScript rewrite can miss feasible coverage. WebAssembly runs the solver inside the Node backend without a second service.
- **Effect and trade-off.** The browser app can ship through a Node toolchain. Equivalent assignments may use different employees when every scheduling priority ties.
- **Verification.** The Node tests compare all 840 sample coverage checks, both leave scenarios, hard constraint errors, and a small exhaustive oracle.

## 012. Store the Node workspace in PostgreSQL

- **Choice.** Use PostgreSQL with dated absence and assignment tables. Keep the related staffing catalog in one validated JSONB row. Let local development use embedded PostgreSQL, or connect directly to a PostgreSQL server from the same app.
- **Why and alternatives.** The user selected PostgreSQL. Embedded PostgreSQL removes local server setup while running the same SQL. A revision check in one transaction lets the app update the catalog, absence records, and roster dates together.
- **Effect and trade-off.** Users can save and reopen rosters. Concurrent changes can conflict at workspace level and require refreshing. Reading the catalog as a unit suits this assessment-sized workspace.
- **Verification.** Service tests exercise PostgreSQL SQL, reopening a database, edit conflicts, and rollback.

## 013. Keep manual edits explicit and validate before finalizing

- **Choice.** Save a manager's manual assignment as a pin for that person and date. Re-optimize the remaining assignments and report the date-specific impact. Require complete valid coverage before finalization.
- **Why and alternatives.** Blind regeneration can discard a manual choice. An unrestricted editor can record incompatible assignments. A pin preserves a valid choice while leaving the other assignments open for adjustment.
- **Effect and trade-off.** A pin can produce a staffing gap. If a later change invalidates a pin, the app reports that it was dropped. Changes reopen finalized rosters as drafts.
- **Verification.** API tests cover manual editing, invalid assignments, availability changes, and finalization.

## 014. Recheck only affected dates after setup edits

- **Choice.** Validate references for staff, pods, leads, brands, work areas, holidays, and eligible assignments. Compare each saved date's effective coverage, eligible choices, and manual pins before solving again. A date-specific minimum takes precedence over a weekday minimum on an open day.
- **Why and alternatives.** Blindly regenerating all months creates needless changes. Saving a rule without rechecking leaves the roster out of date. Comparing the solver inputs bounds the impact to dates where the rules alter a scheduling decision.
- **Effect and trade-off.** Name changes update the displayed labels without solving. Rule changes reopen affected finalized months. Before deleting an employee, work area, or brand, remove or update dependent eligibility and any pod-lead reference. Deleting an employee past those checks removes their availability entries.
- **Verification.** Settings tests cover CRUD and references, an exact-date staffing change, a holiday, and preservation of an unrelated date.

## 015. Use one React roster workspace with five focused views

- **Choice.** Provide company, pod, brand, work area, and employee views with one date picker and consistent staffing states. Keep dated changes, manual assignments, and finalization in the same workspace.
- **Why and alternatives.** Separate tools or pages would make new users relearn the workflow. A shared view selector keeps the same controls while changing whose work is visible.
- **Effect and trade-off.** Company summary figures stay company-wide. Pod and employee views scope the people list and show associated work areas. Brand and process views show relevant staffing and possible employees.
- **Verification.** Build the React app and verify its served browser page, API routes, and scope output.

## 016. Expose the full staffing catalog with browser forms

- **Choice.** Give the manager a Settings area for staff, pods and leads, brands, work areas, eligibility, and holidays. Use separate fields for fixed and preferred days off, operating days, and staffing overrides. Show both changed requirements and staffing shortages after a save.
- **Why and alternatives.** Editing JSON is hard to validate and explain to a first-time user. Forms make the same inputs discoverable and preserve validation messages from the server.
- **Effect and trade-off.** The manager can complete setup and revise operating rules from the website. Groups of compatible work areas can be edited together, and linked records must be updated before deletion.
- **Verification.** Setup render tests check available sections. Integration tests exercise saves, reference errors, and the resulting roster changes.

## 017. Start the active project as a browser website

- **Choice.** Make the active checkout a Node project that starts with npm. Preserve the earlier Windows MVP in repository history.
- **Why and alternatives.** The user chose a website as the starting point. A separate launcher adds a platform constraint and duplicates startup and packaging work.
- **Effect and trade-off.** The same source starts the website on supported Node platforms. Local launch uses a fresh PostgreSQL sample database. Older SQLite drafts remain usable with their earlier release.
- **Verification.** Compile and serve the website locally, run the required-feature tests, and verify setup from the active README. Hosting and submission are outside this milestone.

## 018. Simulate changes with the live scheduler before saving

- **Choice.** Run availability and manual assignment proposals against an in-memory copy of the saved workspace. Show affected assignments, staffing gaps, and dates without drafts. Require an explicit Apply action that uses the preview's revision.
- **Why and alternatives.** Generating a separate saved draft for every proposal would add records the manager never approved. Reusing the same solver and checks gives the preview the same scheduling rules as Apply.
- **Effect and trade-off.** Preview and Cancel leave the database untouched. Apply rejects a preview if the workspace changed after it was calculated. A date without a draft can receive a future availability record, with coverage checked at generation time.
- **Verification.** Tests compare database contents before and after previews, check invalid and stale proposals, and render the Apply and Cancel controls.

## 019. Identify saved changes through manager accounts

- **Choice.** Let the first manager become the workspace owner. Give the owner a screen to create named manager accounts, and use database-backed sessions to identify the current manager.
- **Why and alternatives.** A typed author name cannot prove who made a save. App-managed accounts work with the existing PostgreSQL connection and do not require setting up a separate identity provider.
- **Effect and trade-off.** Managers sign in before accessing the workspace. The existing catalog and drafts stay in the same database. Account and session storage lives in a private schema.
- **Verification.** Tests cover owner setup, manager permissions, password checks, session revocation, and opening an existing roster after the schema upgrade.

## 020. Append audit history in the roster transaction

- **Choice.** Capture the authenticated manager, database timestamp, required reason, before-and-after details, and scheduling impact for saved roster, availability, and settings changes. Write one record in the same transaction as the new workspace revision.
- **Why and alternatives.** Writing history after the roster could leave an unexplained change if the second write failed. A server-side record ties the change to the manager who applied it.
- **Effect and trade-off.** History can be filtered by action and opened per entry. It starts with new saved changes. No-op saves, previews, failed writes, and canceled proposals have no audit entry.
- **Verification.** Tests compare database state and history for previews, stale writes, and denied saves. A deliberately failed audit insert rolls back its associated roster edit.

## 021. Validate backup moves against the whole day

- **Choice.** Show replacements the preview already found. For each remaining gap, test eligible and available workers one work area at a time while preserving manual choices. First require the move to improve the selected gap and preserve coverage elsewhere. If that is infeasible, show the impact of a plan that fills at least one missing slot.
- **Why and alternatives.** An eligibility list misses the work an employee would leave behind. Reusing the solver and validator shows whether an apparently available replacement improves coverage or shifts a shortage.
- **Effect and trade-off.** Managers can review checked alternatives in six-option batches, including named shortages and unavailable candidates. Backup checks leave the database untouched. Apply saves the original proposal. A specific alternative can be previewed as a manual assignment.
- **Verification.** Tests cover a safe reassignment, a shortage shifted across brands, an automatic replacement, a fixed assignment, and read-only backup checks.

## 022. Capture the CSV data when a roster is finalized

- **Choice.** Create a private snapshot of the employee, pod, assignment, and status fields in the finalization transaction. Serve a signed-in CSV download for the full company or a pod. Capture older finalized rosters from the stored data available at upgrade.
- **Why and alternatives.** Exporting from the live catalog can change a previously shared file after a name edit. A snapshot gives repeated downloads the same data and keeps downloadable months tied to finalization.
- **Effect and trade-off.** Downloads leave the roster and history untouched. Reopening the month removes its downloadable snapshot until the next finalization. CSV uses UTF-8 and escapes spreadsheet formula prefixes, quotes, and line breaks.
- **Verification.** Tests check authorized access, row counts, spreadsheet formatting, legacy months, preserved names, and a regenerated export.

## 023. Deploy a dedicated HTTPS assessment workspace

- **Choice.** Serve the compiled React app and API from one Node service connected to a dedicated PostgreSQL database. Provision an owner and separate reviewer in the first startup transaction.
- **Why and alternatives.** Keeping one origin lets the existing session and API flow work behind the host's HTTPS proxy. Server-side account setup prevents a public visitor from becoming the first owner. The reviewer can exercise the workflow from a separate account.
- **Effect and trade-off.** Hosted startup requires external PostgreSQL. The browser's account setup remains available on localhost. The demo uses fictional data and authorized reviewers share its saved roster state.
- **Verification.** The API test covers first-start provisioning, cross-origin rejection, the HTTPS session cookie, and reviewer permissions. Verify the complete demo on the public URL after deployment.
