# Brenz mobile

Expo / React Native app (iOS + Android). Talks **directly** to your runners (your Mac, a home server, a VM) over Tailscale or any reachable URL. No Brenz account, no central server.

Forked from [T3 Code](https://github.com/pingdotgg/t3code)'s mobile app (MIT): theme, layouts and the on-device voice module come from there; T3's Effect RPC contracts and client runtime are replaced by `@brenz/protocol` + `@brenz/client` (the same ones the desktop app uses). See `THIRD_PARTY_NOTICES.md`.

## What it does

- **Pair a runner**: scan the QR code from `brenz pair` / `brenz serve`, open a `brenz://pair?…` link, paste it, or type address + token. The app checks the connection before saving. Tokens live in the iOS Keychain / Android Keystore.
- **Threads across all runners** in one list: waiting for approval first, then working, then newest.
- **Thread view** with the live stream (assistant text, tool calls, results), catch-up after reconnects (per-thread `seq`).
- **Prompt**: send, stop the agent, access mode per prompt (Ask first / Auto-edit / Full access).
- **Approvals**: Allow, Always in thread, Decline, right above the composer.
- **Dictation**: on-device speech-to-text (iOS 26+ Apple SpeechAnalyzer, Android 12+ Google on-device). Audio never leaves the phone. Without it the mic button is hidden (the keyboard's dictation still works).
- **New thread**: pick runner, project, agent (Claude Code / Codex), worktree or project folder.

## Run it

Uses native modules (voice, camera), so it needs a **development build**, not Expo Go.

```bash
bun install                      # in the repo root
cd apps/mobile

# iPhone (needs a Mac with Xcode and an Apple ID / developer account)
bunx expo run:ios --device       # builds the dev client and installs it on the plugged-in iPhone
bun run dev                      # Metro; the dev client connects to it

# Android
bunx expo run:android
```

Or build in the cloud with EAS: `bunx eas build --profile development -p ios` (needs an Expo account and Apple developer account).

The UI also renders in a browser for quick checks (`bun run web`), without voice and camera.

## Connecting to a runner

On the runner: `brenz serve --host 0.0.0.0` (or the Docker image), then `brenz pair` prints a link + QR code. Phone and runner must reach each other, easiest via [Tailscale](https://tailscale.com) on both.

## Not done yet

- **Push notifications** ("agent finished", "needs approval") while the app is closed. A direct phone→runner connection can't wake the app; it needs APNs/FCM: the runner (or a tiny relay) must send pushes with the Expo push token the phone registers at pairing. Needs an Apple developer account and a push key.
- Diff view, terminal, attachments, markdown syntax highlighting (T3 has native modules for these that we can pull in later).
- Pairing with the desktop app's built-in runner: it listens on 127.0.0.1 only, so it needs an "allow phone access" switch that listens on the Tailscale IP with a token and shows the QR.

## Checks

```bash
bun run lint        # tsc
bun run test        # registry, pairing, approval flow against a real runner over WebSocket
bunx expo export --platform ios --platform android   # Metro bundles
```
