// E2E (décision 0031) : « L’essentiel » de l’accueil, repris de MAT — cartes
// Mairie, Météo, Déchets, Prochaine manifestation ; fenêtres Urgences et
// Personnalisation ; ciel qui suit la météo et les fêtes (dont une fête locale
// tirée de l’agenda). Chromium réel, réseau externe coupé, sources simulées.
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
import { sourcesFictives } from '../fixtures/environnement.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(6101); const A = uid(6111); const B = uid(6112);
// Commune B : météo en panne. Commune A : météo fictive (code 3, « couvert »).
const sources = sourcesFictives({ 99612: { meteo: new Error('panne') } });
// Ouverte tous les jours, toute la journée : « Ouverte » quelle que soit l’heure du test.
const TOUJOURS = JSON.stringify(['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche']
  .map((j) => ({ du: j, au: j, plages: [{ debut: '00:00', fin: '23:59' }] })));

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
  await c.query('DELETE FROM publication WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM commune_preference WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM dechetterie WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000611', 'Territoire fictif essentiel', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, departement) VALUES
                     ($1, $3, '99611', 'Essentiel A', 'essentiel-a', true, 'active', 47.8, 1.8, '99'),
                     ($2, $3, '99612', 'Essentiel B', 'essentiel-b', true, 'active', 47.9, 1.9, '99') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/essentiel-a/', $1, $2, 'provisoire'), ('localhost', '/essentiel-b/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, telephone, horaires) VALUES ($1, $2, '01 02 03 04 05', $3)
                   ON CONFLICT (commune_id) DO UPDATE SET telephone = EXCLUDED.telephone, horaires = EXCLUDED.horaires`, [A, T, TOUJOURS]);
    await c.query(`INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver, dechets_acceptes)
                   VALUES ($1, 'Site du bandeau', 'Route', 47.81, 1.79, '[]', '[]', '04-01', '10-01', '{}')`, [T]);
    // B : la mairie a choisi une déchetterie éloignée par défaut (décision 0047).
    const { rows: [loin] } = await c.query(`INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver, dechets_acceptes)
                   VALUES ($1, 'Site lointain', 'Chemin', 48.5, 2.5, '[]', '[]', '04-01', '10-01', '{}') RETURNING id`, [T]);
    await c.query('INSERT INTO commune_preference (commune_id, territoire_id, dechetterie_defaut) VALUES ($1, $2, $3)', [B, T, loin.id]);
    // Un événement qui commence dans une minute : « Aujourd’hui », donc fête locale dans le ciel.
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, statut, publie_le, debut, fin)
                   VALUES ($1, $2, 'commune', 'evenement', 'Fête du village', 'Sur la place', 'publiee', now(), now() + interval '1 minute', now() + interval '3 hours')`, [T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, pool, sourcesEnvironnement: sources }).listen(0);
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

async function ouvrir(chemin, { largeur = 375, mouvement = 'no-preference' } = {}) {
  const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 }, reducedMotion: mouvement });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(base + chemin);
  await page.waitForFunction(() => document.querySelector('#essentiel')?.dataset.effets !== undefined);
  return { page, contexte };
}

const mesurer = (page) => page.evaluate(() => {
  const visibles = [...document.querySelectorAll('body *')].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  return {
    petitTexte: visibles.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30)),
    petitesCibles: [...document.querySelectorAll('a, button, input, select, textarea, summary')].filter((e) => e.checkVisibility())
      .map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.height < 24 || r.width < 24).map(([e]) => e.outerHTML.slice(0, 60)),
    debordement: document.documentElement.scrollWidth > window.innerWidth,
  };
});

