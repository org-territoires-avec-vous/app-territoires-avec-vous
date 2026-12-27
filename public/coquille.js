// Coquille de la PWA (T05, T13).
//
// Service worker : portée = répertoire de la page (« ./ ») ; deux communes sur
// une même adresse partagée (/commune-a/, /commune-b/) ont deux service
// workers, donc deux applications installables et deux abonnements push.
//
// Actualités : deux onglets distincts, « Ma commune » et celui du territoire (à
// son nom, lu dans l’API : aucun nom écrit ici). Plus de bandeau du
// territoire sur l’accueil (retiré à la demande du porteur, 19 décembre 2026). Abonnements séparés « Ma commune » / « Mon
// territoire ».
//
// Agenda : « Ma commune » et le territoire (décision 0054), même motif d’onglets.
//
// L’essentiel (décision 0031) : logique pure dans essentiel.js (testée à part).
import { ambiance, etatMairie, fetes, heureDeParis, heureFr, libelleJours, numeroJour, pictoMeteo } from './essentiel.js';
import { feteDuJour, libelleFete } from './fete-du-jour.js';
import { LIBELLES as CARBURANTS, ORDRE as ORDRE_CARBURANTS, ageJours, distanceFr, fraicheur, jourMoisFr, libelleAge, nomStation, ordonner, prixFr, releveFr } from './carburants.js';
import { aVenir, autourExact, estSupprime, etatTrafic, libelleJour, libelleLigne, planning, prochainsParDirection, prochainAuPlusPres, quand as quandDepart, sansTempsReel, semaine } from './transports.js';

const enregistrement = 'serviceWorker' in navigator
  ? navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => null)
  : Promise.resolve(null);

const $ = (s) => document.querySelector(s);
const el = (nom, attrs = {}, ...enfants) => {
  const e = document.createElement(nom);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'texte') e.textContent = v; else e.setAttribute(k, v);
  }
  e.append(...enfants);
  return e;
};
const lireJson = (chemin, options) => fetch(chemin, options).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
// Une lecture GET n’est faite qu’une fois par chargement : l’essentiel et les
// sections (météo, déchetteries, agenda) partagent la même réponse.
const lectures = new Map();
const json = (chemin, options) => {
  if (options) return lireJson(chemin, options);
  if (!lectures.has(chemin)) lectures.set(chemin, lireJson(chemin));
  return lectures.get(chemin);
};
const dateFr = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }).format(new Date(d));
// Un instant → « 14 h 32 » / « 14 décembre 2026 à 18 h 00 » (heure de Paris).
const HEURE_PARIS = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris' });
const heureInstant = (d) => heureFr(HEURE_PARIS.format(new Date(d)));
const dateHeureFr = (d) => `${dateFr(d)} à ${heureInstant(d)}`;

// Photos d’une actualité (décision 0041, comme MAT) : une seule = une image ;
// plusieurs = galerie balayable (défilement natif) et barre ◀ « 2 / 5 » ▶ dessous.
function galerie(photos) {
  const img = (ph) => el('img', { src: ph.url, alt: ph.alt ?? '', loading: 'lazy' });
  if (photos.length === 1) return [img(photos[0])];
  const bande = el('div', { class: 'galerie', tabindex: '0', role: 'region', 'aria-label': `${photos.length} photos` }, ...photos.map(img));
  const compte = el('span', { 'aria-live': 'polite', texte: `1 / ${photos.length}` });
  bande.addEventListener('scroll', () => { compte.textContent = `${Math.round(bande.scrollLeft / Math.max(1, bande.clientWidth)) + 1} / ${photos.length}`; }, { passive: true });
  return [bande, el('p', { class: 'galerie-barre' },
    el('button', { type: 'button', 'aria-label': 'Photo précédente' }, '◀'), compte, el('button', { type: 'button', 'aria-label': 'Photo suivante' }, '▶'))];
}
function carte(p) {
  const medias = p.photos?.length ? galerie(p.photos) : [];
  if (medias.length > 1) {
    const [precedent, suivant] = medias[1].querySelectorAll('button');
    precedent.addEventListener('click', () => medias[0].scrollBy({ left: -medias[0].clientWidth, behavior: 'smooth' }));
    suivant.addEventListener('click', () => medias[0].scrollBy({ left: medias[0].clientWidth, behavior: 'smooth' }));
  }
  // Vidéo : jamais en lecture automatique, rien de chargé avant le clic.
  const video = p.video ? [el('video', { src: p.video, controls: '', preload: 'none', playsinline: '' })] : [];
  return el('article', { class: 'publication', 'data-publication': p.id },
    ...(p.commune ? [el('p', { class: 'source', texte: p.commune })] : []),
    el('h3', { texte: p.titre }),
    el('p', { class: 'date', texte: p.publie_le ? `Publié le ${dateFr(p.publie_le)}` : '' }),
    ...medias, ...video,
    el('p', { texte: p.corps }),
    ...(p.importe ? [] : [boutonJaime(p)]));
}

// « ❤️ J’aime » (comme MAT, `mat_liked_actus_v1`) : l’appareil retient ce qu’il
// a aimé ; le compteur est mis à jour tout de suite et rétabli si l’envoi échoue.
const CLE_JAIME = `tav_jaime:${new URL('.', location.href).pathname}`;
const aimees = () => { try { const v = JSON.parse(localStorage.getItem(CLE_JAIME) ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const noterAimee = (id, oui) => { try { const m = aimees(); if (oui) m[id] = 1; else delete m[id]; localStorage.setItem(CLE_JAIME, JSON.stringify(m)); } catch { /* gardé pour cette visite */ } };
function boutonJaime(p) {
  let n = Number(p.jaime) || 0;
  let aime = Boolean(aimees()[p.id]);
  const b = el('button', { type: 'button', class: 'jaime' });
  const peindre = () => {
    b.replaceChildren('❤️ J’aime', ...(n ? [el('span', { class: 'jaime-compte', texte: String(n) })] : []));
    b.setAttribute('aria-pressed', String(aime));
    b.setAttribute('aria-label', n ? `J’aime · ${n}` : 'J’aime');
  };
  peindre();
  b.addEventListener('click', async () => {
    const avant = { n, aime };
    aime = !aime; n = Math.max(0, n + (aime ? 1 : -1)); peindre(); b.disabled = true;
    try {
      const r = await json(`api/publications/${p.id}/jaime`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ aime }) });
      n = Number(r.jaime) || 0; noterAimee(p.id, aime);
    } catch { ({ n, aime } = avant); }
    peindre(); b.disabled = false;
  });
  return b;
}

function remplir(panneau, publications) {
  panneau.replaceChildren(...(publications.length ? publications.map(carte) : [el('p', { texte: 'Aucune actualité pour le moment.' })]));
}

// Communes suivies (décision 0037) : gardées sur l’appareil, par commune
// (deux communes peuvent partager une même adresse de base).
const CLE_SUIVIES = `tav_communes_suivies:${new URL('.', location.href).pathname}`;
const suivies = () => { try { const v = JSON.parse(localStorage.getItem(CLE_SUIVIES) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const ecrireSuivies = (ids) => { try { localStorage.setItem(CLE_SUIVIES, JSON.stringify(ids)); } catch { /* gardé pour cette visite */ } };

async function panneauSuivies(p) {
  const ids = suivies();
  if (!ids.length) {
    p.replaceChildren(el('p', { texte: 'Vous ne suivez aucune autre commune du territoire.' }),
      el('p', {}, el('a', { class: 'lien-communes', href: '#communes', texte: 'Choisir des communes à suivre' })));
    return;
  }
  let r;
  try { r = await lireJson(`api/publications?onglet=suivies&communes=${ids.join(',')}`); } catch {
    p.replaceChildren(el('p', { texte: INDISPONIBLE })); return;
  }
  remplir(p, r.publications);
  p.append(el('p', {}, el('a', { class: 'lien-communes', href: '#communes', texte: 'Modifier les communes suivies' })));
}

// Onglets accessibles (motif ARIA « tabs ») : flèches gauche/droite, un seul
// onglet dans l’ordre de tabulation. `prefixe` évite les identifiants en double
// entre écrans (Actualités, Agenda) présents dans la même page.
function ongletsAria(prefixe, nom, onglets) {
  const liste = el('div', { role: 'tablist', 'aria-label': nom });
  const panneaux = [];
  const boutons = onglets.map((o, i) => {
    const b = el('button', { type: 'button', role: 'tab', id: `${prefixe}onglet-${o.id}`, 'aria-controls': `${prefixe}panneau-${o.id}`, 'aria-selected': String(i === 0), tabindex: i === 0 ? '0' : '-1', texte: o.libelle });
    const p = el('div', { role: 'tabpanel', id: `${prefixe}panneau-${o.id}`, 'aria-labelledby': `${prefixe}onglet-${o.id}`, tabindex: '0' });
    if (i !== 0) p.hidden = true;
    o.charger(p);
    panneaux.push(p);
    return b;
  });
  const choisir = (i) => boutons.forEach((b, j) => {
    b.setAttribute('aria-selected', String(i === j));
    b.tabIndex = i === j ? 0 : -1;
    panneaux[j].hidden = i !== j;
    if (i === j) b.focus();
  });
  boutons.forEach((b, i) => {
    b.addEventListener('click', () => choisir(i));
    b.addEventListener('keydown', (e) => {
      const n = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (n) { e.preventDefault(); choisir((i + n + boutons.length) % boutons.length); }
    });
  });
  liste.append(...boutons);
  return [liste, ...panneaux];
}

// Pastille « non lues » sur la tuile Actualités (comme MAT, `refreshActusBadge`) :
// les publications des deux onglets qu’on n’a pas encore vues sur cet appareil ;
// ouvrir l’écran les marque vues. Repris aussi sur l’icône de l’application
// installée (`setAppBadge`), où le navigateur le permet.
const CLE_ACTUS_VUES = `tav_actus_vues:${new URL('.', location.href).pathname}`;
const actusVues = () => { try { const v = JSON.parse(localStorage.getItem(CLE_ACTUS_VUES) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
function pastilleActus(ids) {
  const vues = new Set(actusVues());
  const n = ids.filter((id) => !vues.has(id)).length;
  const nb = n > 99 ? '99+' : String(n);
  for (const a of document.querySelectorAll('a.tuile[href$="#actualites"]')) {
    a.querySelector('.pastille-non-lues')?.remove();
    a.querySelector('.non-lues-lecteur')?.remove();
    if (!n) continue;
    // Le chiffre sur l’icône (masquée aux lecteurs d’écran) ; la phrase dans le
    // libellé, car un nombre seul ne dit pas ce qu’il compte (RGAA 1.1, comme MAT).
    (a.querySelector('.tuile-icone') ?? a).append(el('span', { class: 'pastille-non-lues', texte: nb }));
    (a.querySelector('.tuile-libelle') ?? a).append(el('span', { class: 'visually-hidden non-lues-lecteur', texte: n > 1 ? ` (${nb} actualités non lues)` : ' (1 actualité non lue)' }));
  }
  try { if ('setAppBadge' in navigator) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); } catch { /* facultatif */ }
}

async function actualites() {
  const zone = $('#actualites');
  if (!zone) return;
  let commune; let territoire;
  try {
    [commune, territoire] = await Promise.all([json('api/publications'), json('api/publications?onglet=territoire')]);
  } catch {
    // Jamais un écran vide (recette, 19 décembre 2026) : la panne est dite, et on peut réessayer.
    const reessayer = el('button', { type: 'button', texte: 'Réessayer' });
    reessayer.addEventListener('click', () => { lectures.delete('api/publications'); lectures.delete('api/publications?onglet=territoire'); zone.replaceChildren(); actualites().catch(() => {}); });
    zone.replaceChildren(el('h2', { texte: 'Actualités' }), el('p', { texte: INDISPONIBLE }), reessayer);
    return;
  }
  const ids = [...new Set([...commune.publications, ...territoire.publications].map((p) => p.id))];
  const marquerVues = () => { try { localStorage.setItem(CLE_ACTUS_VUES, JSON.stringify(ids)); } catch { /* pastille gardée */ } pastilleActus(ids); };
  if (document.body.dataset.ecran === 'actualites') marquerVues(); else pastilleActus(ids);
  document.addEventListener('tav:ecran', (e) => { if (e.detail === 'actualites') marquerVues(); });
  // Rappel d’une ligne tant que les notifications ne sont pas activées.
  const barre = el('div', { class: 'notif-barre' });
  barre.hidden = true;
  rappelNotifs(barre).catch(() => {});
  document.addEventListener('tav:notifs', () => { if (!barre.contains(document.activeElement)) rappelNotifs(barre).catch(() => {}); });
  zone.replaceChildren(el('h2', { texte: 'Actualités' }), barre, ...ongletsAria('', 'Actualités', [
    { id: 'commune', libelle: 'Ma commune', charger: (p) => remplir(p, commune.publications) },
    { id: 'territoire', libelle: territoire.territoire ?? 'Territoire', charger: (p) => remplir(p, territoire.publications) },
    { id: 'suivies', libelle: 'Communes suivies', charger: (p) => { panneauSuivies(p).catch(() => {}); } },
  ]));
  document.addEventListener('tav:suivies', () => panneauSuivies($('#panneau-suivies')).catch(() => {}));
  allerPublication();
  window.addEventListener('hashchange', allerPublication);
}

// Notification touchée (#publication-<id>) : l’onglet qui la contient est
// choisi et la publication amenée à l’écran, une fois les actualités chargées.
function allerPublication() {
  const m = /^#publication-([0-9a-f-]{36})$/i.exec(location.hash);
  const article = m && document.querySelector(`#actualites article[data-publication="${m[1]}"]`);
  if (!article) return;
  const panneau = article.closest('[role="tabpanel"]');
  if (panneau?.hidden) document.getElementById(panneau.getAttribute('aria-labelledby'))?.click();
  article.classList.add('visee');
  article.tabIndex = -1;
  article.scrollIntoView({ block: 'start' });
  article.focus({ preventScroll: true });
}

// Les communes du territoire (décision 0037) : passer de l’une à l’autre (un
// lien vers son application), en suivre les actualités.
async function communes() {
  const zone = $('#communes');
  if (!zone) return;
  let r;
  try { r = await json('api/territoire/communes'); } catch {
    zone.replaceChildren(el('h2', { texte: 'Communes du territoire' }), el('p', { texte: INDISPONIBLE })); return;
  }
  const etat = el('p', { role: 'status' });
  const lien = (c) => (c.hote === location.hostname ? c.chemin : `https://${c.hote}${c.chemin}`);
  const liste = el('ul', { class: 'communes' }, ...r.communes.map((c) => {
    if (c.ici) return el('li', { 'aria-current': 'true' }, el('span', { class: 'nom', texte: c.nom }), el('span', { class: 'ici', texte: 'Vous êtes ici' }));
    const id = `suivre-${c.id}`;
    const caseSuivre = el('input', { type: 'checkbox', role: 'switch', id });
    caseSuivre.checked = suivies().includes(c.id);
    caseSuivre.addEventListener('change', () => {
      const ids = new Set(suivies());
      if (caseSuivre.checked) ids.add(c.id); else ids.delete(c.id);
      ecrireSuivies([...ids]);
      etat.textContent = caseSuivre.checked ? `Vous suivez ${c.nom}.` : `Vous ne suivez plus ${c.nom}.`;
      document.dispatchEvent(new CustomEvent('tav:suivies'));
    });
    return el('li', {},
      el('a', { class: 'nom', href: lien(c), texte: `${c.nom}` }),
      el('label', { class: 'suivre', for: id }, caseSuivre, el('span', { texte: 'Suivre ses actualités' })));
  }));
  zone.replaceChildren(
    el('h2', { texte: r.territoire ? `Communes de ${r.territoire}` : 'Communes du territoire' }),
    el('p', { texte: 'Touchez le nom d’une commune pour ouvrir son application. Les actualités des communes suivies s’affichent dans l’onglet « Communes suivies » des actualités ; si vos notifications sont activées, vous êtes aussi prévenu de leurs publications.' }),
    r.communes.length > 1 ? liste : el('p', { texte: 'Aucune autre commune du territoire n’a encore son application.' }),
    etat);
}

// Services du territoire (T26, décision 0057) : les fiches de
// l’intercommunalité qui s’affichent dans cette commune, par catégorie. Rien
// d’inventé : sans horaires, renvoi au contact ; sans coordonnées, pas de distance.
const dateLongue = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }).format(new Date(d));
async function services() {
  const zone = $('#services');
  if (!zone) return;
  let base;
  try { base = await json('api/services'); } catch {
    zone.replaceChildren(el('h2', { texte: 'Services du territoire' }), el('p', { texte: INDISPONIBLE })); return;
  }
  // « Autour de moi » (décision 0075) : lieux mesurés depuis la position,
  // services rangés du plus proche au plus loin dans leur catégorie ; un
  // service itinérant ou sans lieu situé n’a pas de distance : en fin de liste.
  let r = base; let avis = '';
  const depuis = () => (r.autour === 'moi' ? 'de vous' : 'de la mairie');
  const lieu = (l) => el('li', {}, el('span', { 'aria-hidden': 'true', texte: '📍 ' }),
    l.itinerant ? `${l.libelle} (service itinérant)` : l.distance_km === null ? l.libelle : `${l.libelle}, à ${kmFr(l.distance_km)} ${depuis()}`);
  const plusProche = (s) => {
    const d = s.lieux.filter((l) => !l.itinerant && l.distance_km !== null).map((l) => l.distance_km);
    return d.length ? Math.min(...d) : Infinity;
  };
  const fiche = (s) => el('article', { class: 'publication service' },
    el('h4', { texte: s.nom }),
    ...(s.description ? [el('p', { texte: s.description })] : []),
    el('ul', { class: 'lieux' }, ...(r.autour === 'moi' ? [...s.lieux].sort((a, b) => (a.itinerant || a.distance_km === null ? Infinity : a.distance_km) - (b.itinerant || b.distance_km === null ? Infinity : b.distance_km)) : s.lieux).map(lieu)),
    s.horaires
      ? el('p', { class: 'horaires-service' }, el('strong', { texte: `Horaires (mis à jour le ${dateLongue(s.horaires_maj_le)}) : ` }), s.horaires)
      : el('p', { texte: 'Jours et horaires : renseignez-vous auprès du service.' }),
    el('p', { class: 'contacts' },
      ...(s.telephone ? [el('a', { href: `tel:${s.telephone.replace(/[^\d+]/g, '')}` }, el('span', { 'aria-hidden': 'true', texte: '📞 ' }), s.telephone)] : []),
      ...(s.email ? [el('a', { href: `mailto:${s.email}` }, el('span', { 'aria-hidden': 'true', texte: '✉️ ' }), s.email)] : []),
      ...(s.site ? [el('a', { href: s.site, rel: 'noopener' }, el('span', { 'aria-hidden': 'true', texte: '🔗 ' }), `Page du service ${s.nom}`)] : []),
      ...(!s.telephone && !s.email && !s.site ? ['Contact du service : non indiqué ; la mairie peut vous orienter.'] : [])));
  const etat = el('p', { role: 'status', class: 'aide' });
  const contenu = el('div', {});
  const afficher = () => {
    suivreHors(r.autour === 'moi');
    const groupes = Object.entries(r.categories).map(([code, libelle]) => {
      const liste = r.services.filter((s) => s.categorie === code);
      if (r.autour === 'moi') liste.sort((a, b) => plusProche(a) - plusProche(b) || a.nom.localeCompare(b.nom, 'fr'));
      return [libelle, liste];
    }).filter(([, l]) => l.length);
    const sansDistance = r.services.filter((s) => plusProche(s) === Infinity).length;
    etat.textContent = [avis, r.autour === 'moi'
      ? `Services rangés du plus proche au plus loin de vous, à vol d’oiseau.${sansDistance ? ` ${sansDistance} service${sansDistance > 1 ? 's' : ''} itinérant${sansDistance > 1 ? 's' : ''} ou sans lieu situé : sans distance, en fin de liste.` : ''}`
      : ''].filter(Boolean).join(' ');
    contenu.replaceChildren(...groupes.flatMap(([libelle, liste]) => [el('h3', { texte: libelle }), ...liste.map(fiche)]));
  };
  if (!base.services.length) {
    zone.replaceChildren(el('h2', { texte: 'Services du territoire' }),
      el('p', { texte: `Les services de ${base.territoire ?? 'l’intercommunalité'} ouverts aux habitants de la commune.` }),
      el('div', { class: 'etat-vide' }, el('p', { texte: 'Aucun service de l’intercommunalité n’est encore renseigné pour la commune.' })));
    return;
  }
  const filtres = ouChercher('services', { api: 'services', avis: 'Position indisponible : distances depuis la mairie.', etat,
    montrer: (x, a) => { r = x ?? base; avis = a; afficher(); } });
  zone.replaceChildren(
    el('h2', { texte: 'Services du territoire' }),
    el('p', { texte: `Les services de ${base.territoire ?? 'l’intercommunalité'} ouverts aux habitants de la commune.` }),
    el('div', { class: 'filtres' }, filtres), etat, contenu);
  afficher();
}

// Associations et entreprises (T31, décision 0068) : lues sur le site de la
// commune et dans Sirene, publiées sans relecture. Chaque liste dit sa source
// et sa date ; rien d’inventé (un contact absent ne s’affiche pas). Au-delà de
// dix fiches, un champ de recherche filtre par nom, activité ou texte.
function contactsAnnuaire(f) {
  const liens = [
    ...(f.telephone ? [el('a', { href: `tel:${f.telephone.replace(/[^\d+]/g, '')}` }, el('span', { 'aria-hidden': 'true', texte: '📞 ' }), f.telephone)] : []),
    ...(f.email ? [el('a', { href: `mailto:${f.email}` }, el('span', { 'aria-hidden': 'true', texte: '✉️ ' }), f.email)] : []),
    ...(f.site ? [el('a', { href: f.site, rel: 'noopener' }, el('span', { 'aria-hidden': 'true', texte: '🔗 ' }), `Site de ${f.nom}`)] : []),
  ];
  return liens.length ? [el('p', { class: 'contacts' }, ...liens)] : [];
}
function rechercheAnnuaire(id, libelle, cartes, compte) {
  if (cartes.length <= 10) return [];
  const champRecherche = el('input', { id, type: 'search', autocomplete: 'off' });
  const statut = el('p', { role: 'status', class: 'aide' });
  champRecherche.addEventListener('input', () => {
    const t = champRecherche.value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    let n = 0;
    for (const c of cartes) {
      const ok = !t || c.dataset.texte.includes(t);
      c.hidden = !ok;
      if (ok) n += 1;
    }
    for (const g of compte) { g.hidden = !g.cartes.some((c) => !c.hidden); g.ouvrir?.(Boolean(t)); }
    statut.textContent = t ? `${n} résultat${n > 1 ? 's' : ''}` : '';
  });
  return [el('p', { class: 'recherche-annuaire' }, el('label', { for: id, texte: libelle }), champRecherche), statut];
}
// « C’est mon association / mon entreprise » et « Mon association n’y est
// pas » : deux étapes, la demande (un code part par e-mail) puis le code. Le
// code part à l’adresse déjà connue de la fiche s’il y en a une : la réponse
// ne la montre que masquée. Rien n’attend la mairie.
let numeroFormulaire = 0;
function formulaireInteresse(genre, fiche, rafraichir) {
  const n = (numeroFormulaire += 1);
  const id = (k) => `interesse-${n}-${k}`;
  const declarer = !fiche;
  const asso = genre === 'association';
  const champ = (k, libelle, attrs = {}, aide = null) => el('p', {},
    el('label', { for: id(k), texte: libelle }),
    el(attrs.multiligne ? 'textarea' : 'input', { id: id(k), name: k, ...(attrs.multiligne ? { rows: '3', maxlength: '1000' } : { type: 'text' }), ...Object.fromEntries(Object.entries(attrs).filter(([a]) => a !== 'multiligne')) }),
    ...(aide ? [el('span', { class: 'aide', texte: aide })] : []));
  const statut = el('p', { role: 'status', class: 'aide' });
  const choix = declarer ? null : el('fieldset', {},
    el('legend', { texte: 'Je souhaite' }),
    el('p', {}, el('input', { type: 'radio', name: id('action'), id: id('completer'), value: 'completer', checked: '' }),
      el('label', { for: id('completer'), texte: ' compléter la fiche' })),
    el('p', {}, el('input', { type: 'radio', name: id('action'), id: id('retirer'), value: 'retirer' }),
      el('label', { for: id('retirer'), texte: ' demander le retrait de la fiche' })));
  const complements = el('div', {},
    ...(declarer ? [champ('nom', 'Nom de l’association', { required: '', maxlength: '200' }), champ('activite', 'Activité (facultatif)', { maxlength: '200' })] : []),
    champ('description', 'Présentation (facultatif)', { multiligne: true }),
    champ('telephone', 'Téléphone à afficher (facultatif)', { type: 'tel', maxlength: '30', autocomplete: 'off' }),
    champ('email_public', 'E-mail à afficher (facultatif)', { type: 'email', maxlength: '254', autocomplete: 'off' }),
    champ('site', 'Site internet à afficher (facultatif, en https)', { type: 'url', maxlength: '500' }));
  choix?.addEventListener('change', () => { complements.hidden = choix.querySelector('input:checked').value === 'retirer'; });
  const demande = el('form', {},
    champ('identifiant', asso ? 'Numéro RNA de l’association (commence par W)' : 'Numéro SIRET de l’établissement (14 chiffres)',
      { required: '', maxlength: '20', autocomplete: 'off' }, asso ? 'Il figure sur le récépissé de la préfecture et sur le Journal officiel.' : 'Il figure sur vos factures et sur l’avis de situation Sirene.'),
    ...(choix ? [choix] : []), complements,
    champ('email', 'Votre adresse e-mail, pour recevoir le code', { type: 'email', maxlength: '254', autocomplete: 'email' },
      'Si la fiche porte déjà une adresse e-mail, c’est à elle que le code est envoyé.'),
    el('button', { type: 'submit', texte: 'Recevoir le code' }));
  const confirmation = el('form', { hidden: '' },
    champ('code', 'Code reçu par e-mail (6 chiffres)', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7', required: '' }),
    el('button', { type: 'submit', texte: 'Valider' }));
  let jeton = null;
  demande.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = (k) => demande.elements[k]?.value ?? '';
    const action = declarer ? 'declarer' : choix.querySelector('input:checked').value;
    const corps = { genre, action, cle: fiche?.cle, identifiant: v('identifiant'), email: v('email'),
      ...(action !== 'retirer' && { nom: v('nom'), activite: v('activite'), description: v('description'), telephone: v('telephone'), email_public: v('email_public'), site: v('site') }) };
    statut.textContent = 'Envoi…';
    const r = await fetch('api/annuaire/demande', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) }).catch(() => null);
    const d = await r?.json().catch(() => null);
    if (!r?.ok) { statut.textContent = d?.erreur ? `Impossible : ${d.erreur}.` : 'Envoi impossible, réessayez plus tard.'; return; }
    jeton = d.demande;
    demande.hidden = true;
    confirmation.hidden = false;
    statut.textContent = `Un code a été envoyé à ${d.envoye_a}${d.adresse_connue ? ', l’adresse déjà connue de cette fiche' : ''}. Il est valable 15 minutes.`;
    confirmation.elements.code.focus();
  });
  confirmation.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const r = await fetch('api/annuaire/confirmer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ demande: jeton, code: confirmation.elements.code.value }) }).catch(() => null);
    const d = await r?.json().catch(() => null);
    if (!r?.ok) { statut.textContent = d?.erreur ? `Impossible : ${d.erreur}.` : 'Validation impossible, réessayez.'; return; }
    confirmation.hidden = true;
    statut.textContent = { completer: 'C’est fait : la fiche est complétée.', retirer: 'C’est fait : la fiche est retirée de l’annuaire.', declarer: 'C’est fait : l’association est publiée.' }[d.action];
    setTimeout(rafraichir, 1500);
  });
  const resume = declarer ? 'Votre association n’y est pas ?' : (asso ? 'C’est mon association' : 'C’est mon entreprise');
  return el('details', { class: 'interesse' }, el('summary', { texte: resume }), demande, confirmation, statut);
}
const recharger = (chemin, fn) => () => { lectures.delete(chemin); fn(); };
const mentionComplete = (f, asso) => (f.declaree ? [el('p', { class: 'aide', texte: 'Déclarée par l’association.' })]
  : f.complete ? [el('p', { class: 'aide', texte: asso ? 'Complété par l’association.' : 'Complété par l’entreprise.' })] : []);

