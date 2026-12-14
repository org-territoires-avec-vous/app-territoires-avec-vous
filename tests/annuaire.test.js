// Annuaire (T31, décision 0068) : lecture des pages d’associations et de
// Sirene, sans réseau ni base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraireAssociations, choisirPage, nomPlausible, cleNom, contacts, liensPagination, fusionnerPages, estPersonne } from '../lib/annuaire-site.js';
import { activite, versFiches, lireEntreprises, PAGES_MAX, RETENUES, secteur, AUTRES_ACTIVITES } from '../lib/annuaire-sirene.js';
import { aRelire, RELIRE_MS, RETENTER_MS } from '../lib/annuaire.js';
import { lirePage } from '../lib/scan-site.js';
import { PAGE_LISTE, PAGE_INTERTITRES, PAGE_TABLEAU, PAGE_VIDE, PAGE_CARTES, SIRENE } from './fixtures/annuaire.js';

const URL_PAGE = 'https://www.commune-fictive.invalid/vie-associative/';
const noms = (l) => l.map((a) => a.nom);

test('liste sous des rubriques : les éléments sont les associations, pas les rubriques', () => {
  const a = extraireAssociations(PAGE_LISTE, URL_PAGE);
  assert.deepEqual(noms(a), ['Football Club Fictif', 'Tennis de table', 'Chorale des Trois Rivières', 'Comité des fêtes']);
  assert.equal(a[0].description, 'école de foot dès 5 ans – 02 00 00 00 01');
  assert.equal(a[0].telephone, '02 00 00 00 01');
  assert.equal(a[1].email, 'tt@essai.invalid');
  assert.equal(a[2].site, 'https://chorale.essai.invalid/');
  assert.equal(a[3].telephone, '+33200000002');
});

test('menus et pied de page ne sont jamais lus', () => {
  const a = extraireAssociations(PAGE_LISTE, URL_PAGE);
  assert.ok(!noms(a).includes('Accueil'));
  assert.ok(!noms(a).some((n) => /mairie|contact/i.test(n)));
});

test('une association par intertitre : texte mot pour mot, contacts de son bloc seulement', () => {
  const a = extraireAssociations(PAGE_INTERTITRES, URL_PAGE);
  assert.deepEqual(noms(a), ['Amicale des anciens', 'Club de randonnée']);
  assert.equal(a[0].telephone, '06 00 00 00 03');
  assert.equal(a[0].email, 'amicale@essai.invalid');
  assert.match(a[0].description, /^Rencontres et sorties pour les aînés de la commune\./);
  assert.equal(a[1].telephone, null);
  assert.equal(a[1].email, null);
  assert.equal(a[1].site, 'https://rando.essai.invalid/');
});

test('tableau : première cellule = nom, la suite = description', () => {
  const a = extraireAssociations(PAGE_TABLEAU, URL_PAGE);
  assert.deepEqual(noms(a), ['Gym volontaire', 'Bibliothèque associative']);
  assert.equal(a[0].telephone, '02 00 00 00 04');
  assert.equal(a[1].email, 'biblio@essai.invalid');
});

test('page sans liste lisible : aucune association (l’appelant en fait un échec)', () => {
  assert.deepEqual(extraireAssociations(PAGE_VIDE, URL_PAGE), []);
});

test('noms : rubriques, contacts et phrases écartés', () => {
  for (const n of ['Sport', 'Associations sportives', 'Vie associative', 'Contact', 'Président : M. X', 'contact@essai.invalid', '02 00 00 00 05', 'Partager'])
    assert.equal(nomPlausible(n), false, n);
  for (const n of ['Comité des fêtes', 'ASL Fictive', 'Les Amis du Patrimoine']) assert.equal(nomPlausible(n), true, n);
  assert.equal(cleNom('Comité des Fêtes !'), 'nom:comite des fetes');
});

test('un lien vers une page du site communal n’est pas « le site » de l’association', () => {
  const c = contacts('<a href="https://www.commune-fictive.invalid/asso/foot">Foot</a> <a href="https://foot.essai.invalid/">site</a>', URL_PAGE);
  assert.equal(c.site, 'https://foot.essai.invalid/');
});

