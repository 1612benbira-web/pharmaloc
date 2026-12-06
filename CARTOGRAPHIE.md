# Cartographie : Google Maps (par défaut en ligne) + repli Leaflet / OpenStreetMap

## Choix du fournisseur
| Situation | Carte affichée |
|---|---|
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` renseignée au **build** | **Google Maps** (Maps JavaScript API) |
| Pas de clé (développement, tests, CI) | Leaflet + tuiles OpenStreetMap |
| Clé présente mais Google **injoignable** ou **clé refusée** (domaine non autorisé, facturation inactive, API non activée) | Bascule **automatique** sur OpenStreetMap, avec un message discret sous la carte ; les cartes suivantes ne retentent pas Google |

Les pages ne connaissent qu'un contrat commun (`frontend/src/lib/mapTypes.ts` : repères, popups, tracé, cadrage). Deux implémentations : `lib/googleMap.ts` et `lib/leafletMap.ts`. Le choix est dans `lib/mapConfig.ts`, la bascule dans `components/MapInner.tsx`.

Les liens **« Itinéraire »** et **« voir sur la carte »** suivent le fournisseur : Google Maps (URL publiques `google.com/maps/dir/?api=1…`, sans clé ni facturation, ouvrent l'application Google Maps sur téléphone) ou OpenStreetMap.

## Ce qui est utilisé
| Élément | Détail | Licence / conditions |
|---|---|---|
| **Maps JavaScript API** | Script officiel `https://maps.googleapis.com/maps/api/js` chargé à la demande (aucun paquet npm) ; repères **Advanced Markers** (`google.maps.Marker` est obsolète depuis février 2024) | Service Google soumis aux **Conditions d'utilisation de Google Maps Platform** ; attribution Google affichée par la carte elle-même (ne jamais la masquer) |
| `@types/google.maps` | Types TypeScript (développement uniquement) | MIT |
| **Leaflet 1.9.4** | Carte de repli, utilisée directement (`lib/leafletMap.ts`) | BSD-2-Clause |
| `@types/leaflet` | Types TypeScript (développement) | MIT |
| **Tuiles OpenStreetMap** | Fond de carte de repli | Données © contributeurs OpenStreetMap, **ODbL** : attribution obligatoire |
| ~~react-leaflet~~ | **Volontairement NON utilisé** : licence **Hippocratic-2.1**, non permissive | - |

Aucune image de marqueur n'est embarquée : les repères sont des pastilles HTML (emoji + CSS), identiques sur les deux cartes.

