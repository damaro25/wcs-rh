# ADR 0007 : Synchronisation du dossier employé (module 1)

Statut : accepté (2026-12-01)

## Contexte

Les sites (Mine, Rail, Port, Camp) perdent souvent le réseau. Les agents RH doivent pouvoir consulter
et mettre à jour les dossiers employés sans connexion, sans risque d'écraser une décision du siège.

## Décision

**Données envoyées au poste.** Sites, départements, postes et dossiers employés du périmètre de la
personne connectée (son ou ses sites). Le salaire et le numéro de pièce d'identité ne quittent jamais
le serveur. La base locale ne garde que la version serveur ; les saisies hors ligne restent dans la
file (`outbox`) et sont superposées à la lecture. Une saisie refusée disparaît donc d'elle-même.

**Envoi (push).** Les opérations partent dans l'ordre de saisie, par lots de 200, chacune avec un
identifiant UUID v7 : le serveur les enregistre, un renvoi ne produit aucun doublon. Chaque champ porte
la valeur saisie et la valeur lue avant modification (`base`) :

| Cas                                                              | Résultat                                      |
| ---------------------------------------------------------------- | --------------------------------------------- |
| Le serveur a encore la valeur `base`                             | appliqué                                      |
| Champ ordinaire modifié des deux côtés                           | la saisie la plus récente gagne (horloge HLC) |
| Champ sensible (site, population, statut) modifié des deux côtés | valeur serveur gardée, conflit à arbitrer     |
| Droit insuffisant, référence invalide, hors périmètre            | refusé, motif traduit montré à l'agent        |

Un changement d'affectation hors ligne est un mouvement daté avec son motif, comme en ligne.

**Réception (pull).** Curseur sur le numéro de version global (`row_version`), pages de 500, puis
manifeste des dossiers autorisés : un dossier muté hors du site est retiré du poste.

**Arbitrage.** Les conflits apparaissent dans l'écran « Conflits » (RH de site pour son site, DRH et
super-administrateur pour tous). Appliquer la saisie hors ligne crée le mouvement avec sa date d'effet
et son motif d'origine. Tout est journalisé (SYNC_CONFLICT, SYNC_REJECTED, SYNC_CONFLICT_RESOLVED).

**Connexion hors ligne.** Après une connexion en ligne, le profil et un vérificateur scrypt du mot de
passe (jamais le mot de passe) sont gardés dans la base chiffrée. La connexion sans réseau est permise
pendant `offlineLoginDays` jours [À CONFIRMER, 14 par défaut, 0 la désactive] et 5 essais.

**Ce qui demande le réseau.** Sortie, archivage, modification en masse, export Excel, situation à une
date, saisie du salaire ou de la pièce d'identité d'un dossier existant, arbitrage des conflits.

## Conséquences

- Une modification en ligne dont la réponse est perdue n'est jamais remise en file : l'agent la refait,
  et le serveur détecte qu'elle est déjà faite.
- Un autre agent qui se connecte sur le même poste ne voit pas le périmètre du précédent : la copie
  locale est vidée ; les saisies en attente du précédent partent à sa prochaine connexion.
- Une saisie hors ligne sur un dossier muté entre-temps vers un autre site est refusée (hors périmètre).
- Le contrôle des doublons hors ligne ne voit que les dossiers du poste : le serveur refait le contrôle
  complet à l'envoi.
