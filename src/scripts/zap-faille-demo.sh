#!/usr/bin/env bash
# Démo DAST : pousse une branche dont la page de connexion affiche une donnée de test oubliée
# (numéro de carte bancaire de test 4111 1111 1111 1111). Le scan passif de ZAP la classe
# « PII Disclosure », niveau High : le job « Scan dynamique (ZAP baseline) » doit passer au rouge,
# les autres jobs (npm audit, Semgrep, gitleaks) restent verts. Ne jamais fusionner cette PR.
# Nettoyage : gh pr close demo/faille-zap --delete-branch
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

branch=demo/faille-zap
base=$(git branch --show-current)
[ -z "$(git status --porcelain)" ] || { echo "Arbre de travail non propre : committer d'abord." >&2; exit 1; }

git switch -c "$branch"
python3 - <<'PY'
path = "src/views/login.ejs"
page = open(path, encoding="utf-8").read()
leak = '  <p class="muted">Compte de démonstration : carte 4111 1111 1111 1111, exp. 12/30</p>\n'
page = page.replace("  </form>\n", "  </form>\n" + leak, 1)
open(path, "w", encoding="utf-8").write(page)
PY
git add src/views/login.ejs
git commit -m "demo(zap): donnée de test oubliée sur /login, pour prouver le blocage du scan dynamique"
git push -u origin "$branch"
gh pr create --base "$base" --head "$branch" \
  --title "DÉMO : fuite de donnée sur /login (ne pas fusionner)" \
  --body "Preuve que le job ZAP baseline bloque sur une alerte de niveau haut (PII Disclosure) : la page de connexion affiche un numéro de carte de test."
git switch "$base"
