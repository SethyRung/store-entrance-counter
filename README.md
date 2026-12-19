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

Without `NUXT_GEMINI_API_KEY`, the dashboard automatically runs in **Local Simulator** mode so you can test the video player, doorway line overlay, automation rules, and exports immediately.

## Count people in an image

Set `NUXT_GEMINI_API_KEY` on the server. Send one image up to 8 MiB as the request body with its media type. Accepted types are `image/jpeg` (also `image/jpg`), `image/png`, `image/webp`, `image/heic`, `image/heif`, `image/gif`, `image/bmp`, `image/tiff`, and `image/svg+xml`.

SVG uploads require `rsvg-convert` on the server's `PATH`. The server renders the SVG as PNG before submitting it to Gemini.

```sh
curl --fail-with-body http://localhost:3000/api/decisions/count \
  -H 'Content-Type: image/jpeg' \
  --data-binary @people.jpg
```

Example response for seven people:

```json
{ "count": 7, "overLimit": false, "countConfidence": 0.95, "overLimitConfidence": 0.98 }
```

Exact counts range from 0 to 10. When Gemini detects more than ten people, `count` is `null` and `overLimit` is `true`. Both confidence fields are present in either case. Gemini safety blocks return HTTP 400 with the original `code` and `message` in `data`.

## Verification

```bash
bun run test:unit
bun run typecheck
bun run lint
bun run build
```
