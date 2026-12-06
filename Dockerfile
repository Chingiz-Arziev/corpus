# Image of the Corpus API. Build from the repository root:
#   docker build -t corpus-api .
# Hosting platforms that deploy from a Git repository (Railway, Render, Fly.io)
# pick this file up on their own.
#
# The container applies pending database migrations, then starts the server.
# It reads its settings from environment variables (see apps/api/.env.example)
# and stores uploaded files under STORAGE_DIR: mount a persistent volume there.

FROM node:24-bookworm-slim AS build
WORKDIR /app

# Manifests first, so dependencies are reinstalled only when they change. The
# Mini App's manifest is needed because the lockfile covers every workspace.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/mini-app/package.json apps/mini-app/package.json
RUN npm ci --workspace @corpus/shared --workspace @corpus/api --include-workspace-root

COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @corpus/shared \
 && npm run build -w @corpus/api \
 && npm prune --omit=dev --workspace @corpus/shared --workspace @corpus/api --include-workspace-root


FROM node:24-bookworm-slim
# Prisma's migration engine needs OpenSSL; outgoing HTTPS needs CA certificates.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/apps/api ./apps/api

# The process runs as root so that it can write to volumes, which hosting
# platforms mount owned by root.
WORKDIR /app/apps/api
EXPOSE 3000
CMD ["sh", "-c", "npm run db:deploy && node dist/main.js"]
