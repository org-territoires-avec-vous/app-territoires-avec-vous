// Supervision (T19) sans base ni réseau : compteurs, état des tests GitHub,
// texte du mail quotidien, validation d’une anomalie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creerSuivi, etatTests, texteRapport, lireConfig } from '../lib/supervision.js';
import { lireAnomalie } from '../routes/supervision.js';

test('compteurs de l’instance : erreurs et contrôles sur une fenêtre', () => {
  const s = creerSuivi(0);
  for (const t of [1000, 2000, 400_000]) s.noterErreur(t);
  assert.equal(s.erreursDepuis(300_000, 400_000), 1);
  assert.equal(s.erreursDepuis(86400_000, 400_000), 3);
  s.noterControle(true, 1000); s.noterControle(false, 2000);
  assert.deepEqual(s.controlesDepuis(86400_000, 3000), { total: 2, echecs: 1 });
});

test('configuration : absente = « non configurée », jamais une valeur par défaut', () => {
  assert.deepEqual(lireConfig({}), { budgetMistral: null, limiteBaseMo: null, email: null, depot: null, jetonGithub: null });
  assert.equal(lireConfig({ MISTRAL_BUDGET_MENSUEL_EUR: '20', SUPERVISION_BASE_LIMITE_MO: '1024' }).limiteBaseMo, 1024);
});

test('tests de la branche principale : lus sur GitHub, sinon non configuré ou indisponible', async () => {
  assert.deepEqual(await etatTests({ depot: null }), { etat: 'non_configure' });
  const reponse = (runs, ok = true) => async () => ({ ok, status: ok ? 200 : 404, json: async () => ({ workflow_runs: runs }) });
  const run = { status: 'completed', conclusion: 'success', updated_at: '2026-12-05T06:00:00Z', html_url: 'https://github.com/essai/essai/actions/runs/1' };
  assert.equal((await etatTests({ depot: 'essai/essai' }, reponse([run]))).etat, 'ok');
  assert.equal((await etatTests({ depot: 'essai/essai' }, reponse([{ ...run, conclusion: 'failure' }]))).etat, 'echec');
  assert.equal((await etatTests({ depot: 'essai/essai' }, reponse([{ ...run, status: 'in_progress' }]))).etat, 'en_cours');
  assert.equal((await etatTests({ depot: 'essai/essai' }, reponse([], false))).etat, 'indisponible');
  assert.equal((await etatTests({ depot: 'essai/essai' }, async () => { throw new Error('hors ligne'); })).etat, 'indisponible');
});

test('mail quotidien : toutes les rubriques, budgets non configurés dits tels', () => {
  const t = texteRapport({
    le: '2026-12-05T07:00:00Z', erreurs_24h: 2, disponibilite: { depuis: '2026-12-04T00:00:00Z', total: 288, echecs: 1 },
    tests: { etat: 'ok', lien: 'https://github.com/essai/essai/actions/runs/1' },
    mistral: { cout_mois_eur: 1.5, budget_eur: null, part: null }, base: { taille_mo: 12.34, limite_mo: 100, part: 0.1234 },
    communes: [{ nom: 'Commune fictive', territoire: 'Territoire fictif', questions_mel: 3, signalements: 1, signalements_attente_7j: 2, abonnes_push: 4 }],
    anomalies: [{ type: 'bug', page: '/admin', description: 'Bouton cassé', commune: 'Commune fictive' }],
  });
  for (const attendu of [/Erreurs serveur \(24 h, cette instance\) : 2/, /287\/288 réussis/, /Tests de la branche principale : réussis/,
    /Mistral : 1\.50 € ce mois \(budget non configuré\)/, /12\.3 Mo sur 100 Mo \(12 %\)/, /Commune fictive \(Territoire fictif\) : 3 question/,
    /plus de 7 jours \(2\)/, /\[Bug\] Commune fictive — \/admin : Bouton cassé/]) assert.match(t, attendu);
});

test('anomalie : type, page et description exigés', () => {
  assert.ok(lireAnomalie({}).erreur);
  assert.ok(lireAnomalie({ type: 'autre', page: '/a', description: 'x' }).erreur);
  assert.ok(lireAnomalie({ type: 'bug', page: '', description: 'x' }).erreur);
  assert.deepEqual(lireAnomalie({ type: 'amelioration', page: ' /admin ', description: ' Idée ' }).anomalie, { type: 'amelioration', page: '/admin', description: 'Idée', capture_cle: null });
});
