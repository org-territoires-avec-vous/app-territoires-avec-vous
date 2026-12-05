// Coquille de la PWA (T05, T13).
//
// Service worker : portée = répertoire de la page (« ./ ») ; deux communes sur
// une même adresse partagée (/commune-a/, /commune-b/) ont deux service
// workers, donc deux applications installables et deux abonnements push.
//
// Actualités : deux onglets distincts, « Ma commune » et celui du territoire (à
// son nom, lu dans l’API : aucun nom écrit ici) ; bandeau du territoire sur
// l’accueil si la mairie l’a choisi. Abonnements séparés « Ma commune » / « Mon
// territoire ».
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
const json = (chemin, options) => fetch(chemin, options).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
const dateFr = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }).format(new Date(d));

function carte(p) {
  return el('article', { class: 'publication' },
    el('h3', { texte: p.titre }),
    el('p', { class: 'date', texte: p.publie_le ? `Publié le ${dateFr(p.publie_le)}` : '' }),
    el('p', { texte: p.corps }));
}

function remplir(panneau, publications) {
  panneau.replaceChildren(...(publications.length ? publications.map(carte) : [el('p', { texte: 'Aucune actualité pour le moment.' })]));
}

async function actualites() {
  const zone = $('#actualites');
  if (!zone) return;
  const [commune, territoire] = await Promise.all([json('api/publications'), json('api/publications?onglet=territoire')]);
  const onglets = [
    { id: 'commune', libelle: 'Ma commune', donnees: commune.publications },
    { id: 'territoire', libelle: territoire.territoire ?? 'Territoire', donnees: territoire.publications },
  ];
  const liste = el('div', { role: 'tablist', 'aria-label': 'Actualités' });
  const panneaux = [];
  const boutons = onglets.map((o, i) => {
    const b = el('button', { type: 'button', role: 'tab', id: `onglet-${o.id}`, 'aria-controls': `panneau-${o.id}`, 'aria-selected': String(i === 0), tabindex: i === 0 ? '0' : '-1', texte: o.libelle });
    const p = el('div', { role: 'tabpanel', id: `panneau-${o.id}`, 'aria-labelledby': `onglet-${o.id}`, tabindex: '0' });
    if (i !== 0) p.hidden = true;
    remplir(p, o.donnees);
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
  zone.replaceChildren(el('h2', { texte: 'Actualités' }), liste, ...panneaux);
}

// Agenda (T23) : événements à venir de la commune et ceux du territoire qu’elle relaie.
const quand = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(new Date(d));
async function agenda() {
  const zone = $('#agenda');
  if (!zone) return;
  let r;
  try { r = await json('api/agenda'); } catch {
    zone.replaceChildren(el('h2', { texte: 'Agenda' }), el('p', { texte: INDISPONIBLE }));
    return;
  }
  zone.replaceChildren(el('h2', { texte: 'Agenda' }), ...(r.evenements.length ? r.evenements.map((e) => el('article', { class: 'publication' },
    el('h3', { texte: e.titre }),
    el('p', { class: 'date', texte: e.debut ? quand(e.debut) : 'Date indisponible' }),
    ...(e.lieu ? [el('p', { texte: `Lieu : ${e.lieu}` })] : []),
    ...(e.corps ? [el('p', { texte: e.corps })] : []))) : [el('p', { texte: 'Aucun événement à venir.' })]));
}

async function bandeau() {
  const zone = $('#bandeau-territoire');
  if (!zone) return;
  const a = await json('api/accueil');
  if (!a.bandeau?.length) { zone.hidden = true; return; }
  zone.replaceChildren(el('h2', { texte: a.territoire ?? 'Territoire' }), el('ul', {}, ...a.bandeau.map((p) => el('li', { texte: p.titre }))));
  zone.hidden = false;
}

// La clé publique VAPID en base64url → octets.
const octets = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function notifications() {
  const zone = $('#notifications');
  const reg = await enregistrement;
  if (!zone || !reg?.pushManager || !('Notification' in window)) return;
  let cle;
  try { ({ cle } = await json('api/push/cle')); } catch { return; }
  const messageEtat = el('p', { role: 'status' });
  const caseCommune = el('input', { type: 'checkbox', id: 'notif-commune', checked: '' });
  const caseTerritoire = el('input', { type: 'checkbox', id: 'notif-territoire', checked: '' });
  const bouton = el('button', { type: 'button', texte: 'Recevoir les notifications' });
  bouton.addEventListener('click', async () => {
    try {
      if ((await Notification.requestPermission()) !== 'granted') { messageEtat.textContent = 'Notifications refusées par le navigateur.'; return; }
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: octets(cle) });
      const s = sub.toJSON();
      await json('api/push/abonnement', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: s.endpoint, keys: s.keys, ma_commune: caseCommune.checked, mon_territoire: caseTerritoire.checked }),
      });
      messageEtat.textContent = 'Préférences de notification enregistrées.';
    } catch {
      messageEtat.textContent = 'Abonnement impossible pour le moment.';
    }
  });
  zone.replaceChildren(
    el('h2', { texte: 'Notifications' }),
    el('p', {}, caseCommune, el('label', { for: 'notif-commune', texte: ' Ma commune' })),
    el('p', {}, caseTerritoire, el('label', { for: 'notif-territoire', texte: ' Mon territoire' })),
    bouton, messageEtat,
  );
  zone.hidden = false;
}

