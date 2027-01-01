# Lecteur RSVP

Petite application web de lecture rapide mot à mot (**RSVP** — *Rapid Serial Visual Presentation*), utilisable directement dans le navigateur sans serveur ni installation.

* **Démo en ligne :** `https://<ton-pseudo>.github.io/<nom-du-depot>/` *(à remplacer une fois GitHub Pages activé)*
* **Version actuelle :** V1

## Fonctionnalités

* **Alignement ORP fixe :** la lettre pivot (*Optimal Recognition Point*) reste calée au même endroit grâce à une grille CSS en 3 colonnes (`minmax(0, 1fr) auto minmax(0, 1fr)`), pour limiter les mouvements oculaires.
* **Ponctuation française gérée proprement :** les signes précédés d'une espace (`:`, `;`, `!`, `?`, `«`, `»`) restent attachés au mot voisin pour éviter les flashs vides.
* **Vitesse de 60 à 800 WPM :** réglage au curseur ou par paliers adaptatifs (±5 WPM sous 150, ±10 WPM entre 150 et 250, ±25 WPM au-delà).
* **Pauses dynamiques (désactivables) :** temps d'affichage allongé automatiquement sur la ponctuation (×1,5 sur `, ; : — –`, ×2,2 en fin de phrase, ×2,5 en fin de paragraphe) et sur les mots longs (9 lettres et plus, plafonné à ×3). Le temps restant se recalcule en direct.
* **Import 100 % côté client :** texte collé directement, fichiers `.txt` et `.md`, ou fichiers `.pdf` avec sélection de pages et nettoyage automatique des ligatures et césures. Les fichiers ne quittent pas l'appareil.
* **Confort visuel & lecture nocturne :** 4 thèmes (Clair, Sépia, Sombre, Nuit) avec détection du thème système, sauvegarde dans `localStorage`, mode focus qui atténue l'interface secondaire pendant la lecture, et affichage responsive adapté au mobile.

## Raccourcis clavier

* `Espace` : lecture / pause
* `←` : revenir au début de la phrase en cours (un second appui remonte à la phrase précédente)
* `→` : aller à la phrase suivante
* `↑` / `↓` : augmenter ou réduire la vitesse

## Utilisation

Ouvre simplement `index.html` dans un navigateur moderne (ou passe par l'URL GitHub Pages), colle un texte ou importe un fichier `.txt`, `.md` ou `.pdf`, puis lance la lecture.

### Limites connues sur les PDF

* **Connexion Internet requise pour PDF.js :** la bibliothèque (version `3.11.174`) est chargée depuis un CDN. Hors ligne, l'import `.txt` et `.md` continue de fonctionner normalement.
* **PDF scannés :** les documents composés uniquement d'images sans couche texte nécessitent un passage par OCR au préalable.
* **Mise en page complexe :** les PDF multi-colonnes peuvent parfois mélanger l'ordre de lecture.
* **PDF protégés :** les fichiers chiffrés par mot de passe ne sont pas pris en charge.

*Note technique :* la branche `3.11.174` est conservée pour rester compatible avec une ouverture directe en local (`file://`), avec l'option `isEvalSupported: false` activée.

## Structure du dépôt

```text
.
├── index.html   # Interface et chargement de PDF.js
├── style.css    # Grille ORP, thèmes, mode focus et responsive mobile
├── app.js       # Moteur RSVP, raccourcis et extraction PDF
└── README.md
```

## Déploiement sur GitHub Pages

1. Dans le dépôt, ouvre **Settings → Pages**.
2. Sous **Build and deployment**, choisis **Deploy from a branch**, sélectionne **`main`** et **`/ (root)`**, puis clique sur **Save**.

## Évolutions prévues

* **V2 — Entraînement progressif :** séances structurées (échauffement à vitesse de base, séries progressives ou sprints courts à ×2), auto-évaluation de compréhension et carnet de suivi exportable/importable en un fichier `.json`.
* **V3 — Aides à la lecture (dyslexie) :** choix de polices adaptées (Lexend, Atkinson Hyperlegible, OpenDyslexic), réglages d'espacement et coloration syllabique optionnelle.
* **V4 — Audio & suivi :** renforcement vocal via `Web Speech API` pendant l'échauffement et courbe d'évolution de la vitesse effective.
* **Technique :** migration vers une branche récente de PDF.js en modules ES (compatible HTTPS / GitHub Pages).
