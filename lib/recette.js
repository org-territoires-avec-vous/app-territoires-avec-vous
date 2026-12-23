// Amorçage de la recette (T21, décision 0032) — APP_ENV=recette seulement.
// Sans console de la plateforme pour tout faire, la recette se prépare au
// démarrage, depuis des variables d’environnement, de façon rejouable :
//   • RECETTE_SIREN : le territoire est importé (geo.api.gouv.fr), marqué
//     FICTIF, s’il n’existe pas encore ; chaque commune reçoit une adresse
//     sur l’hôte de la plateforme (https://<hôte>/<commune>/) ;
//   • RECETTE_COMMUNES : communes (adresses, séparées par des virgules) passées
//     « en arrivée » si elles sont encore « importées » ;
//   • RECETTE_ADMIN_TERRITOIRE : e-mail de l’admin du territoire ;
//   • RECETTE_DECHETTERIES : adresse du widget Publidata « Mes déchets » du
//     territoire ; ses déchetteries sont importées (ou mises à jour) à chaque
//     démarrage, comme le ferait l’admin du territoire depuis sa console.
//     Horaires publics de sites publics : aucune donnée personnelle.
// Services intercommunaux d’essai (data/services-recette.json, rattachés à un
// SIREN) : posés une fois, comme depuis la console de l’intercommunalité, qui
// garde la main (une fiche modifiée ou archivée n’est ni refaite ni réécrite).
// La base refuse de toute façon une donnée non fictive (migration 0015).
import { readFile } from 'node:fs/promises';
import { withContext } from '../db/contexte.js';
import { ecrireService, lireService } from './services.js';
import { importerEpci } from './referentiel.js';
import { SIREN } from './geo.js';
import { convertirReponse, identifiantService } from './publidata.js';
import { enregistrerImport, heureDeParis } from './dechetteries.js';

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]+$/;
const liste = (v) => String(v ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

export function lireConfigRecette(env = process.env) {
  if (env.APP_ENV !== 'recette' || !env.RECETTE_SIREN) return null;
  const c = {
    siren: env.RECETTE_SIREN.trim(),
    hote: (env.PLATFORM_ADMIN_HOST ?? '').trim().toLowerCase(),
    communes: liste(env.RECETTE_COMMUNES),
    adminTerritoire: (env.RECETTE_ADMIN_TERRITOIRE ?? '').trim().toLowerCase(),
    dechetteries: (env.RECETTE_DECHETTERIES ?? '').trim(),
  };
  if (!SIREN.test(c.siren)) throw new Error('RECETTE_SIREN : 9 chiffres attendus');
  if (!c.hote) throw new Error('RECETTE_SIREN exige PLATFORM_ADMIN_HOST (hôte des adresses de recette)');
  if (c.adminTerritoire && !EMAIL.test(c.adminTerritoire)) throw new Error('RECETTE_ADMIN_TERRITOIRE invalide');
  if (c.dechetteries && !identifiantService(c.dechetteries)) throw new Error('RECETTE_DECHETTERIES : adresse du widget « Mes déchets » attendue');
  return c;
}

export const lireServicesRecette = async () => JSON.parse(await readFile(new URL('../data/services-recette.json', import.meta.url), 'utf8'));

async function installerServices(q, territoireId, siren, modeles) {
  const poses = [];
  for (const m of modeles.filter((x) => x.siren === siren)) {
    const { erreur, donnees } = lireService({ ...m, horaires: m.horaires?.join('\n'), lieux: m.lieux.map((libelle) => ({ libelle })), statut: 'publiee' });
    if (erreur) throw new Error(`${m.nom} : ${erreur}`);
    const { rowCount } = await q.query('SELECT 1 FROM service_territoire WHERE territoire_id = $1 AND (nom = $2 OR site = $3)', [territoireId, donnees.nom, donnees.site]);
    if (rowCount) continue;
    await ecrireService(q, { territoire_id: territoireId, utilisateur_id: null }, null, donnees);
    poses.push(donnees.nom);
  }
  return poses;
}

export async function amorcerRecette(pool, c, { recupererEpci, sourceDechetteries = null, services = null, journal = console.log }) {
  const lireTerritoire = () => withContext(pool, { role: 'super_admin' }, (q) => q.query('SELECT id FROM territoire WHERE siren = $1', [c.siren]))
    .then((r) => r.rows[0]?.id ?? null);
  let t = await lireTerritoire();
  if (!t) {
    const bilan = await importerEpci(pool, await recupererEpci(c.siren), { fictif: true });
    t = bilan.territoire_id;
    journal(`recette : territoire ${c.siren} importé (fictif), ${bilan.creees.length} commune(s)`);
  }
  const bilan = await withContext(pool, { role: 'super_admin' }, async (q) => {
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
  try {
    const modeles = services ?? await lireServicesRecette();
    bilan.services = await withContext(pool, { role: 'admin_territoire', territoire: t }, (q) => installerServices(q, t, c.siren, modeles));
    if (bilan.services.length) journal(`recette : service(s) intercommunal(aux) posé(s) : ${bilan.services.join(', ')}`);
  } catch (e) {
    journal(`recette : services intercommunaux non posés (${e.message})`);
  }
  // Déchetteries : une source en panne ne bloque ni l’amorçage ni le démarrage ;
  // elle est nommée au journal, et retentée au prochain démarrage.
  if (c.dechetteries && sourceDechetteries) {
    try {
      const lus = convertirReponse(await sourceDechetteries(identifiantService(c.dechetteries)), heureDeParis(new Date()).date);
      const r = await withContext(pool, { role: 'admin_territoire', territoire: t }, (q) => enregistrerImport(q, t, lus));
      journal(`recette : déchetteries ${r.crees.length} créée(s), ${r.mis_a_jour.length} mise(s) à jour, ${r.refuses.length} refusée(s)`
        + (r.refuses.length ? ` (${r.refuses.map((x) => `${x.nom} : ${x.erreur}`).join(' ; ')})` : ''));
      bilan.dechetteries = r;
    } catch (e) {
      journal(`recette : déchetteries non importées (${e.message})`);
      bilan.dechetteries = null;
    }
  }
  return bilan;
}
