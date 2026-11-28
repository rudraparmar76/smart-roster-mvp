# MVP verification

| Check | Result |
| --- | --- |
| Automated tests | 19 passed on Windows x64 with Python 3.12. |
| November 2026 baseline | 840 of 840 required work-area checks passed, with zero shortages. |
| Scheduling accuracy | Exhaustive small cases matched the solver objective. Fixed time off blocked assignments, while a preferred day off could yield to coverage. |
| Assignment validation | The validator rejected deliberate duplicate, ineligible, unavailable, and closed-work assignments. |
| Priya's November 17 leave | Customer messages and Returns each showed one missing person, with Priya's leave identified. Other dates kept their assignments. Clearing leave restored both work areas. |
| Backup staffing | Stone & Stem kept its two-person Saturday minimum when one scheduled employee became unavailable. |
| Persistence and recovery | Changes survived restart. Simulated solver failures rolled back an absence change and a regeneration. |
| Extracted Windows ZIP | The bundled executable started with Python removed from its PATH. Its local HTTP flow served the interface and CSS, generated the month, saved leave, retained it after restart, and cleared it. |

The packaged smoke test uses the live website's HTTP forms. A separate visual check in the desktop browser was blocked by the computer-use environment.

## Reproduce

```powershell
.venv\Scripts\python -m unittest discover -s tests -v
.venv\Scripts\python tools/smoke_windows.py path\to\Smart-Roster-Windows.zip
```
