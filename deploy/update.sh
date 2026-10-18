#!/usr/bin/env bash
# Met à jour le site : récupère le dernier code, reconstruit, redémarre, vérifie la version. Usage : bash deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a

git pull --ff-only
export GIT_COMMIT="$(git rev-parse HEAD)"
docker compose build
docker compose up -d

echo "Attente de l'API..."
for i in $(seq 1 40); do
  if out="$(curl -fsS "https://${DOMAIN}/api/health" 2>/dev/null)"; then
    echo "OK : $out"
    echo "Commit attendu : $(git rev-parse --short HEAD)"
    exit 0
  fi
  sleep 3
done
echo "L'API ne répond pas : docker compose logs --tail=80 api caddy" >&2
exit 1
