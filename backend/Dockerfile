# SinoLinkAfrica API. Build from the backend/ folder:  docker build -t sinolink-api backend
# Two stages: build everything, then ship only production dependencies and the compiled output.

FROM node:22-bookworm-slim AS build
WORKDIR /app
# OpenSSL for Prisma's engines. python3, make and g++ are only here to compile argon2 (see below); the runtime stage
# does not get them.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# --ignore-scripts: no dependency runs code at install time. Prisma's engines are fetched by `prisma generate`.
# argon2 is compiled from source against this image's own Node headers (no download): its prebuilt Linux binary
# segfaults when loaded on this base image, which the check below would also have caught.
RUN npm ci --ignore-scripts && npm rebuild argon2 --build-from-source --nodedir=/usr/local
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig*.json nest-cli.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts \
    && node -e "const a=require('argon2');require('sharp');a.hash('check').then(h=>a.verify(h,'check')).then(ok=>{if(!ok)process.exit(1);console.log('argon2 and sharp work')})"

FROM node:22-bookworm-slim AS runtime
# Node 20 reached end of life in April 2026; the AWS SDK also requires Node 22 from January 2027.
ENV NODE_ENV=production PORT=3000 NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app
# fonts-noto-cjk: PDF receipts and reports draw Chinese names with it (see src/reports/pdf-text.ts).
# tini: a proper PID 1 so signals reach Node and zombies are reaped.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates fonts-noto-cjk tini \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --chown=node:node package.json start-with-migrations.sh ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
# Migrations are a separate step:  docker run --rm <image> node_modules/.bin/prisma migrate deploy
CMD ["node", "dist/main.js"]
