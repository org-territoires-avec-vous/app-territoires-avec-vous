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
// Un formulaire n’est enregistrable qu’une fois modifié : son bouton reste grisé
// tant que rien n’a changé (et le redevient au rechargement de l’onglet).
function suivreModifs(form) {
  const b = form.querySelector('button[type="submit"]');
  if (!b || form.dataset.libre !== undefined) return;
  b.disabled = true;
  const activer = () => { b.disabled = false; };
  form.addEventListener('input', activer);
  form.addEventListener('change', activer);
}
const remplir = (p, ...enfants) => {
  p.replaceChildren(...enfants.filter((x) => x !== null && x !== undefined && x !== false));
  for (const f of p.querySelectorAll('form')) suivreModifs(f);
};

// Le message de confirmation (bandeau fixe en bas d’écran) s’efface après 6 s,
// s’il n’a pas été remplacé entre-temps. Une erreur, elle, reste affichée.
function effacerPlusTard(z, message) {
  setTimeout(() => { if (z.textContent === message) z.textContent = ''; }, 6000);
}

// Exécute une action, affiche son résultat dans la zone d’état, recharge l’onglet.
async function agir(zone, message, fn, recharger) {
  zone.textContent = 'Enregistrement…';
  try {
    const r = await fn();
    if (recharger) await recharger();
    const z = document.getElementById(zone.id) ?? zone;
    // Le message peut dépendre de la réponse (ex. : à combien d’abonnés la
    // notification est partie).
    // Un bilan calculé (notification) reste affiché : il se lit, il ne s’efface pas.
    const bilan = typeof message === 'function';
    message = bilan ? message(r) : message;
    z.textContent = message;
    if (!bilan) effacerPlusTard(z, message);
  } catch (e) {
    zone.textContent = `Impossible : ${e.message}.`;
  }
}

// Ce qu’est devenue la notification d’une publication, dit à la mairie : « aucun
// abonné » ou « non configurées » ne doit pas passer pour un envoi réussi.
function bilanNotification(base, r, demandee) {
  const n = r?.notification;
  if (!demandee) return `${base} Aucune notification demandée.`;
  if (!n) return r?.statut && r.statut !== 'publiee' ? `${base} La notification partira à la publication.` : base;
  if (n.sans_cle) return `${base} Aucune notification envoyée : les notifications ne sont pas configurées sur le serveur.`;
  if (n.erreur) return `${base} La notification n’a pas pu partir (${n.erreur}).`;
  const pl = (x, mot) => `${x} ${mot}${x > 1 ? 's' : ''}`;
  // Refus du service push : dit tel quel, jamais confondu avec « aucun abonné ».
  const refus = n.erreurs ? ` ${pl(n.erreurs, 'envoi')} refusé${n.erreurs > 1 ? 's' : ''} par le service de notification${n.raison ? ` (${n.raison})` : ''} : signalez-le à l’équipe technique.` : '';
  const expires = n.expires ? ` ${pl(n.expires, 'téléphone')} n’${n.expires > 1 ? 'étaient' : 'était'} plus abonné${n.expires > 1 ? 's' : ''}.` : '';
  if (!n.envoyes && !n.erreurs && !n.expires) return `${base} Aucun abonné n’a encore activé les notifications : personne n’a été prévenu.`;
  return `${base} Notification envoyée à ${pl(n.envoyes, 'abonné')}.${refus}${expires}`;
}

// ---------------------------------------------------------------------------
// Onglets (motif WAI-ARIA « tabs ») : flèches, Début, Fin ; l’onglet ouvert
// est repris de l’adresse (#onglet-…) pour qu’un rechargement y revienne.
const liste = document.querySelector('[role="tablist"]');
const onglets = liste ? [...liste.querySelectorAll('[role="tab"]')] : [];
const charges = new Set();
const CHARGEURS = {};

