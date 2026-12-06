// Amorçage de la recette (T21, décision 0032) — APP_ENV=recette seulement.
// Sans console de la plateforme pour tout faire, la recette se prépare au
// démarrage, depuis des variables d’environnement, de façon rejouable :
//   • RECETTE_SIREN : le territoire est importé (geo.api.gouv.fr), marqué
//     FICTIF, s’il n’existe pas encore ; chaque commune reçoit une adresse
//     sur l’hôte de la plateforme (https://<hôte>/<commune>/) ;
//   • RECETTE_COMMUNES : communes (adresses, séparées par des virgules) passées
//     « en arrivée » si elles sont encore « importées » ;
//   • RECETTE_ADMIN_TERRITOIRE : e-mail de l’admin du territoire.
// La base refuse de toute façon une donnée non fictive (migration 0015).
import { withContext } from '../db/contexte.js';
import { importerEpci } from './referentiel.js';
import { SIREN } from './geo.js';

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]+$/;
const liste = (v) => String(v ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

export function lireConfigRecette(env = process.env) {
  if (env.APP_ENV !== 'recette' || !env.RECETTE_SIREN) return null;
  const c = {
    siren: env.RECETTE_SIREN.trim(),
    hote: (env.PLATFORM_ADMIN_HOST ?? '').trim().toLowerCase(),
    communes: liste(env.RECETTE_COMMUNES),
    adminTerritoire: (env.RECETTE_ADMIN_TERRITOIRE ?? '').trim().toLowerCase(),
  };
  if (!SIREN.test(c.siren)) throw new Error('RECETTE_SIREN : 9 chiffres attendus');
  if (!c.hote) throw new Error('RECETTE_SIREN exige PLATFORM_ADMIN_HOST (hôte des adresses de recette)');
  if (c.adminTerritoire && !EMAIL.test(c.adminTerritoire)) throw new Error('RECETTE_ADMIN_TERRITOIRE invalide');
  return c;
}

export async function amorcerRecette(pool, c, { recupererEpci, journal = console.log }) {
  const lireTerritoire = () => withContext(pool, { role: 'super_admin' }, (q) => q.query('SELECT id FROM territoire WHERE siren = $1', [c.siren]))
    .then((r) => r.rows[0]?.id ?? null);
  let t = await lireTerritoire();
  if (!t) {
    const bilan = await importerEpci(pool, await recupererEpci(c.siren), { fictif: true });
    t = bilan.territoire_id;
    journal(`recette : territoire ${c.siren} importé (fictif), ${bilan.creees.length} commune(s)`);
  }
  return withContext(pool, { role: 'super_admin' }, async (q) => {
    const { rowCount: adresses } = await q.query(
      `INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type)
       SELECT $1, '/' || c.slug || '/', c.territoire_id, c.id, 'provisoire' FROM commune c
        WHERE c.territoire_id = $2 AND NOT EXISTS (SELECT 1 FROM domaine d WHERE d.commune_id = c.id)
       ON CONFLICT DO NOTHING`, [c.hote, t],
    );
    const { rows: ouvertes } = c.communes.length ? await q.query(
      `UPDATE commune SET statut = 'en_arrivee' WHERE territoire_id = $1 AND slug = ANY($2) AND statut = 'importee' RETURNING slug`, [t, c.communes],
    ) : { rows: [] };
    if (c.adminTerritoire) {
      const { rows: [u] } = await q.query(
        `INSERT INTO utilisateur (email, nom) VALUES ($1, 'Admin du territoire (recette)') ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`,
        [c.adminTerritoire],
      );
      await q.query(`INSERT INTO role_attribution (utilisateur_id, role, territoire_id) VALUES ($1, 'admin_territoire', $2) ON CONFLICT DO NOTHING`, [u.id, t]);
    }
    journal(`recette : ${adresses} adresse(s) créée(s), ${ouvertes.length} commune(s) ouverte(s)`);
    return { territoire_id: t, adresses, ouvertes: ouvertes.map((r) => r.slug) };
  });
}
