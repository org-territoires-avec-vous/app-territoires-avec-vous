// Grille d’accueil, pied de page et pages obligatoires d’une commune (BF-26,
// BF-45 ; T12). Rien d’inventé : une donnée absente de la fiche s’affiche
// « indisponible ». Les textes viennent de i18n/fr.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { URGENCES } from '../public/essentiel.js';

const M = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'i18n', 'fr.json'), 'utf8'));
export const P = M.pages;
const INDISPONIBLE = M.erreur.indisponible;

export const echapper = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ou = (v) => (v === null || v === undefined || String(v).trim() === '' ? INDISPONIBLE : String(v));
const remplir = (gabarit, valeurs) => gabarit.replace(/\{(\w+)\}/g, (_, k) => echapper(valeurs[k] ?? ''));

// Les quatre pages obligatoires, dans l’ordre du pied de page.
export const PAGES = ['plan-du-site', 'mentions-legales', 'donnees-personnelles', 'accessibilite'];

export function lienTuile(t, base) {
  return t.url ?? `${base}#${t.ancre}`;
}

// Accueil par rubriques (décision 0033, modèle MAT) : les tuiles sont rangées
// sous leur rubrique ; une rubrique vide n’est pas affichée. L’ordre des
// rubriques est celui de leur première tuile dans la grille (décision 0087 : la
// mairie déplace les catégories) ; la liste ci-dessous est la liste fermée.
export const RUBRIQUES = ['demarches', 'actualite', 'participer', 'contacts', 'liens', 'utiles', 'annuaires'];

function tuileHtml(t, base) {
  const externe = Boolean(t.url);
  // Teinte de la pastille (référentiel, #rrggbb vérifié par la base) ; MEL a son
  // habillage doré, son animation et sa pastille « assistante », comme dans MAT.
  const teinte = /^#[0-9a-f]{6}$/.test(t.teinte ?? '') ? ` style="background:${t.teinte}"` : '';
  const mel = t.module === 'mel';
  // Lien externe avec logo envoyé par la mairie : image décorative (le libellé dit tout).
  const icone = t.image_url
    ? `<span class="tuile-icone tuile-logo" aria-hidden="true"><img src="${echapper(t.image_url)}" alt=""></span>`
    : `<span class="tuile-icone"${teinte} aria-hidden="true"><span${mel ? ' class="mel-anime"' : ''}>${echapper(t.icone ?? '🔗')}</span></span>`;
  const badge = mel ? `<span class="tuile-badge" aria-hidden="true">${echapper(P.assistante)}</span>` : '';
  const attrs = externe ? ' rel="noopener" target="_blank"' : '';
  const sous = t.sous_titre ? `<span class="tuile-sous-titre">${echapper(t.sous_titre)}</span>` : '';
  const suffixe = externe ? `<span class="visually-hidden"> ${echapper(P.nouvelle_fenetre)}</span>` : '';
  return `<li><a class="tuile${mel ? ' tuile-mel' : ''}" href="${echapper(lienTuile(t, base))}"${attrs}>${icone}<span class="tuile-texte">${badge}<span class="tuile-libelle">${echapper(t.libelle)}</span>${sous}</span>${suffixe}</a></li>`;
}

export function grilleHtml(tuiles, base) {
  const rubriqueDe = (t) => (RUBRIQUES.includes(t.rubrique) ? t.rubrique : 'liens');
  const blocs = [...new Set(tuiles.map(rubriqueDe))].map((r) => {
    const siennes = tuiles.filter((t) => rubriqueDe(t) === r);
    return `<div class="rubrique"><h2 id="rubrique-${r}">${echapper(P.rubriques[r])}</h2><ul class="tuiles" aria-labelledby="rubrique-${r}">${siennes.map((t) => tuileHtml(t, base)).join('')}</ul></div>`;
  });
  return `<nav class="rubriques" aria-label="${echapper(P.grille)}">${blocs.join('')}</nav>`;
}

