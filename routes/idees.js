// Boîte à idées et vue générale, côté mairie (décision 0040). Routes déclarées
// dans le registre ROUTES_ADMIN (testées par rôle et par ressource). Pas de
// suppression : une idée se masque (elle quitte l’application, la trace reste).
import { withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { lireSuiteIdee } from '../lib/idees.js';

const CHAMPS = 'id, texte, categorie, statut, commentaire, votes, masquee, cree_le';

export const ROUTES_IDEES = [
  {
    methode: 'get', chemin: '/api/admin/idees',
    roles: ['admin_commune'],
    traiter: async (q) => ({ idees: (await q.query(`SELECT ${CHAMPS} FROM idee ORDER BY votes DESC, cree_le DESC LIMIT 500`)).rows }),
  },
  {
    // Suite donnée par la mairie : statut, commentaire public, masquage.
    methode: 'put', chemin: '/api/admin/idees/:id', ressource: 'idee',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const { rows: [i] } = await q.query('SELECT id FROM idee WHERE id = $1', [req.params.id]);
      if (!i) return { statut: 404, corps: { erreur: 'introuvable' } };
      const l = lireSuiteIdee(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const { rows: [r] } = await q.query(`UPDATE idee SET statut = $2, commentaire = $3, masquee = $4 WHERE id = $1 RETURNING ${CHAMPS}`,
        [i.id, l.suite.statut, l.suite.commentaire, l.suite.masquee]);
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'idee.suite', cible: i.id, detail: { statut: l.suite.statut, masquee: l.suite.masquee } });
      return { statut: 200, corps: r };
    }),
  },
  {
    // Vue générale de la commune, comme l’administration de MAT : fréquentation,
    // activité, ce qui attend la mairie. Tout est lu sous la RLS de la commune.
    methode: 'get', chemin: '/api/admin/tableau',
    roles: ['admin_commune'],
    traiter: async (q) => {
      const un = async (sql) => (await q.query(sql)).rows[0];
      const jours = (await q.query(
        `SELECT j::date::text AS jour, coalesce(s.valeur, 0)::int AS visites
           FROM generate_series((now() AT TIME ZONE 'Europe/Paris')::date - 29, (now() AT TIME ZONE 'Europe/Paris')::date, interval '1 day') j
           LEFT JOIN statistique_jour s ON s.jour = j::date AND s.cle = 'visite' ORDER BY j`,
      )).rows;
      const ecrans = (await q.query(
        `SELECT substr(cle, 7) AS ecran, sum(valeur)::int AS ouvertures FROM statistique_jour
          WHERE cle LIKE 'ecran:%' AND jour > (now() AT TIME ZONE 'Europe/Paris')::date - 30
          GROUP BY cle ORDER BY 2 DESC LIMIT 10`,
      )).rows;
      const signalements = await un(
        `SELECT count(*) FILTER (WHERE statut = 'recu')::int AS recus, count(*) FILTER (WHERE statut = 'en_cours')::int AS en_cours,
                count(*) FILTER (WHERE statut IN ('recu', 'en_cours') AND cree_le < now() - interval '7 days')::int AS attente_7j,
                count(*) FILTER (WHERE cree_le > now() - interval '30 days')::int AS mois,
                count(*) FILTER (WHERE cree_le > now() - interval '30 days' AND commune_origine_id <> commune_id)::int AS autres_communes
           FROM signalement`,
      );
      const idees = await un(`SELECT count(*)::int AS total, count(*) FILTER (WHERE statut IS NULL AND NOT masquee)::int AS sans_statut,
                                     coalesce(sum(votes), 0)::int AS votes FROM idee`);
      const mel = await un(`SELECT count(*) FILTER (WHERE cree_le > now() - interval '7 days')::int AS semaine,
                                   count(*) FILTER (WHERE traitee IS NULL)::int AS a_relire FROM mel_question`);
      const publications = await un(`SELECT count(*)::int AS mois FROM publication
                                      WHERE canal = 'commune' AND statut = 'publiee' AND publie_le > now() - interval '30 days'`);
      // Les 30 jours d’avant, pour la tendance (comme la vue de l’intercommunalité).
      const precedent = (await un(`SELECT coalesce(sum(valeur), 0)::int AS n FROM statistique_jour WHERE cle = 'visite'
        AND jour BETWEEN (now() AT TIME ZONE 'Europe/Paris')::date - 59 AND (now() AT TIME ZONE 'Europe/Paris')::date - 30`)).n;
      const population = (await un('SELECT population FROM commune'))?.population ?? null;
      const installations = (await un('SELECT nombre FROM commune_installation'))?.nombre ?? 0;
      const abonnes = (await un('SELECT app.abonnes_commune() AS n')).n;
      const activite = (await q.query('SELECT action, role, intervention, le FROM journal_admin ORDER BY le DESC LIMIT 10')).rows;
      const somme = (n) => jours.slice(-n).reduce((t, j) => t + j.visites, 0);
      return {
        visites: { aujourdhui: somme(1), semaine: somme(7), mois: somme(30), precedent, jours }, population,
        ecrans, signalements, idees, mel, publications, installations, abonnes, activite,
      };
    },
  },
];
