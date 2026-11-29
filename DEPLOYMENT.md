# Host the assessment demo

Smart Roster runs as one Node web service. Express serves the React build and API from the same public HTTPS origin. The app starts with 32 fictional employees, 25 brands, and four pods in a fresh PostgreSQL database.

## Deploy to Render

1. Use a Supabase database dedicated to the assessment demo. In Supabase **Connect**, choose the session pooler connection string for an IPv4-compatible connection. Enter its database password through the host's secret settings and use SSL. The database role must own the app's tables so it can run the schema and read and write the workspace.
2. In Render, connect GitHub and create a **Blueprint** from this repository. The Blueprint builds the site, launches the Node service, configures the health check, and generates two separate passwords. Set `DATABASE_URL` to the dedicated demo connection string.
3. Once the deployment is healthy, open the assigned Render URL. Confirm `GET /api/health` reports that it is ready. Sign in with **assessor** and the value of `ROSTER_REVIEWER_PASSWORD` from Render's environment settings. **workspace-owner** uses `ROSTER_OWNER_PASSWORD` and manages accounts.
4. Generate November 2026 and verify 840 of 840 coverage checks pass. Preview Priya Sharma's approved leave on November 17 and verify that two gaps appear. Cancel the preview and confirm coverage is still complete. Finalize the baseline roster and check the CSV, or leave it as a draft for the reviewer to generate and finalize.

For another long-running Node host, build with `npm ci --include=dev` and `npm run build`, start with `npm start`, and configure `PORT`, `ROSTER_PUBLIC_ORIGIN`, `DATABASE_URL`, and both hosted passwords. Use a separate demo database for preview deployments as well.

Hosted mode creates both demo accounts together the first time it sees an empty database. Future starts use the saved accounts. Changing an environment variable later does not rotate an account password. The website can be reached without a local installation. Share the assessor sign-in privately with the review team.
