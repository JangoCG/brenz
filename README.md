# Brenz

Open-source, self-hostable agent orchestrator with per-thread sandbox VMs ("orbs"). Working name.

## Layout

```
apps/
  api/        Rails server, based on 37signals Fizzy (git subtree, see below)
  web/        Landing page (Astro, static), brenz.app
  desktop/    (later, Electron)
  mobile/     (later, Expo)
  runner/     (later, Bun, runs inside the orb VM)
packages/     shared TS packages (later: protocol, client, ui)
```

Root tooling: Bun workspaces + Turborepo. `apps/api` exposes `dev`, `lint`, `test` via a tiny `package.json`, so `bun run test` / `bun run lint` at the root also run the Rails suite and RuboCop.

## Getting started

```sh
bun install
cd apps/api && bin/setup     # Ruby version: see apps/api/.ruby-version
bun run test                 # all workspaces via turbo
bun run dev --filter=@brenz/web   # landing page on http://localhost:4321
```

## apps/api and upstream Fizzy

`apps/api` was imported from [basecamp/fizzy](https://github.com/basecamp/fizzy) `main` with `git subtree --squash`.
Upstream history is collapsed into one squash commit per import/pull; our own changes live as normal commits on top.

One-time setup after cloning:

```sh
git remote add fizzy https://github.com/basecamp/fizzy.git
```

Pull upstream changes:

```sh
git fetch fizzy main
git subtree pull --prefix=apps/api fizzy main --squash -m "Merge upstream Fizzy into apps/api"
```

Conflicts are resolved like a normal merge. Always use `--squash` (it must match how the subtree was added).

Why subtree (vs. alternatives):
- **git subtree** (chosen): code lives directly in this repo, clone/CI/Docker need nothing special, upstream pulls are a single command.
- **git submodule**: would only reference Fizzy; our changes would need a separate fork repo and every clone needs `--recursive`. Too much friction for code we will change heavily.
- **Separate GitHub fork**: clean upstream sync button, but does not fit a monorepo (`apps/api` would be its own repo).
- **One-time copy**: simplest, but loses the ability to merge upstream changes.

## License

`apps/api` contains code from Fizzy, licensed under the [O'Saasy License](apps/api/LICENSE.md) (© 37signals LLC).
The copyright notice must be kept, and the software may not be offered as a hosted/SaaS product whose primary value is Fizzy's own functionality.
The license for Brenz's own code is not decided yet.