const texteRecherche = (f) => [f.nom, f.activite, f.description].filter(Boolean).join(' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

async function associations() {
  const zone = $('#associations');
  if (!zone) return;
  let r;
  try { r = await json('api/annuaire/associations'); } catch {
    zone.replaceChildren(el('h2', { texte: 'Associations' }), el('p', { texte: INDISPONIBLE })); return;
  }
  const rafraichir = recharger('api/annuaire/associations', associations);
  const declarer = formulaireInteresse('association', null, rafraichir);
  if (!r.fiches.length) {
    zone.replaceChildren(el('h2', { texte: 'Associations' }),
      el('div', { class: 'etat-vide' }, el('p', { texte: 'La liste des associations n’est pas encore publiée par la mairie.' })), declarer);
    return;
  }
  const cartes = r.fiches.map((f) => {
    const c = el('article', { class: 'publication service' },
      el('h3', { texte: f.nom }),
      ...(f.activite && f.declaree ? [el('p', { texte: f.activite })] : []),
      ...(f.description ? [el('p', { texte: f.description })] : []),
      ...contactsAnnuaire(f), ...mentionComplete(f, true), formulaireInteresse('association', f, rafraichir));
    c.dataset.texte = texteRecherche(f);
    return c;
  });
  zone.replaceChildren(
    el('h2', { texte: 'Associations' }),
    el('p', { class: 'aide', texte: `Telles que la mairie les présente sur le site de la commune${r.lu_le ? ` (lu le ${dateLongue(r.lu_le)})` : ''}.` }),
    ...(r.source_url ? [el('p', { class: 'lien-source' }, el('a', { href: r.source_url, rel: 'noopener' },
      el('span', { 'aria-hidden': 'true', texte: '🔗 ' }), 'Page des associations sur le site de la commune'))] : []),
    ...rechercheAnnuaire('recherche-associations', 'Rechercher une association', cartes, []),
    ...cartes, declarer);
}

// Conseil municipal (T32, décision 0070), le trombinoscope de MAT : une grille
// de vignettes, la fiche d’un élu dans une fenêtre (photo, fonction, délégation,
// commissions par rôle). Rien d’inventé : sans photo, les initiales ; un champ
// absent ne s’affiche pas ; une liste vide le dit.
const PICTOS_ROLE = { president: '👑', titulaire: '✅', suppleant: '🪪', delegue: '🎯', referent: '🎯', membre: '👥' };
function ficheElu(e, roles, origine) {
  const d = $('#fiche-elu');
  if (!d?.showModal) return;
  const nom = `${e.prenom} ${e.nom}`;
  const n = Object.values(e.commissions).reduce((s, l) => s + l.length, 0);
  const blocs = Object.entries(e.commissions).map(([role, liste]) => el('section', { class: 'urg-bloc' },
    el('h3', {}, el('span', { 'aria-hidden': 'true', texte: `${PICTOS_ROLE[role] ?? '•'} ` }), roles[role] ?? role),
    el('ul', {}, ...liste.map((c) => el('li', { texte: c })))));
  d.querySelector('.panneau-corps').replaceChildren(
    ...(e.photo ? [el('img', { class: 'fiche-elu-photo', src: e.photo, alt: `Photo de ${nom}` })] : []),
    el('p', { class: 'fiche-elu-nom', id: 'fiche-elu-nom', texte: nom }),
    el('p', { class: 'fiche-elu-fonction', texte: e.fonction }),
    ...(e.delegation ? [el('p', { class: 'fiche-elu-delegation' }, el('span', { 'aria-hidden': 'true', texte: '🏷️ ' }), e.delegation)] : []),
    ...(n ? [el('p', { class: 'aide', texte: `Commissions et représentations : ${n} participation${n > 1 ? 's' : ''}` }), ...blocs] : []));
  d.onclose = () => { if (origine?.isConnected) origine.focus(); };
  d.querySelector('.fermer').onclick = () => d.close();
  d.showModal();
}
async function conseil() {
  const zone = $('#conseil');
  if (!zone) return;
  let r;
  try { r = await json('api/conseil'); } catch {
    zone.replaceChildren(el('h2', { texte: 'Conseil municipal' }), el('p', { texte: INDISPONIBLE })); return;
  }
  if (!r.elus.length) {
    zone.replaceChildren(el('h2', { texte: 'Conseil municipal' }),
      el('div', { class: 'etat-vide' }, el('p', { texte: 'La liste des élus n’est pas encore publiée par la mairie.' })));
    return;
  }
  const initiales = (e) => `${e.prenom[0] ?? ''}${e.nom[0] ?? ''}`.toUpperCase();
  const vignette = (e) => {
    const b = el('button', { type: 'button', class: 'trombi-elu', 'aria-haspopup': 'dialog' },
      el('span', { class: 'trombi-cadre', 'aria-hidden': 'true' },
        e.vignette ? el('img', { src: e.vignette, alt: '', loading: 'lazy', decoding: 'async', width: '360', height: '360' }) : el('span', { class: 'trombi-initiales', texte: initiales(e) })),
      el('span', { class: `trombi-fonction${/^maire\b/i.test(e.fonction) ? ' maire' : ''}`, texte: e.fonction }),
      el('span', { class: 'trombi-nom' }, e.prenom, el('span', { texte: e.nom })));
    b.addEventListener('click', () => ficheElu(e, r.roles, b));
    return el('li', {}, b);
  };
  zone.replaceChildren(
    el('h2', { texte: 'Conseil municipal' }),
    el('p', { class: 'aide', texte: `${r.elus.length} élu${r.elus.length > 1 ? 's' : ''}. Touchez une photo pour voir la fonction, la délégation et les commissions.` }),
    el('ul', { class: 'trombi-grille' }, ...r.elus.map(vignette)));
}

const ICONES_SECTEUR = {
  Agriculture: '🌾', 'Artisanat et fabrication': '🧰', 'Bâtiment et travaux': '🏗️', Commerces: '🛍️',
  'Automobile et transport': '🚗', 'Restauration et hébergement': '🍽️', 'Santé et social': '🩺', Services: '🤝',
  'Sport et loisirs': '⚽', 'Autres activités': '🏷️',
};
async function entreprises() {
  const zone = $('#entreprises');
  if (!zone) return;
  let r;
  try { r = await json('api/annuaire/entreprises'); } catch {
    zone.replaceChildren(el('h2', { texte: 'Entreprises et services' }), el('p', { texte: INDISPONIBLE })); return;
  }
  if (!r.fiches.length) {
    zone.replaceChildren(el('h2', { texte: 'Entreprises et services' }),
      el('div', { class: 'etat-vide' }, el('p', { texte: 'La liste des entreprises de la commune n’est pas encore disponible.' })));
    return;
  }
  // Par secteur (déduit du code NAF par le serveur), « Autres activités » en
  // dernier ; dans un secteur, par activité puis par nom.
  const AUTRES = 'Autres activités';
  const parSecteur = new Map();
  for (const f of r.fiches) {
    const k = f.secteur ?? AUTRES;
    if (!parSecteur.has(k)) parSecteur.set(k, []);
    parSecteur.get(k).push(f);
  }
  const ordre = ([a], [b]) => (a === AUTRES) - (b === AUTRES) || a.localeCompare(b, 'fr');
  const groupes = [...parSecteur].sort(ordre).map(([titre, liste]) => {
    liste.sort((a, b) => (a.activite ?? '').localeCompare(b.activite ?? '', 'fr') || a.nom.localeCompare(b.nom, 'fr'));
    const cartes = liste.map((f) => {
      const c = el('article', { class: 'publication service' },
        el('h4', { texte: f.nom }),
        ...(f.activite ? [el('p', { class: 'activite-annuaire', texte: f.activite })] : []),
        ...(f.adresse ? [el('p', {}, el('span', { 'aria-hidden': 'true', texte: '📍 ' }), f.adresse)] : []),
        ...(f.description ? [el('p', { texte: f.description })] : []),
        ...contactsAnnuaire(f), ...mentionComplete(f, false), formulaireInteresse('entreprise', f, recharger('api/annuaire/entreprises', entreprises)));
      c.dataset.texte = texteRecherche(f);
      return c;
    });
    // Un secteur = un volet replié (comme les catégories de MEL) : on voit
    // d’un coup d’œil les secteurs et leur nombre, on ouvre celui qu’on cherche.
    const bloc = el('details', { class: 'secteur-annuaire' },
      el('summary', {},
        el('span', { class: 'secteur-icone', 'aria-hidden': 'true', texte: ICONES_SECTEUR[titre] ?? '🏷️' }),
        el('h3', { texte: titre }),
        el('span', { class: 'secteur-nombre', texte: `${cartes.length} ${cartes.length > 1 ? 'fiches' : 'fiche'}` })),
      ...cartes);
    return { bloc, cartes };
  });
  const toutes = groupes.flatMap((g) => g.cartes);
  // Une recherche ouvre les secteurs où elle trouve, les vider les referme.
  const compte = groupes.map((g) => ({ cartes: g.cartes, set hidden(v) { g.bloc.hidden = v; }, ouvrir(o) { g.bloc.open = o; } }));
  zone.replaceChildren(
    el('h2', { texte: 'Entreprises et services' }),
    el('p', { class: 'aide', texte: `Les entreprises de la commune qui accueillent du public, d’après le répertoire Sirene de l’Insee${r.lu_le ? ` (lu le ${dateLongue(r.lu_le)})` : ''}.` }),
    ...rechercheAnnuaire('recherche-entreprises', 'Rechercher une entreprise ou une activité', toutes, compte),
    ...groupes.map((g) => g.bloc));
}

// Agenda (T23) : événements à venir de la commune et ceux du territoire qu’elle relaie.
const quand = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(new Date(d));
async function agenda() {
  const zone = $('#agenda');
  if (!zone) return;
  // Deux lectures indépendantes : une panne de l’une n’empêche pas l’autre.
  const [r, t] = await Promise.all([json('api/agenda').catch(() => null), json('api/agenda/territoire').catch(() => null)]);
  // Pavé de date (jour, mois) : décoratif, la date complète reste écrite dessous.
  const pave = (d) => {
    const f = (o) => new Intl.DateTimeFormat('fr-FR', { ...o, timeZone: 'Europe/Paris' }).format(new Date(d));
    return el('div', { class: 'pave-date', 'aria-hidden': 'true' }, el('b', { texte: f({ day: 'numeric' }) }), el('span', { texte: f({ month: 'short' }).replace('.', '') }));
  };
  const carte = (e, origine = null) => el('article', { class: 'publication evenement' },
    ...(e.debut ? [pave(e.debut)] : []),
    el('div', { class: 'evenement-corps' },
      el('h3', { texte: e.titre }),
      // La première photo de la publication (recette : « je pensais que la photo serait reprise »).
      ...(e.photos?.[0]?.url ? [el('img', { class: 'evenement-photo', src: e.photos[0].url, alt: e.photos[0].alt ?? '', loading: 'lazy' })] : []),
      el('p', { class: 'date', texte: e.debut ? quand(e.debut) : 'Date indisponible' }),
      ...(origine ? [el('p', { class: 'origine' }, el('span', { 'aria-hidden': 'true', texte: '🏘️ ' }), origine)] : []),
      ...(e.lieu ? [el('p', {}, el('span', { 'aria-hidden': 'true', texte: '📍 ' }), `Lieu : ${e.lieu}`)] : []),
      ...(e.corps ? [el('p', { texte: e.corps })] : [])));

  const panneauCommune = (p) => {
    if (!r) { p.replaceChildren(el('p', { texte: INDISPONIBLE })); return; }
    p.replaceChildren(...(r.evenements.length ? r.evenements.map((e) => carte(e)) : [el('p', { texte: 'Aucun événement à venir.' })]));
  };

  // Tout le territoire (décision 0054) : chaque manifestation dit d’où elle
  // vient et à quelle distance (entre mairies). « Autour de nous » filtre au
  // rayon choisi par la mairie ; une distance inconnue n’est jamais devinée :
  // la manifestation reste dans « Tout le territoire », et son absence est dite.
  const panneauTerritoire = (p) => {
    if (!t) { p.replaceChildren(el('p', { texte: INDISPONIBLE })); return; }
    const origine = (e) => {
      if (e.canal === 'territoire') return t.territoire ?? 'Intercommunalité';
      if (e.ici) return `${e.commune} (ma commune)`;
      return e.distance_km === null ? e.commune : `${e.commune}, à ${String(e.distance_km).replace('.', ',')} km`;
    };
    const dansRayon = (e) => e.canal === 'territoire' || e.ici || (e.distance_km !== null && e.distance_km <= t.rayon_km);
    let filtre = 'tout';
    const liste = el('div', {});
    const etat = el('p', { role: 'status', class: 'aide' });
    const rendre = () => {
      const vus = filtre === 'tout' ? t.evenements : t.evenements.filter(dansRayon);
      const inconnues = filtre === 'tout' ? 0 : t.evenements.filter((e) => e.canal === 'commune' && !e.ici && e.distance_km === null).length;
      liste.replaceChildren(...(vus.length ? vus.map((e) => carte(e, origine(e))) : [el('p', { texte: 'Aucune manifestation à venir.' })]));
      etat.textContent = `${vus.length} manifestation${vus.length > 1 ? 's' : ''} à venir.`
        + (inconnues ? ` ${inconnues} dont la distance est inconnue : voir « Tout le territoire ».` : '');
    };
    const choix = [['tout', 'Tout le territoire'], ['autour', `Autour de nous (${t.rayon_km} km)`]].map(([v, l]) => {
      const b = el('button', { type: 'button', class: 'cat-btn', 'aria-pressed': String(v === filtre), texte: l });
      b.addEventListener('click', () => { filtre = v; for (const x of choix) x.setAttribute('aria-pressed', String(x === b)); rendre(); });
      return b;
    });
    p.replaceChildren(el('div', { class: 'filtres' }, groupeFiltre('agenda', 'Où chercher', ...choix)), etat, liste);
    rendre();
  };

  zone.replaceChildren(el('h2', { texte: 'Agenda' }), ...ongletsAria('agenda-', 'Agenda', [
    { id: 'commune', libelle: 'Ma commune', charger: panneauCommune },
    { id: 'territoire', libelle: t?.territoire ?? 'Territoire', charger: panneauTerritoire },
  ]));
}

// Objets trouvés (décision 0091) : la liste de la mairie, du plus récent au plus
// ancien. Une panne se dit ; elle ne se lit jamais « aucun objet ».
async function objetsTrouves() {
  const zone = $('#objets-trouves');
  if (!zone) return;
  const r = await json('api/objets-trouves').catch(() => null);
  const titre = el('h2', { texte: 'Objets trouvés' });
  if (!r) { zone.replaceChildren(titre, el('p', { texte: 'Objets trouvés indisponibles pour l’instant.' })); return; }
  const contact = el('p', { class: 'objets-contact' }, 'Vous reconnaissez un objet, ou vous en avez trouvé un ? ', el('a', { href: '#mairie', texte: 'Contactez la mairie' }), '. Une description vous sera demandée avant toute remise.');
  zone.replaceChildren(titre, contact, ...(r.objets.length
    ? r.objets.map((o) => el('article', { class: 'publication objet-trouve' },
      el('h3', { texte: o.nom }),
      ...(o.photo ? [el('img', { src: o.photo, alt: `Photo : ${o.nom}`, loading: 'lazy' })] : []),
      el('p', { class: 'date', texte: `Trouvé le ${dateLongue(`${o.trouve_le}T12:00:00Z`)}` }),
      ...(o.lieu ? [el('p', { texte: `Lieu : ${o.lieu}` })] : [])))
    : [el('div', { class: 'etat-vide' }, el('p', { texte: 'Aucun objet trouvé n’est signalé par la mairie en ce moment.' }))]));
}

// Marchés du territoire (T27, décision 0057) : « Ma commune » et le territoire,
// comme l’agenda. Les passages (aujourd’hui, demain, cette semaine) sont
// calculés par le serveur en dates de calendrier de Paris ; une date annulée
// reste affichée, « annulé », avec son motif. Un marché sans passage cette
// semaine reste nommé, avec ses jours : une absence ne se remarque pas.
const JOURS_MARCHE = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const GROUPES_MARCHE = [['aujourdhui', 'Aujourd’hui'], ['demain', 'Demain'], ['semaine', 'Cette semaine']];
const heureMarche = (h) => { const [hh, mm] = h.split(':'); return `${Number(hh)} h${mm === '00' ? '' : ` ${mm}`}`; };
const jourMarche = (d) => { const t = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`)); return t[0].toUpperCase() + t.slice(1); };
async function marches() {
  const zone = $('#marches');
  if (!zone) return;
  const r = await json('api/marches').catch(() => null);
  const titre = el('h2', { texte: 'Marchés' });
  if (!r) { zone.replaceChildren(titre, el('p', { texte: INDISPONIBLE })); return; }
  // « Autour de moi » (décision 0075) : la distance se dit depuis vous, y compris pour la commune de l’adresse.
  let deVous = false;
  const origine = (m) => {
    const nom = m.ici ? `${m.commune} (ma commune)` : m.commune;
    if (deVous) return m.distance_km === null ? `${nom}, distance inconnue` : `${nom}, à ${kmFr(m.distance_km)} de vous`;
    if (m.ici) return nom;
    return m.distance_km === null ? m.commune : `${m.commune}, à ${kmFr(m.distance_km)}`;
  };
  const periode = (m) => (m.du ? `Du ${dateFr(`${m.du}T12:00:00Z`)} au ${dateFr(`${m.au}T12:00:00Z`)}` : 'Toute l’année');
  const jours = (m) => m.jours.map((j) => JOURS_MARCHE[j - 1]).join(', ');
  const carte = (m, p, avecOrigine) => el('article', { class: `publication marche${p?.annule ? ' annule' : ''}` },
    el('h4', { texte: m.nom }),
    el('p', { class: 'date', texte: p
      ? `${p.ecart > 1 ? `${jourMarche(p.date)}, de` : 'De'} ${heureMarche(m.heure_debut)} à ${heureMarche(m.heure_fin)}`
      : `Le ${jours(m)}, de ${heureMarche(m.heure_debut)} à ${heureMarche(m.heure_fin)} — ${periode(m)}` }),
    ...(p?.annule ? [el('p', { class: 'annulation', texte: `Annulé ce jour-là : ${p.motif}` })] : []),
    ...(avecOrigine ? [el('p', { class: 'origine' }, el('span', { 'aria-hidden': 'true', texte: '🏘️ ' }), origine(m))] : []),
    el('p', {}, el('span', { 'aria-hidden': 'true', texte: '📍 ' }), `Lieu : ${m.lieu}`),
    // Relevé par l’office de tourisme (décision 0067) : la source et sa date, jamais tues.
    ...(m.source ? [el('p', { class: 'marche-source' }, 'Source : ',
      lienExterne(m.source.url, m.source.libelle),
      ` (relevé le ${dateFr(`${m.source.releve}T12:00:00Z`)})`)] : []));
  const rendre = (liste, avecOrigine) => {
    const blocs = [];
    for (const [g, libelle] of GROUPES_MARCHE) {
      const items = liste.flatMap((m) => m.passages.filter((p) => p.groupe === g).map((p) => [m, p]))
        .sort(([a, x], [b, y]) => x.date.localeCompare(y.date) || a.heure_debut.localeCompare(b.heure_debut));
      if (items.length) blocs.push(el('h3', { texte: libelle }), ...items.map(([m, p]) => carte(m, p, avecOrigine)));
    }
    const autres = liste.filter((m) => !m.passages.length);
    if (autres.length) blocs.push(el('h3', { texte: 'Pas de marché cette semaine' }), ...autres.map((m) => carte(m, null, avecOrigine)));
    return blocs.length ? blocs : [el('p', { texte: 'Aucun marché renseigné.' })];
  };
  const panneauCommune = (p) => p.replaceChildren(...rendre(r.marches.filter((m) => m.ici), false));
  // « Autour de nous » au rayon de la mairie (décision 0054) ; une distance
  // inconnue n’est jamais devinée : le marché reste dans « Tout le territoire ».
  // « Autour de moi » (décision 0075) : le même rayon, mesuré depuis votre
  // position ; un marché sans position connue sort du filtre, et il est compté.
  const panneauTerritoire = (p) => {
    const dansRayon = (m) => m.ici || (m.distance_km !== null && m.distance_km <= r.rayon_km);
    let filtre = 'tout'; let autour = null; let avis = '';
    const liste = el('div', {});
    const etat = el('p', { role: 'status', class: 'aide' });
    const afficher = () => {
      deVous = filtre === 'moi';
      suivreHors(deVous);
      const source = filtre === 'moi' ? autour.marches : r.marches;
      const vus = filtre === 'tout' ? source : filtre === 'moi'
        ? source.filter((m) => m.distance_km !== null && m.distance_km <= r.rayon_km).sort((a, b) => a.distance_km - b.distance_km)
        : source.filter(dansRayon);
      const inconnues = filtre === 'tout' ? 0 : source.filter((m) => (filtre === 'moi' || !m.ici) && m.distance_km === null).length;
      liste.replaceChildren(...rendre(vus, true));
      etat.textContent = [avis, `${vus.length} marché${vus.length > 1 ? 's' : ''}${filtre === 'moi' ? ` à ${r.rayon_km} km de vous au plus, à vol d’oiseau` : ''}.`
        + (inconnues ? ` ${inconnues} dont la distance est inconnue : voir « Tout le territoire ».` : '')].filter(Boolean).join(' ');
    };
    const choix = [['tout', 'Tout le territoire', ''], ['autour', `Autour de nous (${r.rayon_km} km)`, '🏛️ '], ['moi', `Autour de moi (${r.rayon_km} km)`, '📍 ']].map(([v, l, i]) => {
      const b = el('button', { type: 'button', class: 'cat-btn', 'aria-pressed': String(v === filtre) }, ...(i ? [el('span', { 'aria-hidden': 'true', texte: i })] : []), l);
      b.addEventListener('click', async () => {
        avis = '';
        if (v === 'moi') {
          etat.textContent = 'Recherche de votre position…';
          try { autour = await lireAutour('marches', await positionDeLaVisite()); } catch {
            autour = null; avis = 'Position indisponible : marchés autour de la mairie.';
          }
        }
        filtre = v === 'moi' && !autour ? 'autour' : v;
        choix.forEach((x, k) => x.setAttribute('aria-pressed', String(['tout', 'autour', 'moi'][k] === filtre)));
        afficher();
      });
      return b;
    });
    p.replaceChildren(el('div', { class: 'filtres' }, groupeFiltre('marches', 'Où chercher', ...choix)), etat, liste);
    afficher();
  };
  zone.replaceChildren(titre, ...ongletsAria('marches-', 'Marchés', [
    { id: 'commune', libelle: 'Ma commune', charger: panneauCommune },
    { id: 'territoire', libelle: r.territoire ?? 'Territoire', charger: panneauTerritoire },
  ]));
}

// Événements — sorties autour de nous (décision 0072), l’écran « Événements
// locaux » de MAT : dans le rayon de la mairie, l’agenda du territoire et les
// agendas OpenAgenda suivis par l’intercommunalité, un événement une seule
// fois, triés par date. Chaque carte dit d’où vient l’événement et à quelle
// distance ; un agenda en panne et les doublons écartés sont nommés.
async function sorties() {
  const zone = $('#sorties');
  if (!zone) return;
  const titre = el('h2', { texte: 'Événements' });
  const base = await json('api/sorties').catch(() => null);
  if (!base) { zone.replaceChildren(titre, el('p', { texte: INDISPONIBLE })); return; }
  // « Autour de moi » (décision 0075) : le rayon de la mairie, mesuré depuis
  // votre position ; seuls les événements déjà lus pour le territoire existent.
  let r = base; let avis = '';
  const pave = (d) => {
    const f = (o) => new Intl.DateTimeFormat('fr-FR', { ...o, timeZone: 'Europe/Paris' }).format(new Date(d));
    return el('div', { class: 'pave-date', 'aria-hidden': 'true' }, el('b', { texte: f({ day: 'numeric' }) }), el('span', { texte: f({ month: 'short' }).replace('.', '') }));
  };
  const origine = (e) => {
    const moi = r.autour === 'moi';
    if (e.source === 'openagenda') return `${e.ville ?? 'Lieu'}, à ${kmFr(e.distance_km)}${moi ? ' de vous' : ''} — agenda « ${e.agenda} »`;
    if (e.source === 'territoire') return e.commune ?? 'Intercommunalité';
    const nom = e.ici ? `${e.commune} (ma commune)` : e.commune;
    if (moi) return e.distance_km === null ? nom : `${nom}, à ${kmFr(e.distance_km)} de vous`;
    if (e.ici) return nom;
    return `${e.commune}, à ${kmFr(e.distance_km)}`;
  };
  const carte = (e) => el('article', { class: 'publication evenement' }, pave(e.debut),
    el('div', { class: 'evenement-corps' },
      el('h3', { texte: e.titre }),
      el('p', { class: 'date', texte: quand(e.debut) }),
      el('p', { class: 'origine' }, el('span', { 'aria-hidden': 'true', texte: '🏘️ ' }), origine(e)),
      ...(e.lieu ? [el('p', {}, el('span', { 'aria-hidden': 'true', texte: '📍 ' }), `Lieu : ${e.lieu}`)] : []),
      ...(e.lien ? [el('p', {}, lienExterne(e.lien, 'Voir sur OpenAgenda'))] : [])));
  const intro = el('p', { class: 'aide' });
  const notes = el('div', {});
  const etat = el('p', { role: 'status', class: 'aide' });
  const liste = el('div', {});
  const afficher = () => {
    const moi = r.autour === 'moi';
    suivreHors(moi);
    intro.textContent = moi
      ? `Sorties et événements dans un rayon de ${r.rayon_km} km autour de vous, à vol d’oiseau.`
      : `Sorties et événements dans un rayon de ${r.rayon_km} km autour de ${r.commune ?? 'la mairie'}.`;
    const n = [];
    if (moi) n.push('Seuls les événements lus pour le territoire s’affichent : loin de lui, la liste peut être incomplète.');
    else if (!r.mairie_situee) n.push('La position de la mairie n’est pas connue : seuls les événements de la commune s’affichent.');
    if (!r.agendas.length) n.push('Aucun agenda extérieur n’est encore suivi par l’intercommunalité : seules les manifestations du territoire s’affichent.');
    for (const a of r.agendas.filter((x) => x.en_panne)) {
      n.push(`L’agenda « ${a.nom} » n’a pas pu être relu${a.lu_le ? ` : événements lus le ${dateHeureFr(a.lu_le)}` : ''}.`);
    }
    notes.replaceChildren(...n.map((x) => el('p', { class: 'aide', texte: x })));
    etat.textContent = [avis, `${r.evenements.length} événement${r.evenements.length > 1 ? 's' : ''} à venir.`
      + (r.doublons ? ` ${r.doublons} doublon${r.doublons > 1 ? 's' : ''} écarté${r.doublons > 1 ? 's' : ''} (même jour, même titre).` : '')].filter(Boolean).join(' ');
    liste.replaceChildren(...(r.evenements.length ? r.evenements.map(carte)
      : [el('p', { texte: moi ? 'Aucun événement à venir autour de vous.' : 'Aucun événement à venir autour de nous.' })]));
  };
  const sources = base.agendas.length
    ? [el('p', { class: 'aide', texte: `Sources : agenda du territoire, et ${base.agendas.map((a) => `« ${a.nom} »`).join(', ')} (OpenAgenda).` })]
    : [];
  const filtres = ouChercher('sorties', { api: 'sorties', avis: 'Position indisponible : événements autour de la mairie.', etat,
    montrer: (x, a) => { r = x ?? base; avis = a; afficher(); } });
  zone.replaceChildren(titre, intro, el('div', { class: 'filtres' }, filtres), notes, etat, liste, ...sources);
  afficher();
}

// Carburants (T29, décision 0058) : les stations dans le rayon de la mairie,
// ou « Autour de moi » (position arrondie à deux décimales, envoyée dans le
// corps de la demande, jamais enregistrée). Distance à vol d’oiseau, écrite
// en toutes lettres ; relevé le plus récent de chaque station, avec son âge en
// jours de calendrier ; un carburant écarté est nommé. Hors ligne : les
// derniers prix gardés sur le téléphone, avec leur date.
// Filtres rangés en blocs titrés dans une carte `.filtres` (porteur, 14 décembre
// 2026 : « tout est mélangé ») : un titre visible par groupe, qui nomme aussi le
// groupe pour la lecture d’écran. Carburants, Bus et trains, Agenda.
function groupeFiltre(ecran, nom, ...bs) {
  const id = `${ecran}-filtre-${nom.normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase()}`;
  return el('div', { class: 'filtre' }, el('p', { id, class: 'libelle-choix', texte: nom }),
    el('div', { class: 'choix-boutons', role: 'group', 'aria-labelledby': id }, ...bs));
}
// Position de la visite (décision 0075) : obtenue par un « Autour de moi »,
// gardée EN MÉMOIRE DE LA PAGE seulement (ni localStorage, ni cookie, ni cache
// du service worker), 10 minutes au plus ; les autres écrans la réutilisent
// sans redemander, un rechargement l’efface. Elle part arrondie à deux
// décimales (≈ 1 km) ; la position exacte ne sert qu’ici (distance aux arrêts).
// Une demande laissée sans réponse (ni accord ni refus) ne bloque pas l’écran :
// au bout de 20 s, échec.
const DUREE_POSITION_MS = 10 * 60_000;
let positionVisite = null;
const arrondie = (p) => ({ latitude: Math.round(p.latitude * 100) / 100, longitude: Math.round(p.longitude * 100) / 100 });
function positionDeLaVisite() {
  if (positionVisite && Date.now() - positionVisite.le < DUREE_POSITION_MS) return Promise.resolve(positionVisite);
  return new Promise((ok, ko) => {
    if (!navigator.geolocation) { ko(new Error('absente')); return; }
    const delai = setTimeout(() => ko(new Error('sans réponse')), 20_000);
    navigator.geolocation.getCurrentPosition((p) => {
      clearTimeout(delai);
      positionVisite = { latitude: p.coords.latitude, longitude: p.coords.longitude, le: Date.now() };
      ok(positionVisite);
    }, (e) => { clearTimeout(delai); ko(e); }, { timeout: 10_000, maximumAge: 120_000 });
  });
}
const lireAutour = (api, p) => json(api ? `api/${api}/autour` : 'api/autour', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(arrondie(p)) });
// Hors du territoire (décision 0088) : sous « Autour de moi », une fenêtre dit à
// l’habitant que l’application est celle d’un autre territoire et qu’il peut en
// parler à sa mairie. Une fois par visite, jamais à l’accueil ; aucun e-mail. La
// commune du point est demandée une fois par position ; une panne n’est pas
// retenue (l’écran suivant réessaie) et n’affiche rien.
let communeDuPoint = null;
function horsTerritoire(p) {
  if (communeDuPoint?.p !== p) {
    const demande = { p };
    demande.r = lireAutour('', p).then((r) => (r.commune?.invitation ? r.commune : null))
      .catch(() => { if (communeDuPoint === demande) communeDuPoint = null; return null; });
    communeDuPoint = demande;
  }
  return communeDuPoint.r;
}
// Le téléphone ne retient que « déjà montrée », le temps de la visite : ni la
// position, ni la commune.
const CLE_HORS_TERRITOIRE = 'tav_hors_territoire_vu';
let horsTerritoireVu = false;
const dejaMontree = () => { try { return horsTerritoireVu || Boolean(sessionStorage.getItem(CLE_HORS_TERRITOIRE)); } catch { return horsTerritoireVu; } };
function fenetreHorsTerritoire({ nom, invitation: { page, depuis } }) {
  const d = $('#hors-territoire');
  if (!d?.showModal || document.querySelector('dialog[open]')) return;
  horsTerritoireVu = true;
  try { sessionStorage.setItem(CLE_HORS_TERRITOIRE, '1'); } catch { /* mémoire de la page */ }
  d.querySelector('#titre-hors-territoire').textContent = `Bienvenue, vous êtes à ${nom} !`;
  d.querySelector('[data-role="ou"]').textContent = `Ici, vous êtes en dehors du territoire de cette application${depuis ? `, qui est celle de ${depuis}` : ''}. Les informations proches de vous peuvent être incomplètes.`;
  const lien = d.querySelector('a');
  lien.hidden = !page;
  if (page) lien.href = page;
  d.querySelectorAll('.fermer, [data-action="continuer"]').forEach((b) => { b.onclick = () => d.close(); });
  d.showModal();
}
// Appelée par chaque écran à l’affichage : `true` = « Autour de moi ». Le dernier
// appel l’emporte (retour à la mairie, autre écran).
let dernierSuivi = 0;
async function suivreHors(moi) {
  dernierSuivi += 1;
  const appel = dernierSuivi;
  const p = positionVisite;
  if (!moi || !p || dejaMontree()) return;
  const ecran = document.body.dataset.ecran;
  const commune = await horsTerritoire(p);
  if (commune && appel === dernierSuivi && ecran && ecran === document.body.dataset.ecran) fenetreHorsTerritoire(commune);
}
// « Où chercher » (décisions 0058, 0075) : « Autour de la mairie » / « Autour
// de moi ». `montrer(r, avis)` reçoit la réponse lue autour de la position, ou
// null (la mairie) avec l’avis à dire : refus, absence ou panne ⇒ la mairie.
function ouChercher(ecran, { api, avis, etat, montrer }) {
  const moi = el('button', { type: 'button', class: 'cat-btn', 'aria-pressed': 'false' }, el('span', { 'aria-hidden': 'true', texte: '📍 ' }), 'Autour de moi');
  const mairie = el('button', { type: 'button', class: 'cat-btn', 'aria-pressed': 'true' }, el('span', { 'aria-hidden': 'true', texte: '🏛️ ' }), 'Autour de la mairie');
  const mode = (m) => { moi.setAttribute('aria-pressed', String(m === 'moi')); mairie.setAttribute('aria-pressed', String(m !== 'moi')); };
  moi.addEventListener('click', async () => {
    etat.textContent = 'Recherche de votre position…';
    try {
      const r = await lireAutour(api, await positionDeLaVisite());
      mode('moi'); montrer(r, '');
    } catch {
      mode('mairie'); montrer(null, avis);
    }
  });
  mairie.addEventListener('click', () => { mode('mairie'); montrer(null, ''); });
  return groupeFiltre(ecran, 'Où chercher', mairie, moi);
}
const kmFr = (d) => `${String(d).replace('.', ',')} km`;

const CLE_CARBURANT = 'tav_carburant';
const CLE_PRIX_CARBURANTS = `tav_carburants:${new URL('.', location.href).pathname}`;
async function carburants() {
  const zone = $('#carburants');
  if (!zone) return;
  const titre = el('h2', { texte: 'Carburants' });
  const garder = (d) => { try { localStorage.setItem(CLE_PRIX_CARBURANTS, JSON.stringify({ le: new Date().toISOString(), d })); } catch { /* affiché quand même */ } };
  const garde = () => { try { const v = JSON.parse(localStorage.getItem(CLE_PRIX_CARBURANTS) ?? 'null'); return v?.d?.stations ? v : null; } catch { return null; } };
  let hors = null;
  let d = await json('api/carburants').then((x) => { garder(x); return x; }).catch(() => null);
  if (!d) { hors = garde(); d = hors?.d ?? null; }
  if (!d) { zone.replaceChildren(titre, el('p', { texte: INDISPONIBLE })); return; }
  let carburant = (() => { try { const v = localStorage.getItem(CLE_CARBURANT); return CARBURANTS[v] ? v : 'gazole'; } catch { return 'gazole'; } })();
  let tri = 'prix';
  let avis = '';
  const etat = el('p', { role: 'status', class: 'aide' });
  const liste = el('div', {});
  const boutons = (nom, choix, actuel, changer) => {
    const bs = choix.map(([v, l]) => {
      const b = el('button', { type: 'button', class: 'cat-btn', 'aria-pressed': String(v === actuel()), texte: l });
      b.addEventListener('click', () => { changer(v); for (const x of bs) x.setAttribute('aria-pressed', String(x === b)); afficher(); });
      return b;
    });
    return groupe(nom, ...bs);
  };
  const groupe = (nom, ...bs) => groupeFiltre('carburants', nom, ...bs);
  const depuis = () => (d.autour === 'moi' ? 'de vous' : 'de la mairie');
  const carte = (v) => el('article', { class: `publication station ${fraicheur(v.age)}`.trim() },
    el('h3', { texte: nomStation(v.station) }),
    el('p', { class: 'prix-carburant', texte: `${CARBURANTS[carburant]} : ${prixFr(v.prix)}` }),
    el('p', { class: 'date', texte: `${libelleAge(ageJours(v.maj))} — ${releveFr(v.maj)}` }),
    ...(v.station.nom || v.station.enseigne ? [el('p', {}, el('span', { 'aria-hidden': 'true', texte: '📍 ' }), `${v.station.adresse}, ${v.station.ville}`)] : []),
    el('p', { class: 'origine' }, el('span', { 'aria-hidden': 'true', texte: '📏 ' }),
      v.station.distance_km === null ? 'Distance inconnue (position de la station non fournie par la source)'
        : `À ${distanceFr(v.station.distance_km)} ${depuis()}, à vol d’oiseau`));
  // « Voir la carte » (porteur, 13 décembre 2026) : la carte double la liste,
  // elle ne la remplace pas ; elle suit le carburant, le tri et le mode choisis.
  const fond = el('div', { class: 'carte-signalements carte-stations', role: 'region', 'aria-label': 'Carte des stations', hidden: true });
  const boutonCarte = el('button', { type: 'button', class: 'cat-btn', 'aria-expanded': 'false', 'aria-controls': 'carte-stations' },
    el('span', { 'aria-hidden': 'true', texte: '🗺️ ' }), 'Voir la carte');
  fond.id = 'carte-stations';
  let carteStations = null;
  const dessinerCarte = async (o) => {
    carteStations?.remove(); carteStations = null;
    if (fond.hidden) return;
    const vues = [...o.classees, ...o.sansPosition].map((v) => ({
      station: v.station,
      titre: nomStation(v.station),
      etiquette: prixFr(v.prix),
      detail: `${CARBURANTS[carburant]} : ${prixFr(v.prix)} — ${libelleAge(ageJours(v.maj))}${v.station.distance_km === null ? '' : ` — à ${distanceFr(v.station.distance_km)} ${depuis()}`}`,
    }));
    const centre = d.centre ? { ...d.centre, libelle: d.autour === 'moi' ? 'Vous (position arrondie)' : 'La mairie' } : null;
    try {
      const { dessinerCarteStations } = await import('./carte-signalements.js');
      carteStations = await dessinerCarteStations(fond, vues, centre);
      if (!carteStations) fond.replaceChildren(el('p', { class: 'aide', texte: 'Aucune station à placer sur la carte : la source ne donne pas leur position.' }));
    } catch {
      fond.replaceChildren(el('p', { class: 'aide', texte: 'Carte indisponible pour le moment (hors ligne ?). La liste ci-dessous reste à jour.' }));
    }
  };
  boutonCarte.addEventListener('click', () => {
    fond.hidden = !fond.hidden;
    boutonCarte.setAttribute('aria-expanded', String(!fond.hidden));
    boutonCarte.lastChild.textContent = fond.hidden ? 'Voir la carte' : 'Masquer la carte';
    afficher();
  });
  const afficher = () => {
    suivreHors(d.autour === 'moi');
    const o = ordonner(d.stations, carburant, tri);
    dessinerCarte(o);
    const blocs = o.classees.map(carte);
    if (o.sansPosition.length) blocs.push(el('h3', { texte: 'Sans position connue : non classées par distance' }), ...o.sansPosition.map(carte));
    if (o.ecartees.length) {
      blocs.push(el('h3', { texte: 'Prix non réévalués' }), el('ul', {}, ...o.ecartees.map((v) => el('li', {
        texte: `${nomStation(v.station)} : ${CARBURANTS[carburant]} non réévalué depuis le ${jourMoisFr(v.maj)} — non affiché (la station a déclaré d’autres prix depuis).` }))));
    }
    if (!blocs.length) blocs.push(el('div', { class: 'etat-vide' }, el('p', { texte: `Aucun prix de ${CARBURANTS[carburant]} dans ce rayon.` })));
    liste.replaceChildren(...blocs);
    const n = o.classees.length + o.sansPosition.length;
    etat.textContent = [
      avis,
      hors ? `Hors ligne : derniers prix gardés sur ce téléphone, lus le ${dateFr(hors.le)}.` : '',
      d.autour === 'mairie' && !d.mairie_situee ? 'Position de la mairie inconnue : seules les stations de la commune sont affichées, sans distance.' : '',
      `${n} station${n > 1 ? 's' : ''} à ${d.rayon_km} km ${depuis()} au plus, à vol d’oiseau, avec un prix de ${CARBURANTS[carburant]}.`,
      `Classées par relevé le plus récent, puis ${tri === 'distance' ? 'par distance' : 'par prix croissant'} ; un relevé ancien est grisé.`,
      o.absentes ? `${o.absentes} autre${o.absentes > 1 ? 's' : ''} sans prix de ${CARBURANTS[carburant]} déclaré.` : '',
    ].filter(Boolean).join(' ');
  };
  // « Autour de moi » : la position du téléphone, arrondie avant l’envoi ;
  // refus, absence ou panne ⇒ retour à la mairie, en le disant.
  const moi = el('button', { type: 'button', class: 'cat-btn', 'aria-pressed': 'false' }, el('span', { 'aria-hidden': 'true', texte: '📍 ' }), 'Autour de moi');
  const mairie = el('button', { type: 'button', class: 'cat-btn', 'aria-pressed': 'true' }, el('span', { 'aria-hidden': 'true', texte: '🏛️ ' }), 'Autour de la mairie');
  const mode = (m) => { moi.setAttribute('aria-pressed', String(m === 'moi')); mairie.setAttribute('aria-pressed', String(m !== 'moi')); };
  // La position de la visite (décision 0075) : demandée une fois, réutilisée.
  moi.addEventListener('click', async () => {
    etat.textContent = 'Recherche de votre position…';
    try {
      const r = await lireAutour('carburants', await positionDeLaVisite());
      d = r; hors = null; avis = ''; mode('moi');
    } catch {
      avis = 'Position indisponible : stations autour de la mairie.'; mode('mairie');
    }
    afficher();
  });
  mairie.addEventListener('click', async () => {
    const r = await json('api/carburants', { cache: 'no-store' }).catch(() => null);
    if (r) { d = r; hors = null; garder(r); }
    avis = ''; mode('mairie'); afficher();
  });
  zone.replaceChildren(titre,
    el('div', { class: 'filtres' },
      groupe('Où chercher', mairie, moi),
      boutons('Carburant', ORDRE_CARBURANTS.map((c) => [c, CARBURANTS[c]]), () => carburant, (v) => { carburant = v; try { localStorage.setItem(CLE_CARBURANT, v); } catch { /* choix valable pour cette visite */ } }),
      boutons('Trier par', [['prix', 'Moins cher'], ['distance', 'Plus proche']], () => tri, (v) => { tri = v; })),
    el('div', { class: 'choix-boutons' }, boutonCarte),
    etat, fond, liste,
    el('p', { class: 'aide', texte: `Prix du flux public national${d.lu_le ? `, lu le ${dateFr(d.lu_le)}` : ''}. Chaque station déclare ses prix elle-même, carburant par carburant.` }),
    d.stations.some((s) => s.enseigne && !s.nom) ? el('p', { class: 'aide', texte: 'Enseignes : © les contributeurs d’OpenStreetMap (ODbL), reliées aux stations par leur identifiant officiel.' }) : '');
  afficher();
}

// Bus et trains (T30, décision 0062), repris de l’écran « Bus Rémi » de MAT :
// prochains départs de chaque arrêt, puis planning sur 7 jours, arrêt par
// arrêt, une ligne par direction. Les horaires viennent des sources publiques
// (Rémi, SNCF), lus chaque jour par la plateforme : leur date de lecture est
// toujours dite. Info trafic (décision 0063) : retards, suppressions et
// alertes quand un flux temps réel existe et a été lu il y a moins de 15 min ;
// sinon c’est dit. Hors ligne : les derniers horaires gardés sur le téléphone,
// avec leur date, sans l’info trafic (elle n’est plus d’actualité).
const CLE_TRANSPORTS = `tav_transports:${new URL('.', location.href).pathname}`;
const maintenantParis = () => {
  const p = heureDeParis(new Date());
  return { date: p.date, heure: `${String(Math.floor(p.minutes / 60)).padStart(2, '0')}:${String(p.minutes % 60).padStart(2, '0')}` };
};
async function lireTransports() {
  const d = await json('api/transports').catch(() => null);
  if (d) { try { localStorage.setItem(CLE_TRANSPORTS, JSON.stringify({ le: new Date().toISOString(), d })); } catch { /* affiché quand même */ } return { d, hors: null }; }
  try { const v = JSON.parse(localStorage.getItem(CLE_TRANSPORTS) ?? 'null'); return v?.d?.arrets ? { d: sansTempsReel(v.d), hors: v.le } : { d: null, hors: null }; } catch { return { d: null, hors: null }; }
}
async function transports() {
  const zone = $('#transports');
  if (!zone) return;
  const titre = el('h2', { texte: 'Bus et trains' });
  let { d, hors } = await lireTransports();
  if (!d) { zone.replaceChildren(titre, el('p', { texte: INDISPONIBLE })); return; }
  // « Autour de moi » (porteur, 14 décembre 2026), comme les carburants :
  // position arrondie envoyée, distance exacte recalculée ici ; refus ou
  // panne ⇒ retour à la mairie, en le disant.
  let avis = '';
  const etat = el('p', { role: 'status', class: 'aide' });
  const contenu = el('div', {});
  const moi = el('button', { type: 'button', class: 'cat-btn', 'aria-pressed': 'false' }, el('span', { 'aria-hidden': 'true', texte: '📍 ' }), 'Autour de moi');
  const mairie = el('button', { type: 'button', class: 'cat-btn', 'aria-pressed': 'true' }, el('span', { 'aria-hidden': 'true', texte: '🏛️ ' }), 'Autour de la mairie');
  const mode = (m) => { moi.setAttribute('aria-pressed', String(m === 'moi')); mairie.setAttribute('aria-pressed', String(m !== 'moi')); };
  moi.addEventListener('click', async () => {
    etat.textContent = 'Recherche de votre position…';
    try {
      const p = await positionDeLaVisite();
      const r = await lireAutour('transports', p);
      d = { ...r, arrets: autourExact(r.arrets, p) };
      hors = null; avis = ''; mode('moi');
    } catch {
      avis = 'Position indisponible : arrêts autour de la mairie.'; mode('mairie');
    }
    afficher();
  });
  mairie.addEventListener('click', async () => {
    const r = await lireTransports();
    if (r.d) ({ d, hors } = r);
    avis = ''; mode('mairie'); afficher();
  });
  const nomArret = (a) => (a.train ? `Gare de ${a.nom}` : a.nom);
  // « Voir la carte » (porteur, 20 décembre 2026), comme les carburants : la
  // carte double la liste, elle ne la remplace pas, et suit le mode choisi.
  const fond = el('div', { class: 'carte-signalements carte-stations', role: 'region', 'aria-label': 'Carte des arrêts', hidden: true });
  fond.id = 'carte-arrets';
  const boutonCarte = el('button', { type: 'button', class: 'cat-btn', 'aria-expanded': 'false', 'aria-controls': 'carte-arrets' },
    el('span', { 'aria-hidden': 'true', texte: '🗺️ ' }), 'Voir la carte');
  let carteArrets = null;
  const dessinerCarte = async () => {
    carteArrets?.remove(); carteArrets = null;
    if (fond.hidden) return;
    const depuis = d.autour === 'moi' ? 'de vous' : 'de la mairie';
    const vues = d.arrets.map((a) => {
      const lignes = [...new Set(a.departs.map(libelleLigne))].sort((x, y) => x.localeCompare(y, 'fr'));
      return {
        station: a,
        titre: nomArret(a),
        etiquette: `${a.train ? '🚆' : '🚌'} ${nomArret(a)}`,
        detail: [lignes.length ? `Lignes : ${lignes.join(', ')}` : 'Aucun départ dans les 7 prochains jours',
          a.distance_km === null ? '' : `à ${distanceFr(a.distance_km)} ${depuis}, à vol d’oiseau`].filter(Boolean).join(' — '),
      };
    });
    const centre = d.centre ? { ...d.centre, libelle: d.autour === 'moi' ? 'Vous (position arrondie)' : 'La mairie' } : null;
    try {
      const { dessinerCarteStations } = await import('./carte-signalements.js');
      carteArrets = await dessinerCarteStations(fond, vues, centre);
      if (!carteArrets) fond.replaceChildren(el('p', { class: 'aide', texte: 'Aucun arrêt à placer sur la carte : leur position n’est pas connue.' }));
    } catch {
      fond.replaceChildren(el('p', { class: 'aide', texte: 'Carte indisponible pour le moment (hors ligne ?). La liste ci-dessous reste à jour.' }));
    }
  };
  boutonCarte.addEventListener('click', () => {
    fond.hidden = !fond.hidden;
    boutonCarte.setAttribute('aria-expanded', String(!fond.hidden));
    boutonCarte.lastChild.textContent = fond.hidden ? 'Voir la carte' : 'Masquer la carte';
    dessinerCarte();
  });
  const afficher = () => {
    suivreHors(d.autour === 'moi');
    etat.textContent = avis;
    dessinerCarte();
    const ici = maintenantParis();
    const depuis = d.autour === 'moi' ? 'de vous' : 'de la mairie';
    const distance = (a) => (a.distance_km === null ? '' : `À ${distanceFr(a.distance_km)} ${depuis}, à vol d’oiseau`);
    const blocs = [];
    if (hors) blocs.push(el('p', { role: 'status', class: 'aide', texte: `Hors ligne : derniers horaires gardés sur ce téléphone, lus le ${dateFr(hors)}.` }));
    if (!d.arrets.length) {
      blocs.push(el('div', { class: 'etat-vide' }, el('p', { texte: d.autour === 'moi'
        ? 'Aucun arrêt de car à 2 km ni gare à 10 km de vous dans les horaires lus (ils ne le sont qu’autour des communes servies).'
        : d.mairie_situee
          ? 'Aucun arrêt de car ni gare près de la mairie dans les horaires publiés.'
          : 'Position de la mairie inconnue : les arrêts proches ne peuvent pas être choisis.' })));
    } else {
      blocs.push(...infoTrafic(d, nomArret));
      blocs.push(el('h3', { texte: 'Prochains départs' }));
      for (const a of d.arrets) {
        const prochains = prochainsParDirection(a.departs, ici);
        blocs.push(el('article', { class: 'publication transport-arret' },
          el('h3', {}, el('span', { 'aria-hidden': 'true', texte: a.train ? '🚆 ' : '🚌 ' }), nomArret(a)),
          ...(distance(a) ? [el('p', { class: 'date', texte: distance(a) })] : []),
          prochains.length
            ? el('ul', { class: 'transport-departs' }, ...prochains.map((x) => {
              const t = etatTrafic(x);
              return el('li', {},
                el('span', { class: 'direction', texte: `${libelleLigne(x)} → ${x.destination ?? 'destination non précisée'}` }),
                el('span', { class: 'heures', texte: quandDepart(x, ici) }),
                ...(t ? [el('span', { class: `trafic${x.etat ? ' supprime' : x.retard_min > 0 ? ' retard' : ''}`, texte: t })] : []),
                ...(x.supprimes?.length ? [el('span', { class: 'trafic supprime', texte: `${x.supprimes.length > 1 ? 'Supprimés' : 'Supprimé'} : ${x.supprimes.map((s) => quandDepart(s, ici)).join(', ')}` })] : []));
            }))
            : el('p', { texte: 'Aucun départ dans les 7 prochains jours.' })));
      }
      // Transport à la demande : un lien vers le réseau, sans horaire recopié (MAT les écrivait à la main).
      for (const s of d.sources.filter((x) => x.lien_tad)) {
        blocs.push(el('article', { class: 'publication' },
          el('h3', {}, el('span', { 'aria-hidden': 'true', texte: '🚐 ' }), 'Transport à la demande'),
          el('p', { texte: `Le réseau ${s.libelle} propose aussi un transport à la demande, sur réservation : jours, secteurs et réservation sur son site.` }),
          el('p', {}, el('a', { href: s.lien_tad, target: '_blank', rel: 'noopener', texte: 'Réserver · En savoir plus' }))));
      }
      blocs.push(el('h3', { texte: 'Planning sur 7 jours' }));
      for (const jour of semaine(d.aujourdhui)) {
        const arrets = d.arrets.map((a) => {
          const p = planning(a.departs, jour);
          return [el('h4', { texte: nomArret(a) }), p.length
            ? el('ul', { class: 'transport-departs' }, ...p.map((x) => el('li', {},
              el('span', { class: 'direction', texte: `${libelleLigne(x)} → ${x.destination ?? 'destination non précisée'}` }),
              el('span', { class: 'heures', texte: x.heures.join(' · ') }))))
            : el('p', { texte: 'Aucun départ.' })];
        }).flat();
        blocs.push(el('article', { class: `publication transport-jour${jour === d.aujourdhui ? ' aujourdhui' : ''}` },
          el('h3', { texte: libelleJour(jour, d.aujourdhui) }), ...arrets));
      }
    }
    // Les sources, toujours datées ; une lecture ancienne ou en échec se dit.
    for (const s of d.sources) {
      const lu = s.reussite_le ? `lus le ${dateFr(s.reussite_le)}` : 'pas encore lus';
      const vieux = !s.reussite_le || Date.now() - Date.parse(s.reussite_le) > 3 * 86_400_000
        || (s.echec_le && Date.parse(s.echec_le) > Date.parse(s.reussite_le));
      const flux = (d.trafic?.flux ?? []).filter((f) => f.source === s.id);
      const rt = !flux.length ? ' Retards et suppressions ne sont pas affichés.'
        : flux.every((f) => f.frais) ? ` Retards, suppressions et alertes : info trafic de ${s.libelle}, lue à ${heureInstant(flux.map((f) => f.lu_le).sort()[0])}.`
          : ' Info trafic indisponible pour le moment : retards et suppressions ne sont pas affichés.';
      blocs.push(el('p', { class: 'aide' },
        `Horaires théoriques publiés par ${s.libelle}, ${lu}.${vieux ? ' La dernière mise à jour n’a pas abouti : ils peuvent avoir changé.' : ''}${rt}`,
        ...(s.site ? [' ', el('a', { href: s.site, target: '_blank', rel: 'noopener', texte: 'Site officiel' })] : [])));
    }
    contenu.replaceChildren(...blocs);
  };
  zone.replaceChildren(titre, el('div', { class: 'filtres' }, groupeFiltre('transports', 'Où chercher', mairie, moi)),
    ...(d.arrets.length ? [el('div', { class: 'choix-boutons' }, boutonCarte)] : []), etat, fond, contenu);
  afficher();
}

// La clé publique VAPID en base64url → octets.
const octets = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

// Notifications (décisions 0022, 0037) : un seul état, montré à trois endroits
// — l’écran Actualités (deux interrupteurs, en tête), le bloc de l’accueil, et
// la proposition qui suit l’installation (comme MAT). Choix gardés sur
// l’appareil. Les communes suivies (écran « Changer de commune ») sont
// notifiées dès que les notifications sont actives : suivre, c’est être prévenu.
const CLE_NOTIFS = `tav_notifications:${new URL('.', location.href).pathname}`;
const CLE_NOTIFS_PROPOSEES = `tav_notifications_proposees:${new URL('.', location.href).pathname}`;
const lireChoixNotifs = () => { try { return JSON.parse(localStorage.getItem(CLE_NOTIFS) ?? 'null'); } catch { return null; } };
let pushPret = null;
// Clé du serveur et service worker : null si les notifications sont impossibles
// ici (navigateur sans push, iPhone sans installation, serveur sans clés).
function preparerPush() {
  pushPret ??= (async () => {
    if (!('Notification' in window)) return null;
    const reg = await enregistrement;
    if (!reg?.pushManager) return null;
    try { const { cle, vigilance } = await json('api/push/cle'); return { reg, cle, vigilance }; } catch { return null; }
  })();
  return pushPret;
}
// Actives = permission accordée, abonnement présent, et au moins un choix enregistré.
async function etatNotifs() {
  const p = await preparerPush();
  if (!p) return { dispo: false };
  const choix = lireChoixNotifs();
  const sub = Notification.permission === 'granted' ? await p.reg.pushManager.getSubscription().catch(() => null) : null;
  return { dispo: true, refusees: Notification.permission === 'denied', ma_commune: Boolean(sub && choix?.ma_commune), mon_territoire: Boolean(sub && choix?.mon_territoire), vigilance: (sub && choix?.vigilance) || null, abonne: Boolean(sub) };
}
// Enregistre les choix ; `demander` : geste de l’habitant, qui peut ouvrir la
// demande d’autorisation du navigateur. Rend false si le navigateur refuse.
// `vigilance` : niveau minimum des alertes météo (2 à 4), null = aucune ; absent = inchangé.
async function enregistrerNotifs(c, demander) {
  const p = await preparerPush();
  if (!p) return false;
  const vigilance = c.vigilance === undefined ? (await etatNotifs()).vigilance : c.vigilance;
  if (demander && Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') return false;
  if (Notification.permission !== 'granted') return false;
  let sub = await p.reg.pushManager.getSubscription();
  if (!sub && !demander) return false;
  // Première visite d’une commune : son service worker vient d’être enregistré
  // et n’est pas encore actif ; s’abonner avant lève « no active Service Worker ».
  if (!sub && !p.reg.active) await Promise.race([navigator.serviceWorker.ready, new Promise((r) => { setTimeout(r, 10000); })]);
  sub ??= await p.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: octets(p.cle) });
  const s = sub.toJSON();
  await json('api/push/abonnement', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: s.endpoint, keys: s.keys, ma_commune: c.ma_commune, mon_territoire: c.mon_territoire, communes_suivies: suivies(), vigilance }),
  });
  try { localStorage.setItem(CLE_NOTIFS, JSON.stringify({ ma_commune: c.ma_commune, mon_territoire: c.mon_territoire, vigilance, niveau: vigilance ?? lireChoixNotifs()?.niveau })); } catch { /* valable pour cette visite */ }
  document.dispatchEvent(new CustomEvent('tav:notifs'));
  return true;
}
let nomTerritoire = null;
const BLOQUEES = 'Notifications bloquées par le navigateur : autorisez-les dans ses réglages.';
// Réglages, dans la fenêtre « Personnalisation » (comme MAT, menu des
// notifications) : deux interrupteurs (ma commune, l’intercommunalité) au format
// des autres options, et un lien vers les communes à suivre.
async function reglagesNotifs(zone) {
  const e = await etatNotifs();
  if (nomTerritoire === null) {
    try { ({ territoire: nomTerritoire } = await json('api/publications?onglet=territoire')); } catch { /* libellé générique */ }
  }
  const message = el('p', { role: 'status', class: 'perso-note' });
  const inter = (cle, titre, detail) => {
    const c = el('input', { type: 'checkbox', role: 'switch', id: `notif-${cle}` });
    c.checked = e[cle];
    c.addEventListener('change', async () => {
      const actuel = await etatNotifs();
      const choix = { ma_commune: actuel.ma_commune, mon_territoire: actuel.mon_territoire, [cle]: c.checked };
      try {
        if (await enregistrerNotifs(choix, true)) message.textContent = c.checked ? `Notifications activées : ${titre}.` : `Notifications désactivées : ${titre}.`;
        else { c.checked = false; message.textContent = BLOQUEES; }
      } catch { c.checked = !c.checked; message.textContent = 'Enregistrement impossible pour le moment.'; }
    });
    return el('label', { class: 'option', for: c.id },
      el('span', { class: 'option-texte' }, el('span', { class: 'option-titre', texte: titre }), el('span', { class: 'option-detail', texte: detail })),
      c, el('span', { class: 'interrupteur', 'aria-hidden': 'true' }));
  };
  // Alertes météo (décision 0093, comme MAT) : un interrupteur, puis le niveau
  // minimum tant qu’il est actif. Le dernier niveau choisi est retrouvé.
  const NIVEAUX = [[2, '🟡', 'Jaune'], [3, '🟠', 'Orange'], [4, '🔴', 'Rouge']];
  const niveaux = el('fieldset', { class: 'choix' }, el('legend', { texte: 'Niveau minimum' }),
    ...NIVEAUX.map(([n, icone, libelle]) => el('label', {},
      el('input', { type: 'radio', name: 'notif-niveau', value: String(n) }), el('span', {}, el('span', { 'aria-hidden': 'true', texte: `${icone} ` }), libelle))));
  const meteo = el('input', { type: 'checkbox', role: 'switch', id: 'notif-vigilance' });
  const montrerNiveau = (v) => {
    meteo.checked = Boolean(v);
    niveaux.hidden = !v;
    niveaux.querySelectorAll('input').forEach((r) => { r.checked = Number(r.value) === v; });
  };
  montrerNiveau(e.vigilance);
  const reglerVigilance = async (vigilance) => {
    const actuel = await etatNotifs();
    try {
      if (await enregistrerNotifs({ ma_commune: actuel.ma_commune, mon_territoire: actuel.mon_territoire, vigilance }, true)) {
        montrerNiveau(vigilance);
        const libelle = NIVEAUX.find(([n]) => n === vigilance)?.[2].toLowerCase();
        message.textContent = !vigilance ? 'Alertes météo désactivées.' : `Alertes météo activées : ${vigilance === 4 ? 'vigilance rouge' : `à partir de la vigilance ${libelle}`}.`;
      } else { montrerNiveau(null); message.textContent = BLOQUEES; }
    } catch { montrerNiveau(actuel.vigilance); message.textContent = 'Enregistrement impossible pour le moment.'; }
  };
  meteo.addEventListener('change', () => reglerVigilance(meteo.checked ? lireChoixNotifs()?.niveau ?? 2 : null));
  niveaux.addEventListener('change', (ev) => reglerVigilance(Number(ev.target.value)));
  const alertes = (await preparerPush())?.vigilance ? [
    el('label', { class: 'option', for: meteo.id },
      el('span', { class: 'option-texte' }, el('span', { class: 'option-titre' }, el('span', { 'aria-hidden': 'true', texte: '🌦️ ' }), 'Alertes météo'),
        el('span', { class: 'option-detail', texte: 'Vigilances de Météo-France pour le département' })),
      meteo, el('span', { class: 'interrupteur', 'aria-hidden': 'true' })),
    niveaux,
  ] : [el('p', { class: 'perso-note', texte: 'Les alertes météo ne sont pas encore disponibles.' })];
  const suivre = el('a', { href: '#communes', texte: 'les suivre' });
  suivre.addEventListener('click', () => zone.closest('dialog')?.close());
  zone.replaceChildren(
    el('h3', {}, el('span', { 'aria-hidden': 'true', texte: '🔔 ' }), 'Notifications'),
    inter('ma_commune', 'Ma commune', 'Une alerte à chaque publication de la mairie'),
    inter('mon_territoire', nomTerritoire ?? 'L’intercommunalité', 'Une alerte à chaque publication de l’intercommunalité'),
    ...alertes,
    el('p', { class: 'perso-note' }, 'Autres communes : ', suivre, ' depuis « Changer de commune ».'),
    message,
  );
  if (e.refusees) message.textContent = BLOQUEES;
}

// Fenêtre « Personnalisation » : la section des notifications.
async function notifications() {
  const zone = $('#notifications');
  if (!zone) return;
  zone.hidden = false;
  if (!(await preparerPush())) {
    // Le dire plutôt que cacher la section, sans quoi personne ne sait que les notifications existent.
    zone.replaceChildren(el('h3', {}, el('span', { 'aria-hidden': 'true', texte: '🔔 ' }), 'Notifications'), el('p', { class: 'perso-note', texte: 'Les notifications ne sont pas encore disponibles pour cette commune.' }));
    return;
  }
  const rendre = () => reglagesNotifs(zone);
  await rendre();
  // Choix changés ailleurs (rappel des Actualités, proposition) : la section suit.
  document.addEventListener('tav:notifs', () => { if (!zone.contains(document.activeElement)) rendre().catch(() => {}); });
  // Communes suivies changées : l’abonnement les reprend.
  document.addEventListener('tav:suivies', async () => {
    const e = await etatNotifs();
    if (e.abonne) enregistrerNotifs({ ma_commune: e.ma_commune, mon_territoire: e.mon_territoire }, false).catch(() => {});
  });
}

// Rappel d’une ligne en tête de l’écran Actualités, tant qu’aucune notification
// n’est active (et qu’elles sont possibles et non refusées) : « Activer » les
// met en service pour la commune et l’intercommunalité ; le réglage fin est
// dans « Personnalisation ».
async function rappelNotifs(zone) {
  const e = await etatNotifs();
  if (!e.dispo || e.refusees || e.ma_commune || e.mon_territoire) { zone.hidden = true; return; }
  const bouton = el('button', { type: 'button', texte: 'Activer' });
  const texte = el('p', { class: 'notif-texte' }, el('span', { 'aria-hidden': 'true', texte: '🔔 ' }), 'Être prévenu à chaque publication');
  const message = el('p', { role: 'status', class: 'aide' });
  bouton.addEventListener('click', async () => {
    try {
      if (await enregistrerNotifs({ ma_commune: true, mon_territoire: true }, true)) {
        zone.replaceChildren(el('p', { role: 'status', class: 'aide', texte: 'Notifications activées. Pour les régler : « Personnalisation ».' }));
      } else message.textContent = BLOQUEES;
    } catch { message.textContent = 'Activation impossible pour le moment.'; }
  });
  zone.replaceChildren(el('div', { class: 'notif-ligne' }, texte, bouton), message);
  zone.hidden = false;
}


// Notifications déjà actives pour une autre commune sur cet appareil (même
// origine) : l’habitant qui passe d’une commune à l’autre les a déjà réglées,
// et la suit peut-être déjà ; ne pas l’interrompre (le rappel des Actualités
// et « Personnalisation » restent là s’il veut aussi celles d’ici).
function notifsAilleurs() {
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k?.startsWith('tav_notifications:') || k === CLE_NOTIFS) continue;
      const v = JSON.parse(localStorage.getItem(k) ?? 'null');
      if (v?.ma_commune || v?.mon_territoire) return true;
    }
  } catch { /* stockage illisible : proposer */ }
  return false;
}

// Proposition après l’installation, une fois par appareil (MAT :
// `showPostInstallNotifPrompt`) : seulement si les notifications sont possibles,
// pas déjà actives et pas refusées.
async function proposerNotifs() {
  const d = $('#proposer-notifs');
  if (!d?.showModal) return;
  try { if (localStorage.getItem(CLE_NOTIFS_PROPOSEES)) return; } catch { return; }
  const e = await etatNotifs();
  if (!e.dispo || e.refusees || e.abonne || notifsAilleurs()) return;
  try { localStorage.setItem(CLE_NOTIFS_PROPOSEES, '1'); } catch { /* proposée à nouveau */ }
  const ok = d.querySelector('[data-action="activer"]');
  const etat = d.querySelector('[role="status"]');
  d.querySelectorAll('.fermer, [data-action="plus-tard"]').forEach((b) => { b.onclick = () => d.close(); });
  ok.onclick = async () => {
    try {
      if (await enregistrerNotifs({ ma_commune: true, mon_territoire: true }, true)) d.close();
      else etat.textContent = 'Notifications bloquées par le navigateur : autorisez-les dans ses réglages.';
    } catch { etat.textContent = 'Activation impossible pour le moment. Réessayez depuis « Personnalisation ».'; }
  };
  d.showModal();
}

// Signalements (T14) : sans compte. Le jeton de suivi reste sur l’appareil.
const CLE_SUIVI = 'tav_signalements';
const jetons = () => { try { return JSON.parse(localStorage.getItem(CLE_SUIVI) ?? '[]'); } catch { return []; } };
const champ = (id, libelle, controle) => el('p', {}, el('label', { for: id, texte: libelle }), controle);

// La photo est rangée sous la commune du signalement (décision 0056) : elle
// part à l’envoi, quand la commune est fixée.
async function envoyerPhotoSignalement(fichier, commune) {
  const { compresser } = await import('./compression.js');
  const blob = await compresser(fichier);
  const d = await json('api/signalements/photo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: blob.type, taille: blob.size, ...(commune && { commune }) }) });
  const put = await fetch(d.url, { method: 'PUT', headers: d.en_tetes, body: blob });
  if (!put.ok) throw new Error('photo refusée');
  return d.cle;
}

async function suivi(zone) {
  const liste = jetons();
  if (!liste.length) return;
  const items = await Promise.all(liste.map(async (j) => {
    try {
      const s = await json('api/signalements/suivi', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jeton: j.jeton }) });
      return el('li', {}, el('strong', { texte: `${s.categorie} à ${s.commune} : ${s.statut_libelle}` }),
        ...s.reponses.map((r) => el('p', { texte: `Réponse de la mairie (${dateFr(r.le)}) : ${r.texte}` })));
    } catch { return null; }
  }));
  const visibles = items.filter(Boolean);
  if (visibles.length) zone.append(el('h3', { texte: 'Mes signalements' }), el('ul', {}, ...visibles));
}

// Choix d’une catégorie par boutons, comme MAT : un groupe nommé, un seul
// bouton pressé (aria-pressed), le choix suit le clavier comme la souris.
function choixParBoutons(id, libelle, options, classe) {
  let valeur = null;
  const boutons = options.map((o) => {
    const b = el('button', { type: 'button', class: classe, 'aria-pressed': 'false', 'data-valeur': o.valeur },
      ...(o.icone ? [el('span', { 'aria-hidden': 'true', texte: `${o.icone} ` })] : []), o.libelle);
    b.addEventListener('click', () => {
      valeur = o.valeur;
      for (const x of boutons) x.setAttribute('aria-pressed', String(x === b));
    });
    return b;
  });
  const groupe = el('div', { class: 'choix-boutons', role: 'group', 'aria-labelledby': `${id}-titre` }, ...boutons);
  return {
    noeud: el('div', { class: 'champ-choix' }, el('p', { id: `${id}-titre`, class: 'libelle-choix', texte: libelle }), groupe),
    valeur: () => valeur,
    libelle: () => options.find((o) => o.valeur === valeur)?.libelle ?? null,
    choisirLibelle: (l) => { const i = options.findIndex((o) => o.libelle === l); if (i < 0) return null; boutons[i].click(); return options[i].valeur; },
    vider: () => { valeur = null; for (const x of boutons) x.setAttribute('aria-pressed', 'false'); },
    focus: () => boutons[0]?.focus(),
  };
}

// Signalement à l’identique de MAT (décision 0044) : catégorie par boutons,
// description facultative, photo prise sur place ou choisie, position GPS.
// Écart avec MAT (décision 0056) : le signalement va à la mairie du LIEU,
// choisie dans la liste « Signalement pour » ou trouvée par le GPS.
async function signaler() {
  const zone = $('#signaler');
  if (!zone) return;
  const titre = el('h2', { texte: 'Signalement citoyen' });
  let categories;
  try { ({ categories } = await json('api/signalements/categories')); } catch {
    zone.replaceChildren(titre, el('p', { texte: INDISPONIBLE }));
    return;
  }
  if (!categories.length) {
    zone.replaceChildren(titre, el('p', { texte: 'Les signalements ne sont pas encore ouverts dans cette commune.' }));
    return;
  }
  // Communes servies du territoire ; sans elles, on reste dans la commune de l’adresse.
  let communes = []; let territoire = null;
  try { ({ communes, territoire } = await json('api/territoire/communes')); } catch { communes = []; }
  const ici = communes.find((c) => c.ici);
  const nomDe = (id) => communes.find((c) => c.id === id)?.nom ?? '';
  let commune = ici?.id ?? null;
  const etat = el('p', { role: 'status' });
  const zoneChoix = el('div');
  let choix;
  const poserCategories = (liste) => {
    const garder = choix?.libelle();
    choix = choixParBoutons('sig-categorie', 'Catégorie', liste.map((c) => ({ valeur: c.id, libelle: c.libelle, icone: c.icone })), 'cat-btn');
    choisirSignalement = (l) => choix.choisirLibelle(l);
    zoneChoix.replaceChildren(choix.noeud);
    // Catégorie touchée sur le bureau avant que l’écran soit rempli (décision 0083).
    const attente = signalementEnAttente; signalementEnAttente = null;
    return garder || attente ? choix.choisirLibelle(garder ?? attente) : null;
  };
  poserCategories(categories);
  const selectCommune = el('select', { id: 'sig-commune', name: 'commune' },
    ...communes.map((c) => { const o = el('option', { value: c.id, texte: c.ici ? `${c.nom} (ma commune)` : c.nom }); o.selected = c.ici; return o; }));
  // Changer de commune : ses catégories ; même libellé ⇒ sélection gardée,
  // sinon retirée — et dit une fois (zone « status »).
  async function changerCommune(id, annonce = '') {
    if (!id || id === commune) { if (annonce) etat.textContent = annonce; return; }
    const avant = choix.libelle();
    let liste;
    try { ({ categories: liste } = await lireJson(`api/signalements/categories?commune=${encodeURIComponent(id)}`)); } catch {
      selectCommune.value = commune;
      etat.textContent = `Les catégories de ${nomDe(id)} sont indisponibles pour l’instant : le signalement reste pour ${nomDe(commune)}.`;
      return;
    }
    commune = id; selectCommune.value = id;
    if (!liste.length) { etat.textContent = `${nomDe(id)} n’a pas encore ouvert les signalements.`; poserCategories([]); return; }
    const garde = poserCategories(liste);
    const suite = !avant ? '' : garde ? ` La catégorie « ${avant} » est gardée.` : ` La catégorie « ${avant} » n’existe pas à ${nomDe(id)} : choisissez-en une.`;
    etat.textContent = `${annonce || `Le signalement ira à la mairie de ${nomDe(id)}.`}${suite}`;
  }
  selectCommune.addEventListener('change', () => changerCommune(selectCommune.value));
  const champCommune = communes.length > 1
    ? el('div', { class: 'champ-choix' }, el('p', {}, el('label', { for: 'sig-commune', class: 'libelle-choix', texte: 'Signalement pour' }), selectCommune),
      el('p', { class: 'aide', texte: `La mairie de la commune choisie reçoit le signalement, partout sur ${territoire ?? 'le territoire'}.` }))
    : null;
  const description = el('textarea', { id: 'sig-description', name: 'description', maxlength: '2000', rows: '4', placeholder: 'Décrivez le problème en quelques mots…' });
  const camera = el('input', { id: 'sig-photo-camera', type: 'file', accept: 'image/*', capture: 'environment', hidden: '', 'aria-label': 'Prendre une photo' });
  const galerie = el('input', { id: 'sig-photo', type: 'file', accept: 'image/*', hidden: '', 'aria-label': 'Choisir une photo dans la galerie' });
  const apercu = el('img', { class: 'apercu-photo', alt: 'Aperçu de la photo jointe au signalement', hidden: '' });
  const retirer = el('button', { type: 'button', hidden: '', texte: '🗑️ Retirer l’image' });
  let fichier = null;
  const montrer = (f) => {
    fichier = f ?? null;
    if (apercu.src) URL.revokeObjectURL(apercu.src);
    if (fichier) apercu.src = URL.createObjectURL(fichier); else apercu.removeAttribute('src');
    apercu.hidden = !fichier; retirer.hidden = !fichier;
  };
  for (const entree of [camera, galerie]) entree.addEventListener('change', () => montrer(entree.files[0]));
  retirer.addEventListener('click', () => { camera.value = ''; galerie.value = ''; montrer(null); });
  const boutonCamera = el('button', { type: 'button', texte: '📷 Prendre une photo' });
  const boutonGalerie = el('button', { type: 'button', texte: '🖼️ Choisir dans la galerie' });
  boutonCamera.addEventListener('click', () => camera.click());
  boutonGalerie.addEventListener('click', () => galerie.click());
  let coords = null;
  const etatPosition = el('p', { class: 'aide', role: 'status' });
  const boutonPosition = el('button', { type: 'button', class: 'cat-btn', texte: '📍 Utiliser ma position GPS' });
  // Commune du point, demandée au serveur (décision 0056) : jamais devinée.
  async function communeDuPoint(c) {
    let r;
    try { r = await lireJson(`api/signalements/commune?lat=${c.latitude}&lon=${c.longitude}`); } catch {
      etatPosition.textContent = `✅ Position ajoutée. La commune de ce point est introuvable pour l’instant : vérifiez la commune choisie${champCommune ? ' ci-dessus' : ''}.`;
      return;
    }
    if (!r.trouvee) { etatPosition.textContent = '✅ Position ajoutée. Ce point n’est dans aucune commune connue : vérifiez la commune choisie.'; return; }
    if (r.territoire && r.servie) {
      if (r.id === commune || !communes.length) { etatPosition.textContent = '✅ Position ajoutée au signalement.'; return; }
      etatPosition.textContent = `📍 Ce point est à ${r.nom} : le signalement ira à sa mairie.`;
      await changerCommune(r.id, `Le signalement ira à la mairie de ${r.nom}.`);
      return;
    }
    // Commune pas encore sur la plateforme, ou hors du territoire : rien ne lui
    // est envoyé d’ici. La position est retirée, sa mairie est nommée.
    coords = null;
    const joindre = [r.telephone && `au ${r.telephone}`, r.email && `à ${r.email}`].filter(Boolean).join(' ou ');
    etatPosition.textContent = r.territoire
      ? `Ce point est à ${r.nom}, qui n’est pas encore sur l’application : ce signalement ne peut pas lui être envoyé d’ici. Contactez sa mairie${joindre ? ` ${joindre}` : ''}.`
      : `Ce point est à ${r.nom}, hors de ${territoire ?? 'notre territoire'} : contactez directement sa mairie.`;
  }
  boutonPosition.addEventListener('click', () => {
    if (!navigator.geolocation) { etatPosition.textContent = 'La localisation n’est pas disponible sur cet appareil.'; return; }
    etatPosition.textContent = 'Recherche de votre position…';
    navigator.geolocation.getCurrentPosition(
      (p) => { coords = { latitude: p.coords.latitude, longitude: p.coords.longitude }; communeDuPoint(coords); },
      () => { coords = null; etatPosition.textContent = 'Position introuvable : vérifiez l’autorisation de localisation.'; },
      { timeout: 10_000 });
  });
  const contact = el('input', { id: 'sig-contact', name: 'contact', type: 'text', maxlength: '200', autocomplete: 'email' });
  const form = el('form', { novalidate: '' },
    ...(champCommune ? [champCommune] : []),
    zoneChoix,
    champ('sig-description', 'Description (facultatif)', description),
    el('div', { class: 'champ-choix' }, el('p', { class: 'libelle-choix', texte: 'Photo (facultatif)' }), camera, galerie,
      el('div', { class: 'photo-actions' }, boutonCamera, boutonGalerie),
      el('p', { class: 'aide', texte: 'Astuce : vous pouvez envoyer une photo prise sur place ou une image déjà enregistrée.' }),
      apercu, retirer),
    el('div', { class: 'champ-choix' }, el('p', { class: 'libelle-choix', texte: 'Localisation (facultatif)' }), boutonPosition, etatPosition),
    champ('sig-contact', 'Contact (facultatif : e-mail ou téléphone, si la mairie doit vous joindre)', contact),
    el('button', { type: 'submit', class: 'envoyer', texte: '📤 Envoyer le signalement' }), etat);
  const merci = el('p', { texte: 'La mairie a bien reçu votre signalement. Merci de votre contribution !' });
  const succes = el('div', { class: 'succes', hidden: '', tabindex: '-1' },
    el('p', { class: 'succes-icone', 'aria-hidden': 'true', texte: '✅' }),
    el('h3', { texte: 'Signalement envoyé !' }), merci);
  const autre = el('button', { type: 'button', class: 'envoyer', texte: 'Faire un autre signalement' });
  succes.append(autre);
  autre.addEventListener('click', () => { succes.hidden = true; form.hidden = false; choix.focus(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!choix.valeur()) { etat.textContent = 'Choisissez une catégorie avant d’envoyer.'; choix.focus(); return; }
    etat.textContent = 'Envoi en cours…';
    try {
      const ailleurs = commune && commune !== ici?.id ? commune : null;
      const corps = { categorie: choix.valeur(), description: description.value, ...(ailleurs && { commune: ailleurs }) };
      if (contact.value.trim()) corps.contact = contact.value.trim();
      if (fichier) corps.photo_cle = await envoyerPhotoSignalement(fichier, ailleurs);
      if (coords) Object.assign(corps, coords);
      const sub = await (await enregistrement)?.pushManager?.getSubscription();
      if (sub) corps.endpoint = sub.endpoint;
      const r = await json('api/signalements', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
      localStorage.setItem(CLE_SUIVI, JSON.stringify([...jetons(), { jeton: r.jeton, le: new Date().toISOString() }]));
      merci.textContent = ailleurs
        ? `La mairie de ${nomDe(ailleurs)} a bien reçu votre signalement. Vous suivez sa réponse ici. Merci de votre contribution !`
        : 'La mairie a bien reçu votre signalement. Merci de votre contribution !';
      form.reset(); choix.vider(); montrer(null); coords = null; etatPosition.textContent = ''; etat.textContent = '';
      if (ailleurs) await changerCommune(ici.id).then(() => { etat.textContent = ''; });
      form.hidden = true; succes.hidden = false; succes.focus();
    } catch {
      etat.textContent = 'Envoi impossible pour le moment. Réessayez plus tard.';
    }
  });
  const carteZone = el('section', { class: 'bloc-carte', 'aria-labelledby': 'titre-carte-signalements' },
    el('h3', { id: 'titre-carte-signalements', texte: 'Signalements dans la commune' }), el('p', { texte: 'Chargement…' }));
  zone.replaceChildren(titre, form, succes, carteZone);
  await Promise.all([suivi(zone), carteSignalements(carteZone)]);
}

// Carte des signalements (décision 0040, comme MAT) : chargée à la demande.
async function carteSignalements(zone) {
  const titre = zone.querySelector('h3');
  try {
    const { points } = await json('api/signalements/carte');
    if (!points.length) { zone.replaceChildren(titre, el('p', { texte: 'Aucun signalement localisé ces derniers mois.' })); return; }
    const { dessinerCarte, legende } = await import('./carte-signalements.js');
    const fond = el('div', { class: 'carte-signalements', role: 'region', 'aria-label': 'Carte des signalements' });
    zone.replaceChildren(titre, el('p', { texte: 'Position, catégorie et statut seulement : rien qui désigne l’auteur.' }), fond, legende(points));
    await dessinerCarte(fond, points);
  } catch {
    zone.replaceChildren(titre, el('p', { texte: INDISPONIBLE }));
  }
}

// Boîte à idées (décision 0040, comme MAT) : déposée sans compte, visible tout
// de suite, soutenue une fois par appareil ; la mairie y répond.
const CLE_VOTES = `tav_idees_soutenues:${new URL('.', location.href).pathname}`;
const soutenues = () => { try { const v = JSON.parse(localStorage.getItem(CLE_VOTES) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const CLE_MES_IDEES = `tav_mes_idees:${new URL('.', location.href).pathname}`;
const mesIdees = () => { try { const v = JSON.parse(localStorage.getItem(CLE_MES_IDEES) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
// Boîte à idées à l’identique de MAT (décision 0044) : thème par boutons, tri
// « Populaires », « Récentes », « Mes idées » (celles déposées depuis cet appareil).
async function idees() {
  const zone = $('#idees');
  if (!zone) return;
  const titre = el('h2', { texte: 'Vos idées' });
  let d;
  try { d = await json('api/idees'); } catch { zone.replaceChildren(titre, el('p', { texte: INDISPONIBLE })); return; }
  const icones = d.icones ?? {};
  const choix = choixParBoutons('idee-categorie', 'Thème', Object.entries(d.categories).map(([v, l]) => ({ valeur: v, libelle: l, icone: icones[v] })), 'cat-btn');
  const texte = el('textarea', { id: 'idee-texte', name: 'texte', required: '', minlength: '5', maxlength: '500', rows: '4', placeholder: 'Décrivez votre idée pour la commune…' });
  const etat = el('p', { role: 'status' });
  const form = el('form', { novalidate: '' },
    choix.noeud,
    champ('idee-texte', 'Votre idée (500 caractères au plus)', texte),
    el('p', { class: 'aide', texte: 'Votre idée est publiée tout de suite, sans votre nom. La mairie peut la masquer si elle ne respecte pas la charte.' }),
    el('button', { type: 'submit', texte: '💡 Proposer mon idée' }), etat);
  const liste = el('div', { class: 'liste-idees' });
  let tri = 'populaires';
  let toutes = d.idees;
  const rendre = () => {
    const deja = new Set(soutenues());
    const miennes = new Set(mesIdees());
    let items = [...toutes];
    if (tri === 'recentes') items.sort((a, b) => String(b.cree_le).localeCompare(String(a.cree_le)));
    else if (tri === 'miennes') items = items.filter((i) => miennes.has(i.id));
    else items.sort((a, b) => b.votes - a.votes || String(b.cree_le).localeCompare(String(a.cree_le)));
    const vide = tri === 'miennes' ? 'Vous n’avez pas encore proposé d’idée depuis cet appareil.' : 'Aucune idée pour le moment : soyez le premier à en proposer une.';
    liste.replaceChildren(...(items.length ? items.map((i) => {
      const bouton = el('button', { type: 'button', class: 'soutien', 'aria-pressed': String(deja.has(i.id)) }, `👍 Je soutiens (${i.votes})`);
      if (deja.has(i.id)) bouton.disabled = true;
      bouton.addEventListener('click', async () => {
        bouton.disabled = true;
        try {
          const r = await json(`api/idees/${i.id}/vote`, { method: 'POST' });
          try { localStorage.setItem(CLE_VOTES, JSON.stringify([...soutenues(), i.id])); } catch { /* compté quand même */ }
          i.votes = r.votes;
          bouton.textContent = `👍 Je soutiens (${r.votes})`; bouton.setAttribute('aria-pressed', 'true');
        } catch { bouton.disabled = false; etat.textContent = 'Soutien impossible pour le moment. Réessayez plus tard.'; }
      });
      return el('article', { class: 'publication idee' },
        el('p', { class: 'source' }, ...(icones[i.categorie] ? [el('span', { 'aria-hidden': 'true', texte: `${icones[i.categorie]} ` })] : []), d.categories[i.categorie] ?? ''),
        el('p', { texte: i.texte }),
        el('p', { class: 'date', texte: `Proposée le ${dateFr(i.cree_le)}` }),
        ...(i.statut ? [el('p', { class: `statut-idee statut-${i.statut}`, texte: d.statuts[i.statut] })] : []),
        ...(i.commentaire ? [el('p', { class: 'reponse-mairie' }, el('strong', { texte: 'Réponse de la mairie : ' }), i.commentaire)] : []),
        bouton);
    }) : [el('div', { class: 'etat-vide' }, el('p', { texte: vide }))]));
  };
  const onglets = [['populaires', '🔥 Populaires'], ['recentes', '🕐 Récentes'], ['miennes', '👤 Mes idées']].map(([v, l]) => {
    const b = el('button', { type: 'button', class: 'cat-btn', 'aria-pressed': String(v === tri), texte: l });
    b.addEventListener('click', () => { tri = v; for (const x of onglets) x.setAttribute('aria-pressed', String(x === b)); rendre(); });
    return b;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!choix.valeur()) { etat.textContent = 'Choisissez un thème avant d’envoyer.'; choix.focus(); return; }
    if (texte.value.trim().length < 5) { etat.textContent = 'Décrivez votre idée en quelques mots (5 caractères au moins).'; texte.focus(); return; }
    etat.textContent = 'Envoi en cours…';
    try {
      const r = await json('api/idees', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ categorie: choix.valeur(), texte: texte.value }) });
      try { localStorage.setItem(CLE_MES_IDEES, JSON.stringify([...mesIdees(), r.id])); } catch { /* idée publiée quand même */ }
      form.reset(); choix.vider();
      etat.textContent = 'Merci : votre idée est publiée.';
      toutes = (await json('api/idees', { cache: 'no-store' })).idees;
      rendre();
    } catch {
      etat.textContent = 'Envoi impossible pour le moment. Réessayez plus tard.';
    }
  });
  rendre();
  zone.replaceChildren(titre, form, el('h3', { texte: 'Les idées des habitants' }),
    el('div', { class: 'choix-boutons', role: 'group', 'aria-label': 'Trier les idées' }, ...onglets), liste);
}

// Fréquentation (décision 0040) : une visite par appareil et par jour, et
// chaque écran ouvert. Aucun identifiant n’est envoyé, seulement la clé.
const CLE_VISITE = `tav_visite:${new URL('.', location.href).pathname}`;
const compter = (cle) => fetch('api/stats', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cle }) }).catch(() => null);
async function frequentation() {
  const jour = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  try { if (localStorage.getItem(CLE_VISITE) === jour) return; localStorage.setItem(CLE_VISITE, jour); } catch { return; }
  await compter('visite');
}

// Météo, vigilance, crues, risques, eau (T15). Une source sans données
// s’affiche « indisponible » : jamais une valeur par défaut, jamais un 0 inventé.
const CIEL = [[0, 'Ciel dégagé'], [1, 'Peu nuageux'], [2, 'Partiellement nuageux'], [3, 'Couvert'], [48, 'Brouillard'],
  [57, 'Bruine'], [67, 'Pluie'], [77, 'Neige'], [82, 'Averses'], [86, 'Averses de neige'], [99, 'Orages']];
const ciel = (code) => (code === null ? null : (CIEL.find(([max]) => code <= max) ?? [])[1] ?? null);
const degres = (v) => (v === null ? 'indisponible' : `${Math.round(v)} °C`);
const INDISPONIBLE = 'Information indisponible pour l’instant.';
const jourFr = (d) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' }).format(new Date(`${d}T12:00:00Z`));

function bloc(titre, etat, rendu) {
  const corps = etat.etat === 'ok' ? rendu(etat.donnees)
    : [el('p', { texte: etat.etat === 'non_configuree' ? `${INDISPONIBLE} (source non configurée)` : INDISPONIBLE })];
  return el('div', { class: 'bloc-env' }, el('h3', { texte: titre }), ...corps);
}

async function meteo() {
  const zone = $('#meteo');
  if (!zone) return;
  // Fenêtre météo de MAT (décision 0043), au point de la mairie de la commune ;
  // puis la carte « 💧 Eau » de MAT et les risques (décision 0069).
  const [d, e] = await Promise.all([json('api/meteo').catch(() => null), json('api/environnement').catch(() => null)]);
  const enfants = [el('h2', { texte: d?.commune ? `Météo — ${d.commune}` : 'Météo et alertes' })];
  if (!document.querySelector('link[data-meteo-mat]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: new URL('meteo-mat.css', import.meta.url).href, 'data-meteo-mat': '' }));
  }
  let mod = null;
  try { mod = await import('./meteo-mat.js'); } catch { /* module absent : blocs « indisponible » */ }
  if (d && mod) {
    const detail = el('div', { id: 'meteo-detail' });
    mod.rendreMeteo(detail, d, d.air ?? {}, e);
    enfants.push(detail);
  } else {
    enfants.push(bloc('Météo', { etat: 'indisponible' }, () => []));
    if (e && mod) {
      const eau = el('div', { id: 'meteo-eau' });
      mod.rendreEau(eau, null, e);
      enfants.push(eau);
    }
  }
  if (!e) enfants.push(bloc('Eau et risques', { etat: 'indisponible' }, () => []));
  zone.replaceChildren(...enfants);
}

// Déchetteries (T16, décision 0055) : comme MAT, la carte « Ma déchetterie »
// donne l’état et les horaires été / hiver ; les autres se déplient au clic.
// Pas de liste des déchets acceptés ici : elle ira au guide de tri.
// 09:00 → « 9 h », 18:30 → « 18 h 30 » (écriture de MAT : « 9h-12h »).
// Espaces insécables, et un gluon (U+2060) après le tiret, qui autorise
// sinon la coupure : une plage ne se coupe jamais en fin de ligne.
const heureCourte = (hhmm) => { const [h, m] = hhmm.split(':'); return `${Number(h)}\u00a0h${m === '00' ? '' : `\u00a0${m}`}`; };
const plagesTexte = (plages) => plages.map((p) => `${heureCourte(p.ouverture)}\u00a0–\u2060\u00a0${heureCourte(p.fermeture)}`).join(', ');
const NOMS_JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const NOMS_MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const dateCourte = (mois, jour) => `${jour === 1 ? '1er' : jour} ${NOMS_MOIS[mois - 1]}`;
// Période d’une saison : du jour de sa bascule à la veille de la suivante.
function periode(debut, suivante) {
  const [m1, j1] = debut.split('-').map(Number);
  const [m2, j2] = suivante.split('-').map(Number);
  const veille = new Date(Date.UTC(2001, m2 - 1, j2 - 1));
  if (j1 === 1 && j2 === 1) return `${NOMS_MOIS[m1 - 1]} → ${NOMS_MOIS[veille.getUTCMonth()]}`;
  return `du ${dateCourte(m1, j1)} au ${dateCourte(veille.getUTCMonth() + 1, veille.getUTCDate())}`;
}
// Une ligne par groupe de jours aux mêmes plages, puis les jours fermés.
function lignesHoraires(plages) {
  const parJour = NOMS_JOURS.map((_, i) => plagesTexte(plages.filter((p) => p.jour === i + 1).sort((x, y) => x.ouverture.localeCompare(y.ouverture))));
  const groupes = new Map();
  parJour.forEach((t, i) => { if (t) groupes.set(t, [...(groupes.get(t) ?? []), NOMS_JOURS[i]]); });
  const fermes = NOMS_JOURS.filter((_, i) => !parJour[i]);
  return [
    ...[...groupes].map(([t, jours]) => el('li', {}, el('strong', { texte: `${majuscule(jours.join(', '))} : ` }), t)),
    ...(fermes.length ? [el('li', {}, el('strong', { texte: 'Fermée : ' }), fermes.join(', '))] : []),
  ];
}
function blocHoraires(d) {
  const saison = (cle, nom, debut, suivante) => {
    const plages = d[`horaires_${cle}`];
    return el('div', { class: 'saison' },
      el('p', { class: 'saison-titre' }, el('strong', { texte: `${nom} (${periode(debut, suivante)})` }), d.etat.saison === cle ? ' · en cours' : ''),
      plages.length ? el('ul', { class: 'horaires-jours' }, ...lignesHoraires(plages)) : el('p', { texte: 'Horaires non renseignés.' }));
  };
  if (JSON.stringify(d.horaires_ete) === JSON.stringify(d.horaires_hiver)) {
    return el('div', { class: 'saison' }, el('p', { class: 'saison-titre' }, el('strong', { texte: 'Toute l’année' })),
      d.horaires_ete.length ? el('ul', { class: 'horaires-jours' }, ...lignesHoraires(d.horaires_ete)) : el('p', { texte: 'Horaires non renseignés.' }));
  }
  const ete = saison('ete', 'Été', d.bascule_ete, d.bascule_hiver);
  const hiver = saison('hiver', 'Hiver', d.bascule_hiver, d.bascule_ete);
  return el('div', { class: 'horaires-saisons' }, ...(d.etat.saison === 'hiver' ? [hiver, ete] : [ete, hiver]));
}
function etatSite(d) {
  const e = d.etat;
  const statut = e.fermeture ? `Fermée exceptionnellement (${e.fermeture.motif})` : e.ouverte ? 'Ouverte' : 'Fermée';
  return el('strong', { class: `etat-pastille ${e.ouverte && !e.fermeture ? 'ouverte' : 'fermee'}`, texte: statut });
}
function detailSite(d, depuis = 'de la mairie') {
  const e = d.etat;
  return [
    el('p', { texte: e.aujourdhui.length ? `Aujourd’hui (${e.jour}) : ${plagesTexte(e.aujourdhui)}` : `Aujourd’hui (${e.jour}) : fermée` }),
    blocHoraires(d),
    el('p', { class: 'adresse-site', texte: `📍 ${d.adresse}${d.distance_km === null ? '' : ` · à ${kmFr(d.distance_km)} ${depuis}`}` }),
  ];
}

// Ma déchetterie (décision 0047) : celle choisie sur ce téléphone, sinon celle
// de la mairie, sinon la plus proche. Le choix reste sur l’appareil (chaîne brute).
const CLE_DECHETTERIE = 'tav_dechetterie';
function maDechetterie(r) {
  let choisie = null;
  try { choisie = localStorage.getItem(CLE_DECHETTERIE); } catch { /* stockage indisponible */ }
  const ids = r.dechetteries.map((d) => d.id);
  const id = ids.includes(choisie) ? choisie : ids.includes(r.defaut) ? r.defaut : ids[0];
  return [r.dechetteries.find((d) => d.id === id), ...r.dechetteries.filter((d) => d.id !== id)];
}

// « Autour de moi » (décision 0075) : les sites du territoire du plus proche
// de vous au plus loin ; « Ma déchetterie » reste nommée, sans passer devant.
// La réponse reste en mémoire de la page (re-rendu après « En faire ma
// déchetterie »), jamais sur le téléphone.
let dechetsAutour = null;
let dechetsAvis = '';
async function dechets() {
  const zone = $('#dechets');
  if (!zone) return;
  const titre = el('h2', { texte: 'Déchets' });
  let base;
  try { base = await json('api/dechetteries'); } catch {
    zone.replaceChildren(titre, el('p', { texte: INDISPONIBLE }));
    return;
  }
  if (!base.dechetteries.length) { zone.replaceChildren(titre, el('p', { texte: 'Aucune déchetterie renseignée par le territoire.' })); return; }
  const r = dechetsAutour ?? base;
  const moi = r.autour === 'moi';
  const choisir = (d) => {
    try { localStorage.setItem(CLE_DECHETTERIE, d.id); } catch { /* stockage indisponible */ }
    dechets().then(() => $('#ma-dechetterie-titre')?.focus()); carteDechets();
  };
  const boutonChoisir = (d) => {
    const bouton = el('button', { type: 'button', texte: 'En faire ma déchetterie' });
    bouton.addEventListener('click', () => choisir(d));
    return bouton;
  };
  const ma = maDechetterie(base)[0];
  const [premier, ...autres] = moi ? r.dechetteries : maDechetterie(r);
  const depuis = moi ? 'de vous' : 'de la mairie';
  const etat = el('p', { role: 'status', class: 'aide', texte: [dechetsAvis,
    moi ? 'Déchetteries rangées de la plus proche à la plus loin de vous, à vol d’oiseau. Seules les déchetteries du territoire sont connues.' : ''].filter(Boolean).join(' ') });
  const filtres = ouChercher('dechets', { api: 'dechetteries', avis: 'Position indisponible : déchetteries autour de la mairie.', etat,
    montrer: (x, a) => { dechetsAutour = x; dechetsAvis = a; dechets().then(() => $('#dechets .filtres button[aria-pressed="true"]')?.focus()); } });
  for (const b of filtres.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.textContent.includes('moi') === moi));
  suivreHors(moi);
  const surtitre = moi ? (premier.id === ma.id ? '📍 La plus proche de vous — ma déchetterie' : '📍 La plus proche de vous') : '🏭 Ma déchetterie';
  zone.replaceChildren(titre,
    // Les encarts de la collecte (rappel, guide de tri) viendront ici, au-dessus.
    el('div', { class: 'filtres' }, filtres), etat,
    el('article', { class: 'fiche-carte ma-dechetterie' },
      el('p', { class: 'surtitre', texte: surtitre }),
      el('h3', { id: 'ma-dechetterie-titre', tabindex: '-1', texte: premier.nom }),
      el('p', {}, etatSite(premier)),
      ...detailSite(premier, depuis),
      ...(moi && premier.id !== ma.id ? [el('p', {}, boutonChoisir(premier))] : [])),
    ...(autres.length ? [el('h3', { texte: 'Autres déchetteries' }), ...autres.map((d) => {
      return el('details', { class: 'site-replie' },
        el('summary', {}, el('span', { class: 'nom-site', texte: moi && d.id === ma.id ? `${d.nom} (ma déchetterie)` : d.nom }), etatSite(d)),
        ...detailSite(d, depuis), ...(moi && d.id === ma.id ? [] : [el('p', {}, boutonChoisir(d))]));
    })] : []));
}

// Urbanisme (T17) : zone au point de la mairie, ou à la position de l’habitant
// s’il la donne ; document officiel et contact de la mairie.
const lienExterne = (href, texte) => el('a', { href, rel: 'noopener', target: '_blank', texte: `${texte} (nouvelle fenêtre)` });
function rendreUrbanisme(zone, u, ici) {
  const contact = [u.contact.urbanisme, u.contact.telephone, u.contact.email].filter(Boolean);
  const blocs = [];
  if (u.sans_plu) {
    blocs.push(el('p', { texte: 'La commune n’a pas de plan local d’urbanisme : le règlement national d’urbanisme s’applique. Renseignez-vous auprès de la mairie avant tout projet.' }));
  } else if (u.zone.etat === 'ok') {
    blocs.push(el('p', { texte: `${ici ? 'À votre position' : 'Au point de la mairie'} : zone ${u.zone.code ?? 'sans code'}${u.zone.libelle ? ` (${u.zone.libelle})` : ''}.` }));
    if (u.regles) blocs.push(el('ul', {}, ...u.regles.regles.map((r) => el('li', {}, el('strong', { texte: `${r.titre} : ` }), r.texte))));
  } else if (u.zone.etat === 'hors_commune') {
    blocs.push(el('p', { texte: 'Cette position semble hors de la commune : consultez le document de la commune concernée.' }));
  } else if (u.zone.etat === 'aucune') {
    blocs.push(el('p', { texte: 'Aucune zone du plan local d’urbanisme n’est connue à cet endroit.' }));
  } else {
    blocs.push(el('p', { texte: `Zone : ${INDISPONIBLE}` }));
  }
  if (u.document) blocs.push(el('p', {}, lienExterne(u.document, 'Document officiel')));
  blocs.push(el('p', { texte: contact.length ? `Contact de la mairie : ${contact.join(' · ')}` : `Contact de la mairie : ${INDISPONIBLE}` }));
  zone.replaceChildren(el('h2', { texte: 'Urbanisme' }), el('div', { class: 'fiche-carte' }, ...blocs));
  if (!u.sans_plu && navigator.geolocation) {
    const b = el('button', { type: 'button', texte: 'Voir la zone à ma position' });
    b.addEventListener('click', () => navigator.geolocation.getCurrentPosition(async (p) => {
      try { rendreUrbanisme(zone, await json(`api/urbanisme?latitude=${p.coords.latitude}&longitude=${p.coords.longitude}`), true); } catch { /* zone inchangée */ }
    }, () => {}, { timeout: 10_000 }));
    zone.append(b);
  }
}

async function urbanismeAccueil() {
  const zone = $('#urbanisme-infos');
  if (!zone) return;
  try { rendreUrbanisme(zone, await json('api/urbanisme'), false); } catch {
    zone.replaceChildren(el('h2', { texte: 'Urbanisme' }), el('p', { texte: INDISPONIBLE }));
  }
}

// « Mon village en 3D » (décision 0049) : la carte de MAT, en PANNEAU PLEIN
// ÉCRAN comme MAT (#ov-carte3d, .c3d-panel). L’écran Urbanisme propose un
// bouton ; MapLibre et la carte ne se chargent qu’au premier clic (ils ne
// pèsent que pour qui la regarde). Paramètres de la commune lus en base ; sans
// le point de la mairie ou le code INSEE, pas de carte : rien d’inventé.
let carte3dCfg = null; let carte3dPrete = null;
function carte3d() {
  const zone = $('#urbanisme'); const gabarit = $('#gabarit-carte3d');
  if (!zone || !gabarit || carte3dCfg) return;
  carte3dCfg = json('api/carte3d').then((cfg) => {
    if (!Number.isFinite(cfg.latitude) || !Number.isFinite(cfg.longitude) || !cfg.insee) {
      zone.append(el('p', { texte: 'Mon village en 3D indisponible : la position de la mairie n’est pas renseignée.' }));
      return null;
    }
    const bouton = el('button', { type: 'button', class: 'lanceur-c3d', id: 'ouvrir-carte3d', 'aria-haspopup': 'dialog' },
      el('span', { class: 'lanceur-c3d-icone', 'aria-hidden': 'true', texte: '🏘️' }),
      el('span', { class: 'lanceur-c3d-texte' }, el('strong', { texte: 'Mon village en 3D' }), el('span', { texte: 'Bâtiments, zonage du PLU, remonter le temps — en plein écran' })));
    bouton.addEventListener('click', () => ouvrirCarte3d(cfg));
    zone.append(bouton);
    return cfg;
  }).catch(() => { carte3dCfg = null; return null; });
}
function ouvrirCarte3d(cfg) {
  carte3dPrete ??= (async () => {
    const base = new URL('.', import.meta.url).href;
    window.TAV_C3D = { ...cfg, base };
    const panneau = el('dialog', { class: 'c3d-panel', id: 'carte3d', 'aria-labelledby': 'c3d-panel-titre' });
    panneau.append($('#gabarit-carte3d').content.cloneNode(true));
    document.body.append(panneau);
    $('#c3d-panel-fermer').addEventListener('click', () => panneau.close());
    panneau.addEventListener('close', () => $('#ouvrir-carte3d')?.focus());
    $('#c3d-panel-titre').textContent = `Mon village en 3D — ${cfg.nom}`;
    $('#c3d-map').setAttribute('aria-label', `Vue en trois dimensions de ${cfg.nom} avec le zonage du plan local d’urbanisme`);
    $('#c3d-terr-titre').textContent = `Les ${cfg.communes.length} communes${cfg.territoire ? ` — ${cfg.territoire}` : ' du territoire'}`;
    $('#c3d-terr-moi').textContent = cfg.nom;
    document.head.append(el('link', { rel: 'stylesheet', href: `${base}carte3d.css` }));
    await new Promise((ok, ko) => {
      const s = el('script', { src: `${base}carte3d.js` });
      s.onload = ok; s.onerror = ko;
      document.head.append(s);
    });
    return panneau;
  })().catch(() => { carte3dPrete = null; return null; });
  carte3dPrete.then((panneau) => {
    if (!panneau) return;
    // Ouvert AVANT la carte : créée dans un conteneur masqué, elle mesurerait 0 × 0 (leçon MAT).
    if (!panneau.open) panneau.showModal();
    if (typeof window.matOuvrirCarte3D === 'function') window.matOuvrirCarte3D();
  });
}

// MEL (T18) : FAQ, arbre de la commune, puis l’IA si la plateforme l’a ouverte.
// Une réponse générée est signalée comme telle : à vérifier auprès de la mairie.
function arbreMel(noeuds) {
  return el('ul', {}, ...noeuds.map((n) => el('li', {}, n.enfants
    ? el('details', {}, el('summary', { texte: n.titre }), arbreMel(n.enfants))
    : el('details', {}, el('summary', { texte: n.titre }), el('p', { texte: n.reponse })))));
}
const boutonMel = (classe, icone, texte, clic) => {
  const b = el('button', { type: 'button', class: classe }, el('span', { class: classe === 'mel-cat-btn' ? 'ico' : 'q-ico', 'aria-hidden': 'true', texte: icone }), el('span', { texte }));
  b.addEventListener('click', clic);
  return b;
};

// Catégories (décision 0065), comme l’arbre de MAT : on choisit une catégorie,
// puis une question, et la réponse s’affiche sans rien écrire. « Autre
// question » ouvre le formulaire libre. Sans catégorie, le formulaire est
// affiché d’emblée.
async function mel() {
  const zone = $('#mel');
  if (!zone) return;
  const question = el('input', { id: 'mel-question', name: 'question', type: 'text', maxlength: '500', autocomplete: 'off' });
  const reponse = el('div', { role: 'status' });
  const form = el('form', { novalidate: '', class: 'mel-carte' },
    el('p', { texte: 'Ne saisissez aucune donnée personnelle (nom, adresse, téléphone…) : les questions sont conservées 30 jours pour améliorer les réponses.' }),
    champ('mel-question', 'Votre question', question),
    el('button', { type: 'submit', texte: 'Demander à MEL' }), reponse);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (question.value.trim().length < 3) { reponse.replaceChildren(el('p', { texte: 'Écrivez votre question avant de l’envoyer.' })); question.focus(); return; }
    reponse.replaceChildren(el('p', { texte: 'MEL cherche la réponse…' }));
    try {
      const r = await json('api/mel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: question.value.trim() }) });
      reponse.replaceChildren(el('p', { class: 'mel-reponse', texte: r.reponse }),
        ...(r.a_verifier ? [el('p', { texte: 'Réponse générée automatiquement : vérifiez-la auprès de la mairie.' })] : []));
    } catch {
      reponse.replaceChildren(el('p', { texte: 'MEL ne répond pas pour le moment. Réessayez plus tard ou contactez la mairie.' }));
    }
  });
  const niveau1 = el('div', { class: 'mel-niveau1' });
  const niveau2 = el('div', { class: 'mel-sub', hidden: '' });
  zone.replaceChildren(el('h2', { texte: 'Poser une question à MEL' }),
    el('div', { class: 'mel-accueil' }, el('p', { texte: 'Bonjour ! Je suis MEL, l’assistante de la mairie. Posez votre question sur une démarche ou un service : je vous réponds.' })),
    niveau1, niveau2, form);

  let categories = [];
  try { ({ categories } = await json('api/mel/categories')); } catch { categories = []; }
  const ouvrirFormulaire = () => {
    form.hidden = false;
    question.focus();
  };
  const retour = (depuis) => {
    niveau2.hidden = true;
    niveau2.replaceChildren();
    niveau1.hidden = false;
    form.hidden = true;
    depuis?.focus();
  };
  const ouvrirCategorie = (c, depuis) => {
    const titre = el('h3', { tabindex: '-1', texte: `${c.icone} ${c.libelle}` });
    const retourBtn = el('button', { type: 'button', class: 'mel-sub-back', texte: '← Retour' });
    retourBtn.addEventListener('click', () => retour(depuis));
    const reponseQ = el('div', { role: 'status' });
    const questions = c.questions.map((q) => boutonMel('mel-q-btn', q.icone ?? '💬', q.question, () => {
      const suite = el('button', { type: 'button', class: 'mel-open-chat-btn', texte: '💬 Question complémentaire ? Parler à MEL' });
      suite.addEventListener('click', ouvrirFormulaire);
      reponseQ.replaceChildren(el('div', { class: 'mel-direct-answer' },
        el('span', { class: 'da-label', texte: 'Réponse' }), el('p', { class: 'mel-reponse', texte: q.reponse }), suite));
      reponseQ.scrollIntoView({ block: 'nearest' });
    }));
    const autre = boutonMel('mel-q-btn mel-autre', '💬', 'Autre question ou cas particulier…', ouvrirFormulaire);
    niveau2.replaceChildren(el('div', { class: 'mel-sub-hdr' }, retourBtn, titre), ...questions, autre, reponseQ);
    niveau1.hidden = true;
    niveau2.hidden = false;
    form.hidden = true;
    titre.focus();
  };
  if (categories.length) {
    const grille = el('div', { class: 'mel-cats' });
    for (const c of categories) {
      const b = boutonMel('mel-cat-btn', c.icone, c.libelle, () => ouvrirCategorie(c, b));
      grille.append(b);
    }
    grille.append(boutonMel('mel-cat-btn', '💬', 'Autre question', ouvrirFormulaire));
    niveau1.append(el('p', { class: 'mel-tree-title', texte: 'Comment puis-je vous aider ?' }), grille);
    form.hidden = true;
  }
  try {
    const { arbre } = await json('api/mel/arbre');
    if (arbre?.noeuds?.length) niveau1.append(el('h3', { texte: 'Questions fréquentes' }), arbreMel(arbre.noeuds));
  } catch { /* sans arbre, les catégories et le formulaire suffisent */ }
}

// ── L’essentiel (décision 0031, repris de MAT) ─────────────────
// Quatre cartes, chacune lue à sa source ; une source muette s’affiche
// « indisponible », jamais une valeur par défaut. Le ciel suit la météo réelle,
// l’heure de Paris (lever, coucher) et les fêtes ; il est réévalué toutes les 10 min.
const ecrire = (id, texte) => { const n = document.getElementById(id); if (n) n.textContent = texte; };
const INDISPO_COURT = 'Indisponible';

function carteMairie(p) {
  let horaires = null;
  try { horaires = JSON.parse($('#horaires-mairie')?.textContent ?? 'null'); } catch { horaires = null; }
  const e = etatMairie(horaires, p);
  if (!e) { ecrire('carte-mairie', INDISPO_COURT); ecrire('carte-mairie-detail', 'Horaires non renseignés'); return; }
  ecrire('carte-mairie', e.ouverte ? 'Ouverte' : 'Fermée');
  ecrire('carte-mairie-detail', e.ouverte ? `Jusqu’à ${heureFr(e.jusqua)}`
    : e.prochaine ? `Ouvre ${e.prochaine.jour} à ${heureFr(e.prochaine.heure)}` : 'Aucune ouverture prévue');
  // Écran « Ma mairie » : même état, en tête, et la ligne d’horaires du jour mise en avant.
  const detail = e.ouverte ? `Jusqu’à ${heureFr(e.jusqua)}` : e.prochaine ? `Ouvre ${e.prochaine.jour} à ${heureFr(e.prochaine.heure)}` : 'Aucune ouverture prévue';
  const statut = $('#mairie-statut');
  if (statut) {
    statut.replaceChildren(el('span', { class: `etat-pastille ${e.ouverte ? 'ouverte' : 'fermee'}`, texte: e.ouverte ? 'Ouverte' : 'Fermée' }), el('span', { class: 'detail', texte: detail }));
    statut.hidden = false;
  }
  for (const li of document.querySelectorAll('#mairie .horaires li')) {
    const du = numeroJour(li.dataset.du); const au = numeroJour(li.dataset.au || li.dataset.du);
    const dedans = du !== null && au !== null && (du <= au ? p.jour >= du && p.jour <= au : p.jour >= du || p.jour <= au);
    li.classList.toggle('aujourdhui', dedans);
    if (dedans && !li.querySelector('.visually-hidden')) li.append(el('span', { class: 'visually-hidden', texte: ' (aujourd’hui)' }));
  }
}

async function carteMeteo() {
  let e;
  try { e = await json('api/environnement'); } catch { e = null; }
  const m = e?.meteo?.etat === 'ok' ? e.meteo.donnees : null;
  if (!m) { ecrire('carte-meteo', INDISPO_COURT); ecrire('carte-meteo-detail', ''); return null; }
  ecrire('carte-meteo', m.actuel.temperature === null ? INDISPO_COURT : `${Math.round(m.actuel.temperature)} °C`);
  const v = e.vigilance?.etat === 'ok' ? e.vigilance.donnees : null;
  const vig = v && v.niveau >= 2 ? `Vigilance ${v.couleur}` : null;
  ecrire('carte-meteo-detail', [ciel(m.actuel.code), vig].filter(Boolean).join(' · '));
  return m;
}

async function carteDechets() {
  let r;
  try { r = await json('api/dechetteries'); } catch { r = null; }
  const d = r?.dechetteries?.length ? maDechetterie(r)[0] : null;
  if (!d) { ecrire('carte-dechets', INDISPO_COURT); ecrire('carte-dechets-detail', r ? 'Aucune déchetterie renseignée' : ''); return; }
  const e = d.etat;
  ecrire('carte-dechets', e.fermeture ? 'Déchetterie fermée' : e.ouverte ? 'Déchetterie ouverte' : 'Déchetterie fermée');
  ecrire('carte-dechets-detail', d.nom);
}

// Info trafic (décision 0063) : les alertes en cours ou à venir qui touchent
// un arrêt affiché, et l’état de chaque flux. Rien n’est dit d’un réseau sans
// flux ; un flux en panne se dit (« indisponible »), jamais « rien à signaler ».
function infoTrafic(d, nomArret) {
  const flux = d.trafic?.flux ?? [];
  if (!flux.length) return [];
  const blocs = [el('h3', { texte: 'Info trafic' })];
  const nomSource = (id) => d.sources.find((s) => s.id === id)?.libelle ?? id;
  const arretsNommes = (ids) => d.arrets.filter((a) => ids.includes(a.id)).map(nomArret);
  const alertes = d.trafic.alertes ?? [];
  for (const a of alertes) {
    const periode = a.debut && Date.parse(a.debut) > Date.now() ? `À partir du ${dateHeureFr(a.debut)}` : a.fin ? `Jusqu’au ${dateHeureFr(a.fin)}` : null;
    const ou = arretsNommes(a.arrets ?? []);
    blocs.push(el('article', { class: 'publication transport-alerte' },
      el('h4', {}, el('span', { 'aria-hidden': 'true', texte: '⚠️ ' }), a.entete ?? a.effet ?? 'Perturbation'),
      ...(ou.length || periode ? [el('p', { class: 'date', texte: [ou.join(', '), periode].filter(Boolean).join(' · ') })] : []),
      ...(a.description ? [el('p', { texte: a.description })] : []),
      ...(a.url ? [el('p', {}, el('a', { href: a.url, target: '_blank', rel: 'noopener', texte: 'En savoir plus sur cette perturbation' }))] : [])));
  }
  const parSource = new Map();
  for (const f of flux) (parSource.get(f.source) ?? parSource.set(f.source, []).get(f.source)).push(f);
  for (const [source, l] of parSource) {
    const frais = l.every((f) => f.frais);
    const avecAlertes = alertes.some((a) => a.source === source);
    blocs.push(el('p', { class: 'aide', role: 'status' }, frais
      ? (avecAlertes ? `${nomSource(source)} : info trafic lue à ${heureInstant(l.map((f) => f.lu_le).sort()[0])}.`
        : `${nomSource(source)} : aucune perturbation signalée pour ces arrêts (lue à ${heureInstant(l.map((f) => f.lu_le).sort()[0])}).`)
      : `${nomSource(source)} : info trafic indisponible pour le moment. Les horaires affichés sont théoriques.`));
  }
  return blocs;
}

// Bus et carburant côte à côte, comme MAT (décision 0062).
async function carteBus() {
  const { d } = await lireTransports();
  if (!d) { ecrire('carte-bus', INDISPO_COURT); ecrire('carte-bus-detail', ''); return; }
  const ici = maintenantParis();
  const p = prochainAuPlusPres(d.arrets, ici);
  if (!p) { ecrire('carte-bus', d.arrets.length ? 'Aucun départ prévu' : 'Aucun arrêt proche'); ecrire('carte-bus-detail', ''); return; }
  ecrire('carte-bus', `${quandDepart(p.depart, ici)} → ${p.depart.destination ?? '?'}`);
  // Info trafic : le retard du départ affiché, puis les alertes, en toutes lettres.
  const retard = p.depart.retard_min > 0 ? ` · retard ${p.depart.retard_min} min` : '';
  const alertes = (d.trafic?.alertes ?? []).some((x) => x.source === p.arret.source && x.arrets?.includes(p.arret.id)) ? ' · ⚠️ info trafic' : '';
  ecrire('carte-bus-detail', `${libelleLigne(p.depart)} · ${p.arret.train ? `Gare de ${p.arret.nom}` : p.arret.nom}${retard}${alertes}`);
}
async function carteCarburant() {
  const d = await json('api/carburants').catch(() => null);
  if (!d) { ecrire('carte-carburant', INDISPO_COURT); ecrire('carte-carburant-detail', ''); return; }
  const c = (() => { try { const v = localStorage.getItem(CLE_CARBURANT); return CARBURANTS[v] ? v : 'gazole'; } catch { return 'gazole'; } })();
  const [v] = ordonner(d.stations, c, 'prix').classees;
  if (!v) { ecrire('carte-carburant', `Aucun prix de ${CARBURANTS[c]}`); ecrire('carte-carburant-detail', ''); return; }
  ecrire('carte-carburant', `${CARBURANTS[c]} ${prixFr(v.prix)}`);
  ecrire('carte-carburant-detail', `${nomStation(v.station)} — ${libelleAge(ageJours(v.maj)).toLowerCase()}`);
}

async function carteAgenda(maintenant) {
  let r;
  try { r = await json('api/agenda'); } catch { r = null; }
  if (!r) { ecrire('carte-agenda', INDISPO_COURT); ecrire('carte-agenda-detail', ''); return false; }
  const prochain = r.evenements.find((e) => e.debut && new Date(e.fin ?? e.debut) >= maintenant);
  if (!prochain) { ecrire('carte-agenda', 'Aucune pour le moment'); ecrire('carte-agenda-detail', ''); return false; }
  ecrire('carte-agenda', libelleJours(prochain.debut, maintenant));
  ecrire('carte-agenda-detail', prochain.titre);
  return libelleJours(prochain.debut, maintenant) === 'Aujourd’hui';
}

// Version bureau (≥ 1024 px, décision 0074), recopiée de MAT (js/mat-desktop.js) :
// la structure est écrite par le serveur (lib/pages.js), on remplit ici les
// cartes avec les MÊMES lectures que les écrans (json() les partage : aucune
// requête de plus). Une source en panne s’affiche « indisponible », une liste
// vide le dit : jamais une valeur par défaut.
let choisirSignalement = null;
let signalementEnAttente = null;
const vide = (texte) => el('p', { class: 'd-vide', texte });
function remplacer(id, ...enfants) { const n = document.getElementById(id); if (n) n.replaceChildren(...enfants); return n; }
const jourCourt = (d) => new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', timeZone: 'Europe/Paris' }).format(new Date(d)).replace('.', '');

async function bureauMeteo() {
  const e = await json('api/environnement').catch(() => null);
  const m = e?.meteo?.etat === 'ok' ? e.meteo.donnees : null;
  const temp = $('#d-meteo-temp');
  if (!m || m.actuel.temperature === null) { temp?.classList.add('indispo'); ecrire('d-meteo-temp', INDISPO_COURT); if (!m) return; }
  const a = m.actuel;
  ecrire('d-meteo-ico', pictoMeteo(a.code, ''));
  if (a.temperature !== null) ecrire('d-meteo-temp', `${Math.round(a.temperature)} °C`);
  ecrire('d-meteo-desc', ciel(a.code) ?? '');
  const vent = $('#d-meteo-vent');
  if (vent && a.vent !== null && a.vent !== undefined) { vent.querySelector('strong').textContent = `${Math.round(a.vent)} km/h`; vent.hidden = false; }
}

// Le prochain départ de chaque direction, arrêt par arrêt (MAT : Mairie, Le Bréau ×
// deux directions) ; « dans N min » à 30 min au plus, comme la carte du téléphone.
async function bureauTransports() {
  const { d } = await lireTransports();
  if (!d) { remplacer('d-transports', vide(INDISPO_COURT)); return; }
  const ici = maintenantParis();
  const lignes = d.arrets.flatMap((a) => prochainsParDirection(a.departs, ici).slice(0, 2).map((x) => ({ a, x }))).slice(0, 4);
  if (!lignes.length) { remplacer('d-transports', vide(d.arrets.length ? 'Plus de départ aujourd’hui' : 'Aucun arrêt proche')); return; }
  remplacer('d-transports', ...lignes.map(({ a, x }) => {
    const q = quandDepart(x, ici);
    return el('p', { class: 'd-bus-item' },
      el('span', { class: 'd-bus-stop', texte: a.train ? `Gare de ${a.nom}` : a.nom }),
      el('span', { class: 'd-bus-dir', texte: `${libelleLigne(x)} → ${x.destination ?? '?'}` }),
      el('span', { class: `d-bus-time${/^dans|^maintenant/.test(q) ? ' d-bus-soon' : ''}`, texte: estSupprime(x) ? `${q} (supprimé)` : q }));
  }));
}

async function bureauDechets() {
  const r = await json('api/dechetteries').catch(() => null);
  if (!r) { remplacer('d-dechets', vide(INDISPO_COURT)); return; }
  if (!r.dechetteries.length) { remplacer('d-dechets', vide('Aucune déchetterie renseignée')); return; }
  const [d] = maDechetterie(r);
  remplacer('d-dechets', el('p', { class: 'd-dechet-nom' }, el('span', { 'aria-hidden': 'true', texte: '🏭 ' }), d.nom), el('p', { class: 'd-dechet-etat' }, etatSite(d)));
}

// Signalement rapide : les quatre premières catégories de la commune (MAT en
// écrit quatre à la main ; ici elles viennent de la base). Le clic ouvre
// l’écran avec la catégorie déjà choisie.
async function bureauSignalement() {
  const r = await json('api/signalements/categories').catch(() => null);
  if (!r?.categories?.length) return;
  remplacer('d-signal', ...r.categories.slice(0, 4).map((c) => {
    const a = el('a', { href: '#signaler' }, ...(c.icone ? [el('span', { 'aria-hidden': 'true', texte: `${c.icone} ` })] : []), c.libelle);
    a.addEventListener('click', () => { if (choisirSignalement) setTimeout(() => choisirSignalement(c.libelle), 0); else signalementEnAttente = c.libelle; });
    return a;
  }));
}

async function bureauActualites() {
  const r = await json('api/publications').catch(() => null);
  if (!r) { remplacer('d-actus', vide(INDISPO_COURT)); return; }
  if (!r.publications.length) { remplacer('d-actus', vide('Aucune actualité')); return; }
  // Trois et non cinq (MAT) : à cinq, la carte faisait déborder sa colonne.
  remplacer('d-actus', ...r.publications.slice(0, 3).map((p) => {
    const extrait = (p.corps ?? '').replace(/\s+/g, ' ').trim();
    return el('a', { class: 'd-actu-item', href: '#actualites' },
      ...(p.photos?.[0]?.url ? [el('img', { class: 'd-actu-img', src: p.photos[0].url, alt: '', loading: 'lazy' })] : []),
      el('span', { class: 'd-actu-body' },
        ...(p.publie_le ? [el('span', { class: 'd-actu-date', texte: jourCourt(p.publie_le) })] : []),
        el('strong', { class: 'd-actu-title', texte: p.titre }),
        ...(extrait ? [el('span', { class: 'd-actu-excerpt', texte: extrait.length > 90 ? `${extrait.slice(0, 90)}…` : extrait })] : [])));
  }));
}

async function bureauProchain(maintenant) {
  const r = await json('api/agenda').catch(() => null);
  const e = r?.evenements.find((x) => x.debut && new Date(x.fin ?? x.debut) >= maintenant);
  if (!e) return;
  remplacer('d-prochain', el('a', { class: 'd-featured', href: '#agenda' },
    el('p', { class: 'd-featured-badge', texte: 'Prochain évènement' }),
    el('h3', { class: 'd-featured-title', texte: e.titre }),
    ...(e.lieu ? [el('p', { class: 'd-featured-lieu' }, el('span', { 'aria-hidden': 'true', texte: '📍 ' }), e.lieu)] : []),
    el('p', { class: 'd-featured-meta', texte: `${dateFr(e.debut)} · ${libelleJours(e.debut, maintenant)}` }),
    ...(e.corps ? [el('p', { class: 'd-featured-desc', texte: e.corps })] : []),
    el('p', { class: 'd-featured-plus', texte: 'Voir l’agenda complet →' })));
}

async function bureauSorties() {
  const r = await json('api/sorties').catch(() => null);
  if (!r) return;
  const badge = $('#d-sorties-badge');
  if (badge && Number.isFinite(r.rayon_km)) badge.lastChild.textContent = badge.dataset.rayon.replace('{rayon}', String(r.rayon_km).replace('.', ','));
  remplacer('d-sorties', ...r.evenements.slice(0, 3).map((e) => el('li', { class: 'd-event-card' },
    el('p', { class: 'd-event-card-date', texte: dateFr(e.debut) }),
    el('p', { class: 'd-event-card-title', texte: e.titre }),
    ...(e.ville ?? e.commune ? [el('p', { class: 'd-event-card-place', texte: e.ville ?? e.commune })] : []))));
}

function bureauHoraires(p) {
  for (const tr of document.querySelectorAll('.d-horaires tr[data-du]')) {
    const du = numeroJour(tr.dataset.du); const au = numeroJour(tr.dataset.au || tr.dataset.du);
    tr.classList.toggle('aujourdhui', du !== null && au !== null && (du <= au ? p.jour >= du && p.jour <= au : p.jour >= du || p.jour <= au));
  }
}

async function bureau() {
  if (!$('.d-main-grid')) return;
  const maintenant = new Date();
  bureauHoraires(heureDeParis(maintenant));
  await Promise.all([bureauMeteo(), bureauTransports(), bureauDechets(), bureauSignalement(), bureauActualites(), bureauProchain(maintenant), bureauSorties()]
    .map((p) => p.catch(() => {})));
}

// Le ciel, repris de MAT (js/mat-ambiance.js, licence MIT) : couches
// décoratives générées, positions tirées au hasard. Un pictogramme passe par
// data-c (affiché en CSS) : la couche ne contient aucun texte.
const hasard = (min, max) => min + Math.random() * (max - min);
const fixe = (n, d = 1) => n.toFixed(d);
function goutte(couche, classe, style = {}, c = null) {
  const g = document.createElement('i');
  g.className = classe;
  if (c) g.dataset.c = c;
  Object.assign(g.style, style);
  couche.append(g);
  return g;
}
// Chute avec balancement (flocons, pétales, étincelles…).
function chute(couche, c, n, dMin, dMax, tMin, tMax) {
  for (let i = 0; i < n; i++) {
    goutte(couche, 'flocon', { left: `${fixe(hasard(0, 100))}%`, fontSize: `${fixe(hasard(tMin, tMax), 2)}rem`, animationDelay: `-${fixe(hasard(0, dMax), 2)}s`, animationDuration: `${fixe(hasard(dMin, dMax), 2)}s` }, c);
  }
}
function nuages(couche, n) {
  for (let i = 0; i < n; i++) {
    const d = hasard(25, 45);
    goutte(couche, 'nuage', { top: `${fixe(hasard(4, 54))}%`, width: `${Math.round(hasard(140, 270))}px`, height: `${Math.round(hasard(36, 66))}px`, animationDuration: `${fixe(d)}s`, animationDelay: `-${fixe(hasard(0, d))}s` });
  }
}
// Reflet d’objectif par ciel dégagé, source en haut à gauche.
function soleil(couche) {
  const s = goutte(couche, 'soleil');
  const coeur = goutte(s, 'soleil-coeur');
  for (const [angle, long, op] of [[0, 400, 0.7], [62, 230, 0.4], [118, 170, 0.28], [28, 130, 0.2]]) {
    goutte(coeur, 'rayon', { width: `${long}px`, opacity: String(op), transform: `translate(-50%, -50%) rotate(${angle}deg)` });
  }
  [[30, 31, 28, 0.18], [41, 45, 16, 0.14], [52, 58, 36, 0.11], [63, 72, 20, 0.16], [74, 85, 26, 0.1]].forEach(([x, y, d, op], i) => {
    goutte(s, 'fantome', { left: `${x}%`, top: `${y}%`, width: `${d}px`, height: `${d}px`, opacity: String(op), animationDelay: `-${fixe(i * 1.9)}s` });
  });
}
function etoiles(couche, n, eclat = 1, couleur = null) {
  for (let i = 0; i < n; i++) {
    goutte(couche, 'etoile', {
      left: `${fixe(hasard(2, 98))}%`, top: `${fixe(hasard(3, 58))}%`, fontSize: `${fixe(hasard(0.3, 0.7) * (eclat < 1 ? 0.85 : 1), 2)}rem`,
      opacity: String(eclat), ...(couleur && { color: couleur }), animationDelay: `-${fixe(hasard(0, 3), 2)}s`, animationDuration: `${fixe(hasard(1.6, 4), 2)}s`,
    }, '✦');
  }
}
function feuilles(couche, n) {
  for (let i = 0; i < n; i++) {
    const d = hasard(11, 19);
    goutte(couche, 'feuille', { left: `${fixe(hasard(0, 100))}%`, fontSize: `${fixe(hasard(0.55, 1), 2)}rem`, animationDuration: `${fixe(d)}s`, animationDelay: `-${fixe(hasard(0, d))}s` }, i % 2 ? '🍁' : '🍂');
  }
}
function fanions(couche, couleurs, n = 17) {
  for (let i = 0; i < n; i++) goutte(couche, 'fanion', { left: `${fixe(0.5 + i * (100 / n))}%`, color: couleurs[i % couleurs.length], animationDelay: `-${fixe(i * 0.16, 2)}s` });
}
function feuArtifice(couche) {
  const c = ['rgb(255 235 140 / 0.55)', 'rgb(150 200 255 / 0.5)', 'rgb(255 160 180 / 0.5)'];
  for (let i = 0; i < 5; i++) {
    goutte(couche, 'feu', { left: `${fixe(hasard(18, 82))}%`, top: `${fixe(hasard(10, 40))}%`, background: `radial-gradient(circle at center, ${c[i % 3]}, rgb(255 255 255 / 0) 68%)`, animationDelay: `-${fixe(i * 0.9)}s` });
  }
}
function guirlande(couche) {
  const c = ['#f87171', '#fbbf24', '#34d399', '#60a5fa', '#f472b6'];
  let n = 0;
  for (let a = 0; a < 3; a++) {
    goutte(couche, 'cordon', { left: `${fixe(a * (100 / 3), 2)}%`, width: `${fixe(100 / 3, 2)}%` });
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      goutte(couche, 'ampoule', { left: `${fixe((a + t) * (100 / 3), 2)}%`, top: `${fixe(5 + Math.sin(t * Math.PI) * 21)}px`, background: c[n % 5], color: c[n % 5], animationDelay: `-${fixe(n * 0.32, 2)}s` });
      n++;
    }
  }
}
function confettis(couche, couleurs, n = 18) {
  for (let i = 0; i < n; i++) goutte(couche, 'confetti', { left: `${fixe(hasard(0, 100))}%`, background: couleurs[i % couleurs.length], animationDelay: `-${fixe(hasard(0, 6), 2)}s`, animationDuration: `${fixe(hasard(5, 9), 2)}s` });
}
function peindre(couche, effet) {
  switch (effet) {
    case 'pluie': case 'orage':
      for (let i = 0; i < (effet === 'orage' ? 26 : 20); i++) goutte(couche, 'goutte', { left: `${fixe(hasard(0, 100))}%`, animationDelay: `${fixe(hasard(0, 1.2), 2)}s`, animationDuration: `${fixe(hasard(0.7, 1.3), 2)}s` });
      if (effet === 'orage') goutte(couche, 'eclair');
      break;
    case 'neige': chute(couche, '❄', 14, 6, 12, 0.4, 0.9); break;
    case 'brouillard': goutte(couche, 'brume'); goutte(couche, 'brume brume2'); break;
    case 'nuages': nuages(couche, 3); break;
    case 'couvert': nuages(couche, 5); break;
    case 'soleil': soleil(couche); break;
    case 'etoiles': etoiles(couche, 13); break;
    case 'etoiles-pales': etoiles(couche, 6, 0.5); break;
    case 'noel': guirlande(couche); etoiles(couche, 9, 0.85, '#ffe9a8'); break;
    case 'hiver':
      for (let i = 0; i < 8; i++) goutte(couche, 'givre', { left: `${fixe(i < 4 ? hasard(0, 26) : hasard(74, 98))}%`, top: `${fixe(hasard(0, 62))}%`, fontSize: `${fixe(hasard(0.5, 1.1), 2)}rem`, animationDelay: `-${fixe(hasard(0, 5), 2)}s` }, '❅');
      break;
    case 'ete':
      ['🦋', '🦋', '🌼'].forEach((c, i) => goutte(couche, 'papillon', { top: `${fixe(hasard(12, 52))}%`, fontSize: `${fixe(hasard(0.75, 1.15), 2)}rem`, animationDuration: `${fixe(hasard(11, 17))}s`, animationDelay: `-${fixe(i * 3.6)}s` }, c));
      break;
    case 'nouvel-an': chute(couche, '✨', 12, 7, 12, 0.4, 0.7); break;
    case 'printemps': chute(couche, '🌸', 10, 8, 14, 0.5, 0.8); break;
    case 'musique': chute(couche, '🎵', 10, 7, 12, 0.5, 0.8); break;
    case 'paques':
      for (let i = 0; i < 10; i++) goutte(couche, 'oeuf', { left: `${fixe(hasard(0, 100))}%`, background: ['#fbcfe8', '#bfdbfe', '#fde68a', '#bbf7d0', '#ddd6fe'][i % 5], animationDelay: `-${fixe(hasard(0, 8), 2)}s`, animationDuration: `${fixe(hasard(7, 12), 2)}s` });
      break;
    case 'quatorze-juillet': fanions(couche, ['#0055a4', '#f2f2f2', '#ef4135']); feuArtifice(couche); break;
    case 'fete-locale': fanions(couche, ['#f87171', '#fbbf24', '#34d399', '#60a5fa', '#f472b6']); confettis(couche, ['#f87171', '#fbbf24', '#34d399', '#60a5fa', '#f472b6']); break;
    case 'automne': feuilles(couche, 10); break;
    case 'halloween':
      for (let i = 0; i < 4; i++) goutte(couche, 'chauve-souris', { top: `${fixe(hasard(8, 53))}%`, fontSize: `${fixe(hasard(0.6, 1.1), 2)}rem`, animationDelay: `-${fixe(hasard(0, 9), 2)}s`, animationDuration: `${fixe(hasard(8, 14), 2)}s` }, '🦇');
      feuilles(couche, 6);
      break;
    default: break;
  }
}

// Teinte de l’entête (MAT) : le temps d’abord, puis le moment de la journée.
function teinte(a) {
  if (a.famille === 'orage') return 'orage';
  if (['couvert', 'brouillard', 'pluie', 'neige'].includes(a.famille)) return 'couvert';
  if (['nuit', 'aube', 'crepuscule'].includes(a.moment)) return a.moment;
  return '';
}

let dernierCiel = { meteoDuJour: null, feteLocale: false };
// Aperçu des ambiances (MAT, usage mairie) : en mémoire seulement, un
// rechargement revient au réel. null = ciel réel.
let simulation = null;
// Un moment simulé se traduit en heure d’une journée fictive (lever 8 h, coucher 18 h).
const MINUTES_SIMULEES = { jour: 720, aube: 480, crepuscule: 1080, nuit: 1380 };
function dessinerCiel(meteoDuJour, feteLocale, maintenant) {
  dernierCiel = { meteoDuJour, feteLocale };
  const zone = $('#essentiel');
  const couche = $('.entete .ciel');
  if (!couche) return;
  const p = heureDeParis(maintenant);
  const jour = meteoDuJour?.jours?.find((j) => j.date === p.date) ?? null;
  const a = simulation
    ? ambiance({
      code: simulation.code, minutes: MINUTES_SIMULEES[simulation.moment], lever: '08:00', coucher: '18:00',
      fetesDuJour: fetes(simulation.date ? heureDeParis(new Date(`${simulation.date}T12:00:00`)) : p, { feteLocale }),
    })
    : ambiance({
      code: meteoDuJour?.actuel?.code ?? null, minutes: p.minutes,
      lever: jour?.lever ?? null, coucher: jour?.coucher ?? null, fetesDuJour: fetes(p, { feteLocale }),
    });
  zone.dataset.meteo = a.famille;
  zone.dataset.moment = a.moment;
  zone.dataset.effets = a.effets.join(' ');
  const t = teinte(a);
  if (t) couche.parentElement.dataset.teinte = t; else delete couche.parentElement.dataset.teinte;
  // La carte Météo reste réelle pendant un aperçu.
  if (meteoDuJour && !simulation) ecrire('carte-meteo-picto', pictoMeteo(meteoDuJour.actuel?.code ?? null, a.moment));
  couche.replaceChildren();
  // Rien n’est généré si l’habitant ou son téléphone demande moins d’animations.
  const reduit = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.animations === 'non';
  if (!reduit) for (const effet of a.effets) peindre(couche, effet);
}

// ── Aperçu des ambiances (repris de MAT, js/mat-ambiance.js — usage mairie) ──
// Voir toutes les combinaisons météo × moment × saison sans attendre la vraie
// météo, et sans jamais tromper un habitant :
//   • déclencheur caché : CINQ appuis rapides sur le titre de la fenêtre
//     « Personnalisation » (800 ms au plus entre deux). Pas d’appui long : au
//     doigt, le moindre glissement l’annulait (leçon de MAT) ;
//   • l’état vit en mémoire seulement : tout rechargement revient au réel ;
//   • un bandeau « APERÇU » reste affiché tant que la simulation est active ;
//   • le panneau n’est construit qu’au déclenchement (absent du DOM des habitants).
// La fenêtre Personnalisation est modale (le reste de la page est inerte) : elle
// se ferme pour laisser voir l’entête et le panneau.
const APERCU_METEO = [['Ciel dégagé', 0], ['Partiellement nuageux', 2], ['Couvert', 3], ['Brouillard', 45], ['Pluie', 61], ['Averses', 80], ['Orage', 95], ['Neige', 73]];
const APERCU_MOMENT = [['Plein jour', 'jour'], ['Aube', 'aube'], ['Crépuscule', 'crepuscule'], ['Nuit', 'nuit']];
// Dates choisies pour tomber dans chaque période de fetes() (essentiel.js).
const APERCU_SAISON = [
  ['Aucune (période réelle)', ''], ['Printemps (20-22 mars)', '2026-03-21'], ['Pâques (samedi → lundi)', '2026-04-05'],
  ['Été (21-23 juin)', '2026-06-22'], ['14 Juillet', '2026-07-14'], ['Automne (23-25 sept.)', '2026-09-24'],
  ['Halloween (29-31 oct.)', '2026-10-30'], ['Noël (15-30 déc.)', '2026-12-17'], ['Hiver (21-23 déc.)', '2026-12-22'], ['Nouvel An', '2026-12-31'],
];
const COULEUR_APERCU = '#1a3d2b';
function apercuAmbiances() {
  if ($('#apercu-ambiances')) return;
  const choix = (id, libelle, options) => {
    const s = el('select', { id, style: `display:block;width:100%;margin-top:4px;padding:9px 10px;border:1.5px solid #8fae9a;border-radius:10px;font:inherit;font-size:0.85rem;background:#ffffff;color:${COULEUR_APERCU}` },
      ...options.map(([texte, v]) => el('option', { value: String(v), texte })));
    return [el('label', { style: `display:block;margin-bottom:10px;font-size:0.75rem;font-weight:800;color:${COULEUR_APERCU}` }, libelle, s), s];
  };
  const [lMeteo, sMeteo] = choix('apercu-meteo', 'Météo', APERCU_METEO);
  const [lMoment, sMoment] = choix('apercu-moment', 'Moment', APERCU_MOMENT);
  const [lSaison, sSaison] = choix('apercu-saison', 'Saison / fête', APERCU_SAISON);
  const bouton = (texte, plein) => el('button', { type: 'button', texte, style: `flex:1;min-height:44px;padding:11px;border-radius:10px;font:inherit;font-weight:800;font-size:0.82rem;cursor:pointer;${plein ? `border:none;background:${COULEUR_APERCU};color:#ffffff` : `border:1.5px solid #8fae9a;background:#ffffff;color:${COULEUR_APERCU}`}` });
  const revenir = bouton('Revenir au réel', false);
  const fermer = bouton('Fermer', true);
  const boite = el('div', {
    id: 'apercu-ambiances', role: 'dialog', 'aria-labelledby': 'titre-apercu-ambiances',
    style: 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99998;width:min(340px,92vw);background:#ffffff;border-radius:16px;padding:16px;box-shadow:0 12px 40px rgb(0 0 0 / 0.35);font-family:Nunito,sans-serif',
  },
  el('h2', { id: 'titre-apercu-ambiances', texte: '🎨 Aperçu des ambiances', style: `margin:0 0 12px;font-size:0.9rem;font-weight:900;color:${COULEUR_APERCU}` }),
  lMeteo, lMoment, lSaison, el('div', { style: 'display:flex;gap:8px;margin-top:6px' }, revenir, fermer));
  document.body.append(boite);
  const appliquer = () => {
    simulation = { code: Number(sMeteo.value), moment: sMoment.value, date: sSaison.value };
    bandeauApercu(true);
    dessinerCiel(dernierCiel.meteoDuJour, dernierCiel.feteLocale, new Date());
  };
  for (const s of [sMeteo, sMoment, sSaison]) s.addEventListener('change', appliquer);
  revenir.addEventListener('click', () => {
    simulation = null;
    bandeauApercu(false);
    dessinerCiel(dernierCiel.meteoDuJour, dernierCiel.feteLocale, new Date());
  });
  fermer.addEventListener('click', () => boite.remove());
  appliquer();
  sMeteo.focus();
}
function bandeauApercu(actif) {
  const b = $('#apercu-bandeau');
  if (!actif) { b?.remove(); return; }
  if (b) return;
  // #b45309 sur blanc : 5,0:1 (AA).
  document.body.prepend(el('div', {
    id: 'apercu-bandeau', role: 'status', texte: '🎨 APERÇU — ambiance simulée, non réelle',
    style: 'position:fixed;top:0;left:0;right:0;z-index:99999;padding:7px 14px;background:#b45309;color:#ffffff;font-family:Nunito,sans-serif;font-size:0.75rem;font-weight:800;text-align:center;box-shadow:0 2px 10px rgb(0 0 0 / 0.25)',
  }));
}
function declencheurApercu() {
  const titre = $('#titre-personnalisation');
  if (!titre) return;
  let compte = 0; let dernier = 0;
  titre.addEventListener('click', () => {
    const t = Date.now();
    compte = t - dernier <= 800 ? compte + 1 : 1;
    dernier = t;
    // Évite le surlignage du titre pendant la série d’appuis.
    if (compte >= 2) window.getSelection?.().removeAllRanges();
    if (compte >= 5) {
      compte = 0;
      // Ouvert une fois la fenêtre fermée : le focus, rendu au bouton par la
      // fermeture, passe ensuite au panneau.
      const d = $('#personnalisation');
      if (d?.open) { d.addEventListener('close', apercuAmbiances, { once: true }); d.close(); } else apercuAmbiances();
    }
  });
}

async function essentiel() {
  if (!$('#essentiel')) return;
  const maintenant = new Date();
  ecrire('date-du-jour', new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }).format(maintenant));
  ecrire('fete-du-jour', libelleFete(feteDuJour(maintenant)));
  carteMairie(heureDeParis(maintenant));
  carteBus().catch(() => {});
  carteCarburant().catch(() => {});
  const [m, , feteLocale] = await Promise.all([carteMeteo(), carteDechets(), carteAgenda(maintenant)]);
  dessinerCiel(m, feteLocale, maintenant);
  setInterval(() => {
    const t = new Date();
    carteMairie(heureDeParis(t));
    dessinerCiel(m, feteLocale, t);
  }, 10 * 60 * 1000);
}

