// Services intercommunaux (T26, décision 0057) : validation d’une fiche,
// écriture (lieux, communes ciblées) et entrée liée de la FAQ de MEL.
//
// Rien d’inventé : un champ absent n’est pas écrit ; sans horaires, la fiche
// et MEL renvoient au contact du service ; un horaire porte sa date.
import { motsSignificatifs, normaliser } from './mel.js';

export const CATEGORIES = {
  petite_enfance: 'Petite enfance', jeunesse: 'Jeunesse', emploi_demarches: 'Emploi et démarches',
  culture: 'Culture', sport: 'Sport', social: 'Social', autre: 'Autre',
};
export const STATUTS = ['brouillon', 'publiee', 'archivee'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@,]{1,64}@[^\s@,]{1,253}\.[^\s@,]+$/;
const texte = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const nombre = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

// Rend { erreur } ou { donnees }.
export function lireService(b = {}) {
  const nom = texte(b.nom);
  if (!nom || nom.length > 120) return { erreur: 'nom attendu (120 caractères au plus)' };
  if (!Object.hasOwn(CATEGORIES, b.categorie)) return { erreur: `catégorie : ${Object.keys(CATEGORIES).join(', ')}` };
  const description = texte(b.description) ?? '';
  if (description.length > 2000) return { erreur: 'description : 2 000 caractères au plus' };
  const telephone = texte(b.telephone);
  if (telephone && telephone.length > 30) return { erreur: 'téléphone : 30 caractères au plus' };
  const email = texte(b.email)?.toLowerCase() ?? null;
  if (email && !EMAIL.test(email)) return { erreur: 'e-mail invalide' };
  const site = texte(b.site);
  if (site && (!/^https:\/\/[^\s]+$/.test(site) || site.length > 500)) return { erreur: 'page web : adresse en https' };
  const horaires = texte(b.horaires);
  if (horaires && horaires.length > 1000) return { erreur: 'horaires : 1 000 caractères au plus' };
  const statut = b.statut ?? 'brouillon';
  if (!STATUTS.includes(statut)) return { erreur: `statut : ${STATUTS.join(', ')}` };

  const lieux = Array.isArray(b.lieux) ? b.lieux : [];
  if (!lieux.length || lieux.length > 20) return { erreur: 'un à vingt lieux attendus (« itinérant » compris)' };
  const ls = [];
  for (const l of lieux) {
    const itinerant = l?.itinerant === true;
    const libelle = texte(l?.libelle) ?? (itinerant ? 'Itinérant' : null);
    if (!libelle || libelle.length > 200) return { erreur: 'lieu : libellé attendu (200 caractères au plus)' };
    const lat = nombre(l.latitude); const lon = nombre(l.longitude);
    if ((lat === null) !== (lon === null)) return { erreur: 'lieu : latitude et longitude ensemble' };
    if (lat !== null && (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)) return { erreur: 'lieu : coordonnées invalides' };
    if (itinerant && lat !== null) return { erreur: 'lieu itinérant : pas de coordonnées' };
    ls.push({ libelle, itinerant, latitude: lat, longitude: lon });
  }
  const communes = b.communes ?? [];
  if (!Array.isArray(communes) || communes.length > 200 || !communes.every((c) => UUID.test(String(c)))) return { erreur: 'communes : identifiants attendus' };
  return { donnees: { nom, categorie: b.categorie, description, telephone, email, site, horaires, statut, lieux: ls, communes: [...new Set(communes)] } };
}

const dateLongue = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }).format(new Date(d));

// Réponse de MEL pour une fiche : description, lieux, horaires datés ou renvoi au contact.
export function reponseFaq(s, lieux, territoire) {
  // Une adresse web en fin de ligne, jamais collée à une ponctuation (leçon MAT : elle serait avalée dans le lien).
  const contact = [s.telephone && `Téléphone : ${s.telephone}`, s.email && `E-mail : ${s.email}`, s.site && `Page du service : ${s.site}`]
    .filter(Boolean);
  const lignes = [
    `${s.nom} est un service de ${territoire}.`,
    ...(s.description ? [s.description] : []),
    `${lieux.length > 1 ? 'Lieux' : 'Lieu'} : ${lieux.map((l) => l.libelle).join(' ; ')}.`,
    s.horaires
      ? `Horaires (mis à jour le ${dateLongue(s.horaires_maj_le)}) : ${s.horaires}`
      : 'Les jours et horaires ne sont pas indiqués ici : renseignez-vous auprès du service.',
    ...(contact.length ? contact : ['Contact : non indiqué ; la mairie peut vous orienter.']),
  ];
  return lignes.join('\n');
}

