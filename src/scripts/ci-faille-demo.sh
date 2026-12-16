#!/usr/bin/env bash
# Démo CI : crée une branche avec une faille volontaire par outil, la pousse et ouvre une PR.
# Le workflow « Sécurité » doit passer au rouge sur les trois jobs. Ne jamais fusionner cette PR.
#   1. npm audit : dépendance vulnérable (lodash 4.17.20, sévérité high)
#   2. Semgrep   : eval() sur une entrée utilisateur
#   3. gitleaks  : fausse clé AWS générée au hasard, écrite en dur
# Nettoyage : gh pr close demo/faille-ci --delete-branch
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

branch=demo/faille-ci
base=$(git branch --show-current)
[ -z "$(git status --porcelain)" ] || { echo "Arbre de travail non propre : committer d'abord." >&2; exit 1; }

git switch -c "$branch"

key="AKIA$(LC_ALL=C tr -dc 'A-Z2-7' </dev/urandom | head -c16)"
secret="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c40)"
cat > src/routes/debug.js <<EOF
// FAILLE VOLONTAIRE (démo CI) : ne pas fusionner.
const express = require("express");
const router = express.Router();

// Semgrep : exécution de code fourni par l'utilisateur
router.get("/debug/eval", (req, res) => {
  res.send(String(eval(req.query.expr)));
});

// gitleaks : clé d'accès cloud écrite en dur (fausse, générée pour la démo)
const AWS_ACCESS_KEY_ID = "$key";
const AWS_SECRET_ACCESS_KEY = "$secret";

module.exports = { router, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY };
EOF

npm install lodash@4.17.20 --save-exact --package-lock-only --ignore-scripts --no-audit --no-fund

git add src/routes/debug.js package.json package-lock.json
git commit -m "demo(ci): faille volontaire pour prouver le blocage du pipeline"
git push -u origin "$branch"
gh pr create --base "$base" --head "$branch" \
  --title "DÉMO : faille volontaire (ne pas fusionner)" \
  --body "Preuve que le workflow Sécurité bloque : dépendance vulnérable (npm audit), eval sur entrée utilisateur (Semgrep), fausse clé AWS en dur (gitleaks)."
git switch "$base"