// Pied de page de MAT : bande sombre de la couleur de la commune, liens
// centrés précédés d’un pictogramme. La déclaration d’accessibilité porte la
// mention du décret n° 2019-768 (« Accessibilité : … »), sur chaque page.
// En dessous, le lien « Espace élus » vers la console de la commune.
export const PICTOS_PIED = { 'plan-du-site': '🗺️', 'mentions-legales': '⚖️', 'donnees-personnelles': '🔒', accessibilite: '♿' };
export function piedHtml(base) {
  const liens = PAGES.map((p) => `<li><a href="${echapper(base + p)}"><span aria-hidden="true">${PICTOS_PIED[p]} </span>${echapper(P[p].pied ?? P[p].titre)}</a></li>`);
  // « Espace élus » (décision 0061) : l’élu n’a pas d’adresse à retenir.
  return `<footer><nav aria-label="${echapper(P.pied)}"><ul>${liens.join('')}</ul></nav>`
    + `<p class="elus"><a href="${echapper(base)}admin"><span aria-hidden="true">🔑 </span>${echapper(P.espace_elus)}</a></p></footer>`;
}

const ligne = (cle, valeur) => `<dt>${echapper(cle)}</dt><dd>${echapper(ou(valeur))}</dd>`;

// Section « Ma mairie » de l’accueil (T23) : coordonnées et horaires lus dans
// la fiche ; un champ absent s’affiche « indisponible ».
const JOURS = (h) => (h.au && h.au !== h.du ? `${h.du} au ${h.au}` : h.du);
const PLAGES = (h) => h.plages.map((p) => `${p.debut.replace(':', ' h ')} – ${p.fin.replace(':', ' h ')}`).join(', ');
export function mairieHtml(f) {
  const numero = f?.telephone ? f.telephone.replace(/[^+0-9]/g, '') : null;
  const tel = numero ? `<a href="tel:${echapper(numero)}">${echapper(f.telephone)}</a>` : echapper(INDISPONIBLE);
  const mel = f?.email ? `<a href="mailto:${echapper(f.email)}">${echapper(f.email)}</a>` : echapper(INDISPONIBLE);
  const horaires = Array.isArray(f?.horaires) && f.horaires.length
    ? `<ul class="horaires">${f.horaires.map((h) => `<li data-du="${echapper(h.du ?? '')}" data-au="${echapper(h.au ?? h.du ?? '')}"><span class="jours">${echapper(JOURS(h))}</span> : <span class="plages">${echapper(`${PLAGES(h)}${h.commentaire ? ` (${h.commentaire})` : ''}`)}</span></li>`).join('')}</ul>`
    : `<p>${echapper(INDISPONIBLE)}</p>`;
  // Actions rapides : seulement ce que la fiche permet (rien d’inventé). L’itinéraire
  // part de l’adresse saisie par la mairie, ouverte dans OpenStreetMap.
  const action = (href, picto, texte, externe) => `<li><a class="action" href="${echapper(href)}"${externe ? ' rel="noopener" target="_blank"' : ''}><span class="action-ico" aria-hidden="true">${picto}</span>${echapper(texte)}${externe ? `<span class="visually-hidden"> ${echapper(P.nouvelle_fenetre)}</span>` : ''}</a></li>`;
  const actions = [
    numero ? action(`tel:${numero}`, '📞', P.mairie_appeler) : '',
    f?.email ? action(`mailto:${f.email}`, '✉️', P.mairie_ecrire) : '',
    f?.adresse_mairie ? action(`https://www.openstreetmap.org/search?query=${encodeURIComponent(f.adresse_mairie)}`, '🗺️', P.mairie_itineraire, true) : '',
  ].join('');
  const raccourci = (ancre, picto, texte) => `<li><a href="#${ancre}"><span class="raccourci-ico" aria-hidden="true">${picto}</span>${echapper(texte)}</a></li>`;
  return `<h2>${echapper(P.mairie)}</h2><p class="mairie-statut" id="mairie-statut" hidden></p>`
    + (actions ? `<ul class="actions-rapides">${actions}</ul>` : '')
    + `<div class="fiche-carte"><dl>${ligne(P.adresse, f?.adresse_mairie)}<dt>${echapper(P.telephone)}</dt><dd>${tel}</dd>`
    + `<dt>${echapper(P.email)}</dt><dd>${mel}</dd></dl></div>`
    + `<div class="fiche-carte"><h3>${echapper(P.horaires)}</h3>${horaires}</div>`
    + `<ul class="raccourcis">${raccourci('conseil', '🏛️', P.mairie_conseil)}${raccourci('signaler', '🚨', P.mairie_signaler)}${raccourci('mel', '👩‍💼', P.mairie_mel)}</ul>`;
}

