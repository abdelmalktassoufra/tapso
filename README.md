# TAPSO NFC — Render / PostgreSQL edition

This is a migration of the supplied TAPSO Express application. The original HTML/CSS dashboard and public NFC/profile URL formats are retained. The production database is PostgreSQL, sessions are persisted in PostgreSQL, and uploaded images are stored in Supabase Storage.

## What the original project contained

- Node.js + Express, with HTML/CSS rendered by the server
- SQLite (`better-sqlite3`) tables: `profiles`, `cards`, `events`, `settings`, `users`, `resets`
- Existing roles `admin` and `staff`
- Public routes `/c/:code`, `/p/:slug`, `/p/:slug/vcard`, and `/go/:id`
- Local image uploads processed by Sharp
- Docker/Caddy configuration for a self-managed VPS

## Roles after migration

- **admin**: platform administrator; can manage profiles, customers, users, settings, and all NFC cards.
- **staff**: retains the existing staff login and profile-management access. Card creation, assignment, suspension, replacement, user management, settings, and backups are administrator-only.
- **customer**: new role linked to exactly one `profiles.id`; can view their dashboard and assigned cards and edit only their own profile. The server checks ownership on each profile request. Customers cannot manage cards or users.

Customer login is suspended when the associated customer user account is suspended. The public profile's existing `profiles.active` flag independently controls whether the public profile/NFC destination is visible.

## Required services

1. A PostgreSQL database (Supabase PostgreSQL is supported).
2. A Supabase Storage bucket. Create a bucket named `tapso-images` and set it to **Public** because profile images are displayed on public NFC profiles. The service-role key is used only on the server. Do not put it in browser code.
3. A Render Web Service using this repository/archive and its Dockerfile.

## Environment variables

Copy `.env.example` and supply these values in Render's Environment page:

| Variable | Required | Meaning |
|---|---:|---|
| `NODE_ENV` | Yes | `production` |
| `PORT` | Yes on Render | Render's assigned port; the blueprint uses `10000` |
| `BASE_URL` | Yes | Exact public HTTPS origin, e.g. `https://tapso.example.com` or the Render service URL; no trailing slash |
| `SESSION_SECRET` | Yes | Random secret of at least 32 characters |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `DATABASE_SSL` | Recommended | `true` for hosted PostgreSQL |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | Optional | Keep `true` unless your provider explicitly requires otherwise |
| `PG_POOL_MAX` | Optional | PostgreSQL pool size; default 10 |
| `SUPABASE_URL` | Yes for image uploads | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes for image uploads | Server-only service-role key |
| `SUPABASE_STORAGE_BUCKET` | Yes for image uploads | `tapso-images` (or your chosen bucket) |
| `MAX_IMAGE_BYTES` | Optional | Upload limit; default 8 MiB |
| `BOOTSTRAP_ADMIN_USERNAME` | First setup only | First administrator username, only used if `users` is empty |
| `BOOTSTRAP_ADMIN_PASSWORD` | First setup only | Unique password, minimum 12 characters; only used if `users` is empty |
| `BOOTSTRAP_ADMIN_EMAIL` | Optional | First administrator email |
| `SMTP_URL`, `MAIL_FROM` | Optional | Password-reset email configuration |

Generate `SESSION_SECRET` with a password manager or a cryptographically secure random generator. Remove the bootstrap credentials from the Render environment after the first admin is created. Existing users are not overwritten by bootstrap.

## Local development

Node.js 20 or newer is required.

```bash
cp .env.example .env
# Fill in the required PostgreSQL, session, and Supabase values
npm install
npm start
```

The app listens on `0.0.0.0:$PORT`. Health check: `/healthz`.

## Existing SQLite database migration

**Back up the original SQLite file and uploads directory before starting.** Do not point production traffic at the new service until you verify the migrated records and old URLs.

1. Obtain the actual original `data/tapso.db` and `data/uploads/` directory from the running VPS/old deployment. They were not included in the supplied archive.
2. Configure `DATABASE_URL` and `DATABASE_SSL` to target the new PostgreSQL database.
3. Install all dependencies locally with `npm install` (the SQLite driver is a development dependency used only by the migration scripts).
4. Run:

```bash
SQLITE_PATH=/path/to/tapso.db npm run migrate:sqlite
```

The script imports the original table data while retaining profile IDs, card codes, profile slugs, event IDs, and relationships. It runs transactionally, preserves explicit IDs (including `users.id`), validates `resets.uid` foreign-key references, and synchronizes PostgreSQL sequences. It creates the destination schema if needed. The importer refuses to run if any destination application table already contains rows; use a fresh, empty target database to avoid accidental duplicate imports. If a migration fails, inspect the reported conflict and reconcile it before retrying; do not delete the source database.

5. Configure the Supabase variables and create the public `tapso-images` bucket.
6. Run:

