#!/bin/sh
# Brenz runner installer: turns a Linux server (or a Mac) into a Brenz runner.
#
#   curl -fsSL https://brenz.app/install.sh | sh
#
# What it does:
#   1. installs the `brenz` binary to /usr/local/bin (or ~/.local/bin without sudo)
#   2. installs the Claude Code CLI if it is missing (official installer), and Codex if npm is there
#   3. on Linux with systemd: installs and starts a `brenz` service running as you, under the update
#      launcher (`brenz launch`): new releases install themselves and roll back if they fail to start
#   4. prints the pairing link + QR code for the desktop and phone apps
#
# Settings (env vars):
#   BRENZ_VERSION=v0.1.0      a release tag instead of the latest
#   BRENZ_CHANNEL=nightly     install the newest nightly instead of the newest stable release
#   BRENZ_AUTO_UPDATE=off     don't install updates automatically (default: the channel installed)
#   BRENZ_BINARY=/path/brenz  install this file instead of downloading
#   BRENZ_HOST=0.0.0.0        address to listen on (default: Tailscale IP if Tailscale is up, else 0.0.0.0)
#   BRENZ_PORT=4773
#   BRENZ_NO_SERVICE=1        only install the binary
#   BRENZ_NO_AGENTS=1         don't install claude / codex
set -eu

REPO="${BRENZ_REPO:-jangocg/brenz}"
PORT="${BRENZ_PORT:-4773}"

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mwarning:\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# --- who runs the runner -----------------------------------------------------
# The service runs as the person installing it (agents refuse to skip permission
# prompts as root, and their logins live in that person's home folder).
if [ "$(id -u)" -eq 0 ]; then
  RUN_USER="${SUDO_USER:-}"
  if [ -z "$RUN_USER" ] || [ "$RUN_USER" = root ]; then
    RUN_USER=brenz
    if ! id brenz >/dev/null 2>&1; then
      say "Creating user 'brenz' to run the runner"
      useradd --create-home --shell /bin/bash brenz
    fi
  fi
  SUDO=""
else
  RUN_USER="$(id -un)"
  if have sudo; then SUDO="sudo"; else SUDO=""; fi
fi
RUN_HOME="$(getent passwd "$RUN_USER" 2>/dev/null | cut -d: -f6 || true)"
[ -n "$RUN_HOME" ] || RUN_HOME="$HOME"
# Run a shell snippet as the runner's user.
as_user() {
  if [ "$(id -un)" = "$RUN_USER" ]; then sh -c "$1"
  elif have sudo; then sudo -u "$RUN_USER" -H sh -c "$1"
  else su - "$RUN_USER" -s /bin/sh -c "$1"
  fi
}

LOGIN_PREFIX=""
[ "$(id -un)" = "$RUN_USER" ] || LOGIN_PREFIX="sudo -iu $RUN_USER "

# --- 1. the brenz binary ------------------------------------------------------
os="$(uname -s | tr '[:upper:]' '[:lower:]')"
case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) die "Unsupported CPU: $(uname -m)" ;;
esac
case "$os" in linux | darwin) ;; *) die "Unsupported OS: $os (Linux and macOS only)" ;; esac

if [ -n "$SUDO" ] || [ "$(id -u)" -eq 0 ]; then BIN_DIR=/usr/local/bin; else BIN_DIR="$HOME/.local/bin"; fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

if [ -n "${BRENZ_BINARY:-}" ]; then
  cp "$BRENZ_BINARY" "$tmp/brenz"
else
  if [ -n "${BRENZ_VERSION:-}" ]; then
    url="https://github.com/$REPO/releases/download/$BRENZ_VERSION/brenz-$os-$arch"
  elif [ "${BRENZ_CHANNEL:-stable}" = nightly ]; then
    # The update feed names the newest nightly (see docs/releases.md).
    url="$(curl -fsSL "https://github.com/$REPO/releases/download/update-feed/runner-nightly.json" | grep -o "\"url\": *\"[^\"]*brenz-$os-$arch\"" | sed 's/.*"\(http[^"]*\)"/\1/')"
    [ -n "$url" ] || die "No nightly runner for $os-$arch in the update feed."
  else
    url="https://github.com/$REPO/releases/latest/download/brenz-$os-$arch"
  fi
  say "Downloading $url"
  curl -fsSL "$url" -o "$tmp/brenz" || die "Download failed. Is there a release for $os-$arch?"
fi
chmod +x "$tmp/brenz"
mkdir -p "$BIN_DIR" 2>/dev/null || ${SUDO} mkdir -p "$BIN_DIR"
if [ -w "$BIN_DIR" ]; then mv "$tmp/brenz" "$BIN_DIR/brenz"; else ${SUDO} mv "$tmp/brenz" "$BIN_DIR/brenz"; fi
say "Installed $BIN_DIR/brenz"

