# PROGRESS - état réel du projet

Légende : [x] fait ET testé · [~] partiel / non vérifié · [ ] à faire. Dernière mise à jour : 2026-12-06 (session 12).
**Deadline de soumission : 25 oct 2026 à 17 h 00 (Dakar = GMT)** ; vote des pairs 25 oct 18 h → 26 oct 23 h 59 (OBLIGATOIRE pour chaque membre). Voir `REGLEMENT_CADEV.md` (corrigé le 2026-10-18 d'après le texte officiel).

## Phases 1 à 5 + seed : TERMINÉES côté backend (89 tests verts + 1 test de concurrence réservé à MongoDB réel)
- [x] P1 Fondations : auth (register patient / login / refresh / logout / me), RBAC serveur, users admin, audit, sécurité, health
- [x] P2 Catalogue et stock : Pharmacy, Medicine, Supplier, Stock + StockBatch (lots/FEFO) + StockMovement, service de stock atomique, routes, recherche patient (distance, filtres, ouverture, quartier/ville)
- [x] P3 Réception fournisseur (POST /api/supplier-deliveries), réservation / libération, alertes (faible, rupture, expiration proche, expirés, prévision, anomalie), événements, notifications, vente de produit expiré impossible
- [x] P4 Prévision (ventes 14 j) + suggestion de réapprovisionnement (accepter / modifier / refuser, jamais de commande auto)
- [x] P5 Commandes (machine d'états atomique), livraison (prise atomique, pickup = vente, OTP HMAC 5 essais), PaymentService + fournisseur DEMO, remboursement à l'annulation, avis
- [x] Dashboards pharmacien et admin (API), audit-logs, notifications
- [x] Seed DEMO (`npm run seed:reset`) : 5 pharmacies, 20 médicaments, scénarios 1-3, commandes à tous les statuts. **Vérifié** : serveur réel démarré sur la base DEMO, scénarios rejoués par HTTP (20+100=120, doublon 409, Ibuprofène 30 / 10 par jour / 3 j / suggestion 100)
## Phase 6 Frontend : écrit, COMPILE (17 routes), **non testé dans un navigateur**
- [~] Patient : accueil, recherche + géoloc consentie + filtres, panier/checkout, suivi, notifications, connexion/inscription
- [~] Pharmacien : dashboard (graphiques SVG), stock + prévision, nouvelle livraison (+ saisie code-barres manuelle), commandes, réappro, mouvements
- [~] Livreur, Admin (aperçu, pharmacies, utilisateurs, livreurs, audit)
- [ ] **À FAIRE EN PRIORITÉ** : test manuel complet dans un navigateur (scénarios de DEMO.md), corrections UX ; scan caméra du code-barres (saisie manuelle OK) ; accessibilité/mobile à vérifier
## Phase 7 : livraison
- [x] Docs : README, ARCHITECTURE, API, DATABASE, SECURITY, DEPLOYMENT, DEMO, LICENSES, AI_USAGE ; Dockerfiles + docker-compose (non testés, pas de Docker ici)
- [ ] Déploiement réel sur Datacloud (aucune info produit : DEPLOYMENT.md à compléter) ; MongoDB réel ; tester `MONGO_REAL=1 npm test` ; seed sur la base de démo en ligne
- [ ] Soumission : preuve d'achat Datacloud, déclaration composants/licences/IA, déclaration de titularité de chaque membre
## Session 3 : ajouts (118 tests verts + 1 réservé à MongoDB réel)
- [x] Inscription par type : patient (immédiat), pharmacie et livreur (en attente de validation admin) ; file « Demandes » dans l'admin ; écran d'attente qui se met à jour seul
- [x] Frais de livraison à la distance (formule serveur, devis public, hors-zone refusé, réglage par la pharmacie via la page Paramètres)
- [x] Le patient envoie sa position au livreur (volontaire, masquée à la pharmacie/admin, effacée à la fin)
- [~] Frontend de ces trois ajouts : compile, **non testé dans un navigateur**
- [x] Cartes Leaflet + OSM (recherche, panier avec repère déplaçable, suivi, livreur, admin, inscription pharmacie) : conformité à la politique des tuiles documentée (`CARTOGRAPHIE.md`), test jsdom 19/19 ; **rendu visuel non vérifié dans un vrai navigateur**
- [x] Horaires par jour (éditeur semaine, statut « ouverte jusqu'à… / ouvre demain… ») ; partage du numéro du patient avec le livreur (+ demande par le livreur, refus possible) ; **141 tests verts**
- [x] **Répartition automatique de l'argent** (médicaments → pharmacie, frais → livreur), registre des espèces, comptes de réception, pages Paiements / Mes gains / Finances ; **159 tests verts**. Mode DEMO uniquement (`PAIEMENTS.md` §5 pour le réel)
- [ ] Décider qui supporte les frais du prestataire et une éventuelle commission (non modélisé)
- [ ] Renseigner `NEXT_PUBLIC_CONTACT_EMAIL` (contact recommandé par la politique OSM)
- [ ] Redéployer (Render/Vercel) puis `seed:reset` pour obtenir les tarifs et les demandes de démonstration

## Non fait / limites assumées
Signalements (admin) ; téléversement d'ordonnance ; cookies httpOnly ; 2FA ; paiement réel (DEMO seulement) ; shadcn/ui officiel (composants maison de style équivalent) ; tests frontend automatisés.

## Prochaine action précise
1) Lancer backend + frontend en local avec une vraie MongoDB, passer DEMO.md en entier dans un navigateur, noter les bugs. 2) Corriger. 3) Déployer sur Datacloud. 4) Répétition de la démo (3 min) + chaque membre sait expliquer l'architecture.