test('quatre cartes lues à leur source ; ciel couvert et fête locale ; mesuré à 375 et 1280 px', opts, async () => {
  for (const largeur of [375, 1280]) {
    const { page, contexte } = await ouvrir('/essentiel-a/', { largeur });
    const z = page.locator('#essentiel');
    const texte = await z.textContent();
    // Les cartes ne s’affichent que sur mobile ; au bureau, la mise en page de MAT
    // les remplace (décision 0074) : on n’y mesure que le rendu (axe, tailles).
    if (largeur < 1024) {
      const vu = await z.innerText(); // titres de carte en capitales (CSS, décision 0033) : comparaisons /i
      assert.match(vu, /Mairie\s+Ouverte\s+Jusqu’à 23\sh\s59/i);
      assert.match(vu, /Météo\s+6 °C\s+Couvert/i);
      assert.match(vu, /Déchets\s+Déchetterie fermée\s+Site du bandeau/i);
      assert.match(vu, /Prochaine manifestation\s+(Aujourd’hui|Demain)\s+Fête du village/i);
      for (const [nom, ancre] of [['Mairie', '#mairie'], ['Météo', '#meteo'], ['Déchets', '#dechets'], ['Prochaine manifestation', '#agenda']]) {
        assert.equal(await z.getByRole('link', { name: new RegExp(`^${nom}`) }).getAttribute('href'), ancre, `${largeur} px : carte ${nom}`);
      }
    }
    const effets = await z.getAttribute('data-effets');
    assert.equal(await z.getAttribute('data-meteo'), 'couvert');
    assert.ok(effets.split(' ').includes('couvert'), effets);
    if (texte.includes('Aujourd’hui')) assert.ok(effets.split(' ').includes('fete-locale'), effets);
    assert.ok(await page.locator('.ciel i').count() > 0, 'décor dessiné');
    assert.equal(await page.locator('.ciel').getAttribute('aria-hidden'), 'true');
    assert.equal(await page.locator('.ciel').evaluate((n) => n.textContent.trim()), '', 'aucun texte dans le décor');

    await page.evaluate(readFileSync(AXE, 'utf8'));
    const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
    assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), [], `${largeur} px`);
    const m = await mesurer(page);
    assert.deepEqual(m.petitTexte, [], `${largeur} px : texte < 12 px`);
    assert.deepEqual(m.petitesCibles, [], `${largeur} px : cible < 24 px`);
    assert.equal(m.debordement, false, `${largeur} px : défilement horizontal`);
    await contexte.close();
  }
});

test('commune sans fiche ni météo : « Indisponible », rien d’inventé, ciel sans effet météo', opts, async () => {
  const { page, contexte } = await ouvrir('/essentiel-b/');
  const texte = await page.locator('#essentiel').innerText();
  assert.match(texte, /Mairie\s+Indisponible\s+Horaires non renseignés/i);
  assert.match(texte, /Météo\s+Indisponible/i);
  assert.match(texte, /Prochaine manifestation\s+Aucune pour le moment/i);
  assert.doesNotMatch(texte, /°C/, 'aucune température inventée');
  assert.equal(await page.locator('#essentiel').getAttribute('data-meteo'), '');
  await contexte.close();
});

test('Urgences : numéros nationaux et téléphone de la mairie, Échap rend le focus', opts, async () => {
  const { page, contexte } = await ouvrir('/essentiel-a/');
  const bouton = page.getByRole('button', { name: 'Urgences' });
  await bouton.click();
  const d = page.getByRole('dialog', { name: 'Numéros d’urgence' });
  await d.waitFor();
  for (const [nom, n] of [['SAMU 15', '15'], ['Police 17', '17'], ['Pompiers 18', '18'], ['Européen 112', '112'], ['Urgence par SMS 114', '114']]) {
    assert.equal(await d.getByRole('link', { name: nom, exact: true }).getAttribute('href'), `tel:${n}`);
  }
  // Format de MAT : bloc « Urgences » en tête, lignes d’aide, services publics (Enedis suit le département).
  assert.deepEqual(await d.locator('h3').allInnerTexts(), ['🚨 URGENCES', '🏥 SANTÉ', '🆘 LIGNES D’AIDE SPÉCIALISÉES', '🏛️ MA MAIRIE', '🏢 SERVICES PUBLICS']);
  assert.equal(await d.getByRole('link', { name: '0800 47 33 33' }).getAttribute('href'), 'tel:0800473333');
  assert.equal(await d.getByRole('link', { name: '01 02 03 04 05' }).getAttribute('href'), 'tel:0102030405');
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document.querySelector('#urgences'), { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => v.id), []);
  const m = await mesurer(page);
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
  await page.keyboard.press('Escape');
  await d.waitFor({ state: 'hidden' });
  assert.ok(await bouton.evaluate((b) => b === document.activeElement), 'focus rendu au bouton');
  await contexte.close();
});