// Lien d’un e-mail (#onglet-idees/<id>, décision 0090) : la fiche est amenée à
// l’écran et dépliée, une fois ; absente de la liste, l’onglet s’ouvre simplement.
let [, ongletVoulu, ficheVoulue] = /^#(onglet-[a-z-]+)\/([0-9a-f-]{36})$/.exec(location.hash) ?? [];
function montrerFiche(id) {
  if (id !== ongletVoulu || !ficheVoulue) return;
  const li = document.querySelector(`#${id} li[data-id="${ficheVoulue}"]`);
  ficheVoulue = null;
  if (!li) return;
  li.classList.add('visee');
  const d = li.querySelector('details');
  if (d) d.open = true;
  li.scrollIntoView({ block: 'center' });
  li.querySelector('summary')?.focus({ preventScroll: true });
}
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
    CHARGEURS[id](document.getElementById(id)).then(() => montrerFiche(id)).catch((e) => {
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
// Photos et vidéo d’une publication (commune ou intercommunalité) : chaque
// photo choisie s’affiche en vignette avec sa description et un bouton
// « Retirer » ; on peut en ajouter en plusieurs fois (10 au plus). La vidéo
// choisie se retire de même. Rien ne part avant « Publier ».
function choixMedias(prefixe) {
  const choisies = [];
  const photos = elt('input', { id: `${prefixe}-photos`, name: `${prefixe}-photos`, type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true });
  const apercus = elt('ul', { class: 'apercus-photos' });
  const rendre = () => {
    apercus.replaceChildren(...choisies.map((c, i) => {
      const alt = entree(`${prefixe}-alt-${i}`, { maxlength: 300 });
      alt.value = c.alt;
      alt.addEventListener('input', () => { c.alt = alt.value; });
      return elt('li', {},
        elt('img', { src: c.url, alt: `Aperçu de la photo ${i + 1}` }),
        elt('div', { class: 'apercu-texte' },
          champ(`${prefixe}-alt-${i}`, `Description de la photo ${i + 1}${i ? '' : ' (couverture)'}`, alt, i ? null : 'Ce que montre la photo, en une phrase. Vide si elle est décorative.'),
          bouton(`Retirer`, () => {
            URL.revokeObjectURL(c.url);
            choisies.splice(i, 1);
            rendre();
            photos.focus();
          }, { class: 'secondaire', 'aria-label': `Retirer la photo ${i + 1}` })));
    }));
  };
  photos.addEventListener('change', () => {
    for (const f of photos.files) if (choisies.length < 10) choisies.push({ fichier: f, url: URL.createObjectURL(f), alt: '' });
    photos.value = '';
    rendre();
  });
  const video = elt('input', { id: `${prefixe}-video`, name: `${prefixe}-video`, type: 'file', accept: 'video/mp4' });
  // Comme MAT : pas de vidéo sans l’engagement (le serveur et la base le revérifient).
  const engagement = elt('label', { class: 'option', for: `${prefixe}-engagement`, hidden: true },
    elt('input', { id: `${prefixe}-engagement`, type: 'checkbox' }),
    elt('span', { texte: 'Je m’engage : la vidéo porte des sous-titres incrustés et tout l’essentiel y est dit à l’oral.' }));
  const retirerVideo = bouton('Retirer la vidéo', () => { video.value = ''; video.dispatchEvent(new Event('change')); video.focus(); }, { class: 'secondaire' });
  retirerVideo.hidden = true;
  video.addEventListener('change', () => { engagement.hidden = !video.files.length; retirerVideo.hidden = !video.files.length; });
  return {
    champs: [
      champ(`${prefixe}-photos`, 'Ajouter des photos (10 au plus)', photos, 'Compressées dans le navigateur avant l’envoi. La première sert de couverture.'),
      apercus,
      champ(`${prefixe}-video`, 'Courte vidéo (facultative, MP4, 50 Mo au plus)', video, 'Jamais lue automatiquement.'),
      retirerVideo, engagement,
    ],
    photos: () => choisies,
    video: () => video.files[0] ?? null,
    engagee: () => document.getElementById(`${prefixe}-engagement`).checked,
  };
}

// Commune — Actualités et agenda.
const TYPES = [['actualite', 'Actualité'], ['evenement', 'Événement (agenda)']];
// Date et lieu d’une publication : un événement en a toujours ; une actualité
// seulement si « Ajouter aussi à l’agenda » est cochée (comme MAT, décochée par
// défaut). Les champs n’apparaissent que lorsqu’ils servent.
function blocAgenda(prefixe) {
  const agenda = interrupteur(`${prefixe}-agenda`, 'Ajouter aussi à l’agenda', false);
  const dates = elt('div', { class: 'bloc-agenda', hidden: true },
    champ(`${prefixe}-debut`, 'Date et heure', entree(`${prefixe}-debut`, { type: 'datetime-local' }), 'Obligatoire pour paraître dans l’agenda.'),
    champ(`${prefixe}-lieu`, 'Lieu (facultatif)', entree(`${prefixe}-lieu`, { maxlength: 300 })));
  let form = null;
  const type = () => form?.querySelector(`#${prefixe}-type`)?.value;
  const coche = () => agenda.querySelector('input').checked;
  const maj = () => { agenda.hidden = type() === 'evenement'; dates.hidden = !(type() === 'evenement' || coche()); };
  return {
    champs: [agenda, dates],
    brancher: (f) => { form = f; f.addEventListener('change', maj); maj(); },
    valeurs: () => {
      if (dates.hidden) return { debut: null, lieu: null, agenda: false };
      const debut = dates.querySelector(`#${prefixe}-debut`).value;
      return { debut: debut ? new Date(debut).toISOString() : null, lieu: dates.querySelector(`#${prefixe}-lieu`).value.trim() || null, agenda: type() === 'actualite' };
    },
    manque: () => !dates.hidden && !dates.querySelector(`#${prefixe}-debut`).value,
  };
}

const STATUTS_PUB = { brouillon: 'brouillon', programmee: 'programmée', publiee: 'publiée', archivee: 'archivée' };

// « Partager sur Facebook » (décision 0086) : un simple lien vers la fenêtre de
// partage de Facebook. C’est l’agent qui publie, avec son compte ; ni jeton, ni
// script de Facebook ici. « Copier le lien » sert de repli (à coller dans un post).
function partageFacebook(x, st) {
  const adresse = new URL(`actualite/${x.id}`, location.href).href;
  return elt('div', { class: 'actions partage' },
    elt('a', { class: 'bouton-facebook', target: '_blank', rel: 'noopener',
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(adresse)}`,
      'aria-label': `Partager sur Facebook « ${x.titre} » (nouvelle fenêtre)`, texte: 'Partager sur Facebook' }),
    bouton('Copier le lien', async () => {
      let message = 'Lien copié.';
      try { await navigator.clipboard.writeText(adresse); } catch { message = `Copie impossible, voici le lien : ${adresse}`; }
      st.textContent = message;
      if (message === 'Lien copié.') effacerPlusTard(st, message);
    }, { class: 'secondaire', 'aria-label': `Copier le lien de « ${x.titre} »` }));
}
// Actualité qui vient d’être mise en ligne : le partage est proposé une fois, en tête de l’onglet.
let vientDePublier = null;

CHARGEURS['onglet-actualites'] = async function actualites(p) {
  const d = await api('publications');
  const prefs = await api('preferences');
  const st = etat('actualites-etat');
  const medias = choixMedias('pub');
  const quand = blocAgenda('pub');
  const form = elt('form', { id: 'publier', novalidate: true },
    elt('h3', { texte: 'Publier' }),
    champ('pub-type', 'Type', choixListe('pub-type', TYPES, 'actualite')),
    champ('pub-titre', 'Titre', entree('pub-titre', { maxlength: 200, required: true })),
    champ('pub-corps', 'Texte', zoneTexte('pub-corps', { maxlength: 20000, required: true })),
    ...quand.champs,
    champ('pub-le', 'Publier plus tard (facultatif)', entree('pub-le', { type: 'datetime-local' }), 'Vide : publiée tout de suite.'),
    ...medias.champs,
    // Cochée par défaut (porteur, 19 décembre 2026) : une publication prévient ses abonnés.
    interrupteur('pub-notifier', 'Envoyer une notification aux abonnés « Ma commune »', true),
    interrupteur('pub-brouillon', 'Garder en brouillon', false),
    elt('button', { type: 'submit' }, 'Publier'));
  quand.brancher(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = (id) => document.getElementById(id).value.trim();
    if (medias.video() && !medias.engagee()) {
      st.textContent = 'Cochez l’engagement d’accessibilité pour publier une vidéo.'; document.getElementById('pub-engagement').focus(); return;
    }
    const corps = {
      type: v('pub-type'), titre: v('pub-titre'), corps: v('pub-corps'),
      ...quand.valeurs(),
      publie_le: v('pub-le') ? new Date(v('pub-le')).toISOString() : null,
      notifier: document.getElementById('pub-notifier').checked,
      brouillon: document.getElementById('pub-brouillon').checked,
    };
    if (!corps.titre || !corps.corps) { st.textContent = 'Indiquez un titre et un texte.'; return; }
    if (quand.manque()) { st.textContent = 'Indiquez la date et l’heure.'; document.getElementById('pub-debut').focus(); return; }
    agir(st, (r) => bilanNotification('Publication enregistrée.', r, corps.notifier), async () => {
      const { envoyerPhoto, envoyerFichier } = await import('./compression.js');
      corps.photos = [];
      for (const [i, c] of medias.photos().entries()) {
        st.textContent = `Envoi de la photo ${i + 1} sur ${medias.photos().length}…`;
        corps.photos.push((await envoyerPhoto('', c.fichier, 'publication', c.alt.trim() || null)).id);
      }
      if (medias.video()) {
        st.textContent = 'Envoi de la vidéo…';
        corps.video = (await envoyerFichier('', medias.video(), 'video')).id;
        corps.video_accessible = true;
      }
      const r = await api('publications', 'POST', corps);
      vientDePublier = r.statut === 'publiee' ? r.id : null;
      return r;
    }, () => recharger(p));
  });

  const fil = elt('ul', { class: 'lignes' });
  for (const x of d.commune) {
    fil.append(elt('li', {},
      elt('span', { class: 'titre', texte: x.titre }),
      elt('span', { class: 'meta', texte: `${x.type === 'evenement' ? 'Événement' : 'Actualité'} · ${STATUTS_PUB[x.statut] ?? x.statut}${x.publie_le ? ` · ${date(x.publie_le)}` : ''}${x.importe ? ' · importé de l’agenda' : ''}` }),
      x.statut !== 'archivee' && !x.importe
        ? bouton('Archiver', () => agir(st, 'Publication archivée.', () => api(`publications/${x.id}/archiver`, 'POST', {}), () => recharger(p)), { 'aria-label': `Archiver « ${x.titre} »` })
        : null,
      x.statut === 'publiee' && !x.importe ? partageFacebook(x, st) : null));
  }
  const publiee = d.commune.find((x) => x.id === vientDePublier);
  vientDePublier = null;

  const relais = elt('ul', { class: 'lignes' });
  for (const x of d.territoire) {
    const id = `relai-${x.id}`;
    const c = elt('input', { id, type: 'checkbox', role: 'switch', checked: x.relaye });
    c.addEventListener('change', () => agir(st, c.checked ? 'Relayée dans votre fil.' : 'Retirée de votre fil.', () => api('relais', 'POST', { publication: x.id, relayer: c.checked })));
    relais.append(elt('li', {}, elt('span', { class: 'titre', texte: x.titre }), elt('span', { class: 'meta', texte: date(x.publie_le) }),
      elt('label', { class: 'option', for: id }, c, elt('span', { texte: 'Relayer dans notre fil' }))));
  }

  const ical = entree('pref-ical', { type: 'url', value: prefs.agenda_ical_url ?? '', placeholder: 'https://' });
  // OpenAgenda (décision 0066) : seuls les événements situés dans la commune sont importés.
  const oa = entree('pref-openagenda', { value: prefs.agenda_openagenda ?? '', inputmode: 'url', autocomplete: 'off' });
  const etatOa = prefs.agenda_openagenda_etat
    ? `${prefs.agenda_openagenda_le ? `Dernier import : ${date(prefs.agenda_openagenda_le)}` : 'Import'} (${prefs.agenda_openagenda_etat}).`
    : 'Aucun import pour le moment.';
  // Rayon de « Autour de nous » dans l’agenda du territoire (décision 0054).
  const RAYONS = [5, 10, 15, 20, 30, 50];
  const rayonActuel = prefs.rayon_evenements_km ?? 15;
  const rayon = choixListe('pref-rayon', [...new Set([...RAYONS, rayonActuel])].sort((x, y) => x - y).map((k) => [String(k), `${k} km`]), String(rayonActuel));
  rayon.addEventListener('change', () => agir(st, 'Rayon enregistré.', () => api('preferences', 'PUT', { rayon_evenements_km: Number(rayon.value) })));
  remplir(p, 
    elt('h2', { texte: 'Actualités et agenda' }), st,
    publiee ? elt('div', { class: 'carte', id: 'partager-publication' },
      elt('h3', { texte: `« ${publiee.titre} » est en ligne` }),
      elt('p', { class: 'aide', texte: 'Sur Facebook, choisissez la page de la commune avant de publier.' }), partageFacebook(publiee, st)) : null,
    form,
    elt('h3', { texte: 'Fil de la commune' }), d.commune.length ? fil : vide('Aucune publication pour le moment.'),
    elt('h3', { texte: 'Publications de l’intercommunalité' }),
    elt('p', { class: 'aide', texte: 'Les habitants les voient dans l’onglet « Intercommunalité » des actualités. Relayer les ajoute aussi à votre fil.' }),
    d.territoire.length ? relais : vide('Aucune publication de l’intercommunalité.'),
    elt('h3', { texte: 'Réglages' }),
    elt('div', { class: 'carte' },
    champ('pref-rayon', 'Rayon autour de la mairie : agenda et carburants', rayon, 'À vol d’oiseau. Agenda : « Autour de nous » (les habitants peuvent aussi afficher tout le territoire) ; carburants : les stations affichées par défaut.'),
    champ('pref-ical', 'Agenda iCal de la commune (adresse https)', ical, prefs.agenda_ical_le ? `Dernier import : ${date(prefs.agenda_ical_le)} (${prefs.agenda_ical_etat ?? 'état inconnu'}).` : 'Aucun import pour le moment.'),
    elt('div', { class: 'actions' },
      bouton('Enregistrer l’agenda', () => agir(st, 'Agenda enregistré.', () => api('preferences', 'PUT', { agenda_ical_url: ical.value.trim() || null }))),
      bouton('Importer maintenant', () => agir(st, 'Agenda importé.', () => api('agenda/importer', 'POST', {}), () => recharger(p)))),
    champ('pref-openagenda', 'Agenda OpenAgenda (identifiant ou adresse de l’agenda)', oa,
      `Seuls les événements situés dans la commune sont importés : l’agenda de l’office de tourisme convient. Un événement déjà dans votre agenda n’est pas importé deux fois. ${etatOa}`),
    elt('div', { class: 'actions' },
      bouton('Enregistrer OpenAgenda', () => agir(st, 'Agenda OpenAgenda enregistré.', () => api('preferences', 'PUT', { agenda_openagenda: oa.value.trim() || null }), () => recharger(p))),
      bouton('Importer OpenAgenda maintenant', () => agir(st, 'Agenda OpenAgenda importé.', () => api('agenda/openagenda/importer', 'POST', {}), () => recharger(p))))));
  // Sur téléphone, le bouton « Publier » est loin sous la carte de partage : on l’amène à l’écran.
  document.getElementById('partager-publication')?.scrollIntoView({ block: 'center' });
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
  const f = choixListe('sig-filtre', [['', 'Tous'], ...STATUTS_SIG, ['transmis', 'Transmis à l’intercommunalité']], filtre);
  const ic = d.intercommunalite ?? {};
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
    ul.append(elt('li', { 'data-id': s.id },
      elt('span', { class: 'titre', texte: `${s.categorie} — ${LIB_SIG[s.statut] ?? s.statut}` }),
      elt('span', { class: 'meta', texte: `${date(s.cree_le)}${s.photo ? ' · avec photo' : ''}${s.position ? ' · position indiquée' : ''}${s.origine ? ` · envoyé depuis l’application de ${s.origine}` : ''}` }),
      s.transmis_le ? elt('span', { class: 'meta', texte: `Transmis le ${date(s.transmis_le)} à ${s.transmis_a}` }) : null,
      elt('p', { texte: s.description }),
      elt('details', {}, elt('summary', { texte: 'Répondre ou changer le statut' }), reponse),
      ic.nom ? formulaireTransmission(s, id, ic, st, () => CHARGEURS['onglet-signalements'](p, f.value)) : null));
  }
  const fond = elt('div', { class: 'carte-signalements', role: 'region', 'aria-label': 'Carte des signalements' });
  const localises = d.signalements.filter((x) => x.latitude !== null);
  const { categories } = await api('categories-signalement');
  remplir(p, elt('h2', { texte: 'Signalements' }), st,
    categories.some((c) => c.actif) ? null : elt('p', { class: 'encart', texte: 'Aucune catégorie active : les habitants ne peuvent pas encore signaler. Créez-en au moins une ci-dessous.' }),
    quiEstPrevenu(), champ('sig-filtre', 'Afficher', f),
    localises.length ? elt('h3', { texte: 'Carte' }) : null, localises.length ? fond : null,
    elt('h3', { texte: 'Liste' }), d.signalements.length ? ul : vide('Aucun signalement.'),
    formulaireCategories(p, categories, st));
  if (localises.length) {
    const { dessinerCarte, legende } = await import('./carte-signalements.js');
    fond.after(legende(localises));
    await dessinerCarte(fond, localises);
  }
};

// Transmettre à l’intercommunalité (T25, décision 0056) : un e-mail à l’adresse
// qu’elle a indiquée (photo jointe, ni contact ni jeton de l’habitant), avec
// confirmation ; une 2ᵉ transmission se confirme explicitement. Sans adresse,
// le bouton est grisé et dit pourquoi.
function formulaireTransmission(s, id, ic, st, recharger) {
  const sansAdresse = !ic.email;
  const reponse = zoneTexte(`sig-trans-reponse-${id}`, { rows: 2, maxlength: 2000 });
  reponse.value = `Votre signalement relève de ${ic.nom} : nous le lui avons transmis.`;
  const form = elt('form', { class: 'reponse', novalidate: true, 'data-libre': true },
    sansAdresse ? elt('p', { class: 'aide', id: `sig-trans-aide-${id}`, texte: 'L’intercommunalité n’a pas indiqué d’adresse : la transmission n’est pas possible.' })
      : elt('p', { class: 'aide', texte: `Un e-mail part à ${ic.email}, avec la photo en pièce jointe. Les coordonnées de l’habitant ne sont pas transmises.` }),
    champ(`sig-trans-message-${id}`, 'Message à l’intercommunalité (facultatif)', zoneTexte(`sig-trans-message-${id}`, { rows: 2, maxlength: 2000 })),
    champ(`sig-trans-reponse-${id}`, 'Réponse à l’habitant (il la reçoit)', reponse),
    elt('button', { type: 'submit', disabled: sansAdresse, 'aria-describedby': sansAdresse ? `sig-trans-aide-${id}` : null }, `Transmettre à ${ic.nom}`));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (sansAdresse) return;
    const question = s.transmis_le
      ? `Ce signalement a déjà été transmis le ${date(s.transmis_le)} à ${s.transmis_a}. Le transmettre de nouveau à ${ic.email} ?`
      : `Transmettre ce signalement à ${ic.nom} (${ic.email}) ?`;
    if (!window.confirm(question)) return;
    const v = (k) => document.getElementById(`sig-trans-${k}-${id}`).value.trim() || null;
    agir(st, `Signalement transmis à ${ic.nom}.`, () => api(`signalements/${s.id}/transmettre`, 'POST', {
      message: v('message'), reponse: v('reponse'), confirmer: Boolean(s.transmis_le),
    }), recharger);
  });
  return elt('details', {}, elt('summary', { texte: `Transmettre à ${ic.nom}` }), form);
}

// Catégories de signalement : libellé, active ou non (destinataires : onglet Notifications).
// Une catégorie ne se supprime pas (des signalements la citent) : elle se désactive.
const CATEGORIES_COURANTES = ['Voirie et trottoirs', 'Éclairage public', 'Propreté et dépôts sauvages', 'Espaces verts', 'Autre'];
function ligneCategorie(c = {}, i) {
  const n = `cat-${i}`;
  return elt('fieldset', { class: 'categorie', 'data-id': c.id ?? null },
    elt('legend', { texte: c.libelle ?? 'Nouvelle catégorie' }),
    champ(`${n}-libelle`, 'Libellé', entree(`${n}-libelle`, { maxlength: 60, value: c.libelle ?? '' })),
    interrupteur(`${n}-actif`, 'Proposée aux habitants', c.actif !== false));
}
function formulaireCategories(p, categories, st) {
  const zone = elt('div', {});
  categories.forEach((c, i) => zone.append(ligneCategorie(c, i)));
  const ajouter = (libelle) => { zone.append(ligneCategorie({ libelle }, zone.children.length)); form.dispatchEvent(new Event('change')); };
  const form = elt('form', { id: 'categories-signalement', novalidate: true },
    elt('h3', { texte: 'Catégories proposées aux habitants' }),
    elt('p', { class: 'aide', texte: 'L’ordre est celui de la liste. Une catégorie qui a servi ne se supprime pas : décochez « Proposée aux habitants ».' }),
    zone,
    elt('div', { class: 'actions' },
      bouton('Ajouter une catégorie', () => ajouter(''), { class: 'secondaire' }),
      categories.length ? null : bouton('Partir des catégories courantes', () => CATEGORIES_COURANTES.forEach(ajouter), { class: 'secondaire' })),
    elt('button', { type: 'submit' }, 'Enregistrer les catégories'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const liste = [...zone.querySelectorAll('fieldset.categorie')].map((f) => {
      const [libelle, actif] = f.querySelectorAll('input');
      return { ...(f.dataset.id && { id: f.dataset.id }), libelle: libelle.value, actif: actif.checked };
    }).filter((c) => c.id || c.libelle.trim());
    agir(st, 'Catégories enregistrées.', () => api('categories-signalement', 'PUT', { categories: liste }), () => CHARGEURS['onglet-signalements'](p));
  });
  return form;
}

// ---------------------------------------------------------------------------
// Commune — Vue générale (décision 0040), comme l’administration de MAT :
// fréquentation, ce qui attend la mairie, dernière activité.
const ECRANS = { actualites: 'Actualités', agenda: 'Agenda', signaler: 'Signaler', mel: 'MEL', meteo: 'Météo', dechets: 'Déchets', mairie: 'Ma mairie',
  idees: 'Vos idées', participer: 'Je participe', urbanisme: 'Urbanisme', communes: 'Communes du territoire', nouveautes: 'Nouveautés', 'guide-arrivee': 'Je viens d’emménager',
  carburants: 'Carburants', services: 'Services du territoire', transports: 'Bus et trains', marches: 'Marchés', 'objets-trouves': 'Objets trouvés', sorties: 'Événements', conseil: 'Conseil municipal', annuaire: 'Annuaire', personnalisation: 'Personnalisation', urgences: 'Urgences' };
const ACTIONS = { 'objet.creer': 'Objet trouvé ajouté', 'objet.modifier': 'Objet trouvé modifié', 'objet.rendre': 'Objet trouvé rendu', 'idee.suite': 'Idée : suite donnée', 'signalement.categories': 'Catégories de signalement modifiées', 'signalement.lire': 'Signalement consulté',
  'signalement.traiter': 'Signalement traité', 'signalement.transmettre': 'Signalement transmis à l’intercommunalité', 'publication.creer': 'Actualité publiée', 'publication.archiver': 'Actualité archivée',
  'relais.ajouter': 'Actualité du territoire relayée', 'relais.retirer': 'Relais retiré', 'fiche.saisir': 'Fiche mairie modifiée', 'fiche.valider': 'Fiche mairie vérifiée',
  'identite.modifier': 'Apparence modifiée', 'accueil.modifier': 'Accueil modifié', 'preferences.modifier': 'Réglages modifiés', 'mel.arbre': 'Arbre de MEL modifié',
  'mel.corriger': 'Réponse de MEL corrigée', 'mel.valider': 'Réponse de MEL validée', 'mel.supprimer': 'Question à MEL supprimée',
  'annuaire.masquer': 'Fiche de l’annuaire masquée', 'annuaire.afficher': 'Fiche de l’annuaire affichée de nouveau', 'annuaire.page': 'Page des associations modifiée',
  'annuaire.lire': 'Annuaire relu', 'notifications.modifier': 'Notifications de la mairie modifiées', 'arrivee.faq': 'FAQ d’arrivée', 'arrivee.valider': 'Étape d’arrivée validée', 'arrivee.terminer': 'Arrivée terminée', 'contrat.accepter': 'Contrat de sous-traitance accepté' };
const versOnglet = (id, texte) => bouton(texte, () => ouvrir(document.getElementById(`tab-${id}`), true), { class: 'secondaire' });
const quiEstPrevenu = () => elt('p', { class: 'aide' }, 'Qui reçoit un e-mail, et quand ? ', versOnglet('notifications', 'Régler les notifications'));
const bloc = (titre, ...contenu) => elt('section', { class: 'bloc' }, elt('h3', { texte: titre }), ...contenu);

// Compacte (porteur, 13 décembre 2026) : chiffres resserrés, blocs sur deux
// colonnes au bureau, écrans et actions en lignes d’une seule hauteur.
CHARGEURS['onglet-tableau'] = async function tableau(p) {
  const t = await api('tableau');
  const max = Math.max(1, ...t.visites.jours.map((j) => j.visites));
  const barres = elt('div', { class: 'histogramme', 'aria-hidden': 'true' },
    ...t.visites.jours.map((j) => elt('span', { style: `height:${Math.max(2, Math.round((j.visites / max) * 100))}%`, title: `${j.jour} : ${j.visites}` })));
  const aFaire = [
    t.signalements.recus ? [`${t.signalements.recus} signalement${t.signalements.recus > 1 ? 's' : ''} à prendre en charge`, 'signalements'] : null,
    t.signalements.attente_7j ? [`${t.signalements.attente_7j} en attente depuis plus de 7 jours`, 'signalements'] : null,
    t.idees.sans_statut ? [`${t.idees.sans_statut} idée${t.idees.sans_statut > 1 ? 's' : ''} sans réponse`, 'idees'] : null,
    t.mel.a_relire ? [`${t.mel.a_relire} question${t.mel.a_relire > 1 ? 's' : ''} à MEL à relire`, 'mel'] : null,
  ].filter(Boolean);
  const autres = t.signalements.autres_communes;
  // Même présentation que l’intercommunalité (porteur, 19 décembre 2026) :
  // phrase-titre, grandes tuiles illustrées, ce qui attend la mairie juste après.
  const evol = tendance(t.visites.mois, t.visites.precedent);
  remplir(p, elt('h2', { texte: 'Vue générale' }),
    elt('p', { class: 'chapeau' }, elt('strong', { texte: `${pluriel(t.visites.mois, 'visite', 'visites')} ces 30 derniers jours` }),
      ` · ${pluriel(t.visites.aujourdhui, 'visite', 'visites')} aujourd’hui${evol ? ` · ${evol}` : ''}`),
    elt('div', { class: 'tableau-grille' },
      elt('section', { class: 'bloc large' }, elt('h3', { texte: 'L’essentiel du mois' }),
        elt('ul', { class: 'chiffres illustres' },
          tuileChiffre('👀', t.visites.mois, 'visites sur 30 jours', `${nombreFr(t.visites.semaine)} sur 7 jours`),
          tuileChiffre('📲', t.installations, 'installations de l’application', t.population ? `${String(Math.round((t.installations / t.population) * 1000) / 10).replace('.', ',')} pour 100 habitants` : null),
          tuileChiffre('🔔', t.abonnes, 'abonnés aux notifications'),
          tuileChiffre('🚨', t.signalements.mois, 'signalements reçus', autres ? `dont ${nombreFr(autres)} depuis une autre commune` : `${nombreFr(t.signalements.en_cours)} en cours`),
          tuileChiffre('💡', t.idees.total, 'idées déposées', pluriel(t.idees.votes, 'soutien', 'soutiens')),
          tuileChiffre('👩‍💼', t.mel.semaine, 'questions à MEL (7 jours)'),
          tuileChiffre('📣', t.publications.mois, 'actualités publiées')),
        elt('div', { class: 'carte' }, elt('p', { class: 'meta', texte: 'Visites par jour, 30 derniers jours (une visite = un appareil, une fois par jour).' }), barres)),
      bloc('À traiter',
        aFaire.length ? elt('ul', { class: 'lignes' }, ...aFaire.map(([texte, onglet]) => elt('li', { class: 'a-faire' }, elt('span', { class: 'titre', texte }), versOnglet(onglet, 'Ouvrir'))))
          : vide('Rien en attente : tout est traité.')),
      bloc('Écrans les plus ouverts (30 jours)',
        t.ecrans.length ? palmares(t.ecrans.map((e) => ({ nom: ECRANS[e.ecran] ?? e.ecran, n: e.ouvertures })), (l) => l.n, (n) => pluriel(n, 'ouverture', 'ouvertures'))
          : vide('Aucune ouverture d’écran enregistrée pour l’instant.')),
      bloc('Dernières actions de l’équipe',
        t.activite.length ? elt('ul', { class: 'carte journal' }, ...t.activite.map((a) => elt('li', {},
          elt('span', { class: 'nom', texte: ACTIONS[a.action] ?? a.action }),
          elt('span', { class: 'meta', texte: `${date(a.le)}${a.intervention ? ' · intervention de l’intercommunalité' : ''}` }))))
          : vide('Aucune action enregistrée.'))));
};

// ---------------------------------------------------------------------------
// Vue générale de l’intercommunalité et de la plateforme (porteur, 19 décembre
// 2026) : des chiffres qui parlent d’un coup d’œil — grandes tuiles illustrées,
// tendance sur le mois précédent, visites par jour, classement des communes —
// puis le détail commune par commune dans un tableau (qui sert aussi de
// lecture sans graphique). Une seule couleur de barre : la longueur dit tout.
const nombreFr = (n) => new Intl.NumberFormat('fr-FR').format(n);
const pluriel = (n, un, plusieurs) => `${nombreFr(n)} ${n > 1 ? plusieurs : un}`;
function tendance(actuel, precedent) {
  if (!precedent) return actuel ? 'premier mois mesuré' : null;
  const ecart = Math.round(((actuel - precedent) / precedent) * 100);
  return ecart === 0 ? '= stable sur le mois précédent' : `${ecart > 0 ? '▲ +' : '▼ '}${ecart} % sur le mois précédent`;
}
const tuileChiffre = (icone, valeur, libelle, precision) => elt('li', {},
  elt('span', { class: 'icone', 'aria-hidden': 'true', texte: icone }),
  elt('span', { class: 'valeur', texte: nombreFr(valeur) }), elt('span', { class: 'libelle', texte: libelle }),
  precision ? elt('span', { class: 'precision', texte: precision }) : null);
const palmares = (lignes, valeur, unite) => {
  const max = Math.max(1, ...lignes.map(valeur));
  return elt('ol', { class: 'carte palmares' }, ...lignes.map((l) => elt('li', {},
    elt('span', { class: 'nom', texte: l.nom }),
    elt('span', { class: 'jauge', 'aria-hidden': 'true' }, elt('span', { style: `width:${Math.max(2, Math.round((valeur(l) / max) * 100))}%` })),
    elt('span', { class: 'nombre', texte: unite(valeur(l)) }))));
};
const tableauDetail = (legende, entete, lignes) => elt('div', { class: 'defilement' },
  elt('table', { class: 'detail' }, elt('caption', { texte: legende }),
    elt('thead', {}, elt('tr', {}, ...entete.map(([t]) => elt('th', { scope: 'col', texte: t })))),
    elt('tbody', {}, ...lignes.map((l) => elt('tr', {}, ...entete.map(([, f], i) => {
      const v = f(l);
      if (!i) return elt('th', { scope: 'row', texte: v });
      return typeof v === 'number' ? elt('td', { class: 'n', texte: nombreFr(v) }) : elt('td', { texte: v ?? '' });
    }))))));
const pour100 = (l) => (l.population ? Math.round((l.installations / l.population) * 1000) / 10 : null);

function vueGeneraleTerritoire(p, t, { plateforme = false } = {}) {
  const x = t.totaux;
  const max = Math.max(1, ...t.jours.map((j) => j.visites));
  const barres = elt('div', { class: 'histogramme', 'aria-hidden': 'true' },
    ...t.jours.map((j) => elt('span', { style: `height:${Math.max(2, Math.round((j.visites / max) * 100))}%`, title: `${j.jour} : ${j.visites}` })));
  const evol = tendance(x.visites, x.visites_precedent);
  const portee = plateforme ? `${pluriel(t.territoires.length, 'territoire', 'territoires')}, ${pluriel(x.communes, 'commune servie', 'communes servies')}` : pluriel(x.communes, 'commune servie', 'communes servies');
  const equipees = t.communes.filter((c) => pour100(c) !== null).sort((a, b) => pour100(b) - pour100(a));
  const colonnes = [['Commune', (l) => l.nom], ['Visites (30 j)', (l) => l.visites], ['Installations', (l) => l.installations], ['Abonnés', (l) => l.abonnes],
    ['Signalements (30 j)', (l) => l.signalements], ['En attente > 7 j', (l) => l.attente], ['Idées (30 j)', (l) => l.idees], ['Questions à MEL (30 j)', (l) => l.mel], ['Actualités (30 j)', (l) => l.publications]];
  remplir(p, elt('h2', { texte: 'Vue générale' }),
    elt('p', { class: 'chapeau' }, elt('strong', { texte: `${pluriel(x.visites, 'visite', 'visites')} ces 30 derniers jours` }), ` · ${portee}${evol ? ` · ${evol}` : ''}`),
    elt('div', { class: 'tableau-grille' },
      elt('section', { class: 'bloc large' }, elt('h3', { texte: 'L’essentiel du mois' }),
        elt('ul', { class: 'chiffres illustres' },
          tuileChiffre('👀', x.visites, 'visites sur 30 jours', evol),
          tuileChiffre('📲', x.installations, 'installations de l’application', x.population ? `${String(Math.round((x.installations / x.population) * 1000) / 10).replace('.', ',')} pour 100 habitants` : null),
          tuileChiffre('🔔', x.abonnes, 'abonnés aux notifications', `${nombreFr(x.abonnes_territoire)} à l’intercommunalité`),
          tuileChiffre('🚨', x.signalements, 'signalements reçus', x.attente ? `${nombreFr(x.attente)} en attente depuis plus de 7 jours` : 'aucun en attente depuis plus de 7 jours'),
          tuileChiffre('💡', x.idees, 'idées déposées'),
          tuileChiffre('👩‍💼', x.mel, 'questions posées à MEL'),
          tuileChiffre('📣', x.publications, 'actualités publiées par les communes')),
        elt('div', { class: 'carte' }, elt('p', { class: 'meta', texte: 'Visites par jour, toutes communes, 30 derniers jours (une visite = un appareil, une fois par jour).' }), barres)),
      ...(plateforme ? [bloc('Territoires les plus actifs (visites, 30 jours)',
        t.territoires.length ? palmares(t.territoires.slice(0, 10), (l) => l.visites, (n) => pluriel(n, 'visite', 'visites')) : vide('Aucun territoire ouvert.'))] : []),
      bloc('Communes les plus actives (visites, 30 jours)',
        t.communes.length ? palmares(t.communes.slice(0, 10), (l) => l.visites, (n) => pluriel(n, 'visite', 'visites')) : vide('Aucune commune servie pour l’instant.')),
      bloc('Communes les mieux équipées (installations pour 100 habitants)',
        equipees.length ? palmares(equipees.slice(0, 10), pour100, (n) => `${String(n).replace('.', ',')} pour 100`) : vide('Population des communes indisponible.')),
      bloc('Écrans les plus ouverts (30 jours)',
        t.ecrans.length ? palmares(t.ecrans.map((e) => ({ nom: ECRANS[e.ecran] ?? e.ecran, n: e.ouvertures })), (l) => l.n, (n) => pluriel(n, 'ouverture', 'ouvertures'))
          : vide('Aucune ouverture d’écran enregistrée pour l’instant.')),
      ...(plateforme ? [elt('section', { class: 'bloc large' }, elt('h3', { texte: 'Territoire par territoire' }),
        tableauDetail('Chiffres des 30 derniers jours, par territoire', [['Territoire', (l) => l.nom], ['Communes', (l) => l.communes], ...colonnes.slice(1)], t.territoires))] : []),
      elt('section', { class: 'bloc large' }, elt('h3', { texte: 'Commune par commune' }),
        t.communes.length ? tableauDetail('Chiffres des 30 derniers jours, par commune', plateforme ? [colonnes[0], ['Territoire', (l) => l.territoire], ...colonnes.slice(1)] : colonnes, t.communes)
          : vide('Aucune commune servie pour l’instant.'))));
}

CHARGEURS['onglet-territoire-tableau'] = async function tableauTerritoire(p) { vueGeneraleTerritoire(p, await api('territoire/tableau')); };
CHARGEURS['onglet-plateforme-tableau'] = async function tableauPlateforme(p) { vueGeneraleTerritoire(p, await api('plateforme/tableau'), { plateforme: true }); };

// ---------------------------------------------------------------------------
// Commune — Boîte à idées (décision 0040), comme MAT : statut, réponse publique, masquage.
const STATUTS_IDEE = [['', 'Sans statut'], ['etude', 'En cours d’étude'], ['retenue', 'Retenue'], ['non_retenue', 'Non retenue']];
const LIB_IDEE = Object.fromEntries(STATUTS_IDEE);
const CATEGORIES_IDEE = { voirie: 'Voirie', environnement: 'Environnement', animations: 'Animations', services: 'Services', enfance: 'Enfance', application: 'L’application', autre: 'Autre' };

CHARGEURS['onglet-idees'] = async function idees(p) {
  const { idees } = await api('idees');
  const st = etat('idees-etat');
  const ul = elt('ul', { class: 'lignes' });
  for (const i of idees) {
    const id = i.id.slice(0, 8);
    const form = elt('form', { novalidate: true },
      champ(`idee-statut-${id}`, 'Statut', choixListe(`idee-statut-${id}`, STATUTS_IDEE, i.statut ?? '')),
      champ(`idee-commentaire-${id}`, 'Réponse de la mairie (publique)', zoneTexte(`idee-commentaire-${id}`, { rows: 3, maxlength: 1000 })),
      interrupteur(`idee-masquee-${id}`, 'Masquer dans l’application', i.masquee),
      elt('button', { type: 'submit' }, 'Enregistrer'));
    form.querySelector('textarea').value = i.commentaire ?? '';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = (k) => document.getElementById(`idee-${k}-${id}`);
      agir(st, 'Idée mise à jour.', () => api(`idees/${i.id}`, 'PUT', { statut: v('statut').value || null, commentaire: v('commentaire').value, masquee: v('masquee').checked }),
        () => recharger(p));
    });
    ul.append(elt('li', { 'data-id': i.id },
      elt('span', { class: 'titre', texte: i.texte }),
      elt('span', { class: 'meta' }, `${CATEGORIES_IDEE[i.categorie] ?? i.categorie} · ${date(i.cree_le)} · 👍 ${i.votes} `,
        elt('span', { class: `badge${i.statut === 'non_retenue' ? ' rouge' : i.statut ? '' : ' orange'}`, texte: LIB_IDEE[i.statut ?? ''] }),
        i.masquee ? elt('span', { class: 'badge rouge', texte: 'masquée' }) : null),
      elt('details', {}, elt('summary', { texte: 'Répondre ou changer le statut' }), form)));
  }
  remplir(p, elt('h2', { texte: 'Boîte à idées' }), st,
    elt('p', { class: 'aide', texte: 'Les idées sont publiées tout de suite dans l’application. Donnez-leur un statut et une réponse ; masquez celles qui ne respectent pas la charte (elles restent ici).' }),
    quiEstPrevenu(), idees.length ? ul : vide('Aucune idée déposée pour l’instant.'));
};

// ---------------------------------------------------------------------------
// Commune — Notifications (décision 0090) : qui reçoit un e-mail pour les
// signalements et les idées, et à quel rythme. La mairie est toujours là : elle
// reçoit ce que personne d’autre ne reçoit.
const RYTHMES = [['immediat', 'À chaque envoi'], ['quotidien', 'Un résumé par jour, s’il y a du nouveau'], ['aucun', 'Aucun e-mail']];
CHARGEURS['onglet-notifications'] = async function notifications(p) {
  const d = await api('notifications');
  const st = etat('notifications-etat');
  let n = 0;
  const cases = (titre, options, coches, nom) => elt('fieldset', { class: 'cibles' }, elt('legend', { texte: titre }),
    ...options.map(([v, l]) => elt('label', { class: 'option' }, elt('input', { type: 'checkbox', name: nom, value: v, checked: coches.includes(v) }), elt('span', { texte: l }))));
  // Un rythme « Aucun e-mail » n’a rien à cibler : ses cases disparaissent.
  const accorder = (s, c) => { const maj = () => { c.hidden = s.value === 'aucun'; }; s.addEventListener('change', maj); maj(); };
  const ligne = (x) => {
    const i = n++;
    const sig = choixListe(`notif-sig-${i}`, RYTHMES, x.signalements);
    const ide = choixListe(`notif-idees-${i}`, RYTHMES, x.idees);
    const cats = cases('Catégories de signalement', d.categories.map((c) => [c.id, c.actif ? c.libelle : `${c.libelle} (non proposée)`]), x.categories, `notif-cat-${i}`);
    const themes = cases('Thèmes d’idées', d.themes.map((t) => [t.code, t.libelle]), x.themes, `notif-theme-${i}`);
    accorder(sig, cats); accorder(ide, themes);
    const f = elt('fieldset', { class: 'destinataire' }, elt('legend', { texte: x.email || 'Nouveau destinataire' }),
      champ(`notif-email-${i}`, 'Adresse e-mail', entree(`notif-email-${i}`, { type: 'email', maxlength: 320, value: x.email, autocomplete: 'off', required: true })),
      champ(`notif-sig-${i}`, 'Signalements', sig), cats, champ(`notif-idees-${i}`, 'Idées', ide), themes,
      bouton('Retirer ce destinataire', () => { f.remove(); form.dispatchEvent(new Event('change')); ajout.focus(); }, { class: 'secondaire danger', 'aria-label': `Retirer ${x.email || 'ce destinataire'}` }));
    f.lire = () => ({ email: f.querySelector('input[type="email"]').value.trim(), signalements: sig.value, idees: ide.value,
      categories: [...cats.querySelectorAll('input:checked')].map((c) => c.value), themes: [...themes.querySelectorAll('input:checked')].map((c) => c.value) });
    return f;
  };
  const zone = elt('div', {}, ...d.destinataires.map(ligne));
  const mSig = choixListe('notif-mairie-sig', RYTHMES, d.mairie.signalements);
  const mIdees = choixListe('notif-mairie-idees', RYTHMES, d.mairie.idees);
  // Nouveau destinataire : tout coché, la mairie décoche ce qui ne le regarde pas.
  const ajout = bouton('Ajouter un destinataire', () => {
    zone.append(ligne({ email: '', signalements: 'immediat', idees: 'quotidien', categories: d.categories.map((c) => c.id), themes: d.themes.map((t) => t.code) }));
    form.dispatchEvent(new Event('change'));
    zone.lastChild.querySelector('input').focus();
  }, { class: 'secondaire' });
  const form = elt('form', { id: 'notifications', novalidate: true },
    elt('fieldset', {}, elt('legend', { texte: 'Mairie' }),
      d.mairie.email ? elt('p', { class: 'aide', texte: `${d.mairie.email} reçoit ce que personne d’autre ne reçoit.` })
        : elt('div', { class: 'encart' }, elt('p', { texte: 'L’adresse e-mail de la mairie n’est pas renseignée : ce qui n’a pas de destinataire ne prévient personne.' }), versOnglet('mairie', 'Ouvrir la fiche mairie')),
      champ('notif-mairie-sig', 'Signalements', mSig), champ('notif-mairie-idees', 'Idées', mIdees)),
    elt('h3', { texte: 'Autres destinataires' }),
    elt('p', { class: 'aide', texte: 'Un élu, un agent technique… Il n’a pas besoin de compte.' }),
    zone, ajout, elt('div', {}, elt('button', { type: 'submit' }, 'Enregistrer les notifications')));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    agir(st, 'Notifications enregistrées.', () => api('notifications', 'PUT', {
      mairie: { signalements: mSig.value, idees: mIdees.value }, destinataires: [...zone.children].map((f) => f.lire()),
    }), () => recharger(p));
  });
  remplir(p, elt('h2', { texte: 'Notifications' }), st,
    elt('p', { class: 'aide', texte: 'Qui reçoit un e-mail quand un habitant signale un problème ou dépose une idée. Le résumé part le matin, avec ce qui est arrivé la veille.' }), form);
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
  const prefs = await api('preferences');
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
    champ('fiche-site', 'Site internet de la mairie (sa page « associations » alimente l’annuaire)', entree('fiche-site', { type: 'url', maxlength: 500, value: c.site_internet?.valeur ?? '' }), provenance('site_internet')),
    elt('h3', { texte: 'Horaires d’ouverture' }), elt('p', { class: 'aide', texte: provenance('horaires') }), horaires,
    elt('button', { type: 'submit' }, 'Enregistrer la fiche'));
  form.querySelector('#fiche-adresse').value = c.adresse_mairie.valeur ?? '';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (id) => document.getElementById(id).value.trim() || null;
    agir(st, 'Fiche enregistrée : elle s’affiche sur l’accueil.', () => api('fiche', 'PUT', {
      adresse_mairie: v('fiche-adresse'), telephone: v('fiche-telephone'), email: v('fiche-email'), site_internet: v('fiche-site'), horaires: lireHoraires(horaires),
    }), () => recharger(p));
  });
  const aVerifier = Object.entries(c).filter(([, x]) => x.etat === 'a_verifier').map(([k]) => k);
  remplir(p, elt('h2', { texte: 'Fiche de la mairie' }), st,
    elt('p', { class: 'aide', texte: 'Ces informations s’affichent dans la carte « Mairie » de l’accueil. Un champ vide reste « indisponible » : rien n’est inventé.' }),
    aVerifier.length ? elt('div', { class: 'encart' },
      elt('p', { texte: `À vérifier (préremplis depuis les sources publiques) : ${aVerifier.map((k) => LIBELLES_FICHE[k] ?? k).join(', ')}.` }),
      bouton('Je confirme ces informations', () => agir(st, 'Informations confirmées.', () => api('fiche/valider', 'POST', { champs: aVerifier }), () => recharger(p)))) : null,
    form, dechetterieDefaut(prefs, st), stationsEau(prefs, st));
};

// Déchetterie par défaut (décision 0047) : en tête de l’écran Déchets et de la
// carte de l’accueil ; l’habitant peut en choisir une autre sur son téléphone.
function dechetterieDefaut(prefs, st) {
  const choix = choixListe('pref-dechetterie', [['', 'La plus proche de la mairie'], ...prefs.dechetteries.map((d) => [d.id, d.nom])], prefs.dechetterie_defaut ?? '');
  choix.addEventListener('change', () => agir(st, 'Déchetterie par défaut enregistrée.', () => api('preferences', 'PUT', { dechetterie_defaut: choix.value || null })));
  return elt('div', { class: 'carte' }, elt('h3', { texte: 'Déchetterie par défaut' }),
    prefs.dechetteries.length
      ? champ('pref-dechetterie', 'Déchetterie proposée aux habitants', choix, 'Affichée en premier dans l’écran Déchets et sur l’accueil. Chaque habitant peut en choisir une autre.')
      : vide('Aucune déchetterie renseignée par l’intercommunalité.'));
}

// Stations de la carte « 💧 Eau » (décision 0069) : la plus proche de la
// mairie avec des relevés récents par défaut ; la mairie corrige (un ruisseau
// peut passer avant la rivière) ou masque la ligne. La liste se charge à part :
// Hub’Eau lent ne retarde pas l’onglet.
function stationsEau(prefs, st) {
  const corps = elt('div', {}, elt('p', { class: 'aide', texte: 'Recherche des stations proches de la mairie…' }));
  const carte = elt('div', { class: 'carte' }, elt('h3', { texte: 'Cours d’eau et nappe (carte « Eau » de la météo)' }), corps);
  const options = (liste, auto, choisi, libelle) => {
    const autoNom = auto ? (liste ?? []).find((s) => s.code === auto) : null;
    const o = [['', `Automatique : la plus proche avec des relevés récents${autoNom ? ` (actuellement ${libelle(autoNom)})` : ''}`],
      ...(liste ?? []).map((s) => [s.code, `${libelle(s)} — ${String(s.distance_km).replace('.', ',')} km`]),
      ['aucune', 'Ne pas afficher cette ligne']];
    if (choisi && !o.some(([v]) => v === choisi)) o.splice(1, 0, [choisi, `Station ${choisi} (choisie)`]);
    return o;
  };
  const brancher = (s, champBdd, message) => s.addEventListener('change',
    () => agir(st, message, () => api('preferences', 'PUT', { [champBdd]: s.value || null })));
  api('stations-eau').catch(() => ({ hydro: null, nappe: null, auto: {} })).then((r) => {
    const h = choixListe('pref-station-hydro', options(r.hydro, r.auto?.hydro, prefs.station_hydro, (s) => s.nom), prefs.station_hydro ?? '');
    const n = choixListe('pref-station-nappe', options(r.nappe, r.auto?.nappe, prefs.station_nappe, (s) => `${s.commune ?? 'Piézomètre'} (${s.code})`), prefs.station_nappe ?? '');
    corps.replaceChildren(
      elt('p', { class: 'aide', texte: 'Hauteur d’eau et niveau de nappe affichés aux habitants (données Hub’Eau). Par défaut, la station la plus proche de la mairie qui a des relevés récents : si ce n’est pas la bonne rivière, choisissez-en une autre.' }),
      r.hydro === null && r.nappe === null ? elt('p', { class: 'aide', texte: 'Stations proches indisponibles pour l’instant : le choix automatique reste appliqué.' }) : null,
      champ('pref-station-hydro', 'Cours d’eau (station de mesure)', h),
      champ('pref-station-nappe', 'Nappe (piézomètre)', n));
    brancher(h, 'station_hydro', 'Station du cours d’eau enregistrée.');
    brancher(n, 'station_nappe', 'Piézomètre enregistré.');
  });
  return carte;
}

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
  // Logo de la commune (décision 0041) : affiché dans l’entête de l’application.
  let logo = identite?.logo_media ?? null;
  let icone = identite?.icone_media ?? null;
  const apercu = elt('div', { class: 'logo-apercu' });
  const montrerLogo = async () => {
    if (!logo) { apercu.replaceChildren(elt('p', { class: 'meta', texte: 'Aucun logo : l’entête affiche le nom de l’application.' })); return; }
    try { const { url } = await api(`fichiers/${logo}/url`); apercu.replaceChildren(elt('img', { src: url, alt: 'Logo actuel' })); } catch { apercu.replaceChildren(elt('p', { class: 'meta', texte: 'Logo enregistré (aperçu indisponible).' })); }
  };
  // Photo de fond de la version ordinateur (décision 0074) : le bandeau d’accueil
  // au-delà de 1024 px, comme la photo du village dans MAT. Décorative (alt vide).
  let photo = identite?.photo_media ?? null;
  const apercuPhoto = elt('div', { class: 'logo-apercu photo-apercu' });
  const montrerPhoto = async () => {
    if (!photo) { apercuPhoto.replaceChildren(elt('p', { class: 'meta', texte: 'Aucune photo : le bandeau prend la couleur de la commune.' })); return; }
    try { const { url } = await api(`fichiers/${photo}/url`); apercuPhoto.replaceChildren(elt('img', { src: url, alt: 'Photo de fond actuelle' })); } catch { apercuPhoto.replaceChildren(elt('p', { class: 'meta', texte: 'Photo enregistrée (aperçu indisponible).' })); }
  };
  const fichierPhoto = elt('input', { id: 'id-photo', name: 'id-photo', type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const retirerPhoto = bouton('Retirer la photo', () => { photo = null; fichierPhoto.value = ''; montrerPhoto(); ident.dispatchEvent(new Event('change')); }, { class: 'secondaire danger' });
  const fichierLogo = elt('input', { id: 'id-logo', name: 'id-logo', type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const retirer = bouton('Retirer le logo', () => { logo = null; icone = null; montrerLogo(); ident.dispatchEvent(new Event('change')); }, { class: 'secondaire danger' });
  const ident = elt('form', { id: 'identite', novalidate: true },
    champ('id-nom', 'Nom de l’application', entree('id-nom', { maxlength: 60, value: identite?.nom_app ?? '' })),
    champ('id-court', 'Nom court (écran d’accueil du téléphone, 12 caractères)', entree('id-court', { maxlength: 12, value: identite?.nom_court ?? '' })),
    couleurs,
    elt('fieldset', {}, elt('legend', { texte: 'Logo de la commune' }), apercu,
      champ('id-logo', 'Envoyer un logo (PNG, JPEG ou WebP)', fichierLogo, 'Fond transparent de préférence ; il est réduit dans le navigateur avant l’envoi. Il sert aussi d’icône quand un habitant installe l’application sur son téléphone.'),
      logo && !icone ? elt('p', { class: 'aide', texte: 'Renvoyez le logo pour créer l’icône d’installation : en attendant, le téléphone affiche l’icône générique.' }) : null,
      retirer),
    elt('fieldset', {}, elt('legend', { texte: 'Photo de fond (version ordinateur)' }), apercuPhoto,
      champ('id-photo', 'Envoyer une photo de la commune (PNG, JPEG ou WebP)', fichierPhoto, 'Affichée derrière « Bienvenue à … » quand l’application est ouverte sur un ordinateur. Une photo en largeur (paysage), d’au moins 1 600 px : le bourg, l’église, la mairie… Un voile sombre est posé sur sa moitié gauche pour que le texte reste lisible quelle que soit la photo. Elle est réduite dans le navigateur avant l’envoi.'),
      retirerPhoto),
    elt('button', { type: 'submit' }, 'Enregistrer l’identité'));
  ident.addEventListener('submit', (e) => {
    e.preventDefault();
    const palette = ident.querySelector('input[name="palette"]:checked')?.value;
    agir(st, 'Identité enregistrée.', async () => {
      if (fichierLogo.files[0]) {
        st.textContent = 'Envoi du logo…';
        const { envoyerPhoto, envoyerFichier, iconeDepuis } = await import('./compression.js');
        const nom = document.getElementById('id-nom').value || 'la commune';
        logo = (await envoyerPhoto('', fichierLogo.files[0], 'identite', `Logo de ${nom}`)).id;
        // Icône d’installation tirée du même logo (décision 0048).
        icone = (await envoyerFichier('', await iconeDepuis(fichierLogo.files[0]), 'identite', `Icône de ${nom}`)).id;
      }
      if (fichierPhoto.files[0]) {
        st.textContent = 'Envoi de la photo…';
        const { envoyerPhoto } = await import('./compression.js');
        photo = (await envoyerPhoto('', fichierPhoto.files[0], 'identite', null, { maxCote: 2400, maxOctets: 1_500_000 })).id;
      }
      return api('identite', 'PUT', {
        nom_app: document.getElementById('id-nom').value, nom_court: document.getElementById('id-court').value, palette,
        logo_media: logo, photo_media: photo, icone_media: icone,
      });
    }, () => recharger(p));
  });

  // Tuiles de l’accueil, rangées par catégorie comme chez l’habitant (décision
  // 0087) : une catégorie se déplace en bloc, une tuile dans sa catégorie
  // seulement ; un lien externe change de catégorie par sa liste.
  const rang = (code) => g.categories.findIndex((c) => c.code === code);
  const nomCategorie = (code) => g.categories[rang(code)]?.libelle ?? code;
  const optionsCategories = g.categories.map((c) => [c.code, c.libelle]);
  const categories = [];
  // Une catégorie encore absente se place après celle qui la précède d’ordinaire.
  const categorie = (code) => {
    let c = categories.find((x) => x.code === code);
    if (!c) {
      c = { code, tuiles: [] };
      let apres = -1;
      categories.forEach((x, i) => { if (rang(x.code) < rang(code) && (apres < 0 || rang(x.code) > rang(categories[apres].code))) apres = i; });
      categories.splice(apres + 1, 0, c);
    }
    return c;
  };
  for (const t of g.tuiles) {
    // Au chargement, l’ordre enregistré fait foi : première tuile, première catégorie.
    if (!categories.some((c) => c.code === t.rubrique)) categories.push({ code: t.rubrique, tuiles: [] });
    categorie(t.rubrique).tuiles.push({ ...t });
  }
  const zoneTuiles = elt('div', { class: 'categories' });
  const enregistrer = bouton('Enregistrer l’accueil', () => agir(st, 'Accueil enregistré.', () => api('accueil', 'PUT', {
    tuiles: categories.flatMap((c) => c.tuiles.map((t) => (t.module ? { module: t.module, visible: t.visible }
      : { libelle: t.libelle, url: t.url, icone: t.image_media ? null : t.icone ?? null, image_media: t.image_media ?? null, rubrique: c.code, visible: t.visible }))),
  }), () => recharger(p)), { disabled: true });
  // Grisé tant que rien n’a changé (comme les formulaires, décision 0039).
  const modifie = () => { enregistrer.disabled = false; };
  // Après un geste : ce qui a bougé est surligné, sa nouvelle place est dite, et
  // le focus reste sur le même bouton (l’autre sens si l’on est arrivé au bout).
  const apresGeste = (objet, message, sens) => {
    modifie();
    dessiner(objet);
    const bloc = zoneTuiles.querySelector('.deplacee');
    const cible = (sens ? [sens, -sens].map((d) => bloc?.querySelector(`button[data-sens="${d}"]:not([disabled])`)).find(Boolean) : null) ?? bloc?.querySelector('select') ?? bloc?.querySelector('button, input');
    cible?.focus();
    bloc?.scrollIntoView({ block: 'nearest' });
    st.textContent = message;
    effacerPlusTard(st, message);
  };
  const fleches = (liste, i, nom, message, textes) => [-1, 1].map((d) => bouton(textes[d], () => {
    const objet = liste[i];
    [liste[i], liste[i + d]] = [liste[i + d], liste[i]];
    apresGeste(objet, message(i + d + 1), d);
  }, { disabled: !liste[i + d], 'data-sens': d, 'aria-label': `${d < 0 ? 'Monter' : 'Descendre'} ${nom}` }));
  const retirerTuile = (c, i) => {
    const [t] = c.tuiles.splice(i, 1);
    if (!c.tuiles.length) categories.splice(categories.indexOf(c), 1);
    return t;
  };
  const dessiner = (deplacee) => {
    zoneTuiles.replaceChildren(...categories.map((c, ci) => {
      const nom = nomCategorie(c.code);
      const note = elt('p', { class: 'meta', texte: 'Aucune tuile affichée : l’habitant ne voit pas cette catégorie.' });
      const noter = () => { note.hidden = c.tuiles.some((t) => t.visible); };
      noter();
      return elt('section', { class: `categorie${c === deplacee ? ' deplacee' : ''}`, 'aria-labelledby': `categorie-${c.code}` },
        elt('div', { class: 'categorie-tete' }, elt('h4', { id: `categorie-${c.code}`, texte: nom }),
          elt('div', { class: 'actions' }, ...fleches(categories, ci, `la catégorie « ${nom} »`,
            (n) => `Catégorie « ${nom} » : place ${n} sur ${categories.length}.`, { '-1': 'Monter', 1: 'Descendre' }))),
        note,
        elt('ol', { class: 'tuiles' }, ...c.tuiles.map((t, i) => {
          const id = `tuile-${c.code}-${i}`;
          const coche = elt('input', { id, type: 'checkbox', role: 'switch', checked: t.visible });
          coche.addEventListener('change', () => { t.visible = coche.checked; noter(); modifie(); });
          const choix = t.url ? choixListe(`${id}-categorie`, optionsCategories, c.code) : null;
          choix?.addEventListener('change', () => {
            const vers = choix.value;
            retirerTuile(c, i);
            categorie(vers).tuiles.push(t);
            apresGeste(t, `« ${t.libelle} » est maintenant dans « ${nomCategorie(vers)} ».`);
          });
          return elt('li', { class: t === deplacee ? 'deplacee' : null },
            elt('div', { class: 'tuile-ligne' },
              elt('label', { class: 'option', for: id }, coche, elt('span', { texte: `${t.image_media ? '🖼️' : t.icone ?? ''} ${t.libelle}`.trim() })),
              ...fleches(c.tuiles, i, `« ${t.libelle} »`, (n) => `« ${t.libelle} » : place ${n} sur ${c.tuiles.length} dans « ${nom} ».`, { '-1': '↑', 1: '↓' })),
            // Se retirent : les liens, et une tuile facultative posée auparavant.
            t.url || !t.par_defaut ? elt('div', { class: 'tuile-lien' },
              choix ? elt('label', { for: `${id}-categorie`, texte: 'Catégorie du lien' }) : null, choix,
              bouton('Retirer', () => { retirerTuile(c, i); modifie(); dessiner(); }, { class: 'danger', 'aria-label': `Retirer « ${t.libelle} »` })) : null);
        })));
    }));
  };
  dessiner();

  // Lien externe : libellé, adresse, pictogramme de la liste ou logo envoyé.
  const pictos = elt('fieldset', { class: 'pictos' }, elt('legend', { texte: 'Pictogramme' }));
  g.icones_liens.forEach((ic, i) => pictos.append(elt('label', { class: 'option' },
    elt('input', { type: 'radio', name: 'lien-icone', value: ic, checked: i === 0 }), elt('span', { class: 'picto', texte: ic, 'aria-hidden': 'true' }),
    elt('span', { class: 'visually-hidden', texte: `Pictogramme ${i + 1}` }))));
  const lienLogo = elt('input', { id: 'lien-logo', name: 'lien-logo', type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const lien = elt('form', { id: 'ajout-lien', novalidate: true },
    elt('h3', { texte: 'Ajouter un lien externe' }),
    elt('p', { class: 'aide', texte: 'Site de l’école, page Facebook, réservation… Il s’ouvre dans une nouvelle fenêtre.' }),
    champ('lien-libelle', 'Libellé de la tuile (40 caractères)', entree('lien-libelle', { maxlength: 40 })),
    champ('lien-url', 'Adresse (https)', entree('lien-url', { type: 'url', maxlength: 500, placeholder: 'https://' })),
    champ('lien-categorie', 'Catégorie', choixListe('lien-categorie', optionsCategories, 'utiles'), 'Le titre sous lequel la tuile s’affiche sur l’accueil.'),
    pictos,
    champ('lien-logo', 'Ou un logo (remplace le pictogramme)', lienLogo),
    elt('button', { type: 'submit' }, 'Ajouter le lien'));
  lien.addEventListener('submit', (e) => {
    e.preventDefault();
    const libelle = document.getElementById('lien-libelle').value.trim();
    const url = document.getElementById('lien-url').value.trim();
    if (!libelle || !/^https:\/\/\S+$/.test(url)) { st.textContent = 'Indiquez un libellé et une adresse commençant par https://.'; return; }
    agir(st, 'Lien ajouté : enregistrez l’accueil pour le publier.', async () => {
      let image = null;
      if (lienLogo.files[0]) {
        st.textContent = 'Envoi du logo…';
        const { envoyerPhoto } = await import('./compression.js');
        image = (await envoyerPhoto('', lienLogo.files[0], 'identite', null)).id;
      }
      const t = { module: null, libelle, url, icone: lien.querySelector('input[name="lien-icone"]:checked')?.value ?? null, image_media: image, visible: true };
      categorie(document.getElementById('lien-categorie').value).tuiles.push(t);
      lien.reset(); modifie(); dessiner(t);
    });
  });

  remplir(p, elt('h2', { texte: 'Apparence' }), st, ident,
    elt('h3', { texte: 'Tuiles de l’accueil' }),
    elt('p', { class: 'aide', texte: 'Même ordre que sur l’accueil de l’habitant. « Monter » et « Descendre » déplacent toute une catégorie ; les flèches ↑ ↓ changent l’ordre des tuiles dans leur catégorie. Décochez une tuile pour la masquer.' }), zoneTuiles,
    enregistrer, lien);
  await Promise.all([montrerLogo(), montrerPhoto()]);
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
  const { entrees, categories } = await api('mel/faq');
  categoriesMel = categories ?? [];
  const miennes = entrees.filter((e) => e.niveau === 'commune');
  const communes = entrees.length - miennes.length;
  const faq = elt('ul', { class: 'lignes' });
  for (const e of miennes) faq.append(ligneFaq(p, st, e));
  const ajout = formulaireFaq('faq-nouvelle', {}, 'Ajouter à la FAQ', (v) => agir(st, 'Question ajoutée : MEL y répond dès maintenant.', () => api('mel/faq', 'POST', v), () => recharger(p)));
  remplir(p, elt('h2', { texte: 'MEL, l’assistante' }),
    elt('p', { class: 'aide', texte: 'MEL répond d’abord avec la FAQ de la commune (sans IA), puis avec l’arbre des démarches, et seulement ensuite avec l’IA (Mistral), à partir de la fiche de la mairie et de cette FAQ. Plus la FAQ est complète, moins MEL a besoin de l’IA.' }),
    st,
    elt('h3', { texte: `Questions à relire (${ouvertes.length})` }), ouvertes.length ? ul : vide('Aucune question à relire.'),
    elt('h3', { texte: `FAQ de la commune (${miennes.length})` }),
    miennes.length ? faq : vide('Aucune question propre à la commune pour l’instant.'),
    communes ? elt('p', { class: 'aide', texte: `${communes} autres réponses viennent du territoire ou de la plateforme (démarches nationales) : elles s’appliquent sans rien faire.` }) : null,
    ajout,
    zoneLecture(p, st));
};

// Une entrée de la FAQ : question, réponse, catégorie ; modifiable ou retirée (désactivée).
// Catégories de MEL (décision 0065) : liste fermée, lue sur l’API, jamais recopiée ici.
let categoriesMel = [];
function formulaireFaq(id, e, libelle, envoyer, libre = false) {
  const options = [['', 'Aucune : MEL répond, sans la ranger'], ...categoriesMel.map((c) => [c.id, `${c.icone} ${c.libelle}`])];
  const f = elt('form', { id, novalidate: true, 'data-libre': libre },
    e.question === undefined ? elt('h3', { texte: 'Ajouter une question' }) : null,
    champ(`${id}-q`, 'Question (telle qu’un habitant la poserait)', entree(`${id}-q`, { maxlength: 300, value: e.question ?? '' })),
    champ(`${id}-r`, 'Réponse de MEL', zoneTexte(`${id}-r`, { rows: 4, maxlength: 2000 })),
    categoriesMel.length ? champ(`${id}-c`, 'Catégorie dans MEL', choixListe(`${id}-c`, options, e.categorie ?? ''),
      'Rangée, la question s’affiche dans sa catégorie, que l’habitant parcourt sans rien écrire.') : null,
    e.active === undefined ? null : interrupteur(`${id}-a`, 'Utilisée par MEL', e.active),
    elt('button', { type: 'submit' }, libelle));
  f.querySelector('textarea').value = e.reponse ?? '';
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = { question: document.getElementById(`${id}-q`).value.trim(), reponse: document.getElementById(`${id}-r`).value.trim() };
    if (e.active !== undefined) v.active = document.getElementById(`${id}-a`).checked;
    const c = document.getElementById(`${id}-c`);
    if (c) v.categorie = c.value || null;
    envoyer(v);
  });
  return f;
}
const SOURCES_FAQ = { saisie: 'saisie', correction: 'correction d’une réponse', arrivee: 'saisie à l’arrivée', reprise_mat: 'reprise de MAT', partage: 'partagée par une mairie', service: 'service intercommunal' };
// Partage au territoire (T28) : l’état de la dernière proposition, et le bouton
// pour proposer (sauf si une proposition attend déjà). Validée, la commune peut
// retirer sa copie locale — jamais d’office.
const ETATS_PROPOSITION = { proposee: 'proposée au territoire, en attente', validee: 'validée par l’intercommunalité', refusee: 'refusée par l’intercommunalité' };
function partageFaq(p, st, e, id) {
  const pr = e.proposition;
  const etat = pr ? elt('p', { class: 'aide', texte: `Partage : ${ETATS_PROPOSITION[pr.statut]} (${date(pr.le)})${pr.statut === 'refusee' ? ` — motif : ${pr.motif}` : ''}.` }) : null;
  const retirer = pr?.statut === 'validee' && e.active
    ? elt('p', {}, elt('span', { texte: 'La réponse du territoire s’applique aussi chez vous ; votre réponse locale reste prioritaire tant qu’elle est active. ' }),
      bouton('Retirer ma réponse locale', () => agir(st, 'Réponse locale retirée : celle du territoire répond désormais.',
        () => api(`mel/faq/${e.id}`, 'PUT', { question: e.question, reponse: e.reponse, active: false, categorie: e.categorie ?? null }), () => recharger(p)),
      { class: 'secondaire', 'aria-label': `Retirer ma réponse locale à « ${e.question} »` }))
    : null;
  if (pr?.statut === 'proposee') return [etat];
  const form = elt('form', { novalidate: true, 'data-libre': true },
    champ(`${id}-com`, 'Commentaire pour l’intercommunalité (facultatif)', zoneTexte(`${id}-com`, { rows: 2, maxlength: 500 })),
    elt('button', { type: 'submit' }, 'Proposer au territoire'));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    agir(st, 'Proposée au territoire : l’intercommunalité va la relire.',
      () => api(`mel/faq/${e.id}/proposer`, 'POST', { commentaire: document.getElementById(`${id}-com`).value.trim() }), () => recharger(p));
  });
  return [etat, retirer, elt('details', {}, elt('summary', { texte: 'Proposer au territoire' }),
    elt('p', { class: 'aide', texte: 'Validée par l’intercommunalité, cette réponse servira dans toutes les communes qui n’ont pas la leur. Votre réponse locale reste active pendant ce temps.' }), form)];
}
function ligneFaq(p, st, e) {
  const id = `faq-${e.id.slice(0, 8)}`;
  return elt('li', {},
    elt('span', { class: 'titre', texte: e.question }),
    elt('span', { class: 'meta' }, `${SOURCES_FAQ[e.source] ?? e.source} · ${date(e.maj_le)} `, e.active ? null : elt('span', { class: 'badge rouge', texte: 'retirée' })),
    elt('p', { texte: e.reponse }),
    ...partageFaq(p, st, e, id),
    elt('details', {}, elt('summary', { texte: 'Modifier ou retirer' }),
      formulaireFaq(id, e, 'Enregistrer', (v) => agir(st, 'FAQ mise à jour.', () => api(`mel/faq/${e.id}`, 'PUT', v), () => recharger(p)))));
}

// ---------------------------------------------------------------------------
// Territoire — MEL (T28, décision 0057) : propositions des mairies, entrées du
// territoire, suggestions. Aucune question d’habitant n’est visible ici.
CHARGEURS['onglet-territoire-mel'] = async function melTerritoire(p) {
  const d = await api('territoire/mel');
  categoriesMel = d.categories ?? [];
  const st = etat('territoire-mel-etat');
  const attente = d.propositions.filter((x) => x.statut === 'proposee');
  const traitees = d.propositions.filter((x) => x.statut !== 'proposee');
  const ulP = elt('ul', { class: 'lignes' });
  for (const x of attente) {
    const id = `prop-${x.id.slice(0, 8)}`;
    const valider = formulaireFaq(`${id}-v`, { question: x.question, reponse: x.reponse, categorie: x.categorie }, 'Valider pour le territoire',
      (v) => agir(st, 'Validée : la réponse sert dans toutes les communes sans réponse propre.', () => api(`territoire/mel/propositions/${x.id}/valider`, 'POST', v), () => recharger(p)), true);
    const refus = elt('form', { novalidate: true, 'data-libre': true },
      champ(`${id}-motif`, 'Motif du refus (transmis à la mairie)', zoneTexte(`${id}-motif`, { rows: 2, maxlength: 500 })),
      elt('button', { type: 'submit' }, 'Refuser'));
    refus.addEventListener('submit', (ev) => {
      ev.preventDefault();
      agir(st, 'Proposition refusée.', () => api(`territoire/mel/propositions/${x.id}/refuser`, 'POST', { motif: document.getElementById(`${id}-motif`).value.trim() }), () => recharger(p));
    });
    ulP.append(elt('li', {},
      elt('span', { class: 'titre', texte: x.question }),
      elt('span', { class: 'meta', texte: `Proposée par ${x.commune} · ${date(x.cree_le)}` }),
      elt('p', { texte: x.reponse }),
      x.commentaire ? elt('p', { class: 'aide', texte: `Commentaire de la mairie : ${x.commentaire}` }) : null,
      elt('p', { class: 'aide', texte: x.communes_avec_reponse.length
        ? `Ont déjà leur propre réponse (elle restera prioritaire chez elles) : ${x.communes_avec_reponse.join(', ')}.`
        : 'Aucune autre commune n’a sa propre réponse à cette question.' }),
      elt('details', {}, elt('summary', { texte: 'Relire et valider' }),
        elt('p', { class: 'aide', texte: 'Retirez ce qui est propre à la commune ; écrivez {commune} pour le nom de la commune de l’habitant.' }), valider),
      elt('details', {}, elt('summary', { texte: 'Refuser' }), refus)));
  }
  const ulE = elt('ul', { class: 'lignes' });
  for (const e of d.entrees) {
    const id = `ft-${e.id.slice(0, 8)}`;
    ulE.append(elt('li', {},
      elt('span', { class: 'titre', texte: e.question }),
      elt('span', { class: 'meta' }, `${e.service ? 'fiche d’un service intercommunal' : (e.modele ? 'modèle' : (SOURCES_FAQ[e.source] ?? e.source))} · ${date(e.maj_le)} `, e.active ? null : elt('span', { class: 'badge rouge', texte: 'retirée' })),
      elt('p', { texte: e.reponse }),
      e.service ? elt('p', { class: 'aide', texte: 'Elle suit la fiche du service (onglet Services).' })
        : elt('details', {}, elt('summary', { texte: 'Modifier ou retirer' }),
          formulaireFaq(id, e, 'Enregistrer', (v) => agir(st, 'FAQ du territoire mise à jour.', () => api(`territoire/mel/faq/${e.id}`, 'PUT', v), () => recharger(p))))));
  }
  // Modèles (décision 0060) : règles du département ou de l’intercommunalité, reprises de MAT.
  const ulM = elt('ul', { class: 'lignes' }, ...d.modeles.map((m) => {
    const bouton = elt('button', { type: 'button' }, `Ajouter « ${m.question} »`);
    bouton.addEventListener('click', () => agir(st, 'Ajouté : MEL l’utilise dans toutes les communes sans réponse propre. Vous pouvez le modifier ci-dessus.',
      () => api(`territoire/mel/modeles/${m.id}`, 'POST', {}), () => recharger(p)));
    return elt('li', {},
      elt('span', { class: 'titre', texte: m.question }),
      elt('span', { class: 'meta', texte: m.origine }),
      elt('p', { texte: m.reponse }),
      m.ajoute ? elt('p', { class: 'aide', texte: 'Déjà dans la FAQ du territoire.' }) : bouton);
  }));
  const ajout = formulaireFaq('ft-nouvelle', {}, 'Ajouter à la FAQ du territoire',
    (v) => agir(st, 'Ajoutée : MEL l’utilise dans toutes les communes sans réponse propre.', () => api('territoire/mel/faq', 'POST', v), () => recharger(p)));
  const ulS = elt('ul', { class: 'lignes' }, ...d.suggestions.map((x) => elt('li', {},
    elt('span', { class: 'titre', texte: x.question }), elt('span', { class: 'meta', texte: `Réponses propres dans : ${x.communes.join(', ')}` }))));
  remplir(p, elt('h2', { texte: 'MEL du territoire' }), st,
    elt('p', { class: 'aide', texte: 'Une réponse du territoire sert dans toutes les communes qui n’ont pas la leur (la plus locale gagne). Les questions posées par les habitants restent dans leur commune : elles ne sont pas visibles ici.' }),
    elt('h3', { texte: `Propositions des mairies à traiter (${attente.length})` }), attente.length ? ulP : vide('Aucune proposition en attente.'),
    elt('h3', { texte: `FAQ du territoire (${d.entrees.length})` }), d.entrees.length ? ulE : vide('Aucune entrée du territoire.'),
    ajout,
    elt('h3', { texte: `Modèles pour votre territoire (${d.modeles.length})` }),
    elt('p', { class: 'aide', texte: 'Règles de votre département ou de votre intercommunalité, reprises de MAT. Relisez-les : une fois ajoutées, vous pouvez les modifier ou les retirer.' }),
    d.modeles.length ? ulM : vide('Aucun modèle pour votre territoire.'),
    elt('h3', { texte: `Candidates au partage (${d.suggestions.length})` }),
    elt('p', { class: 'aide', texte: 'Questions auxquelles au moins deux communes ont chacune leur réponse.' }),
    d.suggestions.length ? ulS : vide('Aucune pour l’instant.'),
    traitees.length ? elt('h3', { texte: `Propositions traitées (${traitees.length})` }) : null,
    traitees.length ? elt('ul', { class: 'lignes' }, ...traitees.map((x) => elt('li', {},
      elt('span', { class: 'titre', texte: x.question }),
      elt('span', { class: 'meta', texte: `${x.commune} · ${ETATS_PROPOSITION[x.statut]} le ${date(x.traite_le)}${x.motif_refus ? ` — motif : ${x.motif_refus}` : ''}` })))) : null);
};

// Événements — sorties autour de nous (décision 0072) : les agendas OpenAgenda
// lus pour tout le territoire. Chacun dit ce que sa dernière lecture a donné
// (lus, gardés, trop loin, sans lieu, doublons) : un agenda inutile ou en panne se voit.
CHARGEURS['onglet-sorties'] = async function sorties(p) {
  const d = await api('territoire/sorties');
  const st = etat('sorties-etat');
  const bilan = (a) => {
    if (!a.lu_le) return 'Pas encore lu : la lecture se fait toutes les 3 heures (ou « Lire maintenant »).';
    return `Lu le ${date(a.lu_le)} : ${a.lus} événement(s) lu(s), ${a.gardes} dans le rayon d’une commune, ${a.loin} trop loin, `
      + `${a.sans_lieu} sans lieu localisé (non affichés), ${a.doublons} doublon(s) écarté(s).`;
  };
  const panne = (a) => (a.echec_le && (!a.lu_le || a.echec_le > a.lu_le)
    ? `Attention, dernière lecture en échec le ${date(a.echec_le)} — ${a.motif ?? 'motif inconnu'}. Les événements déjà lus restent affichés.` : null);
  const ul = elt('ul', { class: 'lignes' }, ...d.agendas.map((a) => {
    const retirer = elt('button', { type: 'button', class: 'secondaire' }, `Ne plus suivre « ${a.nom} »`);
    retirer.addEventListener('click', () => agir(st, 'Agenda retiré : ses événements ne s’affichent plus.', () => api(`territoire/sorties/agendas/${a.id}`, 'DELETE'), () => recharger(p)));
    return elt('li', {},
      elt('span', { class: 'titre', texte: a.nom }),
      elt('span', { class: 'meta', texte: `Agenda OpenAgenda ${a.agenda}${a.modele ? ' · proposé' : ''} · ajouté le ${date(a.cree_le)}` }),
      elt('p', { class: 'aide', texte: bilan(a) }),
      panne(a) ? elt('p', { class: 'aide', texte: panne(a) }) : null,
      retirer);
  }));
  const ulP = elt('ul', { class: 'lignes' }, ...d.proposes.map((m) => {
    const b = elt('button', { type: 'button' }, `Suivre « ${m.nom} »`);
    b.addEventListener('click', () => agir(st, 'Agenda ajouté : il sera lu dans l’heure.', () => api('territoire/sorties/agendas', 'POST', { modele: m.id }), () => recharger(p)));
    return elt('li', {},
      elt('span', { class: 'titre', texte: m.nom }),
      elt('span', { class: 'meta', texte: `Agenda OpenAgenda ${m.agenda} · ${m.origine}` }),
      b);
  }));
  const form = elt('form', { novalidate: true },
    champ('sortie-agenda', 'Agenda OpenAgenda', entree('sortie-agenda', { maxlength: 300, autocomplete: 'off' }),
      'Son adresse sur openagenda.com (…/agendas/12345678/…) ou son identifiant. Un agenda large (département, office de tourisme) convient : seuls les événements dans le rayon d’une commune sont gardés.'),
    champ('sortie-nom', 'Nom affiché aux habitants', entree('sortie-nom', { maxlength: 120 })),
    elt('button', { type: 'submit' }, 'Suivre cet agenda'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (k) => document.getElementById(`sortie-${k}`).value.trim();
    agir(st, 'Agenda ajouté : il sera lu dans l’heure.', () => api('territoire/sorties/agendas', 'POST', { agenda: v('agenda'), nom: v('nom') }), () => recharger(p));
  });
  const lire = elt('button', { type: 'button', class: 'secondaire' }, 'Lire maintenant');
  lire.addEventListener('click', () => agir(st, 'Agendas relus.', () => api('territoire/sorties/lire', 'POST'), () => recharger(p)));
  remplir(p, elt('h2', { texte: 'Événements' }), st,
    elt('p', { class: 'aide', texte: 'L’écran « Événements » des habitants montre, dans le rayon de leur mairie, l’agenda du territoire et les événements des agendas OpenAgenda suivis ici. La distance se mesure au lieu de chaque événement : un événement hors du territoire mais proche s’affiche. Un même événement ne s’affiche qu’une fois (même identifiant, ou même jour et même titre) ; l’agenda du territoire passe devant.' }),
    elt('h3', { texte: `Agendas suivis (${d.agendas.length})` }), d.agendas.length ? ul : vide('Aucun agenda suivi : seules les manifestations du territoire s’affichent.'),
    d.agendas.length ? lire : null,
    elt('h3', { texte: `Agendas proposés (${d.proposes.length})` }),
    d.proposes.length ? ulP : vide('Aucun agenda proposé pour votre département.'),
    elt('h3', { texte: 'Suivre un autre agenda' }), form);
};

// Carburants (T29, décision 0058) : nommer une station pour tout le
// territoire, par l’identifiant relevé sur prix-carburants.gouv.fr. L’adresse
// que donne la source s’affiche à côté : un identifiant recopié de travers se voit.
CHARGEURS['onglet-carburants'] = async function carburants(p) {
  const d = await api('territoire/carburants');
  const st = etat('carburants-etat');
  const f = d.flux ?? {};
  const flux = f.reussite_le
    ? `Dernière lecture du flux : ${date(f.reussite_le)} (${f.stations} stations).`
    : 'Le flux n’a pas encore été lu : les stations apparaîtront après la première lecture (toutes les heures).';
  const panne = f.echec_le && (!f.reussite_le || f.echec_le > f.reussite_le) ? `Attention, dernier échec : ${date(f.echec_le)} — ${f.motif ?? 'motif inconnu'}. Les habitants voient les derniers prix, avec leur date.` : null;
  const osm = (x) => (x.enseigne ? ` · Enseigne OpenStreetMap : ${x.enseigne}` : ' · Aucune enseigne dans OpenStreetMap');
  const source = (x) => (x.connue ? `Source : ${x.adresse}, ${x.cp} ${x.ville}${osm(x)}` : 'Attention : identifiant absent du flux lu pour le territoire, vérifiez-le.');
  const enseignes = f.enseignes_le
    ? `Enseignes lues dans OpenStreetMap le ${date(f.enseignes_le)} (${f.enseignes} stations), une fois par jour.`
    : 'Les enseignes n’ont pas encore été lues dans OpenStreetMap (une fois par jour, après les prix).';
  const panneEnseignes = f.enseignes_echec_le && (!f.enseignes_le || f.enseignes_echec_le > f.enseignes_le)
    ? `Attention, dernière lecture des enseignes en échec : ${date(f.enseignes_echec_le)} — ${f.enseignes_motif ?? 'motif inconnu'}. Les enseignes déjà lues restent affichées.` : null;
  const ul = elt('ul', { class: 'lignes' }, ...d.noms.map((x) => {
    const retirer = elt('button', { type: 'button', class: 'secondaire' }, `Retirer le nom « ${x.nom} »`);
    retirer.addEventListener('click', () => agir(st, 'Nom retiré : la station reprend celui de la source.', () => api(`territoire/carburants/stations/${x.station_id}`, 'DELETE'), () => recharger(p)));
    return elt('li', {},
      elt('span', { class: 'titre', texte: x.nom }),
      elt('span', { class: 'meta', texte: `Identifiant ${x.station_id} · ${date(x.maj_le)}` }),
      elt('p', { class: 'aide', texte: source(x) }),
      retirer);
  }));
  const apercu = elt('p', { class: 'aide', id: 'carb-id-source', 'aria-live': 'polite' });
  const idStation = entree('carb-id', { inputmode: 'numeric', maxlength: 10, autocomplete: 'off', 'aria-describedby': 'carb-id-aide carb-id-source' });
  idStation.addEventListener('change', async () => {
    const v = idStation.value.trim();
    if (!/^[0-9]{6,10}$/.test(v)) { apercu.textContent = v ? 'Identifiant : 6 à 10 chiffres.' : ''; return; }
    try {
      const s = await api(`territoire/carburants/stations/${v}`);
      apercu.textContent = source(s);
    } catch { apercu.textContent = 'Vérification impossible pour le moment.'; }
  });
  const form = elt('form', { novalidate: true },
    champ('carb-id', 'Identifiant de la station', idStation, 'Le nombre à la fin de l’adresse de la fiche sur prix-carburants.gouv.fr (…/station/45160005). Ne le déduisez jamais d’une adresse.'),
    apercu,
    champ('carb-nom', 'Nom affiché aux habitants', entree('carb-nom', { maxlength: 80 })),
    elt('button', { type: 'submit' }, 'Nommer la station'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (k) => document.getElementById(`carb-${k}`).value.trim();
    agir(st, 'Station nommée pour tout le territoire.', () => api(`territoire/carburants/stations/${v('id')}`, 'PUT', { nom: v('nom') }), () => recharger(p));
  });
  remplir(p, elt('h2', { texte: 'Carburants' }), st,
    elt('p', { class: 'aide', texte: 'Le flux public des prix ne donne aucune enseigne. Elle est lue dans OpenStreetMap, par l’identifiant officiel de la station (jamais devinée) ; sans elle, la station s’affiche « Station — adresse, ville ». Un nom saisi ici passe toujours avant : utile si l’enseigne manque ou est fausse.' }),
    elt('p', { class: 'aide', texte: flux }),
    panne ? elt('p', { class: 'aide', texte: panne }) : null,
    elt('p', { class: 'aide', texte: enseignes }),
    panneEnseignes ? elt('p', { class: 'aide', texte: panneEnseignes }) : null,
    elt('h3', { texte: `Stations nommées (${d.noms.length})` }), d.noms.length ? ul : vide('Aucune station nommée.'),
    elt('h3', { texte: 'Nommer une station' }), form);
};

// Lecture du site de la commune (décision 0042) : des propositions mot pour mot,
// gardées le temps de la visite, à relire puis ajouter une à une.
let lecture = null;
function zoneLecture(p, st) {
  const url = entree('site-url', { type: 'url', maxlength: 500, placeholder: 'https://', value: lecture?.url ?? '' });
  const form = elt('form', { id: 'lire-site', novalidate: true, 'data-libre': true },
    elt('h3', { texte: 'Préparer la FAQ à partir du site de la commune' }),
    elt('p', { class: 'aide', texte: 'La console lit jusqu’à 15 pages du site (même adresse) et propose chaque intertitre avec le texte qui le suit, mot pour mot. Rien n’est ajouté sans vous : relisez, corrigez, puis ajoutez.' }),
    champ('site-url', 'Adresse du site de la commune', url),
    elt('button', { type: 'submit' }, 'Lire le site'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    agir(st, 'Site lu.', async () => {
      st.textContent = 'Lecture du site en cours (jusqu’à une minute)…';
      const r = await api('mel/scanner', 'POST', { url: url.value.trim() });
      lecture = { url: url.value.trim(), ...r, faites: new Set() };
    }, () => recharger(p));
  });
  if (!lecture) return form;
  const ul = elt('ul', { class: 'lignes' });
  lecture.suggestions.forEach((s, i) => {
    if (lecture.faites.has(i)) return;
    const id = `sug-${i}`;
    ul.append(elt('li', {},
      elt('span', { class: 'meta' }, 'Source : ', elt('a', { href: s.source, target: '_blank', rel: 'noopener', texte: s.page || s.source })),
      formulaireFaq(id, { question: s.question, reponse: s.reponse, active: undefined }, 'Ajouter à la FAQ',
        (v) => agir(st, 'Ajoutée à la FAQ.', async () => { await api('mel/faq', 'POST', v); lecture.faites.add(i); }, () => recharger(p)), true)));
  });
  const reste = lecture.suggestions.length - lecture.faites.size;
  return elt('div', {}, form,
    elt('p', { class: 'aide', texte: `${lecture.pages} page${lecture.pages > 1 ? 's' : ''} lue${lecture.pages > 1 ? 's' : ''}, ${reste} proposition${reste > 1 ? 's' : ''} à relire.` }),
    reste ? ul : vide('Aucune proposition : le site n’a pas d’intertitres suivis de texte, ou elles ont toutes été ajoutées.'));
}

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
      ficheCommune(c),
      elt('details', {}, elt('summary', { texte: 'Inviter un administrateur' }), invit)));
  }
  remplir(p, elt('h2', { texte: 'Communes du territoire' }), st, await formulaireEmailSignalements(p, st), lignes.length ? ul : vide('Aucune commune.'));
};

// Adresse où les mairies transmettent les signalements qui relèvent de
// l’intercommunalité (T25). Vide : leur bouton « Transmettre » est grisé.
async function formulaireEmailSignalements(p, st) {
  const { email } = await api('territoire/email-signalements');
  const form = elt('form', { id: 'email-signalements', novalidate: true },
    elt('h3', { texte: 'Signalements transmis par les mairies' }),
    champ('email-signalements-adresse', 'Adresse e-mail', entree('email-signalements-adresse', { type: 'email', maxlength: 254, autocomplete: 'off', value: email ?? '' }),
      'Une mairie peut vous transmettre un signalement qui relève de l’intercommunalité : il arrive à cette adresse, photo jointe, sans les coordonnées de l’habitant. Laissée vide, la transmission n’est pas proposée aux mairies.'),
    elt('button', { type: 'submit' }, 'Enregistrer l’adresse'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    agir(st, 'Adresse enregistrée.', () => api('territoire/email-signalements', 'PUT', { email: document.getElementById('email-signalements-adresse').value }), () => recharger(p));
  });
  return form;
}

// La fiche d’une commune, en lecture : c’est la mairie qui la saisit (onglet
// « Fiche mairie ») ; l’intercommunalité voit ce qui est prérempli, à vérifier
// ou manquant, pour relancer la mairie ou préremplir à nouveau.
function ficheCommune(c) {
  const corps = elt('div', {}, elt('p', { texte: 'Chargement…' }));
  const d = elt('details', {}, elt('summary', { texte: 'Voir la fiche' }), corps);
  d.addEventListener('toggle', async () => {
    if (!d.open || d.dataset.charge) return;
    d.dataset.charge = '1';
    try {
      const f = await api(`territoire/communes/${c.id}/fiche`);
      const valeur = (k, v) => {
        if (v === null || v === undefined) return 'indisponible';
        if (k !== 'horaires') return String(v);
        return v.map((h) => `${h.du}${h.au && h.au !== h.du ? ` au ${h.au}` : ''} : ${(h.plages ?? []).map((x) => `${x.debut}–${x.fin}`).join(', ')}${h.commentaire ? ` (${h.commentaire})` : ''}`).join(' ; ') || 'indisponible';
      };
      corps.replaceChildren(elt('dl', { class: 'fiche-lecture' }, ...Object.entries(LIBELLES_FICHE).flatMap(([k, l]) => {
        const x = f.champs[k];
        return [elt('dt', { texte: l }), elt('dd', { texte: `${valeur(k, x.valeur)} — ${ETATS[x.etat] ?? x.etat}${x.source ? `, source : ${x.source}` : ''}${x.lu_le ? ` (${date(x.lu_le)})` : ''}` })];
      })), elt('p', { class: 'aide', texte: `La mairie de ${c.nom} la corrige et la valide depuis sa console (onglet « Fiche mairie »).` }));
    } catch (e) {
      delete d.dataset.charge;
      corps.replaceChildren(elt('p', { role: 'alert', texte: `Fiche indisponible : ${e.message}.` }));
    }
  });
  return d;
}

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
  // Mêmes médias qu’une commune (décision 0041) : photos décrites, vidéo sous engagement.
  const medias = choixMedias('pt');
  const quand = blocAgenda('pt');
  const form = elt('form', { id: 'publier-territoire', novalidate: true },
    champ('pt-type', 'Type', choixListe('pt-type', TYPES, 'actualite')),
    champ('pt-titre', 'Titre', entree('pt-titre', { maxlength: 200 })),
    champ('pt-corps', 'Texte', zoneTexte('pt-corps', { maxlength: 20000 })),
    ...quand.champs,
    ...medias.champs,
    cibles,
    // Cochée par défaut (porteur, 19 décembre 2026) : une publication prévient ses abonnés.
    interrupteur('pt-notifier', 'Envoyer une notification aux abonnés « Intercommunalité »', true),
    elt('button', { type: 'submit' }, 'Publier'));
  quand.brancher(form);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (id) => document.getElementById(id).value.trim();
    if (!v('pt-titre') || !v('pt-corps')) { st.textContent = 'Indiquez un titre et un texte.'; return; }
    if (quand.manque()) { st.textContent = 'Indiquez la date et l’heure.'; document.getElementById('pt-debut').focus(); return; }
    if (medias.video() && !medias.engagee()) {
      st.textContent = 'Cochez l’engagement d’accessibilité pour publier une vidéo.'; document.getElementById('pt-engagement').focus(); return;
    }
    const corps = {
      type: v('pt-type'), titre: v('pt-titre'), corps: v('pt-corps'),
      ...quand.valeurs(),
      communes: [...cibles.querySelectorAll('input:checked')].map((x) => x.value),
      notifier: document.getElementById('pt-notifier').checked,
    };
    agir(st, (r) => bilanNotification('Publication de l’intercommunalité enregistrée.', r, corps.notifier), async () => {
      const { envoyerPhoto, envoyerFichier } = await import('./compression.js');
      corps.photos = [];
      for (const [i, c] of medias.photos().entries()) {
        st.textContent = `Envoi de la photo ${i + 1} sur ${medias.photos().length}…`;
        corps.photos.push((await envoyerPhoto('', c.fichier, 'publication', c.alt.trim() || null, undefined, 'territoire/fichiers')).id);
      }
      if (medias.video()) {
        st.textContent = 'Envoi de la vidéo…';
        corps.video = (await envoyerFichier('', medias.video(), 'video', null, 'territoire/fichiers')).id;
        corps.video_accessible = true;
      }
      return api('territoire/publications', 'POST', corps);
    }, () => recharger(p));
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
// Territoire — Services intercommunaux (T26, décision 0057) : une fiche saisie
// une fois, affichée dans toutes les communes ou une sélection ; horaires
// facultatifs (sans eux, l’habitant est renvoyé au contact du service).
const CATEGORIES_SERVICE = [['petite_enfance', 'Petite enfance'], ['jeunesse', 'Jeunesse'], ['emploi_demarches', 'Emploi et démarches'],
  ['culture', 'Culture'], ['sport', 'Sport'], ['social', 'Social'], ['autre', 'Autre']];
const STATUTS_SERVICE = { brouillon: 'brouillon', publiee: 'publiée', archivee: 'archivée' };

function ligneLieu(px, l = {}, i) {
  const n = `${px}-lieu-${i}`;
  const num = (v) => (v === undefined || v === null ? '' : String(v).replace('.', ','));
  return elt('fieldset', { class: 'lieu' }, elt('legend', { texte: `Lieu ${i + 1}` }),
    champ(`${n}-libelle`, 'Lieu (adresse ou nom)', entree(`${n}-libelle`, { maxlength: 200, value: l.libelle ?? '' })),
    interrupteur(`${n}-itinerant`, 'Itinérant (pas d’adresse fixe)', l.itinerant === true),
    champ(`${n}-lat`, 'Latitude (facultative)', entree(`${n}-lat`, { inputmode: 'decimal', value: num(l.latitude) }), 'Sans coordonnées, l’habitant ne voit pas de distance.'),
    champ(`${n}-lon`, 'Longitude (facultative)', entree(`${n}-lon`, { inputmode: 'decimal', value: num(l.longitude) })));
}

function formulaireService(px, s, communes, libelle, envoyer) {
  const lieux = elt('div', {});
  (s?.lieux?.length ? s.lieux : [{}]).forEach((l, i) => lieux.append(ligneLieu(px, l, i)));
  const cibles = elt('fieldset', { class: 'cibles' }, elt('legend', { texte: 'Communes concernées (aucune cochée : toutes)' }));
  for (const c of communes) {
    cibles.append(elt('label', { class: 'option' }, elt('input', { type: 'checkbox', name: `${px}-cible`, value: c.id, checked: s?.communes?.includes(c.id) }), elt('span', { texte: c.nom })));
  }
  const form = elt('form', { novalidate: true },
    champ(`${px}-nom`, 'Nom du service', entree(`${px}-nom`, { maxlength: 120, value: s?.nom ?? '' })),
    champ(`${px}-categorie`, 'Catégorie', choixListe(`${px}-categorie`, CATEGORIES_SERVICE, s?.categorie ?? 'petite_enfance')),
    champ(`${px}-description`, 'Description', zoneTexte(`${px}-description`, { rows: 3, maxlength: 2000 })),
    champ(`${px}-telephone`, 'Téléphone', entree(`${px}-telephone`, { maxlength: 30, value: s?.telephone ?? '' })),
    champ(`${px}-email`, 'E-mail', entree(`${px}-email`, { type: 'email', maxlength: 254, value: s?.email ?? '' })),
    champ(`${px}-site`, 'Page web (adresse en https)', entree(`${px}-site`, { type: 'url', maxlength: 500, value: s?.site ?? '' })),
    champ(`${px}-horaires`, 'Horaires (facultatifs)', zoneTexte(`${px}-horaires`, { rows: 2, maxlength: 1000 }),
      'Leur date de mise à jour est affichée. S’ils changent souvent, laissez vide : l’habitant est renvoyé au contact du service.'),
    lieux,
    bouton('Ajouter un lieu', () => { lieux.append(ligneLieu(px, {}, lieux.children.length)); form.dispatchEvent(new Event('change')); }, { class: 'secondaire' }),
    cibles,
    champ(`${px}-statut`, 'État', choixListe(`${px}-statut`, [['brouillon', 'Brouillon'], ['publiee', 'Publiée']], s?.statut === 'publiee' ? 'publiee' : 'brouillon')),
    elt('button', { type: 'submit' }, libelle));
  form.querySelector(`#${px}-description`).value = s?.description ?? '';
  form.querySelector(`#${px}-horaires`).value = s?.horaires ?? '';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (k) => document.getElementById(`${px}-${k}`).value.trim();
    const nombre = (x) => (x === '' ? null : Number(x.replace(',', '.')));
    envoyer({
      nom: v('nom'), categorie: v('categorie'), description: v('description'), telephone: v('telephone') || null,
      email: v('email') || null, site: v('site') || null, horaires: v('horaires') || null, statut: v('statut'),
      lieux: [...lieux.querySelectorAll('fieldset.lieu')].map((f, i) => {
        const w = (k) => document.getElementById(`${px}-lieu-${i}-${k}`);
        return { libelle: w('libelle').value.trim(), itinerant: w('itinerant').checked, latitude: nombre(w('lat').value.trim()), longitude: nombre(w('lon').value.trim()) };
      }).filter((l) => l.libelle || l.itinerant),
      communes: [...cibles.querySelectorAll('input:checked')].map((x) => x.value),
    });
  });
  return form;
}

CHARGEURS['onglet-services'] = async function services(p) {
  const { services: liste } = await api('territoire/services');
  const { lignes } = await api('territoire/communes');
  const st = etat('services-etat');
  const nouveau = formulaireService('srv-nouveau', null, lignes, 'Enregistrer le service',
    (corps) => agir(st, 'Service enregistré.', () => api('territoire/services', 'POST', corps), () => recharger(p)));
  const ul = elt('ul', { class: 'lignes' });
  for (const s of liste) {
    const id = s.id.slice(0, 8);
    const cibles = s.communes.length ? `${s.communes.length} commune(s) ciblée(s)` : 'toutes les communes';
    const autre = s.statut === 'publiee' ? ['archivee', 'Archiver'] : ['publiee', 'Publier'];
    ul.append(elt('li', {},
      elt('span', { class: 'titre', texte: s.nom }),
      elt('span', { class: 'meta', texte: `${Object.fromEntries(CATEGORIES_SERVICE)[s.categorie]} · ${STATUTS_SERVICE[s.statut]} · ${cibles}${s.horaires_maj_le ? ` · horaires mis à jour le ${date(s.horaires_maj_le)}` : ' · sans horaires'}` }),
      elt('div', { class: 'actions' },
        bouton(autre[1], () => agir(st, `Service ${autre[0] === 'publiee' ? 'publié' : 'archivé'}.`, () => api(`territoire/services/${s.id}/statut`, 'POST', { statut: autre[0] }), () => recharger(p)),
          { 'aria-label': `${autre[1]} « ${s.nom} »` })),
      elt('details', {}, elt('summary', { texte: 'Modifier' }),
        formulaireService(`srv-${id}`, s, lignes, 'Enregistrer les modifications',
          (corps) => agir(st, 'Service mis à jour.', () => api(`territoire/services/${s.id}`, 'PUT', corps), () => recharger(p))))));
  }
  remplir(p, elt('h2', { texte: 'Services intercommunaux' }), st,
    elt('p', { class: 'aide', texte: 'Une fiche saisie ici s’affiche dans l’écran « Services du territoire » des communes choisies ; publiée, elle répond aussi aux questions posées à MEL.' }),
    elt('details', {}, elt('summary', { texte: 'Ajouter un service' }), nouveau),
    elt('h3', { texte: 'Fiches' }), liste.length ? ul : vide('Aucun service.'));
};

// ---------------------------------------------------------------------------
// Commune — Marchés (T27, décision 0057) : jours, heures, lieu, période,
// annulation d’une date avec motif. Pas de suppression : on désactive.
const JOURS_COURTS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const jourDate = (d) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));

