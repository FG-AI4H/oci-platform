# Lire des images et suivre l’accord entre lecteurs

> Version française. Le vocabulaire suit le [glossaire](../i18n/glossary-fr.md), encore en relecture. In English, the same steps are in [working-on-tasks.md](./working-on-tasks.md).

Une **campagne de lecture** fait lire chaque image par plusieurs lecteurs, indépendamment. Quand leurs réponses diffèrent, un arbitre tranche et justifie sa décision. Le responsable de la campagne suit l’avancement, lit l’accord entre lecteurs et exporte les réponses.

Ce guide décrit la lecture d’une image à la fois, par exemple une radiographie thoracique de face. Pour un examen entier, comme un scanner, lisez aussi [Lire une série de scanner](./reading-a-ct-series.fr.md) : la visionneuse change, la file, la réponse et l’arbitrage restent les mêmes.

| Rôle                      | Groupe du compte        | Ce qu’il fait                                              |
| ------------------------- | ----------------------- | ---------------------------------------------------------- |
| Lecteur                   | `annotator`             | Lit les images de la file et répond                        |
| Arbitre                   | `arbitration-annotator` | Tranche les images sur lesquelles les lecteurs divergent   |
| Responsable de campagne   | `campaign-manager`      | Lance et termine la campagne, suit l’accord, exporte       |
| Superviseur de la lecture | `task-supervisor`       | Suit l’avancement et l’accord, exporte, sans rien modifier |

Un arbitre ne doit avoir **aucun autre groupe de lecture** : un compte à la fois `annotator` et `arbitration-annotator` ne reçoit que des lectures. Utilisez **Chrome, Edge ou Safari** ; Firefox n’a pas été testé.

## Lecteur : ouvrir la file

1. Cliquez sur « Annotation » en haut de la page. La liste des campagnes s’affiche en anglais : cliquez sur le nom de la campagne.
2. Sur la page de la campagne, cliquez sur « Ouvrir la file d’attente ». Ce bouton n’apparaît que lorsque la campagne est « en cours ».
3. Lisez les « Consignes » : le lien les ouvre dans un nouvel onglet, que vous pouvez garder à côté.
4. Appuyez sur « Commencer ». Rien ne vous est réservé avant : la plateforme vous donne alors la prochaine image qui vous attend. Vous ne choisissez pas l’image, et on ne vous redonne jamais une image que vous avez déjà lue.

Rien sur la page ne nomme le patient, le fichier ni le jeu de données, et vous ne voyez pas les réponses des autres lecteurs. C’est voulu : la lecture se fait à l’aveugle.

<!-- capture: page de lecture d’une radiographie, image à gauche, « Votre réponse » à droite -->

## Lecteur : régler l’image

| Pour                         | Bouton ou souris                                          | Clavier                                 |
| ---------------------------- | --------------------------------------------------------- | --------------------------------------- |
| Zoomer, dézoomer             | « Zoom avant (+) », « Zoom arrière (−) »                  | **+** et **−** (voir le clavier AZERTY) |
| Se déplacer après un zoom    | Faire glisser l’image                                     | Cliquez sur l’image, puis les flèches   |
| Revenir à l’image entière    | « Ajuster (F) »                                           | **F** (remet aussi tous les réglages)   |
| Inverser le noir et le blanc | « Inverser (I) »                                          | **I**                                   |
| Plus clair, plus sombre      | « Plus clair (B) », « Plus sombre (Maj+B) »               | **B**, **Maj+B**                        |
| Plus ou moins de contraste   | « Plus de contraste (C) », « Moins de contraste (Maj+C) » | **C**, **Maj+C**                        |

Les touches agissent partout sur la page, sauf pendant que vous écrivez un commentaire. Les réglages en cours s’affichent en bas à gauche de l’image.

## Lecteur : répondre

1. Choisissez votre réponse sous « Votre réponse » : cliquez dessus, ou appuyez sur le chiffre affiché à côté. « Non interprétable » (touche **0**) est réservé aux images qui ne peuvent pas être lues.
2. Si la campagne le permet, ajoutez un « Commentaire », par exemple pour dire une hésitation.
3. La première fois, cochez « J’ai lu les consignes en vigueur, version … ». La case reste cochée jusqu’à la fermeture de l’onglet, ou jusqu’à ce que le responsable publie de nouvelles consignes.
4. Appuyez sur « Valider (Entrée) », ou sur Entrée. Le bouton reste indisponible tant que l’image n’est pas affichée.

La page indique « Votre réponse a été enregistrée. » et « Commencer la tâche suivante » est déjà sélectionné : Entrée ouvre l’image suivante. Toute la lecture peut se faire au clavier. La page ne dit pas ce qu’est devenue l’image : cela révélerait si les autres lecteurs étaient d’accord avec vous.

