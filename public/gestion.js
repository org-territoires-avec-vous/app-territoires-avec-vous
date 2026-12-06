// Console d’administration à onglets (décision 0036) : une interface sur les
// routes /api/admin existantes, sans règle métier ici — tout est revérifié par
// le serveur et par la base (RLS). Les onglets proposés dépendent du rôle,
// rendus par le serveur ; chaque onglet charge ses données à sa 1ʳᵉ ouverture.
const elt = (nom, attrs = {}, ...enfants) => {
  const e = document.createElement(nom);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'texte') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...enfants.filter((x) => x !== null && x !== undefined && x !== false));
  return e;
};
const api = async (chemin, methode = 'GET', corps) => {
  const r = await fetch(`api/admin/${chemin}`, {
    method: methode, headers: corps === undefined ? {} : { 'content-type': 'application/json' },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erreur ?? `erreur ${r.status}`);
  return d;
};
const date = (d) => (d ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(new Date(d)) : '');
const champ = (id, libelle, controle, aide) => elt('div', { class: 'champ' },
  elt('label', { for: id, texte: libelle }), aide ? elt('p', { class: 'aide', id: `${id}-aide`, texte: aide }) : null, controle);
const entree = (id, attrs = {}) => elt('input', { id, name: id, type: 'text', ...attrs });
const zoneTexte = (id, attrs = {}) => elt('textarea', { id, name: id, rows: 5, ...attrs });
const choixListe = (id, options, valeur) => {
  const s = elt('select', { id, name: id });
  for (const [v, l] of options) s.append(elt('option', { value: v, selected: v === valeur, texte: l }));
  return s;
};
const interrupteur = (id, libelle, coche) => elt('label', { class: 'option', for: id },
  elt('input', { id, type: 'checkbox', role: 'switch', checked: coche }), elt('span', { texte: libelle }));
const bouton = (texte, onclick, attrs = {}) => elt('button', { type: 'button', onclick, ...attrs }, texte);
const etat = (id) => elt('p', { id, role: 'status', class: 'etat' });
const vide = (texte) => elt('p', { class: 'vide', texte });
const remplir = (p, ...enfants) => p.replaceChildren(...enfants.filter((x) => x !== null && x !== undefined && x !== false));

// Exécute une action, affiche son résultat dans la zone d’état, recharge l’onglet.
async function agir(zone, message, fn, recharger) {
  zone.textContent = 'Enregistrement…';
  try {
    await fn();
    if (recharger) await recharger();
    const z = document.getElementById(zone.id) ?? zone;
    z.textContent = message;
  } catch (e) {
    zone.textContent = `Impossible : ${e.message}.`;
  }
}

// ---------------------------------------------------------------------------
// Onglets (motif WAI-ARIA « tabs ») : flèches, Début, Fin ; l’onglet ouvert
// est repris de l’adresse (#onglet-…) pour qu’un rechargement y revienne.
const liste = document.querySelector('[role="tablist"]');
const onglets = liste ? [...liste.querySelectorAll('[role="tab"]')] : [];
const charges = new Set();
const CHARGEURS = {};

function ouvrir(onglet, focus = false) {
  for (const o of onglets) {
    const actif = o === onglet;
    o.setAttribute('aria-selected', String(actif));
    o.tabIndex = actif ? 0 : -1;
    document.getElementById(o.getAttribute('aria-controls')).hidden = !actif;
  }
  if (focus) onglet.focus();
  const id = onglet.getAttribute('aria-controls');
  history.replaceState(null, '', `#${id}`);
  if (!charges.has(id) && CHARGEURS[id]) {
    charges.add(id);
    CHARGEURS[id](document.getElementById(id)).catch((e) => {
      document.getElementById(id).append(elt('p', { role: 'alert', texte: `Chargement impossible : ${e.message}.` }));
    });
  }
}
for (const o of onglets) {
  o.addEventListener('click', () => ouvrir(o));
  o.addEventListener('keydown', (e) => {
    const i = onglets.indexOf(o);
    const cible = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: onglets.length - 1 }[e.key];
    if (cible === undefined) return;
    e.preventDefault();
    ouvrir(onglets[(cible + onglets.length) % onglets.length], true);
  });
}

