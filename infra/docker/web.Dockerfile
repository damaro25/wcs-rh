# syntax=docker/dockerfile:1
# WCS-RH web interface served by Nginx, which also proxies the API and terminates TLS.
FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @wcs-rh/web...
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @wcs-rh/shared build && pnpm --filter @wcs-rh/web exec vite build

FROM nginx:1.28-alpine
COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY infra/nginx/wcs-rh.conf.template /etc/nginx/templates/wcs-rh.conf.template
COPY infra/nginx/proxy-params.inc infra/nginx/security-headers.inc /etc/nginx/conf.d/
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
RUN rm -f /etc/nginx/conf.d/default.conf && mkdir -p /usr/share/nginx/updates
EXPOSE 80 443
