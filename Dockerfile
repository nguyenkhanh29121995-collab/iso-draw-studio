# Where base images come from. Empty = Docker Hub. If Docker Hub is blocked or times out
# (TLS handshake timeout), set IMAGE_REGISTRY in .env to a mirror of its official images:
#   IMAGE_REGISTRY=public.ecr.aws/docker/library/     (AWS)
#   IMAGE_REGISTRY=mirror.gcr.io/library/             (Google)
ARG IMAGE_REGISTRY=

# ---- build the web app
FROM ${IMAGE_REGISTRY}node:22-alpine AS web
WORKDIR /src
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# ---- build the API server
FROM ${IMAGE_REGISTRY}node:22-alpine AS api
WORKDIR /srv
COPY server/package*.json ./
RUN npm ci --no-audit --no-fund
COPY server/ ./
RUN npm run build && npm prune --omit=dev

# ---- runtime: one process serves the API and the static web app
FROM ${IMAGE_REGISTRY}node:22-alpine
ENV NODE_ENV=production STATIC_DIR=/app/web MIGRATIONS_DIR=/app/migrations PORT=8787
WORKDIR /app
COPY --from=api /srv/dist ./dist
COPY --from=api /srv/node_modules ./node_modules
COPY --from=api /srv/package.json ./package.json
COPY server/migrations ./migrations
COPY --from=web /src/dist ./web
# automatic backups (Admin → Backup) are written here; the compose file mounts a volume on it
RUN mkdir -p /data/backups && chown node:node /data/backups
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/api/health || exit 1
CMD ["node", "dist/main.js"]
