// Choix de la console et lien « Espace élus » (décision 0061).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';

const url = urlBase('DATABASE_URL');
const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url && urlProprietaire ? false : 'DATABASE_URL ou DATABASE_MIGRATOR_URL absente' };

const T = uid(7401); const A = uid(7411); const B = uid(7412);
const HOTE = 'consoles.essai.invalid';
const PLATEFORME = 'plateforme-consoles.essai.invalid';
const TOUT = { id: uid(7421), email: 'tout-consoles@essai.invalid' };
const MAIRE = { id: uid(7422), email: 'maire-consoles@essai.invalid' };

let pool; let serveur; let port;
const sessions = {};

async function avecProprietaire(fn) {
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
    await c.query('DELETE FROM role_attribution WHERE territoire_id = $1 OR utilisateur_id = ANY($2)', [T, [TOUT.id, MAIRE.id]]);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000741', 'CC des Consoles', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99741', 'Consoles A', 'consoles-a', true, 'active'),
                     ($2, $3, '99742', 'Consoles B', 'consoles-b', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/consoles-a/', $2, $3, 'provisoire'), ($1, '/consoles-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
    await c.query('DELETE FROM utilisateur WHERE id = ANY($1)', [[TOUT.id, MAIRE.id]]);
    await c.query(`INSERT INTO utilisateur (id, email, nom, actif) VALUES ($1, $2, 'Tout', true), ($3, $4, 'Maire', true)`,
      [TOUT.id, TOUT.email, MAIRE.id, MAIRE.email]);
    await c.query(`INSERT INTO role_attribution (utilisateur_id, role, territoire_id, commune_id) VALUES
                     ($1, 'admin_commune', $3, $4), ($1, 'admin_territoire', $3, NULL), ($1, 'super_admin', NULL, NULL),
                     ($2, 'admin_commune', $3, $4)`, [TOUT.id, MAIRE.id, T, A]);
  });
  // Sessions ouvertes directement en base : la connexion a ses propres tests.
  await avecProprietaire(async (c) => {
    for (const [cle, u, hote] of [['tout', TOUT.id, `${HOTE}/consoles-a/`], ['maire', MAIRE.id, `${HOTE}/consoles-a/`],
      ['plateforme', TOUT.id, `${PLATEFORME}/`]]) {
      const jeton = randomBytes(32).toString('base64url');
      await c.query(`INSERT INTO session (jeton_hash, utilisateur_id, hote, expire_le) VALUES ($1, $2, $3, now() + interval '1 hour')`,
        [createHash('sha256').update(jeton).digest(), u, hote]);
      sessions[cle] = `tav_session=${jeton}`;
    }
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, hotePlateforme: PLATEFORME, envoyerMail: async () => {} }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, async (c) => {
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
    await c.query('DELETE FROM role_attribution WHERE territoire_id = $1 OR utilisateur_id = ANY($2)', [T, [TOUT.id, MAIRE.id]]);
  });
});

