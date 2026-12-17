# Rapport d'audit de sécurité — Rempart v1.0

Audit du 17/12/2026 · app lancée en local (`docker compose`, https://localhost:8443) · commit `4e82a6f`.
Preuves rejouables : `./preuves/audit/audit.sh` (sortie : `preuves/audit/audit-sortie.txt`).

## 1 · Synthèse

**Ce qui a été testé.** Les 21 routes de l'app (auth, 2FA, notes, fichiers, compte, admin, santé, confidentialité), sous 3 angles : sans être connecté, connecté avec un compte qui n'a pas le droit (alice sur les données de bob, alice sur `/admin`), et en tant qu'attaquant sur l'authentification. Mise en place : 3 comptes jetables par exécution.

**Comment.** (1) Cartographie des routes et des rôles en lisant `src/server.js` et `src/routes/`. (2) Lecture du code : toutes les requêtes SQL (`src/repository/`), le contrôle d'accès (`middleware/access.js`), l'upload, la session, la 2FA, le chiffrement, Docker/Caddy, les droits PostgreSQL. `npm audit` : 0 vulnérabilité. (3) Chaque piste est rejouée avec `curl` dans un script qui affiche la requête et le code de retour.

**Résultat : 6 constats, aucun critique ni haut.** Aucune faille ne donne accès aux données d'un autre utilisateur ni au rôle admin. Les constats touchent la robustesse de l'authentification (mot de passe faible accepté, verrouillage abusif, essais illimités sur la désactivation 2FA) et la disponibilité (erreur 500, pas de quota d'upload).

| # | Constat | Sévérité |
|---|---|---|
| C1 | Mot de passe de 6 caractères accepté (`123456`) — `POST /register` | Moyenne |
| C2 | Verrouillage abusif d'un compte par un tiers — `POST /login` | Moyenne |
| C3 | Essais illimités du mot de passe — `POST /2fa/disable` | Moyenne |
| C4 | Pas de quota de fichiers par compte — `POST /files` | Basse |
| C5 | Id hors plage → erreur 500 — `GET/POST /notes/:id` | Basse |
| C6 | Pas de révocation des autres sessions — `POST /logout`, 2FA | Basse |

## 2 · Les constats

### C1 · Politique de mot de passe trop faible, `POST /register`
- **Sévérité :** moyenne. Les seuls mots de passe refusés sont ceux de moins de 6 caractères : `123456`, `azerty` passent. Avec 20 essais/15 min par IP, un attaquant qui change d'IP essaie les mots de passe les plus courants sur beaucoup de comptes (password spraying). Le blocage par compte (5 essais) ne suffit pas : `123456` est le premier essai.
- **Étapes :** 1. `POST /register` avec `email=carol@…&password=123456&confirmation=123456`. 2. `POST /login` avec ces identifiants.
- **Preuve :** `login carol / 123456 : 303` (session ouverte).
- **Impact :** prise de compte des utilisateurs qui choisissent un mot de passe courant, donc lecture de leurs notes et fichiers.
- **Correctif :** `src/auth/password.js` : `MIN_LENGTH = 12` (8 au minimum, ANSSI/NIST) et refuser les mots de passe d'une liste de mots de passe courants/fuités (liste locale des 10 000 plus fréquents, ou API k-anonyme Have I Been Pwned) dans `isAcceptable`.

### C2 · Verrouillage abusif d'un compte, `POST /login`
- **Sévérité :** moyenne (disponibilité). N'importe qui, sans compte, peut empêcher une victime de se connecter : il suffit de connaître son e-mail.
- **Étapes :** 1. 5 × `POST /login` avec `email=<victime>` et un mauvais mot de passe. 2. La victime se connecte avec son bon mot de passe.
- **Preuve :** `5 échecs par l'attaquant : 401 401 401 401 401` puis `carol avec SON bon mot de passe : 429` (bloquée 15 min). Il suffit de recommencer toutes les 15 min pour bloquer le compte en continu.
- **Impact :** déni de service ciblé sur un compte, par exemple l'admin.
- **Correctif :** `src/services/auth.js` `login()` : compter les échecs par couple **(compte, IP)** plutôt que par compte seul, et remplacer le blocage dur par un délai croissant (1 s, 2 s, 4 s…) ; le plafond par compte peut rester, plus haut (ex. 50/h), avec alerte.

### C3 · Essais illimités du mot de passe, `POST /2fa/disable`
- **Sévérité :** moyenne. La route vérifie le mot de passe sans aucune limite, et ne demande pas de code 2FA. Quelqu'un qui récupère une session ouverte (poste partagé laissé connecté) peut deviner le mot de passe sans fin, puis couper la 2FA. `POST /account/delete`, lui, est bien limité.
- **Étapes :** 1. Se connecter en alice. 2. 25 × `POST /2fa/disable` avec `password=essaiN`. 3. `POST /2fa/disable` avec le bon mot de passe.
- **Preuve :** 25 × `401`, jamais de `429`, puis `303 -> /2fa/setup` : 2FA désactivée.
- **Impact :** découverte du mot de passe du compte (réutilisable ailleurs) et suppression de la 2FA, donc prise de compte durable.
- **Correctif :** `src/services/auth.js` `disableMfa()` : appliquer le même contrôle que `deleteAccount` (`limits.loginByAccount.retryAfter(user.email)` → 429, `hit` en cas d'échec) et exiger aussi un code TOTP valide ou un code de secours.

### C4 · Pas de quota de fichiers, `POST /files`
- **Sévérité :** basse. Chaque fichier est limité à 2 Mo, mais ni leur nombre ni le volume total ne le sont.
- **Étapes :** connecté, 30 × `POST /files` avec un PDF.
- **Preuve :** `30 envois -> 30 acceptés`. Un script en boucle remplit le volume `uploads` (et le disque de l'hôte).
- **Impact :** déni de service pour tous les utilisateurs (plus aucun envoi, voire base arrêtée si le disque est plein).
- **Correctif :** `src/services/files.js` `upload()` : avant d'écrire, `SELECT count(*), coalesce(sum(size),0) FROM files WHERE owner_id = $1` et refuser au-delà de 100 fichiers / 50 Mo (413) ; ajouter une limite de débit par compte sur `POST /files`.

### C5 · Id hors plage → erreur 500, `GET /notes/:id`
- **Sévérité :** basse. La regex `ID = /^[1-9][0-9]{0,9}$/` accepte jusqu'à 9 999 999 999, alors que la colonne est un `integer` (max 2 147 483 647). PostgreSQL lève une erreur.
- **Étapes :** connecté, `GET /notes/2147483648` (et `POST /notes/9999999999/delete`).
- **Preuve :** `/notes/2147483647 : 404` mais `/notes/2147483648 : 500`. Log : `value "2147483648" is out of range for type integer` avec la pile. Aucun détail n'est montré à l'utilisateur (page générique + référence).
- **Impact :** pas de fuite, mais une entrée utilisateur provoque une erreur serveur : bruit dans les logs d'erreur et alertes faussées, réponse incohérente (500 au lieu de 404).
- **Correctif :** `src/services/notes.js` : `const ID = /^[1-9][0-9]{0,9}$/;` complété par `Number(id) <= 2147483647` dans `getOwned` et `remove`.

### C6 · Pas de révocation des autres sessions
- **Sévérité :** basse. `POST /logout` ne ferme que la session courante ; il n'existe aucun « se déconnecter partout », et activer/désactiver la 2FA ne ferme pas les autres sessions.
- **Étapes :** 1. Se connecter deux fois (deux cookies). 2. `POST /logout` avec le premier.
- **Preuve :** `session 1 après logout : 303 -> /login`, `session 2 : 200` (toujours ouverte, jusqu'à 8 h).
- **Impact :** un utilisateur qui se sait compromis ne peut pas chasser l'attaquant ; activer la 2FA ne coupe pas la session déjà volée.
- **Correctif :** `src/repository/sessions.js` : `removeOthers(userId, keepHash)` (`DELETE FROM sessions WHERE user_id = $1 AND id <> $2`), appelé après `enableMfa`/`disableMfa`, et un bouton « Déconnecter mes autres appareils » sur `/account`.

## 3 · Ce qui résiste

Testé et bien protégé (preuves dans `audit-sortie.txt`) :

- **Accès sans session :** les 7 pages protégées redirigent vers `/login` (303), les POST renvoient 401. `requireAuth` est global, placé avant les routes, fermé par défaut.
- **Contrôle d'accès / IDOR :** alice sur la note et le fichier de bob (lire, modifier, supprimer) → 404 partout ; toutes les requêtes filtrent par `owner_id`. alice sur `/admin` → 403.
- **Injection SQL :** 100 % de requêtes paramétrées (`$1`) ; `%' OR 1=1--` en recherche et `' OR '1'='1` au login sans effet ; `LIKE` échappé. Le compte SQL de l'app n'a que les droits nécessaires (pas d'`UPDATE` sur `role`).
- **XSS :** `<script>` en titre de note rendu échappé (`&lt;script&gt;`) ; EJS en `<%=` uniquement ; CSP `script-src 'none'`.
- **Upload :** type vérifié sur les octets magiques (HTML renommé `.png` → 415) ; nom `../../etc/passwd.pdf` nettoyé en `passwd.pdf` ; fichier stocké sous un UUID ; servi en `attachment`, `nosniff`, CSP `sandbox` (un PDF polyglotte HTML ne s'exécute pas) ; traversée de chemin → 404.
- **CSRF :** `Origin` étranger ou `Sec-Fetch-Site: cross-site` → 403, plus cookie `SameSite=Lax`.
- **Session :** jeton aléatoire 256 bits stocké haché (SHA-256), cookie `HttpOnly; Secure; SameSite=Lax`, nouveau jeton à la connexion (anti-fixation), expiration 30 min d'inactivité / 8 h, cookie forgé refusé.
- **Mots de passe et comptes :** Argon2id ; hash factice si le compte n'existe pas (pas d'énumération par le temps) ; même message à l'inscription si l'e-mail est pris.
- **2FA :** TOTP avec anti-rejeu, codes de secours hachés à usage unique, secret chiffré AES-256-GCM lié au compte, défi limité à 5 min et à 5 essais.
- **Secrets et dépendances :** `.env` et `certs/` non versionnés ; versions épinglées ; `npm audit` : 0 vulnérabilité ; CI avec npm audit, Semgrep, gitleaks et ZAP.
- **Déploiement :** HTTPS + HSTS, en-têtes `Server`/`X-Powered-By` retirés, ports liés à 127.0.0.1, base non exposée, conteneur app en lecture seule, utilisateur `node`, `cap_drop: ALL`, `no-new-privileges`. Les erreurs ne montrent aucun détail technique en production.
