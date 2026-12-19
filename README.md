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

## Verification

```bash
bun run test:unit
bun run typecheck
bun run lint
bun run build
```
