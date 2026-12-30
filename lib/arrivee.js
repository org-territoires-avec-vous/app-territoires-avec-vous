// Formulaire d’arrivée (BF-61, BF-62 ; T20, décision 0030).
//
// Neuf étapes, dans l’ordre du formulaire. Une étape obligatoire ne se valide
// que si sa condition est remplie en base (lue à l’instant, jamais supposée) ;
// une étape facultative se valide sur déclaration. Chaque validation est
// enregistrée : le parcours reprend où il s’est arrêté. La commune ne passe
// « active » que toutes les étapes obligatoires validées ET encore remplies.
import qrcode from 'qrcode-generator';
import { contratCourant, etatContrat } from './contrat.js';
import { chargerReglages, repartir } from './notifications.js';

export const ETAPES = [
  // Proposée seulement si l’exploitant est désigné (décision 0095).
  { code: 'contrat', libelle: 'Contrat de sous-traitance (données personnelles)', obligatoire: true },
  { code: 'identite', libelle: 'Identité : nom de l’application, couleur, logo et photo', obligatoire: true },
  { code: 'adresse', libelle: 'Adresse de l’application', obligatoire: true },
  { code: 'admins', libelle: 'Deux administrateurs de la commune', obligatoire: true },
  { code: 'fiche', libelle: 'Vérification de la fiche préremplie (mairie, horaires, élus, urbanisme)', obligatoire: true },
  { code: 'salles_services', libelle: 'Salles et services', obligatoire: false },
  { code: 'documents', libelle: 'Documents', obligatoire: false },
  { code: 'faq', libelle: 'Dix questions fréquentes pour MEL', obligatoire: false },
  { code: 'signalements', libelle: 'Catégories de signalement et destinataires', obligatoire: true },
  { code: 'tuiles', libelle: 'Tuiles externes de l’accueil', obligatoire: false },
];
const etapesEnVigueur = () => (contratCourant() ? ETAPES : ETAPES.filter((e) => e.code !== 'contrat'));
export const ADMINS_MIN = 2;
export const FAQ_MAX = 10;

// Calendrier type (BF-62), en jours de calendrier autour du lancement (J0).
export const JALONS = [
  { jalon: 'J-30', jours: -30, libelle: 'Réunion de lancement (30 minutes)' },
  { jalon: 'J-15', jours: -15, libelle: 'Formulaire d’arrivée complété et vérifié' },
  { jalon: 'J-7', jours: -7, libelle: 'Formation des administrateurs (1 heure) et recette' },
  { jalon: 'J0', jours: 0, libelle: 'Lancement auprès des habitants : QR code, article, affiche' },
  { jalon: 'J+30', jours: 30, libelle: 'Bilan' },
];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Dates de calendrier, jamais des durées (leçon ADR-0031 de MAT) : arithmétique
// sur la date seule, en UTC, sans heure qui ferait glisser un jour.
export function calendrier(lancement) {
  if (!lancement) return null;
  const j0 = Date.UTC(...lancement.split('-').map((x, i) => Number(x) - (i === 1 ? 1 : 0)));
  return JALONS.map((j) => ({ jalon: j.jalon, libelle: j.libelle, date: new Date(j0 + j.jours * 86_400_000).toISOString().slice(0, 10) }));
}

export function lireLancement(v) {
  if (v === null) return { date: null };
  if (typeof v !== 'string' || !DATE.test(v)) return { erreur: 'date de lancement : AAAA-MM-JJ' };
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return { erreur: 'date de lancement invalide' };
  return { date: v };
}

export function lireFaq(liste) {
  if (!Array.isArray(liste) || liste.length > FAQ_MAX) return { erreur: `0 à ${FAQ_MAX} questions attendues` };
  const entrees = [];
  for (const e of liste) {
    const question = typeof e?.question === 'string' ? e.question.trim() : '';
    const reponse = typeof e?.reponse === 'string' ? e.reponse.trim() : '';
    if (!question || question.length > 300 || !reponse || reponse.length > 2000) return { erreur: 'question (300) et réponse (2000) attendues' };
    entrees.push({ question, reponse });
  }
  return { entrees };
}

