# Havora Configurator als Container (ADR 0031, Image havora-configurator/web):
# die statische Seite aus diesem Repo hinter Caddy (Basis havora-proxy/caddy,
# gebaut, gescannt und signiert in freehold-images). Gebaut wird im
# Container debian:trixie mit nodejs aus Debian; vendor/ enthält alles
# Weitere, der Bau braucht außer apt kein Netz.
#   podman build -t havora-configurator/web .
#   podman run -d -p 80:8080 -p 443:8443 -e CONFIGURATOR_DOMAIN=config.example.org \
#     -e ACME_EMAIL=it@example.org -v havora-configurator-data:/data havora-configurator/web
ARG BASE=registry.havora-it.de/havora-proxy/caddy:2.11

FROM --platform=$BUILDPLATFORM docker.io/library/debian:trixie AS build
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY . .
RUN node tools/build.js && node tools/vectors.js && node tools/lint.js

FROM $BASE
COPY --from=build /src/dist/ /srv/configurator/
COPY deploy/Caddyfile /etc/caddy/Caddyfile
ENV CONFIGURATOR_DOMAIN=localhost
EXPOSE 8080 8443
LABEL org.opencontainers.image.title="havora-configurator/web" \
      org.opencontainers.image.description="Havora Configurator: statische Seite, die eine geprüfte Antwortdatei havora.yaml für Havora Workspace erzeugt, hinter Caddy mit Let's Encrypt (HTTP-01)" \
      org.opencontainers.image.source="https://code.bashclub.org/freehold-office/freehold-configurator" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later AND MIT AND ISC AND BSD-3-Clause AND OFL-1.1"