// Version bureau (≥ 1024 px), recopiée de MAT (index.html : .d-hero, .d-nav,
// .d-main-grid, .d-rando-banner — décision 0074). Même page, même code : ces
// blocs sont masqués sous 1024 px, l’entête et les tuiles du téléphone le sont
// au-dessus. Rien d’écrit pour une commune : nom, territoire, photo, liens de la
// barre (les tuiles visibles de la commune), horaires et coordonnées viennent de
// la base ; le reste (météo, bus, déchets, actualités…) est rempli par
// public/coquille.js avec les mêmes lectures que les écrans.
const B = P.bureau;
const picto = (p) => `<span aria-hidden="true">${p} </span>`;
const enteteCarte = (id, p, titre, lien) => `<div class="d-card-hdr"><h3 id="${id}">${picto(p)}${echapper(titre)}</h3>${lien ?? ''}</div>`;
const lienCarte = (ancre, texte, aria) => `<a href="#${ancre}" aria-label="${echapper(aria)}">${echapper(texte)}</a>`;
const chargement = (id) => `<div class="d-card-body" id="${id}"><p class="d-loading">${echapper(B.chargement)}</p></div>`;

const DEJA_SUR_LA_PAGE = ['mel', 'actualites', 'agenda', 'signaler', 'mairie', 'transports'];
export function bureauEnteteHtml(c, base, { photo = null, logo = null } = {}) {
  const fond = photo
    ? `<div class="d-hero-bg" aria-hidden="true"><img src="${echapper(photo)}" alt=""></div>` : '';
  // Comme la barre de MAT : ce qui a déjà sa carte ou son bouton sur la page
  // n’y est pas répété (tout reste au plan du site).
  const liens = (c.tuiles ?? []).filter((t) => t.url || !DEJA_SUR_LA_PAGE.includes(t.ancre)).map((t) => {
    const externe = Boolean(t.url);
    const icone = t.image_url ? '' : picto(echapper(t.icone ?? '🔗'));
    return `<a href="${echapper(lienTuile(t, base))}"${externe ? ' rel="noopener" target="_blank"' : ''}>${icone}${echapper(t.libelle)}`
      + `${externe ? `<span class="visually-hidden"> ${echapper(P.nouvelle_fenetre)}</span>` : ''}</a>`;
  }).join('')
    // Carburants n’est plus une tuile (carte de « L’essentiel » sur mobile,
    // migration 0058) ; le bureau n’a pas cette carte : la barre garde le lien.
    + ((c.tuiles ?? []).some((t) => t.ancre === 'carburants') ? '' : `<a href="${echapper(base)}#carburants">${picto('⛽')}${echapper(P.carburants)}</a>`);
  const marque = logo ? `<img src="${echapper(logo)}" alt="" class="d-nav-img">` : `<img src="${echapper(base)}icone.svg" alt="" class="d-nav-img">`;
  return `<div class="d-entete" role="banner">`
    + `<div class="d-hero${photo ? '' : ' d-hero-sans-photo'}">${fond}<div class="d-hero-inner"><div class="d-hero-text">`
    + (c.territoire ? `<p class="d-hero-badge">${picto('🌿')}${echapper(B.badge.replace('{territoire}', c.territoire))}</p>` : '')
    + `<h1 class="d-hero-title">${echapper(B.bienvenue)}<br><em>${echapper(c.nom)}</em></h1>`
    + `<p class="d-hero-desc">${echapper(B.intro)}</p>`
    + `<div class="d-hero-btns"><a class="d-btn-primary" href="#agenda">${picto('📅')}${echapper(B.voir_agenda)}</a>`
    + `<a class="d-btn-sec" href="#mel">${picto('💬')}${echapper(B.parler_mel)}</a></div></div>`
    + `<a class="d-meteo-card" href="#meteo"><span class="d-meteo-label"><span>${picto('🌤️')}${echapper(B.meteo)}</span><span class="d-meteo-click-hint">${echapper(B.detail)}</span></span>`
    + `<span class="d-meteo-ico" id="d-meteo-ico" aria-hidden="true"></span><span class="d-meteo-temp" id="d-meteo-temp">${echapper(B.chargement)}</span>`
    + `<span class="d-meteo-desc" id="d-meteo-desc"></span><span class="d-meteo-row" id="d-meteo-vent" hidden><span>${picto('💨')}${echapper(B.vent)}</span><strong></strong></span></a>`
    + `</div></div>`
    + `<div class="d-nav"><div class="d-nav-inner"><div class="d-nav-logo">${marque}<span class="d-nav-title">${echapper(c.nom_app ?? c.nom)}</span></div>`
    + `<nav class="d-nav-links" aria-label="${echapper(P.grille)}">${liens}</nav>`
    + `<div class="d-nav-tools"><button type="button" class="d-nav-urgence" id="bureau-urgences" aria-haspopup="dialog">${picto('📞')}${echapper(B.urgences)}</button>`
    + `<button type="button" class="d-nav-acc" id="bureau-personnalisation" aria-haspopup="dialog">${picto('♿')}${echapper(B.accessibilite)}</button></div>`
    + `</div></div></div>`;
}