test('choix de la page : celle qui est désignée et qui liste des associations', () => {
  const pages = [
    { url: 'https://www.commune-fictive.invalid/', html: '<h1>Accueil</h1>' },
    { url: 'https://www.commune-fictive.invalid/associations-ancienne/', html: PAGE_VIDE },
    { url: URL_PAGE, html: PAGE_LISTE },
    { url: 'https://www.commune-fictive.invalid/mairie/', html: PAGE_TABLEAU },
  ].map((p) => ({ ...p, ...lirePage(p.html) }));
  const c = choisirPage(pages);
  assert.equal(c.url, URL_PAGE);
  assert.equal(c.associations.length, 4);
  assert.equal(choisirPage([pages[0]]), null);
  // Page désignée mais vide : elle est rendue (l’appelant en fait un échec, jamais « 0 »).
  assert.deepEqual(choisirPage([pages[1]]), { url: pages[1].url, html: PAGE_VIDE, associations: [] });
});

test('Sirene : activités retenues et écartées', () => {
  assert.equal(activite('47.11B'), 'Commerce de détail');
  assert.equal(activite('49.32Z'), 'Taxi');
  assert.equal(activite('49.41A'), null); // transport de marchandises
  assert.equal(activite('81.30Z'), 'Paysagiste');
  for (const c of ['68.20B', '64.20Z', '70.10Z', '66.19B', '65.12Z', '62.01Z', 'X', null]) assert.equal(activite(c), null, String(c));
});

test('Sirene : établissements actifs, diffusibles, de la commune ; jamais un nom de personne', () => {
  const f = versFiches(SIRENE.results, '99601');
  assert.deepEqual(f.map((x) => [x.cle, x.nom, x.activite]), [
    ['siret:00000000100011', 'ÉPICERIE DU BOURG', 'Commerce de détail'],
    ['siret:00000000500015', 'COIFF’ADOM', 'Services à la personne (coiffure, beauté…)'],
    ['siret:00000000700017', 'LA TABLE', 'Restauration'],
  ]);
  assert.ok(!JSON.stringify(f).includes('EXEMPLE'), 'aucun nom de personne ni dénomination d’entreprise individuelle');
});

test('Sirene : pagination, et une réponse hors format est une panne', async () => {
  const appels = [];
  const f = async (u) => { appels.push(new URL(u)); const page = Number(new URL(u).searchParams.get('page'));
    return new Response(JSON.stringify({ ...SIRENE, page, total_pages: 2 }), { headers: { 'content-type': 'application/json' } }); };
  const r = await lireEntreprises('99601', { fetch: f, pauseMs: 0 });
  assert.equal(appels.length, 2);
  assert.equal(appels[0].searchParams.get('code_commune'), '99601');
  assert.equal(appels[0].searchParams.get('etat_administratif'), 'A');
  assert.equal(appels[0].searchParams.get('per_page'), '25');
  assert.equal(r.fiches.length, 6);
  assert.equal(r.tronquee, false);
  await assert.rejects(lireEntreprises('99601', { fetch: async () => new Response('{}'), pauseMs: 0 }), /sans liste/);
  await assert.rejects(lireEntreprises('99601', { fetch: async () => new Response('', { status: 429 }), pauseMs: 0 }), /HTTP 429/);
  // Au-delà de PAGES_MAX pages : liste tronquée, et l’état le dira.
  let n = 0;
  const g = async () => { n += 1; return new Response(JSON.stringify({ results: [], total_pages: 999 })); };
  assert.equal((await lireEntreprises('99601', { fetch: g, pauseMs: 0 })).tronquee, true);
  assert.equal(n, PAGES_MAX);
});

test('rythme : une lecture par semaine, un échec retenté le lendemain', () => {
  const t = new Date('2026-12-13T12:00:00Z');
  const il_y_a = (ms) => new Date(t - ms);
  assert.equal(aRelire(null, null, t), true);
  assert.equal(aRelire(il_y_a(RELIRE_MS - 60_000), il_y_a(RELIRE_MS - 60_000), t), false);
  assert.equal(aRelire(il_y_a(RELIRE_MS), il_y_a(RELIRE_MS), t), true);
  // Échec il y a 2 h, jamais réussi : pas avant demain.
  assert.equal(aRelire(null, il_y_a(2 * 3600_000), t), false);
  assert.equal(aRelire(null, il_y_a(RETENTER_MS), t), true);
});

