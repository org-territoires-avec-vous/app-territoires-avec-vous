# 0017 — Contrôle « aucun secret » : gitleaks en binaire épinglé, avec auto-contrôle

- **Statut** : accepté (T01)
- **Contexte** : une clé commitée doit bloquer la PR (règle 6 de `CLAUDE.md`). L’action GitHub officielle de gitleaks exige une licence payante pour un compte d’organisation, et un détecteur mal branché ne rougit jamais : il verdit sans rien mesurer (leçon MAT, ADR-0030).
- **Décision** : la CI télécharge le binaire officiel de gitleaks, **version et empreinte SHA-256 épinglées** dans `.github/workflows/ci.yml`, et scanne **tout l’historique** (`gitleaks git`, `fetch-depth: 0`). Avant le scan, `scripts/gitleaks-autocontrole.sh` fabrique à l’exécution une clé dans un dépôt temporaire et exige que gitleaks la **détecte dans son rapport** (le code de sortie seul ne distingue pas une détection d’une erreur).
- **Conséquences** : monter de version = changer la version **et** l’empreinte. Aucune clé, même factice, n’est écrite dans le dépôt (elle serait elle-même détectée). Le blocage effectif d’une PR suppose que le job « Aucun secret (gitleaks) » soit déclaré **obligatoire** dans la protection des branches `main` et `develop`.
