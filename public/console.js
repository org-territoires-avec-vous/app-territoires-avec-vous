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
