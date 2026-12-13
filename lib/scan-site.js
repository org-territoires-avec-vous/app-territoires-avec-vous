// Lecture du site de la commune pour proposer des entrées de FAQ à MEL
// (décision 0042). Aucune IA : chaque proposition est un intertitre du site
// et le texte qui le suit, mot pour mot, avec l’adresse de la page. La mairie
// relit, corrige et ajoute — rien n’entre dans la FAQ sans elle.
//
// Garde-fous : https seulement, même hôte que l’adresse donnée, aucune adresse
// IP privée (l’hôte est résolu avant chaque requête), 15 pages et 1 Mo par page
// au plus, 10 s par page.
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_PAGES = 15;
const MAX_OCTETS = 1024 * 1024;
const DELAI_MS = 10_000;
const MAX_SUGGESTIONS = 60;

// Intertitres de service : jamais une question d’habitant.
const BRUIT = /^(menu|navigation|rechercher?|recherche|partager|suivez-nous|newsletter|lettre d.information|cookies?|plan du site|mentions l[eé]gales|accessibilit[eé]|donn[eé]es personnelles|contact|nous contacter|liens? utiles?|actualit[eé]s?|agenda|[aà] la une|en ce moment|derni[eè]res? .*|voir aussi|sommaire|fil d.ariane|acc[eè]s rapides?|connexion|mon compte)$/i;

const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '’', nbsp: ' ', rsquo: '’', lsquo: '‘', laquo: '«', raquo: '»', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô', ucirc: 'û', icirc: 'î', euml: 'ë', iuml: 'ï', hellip: '…', ndash: '–', mdash: '—', euro: '€' };
export const decoder = (t) => t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }
  return ENTITES[e.toLowerCase()] ?? m;
});
export const propre = (t) => decoder(t.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

// Sections d’une page : chaque h2/h3 et le texte (paragraphes, listes) qui le
// suit jusqu’à l’intertitre suivant. Menus, en-têtes, pieds, scripts retirés.
export function lirePage(html) {
  let h = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|header|footer|form|aside|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const titre = propre((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h) ?? [])[1] ?? '');
  const corps = (/<main\b[\s\S]*?<\/main>/i.exec(h) ?? /<body\b[\s\S]*<\/body>/i.exec(h) ?? [h])[0];
  h = corps;
  const sections = [];
  const decoupe = h.split(/(<h[23]\b[^>]*>[\s\S]*?<\/h[23]\s*>)/i);
  for (let i = 1; i < decoupe.length; i += 2) {
    const intertitre = propre(decoupe[i]);
    const blocs = [...(decoupe[i + 1] ?? '').matchAll(/<(p|li|dd|td)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map((m) => propre(m[2])).filter((x) => x.length > 2);
    const texte = blocs.join('\n').trim();
    if (intertitre && texte) sections.push({ intertitre, texte });
  }
  return { titre, sections };
}

// Liens de la page vers le même hôte, sans ancre ni fichier non HTML.
export function liensInternes(html, base) {
  const origine = new URL(base);
  const vus = new Set();
  // L’adresse entière, puis l’ancre retirée : `&#038;` (WordPress) porte un #.
  for (const m of String(html).matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)/gi)) {
    if (m[1].startsWith('#')) continue;
    let u;
    try { u = new URL(decoder(m[1]), origine); } catch { continue; }
    if (u.protocol !== 'https:' || u.host !== origine.host) continue;
    if (/\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|odt|mp[34]|ics)$/i.test(u.pathname)) continue;
    if (/\/(wp-admin|wp-login|feed|login|connexion|panier|xmlrpc)/i.test(u.pathname)) continue;
    u.hash = '';
    vus.add(u.href);
  }
  return [...vus];
}

