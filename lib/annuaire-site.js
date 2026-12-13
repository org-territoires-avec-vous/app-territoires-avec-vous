// Associations lues sur la page du site communal (T31, décision 0068).
//
// La mairie publie déjà la liste de ses associations sur son site : c’est la
// source qu’elle tient à jour. On la reprend MOT POUR MOT, sans IA :
//   • une association = un intertitre (h2 à h4) suivi de son texte, ou un
//     élément de liste, ou une ligne de tableau ;
//   • un intertitre suivi d’au moins deux éléments de liste est une catégorie
//     (« Sport », « Culture ») : ce sont les éléments qui sont les associations ;
//   • téléphone, e-mail et site sont relevés DANS le bloc de l’association
//     seulement, par motif ; rien n’est déduit d’ailleurs.
// Fonctions pures : la lecture réseau (garde-fous SSRF) est celle de
// lib/scan-site.js.
import { decoder, propre } from './scan-site.js';
import { normaliserNom } from './openagenda.js';

export const MAX_ASSOCIATIONS = 300;

// Ce qui n’est jamais le nom d’une association : intertitres de service et de
// rubrique, comparés une fois normalisés (minuscules, sans accents).
const GENERIQUES = new RegExp(`^(${[
  'menu', 'navigation', 'recherche', 'rechercher', 'partager', 'suivez nous', 'newsletter', 'cookies?', 'plan du site',
  'mentions legales', 'accessibilite', 'donnees personnelles', 'contacts?', 'nous contacter', 'liens? utiles?',
  'actualites?', 'agenda', 'a la une', 'voir aussi', 'sommaire', 'fil d ariane', 'acces rapides?', 'connexion',
  'les associations?( de la commune| communales| de [a-z ]+)?', 'associations?( sportives?| culturelles?| communales| locales)?',
  'vie associative', 'annuaire( des associations)?', 'liste des associations', 'sports?', 'culture', 'loisirs',
  'culture et loisirs', 'sports? et loisirs', 'social', 'solidarites?', 'jeunesse', 'enfance', 'enfance et jeunesse',
  'patrimoine', 'environnement', 'musique', 'seniors', 'aines', 'divers', 'autres?', 'autres associations', 'education',
  'sante', 'animations?', 'fetes?', 'festivites', 'presidente?', 'telephone', 'tel', 'e ?mail', 'courriel', 'adresse',
  'site( internet)?', 'horaires', 'informations', 'en savoir plus', 'lire la suite', 'partenaires',
  // Bandeaux de consentement (cookies) : leurs boutons et rubriques.
  'en savoir plus .*', 'gerer (les |mes )?(options|cookies|preferences|parametres|choix)', 'parametres( des cookies)?',
  'personnaliser( mes choix)?', 'tout accepter', 'tout refuser', 'accepter( tout| et fermer)?', 'refuser( tout)?',
  'continuer sans accepter', 'j accepte', 'je refuse', 'fermer', 'valider( mes choix)?', 'enregistrer( mes choix)?',
  'preferences', 'vos choix', 'finalites', 'mesure d audience', 'cookies? (necessaires|techniques|fonctionnels|statistiques|publicitaires)',
  'publicite( personnalisee)?', 'reseaux sociaux', 'vie privee', 'politique de confidentialite', 'gestion des cookies',
].join('|')})$`);

