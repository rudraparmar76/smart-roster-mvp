# Decision log

Each entry records the choice, alternatives, why it matters, and how we checked it.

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
