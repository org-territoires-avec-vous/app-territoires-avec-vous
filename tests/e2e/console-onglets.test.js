// E2E (décision 0036) : console à onglets, côté commune puis côté
// intercommunalité. Onglets au clavier, publication, fiche de la mairie saisie
// (puis protégée du préremplissage), publication du territoire ciblée puis
// archivée, axe sans violation, texte ≥ 12 px, cibles ≥ 24 px.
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
const mails = [];
async function nettoyer(c) {
  await c.query('DELETE FROM publication WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM tuile WHERE territoire_id = $1', [T]);
  for (const t of ['commune_fiche', 'commune_preference']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM dechetterie WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM plu_regle WHERE territoire_id = $1', [T]);
  // Le territoire importé par l’écran « Territoires » : une commune ne se
  // supprime pas (aucune politique DELETE) ; on retire ses adresses et son
  // admin, et l’import suivant le met à jour.
  const { rows } = await c.query(`SELECT id FROM territoire WHERE siren = '999000639'`);
  for (const { id } of rows) {
    await c.query('DELETE FROM role_attribution WHERE territoire_id = $1', [id]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [id]);
  }
  await c.query(`DELETE FROM utilisateur WHERE email = 'admin-territoire-6301@essai.invalid'`);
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
    pool, hotePlateforme: '127.0.0.1', sourceDechetteries: async () => PUBLIDATA, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerMail: async (m) => { mails.push(m); }, envoyerPush: null,
    recupererEpci: async (siren) => {
      if (siren !== '999000639') throw new Error('inconnu');
      return { siren, nom: 'Intercommunalité importée', communes: [
        { code_insee: '99637', nom: 'Importée Un', codes_postaux: [], population: 100, latitude: 47.1, longitude: 1.1, departement: '99' },
        { code_insee: '99638', nom: 'Importée Deux', codes_postaux: [], population: 200, latitude: 47.2, longitude: 1.2, departement: '99' }] };
    },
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
      && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30)),
    petitesCibles: [...document.querySelectorAll('main a, main button, main select, main textarea, main input:not([type=checkbox]):not([type=radio]), main summary, main label.option')]
      .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.outerHTML.slice(0, 80)),
  }));
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);
}

