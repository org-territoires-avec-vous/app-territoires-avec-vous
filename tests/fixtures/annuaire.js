// Pages de sites communaux (structures courantes, contenu fictif) et réponse
// de l’API Recherche d’entreprises (format relevé dans le code source de l’API,
// models/unite_legale.py). ⚠️ À confronter en recette à de vraies réponses.

// 1. Rubriques en intertitres, associations en liste (gras + tiret).
export const PAGE_LISTE = `<!doctype html><html><head><title>Vie associative – Commune fictive</title></head><body>
<header><nav><ul><li><a href="/">Accueil</a></li><li><a href="/vie-associative/">Associations</a></li></ul></nav></header>
<main><h1>Vie associative</h1>
<p>Retrouvez ci-dessous les associations de la commune.</p>
<h2>Sport</h2>
<ul>
 <li><strong>Football Club Fictif</strong> – école de foot dès 5 ans – 02 00 00 00 01</li>
 <li><strong>Tennis de table</strong> : entraînements le mardi. Contact : <a href="mailto:tt@essai.invalid">tt@essai.invalid</a></li>
</ul>
<h2>Culture et loisirs</h2>
<ul>
 <li><a href="https://chorale.essai.invalid/">Chorale des Trois Rivières</a> – répétitions le jeudi soir</li>
 <li><strong>Comité des fêtes</strong> – <a href="tel:+33200000002">02 00 00 00 02</a></li>
 <li><strong>Comité des fêtes</strong> – en double, ignoré</li>
</ul>
</main>
<footer><h2>Contact</h2><p>Mairie, 1 place de la Mairie</p></footer>
</body></html>`;

// 2. Une association par intertitre, texte et contacts dessous.
export const PAGE_INTERTITRES = `<html><head><title>Les associations</title></head><body><article>
<h1>Les associations</h1>
<h3>Amicale des anciens</h3>
<p>Rencontres et sorties pour les aînés de la commune.</p>
<p>Présidente : 06 00 00 00 03 — amicale@essai.invalid</p>
<h3>Club de randonnée</h3>
<p>Sorties le dimanche matin sur les chemins du territoire.</p>
<p><a href="https://rando.essai.invalid/">Site du club</a></p>
<h3>Partager</h3>
<p>Facebook, X</p>
</article></body></html>`;

// 3. Un tableau : nom, activité, contact.
export const PAGE_TABLEAU = `<html><head><title>Annuaire des associations</title></head><body><main>
<h1>Annuaire des associations</h1>
<table><thead><tr><th>Association</th><th>Activité</th><th>Contact</th></tr></thead><tbody>
<tr><td>Gym volontaire</td><td>Gymnastique douce</td><td>02 00 00 00 04</td></tr>
<tr><td>Bibliothèque associative</td><td>Prêt de livres</td><td>biblio@essai.invalid</td></tr>
</tbody></table></main></body></html>`;

// 4. Une page « associations » qui n’en liste aucune (refonte, contenu en JavaScript).
export const PAGE_VIDE = `<html><head><title>Associations</title></head><body><main><h1>Associations</h1>
<div id="app"></div><script>charger()</script></main></body></html>`;

export const ACCUEIL = `<html><head><title>Commune fictive</title></head><body><main><h1>Bienvenue</h1>
<p><a href="/actualites/">Actualités</a> <a href="/mairie/">La mairie</a> <a href="/vie-associative/">Vie associative</a></p></main></body></html>`;

