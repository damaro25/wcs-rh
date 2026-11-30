# ADR 0008 : Contrats, modèles Word et règles versionnées (module 2)

Statut : proposé (2026-11-30)

## Contexte

La RH rédige les contrats (CDI, CDD, journalier) et leurs avenants à partir de modèles Word, suit les
fins de période d'essai et de contrat, et doit respecter des limites légales (nombre de renouvellements
de CDD, durée totale, durée d'essai) qui ne sont pas encore confirmées par le service juridique.

## Décision

**Modèles Word.** Un modèle est un fichier `.docx` ordinaire avec des champs `{{employee.lastName}}`.
Le serveur refuse à l'import un champ inconnu ou une balise mal formée, et garde chaque version : on
publie une version (l'ancienne est retirée), les contrats déjà produits ne changent pas. Une section
`{{#contract.trialMonths}}…{{/contract.trialMonths}}` ne s'imprime que si le champ a une valeur.
Un champ vide ailleurs bloque la génération et le message nomme les champs à compléter.

**PDF.** Converti par Gotenberg (LibreOffice en conteneur, `GOTENBERG_URL`). S'il est absent ou en
panne, le Word est quand même produit et le PDF peut être demandé plus tard.

**Stockage des fichiers.** Word, PDF et copies signées sont chiffrés (mêmes clés que les données
sensibles) dans la table `stored_file` de PostgreSQL, pas dans un stockage objet (MinIO) : un seul
service à sauvegarder et à restaurer pour l'équipe locale. Limite de 15 Mo par fichier ; le type réel
est vérifié sur les premiers octets.

**Règles versionnées.** Chaque domaine (CDD, essai, journalier) a des versions datées (`validFrom`),
`PLACEHOLDER` tant que le juridique n'a pas validé, `VALIDATED` ensuite (droit `rule:approve`). Un
contrat est contrôlé avec la version en vigueur à sa date de début ; avant la première version, c'est
la première qui s'applique. Une règle enfreinte bloque l'enregistrement, sauf dérogation motivée par
une personne ayant `contract.rule:override` ; la dérogation est journalisée.

**Cycle de vie.** Brouillon → généré → envoyé à la signature → signé (copie scannée jointe), ou annulé.
La signature met à jour la population et le salaire du dossier si c'est le dernier contrat signé.
Les échéances (fin d'essai, fin de contrat) sont closes par une décision : confirmer, prolonger
l'essai, mettre fin, renouveler, passer en CDI, ne pas renouveler. Renouveler ou passer en CDI crée le
brouillon du contrat suivant ; si ce brouillon est annulé, l'échéance réapparaît.

## Conséquences

- Les modèles et règles livrés sont des exemples à faire valider par le juridique de WCS.
- La base grossit avec les fichiers (quelques centaines de Ko par contrat) : sauvegarde à surveiller.
- Sans Gotenberg, pas de PDF ni d'aperçu PDF ; le reste fonctionne.
- Les contrats ne sont pas disponibles hors ligne dans l'application de bureau (lecture et actions en
  ligne seulement).
