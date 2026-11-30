# WCS-RH

Système d'information RH de la DRH de WCS : une application web (siège, DRH, managers) et une
application de bureau Windows qui fonctionne hors ligne sur les sites distants.

| Dossier             | Contenu                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| `apps/api`          | API REST NestJS + Prisma (PostgreSQL 16). Documentation OpenAPI sur `/api/v1/docs`.                   |
| `apps/web`          | Interface React + Mantine, en français, anglais et chinois.                                           |
| `apps/desktop`      | Application Electron : reprend l'interface web, ajoute la base locale chiffrée et la synchronisation. |
| `packages/shared`   | Rôles et permissions, schémas de validation, règles métier paramétrables, traductions.                |
| `infra`             | Dockerfiles, configuration Nginx (TLS), scripts de certificat et de sauvegarde.                       |
| `docs/architecture` | Décisions d'architecture (ADR).                                                                       |

## Démarrer en local (développeur)

Prérequis : Node.js 22 et Docker (Docker Desktop sous Windows). Une seule commande prépare tout
(configuration avec secrets générés, base PostgreSQL, dépendances, migrations, données de démonstration)
puis démarre l'API et l'interface sur http://localhost:5173 :

```bash
./scripts/dev.sh                                               # Linux, macOS, WSL
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1       # Windows
```

Sans Docker, ajoutez `--no-docker` (ou `-NoDocker`) et indiquez votre PostgreSQL 16 dans
`DATABASE_URL` de `apps/api/.env`. Les mêmes étapes, à la main :

```bash
pnpm install
cp apps/api/.env.example apps/api/.env      # puis générez les secrets indiqués dans le fichier
pnpm --filter @wcs-rh/shared build
pnpm db:migrate                             # applique les migrations
pnpm db:seed                                # données de démonstration (800 employés)
pnpm dev                                    # API sur :3000, interface sur http://localhost:5173
```

Comptes de démonstration (mot de passe `Simandou-2026`, données fictives, jamais en production) :

| Identifiant          | Rôle                           | Périmètre                                      |
| -------------------- | ------------------------------ | ---------------------------------------------- |
| `admin`              | Super-administrateur           | Comptes et paramètres, sans accès aux dossiers |
| `drh`                | DRH                            | Tous les sites                                 |
| `rh.mine`, `rh.port` | RH de site                     | Leur site                                      |
| `manager.mine`       | Manager (interface en chinois) | Son équipe                                     |
| `employe.mine`       | Employé                        | Son propre dossier                             |
| `auditeur`           | Auditeur                       | Lecture seule et journal d'audit               |

## Vérifications

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
# Tests d'intégration : base jetable dont le nom finit par _test (elle est vidée à chaque lancement)
TEST_DATABASE_URL=postgresql://wcs_rh:wcs_rh_dev@localhost:5432/wcs_rh_test pnpm test:integration
```

## Installer le serveur (Docker)

```bash
cp .env.docker.example .env                 # remplissez chaque secret (commandes openssl indiquées)
./infra/scripts/dev-certificate.sh rh.example.gn   # serveur de test ; en production : certificat fourni par la DSI
docker compose up -d --build
# Premier super-administrateur (une seule fois) :
docker compose exec -e ADMIN_LOGIN=admin.si -e ADMIN_PASSWORD='MotDePasseProvisoire1' api node dist/cli/create-admin.js
```

La pile démarre PostgreSQL, l'API (qui applique les migrations au démarrage), Nginx (interface web,
HTTPS, limitation de débit) et une sauvegarde quotidienne dans `./backups` (14 jours conservés).
**Copiez `./backups` hors du serveur** : une sauvegarde sur la même machine ne protège pas d'une panne de disque.

Les clés `DATA_ENCRYPTION_KEYS` et `DATA_HMAC_KEY` chiffrent les données sensibles (salaires, pièces
d'identité). **Leur perte rend ces données illisibles** : conservez-les dans un coffre, séparément des sauvegardes.

## Application de bureau

Le programme d'installation Windows est produit par la CI à chaque version (`git tag v0.1.0`).
La DSI dépose `config.json` dans `%APPDATA%/WCS-RH/` pour indiquer l'adresse du serveur (voir
`apps/desktop/README.md`), et publie les mises à jour dans `./updates` sur le serveur.

Hors ligne, l'agent consulte les dossiers de son site, les crée et les modifie ; tout part au serveur
dès que le réseau revient (voir [ADR 0007](docs/architecture/adr/0007-synchronisation-dossier-employe.md)).
Essai complet contre un serveur local de démonstration :

```bash
WCS_RH_E2E_URL=http://localhost:3000 pnpm --filter @wcs-rh/desktop test
```

## Contrats et documents

Les contrats sont produits en Word à partir des modèles publiés (écran « Modèles de contrat »).
Le PDF demande le service Gotenberg, inclus dans `docker compose up`. En local, lancez-le avec
`docker compose -f docker-compose.dev.yml --profile pdf up -d` et mettez
`GOTENBERG_URL=http://127.0.0.1:3100` dans `apps/api/.env` ; sans lui, seul le Word est produit.
La raison sociale imprimée sur les contrats vient de `COMPANY_LEGAL_NAME` [À CONFIRMER].
Voir [ADR 0008](docs/architecture/adr/0008-contrats-modeles-regles.md).

## Points [À CONFIRMER]

Tout ce qui dépend d'une décision de WCS reste paramétrable, jamais codé en dur :
règles légales (durées de CDD, périodes d'essai, congés, heures supplémentaires) dans les jeux de
règles, adresse du serveur et des mises à jour, certificat TLS, certificat de signature du logiciel.