function http({ hote = HOTE, chemin, cookie = null }) {
  return new Promise((resolve, reject) => {
    const headers = { host: hote };
    if (cookie) headers.cookie = cookie;
    const req = request({ host: '127.0.0.1', port, path: chemin, headers }, (res) => {
      const m = [];
      res.on('data', (x) => m.push(x));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, corps: Buffer.concat(m).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

const consoles = (corps) => [...(/<nav class="consoles"[^>]*>([\s\S]*?)<\/nav>/.exec(corps)?.[1] ?? '').matchAll(/<a href="([^"]*)"( aria-current="page")?>([^<]*)<\/a>/g)]
  .map(([, href, actuelle, libelle]) => ({ href, libelle, actuelle: Boolean(actuelle) }));

test('admin de la commune, de l’intercommunalité et super-admin : ses trois consoles, celle de la commune par défaut', opts, async () => {
  const r = await http({ chemin: '/consoles-a/admin', cookie: sessions.tout });
  assert.equal(r.status, 200);
  assert.match(r.corps, /Administration de la commune/);
  assert.deepEqual(consoles(r.corps), [
    { href: '/consoles-a/admin?console=commune', libelle: '🏛️ Mairie de Consoles A', actuelle: true },
    { href: '/consoles-a/admin?console=territoire', libelle: '🏘️ CC des Consoles', actuelle: false },
    { href: `http://${PLATEFORME}/admin`, libelle: '🛠️ Plateforme', actuelle: false },
  ]);
});

test('?console=territoire : même session, console de l’intercommunalité, routes du territoire ouvertes', opts, async () => {
  const choix = await http({ chemin: '/consoles-a/admin?console=territoire', cookie: sessions.tout });
  assert.equal(choix.status, 303);
  assert.equal(choix.headers.location, '/consoles-a/admin');
  const sc = choix.headers['set-cookie'][0];
  for (const attr of ['tav_console=territoire', 'Path=/consoles-a/', 'HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(sc.includes(attr), `${attr} dans ${sc}`);
  const cookie = `${sessions.tout}; ${sc.split(';')[0]}`;
  const r = await http({ chemin: '/consoles-a/admin', cookie });
  assert.match(r.corps, /Administration de l’intercommunalité/);
  assert.equal(consoles(r.corps).find((c) => c.actuelle)?.libelle, '🏘️ CC des Consoles');
  assert.equal((await http({ chemin: '/consoles-a/api/admin/territoire/carburants', cookie })).status, 200);
  assert.equal((await http({ chemin: '/consoles-a/api/admin/territoire/carburants', cookie: sessions.tout })).status, 403,
    'sans le choix, la console de la commune');
});

test('le choix ne donne aucun rôle : un maire seul reste admin de sa commune, sans sélecteur', opts, async () => {
  for (const valeur of ['territoire', '__proto__', 'super_admin', 'toString']) {
    const cookie = `${sessions.maire}; tav_console=${valeur}`;
    const r = await http({ chemin: '/consoles-a/admin', cookie });
    assert.equal(r.status, 200);
    assert.match(r.corps, /Administration de la commune/);
    assert.equal(consoles(r.corps).length, 0, 'une seule console : pas de sélecteur');
    assert.equal((await http({ chemin: '/consoles-a/api/admin/territoire/carburants', cookie })).status, 403);
  }
});

test('sur la plateforme : liens vers la commune et l’intercommunalité, à leur adresse', opts, async () => {
  const r = await http({ hote: PLATEFORME, chemin: '/admin', cookie: sessions.plateforme });
  assert.equal(r.status, 200);
  assert.match(r.corps, /Super-administration/);
  assert.deepEqual(consoles(r.corps), [
    { href: `http://${HOTE}/consoles-a/admin`, libelle: '🏛️ Mairie de Consoles A', actuelle: false },
    { href: `http://${HOTE}/consoles-a/admin?console=territoire`, libelle: '🏘️ CC des Consoles', actuelle: false },
    { href: '/admin', libelle: '🛠️ Plateforme', actuelle: true },
  ]);
  // Sur la plateforme, aucun choix de console n’est posé.
  const p = await http({ hote: PLATEFORME, chemin: '/admin?console=territoire', cookie: sessions.plateforme });
  assert.equal(p.status, 200);
  assert.ok(!(p.headers['set-cookie'] ?? []).some((c) => c.startsWith('tav_console=')), 'aucun tav_console');
});

test('app.mes_consoles ne dit rien sans session valide sur l’adresse', opts, async () => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    const jeton = sessions.tout.split('=')[1];
    const h = createHash('sha256').update(jeton).digest();
    assert.equal((await c.query('SELECT * FROM app.mes_consoles($1, $2)', [h, `${HOTE}/consoles-a/`])).rowCount, 3);
    assert.equal((await c.query('SELECT * FROM app.mes_consoles($1, $2)', [h, `${HOTE}/consoles-b/`])).rowCount, 0, 'autre adresse');
    assert.equal((await c.query('SELECT * FROM app.mes_consoles($1, $2)', [randomBytes(32), `${HOTE}/consoles-a/`])).rowCount, 0);
    await assert.rejects(c.query('SELECT * FROM app.role_sur_adresse($1, $2, $3, false, NULL)', [TOUT.id, T, A]), /permission denied/);
  } finally { await c.end(); }
});

test('« Espace élus » en pied de page de l’application, vers la console de la commune', opts, async () => {
  const r = await http({ chemin: '/consoles-a/' });
  assert.equal(r.status, 200);
  assert.match(r.corps, /<footer>[\s\S]*<a href="\/consoles-a\/admin"><span aria-hidden="true">🔑 <\/span>Espace élus<\/a>[\s\S]*<\/footer>/);
  const sans = await http({ chemin: '/consoles-a/admin' });
  assert.equal(sans.status, 303);
  assert.equal(sans.headers.location, '/consoles-a/connexion');
});