function formulaireMarche(px, m, libelle, envoyer) {
  const num = (v) => (v === undefined || v === null ? '' : String(v).replace('.', ','));
  const jours = elt('fieldset', { class: 'cibles' }, elt('legend', { texte: 'Jours de marché' }));
  JOURS_COURTS.forEach((j, i) => jours.append(elt('label', { class: 'option' },
    elt('input', { type: 'checkbox', name: `${px}-jour`, value: i + 1, checked: m?.jours?.includes(i + 1) }), elt('span', { texte: j }))));
  const form = elt('form', { novalidate: true },
    champ(`${px}-nom`, 'Nom du marché', entree(`${px}-nom`, { maxlength: 120, value: m?.nom ?? '' })),
    champ(`${px}-lieu`, 'Lieu', entree(`${px}-lieu`, { maxlength: 200, value: m?.lieu ?? '' })),
    champ(`${px}-lat`, 'Latitude (facultative)', entree(`${px}-lat`, { inputmode: 'decimal', value: num(m?.latitude) }), 'Sans coordonnées, la distance affichée est celle de la mairie.'),
    champ(`${px}-lon`, 'Longitude (facultative)', entree(`${px}-lon`, { inputmode: 'decimal', value: num(m?.longitude) })),
    jours,
    champ(`${px}-debut`, 'Heure de début', entree(`${px}-debut`, { type: 'time', value: m?.heure_debut ?? '' })),
    champ(`${px}-fin`, 'Heure de fin', entree(`${px}-fin`, { type: 'time', value: m?.heure_fin ?? '' })),
    champ(`${px}-du`, 'Période : du (vide = toute l’année)', entree(`${px}-du`, { type: 'date', value: m?.du ?? '' })),
    champ(`${px}-au`, 'Période : au', entree(`${px}-au`, { type: 'date', value: m?.au ?? '' })),
    interrupteur(`${px}-actif`, 'Affiché aux habitants', m ? m.actif : true),
    elt('button', { type: 'submit' }, libelle));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (k) => document.getElementById(`${px}-${k}`).value.trim();
    const nombre = (x) => (x === '' ? null : Number(x.replace(',', '.')));
    envoyer({
      nom: v('nom'), lieu: v('lieu'), latitude: nombre(v('lat')), longitude: nombre(v('lon')),
      jours: [...jours.querySelectorAll('input:checked')].map((x) => Number(x.value)),
      heure_debut: v('debut'), heure_fin: v('fin'), du: v('du') || null, au: v('au') || null,
      actif: document.getElementById(`${px}-actif`).checked,
    });
  });
  return form;
}

