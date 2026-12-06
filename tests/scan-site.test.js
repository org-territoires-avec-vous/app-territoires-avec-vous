// Lecture du site de la commune (décision 0042) : extraction mot pour mot,
// liens du même hôte, garde-fous réseau. Sans réseau (fetch et DNS simulés).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creerScanner, ipInterdite, lireAdresseSite, lirePage, liensInternes, proposer } from '../lib/scan-site.js';

const PAGE = `<!doctype html><html><head><title>Mairie – Démarches</title><script>var x = '<h2>piège</h2>';</script></head>
<body><header><h2>Menu</h2><p>Accueil Démarches Contact et plus encore</p></header>
<nav><a href="/plan">Plan</a></nav>
<main><h1>Démarches</h1>
<h2>Carte d’identité</h2><p>Sur rendez-vous uniquement, en mairie de Beaugency ou de Meung.</p><p>Prévoir une photo d&#39;identité récente.</p>
<h2>Partager</h2><p>Facebook, Twitter et tous les autres réseaux de la commune.</p>
<h3>Horaires</h3><ul><li>Lundi : 9 h – 12 h, et aussi l’après-midi sur rendez-vous</li></ul>
<h2>Vide</h2>
<a href="/vie-pratique/ecole">École</a> <a href="https://autre.example/x">Ailleurs</a> <a href="/doc.pdf">PDF</a> <a href="#haut">Haut</a>
</main><footer><h2>Mentions légales</h2><p>Texte du pied de page assez long pour passer le filtre.</p></footer></body></html>`;

test('une page : intertitres et texte qui suit, menus et scripts écartés', () => {
  const p = lirePage(PAGE);
  assert.equal(p.titre, 'Mairie – Démarches');
  assert.deepEqual(p.sections.map((s) => s.intertitre), ['Carte d’identité', 'Partager', 'Horaires']);
  assert.match(p.sections[0].texte, /Prévoir une photo d'identité récente\./);
});

test('propositions : intertitres de service et textes trop courts écartés, source citée', () => {
  const s = proposer([{ url: 'https://mairie.example/demarches', titre: 'Démarches', ...lirePage(PAGE) }]);
  assert.deepEqual(s.map((x) => x.question), ['Carte d’identité', 'Horaires']);
  assert.equal(s[0].source, 'https://mairie.example/demarches');
  assert.ok(s[0].reponse.startsWith('Sur rendez-vous uniquement'), 'mot pour mot');
});

test('liens : même hôte, https, ni fichiers ni ancres', () => {
  assert.deepEqual(liensInternes(PAGE, 'https://mairie.example/demarches'), ['https://mairie.example/plan', 'https://mairie.example/vie-pratique/ecole']);
});

test('adresse du site : https, nom de domaine public', () => {
  assert.equal(lireAdresseSite('https://www.mairie.example/').url, 'https://www.mairie.example/');
  for (const u of ['http://mairie.example', 'https://127.0.0.1/', 'https://localhost/', 'https://serveur.internal/', 'https://u:p@mairie.example/', 'https://mairie.example:8443/', 'pas une adresse']) {
    assert.ok(lireAdresseSite(u).erreur, u);
  }
  for (const ip of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.3.4', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1']) assert.ok(ipInterdite(ip), ip);
  for (const ip of ['51.15.0.1', '2001:4860::1']) assert.ok(!ipInterdite(ip), ip);
});

test('lecture : un hôte qui se résout en adresse privée est refusé avant toute requête', async () => {
  let appels = 0;
  const scanner = creerScanner({ fetch: async () => { appels += 1; return new Response(''); }, lookup: async () => [{ address: '10.1.2.3' }] });
  await assert.rejects(scanner('https://piege.example/'), /adresse non publique/);
  assert.equal(appels, 0);
});

test('lecture : pages du même hôte, plafonnées ; redirection vers un autre hôte ignorée', async () => {
  const lues = [];
  const f = async (url) => {
    lues.push(url);
    if (url.endsWith('/plan')) return new Response(null, { status: 302, headers: { location: 'https://ailleurs.example/' } });
    return new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  };
  const scanner = creerScanner({ fetch: f, lookup: async () => [{ address: '51.15.0.1' }], maxPages: 2 });
  const { pages } = await scanner('https://mairie.example/demarches');
  assert.equal(pages.length, 2);
  assert.ok(lues.every((u) => u.startsWith('https://mairie.example/')));
});
