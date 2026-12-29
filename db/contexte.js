// Seul point d’accès à la base de l’application (décision 0003, T04).
//
// withContext(ctx, fn) ouvre une transaction, pose le contexte de sécurité par
// set_config(…, true) — portée TRANSACTION : rien ne survit au COMMIT/ROLLBACK,
// donc rien ne fuit vers la requête suivante qui reprend la même connexion du
// pool — puis exécute fn({ query }). fn ne reçoit jamais le client brut.
//
// ⛔ Aucune requête SQL hors de ce module (et du lanceur de migrations) :
// scripts/check-sql.js le vérifie en CI.
import pg from 'pg';

export const ROLES = new Set(['public', 'admin_commune', 'admin_territoire', 'super_admin', 'systeme']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Le pool est OPAQUE hors de ce module : pas de pool.query() possible ailleurs,
// la seule porte vers la base est withContext.
const INTERNE = Symbol('pool pg');

export function envelopperPool(poolPg) {
  // ⛔ Sans écouteur, une connexion au repos coupée par la base (redémarrage,
  // maintenance) émet « error » sur le pool et ARRÊTE le processus (décision
  // 0094). Le pool l’a déjà retirée : la suivante est neuve, rien d’autre à faire.
  poolPg.on('error', (e) => console.error(`base : connexion au repos perdue (${e.message})`));
  return Object.freeze({ [INTERNE]: poolPg, fermer: () => poolPg.end() });
}

// Délais (décision 0094) : une base muette rend une erreur, jamais une attente
// sans fin. 60 s par requête : les imports (horaires, annuaire) sont longs.
export const DELAIS_POOL = {
  connectionTimeoutMillis: 10_000,
  statement_timeout: 60_000,
  idle_in_transaction_session_timeout: 60_000,
};

export function creerPool(url = process.env.DATABASE_URL, options = {}) {
  if (!url) throw new Error('DATABASE_URL manquante : connexion du rôle applicatif tav_app.');
  return envelopperPool(new pg.Pool({ connectionString: url, ...DELAIS_POOL, ...options }));
}

function uuidOuVide(nom, v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string' || !UUID.test(v)) throw new TypeError(`Contexte : ${nom} n’est pas un UUID`);
  return v;
}

// Valide le contexte : un rôle inconnu ou un identifiant mal formé est une erreur
// de programmation, jamais un « contexte vide » silencieux.
export function normaliserContexte(ctx) {
  if (!ctx || !ROLES.has(ctx.role)) throw new TypeError(`Contexte : rôle inconnu (${ctx?.role})`);
  const c = {
    role: ctx.role,
    territoire: uuidOuVide('territoire', ctx.territoire),
    commune: uuidOuVide('commune', ctx.commune),
    utilisateur: uuidOuVide('utilisateur', ctx.utilisateur),
  };
  if (c.role !== 'super_admin' && !c.territoire) throw new TypeError('Contexte : territoire requis hors super_admin');
  if ((c.role === 'admin_commune' || c.role === 'public') && !c.commune) throw new TypeError('Contexte : commune requise');
  return c;
}

// Avant toute résolution (adresse inconnue, demande du proxy TLS) : aucun
// contexte, la RLS ne renvoie rien. Réservé aux fonctions d’entrée SECURITY
// DEFINER (app.resoudre_domaine, app.domaine_connu…).
export function avantContexte(pool, fn) {
  return withContext(pool, AUCUN, fn);
}
const AUCUN = Symbol('aucun contexte');

export async function withContext(pool, ctx, fn) {
  const c = ctx === AUCUN ? { role: '', territoire: '', commune: '', utilisateur: '' } : normaliserContexte(ctx);
  const poolPg = pool?.[INTERNE];
  if (!poolPg) throw new TypeError('withContext : pool attendu (creerPool)');
  const client = await poolPg.connect();
  let casse = false;
  // Connexion PRISE coupée par la base : le pool ne l’écoute plus, c’est à nous.
  const perdue = () => { casse = true; };
  client.on('error', perdue);
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('app.role', $1, true), set_config('app.territoire_id', $2, true),
              set_config('app.commune_id', $3, true), set_config('app.utilisateur_id', $4, true)`,
      [c.role, c.territoire, c.commune, c.utilisateur],
    );
    const resultat = await fn({ query: (sql, params) => client.query(sql, params) });
    await client.query('COMMIT');
    return resultat;
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {
      casse = true; // connexion inutilisable : on la détruit au lieu de la rendre au pool
    }
    throw e;
  } finally {
    client.off('error', perdue);
    client.release(casse);
  }
}