function formulaireAnnulation(px, m, st, p) {
  const form = elt('form', { novalidate: true },
    champ(`${px}-date`, 'Date à annuler', entree(`${px}-date`, { type: 'date' })),
    champ(`${px}-motif`, 'Motif (affiché aux habitants)', entree(`${px}-motif`, { maxlength: 200 })),
    elt('button', { type: 'submit' }, 'Annuler cette date'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (k) => document.getElementById(`${px}-${k}`).value.trim();
    agir(st, 'Date annulée.', () => api(`marches/${m.id}/annulations`, 'POST', { date: v('date'), motif: v('motif') }), () => recharger(p));
  });
  return form;
}

// Commune — Bus et trains (T30, décision 0062) : les arrêts sont choisis
// automatiquement (car à 2 km au plus de la mairie, les deux gares les mieux
// desservies à 10 km au plus) ; la mairie affiche ou masque un arrêt, ou revient
// à l’automatique. Aucun horaire n’est saisi : ils viennent des sources publiques.
CHARGEURS['onglet-transports'] = async function transports(p) {
  const d = await api('transports');
  const st = etat('transports-etat');
  const choisir = (a, affiche, message) => agir(st, message, () => api('transports/arret', 'PUT', { source: a.source, id: a.id, affiche }), () => recharger(p));
  const nom = (a) => (a.train ? `Gare de ${a.nom}` : a.nom);
  const ligne = (a) => {
    const origine = a.choix === null ? 'choix automatique' : 'choix de la mairie';
    return elt('li', {},
      elt('span', { class: 'titre', texte: nom(a) }),
      elt('span', { class: 'meta', texte: `${a.train ? 'Gare' : 'Arrêt de car'} · ${String(a.distance_km).replace('.', ',')} km de la mairie · ${a.affiche ? 'affiché' : 'masqué'} (${origine})` }),
      a.affiche
        ? bouton('Masquer', () => choisir(a, false, `« ${nom(a)} » masqué.`), { 'aria-label': `Masquer « ${nom(a)} »` })
        : bouton('Afficher', () => choisir(a, true, `« ${nom(a)} » affiché.`), { 'aria-label': `Afficher « ${nom(a)} »` }),
      a.choix === null ? null
        : bouton('Revenir à l’automatique', () => choisir(a, null, `« ${nom(a)} » : retour au choix automatique.`), { class: 'secondaire', 'aria-label': `Revenir au choix automatique pour « ${nom(a)} »` }));
  };
  const affiches = d.arrets.filter((a) => a.affiche);
  const autres = d.arrets.filter((a) => !a.affiche);
  const sources = d.sources.map((s) => elt('li', { texte: `${s.libelle} : ${s.reussite_le ? `lu le ${date(s.reussite_le)}` : 'pas encore lu'}${s.echec_le && (!s.reussite_le || s.echec_le > s.reussite_le) ? ` — dernier échec le ${date(s.echec_le)}` : ''}` }));
  remplir(p, elt('h2', { texte: 'Bus et trains' }), st,
    elt('p', { class: 'aide', texte: 'Les horaires viennent des données publiques de la Région (cars Rémi) et de la SNCF, relues chaque jour : vous n’avez rien à saisir. Les arrêts sont choisis automatiquement (car à 2 km au plus de la mairie, les deux gares les mieux desservies à 10 km au plus) ; affichez ou masquez-en ici.' }),
    elt('h3', { texte: `Affichés aux habitants (${affiches.length})` }), affiches.length ? elt('ul', { class: 'lignes' }, ...affiches.map(ligne)) : vide('Aucun arrêt affiché.'),
    elt('h3', { texte: `Autres arrêts à 10 km au plus (${autres.length})` }), autres.length ? elt('ul', { class: 'lignes' }, ...autres.map(ligne)) : vide('Aucun autre arrêt.'),
    elt('h3', { texte: 'Sources' }), elt('ul', {}, ...sources));
};

