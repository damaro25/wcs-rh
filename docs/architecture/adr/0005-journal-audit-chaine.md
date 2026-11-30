# ADR 0005 : Journal d'audit en ajout seul, chaîné

Statut : accepté (2026-11-30)

## Décision

- Table `audit.audit_log` : un déclencheur PostgreSQL refuse toute modification, suppression ou vidage.
- Chaque ligne contient l'empreinte SHA-256 de la précédente ; un verrou consultatif sérialise les écritures.
- Les secrets (mots de passe, jetons) sont masqués avant écriture.
- Sont tracés : connexions, échecs, refus d'accès, créations et modifications, lectures de données sensibles.
- L'écran « Journal d'audit » permet de vérifier l'intégrité de la chaîne.

## Conséquences

- Une altération directe en base est détectable. Un administrateur de base peut toujours désactiver le
  déclencheur : l'accès superutilisateur PostgreSQL doit rester limité et lui-même journalisé.
