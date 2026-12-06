#!/usr/bin/env bash
# Writes deploy/.env: an installation's settings and its own secrets, made here (never the dev stack's made-up ones).
# Run once; it won't overwrite an .env that is there (its secrets keep the data readable), unless --force.
#
#   deploy/make-env.sh --url https://deepdive.example.com [--email you@example.com]
#                      [--smtp-host mail.example.com --smtp-port 587 --smtp-user u --smtp-password p --smtp-secure starttls]
#                      [--mail-from "deepdive <no-reply@example.com>"] [--http-port 80] [--https-port 443]
#                      [--profiles ai,llm,photogrammetry] [--admin-port 8180] [--outbox-port 8026] [--gateway-port 5443] [--force]
#                      [--source build|pull] [--registry ghcr.io/oceans-ai/deepdive]   (pull: the released images, not built here)
#
# --url is the address people open:
#   https://a.domain.name   HTTPS by itself (Let's Encrypt: ports 80 and 443 open to the internet; --email for notices)
#   https://10.0.0.5        HTTPS with the installation's own certificate (browsers ask to trust it once)
#   http://localhost        plain HTTP (this machine, or a trusted network only)
# No mail server: emails are kept on the machine (the outbox, http://127.0.0.1:8026) until one is set.
set -euo pipefail
cd "$(dirname "$0")"

SOURCE="" REGISTRY="" URL="" EMAIL="" SMTP_HOST="" SMTP_PORT="" SMTP_USER="" SMTP_PASSWORD="" SMTP_SECURE="" MAIL_FROM="" HTTP_PORT="" HTTPS_PORT="" PROFILES="" FORCE="" ADMIN_PORT=8180 OUTBOX_PORT=8026 GATEWAY_PORT=5443
while [ $# -gt 0 ]; do
  case "$1" in
    --url) URL="$2"; shift 2 ;;
    --source) SOURCE="$2"; shift 2 ;;
    --registry) REGISTRY="$2"; shift 2 ;;
    --email) EMAIL="$2"; shift 2 ;;
    --smtp-host) SMTP_HOST="$2"; shift 2 ;;
    --smtp-port) SMTP_PORT="$2"; shift 2 ;;
    --smtp-user) SMTP_USER="$2"; shift 2 ;;
    --smtp-password) SMTP_PASSWORD="$2"; shift 2 ;;
    --smtp-secure) SMTP_SECURE="$2"; shift 2 ;;
    --mail-from) MAIL_FROM="$2"; shift 2 ;;
    --http-port) HTTP_PORT="$2"; shift 2 ;;
    --https-port) HTTPS_PORT="$2"; shift 2 ;;
    --profiles) PROFILES="$2"; shift 2 ;;
    --admin-port) ADMIN_PORT="$2"; shift 2 ;;
    --outbox-port) OUTBOX_PORT="$2"; shift 2 ;;
    --gateway-port) GATEWAY_PORT="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
[ -n "$URL" ] || { echo "--url is needed: the address people will open (e.g. https://deepdive.example.com)" >&2; exit 2; }
[ -e .env ] && [ -z "$FORCE" ] && { echo ".env is there already: kept (its secrets keep the data readable). --force makes a new one." >&2; exit 1; }