function horairesBureau(f) {
  const numero = f?.telephone ? f.telephone.replace(/[^+0-9]/g, '') : null;
  const table = Array.isArray(f?.horaires) && f.horaires.length
    ? `<table class="d-horaires"><caption class="visually-hidden">${echapper(P.horaires)}</caption><tbody>`
      + f.horaires.map((h) => `<tr data-du="${echapper(h.du ?? '')}" data-au="${echapper(h.au ?? h.du ?? '')}"><th scope="row">${echapper(JOURS(h))}</th>`
        + `<td>${echapper(`${PLAGES(h)}${h.commentaire ? ` (${h.commentaire})` : ''}`)}</td></tr>`).join('')
      + '</tbody></table>'
    : `<p class="d-vide">${echapper(INDISPONIBLE)}</p>`;
  const actions = [
    numero ? `<a href="tel:${echapper(numero)}">${picto('📞')}${echapper(f.telephone)}</a>` : '',
    f?.email ? `<a href="mailto:${echapper(f.email)}">${picto('✉️')}${echapper(P.mairie_ecrire)}</a>` : '',
  ].join('');
  return `<div class="d-card-body">${table}${actions ? `<div class="d-mairie-actions">${actions}</div>` : ''}</div>`;
}

export function bureauHtml(c) {
  const mel = (c.tuiles ?? []).find((t) => t.module === 'mel');
  const guide = (ancre, p, titre, texte) => `<a class="d-guide-card" href="#${ancre}"><span class="d-guide-ico" aria-hidden="true">${p}</span>`
    + `<span class="d-guide-txt"><span class="d-guide-title">${echapper(titre)}</span><span class="d-guide-sub">${echapper(texte)}</span></span>`
    + '<span class="d-guide-arrow" aria-hidden="true">→</span></a>';
  const colonne = (classe, id, p, titre, cartes) => `<section class="d-col ${classe}" aria-labelledby="${id}"><h2 class="d-col-titre" id="${id}">${picto(p)}${echapper(titre)}</h2>${cartes}</section>`;
  const gauche = colonne('d-col-left', 'd-col-mairie', '🏛️', B.col_mairie,
    `<section class="d-card" aria-labelledby="d-horaires-titre">${enteteCarte('d-horaires-titre', '🏛️', B.horaires, lienCarte('mairie', B.contacter, B.contacter_aria))}${horairesBureau(c.fiche)}</section>`
    + `<section class="d-card" aria-labelledby="d-transports-titre">${enteteCarte('d-transports-titre', '🚌', B.transports, lienCarte('transports', B.tout_voir, B.tout_voir_aria))}${chargement('d-transports')}</section>`
    + `<section class="d-card" aria-labelledby="d-dechets-titre">${enteteCarte('d-dechets-titre', '🗑️', B.dechets, lienCarte('dechets', B.dechets_lien, B.dechets_aria))}${chargement('d-dechets')}</section>`
    + guide('urbanisme', '🏘️', B.village, B.village_texte));
  const centre = colonne('d-col-center', 'd-col-aider', '🤝', B.col_aider,
    guide('bienvenue', '📦', P.guide.titre, B.guide_texte)
    + `<div class="d-mel-cta-panel"><div class="d-mel-hdr"><span class="d-mel-img" aria-hidden="true">${echapper(mel?.icone ?? '👩‍💼')}</span>`
    + `<div><p class="d-mel-name">${echapper(B.mel_nom.replace('{nom_app}', c.nom_app ?? c.nom))} <span class="d-mel-online"><span aria-hidden="true">● </span>${echapper(B.mel_en_ligne)}</span></p>`
    + `<p class="d-mel-sub">${echapper(B.mel_sous_titre)}</p></div></div>`
    + `<a class="d-mel-cta-btn" href="#mel">${picto('💬')}${echapper(B.parler_mel)}</a></div>`
    + `<section class="d-card" aria-labelledby="d-signal-titre">${enteteCarte('d-signal-titre', '🚨', B.signalement)}<div class="d-signal-grid" id="d-signal"></div>`
    + `<a class="d-suivi-btn" href="#signaler">${picto('📋')}${echapper(B.signalement_tous)}</a></section>`
    + `<section class="d-card" aria-labelledby="d-elus-titre">${enteteCarte('d-elus-titre', '🏛️', B.elus, lienCarte('conseil', B.elus_lien, B.elus_aria))}`
    + `<div class="d-card-body"><p class="d-texte">${echapper(B.elus_texte)}</p><a class="d-bouton-plein" href="#conseil">${picto('🏛️')}${echapper(B.elus_bouton)}</a></div></section>`);
  const droite = colonne('d-col-right', 'd-col-actus', '📰', B.col_actus,
    `<section class="d-card" aria-labelledby="d-actus-titre">${enteteCarte('d-actus-titre', '📰', B.actualites, lienCarte('actualites', B.actualites_lien, B.actualites_aria))}${chargement('d-actus')}</section>`
    + '<div id="d-prochain"></div>');
  const sorties = `<section class="d-rando-banner" aria-labelledby="d-sorties-titre"><div class="d-rando-inner"><div class="d-events-left">`
    + `<p class="d-rando-badge" id="d-sorties-badge" data-rayon="${echapper(B.sorties_rayon)}">${picto('🎭')}${echapper(B.sorties_badge)}</p>`
    + `<h2 class="d-rando-title" id="d-sorties-titre">${echapper(B.sorties_titre)}</h2><p class="d-rando-desc">${echapper(B.sorties_texte)}</p>`
    + `<a class="d-btn-primary" href="#sorties">${picto('🗓️')}${echapper(B.sorties_bouton)}</a></div>`
    + '<ul class="d-events-preview" id="d-sorties"></ul></div></section>';
  return `<div class="d-main-grid">${gauche}${centre}${droite}</div>${sorties}`;
}

