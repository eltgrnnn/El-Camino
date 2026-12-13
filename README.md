# El Camino — site du bar à tapas

Site vitrine + commandes en ligne + espace admin. Aucune dépendance : il suffit de **Node.js** (version 20 ou plus récente).

## Lancer le site

Double-cliquez sur **`start.bat`** (ou, dans un terminal : `node server.js`), puis ouvrez <http://localhost:3000>.

> Le site a maintenant besoin de ce petit serveur : ouvrir `index.html` directement dans le navigateur ne permet plus la connexion, les commandes ni les réservations.

## Premier administrateur

1. Au premier lancement, le serveur crée le fichier **`data/CODE-ADMIN.txt`** (un code à usage unique).
2. Allez sur <http://localhost:3000/admin/>, connectez-vous avec Steam et créez votre profil RP.
3. Entrez le code : votre compte devient **Admin** et le fichier est supprimé.

Ensuite, depuis l’onglet **Joueurs**, vous donnez les rangs : Client, Habitué, **VIP**, Staff, Admin, ou vous excluez un joueur.

- Le **Staff** traite les demandes (commandes, tables, événements, créations VIP, candidatures), ajoute des médias, déclare un plat **épuisé**, change le **statut du restaurant** et le **cocktail du jour**.
- Seul l’**Admin** gère les joueurs (rangs, exclusion, suppression), modifie la carte (prix, noms, photos, plats ajoutés), la fidélité, les codes promo, les bons cadeaux, le recrutement, les alertes Discord et les sauvegardes.
- Les **VIP** voient le formulaire « Un plat qui n’est pas sur la carte ? » ; leurs demandes arrivent dans **Créations VIP**.

## Connexion Steam

Il n’y a **aucun mot de passe** : les joueurs se connectent avec Steam (OpenID), puis choisissent Nom RP, Prénom RP et Âge RP (18 à 99).

Pour que Steam puisse renvoyer le joueur sur votre site, celui-ci doit être joignable à une adresse publique. Indiquez-la avec `PUBLIC_URL` :

```powershell
$env:PUBLIC_URL = "https://mon-site.exemple"
node server.js
```

## Réglages (variables d’environnement)

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `PORT` | Port du serveur | `3000` |
| `HOST` | Adresse d’écoute | `0.0.0.0` |
| `PUBLIC_URL` | Adresse publique du site (obligatoire pour Steam hors de votre PC) | adresse de la requête |
| `ADMIN_STEAMID` | SteamID64 qui devient Admin automatiquement | — |
| `TRUST_PROXY` | `1` si le site est derrière un proxy (nginx, Cloudflare…) | `0` |
| `DATA_DIR` | Dossier de la base de données | `./data` |
| `UPLOAD_DIR` | Dossier des médias envoyés | `./uploads` |
| `ELCAMINO_DEV` | `1` = connexion de test sans Steam, **uniquement depuis cet ordinateur**. Ne jamais activer en production. | — |

## Mettre le site en ligne (accessible sans votre PC)

Il faut un hébergeur qui exécute **Node.js** et garde un **disque persistant** (le site écrit ses comptes et médias dans `data/` et `uploads/`). Les hébergeurs de pages statiques (GitHub Pages, Netlify, Vercel) ne conviennent pas.

Sur l’hébergeur, réglez :

- `PUBLIC_URL` = l’adresse https du site (obligatoire pour Steam) ;
- `TRUST_PROXY` = `1` ;
- `DATA_DIR` et `UPLOAD_DIR` = des dossiers situés **sur le disque persistant** (sur Railway, le disque est détecté tout seul) ;
- ne **jamais** activer `ELCAMINO_DEV` ;
- `ADMIN_STEAMID` = votre SteamID64 : vous êtes admin dès votre première connexion (pratique quand on ne peut pas ouvrir `CODE-ADMIN.txt`).

Le fichier `.gitignore` empêche d’envoyer vos données par erreur, et `package.json` indique la commande de démarrage (`npm start`). Les aperçus de liens (Discord…) utilisent l’image `assets/og.jpg`.

## L’espace admin, onglet par onglet

- **Commandes / Réservations / Événements / Créations VIP / Candidatures** : accepter, refuser (avec un petit mot), marquer « terminée ». Une pastille rouge signale les nouveautés.
- **Carte** : changer un prix, un nom, une description ou une photo, marquer un plat « épuisé », le masquer, en ajouter un. Le site se met à jour tout seul (le serveur recalcule toujours les prix : impossible de tricher côté navigateur). Un plat modifié peut être remis comme à l’origine (« Réinitialiser »). `menu.js` reste la carte d’origine.
- **Réglages** : statut du restaurant (Automatique selon les horaires, Ouvert, Fermé — fermé bloque les commandes, pas les réservations), cocktail du jour, postes ouverts au recrutement, alertes Discord, sauvegardes.
- **Fidélité** (admin) : seuil pour devenir **Habitué**, un **plat offert** toutes les N commandes (le moins cher du panier), **codes promo** (pourcentage ou montant, limite d’utilisations, expiration, minimum de commande) et **bons cadeaux** avec solde. Seules les commandes acceptées ou terminées comptent ; un refus rend le plat offert et le bon.
- **Candidatures** : les joueurs postulent (barman ou cuisinier) depuis le site. L’admin peut « Accepter + rang Staff » en un clic.

## Alertes Discord

Chaque nouvelle commande, réservation, demande d’événement, création VIP ou candidature envoie un message dans un salon de votre Discord, avec un lien (le titre du message) vers la bonne page de l’admin. Dans Discord : **Paramètres du salon › Intégrations › Webhooks › Nouveau webhook › Copier l’URL**, puis collez-la dans **Admin › Réglages › Alertes Discord** et cliquez « Envoyer un message test ». Discord n’autorise pas de vrais boutons sur un webhook : le lien est donc le titre du message. Les mentions (`@everyone`…) sont neutralisées.

## Sauvegardes automatiques

Le serveur copie la base dans `data/backups/` au démarrage, à l’arrêt et toutes les 3 heures si quelque chose a changé (les 60 dernières sont gardées). On les télécharge depuis **Admin › Réglages › Sauvegardes**. Pour restaurer : arrêtez le serveur, copiez une sauvegarde par-dessus `data/db.json`, relancez. Gardez aussi une copie du dossier `uploads/` (médias) ailleurs.

## Appli sur téléphone

Le site est une appli installable (PWA) : sur Android, bouton « Installer l’appli » (pied de page ou menu) ; sur iPhone, Safari › Partager › « Sur l’écran d’accueil ». L’appli ne garde jamais en cache la carte, les commandes ni l’admin : tout est toujours à jour. Sur Internet, la installation demande une adresse **https**.
## Où modifier quoi

- **La carte et les prix** : depuis l’admin (onglet **Carte**) ; `menu.js` contient la carte d’origine, le serveur recalcule toujours les prix.
- **Textes, équipe, adresses, horaires** : `index.html`.
- **Photos de l’équipe, de la façade, affiches** : dossier `assets/`.
- **Données (joueurs, demandes, réglages, carte modifiée)** : `data/db.json` (+ copies dans `data/backups/`) et dossier `uploads/` (médias).

## Crédits

Photos des plats et boissons : Pexels. La vidéo d’accueil est un extrait de concert de mariachis : remplacez `assets/mariachi.mp4` par une vidéo dont vous détenez les droits avant une mise en ligne publique.
