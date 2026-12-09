# Ascrivia: one circle's app in one image. Next.js runs behind the circle's own server (server.ts,
# built to dist/server.mjs), which also forwards sign-in to the auth service, opens writing rooms and
# brings the database up to date as it starts. The Railway template runs it as the ascrivia service,
# next to db (deploy/postgres) and auth (Supabase's sign-in service); docker-compose.yml does the same
# on one computer. See deploy/README.md.
#
#   npm run instance           the whole circle on this computer (docker-compose.yml)
#   docker build -t ascrivia .  this image alone
#
# Alpine rather than Debian slim: nothing the server loads as it runs is native code (Next's server,
# postgres and ws are plain JavaScript, and images aren't resized, so sharp never loads), and next build
# has a musl build of its compiler. So the smaller base costs nothing.

FROM node:22-alpine AS build
WORKDIR /src
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund
# Listen's voice (about 14 MB, gzipped), downloaded now and checked against its hashes so the image carries
# it and a circle never fetches it. Only the files that name it come first, so this stays cached until
# the voice changes.
COPY tsconfig.json ./
COPY lib/read-aloud/voice-files.ts lib/read-aloud/
COPY lib/server/voice-files.ts lib/server/
COPY scripts/fetch-voice.ts scripts/
RUN node --import tsx scripts/fetch-voice.ts
COPY . .
# Which release this is: .github/workflows/release.yml passes the tag's number and the commit, and
# npm run instance passes the commit. next.config.mjs builds them into the app, for /api/health and
# problem reports; without a number it uses package.json's. Railway passes RAILWAY_GIT_COMMIT_SHA
# when it builds from the repository (.railway/railway.ts).
ARG ASCRIVIA_VERSION=
ARG ASCRIVIA_COMMIT=
ARG RAILWAY_GIT_COMMIT_SHA=
RUN npm run build
# Only what the server needs to run: no dev dependencies and no build cache; none of what only the
# build uses (Next's compiler, @next/swc-*, about 100 MB for each build of it npm installs, and esbuild,
# which bundles the server); no sharp (next.config.mjs turns image optimization off); and no source
# maps or type declarations, which the server never reads (about 240 MB), as Next leaves them out of
# its own standalone output. dist/server.mjs.map stays, for the server's own code.
RUN npm prune --omit=dev --no-audit --no-fund \
 && rm -rf .next/cache node_modules/.cache node_modules/@next/swc-* node_modules/esbuild node_modules/@esbuild \
      node_modules/sharp node_modules/@img \
 && find node_modules .next -type f -name '*.map' -delete \
 && find node_modules -type f \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -delete

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 NEXT_TELEMETRY_DISABLED=1
# pg_dump 17, for the Backups app (lib/server/backups/dump.ts): it has to be the circle's own Postgres version
# or newer, and deploy/postgres runs Postgres 17. About 6 MB (2 MB compressed).
RUN apk add --no-cache postgresql17-client
# The app and its packages stay root's, so the server can read them but not change them.
COPY --from=build /src/package.json /src/next.config.mjs ./
COPY --from=build /src/node_modules ./node_modules
COPY --from=build /src/public ./public
COPY --from=build /src/voice-files ./voice-files
COPY --from=build /src/supabase/migrations ./supabase/migrations
COPY --from=build /src/dist ./dist
# Next keeps its page cache under .next as the circle runs, so that's the one folder it may write to.
COPY --from=build --chown=node:node /src/.next ./.next
# CHANGELOG.md is what Settings → About shows of the version the circle runs (app/api/changelog).
COPY --from=build /src/LICENSE /src/NOTICE* /src/TERMS* /src/CHANGELOG.md ./
USER node
EXPOSE 8080
# For docker compose and anything else that reads it (Railway checks /api/health itself). A new circle
# sets up its database first, which can take a minute or two.
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1
# Applies pending database migrations itself (scripts/migrate.mjs), then starts the background work.
CMD ["node", "dist/server.mjs"]
