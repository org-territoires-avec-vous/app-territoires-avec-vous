// Déchetteries, côté comcom (BF-07 ; T16). Routes déclarées dans le registre
// ROUTES_ADMIN (testées par rôle). Données du territoire : seul son admin écrit
// (politique `ecrire` de la base) ; aucune commune n’y touche.
import { withContext } from '../db/contexte.js';
import { journaliser } from '../lib/intervention.js';
import { heureDeParis, lireFermetures, lireSite } from '../lib/dechetteries.js';
import { convertirReponse, identifiantService } from '../lib/publidata.js';

const contexteTerritoire = (a) => ({ role: 'admin_territoire', territoire: a.territoire_id, utilisateur: a.utilisateur_id });
const CHAMPS = `id, nom, adresse, latitude::float8 AS latitude, longitude::float8 AS longitude, horaires_ete, horaires_hiver,
  bascule_ete, bascule_hiver, dechets_acceptes, actif`;

async function lireSites(q) {
  const { rows: sites } = await q.query(`SELECT ${CHAMPS} FROM dechetterie ORDER BY nom`);
  const { rows: f } = await q.query(`SELECT dechetterie_id, du::text, au::text, motif FROM dechetterie_fermeture ORDER BY du`);
  return sites.map((s) => ({ ...s, fermetures: f.filter((x) => x.dechetterie_id === s.id).map(({ dechetterie_id: _, ...x }) => x) }));
}

const valeurs = (s) => [s.nom, s.adresse, s.latitude, s.longitude, JSON.stringify(s.horaires_ete), JSON.stringify(s.horaires_hiver),
  s.bascule_ete, s.bascule_hiver, s.dechets_acceptes, s.actif];

export const ROUTES_DECHETTERIES = [
  {
    methode: 'get', chemin: '/api/admin/territoire/dechetteries',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => withContext(pool, contexteTerritoire(req.admin), async (q) => ({ statut: 200, corps: { dechetteries: await lireSites(q) } })),
  },
  {
    methode: 'post', chemin: '/api/admin/territoire/dechetteries',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      const l = lireSite(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      return withContext(pool, contexteTerritoire(req.admin), async (q) => {
        const { rows: [d] } = await q.query(
          `INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver, dechets_acceptes, actif)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
          [req.admin.territoire_id, ...valeurs(l.site)],
        );
        await journaliser(q, req.admin, null, { action: 'dechetterie.creer', cible: d.id });
        return { statut: 201, corps: { id: d.id } };
      });
    },
  },
  {
    methode: 'put', chemin: '/api/admin/territoire/dechetteries/:id', ressource: 'dechetterie',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => withContext(pool, contexteTerritoire(req.admin), async (q) => {
      const { rows: [d] } = await q.query('SELECT id FROM dechetterie WHERE id = $1', [req.params.id]);
      if (!d) return { statut: 404, corps: { erreur: 'introuvable' } };
      const l = lireSite(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      await q.query(
        `UPDATE dechetterie SET nom = $2, adresse = $3, latitude = $4, longitude = $5, horaires_ete = $6, horaires_hiver = $7,
                bascule_ete = $8, bascule_hiver = $9, dechets_acceptes = $10, actif = $11 WHERE id = $1`,
        [d.id, ...valeurs(l.site)],
      );
      await journaliser(q, req.admin, null, { action: 'dechetterie.modifier', cible: d.id });
      return { statut: 200, corps: { id: d.id } };
    }),
  },
  {
    // Import depuis un widget Publidata « Mes déchets » (décision 0038) : un
    // site de même nom est mis à jour, sinon créé ; fermetures et état actif
    // ne sont pas touchés. Ce que le modèle ne porte pas est rendu en
    // avertissement, jamais approximé.
    methode: 'post', chemin: '/api/admin/territoire/dechetteries/importer',
    roles: ['admin_territoire'],
    executer: async (req, { pool, sourceDechetteries }) => {
      const service = identifiantService(req.body.adresse);
      if (!service) return { statut: 400, corps: { erreur: 'adresse du widget « Mes déchets » attendue (…/collectes/<numéro>/…)' } };
      if (!sourceDechetteries) return { statut: 503, corps: { erreur: 'import non configuré' } };
      let lus;
      try {
        lus = convertirReponse(await sourceDechetteries(service), heureDeParis(new Date()).date);
      } catch (e) {
        return { statut: 502, corps: { erreur: `lecture impossible (${e.message})` } };
      }
      return withContext(pool, contexteTerritoire(req.admin), async (q) => {
        const rapport = { crees: [], mis_a_jour: [], refuses: lus.refus, avertissements: [] };
        for (const { site, avertissements } of lus.sites) {
          const l = lireSite(site);
          if (l.erreur) { rapport.refuses.push({ nom: site.nom || '?', erreur: l.erreur }); continue; }
          const s = l.site;
          const { rows: [existe] } = await q.query('SELECT id, actif FROM dechetterie WHERE lower(nom) = lower($1) LIMIT 1', [s.nom]);
          const v = valeurs({ ...s, actif: existe?.actif ?? true });
          if (existe) {
            await q.query(
              `UPDATE dechetterie SET nom = $2, adresse = $3, latitude = $4, longitude = $5, horaires_ete = $6, horaires_hiver = $7,
                      bascule_ete = $8, bascule_hiver = $9, dechets_acceptes = $10, actif = $11 WHERE id = $1`, [existe.id, ...v]);
            rapport.mis_a_jour.push(s.nom);
          } else {
            await q.query(
              `INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver, dechets_acceptes, actif)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`, [req.admin.territoire_id, ...v]);
            rapport.crees.push(s.nom);
          }
          for (const a of avertissements) rapport.avertissements.push({ nom: s.nom, message: a });
        }
        await journaliser(q, req.admin, null, { action: 'dechetterie.importer', detail: { service, crees: rapport.crees.length, mis_a_jour: rapport.mis_a_jour.length } });
        return { statut: 200, corps: rapport };
      });
    },
  },
  {
    // Fermetures exceptionnelles : la liste envoyée remplace celle du site.
    methode: 'put', chemin: '/api/admin/territoire/dechetteries/:id/fermetures', ressource: 'dechetterie',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => withContext(pool, contexteTerritoire(req.admin), async (q) => {
      const { rows: [d] } = await q.query('SELECT id, territoire_id FROM dechetterie WHERE id = $1', [req.params.id]);
      if (!d) return { statut: 404, corps: { erreur: 'introuvable' } };
      const l = lireFermetures(req.body.fermetures);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      await q.query('DELETE FROM dechetterie_fermeture WHERE dechetterie_id = $1', [d.id]);
      for (const f of l.fermetures) {
        await q.query('INSERT INTO dechetterie_fermeture (dechetterie_id, territoire_id, du, au, motif) VALUES ($1, $2, $3, $4, $5)',
          [d.id, d.territoire_id, f.du, f.au, f.motif]);
      }
      await journaliser(q, req.admin, null, { action: 'dechetterie.fermetures', cible: d.id, detail: { nombre: l.fermetures.length } });
      return { statut: 200, corps: { fermetures: l.fermetures } };
    }),
  },
];

export { lireSites };
