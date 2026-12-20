// E2E (T11) : une photo de 8 Mo part à moins de 1 Mo, compressée dans un vrai
// Chromium par public/compression.js, servi à l’adresse d’une commune.
// Réseau externe coupé.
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
const T = uid(5101); const A = uid(5111);

let pool; let serveur; let navigateur; let base;
const nettoyer = (c) => c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000511', 'E2E fichiers', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $2, '99511', 'Compression E2E', 'compression-e2e', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/compression-e2e/', $1, $2, 'provisoire')`, [T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, pool }).listen(0);
  base = `http://localhost:${serveur.address().port}/compression-e2e/`;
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

test('une photo de 8 Mo part à moins de 1 Mo', opts, async () => {
  const contexte = await navigateur.newContext();
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(base);
  const r = await page.evaluate(async (b) => {
    const { compresser } = await import(`${b}compression.js`);
    // « Photo » de 4000 × 3000 : dégradés et grain, encodée en PNG pour dépasser 8 Mo.
    const toile = document.createElement('canvas');
    toile.width = 4000; toile.height = 3000;
    const ctx = toile.getContext('2d');
    const img = ctx.createImageData(4000, 3000);
    let graine = 7;
    for (let i = 0; i < img.data.length; i += 4) {
      const p = i / 4; const x = p % 4000; const y = Math.floor(p / 4000);
      graine = (graine * 1103515245 + 12345) & 0x7fffffff;
      const grain = (graine % 48) - 24;
      img.data[i] = (x / 16 + grain) & 255;
      img.data[i + 1] = (y / 12 + grain) & 255;
      img.data[i + 2] = ((x + y) / 28 + grain) & 255;
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const photo = await new Promise((res) => { toile.toBlob(res, 'image/png'); });
    const t0 = performance.now();
    const sortie = await compresser(photo);
    const bitmap = await createImageBitmap(sortie);
    return { avant: photo.size, apres: sortie.size, type: sortie.type, l: bitmap.width, h: bitmap.height, ms: performance.now() - t0 };
  }, base);
  assert.ok(r.avant >= 8_000_000, `photo d’essai de ${r.avant} octets`);
  assert.ok(r.apres < 1_000_000, `compressée à ${r.apres} octets`);
  assert.ok(['image/webp', 'image/jpeg'].includes(r.type));
  assert.ok(Math.max(r.l, r.h) <= 1600);
  assert.equal(Math.round((r.l / r.h) * 100), 133, 'proportions gardées');
  await contexte.close();
});

test('vignette d’un portrait d’élu (T32) : carré de 360 px pris en haut de la photo', opts, async () => {
  const contexte = await navigateur.newContext();
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(base);
  const r = await page.evaluate(async (b) => {
    const { vignetteDepuis } = await import(`${b}compression.js`);
    // Portrait 600 × 900 : haut rouge (le visage), bas bleu.
    const toile = document.createElement('canvas');
    toile.width = 600; toile.height = 900;
    const ctx = toile.getContext('2d');
    ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 600, 600);
    ctx.fillStyle = '#0000ff'; ctx.fillRect(0, 600, 600, 300);
    const photo = await new Promise((res) => { toile.toBlob(res, 'image/png'); });
    const v = await vignetteDepuis(photo);
    const bmp = await createImageBitmap(v);
    const t = document.createElement('canvas'); t.width = bmp.width; t.height = bmp.height;
    const c = t.getContext('2d'); c.drawImage(bmp, 0, 0);
    const bas = c.getImageData(180, 350, 1, 1).data;
    return { type: v.type, taille: v.size, l: bmp.width, h: bmp.height, bas: [bas[0], bas[2]] };
  }, base);
  assert.ok(['image/webp', 'image/jpeg'].includes(r.type));
  assert.equal(r.l, 360); assert.equal(r.h, 360);
  assert.ok(r.taille < 60_000, `${r.taille} octets`);
  assert.ok(r.bas[0] > 200 && r.bas[1] < 60, 'le bas de la vignette est encore le haut du portrait');
  await contexte.close();
});