// Fenêtre « Urgences » de l’accueil, au format de MAT (décision 0046) : bloc
// rouge des quatre urgences, santé, lignes d’aide, mairie, services publics.
// Le dépannage électrique d’Enedis suit le département (09 72 67 50 + n°) ;
// sans département connu, la ligne n’apparaît pas.
const telHref = (numero) => `tel:${echapper(numero.replace(/[^+0-9]/g, ''))}`;
const bloc = (picto, titre, corps, classe = '') => `<section class="urg-bloc${classe}"><h3><span aria-hidden="true">${picto} </span>${echapper(titre)}</h3>${corps}</section>`;
const tuileTel = (u) => `<a class="urg-tuile" style="background:${u.couleur}" href="${telHref(u.numero)}">`
  + `<span aria-hidden="true">${u.picto} </span>${echapper(u.court)}<br><span class="urg-num">${echapper(u.numero)}</span></a>`;
const ligneTel = (picto, nom, detail, numero, affiche, rouge = false) => `<div class="urg-ligne"><div><p class="urg-nom">`
  + `${picto ? `<span aria-hidden="true">${picto} </span>` : ''}${echapper(nom)}</p>${detail ? `<p class="urg-detail">${echapper(detail)}</p>` : ''}</div>`
  + `<a class="urg-appel${rouge ? ' urg-rouge' : ''}" href="${telHref(numero)}"><span aria-hidden="true">📞 </span>${echapper(affiche)}</a></div>`;
export function urgencesHtml(f, departement) {
  const g = (x) => URGENCES.filter((u) => u.groupe === x);
  const dep = String(departement ?? '').trim();
  const services = g('service').map((u) => ligneTel(null, u.court, null, u.numero, u.libelle, true));
  if (/^\d{2}$/.test(dep)) services.unshift(ligneTel(null, 'Enedis — panne d’électricité', null, `09726750${dep}`, `09 72 67 50 ${dep}`));
  return bloc('🚨', 'Urgences', `<div class="urg-grille">${g('urgence').map(tuileTel).join('')}</div>`, ' urg-urgences')
    + bloc('🏥', 'Santé', g('sante').map((u) => ligneTel(u.picto, u.court, u.libelle, u.numero, u.numero)).join(''))
    + bloc('🆘', 'Lignes d’aide spécialisées', `<div class="urg-grille">${g('aide').map(tuileTel).join('')}</div><p class="urg-note">Numéros gratuits</p>`)
    + bloc('🏛️', P.mairie, f?.telephone ? ligneTel(null, P.mairie, null, f.telephone, f.telephone) : `<p>${echapper(INDISPONIBLE)}</p>`)
    + bloc('🏢', 'Services publics', services.join(''));
}

