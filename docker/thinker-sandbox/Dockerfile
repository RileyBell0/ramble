# The sandbox: the image a run's containers are made from (`src/container/container.ts`). It holds Bun and a few ordinary
# tools for the shell; the harness's code is NOT in it: the tools' child is bundled and mounted read-only at each start,
# so the image need not be built again when the code changes.
#
#   docker build -t harness-thinker-sandbox:bun-1.4.5 docker/thinker-sandbox
#
# The base image is pinned to a Bun version, which the image's tag names.
# `tzdata` is named because a container is given the run's time zone as its `TZ`, and without the zone files that is
# quietly UTC.
FROM oven/bun:1.4.5-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends bash ca-certificates curl git ripgrep procps python3 sudo tzdata \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /tmp