test('console de la commune : onglets, publication, fiche de la mairie', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/gestion-a/admin`);
  const tabs = page.getByRole('tab');
  // La vue générale d’abord, le quotidien, puis le paramétrage (décision 0089).
  assert.deepEqual(await tabs.allInnerTexts(), ['Vue générale', 'Actualités', 'Signalements', 'Idées', 'Objets trouvés', 'MEL', 'Conseil municipal', 'Marchés', 'Annuaire', 'Bus et trains', 'Fiche mairie', 'Apparence', 'Notifications', 'Mise en service', 'Anomalie']);
  assert.equal(await page.getByRole('tab', { name: 'Communes' }).count(), 0, 'pas d’onglet du territoire');
  // Elle s’ouvre seule ; deux groupes, une couleur chacun, doublée du titre (affiché et lu).
  await page.getByRole('heading', { name: 'Vue générale' }).waitFor();
  const groupes = await page.evaluate(() => [...document.querySelectorAll('.groupe')].map((g) => ({
    titre: getComputedStyle(g, '::before').content.split(' / ')[0].replaceAll('"', ''),
    bord: getComputedStyle(g).borderLeftColor, onglets: g.querySelectorAll('[role="tab"]').length,
    lus: [...g.querySelectorAll('[role="tab"]')].every((o) => document.getElementById(o.getAttribute('aria-describedby'))?.textContent === g.dataset.titre),
  })));
  assert.deepEqual(groupes, [
    { titre: 'Au quotidien', bord: 'rgb(26, 61, 43)', onglets: 6, lus: true },
    { titre: 'Paramétrage et aide', bord: 'rgb(122, 74, 0)', onglets: 9, lus: true }]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, 'rien ne dépasse au téléphone');
  await mesurer(page);
  // Bureau : le quotidien sur une ligne, le paramétrage sur deux au plus, alignées ; l’onglet ouvert prend la couleur de son groupe.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('tab', { name: 'Fiche mairie' }).click();
  assert.equal(await page.getByRole('tab', { name: 'Fiche mairie' }).evaluate((e) => getComputedStyle(e).backgroundColor), 'rgb(122, 74, 0)');
  const rangees = await page.evaluate(() => [...document.querySelectorAll('.groupe')].map((g) => {
    const debuts = new Map();
    for (const o of g.querySelectorAll('[role="tab"]')) { const r = o.getBoundingClientRect(); if (!debuts.has(r.top)) debuts.set(r.top, r.left); }
    return [...debuts.values()];
  }));
  assert.equal(rangees[0].length, 1, 'le quotidien tient sur une ligne');
  assert.ok(rangees[1].length <= 2 && new Set(rangees[1]).size === 1, `paramétrage : lignes alignées (${rangees[1]})`);
  await mesurer(page);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.getByRole('tab', { name: 'Actualités' }).click();
  await page.getByRole('heading', { name: 'Actualités et agenda' }).waitFor();
  await mesurer(page);

  // Clavier : flèche droite → Signalements.
  await page.getByRole('tab', { name: 'Actualités' }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: 'Signalements' }).getAttribute('aria-selected'), 'true');
  await page.getByRole('heading', { name: 'Signalements' }).waitFor();
  assert.match(page.url(), /#onglet-signalements$/);

  // Publier une actualité : notification cochée par défaut ; une photo choisie
  // par erreur s’affiche en vignette et se retire avant l’envoi.
  await page.getByRole('tab', { name: 'Actualités' }).click();
  assert.equal(await page.getByRole('switch', { name: /Envoyer une notification/ }).isChecked(), true, 'notification cochée par défaut');
  // « Ajouter aussi à l’agenda » (comme MAT) : décochée ; la date n’apparaît que si elle sert.
  const agenda = page.getByRole('switch', { name: 'Ajouter aussi à l’agenda' });
  assert.equal(await agenda.isChecked(), false, 'agenda décoché par défaut');
  assert.equal(await page.locator('#pub-debut').isVisible(), false, 'pas de date pour une simple actualité');
  await agenda.click();
  assert.ok(await page.locator('#pub-debut').isVisible());
  await agenda.click();
  await page.locator('#pub-type').selectOption('evenement');
  assert.ok(await page.locator('#pub-debut').isVisible(), 'un événement a toujours sa date');
  assert.equal(await agenda.isVisible(), false, 'case inutile pour un événement');
  await page.locator('#pub-type').selectOption('actualite');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.locator('#pub-photos').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: png }, { name: 'b.png', mimeType: 'image/png', buffer: png }]);
  assert.equal(await page.locator('#onglet-actualites .apercus-photos img').count(), 2, 'vignettes des photos choisies');
  await page.getByRole('button', { name: 'Retirer la photo 2' }).click();
  assert.equal(await page.locator('#onglet-actualites .apercus-photos img').count(), 1);
  await page.getByRole('button', { name: 'Retirer la photo 1' }).click();
  assert.equal(await page.locator('#onglet-actualites .apercus-photos img').count(), 0, 'plus rien à envoyer');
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
  // lien externe avec pictogramme et catégorie, catégories déplaçables.
  await page.getByRole('tab', { name: 'Apparence' }).click();
  const enregistrer = page.getByRole('button', { name: 'Enregistrer l’accueil' });
  await enregistrer.waitFor();
  assert.ok(await enregistrer.isDisabled());
  // Plus d’« Ajouter une tuile » (décision 0087) : seulement des liens externes.
  assert.equal(await page.locator('#tuile-ajout').count(), 0);
  const titres = () => page.locator('.categorie h4').allInnerTexts();
  assert.deepEqual(await titres(), ['Démarches et services', 'Actualité et calendrier', 'Participez', 'Signalements et contacts', 'Associations et entreprises']);
  // Une tuile ne sort pas de sa catégorie : la première ne monte pas, la dernière ne descend pas.
  assert.ok(await page.getByRole('button', { name: 'Monter « Actualités »' }).isDisabled());
  assert.ok(await page.getByRole('button', { name: 'Descendre « Événements »' }).isDisabled());
  // Une catégorie se déplace en bloc ; sa place est dite, le focus suit.
  await page.getByRole('button', { name: 'Monter la catégorie « Associations et entreprises »' }).click();
  assert.deepEqual((await titres()).slice(3), ['Associations et entreprises', 'Signalements et contacts']);
  await page.getByText('Catégorie « Associations et entreprises » : place 4 sur 5.').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Monter la catégorie « Associations et entreprises »');
  await page.getByRole('button', { name: 'Monter « Entreprises et services »' }).click();
  await page.getByText('« Entreprises et services » : place 1 sur 2').waitFor();
  await mesurer(page);
  await page.getByLabel('Libellé de la tuile').fill('Site de l’école');
  await page.getByLabel('Adresse (https)').fill('https://ecole.essai.invalid/');
  await page.locator('input[name="lien-icone"][value="🏫"]').check();
  await page.getByLabel('Catégorie', { exact: true }).selectOption({ label: 'Liens utiles' });
  await page.getByRole('button', { name: 'Ajouter le lien' }).click();
  const choix = page.getByLabel('Catégorie du lien');
  await choix.waitFor();
  await choix.selectOption({ label: 'Démarches et services' });
  await page.getByText('« Site de l’école » est maintenant dans « Démarches et services ».').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SELECT', 'le focus reste sur la liste');
  assert.ok(!(await titres()).includes('Liens utiles'), 'une catégorie vidée disparaît');
  await mesurer(page);
  assert.ok(!(await enregistrer.isDisabled()), 'actif après une modification');
  await enregistrer.click();
  await page.getByText('Accueil enregistré.').waitFor();
  await accueil.reload();
  const tuile = accueil.locator('a.tuile[href="https://ecole.essai.invalid/"]');
  assert.match(await tuile.innerText(), /Site de l’école/);
  assert.match(await tuile.locator('.tuile-icone').innerText(), /🏫/);
  // L’habitant voit le même ordre que la console.
  assert.deepEqual(await accueil.locator('.rubrique > h2').allTextContents(), await titres());
  assert.equal(await accueil.locator('.rubrique', { has: tuile }).locator('h2').textContent(), 'Démarches et services');
  assert.equal(await accueil.locator('[aria-labelledby="rubrique-annuaires"] .tuile-libelle').first().textContent(), 'Entreprises et services');
  await enSuperAdmin(url, (c) => c.query('DELETE FROM tuile WHERE commune_id = $1', [A]));
  await contexte.close();
});

test('console de l’intercommunalité : communes, publication ciblée, archivage', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/gestion-b/admin`);
  assert.deepEqual(await page.getByRole('tab').allInnerTexts(), ['Actualités du territoire', 'Vue générale', 'Services', 'Événements', 'MEL', 'Carburants', 'Déchetteries', 'Communes', 'Anomalie']);
  await page.locator('#onglet-territoire-actualites').getByLabel('Titre', { exact: true }).waitFor();
  // Vue générale du territoire : tuiles illustrées, classement, tableau commune par commune.
  await page.getByRole('tab', { name: 'Vue générale' }).click();
  const vg = page.locator('#onglet-territoire-tableau');
  await vg.getByRole('heading', { name: 'L’essentiel du mois' }).waitFor();
  assert.equal(await vg.locator('.chiffres.illustres > li').count(), 7);
  const lignes = await vg.locator('table.detail tbody th').allInnerTexts();
  assert.ok(lignes.includes('Gestion A') && lignes.includes('Gestion B'), 'toutes les communes servies du territoire');
  await mesurer(page);
  await page.getByRole('tab', { name: 'Communes' }).click();
  const communes = page.locator('#onglet-communes');
  await communes.getByRole('heading', { name: 'Communes du territoire' }).waitFor();
  assert.equal(await communes.getByRole('link', { name: 'Ouvrir l’application de Gestion A' }).getAttribute('href'), '/gestion-a/');
  await mesurer(page);
  // La fiche d’une commune, en lecture : valeur, état, source.
  const ligneA = communes.locator('li', { hasText: 'Gestion A' });
  await ligneA.getByText('Voir la fiche').click();
  await ligneA.locator('dl.fiche-lecture dt', { hasText: 'Téléphone' }).waitFor();
  assert.match(await ligneA.locator('dl.fiche-lecture').innerText(), /Adresse\s+.+ — (saisi par la mairie|indisponible|à vérifier|vérifié)/);
  await ligneA.getByText('La mairie de Gestion A la corrige et la valide depuis sa console').waitFor();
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
  assert.deepEqual(await page.getByRole('tab').allInnerTexts(), ['Vue générale', 'Anomalies', 'Supervision', 'Territoires', 'Consoles des mairies', 'Règles du PLU']);
  await page.locator('#onglet-plateforme-tableau').getByRole('heading', { name: 'Territoire par territoire' }).waitFor();
  assert.ok(await page.locator('#onglet-plateforme-tableau table.detail').first().getByText('Territoire fictif onglets').count());
  // Téléphone (porteur, 19 décembre 2026) : le tableau défile dans son cadre, la page ne dépasse pas.
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.setViewportSize({ width: 1280, height: 900 });
  await mesurer(page);
  await page.getByRole('tab', { name: 'Anomalies' }).click();
  await page.getByRole('heading', { name: 'Anomalies remontées par les admins' }).waitFor();
  await page.getByRole('tab', { name: 'Supervision' }).click();
  await page.locator('#onglet-supervision .rapport p').first().waitFor();
  // Budget de l’IA : sans configuration Mistral (cas des tests), MEL n’appelle pas l’IA, et l’écran le dit.
  await page.locator('#onglet-supervision').getByRole('heading', { name: 'Budget de l’IA' }).waitFor();
  await page.locator('#onglet-supervision').getByText('L’IA n’est pas configurée').waitFor();
  // Mesures techniques (décision 0092) : cinq lignes, les tables de la base, lisibles aussi sur téléphone.
  assert.equal(await page.locator('#mesures-techniques li').count(), 5);
  await page.getByRole('table', { name: 'Plus grosses tables de la base (index compris)' }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.setViewportSize({ width: 1280, height: 900 });
  await mesurer(page);
  await page.getByRole('tab', { name: 'Territoires' }).click();
  await page.locator('#onglet-territoires').getByText('Territoire fictif onglets').waitFor();
  await mesurer(page);
  // Consoles des mairies (décision 0071) : chaque commune, l’entrée dans sa console, une recherche.
  await page.getByRole('tab', { name: 'Consoles des mairies' }).click();
  const m = page.locator('#onglet-mairies');
  await m.getByRole('button', { name: 'Ouvrir la console de Gestion A' }).waitFor();
  await m.getByLabel('Rechercher une commune').fill('gestion b');
  assert.equal(await m.getByRole('button', { name: 'Ouvrir la console de Gestion A' }).isVisible(), false);
  assert.equal(await m.getByRole('button', { name: 'Ouvrir la console de Gestion B' }).isVisible(), true);
  await mesurer(page);
  await contexte.close();
});

