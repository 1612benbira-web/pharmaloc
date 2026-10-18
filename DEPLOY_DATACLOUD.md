# Déployer PharmaLoc sur un VPS Datacloud (Dakar, Ubuntu 22.04)

Objectif : mettre en ligne le site **et** l'API sur un VPS Datacloud, avec HTTPS, base de données et sauvegardes. C'est ce déploiement qui satisfait la condition de recevabilité du règlement (article 6 : au moins un produit ou service Datacloud acquis et utilisé).

> **Limites de ce guide.** Il a été écrit sans accès à l'interface de Datacloud : les étapes « commander le VPS » et « pare-feu du fournisseur » sont à adapter. La configuration (compose, Caddy, variables) a été validée avec les outils officiels, et l'API a été exécutée en mode production avec ses seules dépendances de production, mais **les images Docker n'ont pas été construites ni lancées sur un vrai serveur avant votre déploiement** (la CI de GitHub les construit à chaque envoi : onglet *Actions*, job « docker »).

## Architecture
```
Internet --443--> Caddy (HTTPS automatique) --/api/*--> API (Express)  --> MongoDB (réseau interne, authentifié)
                                            \--tout le reste--> Site (Next.js)
```
Un seul nom de domaine. Seuls les ports 80 et 443 sont ouverts : la base, l'API et le site ne sont pas joignables directement.

