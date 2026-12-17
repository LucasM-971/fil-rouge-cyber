#!/usr/bin/env bash
# Audit Rempart : rejoue chaque test (constats + ce qui résiste) contre l'app lancée.
# Usage : ./preuves/audit/audit.sh [https://localhost:8443]
# Crée 3 comptes jetables (alice, bob, carol). Le compte carol reste bloqué 15 min (constat C2).
set -uo pipefail
BASE="${1:-https://localhost:8443}"
T=$(date +%s)
W=$(mktemp -d)
PASS="Audit-Rempart-2026!"
A="alice.$T@audit.test"; B="bob.$T@audit.test"; C="carol.$T@audit.test"

c() { curl -sk -o "$W/body" -w "%{http_code}" "$@"; }       # renvoie le code HTTP, corps dans $W/body
loc() { curl -sk -o /dev/null -w "%{http_code} -> %{redirect_url}" "$@"; }
reg() { c -X POST "$BASE/register" --data-urlencode "email=$1" --data-urlencode "password=$2" --data-urlencode "confirmation=$2" >/dev/null; }
login() { curl -sk -c "$W/$1.jar" -o /dev/null -w "%{http_code}" -X POST "$BASE/login" --data-urlencode "email=$2" --data-urlencode "password=$3"; }
say() { printf '\n=== %s\n' "$*"; }

say "Préparation : inscription et connexion d'alice et bob"
reg "$A" "$PASS"; reg "$B" "$PASS"
echo "login alice : $(login alice "$A" "$PASS")   login bob : $(login bob "$B" "$PASS")"
c -b "$W/bob.jar" -X POST "$BASE/notes" --data-urlencode "title=Secret de bob" --data-urlencode "body=code coffre 1234" >/dev/null
c -b "$W/bob.jar" "$BASE/" >/dev/null
BOB_NOTE=$(grep -oE 'href="/notes/[0-9]+"' "$W/body" | head -1 | grep -oE '[0-9]+')
printf '%%PDF-1.4\n%% fichier de bob\n' > "$W/bob.pdf"
c -b "$W/bob.jar" -F "file=@$W/bob.pdf;type=application/pdf" "$BASE/files" >/dev/null
c -b "$W/bob.jar" "$BASE/files" >/dev/null
BOB_FILE=$(grep -oE '/files/[0-9a-f-]{36}' "$W/body" | head -1 | cut -d/ -f3)
echo "note de bob = $BOB_NOTE ; fichier de bob = $BOB_FILE"

say "C1 · GET /notes/:id avec un id hors de l'entier PostgreSQL -> 500 au lieu de 404"
echo "alice GET /notes/2147483647 : $(c -b "$W/alice.jar" "$BASE/notes/2147483647")  (dans la plage)"
echo "alice GET /notes/2147483648 : $(c -b "$W/alice.jar" "$BASE/notes/2147483648")  (hors plage)"
grep -oE 'Référence[^<]*' "$W/body" | head -1
echo "alice POST /notes/9999999999/delete : $(c -b "$W/alice.jar" -X POST "$BASE/notes/9999999999/delete")"

say "C2 · POST /register accepte un mot de passe de 6 caractères courant"
reg "$C" "123456"
echo "login carol / 123456 : $(login carol "$C" "123456")  (303 = connectée)"

say "C4 · POST /2fa/disable : aucun plafond d'essais du mot de passe (session volée -> devinette illimitée)"
codes=""
for i in $(seq 1 25); do codes+="$(c -b "$W/alice.jar" -X POST "$BASE/2fa/disable" --data-urlencode "password=essai$i") "; done
echo "25 mauvais mots de passe : $codes"
echo "le bon mot de passe ensuite : $(loc -b "$W/alice.jar" -X POST "$BASE/2fa/disable" --data-urlencode "password=$PASS")  (aucun 429)"

say "C5 · POST /files : aucun quota par compte"
n=0; for i in $(seq 1 30); do [ "$(c -b "$W/alice.jar" -F "file=@$W/bob.pdf;type=application/pdf" "$BASE/files")" = 303 ] && n=$((n+1)); done
echo "30 envois -> $n acceptés (2 Mo max chacun, sans limite de nombre ni de volume total)"

say "C6 · Sessions : déconnecter un appareil ne ferme pas les autres, aucune « déconnexion partout »"
login alice2 "$A" "$PASS" >/dev/null
c -b "$W/alice.jar" -X POST "$BASE/logout" >/dev/null
echo "session 1 après logout : $(loc -b "$W/alice.jar" "$BASE/")   session 2 : $(c -b "$W/alice2.jar" "$BASE/")"

say "Ce qui résiste : accès sans session"
for r in / /notes/1 /files /files/$BOB_FILE /account /2fa/setup /admin; do echo "GET $r sans cookie : $(loc "$BASE$r")"; done
echo "POST /notes sans cookie : $(c -X POST "$BASE/notes" -d title=x)"

