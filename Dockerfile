FROM node:24-trixie-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# Exactly the pnpm version named in package.json. Packages' install scripts stay off: see .npmrc.
RUN corepack enable pnpm && corepack install

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && rm -rf .next/cache

FROM base AS modules
RUN pnpm install --frozen-lockfile --prod

FROM node:24-trixie-slim
# Chromium makes the PDFs. The fonts cover scripts that Longhand's own font does not have.
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 CHROME_PATH=/usr/lib/chromium/chromium
COPY --from=modules /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY package.json next.config.ts ./
COPY public ./public
COPY drizzle ./drizzle
COPY docker/setup.mts scripts/lib/grants.sql ./docker/
# New volumes take over this owner and these rights.
RUN install -d -o node -g node -m 700 /data /secrets
USER node
CMD ["node", "--env-file=/secrets/app.env", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3210"]
