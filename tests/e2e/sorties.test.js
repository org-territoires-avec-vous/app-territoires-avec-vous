// E2E (décision 0072) : l’intercommunalité suit un agenda proposé et le lit
// (API OpenAgenda simulée) ; la console dit ce que la lecture a donné.
// L’habitant ouvre « Événements » depuis le plan du site (tuile facultative) :
// l’événement proche, hors du territoire, porte sa ville et sa distance ;
// le loin et le doublon de l’agenda du territoire n’y sont pas. Mobile et
// bureau ; clavier, axe, texte ≥ 12 px, cibles ≥ 24 px ; réseau externe coupé.
import { readFileSync } from 'node:fs';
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

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(3501); const A = uid(3511); const U = uid(3591);
const TERRITOIRE = { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null };

const demain = (h) => new Date(Date.now() + 24 * 3600_000 + h * 3600_000).toISOString();
const ev = (u, titre, lat, lon, ville, h = 0) => ({
  uid: u, title: { fr: titre }, location: { latitude: lat, longitude: lon, city: ville, name: 'Salle des fêtes' },
  timings: [{ begin: demain(h), end: demain(h + 2) }],
});
// L’agenda proposé « Orléans Métropole » (data/sorties-modeles.json), simulé.
const EVENEMENTS = [
  ev('1', 'Concert de Noël', 47.85, 1.75, 'Ville-Voisine'),
  ev('2', 'Salon lointain', 48.9, 2.3, 'Paris'),
  ev('3', 'Bourse aux jouets', 47.8, 1.7, 'Fêtière A', 4),
];
const fetchAgenda = async (adresse) => (new URL(adresse).pathname.includes('/agendas/35710944/')
  ? { ok: true, status: 200, json: async () => ({ events: EVENEMENTS, after: null }) }
  : { ok: false, status: 404 });

let pool; let serveur; let navigateur; let base;
// Département 45 retiré à la fin (il ferait lire ce département aux carburants).
async function nettoyer(c) {
  await c.query('UPDATE commune SET departement = NULL WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM sortie_agenda WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM publication WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000351', 'CC des Fêtes', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, departement)
                   VALUES ($1, $2, '99351', 'Fêtière A', 'fetiere-a', true, 'active', 47.8, 1.7, '45')
                   ON CONFLICT (id) DO UPDATE SET departement = EXCLUDED.departement`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'sorties-3591@essai.invalid', 'Admin sorties') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/fetiere-a/', $1, $2, 'provisoire')`, [T, A]);
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, debut, lieu, statut, publie_le)
                   VALUES ($1, $2, 'commune', 'evenement', 'Bourse aux jouets', 'Saisi par la mairie', $3, 'Salle des fêtes', 'publiee', now())`, [T, A, demain(4)]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null,
    fetchAgenda, cleOpenAgenda: 'cle-essai',
    authentifier: async (req) => (req.originalUrl.startsWith('/fetiere-a/admin') || req.originalUrl.startsWith('/fetiere-a/api/admin') ? TERRITOIRE : null) }).listen(0);
  base = `http://localhost:${serveur.address().port}`;
  navigateur = await chromium.launch();
});

after(async () => {
  if (opts.skip) return;
  await navigateur?.close();
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

async function mesurer(page, ou = 'body') {
  const m = await page.evaluate((sel) => ({
    petitTexte: [...document.querySelectorAll(`${sel} *`)].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30)),
    petitesCibles: [...document.querySelectorAll(`${sel} a, ${sel} button, ${sel} select, ${sel} textarea, ${sel} input:not([type=checkbox]):not([type=radio]), ${sel} summary`)]
      .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.outerHTML.slice(0, 80)),
  }), ou);
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);
}

test('console de l’intercommunalité : un agenda proposé suivi, lu, et son bilan', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/fetiere-a/admin#onglet-sorties`);
  const p = page.locator('#onglet-sorties');
  await p.getByRole('heading', { name: 'Événements', level: 2 }).waitFor();
  await p.getByText('Aucun agenda suivi : seules les manifestations du territoire s’affichent.').waitFor();
  await mesurer(page, 'main');
  await p.getByRole('button', { name: 'Suivre « Orléans Métropole »' }).click();
  await page.getByText('Agenda ajouté : il sera lu dans l’heure.').waitFor();
  await p.getByRole('heading', { name: 'Agendas suivis (1)', level: 3 }).waitFor();
  await p.getByRole('button', { name: 'Lire maintenant' }).click();
  await page.getByText('Agendas relus.').waitFor();
  await p.getByText(/3 événement\(s\) lu\(s\), 2 dans le rayon d’une commune, 1 trop loin, 0 sans lieu localisé \(non affichés\), 1 doublon\(s\) écarté\(s\)\./).waitFor();
  await mesurer(page, 'main');
  await contexte.close();
});

for (const [largeur, nom] of [[390, 'mobile'], [1280, 'bureau']]) {
  test(`${nom} : écran « Événements » (plan du site) : proche affiché avec sa distance, loin et doublon absents`, opts, async () => {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 } });
    await couperReseauExterne(contexte);
    const page = await contexte.newPage();
    // Tuile facultative : l’écran s’ouvre depuis le plan du site, partout.
    await page.goto(`${base}/fetiere-a/plan-du-site`);
    await page.getByRole('link', { name: 'Événements' }).click();
    const zone = page.locator('#sorties');
    await zone.getByRole('heading', { name: 'Événements', level: 2 }).waitFor();
    await zone.getByText('Concert de Noël').waitFor();
    const texte = await zone.innerText();
    assert.match(texte, /Sorties et événements dans un rayon de 15 km autour de Fêtière A\./);
    assert.match(texte, /Ville-Voisine, à 6,\d km — agenda « Orléans Métropole »/);
    assert.match(texte, /Fêtière A \(ma commune\)/);
    assert.match(texte, /2 événements à venir\. 1 doublon écarté \(même jour, même titre\)\./);
    assert.doesNotMatch(texte, /Salon lointain/);
    assert.equal((texte.match(/Bourse aux jouets/g) ?? []).length, 1, 'une seule fois');
    const lien = zone.getByRole('link', { name: 'Voir sur OpenAgenda (nouvelle fenêtre)' });
    assert.match(await lien.getAttribute('href'), /^https:\/\/openagenda\.com\/agendas\/35710944\/events\/1$/);
    await mesurer(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.body.dataset.ecran);
    await contexte.close();
  });
}