// Annuaire (T31, décision 0068) : publié sans relecture. La mairie n’a rien à
// valider ; elle peut masquer une fiche (motif obligatoire), indiquer la page
// de ses associations et relancer une lecture.
CHARGEURS['onglet-annuaire'] = async function annuaire(p) {
  const d = await api('annuaire');
  const st = etat('annuaire-etat');
  const masquer = (genre, f) => {
    const id = `motif-${genre}-${f.cle.replace(/[^a-z0-9]/g, '-')}`;
    const motif = entree(id, { maxlength: 300, required: true });
    const form = elt('form', { class: 'masquer', 'data-libre': true, onsubmit: (e) => {
      e.preventDefault();
      agir(st, `« ${f.nom} » masqué.`, () => api('annuaire/masquer', 'POST', { genre, cle: f.cle, motif: motif.value }), () => recharger(p));
    } }, champ(id, `Motif (visible de la mairie seulement)`, motif), elt('button', { type: 'submit', texte: 'Masquer' }));
    return elt('details', {}, elt('summary', { texte: `Masquer « ${f.nom} »` }), form);
  };
  const afficher = (genre, f) => bouton('Afficher à nouveau', () => agir(st, `« ${f.nom} » de nouveau affiché.`,
    () => api('annuaire/afficher', 'POST', { genre, cle: f.cle }), () => recharger(p)), { 'aria-label': `Afficher à nouveau « ${f.nom} »` });
  const ligne = (genre) => (f) => elt('li', {},
    elt('span', { class: 'titre', texte: f.nom }),
    elt('span', { class: 'meta', texte: [f.activite, f.adresse, f.source === 'declaration' ? 'déclarée par l’association' : null,
      f.complete_par ? `complétée par ${f.complete_par}` : null,
      f.masque_motif ? `masqué : ${f.masque_motif}${f.masque_par ? ` (${f.masque_par})` : ''}` : 'affiché'].filter(Boolean).join(' · ') }),
    f.masque_motif ? afficher(genre, f) : masquer(genre, f));
  const bloc = (titre, genre, s) => {
    const affichees = s.fiches.filter((f) => !f.masque_motif).length;
    return elt('details', { open: s.fiches.length <= 20 },
      elt('summary', { texte: `${titre} : ${affichees} affichée(s), ${s.fiches.length - affichees} masquée(s)` }),
      s.fiches.length ? elt('ul', { class: 'lignes' }, ...s.fiches.map(ligne(genre))) : vide('Aucune fiche lue pour le moment.'));
  };
  const etatSource = (s) => `${s.le ? `Dernière lecture appliquée : ${date(s.le)}` : 'Jamais lue avec succès'}${s.etat ? ` (${s.etat}).` : '.'}`;
  const page = entree('annuaire-page', { value: d.associations.page ?? '', inputmode: 'url', autocomplete: 'off', maxlength: 500 });
  const formPage = elt('form', { onsubmit: (e) => {
    e.preventDefault();
    agir(st, 'Adresse enregistrée. Si elle a changé, les associations lues sur l’ancienne page sont retirées : lancez la lecture.', () => api('annuaire/page', 'PUT', { associations_page: page.value.trim() || null }), () => recharger(p));
  } }, champ('annuaire-page', 'Adresse de la page des associations (facultatif)', page,
    'Laissée vide, la page est cherchée sur le site de la mairie. À renseigner si elle n’est pas trouvée ou si ce n’est pas la bonne. Les pages suivantes de la liste (« 2 », « 3 », « Suivant ») sont lues aussi. Changer ou effacer l’adresse retire les associations lues sur l’ancienne page.'),
  elt('button', { type: 'submit', texte: 'Enregistrer l’adresse' }));
  remplir(p, elt('h2', { texte: 'Annuaire' }), st,
    elt('p', { class: 'aide', texte: 'Les associations sont lues sur la page de votre site qui les présente, les entreprises dans le répertoire Sirene de l’Insee. Tout est publié sans relecture et relu chaque semaine : vous n’avez rien à valider. Vous pouvez masquer une fiche, avec un motif. Les entreprises et les associations peuvent compléter leur fiche ou en demander le retrait : vous en êtes informé chaque matin par e-mail, et « Afficher à nouveau » rétablit une fiche retirée à tort.' }),
    elt('h3', { texte: 'Associations' }),
    elt('p', { texte: d.site_internet ? `Site de la mairie : ${d.site_internet}` : 'Site de la mairie : non renseigné (onglet « Fiche mairie »).' }),
    d.associations.url ? elt('p', { texte: `Page lue : ${d.associations.url}` }) : null,
    elt('p', { texte: etatSource(d.associations) }),
    formPage,
    bouton('Lire les associations maintenant', () => agir(st, 'Lecture terminée.', () => api('annuaire/lire', 'POST', { genre: 'association' }).then((r) => { if (!r.ok) throw new Error(r.etat); }), () => recharger(p))),
    d.associations.fiches.some((f) => f.source === 'site_commune')
      ? bouton('Effacer les associations lues', () => {
        if (!window.confirm('Effacer toutes les associations lues sur le site ? Celles qui se sont inscrites elles-mêmes et les fiches masquées restent. Relancez ensuite la lecture.')) return;
        agir(st, 'Associations lues effacées.', () => api('annuaire/effacer', 'POST', {}), () => recharger(p));
      })
      : null,
    bloc('Associations', 'association', d.associations),
    elt('h3', { texte: 'Entreprises' }),
    elt('p', { texte: etatSource(d.entreprises) }),
    bouton('Lire les entreprises maintenant', () => agir(st, 'Lecture terminée.', () => api('annuaire/lire', 'POST', { genre: 'entreprise' }).then((r) => { if (!r.ok) throw new Error(r.etat); }), () => recharger(p))),
    bloc('Entreprises', 'entreprise', d.entreprises),
    d.masques_hors_source.length ? elt('h3', { texte: 'Masquées, absentes de la dernière lecture' }) : null,
    d.masques_hors_source.length ? elt('ul', { class: 'lignes' }, ...d.masques_hors_source.map((f) => elt('li', {},
      elt('span', { class: 'titre', texte: f.nom }), elt('span', { class: 'meta', texte: `masqué : ${f.masque_motif}` }), afficher(f.genre, f)))) : null);
};