// ---------------------------------------------------------------------------
// Commune — Actualités et agenda.
const TYPES = [['actualite', 'Actualité'], ['evenement', 'Événement (agenda)']];
const STATUTS_PUB = { brouillon: 'brouillon', programmee: 'programmée', publiee: 'publiée', archivee: 'archivée' };

CHARGEURS['onglet-actualites'] = async function actualites(p) {
  const d = await api('publications');
  const prefs = await api('preferences');
  const st = etat('actualites-etat');
  const form = elt('form', { id: 'publier', novalidate: true },
    elt('h3', { texte: 'Publier' }),
    champ('pub-type', 'Type', choixListe('pub-type', TYPES, 'actualite')),
    champ('pub-titre', 'Titre', entree('pub-titre', { maxlength: 200, required: true })),
    champ('pub-corps', 'Texte', zoneTexte('pub-corps', { maxlength: 20000, required: true })),
    champ('pub-debut', 'Date et heure de l’événement', entree('pub-debut', { type: 'datetime-local' }), 'Obligatoire pour un événement.'),
    champ('pub-lieu', 'Lieu', entree('pub-lieu', { maxlength: 300 })),
    champ('pub-le', 'Publier plus tard (facultatif)', entree('pub-le', { type: 'datetime-local' }), 'Vide : publiée tout de suite.'),
    interrupteur('pub-notifier', 'Envoyer une notification aux abonnés « Ma commune »', false),
    interrupteur('pub-brouillon', 'Garder en brouillon', false),
    elt('button', { type: 'submit' }, 'Publier'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (id) => document.getElementById(id).value.trim();
    const corps = {
      type: v('pub-type'), titre: v('pub-titre'), corps: v('pub-corps'),
      debut: v('pub-debut') ? new Date(v('pub-debut')).toISOString() : null,
      lieu: v('pub-lieu') || null,
      publie_le: v('pub-le') ? new Date(v('pub-le')).toISOString() : null,
      notifier: document.getElementById('pub-notifier').checked,
      brouillon: document.getElementById('pub-brouillon').checked,
    };
    if (!corps.titre || !corps.corps) { st.textContent = 'Indiquez un titre et un texte.'; return; }
    agir(st, 'Publication enregistrée.', () => api('publications', 'POST', corps), () => recharger(p));
  });

  const fil = elt('ul', { class: 'lignes' });
  for (const x of d.commune) {
    fil.append(elt('li', {},
      elt('span', { class: 'titre', texte: x.titre }),
      elt('span', { class: 'meta', texte: `${x.type === 'evenement' ? 'Événement' : 'Actualité'} · ${STATUTS_PUB[x.statut] ?? x.statut}${x.publie_le ? ` · ${date(x.publie_le)}` : ''}${x.importe ? ' · importé de l’agenda' : ''}` }),
      x.statut !== 'archivee' && !x.importe
        ? bouton('Archiver', () => agir(st, 'Publication archivée.', () => api(`publications/${x.id}/archiver`, 'POST', {}), () => recharger(p)), { 'aria-label': `Archiver « ${x.titre} »` })
        : null));
  }

  const relais = elt('ul', { class: 'lignes' });
  for (const x of d.territoire) {
    const id = `relai-${x.id}`;
    const c = elt('input', { id, type: 'checkbox', role: 'switch', checked: x.relaye });
    c.addEventListener('change', () => agir(st, c.checked ? 'Relayée dans votre fil.' : 'Retirée de votre fil.', () => api('relais', 'POST', { publication: x.id, relayer: c.checked })));
    relais.append(elt('li', {}, elt('span', { class: 'titre', texte: x.titre }), elt('span', { class: 'meta', texte: date(x.publie_le) }),
      elt('label', { class: 'option', for: id }, c, elt('span', { texte: 'Relayer dans notre fil' }))));
  }

  const bandeau = elt('input', { id: 'pref-bandeau', type: 'checkbox', role: 'switch', checked: prefs.bandeau_territoire });
  bandeau.addEventListener('change', () => agir(st, 'Préférence enregistrée.', () => api('preferences', 'PUT', { bandeau_territoire: bandeau.checked })));
  const ical = entree('pref-ical', { type: 'url', value: prefs.agenda_ical_url ?? '', placeholder: 'https://' });
  remplir(p, 
    elt('h2', { texte: 'Actualités et agenda' }), st, form,
    elt('h3', { texte: 'Fil de la commune' }), d.commune.length ? fil : vide('Aucune publication pour le moment.'),
    elt('h3', { texte: 'Publications de l’intercommunalité' }),
    elt('p', { class: 'aide', texte: 'Les habitants les voient dans l’onglet « Intercommunalité » des actualités. Relayer les ajoute aussi à votre fil.' }),
    d.territoire.length ? relais : vide('Aucune publication de l’intercommunalité.'),
    elt('h3', { texte: 'Réglages' }),
    elt('label', { class: 'option', for: 'pref-bandeau' }, bandeau, elt('span', { texte: 'Afficher le bandeau de l’intercommunalité sur l’accueil' })),
    champ('pref-ical', 'Agenda iCal de la commune (adresse https)', ical, prefs.agenda_ical_le ? `Dernier import : ${date(prefs.agenda_ical_le)} (${prefs.agenda_ical_etat ?? 'état inconnu'}).` : 'Aucun import pour le moment.'),
    elt('div', { class: 'actions' },
      bouton('Enregistrer l’agenda', () => agir(st, 'Agenda enregistré.', () => api('preferences', 'PUT', { agenda_ical_url: ical.value.trim() || null }))),
      bouton('Importer maintenant', () => agir(st, 'Agenda importé.', () => api('agenda/importer', 'POST', {}), () => recharger(p)))));
};

