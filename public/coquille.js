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
//
// L’essentiel (décision 0031) : logique pure dans essentiel.js (testée à part).
import { ambiance, etatMairie, fetes, heureDeParis, heureFr, libelleJours, pictoMeteo } from './essentiel.js';
import { feteDuJour, libelleFete } from './fete-du-jour.js';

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
  const d = r?.dechetteries?.[0];
  if (!d) { ecrire('carte-dechets', INDISPO_COURT); ecrire('carte-dechets-detail', r ? 'Aucune déchetterie renseignée' : ''); return; }
  const e = d.etat;
  ecrire('carte-dechets', e.fermeture ? 'Déchetterie fermée' : e.ouverte ? 'Déchetterie ouverte' : 'Déchetterie fermée');
  ecrire('carte-dechets-detail', d.nom);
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

// Le ciel : couches décoratives générées (aucun texte), positions tirées au hasard.
const hasard = (min, max) => min + Math.random() * (max - min);
const COULEURS_FETE = ['#e63946', '#f4a261', '#2a9d8f', '#e9c46a', '#8ecae6', '#ffffff'];
function peindre(couche, effet) {
  const ajouter = (classe, n, style) => {
    for (let i = 0; i < n; i++) {
      const g = document.createElement('i');
      g.className = classe;
      Object.assign(g.style, style(i, n));
      couche.append(g);
    }
  };
  const chute = (min, max) => () => ({ left: `${hasard(0, 100)}%`, animationDuration: `${hasard(min, max)}s`, animationDelay: `-${hasard(0, max)}s` });
  const couleur = (i) => COULEURS_FETE[i % COULEURS_FETE.length];
  switch (effet) {
    case 'soleil': ajouter('soleil', 1, () => ({})); break;
    case 'etoiles': case 'etoiles-pales':
      ajouter(effet === 'etoiles' ? 'etoile' : 'etoile pale', effet === 'etoiles' ? 40 : 15, () => ({ left: `${hasard(0, 100)}%`, top: `${hasard(0, 100)}%`, animationDuration: `${hasard(1.5, 4)}s` }));
      break;
    case 'nuages': case 'couvert':
      ajouter('nuage', effet === 'couvert' ? 6 : 3, () => ({ top: `${hasard(0, 70)}%`, animationDuration: `${hasard(40, 80)}s`, animationDelay: `-${hasard(0, 80)}s` }));
      break;
    case 'pluie': ajouter('goutte', 45, chute(0.6, 1.2)); break;
    case 'orage': ajouter('goutte', 55, chute(0.5, 0.9)); ajouter('eclair', 1, () => ({})); break;
    case 'neige': ajouter('flocon', 40, chute(5, 11)); break;
    case 'brouillard': ajouter('brume', 3, (i) => ({ top: `${20 + i * 25}%`, animationDelay: `-${i * 12}s` })); break;
    case 'hiver': ajouter('givre', 25, chute(8, 14)); break;
    case 'noel': case 'nouvel-an': case 'musique':
      ajouter('ampoule', 16, (i, n) => ({ left: `${(i + 0.5) * (100 / n)}%`, background: couleur(i), animationDelay: `${(i % 3) * 0.4}s` }));
      if (effet === 'nouvel-an') ajouter('feu', 5, (i) => ({ left: `${hasard(10, 90)}%`, top: `${hasard(20, 60)}%`, color: couleur(i), animationDelay: `${hasard(0, 2.4)}s` }));
      break;
    case 'quatorze-juillet': {
      const tricolore = ['#1d4ed8', '#ffffff', '#dc2626'];
      ajouter('fanion', 18, (i, n) => ({ left: `${(i + 0.5) * (100 / n)}%`, borderTopColor: tricolore[i % 3] }));
      ajouter('feu', 4, (i) => ({ left: `${hasard(10, 90)}%`, top: `${hasard(25, 60)}%`, color: tricolore[i % 3], animationDelay: `${hasard(0, 2.4)}s` }));
      break;
    }
    case 'fete-locale':
      ajouter('fanion', 14, (i, n) => ({ left: `${(i + 0.5) * (100 / n)}%`, borderTopColor: couleur(i) }));
      ajouter('confetti', 20, (i) => ({ ...chute(4, 8)(), background: couleur(i) }));
      break;
    case 'printemps': ajouter('petale', 18, (i) => ({ ...chute(6, 11)(), background: i % 2 ? '#f9a8d4' : '#fde68a' })); break;
    case 'ete': ajouter('soleil', 1, () => ({})); break;
    case 'automne': ajouter('feuille', 18, (i) => ({ ...chute(6, 11)(), background: ['#c2410c', '#d97706', '#a16207'][i % 3] })); break;
    case 'paques': ajouter('oeuf', 6, (i, n) => ({ left: `${(i + 0.5) * (100 / n)}%`, background: couleur(i) })); break;
    case 'halloween': ajouter('chauve-souris', 5, () => ({ top: `${hasard(5, 50)}%`, animationDuration: `${hasard(12, 22)}s`, animationDelay: `-${hasard(0, 22)}s` })); break;
    default: break;
  }
}

