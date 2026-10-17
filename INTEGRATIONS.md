# Connecter le logiciel de gestion de la pharmacie à PharmaLoc

PharmaLoc affiche le stock **réel** des pharmacies. Beaucoup de pharmacies tiennent déjà ce stock dans un logiciel de gestion : plutôt que de le ressaisir, PharmaLoc peut le **recevoir** automatiquement.

## Principes (valables pour tous les cas)
- **Sens unique, lecture seule.** PharmaLoc reçoit des quantités ; il n'écrit **jamais** dans le logiciel de la pharmacie.
- **Données minimales.** Code produit, quantité, prix, lot, péremption. Aucune donnée de patient, aucune vente.
- **Un cœur commun** (`backend/src/modules/integrations/sync.service.ts`) : quelle que soit la porte d'entrée, un produit est relié à notre catalogue par **code-barres** (ou par une association faite par le pharmacien), puis sa quantité est alignée sur celle du logiciel.
- **Rien ne casse le stock en cours** : une quantité n'est jamais ramenée sous les unités déjà **réservées** par des commandes (un avertissement est journalisé), et un événement plus ancien que le dernier appliqué est ignoré.
- **Tout est visible** : page *Connexions logiciel* (état, dernière synchro, journal, erreurs, produits à associer).

## Quel cas choisir ?
| Mon logiciel… | Choix dans PharmaLoc |
|---|---|
| a une **API** et/ou des **webhooks** (**cas A**) | *Webhooks* (le logiciel prévient PharmaLoc) ou *API du logiciel* (PharmaLoc la consulte) |
| donne seulement accès à sa **base de données** (**cas B**) | *Agent local* avec une source SQL en lecture seule |
| est installé sur le poste, **sans API** (**cas C**) | *Agent local* avec un export CSV automatique, ou *Import de fichier* (rien à installer) |

---
## Cas A : webhooks (le logiciel pousse les changements)
Créez une connexion **Webhooks** : PharmaLoc affiche **une seule fois** l'adresse et le **secret de signature**.