## Audit du 2026-10-16 : lot 1 corrigé (162 tests verts + 1 réservé à MongoDB réel)
- [x] Boutons DEMO (admin) derrière `NEXT_PUBLIC_DEMO_MODE` ; docs mises à jour (README, DEPLOYMENT, SECURITY, API)
- [x] Catalogue = admin seulement ; vue minimale des demandes de livraison ; hash factice au bon coût ; `ORDER_CODE_SECRET` ; 3 tests ajoutes (`tests/audit-fixes.test.ts`)
- [ ] **Restent a faire (audit)** : etape obligatoire « ordonnance verifiee » avant `ready` ; deverrouillage apres 5 codes errones + abandon/echec de livraison ; mot de passe oublie ; test de concurrence sur MongoDB reel ; job de reconciliation (reglements, payouts `processing`) ; test navigateur de DEMO.md ; verifier la date limite reelle (25 ou 31 oct.)
- [ ] Verifier sur le site en ligne : redeployer le frontend SANS `NEXT_PUBLIC_DEMO_MODE` ou avec une base purement fictive ; relancer le seed

## Audit - lot 2 (2026-10-17) : 183 tests verts + 1 réservé à MongoDB réel
- [x] Ordonnance vérifiée avant « prête » ; abandon / échec de livraison / retour en stock ; déverrouillage du code
- [x] Changement / oubli / réinitialisation de mot de passe ; export et suppression de compte ; page « Mon compte »
- [x] Paiements : démarrage refusé sur fournisseur inconnu, remboursement jamais silencieux, compte de versement tracé ; tâche d'entretien (versements bloqués, commandes orphelines, rattrapage)
- [x] Rollback de réception non destructif ; livreurs prévenus par rayon ; limiteur de connexion IP+email ; N° d'agrément non public ; CSP en rapport seul + X-Frame-Options + Permissions-Policy ; CI GitHub Actions sur MongoDB 7
- [ ] **À faire par l'équipe** : (1) dérouler les 6 scénarios ajoutés à DEMO.md dans un navigateur (aucun navigateur n'était disponible pour tester l'interface visuellement) ; (2) vérifier que la CI passe, surtout le test de concurrence sur MongoDB réel (il ÉCHOUE sur FerretDB, attendu) ; (3) regarder la console du navigateur pour les violations CSP puis renommer l'en-tête en `Content-Security-Policy` ; (4) redéployer le frontend sans `NEXT_PUBLIC_DEMO_MODE` ou sur une base fictive ; (5) confirmer la date limite (25 ou 31 oct.)
- Non fait volontairement : rotation du refresh token (voir D-37), transactions MongoDB, pagination en base des listes admin/pharmacies, e-mail transactionnel, téléversement d'ordonnance