// Fenêtres « Urgences » et « Personnalisation » : <dialog> natif (Échap, focus piégé).
const CLE_PERSO = 'tav_personnalisation';
const PERSO = ['taille', 'theme', 'animations', 'contraste', 'daltonien', 'cibles', 'interligne', 'lecture', 'entete', 'encarts'];
// Réglage appliqué tant que l’habitant n’a rien choisi (décision 0079 : thème bleu ;
// « commune » = couleur de la commune). Jamais écrit dans le téléphone.
// ⛔ Garder en phase avec le script de tête de gabarits/coquille.html.
const DEFAUTS_PERSO = { theme: 'bleu' };
const lirePerso = () => { try { return JSON.parse(localStorage.getItem(CLE_PERSO) ?? '{}') ?? {}; } catch { return {}; } };
function fenetres() {
  // Deux boutons par fenêtre : l’entête du téléphone et la barre du bureau
  // (décision 0074) ; le focus revient à celui qui l’a ouverte.
  const lier = (dialogue, ...boutons) => {
    const d = $(dialogue);
    if (!d?.showModal) return;
    let ouvreur = null;
    for (const b of boutons.map((s) => $(s)).filter(Boolean)) b.addEventListener('click', () => { ouvreur = b; d.showModal(); });
    d.querySelector('.fermer')?.addEventListener('click', () => d.close());
    d.addEventListener('close', () => ouvreur?.focus());
  };
  lier('#urgences', '#ouvrir-urgences', '#bureau-urgences');
  lier('#personnalisation', '#ouvrir-personnalisation', '#bureau-personnalisation');
  declencheurApercu();
  const form = $('#personnalisation form');
  if (!form) return;
  const racine = document.documentElement;
  const appliquer = (nom, valeur) => {
    const v = valeur || DEFAUTS_PERSO[nom];
    if (v) racine.dataset[nom] = v; else delete racine.dataset[nom];
    if (nom === 'theme') barreDuTelephone(v);
  };
  // Barre du téléphone accordée au thème (décision 0079) ; même règle que le script de tête.
  const barreDuTelephone = (theme) => {
    const m = document.querySelector('meta[name="theme-color"]');
    if (!m) return;
    m.content = theme === 'commune' && m.dataset.commune ? m.dataset.commune : theme === 'sombre' ? '#121212' : '#1f5c99';
  };
  const afficher = () => {
    const perso = lirePerso();
    for (const r of form.querySelectorAll('input[type="radio"]')) r.checked = (perso[r.name] || DEFAUTS_PERSO[r.name] || '') === r.value;
    // « Animations du ciel » : coché = affichées (la valeur enregistrée est « non »).
    for (const c of form.querySelectorAll('input[type="checkbox"]')) c.checked = 'inverse' in c.dataset ? perso[c.name] !== c.value : perso[c.name] === c.value;
  };
  afficher();
  if (!('speechSynthesis' in window)) $('#option-lecture')?.remove();
  form.addEventListener('change', (e) => {
    const c = e.target;
    if (!PERSO.includes(c.name)) return;
    const valeur = c.type === 'checkbox' ? ((c.checked !== ('inverse' in c.dataset)) ? c.value : '') : c.value;
    const p = { ...lirePerso(), [c.name]: valeur };
    appliquer(c.name, valeur);
    try { localStorage.setItem(CLE_PERSO, JSON.stringify(p)); } catch { /* réglage valable pour cette visite seulement */ }
    if (c.name === 'animations') dessinerCiel(dernierCiel.meteoDuJour, dernierCiel.feteLocale, new Date());
    if (c.name === 'lecture') lectureVocale();
  });
  $('#reinitialiser')?.addEventListener('click', () => {
    for (const nom of PERSO) appliquer(nom, '');
    try { localStorage.removeItem(CLE_PERSO); } catch { /* rien à effacer */ }
    afficher();
    dessinerCiel(dernierCiel.meteoDuJour, dernierCiel.feteLocale, new Date());
    lectureVocale();
  });
}

