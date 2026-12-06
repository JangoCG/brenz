# Remote runners

A **runner** is a computer that runs Brenz threads. Your Mac is one ("This Mac"). A
remote runner (home server, VM, cloud box) keeps threads going while your laptop is
closed, and your phone can talk to it directly. There is no Brenz account and no
central server: each device connects straight to the runner, protected by a token.

## 1. Start a runner

Pick one.

**Install script** (Linux with systemd, or macOS without the service):

```sh
curl -fsSL https://brenz.app/install.sh | sh
```

It installs the `brenz` binary, git and the Claude Code CLI (Codex too if npm is
there), creates a `brenz` systemd service running as you, and prints a pairing link
and QR code. If Tailscale is up, the runner listens only on your tailnet.
The service runs `brenz launch`, which keeps the runner up to date (see Updates below).
Options: `BRENZ_VERSION`, `BRENZ_CHANNEL=nightly`, `BRENZ_AUTO_UPDATE=off`, `BRENZ_HOST`,
`BRENZ_PORT`, `BRENZ_NO_SERVICE=1`, `BRENZ_NO_AGENTS=1` (see the top of the script).

**Docker** (git, Claude Code and Codex included; one volume keeps repos, worktrees,
the event log, the token and the CLI logins):

```sh
docker run -d --name brenz --restart unless-stopped \
  -p 4773:4773 -v brenz:/home/brenz \
  -e BRENZ_NAME=homebox -e BRENZ_PUBLIC_URL=homebox.tail1234.ts.net \
  ghcr.io/jangocg/brenz-runner
docker logs brenz        # pairing link + QR
```

Inside a container the runner can't see the host's Tailscale name, so set
`BRENZ_PUBLIC_URL` to the address your devices use. Or let the container join your
tailnet on its own with [compose.tailscale.yaml](../apps/server/deploy/compose.tailscale.yaml):

```sh
TS_AUTHKEY=tskey-auth-… docker compose -f apps/server/deploy/compose.yaml \
  -f apps/server/deploy/compose.tailscale.yaml up -d
```

**From source**: `bun apps/server/src/bin.ts serve --host 0.0.0.0`.

## 2. Sign in the agents (your own subscriptions)

Agents run with your own Claude / ChatGPT plan, on the runner. Do this once:

| | Install script | Docker |
|---|---|---|
| Claude (Pro/Max) | `brenz login claude` | `docker exec -it brenz brenz login claude` |
| Codex (ChatGPT) | `brenz login codex` | `docker exec -it brenz brenz login codex` |

- `brenz login claude` runs `claude setup-token`: open the link it prints in any
  browser, sign in, paste the token back. It is saved in the runner's `runner.json`
  (mode 600) and passed to Claude Code as `CLAUDE_CODE_OAUTH_TOKEN`. A running
  runner picks it up without a restart. Already have a token? `brenz login claude sk-ant-oat…`.
- `brenz login codex` runs `codex login --device-auth`: enter the code it shows at
  the URL it shows. Codex keeps the login in `~/.codex`.
- API keys work too: set `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` in the service or container env.

If the installer added a `brenz` user (when run as plain root), prefix commands with
`sudo -iu brenz`. `brenz doctor` shows what is installed and signed in.

## 3. Pair your devices

`brenz serve` prints (and `brenz pair` prints again):

```
brenz://pair?url=ws%3A%2F%2Fhomebox.tail1234.ts.net%3A4773%2Fws&token=…&name=homebox
```

- **Desktop**: *Connect runner* in the sidebar, paste the link, *Connect*. The app
  checks address and token before saving. Clicking a `brenz://` link opens the same
  dialog, filled in.
- **Phone**: scan the QR code.

The address in the link is, in order: `--public-url` / `BRENZ_PUBLIC_URL`, the
machine's Tailscale name, its LAN IP. `brenz pair --rotate` makes a new token (restart
the runner; paired devices must pair again).

### Phone ↔ This Mac (no extra runner needed)

The desktop app's own runner (*This Mac*) only listens on `127.0.0.1` by default.
To use it from the phone: sidebar → *Connect phone* → *Allow phone and other devices*,
then scan the QR code with the Brenz app.

- **Tailscale** (recommended): the app binds only to this Mac's tailnet IP and
  advertises its MagicDNS name, so the phone reaches it from anywhere on your tailnet.
  The Mac app of Tailscale is found even when `tailscale` isn't on PATH.
- **Home network**: binds only to the Wi-Fi/Ethernet IP. Anyone on that network can
  try to connect, so the token is the only lock; the dialog warns about it.

It never binds `0.0.0.0`. Port 4773 (next free one if taken, remembered). The token and
the setting live in `runner.json` (0600) in the app's data folder, so the phone stays
paired across restarts. *Reset pairing* makes a new token and drops every paired
device. The phone only reaches the Mac while it is awake.

## 4. Put repositories on the runner

Projects are folders on the runner. Clone them there, e.g.
`docker exec -it brenz git clone git@github.com:you/app.git code/app`, then in the
app: *Add project* on that runner with the path (`/home/brenz/code/app`). For private
repos, give the runner an SSH key (`docker exec -it brenz ssh-keygen -t ed25519`) and
add it to GitHub as a deploy key or to your account.

## Security

The token is the only lock. Plain `ws://` is not encrypted, so keep runners on
Tailscale (or a private network). Don't expose port 4773 to the internet. If you
must, put it behind a TLS reverse proxy and use the `wss://` address as the public URL.
`GET /healthz` answers without a token and reveals nothing else.

## Updates

The systemd service runs `brenz launch`, a small supervisor that never updates itself. It runs
`~/.brenz/runtime/<version>/brenz serve` and swaps that binary on update:

```sh
brenz update --check          # is there a newer version?
brenz update                  # install it now (stable, or nightly if you run a nightly)
brenz update --channel nightly
```

With `BRENZ_AUTO_UPDATE=stable` (the install script's default) or `nightly`, the launcher checks
every 6 hours and installs new versions itself. Every update:

1. downloads the binary and checks its sha256 against the release,
2. snapshots the event store (`~/.brenz/server`) to `~/.brenz/snapshots/<update id>`,
3. starts the new version as a trial: it loads the store and answers `/healthz`, but turns
   clients away,
4. commits it once healthy (clients reconnect), or within 60s stops it, restores the snapshot
   and starts the old version again.

`GET /healthz` shows the running version and how the last update ended (`update.status`:
`committed`, `rolled_back` or `refused`). Docker runners update by pulling a new image
(`:latest` for stable, `:nightly`); `brenz update` says so inside a container.

## Releases

See [releases.md](releases.md): nightly and stable channels, the runner binaries the install
script downloads, the `ghcr.io/jangocg/brenz-runner` image, and the update feed.
