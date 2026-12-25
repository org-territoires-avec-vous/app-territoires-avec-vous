// Notifications de la mairie (décision 0090) : qui reçoit un e-mail quand un
// habitant signale ou dépose une idée, et à quel rythme.
//   • immediat  : un e-mail à chaque envoi (défaut des signalements) ;
//   • quotidien : un résumé le matin, seulement s’il y a du nouveau (défaut des idées) ;
//   • aucun     : rien.
// Ce que personne ne reçoit va à l’adresse de la mairie, à son propre rythme.
import { avantContexte, withContext } from '../db/contexte.js';
import { heureDeParis } from './dechetteries.js';
import { CATEGORIES as THEMES } from './idees.js';

export const RYTHMES = ['immediat', 'quotidien', 'aucun'];
export const DEFAUTS = { signalements: 'immediat', idees: 'quotidien' };
export const MAX_DESTINATAIRES = 20;
const EMAIL = /^[^\s@,]{1,64}@[^\s@,]{1,253}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LIGNES = 30;

const lireRythmes = (r) => (RYTHMES.includes(r?.signalements) && RYTHMES.includes(r?.idees)
  ? { signalements: r.signalements, idees: r.idees } : null);

export function lireReglages(b = {}) {
  const mairie = lireRythmes(b.mairie);
  if (!mairie) return { erreur: 'rythme de la mairie : à chaque envoi, résumé quotidien ou aucun' };
  if (!Array.isArray(b.destinataires) || b.destinataires.length > MAX_DESTINATAIRES) return { erreur: `${MAX_DESTINATAIRES} destinataires au plus` };
  const destinataires = [];
  for (const d of b.destinataires) {
    const email = typeof d?.email === 'string' ? d.email.trim().toLowerCase() : '';
    if (!EMAIL.test(email)) return { erreur: email ? `adresse e-mail invalide : ${email}` : 'adresse e-mail attendue pour chaque destinataire' };
    if (destinataires.some((x) => x.email === email)) return { erreur: `adresse en double : ${email}` };
    const rythmes = lireRythmes(d);
    if (!rythmes) return { erreur: `rythme attendu pour ${email}` };
    const categories = d.categories ?? [];
    const themes = d.themes ?? [];
    if (!Array.isArray(categories) || !categories.every((c) => typeof c === 'string' && UUID.test(c))) return { erreur: 'catégorie invalide' };
    if (!Array.isArray(themes) || !themes.every((t) => Object.hasOwn(THEMES, t))) return { erreur: 'thème inconnu' };
    destinataires.push({ email, ...rythmes, categories: [...new Set(categories)], themes: [...new Set(themes)] });
  }
  return { reglages: { mairie, destinataires } };
}

// Tout ce qu’il faut pour répartir, lu dans le contexte (RLS) de la commune.
export async function chargerReglages(q, communeId) {
  const { rows } = await q.query(
    'SELECT id, email, signalements, idees, themes FROM notification_destinataire WHERE commune_id = $1 ORDER BY email', [communeId]);
  const { rows: categories } = await q.query(
    'SELECT id, libelle, destinataires, actif FROM signalement_categorie WHERE commune_id = $1 ORDER BY ordre', [communeId]);
  const { rows: [f] } = await q.query('SELECT email FROM commune_fiche WHERE commune_id = $1', [communeId]);
  const mairie = rows.find((r) => r.email === null) ?? {};
  return {
    mairie: { email: f?.email ?? null, signalements: mairie.signalements ?? DEFAUTS.signalements, idees: mairie.idees ?? DEFAUTS.idees },
    destinataires: new Map(rows.filter((r) => r.email !== null).map((r) => [r.email, r])),
    categories,
  };
}

// Qui reçoit un signalement (cle = catégorie) ou une idée (cle = thème) :
// [{ email, rythme, mairie }]. « Aucun » ne compte pas : si plus personne ne
// reçoit, la mairie prend le relais.
export function repartir(r, genre, cle) {
  const emails = genre === 'signalements'
    ? r.categories.find((c) => c.id === cle)?.destinataires ?? []
    : [...r.destinataires.values()].filter((d) => d.themes.includes(cle)).map((d) => d.email);
  const actifs = emails.map((email) => ({ email, rythme: r.destinataires.get(email)?.[genre] ?? DEFAUTS[genre], mairie: false }))
    .filter((x) => x.rythme !== 'aucun');
  if (actifs.length) return actifs;
  return r.mairie.email && r.mairie[genre] !== 'aucun' ? [{ email: r.mairie.email, rythme: r.mairie[genre], mairie: true }] : [];
}
export const immediats = (r, genre, cle) => [...new Set(repartir(r, genre, cle).filter((x) => x.rythme === 'immediat').map((x) => x.email))];