test('MEL : fiches de l’annuaire retenues pour une question', async () => {
  const { annuairePertinent } = await import('../lib/mel.js');
  const { normaliser } = await import('../lib/mel.js');
  const f = [{ nom: 'BOULANGERIE DU CENTRE', activite: 'Commerce de détail' }, { nom: 'GARAGE MARTIN', activite: 'Automobile' }];
  assert.equal(annuairePertinent(f, 'entreprise', normaliser('Quels commerces ?')).length, 2);
  assert.deepEqual(annuairePertinent(f, 'entreprise', normaliser('Une boulangerie ouverte ?')).map((x) => x.nom), ['BOULANGERIE DU CENTRE']);
  assert.deepEqual(annuairePertinent(f, 'entreprise', normaliser('Horaires de la mairie')), []);
});

test('demande d’un intéressé : identifiants, champs, déclaration', async () => {
  const { lireDemande, texteRecap } = await import('../lib/annuaire-interesses.js');
  assert.match(lireDemande({ genre: 'entreprise', action: 'retirer', cle: 'siret:00000000100011', identifiant: '123' }).erreur, /SIRET/);
  assert.match(lireDemande({ genre: 'association', action: 'retirer', cle: 'nom:chorale', identifiant: '12345' }).erreur, /RNA/);
  assert.match(lireDemande({ genre: 'entreprise', action: 'declarer', identifiant: '00000000100011' }).erreur, /association/);
  assert.match(lireDemande({ genre: 'association', action: 'completer', cle: 'nom:chorale', identifiant: 'W451000001' }).erreur, /au moins un/);
  assert.match(lireDemande({ genre: 'association', action: 'completer', cle: 'nom:chorale', identifiant: 'W451000001', site: 'http://x.fr' }).erreur, /https/);
  assert.match(lireDemande({ genre: 'association', action: 'completer', cle: 'nom:chorale', identifiant: 'W451000001', telephone: 'appelez-moi' }).erreur, /téléphone/);
  const r = lireDemande({ genre: 'association', action: 'declarer', identifiant: ' w451 000 099 ', nom: ' Club ', email: 'A@B.fr', cle: 'nom:autre' });
  assert.deepEqual(r, { genre: 'association', action: 'declarer', cle: 'rna:W451000099', identifiant: 'W451000099', email: 'a@b.fr', donnees: { nom: 'Club' } });
  assert.deepEqual(lireDemande({ genre: 'entreprise', action: 'retirer', cle: 'siret:00000000100011', identifiant: '000 000 001 00011', description: 'ignoré' }).donnees, {});
  assert.equal(texteRecap('X', null, []), null);
  assert.match(texteRecap('X', 'h/x/', [{ action: 'retirer', nom: 'N', genre: 'entreprise', par_email: 'a@b.fr' }]), /Retraits demandés \(fiches masquées\) \(1\)\n   • N \(entreprise\) — par a@b\.fr/);
});

test('pagination : pages de la même liste suivies, fiches et autres rubriques écartées', () => {
  const h = `<head><link rel="next" href="/associations/page/2/"></head>
    <a href="/associations/page/2/">2</a><a href="/associations/page/3/">3</a>
    <a href="/associations/page/2/" aria-label="Page suivante"><svg></svg></a>
    <a href="/associations/?lettre=B">B</a><a href="/associations/club-de-foot/">Club de foot</a>
    <a href="/agenda/">Suivant</a><a href="https://ailleurs.invalid/associations/page/2/">2</a>
    <a href="/associations/#haut">Haut de page</a>`;
  assert.deepEqual(liensPagination(h, 'https://www.commune.invalid/associations/'), [
    'https://www.commune.invalid/associations/page/2/',
    'https://www.commune.invalid/associations/page/3/',
    'https://www.commune.invalid/associations/?lettre=B',
  ]);
  // Drupal (?page=1) et Joomla (?start=20), libellé « Suivant › ».
  assert.deepEqual(liensPagination('<a href="?page=1">Suivant ›</a><a href="/vie/associations/club">Club</a>', 'https://www.commune.invalid/vie/associations'),
    ['https://www.commune.invalid/vie/associations?page=1']);
  assert.deepEqual(liensPagination('<a href="/index.php?id=8&amp;start=20">»</a><a href="/index.php?id=9">2</a>', 'https://www.commune.invalid/index.php?id=8'),
    ['https://www.commune.invalid/index.php?id=8&start=20']);
  assert.deepEqual(fusionnerPages([[{ nom: 'Club A' }, { nom: 'Club B' }], [{ nom: 'club a' }, { nom: 'Club C' }]]).map((a) => a.nom), ['Club A', 'Club B', 'Club C']);
});

