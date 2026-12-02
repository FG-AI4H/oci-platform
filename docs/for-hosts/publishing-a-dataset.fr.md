# Publier un jeu de données

> Version française. Le vocabulaire suit le [glossaire](../i18n/glossary-fr.md), encore en relecture. English version, which also covers pasting a Croissant manifest by hand: [publishing-a-dataset.md](./publishing-a-dataset.md).

Une **fiche de jeu de données** décrit des données dans le catalogue : ce qu’elles contiennent, d’où elles viennent, ce qui leur a été fait, comment les étiquettes ont été produites, et à quelles conditions on peut les utiliser. Elle peut exister **sans aucun fichier** : les examens restent dans votre établissement, et la fiche dit qu’ils existent et à quelles conditions on peut y accéder.

Il y a deux temps : créer un **brouillon**, puis publier une **version**, par exemple 1.0.0. Une version publiée ne se modifie plus ; pour corriger, on publie la version suivante.

Il faut un compte d’hôte (groupe `host`). Sans lui, le bouton « Nouveau jeu de données » n’apparaît pas et la plateforme répond « Seuls les hôtes peuvent créer des jeux de données. »

## 1. Créer le brouillon

Cliquez sur « Catalogue » en haut de la page, puis sur « Nouveau jeu de données ».

<!-- capture: formulaire « Nouveau jeu de données » rempli, visibilité « Privé » cochée -->

- « Slug (identifiant d’URL) » : minuscules, chiffres et tirets, de 3 à 80 caractères, par exemple _tdm-cerebral-urgences_. Il devient l’adresse de la fiche et **ne pourra plus être renommé**. Si la plateforme répond « déjà pris », ajoutez une lettre ou un chiffre.
- « Nom » : le titre affiché dans le catalogue.
- « Description », facultative ici : du texte brut, le Markdown n’est pas interprété.
- « Visibilité initiale » : « Privé » (vous et les administrateurs ; les comptes en lecture seule des autorités de régulation voient aussi la fiche), « Restreint » (visible après approbation d’une demande d’accès) ou « Public » (listé dans le catalogue et indexable par les moteurs de recherche). Pour un exercice, choisissez « Privé ».

Cliquez sur « Créer le brouillon ». La page « Publier une nouvelle version » s’ouvre. Plus tard, vous la retrouvez depuis la page du jeu de données, avec le bouton « Publier la première version », puis « Publier une nouvelle version ».

## 2. Décrire la version avec l’assistant

L’onglet « Assistant » est ouvert par défaut. (« J’ai déjà un manifeste » sert à coller un manifeste Croissant existant : voir la version anglaise.) L’assistant compte sept étapes, listées sur le côté. « Suivant : », suivi du nom de l’étape, vérifie l’étape en cours avant d’avancer ; « Retour » revient en arrière sans rien perdre. Les champs marqués « obligatoire » doivent être remplis.

1. **« Identification »** : « Nom du jeu de données » et « Description » (à saisir à nouveau, obligatoires ici), « Licence » (une adresse SPDX ou le nom de la licence), « Page d’accueil » (la page de référence du jeu de données ; pour des examens restés chez vous, la page publique de votre service ou du projet), « Version », « Date de publication ». **La version proposée est 0.1.1 : remplacez-la par 1.0.0** pour une première version.
2. **« Créateurs »** : au moins une personne ou une organisation (« Ajouter un créateur »).
3. **« Contexte biomédical »**, facultatif : « Modalité d’imagerie », « Région anatomique », « Maladie / pathologie » (séparées par des virgules) et « Niveau d’anonymisation ».
4. **« Provenance »** : quatre questions, détaillées ci-dessous.
5. **« Utilisation des données »** : les conditions d’accès, ci-dessous.
6. **« Distributions »** : les fichiers de la version. **Si les examens restent chez vous, n’ajoutez rien.** Sinon, « Ajouter une distribution » par fichier, avec son « URL du contenu ».
7. **« Vérifier et publier »** : le résumé, puis « Publier la version ».