// Lien vers un onglet de la console, et vers la fiche concernée s’il y en a une.
export async function lienConsole(q, communeId) {
  const { rows: [d] } = await q.query(
    `SELECT hote || chemin AS adresse FROM domaine WHERE commune_id = $1 ORDER BY (type = 'propre') DESC, cree_le LIMIT 1`, [communeId]);
  return (onglet, id = null) => (d ? `https://${d.adresse}admin#onglet-${onglet}${id ? `/${id}` : ''}` : null);
}

// Une idée vient d’être déposée. Une panne d’envoi ne la fait pas perdre.
export async function prevenirIdee(pool, a, id, envoyerMail) {
  if (!envoyerMail) return { envoyes: 0 };
  try {
    const x = await withContext(pool, { role: 'systeme', territoire: a.territoire_id, commune: a.commune_id }, async (q) => {
      const { rows: [i] } = await q.query('SELECT i.texte, i.categorie, c.nom AS commune FROM idee i JOIN commune c ON c.id = i.commune_id WHERE i.id = $1', [id]);
      return i && { ...i, a: immediats(await chargerReglages(q, a.commune_id), 'idees', i.categorie), lien: (await lienConsole(q, a.commune_id))('idees', id) };
    });
    if (!x?.a.length) return { envoyes: 0 };
    await envoyerMail({ a: x.a.join(', '), sujet: `Nouvelle idée : ${THEMES[x.categorie]}`, texte: [
      `Nouvelle idée à ${x.commune}`, '', `Thème : ${THEMES[x.categorie]}`, `Idée : ${x.texte}`,
      ...(x.lien ? ['', `Lui répondre : ${x.lien}`] : []),
    ].join('\n') });
    return { envoyes: x.a.length };
  } catch (e) {
    console.error(`idée ${id} : e-mail non envoyé (${e.message})`);
    return { envoyes: 0, erreur: e.message };
  }
}

const jourMois = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(d);
const compte = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

export function texteResume({ commune, signalements, idees, attente }, lien) {
  const section = (titre, liste, ligne, onglet) => (liste.length ? [
    '', titre, ...liste.slice(0, MAX_LIGNES).map((x) => `• ${ligne(x)}`),
    ...(liste.length > MAX_LIGNES ? [`• … et ${liste.length - MAX_LIGNES} de plus`] : []),
    ...(lien(onglet) ? [`Voir : ${lien(onglet)}`] : []),
  ] : []);
  const enAttente = [
    ...(attente.signalements ? [compte(attente.signalements, 'signalement', 'signalements')] : []),
    ...(attente.idees ? [compte(attente.idees, 'idée', 'idées')] : []),
  ];
  return [
    `Résumé du jour — ${commune}`,
    ...section(compte(signalements.length, 'nouveau signalement', 'nouveaux signalements'), signalements,
      (s) => `${s.libelle} — ${s.description || 'sans description'} (${jourMois(s.cree_le)})`, 'signalements'),
    ...section(compte(idees.length, 'nouvelle idée', 'nouvelles idées'), idees,
      (i) => `${THEMES[i.categorie]} — ${i.texte} (${jourMois(i.cree_le)})`, 'idees'),
    ...(enAttente.length ? ['', `En attente depuis plus de 7 jours : ${enAttente.join(' et ')}.`] : []),
    ...(lien('notifications') ? ['', `Changer ces e-mails : ${lien('notifications')}`] : []),
  ].join('\n');
}

const MINUIT = `(date_trunc('day', $2::timestamptz AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris')`;

