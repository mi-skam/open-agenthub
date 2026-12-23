# ---- build ----
FROM node:26-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Same value the backend image gets; the UI only falls back to it when the backend
# answers /api/config without a version (an older backend behind a newer frontend).
ARG APP_VERSION=dev
RUN VITE_APP_VERSION=$APP_VERSION npm run build

# ---- runtime (non-root, port 8080) ----
FROM nginxinc/nginx-unprivileged:1.31-alpine
# The base image is rebuilt upstream only every few weeks, so its own packages lag behind the
# distribution's security fixes. OS_PACKAGES_REFRESH (a UTC date, passed by CI) makes the
# upgrade below rerun daily instead of being served from the CI layer cache forever. See
# docs/image-os-packages.md.
ARG OS_PACKAGES_REFRESH
USER root
RUN apk upgrade --no-cache
# The uid the base image runs nginx as; it owns the cache and pid paths nginx writes.
USER 101
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 8080
