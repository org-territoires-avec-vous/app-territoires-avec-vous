#!/usr/bin/env bash
# Vérifie que gitleaks rougit sur un dépôt contenant une clé.
# La clé est fabriquée à l’exécution, dans un dossier temporaire : rien n’est commité.
set -euo pipefail
gitleaks="${1:?chemin du binaire gitleaks}"
d="$(mktemp -d)"
trap 'rm -rf "$d"' EXIT
git -C "$d" init -q
cle="ghp_$(tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 36)"
printf 'GITHUB_TOKEN=%s\n' "$cle" > "$d/config.env"
git -C "$d" add config.env
git -C "$d" -c user.name=ci -c user.email=ci@example.invalid commit -qm essai
# Le code de sortie seul ne suffit pas (une erreur d’exécution rougit aussi) :
# on exige une détection dans le rapport.
rapport="$d/rapport.json"
if "$gitleaks" git --no-banner --redact --report-format json --report-path "$rapport" "$d" >/dev/null 2>&1; then
  echo "ÉCHEC : gitleaks a verdi sur une clé fabriquée — le contrôle ne mesure rien." >&2
  exit 1
fi
if ! grep -q '"RuleID"' "$rapport" 2>/dev/null; then
  echo "ÉCHEC : gitleaks a échoué sans rien détecter (erreur d’exécution ?)." >&2
  exit 1
fi
echo "Auto-contrôle : gitleaks détecte bien une clé."
