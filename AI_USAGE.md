# AI_USAGE - Déclaration d'utilisation de l'IA (art. 6 du règlement)

**Dans le produit** : aucune fonctionnalité d'IA. PharmaLoc n'inclut ni assistant médical ni diagnostic. La prévision de rupture est un calcul arithmétique documenté (ventes sur 14 jours ÷ 14, stock ÷ consommation moyenne).

**Pendant le développement** : l'assistant **Claude (Anthropic)** a été utilisé comme outil d'aide au développement.

| Partie du projet | Usage de l'IA |
|---|---|
| Backend : auth, rôles, modèles, services de stock/commandes/livraison, événements | Génération du code initial, relue, exécutée et corrigée avec les tests |
| Tests (220 automatisés : API, sécurité, livraison, comptes, connexions logiciel, agent) | Rédaction des scénarios et des cas limites |
| Frontend : pages patient, pharmacien, livreur, admin, composants | Génération du code initial |
| Données de démonstration (seed) | Génération |
| Documentation (API, base, sécurité, déploiement, démo) | Rédaction assistée |
| Audit de sécurité et correctifs : vérification d'ordonnance, abandon / échec de livraison et retour en stock, déverrouillage du code, mot de passe (changement, oubli, lien à usage unique, liste des demandes pour l'admin), export et suppression de compte, garde-fous des paiements, tâche d'entretien, création d'un admin en ligne de commande | Analyse et génération du code, exécuté et vérifié par les tests automatiques |
| Connexion aux logiciels de pharmacie : webhooks signés, API distante, import CSV, **agent local** (dossier `agent/`), page « Connexions logiciel » | Conception et génération du code, exécuté et vérifié par les tests automatiques et un essai sur serveur réel |
| Intégration continue (GitHub Actions), version déployée dans `/api/health` | Génération |
| Carte Google Maps (contrôleur Google, choix du fournisseur et repli OpenStreetMap, liens d'itinéraire, CSP, tests de la carte) | Conception et génération du code, vérifiées par un test simulé et des essais dans un navigateur sans interface |
| Analyse des licences | Scan des dépendances installées et neutralisation de `sharp` (LGPL) et `lightningcss` (MPL) |

Les outils de test (serveur compatible MongoDB pour l'exécution locale des tests) ne sont pas livrés avec le projet.

**État de la relecture par l'équipe : à compléter avant la soumission** (une déclaration inexacte entraîne la disqualification, art. 6 et 10).

> **L'équipe doit relire, comprendre et pouvoir expliquer l'ensemble du code** (critère « maîtrise » de l'annexe 1). Compléter ce tableau pour toute autre assistance IA utilisée.
