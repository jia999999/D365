# D365

Une musique, une photo, une note et quelques mots pour chaque jour de l'année.

## Mise en ligne

1. **GitHub** : *Settings → Pages → Source : GitHub Actions*. Le site part à chaque envoi sur `main`.
2. **Cloudflare** : *Workers & Pages → Créer → Importer un dépôt*, nom `d365-api`, branche `main`, commande `npx wrangler deploy`. Chaque envoi sur `main` redéploie l'API. La base D1 est créée au premier déploiement.
3. Dans le Worker, *Paramètres → Variables et secrets* : secret `MOT_DE_PASSE`, quatre ou cinq mots.
4. Dans l'app, *Réglages* : entrer ce mot de passe sur chaque appareil.

Sans l'étape 2, l'app fonctionne sur un seul appareil. Le dépôt ne contient aucune donnée personnelle.
Si une même journée est modifiée sur deux appareils, la modification la plus récente gagne.

## Début du journal

Le journal commence le 1er janvier 2027 (`DEBUT` dans `app.js` et `backend/src/index.js`). Les jours d'avant sont des essais : cachés à partir de cette date, effaçables dans *Réglages*.

## Journal local

Sans mot de passe, le journal reste sur l'appareil. La notification de 21h marche quand même : le serveur ne garde alors que l'adresse technique de l'appareil (20 appareils au plus).

## Notification

« C'est l'heure », chaque jour à 21h (heure de Paris), à activer dans *Réglages* sur chaque appareil. Le texte est dans `sw.js`, l'heure dans `wrangler.toml` et `backend/src/notif.js`. Sur iPhone : iOS 16.4 ou plus, avec l'app ajoutée à l'écran d'accueil.

## Tests

    npm test
