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

## Cameras and counting mode

The app reads row `1` from PostgreSQL's `app_settings` table. With an empty table, image counting returns a fixed mock count of **3**, and the CCTV worker loads an empty camera list.

Configure RTSP cameras, counting mode (`mock` or `live`), and the Gemini API key in `/settings` (or through `/api/settings`). Saved RTSP URLs and the Gemini API key are encrypted with AES-256-GCM derived from `NUXT_APP_SECRET` (`settingsEncryptionKey()`) before storage in `secrets`, never returned in plaintext over the API, and hot-reloaded into the active CCTV worker without restarting Nuxt. For database operator provisioning, use [Settings format](server/utils/settings-data.ts) and [Encryption helpers](server/utils/cctv-secrets.ts).

For a camera named `entrance`, the stored `value` looks like this.

```json
{
  "cameraIds": ["entrance"],
  "geminiMode": "mock"
}
```

Use `"geminiMode": "live"` with a stored Gemini key to send uploaded images and sampled camera frames to Gemini.

## Administrator API

Use a Better Auth administrator session for all routes below. JSON responses contain `status` with `code`, `message`, `requestId`, and `requestTime`, plus the result in `data`. Errors return the relevant HTTP status with `data: null`.

| Endpoint                                   | Behavior                                                                                  |
| ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `GET /api/settings`                        | Read camera list, counting mode, encryption readiness, and masked secret flags            |
| `PUT /api/settings`                        | Save camera URLs, counting mode, and Gemini key with optimistic `version` locking         |
| `POST /api/decisions/count`                | Count people in one uploaded image                                                        |
| `GET /api/cctv/status`                     | Read camera availability, counting mode, selected camera, session state, and latest count |
| `GET /api/cctv/status/stream`              | Stream worker status, camera states, and latest count updates via SSE                     |
| `GET /api/cctv/preview?cameraId=entrance`  | Stream the selected camera as MJPEG                                                       |
| `GET /api/cctv/previews`                   | Stream camera status and JPEG frame updates for all configured cameras via SSE            |
| `GET /api/cctv/snapshot?cameraId=entrance` | Fetch a single JPEG frame from a configured camera for preview grids                      |
| `POST /api/cctv/control`                   | Start, pause, resume, or stop counting                                                    |
| `PUT /api/customer-entries/:date`          | Save the total customer entries for a store-local day                                     |
| `GET /api/customer-entries`                | List daily customer entry totals for reports                                              |

### Count people in an image

Send the image as the request body with its media type. The limit is 8 MiB. Supported formats are JPEG, PNG, WebP, HEIC, HEIF, GIF, BMP, TIFF, and SVG.

Set `ADMIN_COOKIE_JAR` to the path of a private curl cookie jar containing an administrator session.

```sh
curl --fail-with-body http://localhost:3000/api/decisions/count \
  --cookie "$ADMIN_COOKIE_JAR" \
  -H 'Content-Type: image/jpeg' \
  --data-binary @people.jpg
```

The `X-Count-Mode` header reports `mock` or `live`. On success, `data` contains `count`, `overLimit`, and the confidence scores. Live counting uses one Gemini Decisions request for 0–10 people and a second request for 11–100. Above 100, `overLimit` is true and `count` is null. Gemini safety blocks return HTTP 400 with the provider code and message in `details`.

### Control live counting

Start on a specific camera by sending JSON.

```sh
curl --fail-with-body http://localhost:3000/api/cctv/control \
  --cookie "$ADMIN_COOKIE_JAR" \
  -H 'Content-Type: application/json' \
  --data '{"action":"start","cameraId":"entrance"}'
```

Send `{"action":"pause"}`, `{"action":"resume"}`, or `{"action":"stop"}` to control the current session. To switch cameras, stop and start with the new ID. With one configured camera, preview and start can omit the camera ID.

The worker counts one camera while serving previews for multiple cameras. It samples at most once every five seconds with one analysis in flight. Counting continues after clients disconnect. Pause retains the last count, and stop clears it. PostgreSQL stores the requested state and camera ID across server restarts. The latest count is held in memory.

### Record daily customer entries

Use the store's local calendar date in `YYYY-MM-DD` format. Submit the confirmed total of customers who entered through the door that day. An operator or a doorway counter can submit this total. The image and CCTV endpoints count people visible in a frame.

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