## Étape 0 : commander le VPS (avant tout)
1. Dans votre compte Datacloud : un **VPS à Dakar** (la remise de 40 % ne s'applique pas aux VPS hors Dakar), **Ubuntu 22.04**.
2. Appliquez le **code promotionnel** communiqué à votre équipe (valable jusqu'à la clôture des soumissions).
3. **Taille** (estimation, non mesurée) : 2 vCPU et 4 Go de RAM sont confortables. Avec 2 Go, ajoutez le swap de l'étape 3 : la première construction sera longue (10 à 15 min).
4. **Conservez la preuve d'achat** (facture ou capture du produit commandé) pour la soumission.
5. Notez l'**adresse IP** du VPS et le mode de connexion (mot de passe root ou clé SSH).

## Étape 1 : nom de domaine
Caddy a besoin d'un nom pour obtenir le certificat HTTPS.
- **Vous avez un domaine** : créez un enregistrement DNS **A** `pharmaloc` (ou `@`) vers l'IP du VPS. Attendez la propagation (quelques minutes à quelques heures).
- **Sinon, solution provisoire** : utilisez l'IP écrite avec des tirets suivie de `.sslip.io`. Pour l'IP `41.82.10.20`, le nom est `41-82-10-20.sslip.io` (service public gratuit qui renvoie vers cette IP). Il peut ne plus fonctionner si ce service a un problème : préférez un vrai domaine pour la démo finale.

Vérifiez depuis votre PC (PowerShell) :
```powershell
nslookup 41-82-10-20.sslip.io
```
La réponse doit contenir l'IP de votre VPS.

## Étape 2 : première connexion et sécurisation
Depuis PowerShell sur votre PC (remplacez `IP`) :
```powershell
ssh root@IP
```
Si votre fournisseur vous donne un autre utilisateur (par exemple `ubuntu`), utilisez-le et faites précéder les commandes suivantes de `sudo`.

Sur le serveur :
```bash
apt update && apt -y upgrade
adduser deploy                     # choisissez un mot de passe solide quand il est demandé
usermod -aG sudo deploy

ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
```
**Ouvrez aussi les ports 80 et 443 dans le pare-feu du panneau Datacloud s'il en existe un** (sinon Caddy ne pourra pas obtenir le certificat).

*(Recommandé)* connexion par clé SSH, depuis votre PC :
```powershell
ssh-keygen -t ed25519
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh root@IP "mkdir -p /home/deploy/.ssh && cat >> /home/deploy/.ssh/authorized_keys && chown -R deploy:deploy /home/deploy/.ssh && chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys"
ssh deploy@IP
```
Ne désactivez la connexion par mot de passe qu'après avoir **vérifié dans une seconde fenêtre** que `ssh deploy@IP` fonctionne par clé : sinon vous risquez de vous enfermer dehors.

## Étape 3 : swap (si le VPS a 2 Go de RAM ou moins)
```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## Étape 4 : installer Docker (dépôt officiel, Ubuntu 22.04)
```bash
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker deploy
```
**Déconnectez-vous puis reconnectez-vous** (`exit`, puis `ssh deploy@IP`) pour que le groupe `docker` soit pris en compte. Test : `docker run --rm hello-world`.

## Étape 5 : récupérer le code
```bash
cd ~
git clone https://github.com/1612benbira-web/pharmaloc.git
cd pharmaloc
```
(Si le dépôt devient privé : utilisez une clé de déploiement ou un jeton d'accès GitHub.)

## Étape 6 : configurer les secrets
```bash
cp deploy/.env.prod.example .env
for k in MONGO_PASSWORD JWT_ACCESS_SECRET JWT_REFRESH_SECRET ORDER_CODE_SECRET INTEGRATION_ENCRYPTION_KEY; do sed -i "s|^$k=.*|$k=$(openssl rand -hex 32)|" .env; done
sed -i 's|^DOMAIN=.*|DOMAIN=41-82-10-20.sslip.io|' .env      # mettez VOTRE nom de domaine
chmod 600 .env
grep -c CHANGE_ME .env      # doit afficher 0
```
Options à régler dans `.env` (`nano .env`) :
- `DEMO_MODE=true` affiche les boutons « Comptes DEMO » (admin compris) : **seulement si la base ne contient que des données fictives**. Ces comptes ont un mot de passe public (`Demo1234`) : n'importe qui peut se connecter en administrateur.

**Sauvegardez le contenu de `.env` ailleurs** (gestionnaire de mots de passe). Deux pièges :
- `MONGO_PASSWORD` n'est appliqué qu'à la **toute première** création de la base : le modifier ensuite casse la connexion de l'API (il faudrait aussi changer le mot de passe dans MongoDB, ou détruire les données).
- Perdre `INTEGRATION_ENCRYPTION_KEY` rend illisibles les identifiants de logiciels tiers enregistrés.

## Étape 7 : démarrer
```bash
bash deploy/update.sh
```
La première construction prend 5 à 15 minutes. Le script reconstruit les images, démarre tout, puis affiche la réponse de `/api/health` avec la version. Suivi en direct dans une autre fenêtre : `docker compose logs -f --tail=50 caddy api`. État : `docker compose ps` (tous les services doivent être `running`, la base `healthy`).

Vérifiez depuis votre PC :
```powershell
Invoke-RestMethod https://VOTRE-DOMAINE/api/health
```
Vous devez voir `status: ok` et `version` (7 premiers caractères du commit). Ouvrez ensuite `https://VOTRE-DOMAINE` dans le navigateur.

## Étape 8 : créer les données et votre administrateur
```bash
# Données de démonstration FICTIVES (sur base vide seulement ; refusé si la base contient déjà des données)
docker compose run --rm -e SEED_ALLOW_PRODUCTION=1 api node dist/seed/seed.js

# Votre compte administrateur (le mot de passe est demandé de façon masquée)
docker compose run --rm -it api node dist/scripts/admin.js --email 1612benbira@gmail.com --first "Ben" --last "Bop"
```
Le seed affiche les comptes de démonstration (`admin@pharmaloc.sn`, `patient@pharmaloc.sn`, etc., mot de passe `Demo1234`). Si `DEMO_MODE=false`, **désactivez `admin@pharmaloc.sn`** dans *Administration → Utilisateurs* (ou ne lancez pas le seed et créez vos propres données).

## Étape 9 : sauvegardes
```bash
bash deploy/backup.sh                       # test : doit afficher le fichier créé
crontab -e
```
Ajoutez la ligne (sauvegarde chaque nuit à 3 h, conservée 14 jours) :
```
0 3 * * * cd /home/deploy/pharmaloc && bash deploy/backup.sh >> /home/deploy/sauvegarde.log 2>&1
```
Les sauvegardes sont dans `~/sauvegardes-pharmaloc/`. **Copiez-les hors du serveur** de temps en temps (depuis votre PC : `scp deploy@IP:sauvegardes-pharmaloc/*.gz .`), ou utilisez un instantané (snapshot) du panneau Datacloud s'il existe. Restauration : `bash deploy/restore.sh chemin/du/fichier.archive.gz` (remplace toutes les données, demande confirmation).

## Étape 10 : mises à jour
Après un `git push` depuis votre PC :
```bash
cd ~/pharmaloc && bash deploy/update.sh
```
Le script affiche la version déployée : comparez-la au `git rev-parse --short HEAD` de votre PC.

## Pour la soumission (règlement CADEV)
- Gardez la **preuve d'achat** du VPS et notez l'**URL publique** à soumettre.
- Le site doit rester **en ligne et rapide jusqu'au 2 novembre au moins** (vote des pairs, vote du public, jury). Ne l'éteignez pas, ne le modifiez pas pendant ces périodes sans test.
- **Faites un essai complet dès la mise en ligne** : parcourez les scénarios de `DEMO.md` sur l'URL Datacloud.
- Les services Render et Vercel peuvent rester comme secours, mais l'URL soumise doit être celle du VPS.

## Dépannage
| Symptôme | Cause probable et remède |
|---|---|
| Le navigateur affiche une erreur de certificat, ou Caddy boucle | Le nom ne pointe pas vers l'IP (`nslookup`), ou les ports 80 / 443 sont fermés (pare-feu `ufw` ou panneau Datacloud). Journaux : `docker compose logs caddy` |
| `docker compose ps` : l'API redémarre en boucle | `docker compose logs api` : « Configuration d'environnement invalide » = une variable du `.env` est absente ou trop courte ; erreur d'authentification MongoDB = `MONGO_PASSWORD` modifié après la première création |
| Le site charge mais les données restent vides ou « Failed to fetch » | `DOMAIN` modifié après la construction : relancez `bash deploy/update.sh` (l'adresse de l'API est fixée à la construction du site) |
| La construction s'arrête (« Killed ») | Mémoire insuffisante : ajoutez le swap (étape 3) et relancez |
| `permission denied` sur docker | Vous n'avez pas rouvert la session après l'étape 4 |
| Le seed répond « La base contient déjà des données » | La base est déjà remplie : normal, ne pas relancer |
