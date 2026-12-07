#!/usr/bin/env bash
# ---------------------------------------------------------------------------------------------
#  Mingle: one-time setup for a Mac (Apple Silicon Mac mini M1/M2/M4, or Intel)
#
#  HOW TO RUN IT (in the Terminal app, from the mingle folder):
#
#      cd ~/mingle
#      ./scripts/setup-mac.sh
#
#  Type the "./" at the start. macOS does not look in the current folder for commands, so plain
#  "setup-mac.sh" gives "zsh: command not found". From inside the scripts folder use ./setup-mac.sh.
#  "permission denied"?  Run it as:  bash scripts/setup-mac.sh
#
#  It installs Homebrew, Node.js, git, Docker Desktop and cloudflared (anything already installed
#  is left alone), then runs "./mingle doctor" to check everything. Full guide: docs/MAC_SETUP.md
#
#   ./scripts/setup-mac.sh                 install and check
#   ./scripts/setup-mac.sh --tunnel        ...then put Mingle on your own domain with Cloudflare
#   ./scripts/setup-mac.sh --service       ...then start Mingle automatically at login
#   ./scripts/setup-mac.sh --server-power  ...and keep the Mac awake / restart after power cuts (sudo)
#   ./scripts/setup-mac.sh --no-docker     skip Docker Desktop (you already use OrbStack or Colima)
#
#  Safe to run again: anything already installed is left alone.
# ---------------------------------------------------------------------------------------------
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
WANT_TUNNEL=0 WANT_SERVICE=0 WANT_POWER=0 WANT_DOCKER=1
for arg in "$@"; do
  case "$arg" in
    --tunnel) WANT_TUNNEL=1 ;;
    --service) WANT_SERVICE=1 ;;
    --server-power) WANT_POWER=1 ;;
    --no-docker) WANT_DOCKER=0 ;;
    -h|--help) sed -n '3,25p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)"; exit 1 ;;
  esac
done

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok() { printf '\033[32m✔\033[0m %s\n' "$*"; }
info() { printf '\033[36m›\033[0m %s\n' "$*"; }

[[ "$(uname -s)" == "Darwin" ]] || { echo "This script is for macOS. On Linux use scripts/setup-linux.sh."; exit 1; }
info "macOS $(sw_vers -productVersion) on $(uname -m)"
info "Mingle folder: $REPO"
cd "$REPO"
# A zip download (rather than git clone) can lose the "executable" flag and add Apple's quarantine
# flag, which give "permission denied" or "cannot be opened" errors later. Put both right.
chmod +x "$REPO/mingle" "$REPO"/scripts/*.sh 2>/dev/null || true
xattr -dr com.apple.quarantine "$REPO" 2>/dev/null || true

bold "1. Homebrew"
if ! command -v brew >/dev/null 2>&1; then
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [[ -x "$b" ]] && eval "$("$b" shellenv)"; done
fi
if ! command -v brew >/dev/null 2>&1; then
  info "Installing Homebrew (it will ask for your password)…"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [[ -x "$b" ]] && eval "$("$b" shellenv)"; done
  BREW_BIN="$(command -v brew)"
  if ! grep -qs 'brew shellenv' "$HOME/.zprofile"; then
    echo "eval \"\$($BREW_BIN shellenv)\"" >> "$HOME/.zprofile"
  fi
fi
ok "Homebrew $(brew --version | head -1 | awk '{print $2}')"

bold "2. Node.js, git and cloudflared"
for pkg in node git cloudflared; do
  if brew list --formula "$pkg" >/dev/null 2>&1 || { [[ "$pkg" != node ]] && command -v "$pkg" >/dev/null 2>&1; }; then
    ok "$pkg already installed"
  else
    brew install "$pkg"
  fi
done
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if (( NODE_MAJOR < 20 )); then echo "Node $NODE_MAJOR is too old; run: brew upgrade node"; exit 1; fi
ok "Node $(node -v), cloudflared $(cloudflared --version 2>/dev/null | awk '{print $3}')"

bold "3. Docker"
if command -v docker >/dev/null 2>&1; then
  ok "Docker CLI found ($(docker --version | awk '{print $3}' | tr -d ,))"
elif (( WANT_DOCKER )); then
  info "Installing Docker Desktop…"
  brew install --cask docker-desktop 2>/dev/null || brew install --cask docker
else
  info "Skipping Docker install (--no-docker). Make sure 'docker' works before running Mingle."
fi
if (( WANT_DOCKER )) && ! docker info >/dev/null 2>&1; then
  if [[ -d /Applications/Docker.app ]]; then
    info "Starting Docker Desktop. The first time, accept its terms in the window that opens…"
    open -a Docker
    for _ in $(seq 1 100); do docker info >/dev/null 2>&1 && break; sleep 3; done
  fi
fi
if docker info >/dev/null 2>&1; then ok "Docker is running"; else info "Docker is not running yet. Open Docker Desktop, then run: ./mingle doctor"; fi

if (( WANT_POWER )); then
  bold "4. Server power settings"
  info "Never sleep, wake for network access, and restart automatically after a power cut (sudo)…"
  sudo pmset -a sleep 0 disksleep 0 womp 1 autorestart 1
  sudo pmset -a displaysleep 10
  ok "Power settings applied"
fi

bold "Checking everything"
"$REPO/mingle" doctor || true

if (( WANT_TUNNEL )); then
  bold "Cloudflare tunnel"
  "$REPO/mingle" tunnel setup
fi

if (( WANT_SERVICE )); then
  bold "Start at login"
  if [[ -d /Applications/Docker.app ]]; then
    osascript -e 'tell application "System Events" to if not (exists login item "Docker") then make login item at end with properties {path:"/Applications/Docker.app", hidden:true}' >/dev/null 2>&1 \
      && ok "Docker Desktop opens at login" \
      || info "Turn on Docker Desktop > Settings > General > Start Docker Desktop when you sign in"
  fi
  "$REPO/mingle" service install
  info "For a Mac mini with no one logged in: System Settings > Users & Groups > Automatically log in as… (needs FileVault off)."
fi

bold "Next steps"
cat <<TXT
  First go to the Mingle folder (the ./mingle commands only work from there):
    cd "$REPO"

  Then:
  ./mingle up                 start Mingle (internet by default; --lan or --localhost to narrow it)
  ./mingle tunnel setup       give it an https address on your domain via Cloudflare Zero Trust
  ./mingle service install    start it automatically at login
  Then open http://localhost:3000 in your browser.
  Guides: docs/MAC_SETUP.md, docs/SELF_HOSTING.md and docs/CLOUDFLARE.md
TXT
