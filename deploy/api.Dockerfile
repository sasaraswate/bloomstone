# syntax=docker/dockerfile:1
# Bloomstone API (NestJS). Build from the repository root:
#   docker build -f deploy/api.Dockerfile -t bloomstone-api .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @bloomstone/api...
COPY apps/api apps/api
RUN pnpm --filter @bloomstone/api build \
 && pnpm --filter @bloomstone/api deploy --prod --legacy /out \
 && cp -r apps/api/dist apps/api/drizzle /out/

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# One-off tasks use the same image, for example:
#   docker compose run --rm api node dist/db/migrate.js
#   docker compose run --rm api node dist/db/platform-admin.js list
CMD ["node", "--enable-source-maps", "dist/main.js"]
