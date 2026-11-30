# Architecture

Le dossier d'architecture complet (contexte, conteneurs, modèle de données, synchronisation, sécurité)
est le livrable de l'Étape 2 : https://claude.ai/artifact/3k42721RbpLU3K3ZDmPPkd

Les décisions structurantes sont résumées ici sous forme d'ADR (une décision par fichier, jamais
réécrite : une nouvelle décision remplace l'ancienne par un nouveau fichier).

| ADR                                                 | Décision                                                                                  |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [0001](adr/0001-monorepo-typescript.md)             | Monorepo TypeScript unique (pnpm + Turborepo)                                             |
| [0002](adr/0002-nestjs-prisma-postgresql.md)        | NestJS + Prisma + PostgreSQL 16                                                           |
| [0003](adr/0003-authentification-jetons.md)         | Jetons d'accès courts et jetons de renouvellement opaques                                 |
| [0004](adr/0004-perimetre-par-role-et-site.md)      | Permissions par rôle et périmètre par site, contrôlés par l'API                           |
| [0005](adr/0005-journal-audit-chaine.md)            | Journal d'audit en ajout seul, chaîné par empreintes                                      |
| [0006](adr/0006-bureau-hors-ligne.md)               | Application de bureau hors ligne : base locale chiffrée et file d'opérations              |
| [0007](adr/0007-synchronisation-dossier-employe.md) | Synchronisation du dossier employé : envoi, réception, conflits, connexion hors ligne     |
| [0008](adr/0008-contrats-modeles-regles.md)         | Contrats : modèles Word, PDF par Gotenberg, fichiers chiffrés en base, règles versionnées |
