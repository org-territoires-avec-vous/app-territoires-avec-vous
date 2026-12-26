// Fichiers d’une commune (BT-05, décision 0007, T11).
//
// 1. demanderEnvoi : le serveur choisit la clé (t/{siren}/c/{insee}/{usage}/{uuid}.{ext})
//    et présigne un PUT de 5 minutes dont le type et la visibilité sont signés.
// 2. Le navigateur compresse (public/compression.js) puis envoie directement.
// 3. verifierEnvoi : le serveur RELIT l’objet (taille, type, premiers octets) ;
//    trop gros, type refusé ou contenu qui ne correspond pas ⇒ objet supprimé.
// Seul un objet vérifié devient une ligne `media`. Photos de signalement :
// privées, lisibles par URL présignée seulement.
import { randomUUID } from 'node:crypto';

const Mo = 1024 * 1024;
const commence = (octets, ...signature) => signature.every((b, i) => b === null || octets[i] === b);

export const TYPES = {
  'image/jpeg': { ext: 'jpg', max: 2 * Mo, magie: (o) => commence(o, 0xff, 0xd8, 0xff) },
  'image/png': { ext: 'png', max: 2 * Mo, magie: (o) => commence(o, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) },
  'image/webp': { ext: 'webp', max: 2 * Mo, magie: (o) => o.subarray(0, 4).toString('latin1') === 'RIFF' && o.subarray(8, 12).toString('latin1') === 'WEBP' },
  'application/pdf': { ext: 'pdf', max: 10 * Mo, magie: (o) => o.subarray(0, 5).toString('latin1') === '%PDF-' },
  // Vidéo courte d’une actualité (décision 0041) : MP4 (boîte « ftyp »), envoyée telle quelle.
  'video/mp4': { ext: 'mp4', max: 50 * Mo, magie: (o) => o.subarray(4, 8).toString('latin1') === 'ftyp' },
};
const IMAGES = ['image/jpeg', 'image/png', 'image/webp'];
export const USAGES = {
  publication: { prive: false, types: IMAGES },
  document: { prive: false, types: [...IMAGES, 'application/pdf'] },
  signalement: { prive: true, types: IMAGES },
  // Capture jointe à une anomalie (T19) : privée, lue par le super-admin.
  anomalie: { prive: true, types: IMAGES },
  // Logo, photo d’accueil, personnage (T09) : publics, servis dans la PWA.
  identite: { prive: false, types: IMAGES },
  video: { prive: false, types: ['video/mp4'] },
  // Portraits des élus (T32, décision 0070) : publics, publiés avec l’accord de l’élu.
  conseil: { prive: false, types: IMAGES },
  // Photo d’un objet trouvé (décision 0091) : publique tant que l’objet attend.
  objet: { prive: false, types: IMAGES },
};
const EXT = Object.fromEntries(Object.entries(TYPES).map(([t, d]) => [d.ext, t]));
const UUID_CLE = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';

export class RefusFichier extends Error {
  constructor(message, statut = 400) { super(message); this.statut = statut; }
}

// Préfixe des clés de la commune (lu sous la RLS de l’appelant).
export async function prefixeCommune(q, communeId) {
  const { rows: [r] } = await q.query(
    'SELECT t.siren, c.code_insee FROM commune c JOIN territoire t ON t.id = c.territoire_id WHERE c.id = $1', [communeId],
  );
  return r ? `t/${r.siren}/c/${r.code_insee}/` : null;
}

// Préfixe des fichiers de l’intercommunalité (photos et vidéo de ses
// actualités) : sans commune, jamais sous le préfixe d’une commune.
export async function prefixeTerritoire(q, territoireId) {
  const { rows: [r] } = await q.query('SELECT siren FROM territoire WHERE id = $1', [territoireId]);
  return r ? `t/${r.siren}/territoire/` : null;
}
// Ce que l’intercommunalité peut envoyer : les médias d’une actualité.
export const USAGES_TERRITOIRE = ['publication', 'video'];

export function demanderEnvoi(stockage, prefixe, { usage, type, taille }) {
  const u = USAGES[usage];
  if (!u) throw new RefusFichier(`usage inconnu (${Object.keys(USAGES).join(', ')})`);
  if (!u.types.includes(type)) throw new RefusFichier(`type refusé pour « ${usage} » (${u.types.join(', ')})`, 415);
  if (!Number.isInteger(taille) || taille <= 0) throw new RefusFichier('taille attendue (octets)');
  if (taille > TYPES[type].max) throw new RefusFichier(`fichier trop lourd (maximum ${TYPES[type].max / Mo} Mo)`, 413);
  const cle = `${prefixe}${usage}/${randomUUID()}.${TYPES[type].ext}`;
  return { cle, ...stockage.urlEnvoi(cle, { type, prive: u.prive }), expire_dans: 300, max: TYPES[type].max };
}

// Relit l’objet envoyé. Refus ⇒ objet supprimé, puis RefusFichier.
export async function verifierEnvoi(stockage, prefixe, cle) {
  const m = new RegExp(`^${prefixe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(${Object.keys(USAGES).join('|')})/${UUID_CLE}\\.(${Object.keys(EXT).join('|')})$`).exec(String(cle));
  if (!m) throw new RefusFichier('clé inconnue', 404);
  const [, usage, ext] = m;
  const type = EXT[ext];
  const objet = await stockage.decrire(cle);
  if (!objet) throw new RefusFichier('fichier non reçu', 404);
  const refus = async (motif, statut) => {
    await stockage.supprimer(cle);
    throw new RefusFichier(motif, statut);
  };
  if (!USAGES[usage].types.includes(type)) await refus('type refusé', 415);
  if (!(objet.taille > 0) || objet.taille > TYPES[type].max) await refus(`fichier trop lourd (maximum ${TYPES[type].max / Mo} Mo)`, 413);
  if (objet.type !== type) await refus('type déclaré incohérent', 415);
  if (!TYPES[type].magie(await stockage.debut(cle))) await refus('contenu qui ne correspond pas au type', 415);
  return { usage, type, taille: objet.taille, prive: USAGES[usage].prive };
}
