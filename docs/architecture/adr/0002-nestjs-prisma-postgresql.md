# ADR 0002 : NestJS, Prisma et PostgreSQL 16

Statut : accepté (2026-11-30)

## Décision

- API NestJS sur Fastify : structure en modules imposée, injection de dépendances, OpenAPI généré.
- Prisma pour l'accès aux données et les migrations versionnées (`apps/api/prisma/migrations`).
- PostgreSQL 16, schémas `app` (données), `audit` (journal) et `bi` (vues de reporting à venir).
- Ce que Prisma n'exprime pas (contraintes CHECK, déclencheurs, index trigrammes) est écrit en SQL à la
  fin de la migration ; la CI vérifie que schéma et migrations restent alignés.

## Conséquences

- Une migration publiée n'est jamais modifiée : toute évolution passe par une nouvelle migration.
- Les migrations s'appliquent automatiquement au démarrage du conteneur API.
