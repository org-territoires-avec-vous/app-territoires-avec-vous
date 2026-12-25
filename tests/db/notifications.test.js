// Notifications de la mairie (décision 0090) : à chaque envoi, résumé quotidien
// ou aucun ; la mairie reçoit ce que personne d’autre ne reçoit ; un résumé ne
// part qu’une fois, seulement s’il y a du nouveau, et revient après une panne ;
// une commune ne voit ni ne règle rien chez l’autre.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { envoyerResumes, lireReglages } from '../../lib/notifications.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(40701); const A = uid(40711); const B = uid(40712); const U = uid(40741);
const VOIRIE = uid(40721); const PROPRETE = uid(40722); const CAT_B = uid(40723);
const MAIRIE = 'mairie-a@essai.invalid'; const AGENT = 'agent-a@essai.invalid'; const ELUE = 'elue-a@essai.invalid';
const AUJOURDHUI = new Date('2031-03-12T08:00:00Z'); // 9 h à Paris
const HIER = '2031-03-11T15:00:00Z';
let pool; let serveur; let base; let mails = []; let panne = false;
const envoyerMail = async (m) => { if (panne) throw new Error('SMTP en panne'); mails.push(m); };

async function nettoyer(c) {
  for (const t of ['notification_destinataire', 'signalement', 'idee', 'signalement_categorie', 'commune_fiche', 'domaine']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
}
before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999040701', 'Notifications', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
      ($1, $3, '97971', 'Avertie A', 'avertie-a', true, 'active'), ($2, $3, '97972', 'Avertie B', 'avertie-b', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'notif-40741@essai.invalid', 'Admin') ON CONFLICT (id) DO NOTHING`, [U]);
    await nettoyer(c);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
      ('localhost', '/avertie-a/', $1, $2, 'provisoire'), ('localhost', '/avertie-b/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query('INSERT INTO commune_fiche (commune_id, territoire_id, email) VALUES ($1, $2, $3)', [A, T, MAIRIE]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, ordre) VALUES
      ($1, $4, $5, 'Voirie', 1), ($2, $4, $5, 'Propreté', 2), ($3, $4, $6, 'Voirie', 1)`, [VOIRIE, PROPRETE, CAT_B, T, A, B]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, hotePlateforme: '127.0.0.1', envoyerMail, envoyerPush: null, limiteSignalements: { max: 1000, fenetreMs: 3600_000 },
    authentifier: async (req) => ({ utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: req.originalUrl.startsWith('/avertie-b/') ? B : A }) }).listen(0);
  base = `http://localhost:${serveur.address().port}`;
});
after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections(); serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

const appel = async (chemin, corps, methode = corps ? 'POST' : 'GET') => {
  const r = await fetch(`${base}/${chemin}`, { method: methode, headers: corps ? { 'content-type': 'application/json' } : {}, body: corps && JSON.stringify(corps) });
  return { statut: r.status, corps: await r.json() };
};
const signaler = (categorie, description = 'Trou') => appel('avertie-a/api/signalements', { categorie, description });
const proposer = (categorie, texte = 'Un banc au soleil') => appel('avertie-a/api/idees', { categorie, texte });
const regler = (r, c = 'a') => appel(`avertie-${c}/api/admin/notifications`, r, 'PUT');
const mairie = (signalements = 'immediat', idees = 'quotidien') => ({ signalements, idees });
const resumes = async (quand = AUJOURDHUI) => (await envoyerResumes(pool, envoyerMail, quand)).filter((r) => [A, B].includes(r.commune_id));