async function recharger(p) {
  await CHARGEURS[p.id](p);
}

// ---------------------------------------------------------------------------
// Commune — Signalements.
const STATUTS_SIG = [['recu', 'Reçu'], ['en_cours', 'En cours'], ['resolu', 'Résolu'], ['rejete', 'Rejeté']];
const LIB_SIG = Object.fromEntries(STATUTS_SIG);

CHARGEURS['onglet-signalements'] = async function signalements(p, filtre = '') {
  const d = await api(`signalements${filtre ? `?statut=${filtre}` : ''}`);
  const st = etat('signalements-etat');
  const f = choixListe('sig-filtre', [['', 'Tous'], ...STATUTS_SIG], filtre);
  f.addEventListener('change', () => CHARGEURS['onglet-signalements'](p, f.value));
  const ul = elt('ul', { class: 'lignes' });
  for (const s of d.signalements) {
    const id = s.id.slice(0, 8);
    const reponse = elt('form', { class: 'reponse', novalidate: true },
      champ(`sig-statut-${id}`, 'Nouveau statut', choixListe(`sig-statut-${id}`, [['', 'Inchangé'], ...STATUTS_SIG], '')),
      champ(`sig-reponse-${id}`, 'Réponse à l’habitant (il la reçoit)', zoneTexte(`sig-reponse-${id}`, { rows: 3, maxlength: 2000 })),
      champ(`sig-note-${id}`, 'Note interne (jamais envoyée)', zoneTexte(`sig-note-${id}`, { rows: 2, maxlength: 2000 })),
      elt('button', { type: 'submit' }, 'Enregistrer'));
    reponse.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = (k) => document.getElementById(`sig-${k}-${id}`).value.trim() || null;
      agir(st, 'Signalement mis à jour.', () => api(`signalements/${s.id}/evenement`, 'POST', { statut: v('statut'), reponse: v('reponse'), note_interne: v('note') }),
        () => CHARGEURS['onglet-signalements'](p, f.value));
    });
    ul.append(elt('li', {},
      elt('span', { class: 'titre', texte: `${s.categorie} — ${LIB_SIG[s.statut] ?? s.statut}` }),
      elt('span', { class: 'meta', texte: `${date(s.cree_le)}${s.photo ? ' · avec photo' : ''}${s.position ? ' · position indiquée' : ''}` }),
      elt('p', { texte: s.description }),
      elt('details', {}, elt('summary', { texte: 'Répondre ou changer le statut' }), reponse)));
  }
  remplir(p, elt('h2', { texte: 'Signalements' }), st, champ('sig-filtre', 'Afficher', f),
    d.signalements.length ? ul : vide('Aucun signalement.'));
};