Chaque envoi est un `POST` JSON vers `/api/webhooks/integrations/<id>` :
```json
{ "eventId": "evt-000123", "mode": "delta", "occurredAt": "2026-10-17T10:15:00Z",
  "items": [ { "code": "6150000000018", "quantity": 70, "price": 1800, "batchNumber": "L42", "expirationDate": "2028-05-31" } ] }
```
- `eventId` (obligatoire, ≤ 100 car.) : un même `eventId` n'est appliqué **qu'une fois** ; les renvois automatiques du logiciel sont donc sans danger. Si le traitement échoue, l'événement n'est pas marqué traité et peut être renvoyé.
- `mode` : `delta` (seuls les produits listés changent) ou `snapshot` (liste complète). Une liste vide est **refusée**. Les produits absents d'un `snapshot` ne sont mis à 0 que si la connexion a l'option *zeroMissing* (à n'activer que si le logiciel envoie toujours la liste entière).
- En-têtes : `X-PharmaLoc-Timestamp` (secondes Unix ; rejet au-delà de 5 min, anti-rejeu) et `X-PharmaLoc-Signature: sha256=<hex>` où `hex = HMAC-SHA256(secret, timestamp + "." + corpsBrut)`.
```js
const ts = String(Math.floor(Date.now() / 1000));
const sig = crypto.createHmac('sha256', SECRET).update(`${ts}.${rawBody}`).digest('hex');
// fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pharmaloc-timestamp': ts, 'x-pharmaloc-signature': `sha256=${sig}` }, body: rawBody })
```
- Réponses : `200` (appliqué, ou `{duplicate:true}`), `401` signature/horodatage/intégration invalides (**même message** dans tous les cas), `409` connexion en pause, `422` envoi invalide, `429` synchronisation déjà en cours (réessayer).
- **Format propriétaire** : si le logiciel ne sait pas produire le format ci-dessus, renseignez la *correspondance des champs* (ex. `itemsPath: "data.products"`, `code: "sku"`, `quantity: "stock.qty"`) : aucun code à écrire.
- *Renouveler le secret* : l'ancien cesse immédiatement de fonctionner.

## Cas A : API du logiciel (PharmaLoc la consulte)
Créez une connexion **API du logiciel** : adresse `https://…`, chemin, authentification (jeton Bearer, clé dans un en-tête, ou identifiant/mot de passe), période (5 à 1440 min), correspondance des champs.
- Les identifiants sont **chiffrés** (AES-256-GCM) et jamais renvoyés. Le serveur doit avoir `INTEGRATION_ENCRYPTION_KEY` (`openssl rand -hex 32`) ; sans elle, seule une API sans authentification est acceptée.
- **Protection SSRF** : `https` obligatoire, pas d'identifiants dans l'URL, adresses internes refusées (localhost, 10.x, 192.168.x, 169.254.x…), chaque adresse résolue est revérifiée **au moment de la connexion** (anti « DNS rebinding »), redirections refusées, délai 15 s, réponse ≤ 5 Mo.
- Après **5 échecs de suite**, la connexion passe « en erreur » et la pharmacie est prévenue ; un succès (ou *Synchroniser maintenant*) la réactive.

---
## Cas B et C : l'agent local
Une base de pharmacie est sur le réseau **local** : PharmaLoc (en ligne) ne peut pas s'y connecter, et on ne doit pas l'exposer sur Internet. C'est donc un petit programme **installé chez la pharmacie** qui lit les données et les envoie à PharmaLoc en HTTPS. **Les identifiants de la base ne quittent jamais le poste.**

Dossier `agent/` (Node.js ≥ 22.5, aucune dépendance pour le CSV et SQLite) :
```
node pharmaloc-agent.mjs init     # écrit agent.config.json (à compléter)
node pharmaloc-agent.mjs check    # teste PharmaLoc ET la lecture de la source, sans rien envoyer
node pharmaloc-agent.mjs once     # une synchronisation
node pharmaloc-agent.mjs run      # en continu (toutes les N minutes)
```
1. Créez une connexion **Agent local** dans PharmaLoc : la **clé** `pla_…` est affichée **une seule fois** (seul son hachage est conservé).
2. Dans `agent.config.json` : `serverUrl` (https), `agentKey`, `intervalMinutes`, `fullSyncEveryHours`, `source`.
3. Lancez `check`, puis `once`, puis installez `run` comme service (voir `agent/README.md`).

**Source CSV (cas C)** : le logiciel exporte régulièrement un fichier (paramétrable dans la plupart des logiciels, ou via le planificateur Windows). Colonnes reconnues automatiquement (code/CIP/EAN, désignation, quantité/stock/Qté, prix, lot, péremption) ; sinon `source.columns`. `encoding: "windows-1252"` pour les fichiers Windows accentués.

**Source SQL (cas B)** : `driver` = `sqlite` (intégré), `postgres` (`npm install pg`), `mysql` (`npm install mysql2`) ou `mssql` (`npm install mssql`), `connection` et une requête **SELECT** qui nomme les colonnes `code`, `quantity` (et `name`, `price`, `batchNumber`, `expirationDate`) :
```json
{ "type": "sql", "driver": "postgres",
  "connection": { "host": "127.0.0.1", "user": "pharmaloc_lecture", "password": "…", "database": "pharmacie" },
  "query": "SELECT cip AS code, designation AS name, stock AS quantity, prix AS price FROM produits" }
```
Sécurité : l'agent refuse toute requête qui n'est pas un `SELECT` simple (pas de `;`, de commentaire, d'`INSERT/UPDATE/DELETE/DROP/EXEC/INTO`…) et ouvre la session en lecture seule quand le pilote le permet. **Créez en plus un compte SQL en lecture seule** (seule vraie garantie) et vérifiez avec l'éditeur du logiciel que lire sa base ne contrevient pas à votre contrat.

**Économie et robustesse** : l'agent n'envoie que les lignes **modifiées** (empreintes dans `agent-state.json`), par lots de 500, et refait un envoi **complet** toutes les `fullSyncEveryHours` pour corriger toute dérive. Réseau coupé : reprises, puis nouvel essai au cycle suivant, sans rien perdre. Si l'agent ne contacte plus PharmaLoc pendant 24 h, la pharmacie est prévenue.

## Import de fichier (cas C sans rien installer)
Connexion **Import de fichier** : *Détails → Importer* un export CSV (UTF-8 ou Windows). *Quelques produits* ne touche pas aux autres ; *Stock complet* peut, si l'option est cochée, remettre à zéro les absents.

## Associer les produits
Un produit du logiciel dont le code n'est pas un code-barres connu de PharmaLoc est mis de côté dans **« Produits à associer »** : le pharmacien cherche le médicament PharmaLoc correspondant et valide ; la dernière quantité reçue est appliquée et l'association sert pour la suite. *Ignorer* le retire de la liste. (Le catalogue lui-même reste géré par l'administration.)

## Ce que fait exactement une synchronisation
- Quantité du logiciel **supérieure** : une entrée est ajoutée (lot et péremption du logiciel s'ils sont fournis ; sinon lot « SYNC-SANS-DATE », péremption fixe 2099 : **aucune alerte de péremption** pour ces unités).
- **Inférieure** : sortie des lots les plus proches de la péremption, jamais sous les unités réservées.
- Le **prix** du logiciel remplace le prix PharmaLoc. Chaque changement laisse un mouvement de stock `adjustment` (référence `SYNC-<connexion>`).
- Une synchronisation à la fois par pharmacie (verrou de 2 min) ; journal de 30 jours ; tâche d'entretien toutes les 15 min (relève des API, agents silencieux, purge).

## Dernier recours : automatisation de l'interface : non fournie
Piloter l'écran du logiciel (clics simulés) casse à chaque mise à jour, peut être interdit par le contrat de l'éditeur et manipule un poste où se trouvent des données de patients. Si ni API, ni base, ni export n'est possible, la solution raisonnable est l'**import de fichier** (export manuel) ou de demander à l'éditeur d'activer un export planifié.

## Limites à connaître
- **Sens unique** : une vente faite *via PharmaLoc* doit aussi être saisie dans le logiciel de la pharmacie ; sinon la prochaine synchronisation ramènera la quantité de PharmaLoc à celle (non diminuée) du logiciel. Tant que la commande est en cours, ses unités restent réservées. Une évolution possible est d'envoyer au logiciel les ventes PharmaLoc, mais cela suppose une API d'écriture de l'éditeur.
- Une fois un logiciel connecté, il fait foi : évitez de modifier le stock à la main dans PharmaLoc.
- **Non testé avec un logiciel réel** : les formats des logiciels du marché (Winpharma, LGPI, etc.) ne sont pas documentés ici ; la correspondance des champs et le CSV servent justement à les adapter. Les tests couvrent le serveur, l'agent (CSV, SQLite) et les signatures, sur FerretDB ; les pilotes `pg`, `mysql2`, `mssql` n'ont pas été exécutés. **Performance non mesurée sur MongoDB** : sur FerretDB (utilisé pour nos tests), l'écriture de centaines de produits inconnus est lente car cette base n'exploite pas l'index pour les upserts (18 s pour 500 produits) ; MongoDB l'exploite, mais à valider avec le stock complet (quelques milliers de produits) d'une vraie pharmacie. L'agent envoie par lots de 500 pour garder chaque requête courte.