// Lecture vocale (MAT) : un bouton « Écouter » sous chaque actualité et chaque
// réponse de MEL, tant que l’habitant l’a activée. Synthèse du navigateur, en français.
const LISIBLES = '.publication, .mel-reponse';
function lectureVocale() {
  const active = document.documentElement.dataset.lecture === 'oui' && 'speechSynthesis' in window;
  for (const b of document.querySelectorAll('.ecouter')) if (!active) b.remove();
  if (!active) { window.speechSynthesis?.cancel(); return; }
  for (const bloc of document.querySelectorAll(LISIBLES)) {
    if (bloc.querySelector(':scope > .ecouter')) continue;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ecouter'; b.textContent = '🔊 Écouter';
    b.addEventListener('click', () => {
      window.speechSynthesis.cancel();
      const texte = [...bloc.childNodes].filter((n) => n !== b).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
      const u = new SpeechSynthesisUtterance(texte);
      u.lang = 'fr-FR';
      window.speechSynthesis.speak(u);
    });
    bloc.append(b);
  }
}
function suivreLecture() {
  const zone = $('#contenu');
  if (!zone || !('MutationObserver' in window)) return;
  let attente = false;
  new MutationObserver(() => {
    if (attente || document.documentElement.dataset.lecture !== 'oui') return;
    attente = true;
    queueMicrotask(() => { attente = false; lectureVocale(); });
  }).observe(zone, { childList: true, subtree: true });
  lectureVocale();
}