// ---------------------------------------------------------------------------
// Commune — Fiche de la mairie (coordonnées, horaires) : chaque champ avec sa
// source ; les champs préremplis restent « à vérifier » tant qu’on ne les valide pas.
const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const ETATS = { a_verifier: 'à vérifier', verifiee: 'vérifié', saisie: 'saisi par la mairie', indisponible: 'indisponible' };
const LIBELLES_FICHE = { adresse_mairie: 'Adresse', telephone: 'Téléphone', email: 'E-mail', horaires: 'Horaires' };

function ligneHoraire(h = {}, i) {
  const pl = h.plages ?? [];
  const heure = (k, v, l) => elt('label', { class: 'heure' }, elt('span', { texte: l }), elt('input', { type: 'time', 'data-k': k, value: v ?? '' }));
  // Le commentaire d’un créneau prérempli (« sur rendez-vous »…) est conservé tel quel.
  return elt('fieldset', { class: 'horaire', 'data-commentaire': typeof h.commentaire === 'string' ? h.commentaire : null },
    elt('legend', { texte: `Créneau ${i + 1}` }),
    elt('label', { class: 'heure' }, elt('span', { texte: 'Du' }), choixListe(`h-du-${i}`, [['', '—'], ...JOURS.map((j) => [j, j])], h.du ?? '')),
    elt('label', { class: 'heure' }, elt('span', { texte: 'au' }), choixListe(`h-au-${i}`, [['', '—'], ...JOURS.map((j) => [j, j])], h.au ?? '')),
    heure('d1', pl[0]?.debut, 'Matin, de'), heure('f1', pl[0]?.fin, 'à'),
    heure('d2', pl[1]?.debut, 'Après-midi, de'), heure('f2', pl[1]?.fin, 'à'));
}
function lireHoraires(zone) {
  return [...zone.querySelectorAll('fieldset.horaire')].map((f) => {
    const v = (k) => f.querySelector(`[data-k="${k}"]`).value;
    const du = f.querySelector('select[id^="h-du"]').value;
    const au = f.querySelector('select[id^="h-au"]').value || du;
    const plages = [[v('d1'), v('f1')], [v('d2'), v('f2')]].filter(([a, b]) => a && b).map(([debut, fin]) => ({ debut, fin }));
    const commentaire = f.dataset.commentaire;
    return du && plages.length ? { du, au, plages, ...(commentaire && { commentaire }) } : null;
  }).filter(Boolean);
}

