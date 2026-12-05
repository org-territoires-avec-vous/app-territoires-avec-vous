// Coquille, manifest et service worker d’une commune (T05, BF-21).
//
// La commune vient de l’adresse (lib/resolution.js) ; ses données, d’une lecture
// en contexte « public » de cette commune (la RLS ne laisse voir qu’elle).
// Rien d’inventé : sans identité saisie, le nom est « [Commune] Avec Toi » et
// la couleur est absente du manifest (pas de couleur par défaut).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withContext } from '../db/contexte.js';
import { Router } from 'express';

const RACINE = join(import.meta.dirname, '..');
const COQUILLE = readFileSync(join(RACINE, 'gabarits', 'coquille.html'), 'utf8');
const STATIQUES = {
  'coquille.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'coquille.js')) },
  'compression.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'compression.js')) },
  'sw.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'sw.js')) },
  'icone.svg': { type: 'image/svg+xml', corps: readFileSync(join(RACINE, 'public', 'icone.svg')) },
};
const MESSAGES = JSON.parse(readFileSync(join(RACINE, 'i18n', 'fr.json'), 'utf8'));

const echapper = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const COULEUR = /^#[0-9a-f]{6}$/i;

export function introuvable(res) {
  res.status(404).type('text/plain; charset=utf-8').send(MESSAGES.erreur.adresse_inconnue);
}

async function lireCommune(pool, a) {
  return withContext(pool, { role: 'public', territoire: a.territoire_id, commune: a.commune_id }, async (q) => {
    const { rows } = await q.query(
      `SELECT c.nom, i.nom_app, i.nom_court, p.jetons
         FROM commune c
         LEFT JOIN commune_identite i ON i.commune_id = c.id
         LEFT JOIN palette_couleur p ON p.code = i.palette
        WHERE c.id = $1`,
      [a.commune_id],
    );
    return rows[0] ?? null;
  });
}

function identite(c) {
  const principale = c.jetons?.principale;
  const fond = c.jetons?.fond;
  return {
    nom: c.nom_app ?? `${c.nom} Avec Toi`,
    nomCourt: c.nom_court ?? c.nom,
    couleur: COULEUR.test(principale ?? '') ? principale : null,
    fond: COULEUR.test(fond ?? '') ? fond : null,
  };
}

export function manifest(c, base) {
  const id = identite(c);
  return {
    id: base,
    name: id.nom,
    short_name: id.nomCourt,
    lang: 'fr',
    start_url: base,
    scope: base,
    display: 'standalone',
    icons: [{ src: `${base}icone.svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    ...(id.couleur && { theme_color: id.couleur }),
    ...(id.fond && { background_color: id.fond }),
  };
}

export function coquille(c, base) {
  const id = identite(c);
  return COQUILLE
    .replaceAll('{{nom_app}}', echapper(id.nom))
    .replaceAll('{{commune}}', echapper(c.nom))
    .replaceAll('{{base}}', echapper(base))
    .replace('{{meta_couleur}}', id.couleur ? `<meta name="theme-color" content="${id.couleur}">` : '');
}

// Routes de la commune, relatives à son adresse (lib/adresse.js a retiré le chemin).
export function routesCommune(obtenirPool) {
  const router = Router();
  router.get(['/', '/manifest.webmanifest'], async (req, res, next) => {
    try {
      const a = req.adresse;
      if (!a?.commune_id) return introuvable(res);
      const c = await lireCommune(obtenirPool(), a);
      if (!c) return introuvable(res);
      if (req.path === '/manifest.webmanifest') {
        return res.type('application/manifest+json').send(JSON.stringify(manifest(c, a.base)));
      }
      res.type('text/html; charset=utf-8').send(coquille(c, a.base));
    } catch (e) {
      next(e);
    }
  });
  for (const [nom, f] of Object.entries(STATIQUES)) {
    router.get(`/${nom}`, (req, res) => {
      if (!req.adresse?.commune_id) return introuvable(res);
      res.type(f.type);
      if (nom === 'sw.js') res.set('Cache-Control', 'no-cache');
      res.send(f.corps);
    });
  }
  return router;
}
