// E2E (T13) : deux onglets distincts « Ma commune » et celui du territoire (à
// son nom), navigation au clavier, bandeau selon le choix de la mairie.
// Chromium réel, réseau externe coupé.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { couperReseauExterne } from './reseau.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(5201); const A = uid(5211); const B = uid(5212);

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM publication WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM commune_preference WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000521', 'Territoire fictif E2E', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99521', 'Onglets A', 'onglets-a', true, 'active'), ($2, $3, '99522', 'Onglets B', 'onglets-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/onglets-a/', $1, $2, 'provisoire'), ('localhost', '/onglets-b/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, statut, publie_le) VALUES
                     ($1, $2, 'commune', 'actualite', 'Fête du village', 'Samedi.', 'publiee', now()),
                     ($1, NULL, 'territoire', 'actualite', 'Collecte des encombrants', 'Lundi.', 'publiee', now())`, [T, A]);
    await c.query(`INSERT INTO commune_preference (commune_id, territoire_id, bandeau_territoire) VALUES ($1, $2, false)`, [B, T]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, pool }).listen(0);
  base = `http://localhost:${serveur.address().port}`;
  navigateur = await chromium.launch();
});

after(async () => {
  if (!url) return;
  await navigateur?.close();
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

async function ouvrir(chemin, options = {}) {
  const contexte = await navigateur.newContext(options);
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(base + chemin);
  await page.locator('#actualites').getByRole('tab', { name: 'Ma commune', includeHidden: true }).waitFor({ state: 'attached' });
  return { page, contexte };
}

test('deux onglets distincts, au nom du territoire, navigables au clavier', opts, async () => {
  const { page, contexte } = await ouvrir('/onglets-a/#actualites');
  const commune = page.locator('#actualites').getByRole('tab', { name: 'Ma commune' });
  const territoire = page.locator('#actualites').getByRole('tab', { name: 'Territoire fictif E2E' });
  assert.equal(await commune.getAttribute('aria-selected'), 'true');
  const panneau = page.locator('#panneau-commune');
  assert.match(await panneau.innerText(), /Fête du village/);
  assert.doesNotMatch(await panneau.innerText(), /Collecte des encombrants/, 'le territoire n’entre pas dans « Ma commune »');

  await commune.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await territoire.getAttribute('aria-selected'), 'true');
  assert.ok(await page.locator('#panneau-commune').isHidden());
  assert.match(await page.locator('#panneau-territoire').innerText(), /Collecte des encombrants/);
  assert.doesNotMatch(await page.locator('#panneau-territoire').innerText(), /Fête du village/);

  // Cibles d’au moins 24 px et texte d’au moins 12 px (seuils de MAT), mesurés sur le rendu.
  for (const b of [commune, territoire]) {
    const r = await b.boundingBox();
    assert.ok(r.height >= 24 && r.width >= 24, `cible ${r.width}×${r.height}`);
    assert.ok(parseFloat(await b.evaluate((x) => getComputedStyle(x).fontSize)) >= 12);
  }
  await contexte.close();
});

// Bandeau du territoire retiré de l’accueil (porteur, 19 décembre 2026) : les
// publications de l’intercommunalité restent dans l’onglet des actualités.
test('accueil : plus de bandeau du territoire', opts, async () => {
  const a = await ouvrir('/onglets-a/');
  await a.page.locator('.tuile').first().waitFor({ state: 'attached' });
  assert.equal(await a.page.locator('#bandeau-territoire').count(), 0);
  await a.contexte.close();
});

// Pastille « non lues » sur la tuile Actualités (comme MAT) : les publications
// des deux onglets pas encore vues sur l’appareil ; ouvrir l’écran les marque vues.
test('tuile Actualités : pastille des publications non lues, effacée à l’ouverture', opts, async () => {
  const { page, contexte } = await ouvrir('/onglets-a/', { viewport: { width: 390, height: 844 } });
  const tuile = page.locator('a.tuile[href$="#actualites"]');
  const pastille = tuile.locator('.pastille-non-lues');
  await pastille.waitFor();
  assert.equal(await pastille.innerText(), '2');
  assert.match(await tuile.innerText(), /2 actualités non lues/, 'le nombre est dit aux lecteurs d’écran');
  const r = await pastille.boundingBox();
  assert.ok(r.height >= 20 && parseFloat(await pastille.evaluate((x) => getComputedStyle(x).fontSize)) >= 12);
  assert.equal(await pastille.evaluate((x) => getComputedStyle(x).position), 'absolute', 'posée sur l’icône, pas dans le flux');

  await tuile.click();
  await page.locator('#actualites.ouvert').waitFor();
  await page.locator('#retour-accueil').click();
  assert.equal(await pastille.count(), 0, 'vues dès l’ouverture de l’écran');
  await page.reload();
  await page.locator('#actualites').getByRole('tab', { name: 'Ma commune', includeHidden: true }).waitFor({ state: 'attached' });
  assert.equal(await tuile.locator('.pastille-non-lues').count(), 0, 'mémorisé sur l’appareil');
  await contexte.close();
});

test('« J’aime » comme MAT : compteur, état retenu sur l’appareil', opts, async () => {
  const { page, contexte } = await ouvrir('/onglets-a/#actualites', { viewport: { width: 390, height: 844 } });
  const bouton = page.locator('#actualites article', { hasText: 'Fête du village' }).getByRole('button', { name: /J’aime/ });
  await bouton.waitFor();
  assert.equal(await bouton.getAttribute('aria-pressed'), 'false');
  assert.ok((await bouton.boundingBox()).height >= 24);
  await bouton.click();
  await page.waitForFunction(() => document.querySelector('#actualites .jaime[aria-pressed="true"] .jaime-compte')?.textContent === '1');
  // Le compteur est peint avant l’envoi ; l’appareil ne retient le « J’aime » qu’à la
  // réponse du serveur (bouton réactivé). Recharger avant, c’est perdre ce qui se vérifie.
  await page.waitForFunction(() => !document.querySelector('#actualites .jaime[aria-pressed="true"]')?.disabled);
  await page.reload();
  const apres = page.locator('#actualites article', { hasText: 'Fête du village' }).getByRole('button', { name: 'J’aime · 1' });
  await apres.waitFor({ state: 'attached' });
  assert.equal(await apres.getAttribute('aria-pressed'), 'true', 'retenu sur l’appareil');
  await apres.evaluate((b) => b.click());
  await page.waitForFunction(() => document.querySelector('#actualites .jaime')?.getAttribute('aria-pressed') === 'false');
  await contexte.close();
});

test('notification touchée : l’onglet de la publication est choisi et elle est amenée à l’écran', opts, async () => {
  const id = await enSuperAdmin(url, (c) => c.query(`SELECT id FROM publication WHERE territoire_id = $1 AND titre = 'Collecte des encombrants'`, [T]).then((r) => r.rows[0].id));
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 844 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  // Serveur lent (Render qui se réveille) : l’écran dit qu’il charge, jamais une page blanche.
  let liberer;
  const attente = new Promise((r) => { liberer = r; });
  await page.route('**/api/publications*', async (route) => { await attente; await route.continue(); });
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  await page.goto(`${base}/onglets-a/#publication-${id}`);
  const ecran = page.locator('#actualites.ouvert');
  await ecran.waitFor();
  assert.equal(await ecran.evaluate((e) => getComputedStyle(e, '::before').content), '"Chargement…"');
  liberer();
  const article = page.locator(`#actualites article[data-publication="${id}"]`);
  await article.waitFor();
  assert.equal(await page.locator('#actualites [role="tab"][aria-selected="true"]').innerText(), 'Territoire fictif E2E', 'onglet de l’intercommunalité');
  assert.ok(await article.isVisible());
  assert.match(await article.getAttribute('class'), /visee/);
  // Le reste de l’accueil s’est chargé : le démarrage n’a pas été interrompu.
  assert.deepEqual(erreurs, []);
  await contexte.close();
});

// Serveur sans clés VAPID : la section de « Personnalisation » le dit au lieu de disparaître, sinon
// personne ne sait que les notifications existent.
test('notifications non configurées : le bloc le dit', opts, async () => {
  const { page, contexte } = await ouvrir('/onglets-a/', { viewport: { width: 390, height: 844 } });
  await page.locator('#ouvrir-personnalisation').click();
  const bloc = page.locator('#personnalisation #notifications');
  await bloc.getByText('pas encore disponibles').waitFor();
  assert.equal(await bloc.isVisible(), true);
  assert.equal(await page.locator('#actualites .notif-barre').isHidden(), true, 'pas de rappel sans notifications possibles');
  await contexte.close();
});