test('réglages refusés : rythme, adresse, doublon, thème', () => {
  const d = { email: 'x@y.fr', ...mairie() };
  assert.match(lireReglages({ destinataires: [] }).erreur, /rythme/);
  assert.match(lireReglages({ mairie: mairie('parfois'), destinataires: [] }).erreur, /rythme/);
  assert.match(lireReglages({ mairie: mairie(), destinataires: [{ ...d, email: 'a@b.fr, c@d.fr' }] }).erreur, /invalide/);
  assert.match(lireReglages({ mairie: mairie(), destinataires: [d, { ...d, email: 'X@y.fr' }] }).erreur, /double/);
  assert.match(lireReglages({ mairie: mairie(), destinataires: [{ ...d, themes: ['toString'] }] }).erreur, /thème/);
  assert.equal(lireReglages({ mairie: mairie(), destinataires: [d] }).reglages.destinataires[0].email, 'x@y.fr');
});

test('par défaut : la mairie reçoit chaque signalement, avec un lien ; une idée attend le résumé', opts, async () => {
  const g = await appel('avertie-a/api/admin/notifications');
  assert.deepEqual(g.corps.mairie, { email: MAIRIE, signalements: 'immediat', idees: 'quotidien' });
  assert.deepEqual(g.corps.destinataires, []);
  assert.equal((await signaler(VOIRIE)).statut, 201);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].a, MAIRIE);
  assert.match(mails[0].texte, /https:\/\/localhost\/avertie-a\/admin#onglet-signalements\/[0-9a-f-]{36}/);
  assert.equal((await proposer('voirie')).statut, 201);
  assert.equal(mails.length, 1, 'pas d’e-mail immédiat pour l’idée');
});

test('chaque destinataire reçoit ce qui le regarde, à son rythme ; « aucun » rend la main à la mairie', opts, async () => {
  const r = await regler({ mairie: mairie(), destinataires: [
    { email: AGENT, ...mairie('immediat', 'aucun'), categories: [VOIRIE], themes: [] },
    { email: ELUE, ...mairie('quotidien', 'immediat'), categories: [VOIRIE, PROPRETE], themes: ['animations'] }] });
  assert.equal(r.statut, 200, JSON.stringify(r.corps));
  assert.deepEqual(r.corps.destinataires.map((d) => [d.email, d.categories.length]), [[AGENT, 1], [ELUE, 2]]);
  mails = [];
  await signaler(VOIRIE); await signaler(PROPRETE);
  assert.deepEqual(mails.map((m) => m.a), [AGENT], 'la propreté est dans le résumé de l’élue, pas chez la mairie');
  mails = [];
  const i = await proposer('animations', 'Un bal en juin');
  assert.equal(mails[0].a, ELUE);
  assert.match(mails[0].texte, new RegExp(`Un bal en juin[\\s\\S]*#onglet-idees/${i.corps.id}`));
  await regler({ mairie: mairie(), destinataires: [{ email: AGENT, ...mairie('aucun', 'aucun'), categories: [VOIRIE], themes: [] }] });
  mails = [];
  await signaler(VOIRIE);
  assert.deepEqual(mails.map((m) => m.a), [MAIRIE]);
});

test('une panne d’e-mail ne perd pas l’idée', opts, async () => {
  await regler({ mairie: mairie('immediat', 'immediat'), destinataires: [] });
  panne = true;
  try { assert.equal((await proposer('autre', 'Idée malgré la panne')).statut, 201); } finally { panne = false; }
});

test('modifier les catégories ne touche pas aux destinataires ; une catégorie d’une autre commune est refusée', opts, async () => {
  const dest = [{ email: AGENT, ...mairie(), categories: [VOIRIE], themes: [] }];
  await regler({ mairie: mairie(), destinataires: dest });
  await appel('avertie-a/api/admin/categories-signalement', { categories: [{ id: VOIRIE, libelle: 'Voirie', actif: true }, { id: PROPRETE, libelle: 'Propreté', actif: true }] }, 'PUT');
  assert.deepEqual((await appel('avertie-a/api/admin/notifications')).corps.destinataires[0].categories, [VOIRIE]);
  assert.equal((await regler({ mairie: mairie(), destinataires: [{ ...dest[0], categories: [CAT_B] }] })).statut, 400);
  // B règle les siennes : rien ne change chez A.
  assert.deepEqual((await appel('avertie-b/api/admin/notifications')).corps.destinataires, []);
  assert.equal((await regler({ mairie: mairie('aucun', 'aucun'), destinataires: [] }, 'b')).statut, 200);
  const a = (await appel('avertie-a/api/admin/notifications')).corps;
  assert.deepEqual([a.mairie.signalements, a.destinataires.map((d) => d.email)], ['immediat', [AGENT]]);
});

