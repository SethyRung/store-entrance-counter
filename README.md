# Store Entrance Counter

Store Entrance Counter counts people visible in an uploaded image or a sampled CCTV frame. It runs on Nuxt 4 with Better Auth, PostgreSQL, and an FFmpeg worker for live RTSP cameras. The browser handles sign-in; public sign-up is disabled. Administrators use the API for live previews and counting controls.

## Local setup

Install Bun and Docker Compose. Install FFmpeg on the Nuxt host for live cameras. SVG image uploads require `rsvg-convert` on the server's `PATH`.

1. Copy `.env.example` to `.env` for a new checkout. Generate a separate persistent value for each secret with `openssl rand -hex 32`.

   | Variable                                                     | Purpose                                                                                            |
   | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
   | `NUXT_BETTER_AUTH_SECRET`                                    | Better Auth session secret                                                                         |
   | `NUXT_PUBLIC_SITE_URL`                                       | The exact browser origin, such as `http://localhost:3000`                                          |
   | `NUXT_APP_SECRET`                                            | Key source for stored camera credentials and the Gemini API key                                    |
   | `DATABASE_DRIVER`, `DATABASE_URL`                            | NuxtHub database connection                                                                        |
   | `NUXT_ADMIN_EMAIL`, `NUXT_ADMIN_PASSWORD`, `NUXT_ADMIN_NAME` | Default administrator bootstrap on startup when no admin exists (remove password after first boot) |

2. Install dependencies and start the app.

   ```sh
   bun install --frozen-lockfile
   docker compose up -d --wait postgres
   bun run dev
   ```

   Compose publishes PostgreSQL on port `5432`. For Docker-free development, set `DATABASE_DRIVER=pglite`, remove `DATABASE_URL`, and skip the Compose command. Nuxt applies migrations at development startup.

3. Set `NUXT_ADMIN_EMAIL`, `NUXT_ADMIN_PASSWORD`, and optionally `NUXT_ADMIN_NAME` in `.env` before the first boot. When no administrator exists, the server creates the default admin at startup and logs a confirmation; remove `NUXT_ADMIN_PASSWORD` afterward and open `/auth` to sign in. A database operator can still promote an existing user directly in PostgreSQL if needed:

   ```sql
   UPDATE "user" SET role = 'admin' WHERE email = 'operator@example.com';
   ```

## Cameras and counting setup

The app reads row `1` from PostgreSQL's `app_settings` table. With an empty table, counting is unconfigured until RTSP cameras and a Gemini API key are saved.

Configure RTSP cameras, doorway calibration (angle, doorway box, `IN` arrow, and notes), clip window settings (`storeTimezone`, duration, overlap, FPS, video resolution/processing), and the Gemini API key in `/settings` (or through `/api/settings`). Saved RTSP URLs and the Gemini API key are encrypted with AES-256-GCM derived from `NUXT_APP_SECRET` (`settingsEncryptionKey()`) before storage in `secrets`, never returned in plaintext over the API, and hot-reloaded into the active CCTV worker without restarting Nuxt. For database operator provisioning, use [Settings format](server/utils/settings-data.ts) and [Encryption helpers](server/utils/cctv-secrets.ts).

For a camera named `entrance`, the stored `value` looks like this.

```json
{
  "cameraIds": ["entrance"],
  "counting": {
    "storeTimezone": "Asia/Bangkok",
    "clipDurationSec": 30,
    "clipOverlapSec": 1.5,
    "clipFps": 3,
    "videoResolution": "low",
    "videoProcessing": "auto",
    "minEntryConfidence": 0.7
  }
}
```

## Administrator API

Use a Better Auth administrator session for all routes below. JSON responses contain `status` with `code`, `message`, `requestId`, and `requestTime`, plus the result in `data`. Errors return the relevant HTTP status with `data: null`.

