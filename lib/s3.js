// Stockage objet compatible S3 (décision 0007, BT-05, T11) : URL présignées
// AWS Signature V4, sans dépendance. Adresses « par chemin »
// ({S3_ENDPOINT}/{S3_BUCKET}/{clé}) : acceptées par Scaleway, MinIO, OVH…
//
// Le serveur ne fait transiter AUCUN fichier : il présigne l’envoi (PUT) pour le
// navigateur, puis relit l’objet (HEAD, premiers octets) par des URL présignées.
import { createHash, createHmac } from 'node:crypto';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const hmac = (k, s) => createHmac('sha256', k).update(s).digest();
// RFC 3986 : tout est encodé sauf A-Z a-z 0-9 - _ . ~ ; « / » gardé dans le chemin.
const encoder = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encoderChemin = (c) => c.split('/').map(encoder).join('/');

// Présigne une requête. `en_tetes` : en-têtes que le client DOIT envoyer à
// l’identique (signés) — ex. content-type, x-amz-acl.
export function presigner({ methode, hote, chemin, region, cle, secret, expire = 300, date = new Date(), en_tetes = {}, protocole = 'https', query = {} }) {
  const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const jour = amzDate.slice(0, 8);
  const portee = `${jour}/${region}/s3/aws4_request`;
  const entetes = { host: hote, ...Object.fromEntries(Object.entries(en_tetes).map(([k, v]) => [k.toLowerCase(), String(v).trim()])) };
  const signes = Object.keys(entetes).sort();
  const requete = {
    ...query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${cle}/${portee}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expire),
    'X-Amz-SignedHeaders': signes.join(';'),
  };
  const canonQuery = Object.keys(requete).sort().map((k) => `${encoder(k)}=${encoder(requete[k])}`).join('&');
  const canonique = [
    methode, encoderChemin(chemin), canonQuery,
    signes.map((k) => `${k}:${entetes[k]}\n`).join(''), signes.join(';'), 'UNSIGNED-PAYLOAD',
  ].join('\n');
  const aSigner = ['AWS4-HMAC-SHA256', amzDate, portee, sha256(canonique)].join('\n');
  const kSign = ['s3', 'aws4_request'].reduce(hmac, hmac(hmac(`AWS4${secret}`, jour), region));
  const signature = createHmac('sha256', kSign).update(aSigner).digest('hex');
  return `${protocole}://${hote}${encoderChemin(chemin)}?${canonQuery}&X-Amz-Signature=${signature}`;
}

// Configuration depuis l’environnement ; null si incomplète (fichiers indisponibles).
export function configS3(env = process.env) {
  const { S3_ENDPOINT: endpoint, S3_REGION: region, S3_BUCKET: bucket, S3_ACCESS_KEY: cle, S3_SECRET_KEY: secret } = env;
  if (!endpoint || !region || !bucket || !cle || !secret) return null;
  return { endpoint, region, bucket, cle, secret };
}

// Règle CORS du bucket : le navigateur envoie les fichiers directement au
// stockage (PUT présigné) depuis les adresses de l’application ; sans elle, il
// refuse (« Failed to fetch »). Posée par l’application au démarrage.
export function regleCors(origines) {
  const o = origines.map((x) => `<AllowedOrigin>${x}</AllowedOrigin>`).join('');
  return `<CORSConfiguration><CORSRule>${o}<AllowedMethod>PUT</AllowedMethod><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod>`
    + '<AllowedHeader>content-type</AllowedHeader><AllowedHeader>x-amz-acl</AllowedHeader><MaxAgeSeconds>3000</MaxAgeSeconds></CORSRule></CORSConfiguration>';
}

// Origines autorisées : hôte de la plateforme (PLATFORM_ADMIN_HOST) et
// S3_CORS_ORIGINES (hôtes ou adresses séparés par des virgules), en https.
export function originesCors(env = process.env) {
  const brutes = [env.PLATFORM_ADMIN_HOST, ...(env.S3_CORS_ORIGINES ?? '').split(',')];
  const vues = new Set();
  for (const b of brutes) {
    const v = String(b ?? '').trim().toLowerCase().replace(/\/+$/, '');
    if (!v) continue;
    let u;
    try { u = new URL(/^https?:\/\//.test(v) ? v : `https://${v}`); } catch { continue; }
    if (u.pathname !== '/' || u.search || u.username) continue;
    vues.add(u.origin);
  }
  return [...vues];
}

export function creerStockage(config, { fetch: f = fetch } = {}) {
  const u = new URL(config.endpoint);
  const base = { hote: u.host, region: config.region, cle: config.cle, secret: config.secret, protocole: u.protocol.slice(0, -1) };
  const url = (methode, objet, options = {}) => presigner({ ...base, methode, chemin: `/${config.bucket}/${objet}`, ...options });
  return {
    // Envoi par le navigateur : 5 minutes, type et visibilité imposés par la signature.
    urlEnvoi(objet, { type, prive }) {
      const en_tetes = { 'content-type': type, 'x-amz-acl': prive ? 'private' : 'public-read' };
      return { url: url('PUT', objet, { en_tetes, expire: 300 }), en_tetes };
    },
    urlLecture: (objet, expire = 300) => url('GET', objet, { expire }),
    // Adresse publique (contenus publiés) : sans signature, refusée pour un objet privé.
    urlPublique: (objet) => `${base.protocole}://${base.hote}/${config.bucket}/${encoderChemin(objet)}`,
    async decrire(objet) {
      const r = await f(url('HEAD', objet, { expire: 60 }), { method: 'HEAD', signal: AbortSignal.timeout(15_000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`stockage : HEAD ${r.status}`);
      return { taille: Number(r.headers.get('content-length')), type: r.headers.get('content-type') };
    },
    // Lecture complète par le serveur (pièce jointe d’un e-mail, T25) : un
    // objet privé ne quitte le stockage que par ce chemin, jamais par un lien.
    async lire(objet, max = 10 * 1024 * 1024) {
      const r = await f(url('GET', objet, { expire: 60 }), { signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`stockage : GET ${r.status}`);
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length > max) throw new Error('stockage : objet trop volumineux');
      return b;
    },
    async debut(objet, n = 16) {
      const r = await f(url('GET', objet, { expire: 60 }), { headers: { range: `bytes=0-${n - 1}` }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(`stockage : GET ${r.status}`);
      return Buffer.from(await r.arrayBuffer()).subarray(0, n);
    },
    // Pose la règle CORS du bucket (remplace la précédente).
    async configurerCors(origines) {
      const corps = regleCors(origines);
      const md5 = createHash('md5').update(corps).digest('base64');
      const en_tetes = { 'content-md5': md5, 'content-type': 'application/xml' };
      const adresse = presigner({ ...base, methode: 'PUT', chemin: `/${config.bucket}`, query: { cors: '' }, en_tetes, expire: 60 });
      const r = await f(adresse, { method: 'PUT', headers: en_tetes, body: corps, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(`stockage : CORS ${r.status} ${(await r.text()).slice(0, 200)}`);
    },
    async supprimer(objet) {
      const r = await f(url('DELETE', objet, { expire: 60 }), { method: 'DELETE', signal: AbortSignal.timeout(15_000) });
      if (!r.ok && r.status !== 404) throw new Error(`stockage : DELETE ${r.status}`);
    },
  };
}
