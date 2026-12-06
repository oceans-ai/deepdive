# The web server: the app (frontend/, built with the "install" configuration: its addresses read from /config.json when
# it starts) and the installation's one address in front of everything (Caddyfile): the app, the API, sign-in, the file
# store, the 3D tiles. HTTPS by itself for a domain name (Let's Encrypt), or plain HTTP / its own certificate.
# The 3D viewer (viewer3d/: one ES module with three.js, plus the Draco and Basis decoders it loads), built first and
# put in the app's assets (it is git-ignored there: dev builds copy it in with npm run build).
FROM node:22-bookworm AS viewer
WORKDIR /viewer3d
COPY --from=viewer3d package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY --from=viewer3d . .
RUN mkdir -p ../frontend/src/assets && npx vite build && test -s dist/dd-model-viewer.js && test -d dist/decoders/draco

FROM node:22-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --legacy-peer-deps
COPY . .
COPY --from=viewer /viewer3d/dist src/assets/viewer3d
ENV NG_CLI_ANALYTICS=false NODE_OPTIONS=--max_old_space_size=6144
RUN node scripts/ensure-env.js && npx ng build -c install

FROM caddy:2.8.4-alpine
COPY --from=build /app/dist/dive /srv
COPY --from=caddyfile Caddyfile /etc/caddy/Caddyfile