test('Personnalisation : thème sombre et grand texte retenus sur l’appareil ; animations réduites', opts, async () => {
  const { page, contexte } = await ouvrir('/essentiel-a/');
  await page.getByRole('button', { name: 'Personnalisation' }).click();
  const d = page.getByRole('dialog', { name: 'Personnalisation' });
  await d.getByRole('radio', { name: 'Sombre', exact: true }).check();
  await d.getByRole('radio', { name: 'Grande', exact: true }).check();
  await d.getByRole('switch', { name: /Animations du ciel/ }).uncheck();
  assert.equal(await page.locator('.ciel i').count(), 0, 'plus aucun décor animé');
  const m = await mesurer(page);
  assert.deepEqual(m.petitesCibles, [], 'fenêtre de personnalisation : cibles ≥ 24 px');
  await d.getByRole('button', { name: 'Fermer' }).click();
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#essentiel')?.dataset.effets !== undefined);
  const html = await page.evaluate(() => ({ ...document.documentElement.dataset, taille: getComputedStyle(document.documentElement).fontSize, fond: getComputedStyle(document.body).backgroundColor }));
  assert.equal(html.theme, 'sombre');
  assert.equal(html.taille, '18px');
  assert.notEqual(html.fond, 'rgb(255, 255, 255)', 'fond sombre appliqué');
  assert.equal(await page.locator('.ciel i').count(), 0, 'réglage conservé après rechargement');
  assert.equal(await page.getByRole('switch', { name: /Animations du ciel/, includeHidden: true }).isChecked(), false, 'interrupteur relu');
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), [], 'thème sombre forcé');
  await contexte.close();

  // Réglages de MAT : contraste élevé, daltonien, encarts masqués ; tout se réinitialise.
  {
    const { page: q, contexte: cx } = await ouvrir('/essentiel-a/');
    await q.getByRole('button', { name: 'Personnalisation' }).click();
    const f = q.getByRole('dialog', { name: 'Personnalisation' });
    for (const nom of [/Contraste élevé/, /Mode daltonien/, /Masquer les encarts/, /Espacement des lignes/, /Boutons plus grands/]) await f.getByRole('switch', { name: nom }).check();
    const ds = await q.evaluate(() => ({ ...document.documentElement.dataset }));
    assert.deepEqual([ds.contraste, ds.daltonien, ds.encarts, ds.interligne, ds.cibles], ['eleve', 'oui', 'masques', 'large', 'grandes']);
    assert.equal(await q.locator('.cartes').isVisible(), false, 'encarts masqués');
    assert.equal(await q.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(255, 255, 255)', 'contraste élevé : fond blanc');
    const m2 = await mesurer(q);
    assert.deepEqual(m2.petitesCibles, []);
    await f.getByRole('button', { name: 'Fermer' }).click();
    await q.evaluate(readFileSync(AXE, 'utf8'));
    const v2 = await q.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
    assert.deepEqual(v2.violations.map((v) => v.id), [], 'contraste élevé et daltonien');
    await q.getByRole('button', { name: 'Personnalisation' }).click();
    await f.getByRole('button', { name: 'Réinitialiser' }).click();
    // Tout réinitialisé : il ne reste que le thème par défaut (bleu, décision 0079).
    assert.deepEqual(await q.evaluate(() => ({ ...document.documentElement.dataset })), { theme: 'bleu' }, 'tout réinitialisé');
    assert.equal(await q.locator('.cartes').isVisible(), true);
    await cx.close();
  }

  // Téléphone réglé sur « réduire les animations » : teinte seule, aucun décor.
  const r = await ouvrir('/essentiel-a/', { mouvement: 'reduce' });
  assert.equal(await r.page.locator('.ciel i').count(), 0);
  await r.contexte.close();
});

