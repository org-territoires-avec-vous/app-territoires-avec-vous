// Comptes réels de chaque table, malgré la RLS forcée (T21, décision 0059).
// À appeler par le PROPRIÉTAIRE, dans une transaction ouverte qu’il annulera :
// FORCE est levé table par table le temps de compter, le ROLLBACK le rétablit.
const ident = (s) => `"${s.replace(/"/g, '""')}"`;

export async function compterLignes(client) {
  const { rows: tables } = await client.query(`
    SELECT s.nspname AS schema, c.relname AS nom, c.relforcerowsecurity AS force
      FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
     WHERE c.relkind = 'r' AND s.nspname IN ('public', 'app', 'migration')
     ORDER BY 1, 2`);
  for (const t of tables.filter((x) => x.force)) {
    await client.query(`ALTER TABLE ${ident(t.schema)}.${ident(t.nom)} NO FORCE ROW LEVEL SECURITY`);
  }
  const lignes = {};
  for (const t of tables) {
    const { rows: [r] } = await client.query(`SELECT count(*)::int AS n FROM ${ident(t.schema)}.${ident(t.nom)}`);
    lignes[`${t.schema}.${t.nom}`] = r.n;
  }
  return lignes;
}
