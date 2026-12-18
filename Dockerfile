# syntax=docker/dockerfile:1.7
# One Dockerfile, three images, chosen with --target: server, collab and web. docker-compose.yml builds all three.
#
# Behind a TLS-inspecting proxy, pass its CA certificate as the build secret build_ca:
#   BUILD_CA_FILE=/path/to/proxy-ca.pem docker compose -f docker-compose.yml -f docker/compose.build-ca.yml build
#   docker buildx build --secret id=build_ca,src=/path/to/proxy-ca.pem --target server .
# Without the secret the build uses the public CA store as usual.

ARG NODE_IMAGE=node:22-bookworm-slim
# The PDF exporter drives Chromium through Playwright; this image ships the matching browser and its libraries.
ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.63.0-noble
ARG NGINX_IMAGE=nginx:1.29-alpine

# ---- Install workspace dependencies (cached until a manifest or the lockfile changes) ----
FROM ${NODE_IMAGE} AS deps
WORKDIR /repo
ENV CI=true
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/collab/package.json apps/collab/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/doctrine/package.json packages/doctrine/
COPY packages/domain/package.json packages/domain/
COPY packages/editor-schema/package.json packages/editor-schema/
COPY packages/ui/package.json packages/ui/
COPY e2e/package.json e2e/
RUN --mount=type=secret,id=build_ca,required=false \
    --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    npm install --global --no-audit --no-fund pnpm@10.28.0 && \
    pnpm install --frozen-lockfile

# ---- Build the three bundles ----
FROM deps AS build
COPY . .
RUN pnpm --filter @openopord/server build && \
    pnpm --filter @openopord/collab build && \
    pnpm --filter @openopord/web build
# The server bundle leaves out packages with native code or browser drivers; install only those, at the versions the
# server declares.
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    mkdir -p /out/server && cd /out/server && \
    node -e "const p=require('/repo/apps/server/package.json');const keep=['@node-rs/argon2','playwright'];\
require('fs').writeFileSync('package.json',JSON.stringify({name:'openopord-server',private:true,type:'module',\
dependencies:Object.fromEntries(keep.map((k)=>[k,p.dependencies[k]]))},null,2))" && \
    npm install --omit=dev --no-audit --no-fund && \
    mkdir -p /out/collab && echo '{"name":"openopord-collab","private":true,"type":"module"}' > /out/collab/package.json

# ---- API server ----
FROM ${PLAYWRIGHT_IMAGE} AS server
WORKDIR /app
RUN useradd --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin openopord
COPY --from=build /out/server/package.json /out/server/package-lock.json ./
COPY --from=build /out/server/node_modules ./node_modules
COPY --from=build /repo/apps/server/dist ./dist
COPY --from=build /repo/packages/doctrine/packs ./packs
COPY --from=build /repo/packages/db/migrations ./migrations
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 PACKS_DIR=/app/packs MIGRATIONS_DIR=/app/migrations
USER openopord
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/main.js"]

# ---- Collaboration server ----
FROM ${NODE_IMAGE} AS collab
WORKDIR /app
RUN useradd --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin openopord
COPY --from=build /out/collab/package.json ./
COPY --from=build /repo/apps/collab/dist ./dist
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001
USER openopord
EXPOSE 3001
CMD ["node", "--enable-source-maps", "dist/main.js"]

# ---- Web app behind nginx (also proxies /api and /collab) ----
FROM ${NGINX_IMAGE} AS web
COPY docker/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
ENV SERVER_UPSTREAM=server:3000 COLLAB_UPSTREAM=collab:3001 TRUSTED_PROXY=127.0.0.1/32
EXPOSE 8080
