// En-têtes de sécurité HTTP (décision 0078), posés sur toutes les réponses.
//
// • Content-Security-Policy : scripts du site seulement. Les deux scripts en
//   ligne des gabarits (préférences appliquées avant l’affichage) sont admis par
//   leur EMPREINTE, calculée ici au démarrage sur le gabarit lui-même : le
//   modifier ne casse rien, et aucun script injecté n’a la même empreinte. Les
//   styles en ligne restent admis (attributs `style` et blocs `<style>` des
//   gabarits, comme MAT) : un style ne s’exécute pas.
// • Hôtes externes : ceux que le NAVIGATEUR contacte, et eux seuls — tuiles et
//   données de l’IGN (Géoplateforme, API Carto), bâti d’OpenStreetMap (carte 3D),
//   et le stockage S3 (photos, vidéos, envoi direct présigné). Tout le reste
//   (météo, Mistral, Sirene…) passe par le serveur.
// • frame-ancestors 'none' : l’application ne s’affiche dans le cadre d’aucun
//   autre site (détournement de clic).
// • Strict-Transport-Security : seulement sur une requête reçue en HTTPS
//   (derrière le proxy, TRUST_PROXY le dit). Sans includeSubDomains : le domaine
//   appartient à la commune, pas à nous.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const GABARITS = ['coquille.html', 'information.html', 'page.html'];

export const HOTES_NAVIGATEUR = {
  img: ['https://data.geopf.fr'],
  connect: ['https://data.geopf.fr', 'https://apicarto.ign.fr', 'https://overpass-api.de'],
};

// Empreintes des scripts en ligne exécutables (sans src, sans type de données).
export function empreintesScripts(html) {
  const empreintes = [];
  for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script\s*>/gi)) {
    const attributs = m[1] ?? '';
    if (/\bsrc\s*=/i.test(attributs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attributs)?.[1]?.toLowerCase();
    if (type && type !== 'module' && type !== 'text/javascript') continue; // JSON : jamais exécuté
    empreintes.push(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`);
  }
  return empreintes;
}

function origineS3(env) {
  try { return env.S3_ENDPOINT ? new URL(env.S3_ENDPOINT).origin : null; } catch { return null; }
}

// Origine du stockage réellement utilisé (photos, vidéos, envoi présigné) : lue
// sur le stockage lui-même, pas recopiée d’une variable — un stockage injecté
// (tests, autre fournisseur) a la sienne.
export function origineStockage(stockage) {
  try { return stockage ? new URL(stockage.urlPublique('x')).origin : null; } catch { return null; }
}

export function politiqueContenu({ env = process.env, stockage, gabarits = GABARITS.map((g) => readFileSync(join(RACINE, 'gabarits', g), 'utf8')) } = {}) {
  const scripts = [...new Set(gabarits.flatMap(empreintesScripts))];
  const s3 = stockage === undefined ? origineS3(env) : origineStockage(stockage);
  const avecS3 = (liste) => (s3 ? [...liste, s3] : liste);
  return [
    "default-src 'self'",
    `script-src 'self' ${scripts.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    `img-src ${["'self'", 'data:', 'blob:', ...avecS3(HOTES_NAVIGATEUR.img)].join(' ')}`,
    `media-src ${["'self'", 'blob:', ...avecS3([])].join(' ')}`,
    `connect-src ${["'self'", ...avecS3(HOTES_NAVIGATEUR.connect)].join(' ')}`,
    "font-src 'self'",
    // MapLibre lance ses workers depuis une adresse blob: ; child-src pour les Safari anciens.
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function entetesSecurite(options = {}) {
  const csp = politiqueContenu(options);
  return (req, res, next) => {
    res.set({
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      // Position (« Autour de moi », signalement) et appareil photo (signalement) : ce site seulement.
      'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=(), payment=(), usb=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  };
}