// Conditions des étapes obligatoires, lues en base dans le contexte de la commune.
async function conditions(q, communeId) {
  const un = async (sql) => (await q.query(sql, [communeId])).rows[0];
  const identite = await un('SELECT count(*)::int AS n FROM commune_identite WHERE commune_id = $1');
  const adresse = await un('SELECT count(*)::int AS n FROM domaine WHERE commune_id = $1');
  const admins = await un(`SELECT count(DISTINCT r.utilisateur_id)::int AS n FROM role_attribution r WHERE r.commune_id = $1 AND r.role = 'admin_commune'`);
  const fiche = await un(`SELECT count(*)::int AS n,
                                 count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jsonb_each(f.provenance) p WHERE p.value->>'etat' = 'a_verifier'))::int AS a_verifier
                            FROM commune_fiche f WHERE f.commune_id = $1`);
  // Un destinataire, ou la mairie à défaut : la même répartition que les e-mails (décision 0090).
  const reglages = await chargerReglages(q, communeId);
  const actives = reglages.categories.filter((c) => c.actif);
  const perdues = actives.filter((c) => !repartir(reglages, 'signalements', c.id).length);
  const contrat = await etatContrat(q, communeId);
  const faq = await un(`SELECT count(*)::int AS n FROM faq_entree WHERE commune_id = $1 AND active`);
  return {
    contrat: !contrat || contrat.acceptation ? null : 'contrat non accepté par le maire ou une personne habilitée',
    identite: identite.n > 0 ? null : 'identité de la commune non enregistrée',
    adresse: adresse.n > 0 ? null : 'aucune adresse rattachée à la commune',
    admins: admins.n >= ADMINS_MIN ? null : `${admins.n} administrateur(s) sur ${ADMINS_MIN}`,
    fiche: !fiche.n ? 'fiche non préremplie' : fiche.a_verifier ? 'des champs de la fiche restent « à vérifier »' : null,
    signalements: !actives.length ? 'aucune catégorie de signalement active'
      : perdues.length ? `aucun e-mail ne part pour : ${perdues.map((c) => c.libelle).join(', ')} (ajoutez un destinataire, ou l’e-mail de la mairie dans sa fiche)` : null,
    faq_nombre: faq.n,
  };
}

// État du parcours : étapes (faite, condition), prochaine étape, calendrier.
export async function etat(q, communeId) {
  const { rows: [c] } = await q.query('SELECT statut FROM commune WHERE id = $1', [communeId]);
  if (!c) return null;
  const faites = new Map((await q.query('SELECT etape, faite_le FROM arrivee_etape WHERE commune_id = $1', [communeId])).rows.map((r) => [r.etape, r.faite_le]));
  const { rows: [a] } = await q.query(`SELECT to_char(lancement_le, 'YYYY-MM-DD') AS lancement, terminee_le FROM commune_arrivee WHERE commune_id = $1`, [communeId]);
  const cond = await conditions(q, communeId);
  const etapes = etapesEnVigueur().map((e) => ({
    ...e,
    faite_le: faites.get(e.code) ?? null,
    manque: e.obligatoire ? cond[e.code] : null,
    ...(e.code === 'faq' && { nombre: cond.faq_nombre, attendu: FAQ_MAX }),
  }));
  const restantes = etapes.filter((e) => e.obligatoire && (!e.faite_le || e.manque)).map((e) => e.code);
  return {
    statut: c.statut,
    etapes,
    prochaine: etapes.find((e) => !e.faite_le)?.code ?? null,
    obligatoires_restantes: restantes,
    peut_terminer: c.statut === 'en_arrivee' && restantes.length === 0,
    lancement: a?.lancement ?? null,
    terminee_le: a?.terminee_le ?? null,
    calendrier: calendrier(a?.lancement ?? null),
  };
}

// Valide une étape : refus (409) si sa condition n’est pas remplie.
export async function validerEtape(q, admin, code) {
  const e = etapesEnVigueur().find((x) => x.code === code);
  if (!e) return { statut: 400, corps: { erreur: 'étape inconnue', permis: etapesEnVigueur().map((x) => x.code) } };
  if (e.obligatoire) {
    const manque = (await conditions(q, admin.commune_id))[code];
    if (manque) return { statut: 409, corps: { erreur: manque } };
  }
  await q.query(
    `INSERT INTO arrivee_etape (commune_id, territoire_id, etape, par) VALUES ($1, $2, $3, $4)
     ON CONFLICT (commune_id, etape) DO UPDATE SET faite_le = now(), par = EXCLUDED.par`,
    [admin.commune_id, admin.territoire_id, code, admin.utilisateur_id],
  );
  return { statut: 200, corps: { etape: code, faite: true } };
}