// Signalements (T14) : sans compte. Le jeton de suivi reste sur l’appareil.
const CLE_SUIVI = 'tav_signalements';
const jetons = () => { try { return JSON.parse(localStorage.getItem(CLE_SUIVI) ?? '[]'); } catch { return []; } };
const champ = (id, libelle, controle) => el('p', {}, el('label', { for: id, texte: libelle }), controle);

async function envoyerPhotoSignalement(fichier) {
  const { compresser } = await import('./compression.js');
  const blob = await compresser(fichier);
  const d = await json('api/signalements/photo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: blob.type, taille: blob.size }) });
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
      return el('li', {}, el('strong', { texte: `${s.categorie} : ${s.statut_libelle}` }),
        ...s.reponses.map((r) => el('p', { texte: `Réponse de la mairie (${dateFr(r.le)}) : ${r.texte}` })));
    } catch { return null; }
  }));
  const visibles = items.filter(Boolean);
  if (visibles.length) zone.append(el('h3', { texte: 'Mes signalements' }), el('ul', {}, ...visibles));
}

async function signaler() {
  const zone = $('#signaler');
  if (!zone) return;
  let categories;
  try { ({ categories } = await json('api/signalements/categories')); } catch {
    zone.replaceChildren(el('h2', { texte: 'Signaler un problème' }), el('p', { texte: INDISPONIBLE }));
    return;
  }
  if (!categories.length) {
    zone.replaceChildren(el('h2', { texte: 'Signaler un problème' }), el('p', { texte: 'Les signalements ne sont pas encore ouverts dans cette commune.' }));
    return;
  }
  const select = el('select', { id: 'sig-categorie', name: 'categorie', required: '' }, ...categories.map((c) => el('option', { value: c.id, texte: c.libelle })));
  const description = el('textarea', { id: 'sig-description', name: 'description', required: '', maxlength: '2000', rows: '4' });
  const photo = el('input', { id: 'sig-photo', name: 'photo', type: 'file', accept: 'image/*' });
  const position = el('input', { id: 'sig-position', type: 'checkbox' });
  const contact = el('input', { id: 'sig-contact', name: 'contact', type: 'text', maxlength: '200', autocomplete: 'email' });
  const etat = el('p', { role: 'status' });
  const form = el('form', { novalidate: '' },
    champ('sig-categorie', 'Catégorie', select),
    champ('sig-description', 'Description', description),
    champ('sig-photo', 'Photo (facultative)', photo),
    el('p', {}, position, el('label', { for: 'sig-position', texte: ' Joindre ma position' })),
    champ('sig-contact', 'Contact (facultatif : e-mail ou téléphone, si la mairie doit vous joindre)', contact),
    el('button', { type: 'submit', texte: 'Envoyer le signalement' }), etat);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!description.value.trim()) { etat.textContent = 'Décrivez le problème avant d’envoyer.'; description.focus(); return; }
    etat.textContent = 'Envoi en cours…';
    try {
      const corps = { categorie: select.value, description: description.value };
      if (contact.value.trim()) corps.contact = contact.value.trim();
      if (photo.files[0]) corps.photo_cle = await envoyerPhotoSignalement(photo.files[0]);
      if (position.checked && navigator.geolocation) {
        const p = await new Promise((ok, ko) => navigator.geolocation.getCurrentPosition(ok, ko, { timeout: 10_000 }));
        corps.latitude = p.coords.latitude; corps.longitude = p.coords.longitude;
      }
      const sub = await (await enregistrement)?.pushManager?.getSubscription();
      if (sub) corps.endpoint = sub.endpoint;
      const r = await json('api/signalements', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
      localStorage.setItem(CLE_SUIVI, JSON.stringify([...jetons(), { jeton: r.jeton, le: new Date().toISOString() }]));
      form.reset();
      etat.textContent = 'Signalement envoyé. Merci : la mairie en est informée.';
    } catch {
      etat.textContent = 'Envoi impossible pour le moment. Réessayez plus tard.';
    }
  });
  zone.replaceChildren(el('h2', { texte: 'Signaler un problème' }), form);
  await suivi(zone);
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
  let e;
  try { e = await json('api/environnement'); } catch {
    zone.replaceChildren(el('h2', { texte: 'Météo et alertes' }), el('p', { texte: INDISPONIBLE }));
    return;
  }
  zone.replaceChildren(
    el('h2', { texte: 'Météo et alertes' }),
    bloc('Vigilance météo', e.vigilance, (v) => [
      el('p', { texte: `Vigilance ${v.couleur} pour le département.` }),
      ...(v.phenomenes.length ? [el('ul', {}, ...v.phenomenes.map((p) => el('li', { texte: `${p.phenomene} : ${p.couleur}` })))] : []),
    ]),
    bloc('Crues', e.crues, (c) => [el('p', { texte: `Vigilance crues : ${c.couleur}.` })]),
    bloc('Météo', e.meteo, (m) => [
      el('p', { texte: [ciel(m.actuel.code), `Température : ${degres(m.actuel.temperature)}`].filter(Boolean).join(' · ') }),
      el('ul', {}, ...m.jours.map((j) => el('li', { texte: `${jourFr(j.date)} : ${[ciel(j.code), j.min === null || j.max === null ? 'températures indisponibles' : `${Math.round(j.min)} à ${Math.round(j.max)} °C`].filter(Boolean).join(', ')}` }))),
    ]),
    bloc('Restrictions d’eau', e.eau, (w) => [
      el('p', { texte: w.niveau === null ? 'Plusieurs zones de restriction concernent la commune.' : `Niveau au point de la mairie : ${w.libelle}.` }),
      ...(w.plusieurs_zones ? [el('p', {}, 'Vérifiez les règles à votre adresse sur ', el('a', { href: w.lien, rel: 'noopener', target: '_blank', texte: 'vigieau.gouv.fr (nouvelle fenêtre)' }), '.')] : []),
    ]),
    bloc('Risques connus sur la commune', e.risques, (r) => [
      r.risques.length ? el('ul', {}, ...r.risques.map((x) => el('li', { texte: x }))) : el('p', { texte: 'Aucun risque recensé par Géorisques.' }),
    ]),
  );
}

