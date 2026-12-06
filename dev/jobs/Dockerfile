# The job worker's image (functions/src/jobs/worker.ts): Node, plus the tools the upload pipeline uses to prepare images
# and videos (functions/src/media/prepare.ts): ImageMagick, ffmpeg, and Perl for exiftool (dist-exiftool).
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends imagemagick ffmpeg perl \
    && rm -rf /var/lib/apt/lists/*
