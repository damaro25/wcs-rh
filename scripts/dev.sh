#!/usr/bin/env bash
# Starts WCS-RH locally: database, dependencies, migrations, demo data, API and web interface.
#   ./scripts/dev.sh             first run and every day after
#   ./scripts/dev.sh --no-docker use a PostgreSQL 16 already running (DATABASE_URL in apps/api/.env)
set -euo pipefail
cd "$(dirname "$0")/.."

USE_DOCKER=1
for arg in "$@"; do
  case "$arg" in
    --no-docker) USE_DOCKER=0 ;;
    -h | --help) sed -n '2,5p' "$0"; exit 0 ;;
    *) echo "Option inconnue : $arg" >&2; exit 1 ;;
  esac
done

step() { printf '\n\033[1;32m==> %s\033[0m\n' "$1"; }
fail() { printf '\033[1;31mErreur : %s\033[0m\n' "$1" >&2; exit 1; }

step "Vérification des outils"
command -v node >/dev/null || fail "Node.js 22 est requis (https://nodejs.org)."
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || fail "Node.js 22 ou plus est requis (version actuelle : $(node -v))."
if ! command -v pnpm >/dev/null; then
  corepack enable >/dev/null 2>&1 || fail "pnpm est requis : lancez « corepack enable » (ou npm i -g pnpm@10)."
fi

step "Fichier de configuration de l'API"
node scripts/dev-env.mjs

if [ "$USE_DOCKER" = 1 ]; then
  step "Base de données PostgreSQL (Docker)"
  command -v docker >/dev/null || fail "Docker est requis, ou relancez avec --no-docker et votre propre PostgreSQL 16."
  docker compose -f docker-compose.dev.yml up -d --wait postgres
fi

step "Installation des dépendances"
pnpm install --frozen-lockfile

step "Préparation"
pnpm --filter @wcs-rh/shared build
pnpm db:migrate

step "Données de démonstration (ignorées si la base en contient déjà)"
pnpm db:seed

step "Démarrage : interface sur http://localhost:5173 (identifiant drh, mot de passe Simandou-2026). Ctrl+C pour arrêter."
exec pnpm dev