// Le motif : tous les mots porteurs du nom présents dans la question, ou le
// sigle entre parenthèses seul (« LAEP »). Exécuté côté serveur seulement.
export function motifFaq(nom) {
  const echapper = (m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mots = motsSignificatifs(nom.replace(/\([^)]*\)/g, ' '));
  const branches = [];
  if (mots.length) branches.push(`^${mots.map((m) => `(?=.*\\b${echapper(m)}\\b)`).join('')}`);
  const sigle = /\(([^)]+)\)/.exec(nom)?.[1];
  if (sigle && normaliser(sigle).length >= 3) branches.push(`\\b${echapper(normaliser(sigle))}\\b`);
  return branches.length ? branches.join('|') : null;
}

// Écrit la fiche (création ou mise à jour), ses lieux, ses cibles et son
// entrée de FAQ, dans la transaction de l’admin. Rend l’id, ou une erreur.
export async function ecrireService(q, admin, id, d) {
  if (d.communes.length) {
    const { rows } = await q.query('SELECT count(*)::int AS n FROM commune WHERE id = ANY($1) AND territoire_id = $2', [d.communes, admin.territoire_id]);
    if (rows[0].n !== d.communes.length) return { erreur: 'commune hors du territoire' };
  }
  const { rows: [avant] } = id
    ? await q.query('SELECT horaires, horaires_maj_le FROM service_territoire WHERE id = $1', [id])
    : { rows: [null] };
  if (id && !avant) return { introuvable: true };
  // La date des horaires ne bouge que si les horaires changent.
  const majHoraires = d.horaires === null ? null : (avant && avant.horaires === d.horaires ? avant.horaires_maj_le : new Date());
  const valeurs = [d.nom, d.categorie, d.description, d.telephone, d.email, d.site, d.horaires, majHoraires, d.statut];
  if (id) {
    await q.query(
      `UPDATE service_territoire SET nom = $2, categorie = $3, description = $4, telephone = $5, email = $6, site = $7,
              horaires = $8, horaires_maj_le = $9, statut = $10, maj_le = now() WHERE id = $1`, [id, ...valeurs],
    );
    await q.query('DELETE FROM service_lieu WHERE service_id = $1', [id]);
    await q.query('DELETE FROM service_cible WHERE service_id = $1', [id]);
  } else {
    ({ rows: [{ id }] } = await q.query(
      `INSERT INTO service_territoire (territoire_id, nom, categorie, description, telephone, email, site, horaires, horaires_maj_le, statut, auteur_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`, [admin.territoire_id, ...valeurs, admin.utilisateur_id],
    ));
  }
  for (const [i, l] of d.lieux.entries()) {
    await q.query(
      `INSERT INTO service_lieu (service_id, territoire_id, libelle, itinerant, latitude, longitude, ordre) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, admin.territoire_id, l.libelle, l.itinerant, l.latitude, l.longitude, i + 1],
    );
  }
  for (const c of d.communes) {
    await q.query('INSERT INTO service_cible (service_id, territoire_id, commune_id) VALUES ($1, $2, $3)', [id, admin.territoire_id, c]);
  }
  await synchroniserFaq(q, admin.territoire_id, id);
  return { id };
}

// L’entrée de FAQ suit la fiche : active si publiée, désactivée sinon, texte à jour.
export async function synchroniserFaq(q, territoireId, id) {
  const { rows: [s] } = await q.query('SELECT * FROM service_territoire WHERE id = $1', [id]);
  const { rows: lieux } = await q.query('SELECT libelle FROM service_lieu WHERE service_id = $1 ORDER BY ordre', [id]);
  const { rows: [t] } = await q.query('SELECT nom FROM territoire WHERE id = $1', [territoireId]);
  const reponse = reponseFaq(s, lieux, t.nom);
  const active = s.statut === 'publiee';
  const { rowCount } = await q.query(
    'UPDATE faq_entree SET question = $2, motif = $3, reponse = $4, active = $5, maj_le = now() WHERE service_id = $1',
    [id, s.nom, motifFaq(s.nom), reponse, active],
  );
  if (!rowCount) {
    await q.query(
      `INSERT INTO faq_entree (territoire_id, commune_id, question, motif, reponse, priorite, source, active, service_id)
       VALUES ($1, NULL, $2, $3, $4, 80, 'service', $5, $6)`, [territoireId, s.nom, motifFaq(s.nom), reponse, active, id],
    );
  }
}