// ---------------------------------------------------------------------------
// Commune — Conseil municipal (T32, décision 0070) : le trombinoscope de MAT.
// Liste de départ reprise du Répertoire national des élus à la demande ; une
// photo n’est publiée qu’avec l’accord de l’élu (vérifié aussi par la base).
const FONCTIONS_COURANTES = ['Maire', '1er adjoint', '1re adjointe', '2e adjoint', '2e adjointe', '3e adjoint', '3e adjointe', '4e adjoint', '4e adjointe',
  'Conseiller délégué', 'Conseillère déléguée', 'Conseiller municipal', 'Conseillère municipale'];

function formulaireElu(px, e, libelle, envoyer) {
  const fichier = elt('input', { id: `${px}-photo`, name: `${px}-photo`, type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const form = elt('form', { novalidate: true },
    champ(`${px}-prenom`, 'Prénom', entree(`${px}-prenom`, { maxlength: 80, value: e?.prenom ?? '', autocomplete: 'off' })),
    champ(`${px}-nom`, 'Nom', entree(`${px}-nom`, { maxlength: 80, value: e?.nom ?? '', autocomplete: 'off' })),
    champ(`${px}-fonction`, 'Fonction', entree(`${px}-fonction`, { maxlength: 80, value: e?.fonction ?? '', list: 'fonctions-elus', autocomplete: 'off' }),
      'Telle qu’elle doit s’afficher : « Maire », « 2e adjointe », « Conseiller délégué »… Elle range la liste : le maire, les adjoints dans l’ordre, les délégués, puis les autres.'),
    champ(`${px}-delegation`, 'Délégation (facultative)', entree(`${px}-delegation`, { maxlength: 200, value: e?.delegation ?? '' }), 'Par exemple « Urbanisme et travaux ».'),
    e?.photo ? elt('img', { class: 'apercu-elu', src: e.vignette ?? e.photo, alt: `Photo actuelle de ${e.prenom} ${e.nom}`, width: 96, height: 96 }) : null,
    champ(`${px}-photo`, e?.photo ? 'Remplacer la photo' : 'Photo (facultative)', fichier, 'Un portrait, de préférence vertical. Il est réduit dans le navigateur avant l’envoi.'),
    interrupteur(`${px}-accord`, 'L’élu a donné son accord pour la publication de sa photo', Boolean(e?.photo_accord)),
    e?.photo ? interrupteur(`${px}-sans-photo`, 'Retirer la photo (elle est effacée)', false) : null,
    elt('button', { type: 'submit' }, libelle));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = (k) => document.getElementById(`${px}-${k}`).value.trim();
    const accord = document.getElementById(`${px}-accord`).checked;
    const sansPhoto = document.getElementById(`${px}-sans-photo`)?.checked ?? false;
    envoyer(async () => {
      let photo = sansPhoto ? null : e?.photo_media ?? null;
      let vignette = sansPhoto ? null : e?.vignette_media ?? null;
      if (fichier.files[0] && !sansPhoto) {
        if (!accord) throw new Error('cochez l’accord de l’élu pour publier sa photo');
        const { envoyerPhoto, envoyerFichier, vignetteDepuis } = await import('./compression.js');
        const alt = `Photo de ${v('prenom')} ${v('nom')}`;
        photo = (await envoyerPhoto('', fichier.files[0], 'conseil', alt)).id;
        vignette = (await envoyerFichier('', await vignetteDepuis(fichier.files[0]), 'conseil', alt)).id;
      }
      return { prenom: v('prenom'), nom: v('nom'), fonction: v('fonction'), delegation: v('delegation') || null,
        photo_media: photo, vignette_media: vignette, photo_accord: accord };
    });
  });
  return form;
}