CHARGEURS['onglet-mairie'] = async function mairie(p) {
  const f = await api('fiche');
  const st = etat('mairie-etat');
  const c = f.champs;
  const provenance = (k) => {
    const x = c[k];
    return `État : ${ETATS[x.etat] ?? x.etat}${x.source ? ` — source : ${x.source}` : ''}${x.lu_le ? `, le ${date(x.lu_le)}` : ''}.`;
  };
  const horaires = elt('div', { id: 'horaires' });
  const lignes = Array.isArray(c.horaires.valeur) ? c.horaires.valeur : [];
  const total = Math.max(lignes.length + 1, 3);
  for (let i = 0; i < total; i++) horaires.append(ligneHoraire(lignes[i], i));
  const form = elt('form', { id: 'fiche', novalidate: true },
    champ('fiche-adresse', 'Adresse de la mairie', zoneTexte('fiche-adresse', { rows: 2, maxlength: 300 }), provenance('adresse_mairie')),
    champ('fiche-telephone', 'Téléphone', entree('fiche-telephone', { type: 'tel', maxlength: 30, value: c.telephone.valeur ?? '' }), provenance('telephone')),
    champ('fiche-email', 'E-mail', entree('fiche-email', { type: 'email', maxlength: 254, value: c.email.valeur ?? '' }), provenance('email')),
    elt('h3', { texte: 'Horaires d’ouverture' }), elt('p', { class: 'aide', texte: provenance('horaires') }), horaires,
    elt('button', { type: 'submit' }, 'Enregistrer la fiche'));
  form.querySelector('#fiche-adresse').value = c.adresse_mairie.valeur ?? '';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (id) => document.getElementById(id).value.trim() || null;
    agir(st, 'Fiche enregistrée : elle s’affiche sur l’accueil.', () => api('fiche', 'PUT', {
      adresse_mairie: v('fiche-adresse'), telephone: v('fiche-telephone'), email: v('fiche-email'), horaires: lireHoraires(horaires),
    }), () => recharger(p));
  });
  const aVerifier = Object.entries(c).filter(([, x]) => x.etat === 'a_verifier').map(([k]) => k);
  remplir(p, elt('h2', { texte: 'Fiche de la mairie' }), st,
    elt('p', { class: 'aide', texte: 'Ces informations s’affichent dans la carte « Mairie » de l’accueil. Un champ vide reste « indisponible » : rien n’est inventé.' }),
    aVerifier.length ? elt('div', { class: 'encart' },
      elt('p', { texte: `À vérifier (préremplis depuis les sources publiques) : ${aVerifier.map((k) => LIBELLES_FICHE[k] ?? k).join(', ')}.` }),
      bouton('Je confirme ces informations', () => agir(st, 'Informations confirmées.', () => api('fiche/valider', 'POST', { champs: aVerifier }), () => recharger(p)))) : null,
    form);
};

// ---------------------------------------------------------------------------
// Commune — Apparence : nom de l’application, couleur (palette fermée), tuiles de l’accueil.
CHARGEURS['onglet-apparence'] = async function apparence(p) {
  const { identite, palettes } = await api('identite');
  const g = await api('accueil');
  const st = etat('apparence-etat');
  const couleurs = elt('fieldset', { class: 'palette' }, elt('legend', { texte: 'Couleur principale' }));
  for (const pa of palettes) {
    const fond = pa.jetons?.principale ?? null;
    couleurs.append(elt('label', { class: 'option' },
      elt('input', { type: 'radio', name: 'palette', value: pa.code, checked: identite?.palette === pa.code }),
      fond ? elt('span', { class: 'pastille', style: `background:${fond}`, 'aria-hidden': 'true' }) : null,
      elt('span', { texte: pa.libelle })));
  }
  const ident = elt('form', { id: 'identite', novalidate: true },
    champ('id-nom', 'Nom de l’application', entree('id-nom', { maxlength: 60, value: identite?.nom_app ?? '' })),
    champ('id-court', 'Nom court (écran d’accueil du téléphone, 12 caractères)', entree('id-court', { maxlength: 12, value: identite?.nom_court ?? '' })),
    couleurs, elt('button', { type: 'submit' }, 'Enregistrer l’identité'));
  ident.addEventListener('submit', (e) => {
    e.preventDefault();
    const palette = ident.querySelector('input[name="palette"]:checked')?.value;
    agir(st, 'Identité enregistrée.', () => api('identite', 'PUT', {
      nom_app: document.getElementById('id-nom').value, nom_court: document.getElementById('id-court').value, palette,
      logo_media: identite?.logo_media ?? null, photo_media: identite?.photo_media ?? null,
    }));
  });

  const tuiles = g.tuiles.map((t) => ({ ...t }));
  const ul = elt('ol', { class: 'lignes tuiles' });
  const dessiner = () => {
    ul.replaceChildren(...tuiles.map((t, i) => {
      const id = `tuile-${i}`;
      const c = elt('input', { id, type: 'checkbox', role: 'switch', checked: t.visible });
      c.addEventListener('change', () => { t.visible = c.checked; });
      const deplacer = (d) => () => { const j = i + d; [tuiles[i], tuiles[j]] = [tuiles[j], tuiles[i]]; dessiner(); ul.querySelectorAll('li')[j].querySelector(`button[data-sens="${d}"]`)?.focus(); };
      return elt('li', {},
        elt('label', { class: 'option', for: id }, c, elt('span', { texte: `${t.icone ?? ''} ${t.libelle}`.trim() })),
        elt('div', { class: 'actions' },
          bouton('Monter', deplacer(-1), { disabled: i === 0, 'data-sens': -1, 'aria-label': `Monter « ${t.libelle} »` }),
          bouton('Descendre', deplacer(1), { disabled: i === tuiles.length - 1, 'data-sens': 1, 'aria-label': `Descendre « ${t.libelle} »` })));
    }));
  };
  dessiner();
  const absents = g.modules.filter((m) => !tuiles.some((t) => t.module === m.code));
  const ajout = absents.length ? choixListe('tuile-ajout', absents.map((m) => [m.code, m.libelle]), absents[0].code) : null;
  remplir(p, elt('h2', { texte: 'Apparence' }), st, ident,
    elt('h3', { texte: 'Tuiles de l’accueil' }),
    elt('p', { class: 'aide', texte: 'Cochez les tuiles à afficher et choisissez leur ordre.' }), ul,
    ajout ? elt('div', { class: 'actions' }, champ('tuile-ajout', 'Ajouter une tuile', ajout),
      bouton('Ajouter', () => { const m = g.modules.find((x) => x.code === ajout.value); tuiles.push({ module: m.code, libelle: m.libelle, icone: m.icone, visible: true }); ajout.querySelector(`option[value="${m.code}"]`).remove(); dessiner(); })) : null,
    bouton('Enregistrer l’accueil', () => agir(st, 'Accueil enregistré.', () => api('accueil', 'PUT', {
      tuiles: tuiles.map((t) => (t.module ? { module: t.module, visible: t.visible } : { libelle: t.libelle, url: t.url, visible: t.visible })),
    }))));
};