## Connexions logiciel (2026-10-17) : cas A, B et C : 209 tests verts + 1 réservé à MongoDB réel
- [x] Backend `modules/integrations/*` + `models/Integration.ts` ; agent `agent/` ; page `/pharmacien/connexions` ; `INTEGRATIONS.md`
- [x] Vérifié sur la pile réelle (API + agent CLI + webhook signé) ; NON vérifié : logiciel réel d'éditeur, pilotes pg/mysql2/mssql, rendu navigateur de la page, débit sur MongoDB réel avec un stock complet
- [ ] À faire : déployer avec `INTEGRATION_ENCRYPTION_KEY` (la sauvegarder) ; tester avec le vrai logiciel d'une pharmacie pilote (formats, encodage, fréquence d'export) ; décider si les ventes PharmaLoc doivent être renvoyées au logiciel (nécessite une API d'écriture de l'éditeur)

## AVANT LE 25 OCT 2026, 17 h 00 (Dakar) - liste de contrôle (règlement officiel)
- [ ] **Datacloud** (guide prêt : `DEPLOY_DATACLOUD.md`, `docker-compose.prod.yml`) : acheter ET utiliser au moins 1 produit/service Datacloud pour le déploiement (condition de RECEVABILITÉ ; code promo -40 % jusqu'à la clôture, VPS hors Dakar exclus). Aujourd'hui l'API est sur Render, le site sur Vercel, la base sur Atlas : **insuffisant seul**.
- [ ] Déploiement en ligne stable et rapide du 25 oct au 2 nov (Render gratuit s'endort : première requête ~1 min)
- [ ] Parcours complet de `DEMO.md` dans un navigateur
- [ ] Déclarations : `AI_USAGE.md` (relu et exact), `LICENSES.md` (scan du 2026-10-18 : 278 paquets, aucune GPL/LGPL/AGPL), **titularité de chaque membre**, composants tiers
- [ ] Vérifier que le code a été créé pendant le Concours (1er commit après le 29 sept) ; déclarer tout code antérieur
- [ ] Relire les encadrés du règlement sur la plateforme (prix, cession des droits)
- [ ] Soumettre sur la plateforme (viser le 24 oct)
- [ ] **25 oct 18 h → 26 oct 23 h 59 : CHAQUE membre vote** (sinon projet exclu)
- [ ] Décider du dépôt GitHub public/privé (voir art. 9) en demandant à cadev@systalink.com comment le jury lit le code

## Session 12 (2026-12-06) : correctifs après audit : 221 tests verts + 1 réservé à MongoDB réel
- [x] Fuite de stock réservé sur commande orpheline à moitié réservée (D-47) ; test qui échoue sur l'ancien code et passe sur le nouveau
- [x] Dépendances : next 16.5.0, mongoose 8.24.12, zod 4.6.7 (D-46) ; `npm audit` : 0 vulnérabilité backend et frontend ; typecheck et `next build` OK ; `LICENSES.md` régénéré (aucune GPL/LGPL/AGPL)
- [ ] À faire : vérifier la CI sur MongoDB réel (test de concurrence) ; vérifier l'interface dans un navigateur après la montée de Next.js
- [ ] Recommandé (non fait) : jeton de rafraîchissement en cookie HttpOnly ou CSP appliquée (aujourd'hui en rapport seul) ; `sanitizeFilter` + validation Zod de `pharmacyId` dans `integrations.routes.ts`

## Session 12 (suite, 2026-12-06) : carte Google Maps
- [x] Google Maps si clé, repli OSM automatique (D-48) ; liens d'itinéraire Google ; CSP ; build Docker
- [x] Tests : `scripts/gmap-smoke.ts` (38 contrôles, faux google.maps), `scripts/map-smoke.ts` (19, inchangé) ; Chrome sans interface : repli sur réseau coupé et sur clé refusée, clic → position, 0 erreur JS ; tsc + build avec et sans clé
- [ ] **À faire par l'équipe** : créer la clé (restreinte au domaine Vercel + Maps JavaScript API), un Map ID, plafonner le quota, les mettre dans Vercel puis redéployer (`CARTOGRAPHIE.md` § Mettre Google Maps en service)
- [ ] Vérifier dans un navigateur avec la VRAIE clé : chaque carte, glisser un repère, console (CSP)
