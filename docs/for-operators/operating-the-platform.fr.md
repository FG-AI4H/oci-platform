# Administrer la plateforme

> Version française. Le vocabulaire suit le [glossaire](../i18n/glossary-fr.md), encore en relecture. Ce guide résume ; le détail est dans les guides en anglais cités à chaque section.

L’administrateur crée les comptes, attribue les rôles, décide des images DICOM retenues, lit la piste d’audit et prépare la plateforme avant une séance. Il faut un compte du groupe `admin`. Cliquez sur « Administration » en haut de la page : la page **Admin** (libellé en anglais) regroupe les outils.

**Les pages d’administration sont en anglais.** Leurs libellés sont cités tels quels, en gras.

## Créer les comptes

L’application web n’a pas de bouton pour créer un compte. Pour un groupe de personnes, on utilise le script `pnpm provision-users`, depuis un poste qui a le dépôt installé et une session AWS de l’environnement ([détail](./admin-user-management.md#creating-many-accounts-at-once)).

1. Préparez la liste, un fichier CSV **hors du dépôt** : `email,given_name,family_name,groups`, une ligne par personne, plusieurs groupes séparés par `;`. Un tableur réglé en français qui sépare les colonnes par `;` convient aussi.
2. Vérifiez-la sans rien créer : `pnpm provision-users <liste.csv> --dry-run`. Toute erreur est signalée avec son numéro de ligne, et rien n’est créé.
3. Créez les comptes : `pnpm provision-users <liste.csv> --user-pool-id <pool>`. Chaque personne reçoit une invitation en anglais et en français. Pour remettre les mots de passe sur papier, ajoutez `--suppress-mail --credentials-out <fichier hors de tout dépôt git>`, imprimez la feuille, puis supprimez le fichier.

**Les mots de passe temporaires expirent après 3 jours.** Créez les comptes au plus tôt trois jours avant la première connexion. Pour un retardataire ou un oubli : `pnpm provision-users --reset-password <adresse> --user-pool-id <pool> --credentials-out <fichier>`. Relancer la commande de création ne crée que ce qui manque.

## Attribuer et retirer les rôles

**User & group management** (libellé en anglais), puis :

1. tapez le début du nom d’utilisateur, ou de l’adresse (avec un `@`), dans la recherche ;
2. cliquez sur la personne ;
3. sous **Group membership** (libellé en anglais), cochez ou décochez le groupe, puis **Apply** (libellé en anglais) **sur la même ligne** : chaque groupe a son propre bouton ;
4. la modification apparaît sous **Recent group changes** (libellé en anglais).

Le rôle prend effet à la prochaine connexion : demandez à la personne de cliquer sur « Se déconnecter », puis de se reconnecter. Vous ne pouvez pas retirer votre propre groupe `admin`. Il n’y a pas de suppression de compte : retirez ses groupes.

| Rôle dans l’interface               | Groupe                  | Ce qu’il ouvre                                                              |
| ----------------------------------- | ----------------------- | --------------------------------------------------------------------------- |
| Hôte                                | `host`                  | « Nouveau jeu de données », publication, « Demandes reçues »                |
| Responsable de campagne             | `campaign-manager`      | Lancer une campagne, accord entre lecteurs, export                          |
| Superviseur de la lecture           | `task-supervisor`       | Avancement, accord et export d’une campagne, en lecture seule               |
| Lecteur                             | `annotator`             | La file de lecture d’une campagne en cours                                  |
| Arbitre                             | `arbitration-annotator` | Les images sur lesquelles les lecteurs divergent                            |
| Relecteur des méthodes d’évaluation | `evaluation-reviewer`   | « Revues » : versions de méthode et fiches de modèle à publier              |
| Autorité de régulation              | `regulator`             | « Piste d’audit » (avec pseudonymes), synthèses des preuves, fiches privées |
| Participant                         | `participant`           | Compte de base : catalogue, modèles, évaluation                             |
| Administrateur                      | `admin`                 | Tout ; à attribuer avec parcimonie                                          |

**Un arbitre n’a aucun autre groupe de lecture** : avec `annotator` en plus, il ne reçoit que des lectures. Liste complète : [admin-user-management.md](./admin-user-management.md#the-role-catalogue).

## Décider des images DICOM retenues

À l’arrivée, la plateforme lit l’en-tête de chaque fichier DICOM, jamais les pixels. Un fichier dont l’en-tête contient ce que la dé-identification retire d’habitude est **retenu** : seuls son hôte et les administrateurs le voient. Aucune tâche de lecture ne peut être créée sur une série qui contient une image retenue.

1. **Held images** (libellé en anglais) liste les jeux de données concernés ; **Review** (libellé en anglais) en ouvre un. Depuis la page du jeu de données, le lien « Examiner les constats » mène au même endroit.
2. Sous **Findings to decide** (libellé en anglais), chaque ligne est une valeur trouvée, avec le nombre d’images et de séries. **La valeur peut identifier un patient** : elle vous est montrée et n’est enregistrée nulle part. Ne la recopiez jamais.
3. Un constat est un avertissement, pas un verdict : un code d’étude ou une date décalée sont attendus. Pour un constat sur l’image elle-même (texte incrusté), ouvrez le jeu de données et regardez les images.
4. Cochez ce qui n’identifie personne, écrivez dans **Reason** (libellé en anglais, 10 caractères au moins) pourquoi, sans répéter de valeur, puis **Accept the selected findings** (libellé en anglais).

Une image n’est libérée que lorsque **tous** ses constats sont acceptés. Accepter une valeur vaut aussi pour les fichiers téléversés plus tard dans ce jeu de données ; accepter un constat sur le fichier entier ne vaut que pour les images retenues aujourd’hui. **Une décision ne s’annule pas** sur cet écran. Détail : [reviewing-held-dicom-images.md](./reviewing-held-dicom-images.md).

## Lire la piste d’audit et vérifier la chaîne

**Audit trail** (libellé en anglais) ; un compte d’autorité de régulation y arrive par « Piste d’audit ». Les événements les plus récents d’abord, 50 par page.

- Filtres : **Event** (libellé en anglais), par exemple `evaluation` ou `annotation.campaign.exported` ; **From (UTC)** et **Until (UTC)** (libellés en anglais), en temps universel ; puis **Apply filters** (libellé en anglais). Un clic sur l’objet d’un événement affiche toute son histoire.
- **Verify chain** (libellé en anglais) recalcule chaque empreinte depuis le premier événement. **Intact** (libellé en anglais) : les événements enregistrés n’ont pas changé depuis ; cela ne dit pas qu’un résultat est juste. **Broken** (libellé en anglais) : **c’est un incident**. Ne réparez rien, notez le numéro de séquence et l’heure, et faites remonter.
- **Download CSV** et **Download JSON** (libellés en anglais) exportent les événements filtrés. Chaque export est lui-même consigné.

L’administrateur voit qui a agi ; une autorité de régulation voit un pseudonyme (`ps-…`), le même pour la même personne partout. Détail : [reading-the-audit-trail.md](./reading-the-audit-trail.md).

## Avant une séance : jeu de démonstration, remise à zéro, contrôle

- **Le jeu de démonstration.** Le profil `radiology-workshop` crée le jeu de données, la tâche d’évaluation, la campagne de lecture et deux fiches de modèle de l’exercice, à chaque déploiement de l’environnement qui l’active. Il ne crée ni les comptes ni la méthode d’évaluation. Voir [demo-seed.md](./demo-seed.md#the-radiology-workshop-profile).
- **La remise à zéro** efface ce que les participants ont produit **sur ces objets** : soumissions à la tâche, lectures et arbitrages de la campagne, qui revient à « prête ». Elle garde les comptes, les fichiers, les fiches de modèle et la piste d’audit. Elle se lance d’abord à blanc, puis pour de bon avec la confirmation, sur `dev` ou une installation locale uniquement. Elle ne touche pas à la revue de la méthode d’évaluation : pour refaire cet exercice, déclarez une nouvelle version de la méthode ([Relire une méthode d’évaluation](../for-governance/reviewing-an-evaluation-method.fr.md#une-nouvelle-version-rouvre-la-revue)). Voir [demo-seed.md, Reset](./demo-seed.md#reset).
- **Le contrôle** : `scripts/workshop-smoke.sh` parcourt le chemin d’un participant (connexion, catalogue, un fichier, la tâche, une vérification de format qui n’enregistre rien). Lancez-le avant chaque journée, **sans `--scored`** : cette option dépense une soumission notée et ajoute une ligne aux résultats publics. Code de sortie `0` : rien n’a échoué ; `1` : une étape a échoué, ne commencez pas sans en connaître la cause.
- **Le bandeau de maintenance** : **Platform settings** (libellé en anglais), à éteindre avant l’arrivée des participants ([admin-platform-settings.md](./admin-platform-settings.md)).