test('super-admin : règles du PLU d’une zone saisies, relues, puis nouvelle version', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`http://127.0.0.1:${serveur.address().port}/admin#onglet-plu`);
  const p = page.locator('#onglet-plu');
  await p.getByLabel('Commune', { exact: true }).selectOption({ label: 'Gestion A (99631)' });
  await p.getByText('Aucune règle saisie').waitFor();
  const enregistrer = p.getByRole('button', { name: 'Enregistrer la zone' });
  assert.ok(await enregistrer.isDisabled(), 'grisé sans modification');
  await p.getByLabel('Code de la zone').fill('Ub');
  await p.getByLabel('Date d’approbation du règlement').fill('2024-03-01');
  await p.getByLabel('Adresse du règlement (https)').fill('https://exemple.test/plu.pdf');
  await p.getByLabel('Titre (ex. Hauteur maximale)').fill('Hauteur');
  await p.getByLabel('Texte de la règle').fill('7 m à l’égout du toit.');
  await p.getByRole('button', { name: 'Ajouter une règle' }).click();
  await p.getByLabel('Titre (ex. Hauteur maximale)').nth(1).fill('Emprise au sol');
  await p.getByLabel('Texte de la règle').nth(1).fill('40 % de la parcelle.');
  await enregistrer.click();
  await p.getByText('Zone Ub enregistrée pour Gestion A (99631).').waitFor();
  await p.getByText('2 règles · approuvée le 1 mars 2024').waitFor();
  await mesurer(page);

  // Nouvelle version : reprise de la zone, une règle retirée, autre date.
  await p.getByRole('button', { name: 'Modifier la zone Ub' }).click();
  assert.equal(await p.getByLabel('Titre (ex. Hauteur maximale)').first().inputValue(), 'Hauteur');
  await p.getByRole('button', { name: 'Retirer cette règle' }).nth(1).click();
  await p.getByLabel('Date d’approbation du règlement').fill('2025-06-15');
  await enregistrer.click();
  await p.getByText('1 règle · approuvée le 15 juin 2025 · 2 versions').waitFor();
  // L’habitant lit la version en vigueur.
  const r = await (await fetch(`${base}/gestion-a/api/plu/regles`)).json();
  assert.deepEqual(r.zones.Ub.regles, [{ titre: 'Hauteur', texte: '7 m à l’égout du toit.' }]);
  await contexte.close();
});

