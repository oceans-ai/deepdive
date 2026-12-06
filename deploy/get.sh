#!/bin/sh
# deepdive's one-line installer (published with each release; get.oceansai.tech serves the newest):
#
#   curl -fsSL https://get.oceansai.tech | bash
#   curl -fsSL https://get.oceansai.tech | bash -s -- --url https://deepdive.example.com --yes     (no questions)
#
# Downloads the install bundle (from get.oceansai.tech, else straight from GitHub's release), checks it against the release's SHA256SUMS, unpacks it into ~/deepdive (DEEPDIVE_DIR), then runs ./deepdive install there: it checks the
# machine, asks a few questions and starts deepdive from the released images (Community, free). Professional and
# Enterprise later: a licence (or a trial licence, on request) in deepdive, then ./deepdive upgrade.
set -eu
URL="${DEEPDIVE_GET_URL:-https://get.oceansai.tech}"
# the same release files straight from GitHub, when get.oceansai.tech doesn't answer (the release sets the repository)
GITHUB_RELEASES="${DEEPDIVE_GITHUB_RELEASES:-https://github.com/oceans-ai/deepdive/releases/latest/download}"
DIR="${DEEPDIVE_DIR:-$HOME/deepdive}"
die() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
command -v curl >/dev/null 2>&1 || die "curl is needed (sudo apt install curl), then run this again"
command -v sha256sum >/dev/null 2>&1 || die "sha256sum is needed to check the download (sudo apt install coreutils), then run this again"
command -v docker >/dev/null 2>&1 || die "Docker is needed: https://docs.docker.com/engine/install/ (on Windows: WSL2 with Docker), then run this again"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is needed (it comes with current Docker), then run this again"
[ -e "$DIR/deploy/.env" ] && die "deepdive is installed in $DIR already: $DIR/deploy/deepdive status (or update)"
mkdir -p "$DIR"
printf 'Downloading deepdive into %s\n' "$DIR"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
# the bundle and its checksums, both from the same place: Oceans.ai's download address, else GitHub's release
fetch() { curl -fsSL --connect-timeout 15 --retry 2 "$1" -o "$2"; }
if fetch "$URL/bundle/latest" "$T/deepdive-install.tar.gz" && fetch "$URL/sums/latest" "$T/SHA256SUMS"; then :
else
  printf '%s did not answer: downloading from GitHub instead\n' "$URL"
  fetch "$GITHUB_RELEASES/deepdive-install.tar.gz" "$T/deepdive-install.tar.gz" && fetch "$GITHUB_RELEASES/SHA256SUMS" "$T/SHA256SUMS" \
    || die "The download failed (from $URL and from GitHub): check this server can reach the internet, then try again"
fi
# checked against the release's published checksums (SHA256SUMS) before anything is unpacked; a mismatch never falls back
want=$(awk '$2 == "deepdive-install.tar.gz" || $2 == "*deepdive-install.tar.gz" {print $1}' "$T/SHA256SUMS")
got=$(sha256sum "$T/deepdive-install.tar.gz" | cut -d' ' -f1)
[ -n "$want" ] && [ "$want" = "$got" ] || die "The download doesn't match the release's checksum: not installed. Try again shortly; if it happens again, tell Oceans.ai."
printf 'Checked: SHA-256 %s\n' "$got"
tar -xzf "$T/deepdive-install.tar.gz" -C "$DIR" --strip-components=1 || die "The download could not be unpacked"
rm -rf "$T"
cd "$DIR/deploy"
# the questions are asked on the terminal (this script itself came through a pipe)
if [ -r /dev/tty ] && [ -w /dev/tty ]; then exec ./deepdive install "$@" </dev/tty; else exec ./deepdive install "$@"; fi
