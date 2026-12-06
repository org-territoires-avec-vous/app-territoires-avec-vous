// Signalements (BF-11, BF-17, BF-54 ; T14, décision 0014).
//
// L’habitant signale sans compte, dans le contexte « public » de sa commune :
// catégorie, description, photo (privée), position et contact facultatifs. Il
// reçoit un jeton de suivi, haché en base : le jeton d’une commune ne vaut rien
// sur l’adresse d’une autre (app.suivi_signalement filtre sur app.commune()).
//
// La mairie change le statut, répond, ou écrit une note interne. Statut ou
// réponse ⇒ notification push à l’habitant ; la note interne ne sort JAMAIS :
// elle n’entre ni dans la charge du push, ni dans le suivi.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { withContext } from '../db/contexte.js';
import { prefixeCommune, verifierEnvoi, RefusFichier } from './fichiers.js';

export const STATUTS = ['recu', 'en_cours', 'resolu', 'rejete'];
export const LIBELLES_STATUT = { recu: 'Reçu', en_cours: 'En cours de traitement', resolu: 'Résolu', rejete: 'Non retenu' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXPIRE = new Set([404, 410]);

export const hacher = (jeton) => createHash('sha256').update(String(jeton)).digest();
const texte = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const nombre = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Validation du signalement de l’habitant. Rend { erreur } ou { donnees }.
export function lireSignalement(b = {}) {
  if (!UUID.test(String(b.categorie ?? ''))) return { erreur: 'catégorie attendue' };
  const description = typeof b.description === 'string' ? b.description.trim() : '';
  if (description.length > 2000) return { erreur: 'description : 2 000 caractères au plus' };
  const lat = nombre(b.latitude); const lon = nombre(b.longitude);
  if ((b.latitude !== undefined || b.longitude !== undefined)
    && (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180)) return { erreur: 'position invalide' };
  if (b.contact !== undefined && b.contact !== null && (typeof b.contact !== 'string' || b.contact.length > 200)) return { erreur: 'contact : 200 caractères au plus' };
  if (b.endpoint !== undefined && !/^https:\/\/\S{1,1000}$/.test(String(b.endpoint))) return { erreur: 'abonnement invalide' };
  if (b.photo_cle !== undefined && typeof b.photo_cle !== 'string') return { erreur: 'photo invalide' };
  return {
    donnees: {
      categorie: b.categorie, description, latitude: lat, longitude: lon,
      contact: texte(b.contact, 200), endpoint: b.endpoint ?? null, photo_cle: b.photo_cle ?? null,
    },
  };
}

// Enregistre le signalement ; rend { statut, corps } (corps.jeton à conserver par le navigateur).
export async function creerSignalement(pool, a, d, { stockage = null, envoyerMail = null } = {}) {
  const ctx = { role: 'public', territoire: a.territoire_id, commune: a.commune_id };
  let photo = null;
  if (d.photo_cle) {
    if (!stockage) return { statut: 503, corps: { erreur: 'stockage des fichiers non configuré' } };
    const prefixe = await withContext(pool, ctx, (q) => prefixeCommune(q, a.commune_id));
    try {
      const f = await verifierEnvoi(stockage, prefixe, d.photo_cle);
      if (f.usage !== 'signalement') return { statut: 400, corps: { erreur: 'photo : envoi de signalement attendu' } };
      photo = { id: randomUUID(), ...f };
    } catch (e) {
      if (e instanceof RefusFichier) return { statut: e.statut, corps: { erreur: e.message } };
      throw e;
    }
  }
  const jeton = randomBytes(32).toString('base64url');
  const id = randomUUID();
  const resultat = await withContext(pool, ctx, async (q) => {
    const { rows: [cat] } = await q.query('SELECT id, libelle FROM signalement_categorie WHERE id = $1', [d.categorie]);
    if (!cat) return { statut: 400, corps: { erreur: 'catégorie inconnue' } };
    if (photo) {
      try {
        // Sans RETURNING : l’habitant n’a pas le droit de relire un média privé.
        await q.query('SAVEPOINT photo');
        await q.query(
          `INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive)
           VALUES ($1, $2, $3, $4, $5, $6, true)`,
          [photo.id, a.territoire_id, a.commune_id, d.photo_cle, photo.type, photo.taille],
        );
      } catch (e) {
        if (e.code !== '23505') throw e;
        await q.query('ROLLBACK TO SAVEPOINT photo');
        return { statut: 409, corps: { erreur: 'photo déjà utilisée' } };
      }
    }
    const abonnement = d.endpoint
      ? (await q.query('SELECT app.abonnement_de_la_commune($1) AS id', [d.endpoint])).rows[0].id : null;
    await q.query(
      `INSERT INTO signalement (id, territoire_id, commune_id, categorie_id, description, photo_media, latitude, longitude,
                                contact, suivi_jeton_hash, push_abonnement)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [id, a.territoire_id, a.commune_id, cat.id, d.description, photo?.id ?? null, d.latitude, d.longitude,
        d.contact, hacher(jeton), abonnement],
    );
    return { statut: 201, corps: { jeton, notifications: Boolean(abonnement) } };
  });
  if (resultat.statut === 201) await prevenirMairie(pool, a, id, envoyerMail);
  return resultat;
}

// BF-54 : un e-mail aux destinataires de la catégorie, à chaque nouveau
// signalement. Une panne d’envoi ne fait pas perdre le signalement (journalisée).
export async function prevenirMairie(pool, a, id, envoyerMail) {
  const s = await withContext(pool, { role: 'systeme', territoire: a.territoire_id, commune: a.commune_id }, async (q) => {
    const { rows: [r] } = await q.query(
      `SELECT s.description, s.latitude, s.longitude, s.contact, s.photo_media IS NOT NULL AS photo, s.cree_le,
              c.libelle AS categorie, c.destinataires, co.nom AS commune, f.email AS email_mairie
         FROM signalement s JOIN signalement_categorie c ON c.id = s.categorie_id JOIN commune co ON co.id = s.commune_id
         LEFT JOIN commune_fiche f ON f.commune_id = s.commune_id
        WHERE s.id = $1`, [id],
    );
    return r;
  });
  // Aucun destinataire saisi pour la catégorie : l’adresse de la mairie (décision 0044).
  if (s && !s.destinataires?.length && s.email_mairie) s.destinataires = [s.email_mairie];
  if (!s?.destinataires?.length || !envoyerMail) return { envoyes: 0 };
  const lignes = [
    `Nouveau signalement à ${s.commune}`,
    '',
    `Catégorie : ${s.categorie}`,
    `Description : ${s.description || 'aucune'}`,
    s.latitude !== null ? `Position : ${s.latitude}, ${s.longitude}` : 'Position : non indiquée',
    s.photo ? 'Photo : jointe, à consulter dans l’espace d’administration.' : 'Photo : aucune',
    `Contact : ${s.contact ?? 'non indiqué (signalement anonyme)'}`,
    '',
    `Référence : ${id}`,
  ];
  try {
    await envoyerMail({ a: s.destinataires.join(', '), sujet: `Nouveau signalement : ${s.categorie}`, texte: lignes.join('\n') });
    return { envoyes: s.destinataires.length };
  } catch (e) {
    console.error(`signalement ${id} : e-mail aux destinataires non envoyé (${e.message})`);
    return { envoyes: 0, erreur: e.message };
  }
}

export async function suivre(q, jeton) {
  if (typeof jeton !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(jeton)) return null;
  const { rows: [s] } = await q.query('SELECT statut, categorie, reponses, cree_le FROM app.suivi_signalement($1)', [hacher(jeton)]);
  return s ? { ...s, statut_libelle: LIBELLES_STATUT[s.statut] } : null;
}

// Événement de la mairie : statut et/ou réponse publique et/ou note interne.
export function lireEvenement(b = {}) {
  const statut = b.statut ?? null;
  if (statut !== null && !STATUTS.includes(statut)) return { erreur: `statut : ${STATUTS.join(', ')}` };
  const reponse = texte(b.reponse, 2000);
  const note = texte(b.note_interne, 2000);
  if (!statut && !reponse && !note) return { erreur: 'statut, réponse ou note interne attendu' };
  return { donnees: { statut, reponse, note } };
}

// Charge du push : statut et réponse publique seulement. La note interne n’y entre jamais.
export function chargeNotification(signalementId, { statut, reponse }) {
  return {
    type: 'signalement', id: signalementId,
    titre: statut ? `Votre signalement : ${LIBELLES_STATUT[statut].toLowerCase()}` : 'Votre signalement : réponse de la mairie',
    corps: reponse ? reponse.slice(0, 140) : '',
  };
}

export async function notifierHabitant(q, envoyerPush, signalementId, evenement) {
  if (!evenement.statut && !evenement.reponse) return { envoye: false, motif: 'note interne seule' };
  if (!envoyerPush) return { envoye: false, motif: 'notifications non configurées' };
  const { rows: [ab] } = await q.query('SELECT * FROM app.abonnement_du_signalement($1)', [signalementId]);
  if (!ab) return { envoye: false, motif: 'aucun abonnement' };
  try {
    await envoyerPush(ab, chargeNotification(signalementId, evenement));
    return { envoye: true };
  } catch (e) {
    // 404/410 : l’abonnement passe en échec, jamais supprimé (ADR-0034 de MAT).
    if (EXPIRE.has(e?.statusCode)) return { envoye: false, motif: 'abonnement expiré', expire: ab.id };
    return { envoye: false, motif: 'erreur du service push' };
  }
}