test('bandeau de cookies : jamais lu comme des associations', () => {
  const h = `<html><body>
    <div id="didomi-host"><div class="didomi-popup"><h2>En savoir plus sur ces finalités</h2><p>Nous utilisons des traceurs.</p>
      <div><h3>Gérer les options</h3><p>Choisissez.</p></div><ul><li><strong>Mesure d’audience</strong></li><li><strong>Publicité personnalisée</strong></li></ul></div></div>
    <div role="dialog" aria-modal="true"><h2>Paramètres des cookies</h2><p>Tout accepter</p></div>
    <main><h1>Associations</h1><ul><li><strong>Club de foot</strong> – dès 5 ans</li><li><strong>Gym volontaire</strong></li></ul></main>
    <section class="bandeau-cookies"><h3>Tout refuser</h3><p>x</p></section></body></html>`;
  assert.deepEqual(extraireAssociations(h, 'https://www.commune.invalid/associations/').map((a) => a.nom), ['Club de foot', 'Gym volontaire']);
  // Sans <main> : la page entière est lue, le bandeau retiré quand même.
  assert.deepEqual(extraireAssociations('<body><div class="cmplz-cookiebanner"><h2>Gérer le consentement</h2><p>x</p></div><h2>Amicale des aînés</h2><p>Rencontres le jeudi.</p></body>', 'https://www.commune.invalid/a/').map((a) => a.nom), ['Amicale des aînés']);
  for (const n of ['En savoir plus sur ces finalités', 'Gérer les options', 'Tout accepter', 'Continuer sans accepter', 'Mesure d’audience']) assert.equal(nomPlausible(n), false, n);
});

test('liste en cartes (JetEngine) : une fiche par carte, jamais le responsable, ni la mairie ni le bandeau', () => {
  const u = 'https://www.commune.invalid/associations/';
  const a = extraireAssociations(PAGE_CARTES, u);
  assert.deepEqual(a.map((x) => x.nom), ['AMICALE DES BOULISTES', 'CLUB DE TAROT', 'THÉÂTRE DE LA RUE DES LILAS', 'M.A.R.C.H.E - RANDONNÉE CHEMIN FAISANT']);
  assert.deepEqual(a[0], { nom: 'AMICALE DES BOULISTES', description: null, adresse: '12, rue du Stade', telephone: '06 00 00 00 01', email: 'boules@essai.invalid', site: null });
  assert.equal(a[1].adresse, '3 rue du Dr Fictif - Commune');
  assert.equal(a[2].site, 'http://theatre.essai.invalid/');
  assert.equal(a[3].email, 'marche@essai.invalid');
  assert.ok(!JSON.stringify(a).match(/DUPONT|Jonathan|MARTIN/), 'aucun nom de personne repris');
  // La pagination : `&#038;` (WordPress) n’est pas une ancre.
  assert.deepEqual(liensPagination(PAGE_CARTES, u), ['https://www.commune.invalid/associations/?jsf=jet-engine:liste&pagenum=2']);
  for (const p of ['Mme Sandra EXEMPLE', 'M. Georges Exemple', 'Dr Jean EXEMPLE', 'Mme. Aline EXEMPLE', 'Nicolas EXEMPLE', 'Grégory DE EXEMPLE', 'Jean-Marie Exemple']) assert.ok(estPersonne(p), p);
  for (const n of ['AMICALE DES BOULISTES', 'U.N.A.F.A.M.', 'M.A.R.C.H.E', 'Comité des fêtes', 'Club Nautique Magdunois']) assert.ok(!estPersonne(n), n);
});

test('Sirene : chaque activité retenue a son secteur ; une activité saisie hors liste va dans « Autres activités »', () => {
  for (const a of Object.values(RETENUES)) assert.notEqual(secteur(a), AUTRES_ACTIVITES, a);
  assert.equal(secteur('Restauration'), 'Restauration et hébergement');
  assert.equal(secteur('Commerce de détail'), 'Commerces');
  assert.equal(secteur('Travaux du bâtiment'), 'Bâtiment et travaux');
  assert.equal(secteur('Conseil en informatique'), AUTRES_ACTIVITES);
  assert.equal(secteur(null), AUTRES_ACTIVITES);
});
