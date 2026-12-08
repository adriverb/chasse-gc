# Chasse GC

Application web personnelle (PWA) : cartes de chasse calées, position GPS, repères, postes, vue sécurité et tableau de chasse.

- Toutes les données restent sur l'appareil (IndexedDB). Aucune synchronisation.
- Les cartes et postes du territoire sont dans `data/pack.bin`, chiffré (AES-GCM, PBKDF2). Illisible sans la phrase secrète.
- `app.js` est la concaténation de `src/*.js`.
