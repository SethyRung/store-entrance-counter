# Repository Guidelines

Nuxt 4 app that watches a store through RTSP cameras. Entrance counting: FFmpeg → short annotated clips → Gemini Decisions → PostgreSQL daily totals. Table Diary: still frames → Gemini Decisions → table states and cleaning times. `README.md` is the operator guide; `GLOSSARY.md` defines domain terms (counting window, review queue, window correction).

## Commands

Uses Bun. The host needs `ffmpeg`; `rsvg-convert` is optional (see clip overlays below).

```sh
bun install --frozen-lockfile
docker compose up -d --wait postgres   # localhost:5432
bun run dev
bun run build

bun run test                                                    # all tests, single run
bunx vitest run --project unit test/unit/cctv-worker.test.ts    # one file
bunx vitest run --project unit -t "name pattern"                # by test name

bun run typecheck
bun run lint          # oxlint; lint:fix to apply
bun run fmt:check     # oxfmt; fmt to apply

bun run db:generate   # after editing server/db/schema.ts
bun run db:migrate
```

For Docker-free development, set `DATABASE_DRIVER=pglite` and remove `DATABASE_URL`.

Only `test/unit/` exists. Vitest also defines `nuxt` and `e2e` projects, but they have no tests, and `test:integration` points to a missing file.

## Counting pipeline

`server/plugins/cctv.ts` is the composition root. It builds one in-process `CctvWorker` and wires in the database, the Gemini counter, and settings reloads. Camera buffers and the scoring queue live in memory, so the app assumes a single long-running Node server.

1. **`cctv-camera.ts`**: one FFmpeg process per camera, producing a main and a grid JPEG stream. Capture runs only while counting, being viewed, or serving a snapshot. Main frames are buffered for clips, only while counting.
2. **`cctv-worker.ts`**: a 250 ms tick drives cameras and every monitor's runner. Session state (`stopped`/`running`) is persisted and restored on boot; control and reload commands are serialized.
3. **`monitor-runner.ts`** and **`scoring-queue.ts`**: close a window every `clipDurationSec` with `clipOverlapSec` of earlier footage as context, then run it with bounded concurrency. Window ends follow the schedule, not the tick time, so windows stay contiguous. No frames → `skipped`; full queue → `dropped`.
4. **`entrance-monitor.ts`**: inserts the row as `scoring`, encodes each camera's clip, calls the counter, persists the result, and tracks today's totals.
5. **`clip-encoder.ts`**: crops the clip around the doorway (`doorway-crop.ts`), then burns in `[CONTEXT]`/`[COUNT]` labels and the monitor's overlay (`doorway-clip-overlay.ts` for the entrance). The overlay falls back from SVG (`rsvg-convert`) to box only; `overlayMode` tells the prompt what is actually drawn, so keep the two in sync.
6. **`count-entrance-window.ts`**: sends all camera angles in one request, so a crossing seen by several cameras is counted once. Entries and exits are parsed independently; one direction may be `null` with an `errorMessage` while the window is still `scored`. Calls go through `decision-client.ts`, which owns the model name, retries, and the deadline.

A camera counts entrance traffic only if it has a doorway drawn (`doorGeometry`); there is no separate switch.

### Order counting

Cameras with a `counterArea` count finished orders (`order-monitor.ts`, `count-orders.ts`) into `order_checks`, using the entrance's clip settings and `encodeWindowClips`. `summarizeTraffic` in `daily-traffic.ts` replays the day's entrance windows and order checks to get walk-outs, occupancy, and walk-ins the entrance missed. Keep it pure: it reruns after every window, so later corrections replace earlier guesses.

### Table Diary

Zones (tables and one store-wide queue) live in camera metadata as `tableZones`.

- **`table-monitor.ts`** uses a `still` capture plan: the latest 720p `camera.frame` every `checkIntervalSec`, with no frame buffer. It sends one request per camera, so one failure doesn't lose the others.
- **`read-tables.ts`** asks a `choice` (state) and `score` (people) question per zone. Low-confidence states become `null`, never `clean`.
- **`table-timeline.ts`** owns all time logic: two-check confirmation, gaps, cleaning times. Keep it pure and deterministic, because the current day is rebuilt on boot by replaying `table_checks`. Changing its rules changes today's past statistics.
- Its queue runs one job at a time; the timeline needs checks in order.

### Adding a monitor

A new analysis feature implements `Monitor` (`server/utils/monitor.ts`) and gets a `MonitorRunner` in `CctvWorker`'s `#runners`. Runners share camera capture but have separate queues. A session can start when any runner can run. Choose a `clip` capture plan for movement or `still` for scenes, add settings and a `CctvStatus` field, and store results in the feature's own table.

### Data invariants

- `daily_customer_counts` holds walk-ins only and is the editable daily total. Walk-outs and occupancy are derived from `counting_windows` and `order_checks` in `getDailyTraffic`, with occupancy floored at zero after each window.
- Scoring and corrections both add to the daily total through `applyWindowEntries` in `counting-windows.ts`. It is one CTE statement because the Neon HTTP driver needs a single statement for the conditional write; don't split it into separate queries.
- Final updates apply only while a row is `scoring`, which prevents double counting. Rows left in `scoring` are marked `error` on boot.
- "Needs review" is defined twice: in SQL (`pendingWindowReview`, `server/utils/counting-windows.ts`) and in TypeScript (`isCountingWindowReviewable`, `shared/utils/counting-window-review.ts`). Change both together.
- `storeDate` uses the configured store timezone (`formatStoreDate`), not the server's or browser's.

## Settings and secrets

Camera, counting, and Gemini key settings are saved through the UI in the single `app_settings` row, not in env vars. RTSP URLs, the shared RTSP connection, and the Gemini key are encrypted in `secrets` with a key derived from `NUXT_APP_SECRET` (at least 32 characters); changing it makes saved settings unreadable. The admin response exposes only `has*` flags for secrets.

Saves use optimistic locking on `version` (409 on conflict), then reload the worker without a restart. Cameras whose URL didn't change keep their connection.

FFmpeg errors can contain RTSP credentials. Don't log or return them.

## API and frontend

- Wrap JSON endpoints in `defineAdminApiHandler` (`server/utils/response.ts`). It enforces the admin role and returns the `{ status, data }` envelope from `shared/types/response.ts`. SSE endpoints call `requireAdminSession` directly.
- Page `routeRules` only require a signed-in user; the admin check happens in the API and `AdminAccessGate.vue`.
- On the client, use `isSuccessResponse` and `extractApiError` to handle the envelope.
- Worker status and camera previews are pushed over SSE. `useCctvStatus` shares one ref-counted `EventSource` across components.
- Public sign-up is disabled. `server/plugins/seed-admin.ts` creates the first admin from `NUXT_ADMIN_*`.

## Testing notes

Unit tests run in plain Node without Nuxt auto-imports. In server modules under test, import dependencies explicitly via `#server/...` and `#shared/...`; otherwise tests must stub the globals with `vi.stubGlobal`. API tests mock `hub:db` with in-memory PGlite and apply migration files by name, so a new migration may need adding to the test setup.

## Commits

Short imperative subjects with a prefix (`feat:`, `fix:`, `refactor:`, `style:`, `docs:`, `chore:`). No author trailers.
