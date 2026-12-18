# Store Entrance Counter

Real-time CCTV store entrance counter and automation dashboard built with **Nuxt 4**, **Tailwind CSS**, **Nuxt UI**, and Google's **`gemini-decision-2`** Decisions API.

## Scope

- Evaluates **pre-downloaded CCTV video files** (`.mp4`, `.webm`, `.mov`) or the built-in synthetic CCTV demo stream.
- Tracks **Entries**, **Exits**, and **Live Occupancy** across a configurable doorway line.
- Runs real-time automations: occupancy limit alerts, crowd surge detection, camera obstruction alerts, low-confidence review flagging, queue auto-advance, auto-export, and server-side webhook POSTs.

## Setup

```bash
bun install
cp .env.example .env
# Add your Google AI Studio NUXT_GEMINI_API_KEY to .env
bun run dev
```

Without `NUXT_GEMINI_API_KEY`, the dashboard automatically runs in **Local Simulator** mode so you can test the video player, doorway line overlay, automation rules, and exports immediately.

## Verification

```bash
bun run test:unit
bun run typecheck
bun run lint
bun run build
```
