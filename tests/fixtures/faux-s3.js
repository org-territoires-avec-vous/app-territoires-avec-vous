// Faux stockage S3 pour les tests (aucun service externe) : objets en mémoire,
// URL présignées EXIGÉES et vérifiées (signature recalculée, expiration,
// en-têtes signés envoyés à l’identique), ACL « private » / « public-read ».
// La signature elle-même est ancrée sur le vecteur officiel AWS (tests/s3.test.js).
import { createServer } from 'node:http';
import { presigner } from '../../lib/s3.js';

export const IDENTIFIANTS = { region: 'fr-par', cle: 'essai-cle', secret: 'essai-pas-un-secret', bucket: 'essai' };

export function demarrerFauxS3() {
  const objets = new Map();
  const serveur = createServer((req, res) => {
    const u = new URL(req.url, `http://${req.headers.host}`);
    const fin = (statut, corps = '', entetes = {}) => { res.writeHead(statut, entetes); res.end(corps); };
    const prefixe = `/${IDENTIFIANTS.bucket}/`;
    if (!u.pathname.startsWith(prefixe)) return fin(404);
    const cle = decodeURIComponent(u.pathname.slice(prefixe.length));
    const q = u.searchParams;

    if (!q.has('X-Amz-Signature')) {
      // Accès direct, sans signature : seulement un objet public, en lecture.
      const o = objets.get(cle);
      if (req.method === 'GET' && o?.acl === 'public-read') return fin(200, o.corps, { 'content-type': o.type });
      return fin(403, 'AccessDenied');
    }
    const date = q.get('X-Amz-Date');
    const quand = new Date(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${date.slice(9, 11)}:${date.slice(11, 13)}:${date.slice(13, 15)}Z`);
    const expire = Number(q.get('X-Amz-Expires'));
    if (Date.now() > quand.getTime() + expire * 1000) return fin(403, 'Request has expired');
    const signes = q.get('X-Amz-SignedHeaders').split(';');
    const en_tetes = Object.fromEntries(signes.filter((h) => h !== 'host').map((h) => [h, req.headers[h] ?? '']));
    const attendue = presigner({
      methode: req.method, hote: req.headers.host, chemin: u.pathname.replace(/%2F/gi, '/'), region: IDENTIFIANTS.region,
      cle: IDENTIFIANTS.cle, secret: IDENTIFIANTS.secret, expire, date: quand, en_tetes, protocole: 'http',
    });
    if (new URL(attendue).searchParams.get('X-Amz-Signature') !== q.get('X-Amz-Signature')) return fin(403, 'SignatureDoesNotMatch');

    const o = objets.get(cle);
    if (req.method === 'PUT') {
      const morceaux = [];
      req.on('data', (m) => morceaux.push(m));
      req.on('end', () => {
        objets.set(cle, { corps: Buffer.concat(morceaux), type: req.headers['content-type'] ?? 'application/octet-stream', acl: req.headers['x-amz-acl'] ?? 'private' });
        fin(200);
      });
      return undefined;
    }
    if (req.method === 'DELETE') { objets.delete(cle); return fin(204); }
    if (!o) return fin(404);
    if (req.method === 'HEAD') return fin(200, '', { 'content-length': o.corps.length, 'content-type': o.type });
    if (req.method === 'GET') {
      const plage = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
      if (plage) return fin(206, o.corps.subarray(Number(plage[1]), Number(plage[2]) + 1), { 'content-type': o.type });
      return fin(200, o.corps, { 'content-type': o.type });
    }
    return fin(405);
  });
  return new Promise((resolve) => serveur.listen(0, '127.0.0.1', () => {
    const endpoint = `http://127.0.0.1:${serveur.address().port}`;
    resolve({ serveur, objets, config: { endpoint, ...IDENTIFIANTS }, fermer: () => new Promise((r) => { serveur.closeAllConnections(); serveur.close(r); }) });
  }));
}
