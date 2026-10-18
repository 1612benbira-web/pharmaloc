# API PharmaLoc

Base : `/api` · JSON · authentification `Authorization: Bearer <accessToken>` · succès `{ "data": …, "meta"?: … }` · erreur `{ "error": { "code", "message", "details"? } }`.
Codes : 400, 401, 403, 404, 409 (conflit / stock insuffisant), 422 (validation), 429, 500. Listes paginées : `?page=1&limit=20` (max 100).
Rôles : **P** = PATIENT · **PH** = PHARMACIST · **L** = DELIVERY_AGENT · **A** = ADMIN · *public* = sans jeton.

## Observabilité et authentification
| Méthode | Route | Accès | Description |
|---|---|---|---|
| GET | /health | public | `{status:"ok",service:"pharmaloc"}` |
| POST | /auth/register | public | Inscription **patient** (le champ `role` est refusé) |
| POST | /auth/register/pharmacy | public | **Demande d'inscription d'une pharmacie** : compte pharmacien + fiche pharmacie, tous deux **en attente** de validation (n° d'agrément obligatoire) |
| POST | /auth/register/courier | public | **Demande d'inscription d'un livreur** (téléphone, véhicule) : compte **en attente** |
| POST | /auth/login, /auth/refresh | public | Jetons accès (15 min) + refresh (7 j) |
| POST | /auth/logout | connecté | Invalide tous les jetons du compte |
| POST | /auth/change-password `{currentPassword, newPassword}` | connecté | Change le mot de passe ; coupe les autres sessions, renvoie une session neuve |
| POST | /auth/forgot-password `{email}` | public | Demande de réinitialisation : **réponse 202 identique** que le compte existe ou non ; prévient les admins |
| POST | /auth/reset-password `{token, newPassword}` | public | Réinitialisation avec le lien à usage unique (1 h) transmis par un admin |
| GET | /auth/me/export | connecté | Export JSON des données personnelles |
| DELETE | /auth/me `{password}` | P | Suppression (anonymisation) du compte patient ; refusée si commande en cours |
| GET | /auth/me | connecté, **même en attente** | Profil et `approvalStatus` (`approved`/`pending`/`rejected`) |

> Un compte `pending` ou `rejected` reçoit **403 `ACCOUNT_PENDING` / `ACCOUNT_REJECTED`** sur toute autre route protégée ; sur les routes publiques il est traité comme anonyme.
| POST, GET | /users | A | Créer un compte avec rôle (approuvé d'office) / lister (`?approvalStatus=pending`) |
| GET | /users/requests | A | File des demandes en attente (pharmacies, livreurs) avec détails |
| POST | /users/:id/approval `{decision:"approve"\|"reject", reason?}` | A | Approuve (valide aussi la pharmacie) ou refuse (motif obligatoire, pharmacie désactivée) |
| PATCH | /users/:id/status | A | Activer / désactiver |
| GET | /users/reset-requests | A | Demandes « mot de passe oublié » **à traiter** (7 jours, une ligne par personne, comptes actifs) : affichées en tête de la page d'administration ; une demande est traitée dès qu'un lien est généré ou que la personne change son mot de passe |
| POST | /users/:id/reset-token | A | Génère un lien de réinitialisation à usage unique (1 h) à transmettre après vérification d'identité |

## Catalogue, pharmacies, recherche
| Méthode | Route | Accès | Description |
|---|---|---|---|
| GET | /medicines/search?q&lat&lng&neighborhood&city&onlyAvailable&delivery&pickup&maxDistanceKm&maxPrice&openNow&sort | public | Médicament → pharmacies : stock **disponible** (réel − réservé), distance, livraison/retrait, prix, ouverture |
| GET | /medicines, /medicines/:id | public | Catalogue paginé |
| POST, PATCH | /medicines, /medicines/:id | A | Créer / modifier (catalogue commun à toutes les pharmacies : **admin seulement**) |
| GET | /pharmacies?lat&lng&radiusKm&city&neighborhood&openNow&delivery | public | Pharmacies validées, triées par distance (`all=true` pour A) |
| GET | /pharmacies/:id | public | Détail + note moyenne |
| GET | /pharmacies/:id/delivery-quote?lat&lng | public | **Devis de livraison** : distance, frais, zone (`inZone`), détail du tarif |
| POST | /pharmacies | A | Créer |
| PATCH | /pharmacies/:id | A (tout), PH (sa pharmacie, champs limités) | Modifier. `openingHours` : **jusqu'à 7 jours**, chacun `{day, open, close}` ou `{day, closed:true}` (0 = dimanche, fermeture ≤ ouverture = après minuit ; jour en double, heures identiques ou format invalide : 422) |
| PATCH | /pharmacies/:id/validation | A | Valider / suspendre |

## Stock (un pharmacien est **toujours limité à sa pharmacie**)
| Méthode | Route | Accès | Description |
|---|---|---|---|
| GET, POST | /stocks | PH, A | Liste (`status=ok\|low\|out`, `q`, `includeForecast`) / ajouter un produit au catalogue |
| GET, PATCH | /stocks/:id | PH, A | Détail (lots, prévision) / seuils, prix |
| POST | /stocks/:id/adjust | PH, A | Ajustement `{delta, note, batchNumber?, expirationDate?}` |
| GET | /stocks/:id/forecast | PH, A | Consommation moyenne, jours restants, explication |
| POST | /stocks/sweep-expired | PH, A | Retire les lots expirés (mouvement `expiration`) |
| GET | /stock-movements?stockId&type&from&to | PH, A | Historique immuable (avant/après, référence, utilisateur) |
| POST | /supplier-deliveries | PH, A | **Nouvelle livraison fournisseur** : stock, mouvements, alertes, notification, audit |
| GET | /supplier-deliveries, /supplier-deliveries/:id | PH, A | Historique |
| GET, POST | /suppliers | PH, A | Fournisseurs |
| GET | /alerts?status&type&severity | PH, A | Alertes |
| POST | /alerts/refresh | PH, A | Retire les expirés, recalcule alertes et prévisions |
| GET | /purchase-orders | PH, A | Suggestions de réapprovisionnement |
| POST | /purchase-orders/generate | PH, A | Calcule la suggestion (rien n'est commandé) |
| POST | /purchase-orders/:id/accept, /reject | PH, A | Décision du pharmacien (quantités modifiables) |

## Commandes, livraison, paiement
| Méthode | Route | Accès | Description |
|---|---|---|---|
| POST | /orders | P | Crée la commande et **réserve** le stock (409 si insuffisant). Livraison : position (latitude/longitude) obligatoire, **frais calculés côté serveur** selon la distance (409 hors zone) |
| GET | /orders, /orders/:id | selon rôle | Liste filtrée par rôle / détail (le code de livraison n'est visible que du patient) |
| POST | /orders/:id/cancel | P (avant préparation), PH, A | Libère le stock, rembourse |
| POST | /orders/:id/accept, reject, prepare, ready | PH, A | Cycle pharmacie (`ready` ouvre la recherche de livreur) |
| POST | /orders/:id/verify-prescription | PH, A | **Attestation** que l'ordonnance a été vérifiée (obligatoire avant `ready` si la commande contient un médicament sur ordonnance ; tracée) |
| POST | /orders/:id/unlock-code | PH, A | Déverrouille la saisie du code après 5 erreurs (3 fois maximum) |
| POST | /orders/:id/confirm-return | PH, A | Confirme le retour de la marchandise d'une livraison échouée : remise en stock (une seule fois) |
| POST | /orders/:id/handover `{code}` | PH, A | Retrait en pharmacie (code du patient) : vente |
| POST | /orders/:id/review | P | Évaluation après livraison |
| POST, DELETE | /orders/:id/share-location `{latitude, longitude, accuracy?}` | P (propriétaire) | **Le patient envoie sa position au livreur** assigné (livraison en cours uniquement) / arrête le partage |
| POST, DELETE | /orders/:id/share-phone `{phone?}` | P (propriétaire) | **Le patient envoie son numéro au livreur** (numéro du profil si `phone` absent) / arrête le partage |
| POST | /orders/:id/decline-phone-request | P (propriétaire) | Refuse la demande de numéro du livreur (le livreur est informé) |
| POST | /deliveries/:id/request-phone | L (assigné) | **Le livreur demande le numéro du patient** (3 demandes maximum par livraison, le patient décide) |
| GET, PATCH | /agents/me | L | Disponibilité, véhicule, position, **compte de réception** (`payoutOperator` wave/orange_money, `payoutPhone`) |
| GET | /agents | A | Supervision des livreurs |
| GET, POST | /integrations | PH, A | Connexions logiciel : liste / création (`type` : `webhook`, `api_pull`, `agent`, `csv_import`). Les **secrets** (secret de webhook, clé d'agent) ne sont renvoyés **qu'à la création et à la rotation** |
| PATCH, DELETE | /integrations/:id | PH, A | Nom, pause/reprise, correspondance des champs, identifiants ; suppression |
| POST | /integrations/:id/rotate | PH, A | Nouveau secret / nouvelle clé (l'ancien cesse de fonctionner) |
| POST | /integrations/:id/sync | PH, A | Relève immédiate de l'API du logiciel (`api_pull`) |
| POST | /integrations/:id/import `{csv, mode?, columns?}` | PH, A | Import d'un export CSV (`csv_import`) |
| GET | /integrations/:id/runs, /unmatched, /mappings | PH, A | Journal, produits à associer, associations |
| POST | /integrations/:id/unmatched/:code/map `{medicineId}`, /ignore | PH, A | Associer un produit du logiciel à un médicament (la quantité est appliquée) / l'ignorer |
| POST | /webhooks/integrations/:id | signature | **Entrée des logiciels (cas A)** : `X-PharmaLoc-Timestamp`, `X-PharmaLoc-Signature` ; voir INTEGRATIONS.md |
| GET, POST | /agent/v1/status, /agent/v1/stock | clé d'agent | **Entrée de l'agent local (cas B/C)** : `Authorization: Bearer pla_…` |
| POST | /deliveries/:id/release | L | Abandon **avant** récupération : la livraison retourne dans la liste des demandes |
| POST | /deliveries/:id/fail | L | Échec **après** récupération `{ reason }` : commande annulée, remboursement, retour à confirmer par la pharmacie |
| GET | /deliveries/available, /deliveries/mine | L | Demandes ouvertes (**vue minimale** : pharmacie, quartier, nombre d'articles, distance, frais ; ni adresse précise ni médicaments) / mes livraisons (détail complet, livreur assigné) |
| POST | /delivery-assignments `{deliveryId}` | L | Accepter (prise atomique : un seul livreur) |
| POST | /deliveries/:id/pickup, start, location | L | Récupérer (**le stock est vendu ici**), démarrer, partager la position |
| POST | /deliveries/:id/complete `{code}` | L | Confirmation par code OTP (5 essais maximum) |
| GET | /deliveries/:id | acteurs de la commande | Détail |
| GET, POST | /payments/:id, /payments/:id/verify | propriétaire, A | Statut (mode DEMO) |
| GET, POST, DELETE | /addresses | P | Carnet d'adresses |
| GET, POST | /notifications, /notifications/unread-count, /:id/read, /read-all | connecté | Notifications |
| GET | /settlements?status&kind | PH (sa pharmacie), L (les siennes), A | **Répartitions** des commandes livrées + `meta.summary` (reçu, à recevoir, gains, espèces à remettre) |
| POST | /settlements/:id/confirm-cash | PH (sa pharmacie), A | Confirme la **réception des espèces** remises par le livreur |
| POST | /settlements/confirm-cash `{ids}` | PH, A | Idem pour plusieurs commandes (50 max) |
| POST | /settlements/:id/retry | A | Relance les versements en attente ou échoués (5 tentatives max) |
| GET | /settlements/overview | A | Espèces détenues par livreur, versements à corriger, commandes sans répartition |
| POST | /settlements/reconcile | A | Répartit les commandes livrées qui n'ont pas de répartition |
| GET | /dashboard/pharmacy | PH, A | Statistiques + graphiques |
| GET | /dashboard/admin | A | Activité de la plateforme |
| GET | /audit-logs?action&entity | A | Journal d'audit |

## Statuts de commande
`pending → confirmed → preparing → ready → (livraison) assigned → picked_up → in_delivery → delivered` · retrait : `ready → delivered` · `cancelled` possible avant `picked_up`.
Types de mouvement : `delivery_received, sale, reservation, cancellation, adjustment, return, expiration`.
Écart avec la spécification : la réception de marchandise est `POST /supplier-deliveries` (et non `/deliveries`), car `/deliveries/:id/pickup|complete` concernent la livraison au patient.

## Tarif de livraison à la distance
`frais = base + prix_par_km × max(0, distance − km_inclus)`, arrondi au multiple de **50 FCFA** supérieur. Distance à vol d'oiseau (Haversine, arrondie à 0,1 km) entre la pharmacie et l'adresse. Au-delà du rayon de la pharmacie : livraison refusée. Paramètres par pharmacie : `deliveryFee`, `deliveryPerKmFee`, `deliveryIncludedKm`, `deliveryRadiusKm` (modifiables via `PATCH /pharmacies/:id`). Exemple (500 + 150 FCFA/km au-delà de 1 km) : 1 km → 500 · 2 km → 650 · 5,3 km → 1150.

## Horaires d'ouverture
Chaque pharmacie définit **les jours ouvrables et, pour chacun, l'heure d'ouverture et de fermeture** (ou « fermé »), ou « 24 h/24 ». Les réponses `GET /pharmacies`, `GET /pharmacies/:id` et `GET /medicines/search` fournissent `isOpen` et `openStatus` : `{isOpen, is24h, closesAt?, opensAt?, opensInDays?}` (« ouverte jusqu'à 20:00 », « fermée · ouvre demain à 08:00 »). Heure de Dakar = UTC.

## Numéros de téléphone
Format accepté : 8 à 15 chiffres, avec `+`, espaces, points, tirets ou parenthèses (`+221 77 123 45 67`, `77.123.45.67`).

## Répartition des paiements
Voir `PAIEMENTS.md`. À la confirmation de la livraison : **médicaments → pharmacie, frais de livraison → livreur** (en ligne : versements automatiques ; en espèces : le livreur garde ses frais et remet le reste, la pharmacie confirme). Compte de réception : `PATCH /pharmacies/:id` (pharmacien) et `PATCH /agents/me` (livreur) avec `payoutOperator` et `payoutPhone` ; jamais exposé publiquement.
