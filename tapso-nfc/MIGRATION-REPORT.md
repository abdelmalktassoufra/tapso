# TAPSO NFC Migration Report

## Original architecture discovered

Inspected the supplied `tapso-nfc.tar.gz`. It contained seven project files: `server.js`, `package.json`, `README.md`, `Dockerfile`, `docker-compose.yml`, `Caddyfile`, and `.env.example`.

- Node.js / Express 4 server; server-rendered HTML/CSS.
- SQLite via `better-sqlite3`.
- Tables initialized in application code: `profiles`, `cards`, `events`, `settings`, `users`, `resets`.
- Existing roles: `admin` and `staff`.
- Password hashes: Node.js Scrypt.
- Authentication: custom signed cookie with a seven-day lifetime.
- Permanent images: local `DATA_DIR/uploads`, processed with Sharp.
- Public URLs: `/c/:code`, `/p/:slug`, `/p/:slug/vcard`, `/go/:id`.
- QR codes point to `/c/:code`.
- Original deployment target: Docker + Caddy on a VPS.

The archive did not contain a SQLite database, upload directory, tests, lockfile, or production secrets.

## New architecture implemented in source

- Node.js 22 / Express 4.
- PostgreSQL through `pg` connection pooling.
- PostgreSQL-backed sessions using `express-session` and `connect-pg-simple`.
- Server-side Supabase Storage upload/delete integration using the service-role key only on the server.
- Original public NFC/profile route patterns retained.
- Dockerfile and Render blueprint configuration.

## Files changed / added

- Replaced `server.js` with the PostgreSQL-backed implementation while retaining the existing dashboard/profile presentation and public URL patterns.
- Updated `package.json` with production and migration dependencies/scripts.
- Replaced Docker configuration and added `.dockerignore`.
- Added `render.yaml`.
- Added `.env.example` with the required environment variables.
- Added `scripts/migrate-sqlite-to-postgres.js`.
- Added `scripts/migrate-images-to-supabase.js`.
- Rewrote `README.md` with setup and deployment steps.
- Added `MIGRATION-REPORT.md`.
- Added test files under `tests/`.

## Database changes

- PostgreSQL schema retains the original table concepts and public identifiers.
- Existing profile IDs, slugs, card codes, event IDs, and relationships are preserved by the SQLite import script.
- `users.profile_id` links customer logins to one profile.
- `users.active` controls customer-account activation/suspension.
- Foreign keys link cards/events/users/resets to their corresponding records.
- Indexes added for event/profile and card/profile lookups.
- The migration script is transactional and stops on conflicting keys rather than silently ignoring them.

## Storage changes

- Permanent image uploads are no longer written to the local filesystem.
- Images are validated by MIME type and size, normalized to WebP with Sharp, assigned random object keys, and uploaded to Supabase Storage server-side.
- Profile image fields store public Supabase object URLs.
- Old objects are deleted after a successful profile update when replaced.
- A separate utility migrates existing local profile images and updates PostgreSQL references.

## Session changes

- Replaced the custom stateless signed cookie with PostgreSQL-backed `express-session`.
- Session IDs are regenerated on successful login.
- Cookies use HttpOnly, SameSite=Lax, and Secure in production.
- Express proxy trust is enabled for one production proxy hop.
- Session records contain user/session metadata, not password hashes.

## Authentication / authorization changes

- Existing `admin` and `staff` roles remain valid.
- Added `customer`, linked to one `profiles.id`.
- Customer profile access is checked server-side against the authenticated session's profile ID.
- Customer users cannot create profiles, change ownership, create/assign/suspend/replace cards, or administer users/settings.
- NFC card management is restricted to `admin`.
- Customer user accounts can be suspended/reactivated by an admin.
- Login regenerates the session; passwords retain Scrypt compatibility.
- Mutating requests enforce same-origin checks.

## NFC backward compatibility

- Retained `/c/:code`, `/p/:slug`, `/p/:slug/vcard`, `/go/:id`.
- QR generation continues to encode `/c/:code`.
- Migration retains old `cards.code`, `profiles.slug`, and profile IDs.
- No old production URL could be exercised because the archive contained no live database or domain configuration.

## Docker / Render

- Dockerfile uses Node 22 slim, production dependencies, non-root `node` user, and `node server.js`.
- App binds to `0.0.0.0` and `process.env.PORT`.
- `/healthz` checks PostgreSQL connectivity.
- Render blueprint uses Docker runtime and external PostgreSQL/Supabase environment values.

## Tests actually executed

- `npm run check` — passed after final hardening.
- `npm test` — final run: 12 passed, 0 failed, 4 skipped (external/live integration tests were not configured).

## Tests blocked / not executed

- Dependency installation — attempted, but npm registry access timed out; runtime packages were not installed in this workspace.
- `npm run check` — passed for `server.js`, authorization helper, and both migration scripts.
- `npm test` — final run: 12 passed, 0 failed, 4 skipped (live smoke, live role isolation, destructive SQLite/PostgreSQL integration, and real Supabase Storage integration; each requires external test configuration).
- Docker build — not run; Docker Engine is not installed in this workspace.
- PostgreSQL startup/schema/session integration — blocked; no `DATABASE_URL` or PostgreSQL service credentials supplied.
- SQLite data import — blocked; no `data/tapso.db` was present in the archive.
- Supabase upload and image migration — blocked; no Supabase credentials or original uploads directory supplied.
- Existing admin/customer login, authorization integration, old NFC links, and Render health check — not run against live services for the same reasons.

## Remaining actions

1. Supply the original `data/tapso.db` and `data/uploads` from the existing installation.
2. Configure PostgreSQL and Supabase Storage credentials.
3. Run and verify both migration utilities as documented in `README.md`.
4. Install dependencies and run the test suite / Docker build in an environment with npm registry access.
5. Verify representative old NFC and profile URLs before changing DNS.
6. Create customer login users and link each to the correct profile.
7. Deploy on Render and confirm `/healthz`, login, customer isolation, card management, image uploads, and persistent sessions.

**Status:** Source migration and deployment scaffolding implemented. Production acceptance is not yet demonstrated because the required database, uploaded assets, and external service credentials were not part of the supplied archive.


## Final hardening pass (2026-11-30)

- Fixed `GET /admin/export.csv` with an explicit Admin-only middleware guard. Staff and Customer roles are denied with HTTP 403 by the guard; unauthenticated requests are redirected to the existing login route by the `/admin` authentication middleware. The CSV action is hidden from Staff in the dashboard.
- Extracted role and profile-ownership checks into `lib/authorization.js`; Customer profile access is restricted to the profile ID bound to the authenticated session.
- Kept card listing, QR administration, creation, assignment, replacement, suspension, and reactivation Admin-only.
- Reworked SQLite import to explicitly import `users.id`, preserve `resets.uid`, verify imported user IDs and reset foreign keys, synchronize serial sequences, run in a transaction, and refuse a populated destination to prevent duplicate imports.
- Reworked image migration to validate the destination profile/reference, skip images already stored in the configured bucket, update each image reference transactionally, and delete an uploaded object if its database update fails.
- Fixed Docker packaging to include `lib/authorization.js` in the production image.
- Local checks executed: `npm run check` and `npm test`. Source-level authorization, ownership helper, route-contract, migration-contract, and legacy route checks passed. The optional live smoke test was skipped because no test deployment credentials were configured.
- Not executed: real PostgreSQL startup/session test, representative SQLite-to-PostgreSQL import, real Supabase upload, live login tests, Docker build/start, and deployed `/healthz`. Required external credentials/services and Docker Engine were unavailable in this workspace.