// ---------------------------------------------------------------------------
// Commune — Questions posées à MEL : valider, corriger (la réponse entre dans la FAQ), supprimer.
CHARGEURS['onglet-mel'] = async function mel(p) {
  const { questions } = await api('mel/questions');
  const st = etat('mel-etat');
  const ouvertes = questions.filter((q) => !q.traitee);
  const ul = elt('ul', { class: 'lignes' });
  for (const q of ouvertes) {
    const id = q.id.slice(0, 8);
    const corr = elt('form', { novalidate: true },
      champ(`mel-rep-${id}`, 'Bonne réponse (elle entre dans la FAQ de la commune)', zoneTexte(`mel-rep-${id}`, { rows: 3, maxlength: 2000 })),
      elt('button', { type: 'submit' }, 'Corriger'));
    corr.addEventListener('submit', (e) => {
      e.preventDefault();
      agir(st, 'Réponse corrigée : MEL l’utilisera dès la prochaine question.', () => api(`mel/questions/${q.id}/corriger`, 'POST', { reponse: document.getElementById(`mel-rep-${id}`).value }), () => recharger(p));
    });
    ul.append(elt('li', {},
      elt('span', { class: 'titre', texte: q.question }),
      elt('span', { class: 'meta', texte: `${date(q.cree_le)}${q.a_verifier ? ' · à vérifier' : ''}` }),
      elt('p', { texte: q.reponse ? `Réponse donnée : ${q.reponse}` : 'Aucune réponse donnée.' }),
      elt('div', { class: 'actions' },
        bouton('Valider', () => agir(st, 'Réponse validée.', () => api(`mel/questions/${q.id}/valider`, 'POST', {}), () => recharger(p)), { 'aria-label': `Valider la réponse à « ${q.question} »` }),
        bouton('Supprimer', () => agir(st, 'Question supprimée.', () => api(`mel/questions/${q.id}/supprimer`, 'POST', {}), () => recharger(p)), { 'aria-label': `Supprimer « ${q.question} »` })),
      elt('details', {}, elt('summary', { texte: 'Corriger la réponse' }), corr)));
  }
  remplir(p, elt('h2', { texte: 'Questions posées à MEL' }), st,
    ouvertes.length ? ul : vide('Aucune question à relire.'));
};

