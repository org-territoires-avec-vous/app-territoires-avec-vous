// Supervision (T19) sans base ni réseau : compteurs, état des tests GitHub,
// texte du mail quotidien, validation d’une anomalie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creerSuivi, etatTests, texteRapport, lireConfig } from '../lib/supervision.js';
import { lireAnomalie } from '../routes/supervision.js';
import { joursDepuis, lireMemoire, tendance, textesMesures } from '../lib/mesures.js';

const MO = 1024 * 1024;

test('mémoire : sans limite de conteneur crédible, aucun pourcentage inventé', () => {
  assert.deepEqual(lireMemoire({ rss: 100, contrainte: 400, machine: 1000 }), { octets: 100, limite: 400, part: 0.25 });
  for (const contrainte of [0, undefined, 2 ** 64]) assert.deepEqual(lireMemoire({ rss: 100, contrainte, machine: 1000 }), { octets: 100, limite: null, part: null });
});

test('sauvegarde : âge en jours de calendrier, à Paris', () => {
  assert.equal(joursDepuis('2026-12-25T22:30:00Z', new Date('2026-12-26T05:00:00Z')), 1); // 23 h 30 la veille
  assert.equal(joursDepuis('2026-12-25T23:30:00Z', new Date('2026-12-26T05:00:00Z')), 0); // 0 h 30 le jour même
});

test('tendance : du plus ancien au plus récent relevé ; un seul ne suffit pas', () => {
  const a = { jour: '2026-12-01', base: 10 * MO, fichiers: 8 * MO }; const b = { jour: '2026-12-26', base: 12 * MO, fichiers: 5 * MO };
  assert.equal(tendance([a]), null);
  assert.deepEqual(tendance([a, b]), { depuis: '2026-12-01', base: 2 * MO, fichiers: -3 * MO });
  const m = { fichiers: { octets: 0, nombre: 0 }, memoire: { octets: MO, limite: null }, sauvegarde: null, releves: [a, b] };
  assert.equal(textesMesures(m).tendance, 'base + 2,0 Mo, fichiers − 3,0 Mo depuis le 1 décembre 2026');
  assert.match(textesMesures(m).memoire, /limite inconnue/);
});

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
    mesures: {
      fichiers: { octets: 5 * MO, nombre: 3, par_commune: [] }, tables: [{ nom: 'media', octets: 2 * MO }],
      memoire: { octets: 100 * MO, limite: 400 * MO, part: 0.25 }, sauvegarde: null, releves: [],
    },
    communes: [{ nom: 'Commune fictive', territoire: 'Territoire fictif', questions_mel: 3, signalements: 1, signalements_attente_7j: 2, abonnes_push: 4 }],
    anomalies: [{ type: 'bug', page: '/admin', description: 'Bouton cassé', commune: 'Commune fictive' }],
  });
  for (const attendu of [/Erreurs serveur \(24 h, cette instance\) : 2/, /287\/288 réussis/, /Tests de la branche principale : réussis/,
    /Mistral : 1\.50 € ce mois \(budget non configuré\)/, /12\.3 Mo sur 100 Mo \(12 %\)/, /Commune fictive \(Territoire fictif\) : 3 question/,
    /plus de 7 jours \(2\)/, /Photos, vidéos et documents : 5,0 Mo, 3 fichier/, /Mémoire du serveur \(cette instance\) : 100,0 Mo sur 400,0 Mo \(25 %\)/,
    /Dernière sauvegarde vérifiée : aucune enregistrée/, /Tendance : pas encore mesurable/, /Plus grosses tables : media 2,0 Mo/, /\[Bug\] Commune fictive — \/admin : Bouton cassé/]) assert.match(t, attendu);
});

test('anomalie : type, page et description exigés', () => {
  assert.ok(lireAnomalie({}).erreur);
  assert.ok(lireAnomalie({ type: 'autre', page: '/a', description: 'x' }).erreur);
  assert.ok(lireAnomalie({ type: 'bug', page: '', description: 'x' }).erreur);
  assert.deepEqual(lireAnomalie({ type: 'amelioration', page: ' /admin ', description: ' Idée ' }).anomalie, { type: 'amelioration', page: '/admin', description: 'Idée', capture_cle: null });
});