// Déchetteries (T16) : la plus proche de la mairie d’abord, ouverte ou fermée.
const plagesTexte = (plages) => plages.map((p) => `${p.ouverture.replace(':', ' h ')} – ${p.fermeture.replace(':', ' h ')}`).join(', ');
function site(d, premier) {
  const e = d.etat;
  const statut = e.fermeture ? `Fermée exceptionnellement (${e.fermeture.motif})` : e.ouverte ? 'Ouverte' : 'Fermée';
  return el('article', { class: 'publication' },
    el(premier ? 'h3' : 'h4', { texte: d.nom }),
    el('p', {}, el('strong', { texte: statut }), d.distance_km === null ? '' : ` · à ${String(d.distance_km).replace('.', ',')} km de la mairie`),
    el('p', { texte: e.aujourdhui.length ? `Aujourd’hui (${e.jour}) : ${plagesTexte(e.aujourdhui)}` : `Aujourd’hui (${e.jour}) : fermée` }),
    el('p', { texte: d.adresse }),
    ...(d.dechets_acceptes.length ? [el('p', { texte: `Déchets acceptés : ${d.dechets_acceptes.join(', ')}` })] : []));
}

async function dechets() {
  const zone = $('#dechets');
  if (!zone) return;
  let r;
  try { r = await json('api/dechetteries'); } catch {
    zone.replaceChildren(el('h2', { texte: 'Déchetteries' }), el('p', { texte: INDISPONIBLE }));
    return;
  }
  if (!r.dechetteries.length) { zone.replaceChildren(el('h2', { texte: 'Déchetteries' }), el('p', { texte: 'Aucune déchetterie renseignée par le territoire.' })); return; }
  const [premier, ...autres] = r.dechetteries;
  zone.replaceChildren(el('h2', { texte: 'Déchetteries' }), site(premier, true),
    ...(autres.length ? [el('h3', { texte: 'Autres déchetteries' }), ...autres.map((d) => site(d, false))] : []));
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
  zone.replaceChildren(el('h2', { texte: 'Urbanisme' }), ...blocs);
  if (!u.sans_plu && navigator.geolocation) {
    const b = el('button', { type: 'button', texte: 'Voir la zone à ma position' });
    b.addEventListener('click', () => navigator.geolocation.getCurrentPosition(async (p) => {
      try { rendreUrbanisme(zone, await json(`api/urbanisme?latitude=${p.coords.latitude}&longitude=${p.coords.longitude}`), true); } catch { /* zone inchangée */ }
    }, () => {}, { timeout: 10_000 }));
    zone.append(b);
  }
}

