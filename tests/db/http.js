// Requête HTTP avec un en-tête Host choisi (fetch l’interdit).
import { request } from 'node:http';

export function appeler(port, { hote, chemin = '/', methode = 'GET', entetes = {} }) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: chemin, method: methode, headers: { ...entetes, host: hote } }, (res) => {
      const morceaux = [];
      res.on('data', (m) => morceaux.push(m));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, corps: Buffer.concat(morceaux).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}
