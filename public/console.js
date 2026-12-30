// Console d’administration (T19) : remontée d’une anomalie au super-admin,
// avec la page concernée et, depuis un espace communal, une capture d’écran.
const form = document.getElementById('anomalie');
const etat = document.getElementById('anomalie-etat');
const json = async (chemin, options) => {
  const r = await fetch(chemin, options);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};
const poster = (chemin, corps) => json(chemin, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });

if (form) {
  const page = document.getElementById('anomalie-page');
  if (!page.value) page.value = document.referrer || location.href;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const description = document.getElementById('anomalie-description');
    if (!description.value.trim()) { etat.textContent = 'Décrivez l’anomalie avant d’envoyer.'; description.focus(); return; }
    etat.textContent = 'Envoi en cours…';
    try {
      const corps = { type: document.getElementById('anomalie-type').value, page: page.value, description: description.value };
      const fichier = document.getElementById('anomalie-capture')?.files[0];
      if (fichier) {
        const envoi = await poster('api/admin/fichiers/envoi', { usage: 'anomalie', type: fichier.type, taille: fichier.size });
        const r = await fetch(envoi.url, { method: 'PUT', headers: envoi.en_tetes, body: fichier });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        corps.capture_cle = envoi.cle;
      }
      await poster('api/admin/anomalies', corps);
      form.reset();
      page.value = document.referrer || location.href;
      etat.textContent = 'Merci : l’anomalie est transmise au super-admin.';
    } catch {
      etat.textContent = 'Envoi impossible pour le moment. Réessayez plus tard.';
    }
  });
}

// Formulaire d’arrivée (T20) : étapes, calendrier type, fin du parcours, kit
// de lancement. Chaque étape validée est enregistrée côté serveur : la page
// reprend le parcours où il s’est arrêté.
const zoneArrivee = document.getElementById('arrivee');
const elt = (nom, attrs = {}, ...enfants) => {
  const e = document.createElement(nom);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'texte') e.textContent = v; else e.setAttribute(k, v); }
  e.append(...enfants);
  return e;
};
const envoyer = async (chemin, methode, corps) => {
  const r = await fetch(chemin, { method: methode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps ?? {}) });
  const donnees = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(donnees.erreur ?? `HTTP ${r.status}`);
  return donnees;
};
const jour = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }).format(new Date(d));
const jourCalendrier = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
const STATUTS = { importee: 'importée', en_arrivee: 'en arrivée', active: 'active', suspendue: 'suspendue' };
const OU = {
  contrat: { page: 'admin?contrat=lire', libelle: 'Lire le contrat' },
  identite: { onglet: 'apparence', libelle: 'Apparence' },
  adresse: { texte: 'Fait par l’intercommunalité (adresse de l’application).' },
  admins: { texte: 'Les administrateurs sont invités par l’intercommunalité (onglet Communes de sa console).' },
  fiche: { onglet: 'mairie', libelle: 'Fiche mairie' },
  faq: { onglet: 'mel', libelle: 'MEL' },
  signalements: { onglet: 'notifications', libelle: 'Notifications' },
  tuiles: { onglet: 'apparence', libelle: 'Apparence' },
  documents: { texte: 'Les documents officiels arrivent dans une prochaine version : validez si rien n’est à publier.' },
  salles_services: { onglet: 'mairie', libelle: 'Fiche mairie' },
};

