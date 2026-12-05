// Point « ask » du proxy TLS (Caddy, certificats à la demande, T05).
// Caddy appelle GET /tls/autorise?domain=<hôte> avant de demander un certificat :
// 200 seulement si l’hôte est présent en base, 404 sinon. Sans ce garde-fou,
// n’importe quel nom pointé vers le serveur déclencherait une émission.
import { avantContexte } from '../db/contexte.js';

const HOTE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function routeTls(obtenirPool) {
  return async (req, res, next) => {
    try {
      const hote = String(req.query.domain ?? '').toLowerCase();
      if (!HOTE.test(hote)) return res.status(404).end();
      const connu = await avantContexte(obtenirPool(), (q) => q.query('SELECT app.domaine_connu($1) AS connu', [hote])
        .then((r) => r.rows[0].connu));
      res.status(connu ? 200 : 404).end();
    } catch (e) {
      next(e);
    }
  };
}