// Aperçu des ambiances (MAT, usage mairie) : cinq appuis rapides sur le titre de
// Personnalisation ; mémoire seulement, bandeau tant que c’est simulé.
test('Aperçu des ambiances : déclencheur caché, simulation signalée, retour au réel', opts, async () => {
  const { page, contexte } = await ouvrir('/essentiel-a/');
  const z = page.locator('#essentiel');
  assert.equal(await page.locator('#apercu-ambiances').count(), 0, 'absent du DOM des habitants');
  await page.getByRole('button', { name: 'Personnalisation' }).click();
  const d = page.getByRole('dialog', { name: 'Personnalisation' });
  const titre = d.getByRole('heading', { name: 'Personnalisation' });
  for (let i = 0; i < 4; i++) await titre.click();
  assert.equal(await page.locator('#apercu-ambiances').count(), 0, 'quatre appuis ne suffisent pas');
  await titre.click();
  await d.waitFor({ state: 'hidden' });
  const p = page.getByRole('dialog', { name: /Aperçu des ambiances/ });
  await p.waitFor();
  assert.ok(await p.getByLabel('Météo').evaluate((s) => s === document.activeElement), 'focus dans le panneau');
  await page.getByRole('status').filter({ hasText: 'APERÇU' }).waitFor();
  // Valeurs par défaut : ciel dégagé, plein jour → soleil.
  assert.ok((await z.getAttribute('data-effets')).split(' ').includes('soleil'));
  await p.getByLabel('Météo').selectOption({ label: 'Neige' });
  await p.getByLabel('Moment').selectOption({ label: 'Nuit' });
  await p.getByLabel('Saison / fête').selectOption({ label: 'Halloween (29-31 oct.)' });
  assert.equal(await z.getAttribute('data-meteo'), 'neige');
  assert.equal(await z.getAttribute('data-moment'), 'nuit');
  const effets = (await z.getAttribute('data-effets')).split(' ');
  assert.ok(effets.includes('neige') && effets.includes('halloween'), effets.join(' '));
  assert.equal(await page.locator('.entete').getAttribute('data-teinte'), 'couvert');
  assert.match(await z.innerText(), /Météo\s+6 °C\s+Couvert/i, 'la carte Météo reste réelle');
  const m = await mesurer(page);
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), [], 'panneau d’aperçu');
  await p.getByRole('button', { name: 'Revenir au réel' }).click();
  assert.equal(await z.getAttribute('data-meteo'), 'couvert');
  assert.equal(await page.locator('#apercu-bandeau').count(), 0, 'bandeau retiré');
  await p.getByLabel('Météo').selectOption({ label: 'Orage' });
  await p.getByRole('button', { name: 'Fermer' }).click();
  assert.equal(await page.locator('#apercu-ambiances').count(), 0);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#essentiel')?.dataset.effets !== undefined);
  assert.equal(await z.getAttribute('data-meteo'), 'couvert', 'rechargement : retour au réel');
  assert.equal(await page.locator('#apercu-bandeau').count(), 0);
  await contexte.close();
});

test('Ma déchetterie : celle de la mairie d’abord, puis celle choisie sur le téléphone', opts, async () => {
  const { page, contexte } = await ouvrir('/essentiel-b/');
  await page.locator('#carte-dechets-detail').filter({ hasText: 'Site lointain' }).waitFor();
  await page.goto(`${base}/essentiel-b/#dechets`);
  const ma = page.locator('#ma-dechetterie-titre');
  assert.equal(await ma.innerText(), 'Site lointain');
  const autre = page.locator('#dechets details', { hasText: 'Site du bandeau' });
  await autre.locator('summary').click();
  await autre.getByRole('button', { name: 'En faire ma déchetterie' }).click();
  await ma.filter({ hasText: 'Site du bandeau' }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'ma-dechetterie-titre', 'le focus suit le choix');
  assert.equal(await page.evaluate(() => localStorage.getItem('tav_dechetterie')) !== null, true);
  await page.goto(`${base}/essentiel-b/`);
  await page.locator('#carte-dechets-detail').filter({ hasText: 'Site du bandeau' }).waitFor();
  // A n’a pas de choix de mairie : la plus proche.
  const a = await ouvrir('/essentiel-a/');
  await a.page.locator('#carte-dechets-detail').filter({ hasText: 'Site du bandeau' }).waitFor();
  await a.contexte.close();
  await contexte.close();
});
