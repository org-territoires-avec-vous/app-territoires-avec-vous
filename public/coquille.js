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

// Une panne d’une partie n’empêche pas les autres (chacune attrape la sienne).
for (const f of [bandeau, actualites, notifications]) f().catch(() => {});