async function arrivee(message = '') {
  let e;
  try { e = await json('api/admin/arrivee'); } catch {
    zoneArrivee.replaceChildren(elt('h2', { id: 'arrivee-titre', texte: 'Arrivée de la commune' }), elt('p', { texte: 'Information indisponible pour l’instant.' }));
    return;
  }
  const etat = elt('p', { role: 'status', texte: message });
  const agir = (fn) => async () => {
    etat.textContent = 'Enregistrement…';
    try { await arrivee(await fn()); } catch (err) { etat.textContent = `Impossible : ${err.message}.`; }
  };
  const etapes = elt('ol', { class: 'etapes' }, ...e.etapes.map((x) => {
    const li = elt('li', { class: 'carte' }, elt('strong', { texte: x.libelle }), x.obligatoire ? ' (obligatoire)' : ' (facultative)');
    const lignes = [x.faite_le ? `Validée le ${jour(x.faite_le)}.` : 'À faire.'];
    if (x.manque) lignes.push(`Ce qui manque : ${x.manque}.`);
    if (x.code === 'faq') lignes.push(`${x.nombre} question(s) sur ${x.attendu}.`);
    li.append(elt('p', { texte: lignes.join(' ') }));
    // Où cela se fait : l’onglet de la console, ou l’intercommunalité.
    const ou = OU[x.code];
    if (ou?.onglet && document.getElementById(`tab-${ou.onglet}`)) {
      const aller = elt('button', { type: 'button', class: 'secondaire', texte: `Ouvrir « ${ou.libelle} »` });
      aller.addEventListener('click', () => document.getElementById(`tab-${ou.onglet}`).click());
      li.append(aller, ' ');
    } else if (ou?.page) {
      li.append(elt('a', { href: ou.page, texte: ou.libelle }), ' ');
    } else if (ou?.texte) li.append(elt('p', { class: 'meta', texte: ou.texte }));
    // Le contrat s’accepte sur sa page, il ne se valide pas ici.
    if ((!x.faite_le || x.manque) && !ou?.page) {
      const b = elt('button', { type: 'button', texte: 'Valider cette étape' });
      b.addEventListener('click', agir(async () => { await envoyer('api/admin/arrivee/valider', 'POST', { etape: x.code }); return 'Étape validée.'; }));
      li.append(b);
    }
    return li;
  }));
  const date = elt('input', { id: 'arrivee-lancement', type: 'date', value: e.lancement ?? '' });
  const enregistrer = elt('button', { type: 'button', texte: 'Enregistrer la date' });
  enregistrer.addEventListener('click', agir(async () => { await envoyer('api/admin/arrivee/lancement', 'PUT', { date: date.value || null }); return 'Date enregistrée.'; }));
  const calendrier = e.calendrier
    ? elt('ul', {}, ...e.calendrier.map((j) => elt('li', { texte: `${j.jalon}, ${jourCalendrier(j.date)} : ${j.libelle}` })))
    : elt('p', { texte: 'Choisissez la date de lancement pour obtenir le calendrier.' });
  const terminer = elt('button', { type: 'button', texte: 'Terminer l’arrivée' });
  terminer.addEventListener('click', agir(async () => { await envoyer('api/admin/arrivee/terminer', 'POST'); return 'Arrivée terminée : l’application est active.'; }));
  const kit = elt('div');
  const preparer = elt('button', { type: 'button', texte: 'Préparer le kit de lancement' });
  preparer.addEventListener('click', async () => {
    try {
      const k = await json('api/admin/arrivee/kit');
      const qr = elt('div', { class: 'qr' });
      qr.innerHTML = k.qr_svg; // SVG produit par le serveur (lib/arrivee.js), libellés échappés.
      const affiche = elt('a', { href: URL.createObjectURL(new Blob([k.affiche_html], { type: 'text/html' })), download: 'affiche.html', texte: 'Télécharger l’affiche à imprimer' });
      kit.replaceChildren(qr, elt('p', { texte: k.adresse }), affiche,
        elt('label', { for: 'arrivee-article', texte: 'Article pour le bulletin municipal' }),
        elt('textarea', { id: 'arrivee-article', rows: '10', readonly: '' }, k.article));
    } catch {
      kit.replaceChildren(elt('p', { texte: 'Kit indisponible : la commune doit d’abord avoir une adresse.' }));
    }
  });
  const obligatoires = e.etapes.filter((x) => x.obligatoire);
  const faites = obligatoires.filter((x) => x.faite_le && !x.manque).length;
  zoneArrivee.replaceChildren(
    elt('h2', { id: 'arrivee-titre', texte: 'Mise en service de l’application' }),
    elt('div', { class: 'carte' },
      elt('p', { texte: 'C’est la liste de ce qu’il faut préparer avant d’annoncer l’application aux habitants. Chaque étape se fait dans l’onglet indiqué ; revenez ici la valider : la console vérifie elle-même que c’est fait.' }),
      elt('p', { texte: 'Si elle n’est pas terminée, l’application fonctionne quand même pour les habitants, mais la commune reste « en arrivée » : l’intercommunalité voit qu’elle n’est pas prête, et la surveillance quotidienne de la plateforme ne la suit pas encore. Une fois les étapes obligatoires faites, « Terminer » la passe « active ».' })),
    elt('p', { class: 'role', texte: `Statut : ${STATUTS[e.statut] ?? e.statut} · étapes obligatoires faites : ${faites} / ${obligatoires.length}` }),
    etapes,
    elt('h3', { texte: 'Calendrier' }), elt('label', { for: 'arrivee-lancement', texte: 'Date de lancement auprès des habitants' }), date, enregistrer, calendrier,
    ...(e.statut === 'en_arrivee' ? [elt('h3', { texte: 'Fin du parcours' }),
      elt('p', { texte: e.peut_terminer ? 'Toutes les étapes obligatoires sont faites.' : `Étapes obligatoires restantes : ${e.obligatoires_restantes.length}.` }), terminer] : []),
    elt('h3', { texte: 'Kit de lancement' }), preparer, kit, etat,
  );
}
if (zoneArrivee) arrivee().catch(() => {});
