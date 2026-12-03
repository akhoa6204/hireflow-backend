FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*

FROM base AS build
ENV PRISMA_SKIP_POSTINSTALL_GENERATE=true
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY prisma/schema.prisma prisma/seed.ts ./prisma/
RUN npm run db:generate
COPY nest-cli.json tsconfig.json ./
COPY src ./src
RUN npm run build \
    && ./node_modules/.bin/tsc prisma/seed.ts --target ES2022 --module commonjs --esModuleInterop --strict --skipLibCheck --outDir bootstrap \
    && npm prune --omit=dev --no-audit --no-fund \
    && test -f node_modules/.prisma/client/index.js

FROM base AS runtime
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/bootstrap ./bootstrap
COPY --chown=node:node prisma/schema.prisma ./prisma/schema.prisma
COPY --chown=node:node prisma/migrations ./prisma/migrations
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
