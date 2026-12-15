// Conseil municipal, côté mairie (T32, décision 0070). Routes déclarées dans le
// registre ROUTES_ADMIN (testées par rôle et par ressource) ; chaque écriture
// est journalisée. Une photo retirée (remplacée, ou l’élu retiré) est effacée du
// stockage : l’accord de l’élu ne vaut que tant qu’il figure au conseil.
import { withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { ROLES, elusDuRne, lireCommission, lireElu, ordonner } from '../lib/conseil.js';

const CHAMPS_ELU = 'e.id, e.prenom, e.nom, e.fonction, e.delegation, e.photo_media, e.vignette_media, e.photo_accord, e.source, e.maj_le';

// Les médias d’une photo : de la commune, publics, des images.
async function photoValide(q, d) {
  if (!d.photo_media) return true;
  const { rowCount } = await q.query(
    `SELECT 1 FROM media WHERE id = ANY($1) AND commune_id = app.commune() AND NOT prive AND type_mime LIKE 'image/%'`,
    [[d.photo_media, d.vignette_media]],
  );
  return rowCount === 2;
}

// Retire les médias qui ne servent plus ; renvoie les clés à effacer du stockage
// (effacées après la transaction : un objet absent vaut mieux qu’une ligne orpheline).
async function retirerMedias(q, ids) {
  const liste = ids.filter(Boolean);
  if (!liste.length) return [];
  const { rows } = await q.query('DELETE FROM media WHERE id = ANY($1) RETURNING cle_objet', [liste]);
  return rows.map((r) => r.cle_objet);
}
async function effacer(stockage, cles) {
  for (const cle of cles ?? []) await stockage?.supprimer(cle).catch((e) => console.error(`conseil : photo non effacée du stockage (${e.message})`));
}

async function lireConseil(q, stockage) {
  const { rows: elus } = await q.query(`SELECT ${CHAMPS_ELU} FROM conseil_elu e`);
  const { rows: ph } = await q.query('SELECT id, cle_objet FROM media WHERE id = ANY($1)', [elus.flatMap((e) => [e.photo_media, e.vignette_media]).filter(Boolean)]);
  const photos = new Map(ph.map((m) => [m.id, m.cle_objet]));
  const url = (id) => (stockage && photos.has(id) ? stockage.urlPublique(photos.get(id)) : null);
  const { rows: commissions } = await q.query('SELECT c.id, c.nom FROM conseil_commission c ORDER BY c.nom');
  const { rows: membres } = await q.query('SELECT commission_id, elu_id, role FROM conseil_membre');
  const { rows: [f] } = await q.query('SELECT elus, provenance FROM commune_fiche WHERE commune_id = app.commune()');
  return {
    elus: ordonner(elus).map((e) => ({ ...e, photo: url(e.photo_media), vignette: url(e.vignette_media) })),
    commissions: commissions.map((c) => ({ ...c, membres: membres.filter((m) => m.commission_id === c.id).map(({ commission_id: _c, ...m }) => m) })),
    roles: ROLES,
    // Ce que la liste du RNE ajouterait (rien n’est repris sans la mairie).
    rne: { a_ajouter: elusDuRne(f?.elus, elus), lu_le: f?.provenance?.elus?.lu_le ?? null },
  };
}

// La ressource visible sous la RLS de la commune, ou 404.
const avec = (table, fn) => async (req, deps) => withContext(deps.pool, contexteAdmin(req.admin), async (q) => {
  const { rows: [x] } = await q.query(`SELECT * FROM ${table} WHERE id = $1`, [req.params.id]);
  if (!x) return { statut: 404, corps: { erreur: 'introuvable' } };
  return fn(q, req, x, deps);
});
// Après la transaction : efface du stockage les photos retirées.
const puisEffacer = (fn) => async (req, deps) => {
  const r = await fn(req, deps);
  await effacer(deps.stockage, r.effacer);
  return { statut: r.statut, corps: r.corps };
};

async function ecrireMembres(q, a, commissionId, membres) {
  await q.query('DELETE FROM conseil_membre WHERE commission_id = $1', [commissionId]);
  for (const m of membres) {
    await q.query(
      'INSERT INTO conseil_membre (commission_id, elu_id, territoire_id, commune_id, role) VALUES ($1, $2, $3, $4, $5)',
      [commissionId, m.elu_id, a.territoire_id, a.commune_id, m.role],
    );
  }
}
const elusConnus = async (q) => new Set((await q.query('SELECT id FROM conseil_elu')).rows.map((r) => r.id));

export const ROUTES_CONSEIL = [
  {
    methode: 'get', chemin: '/api/admin/conseil',
    roles: ['admin_commune'],
    executer: (req, { pool, stockage }) => withContext(pool, contexteAdmin(req.admin), async (q) => ({ statut: 200, corps: await lireConseil(q, stockage) })),
  },
  {
    // Relire le RNE depuis l’onglet de la mairie (sans attendre le préremplissage
    // de l’intercommunalité). La liste lue remplace la proposition de la fiche ;
    // rien n’est ajouté au conseil sans « Ajouter ». Une panne est nommée, jamais
    // présentée comme une commune sans élus.
    methode: 'post', chemin: '/api/admin/conseil/rne/lire',
    roles: ['admin_commune'],
    executer: async (req, { pool, sourcesFiche }) => {
      const a = req.admin;
      const commune = await withContext(pool, contexteAdmin(a), async (q) => (await q.query('SELECT id, territoire_id, code_insee::text FROM commune WHERE id = $1', [a.commune_id])).rows[0]);
      if (!commune) return { statut: 404, corps: { erreur: 'introuvable' } };
      let elus;
      try {
        if (!sourcesFiche?.rne) throw Object.assign(new Error('RNE : source non configurée'), { nonConfiguree: true });
        elus = (await sourcesFiche.rne(commune))?.champs?.elus ?? [];
      } catch (e) {
        return { statut: 200, corps: { etat: e?.nonConfiguree ? 'non_configuree' : 'indisponible', detail: String(e?.message ?? e).slice(0, 300) } };
      }
      if (!elus.length) return { statut: 200, corps: { etat: 'vide', detail: 'Le répertoire ne contient aucun élu pour cette commune.' } };
      return withContext(pool, contexteAdmin(a), async (q) => {
        await q.query('INSERT INTO commune_fiche (commune_id, territoire_id) VALUES ($1, $2) ON CONFLICT (commune_id) DO NOTHING', [a.commune_id, a.territoire_id]);
        const { rows: [f] } = await q.query('SELECT provenance FROM commune_fiche WHERE commune_id = $1 FOR UPDATE', [a.commune_id]);
        const provenance = { ...f.provenance, elus: { source: 'rne', libelle: 'Répertoire national des élus', lu_le: new Date().toISOString(), etat: 'a_verifier' } };
        await q.query('UPDATE commune_fiche SET elus = $2, provenance = $3, maj_le = now() WHERE commune_id = $1', [a.commune_id, JSON.stringify(elus), JSON.stringify(provenance)]);
        await journaliser(q, a, a.commune_id, { action: 'conseil.rne.lire', detail: { elus: elus.length } });
        return { statut: 200, corps: { etat: 'ok', elus: elus.length } };
      });
    },
  },
  {
    // Reprendre la liste du RNE : ajoute les élus absents, ne retire ni ne modifie rien.
    methode: 'post', chemin: '/api/admin/conseil/rne',
    roles: ['admin_commune'],
    executer: (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const a = req.admin;
      const { rows: [f] } = await q.query('SELECT elus FROM commune_fiche WHERE commune_id = $1', [a.commune_id]);
      const { rows: existants } = await q.query('SELECT prenom, nom FROM conseil_elu');
      const nouveaux = elusDuRne(f?.elus, existants);
      for (const e of nouveaux) {
        await q.query(
          `INSERT INTO conseil_elu (territoire_id, commune_id, prenom, nom, fonction, source) VALUES ($1, $2, $3, $4, $5, 'rne')`,
          [a.territoire_id, a.commune_id, e.prenom, e.nom, e.fonction],
        );
      }
      if (nouveaux.length) await journaliser(q, a, a.commune_id, { action: 'conseil.rne', detail: { ajoutes: nouveaux.length } });
      return { statut: 200, corps: { ajoutes: nouveaux.length } };
    }),
  },
  {
    methode: 'post', chemin: '/api/admin/conseil/elus',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const l = lireElu(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      return withContext(pool, contexteAdmin(req.admin), async (q) => {
        const d = l.donnees; const a = req.admin;
        if (!(await photoValide(q, d))) return { statut: 400, corps: { erreur: 'photo inconnue' } };
        const { rows: [e] } = await q.query(
          `INSERT INTO conseil_elu (territoire_id, commune_id, prenom, nom, fonction, delegation, photo_media, vignette_media, photo_accord, source)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'mairie') RETURNING id`,
          [a.territoire_id, a.commune_id, d.prenom, d.nom, d.fonction, d.delegation, d.photo_media, d.vignette_media, d.photo_accord],
        );
        await journaliser(q, a, a.commune_id, { action: 'conseil.elu.creer', cible: e.id, detail: { nom: `${d.prenom} ${d.nom}` } });
        return { statut: 201, corps: { id: e.id } };
      });
    },
  },
  {
    methode: 'put', chemin: '/api/admin/conseil/elus/:id', ressource: 'conseil_elu',
    roles: ['admin_commune'],
    executer: puisEffacer(avec('conseil_elu', async (q, req, x) => {
      const l = lireElu(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const d = l.donnees;
      if (!(await photoValide(q, d))) return { statut: 400, corps: { erreur: 'photo inconnue' } };
      await q.query(
        `UPDATE conseil_elu SET prenom = $2, nom = $3, fonction = $4, delegation = $5, photo_media = $6, vignette_media = $7,
                photo_accord = $8, maj_le = now() WHERE id = $1`,
        [x.id, d.prenom, d.nom, d.fonction, d.delegation, d.photo_media, d.vignette_media, d.photo_accord],
      );
      const anciennes = [x.photo_media, x.vignette_media].filter((m) => m && m !== d.photo_media && m !== d.vignette_media);
      const cles = await retirerMedias(q, anciennes);
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'conseil.elu.modifier', cible: x.id, detail: { nom: `${d.prenom} ${d.nom}`, photo: Boolean(d.photo_media) } });
      return { statut: 200, corps: { id: x.id }, effacer: cles };
    })),
  },
  {
    methode: 'delete', chemin: '/api/admin/conseil/elus/:id', ressource: 'conseil_elu',
    roles: ['admin_commune'],
    executer: puisEffacer(avec('conseil_elu', async (q, req, x) => {
      await q.query('DELETE FROM conseil_elu WHERE id = $1', [x.id]);
      const cles = await retirerMedias(q, [x.photo_media, x.vignette_media]);
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'conseil.elu.retirer', cible: x.id, detail: { nom: `${x.prenom} ${x.nom}` } });
      return { statut: 200, corps: { retire: true }, effacer: cles };
    })),
  },
  {
    methode: 'post', chemin: '/api/admin/conseil/commissions',
    roles: ['admin_commune'],
    executer: (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const l = lireCommission(req.body, await elusConnus(q));
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const a = req.admin;
      const { rows: [c] } = await q.query(
        'INSERT INTO conseil_commission (territoire_id, commune_id, nom) VALUES ($1, $2, $3) RETURNING id', [a.territoire_id, a.commune_id, l.donnees.nom],
      );
      await ecrireMembres(q, a, c.id, l.donnees.membres);
      await journaliser(q, a, a.commune_id, { action: 'conseil.commission.creer', cible: c.id, detail: { nom: l.donnees.nom, membres: l.donnees.membres.length } });
      return { statut: 201, corps: { id: c.id } };
    }),
  },
  {
    methode: 'put', chemin: '/api/admin/conseil/commissions/:id', ressource: 'conseil_commission',
    roles: ['admin_commune'],
    executer: avec('conseil_commission', async (q, req, c) => {
      const l = lireCommission(req.body, await elusConnus(q));
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      await q.query('UPDATE conseil_commission SET nom = $2, maj_le = now() WHERE id = $1', [c.id, l.donnees.nom]);
      await ecrireMembres(q, req.admin, c.id, l.donnees.membres);
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'conseil.commission.modifier', cible: c.id, detail: { nom: l.donnees.nom, membres: l.donnees.membres.length } });
      return { statut: 200, corps: { id: c.id } };
    }),
  },
  {
    methode: 'delete', chemin: '/api/admin/conseil/commissions/:id', ressource: 'conseil_commission',
    roles: ['admin_commune'],
    executer: avec('conseil_commission', async (q, req, c) => {
      await q.query('DELETE FROM conseil_commission WHERE id = $1', [c.id]);
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'conseil.commission.supprimer', cible: c.id, detail: { nom: c.nom } });
      return { statut: 200, corps: { supprimee: true } };
    }),
  },
];
