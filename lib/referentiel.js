// Import du référentiel d’un EPCI (BF-01, T06).
//
// Une transaction, en contexte super_admin (l’import crée le territoire) :
//   • territoire : créé par SIREN, nom mis à jour ;
//   • communes : créées par code INSEE, statut « importee » ; un second import
//     met à jour les seules données officielles, jamais le statut, l’adresse
//     (slug) ni rien de ce que la commune a saisi ;
//   • une commune déjà rattachée à un AUTRE territoire n’est pas déplacée :
//     elle est signalée (conflit), à trancher par le super-admin.
// Les communes absentes de la réponse ne sont pas supprimées : signalées.
import { withContext } from '../db/contexte.js';
import { slugifier } from './geo.js';

export async function importerEpci(pool, donnees, { utilisateur = '', fictif = false } = {}) {
  return withContext(pool, { role: 'super_admin', utilisateur }, async (q) => {
    const { rows: [t] } = await q.query(
      `INSERT INTO territoire (siren, nom, fictif) VALUES ($1, $2, $3)
       ON CONFLICT (siren) DO UPDATE SET nom = EXCLUDED.nom
       RETURNING id, (xmax = 0) AS cree`,
      [donnees.siren, donnees.nom, fictif],
    );
    const bilan = { territoire_id: t.id, territoire_cree: t.cree, creees: [], mises_a_jour: [], conflits: [], absentes: [] };

    for (const c of donnees.communes) {
      const { rows: [existante] } = await q.query('SELECT id, territoire_id FROM commune WHERE code_insee = $1', [c.code_insee]);
      if (existante && existante.territoire_id !== t.id) {
        bilan.conflits.push(c.code_insee);
        continue;
      }
      if (existante) {
        await q.query(
          `UPDATE commune SET nom = $2, codes_postaux = $3, population = $4, latitude = $5, longitude = $6,
                  departement = $7, sync_le = now()
            WHERE id = $1`,
          [existante.id, c.nom, c.codes_postaux, c.population, c.latitude, c.longitude, c.departement],
        );
        bilan.mises_a_jour.push(c.code_insee);
        continue;
      }
      const base = slugifier(c.nom);
      const { rows: [pris] } = await q.query('SELECT 1 FROM commune WHERE slug = $1', [base]);
      await q.query(
        `INSERT INTO commune (territoire_id, code_insee, nom, slug, codes_postaux, population, latitude, longitude,
                              departement, fictive, sync_le)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())`,
        [t.id, c.code_insee, c.nom, pris ? `${base}-${c.code_insee.toLowerCase()}` : base, c.codes_postaux,
          c.population, c.latitude, c.longitude, c.departement, fictif],
      );
      bilan.creees.push(c.code_insee);
    }
    const codes = donnees.communes.map((c) => c.code_insee);
    const { rows } = await q.query(
      'SELECT code_insee FROM commune WHERE territoire_id = $1 AND NOT (code_insee = ANY($2)) ORDER BY code_insee',
      [t.id, codes],
    );
    bilan.absentes = rows.map((r) => r.code_insee);
    return bilan;
  });
}
