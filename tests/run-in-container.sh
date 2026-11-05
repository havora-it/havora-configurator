#!/bin/sh
# tests/ci.sh in einem frischen Container debian:$SUITE (Standard trixie).
set -eu
SUITE=${SUITE:-trixie}
cd "$(dirname "$0")/.."
exec podman run --rm -v "$PWD:/src:ro,Z" "docker.io/library/debian:$SUITE" sh /src/tests/ci.sh /src