let dernierCiel = { meteoDuJour: null, feteLocale: false };
function dessinerCiel(meteoDuJour, feteLocale, maintenant) {
  dernierCiel = { meteoDuJour, feteLocale };
  const zone = $('#essentiel');
  const couche = $('.entete .ciel');
  if (!couche) return;
  const p = heureDeParis(maintenant);
  const jour = meteoDuJour?.jours?.find((j) => j.date === p.date) ?? null;
  const a = ambiance({
    code: meteoDuJour?.actuel?.code ?? null, minutes: p.minutes,
    lever: jour?.lever ?? null, coucher: jour?.coucher ?? null, fetesDuJour: fetes(p, { feteLocale }),
  });
  zone.dataset.meteo = a.famille;
  zone.dataset.moment = a.moment;
  zone.dataset.effets = a.effets.join(' ');
  if (meteoDuJour) ecrire('carte-meteo-picto', pictoMeteo(meteoDuJour.actuel?.code ?? null, a.moment));
  couche.replaceChildren();
  // Rien n’est généré si l’habitant ou son téléphone demande moins d’animations.
  const reduit = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.animations === 'non';
  if (!reduit) for (const effet of a.effets) peindre(couche, effet);
}

async function essentiel() {
  if (!$('#essentiel')) return;
  const maintenant = new Date();
  ecrire('date-du-jour', new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }).format(maintenant));
  ecrire('fete-du-jour', libelleFete(feteDuJour(maintenant)));
  carteMairie(heureDeParis(maintenant));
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
const lirePerso = () => { try { return JSON.parse(localStorage.getItem(CLE_PERSO) ?? '{}') ?? {}; } catch { return {}; } };
function fenetres() {
  const lier = (bouton, dialogue) => {
    const b = $(bouton); const d = $(dialogue);
    if (!b || !d?.showModal) return;
    b.addEventListener('click', () => d.showModal());
    d.querySelector('.fermer')?.addEventListener('click', () => d.close());
    d.addEventListener('close', () => b.focus());
  };
  lier('#ouvrir-urgences', '#urgences');
  lier('#ouvrir-personnalisation', '#personnalisation');
  const form = $('#personnalisation form');
  if (!form) return;
  const perso = lirePerso();
  for (const nom of ['taille', 'theme', 'animations']) {
    const choisi = form.querySelector(`input[name="${nom}"][value="${perso[nom] ?? ''}"]`) ?? form.querySelector(`input[name="${nom}"][value=""]`);
    if (choisi) choisi.checked = true;
  }
  form.addEventListener('change', (e) => {
    const { name, value } = e.target;
    if (!['taille', 'theme', 'animations'].includes(name)) return;
    const p = { ...lirePerso(), [name]: value };
    if (value) document.documentElement.dataset[name] = value; else delete document.documentElement.dataset[name];
    try { localStorage.setItem(CLE_PERSO, JSON.stringify(p)); } catch { /* réglage valable pour cette visite seulement */ }
    if (name === 'animations') dessinerCiel(dernierCiel.meteoDuJour, dernierCiel.feteLocale, new Date());
  });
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
    if (ecran) {
      ecran.classList.add('ouvert');
      document.body.dataset.ecran = ecran.id;
      const titre = ecran.querySelector('h2');
      if ((cible === ecran || !cible) && titre) { titre.tabIndex = -1; titre.focus({ preventScroll: true }); window.scrollTo(0, 0); } else cible.scrollIntoView();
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
  window.addEventListener('hashchange', montrer);
  montrer();
}

// Installation (décision 0033) : comptée une fois par appareil, à la première
// ouverture de l’application installée (comme MAT) ; rien d’autre n’est envoyé.
const CLE_INSTALLATION = 'tav_installation';
async function installation() {
  const installee = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  if (!installee) return;
  try { if (localStorage.getItem(CLE_INSTALLATION)) return; } catch { return; }
  const r = await fetch('api/installation', { method: 'POST' });
  if (r.ok) try { localStorage.setItem(CLE_INSTALLATION, '1'); } catch { /* recompté à la prochaine ouverture */ }
}

// Une panne d’une partie n’empêche pas les autres (chacune attrape la sienne).
ecrans();
fenetres();
for (const f of [installation, essentiel, bandeau, actualites, agenda, mel, meteo, dechets, urbanismeAccueil, signaler, notifications]) f().catch(() => {});