// Propositions : un intertitre utile, un texte de 40 à 1 500 caractères.
export function proposer(pages) {
  const vues = new Set();
  const sortie = [];
  for (const p of pages) {
    for (const s of p.sections) {
      const cle = s.intertitre.toLowerCase();
      if (BRUIT.test(s.intertitre) || s.intertitre.length < 4 || s.intertitre.length > 200 || vues.has(cle)) continue;
      if (s.texte.length < 40) continue;
      vues.add(cle);
      const texte = s.texte.length > 1500 ? `${s.texte.slice(0, 1500).replace(/\s+\S*$/, '')}…` : s.texte;
      sortie.push({ question: s.intertitre, reponse: texte, source: p.url, page: p.titre || null });
      if (sortie.length >= MAX_SUGGESTIONS) return sortie;
    }
  }
  return sortie;
}

// Adresse IP privée, locale, réservée : jamais lue (SSRF).
export function ipInterdite(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19));
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return ipInterdite(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

export class RefusScan extends Error {}

export function lireAdresseSite(v) {
  let u;
  try { u = new URL(String(v ?? '').trim()); } catch { return { erreur: 'adresse du site illisible' }; }
  if (u.protocol !== 'https:') return { erreur: 'adresse en https attendue' };
  if (u.username || u.password || u.port) return { erreur: 'adresse sans identifiant ni port' };
  if (isIP(u.hostname.replace(/^\[|\]$/g, '')) || !u.hostname.includes('.') || /\.(local|internal|localhost|lan)$/i.test(u.hostname)) return { erreur: 'nom de domaine public attendu' };
  u.hash = '';
  return { url: u.href };
}

// Options de l’annuaire (décision 0068) : `garderHtml` rend le HTML de chaque
// page ; `prioritaire(url)` lit d’abord les liens qui l’intéressent (la page
// « associations » d’un site de 200 pages doit être atteinte en 15).
export function creerScanner({ fetch: f = fetch, lookup = dnsLookup, maxPages = MAX_PAGES, garderHtml = false, prioritaire = null } = {}) {
  const verifierHote = async (hote) => {
    const adresses = await lookup(hote, { all: true }).catch(() => []);
    if (!adresses.length) throw new RefusScan(`${hote} : nom introuvable`);
    if (adresses.some((a) => ipInterdite(a.address))) throw new RefusScan(`${hote} : adresse non publique`);
  };
  const lire = async (url) => {
    const r = await f(url, { redirect: 'manual', signal: AbortSignal.timeout(DELAI_MS), headers: { accept: 'text/html' } });
    if (r.status >= 300 && r.status < 400) return { redirection: r.headers.get('location') };
    if (!r.ok) return null;
    if (!/text\/html|application\/xhtml/i.test(r.headers.get('content-type') ?? '')) return null;
    const texte = await r.text();
    return texte.length > MAX_OCTETS ? null : { html: texte };
  };
  return async (depart) => {
    const hote = new URL(depart).host;
    await verifierHote(new URL(depart).hostname);
    const file = [depart]; const vus = new Set(); const pages = []; const erreurs = [];
    while (file.length && pages.length < maxPages && vus.size < maxPages * 3) {
      const url = file.shift();
      if (vus.has(url)) continue;
      vus.add(url);
      let r;
      try { r = await lire(url); } catch (e) { erreurs.push(`${url} : ${e.message}`); continue; }
      if (r?.redirection) {
        // Redirection suivie seulement sur le même hôte (https), revérifiée au tour suivant.
        try { const u = new URL(r.redirection, url); if (u.protocol === 'https:' && u.host === hote) file.unshift(u.href); } catch { /* ignorée */ }
        continue;
      }
      if (!r) continue;
      pages.push({ url, ...lirePage(r.html), ...(garderHtml && { html: r.html }) });
      for (const l of liensInternes(r.html, url)) {
        if (vus.has(l)) continue;
        if (prioritaire?.(l)) file.unshift(l); else file.push(l);
      }
    }
    return { pages, erreurs };
  };
}