URL="${URL%/}"
SCHEME="${URL%%://*}"
REST="${URL#*://}"
[ "$SCHEME" = http ] || [ "$SCHEME" = https ] || { echo "--url starts with http:// or https://" >&2; exit 2; }
case "$REST" in */*) echo "--url is an address without a path (e.g. https://deepdive.example.com)" >&2; exit 2 ;; esac
HOSTPORT="$REST"
HOST="${HOSTPORT%%:*}"
PORT=""
[ "$HOSTPORT" != "$HOST" ] && PORT="${HOSTPORT#*:}"

# the web server's site and certificate (web/Caddyfile)
if [ "$SCHEME" = http ]; then
  SITE=":80"; TLS=""
  HTTP_PORT="${HTTP_PORT:-${PORT:-80}}"; HTTPS_PORT="${HTTPS_PORT:-443}"
elif printf '%s' "$HOST" | grep -Eq '^([0-9]+\.){3}[0-9]+$|^localhost$|^\[|\.local$|^[^.]+$'; then
  SITE="https://$HOST"; TLS="tls internal"               # no public name: its own certificate
  HTTPS_PORT="${HTTPS_PORT:-${PORT:-443}}"; HTTP_PORT="${HTTP_PORT:-80}"
else
  SITE="$HOST"; TLS="${EMAIL:+tls $EMAIL}"                # a domain: Let's Encrypt
  HTTPS_PORT="${HTTPS_PORT:-${PORT:-443}}"; HTTP_PORT="${HTTP_PORT:-80}"
fi

# a value someone typed, as Compose reads .env: single quotes keep it as it is ($ and # included); one that has a single
# quote itself goes in double quotes, with \\, \" and $ escaped
quoted() {
  case "$1" in
    *\'*) local v="${1//\\/\\\\}"; v="${v//\"/\\\"}"; v="${v//\$/\$\$}"; printf '"%s"' "$v" ;;
    *) printf "'%s'" "$1" ;;
  esac
}

secret() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
code() { head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n' | cut -c1-16; }

if [ -z "$SMTP_HOST" ]; then
  SMTP_HOST=outbox; SMTP_PORT=1025; SMTP_SECURE=""
  PROFILES="outbox${PROFILES:+,$PROFILES}"
fi
SMTP_PORT="${SMTP_PORT:-587}"
MAIL_FROM="${MAIL_FROM:-deepdive <no-reply@${HOST}>}"

umask 077
cat > .env <<ENV
# deepdive: this installation's settings (deploy/make-env.sh, $(date -u +%Y-%m-%dT%H:%M:%SZ)). Keep this file private and
# backed up with the data: its secrets read it. Change a setting, then: docker compose -f deploy/compose.yaml up -d
# deepdive's version (the repository's VERSION): the images' tags and what the About page shows; ./deepdive update keeps it current
DEEPDIVE_VERSION=$(tr -d '[:space:]' < ../VERSION 2>/dev/null || echo local)
# where the images come from: built here from the source (build), or the released ones downloaded (pull: Community's
# from DEEPDIVE_REGISTRY; ./deepdive upgrade points DEEPDIVE_PLATFORM_IMAGE at the official images with the licence)
DEEPDIVE_SOURCE=${SOURCE:-build}
DEEPDIVE_REGISTRY=${REGISTRY:-deepdive}
DEEPDIVE_PLATFORM_IMAGE=${REGISTRY:-deepdive}/platform
PUBLIC_URL=$URL
PUBLIC_HOST=$HOST
DEEPDIVE_SITE=$SITE
DEEPDIVE_TLS=$TLS
DEEPDIVE_HSTS=$([ "$SCHEME" = https ] && echo 'Strict-Transport-Security "max-age=31536000"')
HTTP_PORT=$HTTP_PORT
HTTPS_PORT=$HTTPS_PORT
GATEWAY_PORT=$GATEWAY_PORT
# on this machine only: Keycloak's admin console, the outbox
KEYCLOAK_ADMIN_PORT=$ADMIN_PORT
OUTBOX_PORT=$OUTBOX_PORT
COMPOSE_PROFILES=$PROFILES

# emails
SMTP_HOST=$SMTP_HOST
SMTP_PORT=$SMTP_PORT
SMTP_USER=$(quoted "$SMTP_USER")
SMTP_PASSWORD=$(quoted "$SMTP_PASSWORD")
SMTP_SECURE=$SMTP_SECURE
MAIL_FROM=$(quoted "$MAIL_FROM")

# the first run's code: open $URL/setup and enter it
SETUP_CODE=$(code)

# secrets, made for this installation
POSTGRES_PASSWORD=$(secret)
KEYCLOAK_ADMIN_PASSWORD=$(secret)
API_CLIENT_SECRET=$(secret)
INVITE_TICKET_SECRET=$(secret)
SERVICE_SECRET=$(secret)
SECRETS_KEY=$(secret)
S3_ACCESS_KEY=deepdive-$(code)
S3_SECRET_KEY=$(secret)
# each processing service's own file-store key, limited to its folders (files/start.sh)
S3_SECRET_THERMAL=$(secret)
S3_SECRET_PLANT_LAYOUT=$(secret)
S3_SECRET_DOCUMENTS=$(secret)
S3_SECRET_MODEL_TILER=$(secret)
S3_SECRET_PHOTOGRAMMETRY=$(secret)
ENV
echo "Wrote deploy/.env for $URL"
