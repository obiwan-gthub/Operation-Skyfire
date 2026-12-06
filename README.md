# G-Force // Neon Flight

Jeu de combat aérien 3D solo, jouable dans un navigateur sur ordinateur et sur mobile. Le F-16 du joueur affronte des MiG-29 dans une arène rétrowave, avec missiles à guidage, tirs prédictifs, physiologie du pilote et vagues d'ennemis.

## Jouer

[Lancer la version publiée](https://obiwan-gthub.github.io/Operation-Skyfire/)

En local, un serveur HTTP est nécessaire pour charger les modules JavaScript :

```bash
npm run serve
```

Puis ouvrir <http://localhost:8000>. Aucun build n'est requis. Three.js et les polices sont chargés depuis un CDN ; une connexion Internet est donc nécessaire au premier chargement.

`flight.html` redirige vers la version actuelle. Le multijoueur est conservé dans le code historique mais son interface et son point d'entrée sont désactivés.

## Difficultés

| Mode | Ennemis | Comportement |
|---|---:|---|
| Facile | 3 à 8 avions | IA indulgente, projectiles lents, réparations entre les vagues |
| Difficile | 6 à 14 avions | Interception, esquives et tirs prédictifs |
| Hardcore | 26 à 40 avions | Escadrille massive, IA coordonnée, visée d'élite, aucune réparation entre les vagues |

Le choix, le son et les records de chaque niveau sont sauvegardés localement.

## Contrôles

### Ordinateur

| Action | Entrée |
|---|---|
| Tangage / roulis avec virage coordonné | Souris |
| Tirer un missile | Clic gauche |
| Gaz | `W` / `Z` et `S` |
| Lacet | `A` / `Q` et `D` |
| Tangage auxiliaire | `Espace` / `C` ou flèches haut/bas |
| Postcombustion | `Maj` |
| Contraction anti-G | `E` |
| Pause | `P` |
| Activer / couper le son | `M` |
| Libérer la souris | `Échap` |

Cliquer dans le canvas reprend la souris après `Échap`. Placer une cible dans le réticule pour la verrouiller avant de tirer.

### Mobile et tablette

- **Joystick gauche** : tangage et roulis.
- **Joystick droit** : gaz et lacet.
- **TIR**, **PC** et **ANTI-G** : missile, postcombustion et contraction anti-G.
- Boutons dédiés pour la pause et le son.

Le jeu se joue en **mode paysage** sur téléphone : l'orientation est verrouillée quand le navigateur l'autorise, et un écran de rotation s'affiche tant que l'appareil est en portrait. Les contrôles utilisent les Pointer Events multitactiles et l'affichage tient compte des encoches et du redimensionnement.

## Fonctionnalités techniques

- F-16C et MiG-29 procéduraux low poly, géométries fusionnées et partagées.
- Ciel synthwave, soleil strié, grille néon, bloom, particules, débris et fumée.
- Musique et effets sonores 100 % Web Audio, sans fichiers audio externes.
- Modèle de vol arcade à pas fixe : virages très assistés, roulis rapide, G-LOC indulgent et perte de vitesse réduite en virage.
- Missiles avec interception, collisions continues contre les projectiles rapides.
- IA avec rôles d'attaque, prédiction de trajectoire, esquive de missile, séparation et anticipation du relief.
- Qualité adaptative, effets réduits sur mobile et limites de projectiles/particules.
- Pause automatique en cas de perte de focus et records locaux.

## Vérifications

```bash
npm install
npm run check
npm test
```

Les tests Chromium couvrent le démarrage des trois difficultés, le WebGL, la pause, le son, les joysticks multitactiles et le passage portrait → paysage sur téléphone. Ils utilisent `/snap/bin/chromium` par défaut ; définir `CHROMIUM_PATH` pour un autre exécutable. Les captures sont enregistrées dans `test-results/`.

## Structure

- `index.html` : interface, HUD et styles responsives.
- `game_30g.js` : boucle, rendu, vol, combat, IA et effets.
- `aircraft.js` : modèles d'avions optimisés.
- `audio.js` : moteur audio et musique procédurale.
- `controls.js` : joysticks virtuels multitactiles.
- `config.js` : difficultés et préférences.
- `tests/browser.mjs` : tests navigateur de fumée.

## Déploiement sur GitHub Pages

Déployer le contenu statique de la branche depuis la racine. Conserver `index.html` à la racine ainsi que tous les fichiers `.js` ; aucune étape de compilation n'est nécessaire.