// ---------------------------------------------------------------------------
// Territoire — Communes : statut, lien vers l’application, activation,
// préremplissage de la fiche, invitation d’un administrateur.
const STATUTS_COMMUNE = { importee: 'importée', en_arrivee: 'en arrivée', active: 'active', suspendue: 'suspendue' };
const adresse = (c) => (!c.hote ? null : c.hote === location.hostname ? c.chemin : `https://${c.hote}${c.chemin}`);

CHARGEURS['onglet-communes'] = async function communes(p) {
  const { lignes } = await api('territoire/communes');
  const st = etat('communes-etat');
  const ul = elt('ul', { class: 'lignes' });
  for (const c of lignes) {
    const id = c.id.slice(0, 8);
    const invit = elt('form', { novalidate: true },
      champ(`inv-nom-${id}`, 'Nom', entree(`inv-nom-${id}`, { maxlength: 200, autocomplete: 'off' })),
      champ(`inv-email-${id}`, 'E-mail', entree(`inv-email-${id}`, { type: 'email', maxlength: 254, autocomplete: 'off' })),
      elt('button', { type: 'submit' }, 'Envoyer l’invitation'));
    invit.addEventListener('submit', (e) => {
      e.preventDefault();
      agir(st, `Invitation envoyée pour ${c.nom}.`, () => api(`territoire/communes/${c.id}/admins`, 'POST', {
        nom: document.getElementById(`inv-nom-${id}`).value, email: document.getElementById(`inv-email-${id}`).value,
      }));
    });
    const lien = adresse(c);
    ul.append(elt('li', {},
      elt('span', { class: 'titre', texte: c.nom }),
      elt('span', { class: 'meta', texte: `${STATUTS_COMMUNE[c.statut] ?? c.statut}${c.population ? ` · ${c.population.toLocaleString('fr-FR')} habitants` : ''}` }),
      elt('div', { class: 'actions' },
        lien ? elt('a', { href: lien, texte: `Ouvrir l’application de ${c.nom}` }) : elt('span', { class: 'meta', texte: 'Pas encore d’adresse.' }),
        ['importee', 'suspendue'].includes(c.statut)
          ? bouton('Activer', () => agir(st, `${c.nom} activée.`, () => api(`territoire/communes/${c.id}/activer`, 'POST', {}), () => recharger(p)), { 'aria-label': `Activer ${c.nom}` }) : null,
        bouton('Préremplir la fiche', () => agir(st, `Fiche de ${c.nom} préremplie.`, () => api(`territoire/communes/${c.id}/preremplir`, 'POST', {})), { 'aria-label': `Préremplir la fiche de ${c.nom}` })),
      elt('details', {}, elt('summary', { texte: 'Inviter un administrateur' }), invit)));
  }
  remplir(p, elt('h2', { texte: 'Communes du territoire' }), st, lignes.length ? ul : vide('Aucune commune.'));
};

// ---------------------------------------------------------------------------
// Territoire — Actualités de l’intercommunalité : publier (toutes les communes
// ou certaines), notifier les abonnés « Intercommunalité », archiver.
CHARGEURS['onglet-territoire-actualites'] = async function actusTerritoire(p) {
  const { publications } = await api('territoire/publications');
  const { lignes } = await api('territoire/communes');
  const st = etat('territoire-actualites-etat');
  const cibles = elt('fieldset', { class: 'cibles' }, elt('legend', { texte: 'Communes concernées (aucune cochée : toutes)' }));
  for (const c of lignes) {
    cibles.append(elt('label', { class: 'option' }, elt('input', { type: 'checkbox', name: 'cible', value: c.id }), elt('span', { texte: c.nom })));
  }
  const form = elt('form', { id: 'publier-territoire', novalidate: true },
    champ('pt-type', 'Type', choixListe('pt-type', TYPES, 'actualite')),
    champ('pt-titre', 'Titre', entree('pt-titre', { maxlength: 200 })),
    champ('pt-corps', 'Texte', zoneTexte('pt-corps', { maxlength: 20000 })),
    cibles,
    interrupteur('pt-notifier', 'Envoyer une notification aux abonnés « Intercommunalité »', false),
    elt('button', { type: 'submit' }, 'Publier'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (id) => document.getElementById(id).value.trim();
    if (!v('pt-titre') || !v('pt-corps')) { st.textContent = 'Indiquez un titre et un texte.'; return; }
    agir(st, 'Publication de l’intercommunalité enregistrée.', () => api('territoire/publications', 'POST', {
      type: v('pt-type'), titre: v('pt-titre'), corps: v('pt-corps'),
      communes: [...cibles.querySelectorAll('input:checked')].map((x) => x.value),
      notifier: document.getElementById('pt-notifier').checked,
    }), () => recharger(p));
  });
  const ul = elt('ul', { class: 'lignes' });
  for (const x of publications) {
    ul.append(elt('li', {},
      elt('span', { class: 'titre', texte: x.titre }),
      elt('span', { class: 'meta', texte: `${STATUTS_PUB[x.statut] ?? x.statut} · ${date(x.publie_le)} · ${x.cibles ? `${x.cibles} commune(s) ciblée(s)` : 'toutes les communes'} · relayée par ${x.relais} commune(s)` }),
      x.statut !== 'archivee' ? bouton('Archiver', () => agir(st, 'Publication archivée.', () => api(`territoire/publications/${x.id}/archiver`, 'POST', {}), () => recharger(p)), { 'aria-label': `Archiver « ${x.titre} »` }) : null));
  }
  remplir(p, elt('h2', { texte: 'Actualités de l’intercommunalité' }), st, form,
    elt('h3', { texte: 'Publiées' }), publications.length ? ul : vide('Aucune publication.'));
};

