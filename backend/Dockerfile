# syntax=docker/dockerfile:1

# ---- build stage: compile better-sqlite3's native addon ----
FROM node:26-alpine AS deps
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- runtime stage: no compilers, runs as the unprivileged `node` user ----
FROM node:26-alpine
RUN apk add --no-cache su-exec
WORKDIR /app
ENV NODE_ENV=production \
    DATA_DIR=/app/data \
    PORT=3000
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /app/data && chown node:node /app/data

ARG VERSION=dev
ARG REVISION=unknown
ENV APP_REVISION=$REVISION
LABEL org.opencontainers.image.title="Outdoor Days Diary" \
      org.opencontainers.image.version=$VERSION \
      org.opencontainers.image.revision=$REVISION

VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "src/index.js"]