async function urbanismeAccueil() {
  const zone = $('#urbanisme');
  if (!zone) return;
  try { rendreUrbanisme(zone, await json('api/urbanisme'), false); } catch {
    zone.replaceChildren(el('h2', { texte: 'Urbanisme' }), el('p', { texte: INDISPONIBLE }));
  }
}

// MEL (T18) : FAQ, arbre de la commune, puis l’IA si la plateforme l’a ouverte.
// Une réponse générée est signalée comme telle : à vérifier auprès de la mairie.
function arbreMel(noeuds) {
  return el('ul', {}, ...noeuds.map((n) => el('li', {}, n.enfants
    ? el('details', {}, el('summary', { texte: n.titre }), arbreMel(n.enfants))
    : el('details', {}, el('summary', { texte: n.titre }), el('p', { texte: n.reponse })))));
}

async function mel() {
  const zone = $('#mel');
  if (!zone) return;
  const question = el('input', { id: 'mel-question', name: 'question', type: 'text', maxlength: '500', autocomplete: 'off' });
  const reponse = el('div', { role: 'status' });
  const form = el('form', { novalidate: '' },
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
  zone.replaceChildren(el('h2', { texte: 'Poser une question à MEL' }), form);
  try {
    const { arbre } = await json('api/mel/arbre');
    if (arbre?.noeuds?.length) zone.append(el('h3', { texte: 'Questions fréquentes' }), arbreMel(arbre.noeuds));
  } catch { /* sans arbre, le formulaire suffit */ }
}

// Une panne d’une partie n’empêche pas les autres (chacune attrape la sienne).
for (const f of [bandeau, actualites, agenda, mel, meteo, dechets, urbanismeAccueil, signaler, notifications]) f().catch(() => {});
