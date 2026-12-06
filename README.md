# Brenz

Open-source, local-first agent orchestrator. Run coding agents (Claude Code and Codex) in parallel threads, each in its own git worktree, on your Mac or on any machine you own. No account, no central server. Working name.

## Concepts

- **Runner**: a computer that runs Brenz threads. Your Mac is one ("This Mac", embedded in the desktop app). Any other box (home server, VM) becomes one with `brenz serve`. Threads on a remote runner keep going while your laptop is closed; the app catches up when it reconnects.
- **Project**: a repository folder on a runner.
- **Thread**: one conversation with an agent, working in its own git worktree + branch (`brenz/<id>`).
- **Agent**: what does the work, picked per thread. `claude` (the official Claude Code CLI with your own login), `codex` (the official Codex CLI via `codex app-server`, with your ChatGPT login or API key) or `demo` (scripted, for trying things out).
- **Access mode**: *Supervised* (default) asks before the agent runs a command or changes a file, *Auto-accept edits* only asks for commands, *Full access* never asks.
- **Changes**: each thread's diff against the commit it started from, with Commit and Open PR (pushes the branch; uses `gh` if installed, otherwise opens GitHub's compare page).

Reach remote runners over Tailscale or any URL; each is protected by a token.

## Layout

```
apps/
  desktop/    Electron + React app (UI based on T3 Code), embeds the local runner
  server/     the runner: engine, agents, event log, WebSocket server, `brenz serve` CLI
  web/        landing page (Astro)
packages/
  protocol/   client <-> runner contract (Zod): entities, events, commands, wire frames
  client/     transport-agnostic client: WebSocket / in-process channels, sync + reconnect
```

### How sync works

Every change to a thread is an event with a per-thread `seq` (append-only log, think `thread_events` table). The sidebar is a second, small stream with its own global `seq`. A client loads a snapshot, then subscribes "after seq"; after a reconnect it asks for everything after the last seq it saw, so nothing is lost or applied twice. Commands (`thread.sendMessage`, `thread.interrupt`, …) are the only way to change state. The same JSON frames go over a WebSocket or an in-process loopback, so the transport can change without touching the UI.

## Getting started

Needs [Bun](https://bun.sh) and, for real agent runs, the [Claude Code CLI](https://docs.claude.com/en/docs/claude-code) signed in once (`claude`) and/or the [Codex CLI](https://github.com/openai/codex) (`npm i -g @openai/codex`, then `codex login`).

```sh
bun install
cd apps/desktop
bun run dev          # Electron app with the embedded runner
bun run dev:web      # same UI in a browser, with an in-page demo runner
```

A remote runner on another machine (Linux server, VM), see [docs/remote-runner.md](docs/remote-runner.md):

```sh
curl -fsSL https://brenz.app/install.sh | sh                                  # binary + systemd service
docker run -d -p 4773:4773 -v brenz:/home/brenz ghcr.io/jangocg/brenz-runner  # or Docker
bun apps/server/src/bin.ts serve --host 0.0.0.0                               # or from source
```

It prints a pairing link (`brenz://pair?…`) and a QR code. In the app: **Connect runner**, paste the link. Sign the agents in on the runner with `brenz login claude` / `brenz login codex`.

```sh
bun run test         # all workspaces via turbo
bun run lint         # typecheck
cd apps/desktop && bun run dist:mac   # .dmg (on a Mac)
```

Data lives in `~/.brenz` (headless) or the app's user data folder (desktop); worktrees in `~/.brenz/worktrees`.

## History: Fizzy

An earlier plan used a central Rails server based on 37signals' [Fizzy](https://github.com/basecamp/fizzy) (imported as `apps/api` via `git subtree --squash` from Fizzy `main` at `b46f0fc`, 4 Dec 2026). It was removed when Brenz became local-first. If a hosted "Brenz Cloud" ever needs it, re-add with `git subtree add --prefix=apps/api https://github.com/basecamp/fizzy.git b46f0fc --squash` (Fizzy is under the O'Saasy license).

## License

The license for Brenz's own code is not decided yet. `apps/desktop` contains code adapted from T3 Code (MIT), see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