// Encart de l’auteur, recopié de la page « Partager » de MAT (partager.html) : vignette,
// nom, fonctions, bouton LinkedIn. Vignette décorative (alt vide) : le nom la suit.
const LOGO_LINKEDIN = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/></svg>';
function auteurHtml(a, base) {
  return `<h2>${echapper(a.titre)}</h2><div class="auteur"><img src="${echapper(base)}auteur.webp" alt="" width="72" height="72" loading="lazy">`
    + `<div><p class="auteur-nom">${echapper(a.nom)}</p><p class="auteur-role">${echapper(a.fonction)}</p><p class="auteur-role">${echapper(a.role)}</p>`
    + `<a class="linkedin" href="${echapper(a.linkedin_url)}" target="_blank" rel="noopener noreferrer">${LOGO_LINKEDIN}${echapper(a.linkedin)}`
    + `<span class="visually-hidden"> ${echapper(P.nouvelle_fenetre)}</span></a></div></div>`
    + `<p class="auteur-contact">${echapper(a.contact)}</p>`;
}

function contactMairie(f) {
  return `<dl>${ligne(P.adresse, f?.adresse_mairie)}${ligne(P.telephone, f?.telephone)}${ligne(P.email, f?.email)}</dl>`;
}

// Contenu (HTML) d’une page obligatoire. `c` : commune, fiche, territoire, tuiles.
export function contenuPage(nom, c, base, env = process.env) {
  const v = { commune: c.nom, territoire: c.territoire ?? INDISPONIBLE };
  const para = (t) => `<p>${remplir(t, v)}</p>`;
  switch (nom) {
    case 'plan-du-site': {
      const tuiles = c.tuiles.map((t) => `<li><a href="${echapper(lienTuile(t, base))}">${echapper(t.libelle)}</a></li>`);
      // Les services du territoire (T26), les marchés (T27), les sorties (décision 0072), les carburants (T29), les bus
      // et trains (T30) le conseil municipal (T32) et les objets trouvés (décision 0091) ont leur écran dans toutes les
      // communes, avec ou sans tuile à l’accueil.
      for (const [ancre, libelle] of [['services', P.services_territoire], ['marches', P.marches], ['sorties', P.sorties], ['carburants', P.carburants], ['transports', P.transports], ['conseil', P.conseil], ['objets-trouves', P.objets_trouves]]) {
        if (!c.tuiles.some((t) => t.ancre === ancre)) tuiles.push(`<li><a href="${echapper(`${base}#${ancre}`)}">${echapper(libelle)}</a></li>`);
      }
      const pages = PAGES.map((p) => `<li><a href="${echapper(base + p)}">${echapper(P[p].titre)}</a></li>`);
      return `<ul><li><a href="${echapper(base)}">${echapper(P.accueil)}</a><ul>${tuiles.join('')}</ul></li>${pages.join('')}</ul>`;
    }
    case 'mentions-legales':
      return `<h2>${echapper(P.editeur)}</h2>${para(P['mentions-legales'].editeur)}${contactMairie(c.fiche)}`
        + `<h2>${echapper(P.directeur)}</h2>${para(P['mentions-legales'].directeur)}`
        + `<h2>${echapper(P.hebergeur)}</h2><dl>${ligne(P.nom, env.HEBERGEUR_NOM)}${ligne(P.adresse, env.HEBERGEUR_ADRESSE)}</dl>`
        + `<h2>${echapper(P.plateforme)}</h2>${para(P['mentions-legales'].plateforme)}`
        + auteurHtml(P['mentions-legales'].auteur, base);
    case 'donnees-personnelles': {
      const d = P['donnees-personnelles'];
      const lignes = d.traitements.map((t) => `<tr><th scope="row">${echapper(t.donnee)}</th><td>${echapper(t.finalite)}</td><td>${echapper(t.conservation)}</td></tr>`);
      return `${para(d.responsable)}${para(d.minimum)}`
        + `<table><caption>${echapper(d.tableau)}</caption><thead><tr><th scope="col">${echapper(d.colonnes[0])}</th><th scope="col">${echapper(d.colonnes[1])}</th><th scope="col">${echapper(d.colonnes[2])}</th></tr></thead><tbody>${lignes.join('')}</tbody></table>`
        + `${para(d.signalements_destinataires)}${para(d.a_valider)}<h2>${echapper(d.droits_titre)}</h2>${para(d.droits)}${contactMairie(c.fiche)}${para(d.cnil)}`;
    }
    case 'accessibilite': {
      const d = P.accessibilite;
      return `${para(d.engagement)}<h2>${echapper(d.etat_titre)}</h2>${para(d.etat)}`
        + `<h2>${echapper(d.contact_titre)}</h2>${para(d.contact)}${contactMairie(c.fiche)}`
        + `<h2>${echapper(d.recours_titre)}</h2>${para(d.recours)}`;
    }
    default:
      return null;
  }
}

// Guide « Je viens d’emménager » (repris de MAT, décision 0035) : démarches
// nationales et liens vers les écrans de l’application (data/guide-arrivee.json).
// Coordonnées de la mairie lues dans sa fiche ; absentes, le lien n’est pas affiché.
// Les cases cochées restent sur le téléphone (public/coquille.js).
const GUIDE = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'data', 'guide-arrivee.json'), 'utf8'));
function puceGuide(l, f) {
  if (l.mairie === 'telephone') return f?.telephone ? `<a class="puce" href="tel:${echapper(f.telephone.replace(/[^+0-9]/g, ''))}"><span aria-hidden="true">📞 </span>${echapper(f.telephone)}</a>` : '';
  if (l.mairie === 'email') return f?.email ? `<a class="puce" href="mailto:${echapper(f.email)}"><span aria-hidden="true">✉️ </span>${echapper(f.email)}</a>` : '';
  if (l.ecran) return `<a class="puce" href="#${echapper(l.ecran)}">${echapper(l.libelle)}<span aria-hidden="true"> →</span></a>`;
  if (l.url) return `<a class="puce" href="${echapper(l.url)}" rel="noopener" target="_blank">${echapper(l.libelle)}<span aria-hidden="true"> ↗</span><span class="visually-hidden"> ${echapper(P.nouvelle_fenetre)}</span></a>`;
  return '';
}
export function guideArriveeHtml(c) {
  const G = P.guide;
  const nom = (s) => s.replaceAll('{commune}', c.nom);
  const etapes = GUIDE.etapes.map((e) => {
    const items = e.items.map((it) => {
      const id = `guide-${e.id}-${it.id}`;
      const puces = (it.liens ?? []).map((l) => puceGuide(l, c.fiche)).filter(Boolean);
      return `<li class="guide-item"><input type="checkbox" id="${id}" data-cle="${echapper(`${e.id}:${it.id}`)}">`
        + `<div><label for="${id}"><span aria-hidden="true">${echapper(it.icone)} </span>${echapper(nom(it.titre))}</label>`
        + `<p>${echapper(nom(it.texte))}</p>${puces.length ? `<p class="puces">${puces.join('')}</p>` : ''}</div></li>`;
    }).join('');
    return `<section class="guide-etape" aria-labelledby="guide-${e.id}"><h3 id="guide-${e.id}"><span aria-hidden="true">${echapper(e.icone)} </span>${echapper(nom(e.titre))}</h3>`
      + `<p class="guide-sous-titre">${echapper(e.sous_titre)}</p><ul class="guide-liste">${items}</ul></section>`;
  }).join('');
  const total = GUIDE.etapes.reduce((n, e) => n + e.items.length, 0);
  return `<section id="bienvenue" class="ecran guide"><h2>${echapper(G.titre)}</h2>`
    + `<div class="guide-entete"><p class="guide-bienvenue">${echapper(nom(G.bienvenue))}<span aria-hidden="true"> 👋</span></p><p>${echapper(G.intro)}</p>`
    + `<div class="guide-barre" aria-hidden="true"><span id="guide-progression"></span></div>`
    + `<p class="guide-etat"><span id="guide-compte" role="status" data-total="${total}">0 / ${total}</span> <button type="button" id="guide-decocher" hidden>${echapper(G.decocher)}</button></p></div>`
    + `${etapes}<p class="guide-pied">${echapper(G.question)} <a class="puce" href="#mel"><span aria-hidden="true">👩‍💼 </span>${echapper(G.mel)}</a></p></section>`;
}
