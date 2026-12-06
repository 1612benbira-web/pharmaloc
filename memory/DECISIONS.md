# DECISIONS - journal des décisions (ne jamais réécrire l'historique, ajouter à la fin)

## Décisions prises
- **D-01 (2026-10-07)** Backend : Express **4** (pas 5), Zod **3**, Mongoose 8. TypeScript 7 => `module/moduleResolution: nodenext` (node10 supprimé), projet CommonJS ; les imports relatifs sans extension marchent dans `src/` mais les **imports dynamiques dans `tests/` exigent `.js`**.
- **D-02** Auth : JWT HS256, access 15 min + refresh 7 j renvoyés dans le corps JSON ; claim `tv` = `tokenVersion` en base. Logout / désactivation incrémentent `tokenVersion` => tous les jetons meurent. Le middleware relit l'utilisateur en base à chaque requête (pas de confiance au JWT seul). Pas de refresh rotation / cookie httpOnly en v1 (amélioration possible).
- **D-03** Inscription publique = toujours PATIENT, schéma `.strict()` (champ `role` => 422). Autres rôles créés par ADMIN via POST /api/users. Le premier ADMIN viendra du **seed** (phase 7).
- **D-04** Tests : le binaire MongoDB n'est pas téléchargeable dans le bac à sable (réseau limité) => tests d'intégration HTTP avec **dépôt utilisateur factice en mémoire** (`tests/helpers/fakeUserRepo.ts`) et `audit` mocké. Règle : tout accès Mongoose passe par un `*.repository.ts` mockable. **TODO** : ajouter des tests contre une vraie MongoDB (local de l'utilisateur / CI) pour la logique stock atomique (phase 2-3) - les mocks ne prouvent pas l'atomicité.
- **D-05** Licences : `sharp` (libvips LGPL) neutralisé par `overrides` + stub MIT + `images.unoptimized`. `lightningcss` (MPL-2.0) accepté car dev-only (vitest). Voir `LICENSES.md`.
- **D-06** Frontend : Next 16 + React 19 + Tailwind **3** (pas v4, stabilité), `output: 'standalone'`. shadcn/ui reporté à la phase 6 (CLI interactive ; composants MIT, vérifier `lucide-react` ISC et `radix-ui` MIT).
- **D-07** Hypothèses par défaut (faute de réponse utilisateur) : carte = **Leaflet + OpenStreetMap** (BSD / ODbL, vérifier conditions des tuiles) ; paiement = **mode DEMO** + abstraction ; pas de dépendance aux transactions Mongo.
- **D-08 (PROPOSÉE, à valider en phase 2)** Le modèle Stock du cahier des charges a un seul `batchNumber/expirationDate` mais §21 exige plusieurs lots par produit. Proposition : `Stock` (agrégat par pharmacie x médicament : quantity, reservedQuantity, min/max, unique(pharmacyId, medicineId)) + `StockBatch` (stockId, batchNumber, expirationDate, quantity) ; ventes en **FEFO** (premier expiré, premier sorti) ; `quantity` du Stock = somme des lots non expirés/expirés (à préciser).

## Questions ouvertes (à poser à l'utilisateur)
- Q1 Datacloud propose-t-il MongoDB en **replica set** (transactions) ? Sinon : opérations atomiques `$inc` conditionnelles (`quantity >= n`) + écriture mouvement idempotente.
- Q2 Le règlement impose-t-il une API cartographique précise ?
- Q3 Paiement réel (Wave / Orange Money / PayTech) ou DEMO suffisant ?
- Q4 Nom exact et services Datacloud utilisés (pour DEPLOYMENT.md et la preuve d'usage).

## Décisions session 2 (2026-10-08)
- **D-09 Tests sur vraie base** : abandon du dépôt factice (il cachait un bug réel). Les tests tournent contre une base MongoDB-compatible (`TEST_MONGODB_URI`, défaut `mongodb://127.0.0.1:27017/pharmaloc_test`). Dans le bac à sable : **FerretDB 1.24 (Apache-2.0, SQLite)** téléchargé depuis GitHub, lancé par `/tmp/startdb.sh` (à recréer : voir CONVENTIONS). FerretDB ne supporte pas : projection dans findAndModify (donc `findByIdAndUpdate(...).select(...)`/champs `select:false`), `$expr`, index partiels, ni l'**atomicité sous concurrence** -> test de concurrence réel uniquement avec `MONGO_REAL=1`.
- **D-10 Anti-survente** : champ dénormalisé `Stock.available` + filtres simples `{available:{$gte:n}}` (pas de `$expr`, pas de transaction). Résout Q1 : aucun replica set requis, mais MongoDB réel nécessaire en production.
- **D-11 Lots (valide D-08)** : `Stock` agrégé + `StockBatch`, vente FEFO, `quantity` = lots non expirés. Une alerte par (stock, type) (index unique, statut open/resolved).
- **D-12 Moment de la vente** : réservation à la création de commande ; **vente** (sortie physique + mouvement `sale`) quand le livreur **récupère** (livraison) ou quand le pharmacien **remet** (retrait) ; annulation libère la réservation. Évènement `ORDER_CONFIRMED` = commande validée par le patient (réservation faite de façon synchrone dans le service pour pouvoir échouer proprement).
- **D-13 Nommage API** : réception fournisseur = `/api/supplier-deliveries` (la spec utilisait `/deliveries` pour deux choses). Livraison patient = `/api/deliveries/*` + `/api/delivery-assignments`.
- **D-14 OTP** : code = HMAC(secret, orderId) sur 6 chiffres, rien à stocker, visible du seul patient, 5 essais.
- **D-15 Prévision** : conso = ventes 14 j / 14 ; alerte si ≤ 7 j ; suggestion = (max, sinon conso x 14 j + min) − stock, arrondie à 10 ; une seule suggestion « suggested » par pharmacie (régénérée).
- **D-16 Licences** : `sharp` ET `lightningcss` neutralisés par `overrides` + stubs MIT locaux (`frontend/vendor/sharp-stub`, `backend/vendor/lightningcss-stub`). Ne pas retirer.
- **D-17 Frontend** : pas de lib de graphiques ni de carte (SVG maison, liens OSM) = zéro nouvelle licence ; composants maison de style shadcn (le CLI shadcn exige un accès réseau au registre, indisponible).
- **D-18 Fuseau** : Dakar = UTC (pas d'heure d'été) : horaires d'ouverture évalués en UTC.
- Q2 (carte imposée ?) : le règlement n'impose aucune API cartographique. Q3 : paiement = DEMO. Q4 : **Datacloud de Systalink** (produit exact encore inconnu).

## Questions ouvertes (session 2)
- Quel produit Datacloud (VM/conteneur/PaaS + MongoDB managé ?) -> compléter DEPLOYMENT.md.
- Qui sont les 2-5 membres, qui est le représentant (inscription, vote des paires obligatoire pour tous) ?
- Le code a-t-il été commencé avant le 25 sept. 2026 ? (règlement : projet antérieur interdit ; code antérieur d'un membre = à déclarer).

## Décisions session 3 (2026-10-09/10) : inscription par type, frais à la distance, position patient
- **D-19 Inscription par type** : `/auth/register` (patient, approuvé), `/auth/register/pharmacy` et `/auth/register/courier` (compte `approvalStatus='pending'`). Le middleware `authenticate` refuse (403 `ACCOUNT_PENDING`/`ACCOUNT_REJECTED`) ; `authenticateAny` (utilisé par /auth/me et /auth/logout) laisse voir le statut ; `optionalAuthenticate` traite un compte non approuvé comme anonyme. Approuver un pharmacien valide sa pharmacie ; refuser la désactive. Les comptes créés par un admin sont approuvés d'office. Comptes existants sans le champ : défaut Mongoose = approved.
- **D-20 Tarif à la distance** : frais = base + prix/km × max(0, distance − km inclus), arrondi à 50 FCFA ; distance Haversine (à vol d'oiseau, 0,1 km) ; hors rayon = refus (409). Champs Pharmacy : `deliveryFee` (base), `deliveryPerKmFee`, `deliveryIncludedKm`, `deliveryRadiusKm`. **Calcul serveur seulement** ; `GET /pharmacies/:id/delivery-quote` pour l'aperçu. Livraison **sans position = 422** (pas de géocodage disponible) : le front propose GPS (consentement) ou **quartier de Dakar** (centres approximatifs `frontend/src/lib/quartiers.ts`). Défauts pour les pharmacies inscrites : 500 + 150/km au-delà de 1 km, rayon 10 km ; défaut modèle = tarif fixe (perKm 0) pour compatibilité.
- **D-21 Position du patient** : `POST/DELETE /orders/:id/share-location`, stockée sur `Delivery.patient*`, uniquement pendant assigned/picked_up/in_delivery, visible du patient et du livreur seulement (`forViewer`), effacée à la livraison/annulation, 1 notification au livreur au premier partage. Pas de suivi temps réel serveur : le front renvoie la position toutes les 30 s si la case est cochée (page ouverte).

## Décision session 3 (suite) : cartes
- **D-22 Cartes** : **Leaflet 1.9.4 (BSD-2-Clause)** utilisé directement via `frontend/src/lib/leafletMap.ts` (logique sans React, testable) + `MapInner`/`MapView`/`LazyMap`. **react-leaflet INTERDIT** : Hippocratic-2.1 (non permissive) ; vérifier toute future lib avec `npm view <pkg> license` avant ajout. Repères = `divIcon` (pas d'images). Popups en `textContent` (anti-XSS). Tuiles `https://tile.openstreetmap.org/{z}/{x}/{y}.png` configurables par env ; attribution toujours visible (carte + pied de page) ; **Referrer-Policy explicite** (jamais `no-referrer`) ; carte chargée **seulement au clic** ; zoom 8-19. Usage OSM = démonstration ; en production réelle : fournisseur commercial ou tuiles auto-hébergées (`CARTOGRAPHIE.md`). Test : `frontend/scripts/map-smoke.ts` (jsdom installé avec `npm i --no-save`, **ne pas l'ajouter aux dépendances sans vérifier ses licences**).

## Décisions session 3 (suite 2) : horaires par jour, numéro du patient, paiements
- **D-23 Horaires** : `openingHours` = 1 entrée par jour `{day 0-6 (0=dim), open, close}` ou `{day, closed:true}` ; fermeture ≤ ouverture = après minuit ; validation partagée `modules/pharmacies/hours.ts` (inscription + PATCH) ; calcul `openingInfo()` (ouverte/fermée, `closesAt`, prochaine ouverture) exposé en `openStatus` ; heure de Dakar = UTC. Éditeur semaine complet dans `/pharmacien/parametres` (l'inscription ne propose qu'une plage commune).
- **D-24 Numéro du patient** : jamais communiqué sans le choix du patient. `POST /orders/:id/share-phone` (numéro du profil ou saisi), `DELETE` pour arrêter, `POST /orders/:id/decline-phone-request`, et côté livreur `POST /deliveries/:id/request-phone` (statuts `requested|shared|declined`, 3 demandes max). Stocké sur `Delivery.patientPhone`, masqué à pharmacie/admin (`forViewer`/`PRIVATE_FIELDS` dans `deliveries/privacy.ts`), **effacé** à la livraison/annulation (`UNSET_PRIVATE`), non journalisé. Notifications aux deux parties.
- **D-25 Validation téléphone** (bug corrigé) : l'ancienne regex refusait « +221 77 123 45 67 ». Règle unique `utils/phone.ts` : 8-15 chiffres, séparateurs usuels autorisés.
- **D-26 Paiements** : DEMO uniquement ; **flux financiers non définis** (qui reçoit quoi) : voir `PAIEMENTS.md`. Décision métier à prendre ; registre de reversement des espèces **non implémenté**.

## Décisions session 3 (suite 3) : répartition de l'argent
- **D-27 Règle** (décision de l'utilisateur) : pharmacie = prix des médicaments ; **livreur = frais de livraison (il les garde)** ; pas de commission. Paiement en ligne : versements automatiques à la confirmation de la livraison (code du patient) ; espèces à la livraison : le livreur garde ses frais et **remet** le prix des médicaments, la pharmacie **confirme**.
- **D-28 Modèle** : `Settlement` (1 par commande, unique) + `Payout` (unique par commande × bénéficiaire). Déclenché par l'événement `DELIVERY_COMPLETED` (handler), idempotent ; `reconcile` admin comme filet. `PayoutProvider` (DEMO) = point de branchement Wave/Orange Money via `registerPayoutProvider` + `PAYOUT_PROVIDER`. Comptes de réception sur Pharmacy et DeliveryAgent (numéro mobile uniquement), jamais publics ; numéro masqué dans l'historique.
- **D-29 Contrôle des espèces** : plafond `CASH_LIMIT_FCFA` (défaut 50 000) : refus d'accepter une livraison au-delà (409). FerretDB : éviter projection dans findAndModify et opérateur positionnel `$` (donc `Payout` séparé de `Settlement`).
- **D-30 Reste à faire pour du réel** (voir `PAIEMENTS.md` §5) : compte pro prestataire, API collecte + versement, webhooks, KYC, avis juridique (détention de fonds), qui supporte les frais du prestataire, litiges après livraison. **Ne pas présenter comme réel.**

## D-31 (2026-10-16, audit) Catalogue de médicaments réservé à l'admin
Le catalogue est commun à toutes les pharmacies : un pharmacien pouvait modifier `prescriptionRequired` pour tout le monde. `POST/PATCH /medicines` = ADMIN seulement. Évolution possible : flux « proposition de produit » validé par l'admin.

## D-32 (2026-10-16, audit) Vue minimale des demandes de livraison avant acceptation
`GET /deliveries/available` ne renvoie plus adresse, coordonnées ni médicaments (donnée de santé) : quartier, nombre d'articles, distance, frais. Le détail est servi par `/deliveries/mine` au livreur assigné.

## D-33 (2026-10-16, audit) Comptes DEMO : désactivés par défaut
Boutons de connexion rapide (admin compris) seulement si `NEXT_PUBLIC_DEMO_MODE=true` au build. Jamais sur une base contenant de vraies données.

## D-34 (2026-10-16, audit) Hash factice au même coût + secret dédié des codes
`DUMMY_HASH` au coût `BCRYPT_ROUNDS` (mesuré avant : 1 ms contre 339 ms). `ORDER_CODE_SECRET` optionnel (repli sur `JWT_ACCESS_SECRET` pour ne pas invalider les codes existants). SECURITY.md corrigé : énumération par /register (409) et « append-only par convention » assumés.

## D-35 (2026-10-17, audit lot 2) Ordonnance : attestation obligatoire du pharmacien avant « prête »
`POST /orders/:id/verify-prescription` (tracée). Pas de téléversement : le système ne stocke pas d'ordonnance. Évolution possible : photo chiffrée.

## D-36 (2026-10-17) Livraison en difficulté
Abandon avant récupération (la demande est reproposée) ; échec après récupération = commande annulée + remboursement + `returnStatus: pending` ; le stock (vendu à la récupération) ne revient qu'à `confirm-return` du pharmacien (drapeau atomique, une seule fois). Déverrouillage du code : 3 maximum par commande.

## D-37 (2026-10-17) Réinitialisation du mot de passe sans e-mail
Aucun prestataire d'envoi : l'admin génère un lien à usage unique (1 h, hachage SHA-256 stocké). Changement connecté et export/suppression de compte ajoutés. Refresh token non renouvelé : refusé volontairement (risque de déconnexions en cascade avec plusieurs onglets, non testable sans navigateur).

## D-38 (2026-10-17) Garde-fous paiements et entretien
Fournisseur inconnu = démarrage refusé ; DEMO en production = avertissement (pas d'arrêt : cela casserait la démo du jury). Remboursement en échec = alerte admin. Tâche d'entretien (reprise des versements `processing`, commandes orphelines, rattrapage des répartitions) toutes les 15 min.

## D-39 (2026-10-17) Rollback de réception non destructif ; notification des livreurs par rayon ; limiteur de connexion IP+email
`rollbackReceive` ajoute un mouvement compensatoire au lieu de supprimer. `DISPATCH_RADIUS_KM` (20) ; livreurs sans position connue toujours prévenus. Limiteur de connexion par couple IP+email (10/15 min), limite par IP portée à 60.

## D-40 (2026-10-17) Connexion aux logiciels de pharmacie : un cœur commun, quatre portes d'entrée
`sync.service` (appariement par code-barres ou association manuelle, quantités, verrou par pharmacie, journal) + webhooks signés (cas A), relève d'API (cas A), agent local (cas B/C), import CSV (cas C sans installation). **Lecture seule et sens unique** : PharmaLoc n'écrit jamais dans le logiciel. Pas de connexion directe à une base depuis le serveur (réseau local de la pharmacie, ne doit pas être exposé) : c'est l'agent qui la lit, identifiants gardés sur place.

## D-41 (2026-10-17) Choix techniques des intégrations
Secret de webhook DÉRIVÉ (HMAC de l'id + version) : rien à stocker, rotation = version+1. Clé d'agent : seul le hachage. Identifiants d'API tierces : AES-256-GCM, clé `INTEGRATION_ENCRYPTION_KEY` (sans elle : API non protégée seulement). Pas d'index TTL (non portable) : purge à 30 jours par la tâche d'entretien. Produits sans date de péremption : lot « SYNC-SANS-DATE », péremption 2099 (pas d'alerte). Automatisation d'interface (clics simulés) refusée : fragile, risque contractuel.

## D-42 (2026-10-17) Création / récupération d'un admin par ligne de commande
`npm run admin` (service `adminAccount.upsertAdmin`) : pas de route HTTP pour créer un admin (surface d'attaque inutile). Accès à la base requis. Jamais de promotion d'un compte d'un autre rôle ; `--reset` coupe les sessions ; tracé. Complément du lien de réinitialisation généré par un admin (qui suppose qu'un admin existe encore).

## D-43 (2026-10-17) Demandes de mot de passe oublié visibles en tête de l'administration
`GET /users/reset-requests` (source : journal d'audit `auth.forgot_password`, donc indépendant des notifications). Traitée = lien généré, ou mot de passe changé/réinitialisé après la dernière demande. Fenêtre 7 jours, comptes actifs seulement, une ligne par personne. Toujours **sans e-mail** : l'alerte reste dans l'application (carte + cloche). Évolution possible : envoi d'e-mails via un fournisseur.

## D-44 (2026-10-18) Version déployée visible dans /api/health ; *.tsbuildinfo ignorés
Après plusieurs diagnostics par déduction qui ont fait perdre du temps (404 sur `/users/reset-requests` alors que le commit, la CI sur MongoDB réel et un démarrage local en production étaient corrects), l'API publie `version` (RENDER_GIT_COMMIT, 7 car.) dans `/api/health` et dans le journal de démarrage. Les fichiers `*.tsbuildinfo` (artefacts de compilation, versionnés par erreur) sont ajoutés au .gitignore. `next-env.d.ts` reste suivi : la CI exécute `tsc` avant `next build`.

## D-45 (2026-10-18) Déploiement sur VPS Datacloud (Dakar, Ubuntu 22.04) : Docker Compose + Caddy + MongoDB local
Condition de RECEVABILITÉ du règlement (art. 6). `docker-compose.prod.yml` : Caddy (HTTPS automatique, un seul domaine : /api -> API, reste -> site), API, site, MongoDB authentifié sur réseau interne ; seuls 80/443 ouverts. MongoDB en conteneur (SSPL, utilisé comme service) plutôt qu'Atlas : pas de liste d'IP à gérer, sauvegardes `deploy/backup.sh` (cron, 14 jours). Images passées de Node 20 (fin de vie avril 2026) à Node 22. Guide : `DEPLOY_DATACLOUD.md`. Validé avec les binaires officiels `docker compose config` et `caddy validate`, et par une simulation de l'image (dépendances de production seules : API, seed, création d'admin). **Non testé** : construction des images et exécution sur un vrai VPS (le job CI « docker » les construit à chaque envoi).

## D-46 (2026-12-06) Mises à jour de sécurité : next 16.5.0, mongoose 8.24.12, zod 4
`npm audit` signalait : next 16.4.0 (critique : deux exécutions de code à distance, dont une dans l'optimisation d'images, déjà désactivée chez nous), mongoose < 8.24.10 (contournement de `sanitizeFilter`, pollution de prototype), zod 3 (épuisement mémoire sur grandes collections bornées ; **aucun correctif en v3**), body-parser, qs, ip-address. Choix : rester sur Express 4 et mongoose 8 (correctifs dans la même majeure) ; **passer zod en v4** car c'est la seule correction. Aucun changement de code nécessaire : typecheck vert, 221 tests verts (`superRefine`, `.strict()`, `z.coerce` toujours pris en charge). Les messages d'erreur par défaut de zod v4 peuvent différer légèrement ; nos messages personnalisés sont inchangés. Licences toutes MIT, `LICENSES.md` régénéré.

## D-47 (2026-12-06) Commandes orphelines : libérer les réservations partielles
La réservation se fait ligne par ligne et `stockReserved: true` n'est écrit qu'à la fin. Un arrêt du processus au milieu laissait des lignes réservées sur une commande ensuite annulée par l'entretien **sans libération** : stock bloqué indéfiniment. `releaseOrderReservations(orderId)` (dans `jobs/maintenance.ts`) calcule le réservé net par stock depuis les `StockMovement` de la commande (somme des `reservedDelta`) et libère le reste via `stockService.release` (mouvement `cancellation` tracé). Idempotent. Transactions MongoDB écartées : elles exigent un replica set (non disponible avec la configuration actuelle ni avec FerretDB).

## D-48 (2026-12-06) Carte Google Maps, repli automatique OpenStreetMap
Demande de l'équipe : utiliser Google Maps. **Google si `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` est fournie au build, sinon Leaflet + OSM** ; si Google échoue (réseau, ou `gm_authFailure` : clé refusée, facturation inactive), bascule automatique sur OSM, sans nouvel essai Google dans la page. Raisons : le développement, la CI et les tests marchent sans clé ni facturation ; une erreur de configuration Google ne prive jamais les patients de carte. Contrat commun `lib/mapTypes.ts`, implémentations `googleMap.ts` / `leafletMap.ts`, choix `mapConfig.ts`, bascule `MapInner.tsx`. **Advanced Markers** (Marker obsolète depuis 02/2024) : exigent un Map ID (`NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID`, défaut `DEMO_MAP_ID` pour les essais). Script officiel chargé à la demande, **aucune dépendance npm** (seulement `@types/google.maps`, MIT, dev). Chargement après clic conservé (coût : chaque chargement de carte est facturé au-delà de 10 000/mois). Liens d'itinéraire Google (URL publiques, sans clé). CSP : domaines Google ajoutés seulement si clé (liste officielle, avec `'unsafe-eval'` exigé par Google). Variables transmises aussi au build Docker (VPS).