// Écrans (décision 0033) : l’adresse #rubrique ouvre la rubrique seule et
// efface l’accueil ; « Retour à l’accueil » (#) le rend, le focus revient à la
// tuile d’origine. Une ancre intérieure (#publication-…, notification) ouvre
// l’écran qui la contient.
let origine = null;
function ecrans() {
  const montrer = () => {
    const cible = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
    const nom = decodeURIComponent(location.hash.slice(1));
    // Une publication pas encore chargée : on ouvre déjà les actualités.
    const ecran = cible?.closest('.ecran') ?? (nom.startsWith('publication-') ? $('#actualites') : null);
    for (const e of document.querySelectorAll('.ecran.ouvert')) if (e !== ecran) e.classList.remove('ouvert');
    // Panneau (décision 0052, comme MAT) : le reste de la page est inerte tant qu’il est ouvert.
    for (const n of document.body.children) if (!['MAIN', 'SCRIPT', 'DIALOG'].includes(n.tagName)) n.inert = Boolean(ecran);
    for (const e of document.querySelectorAll('.ecran')) if (e !== ecran) { e.removeAttribute('role'); e.removeAttribute('aria-modal'); e.removeAttribute('aria-label'); }
    if (ecran) {
      const deja = ecran.classList.contains('ouvert');
      ecran.classList.add('ouvert');
      ecran.setAttribute('role', 'dialog');
      ecran.setAttribute('aria-modal', 'true');
      ecran.setAttribute('aria-label', ecran.querySelector('h2')?.textContent.trim() || ecran.id);
      if (!deja) ecran.scrollTop = 0;
      if (document.body.dataset.ecran !== ecran.id && /^[a-z-]{1,30}$/.test(ecran.id)) compter(`ecran:${ecran.id}`);
      document.body.dataset.ecran = ecran.id;
      document.dispatchEvent(new CustomEvent('tav:ecran', { detail: ecran.id }));
      if (ecran.id === 'urbanisme') carte3d();
      const titre = ecran.querySelector('h2');
      if ((cible === ecran || !cible) && titre) { titre.tabIndex = -1; titre.focus({ preventScroll: true }); } else cible?.scrollIntoView();
    } else {
      delete document.body.dataset.ecran;
      if (origine?.isConnected) { origine.focus(); origine.scrollIntoView({ block: 'center' }); }
      origine = null;
    }
  };
  document.addEventListener('click', (e) => {
    const lien = e.target.closest?.('a[href*="#"]');
    if (lien && !lien.closest('.ecran') && lien.id !== 'retour-accueil') origine = lien;
  });
  // Échap ferme le panneau, comme la croix (une fenêtre ouverte par-dessus se ferme d’abord seule).
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !document.body.dataset.ecran || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    $('#retour-accueil')?.click();
  });
  window.addEventListener('hashchange', montrer);
  montrer();
}