// ---------------------------------------------------------------------------
// Territoire — Déchetteries : sites et fermetures exceptionnelles.
CHARGEURS['onglet-dechetteries'] = async function dechetteries(p) {
  const { dechetteries: sites } = await api('territoire/dechetteries');
  const st = etat('dechetteries-etat');
  const ul = elt('ul', { class: 'lignes' });
  for (const s of sites) {
    const id = s.id.slice(0, 8);
    const form = elt('form', { novalidate: true },
      champ(`fe-du-${id}`, 'Du', entree(`fe-du-${id}`, { type: 'date' })),
      champ(`fe-au-${id}`, 'Au', entree(`fe-au-${id}`, { type: 'date' })),
      champ(`fe-motif-${id}`, 'Motif (affiché aux habitants)', entree(`fe-motif-${id}`, { maxlength: 200 })),
      elt('button', { type: 'submit' }, 'Ajouter la fermeture'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = (k) => document.getElementById(`fe-${k}-${id}`).value.trim();
      agir(st, 'Fermeture enregistrée.', () => api(`territoire/dechetteries/${s.id}/fermetures`, 'PUT', {
        fermetures: [...s.fermetures, { du: v('du'), au: v('au') || v('du'), motif: v('motif') }],
      }), () => recharger(p));
    });
    const fermetures = elt('ul', {}, ...s.fermetures.map((f, i) => elt('li', {},
      `${f.du === f.au ? f.du : `${f.du} → ${f.au}`} : ${f.motif} `,
      bouton('Retirer', () => agir(st, 'Fermeture retirée.', () => api(`territoire/dechetteries/${s.id}/fermetures`, 'PUT', {
        fermetures: s.fermetures.filter((_, j) => j !== i),
      }), () => recharger(p)), { 'aria-label': `Retirer la fermeture du ${f.du}` }))));
    ul.append(elt('li', {},
      elt('span', { class: 'titre', texte: s.nom }),
      elt('span', { class: 'meta', texte: `${s.adresse}${s.actif === false ? ' · inactive' : ''}` }),
      s.fermetures.length ? fermetures : elt('p', { texte: 'Aucune fermeture exceptionnelle.' }),
      elt('details', {}, elt('summary', { texte: 'Ajouter une fermeture exceptionnelle' }), form)));
  }
  remplir(p, elt('h2', { texte: 'Déchetteries' }), st, sites.length ? ul : vide('Aucune déchetterie enregistrée.'));
};

// Ouverture : l’onglet de l’adresse, sinon le premier.
if (onglets.length) {
  const demande = onglets.find((o) => `#${o.getAttribute('aria-controls')}` === location.hash);
  ouvrir(demande ?? onglets[0]);
}
