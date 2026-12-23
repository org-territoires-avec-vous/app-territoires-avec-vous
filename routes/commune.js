// Coquille, manifest et service worker d’une commune (T05, BF-21).
//
// La commune vient de l’adresse (lib/resolution.js) ; ses données, d’une lecture
// en contexte « public » de cette commune (la RLS ne laisse voir qu’elle).
// Rien d’inventé : sans identité saisie, le nom est « [Commune] Avec Toi » et
// la couleur est absente du manifest (pas de couleur par défaut).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withContext } from '../db/contexte.js';
import { Router } from 'express';
import { grille } from '../lib/accueil.js';
import { PAGES, P, PICTOS_PIED, bureauEnteteHtml, bureauHtml, contenuPage, grilleHtml, guideArriveeHtml, mairieHtml, piedHtml, urgencesHtml } from '../lib/pages.js';

import { UUID } from '../lib/acces.js';
import { badgePng } from '../lib/badge.js';
const RACINE = join(import.meta.dirname, '..');
const COQUILLE = readFileSync(join(RACINE, 'gabarits', 'coquille.html'), 'utf8');
const INFORMATION = readFileSync(join(RACINE, 'gabarits', 'information.html'), 'utf8');
const BADGES = new Map();
const ICONE_GENERIQUE = readFileSync(join(RACINE, 'public', 'icone-512.png'));
const STATIQUES = {
  'coquille.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'coquille.js')) },
  'essentiel.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'essentiel.js')) },
  'compression.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'compression.js')) },
  'sw.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'sw.js')) },
  'icone.svg': { type: 'image/svg+xml', corps: readFileSync(join(RACINE, 'public', 'icone.svg')) },
  // Vignette de l’auteur (encart des mentions légales), recopiée de MAT (img/trombi/…-vignette.webp, 360 px).
  'auteur.webp': { type: 'image/webp', corps: readFileSync(join(RACINE, 'public', 'auteur.webp')) },

  // Leaflet 1.9.4 (licence BSD-2, public/vendor/leaflet/LICENSE), auto-hébergé : carte des signalements.
  'vendor/leaflet/leaflet.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'vendor', 'leaflet', 'leaflet.js')) },
  'vendor/leaflet/leaflet.css': { type: 'text/css; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'vendor', 'leaflet', 'leaflet.css')) },
  'carte-signalements.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'carte-signalements.js')) },
  // Fenêtre météo reprise de MAT (licence MIT), décision 0043.
  'meteo-mat.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'meteo-mat.js')) },
  'meteo-mat.css': { type: 'text/css; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'meteo-mat.css')) },
  // « Mon village en 3D » repris de MAT (licence MIT), décision 0049 ; MapLibre GL JS 5.24.0
  // (licence BSD-3, public/vendor/maplibre/LICENSE), auto-hébergé comme dans MAT.
  'carte3d.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'carte3d.js')) },
  'carte3d.css': { type: 'text/css; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'carte3d.css')) },
  'vendor/maplibre/maplibre-gl.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'vendor', 'maplibre', 'maplibre-gl.js')) },
  'vendor/maplibre/maplibre-gl.css': { type: 'text/css; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'vendor', 'maplibre', 'maplibre-gl.css')) },
  'fete-du-jour.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'fete-du-jour.js')) },
  'carburants.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'carburants.js')) },
  'transports.js': { type: 'text/javascript; charset=utf-8', corps: readFileSync(join(RACINE, 'public', 'transports.js')) },
  // Nunito (police variable, licence SIL OFL), auto-hébergée comme dans MAT : aucune requête vers un tiers.
  'polices/nunito-latin.woff2': { type: 'font/woff2', corps: readFileSync(join(RACINE, 'public', 'polices', 'nunito-variable-latin.woff2')) },
  'polices/grapenuts-latin.woff2': { type: 'font/woff2', corps: readFileSync(join(RACINE, 'public', 'polices', 'grapenuts-400-latin.woff2')) },
  'polices/grapenuts-latin-ext.woff2': { type: 'font/woff2', corps: readFileSync(join(RACINE, 'public', 'polices', 'grapenuts-400-latin-ext.woff2')) },
  'polices/nunito-latin-ext.woff2': { type: 'font/woff2', corps: readFileSync(join(RACINE, 'public', 'polices', 'nunito-variable-latin-ext.woff2')) },
};
// Fichiers versionnés par leur contenu (décision 0084) : `nom?v=<empreinte>`
// se garde un an dans le téléphone (immutable) ; une seconde ouverture ne
// redemande plus rien au serveur, comme MAT (?v= + service worker) mais sans
// numéro à incrémenter à la main. Les références (gabarit, `import` et chemins
// entre fichiers) sont réécrites au démarrage ; l’empreinte d’un fichier porte
// sur son corps RÉÉCRIT, donc change quand un fichier qu’il cite change.
// ⛔ sw.js garde une adresse fixe : un service worker ne se renomme pas.
const VERSIONNES = Object.keys(STATIQUES).filter((n) => n !== 'sw.js');
const ORIGINAUX = Object.fromEntries(VERSIONNES.map((n) => [n, STATIQUES[n].corps]));
const echapperRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NOMS_RE = VERSIONNES.map(echapperRe).sort((a, b) => b.length - a.length).join('|');
// Dans un script : '<nom>', './<nom>' (guillemets simples ou doubles) et `${…}<nom>` (fin de gabarit de chaîne).
const REF_JS = new RegExp(`(['"](?:\\./)?|\\})(${NOMS_RE})(?=['"\`])`, 'g');
export const VERSIONS = {};
function reecrireJs(texte) {
  return texte.replace(REF_JS, (tout, avant, nom) => (VERSIONS[nom] ? `${avant}${nom}?v=${VERSIONS[nom]}` : tout));
}
// Point fixe : les citations forment un graphe sans cycle de quelques fichiers.
for (let tour = 0; tour < 10; tour += 1) {
  let change = false;
  for (const nom of VERSIONNES) {
    const corps = STATIQUES[nom].type.startsWith('text/javascript') ? Buffer.from(reecrireJs(ORIGINAUX[nom].toString('utf8'))) : ORIGINAUX[nom];
    const v = createHash('sha256').update(corps).digest('hex').slice(0, 12);
    STATIQUES[nom] = { ...STATIQUES[nom], corps, v };
    if (VERSIONS[nom] !== v) { VERSIONS[nom] = v; change = true; }
  }
  if (!change) break;
}
const versionnerGabarit = (g) => g.replace(new RegExp(`\\{\\{base\\}\\}(${NOMS_RE})(?=["')\\s>])`, 'g'), (_t, nom) => `{{base}}${nom}?v=${VERSIONS[nom]}`);
const COQUILLE_VERSIONNEE = versionnerGabarit(COQUILLE);
const INFORMATION_VERSIONNEE = versionnerGabarit(INFORMATION);
const MESSAGES = JSON.parse(readFileSync(join(RACINE, 'i18n', 'fr.json'), 'utf8'));
// Notes de version de la plateforme (« vX · Nouveautés » de l’entête, comme MAT).
const NOUVEAUTES = JSON.parse(readFileSync(join(RACINE, 'data', 'nouveautes.json'), 'utf8'));
const dateLongue = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }).format(new Date(`${d}T12:00:00Z`));
function nouveautesHtml(liste) {
  return liste.map((n) => `<article class="publication"><h3>Version ${echapper(n.version)} — ${echapper(dateLongue(n.date))}</h3><ul>${n.points.map((p) => `<li>${echapper(p)}</li>`).join('')}</ul></article>`).join('');
}
// Écrans des modules dont le contenu n’est pas encore modélisé : un titre et
// une phrase vraie, jamais un contenu inventé.
function ecransAVenir() {
  return Object.entries(MESSAGES.pages.a_venir).map(([ancre, e]) => `<section id="${ancre}" class="ecran"><h2>${echapper(e.titre)}</h2><div class="etat-vide"><p>${echapper(e.texte)}</p></div></section>`).join('');
}

const echapper = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const COULEUR = /^#[0-9a-f]{6}$/i;

export function introuvable(res) {
  res.status(404).type('text/plain; charset=utf-8').send(MESSAGES.erreur.adresse_inconnue);
}

async function lireCommune(pool, a, { avecPages = false } = {}) {
  return withContext(pool, { role: 'public', territoire: a.territoire_id, commune: a.commune_id }, async (q) => {
    const { rows } = await q.query(
      `SELECT c.nom, c.departement, i.nom_app, i.nom_court, p.jetons,
              l.cle_objet AS logo_cle, l.type_mime AS logo_type, l.texte_alt AS logo_alt,
              ph.cle_objet AS photo_cle, ph.texte_alt AS photo_alt, ic.cle_objet AS icone_cle
         FROM commune c
         LEFT JOIN commune_identite i ON i.commune_id = c.id
         LEFT JOIN palette_couleur p ON p.code = i.palette
         LEFT JOIN media l ON l.id = i.logo_media
         LEFT JOIN media ph ON ph.id = i.photo_media
         LEFT JOIN media ic ON ic.id = i.icone_media
        WHERE c.id = $1`,
      [a.commune_id],
    );
    if (!rows[0] || !avecPages) return rows[0] ?? null;
    // Grille (tuiles visibles seulement), fiche et nom du territoire.
    const { tuiles } = await grille(q, a.commune_id, { visiblesSeulement: true });
    const { rows: [fiche] } = await q.query('SELECT adresse_mairie, telephone, email, horaires FROM commune_fiche WHERE commune_id = $1', [a.commune_id]);
    const { rows: [t] } = await q.query('SELECT nom FROM territoire WHERE id = $1', [a.territoire_id]);
    const { rows: [inst] } = await q.query('SELECT nombre FROM commune_installation WHERE commune_id = $1', [a.commune_id]);
    return { ...rows[0], tuiles, fiche: fiche ?? null, territoire: t?.nom ?? null, installations: inst?.nombre ?? 0 };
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

// Bleu de l’entête du thème par défaut (`:root[data-theme="bleu"]`, gabarits/coquille.html).
export const FOND_LANCEMENT = '#1f5c99';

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
    icons: [
      // Icône de la commune (PNG 512 tiré du logo, décision 0048), sinon celle
      // de la plateforme ; même adresse `icone.png` pour l’iPhone (apple-touch-icon).
      { src: `${base}icone.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      ...(c.icone_cle ? [{ src: `${base}icone.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' }] : []),
      // Logo envoyé avant l’icône (pas encore de PNG) : proposé en plus.
      ...(c.logo_cle && !c.icone_cle ? [{ src: `${base}logo`, type: c.logo_type, purpose: 'any' }] : []),
      { src: `${base}icone.svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
    // Écran de lancement du téléphone et ses barres : le bleu du thème par
    // défaut (décision 0079). Le fond de page de la palette (blanc) laissait une
    // icône à fond blanc sur du blanc, sous une barre de la couleur de la commune.
    theme_color: FOND_LANCEMENT,
    background_color: FOND_LANCEMENT,
  };
}

// Couleurs de la palette en variables CSS, claires et sombres. Seules des
// valeurs #rrggbb passent (elles viennent de la palette fermée, jamais d’une saisie).
function variables(j) {
  const decl = (x) => ['principale', 'sur_principale', 'texte', 'fond']
    .filter((k) => COULEUR.test(x?.[k] ?? '')).map((k) => `--${k.replace('_', '-')}: ${x[k]};`).join(' ');
  if (!j) return '';
  const clair = decl(j);
  const sombre = decl(j.sombre);
  // Thème choisi par l’habitant (Personnalisation, décision 0031) : `data-theme`
  // sur <html> force le clair ou le sombre ; sans choix, clair (comme MAT : le
  // mode sombre du téléphone ne s’impose pas).
  const entete = COULEUR.test(j.principale ?? '') ? ` --entete: ${j.principale};` : '';
  return `<style>:root { ${clair}${entete} }${sombre
    ? ` :root[data-theme="sombre"] { ${sombre} }` : ''}</style>`;
}

// Horaires de la mairie pour la carte « Mairie » (ouverte ou fermée, calculé
// sur le téléphone à l’heure de Paris). `<` échappé : rien ne sort du <script>.
const horairesJson = (f) => JSON.stringify(Array.isArray(f?.horaires) ? f.horaires : null).replace(/</g, '\\u003c');

export function coquille(c, base, { urlPublique = null } = {}) {
  const id = identite(c);
  const image = (cle, alt, classe) => (cle && urlPublique
    ? `<img class="${classe}" src="${echapper(urlPublique(cle))}" alt="${echapper(alt ?? '')}">` : '');
  const url = (cle) => (cle && urlPublique ? urlPublique(cle) : null);
  const tuiles = (c.tuiles ?? []).map((t) => ({ ...t, image_url: url(t.image_cle) }));
  return COQUILLE_VERSIONNEE
    .replaceAll('{{nom_app}}', echapper(id.nom))
    .replaceAll('{{nom_court}}', echapper(id.nomCourt))
    .replaceAll('{{commune}}', echapper(c.nom))
    .replaceAll('{{base}}', echapper(base))
    // Le logo accompagne le nom : décoratif (alt vide), sauf texte de remplacement saisi.
    .replace('{{logo}}', image(c.logo_cle, c.logo_alt, 'logo'))
    // Version bureau (décision 0074) : la photo choisie par la mairie fait le fond du bandeau.
    .replace('{{bureau_entete}}', bureauEnteteHtml({ ...c, tuiles, nom_app: id.nom }, base, { photo: url(c.photo_cle), logo: url(c.logo_cle) }))
    .replace('{{bureau}}', bureauHtml({ ...c, tuiles, nom_app: id.nom }))
    .replace('{{variables}}', variables(c.jetons))
    .replace('{{grille}}', grilleHtml(tuiles, base))
    .replace('{{retour}}', echapper(P.retour))
    .replace('{{version}}', echapper(NOUVEAUTES[0]?.version ?? ''))
    .replaceAll('{{libelle_nouveautes}}', echapper(P.nouveautes))
    .replace('{{nouveautes}}', nouveautesHtml(NOUVEAUTES))
    .replace('{{installations}}', c.installations > 0
      ? `<p class="installations"><span aria-hidden="true">🏘️ </span>${echapper(P.installations.replace('{n}', c.installations.toLocaleString('fr-FR')))}</p>` : '')
    .replace('{{ecrans_a_venir}}', ecransAVenir())
    .replace('{{guide_arrivee}}', guideArriveeHtml(c))
    .replace('{{participer}}', echapper(P.participer))
    .replace('{{participer_ferme}}', echapper(P.participer_ferme))
    .replace('{{participer_idees}}', echapper(P.participer_idees))
    .replace('{{participer_boite}}', echapper(P.participer_boite))
    .replace('{{mairie}}', mairieHtml(c.fiche))
    .replace('{{horaires_mairie}}', horairesJson(c.fiche))
    .replace('{{urgences}}', urgencesHtml(c.fiche, c.departement))
    .replace('{{pied}}', piedHtml(base))
    // Barre du téléphone : bleu du thème par défaut ; la couleur de la commune
    // (data-commune) ne sert que si l’habitant choisit son thème (décision 0079).
    .replace('{{meta_couleur}}', `<meta name="theme-color" content="${FOND_LANCEMENT}"${id.couleur ? ` data-commune="${id.couleur}"` : ''}>`);
}

// Page obligatoire (BF-45) : plan du site, mentions légales, données
// personnelles, déclaration d’accessibilité.
export function pageInformation(nom, c, base) {
  const id = identite(c);
  return INFORMATION_VERSIONNEE
    .replaceAll('{{titre}}', echapper(P[nom].titre))
    .replaceAll('{{nom_app}}', echapper(id.nom))
    .replaceAll('{{base}}', echapper(base))
    .replace('{{accueil}}', echapper(P.accueil))
    .replace('{{picto}}', PICTOS_PIED[nom] ?? '')
    .replace('{{meta}}\n', '')
    .replace('{{variables}}', variables(c.jetons))
    .replace('{{contenu}}', contenuPage(nom, c, base))
    .replace('{{pied}}', piedHtml(base));
}

// Page publique d’une actualité (décision 0086) : une adresse par publication,
// avec les balises Open Graph que lit Facebook (ou WhatsApp) pour son encadré.
// Rendue par le serveur : le robot de Facebook n’exécute pas de script.
const dateHeure = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(new Date(d));
const dateJour = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }).format(new Date(d));

export function resume(corps, max = 200) {
  const t = [...corps.replace(/\s+/g, ' ').trim()]; // par caractère : un emoji n’est jamais coupé en deux
  return t.length <= max ? t.join('') : `${t.slice(0, max - 1).join('').trimEnd()}…`;
}

export function pageActualite(c, base, { publication: p = null, medias = [], origine, urlPublique = null }) {
  const id = identite(c);
  const T = P.actualite;
  const titre = p ? p.titre : T.absente_titre;
  const absolue = (u) => new URL(u, origine).href;
  const photos = medias.filter((m) => m.type_mime.startsWith('image/'));
  const videos = medias.filter((m) => m.type_mime.startsWith('video/'));
  // Image de l’encadré : la première photo, sinon la photo de la commune, sinon son icône.
  const cleImage = photos[0]?.cle_objet ?? c.photo_cle;
  const image = absolue(cleImage && urlPublique ? urlPublique(cleImage) : `${base}icone.png`);
  const meta = p ? [
    ['og:type', 'article'], ['og:locale', 'fr_FR'], ['og:site_name', id.nom], ['og:title', p.titre],
    ['og:description', resume(p.corps)], ['og:url', absolue(`${base}actualite/${p.id}`)], ['og:image', image],
    ...(photos[0]?.texte_alt ? [['og:image:alt', photos[0].texte_alt]] : []),
  ].map(([k, v]) => `<meta property="${k}" content="${echapper(v)}">`).join('\n') : '<meta name="robots" content="noindex">';
  const contenu = p ? [
    `<p class="actu-date">${echapper(T.publie.replace('{date}', () => dateJour(p.publie_le)))}</p>`,
    p.debut || p.lieu ? `<dl>${p.debut ? `<dt>${echapper(T.quand)}</dt><dd>${echapper(dateHeure(p.debut))}</dd>` : ''}${p.lieu ? `<dt>${echapper(T.lieu)}</dt><dd>${echapper(p.lieu)}</dd>` : ''}</dl>` : '',
    ...photos.map((m) => `<img class="actu-photo" src="${echapper(urlPublique(m.cle_objet))}" alt="${echapper(m.texte_alt ?? '')}">`),
    ...videos.map((m) => `<video src="${echapper(urlPublique(m.cle_objet))}" controls preload="none" playsinline></video>`),
    `<p class="actu-texte">${echapper(p.corps)}</p>`,
  ].join('') : `<p>${echapper(T.absente)}</p>`;
  const valeurs = {
    titre: echapper(titre), nom_app: echapper(id.nom), base: echapper(base), accueil: echapper(P.accueil), picto: '📣',
    meta, variables: variables(c.jetons), pied: piedHtml(base),
    // Un événement vit dans l’agenda, pas dans le fil des actualités.
    contenu: `${contenu}<p><a href="${echapper(base)}#${p?.type === 'evenement' ? 'agenda' : 'actualites'}">${echapper(p?.type === 'evenement' ? T.agenda : T.toutes)}</a></p>`,
  };
  // En une passe : un texte saisi qui contiendrait « {{…}} » ou « $& » reste tel quel.
  return INFORMATION_VERSIONNEE.replace(/\{\{(\w+)\}\}/g, (_t, cle) => valeurs[cle] ?? '');
}

// Routes de la commune, relatives à son adresse (lib/adresse.js a retiré le chemin).
export function routesCommune(obtenirPool, { stockage = null } = {}) {
  const urlPublique = stockage ? (cle) => stockage.urlPublique(cle) : null;
  const router = Router();
  router.get(['/', '/manifest.webmanifest'], async (req, res, next) => {
    try {
      const a = req.adresse;
      if (!a?.commune_id) return introuvable(res);
      const c = await lireCommune(obtenirPool(), a, { avecPages: req.path === '/' });
      if (!c) return introuvable(res);
      if (req.path === '/manifest.webmanifest') {
        return res.type('application/manifest+json').send(JSON.stringify(manifest(c, a.base)));
      }
      res.type('text/html; charset=utf-8').send(coquille(c, a.base, { urlPublique }));
    } catch (e) {
      next(e);
    }
  });
  router.get(PAGES.map((p) => `/${p}`), async (req, res, next) => {
    try {
      const a = req.adresse;
      if (!a?.commune_id) return introuvable(res);
      const c = await lireCommune(obtenirPool(), a, { avecPages: true });
      if (!c) return introuvable(res);
      res.type('text/html; charset=utf-8').send(pageInformation(req.path.slice(1), c, a.base));
    } catch (e) {
      next(e);
    }
  });
  // La RLS du contexte public ne montre que ce qui est publié pour cette commune :
  // brouillon, programmée, archivée ou d’une autre commune ⇒ « plus en ligne », en 404.
  router.get('/actualite/:id', async (req, res, next) => {
    try {
      const a = req.adresse;
      if (!a?.commune_id) return introuvable(res);
      const c = await lireCommune(obtenirPool(), a);
      if (!c) return introuvable(res);
      const { publication, medias } = await withContext(obtenirPool(), { role: 'public', territoire: a.territoire_id, commune: a.commune_id }, async (q) => {
        if (!UUID.test(req.params.id)) return { publication: null, medias: [] };
        const { rows: [p] } = await q.query('SELECT id, type, titre, corps, debut, lieu, publie_le, photos, video_media FROM publication WHERE id = $1', [req.params.id]);
        const ids = p && urlPublique ? [...p.photos, ...(p.video_media ? [p.video_media] : [])] : [];
        const { rows } = ids.length
          ? await q.query('SELECT cle_objet, texte_alt, type_mime FROM media WHERE id = ANY($1) AND NOT prive ORDER BY array_position($1::uuid[], id)', [ids])
          : { rows: [] };
        return { publication: p ?? null, medias: rows };
      });
      res.status(publication ? 200 : 404).set('Cache-Control', 'no-cache').type('text/html; charset=utf-8')
        .send(pageActualite(c, a.base, { publication, medias, origine: `${req.protocol}://${req.get('host')}`, urlPublique }));
    } catch (e) {
      next(e);
    }
  });
  // Logo de la commune (icône du manifest) : redirection vers le stockage, lue à
  // chaque requête — un nouveau logo apparaît sans redéploiement.
  router.get('/logo', async (req, res, next) => {
    try {
      const a = req.adresse;
      if (!a?.commune_id || !urlPublique) return introuvable(res);
      const c = await lireCommune(obtenirPool(), a);
      if (!c?.logo_cle) return introuvable(res);
      res.set('Cache-Control', 'no-cache').redirect(302, urlPublique(c.logo_cle));
    } catch (e) {
      next(e);
    }
  });
  // Icône d’installation (décision 0048) : celle de la commune, sinon la générique.
  router.get('/icone.png', async (req, res, next) => {
    try {
      const a = req.adresse;
      if (!a?.commune_id) return introuvable(res);
      const c = urlPublique ? await lireCommune(obtenirPool(), a) : null;
      if (c?.icone_cle) return res.set('Cache-Control', 'no-cache').redirect(302, urlPublique(c.icone_cle));
      res.type('image/png').set('Cache-Control', 'no-cache').send(ICONE_GENERIQUE);
    } catch (e) {
      next(e);
    }
  });
  // Petite icône de notification (badge Android) : initiales de la commune
  // découpées dans un rond (lib/badge.js), dessinée une fois par nom.
  router.get('/badge.png', async (req, res, next) => {
    try {
      const a = req.adresse;
      if (!a?.commune_id) return introuvable(res);
      const c = await lireCommune(obtenirPool(), a);
      if (!c) return introuvable(res);
      if (!BADGES.has(c.nom)) BADGES.set(c.nom, badgePng(c.nom));
      res.type('image/png').set('Cache-Control', 'public, max-age=86400').send(BADGES.get(c.nom));
    } catch (e) {
      next(e);
    }
  });
  for (const [nom, f] of Object.entries(STATIQUES)) {
    router.get(`/${nom}`, (req, res) => {
      if (!req.adresse?.commune_id) return introuvable(res);
      res.type(f.type);
      // Bonne empreinte : immuable. Sans empreinte ou périmée (copie d’accueil gardée
      // par le service worker) : le contenu actuel, revalidé à chaque fois.
      res.set('Cache-Control', f.v && req.query.v === f.v ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.send(f.corps);
    });
  }
  return router;
}
