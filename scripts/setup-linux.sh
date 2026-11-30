#!/usr/bin/env bash
# One-time setup for running Mingle on Linux: Raspberry Pi 4/5 (64-bit Raspberry Pi OS),
# Debian or Ubuntu. Installs Docker, Node.js 22 and cloudflared, then checks everything works.
#
#   ./scripts/setup-linux.sh             install and check
#   ./scripts/setup-linux.sh --tunnel    ...then put Mingle on your own domain with Cloudflare
#   ./scripts/setup-linux.sh --service   ...then start Mingle at boot (systemd)
#
# Safe to run again: anything already installed is left alone.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
WANT_TUNNEL=0 WANT_SERVICE=0
for arg in "$@"; do
  case "$arg" in
    --tunnel) WANT_TUNNEL=1 ;;
    --service) WANT_SERVICE=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)"; exit 1 ;;
  esac
done

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok() { printf '\033[32m✔\033[0m %s\n' "$*"; }
info() { printf '\033[36m›\033[0m %s\n' "$*"; }
SUDO=""; [[ "$(id -u)" -ne 0 ]] && SUDO="sudo"

case "$(uname -m)" in
  aarch64|arm64|x86_64) ok "$(uname -m) $(. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME")" ;;
  armv7l|armv6l) echo "32-bit ARM is not supported (the LiveKit image is 64-bit only). Install 64-bit Raspberry Pi OS."; exit 1 ;;
  *) info "Untested architecture $(uname -m); continuing" ;;
esac
command -v apt-get >/dev/null 2>&1 || { echo "This script uses apt (Debian, Ubuntu, Raspberry Pi OS). Install Docker, Node 20+ and cloudflared yourself, then run ./mingle doctor."; exit 1; }

bold "1. Base packages"
$SUDO apt-get update -y
$SUDO apt-get install -y ca-certificates curl git gnupg

bold "2. Docker"
if command -v docker >/dev/null 2>&1; then
  ok "Docker already installed"
else
  info "Installing Docker Engine with Docker's official script…"
  curl -fsSL https://get.docker.com | $SUDO sh
fi
$SUDO systemctl enable --now docker >/dev/null 2>&1 || true
if [[ "$(id -u)" -ne 0 ]] && ! id -nG "$USER" | grep -qw docker; then
  $SUDO usermod -aG docker "$USER"
  NEED_RELOGIN=1
  info "Added $USER to the docker group (log out and back in, or run: newgrp docker)"
fi

bold "3. Node.js"
NODE_MAJOR=0
command -v node >/dev/null 2>&1 && NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if (( NODE_MAJOR >= 20 )); then
  ok "Node $(node -v)"
else
  info "Installing Node.js 22 from NodeSource…"
  curl -fsSL https://deb.nodesource.com/setup_22.x | ${SUDO:+$SUDO -E} bash -
  $SUDO apt-get install -y nodejs
  ok "Node $(node -v)"
fi

bold "4. cloudflared"
if command -v cloudflared >/dev/null 2>&1; then
  ok "cloudflared already installed"
else
  $SUDO mkdir -p --mode=0755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | $SUDO tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
  echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' | $SUDO tee /etc/apt/sources.list.d/cloudflared.list >/dev/null
  $SUDO apt-get update -y && $SUDO apt-get install -y cloudflared
  ok "cloudflared $(cloudflared --version | awk '{print $3}')"
fi

bold "Checking everything"
if [[ "${NEED_RELOGIN:-0}" == 1 ]]; then
  sg docker -c "\"$REPO/mingle\" doctor" || true
else
  "$REPO/mingle" doctor || true
fi

(( WANT_TUNNEL )) && { bold "Cloudflare tunnel"; "$REPO/mingle" tunnel setup; }
(( WANT_SERVICE )) && { bold "Start at boot"; "$REPO/mingle" service install; }

bold "Next steps"
cat <<TXT
  ./mingle up                 start Mingle (internet by default; --lan or --localhost to narrow it)
  ./mingle tunnel setup       give it an https address on your domain via Cloudflare Zero Trust
  ./mingle service install    start it automatically at boot
  Guide: docs/SELF_HOSTING.md and docs/CLOUDFLARE.md
TXT