say "Ce qui résiste : contrôle d'accès (alice sur les ressources de bob / admin)"
echo "alice GET /notes/$BOB_NOTE : $(c -b "$W/alice2.jar" "$BASE/notes/$BOB_NOTE")"
echo "alice POST /notes/$BOB_NOTE (modif) : $(c -b "$W/alice2.jar" -X POST "$BASE/notes/$BOB_NOTE" -d title=pwn)"
echo "alice POST /notes/$BOB_NOTE/delete : $(c -b "$W/alice2.jar" -X POST "$BASE/notes/$BOB_NOTE/delete")"
echo "alice GET /files/$BOB_FILE : $(c -b "$W/alice2.jar" "$BASE/files/$BOB_FILE")"
echo "alice POST /files/$BOB_FILE/delete : $(c -b "$W/alice2.jar" -X POST "$BASE/files/$BOB_FILE/delete")"
echo "alice GET /admin : $(c -b "$W/alice2.jar" "$BASE/admin")"

say "Ce qui résiste : injections et XSS"
c -b "$W/alice2.jar" "$BASE/?q=%25'%20OR%201%3D1--" >/dev/null; echo "recherche q=%' OR 1=1-- : notes de bob visibles ? $(grep -c 'Secret de bob' "$W/body")"
c -b "$W/alice2.jar" -X POST "$BASE/notes" --data-urlencode 'title=<script>alert(1)</script>' -d body=x >/dev/null
c -b "$W/alice2.jar" "$BASE/" >/dev/null; echo "titre <script> rendu brut ? $(grep -c '<script>alert' "$W/body") ; échappé ? $(grep -c '&lt;script&gt;' "$W/body")"
echo "login email=' OR '1'='1 : $(c -X POST "$BASE/login" --data-urlencode "email=' OR '1'='1" -d password=x)"

say "Ce qui résiste : upload"
printf '<html><script>alert(1)</script>' > "$W/x.png"
echo "HTML renommé .png : $(c -b "$W/alice2.jar" -F "file=@$W/x.png;type=image/png" "$BASE/files")"
printf '%%PDF-1.4\n<html><script>alert(1)</script>' > "$W/poly.pdf"
echo "PDF polyglotte HTML : $(c -b "$W/alice2.jar" -F "file=@$W/poly.pdf;type=application/pdf" -F "x=1" "$BASE/files")"
c -b "$W/alice2.jar" "$BASE/files" >/dev/null; F=$(grep -oE '/files/[0-9a-f-]{36}' "$W/body" | head -1)
curl -sk -b "$W/alice2.jar" -D - -o /dev/null "$BASE$F" | grep -iE "content-(type|disposition|security)"
printf '%%PDF-1.4' > "$W/p.pdf"
echo "nom ../../etc/passwd.pdf : $(c -b "$W/alice2.jar" -F "file=@$W/p.pdf;filename=../../etc/passwd.pdf;type=application/pdf" "$BASE/files")"
c -b "$W/alice2.jar" "$BASE/files" >/dev/null; grep -oE 'passwd[^<]{0,20}' "$W/body" | head -1
echo "GET /files/../../etc/passwd : $(c -b "$W/alice2.jar" --path-as-is "$BASE/files/..%2f..%2fetc%2fpasswd")"

say "Ce qui résiste : CSRF (requête venant d'un autre site)"
echo "POST /notes Origin evil : $(c -b "$W/alice2.jar" -H 'Origin: https://evil.example' -X POST "$BASE/notes" -d title=csrf)"
echo "POST /notes Sec-Fetch-Site cross-site : $(c -b "$W/alice2.jar" -H 'Sec-Fetch-Site: cross-site' -X POST "$BASE/notes" -d title=csrf)"

say "Ce qui résiste : session, cookies, en-têtes"
curl -sk -D - -o /dev/null -X POST "$BASE/login" --data-urlencode "email=$B" --data-urlencode "password=$PASS" | grep -i set-cookie | sed -E 's/=[A-Za-z0-9_-]{20,}/=<masqué>/'
curl -sk -D - -o /dev/null "$BASE/login" | grep -iE "content-security|strict-transport|x-frame|x-content|server|x-powered"
echo "cookie forgé : $(loc -b 'rempart_sid=AAAA' "$BASE/")"
echo "inscription e-mail déjà pris -> $(loc -X POST "$BASE/register" --data-urlencode "email=$B" --data-urlencode "password=$PASS" --data-urlencode "confirmation=$PASS") (même réponse qu'un nouveau compte)"

say "C3 · Verrouillage : 5 échecs bloquent le compte de la victime, même avec le bon mot de passe (en dernier)"
codes=""; for i in 1 2 3 4 5; do codes+="$(c -X POST "$BASE/login" --data-urlencode "email=$C" -d password=mauvais$i) "; done
echo "5 échecs par l'attaquant : $codes"
echo "carol avec SON bon mot de passe : $(c -X POST "$BASE/login" --data-urlencode "email=$C" -d password=123456)  (429 = bloquée 15 min)"
rm -rf "$W"
