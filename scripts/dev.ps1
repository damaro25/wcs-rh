# Starts WCS-RH locally on Windows: database, dependencies, migrations, demo data, API and web interface.
#   powershell -ExecutionPolicy Bypass -File scripts\dev.ps1             first run and every day after
#   powershell -ExecutionPolicy Bypass -File scripts\dev.ps1 -NoDocker   use a PostgreSQL 16 already running
param([switch]$NoDocker)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Green }
function Fail($text) { Write-Host "Erreur : $text" -ForegroundColor Red; exit 1 }
function Run($command) {
  Invoke-Expression $command
  if ($LASTEXITCODE -ne 0) { Fail "échec de : $command" }
}

Step 'Vérification des outils'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js 22 est requis (https://nodejs.org).' }
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt 22) { Fail "Node.js 22 ou plus est requis (version actuelle : $(node -v))." }
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  corepack enable
  if ($LASTEXITCODE -ne 0) { Fail 'pnpm est requis : lancez « corepack enable » en administrateur (ou npm i -g pnpm@10).' }
}

Step "Fichier de configuration de l'API"
Run 'node scripts/dev-env.mjs'

if (-not $NoDocker) {
  Step 'Base de données PostgreSQL (Docker)'
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Fail 'Docker Desktop est requis, ou relancez avec -NoDocker et votre propre PostgreSQL 16.' }
  Run 'docker compose -f docker-compose.dev.yml up -d --wait postgres'
}

Step 'Installation des dépendances'
Run 'pnpm install --frozen-lockfile'

Step 'Préparation'
Run 'pnpm --filter @wcs-rh/shared build'
Run 'pnpm db:migrate'

Step 'Données de démonstration (ignorées si la base en contient déjà)'
Run 'pnpm db:seed'

Step 'Démarrage : interface sur http://localhost:5173 (identifiant drh, mot de passe Simandou-2026). Ctrl+C pour arrêter.'
pnpm dev
