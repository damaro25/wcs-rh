# ADR 0004 : Permissions par rôle et périmètre par site

Statut : accepté (2026-11-30)

## Décision

- Six rôles (super-administrateur, DRH, RH de site, manager, employé, auditeur) ; la matrice
  rôle → permissions est définie une seule fois dans `packages/shared/src/rbac`.
- Chaque rôle a un périmètre : aucun dossier, tous les sites, ses sites, son équipe, lui-même.
- L'API applique permission et périmètre à chaque requête ; l'interface ne fait que masquer.
- Un dossier hors périmètre répond « introuvable » (404) pour ne pas révéler son existence.
- Le super-administrateur gère comptes et paramètres mais ne lit pas les dossiers RH.

## Conséquences

- Un test d'intégration vérifie la matrice route × rôle complète : toute nouvelle route doit y figurer.
