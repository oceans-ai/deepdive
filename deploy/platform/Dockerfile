# The platform: the API (lib/api/server.js) and the job worker (lib/jobs/worker.js) in one image, built from functions/
# (compose context) with the library that comes with deepdive (profiles/, the "profiles" build context; published at
# the API's start: functions/src/api/library.ts). The worker's tools: ImageMagick, ffmpeg, Perl (exiftool), as
# dev/jobs/Dockerfile.
FROM node:22-bookworm-slim AS build
WORKDIR /functions
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src src
RUN npx tsc -p . \
    # the development checks (store and jobs conformance, the permission engine's self-test) aren't shipped
    && rm -f lib/api/*conformance* lib/jobs/*conformance* lib/identity/selftest.js*
# an official image (built with the commercial module): the development switch and key never work in it (licence.ts)
RUN if [ -f src/commercial/index.ts ]; then echo '{"official":true}' > lib/build.json; fi
# the commercial module minified, without source maps: not readable code to lift (protection plan, phase A)
RUN if [ -d lib/commercial ]; then npx esbuild lib/commercial/*.js --minify --platform=node --format=cjs --target=node22 \
      --outdir=lib/commercial --allow-overwrite --log-level=warning && rm -f lib/commercial/*.js.map; fi
RUN npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends imagemagick ffmpeg perl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /functions
COPY --from=build /functions/package.json ./
COPY --from=build /functions/node_modules node_modules
COPY --from=build /functions/lib lib
COPY --from=profiles . /profiles
ENV NODE_ENV=production LIBRARY_DIR=/profiles
USER node
CMD ["node", "lib/api/server.js"]