export async function terminer(q, admin) {
  const s = await etat(q, admin.commune_id);
  if (s.statut !== 'en_arrivee') return { statut: 409, corps: { erreur: `commune ${s.statut}, pas en arrivée` } };
  if (s.obligatoires_restantes.length) return { statut: 409, corps: { erreur: 'étapes obligatoires à faire', etapes: s.obligatoires_restantes } };
  const { rows: [r] } = await q.query('SELECT app.terminer_arrivee() AS ok');
  if (!r.ok) return { statut: 409, corps: { erreur: 'activation impossible' } };
  await q.query(
    `INSERT INTO commune_arrivee (commune_id, territoire_id, terminee_le) VALUES ($1, $2, now())
     ON CONFLICT (commune_id) DO UPDATE SET terminee_le = now()`, [admin.commune_id, admin.territoire_id],
  );
  return { statut: 200, corps: { statut: 'active' } };
}

// Kit de lancement (BF-62, J0) : QR code de l’adresse, affiche à imprimer,
// article pour le bulletin. Rien d’inventé : sans date de lancement, l’article
// n’en donne pas ; sans adresse, pas de kit.
const echapper = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dateLongue = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

export function qrSvg(texte) {
  const qr = qrcode(0, 'M');
  qr.addData(texte);
  qr.make();
  const n = qr.getModuleCount(); const marge = 4; const taille = n + 2 * marge;
  let chemin = '';
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) if (qr.isDark(y, x)) chemin += `M${x + marge} ${y + marge}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${taille} ${taille}" role="img" aria-label="QR code de l’adresse ${echapper(texte)}" shape-rendering="crispEdges">`
    + `<rect width="${taille}" height="${taille}" fill="#ffffff"/><path fill="#000000" d="${chemin}"/></svg>`;
}

export async function kit(q, communeId) {
  const { rows: [c] } = await q.query(
    `SELECT c.nom, i.nom_app, to_char(a.lancement_le, 'YYYY-MM-DD') AS lancement
       FROM commune c LEFT JOIN commune_identite i ON i.commune_id = c.id LEFT JOIN commune_arrivee a ON a.commune_id = c.id
      WHERE c.id = $1`, [communeId],
  );
  if (!c) return null;
  const { rows: [d] } = await q.query(
    `SELECT hote, chemin FROM domaine WHERE commune_id = $1 ORDER BY (type = 'propre') DESC, cree_le LIMIT 1`, [communeId],
  );
  if (!d) return { erreur: 'la commune n’a pas encore d’adresse' };
  const adresse = `https://${d.hote}${d.chemin}`;
  const nomApp = c.nom_app ?? `${c.nom} Avec Toi`;
  const qr = qrSvg(adresse);
  const quand = c.lancement ? `Depuis le ${dateLongue(c.lancement)}, ` : '';
  const article = [
    `${nomApp} : l’application de la commune`,
    '',
    `${quand}la commune de ${c.nom} a son application : actualités, agenda, horaires de la mairie, signalement d’un problème sur la voie publique, questions à MEL, météo et alertes, déchetteries.`,
    '',
    `Elle est gratuite, sans compte et sans publicité. Pour l’installer, ouvrez ${adresse} sur votre téléphone (ou scannez le QR code de l’affiche en mairie), puis choisissez « Ajouter à l’écran d’accueil ».`,
    '',
    'Une question ? La mairie est à votre disposition.',
  ].join('\n');
  const affiche = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${echapper(nomApp)}</title>
<style>@page { size: A4; margin: 2cm; } body { font-family: system-ui, sans-serif; font-size: 1.25rem; color: #1a1a1a; background: #ffffff; text-align: center; }
h1 { font-size: 2.5rem; } svg { width: 12cm; height: 12cm; } .adresse { font-size: 1.5rem; font-weight: 700; overflow-wrap: anywhere; }</style></head>
<body><h1>${echapper(nomApp)}</h1><p>L’application de la commune de ${echapper(c.nom)}</p>${qr}<p class="adresse">${echapper(adresse)}</p>
<p>Actualités, agenda, mairie, signalements, questions à MEL. Gratuite, sans compte.</p></body></html>`;
  return { adresse, nom_app: nomApp, lancement: c.lancement, qr_svg: qr, affiche_html: affiche, article };
}
