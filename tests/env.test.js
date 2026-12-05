import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lireEnvExample, valeursSecretes, variablesDocumentees, verifier } from '../scripts/check-env.js';

test('une variable secrète renseignée est refusée', () => {
  const v = lireEnvExample('SESSION_SECRET=abc\nMISTRAL_API_KEY=x\nVAPID_PRIVATE_KEY=\nPORT=3000\n');
  assert.equal(valeursSecretes(v).length, 2);
});

test('une URL avec identifiants est refusée', () => {
  const v = lireEnvExample('DATABASE_URL=postgres://tav_app:motdepasse@hote/base\nREDIS_URL=redis://hote:6379\n');
  const e = valeursSecretes(v);
  assert.equal(e.length, 1);
  assert.match(e[0], /DATABASE_URL/);
});

test('les variables du tableau de l’architecture sont lues', () => {
  const doc = '## 4. Backend\n\n| Variable | Rôle |\n| --- | --- |\n| `A_B`, `C` | x |\n| `D` | `PAS_ICI` |\n\n## 5. Données\n| `E` | y |';
  assert.deepEqual([...variablesDocumentees(doc)].sort(), ['A_B', 'C', 'D']);
});

test('le .env.example du dépôt est complet et sans secret', () => {
  assert.deepEqual(verifier(process.cwd()), []);
});
