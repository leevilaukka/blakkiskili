FROM oven/bun:1.5-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# The website is built once, here, into plain files. The server never builds or runs a
# front-end toolchain. The output is the same on every architecture, so this stage always runs on
# the build machine's own (no QEMU when building for another one).
FROM --platform=$BUILDPLATFORM oven/bun:1.5-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS web
WORKDIR /app/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY shared /app/shared
# Local accounts run the bot's estimate and chart code in the browser (web/src/lib/local/).
COPY src/lib /app/src/lib
COPY web ./
RUN bun run build

# The bot compiled ahead of time (`bun compile`) into one executable, which starts on a third of
# the CPU and runs in about half the memory of `bun src/index.ts`. AoT builds only for the machine
# it runs on, so this stage runs on the image's platform. The compiler type checks, so it needs
# the dev dependencies too.
# resvg (a native addon) stays out of the executable and loads from node_modules: an embedded
# addon is written to /tmp before it is loaded, and the container's /tmp is noexec
# (docker-compose.yml), so the bot would not start. --aot-allow-code-from-disk lets it load.
# An arm64 image isn't compiled: its /app/kili runs the source.
FROM oven/bun:1.5-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS build
ARG TARGETARCH
WORKDIR /app
COPY package.json bun.lock tsconfig.json ./
RUN bun install --frozen-lockfile
COPY src ./src
COPY shared ./shared
RUN if [ "$TARGETARCH" = arm64 ]; then \
      printf '#!/bin/sh\nexec bun /app/src/index.ts "$@"\n' > /app/kili && chmod +x /app/kili; \
    else \
      bun compile --aot-allow-code-from-disk --external @resvg/resvg-js src/index.ts --outfile /app/kili; \
    fi

FROM oven/bun:1.5-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645
WORKDIR /app
ENV NODE_ENV=production TZ=Europe/Helsinki DB_PATH=/app/data/kili.sqlite \
    BACKUP_DIR=/app/backups BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 WEB_DIST=/app/web-dist
RUN apk add --no-cache tzdata font-dejavu
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY shared ./shared
COPY --from=web /app/web/build ./web-dist
COPY --from=build /app/kili ./kili
RUN mkdir -p /app/data /app/backups && chown bun:bun /app/data /app/backups
USER bun
VOLUME ["/app/data", "/app/backups"]
# The commit this image is of, shown in /about, help and the site's settings (Config.version).
# Last, so a new commit only changes this layer. CI passes all; `deploy.sh --build` the commit and its day.
ARG GIT_COMMIT="" GIT_COMMIT_DATE="" GIT_REPO_URL=""
ENV GIT_COMMIT=$GIT_COMMIT GIT_COMMIT_DATE=$GIT_COMMIT_DATE GIT_REPO_URL=$GIT_REPO_URL
# The source and node_modules stay for the runbook's tools (`bun src/ops/perfcheck.ts`, `bun -e`)
# and as a fallback: `command: ["bun", "src/index.ts"]` in docker-compose.yml runs the bot from source.
CMD ["./kili"]