### La provenance

L’étape pose quatre questions, et les réponses entrent dans la fiche elle-même :

- « D’où viennent les données ? » : l’« Organisation source », les « Sites sources » avec leur pays, et, s’il s’agit d’un extrait d’un autre jeu de données, l’« IRI du jeu de données amont » ;
- « Qu’est-ce qui leur a été fait ? » : l’activité de collecte avec ses dates, la « Période, en toutes lettres », l’« Appareil d’acquisition » (jamais un numéro de série) et la « Dé-identification » ;
- « Sous quelle autorité ? » : l’« Approbation éthique (IRB) ». Dans « Portée », dites si elle couvre l’évaluation de modèles d’IA tiers : c’est la première question que pose chaque hôte de données ;
- « Comment la vérité terrain a-t-elle été produite ? » : « Version du protocole », « Échelle des étiquettes », « Évaluateurs par élément », « Qualification des évaluateurs », « Arbitrage », « Mesure de l’accord inter-évaluateurs » et sa « Valeur ». Une campagne de lecture sur la plateforme fournit exactement ces éléments : voir [Lire des images et suivre l’accord entre lecteurs](../for-annotators/reading-images.fr.md).

Chaque bloc porte un marqueur « Obligatoire », « Recommandé » ou « Facultatif ». Il dépend du **niveau d’accès** du jeu de données, affiché en haut de la page (« Niveau d’accès ») ; un nouveau jeu de données est en « Accès libre ». La vérification sous l’étape indique ce qui manque, par exemple « 1 élément recommandé manquant ». Comme elle le dit : « Vous pouvez continuer ; la plateforme signale les mêmes éléments au moment de la publication. »

### Les conditions d’accès

Les conditions s’expriment en termes **DUO** (Data Use Ontology du GA4GH), lisibles par une machine. Leurs libellés sont en anglais.

- « Autorisations (une seule) » : par exemple **HMB**, _Health, medical or biomedical research_ (libellé en anglais), ou **GRU**, _General research use_ (libellé en anglais).
- « Restrictions », puis « Modificateurs », s’il y a lieu : par exemple **NCU**, _Non-commercial use only_, ou **IRB**, _Ethics approval required_ (libellés en anglais).

Un jeu de données « Privé » ou « Restreint » doit déclarer **au moins un terme** : sinon l’assistant affiche « Au moins un terme DUO est obligatoire » et la publication est refusée. Le [guide des termes DUO](./duo-terms-guide.md) (en anglais) aide à les choisir.

## 3. Publier

À l’étape « Vérifier et publier », l’encadré « Prêt à publier ? » résume la version : « Termes DUO », « Distributions » (0 pour une fiche sans fichiers) et « Provenance », soit « complète pour » le niveau d’accès, soit le nombre d’éléments manquants. « Afficher le JSON-LD généré » montre la fiche telle qu’elle sera enregistrée.

Cliquez sur « Publier la version ». La plateforme valide la fiche (Croissant, RAI, BIOCroissant et le profil de provenance bio-prov). Si elle la refuse, « Échec de la validation du manifeste » s’affiche avec les champs en cause : corrigez et publiez de nouveau.

<!-- capture: page du jeu de données après publication, badge « publié » et version v1.0.0 -->

La page du jeu de données s’ouvre, avec le badge « publié » et la version dans l’« Historique des versions ». Chaque version publiée est immuable.

## Avec des fichiers

Pour héberger des fichiers sur la plateforme, publiez d’abord une version, puis utilisez la carte « Téléverser des fichiers » de la page de publication. Chaque fichier téléversé reçoit une adresse à mettre dans « URL du contenu » à la version suivante. Voir [Uploading files](./uploading-files.md) (en anglais). Pour un échantillon d’examens prêté par un établissement, nos conditions sont dans [Fournir un échantillon d’examens](./providing-an-exam-sample.fr.md).
