// E2E (décision 0036) : console à onglets, côté commune puis côté
// intercommunalité. Onglets au clavier, publication, fiche de la mairie saisie
// (puis protégée du préremplissage), publication du territoire ciblée puis
// archivée, axe sans violation, texte ≥ 16 px, cibles ≥ 44 px.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { couperReseauExterne } from './reseau.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';
import { REPONSE as PUBLIDATA } from '../fixtures/publidata-dechetteries.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(6301); const A = uid(6311); const B = uid(6312); const U = uid(6341);
const ADMINS = {
  commune: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  territoire: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
  plateforme: { utilisateur_id: U, role: 'super_admin', territoire_id: null, commune_id: null },
};

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM publication WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM tuile WHERE territoire_id = $1', [T]);
  for (const t of ['commune_fiche', 'commune_preference']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM dechetterie WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000631', 'Territoire fictif onglets', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99631', 'Gestion A', 'gestion-a', true, 'active'), ($2, $3, '99632', 'Gestion B', 'gestion-b', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'onglets-6341@essai.invalid', 'Admin onglets') ON CONFLICT (id) DO NOTHING`, [U]);
    await nettoyer(c);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/gestion-a/', $1, $2, 'provisoire'), ('localhost', '/gestion-b/', $1, $3, 'provisoire')`, [T, A, B]);
  });
  pool = creerPool(url);
  // L’admin dépend de l’adresse : /gestion-a/ = commune, /gestion-b/ = territoire, 127.0.0.1 = plateforme.
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', sourceDechetteries: async () => PUBLIDATA, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerMail: async () => {}, envoyerPush: null,
    authentifier: async (req) => (req.hostname === '127.0.0.1' ? ADMINS.plateforme : req.originalUrl.startsWith('/gestion-b/') ? ADMINS.territoire : ADMINS.commune),
  }).listen(0);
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

async function mesurer(page) {
  const m = await page.evaluate(() => ({
    petitTexte: [...document.querySelectorAll('main *')].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.textContent.trim().slice(0, 30)),
    petitesCibles: [...document.querySelectorAll('main a, main button, main select, main textarea, main input:not([type=checkbox]):not([type=radio]), main summary, main label.option')]
      .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 80)),
  }));
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
  await page.addScriptTag({ path: AXE });
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);
}

