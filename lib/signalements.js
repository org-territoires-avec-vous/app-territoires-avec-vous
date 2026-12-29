// Signalements (BF-11, BF-17, BF-54 ; T14, décision 0014).
//
// L’habitant signale sans compte, dans le contexte « public » de sa commune :
// catégorie, description, photo (privée), position et contact facultatifs. Il
// reçoit un jeton de suivi, haché en base : il ne vaut que sur l’adresse de la
// commune du signalement et sur celle de l’application qui l’a envoyé
// (app.suivi_signalement filtre sur app.commune()).
//
// Signaler partout sur le territoire (décision 0056, T24) : le signalement va
// à la commune du LIEU (`commune`, facultatif ; par défaut celle de l’adresse).
// Il s’écrit dans le contexte « public » de cette commune — ce qu’aurait
// l’habitant sur son adresse —, après vérification qu’elle est servie et du
// même territoire. La commune d’origine est gardée : suivi et push y retournent.
//
// La mairie change le statut, répond, ou écrit une note interne. Statut ou
// réponse ⇒ notification push à l’habitant ; la note interne ne sort JAMAIS :
// elle n’entre ni dans la charge du push, ni dans le suivi.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { withContext } from '../db/contexte.js';
import { prefixeCommune, verifierEnvoi, RefusFichier } from './fichiers.js';
import { chargerReglages, immediats, lienConsole } from './notifications.js';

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
  if (b.commune !== undefined && b.commune !== null && !UUID.test(String(b.commune))) return { erreur: 'commune invalide' };
  return {
    donnees: {
      commune: b.commune ?? null, categorie: b.categorie, description, latitude: lat, longitude: lon,
      contact: texte(b.contact, 200), endpoint: b.endpoint ?? null, photo_cle: b.photo_cle ?? null,
    },
  };
}

// Commune du signalement, lue dans le contexte « public » de l’adresse `a` :
// celle de l’adresse par défaut, sinon une commune SERVIE du même territoire
// (app.communes_du_territoire). Rend { cible } ou { erreur }.
export async function lireCible(q, a, communeId) {
  if (!communeId || communeId === a.commune_id) return { cible: { territoire_id: a.territoire_id, commune_id: a.commune_id } };
  if (!UUID.test(String(communeId))) return { erreur: 'commune invalide' };
  const { rows: [c] } = await q.query('SELECT id, nom FROM app.communes_du_territoire() WHERE id = $1', [communeId]);
  if (!c) return { erreur: 'commune hors du territoire ou pas encore sur la plateforme' };
  return { cible: { territoire_id: a.territoire_id, commune_id: c.id, nom: c.nom } };
}

export const contextePublic = (c) => ({ role: 'public', territoire: c.territoire_id, commune: c.commune_id });

