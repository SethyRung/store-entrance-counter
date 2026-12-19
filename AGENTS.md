# Repository Guidelines

## Project Structure

- `app/pages/` contains the live dashboard, automations, and reports. Put reusable Vue components in `app/components/`, reactive workflows in `app/composables/`, and browser utilities such as frame capture in `app/utils/`.
- `shared/types/` and `shared/utils/` hold counter types, doorway geometry, decision parsing, automation rules, and exports. `server/api/` contains the Gemini analysis, webhook relay, and health endpoints.
- Global CSS lives in `app/assets/css/`. Serve static files from `public/`.

## Local Development and Build

- For first-time setup, copy `.env.example` to `.env` and run `bun install --frozen-lockfile` to install dependencies and prepare Nuxt.
- Run `docker compose up -d --wait postgres` to start PostgreSQL on `127.0.0.1:5433`, then `bun run dev` to start Nuxt on the host. Match `DATABASE_URL` to your local database credentials. For Docker-free development, omit `DATABASE_URL` to use PGlite.
- Set `NUXT_GEMINI_API_KEY` in your local environment for Gemini analysis. Without it, the dashboard uses Local Simulator mode.
- Run `bun run build` to create the production build and `bun run preview` to serve it locally.

## Coding Style

Use TypeScript and Vue single-file components. Follow Oxfmt's two-space indentation, double quotes, and semicolons. Use PascalCase for components (`DoorwayOverlay.vue`), `use`-prefixed camelCase for composables (`useFrameSampler.ts`), and kebab-case for utility filenames (`frame-capture.ts`). Run `bun run typecheck`, `bun run lint` (Oxlint), and `bun run fmt:check` before opening a pull request.

## Testing

Run `bun run test:unit --run` for a single Vitest unit test run. Name files `*.test.ts` or `*.spec.ts` in `test/unit/`. Vitest also defines projects for `test/nuxt/` and `test/e2e/`. Cover changed behavior, especially counting and automation edge cases. The repository sets no coverage threshold.

## Commits and Pull Requests

Use short, imperative commit subjects with prefixes from Git history, such as `fix: prevent active video from resetting`. Common prefixes include `feat:`, `fix:`, `style:`, and `chore:`. Omit author trailers. In pull requests, describe the change, list verification performed, link relevant issues, and include screenshots for visible dashboard changes.
