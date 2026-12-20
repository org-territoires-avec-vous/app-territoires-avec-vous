// Intervention de l’admin du territoire dans un espace communal (BF-03, T08).
//
// Une seule porte : le contexte RLS porte la commune (app.commune_id), ce qui
// ouvre à l’admin du territoire ce que les politiques lui laissent (lecture,
// modération) — jamais la création dans le fil communal ni l’accueil (migration
// 0006). La ligne journal_admin (intervention = true) est écrite DANS la même
// transaction : pas d’intervention sans trace, pas de trace sans intervention.
import { withContext } from '../db/contexte.js';

export async function intervenir(pool, admin, communeId, { action, cible = null, detail = null }, fn) {
  if (admin.role !== 'admin_territoire') throw new TypeError('intervenir : réservé à l’admin du territoire');
  return withContext(pool, {
    role: 'admin_territoire', territoire: admin.territoire_id, commune: communeId, utilisateur: admin.utilisateur_id,
  }, async (q) => {
    // La commune doit être du territoire de l’admin (sinon : invisible ⇒ 404).
    const { rows } = await q.query('SELECT id, nom, statut FROM commune WHERE id = $1', [communeId]);
    if (!rows[0]) return null;
    const resultat = await fn(q, rows[0]);
    if (resultat === null) return null;
    // Refusée (requête invalide, état incompatible) : rien n’a été fait, rien à tracer.
    if (resultat.statut >= 400) return resultat;
    await journaliser(q, admin, communeId, { action, cible, detail, intervention: true });
    return resultat;
  });
}

export function journaliser(q, admin, communeId, { action, cible = null, detail = null, intervention = false }) {
  return q.query(
    `INSERT INTO journal_admin (territoire_id, commune_id, utilisateur_id, role, action, intervention, cible, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    // Super-admin dans la console d’une commune (décision 0071) : toute action est une intervention.
    [admin.territoire_id, communeId, admin.utilisateur_id, admin.role, action, intervention || admin.controle === true, cible,
      detail === null ? null : JSON.stringify(detail)],
  );
}