// Enregistre le signalement ; rend { statut, corps } (corps.jeton à conserver par le navigateur).
export async function creerSignalement(pool, a, d, { stockage = null, envoyerMail = null } = {}) {
  // Dans le contexte de l’adresse : la commune cible et l’abonnement push de
  // CET appareil (il appartient à la commune d’origine).
  const origine = await withContext(pool, contextePublic(a), async (q) => {
    const l = await lireCible(q, a, d.commune);
    if (l.erreur) return l;
    const abonnement = d.endpoint
      ? (await q.query('SELECT app.abonnement_de_la_commune($1) AS id', [d.endpoint])).rows[0].id : null;
    return { ...l, abonnement };
  });
  if (origine.erreur) return { statut: 400, corps: { erreur: origine.erreur } };
  const c = origine.cible;
  const ctx = contextePublic(c);
  let photo = null;
  if (d.photo_cle) {
    if (!stockage) return { statut: 503, corps: { erreur: 'stockage des fichiers non configuré' } };
    const prefixe = await withContext(pool, ctx, (q) => prefixeCommune(q, c.commune_id));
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
          [photo.id, c.territoire_id, c.commune_id, d.photo_cle, photo.type, photo.taille],
        );
      } catch (e) {
        if (e.code !== '23505') throw e;
        await q.query('ROLLBACK TO SAVEPOINT photo');
        return { statut: 409, corps: { erreur: 'photo déjà utilisée' } };
      }
    }
    const abonnement = origine.abonnement;
    await q.query(
      `INSERT INTO signalement (id, territoire_id, commune_id, commune_origine_id, categorie_id, description, photo_media,
                                latitude, longitude, contact, suivi_jeton_hash, push_abonnement)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [id, c.territoire_id, c.commune_id, a.commune_id, cat.id, d.description, photo?.id ?? null, d.latitude, d.longitude,
        d.contact, hacher(jeton), abonnement],
    );
    return { statut: 201, corps: { jeton, notifications: Boolean(abonnement), commune: c.commune_id } };
  });
  if (resultat.statut === 201) await prevenirMairie(pool, c, id, envoyerMail);
  return resultat;
}

// BF-54 : un e-mail, à chaque nouveau signalement, aux destinataires de la
// catégorie qui l’ont choisi (décision 0090) ; les autres l’ont dans leur résumé.
// Une panne d’envoi ne fait pas perdre le signalement (journalisée).
export async function prevenirMairie(pool, a, id, envoyerMail) {
  const s = await withContext(pool, { role: 'systeme', territoire: a.territoire_id, commune: a.commune_id }, async (q) => {
    const { rows: [r] } = await q.query(
      `SELECT s.description, s.latitude, s.longitude, s.contact, s.photo_media IS NOT NULL AS photo, s.cree_le,
              c.id AS categorie_id, c.libelle AS categorie, co.nom AS commune,
              CASE WHEN s.commune_origine_id <> s.commune_id THEN o.nom END AS origine
         FROM signalement s JOIN signalement_categorie c ON c.id = s.categorie_id JOIN commune co ON co.id = s.commune_id
         LEFT JOIN commune o ON o.id = s.commune_origine_id
        WHERE s.id = $1`, [id],
    );
    return r && { ...r, destinataires: immediats(await chargerReglages(q, a.commune_id), 'signalements', r.categorie_id),
      lien: (await lienConsole(q, a.commune_id))('signalements', id) };
  });
  if (!s?.destinataires?.length || !envoyerMail) return { envoyes: 0 };
  const lignes = [
    `Nouveau signalement à ${s.commune}`,
    ...(s.origine ? [`Envoyé depuis l’application de ${s.origine}.`] : []),
    '',
    `Catégorie : ${s.categorie}`,
    `Description : ${s.description || 'aucune'}`,
    s.latitude !== null ? `Position : ${s.latitude}, ${s.longitude}` : 'Position : non indiquée',
    s.photo ? 'Photo : jointe, à consulter dans l’espace d’administration.' : 'Photo : aucune',
    `Contact : ${s.contact ?? 'non indiqué (signalement anonyme)'}`,
    '',
    ...(s.lien ? [`Y répondre : ${s.lien}`] : []),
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
  const { rows: [s] } = await q.query('SELECT statut, categorie, reponses, cree_le, commune FROM app.suivi_signalement($1)', [hacher(jeton)]);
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

// Après la transaction qui enregistre l’événement : l’envoi ne garde aucune connexion (décision 0094).
export async function notifierHabitant(pool, ctx, envoyerPush, signalementId, evenement) {
  if (!evenement.statut && !evenement.reponse) return { envoye: false, motif: 'note interne seule' };
  if (!envoyerPush) return { envoye: false, motif: 'notifications non configurées' };
  let ab;
  try {
    // L’événement est déjà enregistré : une erreur ici se dit, elle ne fait pas échouer la réponse.
    ({ rows: [ab] } = await withContext(pool, ctx, (q) => q.query('SELECT * FROM app.abonnement_du_signalement($1)', [signalementId])));
  } catch (e) {
    console.error(`signalement ${signalementId} : abonnement non lu (${e.message})`);
    return { envoye: false, motif: 'abonnement illisible' };
  }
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
