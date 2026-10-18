#!/usr/bin/env bash
# Sauvegarde de la base MongoDB (compressée) et rotation sur 14 jours. Usage : bash deploy/backup.sh
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a

DEST="${BACKUP_DIR:-$HOME/sauvegardes-pharmaloc}"
mkdir -p "$DEST"; chmod 700 "$DEST"
FILE="$DEST/pharmaloc-$(date +%F-%H%M).archive.gz"

docker compose exec -T mongo mongodump --username "$MONGO_USER" --password "$MONGO_PASSWORD" \
  --authenticationDatabase admin --db pharmaloc --archive --gzip > "$FILE"
chmod 600 "$FILE"
find "$DEST" -name 'pharmaloc-*.archive.gz' -mtime +14 -delete
echo "Sauvegarde : $FILE ($(du -h "$FILE" | cut -f1))"
