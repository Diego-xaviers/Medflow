#!/usr/bin/env bash
# Dump diário do Postgres, mantém 14 dias. Copie os arquivos para fora da VPS.
set -euo pipefail
cd /opt/diop
source .env
mkdir -p /opt/backups
docker compose exec -T db pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" | gzip > "/opt/backups/diop-$(date +%F).sql.gz"
find /opt/backups -name 'diop-*.sql.gz' -mtime +14 -delete
