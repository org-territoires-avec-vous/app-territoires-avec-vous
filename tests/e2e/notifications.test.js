// E2E : notifications comme MAT — réglages dans « Personnalisation » (ma
// commune, l’intercommunalité), rappel d’une ligne dans Actualités tant que
// rien n’est activé, proposition après l’installation (une fois). Le service
// push du navigateur est simulé : la CI n’appelle aucun service extérieur.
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
const T = uid(6011); const A = uid(6021);
const ENDPOINT = 'https://push.essai.invalid/notif-e2e';

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM push_abonnement WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999006011', 'Territoire fictif notifs', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '96011', 'Notifs A', 'notifs-a', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/notifs-a/', $1, $2, 'provisoire')`, [T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: { ...sourcesEnvHorsLigne, alertesVigilance: true }, pool, clePush: 'BEssaiCleVapidPubliqueFictive000' }).listen(0);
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

const abonnement = () => enSuperAdmin(url, async (c) => (await c.query(
  'SELECT ma_commune, mon_territoire FROM push_abonnement WHERE endpoint = $1', [ENDPOINT],
)).rows[0] ?? null);

// Autorisation et service push simulés ; `installee` : l’application ouverte
// depuis l’écran d’accueil (display-mode: standalone).
async function ouvrir(chemin, { reponse = 'granted', installee = false } = {}) {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 844 } });
  await couperReseauExterne(contexte);
  await contexte.addInitScript(({ reponse, installee, ENDPOINT }) => {
    // Gardés le temps de l’onglet, comme le navigateur les garderait d’un rechargement à l’autre.
    Object.defineProperty(Notification, 'permission', { get: () => sessionStorage.getItem('essai-permission') ?? 'default' });
    Notification.requestPermission = async () => { sessionStorage.setItem('essai-permission', reponse); return reponse; };
    const faux = { endpoint: ENDPOINT, toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'BCleEssai', auth: 'authEssai' } }) };
    PushManager.prototype.getSubscription = async () => (sessionStorage.getItem('essai-abonne') ? faux : null);
    PushManager.prototype.subscribe = async () => { sessionStorage.setItem('essai-abonne', '1'); return faux; };
    if (installee) {
      const mm = window.matchMedia.bind(window);
      window.matchMedia = (q) => (q === '(display-mode: standalone)' ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : mm(q));
    }
  }, { reponse, installee, ENDPOINT });
  const page = await contexte.newPage();
  await page.goto(base + chemin);
  return { page, contexte };
}

test('Actualités : rappel d’une ligne tant que rien n’est activé, « Activer » abonne commune et intercommunalité', opts, async () => {
  await enSuperAdmin(url, (c) => c.query('DELETE FROM push_abonnement WHERE endpoint = $1', [ENDPOINT]));
  const { page, contexte } = await ouvrir('/notifs-a/#actualites');
  const barre = page.locator('#actualites .notif-barre');
  await barre.getByRole('button', { name: 'Activer' }).waitFor();
  assert.ok((await barre.boundingBox()).height < 80, 'une ligne, pas un panneau');
  await barre.getByRole('button', { name: 'Activer' }).click();
  await barre.getByText('Notifications activées').waitFor();
  assert.deepEqual(await abonnement(), { ma_commune: true, mon_territoire: true });
  // Plus de rappel une fois activées.
  await page.reload();
  await page.locator('#actualites').getByRole('tab', { name: 'Ma commune', includeHidden: true }).waitFor({ state: 'attached' });
  await page.locator('#notifications h3').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#actualites .notif-barre').isHidden(), true);
  await contexte.close();
});

test('Personnalisation : deux interrupteurs enregistrés sur le serveur ; plus de bloc sur l’accueil', opts, async () => {
  await enSuperAdmin(url, (c) => c.query('DELETE FROM push_abonnement WHERE endpoint = $1', [ENDPOINT]));
  const { page, contexte } = await ouvrir('/notifs-a/');
  assert.equal(await page.locator('.accueil #notifications').count(), 0, 'plus de bloc en bas de l’accueil');
  await page.locator('#ouvrir-personnalisation').click();
  const fenetre = page.locator('#personnalisation');
  const commune = fenetre.getByRole('switch', { name: /Ma commune/ });
  const territoire = fenetre.getByRole('switch', { name: /Territoire fictif notifs/ });
  await commune.waitFor({ state: 'attached' });
  assert.equal(await commune.isChecked(), false);
  await commune.click();
  await fenetre.getByText('Notifications activées : Ma commune.').waitFor();
  assert.deepEqual(await abonnement(), { ma_commune: true, mon_territoire: false });
  await territoire.click();
  await fenetre.getByText('Notifications activées : Territoire fictif notifs.').waitFor();
  assert.deepEqual(await abonnement(), { ma_commune: true, mon_territoire: true });
  assert.equal(await territoire.isChecked(), true);
  // Les autres communes : le lien ferme la fenêtre et ouvre « Changer de commune ».
  await fenetre.getByRole('link', { name: 'les suivre' }).click();
  await page.locator('#communes.ouvert').waitFor();
  assert.equal(await fenetre.isVisible(), false);
  await contexte.close();
});

test('Personnalisation : alertes météo, niveau minimum (jaune par défaut, comme MAT), gardé d’un réglage à l’autre', opts, async () => {
  await enSuperAdmin(url, (c) => c.query('DELETE FROM push_abonnement WHERE endpoint = $1', [ENDPOINT]));
  const niveau = () => enSuperAdmin(url, async (c) => (await c.query('SELECT vigilance_min FROM push_abonnement WHERE endpoint = $1', [ENDPOINT])).rows[0]?.vigilance_min);
  const { page, contexte } = await ouvrir('/notifs-a/');
  await page.locator('#ouvrir-personnalisation').click();
  const fenetre = page.locator('#personnalisation');
  const meteo = fenetre.getByRole('switch', { name: /Alertes météo/ });
  await meteo.waitFor({ state: 'attached' });
  assert.equal(await fenetre.getByRole('group', { name: 'Niveau minimum' }).isVisible(), false, 'pas de niveau tant que rien n’est activé');
  await meteo.click();
  await fenetre.getByText('à partir de la vigilance jaune').waitFor();
  assert.equal(await niveau(), 2);
  await fenetre.getByRole('radio', { name: 'Orange' }).click();
  await fenetre.getByText('à partir de la vigilance orange').waitFor();
  assert.equal(await niveau(), 3);
  if (process.env.CAPTURE) await page.screenshot({ path: process.env.CAPTURE });
  // Un autre réglage ne touche pas au niveau.
  await fenetre.getByRole('switch', { name: /Ma commune/ }).click();
  await fenetre.getByText('Notifications activées : Ma commune.').waitFor();
  assert.equal(await niveau(), 3);
  await page.reload();
  await page.locator('#ouvrir-personnalisation').click();
  assert.equal(await fenetre.getByRole('radio', { name: 'Orange' }).isChecked(), true);
  await meteo.click();
  await fenetre.getByText('Alertes météo désactivées.').waitFor();
  assert.equal(await niveau(), null);
  await meteo.click();
  await fenetre.getByText('à partir de la vigilance orange').waitFor();
  assert.equal(await niveau(), 3, 'dernier niveau retrouvé');
  await contexte.close();
});

test('autorisation refusée par le navigateur : rien n’est enregistré, et c’est dit', opts, async () => {
  await enSuperAdmin(url, (c) => c.query('DELETE FROM push_abonnement WHERE endpoint = $1', [ENDPOINT]));
  const { page, contexte } = await ouvrir('/notifs-a/#actualites', { reponse: 'denied' });
  const barre = page.locator('#actualites .notif-barre');
  await barre.getByRole('button', { name: 'Activer' }).click();
  await barre.getByText('Notifications bloquées par le navigateur').waitFor();
  assert.equal(await abonnement(), null);
  await contexte.close();
});

test('application installée : alertes proposées une fois, comme MAT', opts, async () => {
  await enSuperAdmin(url, (c) => c.query('DELETE FROM push_abonnement WHERE endpoint = $1', [ENDPOINT]));
  const { page, contexte } = await ouvrir('/notifs-a/', { installee: true });
  const fenetre = page.getByRole('dialog', { name: /est installée/ });
  await fenetre.waitFor();
  await fenetre.getByRole('button', { name: 'Activer les alertes' }).click();
  await fenetre.waitFor({ state: 'hidden' });
  assert.deepEqual(await abonnement(), { ma_commune: true, mon_territoire: true });
  await page.reload();
  await page.locator('#notifications h3').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#proposer-notifs[open]').count(), 0, 'proposée une seule fois');
  await contexte.close();
});

test('autre commune ouverte depuis une commune où les alertes sont actives : pas de proposition', opts, async () => {
  const { page, contexte } = await ouvrir('/notifs-a/', { installee: true });
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('tav_notifications:/une-autre-commune/', JSON.stringify({ ma_commune: true, mon_territoire: true }));
  });
  await page.reload();
  await page.locator('#notifications h3').waitFor({ state: 'attached' });
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('#proposer-notifs[open]').count(), 0);
  await contexte.close();
});
