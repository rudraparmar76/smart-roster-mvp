# Required features verification

| Check | Result |
| --- | --- |
| Scheduling baseline | 840 of 840 November 2026 coverage checks passed. The Node solver also matched an exhaustive small-instance comparison. |
| Availability changes | Priya's leave opened two shortages on November 17. Clearing it restored both. Unrelated dates kept their assignments. A multi-employee brand maintained a two-person minimum when a scheduled worker became unavailable. |
| Manual editing and finalization | A manual assignment survived regeneration. An invalid pin was rejected. Unresolved shortages blocked finalization. Applying a later change reopened the draft for review. |
| Settings | Tests created, edited, and removed a pod, employee, brand, work area, and eligibility records. An exact-date staffing change and a holiday rechecked only affected dates. Related records blocked unsafe deletion. |
| PostgreSQL | Tests reopened a persisted embedded PostgreSQL database, rejected a stale revision, and rolled back a failed save along with its revision. |
| What-if preview | Availability and manual assignment simulations showed proposed impact and left saved rosters and history untouched. A stale preview could not be applied. |
| Audit and sign-in | Separate manager accounts received distinct attribution. History retained the reason, time, before-and-after values, and affected work. A failed audit insert rolled back the roster change. An older workspace opened with its existing records. |
| Backup recommendations | Tests checked an available replacement, a move creating a gap on another brand, a fixed assignment, and a preview where a replacement preserved a two-person minimum. Checking backups left saved data and history unchanged. |
| Finalized CSV | Tested full-company and pod row counts, access checks, quoted and formula-like fields, repeat downloads after renaming, and an older finalized roster. |
| Website | Twenty-two automated tests passed. Vite compiled the React app. The built site passed sign-in, generation, preview, backup checking, apply, history, finalization, and CSV download over local HTTP. |

The browser-facing HTTP workflow was tested against embedded PostgreSQL. The separate desktop browser preview could not reach the development server from this environment.

## Reproduce

```sh
npm ci
npm test
npm run build
npm run verify:site
```
