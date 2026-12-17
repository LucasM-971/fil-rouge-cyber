# Rapports d'audit de sécurité — Rempart & « Récits entre nous » (ok_group)

Audits du 17/12/2026 · chaque application lancée en local, failles rejouées par requêtes.
Ce document réunit les deux audits : **Partie A — Rempart**, **Partie B — Récits entre nous (ok_group)**.

## Tableau de bord

| Projet | Constats | Moyens | Bas | Critiques/Hauts |
|---|---|---|---|---|
| A · Rempart | 6 | 3 | 3 | 0 |
| B · Récits entre nous (ok_group) | 4 | 2 | 2 | 0 |

Dans les deux cas, aucune faille ne donne accès aux données d'un autre utilisateur ni au rôle admin. Les constats portent sur la robustesse de l'authentification et sur la disponibilité.

---

# Partie A — Rempart v1.0

App : coffre-fort en ligne (notes + fichiers privés, rôle admin). Node.js/Express + PostgreSQL + Caddy + Docker.
Lancée via `docker compose`, https://localhost:8443, commit `4e82a6f`.
Preuves rejouables : `./preuves/audit/audit.sh` · sortie : `preuves/audit/audit-sortie.txt`.

## A.1 · Synthèse

**Ce qui a été testé.** Les 21 routes de l'app (auth, 2FA, notes, fichiers, compte, admin, santé, confidentialité), sous 3 angles : sans être connecté, connecté avec un compte sans droit (alice sur les données de bob, alice sur `/admin`), et en attaquant de l'authentification.

**Comment.** (1) Cartographie des routes et rôles (`src/server.js`, `src/routes/`). (2) Lecture du code : requêtes SQL (`src/repository/`), contrôle d'accès (`middleware/access.js`), upload, session, 2FA, chiffrement, Docker/Caddy, droits PostgreSQL. `npm audit` : 0 vulnérabilité. (3) Chaque piste rejouée avec `curl`.

**Résultat : 6 constats, aucun critique ni haut.**

| # | Constat | Sévérité |
|---|---|---|
| A-C1 | Mot de passe de 6 caractères accepté (`123456`) — `POST /register` | Moyenne |
| A-C2 | Verrouillage abusif d'un compte par un tiers — `POST /login` | Moyenne |
| A-C3 | Essais illimités du mot de passe — `POST /2fa/disable` | Moyenne |
| A-C4 | Pas de quota de fichiers par compte — `POST /files` | Basse |
| A-C5 | Id hors plage → erreur 500 — `GET/POST /notes/:id` | Basse |
| A-C6 | Pas de révocation des autres sessions — `POST /logout`, 2FA | Basse |

## A.2 · Les constats

### A-C1 · Politique de mot de passe trop faible, `POST /register`
- **Sévérité :** moyenne. Les seuls mots de passe refusés sont ceux de moins de 6 caractères : `123456`, `azerty` passent. Avec 20 essais/15 min par IP, un attaquant qui change d'IP essaie les mots de passe les plus courants sur beaucoup de comptes (password spraying). Le blocage par compte (5 essais) ne suffit pas : `123456` est le premier essai.
- **Étapes :** 1. `POST /register` avec `password=123456`. 2. `POST /login` avec ces identifiants.
- **Preuve :** `login carol / 123456 : 303` (session ouverte).
- **Impact :** prise de compte des utilisateurs au mot de passe courant, donc lecture de leurs notes et fichiers.
- **Correctif :** `src/auth/password.js` : `MIN_LENGTH = 12` et refus d'une liste de mots de passe courants/fuités dans `isAcceptable`.

### A-C2 · Verrouillage abusif d'un compte, `POST /login`
- **Sévérité :** moyenne (disponibilité). N'importe qui, sans compte, peut empêcher une victime de se connecter : il suffit de connaître son e-mail.
- **Étapes :** 1. 5 × `POST /login` avec `email=<victime>` et un mauvais mot de passe. 2. La victime se connecte avec son bon mot de passe.
- **Preuve :** `5 échecs : 401 401 401 401 401` puis `carol avec SON bon mot de passe : 429` (bloquée 15 min).
- **Impact :** déni de service ciblé sur un compte, par exemple l'admin.
- **Correctif :** `src/services/auth.js` `login()` : compter par couple **(compte, IP)**, délai croissant au lieu d'un blocage dur.