// Dates loin dans l’avenir : la tâche ne regarde que « maintenant », passé en paramètre.
async function poser({ idees = [], signalements = [] }) {
  await enSuperAdmin(url, async (c) => {
    for (const t of ['signalement', 'idee', 'notification_destinataire']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
    await c.query(`UPDATE signalement_categorie SET destinataires = '{}' WHERE territoire_id = $1`, [T]);
    for (const [texte, le, masquee = false] of idees) await c.query(`INSERT INTO idee (territoire_id, commune_id, texte, categorie, cree_le, masquee) VALUES ($1, $2, $3, 'voirie', $4, $5)`, [T, A, texte, le, masquee]);
    for (const [cat, description, le] of signalements) await c.query('INSERT INTO signalement (territoire_id, commune_id, categorie_id, description, contact, cree_le) VALUES ($1, $2, $3, $4, $5, $6)', [T, A, cat, description, '06 00 00 00 00', le]);
  });
  mails = [];
}

test('résumé : la veille seulement, une fois, rien avant 7 h ni sans nouveauté, repris après une panne', opts, async () => {
  await poser({
    idees: [['Idée d’hier', HIER], ['Idée de ce matin', '2031-03-12T05:00:00Z'], ['Idée masquée', HIER, true], ['Idée ancienne', '2031-02-20T10:00:00Z']],
    signalements: [[VOIRIE, 'Déjà envoyé à l’arrivée', HIER], [VOIRIE, 'Oublié', '2031-02-25T10:00:00Z']],
  });
  assert.deepEqual(await resumes(new Date('2031-03-12T05:30:00Z')), [], '6 h 30 à Paris');
  panne = true;
  try { assert.equal((await resumes())[0].envoye, false); } finally { panne = false; }
  // Deux instances en même temps : un seul e-mail.
  await Promise.all([resumes(), resumes()]);
  assert.equal(mails.length, 1);
  const m = mails[0];
  assert.equal(m.a, MAIRIE);
  assert.equal(m.sujet, 'Avertie A : 1 idée');
  assert.match(m.texte, /Idée d’hier/);
  assert.doesNotMatch(m.texte, /ce matin|masquée|Déjà envoyé|06 00/);
  assert.match(m.texte, /En attente depuis plus de 7 jours : 1 signalement et 1 idée\./);
  assert.match(m.texte, /admin#onglet-notifications/);
  await resumes();
  assert.equal(mails.length, 1, 'une seule fois par jour');
  await resumes(new Date('2031-03-13T08:00:00Z'));
  assert.equal(mails.length, 2);
  assert.match(mails[1].texte, /Idée de ce matin/);
  await resumes(new Date('2031-03-14T08:00:00Z'));
  assert.equal(mails.length, 2, 'rien de nouveau : pas d’e-mail');
});

test('résumé : un seul e-mail quand la mairie est aussi inscrite comme destinataire', opts, async () => {
  await poser({ idees: [['Pour la mairie', HIER]], signalements: [[VOIRIE, 'Pour le destinataire', HIER]] });
  await enSuperAdmin(url, async (c) => {
    await c.query(`UPDATE signalement_categorie SET destinataires = ARRAY[$2] WHERE id = $1`, [VOIRIE, MAIRIE]);
    await c.query(`INSERT INTO notification_destinataire (territoire_id, commune_id, email, signalements, signalements_le, idees_le) VALUES ($1, $2, $3, 'quotidien', '2031-03-01', '2031-03-01')`, [T, A, MAIRIE]);
  });
  await resumes();
  assert.equal(mails.length, 1);
  assert.equal(mails[0].sujet, 'Avertie A : 1 signalement, 1 idée');
});
