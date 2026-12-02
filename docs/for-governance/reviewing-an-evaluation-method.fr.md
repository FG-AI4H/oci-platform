# Relire une méthode d’évaluation

> Version française. Le vocabulaire suit le [glossaire](../i18n/glossary-fr.md), encore en relecture. English version: [reviewing-an-evaluation-method.md](./reviewing-an-evaluation-method.md).

Chaque résultat d’évaluation est produit par une **version** d’une méthode d’évaluation. Pour un fichier de prédictions, c’est la méthode de référence de la plateforme, `oci-predictions-scoring`. Un résultat ne compte, et devient « publié », qu’une fois cette version **approuvée** par un relecteur des méthodes d’évaluation. Jusque-là, il est « provisoire ».

Il faut un compte du groupe `evaluation-reviewer` : le lien « Revues » apparaît alors en haut de la page. (Un administrateur trouve la même file sur la page **Admin**, carte **Review queue**, libellés en anglais.)

## Ce que la revue décide, et ce qu’elle ne décide pas

Une version comporte trois déclarations : le « Modèle de menace », le « Profil de divulgation » et l’« Enveloppe opérationnelle ». La décision porte sur elles, et elles sont figées dès l’ouverture de la revue : toute modification demande une nouvelle version.

Les **mesures** (« F1 macro », exactitude, sensibilité…), les **sous-groupes** et le **seuil d’adressage** ne font pas partie de la version : ils sont fixés par la tâche d’évaluation, et une même version note toutes les tâches de fichiers de prédictions de la plateforme. Les vérifier fait partie de la relecture, mais sur les pages de la tâche et des résultats (étape 2).

## 1. Trouver la version

Cliquez sur « Revues ». La page « Versions en attente de revue » a deux listes :

- « Déclarées : revue pas encore ouverte » ;
- « En cours de revue : en attente d’une décision ».

« Relire la version … » ouvre la page de la méthode sur cette version. Si vous avez déclaré la version, la ligne indique « Vous avez déclaré cette version : c’est un autre relecteur qui en décide. » et le bouton devient « Voir la version … ».

<!-- capture: page « Versions en attente de revue » avec une version déclarée -->

## 2. Ce qu’il faut vérifier

**Les déclarations**, sur la page de la méthode :

- « Modèle de menace » : le tableau « Adversaires » (« Partie », « Capacité », « Protégé »), les « Hypothèses » et ce qui est « Hors périmètre ». Une partie marquée « non » n’est pas protégée : est-ce dit clairement ?
- « Profil de divulgation » : l’« Ancre de confiance » (sur quoi la garantie repose), « Reproductible », et « Qui observe quoi ». Les étiquettes de référence ne doivent être visibles d’aucun développeur de modèle.
- « Enveloppe opérationnelle » : « Durée d’exécution maximale », « Mémoire maximale », « Contraintes sur le modèle », « Écart de fidélité ».

**Les mesures, les sous-groupes et les seuils**, sur la tâche (« Évaluation », puis la tâche) et sur un résultat :

- « À propos de cette tâche » : les « Classes », le « Seuil d’adressage » pour une tâche graduée, les « Sous-groupes » (par exemple le sexe et la tranche d’âge). Correspondent-ils à la question clinique ?
- « Résultats » et, sur un résultat, « Résultats par classe » et « Résultats par sous-groupe ». Un groupe de moins de 11 éléments doit apparaître « Non communiqué », une valeur trop fragile « Masqué ».
- Vous pouvez ouvrir la « Synthèse des preuves » de chaque résultat : voir [Lire une synthèse des preuves](./reading-an-evidence-summary.fr.md).

## 3. Décider

Sous la version, « Relire cette version ». Choisissez la « Décision », écrivez le texte, puis « Continuer ». Un récapitulatif montre ce qui sera « Publié avec la décision : » ; confirmez, ou « Revenir à la saisie ». Rien n’est enregistré avant la confirmation.

1. **« Ouvrir la revue »** (version déclarée) : fige les trois déclarations. La « Note (facultative) » est publiée si vous en écrivez une. Une revue ouverte ne peut pas être annulée. Confirmez avec « Ouvrir la revue de la version … ».
2. **« Approuver »** ou **« Rejeter »** (version en cours de revue), avec une « Justification » obligatoire d’au moins 10 caractères, **publiée pour tous** : le verdict, chaque constat et le raisonnement qui le rend vérifiable. Jamais de code d’exploitation, de valeurs de paramètres ni de données de patients. Confirmez avec « Approuver la version … » ou « Rejeter la version … ».

La page affiche « Enregistré : la version … est désormais approuvée. » (ou « rejetée »).

- **Approuver** : les résultats notés avec cette version passent de « provisoire » à « publié ». Personne n’a à soumettre de nouveau.
- **Rejeter** est définitif. Les résultats déjà produits sont retirés, et comme la plateforme note toujours avec la dernière version, **aucune nouvelle soumission notée n’est acceptée** tant qu’une nouvelle version n’est pas déclarée.
- « Retirer » met une version hors service ; « Rejeter après approbation » revient sur une approbation. Les deux retirent les résultats de la version, avec un motif publié.

## Pourquoi on ne relit pas une version qu’on a déclarée

La revue se fait à deux. La personne qui a enregistré la méthode, ou déclaré la version, ne peut pas en décider, même si elle est administrateur : sinon, une seule personne pourrait affirmer et approuver les mêmes garanties. La plateforme refuse alors avec « La plateforme a refusé cette décision. La revue se fait à deux : … ». Un administrateur qui déclare une version a donc besoin d’un autre relecteur pour l’approuver.

## « Provisoire » et « publié »

Sur la page de la tâche et sur celle d’un résultat, chaque résultat porte « provisoire » ou « publié ». Un résultat provisoire est noté et ses chiffres sont réels, mais la version qui l’a produit n’est pas encore approuvée : il est exclu des rapports publiés. La synthèse des preuves l’indique en tête : « Résultat provisoire » ou « Résultat publié ». L’approbation ne change aucun chiffre ; elle change le statut.

## Une nouvelle version rouvre la revue

Une nouvelle soumission est toujours notée avec la **dernière** version déclarée de la méthode. Quand l’auteur de la méthode, ou un administrateur, déclare une nouvelle version (« Déclarer une nouvelle version », puis « Déclarer cette version »), la page indique « La version … est déclarée. Elle attend maintenant un relecteur des méthodes d’évaluation. » Elle apparaît sous « Déclarées : revue pas encore ouverte », et chaque nouveau résultat est provisoire jusqu’à son approbation. Les résultats déjà notés gardent leur version et leur statut.

C’est ainsi qu’on refait l’exercice après une répétition : la remise à zéro du jeu de démonstration ne touche pas à la revue ; un administrateur déclare la version suivante avec les mêmes déclarations, et le relecteur reprend les étapes 1 à 3.

Les relecteurs publient aussi les fiches de modèle « Soumise pour relecture », avec « Publier » sur la page de la fiche, mais jamais une fiche déposée depuis leur propre compte : voir [Déclarer un modèle](../for-participants/declaring-a-model.fr.md#après-lenregistrement).