### A-C3 · Essais illimités du mot de passe, `POST /2fa/disable`
- **Sévérité :** moyenne. La route vérifie le mot de passe sans aucune limite et ne demande pas de code 2FA. Une session volée (poste laissé connecté) permet de deviner le mot de passe sans fin, puis de couper la 2FA. `POST /account/delete`, lui, est bien limité.
- **Étapes :** 1. Se connecter en alice. 2. 25 × `POST /2fa/disable` avec un mauvais mot de passe. 3. Le bon ensuite.
- **Preuve :** 25 × `401`, jamais de `429`, puis `303 -> /2fa/setup` : 2FA désactivée.
- **Impact :** découverte du mot de passe et suppression de la 2FA, prise de compte durable.
- **Correctif :** `src/services/auth.js` `disableMfa()` : même contrôle que `deleteAccount` (429 + `hit`) et exiger un code TOTP/secours.

### A-C4 · Pas de quota de fichiers, `POST /files`
- **Sévérité :** basse. Chaque fichier est limité à 2 Mo, mais ni le nombre ni le volume total.
- **Étapes :** connecté, 30 × `POST /files`.
- **Preuve :** `30 envois -> 30 acceptés`.
- **Impact :** déni de service (volume `uploads` / disque de l'hôte plein).
- **Correctif :** `src/services/files.js` `upload()` : plafonner nombre et volume par compte (413) + limite de débit.

### A-C5 · Id hors plage → erreur 500, `GET /notes/:id`
- **Sévérité :** basse. La regex `ID = /^[1-9][0-9]{0,9}$/` accepte jusqu'à 9 999 999 999, alors que la colonne est un `integer` (max 2 147 483 647).
- **Étapes :** connecté, `GET /notes/2147483648`.
- **Preuve :** `/notes/2147483647 : 404` mais `/notes/2147483648 : 500`. Log : `value "2147483648" is out of range for type integer`. Aucun détail montré à l'utilisateur.
- **Impact :** pas de fuite, mais bruit dans les logs d'erreur et réponse incohérente (500 au lieu de 404).
- **Correctif :** `src/services/notes.js` : compléter `ID` par `Number(id) <= 2147483647` dans `getOwned` et `remove`.

### A-C6 · Pas de révocation des autres sessions
- **Sévérité :** basse. `POST /logout` ne ferme que la session courante ; pas de « déconnexion partout » ; activer/désactiver la 2FA ne ferme pas les autres sessions.
- **Étapes :** 1. Se connecter deux fois. 2. `POST /logout` avec la première.
- **Preuve :** `session 1 après logout : 303 -> /login`, `session 2 : 200` (toujours ouverte).
- **Impact :** un utilisateur compromis ne peut pas chasser l'attaquant ; activer la 2FA ne coupe pas la session déjà volée.
- **Correctif :** `src/repository/sessions.js` : `removeOthers(userId, keepHash)` appelé après `enableMfa`/`disableMfa` + bouton « Déconnecter mes autres appareils ».

## A.3 · Ce qui résiste (Rempart)

- **Accès sans session :** 7 pages protégées → redirection `/login` (303), POST → 401. `requireAuth` global, fermé par défaut.
- **Contrôle d'accès / IDOR :** alice sur la note et le fichier de bob (lire, modifier, supprimer) → 404 ; `/admin` → 403. Tout filtre par `owner_id`.
- **Injection SQL :** 100 % de requêtes paramétrées ; `%' OR 1=1--` et `' OR '1'='1` sans effet ; `LIKE` échappé ; compte SQL aux droits minimaux.
- **XSS :** `<script>` en titre rendu échappé ; EJS `<%=` ; CSP `script-src 'none'`.
- **Upload :** type vérifié sur octets magiques (HTML `.png` → 415) ; nom `../../etc/passwd.pdf` nettoyé ; stocké sous UUID ; servi en `attachment`, `nosniff`, CSP `sandbox` ; traversée → 404.
- **CSRF :** `Origin` étranger / `Sec-Fetch-Site: cross-site` → 403 + cookie `SameSite=Lax`.
- **Session :** jeton 256 bits haché SHA-256, cookie `HttpOnly; Secure; SameSite=Lax`, anti-fixation, expiration 30 min / 8 h, cookie forgé refusé.
- **Mots de passe / comptes :** Argon2id, hash factice (pas d'énumération par le temps), même message si e-mail déjà pris.
- **2FA :** TOTP anti-rejeu, codes de secours hachés à usage unique, secret chiffré AES-256-GCM lié au compte, défi 5 min / 5 essais.
- **Secrets / dépendances :** `.env` et `certs/` non versionnés, versions épinglées, `npm audit` 0 vulnérabilité, CI (npm audit, Semgrep, gitleaks, ZAP).
- **Déploiement :** HTTPS + HSTS, en-têtes `Server`/`X-Powered-By` retirés, ports sur 127.0.0.1, base non exposée, conteneur lecture seule, user `node`, `cap_drop: ALL`, `no-new-privileges`, erreurs sans détail technique.

---

# Partie B — « Récits entre nous » (ok_group)

App : forum de partage d'histoires (rôles `user`/`admin`, note personnelle chiffrée). Node.js (API HTTP maison, **sans dépendance npm**) + SQLite intégré.
Lancée via `node server.js`, http://localhost:3100, base SQLite jetable.
Preuves rejouables : `./preuves-audit/audit.sh` · sortie : `preuves-audit/audit-sortie.txt`.
Code audité : `server.js`, `public/app.js`, `public/index.html`.

## B.1 · Synthèse

**Ce qui a été testé.** Toutes les routes : `/api/register`, `/api/login`, `/api/logout`, `/api/me`, `/api/stories` (liste, recherche, création), `/api/stories/:id` (lecture, modification, suppression), `/api/admin`, `/avatar`, `/uploads/:nom`, pages statiques. Trois angles : sans session, avec un compte sans droit (alice sur bob, alice sur `/admin`), et en attaquant de l'authentification.

**Comment.** (1) Cartographie des routes et rôles (`server.js`). (2) Lecture du code : SQLite préparé, contrôle d'accès, AES-256-GCM de la note perso, scrypt, session HMAC + CSRF, parsing multipart avatar, en-têtes. Aucune dépendance externe → pas de surface `npm audit`. (3) Chaque point rejoué avec `curl`.

**Résultat : 4 constats, aucun critique ni haut.**

| # | Constat | Sévérité |
|---|---|---|
| B-C1 | Énumération des comptes (inscription + temps de login) | Moyenne |
| B-C2 | Création de comptes sans aucune limite | Moyenne |
| B-C3 | Aucun quota de publications par compte | Basse |
| B-C4 | Anti-force-brute global à l'IP (blocage collatéral) | Basse |

## B.2 · Les constats

### B-C1 · Énumération des comptes, `POST /api/register` et `POST /api/login`
- **Sévérité :** moyenne. On peut savoir si une adresse possède un compte, par deux canaux.
- **Étapes :** 1. `POST /api/register` avec un e-mail existant → `409` + message. 2. `POST /api/login` : comparer le temps de réponse e-mail inexistant vs existant (mauvais mot de passe dans les deux cas).
- **Preuve :** register e-mail neuf → `200` ; register e-mail déjà pris → `409 « Cette adresse email est déjà utilisée. »`. Login e-mail inexistant → `0.00 s`, existant → `0.02 s` : `scrypt` ne tourne que si le compte existe (`if (!row || !verifyPassword(...))`).
- **Impact :** liste des adresses inscrites (vie privée sur un forum intime), puis bourrage ciblé sur des comptes réels.
- **Correctif :** inscription → réponse `200` générique (ou confirmation par e-mail) ; login → toujours un `verifyPassword` contre un hash factice si le compte n'existe pas.

### B-C2 · Création de comptes sans aucune limite, `POST /api/register`
- **Sévérité :** moyenne. Le compteur anti-abus (10 / 15 min / IP) n'est **jamais incrémenté** par `/api/register` (seul l'échec de login fait `count++`).
- **Étapes :** 15 × `POST /api/register` avec des e-mails différents, même IP.
- **Preuve :** `15 inscriptions : 200 ×15`.
- **Impact :** remplissage de la table `users` (coût scrypt à chaque inscription), spam de comptes, pollution de la vue admin. Pas de CAPTCHA ni de vérification d'e-mail.
- **Correctif :** incrémenter le compteur à chaque inscription, vérification d'e-mail avant activation, défi anti-robot.

### B-C3 · Aucun quota de publications par compte, `POST /api/stories`
- **Sévérité :** basse. Taille d'une histoire limitée (5 000 caractères) mais ni le nombre ni le débit.
- **Étapes :** connecté, 25 × `POST /api/stories`.
- **Preuve :** `25 publications -> 25 acceptées`.
- **Impact :** déni de service par saturation de la base ; noie le fil et la vue admin.
- **Correctif :** limiter le débit par compte et/ou plafonner le nombre d'histoires.

### B-C4 · Anti-force-brute global à l'IP, `POST /api/login`
- **Sévérité :** basse. Plafond (10 essais / 15 min) compté **par IP seule, tous comptes confondus** : (a) bloque aussi l'inscription légitime de la même IP (NAT/proxy), (b) repart de zéro en changeant d'IP.
- **Étapes :** 12 × `POST /api/login` en échec, puis une inscription depuis cette IP.
- **Preuve :** `401 ×8 puis 429 ×4` ; ensuite `register → 429`.
- **Impact :** force brute distribuée (rotation d'IP) ; déni de service collatéral sur les comptes partageant une IP.
- **Correctif :** compter aussi par compte avec délai croissant ; séparer l'inscription du compteur de login ; lire l'IP réelle (`X-Forwarded-For` de confiance) derrière un proxy.

## B.3 · Ce qui résiste (ok_group)

- **Contrôle d'accès entre utilisateurs :** alice ne peut ni modifier (`PUT → 403`) ni supprimer (`DELETE → 403`) l'histoire de bob ; la **note perso chiffrée** de bob n'apparaît jamais en clair pour alice (ni lecture directe ni liste). `/api/admin` → `403` pour un non-admin.
- **Accès sans session :** mutations et `/api/admin` → `401`/`403` ; routes publiques sans donnée privée.
- **Injection SQL :** requêtes préparées (`node:sqlite`), `LIKE` échappé `ESCAPE '\'`, `' OR 1=1--` et `' OR '1'='1` sans effet.
- **XSS :** tout passe par `esc()` (échappe `& < > " '`) avant `innerHTML` ; CSP `script-src 'self'`.
- **CSRF :** jeton `X-CSRF-Token` obligatoire (temps constant), cookie `SameSite=Strict`, `base-uri 'none'`.
- **Upload :** type sur octets magiques (HTML `.png` → 400), nom aléatoire 32 hex, servi `nosniff` + CSP `sandbox`, chemin restreint → traversée `..%2fserver.js` et nom non conforme → 404.
- **Session :** id 256 bits signé HMAC-SHA256, cookie `HttpOnly; SameSite=Strict`, 8 h, invalidée à la déconnexion et au redémarrage.
- **Mots de passe :** scrypt + sel, `timingSafeEqual` ; politique 12 caractères avec majuscule/minuscule/chiffre.
- **Chiffrement au repos :** note perso AES-256-GCM (clé hors base).
- **En-têtes / config :** CSP stricte, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, corps plafonné (128 Ko), `.env`/base/uploads non versionnés, serveur sur `127.0.0.1`.

### Point de vigilance (configuration, hors constat)
L'attribut `Secure` du cookie n'est posé que si `NODE_ENV=production`. En production derrière HTTPS, oublier cette variable expose le cookie de session. À documenter comme prérequis de mise en production (déjà mentionné dans le README).