// Résumé d’une commune : ce qui est arrivé avant aujourd’hui (heure de Paris) et
// n’a pas encore été résumé. Les dates avancent dans la transaction qui lit (une
// seule instance les prend) ; elles reviennent en arrière si l’envoi échoue.
async function preparer(q, c, maintenant) {
  // La ligne « mairie » naît au premier passage : elle couvre depuis la veille.
  await q.query(
    `INSERT INTO notification_destinataire (territoire_id, commune_id, email, signalements_le, idees_le)
     SELECT $3, $1, NULL, ${MINUIT} - interval '1 day', ${MINUIT} - interval '1 day' ON CONFLICT DO NOTHING`, [c.commune_id, maintenant, c.territoire_id]);
  const { rows: pris } = await q.query(
    `WITH avant AS (SELECT id, email, signalements_le, idees_le FROM notification_destinataire
                     WHERE commune_id = $1 AND least(signalements_le, idees_le) < ${MINUIT} FOR UPDATE)
     UPDATE notification_destinataire d
        SET signalements_le = greatest(d.signalements_le, ${MINUIT}), idees_le = greatest(d.idees_le, ${MINUIT})
       FROM avant a WHERE d.id = a.id RETURNING a.id, a.email, a.signalements_le, a.idees_le`, [c.commune_id, maintenant]);
  if (!pris.length) return [];
  const r = await chargerReglages(q, c.commune_id);
  const { rows: [co] } = await q.query('SELECT nom FROM commune WHERE id = $1', [c.commune_id]);
  const vieux = `cree_le < $2::timestamptz - interval '7 days'`;
  const { rows: signalements } = await q.query(
    `SELECT categorie_id AS cle, description, cree_le, cree_le < ${MINUIT} AS avant, statut IN ('recu', 'en_cours') AND ${vieux} AS attente
       FROM signalement WHERE commune_id = $1 AND (cree_le > $2::timestamptz - interval '30 days' OR statut IN ('recu', 'en_cours')) ORDER BY cree_le`,
    [c.commune_id, maintenant]);
  const { rows: idees } = await q.query(
    `SELECT categorie AS cle, categorie, texte, cree_le, cree_le < ${MINUIT} AS avant, statut IS NULL AND ${vieux} AS attente
       FROM idee WHERE commune_id = $1 AND NOT masquee AND (cree_le > $2::timestamptz - interval '30 days' OR statut IS NULL) ORDER BY cree_le`,
    [c.commune_id, maintenant]);
  const libelles = new Map(r.categories.map((x) => [x.id, x.libelle]));
  const lien = await lienConsole(q, c.commune_id);
  // Une même adresse (la mairie, aussi inscrite comme destinataire) : un seul e-mail.
  const parAdresse = new Map();
  for (const d of pris) {
    const adresse = d.email ?? r.mairie.email;
    if (!adresse) continue;
    const m = parAdresse.get(adresse) ?? { a: adresse, lignes: [], commune: co.nom, signalements: [], idees: [], attente: { signalements: 0, idees: 0 }, lien };
    m.lignes.push(d);
    for (const [genre, liste] of [['signalements', signalements], ['idees', idees]]) {
      for (const x of liste) {
        const part = repartir(r, genre, x.cle).find((y) => y.email === adresse && y.mairie === (d.email === null));
        if (!part) continue;
        if (x.attente) m.attente[genre] += 1;
        if (part.rythme === 'quotidien' && x.avant && x.cree_le >= d[`${genre}_le`]) m[genre].push({ ...x, libelle: libelles.get(x.cle) });
      }
    }
    parAdresse.set(adresse, m);
  }
  return [...parAdresse.values()].filter((m) => m.signalements.length || m.idees.length);
}

// À partir de 7 h (Paris), toutes les heures : sans effet une fois envoyé.
export async function envoyerResumes(pool, envoyerMail, maintenant = new Date()) {
  if (!envoyerMail || heureDeParis(maintenant).heure < '07:00') return [];
  const { rows: communes } = await avantContexte(pool, (q) => q.query('SELECT territoire_id, commune_id FROM app.communes_a_resumer()'));
  const resultats = [];
  for (const c of communes) {
    const ctx = { role: 'systeme', territoire: c.territoire_id, commune: c.commune_id };
    try {
      for (const m of await withContext(pool, ctx, (q) => preparer(q, c, maintenant))) {
        const n = { commune_id: c.commune_id, a: m.a, signalements: m.signalements.length, idees: m.idees.length };
        try {
          const quoi = [n.signalements && compte(n.signalements, 'signalement', 'signalements'), n.idees && compte(n.idees, 'idée', 'idées')].filter(Boolean).join(', ');
          await envoyerMail({ a: m.a, sujet: `${m.commune} : ${quoi}`, texte: texteResume(m, m.lien) });
          resultats.push({ ...n, envoye: true });
        } catch (e) {
          await withContext(pool, ctx, async (q) => {
            for (const l of m.lignes) await q.query('UPDATE notification_destinataire SET signalements_le = $2, idees_le = $3 WHERE id = $1', [l.id, l.signalements_le, l.idees_le]);
          });
          console.error(`résumé quotidien non envoyé (${e.message})`);
          resultats.push({ ...n, envoye: false, erreur: e.message });
        }
      }
    } catch (e) {
      // Une commune en erreur ne prive pas les suivantes de leur résumé.
      console.error(`résumé quotidien, commune ${c.commune_id} : ${e.message}`);
    }
  }
  return resultats;
}