// Installation (décision 0033) : comptée une fois par appareil, à la première
// ouverture de l’application installée (comme MAT) ; rien d’autre n’est envoyé.
const CLE_INSTALLATION = 'tav_installation';
// Bandeau d’installation, celui de MAT : visible tant que l’application n’est ni
// installée ni écartée ; « Installer » ouvre l’invite du navigateur s’il en a
// une (Android, ordinateur), sinon les étapes (iPhone). Clé en chaîne brute.
const CLE_BANDEAU_INSTALLATION = 'tav_installation_bandeau';
let invite = null;
function bandeauInstallation() {
  const bandeau = $('#bandeau-installation');
  const aide = $('#aide-installation');
  if (!bandeau) return;
  const installee = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  let etat = null;
  try { etat = localStorage.getItem(CLE_BANDEAU_INSTALLATION); } catch { /* stockage indisponible */ }
  const ua = navigator.userAgent || '';
  const plateforme = /iPhone|iPad|iPod/i.test(ua) ? 'ios' : /Android/i.test(ua) ? 'android' : 'pc';
  const nom = $('#ib-titre').textContent.replace(/^Installez (.*) sur votre téléphone !$/, '$1');
  $('#ib-titre').textContent = { ios: `Installez ${nom} sur votre iPhone / iPad`, android: `Installez ${nom} sur votre téléphone`, pc: `Installez ${nom} sur votre ordinateur` }[plateforme];
  $('#ib-sous-titre').textContent = { ios: 'Touchez pour voir les étapes d’installation dans Safari', android: 'Touchez pour voir les étapes Android', pc: 'Touchez pour voir les étapes PC' }[plateforme];
  for (const s of aide?.querySelectorAll('[data-plateforme]') ?? []) s.hidden = s.dataset.plateforme !== plateforme;
  const cacher = (valeur) => {
    bandeau.hidden = true;
    try { localStorage.setItem(CLE_BANDEAU_INSTALLATION, valeur); } catch { /* reviendra à la prochaine visite */ }
    // Installée depuis le navigateur : proposer les alertes, comme MAT.
    if (valeur === 'installee') setTimeout(() => proposerNotifs().catch(() => {}), 800);
  };
  bandeau.hidden = installee || etat === 'installee' || etat === 'ecarte';
  const installer = () => {
    if (invite) {
      invite.prompt();
      invite.userChoice.then((r) => { if (r.outcome === 'accepted') cacher('installee'); invite = null; }).catch(() => {});
    } else if (aide?.showModal) {
      aide.showModal();
    }
  };
  bandeau.addEventListener('click', installer);
  $('#ib-installer').addEventListener('click', (e) => { e.stopPropagation(); installer(); });
  $('#ib-fermer').addEventListener('click', (e) => { e.stopPropagation(); cacher('ecarte'); });
  aide?.querySelector('.fermer')?.addEventListener('click', () => aide.close());
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    invite = e;
    if (!installee && etat !== 'ecarte') bandeau.hidden = false;
  });
  window.addEventListener('appinstalled', () => cacher('installee'));
}