// Bandeaux de consentement, fenêtres et bannières : jamais du contenu. Un
// élément dont l’identifiant, la classe ou le rôle le désigne est retiré avec
// tout ce qu’il contient (balises de même nom comptées).
const HORS_CONTENU = /\baria-modal\s*=\s*["']true|\b(?:id|class|role|aria-label|data-[a-z-]+)\s*=\s*["'][^"']*(?:cookie|consent|gdpr|rgpd|tarteaucitron|axeptio|didomi|cmplz|onetrust|cookiebot|quantcast|klaro|orejime|\bdialog\b|modal|popup|banner|bandeau)[^"']*["']/i;
// Fin de l’élément ouvert en `debut` par `ouverture` (balise `nom`) : les
// balises de même nom sont comptées ; jamais refermé ⇒ fin du document.
function finElement(h, debut, nom, ouverture) {
  const motif = new RegExp(`<(/?)${nom}\\b[^>]*?(/?)>`, 'gi');
  motif.lastIndex = debut + ouverture.length;
  let profondeur = ouverture.endsWith('/>') ? 0 : 1;
  let fin = debut + ouverture.length;
  for (let m = motif.exec(h); m && profondeur > 0; m = motif.exec(h)) {
    if (m[1]) profondeur -= 1; else if (!m[2]) profondeur += 1;
    fin = m.index + m[0].length;
  }
  return profondeur > 0 ? h.length : fin;
}

export function retirerHorsContenu(html) {
  let h = String(html);
  for (let garde = 0; garde < 200; garde += 1) {
    let trouve = null;
    for (const m of h.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
      if (/^(html|body|main|article)$/i.test(m[1])) continue;
      if (HORS_CONTENU.test(m[2])) { trouve = m; break; }
    }
    if (!trouve) return h;
    h = `${h.slice(0, trouve.index)} ${h.slice(finElement(h, trouve.index, trouve[1].toLowerCase(), trouve[0]))}`;
  }
  return h;
}

// Fiches d’une liste générée par l’outil du site (une « carte » par
// association, sans intertitre ni liste) : éléments de liste de JetEngine,
// d’Elementor, de WordPress ou de Drupal.
const CARTE = /\bclass\s*=\s*["'][^"']*\b(?:jet-listing-grid__item|e-loop-item|elementor-post|wp-block-post|views-row)\b/i;
export function cartes(html) {
  const h = String(html);
  const sortie = [];
  const ouvertures = /<([a-z][a-z0-9]*)\b([^>]*)>/gi;
  for (let m = ouvertures.exec(h); m; m = ouvertures.exec(h)) {
    if (!CARTE.test(m[2])) continue;
    const fin = finElement(h, m.index, m[1].toLowerCase(), m[0]);
    sortie.push(h.slice(m.index, fin));
    ouvertures.lastIndex = fin;
  }
  return sortie;
}

// Les champs d’une carte, un par bloc, dans l’ordre.
const champsDe = (html) => String(html)
  .replace(/<\/?(?:div|p|li|ul|ol|h[1-6]|br|hr|section|article|header|footer|td|tr|dd|dt|figure|figcaption)\b[^>]*>/gi, '\n')
  .split('\n').map((t) => propre(t)).filter((t) => t.length > 1);

// Une personne, jamais le nom de l’association (« Mme Sandra BOSMA »,
// « Nicolas ESQUIROL », « Jean-Marie Aurouze ») : elle n’est reprise nulle part.
const CIVILITE = /^(m|mme|mlle|mr|dr|pr|me|monsieur|madame|mademoiselle|docteur)\.?\s/i;
const MAJ = 'A-ZÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸ'; const MIN = 'a-zàâäçéèêëîïôöùûüÿ';
const PRENOM_NOM = new RegExp(`^[${MAJ}][${MIN}]+(?:-[${MAJ}][${MIN}]+)?\\s+[${MAJ}]{2,}(?:[\\s-][${MAJ}]{2,})?$|^[${MAJ}][${MIN}]+-[${MAJ}][${MIN}]+\\s+[${MAJ}][${MIN}]+$`);
const PRENOM_NOM_SIMPLE = new RegExp(`^[${MAJ}][${MIN}]+(?:-[${MAJ}][${MIN}]+)?\\s+[${MAJ}][${MIN}]+(?:-[${MAJ}][${MIN}]+)?$`);
export const estPersonne = (t) => (CIVILITE.test(t) && t.split(/\s+/).length <= 5) || PRENOM_NOM.test(t);
// Une adresse : un code postal, ou un numéro et un mot de voie (« THÉÂTRE DE
// LA RUE QUINCAMPOIX », « M.A.R.C.H.E … CHEMIN » sont des noms).
const VOIE = /\b(?:rue|chemin|avenue|av\.|place|all[ée]e|route|impasse|boulevard|bd|quai|faubourg|square|lotissement|r[ée]sidence|lieu-dit|hameau)\b/i;
const ADRESSE = { test: (t) => /\b\d{5}\b/.test(t) || (/\d/.test(t) && VOIE.test(t)) };

function depuisCarte(html, base) {
  const c = contacts(html, base);
  const champs = champsDe(html).filter((t) => !TEL.test(t) && !t.includes('@') && !/^(https?:\/\/|www\.)/i.test(t));
  let sansPersonne = champs.filter((t) => !estPersonne(t));
  // « Jonathan Derosier » puis « CLUB DE TAROT » : deux mots en Prénom Nom
  // suivis d’un autre nom possible sont une personne (le responsable).
  const possibles = sansPersonne.filter((t) => !ADRESSE.test(t) && nomPlausible(t));
  if (possibles.length >= 2 && PRENOM_NOM_SIMPLE.test(possibles[0])) sansPersonne = sansPersonne.filter((t) => t !== possibles[0]);
  const nom = sansPersonne.find((t) => !ADRESSE.test(t) && nomPlausible(t));
  if (!nom) return null;
  const adresse = sansPersonne.find((t) => t !== nom && ADRESSE.test(t)) ?? null;
  const description = sansPersonne.filter((t) => t !== nom && t !== adresse && !GENERIQUES.test(normaliserNom(t))).join('\n') || null;
  return { nom, description, adresse, ...c };
}

const TEL = /(?:\+33\s?|\b0)[1-9](?:[\s.-]?\d{2}){4}\b/;
const MEL = /[^\s@<>"'(),;:]{1,64}@[^\s@<>"'(),;:]{1,253}\.[a-z]{2,}/i;
const EMAIL_VALIDE = /^[^\s@,]{1,64}@[^\s@,]{1,253}\.[^\s@,]+$/;

// Retire ce qui n’est pas du contenu (menus, en-têtes, pieds, scripts).
function corpsUtile(html) {
  const h = retirerHorsContenu(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|header|footer|form|aside|iframe|button|dialog|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  return (/<main\b[\s\S]*?<\/main>/i.exec(h) ?? /<article\b[\s\S]*?<\/article>/i.exec(h) ?? /<body\b[\s\S]*<\/body>/i.exec(h) ?? [h])[0];
}

const sansEchappement = (t) => { try { return decodeURIComponent(t); } catch { return t; } };

// Téléphone, e-mail et site trouvés dans un morceau de HTML.
export function contacts(html, base) {
  const h = String(html);
  const texte = propre(h);
  const telLien = /href\s*=\s*["']tel:([^"']+)/i.exec(h)?.[1];
  const telephone = (telLien && sansEchappement(decoder(telLien)).replace(/\s+/g, ' ').trim()) || texte.match(TEL)?.[0] || null;
  const melLien = /href\s*=\s*["']mailto:([^"'?]+)/i.exec(h)?.[1];
  const email = [melLien && sansEchappement(decoder(melLien)).replace(/\s+/g, ''), texte.match(MEL)?.[0]]
    .map((x) => x?.toLowerCase()).find((x) => x && EMAIL_VALIDE.test(x) && x.length <= 254) ?? null;
  let site = null;
  const hote = (() => { try { return new URL(base).host; } catch { return null; } })();
  for (const m of h.matchAll(/<a\b[^>]*\bhref\s*=\s*["'](https?:\/\/[^"'\s]+)["']/gi)) {
    let u;
    try { u = new URL(decoder(m[1])); } catch { continue; }
    if (u.host === hote || u.href.length > 500) continue; // une page du site communal n’est pas « le site » de l’association
    site = u.href;
    break;
  }
  return { telephone: telephone && telephone.length <= 30 ? telephone : null, email, site };
}

// Un nom plausible : ni rubrique, ni contact, ni phrase.
export function nomPlausible(nom) {
  const n = normaliserNom(nom);
  if (nom.length < 3 || nom.length > 120 || n.length < 3) return false;
  if (GENERIQUES.test(n)) return false;
  if (/@|https?:\/\/|www\./i.test(nom) || TEL.test(nom) || /^\d+$/.test(n)) return false;
  if (/^(president|contact|tel|telephone|mail|courriel|adresse|siege|horaires?)\b/.test(n)) return false;
  return true;
}

// Un élément de liste ou une ligne : le nom est la partie mise en avant (gras,
// lien, première cellule), sinon ce qui précède le premier séparateur.
function depuisElement(html, base) {
  const avant = /^\s*(?:<(?:p|span|div)\b[^>]*>\s*)*<(strong|b|a|h5|h6)\b[^>]*>([\s\S]*?)<\/\1\s*>([\s\S]*)$/i.exec(html);
  const cellules = [...html.matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map((m) => m[2]);
  let nom; let reste;
  if (cellules.length >= 2) {
    nom = propre(cellules[0]); reste = propre(cellules.slice(1).join(' — '));
  } else if (avant && propre(avant[2])) {
    nom = propre(avant[2]); reste = propre(avant[3]);
  } else {
    const t = propre(html);
    const i = t.search(/\s[–—-]\s|\s:\s|\s?\(|,\s/);
    nom = i > 0 ? t.slice(0, i) : t; reste = i > 0 ? t.slice(i) : '';
  }
  nom = nom.replace(/[\s:–—-]+$/, '').trim();
  reste = reste.replace(/^[\s:–—,-]+/, '').trim();
  return { nom, description: reste || null, ...contacts(html, base) };
}

const elements = (bloc) => [
  ...[...bloc.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li\s*>/gi)].map((m) => m[1]),
  ...[...bloc.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)].map((m) => m[1]).filter((r) => /<td\b/i.test(r)),
];

const textesDuBloc = (bloc) => [...bloc.matchAll(/<(p|dd|div)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)]
  .map((m) => propre(m[2])).filter((x) => x.length > 2);

// Associations d’une page, dans l’ordre de la page, sans doublon de nom.
export function extraireAssociations(html, url) {
  const corps = corpsUtile(html);
  // Une liste en cartes : elles seules (le reste de la page — coordonnées de
  // la mairie, « À voir aussi » — n’est pas la liste).
  const parCartes = cartes(corps).map((c) => depuisCarte(c, url)).filter(Boolean);
  if (parCartes.length >= 2) return dedoublonner(parCartes.map((a) => ({ ...a, nom: a.nom.slice(0, 200), description: a.description?.slice(0, 2000) ?? null })));
  const parts = corps.split(/(<h([1-4])\b[^>]*>[\s\S]*?<\/h\2\s*>)/i);
  const trouvees = [];
  const ajouter = (a) => {
    if (!a.nom || !nomPlausible(a.nom)) return;
    trouvees.push({
      nom: a.nom.slice(0, 200),
      description: a.description ? a.description.slice(0, 2000) : null,
      telephone: a.telephone, email: a.email, site: a.site,
    });
  };
  // Avant le premier intertitre : une liste ou un tableau d’associations.
  const premier = elements(parts[0] ?? '');
  if (premier.length >= 2) for (const e of premier) ajouter(depuisElement(e, url));
  for (let i = 1; i < parts.length; i += 3) {
    const intertitre = propre(parts[i]);
    const niveau = Number(parts[i + 1]);
    const bloc = parts[i + 2] ?? '';
    const liste = elements(bloc);
    // Une liste sous un intertitre de rubrique (« Sport ») : ses éléments, même seul.
    if (liste.length >= 2 || (liste.length === 1 && !nomPlausible(intertitre))) { for (const e of liste) ajouter(depuisElement(e, url)); continue; }
    if (niveau === 1) continue; // le titre de la page
    const textes = [...textesDuBloc(bloc), ...liste.map(propre)];
    const c = contacts(bloc, url);
    if (!textes.length && !c.telephone && !c.email && !c.site) continue; // intertitre de rubrique, sans contenu propre
    const description = textes.filter((t) => !(c.telephone && t === c.telephone) && !(c.email && t.toLowerCase() === c.email)).join('\n').trim();
    ajouter({ nom: intertitre, description: description || null, ...c });
  }
  return dedoublonner(trouvees);
}

function dedoublonner(liste) {
  const vus = new Set();
  return liste.filter((a) => {
    const k = cleNom(a.nom);
    if (!k || vus.has(k)) return false;
    vus.add(k);
    return true;
  }).slice(0, MAX_ASSOCIATIONS);
}

// Clé stable d’une association lue sur un site : son nom normalisé.
export const cleNom = (nom) => {
  const n = normaliserNom(nom).slice(0, 200).trim();
  return n ? `nom:${n}` : null;
};

// La page « associations » d’un site : adresse, titre ou intertitre qui le dit.
const MOTIF_PAGE = /associat|vie-asso/i;
export const lienAssociations = (url) => MOTIF_PAGE.test(decodeURIComponent(new URL(url).pathname));
export function scorePage(p) {
  let s = 0;
  if (lienAssociations(p.url)) s += 3;
  if (/associations?|vie associative/i.test(p.titre ?? '')) s += 2;
  if ((p.sections ?? []).some((x) => /^(les )?associations?\b|vie associative/i.test(x.intertitre))) s += 1;
  return s;
}

// Parmi les pages lues, celle qui porte la liste : la mieux désignée, puis la
// plus fournie. Rien de désigné ⇒ null (pas de page « associations »).
export function choisirPage(pages) {
  const candidates = pages.map((p) => ({ p, score: scorePage(p) })).filter((c) => c.score > 0)
    .map((c) => ({ ...c, associations: extraireAssociations(c.p.html ?? '', c.p.url) }))
    .sort((a, b) => b.score - a.score || b.associations.length - a.associations.length);
  if (!candidates.length) return null;
  const avec = candidates.find((c) => c.associations.length);
  const c = avec ?? candidates[0];
  return { url: c.p.url, html: c.p.html ?? '', associations: c.associations };
}

// Pagination de la page des associations : une liste longue est souvent
// découpée (« 1 2 3 Suivant »). Est une page de la même liste un lien du
// même hôte qui :
//   • a la même adresse à la page près (`/page/2/`, `?page=2`, `?paged=`,
//     `?start=20`…) ;
//   • ou porte, sur la même adresse, un libellé de pagination (numéro,
//     lettre de l’index alphabétique, « Suivant », ›, ») ;
//   • ou est désigné `rel="next"` ou « Suivant », dans la même rubrique.
// Rien d’autre n’est suivi : une fiche d’association n’est pas une page.
export const MAX_PAGES_LISTE = 20;
const PARAM_PAGE = /^(page|paged|pg|p|pagenum|pageno|num|start|limitstart|offset|debut|from)$/i;
const SUIVANT = /^(?:[›»>→⟩]+ ?)?(?:page )?(?:suivante?s?|next)(?: ?[›»>→⟩]+)?$|^[›»>→⟩]{1,2}$/i;
const LIBELLE_PAGE = /^(\d{1,3}|[a-z]|[a-z] ?- ?[a-z])$/i;

// L’adresse « à la page près » : sans /page/N, sans paramètre de pagination.
function adresseListe(u) {
  const chemin = u.pathname.replace(/\/page\/\d+\/?$/i, '/').replace(/\/+$/, '') || '/';
  const params = [...u.searchParams].filter(([k]) => !PARAM_PAGE.test(k)).sort(([a], [b]) => a.localeCompare(b));
  return `${u.host}${chemin}?${new URLSearchParams(params)}`;
}
const rubrique = (u) => u.pathname.split('/').filter(Boolean)[0] ?? '';

export function liensPagination(html, base) {
  const origine = new URL(base);
  const cle = adresseListe(origine);
  const vus = new Set();
  const garder = (href, texte, rel) => {
    let u;
    try { u = new URL(decoder(href), origine); } catch { return; }
    if (u.protocol !== 'https:' || u.host !== origine.host) return;
    u.hash = '';
    if (u.href === origine.href) return;
    const meme = adresseListe(u) === cle;
    // Même chemin, et les paramètres de l’adresse de départ gardés (`?id=8`
    // désigne la rubrique d’un site à paramètres : `?id=9` en est une autre).
    const memeChemin = u.pathname.replace(/\/+$/, '') === origine.pathname.replace(/\/+$/, '')
      && [...origine.searchParams].every(([k, x]) => PARAM_PAGE.test(k) || u.searchParams.get(k) === x);
    const suivant = /\bnext\b/i.test(rel) || SUIVANT.test(texte);
    if (meme || (memeChemin && (LIBELLE_PAGE.test(texte) || suivant)) || (suivant && rubrique(u) === rubrique(origine))) vus.add(u.href);
  };
  for (const m of String(html).matchAll(/<link\b([^>]*)>/gi)) {
    const rel = (/\brel\s*=\s*["']([^"']*)/i.exec(m[1]) ?? [])[1] ?? '';
    const href = (/\bhref\s*=\s*["']([^"']+)/i.exec(m[1]) ?? [])[1];
    if (href && /\bnext\b/i.test(rel)) garder(href, '', rel);
  }
  for (const m of String(html).matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = (/\bhref\s*=\s*["']([^"']+)/i.exec(m[1]) ?? [])[1];
    if (!href) continue;
    const rel = (/\brel\s*=\s*["']([^"']*)/i.exec(m[1]) ?? [])[1] ?? '';
    const aria = (/\b(?:aria-label|title)\s*=\s*["']([^"']*)/i.exec(m[1]) ?? [])[1] ?? '';
    const texte = propre(m[2]) || propre(aria);
    garder(href, SUIVANT.test(propre(aria)) ? propre(aria) : texte, rel);
  }
  return [...vus];
}

// Associations de plusieurs pages d’une même liste : dans l’ordre, sans doublon.
export function fusionnerPages(listes) {
  const vues = new Set();
  const sortie = [];
  for (const a of listes.flat()) {
    const c = cleNom(a.nom);
    if (!c || vues.has(c)) continue;
    vues.add(c);
    sortie.push(a);
    if (sortie.length >= MAX_ASSOCIATIONS) break;
  }
  return sortie;
}