| Endpoint                                   | Behavior                                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `GET /api/settings`                        | Read camera list, doorway calibration, counting config, encryption status, and key flags |
| `PUT /api/settings`                        | Save camera URLs, doorway metadata, counting config, and Gemini key with version locking |
| `POST /api/decisions/count`                | Count people visible in one uploaded image                                               |
| `GET /api/cctv/status`                     | Read camera availability, queue depth, latest scored window, and today's walk-in total   |
| `GET /api/cctv/status/stream`              | Stream worker status, camera states, queue depth, and window updates via SSE             |
| `GET /api/cctv/preview?cameraId=entrance`  | Stream one camera as MJPEG                                                               |
| `GET /api/cctv/previews`                   | Stream camera status and JPEG frame updates for all configured cameras via SSE           |
| `GET /api/cctv/snapshot?cameraId=entrance` | Fetch a single JPEG frame from a configured camera for preview grids and calibration     |
| `POST /api/cctv/control`                   | Start, pause, resume, or stop entrance group counting                                    |
| `GET /api/counting-windows`                | List scored clip window metadata and Decision probability distributions by date range    |
| `PUT /api/customer-entries/:date`          | Manually set or override the total customer entries for a store-local day                |
| `GET /api/customer-entries`                | List daily customer entry totals for reports                                             |

### Count people in an image

Send the image as the request body with its media type. The limit is 8 MiB. Supported formats are JPEG, PNG, WebP, HEIC, HEIF, GIF, BMP, TIFF, and SVG.

Set `ADMIN_COOKIE_JAR` to the path of a private curl cookie jar containing an administrator session.

```sh
curl --fail-with-body http://localhost:3000/api/decisions/count \
  --cookie "$ADMIN_COOKIE_JAR" \
  -H 'Content-Type: image/jpeg' \
  --data-binary @people.jpg
```

Requires a saved Gemini API key. On success, `data` contains `count`, `overLimit`, and the confidence scores. Counting uses one Gemini Decisions request for 0–10 people and a second request for 11–100. Above 100, `overLimit` is true and `count` is null. Gemini safety blocks return HTTP 400 with the provider code and message in `details`.

### Control automated entrance counting

Start, pause, resume, or stop the entrance group worker by sending JSON:

```sh
curl --fail-with-body http://localhost:3000/api/cctv/control \
  --cookie "$ADMIN_COOKIE_JAR" \
  -H 'Content-Type: application/json' \
  --data '{"action":"start"}'
```

Send `{"action":"pause"}`, `{"action":"resume"}`, or `{"action":"stop"}` to control the session.

The worker buffers synchronized 5–60s clips (default 30s, plus leading context overlap) across all enabled entrance cameras, burns in each camera's doorway box, `IN` arrow, and `[CONTEXT]`/`[COUNT]` phase marker, and dispatches MP4 clips asynchronously to `gemini-decision-2` alongside annotated reference images and door notes. Video buffers are discarded after scoring; window scores and probability distributions are stored in `counting_windows` (`GET /api/counting-windows`), and walk-in counts meeting `minEntryConfidence` atomically increment `daily_customer_counts` for the store timezone date.

### Record daily customer entries

Automated window scoring increments `daily_customer_counts` directly. Operators can still manually log or override any store-local calendar date in `YYYY-MM-DD` format:

```sh
curl --fail-with-body -X PUT http://localhost:3000/api/customer-entries/2026-12-20 \
  --cookie "$ADMIN_COOKIE_JAR" \
  -H 'Content-Type: application/json' \
  --data '{"entries":42}'
```

Each date has one row in `daily_customer_counts`. Sending another total for that date replaces it, so a retry with the same total leaves both the count and `updatedAt` intact. Optionally include `"expectedUpdatedAt"` (the row's prior `updatedAt` timestamp, or `null` to require a new row) to reject stale concurrent writes with HTTP 409. Send zero for a day with zero entries.

```sh
curl --fail-with-body 'http://localhost:3000/api/customer-entries?from=2026-12-01&to=2026-12-31' \
  --cookie "$ADMIN_COOKIE_JAR"
```

Both date filters are optional and inclusive. The API returns the recorded days in date order in `data`, with `date`, `entries`, and `updatedAt` for each row. Unreported days are omitted.

## Development checks

```sh
bun run test
bun run typecheck
bun run lint
bun run fmt:check
bun run build
```

Use `bun run db:generate` to generate migrations after schema changes and `bun run db:migrate` to apply them explicitly.