async function installation() {
  const installee = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  if (!installee) return;
  // Première ouverture de l’application installée : proposer les alertes (une fois, comme MAT).
  proposerNotifs().catch(() => {});
  try { if (localStorage.getItem(CLE_INSTALLATION)) return; } catch { return; }
  const r = await fetch('api/installation', { method: 'POST' });
  if (r.ok) try { localStorage.setItem(CLE_INSTALLATION, '1'); } catch { /* recompté à la prochaine ouverture */ }
}


// Guide « Je viens d’emménager » (MAT) : cases gardées sur le téléphone, progression.
const CLE_GUIDE = 'tav_guide_arrivee';
function guideArrivee() {
  const cases = [...document.querySelectorAll('#bienvenue input[data-cle]')];
  if (!cases.length) return;
  const lire = () => { try { return JSON.parse(localStorage.getItem(CLE_GUIDE) ?? '{}') ?? {}; } catch { return {}; } };
  const ecrire = (o) => { try { localStorage.setItem(CLE_GUIDE, JSON.stringify(o)); } catch { /* gardé pour cette visite */ } };
  const compte = $('#guide-compte'); const barre = $('#guide-progression'); const raz = $('#guide-decocher');
  const majEtat = () => {
    const n = cases.filter((c) => c.checked).length;
    compte.textContent = `${n} / ${cases.length} ${n > 1 ? 'démarches faites' : 'démarche faite'}`;
    barre.style.width = `${Math.round((n / cases.length) * 100)}%`;
    raz.hidden = n === 0;
  };
  const faites = lire();
  for (const c of cases) {
    c.checked = Boolean(faites[c.dataset.cle]);
    c.addEventListener('change', () => {
      const o = lire();
      if (c.checked) o[c.dataset.cle] = 1; else delete o[c.dataset.cle];
      ecrire(o); majEtat();
    });
  }
  raz.addEventListener('click', () => { ecrire({}); for (const c of cases) c.checked = false; majEtat(); cases[0].focus(); });
  majEtat();
}