## Où les cartes apparaissent
Recherche (pharmacies, stock, prix, position du patient) · Panier (choisir ou ajuster son point de livraison en cliquant ou en déplaçant le repère ; la distance et les frais se mettent à jour) · Suivi de commande (pharmacie, adresse, livreur, position partagée par le patient) · Espace livreur (trajet) · Admin (vérifier la position d'une pharmacie demandeuse) · Inscription d'une pharmacie (placer précisément la pharmacie).

## Mettre Google Maps en service
1. **Console Google Cloud** (https://console.cloud.google.com) : créer un projet, **associer un compte de facturation** (obligatoire, même dans le quota gratuit), activer **Maps JavaScript API**.
2. **Créer une clé d'API** puis la **restreindre** (indispensable : la clé est visible dans le code du site, c'est normal pour une clé « navigateur ») :
   - *Restrictions d'application* : **Sites web (référents HTTP)** : `https://<votre-domaine>/*` (ex. le domaine Vercel de production), et `http://localhost:3000/*` pour le développement ;
   - *Restrictions d'API* : **Maps JavaScript API** uniquement.
3. **Créer un Map ID** (Google Maps Platform > Gestion des cartes > Créer un ID de carte, type *JavaScript*, *Vectoriel*). Sans lui, la valeur d'essai `DEMO_MAP_ID` est utilisée : à remplacer en production.
4. **Vercel** (projet `pharmaloc`, Settings > Environment Variables, environnement *Production* et *Preview*) : `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` et `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID`, puis **redéployer** (ces variables sont lues au build).
5. **Plafonner la dépense** : alertes de budget dans la console de facturation et **quota** par jour sur Maps JavaScript API (*API et services > Quotas*).

### Coût (à revérifier sur https://mapsplatform.google.com/pricing : les tarifs évoluent)
Constaté le 2026-12-06 : chaque SKU *Essentials* (dont **Dynamic Maps** = un chargement de carte) a **10 000 appels gratuits par mois**, puis environ **7 USD les 1 000** chargements. PharmaLoc ne charge la carte **qu'après un clic** (« Voir la carte ») : seuls ces clics comptent. Les liens « Itinéraire » ne sont pas facturés.

## Sécurité et vie privée (Google)
- Clé restreinte aux domaines du site et à une seule API : volée, elle ne sert à rien ailleurs.
- Popups construits en DOM avec `textContent` (jamais d'HTML issu des données), titres des repères en attribut texte.
- Un clic sur la carte choisit un point : les fiches de commerces Google sont désactivées (`clickableIcons: false`).
- En affichant la carte, le navigateur contacte les serveurs de Google (adresse IP, zone consultée) : mention affichée sous chaque carte, et rien n'est chargé avant le clic.
- La politique de contenu (CSP, en rapport seul) ajoute les domaines de la liste officielle de Google **uniquement si une clé est configurée** (`next.config.mjs`). Google y exige `'unsafe-eval'`.
- Les distances et frais de livraison restent calculés **côté serveur** à vol d'oiseau : la carte sert à choisir un point, jamais à fixer un prix.

## Repli OpenStreetMap
### Conformité à la politique d'usage des tuiles OSM
Texte de référence : https://operations.osmfoundation.org/policies/tiles/ (lu lors de l'intégration : **relisez-le avant la soumission**, il peut évoluer).

| Exigence | Ce que fait PharmaLoc | Où |
|---|---|---|
| URL officielle, HTTPS, **sans sous-domaines a/b/c** | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | `leafletMap.ts` (testé) |
| **Attribution visible** « © OpenStreetMap contributors » avec lien vers `/copyright` | Contrôle d'attribution de la carte, jamais masqué ; rappelée en pied de page de toutes les pages | `leafletMap.ts`, `layout.tsx` (testé) |
| En-tête **Referer valide** | `Referrer-Policy: strict-origin-when-cross-origin` explicite : **ne jamais passer à `no-referrer`** | `next.config.mjs` (vérifié par requête HTTP) |
| Cache HTTP respecté | Aucun proxy ni contournement : le navigateur gère le cache | - |
| **Pas de pré-chargement ni de téléchargement massif** | Seules les tuiles de la zone visible sont demandées (6 pour une vue standard, testé) ; zoom borné 8-19 ; `keepBuffer: 1` | `leafletMap.ts` |
| Pas de chargement inutile | La carte n'est chargée **qu'après un clic** (bouton « Voir la carte ») | `LazyMap` |
| Adresse de contact et lien « signaler une erreur » | Lien `fixthemap` dans l'attribution et le pied de page ; contact via `NEXT_PUBLIC_CONTACT_EMAIL` (à renseigner) | `layout.tsx` |
| Fournisseur remplaçable | `NEXT_PUBLIC_TILE_URL` et `NEXT_PUBLIC_TILE_ATTRIBUTION` : changer de fournisseur sans toucher au code | `.env.example` |

## Limites et usage en production
- Les serveurs de tuiles OSM sont **fournis par des bénévoles, sans garantie de service**, et leur accès peut être restreint à tout moment. La politique réserve leur usage à une utilisation raisonnable.
- **Pour la démonstration au jury** (quelques dizaines de visiteurs, cartes chargées à la demande), l'usage est cohérent avec la politique.
- **Pour un lancement réel**, utiliser un **fournisseur de tuiles commercial** (MapTiler, Stadia Maps, Mapbox… : vérifier leur licence et leurs conditions d'attribution), ou **héberger ses propres tuiles**. Il suffit de changer les deux variables d'environnement.
- **Vie privée** : en affichant une carte, le navigateur contacte les serveurs OSM, qui voient l'adresse IP et la zone consultée. Un avertissement est affiché sous chaque carte, et rien n'est chargé avant le clic.
- Les distances de livraison restent calculées **côté serveur** à vol d'oiseau : la carte sert à choisir un point, jamais à fixer un prix.
- Le tracé pharmacie → client est une ligne droite, **pas un itinéraire routier**. Pour un itinéraire, des liens vers OpenStreetMap restent proposés.

### Limites du repli
- Les serveurs de tuiles OSM sont fournis par des bénévoles, sans garantie : usage léger uniquement (repli, démonstration, développement).
- Le tracé pharmacie → client est une ligne droite sur les deux cartes, **pas un itinéraire routier** : les liens « Itinéraire » ouvrent Google Maps ou OpenStreetMap pour cela.

## Vérifié / non vérifié
- **Google Maps (logique PharmaLoc)** : test de fumée en DOM simulé avec un faux `google.maps` (`frontend/scripts/gmap-smoke.ts`, 38 contrôles) : URL et paramètres du script, chargement unique, échec réseau et nouvel essai, Map ID, repères et pastilles, popups sans injection, mise à jour sans recréation, tracé, clic et glisser → position, cadrage et plafond de zoom, nettoyage, clé refusée, liens d'itinéraire.
- **Repli dans un vrai navigateur** (Chrome sans interface, site construit avec une fausse clé) : script Google demandé seulement après le clic ; Google injoignable → OpenStreetMap ; clé refusée (`gm_authFailure`) → OpenStreetMap en moins d'une seconde, sans nouvel essai ; clic sur la carte → position choisie ; aucune erreur JavaScript.
- **OpenStreetMap** : `frontend/scripts/map-smoke.ts` (19 contrôles), inchangé et vert.
- **NON vérifié** : le rendu réel de Google Maps avec une vraie clé (aucun accès aux serveurs Google depuis l'environnement de test). À faire après avoir mis la clé sur Vercel : ouvrir chaque carte (recherche, panier, suivi, livreur, admin, inscription), déplacer un repère, regarder la console du navigateur (avertissements CSP).

Lancer les tests : `cd frontend && npm i --no-save jsdom tsx && npx tsx scripts/gmap-smoke.ts && npx tsx scripts/map-smoke.ts`