// Réponse de recherche-entreprises.api.gouv.fr/search?code_commune=99601…
const etab = (o) => ({
  siret: '00000000000001', commune: '99601', etat_administratif: 'A', statut_diffusion_etablissement: 'O',
  activite_principale: '47.11B', liste_enseignes: null, nom_commercial: null, adresse: '1 RUE DE L’ÉGLISE 99600 FICTIVE', est_siege: true, ...o,
});
export const SIRENE = {
  results: [
    // Commerce de détail avec enseigne : retenu, sous son enseigne.
    { siren: '000000001', nom_complet: 'SARL EXEMPLE', nom_raison_sociale: 'SARL EXEMPLE', nature_juridique: '5499', statut_diffusion: 'O',
      activite_principale: '47.11B', complements: { est_entrepreneur_individuel: false },
      matching_etablissements: [etab({ siret: '00000000100011', liste_enseignes: ['ÉPICERIE DU BOURG'] })] },
    // SCI : activité immobilière, écartée.
    { siren: '000000002', nom_complet: 'SCI DU MOULIN', nom_raison_sociale: 'SCI DU MOULIN', nature_juridique: '6540', statut_diffusion: 'O',
      activite_principale: '68.20B', complements: {}, matching_etablissements: [etab({ siret: '00000000200012', activite_principale: '68.20B' })] },
    // Holding : écartée.
    { siren: '000000003', nom_complet: 'HOLDING X', nom_raison_sociale: 'HOLDING X', nature_juridique: '5710', statut_diffusion: 'O',
      activite_principale: '64.20Z', complements: {}, matching_etablissements: [etab({ siret: '00000000300013', activite_principale: '64.20Z' })] },
    // Entreprise individuelle sans enseigne : nom d’une personne, écartée.
    { siren: '000000004', nom_complet: 'JEAN EXEMPLE', nom_raison_sociale: null, nature_juridique: '1000', statut_diffusion: 'O',
      activite_principale: '43.22A', complements: { est_entrepreneur_individuel: true },
      matching_etablissements: [etab({ siret: '00000000400014', activite_principale: '43.22A' })] },
    // Entreprise individuelle avec nom commercial : retenue sous ce nom.
    { siren: '000000005', nom_complet: 'MARIE EXEMPLE (COIFF’ADOM)', nom_raison_sociale: null, nature_juridique: '1000', statut_diffusion: 'O',
      activite_principale: '96.02A', complements: { est_entrepreneur_individuel: true },
      matching_etablissements: [etab({ siret: '00000000500015', activite_principale: '96.02A', nom_commercial: 'COIFF’ADOM' })] },
    // Non diffusible : écartée.
    { siren: '000000006', nom_complet: '[NON-DIFFUSIBLE]', nature_juridique: '1000', statut_diffusion: 'P', activite_principale: '56.10A',
      complements: {}, matching_etablissements: [etab({ siret: '00000000600016', activite_principale: '56.10A', statut_diffusion_etablissement: 'P' })] },
    // Restaurant : un établissement ouvert ici, un fermé ici, un ouvert ailleurs.
    { siren: '000000007', nom_complet: 'LA TABLE', nom_raison_sociale: 'LA TABLE', nature_juridique: '5710', statut_diffusion: 'O',
      activite_principale: '56.10A', complements: {},
      matching_etablissements: [
        etab({ siret: '00000000700017', activite_principale: '56.10A' }),
        etab({ siret: '00000000700018', activite_principale: '56.10A', etat_administratif: 'F' }),
        etab({ siret: '00000000700019', activite_principale: '56.10A', commune: '99602' }),
      ] },
    // Association : écartée des entreprises (elles viennent du site communal).
    { siren: '000000008', nom_complet: 'ASSOCIATION SPORTIVE', nature_juridique: '9220', statut_diffusion: 'O', activite_principale: '93.12Z',
      complements: { est_association: true }, matching_etablissements: [etab({ siret: '00000000800010', activite_principale: '93.12Z' })] },
  ],
  total_results: 8, page: 1, per_page: 25, total_pages: 1,
};

// 5. Une liste découpée en pages (« 1 2 3 Suivant ›»), à la façon des sites
// WordPress et Drupal : `?page=N`, chaque page renvoie aux autres.
const pagination = (n) => `<nav class="pagination" aria-label="Pagination">${[1, 2, 3].map((i) => (i === n ? `<span>${i}</span>` : `<a href="/vie-associative/${i === 1 ? '' : `?page=${i}`}">${i}</a>`)).join(' ')}${n < 3 ? ` <a href="/vie-associative/?page=${n + 1}" rel="next">Suivant ›</a>` : ''}</nav>`;
const pagePaginee = (n, items) => `<html><head><title>Vie associative</title>${n < 3 ? `<link rel="next" href="/vie-associative/?page=${n + 1}">` : ''}</head><body><main>
<h1>Vie associative</h1>
<ul>${items.map((x) => `<li><strong>${x}</strong> – activités toute l’année</li>`).join('')}</ul>
<a href="/vie-associative/fiche-club">Voir la fiche du club</a>
${pagination(n)}</main></body></html>`;
export const PAGES_PAGINEES = {
  1: pagePaginee(1, ['Football Club Fictif', 'Tennis de table']),
  2: pagePaginee(2, ['Chorale des Trois Rivières', 'Comité des fêtes']),
  3: pagePaginee(3, ['Club de pétanque', 'Football Club Fictif']),
};

