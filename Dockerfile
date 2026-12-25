FROM oven/bun:1.5.0-slim AS bun

FROM node:24-trixie-slim AS build

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app

COPY package.json bun.lock ./

RUN bun install --frozen-lockfile --ignore-scripts

COPY . .

RUN --mount=type=secret,id=env,target=/app/.env,required=true bun run build

FROM node:24-trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg librsvg2-bin fontconfig fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build /app/.output ./.output

ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000

USER node

EXPOSE 3000

CMD ["node", ".output/server/index.mjs"]