function formulaireCommission(px, c, elus, roles, libelle, envoyer) {
  const membres = new Map((c?.membres ?? []).map((m) => [m.elu_id, m.role]));
  const options = [['', 'Pas membre'], ...Object.entries(roles)];
  const liste = elt('fieldset', { class: 'membres-commission' }, elt('legend', { texte: 'Membres et rôle de chacun' }),
    ...elus.map((e) => champ(`${px}-m-${e.id}`, `${e.prenom} ${e.nom}`, choixListe(`${px}-m-${e.id}`, options, membres.get(e.id) ?? ''))));
  const form = elt('form', { novalidate: true },
    champ(`${px}-nom`, 'Nom de la commission ou de l’organisme', entree(`${px}-nom`, { maxlength: 150, value: c?.nom ?? '' }),
      'Une commission municipale (« Finances ») ou une représentation extérieure (syndicat, SIVU, CNAS…).'),
    elus.length ? liste : vide('Ajoutez d’abord les élus.'),
    elt('button', { type: 'submit' }, libelle));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    envoyer({
      nom: document.getElementById(`${px}-nom`).value.trim(),
      membres: elus.map((e) => ({ elu_id: e.id, role: document.getElementById(`${px}-m-${e.id}`).value })).filter((m) => m.role),
    });
  });
  return form;
}

CHARGEURS['onglet-conseil'] = async function conseil(p) {
  const d = await api('conseil');
  const st = etat('conseil-etat');
  const nom = (e) => `${e.prenom} ${e.nom}`;
  const enregistrer = (message, chemin, methode) => (preparer) => agir(st, message, async () => api(chemin, methode, await preparer()), () => recharger(p));
  const rne = d.rne.a_ajouter.length ? [
    elt('h3', { texte: 'Répertoire national des élus' }),
    elt('p', { class: 'aide', texte: `${d.rne.a_ajouter.length} élu(s) du répertoire ne figurent pas encore dans votre liste${d.rne.lu_le ? ` (répertoire lu le ${date(d.rne.lu_le)})` : ''} : ${d.rne.a_ajouter.map(nom).join(', ')}. Ils s’ajoutent avec la fonction du répertoire, sans photo ni délégation ; rien n’est retiré.` }),
    bouton(`Ajouter ces ${d.rne.a_ajouter.length} élu(s)`, () => agir(st, 'Élus du répertoire ajoutés.', () => api('conseil/rne', 'POST', {}), () => recharger(p))),
  ] : d.rne.lu_le ? [] : [
    // Jamais lu (source non configurée ou en panne) : le dire, sinon une liste vide passe pour une commune sans élus.
    elt('p', { class: 'aide', texte: 'Le Répertoire national des élus n’a pas encore été lu pour votre commune : la liste ne peut pas être proposée. Lisez-le ci-dessous ; vous pouvez aussi ajouter les élus vous-même.' }),
  ];
  // Relire le répertoire : une panne est affichée telle quelle (« Impossible : … »).
  const lireRne = bouton(d.rne.lu_le ? 'Relire le Répertoire national des élus' : 'Lire le Répertoire national des élus', () => agir(st, 'Répertoire national des élus lu.', async () => {
    const r = await api('conseil/rne/lire', 'POST', {});
    if (r.etat !== 'ok') throw new Error(r.detail || 'répertoire indisponible');
  }, () => recharger(p)));
  rne.push(lireRne);
  const elus = elt('ul', { class: 'lignes' }, ...d.elus.map((e) => {
    const id = e.id.slice(0, 8);
    return elt('li', {},
      elt('span', { class: 'titre', texte: nom(e) }),
      elt('span', { class: 'meta', texte: [e.fonction, e.delegation, e.photo_media ? 'photo publiée' : 'sans photo', e.source === 'rne' ? 'repris du répertoire' : null].filter(Boolean).join(' · ') }),
      elt('details', {}, elt('summary', { texte: 'Modifier' }),
        formulaireElu(`elu-${id}`, e, 'Enregistrer les modifications', enregistrer(`« ${nom(e)} » mis à jour.`, `conseil/elus/${e.id}`, 'PUT'))),
      bouton('Retirer', () => {
        if (!window.confirm(`Retirer « ${nom(e)} » du conseil ? Sa photo est effacée.`)) return;
        agir(st, `« ${nom(e)} » retiré.`, () => api(`conseil/elus/${e.id}`, 'DELETE'), () => recharger(p));
      }, { class: 'secondaire danger', 'aria-label': `Retirer « ${nom(e)} »` }));
  }));
  const commissions = elt('ul', { class: 'lignes' }, ...d.commissions.map((c) => {
    const id = c.id.slice(0, 8);
    const noms = c.membres.map((m) => { const e = d.elus.find((x) => x.id === m.elu_id); return e ? `${nom(e)} (${d.roles[m.role].toLowerCase()})` : null; }).filter(Boolean);
    return elt('li', {},
      elt('span', { class: 'titre', texte: c.nom }),
      elt('span', { class: 'meta', texte: noms.length ? noms.join(', ') : 'aucun membre' }),
      elt('details', {}, elt('summary', { texte: 'Modifier' }),
        formulaireCommission(`com-${id}`, c, d.elus, d.roles, 'Enregistrer les modifications',
          (corps) => agir(st, `« ${c.nom} » mise à jour.`, () => api(`conseil/commissions/${c.id}`, 'PUT', corps), () => recharger(p)))),
      bouton('Supprimer', () => {
        if (!window.confirm(`Supprimer « ${c.nom} » ?`)) return;
        agir(st, `« ${c.nom} » supprimée.`, () => api(`conseil/commissions/${c.id}`, 'DELETE'), () => recharger(p));
      }, { class: 'secondaire danger', 'aria-label': `Supprimer « ${c.nom} »` }));
  }));
  remplir(p, elt('h2', { texte: 'Conseil municipal' }), st,
    elt('p', { class: 'aide', texte: 'Les élus et les commissions saisis ici s’affichent dans l’écran « Conseil municipal » (ouvert depuis « Contacter la mairie », ou par une tuile de l’accueil). Une photo n’est publiée qu’avec l’accord de l’élu ; retirer un élu ou sa photo l’efface.' }),
    elt('datalist', { id: 'fonctions-elus' }, ...FONCTIONS_COURANTES.map((f) => elt('option', { value: f }))),
    ...rne,
    elt('h3', { texte: `Élus (${d.elus.length})` }),
    elt('details', {}, elt('summary', { texte: 'Ajouter un élu' }),
      formulaireElu('elu-nouveau', null, 'Enregistrer l’élu', enregistrer('Élu enregistré.', 'conseil/elus', 'POST'))),
    d.elus.length ? elus : vide('Aucun élu pour le moment.'),
    elt('h3', { texte: `Commissions et représentations (${d.commissions.length})` }),
    elt('details', {}, elt('summary', { texte: 'Ajouter une commission ou une représentation' }),
      formulaireCommission('com-nouvelle', null, d.elus, d.roles, 'Enregistrer la commission',
        (corps) => agir(st, 'Commission enregistrée.', () => api('conseil/commissions', 'POST', corps), () => recharger(p)))),
    d.commissions.length ? commissions : vide('Aucune commission pour le moment.'));
};

// Commune — Objets trouvés (décision 0091).
function formulaireObjet(px, o, libelle, envoyer) {
  const fichier = elt('input', { id: `${px}-photo`, name: `${px}-photo`, type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const form = elt('form', { novalidate: true },
    champ(`${px}-nom`, 'Objet', entree(`${px}-nom`, { maxlength: 120, value: o?.nom ?? '', 'aria-describedby': `${px}-nom-aide` }), 'Restez général (« trousseau de clés », « vélo d’enfant ») : ni nom, ni numéro. Un détail gardé pour vous permet de vérifier le propriétaire.'),
    champ(`${px}-lieu`, 'Lieu où il a été trouvé (facultatif)', entree(`${px}-lieu`, { maxlength: 200, value: o?.lieu ?? '' })),
    champ(`${px}-date`, 'Trouvé le', entree(`${px}-date`, { type: 'date', value: o?.trouve_le ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()) })),
    o?.photo ? elt('img', { class: 'apercu-elu', src: o.photo, alt: `Photo actuelle : ${o.nom}`, width: 96, height: 96 }) : null,
    champ(`${px}-photo`, o?.photo ? 'Remplacer la photo' : 'Photo (facultative)', fichier, 'Jamais de papiers, de nom ni de numéro visibles. Évitez de montrer le détail qui vous permet de vérifier le propriétaire. La photo est effacée quand l’objet est rendu.'),
    o?.photo ? interrupteur(`${px}-sans-photo`, 'Retirer la photo (elle est effacée)', false) : null,
    elt('button', { type: 'submit' }, libelle));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (k) => form.querySelector(`#${px}-${k}`).value.trim();
    const sansPhoto = form.querySelector(`#${px}-sans-photo`)?.checked ?? false;
    envoyer(async () => {
      let photo = sansPhoto ? null : o?.photo_media ?? null;
      if (fichier.files[0] && !sansPhoto) {
        const { envoyerPhoto } = await import('./compression.js');
        photo = (await envoyerPhoto('', fichier.files[0], 'objet', `Photo : ${v('nom')}`)).id;
      }
      return { nom: v('nom'), lieu: v('lieu') || null, trouve_le: v('date'), rendu: o?.rendu ?? false, photo_media: photo };
    });
  });
  return form;
}

CHARGEURS['onglet-objets-trouves'] = async function objetsTrouves(p) {
  const { objets } = await api('objets-trouves');
  const st = etat('objets-etat');
  const ecrire = (message, o, corps) => agir(st, message, () => api(`objets-trouves/${o.id}`, 'PUT', corps), () => recharger(p));
  const ligne = (o) => {
    const px = `obj-${o.id.slice(0, 8)}`;
    const change = { nom: o.nom, lieu: o.lieu, trouve_le: o.trouve_le, rendu: !o.rendu };
    return elt('li', {},
      elt('span', { class: 'titre', texte: o.nom }),
      elt('span', { class: 'meta', texte: `trouvé le ${jourDate(o.trouve_le)}${o.lieu ? ` · ${o.lieu}` : ''}` }),
      o.rendu
        ? bouton('Remettre dans la liste', () => ecrire('Objet de nouveau affiché.', o, change), { class: 'secondaire', 'aria-label': `Remettre dans la liste : ${o.nom}` })
        : bouton('Marquer comme rendu', () => ecrire('Objet rendu : il n’est plus affiché.', o, change), { 'aria-label': `Marquer comme rendu : ${o.nom}` }),
      o.rendu ? null : elt('details', {}, elt('summary', { texte: 'Modifier' }),
        formulaireObjet(px, o, 'Enregistrer les modifications', (corps) => agir(st, 'Objet mis à jour.', async () => api(`objets-trouves/${o.id}`, 'PUT', await corps()), () => recharger(p)))));
  };
  const attente = objets.filter((o) => !o.rendu);
  const rendus = objets.filter((o) => o.rendu);
  remplir(p, elt('h2', { texte: 'Objets trouvés' }), st,
    elt('p', { class: 'aide', texte: 'Les objets rapportés à la mairie s’affichent dans l’écran « Objets trouvés » de la commune, jusqu’à ce que vous les marquiez comme rendus.' }),
    elt('details', {}, elt('summary', { texte: 'Ajouter un objet' }),
      formulaireObjet('obj-nouveau', null, 'Enregistrer l’objet', (corps) => agir(st, 'Objet enregistré.', async () => api('objets-trouves', 'POST', await corps()), () => recharger(p)))),
    elt('h3', { texte: `En attente de leur propriétaire (${attente.length})` }),
    attente.length ? elt('ul', { class: 'lignes' }, ...attente.map(ligne)) : vide('Aucun objet affiché.'),
    rendus.length ? elt('details', {}, elt('summary', { texte: `Objets rendus (${rendus.length})` }), elt('ul', { class: 'lignes' }, ...rendus.map(ligne))) : null);
};

CHARGEURS['onglet-marches'] = async function marches(p) {
  const { marches: liste, proposes } = await api('marches');
  const st = etat('marches-etat');
  const horaire = (m) => `${m.jours.map((j) => JOURS_COURTS[j - 1].toLowerCase()).join(', ')} · ${m.heure_debut}–${m.heure_fin}`;
  // Relevés par l’office de tourisme (décision 0067) : rien n’est affiché sans la mairie.
  const blocProposes = proposes.length ? [
    elt('h3', { texte: `Proposés par l’office de tourisme (${proposes.length})` }),
    elt('p', { class: 'aide', texte: 'Ces marchés figurent sur la page de l’office de tourisme. Vérifiez-les, puis ajoutez-les : ils s’afficheront avec le lien vers cette page. Si vous les modifiez ensuite, le lien disparaît.' }),
    elt('ul', { class: 'lignes' }, ...proposes.map((m) => elt('li', {},
      elt('span', { class: 'titre', texte: m.nom }),
      elt('span', { class: 'meta', texte: `${horaire(m)} · ${m.lieu} · relevé le ${jourDate(m.source.releve)}` }),
      elt('a', { href: m.source.url, rel: 'noopener', target: '_blank', texte: `${m.source.libelle} (nouvelle fenêtre)` }),
      bouton('Ajouter', () => agir(st, `« ${m.nom} » ajouté.`, () => api('marches/proposes', 'POST', { modele: m.id }), () => recharger(p)),
        { 'aria-label': `Ajouter « ${m.nom} » (${m.lieu})` })))),
  ] : [];
  const nouveau = formulaireMarche('mar-nouveau', null, 'Enregistrer le marché',
    (corps) => agir(st, 'Marché enregistré.', () => api('marches', 'POST', corps), () => recharger(p)));
  const ul = elt('ul', { class: 'lignes' });
  for (const m of liste) {
    const id = m.id.slice(0, 8);
    const periode = m.du ? `du ${jourDate(m.du)} au ${jourDate(m.au)}` : 'toute l’année';
    const annulations = elt('ul', {}, ...m.annulations.map((a) => elt('li', {},
      elt('span', { texte: `${jourDate(a.date)} : ${a.motif} ` }),
      bouton('Rétablir', () => agir(st, 'Date rétablie.', () => api(`marches/${m.id}/annulations?date=${a.date}`, 'DELETE'), () => recharger(p)),
        { class: 'secondaire', 'aria-label': `Rétablir le ${jourDate(a.date)} (« ${m.nom} »)` }))));
    ul.append(elt('li', {},
      elt('span', { class: 'titre', texte: m.nom }),
      elt('span', { class: 'meta', texte: `${horaire(m)} · ${periode} · ${m.actif ? 'affiché' : 'masqué'}${m.source ? ` · source : ${m.source.libelle}` : ''}` }),
      m.annulations.length ? annulations : null,
      elt('details', {}, elt('summary', { texte: 'Annuler une date' }), formulaireAnnulation(`mar-${id}-ann`, m, st, p)),
      elt('details', {}, elt('summary', { texte: 'Modifier' }),
        formulaireMarche(`mar-${id}`, m, 'Enregistrer les modifications',
          (corps) => agir(st, 'Marché mis à jour.', () => api(`marches/${m.id}`, 'PUT', corps), () => recharger(p))))));
  }
  remplir(p, elt('h2', { texte: 'Marchés' }), st,
    elt('p', { class: 'aide', texte: 'Les marchés saisis ici s’affichent dans l’écran « Marchés » de la commune et de tout le territoire. Un marché qui s’arrête se masque ; une date annulée reste affichée, avec son motif.' }),
    ...blocProposes,
    elt('details', {}, elt('summary', { texte: 'Ajouter un marché' }), nouveau),
    elt('h3', { texte: 'Marchés de la commune' }), liste.length ? ul : vide('Aucun marché.'));
};

// ---------------------------------------------------------------------------
// Territoire — Déchetteries : import « Mes déchets », création, modification,
// fermetures exceptionnelles (décision 0038).
const NOMS_JOURS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

// Horaires d’une saison : un groupe par jour, deux plages (ou plus si le site en a).
function horairesSaison(id, titre, horaires = []) {
  const fs = elt('fieldset', { id }, elt('legend', { texte: titre }));
  for (let jour = 1; jour <= 7; jour += 1) {
    const plages = horaires.filter((h) => h.jour === jour).sort((a, b) => a.ouverture.localeCompare(b.ouverture));
    const n = Math.max(2, plages.length);
    const g = elt('fieldset', { class: 'horaire', 'data-jour': jour }, elt('legend', { texte: NOMS_JOURS[jour - 1] }));
    for (let k = 0; k < n; k += 1) {
      for (const [cle, lib] of [['o', 'ouverture'], ['f', 'fermeture']]) {
        const iid = `${id}-${jour}-${cle}${k}`;
        g.append(elt('label', { class: 'heure', for: iid }, elt('span', { texte: `${lib} ${k + 1}` }),
          elt('input', { id: iid, type: 'time', 'data-k': `${cle}${k}`, value: plages[k]?.[lib] ?? '' })));
      }
    }
    fs.append(g);
  }
  return fs;
}
const lireHorairesSaison = (fs) => [...fs.querySelectorAll('fieldset.horaire')].flatMap((g) => {
  const jour = Number(g.dataset.jour); const sortie = [];
  for (let k = 0; g.querySelector(`[data-k="o${k}"]`); k += 1) {
    const o = g.querySelector(`[data-k="o${k}"]`).value; const f = g.querySelector(`[data-k="f${k}"]`).value;
    if (o || f) sortie.push({ jour, ouverture: o, fermeture: f });
  }
  return sortie;
});

function formulaireSite(px, s, libelle, envoyer) {
  const num = (v) => (v === undefined || v === null ? '' : String(v));
  const form = elt('form', { novalidate: true },
    champ(`${px}-nom`, 'Nom', entree(`${px}-nom`, { maxlength: 100, value: s?.nom ?? '' })),
    champ(`${px}-adresse`, 'Adresse', entree(`${px}-adresse`, { maxlength: 300, value: s?.adresse ?? '' })),
    champ(`${px}-lat`, 'Latitude', entree(`${px}-lat`, { inputmode: 'decimal', value: num(s?.latitude) }), 'En degrés décimaux, par exemple 47,84.'),
    champ(`${px}-lon`, 'Longitude', entree(`${px}-lon`, { inputmode: 'decimal', value: num(s?.longitude) })),
    champ(`${px}-be`, 'Début des horaires d’été (MM-JJ)', entree(`${px}-be`, { maxlength: 5, value: s?.bascule_ete ?? '' }), 'Par exemple 04-01 pour le 1ᵉʳ avril.'),
    champ(`${px}-bh`, 'Début des horaires d’hiver (MM-JJ)', entree(`${px}-bh`, { maxlength: 5, value: s?.bascule_hiver ?? '' })),
    horairesSaison(`${px}-ete`, 'Horaires d’été', s?.horaires_ete),
    horairesSaison(`${px}-hiver`, 'Horaires d’hiver', s?.horaires_hiver),
    champ(`${px}-dechets`, 'Déchets acceptés (un par ligne)', zoneTexte(`${px}-dechets`, { rows: 6 })),
    interrupteur(`${px}-actif`, 'Site ouvert au public', s?.actif ?? true),
    elt('button', { type: 'submit' }, libelle));
  form.querySelector(`#${px}-dechets`).value = (s?.dechets_acceptes ?? []).join('\n');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (k) => document.getElementById(`${px}-${k}`).value.trim();
    const nombre = (x) => (x === '' ? null : Number(x.replace(',', '.')));
    envoyer({
      nom: v('nom'), adresse: v('adresse'), latitude: nombre(v('lat')), longitude: nombre(v('lon')),
      bascule_ete: v('be'), bascule_hiver: v('bh'),
      horaires_ete: lireHorairesSaison(document.getElementById(`${px}-ete`)),
      horaires_hiver: lireHorairesSaison(document.getElementById(`${px}-hiver`)),
      dechets_acceptes: v('dechets').split('\n').map((x) => x.trim()).filter(Boolean),
      actif: document.getElementById(`${px}-actif`).checked,
    });
  });
  return form;
}

