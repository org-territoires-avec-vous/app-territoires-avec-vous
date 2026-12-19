// E2E : notifications comme MAT — interrupteurs en tête de l’écran Actualités
// (ma commune, l’intercommunalité), bloc de l’accueil qui suit, proposition
// après l’installation (une fois). Le service push du navigateur est simulé :
// la CI n’appelle aucun service extérieur.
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
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, pool, clePush: 'BEssaiCleVapidPubliqueFictive000' }).listen(0);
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
    let permission = 'default';
    Object.defineProperty(Notification, 'permission', { get: () => permission });
    Notification.requestPermission = async () => { permission = reponse; return reponse; };
    let sub = null;
    const faux = { endpoint: ENDPOINT, toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'BCleEssai', auth: 'authEssai' } }) };
    PushManager.prototype.getSubscription = async () => sub;
    PushManager.prototype.subscribe = async () => { sub = faux; return sub; };
    if (installee) {
      const mm = window.matchMedia.bind(window);
      window.matchMedia = (q) => (q === '(display-mode: standalone)' ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : mm(q));
    }
  }, { reponse, installee, ENDPOINT });
  const page = await contexte.newPage();
  await page.goto(base + chemin);
  return { page, contexte };
}

test('écran Actualités : deux interrupteurs, enregistrés sur le serveur, repris par le bloc de l’accueil', opts, async () => {
  const { page, contexte } = await ouvrir('/notifs-a/#actualites');
  const barre = page.locator('#actualites .notif-barre');
  await barre.waitFor();
  assert.match(await barre.innerText(), /Être prévenu à chaque publication/);
  const commune = barre.getByRole('switch', { name: 'Ma commune' });
  const territoire = barre.getByRole('switch', { name: 'Territoire fictif notifs' });
  assert.equal(await commune.isChecked(), false);
  assert.equal(await territoire.isChecked(), false);
  // Les autres communes se suivent depuis « Changer de commune ».
  assert.equal(await barre.getByRole('link', { name: 'les suivre' }).getAttribute('href'), '#communes');
  // Compact : la barre ne mange pas l’écran.
  assert.ok((await barre.boundingBox()).height < 200, 'barre compacte');

  await commune.check();
  await barre.getByText('Notifications activées : Ma commune.').waitFor();
  assert.deepEqual(await abonnement(), { ma_commune: true, mon_territoire: false });
  await page.locator('#notifications').getByRole('switch', { name: 'Ma commune', includeHidden: true }).and(page.locator(':checked')).waitFor({ state: 'attached' });

  await territoire.check();
  await barre.getByText('Notifications activées : Territoire fictif notifs.').waitFor();
  assert.deepEqual(await abonnement(), { ma_commune: true, mon_territoire: true });
  await commune.uncheck();
  await barre.getByText('Notifications désactivées : Ma commune.').waitFor();
  assert.deepEqual(await abonnement(), { ma_commune: false, mon_territoire: true });
  await contexte.close();
});

test('autorisation refusée par le navigateur : l’interrupteur revient et le dit', opts, async () => {
  const { page, contexte } = await ouvrir('/notifs-a/#actualites', { reponse: 'denied' });
  const barre = page.locator('#actualites .notif-barre');
  const commune = barre.getByRole('switch', { name: 'Ma commune' });
  await commune.click();
  await barre.getByText('Notifications bloquées par le navigateur').waitFor();
  assert.equal(await commune.isChecked(), false);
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
  await page.locator('#notifications h2').waitFor();
  assert.equal(await page.locator('#proposer-notifs[open]').count(), 0, 'proposée une seule fois');
  await contexte.close();
});