test('super-admin : ouvrir un territoire — import par SIREN, adresses provisoires, invitation de son admin', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`http://127.0.0.1:${serveur.address().port}/admin#onglet-territoires`);
  const p = page.locator('#onglet-territoires');
  await p.getByLabel('SIREN de l’intercommunalité').fill('999 000 639');
  await p.getByLabel(/Territoire d’essai/).check();
  await p.getByRole('button', { name: 'Importer' }).click();
  // Premier passage : créées ; passages suivants : mises à jour (rien n’est dupliqué).
  await p.getByText(/^Territoire importé : (2 commune\(s\) créée\(s\), 0|0 commune\(s\) créée\(s\), 2) mise\(s\) à jour\.$/).waitFor();
  await p.getByText('SIREN 999000639 · fictif · 2 communes · 0 avec une adresse').waitFor();
  await p.getByRole('button', { name: 'Créer les adresses provisoires de Intercommunalité importée' }).click();
  await p.getByText('SIREN 999000639 · fictif · 2 communes · 2 avec une adresse').waitFor();
  const li = p.locator('li', { hasText: 'Intercommunalité importée' });
  await li.getByText('Inviter un admin du territoire').click();
  await li.getByLabel('Nom de l’admin du territoire').fill('Camille Essai');
  await li.getByLabel('Son e-mail').fill('admin-territoire-6301@essai.invalid');
  await li.getByRole('button', { name: 'Inviter' }).click();
  await p.getByText('Admin : admin-territoire-6301@essai.invalid').waitFor();
  const m = mails.find((x) => x.a === 'admin-territoire-6301@essai.invalid');
  assert.equal(m.sujet, 'Invitation à administrer le territoire Intercommunalité importée');
  assert.match(m.texte, /https:\/\/127\.0\.0\.1\/importee-(un|deux)\/connexion/);
  await mesurer(page);
  await contexte.close();
});
