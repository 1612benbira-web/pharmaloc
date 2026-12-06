# Déploiement - Datacloud (Systalink)

> Le règlement (art. 6) impose un projet **déployé et accessible en ligne** avec **au moins un produit ou service Datacloud** acquis avant la soumission (remise de 70 % avec le code promotionnel de l'équipe, art. 9). **Je n'ai pas pu consulter le catalogue Datacloud** : choisissez le produit adapté (hébergement applicatif, conteneur ou VM, plus une base MongoDB) et complétez la section « À renseigner ».

## Prérequis
Node.js 20+ · **MongoDB 6+ réel** (pas une base « compatible » en production) · une URL publique en HTTPS.

## Variables d'environnement
**Backend** (`backend/.env.example`) : `NODE_ENV=production`, `PORT`, `MONGODB_URI`, `JWT_ACCESS_SECRET` et `JWT_REFRESH_SECRET` (**32+ caractères aléatoires, distincts** : `openssl rand -hex 32`), `PAYMENT_PROVIDER` / `PAYOUT_PROVIDER` (un nom **inconnu fait échouer le démarrage** ; `demo` en production est signalé dans les logs), `INTEGRATION_ENCRYPTION_KEY` (chiffre les identifiants d'API de logiciels tiers ; `openssl rand -hex 32` ; **à sauvegarder** : sans elle les identifiants enregistrés sont illisibles), `INTEGRATION_SECRET` (optionnel, secrets de webhook), `DISPATCH_RADIUS_KM` (rayon de notification des livreurs, 20 par défaut), `AUTH_RATE_LIMIT_MAX` / `LOGIN_RATE_LIMIT_MAX`, `ORDER_CODE_SECRET` (32+ caractères, distinct des secrets JWT : changer `JWT_ACCESS_SECRET` invalide sinon les codes en cours), `CORS_ORIGINS` (URL **exacte** du frontend), `BCRYPT_ROUNDS=12`, `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`.
**Frontend** : `NEXT_PUBLIC_API_URL=https://<api>/api`, lue **au build** : la définir avant `npm run build`. `NEXT_PUBLIC_DEMO_MODE=true` (également lue au build) affiche les boutons de connexion rapide DEMO, **admin compris** : à réserver à l'environnement de démonstration du jury, sur une base de données fictives, jamais sur une base contenant de vraies données. Optionnelles (cartes) : `NEXT_PUBLIC_TILE_URL`, `NEXT_PUBLIC_TILE_ATTRIBUTION`, `NEXT_PUBLIC_CONTACT_EMAIL` (voir `CARTOGRAPHIE.md`). Si un proxy (Nginx…) est placé devant le frontend, **ne pas lui faire envoyer `Referrer-Policy: no-referrer`** : les tuiles OpenStreetMap seraient refusées.

**Carte Google Maps** (frontend, lue au build) : `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (clé restreinte aux domaines du site) et `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID`. Sans clé, la carte utilise OpenStreetMap. Mise en service pas à pas : `CARTOGRAPHIE.md`.

## Procédure
```bash
# Backend
cd backend && npm ci && npm test && npm run build
NODE_ENV=production node dist/server.js            # ou : docker build -t pharmaloc-api backend

# Données de démonstration (jamais sur une base réelle de production)
SEED_ALLOW_PRODUCTION=1 npm run seed:reset         # comptes : voir DEMO.md

# Frontend
cd frontend && NEXT_PUBLIC_API_URL=https://<api>/api npm run build
node .next/standalone/server.js                    # ou : docker build -t pharmaloc-web frontend
```
Derrière le proxy Datacloud, l'API active `trust proxy` en production (nécessaire au rate limiting par IP). Supervision : `GET /api/health`.

## Points d'attention
- **MongoDB réel obligatoire** pour la garantie anti-survente (atomicité par document). Exécuter une fois le test de concurrence : `MONGO_REAL=1 TEST_MONGODB_URI=mongodb://… npm test`.
- Les index sont créés au démarrage par Mongoose ; sur une base volumineuse, les créer avant l'ouverture.
- Configurer les sauvegardes MongoDB côté Datacloud.
- La tâche planifiée (expirations, alertes, prévisions) tourne toutes les 15 min **dans le processus API** : une seule instance, ou la déplacer vers un cron.

## À renseigner par l'équipe
Produit(s) Datacloud utilisé(s) : ________ · URL publique du frontend : ________ · URL de l'API : ________ · preuve d'achat Datacloud à joindre à la soumission.

## Checklist avant soumission
Build prod OK · tests OK · secrets réels · seed DEMO chargé · comptes testés · LICENSES.md à jour · AI_USAGE.md complété · URL publique testée depuis un autre réseau.


## Intégration continue
`.github/workflows/ci.yml` : à chaque push, typecheck + tests backend **sur un vrai MongoDB 7** (avec `MONGO_REAL=1`, donc le test de concurrence anti-survente), build frontend, `npm audit`. Vérifiez le premier passage vert dans l'onglet *Actions* de GitHub : c'est la seule exécution du test de concurrence sur un vrai MongoDB.

## Tâche d'entretien
L'API exécute toutes les 15 min : lots expirés, alertes, rattrapage des répartitions manquantes, reprise des versements bloqués, annulation des commandes jamais finalisées. Sur un hébergement qui met l'API en veille (offres gratuites), elle ne tourne que lorsque l'API est réveillée.

## Créer un administrateur / retrouver l'accès
Aucune inscription publique ne crée d'admin. Depuis le dossier `backend` (la commande agit sur la base de `MONGODB_URI`, donc celle de l'API qui utilise cette même base) :
```
npm run admin -- --email vous@exemple.sn --first Prénom --last Nom          # crée un admin
npm run admin -- --email vous@exemple.sn --reset                            # nouveau mot de passe d'un admin existant
```
Le mot de passe est demandé de façon masquée (8 caractères minimum, lettres et chiffres). Non interactif : variable `ADMIN_PASSWORD`. Un compte existant d'un autre rôle n'est jamais promu ; un `--reset` ferme toutes les sessions de l'admin et le réactive. Opérations tracées dans l'audit (`admin.created_cli`, `admin.password_reset_cli`).

> **Déploiement sur VPS Datacloud (Dakar, Ubuntu 22.04) : voir `DEPLOY_DATACLOUD.md`** (compose de production, HTTPS automatique, sauvegardes). La section ci-dessous concerne Render.

## Render : réglages attendus et vérification de la version déployée
Réglages du service API (onglet *Settings*) : **Root Directory** `backend` · **Build Command** `npm ci && npm run build` · **Start Command** `npm start` · **Branch** `main` · **Auto-Deploy** *On Commit*. Variables : voir plus haut (`MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CORS_ORIGINS`…).

**Quelle version tourne vraiment ?** Ouvrez `https://<votre-api>.onrender.com/api/health` dans un navigateur : la réponse contient `"version":"<7 premiers caractères du commit>"` (fournis par Render via `RENDER_GIT_COMMIT`). Comparez avec `git rev-parse --short HEAD`.
- identique : la version déployée est la bonne ;
- différente : Render exécute un autre commit (déploiement échoué ou non lancé : onglet *Events*) ;
- absente : Render exécute une version antérieure à l'ajout de ce champ.
Le même numéro est écrit dans les *Logs* au démarrage (« PharmaLoc API démarrée… »).

Piège connu : tester l'existence d'une route sous un préfixe déjà protégé (par exemple `/api/users/...`) renvoie **401 que la route existe ou non** (l'authentification passe avant la recherche de la route) : ce n'est pas une preuve de version. Se fier à `/api/health`.
