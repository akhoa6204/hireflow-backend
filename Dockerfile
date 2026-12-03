FROM node:24-alpine3.24@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS build
WORKDIR /app
RUN apk add --no-cache openssl

ENV PRISMA_SKIP_POSTINSTALL_GENERATE=true
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY prisma/schema.prisma prisma/seed.ts ./prisma/
RUN npm run db:generate
COPY nest-cli.json tsconfig.json ./
COPY src ./src
RUN npm run build \
    && ./node_modules/.bin/tsc --ignoreConfig prisma/seed.ts --types node --target ES2022 --module commonjs --esModuleInterop --strict --skipLibCheck --outDir bootstrap \
    && npm prune --omit=dev --no-audit --no-fund \
    && test -f node_modules/.prisma/client/index.js

FROM alpine:3.24 AS runtime
WORKDIR /app
RUN apk upgrade --no-cache \
    && apk add --no-cache ca-certificates libssl3 libcrypto3 libstdc++ \
    && addgroup -g 1000 node \
    && adduser -D -u 1000 -G node node
COPY --from=build /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 HOME=/home/node
COPY --from=build --chown=1000:1000 /app/node_modules ./node_modules
COPY --from=build --chown=1000:1000 /app/dist ./dist
COPY --from=build --chown=1000:1000 /app/bootstrap ./bootstrap
COPY --chown=1000:1000 prisma/schema.prisma ./prisma/schema.prisma
COPY --chown=1000:1000 prisma/migrations ./prisma/migrations
USER 1000:1000
EXPOSE 3000
CMD ["node", "dist/main.js"]
