#!/usr/bin/env bash
# Roda na VPS: atualiza o código e reconstrói o app sem derrubar o banco.
set -euo pipefail
cd /opt/diop
git pull --ff-only
docker compose up -d --build app
docker image prune -f
