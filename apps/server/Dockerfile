# Brenz runner: `brenz serve` with git and the Claude Code + Codex CLIs.
#
#   docker build -f apps/server/Dockerfile -t brenz-runner .        (from the repo root)
#   docker run -d --name brenz -p 4773:4773 -v brenz:/home/brenz brenz-runner
#   docker logs brenz                                                (pairing link + QR)
#   docker exec -it brenz brenz login claude                         (your Claude subscription)
#
# Everything that must survive an update (repos, worktrees, event log, runner token,
# CLI logins in ~/.claude and ~/.codex) lives in the /home/brenz volume.

ARG BUN_VERSION=1.4.4
ARG NODE_VERSION=24

# Compiled on the build machine for the target CPU (no emulation needed for multi-arch images).
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION} AS build
ARG TARGETARCH
WORKDIR /src
# The lockfile covers every workspace, so their package.json files come along (.dockerignore keeps out the rest).
COPY package.json bun.lock ./
COPY apps ./apps
COPY packages ./packages
RUN bun install --frozen-lockfile --ignore-scripts
RUN bun build apps/server/src/bin.ts --compile --target=bun-linux-$([ "$TARGETARCH" = arm64 ] && echo arm64 || echo x64) --outfile /out/brenz

FROM node:${NODE_VERSION}-bookworm-slim
ARG CLAUDE_CODE_VERSION=latest
ARG CODEX_VERSION=latest
RUN apt-get update \
 && apt-get install -y --no-install-recommends git openssh-client ca-certificates curl ripgrep less procps \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} @openai/codex@${CODEX_VERSION} \
 && npm cache clean --force \
 && usermod --login brenz --move-home --home /home/brenz node \
 && groupmod --new-name brenz node
COPY --from=build /out/brenz /usr/local/bin/brenz

# Agents refuse to skip permission prompts as root, and should not need root anyway.
USER brenz
WORKDIR /home/brenz
ENV BRENZ_HOST=0.0.0.0 \
    BRENZ_PORT=4773 \
    BRENZ_DATA=/home/brenz/.brenz \
    BRENZ_IN_DOCKER=1 \
    DISABLE_AUTOUPDATER=1
RUN mkdir -p /home/brenz/.brenz /home/brenz/code \
 && git config --global init.defaultBranch main
VOLUME /home/brenz
EXPOSE 4773
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD curl -fsS http://127.0.0.1:4773/healthz || exit 1
ENTRYPOINT ["brenz"]
CMD ["serve"]
