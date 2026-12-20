// Sorties autour de nous, côté intercommunalité (décision 0072) : les agendas
// OpenAgenda lus pour tout le territoire — proposés (data/sorties-modeles.json)
// ou collés à la main —, et ce que chaque lecture a donné (lus, gardés, trop
// loin, sans lieu, doublons) : un agenda inutile ou en panne se voit.
// Une mairie ne choisit rien (RLS, test). Routes déclarées dans ROUTES_ADMIN.
import { withContext } from '../db/contexte.js';
import { journaliser } from '../lib/intervention.js';
import { cleDoublon, dedoublonner, lireAgendaSortie, sortiesProposees, tacheSorties } from '../lib/sorties.js';

const contexteTerritoire = (a) => ({ role: a.role, territoire: a.territoire_id ?? '', utilisateur: a.utilisateur_id });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function lire(q) {
  const { rows: agendas } = await q.query(
    `SELECT id, agenda, nom, modele, cree_le, lu_le, lus, gardes, sans_lieu, loin, echec_le, motif
       FROM sortie_agenda ORDER BY cree_le, id`,
  );
  // Doublons écartés à l’affichage : l’agenda du territoire passe devant, puis
  // les agendas dans l’ordre où ils ont été ajoutés.
  const { rows: pubs } = await q.query('SELECT titre, debut FROM app.sorties_publications()');
  const { rows: sorties } = await q.query('SELECT agenda_id, uid, cle FROM sortie WHERE coalesce(fin, debut) >= now()');
  const rang = new Map(agendas.map((a, i) => [a.id, i]));
  sorties.sort((x, y) => rang.get(x.agenda_id) - rang.get(y.agenda_id));
  const doublons = new Map();
  const { gardes } = dedoublonner([...pubs.map((p) => ({ cle: cleDoublon(p.titre, p.debut) })), ...sorties]);
  const gardesSet = new Set(gardes);
  for (const s of sorties) if (!gardesSet.has(s)) doublons.set(s.agenda_id, (doublons.get(s.agenda_id) ?? 0) + 1);
  const { rows: deps } = await q.query(
    `SELECT DISTINCT btrim(departement) AS d FROM commune
      WHERE territoire_id = app.territoire() AND statut IN ('active', 'en_arrivee') AND departement IS NOT NULL`,
  );
  const pris = new Set(agendas.map((a) => a.agenda));
  return {
    agendas: agendas.map((a) => ({ ...a, doublons: doublons.get(a.id) ?? 0 })),
    proposes: sortiesProposees(deps.map((r) => r.d)).filter((m) => !pris.has(m.agenda)),
  };
}

async function ajouter(q, admin, d, modele = null) {
  const { rows: [a] } = await q.query(
    `INSERT INTO sortie_agenda (territoire_id, agenda, nom, modele, auteur_id) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (territoire_id, agenda) DO NOTHING RETURNING id`,
    [admin.territoire_id, d.agenda, d.nom, modele, admin.utilisateur_id],
  );
  if (!a) return { statut: 409, corps: { erreur: 'agenda déjà suivi' } };
  await journaliser(q, admin, null, { action: 'sorties.ajouter_agenda', cible: null, detail: { agenda: d.agenda, nom: d.nom, modele } });
  return { statut: 201, corps: await lire(q) };
}

export const ROUTES_SORTIES = [
  {
    methode: 'get', chemin: '/api/admin/territoire/sorties',
    roles: ['admin_territoire'],
    traiter: lire,
  },
  {
    // Un agenda à la main (`{ agenda, nom }`) ou proposé (`{ modele }`).
    methode: 'post', chemin: '/api/admin/territoire/sorties/agendas',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => withContext(pool, contexteTerritoire(req.admin), async (q) => {
      if (req.body?.modele !== undefined) {
        const p = (await lire(q)).proposes.find((m) => m.id === req.body.modele);
        if (!p) return { statut: 400, corps: { erreur: 'agenda proposé inconnu, ou déjà suivi' } };
        return ajouter(q, req.admin, { agenda: p.agenda, nom: p.nom }, p.id);
      }
      const l = lireAgendaSortie(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      return ajouter(q, req.admin, l.donnees);
    }),
  },
  {
    // Ne plus suivre un agenda : ses événements disparaissent avec lui.
    methode: 'delete', chemin: '/api/admin/territoire/sorties/agendas/:agenda',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      if (!UUID.test(req.params.agenda)) return { statut: 400, corps: { erreur: 'identifiant d’agenda invalide' } };
      return withContext(pool, contexteTerritoire(req.admin), async (q) => {
        // Sans effet sur un agenda absent, ou d’un autre territoire (RLS) — comme le nom d’une station.
        const { rows: [a] } = await q.query('DELETE FROM sortie_agenda WHERE id = $1 RETURNING agenda, nom', [req.params.agenda]);
        if (a) await journaliser(q, req.admin, null, { action: 'sorties.retirer_agenda', cible: null, detail: { agenda: a.agenda, nom: a.nom } });
        return { statut: 200, corps: await lire(q) };
      });
    },
  },
  {
    // Lire maintenant les agendas du territoire (sans attendre la tâche horaire).
    methode: 'post', chemin: '/api/admin/territoire/sorties/lire',
    roles: ['admin_territoire'],
    executer: async (req, { pool, fetchAgenda, cleOpenAgenda }) => {
      await tacheSorties(pool, { territoire: req.admin.territoire_id, fetch: fetchAgenda, cle: cleOpenAgenda });
      return withContext(pool, contexteTerritoire(req.admin), async (q) => ({ statut: 200, corps: await lire(q) }));
    },
  },
];
