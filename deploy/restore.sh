#!/usr/bin/env bash
# Restaure une sauvegarde : REMPLACE toutes les données actuelles. Usage : bash deploy/restore.sh chemin/vers/pharmaloc-AAAA-MM-JJ-HHMM.archive.gz
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
FILE="${1:?Indiquez le fichier de sauvegarde à restaurer}"
[ -f "$FILE" ] || { echo "Fichier introuvable : $FILE" >&2; exit 1; }
read -r -p "Cela REMPLACE toutes les données actuelles par celles de $FILE. Tapez OUI pour continuer : " ok
[ "$ok" = "OUI" ] || { echo "Annulé."; exit 1; }
docker compose exec -T mongo mongorestore --username "$MONGO_USER" --password "$MONGO_PASSWORD" \
  --authenticationDatabase admin --archive --gzip --drop < "$FILE"
echo "Restauration terminée."