CHARGEURS['onglet-dechetteries'] = async function dechetteries(p) {
  const { dechetteries: sites } = await api('territoire/dechetteries');
  const st = etat('dechetteries-etat');
  const rapport = elt('div', { id: 'import-rapport' });

  const imp = elt('form', { id: 'importer-dechetteries', novalidate: true },
    champ('imp-adresse', 'Adresse de la page « Mes déchets » (Publidata)', entree('imp-adresse', { type: 'url', maxlength: 500 }),
      'La page qui liste les déchetteries, par exemple …/collectes/123456/equipements/. Un site de même nom est mis à jour, les fermetures sont conservées.'),
    elt('button', { type: 'submit' }, 'Importer les déchetteries'));
  imp.addEventListener('submit', async (e) => {
    e.preventDefault();
    st.textContent = 'Import en cours…';
    try {
      const r = await api('territoire/dechetteries/importer', 'POST', { adresse: document.getElementById('imp-adresse').value.trim() });
      await recharger(p);
      const z = document.getElementById('import-rapport');
      const ligne = (t) => elt('li', { texte: t });
      z.replaceChildren(elt('h3', { texte: 'Résultat de l’import' }), elt('ul', {},
        ...r.crees.map((n) => ligne(`Créée : ${n}`)), ...r.mis_a_jour.map((n) => ligne(`Mise à jour : ${n}`)),
        ...r.refuses.map((x) => ligne(`Non importée : ${x.nom} (${x.erreur})`)),
        ...r.avertissements.map((x) => ligne(`À vérifier — ${x.nom} : ${x.message}`))));
      document.getElementById('dechetteries-etat').textContent = `Import terminé : ${r.crees.length} créée(s), ${r.mis_a_jour.length} mise(s) à jour.`;
    } catch (err) {
      st.textContent = `Impossible : ${err.message}.`;
    }
  });

  const ajout = formulaireSite('nd', null, 'Créer la déchetterie', (corps) => agir(st, 'Déchetterie créée.',
    () => api('territoire/dechetteries', 'POST', corps), () => recharger(p)));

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
    const modif = formulaireSite(`md-${id}`, s, 'Enregistrer la déchetterie', (corps) => agir(st, 'Déchetterie enregistrée.',
      () => api(`territoire/dechetteries/${s.id}`, 'PUT', corps), () => recharger(p)));
    ul.append(elt('li', {},
      elt('span', { class: 'titre', texte: s.nom }),
      elt('span', { class: 'meta', texte: `${s.adresse}${s.actif === false ? ' · inactive' : ''}` }),
      s.fermetures.length ? fermetures : elt('p', { texte: 'Aucune fermeture exceptionnelle.' }),
      elt('details', {}, elt('summary', { texte: `Modifier ${s.nom}` }), modif),
      elt('details', {}, elt('summary', { texte: 'Ajouter une fermeture exceptionnelle' }), form)));
  }
  remplir(p, elt('h2', { texte: 'Déchetteries' }), st,
    elt('h3', { texte: 'Importer depuis « Mes déchets »' }), imp, rapport,
    elt('h3', { texte: 'Sites' }), sites.length ? ul : vide('Aucune déchetterie enregistrée.'),
    elt('details', {}, elt('summary', { texte: 'Ajouter une déchetterie à la main' }), ajout));
};

// ---------------------------------------------------------------------------
// Plateforme (super-admin) : anomalies reçues, supervision, territoires.
const LIB_ANOMALIE = { bug: 'Bug', amelioration: 'Demande d’amélioration' };

CHARGEURS['onglet-anomalies'] = async function anomalies(p) {
  const { anomalies: liste } = await api('plateforme/anomalies');
  const ul = elt('ul', { class: 'lignes' });
  for (const a of liste) {
    ul.append(elt('li', {},
      elt('span', { class: 'titre', texte: `${LIB_ANOMALIE[a.type] ?? a.type} · ${a.statut}` }),
      elt('span', { class: 'meta', texte: `${date(a.cree_le)} · ${a.auteur}${a.page ? ` · ${a.page}` : ''}${a.capture_media ? ' · capture jointe' : ''}` }),
      elt('p', { texte: a.description })));
  }
  remplir(p, elt('h2', { texte: 'Anomalies remontées par les admins' }),
    elt('p', { class: 'aide', texte: 'Envoyées depuis l’onglet « Anomalie » des consoles des communes et des intercommunalités.' }),
    liste.length ? ul : vide('Aucune anomalie.'));
};

CHARGEURS['onglet-supervision'] = async function supervision(p) {
  const [r, ia] = await Promise.all([api('plateforme/supervision'), api('plateforme/mel/consommation')]);
  // Consommation de Mistral par mois face au budget (MISTRAL_BUDGET_MENSUEL_EUR) :
  // au-delà, MEL cesse d’appeler l’IA jusqu’au mois suivant (décision 0027).
  const euros = (v) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(v);
  const mois = (m) => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m.slice(0, 10)}T00:00:00Z`));
  const nb = (v) => new Intl.NumberFormat('fr-FR').format(v);
  const courant = ia.mois[0] && ia.mois[0].mois.slice(0, 7) === new Date().toISOString().slice(0, 7) ? ia.mois[0] : null;
  const budget = ia.budget_mensuel_eur;
  const table = elt('table', { class: 'tableau' },
    elt('caption', { texte: 'Consommation de l’IA (Mistral), 12 derniers mois' }),
    elt('thead', {}, elt('tr', {}, ...['Mois', 'Appels', 'Jetons envoyés', 'Jetons reçus', 'Coût'].map((t) => elt('th', { scope: 'col', texte: t })))),
    elt('tbody', {}, ...ia.mois.map((m) => elt('tr', {},
      elt('th', { scope: 'row', texte: mois(m.mois) }), elt('td', { texte: nb(m.appels) }), elt('td', { texte: nb(m.jetons_entree) }),
      elt('td', { texte: nb(m.jetons_sortie) }), elt('td', { texte: euros(m.cout_eur) })))));
  // Mesures techniques (décision 0092). Les phrases viennent du serveur : les mêmes que dans le mail.
  const m = r.mesures;
  const enMo = (o) => `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(o / 1024 / 1024)} Mo`;
  const jourFr = (j) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${j}T00:00:00Z`));
  const technique = [
    elt('h3', { texte: 'Mesures techniques' }),
    elt('ul', { class: 'lignes', id: 'mesures-techniques' }, ...[
      ['Base de données', `${enMo(r.base.taille_mo * 1024 * 1024)}${r.base.limite_mo === null ? ' (limite non configurée)' : ` sur ${nb(r.base.limite_mo)} Mo (${Math.round(r.base.part * 100)} %)`}`],
      ['Photos, vidéos et documents', r.textes.fichiers],
      ['Mémoire du serveur (cette instance)', r.textes.memoire],
      ['Dernière sauvegarde vérifiée', r.textes.sauvegarde],
      ['Tendance', r.textes.tendance],
    ].map(([titre, valeur]) => elt('li', {}, elt('span', { class: 'titre', texte: titre }), elt('span', { class: 'meta', texte: valeur })))),
    m.fichiers.par_commune.length
      ? tableauDetail('Fichiers par commune', [['Commune ou territoire', (l) => l.nom], ['Fichiers', (l) => nb(l.nombre)], ['Taille', (l) => enMo(l.octets)]], m.fichiers.par_commune)
      : vide('Aucun fichier envoyé pour l’instant.'),
    tableauDetail('Plus grosses tables de la base (index compris)', [['Table', (l) => l.nom], ['Taille', (l) => enMo(l.octets)]], m.tables),
    m.releves.length
      ? tableauDetail('Relevé quotidien, 30 derniers jours', [['Jour', (l) => jourFr(l.jour)], ['Base', (l) => enMo(l.base)], ['Fichiers', (l) => enMo(l.fichiers)], ['Nombre de fichiers', (l) => nb(l.nombre)]], [...m.releves].reverse())
      : vide('Premier relevé quotidien à venir.'),
  ];
  remplir(p, elt('h2', { texte: 'Supervision' }), ...technique,
    elt('h3', { texte: 'Budget de l’IA' }),
    elt('p', { texte: !ia.ia_configuree || budget === null
      ? 'L’IA n’est pas configurée (clé, modèle, budget et prix Mistral requis) : MEL répond avec la FAQ et l’arbre seulement.'
      : `Ce mois-ci : ${euros(courant?.cout_eur ?? 0)} dépensés sur ${euros(budget)} (${Math.round(((courant?.cout_eur ?? 0) / budget) * 100)} %). Au-delà du budget, MEL n’appelle plus l’IA jusqu’au mois suivant.` }),
    ia.mois.length ? table : vide('Aucun appel à l’IA pour l’instant.'),
    elt('h3', { texte: 'Mail quotidien' }),
    elt('p', { class: 'aide', texte: 'Le contenu du mail quotidien, calculé maintenant.' }),
    elt('div', { class: 'rapport' }, ...r.texte.split('\n').map((l) => (l ? elt('p', { texte: l }) : null))));
};

CHARGEURS['onglet-territoires'] = async function territoires(p) {
  const { lignes } = await api('territoires');
  const st = etat('territoires-etat');
  const recharger = () => { charges.delete('onglet-territoires'); return CHARGEURS['onglet-territoires'](p); };
  // Ouvrir un territoire : 1. importer ses communes (référentiel officiel par
  // SIREN), 2. leur donner une adresse provisoire, 3. inviter son admin.
  const ul = elt('ul', { class: 'lignes' }, ...lignes.map((t) => {
    const id = t.id.slice(0, 8);
    const invit = elt('form', { novalidate: true },
      champ(`ti-nom-${id}`, 'Nom de l’admin du territoire', entree(`ti-nom-${id}`, { maxlength: 200, autocomplete: 'off' })),
      champ(`ti-mel-${id}`, 'Son e-mail', entree(`ti-mel-${id}`, { type: 'email', maxlength: 254, autocomplete: 'off' })),
      elt('button', { type: 'submit' }, 'Inviter'));
    invit.addEventListener('submit', (e) => {
      e.preventDefault();
      const email = document.getElementById(`ti-mel-${id}`).value.trim();
      agir(st, `Invitation envoyée à ${email}.`, () => api('plateforme/territoires/admins', 'POST', {
        territoire_id: t.id, email, nom: document.getElementById(`ti-nom-${id}`).value.trim(),
      }), recharger);
    });
    return elt('li', {},
      elt('span', { class: 'titre', texte: t.nom }),
      elt('span', { class: 'meta', texte: `SIREN ${t.siren}${t.fictif ? ' · fictif' : ''} · ${t.communes} commune${t.communes > 1 ? 's' : ''} · ${t.adresses} avec une adresse` }),
      elt('p', { texte: t.admins.length ? `Admin${t.admins.length > 1 ? 's' : ''} : ${t.admins.join(', ')}` : 'Aucun admin du territoire.' }),
      elt('div', { class: 'actions' },
        t.adresses < t.communes ? bouton('Créer les adresses provisoires', () => agir(st, `Adresses créées pour ${t.nom}.`, () => api('plateforme/territoires/adresses', 'POST', { territoire_id: t.id }), recharger), { 'aria-label': `Créer les adresses provisoires de ${t.nom}` }) : null,
        bouton('Mettre à jour les communes', () => agir(st, `Communes de ${t.nom} mises à jour.`, () => api(`referentiel/epci/${t.siren}`, 'POST', {}), recharger), { class: 'secondaire', 'aria-label': `Mettre à jour les communes de ${t.nom}` })),
      elt('details', {}, elt('summary', { texte: 'Inviter un admin du territoire' }), invit));
  }));
  const ajout = elt('form', { id: 'territoire-nouveau', novalidate: true },
    elt('h3', { texte: 'Ajouter un territoire' }),
    champ('territoire-siren', 'SIREN de l’intercommunalité', entree('territoire-siren', { inputmode: 'numeric', maxlength: 11, autocomplete: 'off' }),
      'Neuf chiffres. Le nom et les communes viennent du référentiel officiel (geo.api.gouv.fr) ; rien n’est saisi à la main.'),
    interrupteur('territoire-fictif', 'Territoire d’essai (données fictives, refusées en production ; toujours le cas en recette)', false),
    elt('button', { type: 'submit' }, 'Importer'));
  ajout.addEventListener('submit', (e) => {
    e.preventDefault();
    const siren = document.getElementById('territoire-siren').value.replace(/\s/g, '');
    let bilan = '';
    agir(st, 'Territoire importé.', async () => {
      const b = await api(`referentiel/epci/${encodeURIComponent(siren)}`, 'POST', { fictif: document.getElementById('territoire-fictif').checked });
      bilan = `${b.creees.length} commune(s) créée(s), ${b.mises_a_jour.length} mise(s) à jour${b.conflits.length ? `, ${b.conflits.length} déjà dans un autre territoire (${b.conflits.join(', ')})` : ''}`;
    }, recharger).then(() => { if (bilan) document.getElementById('territoires-etat').textContent = `Territoire importé : ${bilan}.`; });
  });
  remplir(p, elt('h2', { texte: 'Territoires' }),
    elt('p', { class: 'aide', texte: 'Ouvrir un territoire : l’importer par son SIREN, créer les adresses provisoires de ses communes, puis inviter son admin, qui invitera les mairies.' }),
    st,
    lignes.length ? ul : vide('Aucun territoire.'),
    ajout);
};


// Plateforme — Règles du PLU par zone (décisions 0013, 0026, 0049) : le
// super-admin seul les saisit (la base refuse tout autre rôle). Elles
// alimentent l’écran Urbanisme et la fiche de « Mon village en 3D ». Une
// nouvelle date d’approbation ajoute une version ; la même date la remplace.
let pluCommune = '';
// Consoles des mairies (décision 0071) : l’état de mise en place de chaque
// commune et l’entrée dans sa console, en contrôle (journalisé), sans e-mail.
CHARGEURS['onglet-mairies'] = async function mairies(p) {
  const { communes } = await api('plateforme/mairies');
  const st = etat('mairies-etat');
  const filtre = entree('mairies-filtre', { type: 'search', autocomplete: 'off' });
  const ouvrir = (c) => agir(st, `Ouverture de la console de ${c.nom}…`, async () => {
    const { url } = await api('plateforme/mairies/console', 'POST', { commune_id: c.id });
    window.location.assign(url);
  });
  const lignes = communes.map((c) => elt('li', { 'data-nom': `${c.nom} ${c.territoire}`.toLowerCase() },
    elt('span', { class: 'titre', texte: c.nom }),
    elt('span', { class: 'meta', texte: `${c.territoire} · ${c.statut}${c.adresse ? '' : ' · sans adresse'}` }),
    elt('p', {
      texte: c.admins.length
        ? `Admin${c.admins.length > 1 ? 's' : ''} : ${c.admins.join(', ')}${c.admin_vu_le ? ` · dernière connexion le ${date(c.admin_vu_le)}` : ' · jamais connecté'}`
        : 'Aucun admin de la commune.',
    }),
    c.adresse && ['active', 'en_arrivee'].includes(c.statut)
      ? elt('div', { class: 'actions' }, bouton('Ouvrir la console', () => ouvrir(c), { 'aria-label': `Ouvrir la console de ${c.nom}` }))
      : null));
  const ul = elt('ul', { class: 'lignes' }, ...lignes);
  filtre.addEventListener('input', () => {
    const v = filtre.value.trim().toLowerCase();
    for (const li of lignes) li.hidden = Boolean(v) && !li.dataset.nom.includes(v);
  });
  remplir(p, elt('h2', { texte: 'Consoles des mairies' }),
    elt('p', { class: 'aide', texte: 'Ouvrez la console d’une mairie pour contrôler sa mise en place : vous y voyez et agissez comme elle, et chaque action est inscrite au journal comme une intervention. Un clic sur « Me connecter » confirme l’entrée.' }),
    st,
    communes.length ? champ('mairies-filtre', 'Rechercher une commune', filtre) : null,
    communes.length ? ul : vide('Aucune commune.'));
};

CHARGEURS['onglet-plu'] = async function plu(p) {
  const { communes } = await api('plateforme/communes');
  const st = etat('plu-etat');
  const choix = elt('select', { id: 'plu-commune' }, elt('option', { value: '', texte: '— Choisir une commune —' }));
  const groupes = new Map();
  for (const c of communes) {
    if (!groupes.has(c.territoire)) { groupes.set(c.territoire, elt('optgroup', { label: c.territoire })); choix.append(groupes.get(c.territoire)); }
    groupes.get(c.territoire).append(elt('option', { value: c.id, selected: c.id === pluCommune, texte: `${c.nom} (${c.code_insee})` }));
  }
  const zone = elt('div', { id: 'plu-zone' });
  const afficher = async () => {
    pluCommune = choix.value;
    if (!pluCommune) { zone.replaceChildren(); return; }
    const { zones } = await api(`plateforme/plu?commune=${encodeURIComponent(pluCommune)}`);
    const nom = choix.selectedOptions[0].textContent;
    const form = formulairePlu(st, pluCommune, nom, () => afficher());
    const ul = elt('ul', { class: 'lignes' }, ...zones.map((z) => elt('li', {},
      elt('span', { class: 'titre', texte: `Zone ${z.zone}` }),
      elt('span', { class: 'meta', texte: `${z.regles.length} règle${z.regles.length > 1 ? 's' : ''} · approuvée le ${new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(new Date(`${z.approuve_le}T12:00:00Z`))}${z.versions > 1 ? ` · ${z.versions} versions` : ''}` }),
      elt('div', { class: 'actions' }, bouton('Modifier', () => { remplirPlu(form, z); form.querySelector('input').focus(); }, { 'aria-label': `Modifier la zone ${z.zone}` })))));
    zone.replaceChildren(
      elt('h3', { texte: `Zones saisies pour ${nom} (${zones.length})` }),
      zones.length ? ul : vide('Aucune règle saisie : l’écran Urbanisme et la carte 3D n’affichent que la zone, sans règle.'),
      form);
  };
  choix.addEventListener('change', () => afficher().catch((e) => { st.textContent = `Impossible : ${e.message}.`; }));
  remplir(p, elt('h2', { texte: 'Règles du PLU' }),
    elt('p', { class: 'aide', texte: 'Les règles de chaque zone, recopiées du règlement approuvé (rien d’autre : ce que l’habitant lit doit pouvoir se retrouver dans le document). Le code de zone s’écrit comme le Géoportail de l’Urbanisme le donne. Une nouvelle date d’approbation ajoute une version ; la même date remplace la version existante.' }),
    st,
    champ('plu-commune', 'Commune', choix));
  p.append(zone);
  if (pluCommune) await afficher();
};

function ligneRegle(r = {}) {
  const n = `plu-r-${Math.random().toString(36).slice(2, 8)}`;
  const f = elt('fieldset', { class: 'regle' },
    elt('legend', { texte: 'Règle' }),
    champ(`${n}-t`, 'Titre (ex. Hauteur maximale)', entree(`${n}-t`, { maxlength: 100, value: r.titre ?? '', 'data-role': 'titre' })),
    champ(`${n}-x`, 'Texte de la règle', zoneTexte(`${n}-x`, { rows: 3, maxlength: 4000, 'data-role': 'texte' })));
  f.querySelector('textarea').value = r.texte ?? '';
  f.append(bouton('Retirer cette règle', () => { const form = f.closest('form'); f.remove(); form?.dispatchEvent(new Event('input')); }, { class: 'secondaire' }));
  return f;
}

function remplirPlu(form, z) {
  form.querySelector('#plu-code').value = z.zone;
  form.querySelector('#plu-date').value = z.approuve_le;
  form.querySelector('#plu-doc').value = z.document_url;
  const regles = form.querySelector('.regles');
  regles.replaceChildren(...z.regles.map((r) => ligneRegle(r)));
  form.querySelector('h3').textContent = `Modifier la zone ${z.zone}`;
  form.dispatchEvent(new Event('input'));
}

function formulairePlu(st, commune, nom, recharger) {
  const regles = elt('div', { class: 'regles' }, ligneRegle());
  const form = elt('form', { id: 'plu-form', novalidate: true },
    elt('h3', { texte: 'Saisir une zone' }),
    champ('plu-code', 'Code de la zone', entree('plu-code', { maxlength: 20 }), 'Tel que le Géoportail le donne (ex. Ub, 1AU, N).'),
    champ('plu-date', 'Date d’approbation du règlement', entree('plu-date', { type: 'date' })),
    champ('plu-doc', 'Adresse du règlement (https)', entree('plu-doc', { type: 'url', maxlength: 500 })),
    regles,
    bouton('Ajouter une règle', () => { regles.append(ligneRegle()); regles.lastChild.querySelector('input').focus(); }, { class: 'secondaire' }),
    elt('button', { type: 'submit' }, 'Enregistrer la zone'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = {
      commune_id: commune,
      zone: form.querySelector('#plu-code').value.trim(),
      approuve_le: form.querySelector('#plu-date').value,
      document_url: form.querySelector('#plu-doc').value.trim(),
      regles: [...regles.querySelectorAll('fieldset')].map((f) => ({
        titre: f.querySelector('[data-role="titre"]').value.trim(), texte: f.querySelector('[data-role="texte"]').value.trim(),
      })).filter((r) => r.titre || r.texte),
    };
    agir(st, `Zone ${v.zone} enregistrée pour ${nom}.`, () => api('plateforme/plu', 'POST', v), recharger);
  });
  suivreModifs(form);
  return form;
}

// Ouverture : l’onglet de l’adresse, sinon le premier. En fin de fichier :
// tous les chargeurs doivent être déclarés avant.
// Ouverture : l’onglet de l’adresse, sinon le premier.
if (onglets.length) {
  const demande = onglets.find((o) => `#${o.getAttribute('aria-controls')}` === location.hash.split('/')[0]);
  ouvrir(demande ?? onglets[0]);
}