// 6. Une mauvaise page, saisie par erreur : dix « associations » qui n’en sont pas.
export const PAGE_MAUVAISE = `<html><head><title>Commerces</title></head><body><main><h1>Commerces</h1>
<ul>${Array.from({ length: 10 }, (_, i) => `<li><strong>Commerce fictif ${'ABCDEFGHIJ'[i]}</strong> – ouvert du mardi au samedi</li>`).join('')}</ul></main></body></html>`;

// 7. Une liste en « cartes » JetEngine (Elementor), structure relevée sur un
// site communal réel, contenu fictif : aucun intertitre, le responsable
// parfois en premier champ, pagination `?jsf=…&#038;pagenum=N`.
const champ = (t) => `<div class="elementor-widget-container"><div class="jet-listing jet-listing-dynamic-field"><div class="jet-listing-dynamic-field__inline-wrap"><div class="jet-listing-dynamic-field__content">${t}</div></div></div></div>`;
const lien = (href, t) => `<div class="elementor-widget-container"><div class="jet-listing jet-listing-dynamic-link"><a href="${href}" class="jet-listing-dynamic-link__link"><span class="jet-listing-dynamic-link__label">${t}</span></a></div></div>`;
const carte = (...champs) => `<div class="jet-listing-grid__item jet-listing-dynamic-post-1" data-post-id="1"><div class="elementor elementor-9194"><section class="elementor-section"><div class="elementor-container">${champs.join('')}</div></section></div></div>`;
export const PAGE_CARTES = `<html><head><title>Associations – Commune fictive</title></head><body>
<div id="cmplz-cookiebanner-container"><div class="cmplz-cookiebanner"><div class="cmplz-title">Gérer le consentement</div><div class="cmplz-message">Nous utilisons des cookies.</div></div></div>
<div class="elementor"><h1 class="elementor-heading-title">Associations</h1>
<div class="jet-listing-grid jet-listing"><div class="jet-listing-grid__items" data-page="1" data-pages="2">
${carte(champ('Mme Claire DUPONT'), champ('AMICALE DES BOULISTES'), lien('tel:06%2000%2000%2000%2001', '06 00 00 00 01'), lien('mailto:%20boules@essai.invalid', 'boules@essai.invalid'), champ('12, rue du Stade'))}
${carte(champ('Jonathan Exemple'), champ('CLUB DE TAROT'), lien('mailto:tarot@essai.invalid', 'tarot@essai.invalid'), champ('3 rue du Dr Fictif - Commune'))}
${carte(champ('THÉÂTRE DE LA RUE DES LILAS'), lien('http://theatre.essai.invalid/', 'Site internet'))}
${carte(champ('M. Paul MARTIN'), champ('M.A.R.C.H.E - RANDONNÉE CHEMIN FAISANT'), lien('mailto:marche @essai.invalid', 'marche @essai.invalid'))}
</div></div>
<nav class="jet-filters-pagination" aria-label="Pagination"><div class="jet-filters-pagination__item jet-filters-pagination__current" data-value="1"><div class="jet-filters-pagination__link">1</div></div><a class="jet-filters-pagination__item" data-value="2" href="https://www.commune.invalid/associations/?jsf=jet-engine:liste&#038;pagenum=2"><div class="jet-filters-pagination__link">2</div></a></nav>
<h2 class="elementor-heading-title">Mairie de la commune</h2><p>1 place de la Mairie — 02 00 00 00 00</p>
<h2 class="elementor-heading-title">Horaires d’ouverture</h2><p>Du lundi au vendredi</p>
</div></body></html>`;
