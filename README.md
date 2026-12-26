# D365

Une musique, une photo, une note et quelques mots pour chaque jour de l'année.

## Mise en ligne

1. **GitHub** : *Settings → Pages → Source : GitHub Actions*. Le site part à chaque envoi sur `main`.
2. **Cloudflare** : *Workers & Pages → Créer → Importer un dépôt*, nom `d365-api`, commande `npx wrangler deploy`. La base D1 est créée au premier déploiement.
3. Dans le Worker, *Paramètres → Variables et secrets* : secret `MOT_DE_PASSE`, quatre ou cinq mots.
4. Dans l'app, *Réglages* : entrer ce mot de passe sur chaque appareil.

Sans l'étape 2, l'app fonctionne sur un seul appareil. Le dépôt ne contient aucune donnée personnelle.
Si une même journée est modifiée sur deux appareils, la modification la plus récente gagne.

## Tests

    npm test
