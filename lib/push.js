// Notifications push d’une publication (BF-10, BF-06 ; T13).
//
// Destinataires lus en contexte « systeme » de la commune (ou du territoire) :
//   • canal commune : abonnés « Ma commune » de CETTE commune, et ceux d’autres
//     communes du territoire qui la suivent (décision 0037) ;
//   • canal territoire : abonnés « Mon territoire » des communes ciblées (toutes
//     si la publication n’a pas de cible).
// Un abonnement en 404/410 (expiré chez le service push) passe `echec_le` : il
// n’est jamais supprimé, le navigateur le remet en service en se réabonnant
// (leçon ADR-0034 de MAT).
import { sendNotification } from 'web-push';
import { withContext } from '../db/contexte.js';

// Le sujet VAPID est une URL : `mailto:adresse` ou `https://…`. Une adresse
// seule (saisie la plus naturelle) faisait refuser TOUS les envois par le
// service push (« Vapid subject is not a valid URL », recette du 19 décembre
// 2026) : on la complète au lieu d’échouer.
export const sujetVapid = (v) => {
  const s = String(v ?? '').trim();
  return /^[^\s@:/]+@[^\s@/]+$/.test(s) ? `mailto:${s}` : s;
};

export function creerEnvoyeurPush(env = process.env) {
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv } = env;
  const sujet = sujetVapid(env.VAPID_SUBJECT);
  if (!pub || !priv || !sujet) return null;
  const details = { subject: sujet, publicKey: pub, privateKey: priv };
  return (abonnement, charge) => sendNotification(
    { endpoint: abonnement.endpoint, keys: { p256dh: abonnement.cle_p256dh, auth: abonnement.cle_auth } },
    JSON.stringify(charge),
    // Urgence haute : sans elle, Android peut différer la livraison de
    // plusieurs minutes quand le téléphone est en veille (constaté en recette).
    { TTL: 24 * 3600, urgency: 'high', vapidDetails: details, timeout: 15_000 },
  );
}

const EXPIRE = new Set([404, 410]);

export async function notifierPublication(pool, envoyerPush, pub) {
  if (!envoyerPush) return { envoyes: 0, expires: 0, erreurs: 0, sans_cle: true };
  const territoire = pub.canal === 'territoire';
  // Contexte du territoire : les abonnés d’autres communes qui suivent celle-ci
  // (décision 0037) sont dans le même territoire, jamais au-delà.
  const ctx = { role: 'systeme', territoire: pub.territoire_id, commune: null };
  const { rows: abonnes } = await withContext(pool, ctx, (q) => (territoire
    ? q.query(
      `SELECT a.id, a.endpoint, a.cle_p256dh, a.cle_auth FROM push_abonnement a
        WHERE a.territoire_id = $1 AND a.mon_territoire AND a.echec_le IS NULL
          AND (NOT EXISTS (SELECT 1 FROM publication_cible c WHERE c.publication_id = $2)
               OR EXISTS (SELECT 1 FROM publication_cible c WHERE c.publication_id = $2 AND c.commune_id = a.commune_id))`,
      [pub.territoire_id, pub.id],
    )
    : q.query(
      `SELECT id, endpoint, cle_p256dh, cle_auth FROM push_abonnement
        WHERE territoire_id = $2 AND echec_le IS NULL
          AND ((commune_id = $1 AND ma_commune) OR $1 = ANY (communes_suivies))`,
      [pub.commune_id, pub.territoire_id],
    )));
  // Adresse de la commune qui publie : un abonné qui la suit depuis une autre
  // commune doit, en touchant la notification, arriver sur elle et non sur la
  // sienne. Une publication de l’intercommunalité s’affiche partout : aucune.
  let adresse = null;
  if (!territoire) {
    const { rows: [d] } = await withContext(pool, ctx, (q) => q.query(
      `SELECT hote, chemin FROM domaine WHERE commune_id = $1 ORDER BY (type = 'propre') DESC, cree_le LIMIT 1`, [pub.commune_id]));
    if (d) adresse = { hote: d.hote, chemin: d.chemin };
  }
  const charge = { id: pub.id, canal: pub.canal, titre: pub.titre, corps: String(pub.corps ?? '').slice(0, 140), ...(adresse && { adresse }) };
  return envoyerA(pool, envoyerPush, ctx, abonnes, charge);
}

// Envoie une charge à des abonnés lus dans le contexte `ctx`, et y marque les expirés.
export async function envoyerA(pool, envoyerPush, ctx, abonnes, charge) {
  const expires = []; let envoyes = 0; let erreurs = 0; let raison = null;
  // Par lots de 10 : un service push lent ne retient pas tous les envois.
  for (let i = 0; i < abonnes.length; i += 10) {
    const lot = abonnes.slice(i, i + 10);
    // Une erreur levée avant l’envoi (sujet VAPID illisible…) compte pour cet
    // abonné seulement, comme un refus du service push.
    const res = await Promise.allSettled(lot.map(async (a) => envoyerPush(a, charge)));
    res.forEach((r, j) => {
      if (r.status === 'fulfilled') envoyes += 1;
      else if (EXPIRE.has(r.reason?.statusCode)) expires.push(lot[j].id);
      else {
        erreurs += 1;
        // La première raison est rendue à la console : « 0 envoyé » ne doit pas
        // se lire « aucun abonné » quand le service push a refusé.
        raison ??= `${r.reason?.statusCode ? `HTTP ${r.reason.statusCode} ` : ''}${String(r.reason?.body || r.reason?.message || r.reason).slice(0, 200)}`.trim();
      }
    });
  }
  if (expires.length) {
    await withContext(pool, ctx, (q) => q.query('UPDATE push_abonnement SET echec_le = now() WHERE id = ANY($1)', [expires]));
  }
  if (erreurs) console.error(`notifications : ${erreurs} envoi(s) refusé(s) sur ${abonnes.length} — ${raison}`);
  return { abonnes: abonnes.length, envoyes, expires: expires.length, erreurs, ...(raison && { raison }) };
}