// Démarrage (décision 0083, comme MAT ADR-0041) : seul ce que l’accueil montre
// se charge à l’ouverture. Un écran fermé se remplit à sa première ouverture :
// lancer ses ~20 lectures d’emblée retardait d’autant les cartes de l’accueil
// (requêtes en concurrence sur le serveur), et Leaflet, la météo détaillée…
// étaient téléchargés sans qu’on aille jamais les voir.
// ⛔ Les actualités restent au démarrage : elles posent la pastille de la tuile.
const ECRANS_A_LA_DEMANDE = [[communes, '#communes'], [services, '#services'], [associations, '#associations'],
  [entreprises, '#entreprises'], [conseil, '#conseil'], [marches, '#marches'], [objetsTrouves, '#objets-trouves'], [sorties, '#sorties'],
  [carburants, '#carburants'], [transports, '#transports'], [agenda, '#agenda'], [mel, '#mel'], [meteo, '#meteo'],
  [dechets, '#dechets'], [urbanismeAccueil, '#urbanisme-infos'], [signaler, '#signaler'], [idees, '#idees']];
function aLaDemande(f, selecteur) {
  // Zone hors d’un écran (ou introuvable) : rien à attendre.
  const ecran = $(selecteur)?.closest('.ecran');
  if (!ecran || ecran.classList.contains('ouvert')) { f().catch(() => {}); return; }
  const ouvrir = (e) => {
    if (e.detail !== ecran.id) return;
    document.removeEventListener('tav:ecran', ouvrir);
    // L’écran s’est ouvert vide : nom et focus, que ecrans() tire du h2, se posent une fois rempli.
    f().catch(() => {}).finally(() => {
      const titre = ecran.querySelector('h2');
      if (!titre || !ecran.classList.contains('ouvert')) return;
      ecran.setAttribute('aria-label', titre.textContent.trim());
      if (!ecran.contains(document.activeElement)) { titre.tabIndex = -1; titre.focus({ preventScroll: true }); }
    });
  };
  document.addEventListener('tav:ecran', ouvrir);
}
// Les cartes du bureau sont masquées sous 1024 px : ne les lire qu’à cette largeur (une fois).
function bureauSiLarge() {
  const large = window.matchMedia?.('(min-width: 1024px)');
  if (!large || large.matches) { bureau().catch(() => {}); return; }
  const passer = () => { if (!large.matches) return; large.removeEventListener('change', passer); bureau().catch(() => {}); };
  large.addEventListener('change', passer);
}

// Une panne d’une partie n’empêche pas les autres (chacune attrape la sienne).
ecrans();
fenetres();
bandeauInstallation();
suivreLecture();
guideArrivee();
for (const f of [installation, essentiel, actualites, frequentation, notifications]) f().catch(() => {});
bureauSiLarge();
for (const [f, selecteur] of ECRANS_A_LA_DEMANDE) aLaDemande(f, selecteur);
