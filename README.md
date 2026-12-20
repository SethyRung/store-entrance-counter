# Store Entrance Counter

Store Entrance Counter counts people visible in an uploaded image. It runs on Nuxt 4 with Better Auth and PostgreSQL. Administrators can use the counting API in mock mode or with Gemini.

## Local setup

Install Bun and Docker Compose. SVG image uploads require `rsvg-convert` on the server's `PATH`.

1. Copy `.env.example` to `.env` for a new checkout. Generate a separate persistent value for each secret with `openssl rand -hex 32`.

   | Variable                          | Purpose                                                         |
   | --------------------------------- | --------------------------------------------------------------- |
   | `NUXT_BETTER_AUTH_SECRET`         | Better Auth session secret                                      |
   | `NUXT_PUBLIC_SITE_URL`            | The exact browser origin, such as `http://localhost:3000`       |
   | `NUXT_APP_SECRET`                 | Key source for stored camera credentials and the Gemini API key |
   | `DATABASE_DRIVER`, `DATABASE_URL` | NuxtHub database connection                                     |

2. Install dependencies and start the app.

   ```sh
   bun install --frozen-lockfile
   docker compose up -d --wait postgres
   bun run dev
   ```

   Compose publishes PostgreSQL on port `5432`. For Docker-free development, set `DATABASE_DRIVER=pglite`, remove `DATABASE_URL`, and skip the Compose command. Nuxt applies migrations at development startup.

3. Open `/auth` and create an account. The dashboard requires sign-in. A database operator can grant an existing account access to the counting API by updating its role. Sign in again after the update.

   ```sql
   UPDATE "user" SET role = 'admin' WHERE email = 'operator@example.com';
   ```

## Counting settings

The app reads row `1` from PostgreSQL's `app_settings` table. With an empty table, image counting returns a fixed mock count of **3**.

Provision the row through a database operator. The `value` JSON for image counting can be `{"cameraIds":[],"geminiMode":"mock"}`. Set `geminiMode` to `live` and store the encrypted Gemini API key under `gemini:api-key` in `secrets` to enable Gemini analysis. Use `protectSettings()` and `settingsEncryptionKey()` to prepare the record, and keep the same `NUXT_APP_SECRET` when loading it. [Settings format](server/utils/settings-data.ts) · [Encryption helpers](server/utils/cctv-secrets.ts)

## Administrator API

Use a Better Auth administrator session for the count endpoint. JSON responses contain `status` with `code`, `message`, `requestId`, and `requestTime`, plus the result in `data`. Errors return the relevant HTTP status with `data: null`.

### Count people in an image

Send an image to `POST /api/decisions/count` as the request body with its media type. The limit is 8 MiB. Supported formats are JPEG, PNG, WebP, HEIC, HEIF, GIF, BMP, TIFF, and SVG.

Set `ADMIN_COOKIE_JAR` to the path of a private curl cookie jar containing an administrator session.

```sh
curl --fail-with-body http://localhost:3000/api/decisions/count \
  --cookie "$ADMIN_COOKIE_JAR" \
  -H 'Content-Type: image/jpeg' \
  --data-binary @people.jpg
```

The `X-Count-Mode` header reports `mock` or `live`. On success, `data` contains `count`, `overLimit`, and the confidence scores. Live counting uses one Gemini Decisions request for 0–10 people and a second request for 11–100. Above 100, `overLimit` is true and `count` is null. Gemini safety blocks return HTTP 400 with the provider code and message in `details`.

## Development checks

```sh
bun run test
bun run typecheck
bun run lint
bun run fmt:check
bun run build
```

Use `bun run db:generate` to generate migrations after schema changes and `bun run db:migrate` to apply them explicitly.
