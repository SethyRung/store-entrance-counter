# Store Entrance Counter

Real-time CCTV store entrance counter and automation dashboard built with **Nuxt 4**, **Tailwind CSS**, **Nuxt UI**, and Google's **`gemini-decision-2`** Decisions API.

## Scope

- Evaluates **pre-downloaded CCTV video files** (`.mp4`, `.webm`, `.mov`) or the built-in synthetic CCTV demo stream.
- Tracks **Entries**, **Exits**, and **Live Occupancy** across a configurable doorway line.
- Runs real-time automations: occupancy limit alerts, crowd surge detection, camera obstruction alerts, low-confidence review flagging, queue auto-advance, auto-export, and server-side webhook POSTs.

## Setup

Install Bun and Docker Compose. Compose runs PostgreSQL, and Bun runs the Nuxt app on the host.

```bash
cp .env.example .env
docker compose up -d --wait postgres
bun install --frozen-lockfile
bun run dev
```

NuxtHub uses `DATABASE_URL` to reach PostgreSQL on `127.0.0.1:5433`. If you change the local database credentials, update the URL to match. Compose keeps database files in a named volume. For development without Docker, remove `DATABASE_URL` to use local PGlite. NuxtHub stores local blobs under `.data/blob`.

## Authentication

Set `NUXT_BETTER_AUTH_SECRET` to a persistent secret generated with `openssl rand -hex 32`. Set `NUXT_PUBLIC_SITE_URL` to the exact origin users open. Nuxt applies the auth migrations when you start the development server.

Create an account at `/auth`, then sign in. To grant an existing account access to the counting API, run the following as a database operator, using the account's email address. Sign in again after updating the role.

```sql
UPDATE "user" SET role = 'admin' WHERE email = 'operator@example.com';
```

## Count people in an image

Set `NUXT_GEMINI_API_KEY` on the server and use an administrator session. Send one image up to 8 MiB as the request body with its media type. Accepted types are `image/jpeg` (also `image/jpg`), `image/png`, `image/webp`, `image/heic`, `image/heif`, `image/gif`, `image/bmp`, `image/tiff`, and `image/svg+xml`.

SVG uploads require `rsvg-convert` on the server's `PATH`. The server renders the SVG as PNG before submitting it to Gemini.

```sh
curl --fail-with-body http://localhost:3000/api/decisions/count \
  --cookie admin-cookies.txt \
  -H 'Content-Type: image/jpeg' \
  --data-binary @people.jpg
```

Example response for 36 people:

```json
{
  "status": {
    "code": "SUCCESS",
    "message": "",
    "requestId": "ff49b65a-280c-470a-ad03-742feb223425",
    "requestTime": 1797739200000
  },
  "data": {
    "count": 36,
    "overLimit": false,
    "rangeConfidence": 0.92,
    "countConfidence": 0.95,
    "overLimitConfidence": 0.98
  }
}
```

Exact counts range from 0 to 100. The first request scores 0–10 alongside range selection and overflow detection. Counts in 11–100 use a second request to score within the selected range. Overflow returns `overLimit: true` with `count`, `rangeConfidence`, and `countConfidence` set to `null`. `overLimitConfidence` is always present. Errors return `data: null`. Gemini safety blocks return HTTP 400 with the provider's `code` and `message` in `details`.

## Verification

```bash
bun run test:unit
bun run typecheck
bun run lint
bun run build
```
