# ADR 0003 : Jetons d'accès courts et renouvellement opaque

Statut : accepté (2026-11-30)

## Décision

- Jeton d'accès JWT de 15 minutes, gardé en mémoire (jamais dans le stockage du navigateur).
- Jeton de renouvellement aléatoire, seule son empreinte SHA-256 est stockée ; rotation à chaque usage
  et détection de réutilisation (toute la famille de jetons est révoquée).
- Navigateur : cookie HttpOnly limité à `/api/v1/auth`. Bureau : jeton chiffré par Windows (DPAPI).
- Mots de passe Argon2id ; blocage 15 minutes après 5 échecs ; changement obligatoire du mot de passe provisoire.
- Le compte est relu en base à chaque requête : une désactivation ou un changement de rôle prend effet immédiatement.
- SSO : prévu en option (OIDC) si WCS dispose d'un annuaire [À CONFIRMER].

## Conséquences

- Une session volée sur un poste expire vite ; une réutilisation de jeton est détectée et tracée.
