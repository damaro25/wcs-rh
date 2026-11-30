# ADR 0006 : Application de bureau hors ligne

Statut : accepté (2026-11-30)

## Décision

- Electron réutilise l'interface web ; l'interface n'a aucun accès système ni aux jetons : tout passe
  par un pont (IPC) dont chaque appel est revalidé par le processus principal.
- Base locale SQLite chiffrée (SQLCipher, clé aléatoire de 256 bits protégée par Windows).
- Les modifications hors ligne sont écrites dans une file d'opérations (`outbox`) identifiée par UUID v7,
  rejouée de façon idempotente à la reconnexion.
- Conflits : fusion champ par champ ; les champs sensibles (salaire, statut, contrat) ne sont jamais
  fusionnés automatiquement et vont à un arbitrage humain ; le site propriétaire du dossier fait foi.
- Un indicateur toujours visible montre l'état : synchronisé, opérations en attente, hors ligne.
- Étape 3 : base, file, indicateur et session sécurisée. L'envoi et la réception des opérations
  arrivent au sprint 1, avec leurs tests de conflits.

## Conséquences

- La perte du poste n'expose pas les données (base chiffrée, clé liée au compte Windows).
- La réinstallation de Windows rend la base locale illisible : elle est alors resynchronisée depuis le serveur.
