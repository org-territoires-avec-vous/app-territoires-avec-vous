// E2E (décision 0041) : une actualité à plusieurs photos s’affiche en galerie
// balayable avec sa barre « 1 / 3 », une photo seule sans galerie, et la vidéo
// sans lecture automatique ni préchargement. axe sans violation.
// Stockage fictif : les images ne chargent pas (réseau externe coupé), le rendu se vérifie.
import { readFileSync } from 'node:fs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { creerStockage } from '../../lib/s3.js';
import { couperReseauExterne } from './reseau.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(6601); const A = uid(6611);
const M = [uid(6621), uid(6622), uid(6623), uid(6624), uid(6625)];
const stockage = creerStockage({ endpoint: 'https://s3.essai.invalid', region: 'fr-par', bucket: 'b', cle: 'k', secret: 's' });

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  for (const t of ['publication', 'media']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000661', 'Territoire fictif médias', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99661', 'Medias A', 'medias-a', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await nettoyer(c);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/medias-a/', $1, $2, 'provisoire')`, [T, A]);
    for (const [i, id] of M.entries()) {
      const video = i === 4;
      await c.query(`INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, texte_alt) VALUES ($1, $2, $3, $4, $5, 100, $6)`,
        [id, T, A, `t/999000661/c/99661/${video ? 'video' : 'publication'}/${id}.${video ? 'mp4' : 'webp'}`, video ? 'video/mp4' : 'image/webp', video ? null : `Photo ${i + 1}`]);
    }
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, statut, publie_le, photos, video_media, video_accessible) VALUES
                     ($1, $2, 'commune', 'actualite', 'Fête du village', 'En images.', 'publiee', now(), $3, $4, true),
                     ($1, $2, 'commune', 'actualite', 'Marché', 'Une photo.', 'publiee', now() - interval '1 day', $5, NULL, false)`,
    [T, A, M.slice(0, 3), M[4], [M[3]]]);
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, statut, publie_le, debut, photos) VALUES
                     ($1, $2, 'commune', 'evenement', 'Concert', 'Sur la place.', 'publiee', now(), now() + interval '3 days', $3)`, [T, A, [M[1], M[2]]]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, pool, stockage }).listen(0);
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

test('galerie, photo seule et vidéo d’une actualité', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/medias-a/#actualites`);
  const fete = page.locator('#actualites article', { hasText: 'Fête du village' });
  await fete.waitFor();
  assert.equal(await fete.locator('.galerie img').count(), 3);
  assert.deepEqual(await fete.locator('.galerie img').evaluateAll((l) => l.map((i) => i.alt)), ['Photo 1', 'Photo 2', 'Photo 3']);
  assert.match(await fete.locator('.galerie-barre').innerText(), /1 \/ 3/);
  await fete.getByRole('button', { name: 'Photo suivante' }).click();
  await page.waitForFunction(() => /2 \/ 3/.test(document.querySelector('.galerie-barre').textContent));
  const v = fete.locator('video');
  assert.equal(await v.getAttribute('preload'), 'none');
  assert.equal(await v.getAttribute('autoplay'), null);
  assert.ok(await v.evaluate((e) => e.paused));
  const marche = page.locator('#actualites article', { hasText: 'Marché' });
  assert.equal(await marche.locator('.galerie').count(), 0, 'une photo seule : pas de galerie');
  assert.equal(await marche.locator('img').count(), 1);
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((x) => `${x.id} : ${x.nodes.map((n) => n.target).join(', ')}`), []);
  await contexte.close();
});

test('agenda : la première photo de la publication est reprise', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/medias-a/#agenda`);
  const concert = page.locator('#agenda article', { hasText: 'Concert' }).first();
  await concert.waitFor();
  assert.deepEqual(await concert.locator('img.evenement-photo').evaluateAll((l) => l.map((i) => i.alt)), ['Photo 2']);
  await contexte.close();
});
