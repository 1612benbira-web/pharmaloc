# Agent local PharmaLoc

Lit le stock du logiciel de la pharmacie (export CSV ou base de données **en lecture seule**) et l'envoie à PharmaLoc en HTTPS. Guide complet : `../INTEGRATIONS.md`.

## Installation (Windows)
1. Installez Node.js 22 LTS (https://nodejs.org).
2. Copiez ce dossier `agent/` sur le poste de la pharmacie (ex. `C:\PharmaLocAgent`).
3. Dans PharmaLoc : *Connexions logiciel → Agent local* : copiez la **clé** affichée (une seule fois).
4. `node pharmaloc-agent.mjs init` puis éditez `agent.config.json` (adresse du serveur, clé, source).
5. `node pharmaloc-agent.mjs check` : doit afficher « PharmaLoc joint » et un aperçu des produits lus.
6. `node pharmaloc-agent.mjs once` : première synchronisation.

## Lancer en continu
- **Planificateur de tâches Windows** : tâche « à l'ouverture de session » ou « au démarrage » exécutant `node C:\PharmaLocAgent\pharmaloc-agent.mjs run --config C:\PharmaLocAgent\agent.config.json`.
- Ou comme service avec NSSM (https://nssm.cc) : `nssm install PharmaLocAgent "C:\Program Files\nodejs\node.exe" "C:\PharmaLocAgent\pharmaloc-agent.mjs" run`.
- Linux : unité `systemd` ou `cron` (`*/5 * * * * node … once`).

## Sécurité
- `agent.config.json` contient la clé (et, pour une source SQL, les identifiants de la base) : réservez-le au compte qui lance l'agent (créé en `600` ; sous Windows, retirez les droits des autres utilisateurs). Ne le copiez nulle part.
- Utilisez un compte SQL **en lecture seule**. Les requêtes autres que `SELECT` sont refusées par l'agent.
- Clé perdue ou compromise : *Renouveler le secret* dans PharmaLoc (l'ancienne cesse aussitôt de fonctionner) et mettez à jour la configuration.
- Pilotes SQL : `npm install pg` / `mysql2` / `mssql` dans ce dossier si besoin (SQLite et CSV : rien à installer).

## En cas de problème
| Message | Cause probable |
|---|---|
| Clé refusée par PharmaLoc | clé erronée ou renouvelée |
| Connexion en pause côté PharmaLoc | le pharmacien l'a mise en pause |
| Colonne(s) introuvable(s) | renseigner `source.columns` avec les en-têtes affichés |
| PharmaLoc injoignable | réseau ; l'agent réessaie à chaque cycle sans rien perdre |
