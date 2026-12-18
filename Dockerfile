# Pinned to a patch release: 26.0.0-26.15.0 are vulnerable to CVE-2026-143945
# (V8 use-after-free in JSON.parse, RCE). Raise the pin for later 26.x patches.
FROM node:26.15.1-alpine AS base
WORKDIR /app

FROM base AS builder
COPY . ./
ENV NODE_ENV=production
RUN npm install -g corepack@latest \
    && corepack enable \
    && yarn install --immutable \
    && yarn build \
    && yarn cache clean

FROM base AS runner
COPY --from=builder /app ./
