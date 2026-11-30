# ADR 0001 : Monorepo TypeScript unique

Statut : accepté (2026-11-30)

## Contexte

Trois applications (API, web, bureau) partagent les mêmes règles : rôles, permissions, validations,
traductions. L'équipe informatique locale qui maintiendra le système est réduite.

## Décision

Un seul dépôt, un seul langage (TypeScript), géré par pnpm (espaces de travail) et Turborepo.
Le package `packages/shared` contient tout ce qui doit être identique côté serveur et côté interface.

## Conséquences

- Une règle modifiée une fois s'applique partout ; la CI vérifie l'ensemble à chaque changement.
- Une seule chaîne d'outils à apprendre.
- Le package partagé ne doit dépendre d'aucune application (ni Node, ni navigateur).
