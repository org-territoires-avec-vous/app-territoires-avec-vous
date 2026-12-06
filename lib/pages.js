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
// sous leur rubrique, dans l’ordre fixe ci-dessous ; une rubrique vide n’est
// pas affichée. Une tuile externe (sans module) va dans « Liens utiles ».
export const RUBRIQUES = ['demarches', 'actualite', 'participer', 'contacts', 'liens', 'annuaires'];

function tuileHtml(t, base) {
  const externe = Boolean(t.url);
  // Teinte de la pastille (référentiel, #rrggbb vérifié par la base) ; MEL a son
  // habillage doré, son animation et sa pastille « assistante », comme dans MAT.
  const teinte = /^#[0-9a-f]{6}$/.test(t.teinte ?? '') ? ` style="background:${t.teinte}"` : '';
  const mel = t.module === 'mel';
  const icone = `<span class="tuile-icone"${teinte} aria-hidden="true"><span${mel ? ' class="mel-anime"' : ''}>${echapper(t.icone ?? '🔗')}</span></span>`;
  const badge = mel ? `<span class="tuile-badge" aria-hidden="true">${echapper(P.assistante)}</span>` : '';
  const attrs = externe ? ' rel="noopener" target="_blank"' : '';
  const sous = t.sous_titre ? `<span class="tuile-sous-titre">${echapper(t.sous_titre)}</span>` : '';
  const suffixe = externe ? `<span class="visually-hidden"> ${echapper(P.nouvelle_fenetre)}</span>` : '';
  return `<li><a class="tuile${mel ? ' tuile-mel' : ''}" href="${echapper(lienTuile(t, base))}"${attrs}>${icone}<span class="tuile-texte">${badge}<span class="tuile-libelle">${echapper(t.libelle)}</span>${sous}</span>${suffixe}</a></li>`;
}

export function grilleHtml(tuiles, base) {
  const blocs = RUBRIQUES.map((r) => {
    const siennes = tuiles.filter((t) => (t.rubrique && RUBRIQUES.includes(t.rubrique) ? t.rubrique : 'liens') === r);
    if (!siennes.length) return '';
    return `<div class="rubrique"><h2 id="rubrique-${r}">${echapper(P.rubriques[r])}</h2><ul class="tuiles" aria-labelledby="rubrique-${r}">${siennes.map((t) => tuileHtml(t, base)).join('')}</ul></div>`;
  });
  return `<nav class="rubriques" aria-label="${echapper(P.grille)}">${blocs.join('')}</nav>`;
}

export function piedHtml(base) {
  const liens = PAGES.map((p) => `<li><a href="${echapper(base + p)}">${echapper(P[p].titre)}</a></li>`);
  return `<footer><nav aria-label="${echapper(P.pied)}"><ul>${liens.join('')}</ul></nav></footer>`;
}

const ligne = (cle, valeur) => `<dt>${echapper(cle)}</dt><dd>${echapper(ou(valeur))}</dd>`;

// Section « Ma mairie » de l’accueil (T23) : coordonnées et horaires lus dans
// la fiche ; un champ absent s’affiche « indisponible ».
const JOURS = (h) => (h.au && h.au !== h.du ? `${h.du} au ${h.au}` : h.du);
const PLAGES = (h) => h.plages.map((p) => `${p.debut.replace(':', ' h ')} – ${p.fin.replace(':', ' h ')}`).join(', ');
export function mairieHtml(f) {
  const tel = f?.telephone ? `<a href="tel:${echapper(f.telephone.replace(/[^+0-9]/g, ''))}">${echapper(f.telephone)}</a>` : echapper(INDISPONIBLE);
  const mel = f?.email ? `<a href="mailto:${echapper(f.email)}">${echapper(f.email)}</a>` : echapper(INDISPONIBLE);
  const horaires = Array.isArray(f?.horaires) && f.horaires.length
    ? `<ul>${f.horaires.map((h) => `<li>${echapper(`${JOURS(h)} : ${PLAGES(h)}${h.commentaire ? ` (${h.commentaire})` : ''}`)}</li>`).join('')}</ul>`
    : `<p>${echapper(INDISPONIBLE)}</p>`;
  return `<h2>${echapper(P.mairie)}</h2><dl>${ligne(P.adresse, f?.adresse_mairie)}<dt>${echapper(P.telephone)}</dt><dd>${tel}</dd>`
    + `<dt>${echapper(P.email)}</dt><dd>${mel}</dd></dl><h3>${echapper(P.horaires)}</h3>${horaires}`;
}

// Fenêtre « Urgences » de l’accueil (décision 0031) : numéros nationaux, puis
// le téléphone de la mairie lu dans la fiche (« indisponible » s’il manque).
const lienTel = (numero, texte) => `<a class="appel" href="tel:${echapper(numero.replace(/[^+0-9]/g, ''))}">${echapper(texte)}</a>`;
export function urgencesHtml(f) {
  const items = URGENCES.map((u) => `<li>${lienTel(u.numero, u.numero)} <span>${echapper(u.libelle)}</span></li>`);
  const mairie = f?.telephone ? lienTel(f.telephone, f.telephone) : echapper(INDISPONIBLE);
  return `<ul class="numeros">${items.join('')}</ul><h3>${echapper(P.mairie)}</h3><p>${mairie}</p>`;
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
      const pages = PAGES.map((p) => `<li><a href="${echapper(base + p)}">${echapper(P[p].titre)}</a></li>`);
      return `<ul><li><a href="${echapper(base)}">${echapper(P.accueil)}</a><ul>${tuiles.join('')}</ul></li>${pages.join('')}</ul>`;
    }
    case 'mentions-legales':
      return `<h2>${echapper(P.editeur)}</h2>${para(P['mentions-legales'].editeur)}${contactMairie(c.fiche)}`
        + `<h2>${echapper(P.directeur)}</h2>${para(P['mentions-legales'].directeur)}`
        + `<h2>${echapper(P.hebergeur)}</h2><dl>${ligne(P.nom, env.HEBERGEUR_NOM)}${ligne(P.adresse, env.HEBERGEUR_ADRESSE)}</dl>`
        + `<h2>${echapper(P.plateforme)}</h2>${para(P['mentions-legales'].plateforme)}`;
    case 'donnees-personnelles': {
      const d = P['donnees-personnelles'];
      const lignes = d.traitements.map((t) => `<tr><th scope="row">${echapper(t.donnee)}</th><td>${echapper(t.finalite)}</td><td>${echapper(t.conservation)}</td></tr>`);
      return `${para(d.responsable)}${para(d.minimum)}`
        + `<table><caption>${echapper(d.tableau)}</caption><thead><tr><th scope="col">${echapper(d.colonnes[0])}</th><th scope="col">${echapper(d.colonnes[1])}</th><th scope="col">${echapper(d.colonnes[2])}</th></tr></thead><tbody>${lignes.join('')}</tbody></table>`
        + `${para(d.a_valider)}<h2>${echapper(d.droits_titre)}</h2>${para(d.droits)}${contactMairie(c.fiche)}${para(d.cnil)}`;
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