```bash
SQLITE_PATH=/path/to/tapso.db DATA_DIR=/path/to/old/data npm run migrate:images
```

The image migration uploads local profile images as WebP and updates their PostgreSQL URLs. Keep the original uploads directory until you have opened representative profiles and verified every image. The image script checks the current PostgreSQL image URL before uploading, so already-migrated images in the configured bucket are skipped on subsequent runs.

7. Compare row counts in SQLite and PostgreSQL for all six tables. Test old NFC and profile links before changing DNS.

## Supabase Storage setup

1. Open your Supabase project → Storage → New bucket.
2. Name it `tapso-images` and enable **Public bucket**.
3. Copy the project URL and the service-role key from Project Settings → API.
4. Add those values to Render environment variables. Never add the service-role key to frontend variables or source code.
5. The app validates MIME type, enforces an 8 MiB default size limit, normalizes/resizes images to WebP, generates random object names, and uploads from the server. Replaced old objects are deleted after the database update succeeds.

Because the bucket is public, anyone who knows an image URL can view that image. Do not store private documents in this bucket.

## Render deployment

1. Create a PostgreSQL database or use Supabase PostgreSQL; copy its connection string.
2. Create the Supabase Storage bucket as described above.
3. Create a Render **Web Service**, choose Docker as the runtime, and connect the project.
4. Set the environment variables listed above. Set `BASE_URL` to the exact public service URL/domain. This is also used for same-origin checks on form submissions.
5. Deploy. Render builds the Dockerfile and starts `node server.js`.
6. Confirm `https://YOUR_HOST/healthz` returns `{"status":"ok","database":"connected"}`.
7. On a new empty database, set the bootstrap admin variables before the first start. On an existing migrated database, do not set or rely on bootstrap credentials.
8. Log in at `/admin`, then create customer profiles and customer-role users linked to those profiles.

`render.yaml` is a blueprint template. Review the plan and all environment variables before applying it. Database provisioning is intentionally external so you can use an existing Supabase PostgreSQL instance.

## NFC and profile URL compatibility

The existing routes remain in the application:

- `/c/:code` resolves the same `cards.code` value and its linked profile.
- `/p/:slug` resolves the same `profiles.slug` value.
- `/p/:slug/vcard` remains available.
- `/go/:id` remains the tracked link redirect.

The migration preserves `cards.code`, `profiles.slug`, profile IDs, and foreign-key relationships. Do not change the domain printed/written into deployed NFC cards unless you have a separate redirect strategy. After migration, test at least one real existing `/c/CODE` URL and one `/p/SLUG` URL before switching DNS.

## Sessions and security

Sessions use `express-session` with `connect-pg-simple` and the PostgreSQL pool. Cookies are HttpOnly, SameSite=Lax, and Secure in production. Express trusts one proxy hop in production. Login regenerates the session ID. Passwords retain the existing Scrypt hash format. Form mutations reject cross-origin requests. Authorization is enforced on the server, not just in the dashboard UI.

## Tests

```bash
npm run check
npm test
```

The optional live smoke test requires `TEST_BASE_URL` and an already-existing test account (`TEST_ADMIN_USERNAME`, `TEST_ADMIN_PASSWORD`). The live role-isolation test additionally requires `TEST_STAFF_USERNAME`/`TEST_STAFF_PASSWORD`, `TEST_CUSTOMER_A_USERNAME`/`TEST_CUSTOMER_A_PASSWORD`, `TEST_CUSTOMER_B_USERNAME`/`TEST_CUSTOMER_B_PASSWORD`, and the two profile IDs `TEST_CUSTOMER_A_PROFILE_ID` / `TEST_CUSTOMER_B_PROFILE_ID`. The destructive SQLite/PostgreSQL integration test requires a dedicated empty disposable database in `TEST_MIGRATION_DATABASE_URL` and explicit `ALLOW_DESTRUCTIVE_TEST_DB=true`; never point it at production. The real Supabase Storage test requires `TEST_SUPABASE_IMAGE_PATH` pointing to a local test image. These tests do not create or assume production credentials. Live database, Supabase upload, and Render deployment tests must be run against your real configured services.

## Important limitations / manual actions

- The uploaded archive did not include `data/tapso.db` or `data/uploads`; therefore no existing production records or image files could be migrated in this workspace.
- No PostgreSQL or Supabase credentials were supplied. Live database connection, session persistence, Storage upload, and deployment could not be tested here.
- Existing SQLite users are imported with their original `admin`/`staff` roles. Customer logins are a new capability: create each customer user and link it to the correct existing profile in Admin → Users.
- `profiles.active` controls public profile availability; the new `users.active` flag controls customer-account login status.
- The previous SQLite downloadable backup route is disabled. Configure managed PostgreSQL backups/PITR with your database provider.
- This project intentionally does not copy an old SQLite database or real secrets into the deployment archive.