# --- 2. git and the agent CLIs -----------------------------------------------
if ! have git; then
  say "Installing git"
  if have apt-get; then ${SUDO} apt-get update -qq && ${SUDO} apt-get install -y -qq git || true
  elif have dnf; then ${SUDO} dnf install -y -q git || true
  fi
  have git || warn "git is missing. Install it, the runner needs it for worktrees."
fi

if [ -z "${BRENZ_NO_AGENTS:-}" ]; then
  if ! as_user 'command -v claude || test -x "$HOME/.local/bin/claude"' >/dev/null 2>&1; then
    say "Installing Claude Code (official installer)"
    as_user 'curl -fsSL https://claude.ai/install.sh | bash' || warn "Claude Code install failed, see https://docs.claude.com/en/docs/claude-code"
  fi
  if ! as_user 'command -v codex' >/dev/null 2>&1; then
    if have npm; then
      say "Installing Codex CLI"
      ${SUDO} npm install -g @openai/codex >/dev/null 2>&1 || warn "Codex install failed (optional): npm install -g @openai/codex"
    else
      say "Skipping Codex (optional, needs npm): npm install -g @openai/codex"
    fi
  fi
fi

# --- 3. service ---------------------------------------------------------------
HOST="${BRENZ_HOST:-}"
if [ -z "$HOST" ]; then
  if have tailscale && tailscale ip -4 >/dev/null 2>&1; then
    HOST="$(tailscale ip -4 | head -n1)"
    say "Tailscale is up: listening only on the tailnet ($HOST)"
  else
    HOST=0.0.0.0
  fi
fi

if [ -z "${BRENZ_NO_SERVICE:-}" ] && [ "$os" = linux ] && have systemctl && [ -d /run/systemd/system ]; then
  say "Installing systemd service 'brenz' (runs as $RUN_USER)"
  unit="$tmp/brenz.service"
  cat >"$unit" <<UNIT
[Unit]
Description=Brenz runner
Documentation=https://github.com/$REPO
Wants=network-online.target tailscaled.service
After=network-online.target tailscaled.service

[Service]
User=$RUN_USER
WorkingDirectory=$RUN_HOME
Environment=HOME=$RUN_HOME
Environment=PATH=$RUN_HOME/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=BRENZ_AUTO_UPDATE=${BRENZ_AUTO_UPDATE:-${BRENZ_CHANNEL:-stable}}
# The launcher keeps versions in ~/.brenz/runtime and swaps them on update (brenz update).
ExecStart=$BIN_DIR/brenz launch --host $HOST --port $PORT
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
  ${SUDO} mv "$unit" /etc/systemd/system/brenz.service
  ${SUDO} chmod 644 /etc/systemd/system/brenz.service
  ${SUDO} systemctl daemon-reload
  ${SUDO} systemctl enable --now brenz >/dev/null 2>&1 || ${SUDO} systemctl restart brenz
  ${SUDO} systemctl restart brenz
  i=0
  have curl || sleep 3
  until ! have curl || curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 || curl -fsS "http://$HOST:$PORT/healthz" >/dev/null 2>&1; do
    i=$((i + 1))
    [ "$i" -lt 20 ] || { warn "The runner did not come up. Logs: journalctl -u brenz -e"; break; }
    sleep 0.5
  done
  as_user "'$BIN_DIR/brenz' pair --host '$HOST' --port '$PORT'" || true
  cat <<DONE

Brenz runner is running (systemd service 'brenz', logs: journalctl -u brenz -f).

Next: sign in the agents with your own subscriptions
  ${LOGIN_PREFIX}brenz login claude     # Claude Pro/Max
  ${LOGIN_PREFIX}brenz login codex      # ChatGPT (optional)

Show the pairing link again: ${LOGIN_PREFIX}brenz pair
Update now (otherwise updates install themselves): ${LOGIN_PREFIX}brenz update
DONE
  [ "$HOST" != 0.0.0.0 ] || warn "Listening on all interfaces. On a public server, use Tailscale (https://tailscale.com/download) or a firewall: traffic is not encrypted without it."
else
  cat <<DONE

Installed. Start the runner with:
  ${LOGIN_PREFIX}brenz serve --host $HOST
then sign in the agents with: ${LOGIN_PREFIX}brenz login claude (and optionally: ${LOGIN_PREFIX}brenz login codex)
DONE
fi
case ":$PATH:" in *":$BIN_DIR:"*) ;; *) warn "$BIN_DIR is not on your PATH. Add it: export PATH=\"$BIN_DIR:\$PATH\"" ;; esac
