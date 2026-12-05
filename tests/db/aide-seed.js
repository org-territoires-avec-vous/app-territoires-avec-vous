// Jeux de données VALIDÉS pour les tests qui passent par l’application (ses
// routes ouvrent leurs propres transactions et ne verraient pas une transaction
// de test non validée). Chargés en tav_app, contexte super_admin.
// Territoires et communes fictifs sont conservés d’un passage à l’autre (aucune
// politique ne supprime une commune, c’est voulu) : insertions idempotentes.
import pg from 'pg';

export async function enSuperAdmin(url, fn) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.role', 'super_admin', true)`);
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

export const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
