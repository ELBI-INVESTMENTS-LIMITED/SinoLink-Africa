# SinoLinkAfrica admin console. Build from the admin/ folder:  docker build -t sinolink-admin admin
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Static files behind nginx, which also proxies /api to the API service (the console calls relative URLs).
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
# Rendered with envsubst at start-up (only the variables listed below; nginx's own $variables are left alone).
ENV API_UPSTREAM=api:3000 API_SCHEME=http API_HOST= DNS_RESOLVER=127.0.0.11
# Pick up fixed system libraries (OpenSSL) that are newer than the base image, then drop back to the unprivileged user.
USER root
RUN apk upgrade --no-cache
USER 101
COPY --chmod=755 05-resolver.envsh /docker-entrypoint.d/05-resolver.envsh
COPY security-headers.conf /etc/nginx/security-headers.conf
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