**Une image illisible ?** Appuyez sur « Passer » : elle retourne dans la file pour quelqu’un d’autre et on vous en propose d’abord une autre. Passer ne signale rien : si l’image semble anormale, prévenez le responsable. **Une image laissée ouverte** sans réponse retourne dans la file après le délai de la campagne, indiqué dans les consignes.

### Le clavier AZERTY

La plateforme lit la **position** de la touche, pas le caractère : sur la rangée du haut d’un clavier français, **appuyez sur 1, 2 ou 0 sans Maj**, même si elle porte &, é ou à. Les chiffres du pavé numérique fonctionnent aussi.

Par conséquent, sur un clavier AZERTY de PC, la touche **−** de la rangée du haut (le 6) choisit une réponse et ne dézoome pas. Pour dézoomer, utilisez le **−** du pavé numérique ou le bouton « Zoom arrière (−) ». Pour zoomer, la touche **=** (ou **+**) à droite du **)**, ou le **+** du pavé numérique.

## Arbitre : trancher un désaccord

Quand les lecteurs d’une image n’ont pas tous donné la même réponse, l’image passe à l’étape « Arbitrage ». L’arbitre ouvre la file de la même façon (« Ouvrir la file d’attente », « Commencer ») et ne reçoit que des images qu’il n’a pas lues.

1. Sous « Réponses des lecteurs », lisez les réponses et leurs commentaires. Les noms ne sont jamais affichés, et l’ordre ne dit pas qui a lu en premier.
2. Choisissez la « Réponse retenue », au clic ou au chiffre, comme un lecteur.
3. Écrivez la « Justification », obligatoire : pourquoi cette réponse est retenue. Elle est enregistrée et exportée avec la réponse.
4. « Valider (Entrée) ». Recommencez jusqu’à « Aucune tâche ne vous attend pour le moment. »

## Responsable : lancer, suivre, exporter

Sur la page de la campagne :

- **Lancer.** Sous « Cycle de vie », « Lancer la campagne », écrivez un « Motif » (consigné dans le journal d’audit), puis « Confirmer : Lancer la campagne ». Le statut passe à « en cours » et les lecteurs reçoivent des images. « Terminer » clôt la campagne : plus aucune lecture, et ses chiffres ne bougent plus.
- **Suivre.** « Avancement » donne la part des tâches faites et les tâches restantes par jour. Le tableau « Tâches » donne pour chaque image l’« Étape » (« Lecture indépendante », « Arbitrage », « Terminées ») et le nombre de « Réponses ». Rechargez la page de temps en temps.
- **Lire l’accord.** La carte « Accord entre lecteurs » donne, dès que 10 tâches ont toutes leurs lectures indépendantes, le « Kappa de Fleiss » avec son « IC 95 % » et sa catégorie de Landis et Koch, les tâches « Envoyées en arbitrage », l’« Accord global », le kappa de Cohen « Entre paires de lecteurs » et les « Réponses par lecteur ». Seules les lectures indépendantes comptent, et « Non interprétable » compte comme une réponse. Les catégories sont une convention, pas une norme de qualité. Les lecteurs y figurent sous un identifiant pseudonyme propre à la campagne.
- **Exporter.** « Exporter les annotations », puis « CSV » ou « JSON ». Une ligne par réponse : la tâche, le lecteur (pseudonyme), l’étape, la réponse, le commentaire, la justification de l’arbitre et la réponse finale. Le CSV s’ouvre dans un tableur. **Chaque export est consigné dans la piste d’audit.**

<!-- capture: carte « Accord entre lecteurs » avec le kappa de Fleiss et l’IC 95 % -->

Ce que la campagne a produit (lecteurs par image, leur qualification, l’arbitrage, l’accord mesuré) se reporte dans la provenance d’un jeu de données, sous « Comment la vérité terrain a-t-elle été produite ? » : voir [Publier un jeu de données](../for-hosts/publishing-a-dataset.fr.md#la-provenance).

## En cas de problème

| La page indique                                    | Que faire                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| « File d’attente en pause »                        | La campagne n’est pas en cours. Le responsable appuie sur « Lancer la campagne ».                                  |
| « Il vous faut un rôle de lecture … »              | Il manque le groupe au compte. L’administrateur l’ajoute ; déconnectez-vous, puis reconnectez-vous.                |
| « Aucune tâche ne vous attend pour le moment. … »  | En fin de campagne, c’est normal : vous avez lu toutes les images encore ouvertes. Sinon, prévenez le responsable. |
| « L’image de cette tâche n’a pas pu être chargée » | Rechargez la page, puis, si besoin, « Passer ».                                                                    |
| « Pas encore assez de tâches. … »                  | Moins de 10 tâches ont toutes leurs lectures. Attendez.                                                            |
| La file de l’arbitre reste vide                    | Si « Envoyées en arbitrage » est au-dessus de zéro, le compte de l’arbitre a aussi `annotator` : à retirer.        |
