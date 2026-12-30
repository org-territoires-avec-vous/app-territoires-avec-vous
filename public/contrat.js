// Écran du contrat (décision 0095) : envoi de l’acceptation. Le texte est rendu
// par le serveur ; tout est revérifié par lui.
const form = document.getElementById('contrat-accepter');
if (form) {
  const etat = document.getElementById('contrat-etat');
  const qualite = document.getElementById('contrat-qualite');
  const habilitation = document.getElementById('contrat-habilitation');
  const bloc = document.getElementById('contrat-habilitation-bloc');
  const accorder = () => {
    bloc.hidden = qualite.value === 'maire' || qualite.value === '';
    habilitation.required = !bloc.hidden;
  };
  qualite.addEventListener('change', accorder);
  accorder();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const bouton = form.querySelector('button[type="submit"]');
    bouton.disabled = true;
    etat.textContent = 'Enregistrement…';
    try {
      const r = await fetch('api/admin/contrat/accepter', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          version: form.dataset.version, empreinte: form.dataset.empreinte,
          nom: form.elements.nom.value, qualite: qualite.value, habilitation: habilitation.value,
          lu: form.elements.lu.checked, habilite: form.elements.habilite.checked,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.erreur ?? `erreur ${r.status}`);
      location.assign(`admin?contrat=${d.email ? 'accepte' : 'accepte-sans-mail'}`);
    } catch (err) {
      etat.textContent = `Impossible : ${err.message}.`;
      bouton.disabled = false;
    }
  });
}