test('console de la commune : onglets, publication, fiche de la mairie', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/gestion-a/admin`);
  const tabs = page.getByRole('tab');
  assert.deepEqual(await tabs.allInnerTexts(), ['Vue générale', 'Actualités', 'Signalements', 'Idées', 'Fiche mairie', 'Apparence', 'MEL', 'Mise en service', 'Anomalie']);
  assert.equal(await page.getByRole('tab', { name: 'Communes' }).count(), 0, 'pas d’onglet du territoire');
  await page.getByRole('heading', { name: 'Vue générale' }).waitFor();
  await mesurer(page);
  await page.getByRole('tab', { name: 'Actualités' }).click();
  await page.getByRole('heading', { name: 'Actualités et agenda' }).waitFor();
  await mesurer(page);

  // Clavier : flèche droite → Signalements.
  await page.getByRole('tab', { name: 'Actualités' }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: 'Signalements' }).getAttribute('aria-selected'), 'true');
  await page.getByRole('heading', { name: 'Signalements' }).waitFor();
  assert.match(page.url(), /#onglet-signalements$/);

  // Publier une actualité.
  await page.getByRole('tab', { name: 'Actualités' }).click();
  await page.getByLabel('Titre', { exact: true }).fill('Marché de Noël');
  await page.getByLabel('Texte', { exact: true }).fill('Samedi sur la place.');
  await page.getByRole('button', { name: 'Publier', exact: true }).click();
  await page.getByText('Publication enregistrée.').waitFor();
  assert.ok(await page.locator('#onglet-actualites .lignes').getByText('Marché de Noël').isVisible());

  // Fiche : saisie, puis préremplissage qui ne l’écrase pas.
  await page.getByRole('tab', { name: 'Fiche mairie' }).click();
  await page.getByLabel('Téléphone').fill('01 02 03 04 05');
  await page.locator('#h-du-0').selectOption('lundi');
  await page.locator('#h-au-0').selectOption('vendredi');
  await page.locator('#horaires fieldset').first().locator('[data-k="d1"]').fill('09:00');
  await page.locator('#horaires fieldset').first().locator('[data-k="f1"]').fill('12:00');
  await page.getByRole('button', { name: 'Enregistrer la fiche' }).click();
  await page.getByText('Fiche enregistrée').waitFor();
  assert.match(await page.locator('#onglet-mairie').innerText(), /saisi par la mairie/);
  await mesurer(page);
  const f = await enSuperAdmin(url, (c) => c.query('SELECT telephone, horaires, provenance FROM commune_fiche WHERE commune_id = $1', [A]).then((r) => r.rows[0]));
  assert.equal(f.telephone, '01 02 03 04 05');
  assert.deepEqual(f.horaires, [{ du: 'lundi', au: 'vendredi', plages: [{ debut: '09:00', fin: '12:00' }] }]);
  assert.equal(f.provenance.telephone.etat, 'saisie');
  // Sur l’accueil, la carte Mairie lit la fiche.
  const accueil = await contexte.newPage();
  await accueil.goto(`${base}/gestion-a/`);
  assert.ok(await accueil.locator('a[href="tel:0102030405"]').count());

  // Apparence (décision 0041) : « Enregistrer l’accueil » grisé sans modification,
  // modules déjà présents ailleurs non proposés, lien externe avec pictogramme.
  await page.getByRole('tab', { name: 'Apparence' }).click();
  const enregistrer = page.getByRole('button', { name: 'Enregistrer l’accueil' });
  await enregistrer.waitFor();
  assert.ok(await enregistrer.isDisabled());
  const proposes = await page.locator('#tuile-ajout option').allInnerTexts();
  for (const absent of ['Météo et alertes', 'Déchets', 'Je participe']) assert.ok(!proposes.includes(absent), absent);
  await mesurer(page);
  await page.getByLabel('Libellé de la tuile').fill('Site de l’école');
  await page.getByLabel('Adresse (https)').fill('https://ecole.essai.invalid/');
  await page.locator('input[name="lien-icone"][value="🏫"]').check();
  await page.getByRole('button', { name: 'Ajouter le lien' }).click();
  assert.ok(!(await enregistrer.isDisabled()), 'actif après une modification');
  await enregistrer.click();
  await page.getByText('Accueil enregistré.').waitFor();
  await accueil.reload();
  const tuile = accueil.locator('a.tuile[href="https://ecole.essai.invalid/"]');
  assert.match(await tuile.innerText(), /Site de l’école/);
  assert.match(await tuile.locator('.tuile-icone').innerText(), /🏫/);
  await enSuperAdmin(url, (c) => c.query('DELETE FROM tuile WHERE commune_id = $1', [A]));
  await contexte.close();
});

test('console de l’intercommunalité : communes, publication ciblée, archivage', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/gestion-b/admin`);
  assert.deepEqual(await page.getByRole('tab').allInnerTexts(), ['Communes', 'Actualités du territoire', 'Déchetteries', 'Anomalie']);
  const communes = page.locator('#onglet-communes');
  await communes.getByRole('heading', { name: 'Communes du territoire' }).waitFor();
  assert.equal(await communes.getByRole('link', { name: 'Ouvrir l’application de Gestion A' }).getAttribute('href'), '/gestion-a/');
  await mesurer(page);

  await page.getByRole('tab', { name: 'Actualités du territoire' }).click();
  const p = page.locator('#onglet-territoire-actualites');
  await p.getByLabel('Titre', { exact: true }).fill('Collecte des sapins');
  await p.getByLabel('Texte', { exact: true }).fill('Du 2 au 15 janvier.');
  await p.getByLabel('Gestion B').check();
  await p.getByRole('button', { name: 'Publier', exact: true }).click();
  await page.getByText('Publication de l’intercommunalité enregistrée.').waitFor();
  assert.match(await p.locator('.lignes').innerText(), /Collecte des sapins[\s\S]*1 commune\(s\) ciblée\(s\)/);
  await mesurer(page);
  await p.getByRole('button', { name: 'Archiver « Collecte des sapins »' }).click();
  await page.getByText('Publication archivée.').waitFor();
  assert.match(await p.locator('.lignes').innerText(), /archivée/);

  // Déchetteries : import « Mes déchets », puis création à la main.
  await page.getByRole('tab', { name: 'Déchetteries' }).click();
  const d = page.locator('#onglet-dechetteries');
  await d.getByLabel('Adresse de la page « Mes déchets » (Publidata)').fill('https://mesdechets.exemple.invalid/AbC/collectes/123/equipements/');
  await d.getByRole('button', { name: 'Importer les déchetteries' }).click();
  await page.getByText('Import terminé : 2 créée(s), 0 mise(s) à jour.').waitFor();
  const rapport = await d.locator('#import-rapport').innerText();
  assert.match(rapport, /Non importée : Déchetterie fictive C/);
  assert.match(rapport, /À vérifier — Déchetterie fictive B : aménagement daté non importé/);
  await mesurer(page);
  await d.getByText('Ajouter une déchetterie à la main').click();
  await d.getByLabel('Nom').last().fill('Déchetterie fictive D');
  await page.locator('#nd-adresse').fill('1 rue fictive');
  await page.locator('#nd-lat').fill('47,85');
  await page.locator('#nd-lon').fill('1,7');
  await page.locator('#nd-be').fill('04-01');
  await page.locator('#nd-bh').fill('10-01');
  await page.locator('#nd-ete-2-o0').fill('09:00');
  await page.locator('#nd-ete-2-f0').fill('12:00');
  await page.locator('#nd-hiver-2-o0').fill('10:00');
  await page.locator('#nd-hiver-2-f0').fill('12:00');
  await page.locator('#nd-dechets').fill('Gravats\nCartons');
  await d.getByRole('button', { name: 'Créer la déchetterie' }).click();
  await page.getByText('Déchetterie créée.').waitFor();
  await mesurer(page);
  const sites = await enSuperAdmin(url, (c) => c.query('SELECT nom, horaires_ete, dechets_acceptes, latitude::float8 AS lat FROM dechetterie WHERE territoire_id = $1 ORDER BY nom', [T]).then((r) => r.rows));
  assert.deepEqual(sites.map((x) => x.nom), ['Déchetterie fictive A', 'Déchetterie fictive B', 'Déchetterie fictive D']);
  assert.deepEqual(sites[2].horaires_ete, [{ jour: 2, ouverture: '09:00', fermeture: '12:00' }]);
  assert.deepEqual(sites[2].dechets_acceptes, ['Gravats', 'Cartons']);
  assert.equal(sites[2].lat, 47.85);

  const journal = await enSuperAdmin(url, (c) => c.query(`SELECT action FROM journal_admin WHERE territoire_id = $1 AND role = 'admin_territoire' ORDER BY le`, [T]).then((r) => r.rows.map((x) => x.action)));
  assert.ok(journal.includes('publication.archiver'));
  assert.ok(journal.includes('dechetterie.importer'));
  await contexte.close();
});

test('console du super-admin : anomalies, supervision, territoires, pas d’onglet « Anomalie »', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`http://127.0.0.1:${serveur.address().port}/admin`);
  assert.deepEqual(await page.getByRole('tab').allInnerTexts(), ['Anomalies', 'Supervision', 'Territoires']);
  await page.getByRole('heading', { name: 'Anomalies remontées par les admins' }).waitFor();
  await page.getByRole('tab', { name: 'Supervision' }).click();
  await page.locator('#onglet-supervision .rapport p').first().waitFor();
  await page.getByRole('tab', { name: 'Territoires' }).click();
  await page.locator('#onglet-territoires').getByText('Territoire fictif onglets').waitFor();
  await mesurer(page);
  await contexte.close();
});
