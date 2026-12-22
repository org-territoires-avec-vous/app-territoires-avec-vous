// Invitation hors du territoire (décision 0077) : quand la position de la
// visite tombe dans une commune qu’aucune intercommunalité de cette
// installation ne sert, l’écran « Autour de moi » (décision 0085) propose à
// l’habitant d’écrire à SA mairie, depuis SA messagerie (lien mailto).
//
//   • L’adresse de la mairie vient de l’Annuaire de l’administration
//     (service-public.fr), lue par le serveur comme pour la fiche commune
//     (décision 0021). Jamais devinée : sans adresse trouvée, pas de bouton.
//   • Aucun envoi par le serveur, aucune écriture : seule une mémoire de
//     processus (code INSEE → adresse publique de la mairie) évite de relire
//     l’Annuaire à chaque position. La position n’y entre pas.
//   • Panne ou lenteur de l’Annuaire ⇒ invitation sans bouton, jamais d’attente
//     au-delà de DELAI_MS.

const DELAI_MS = 6_000;
const VIE_MS = 24 * 3600_000; // une adresse trouvée (ou son absence)
const VIE_PANNE_MS = 10 * 60_000; // une panne : on réessaiera bientôt
const TAILLE = 500;

// Page d’arrivée du lien glissé dans le mail : une commune seule y trouve MAT,
// une intercommunalité y trouve TAV. Surchargeable (PAGE_PROPOSER_URL).
export const PAGE_PROPOSER = 'https://mairie-mezieres.github.io/mat-communes/proposer.html';

export function creerInvitation({ sourcesFiche = null, page = process.env.PAGE_PROPOSER_URL || PAGE_PROPOSER, maintenant = Date.now } = {}) {
  const memoire = new Map();
  const urlPage = /^https:\/\/[^\s]+$/.test(page ?? '') ? page : null;

  async function courriel(codeInsee) {
    const m = memoire.get(codeInsee);
    if (m && m.expire > maintenant()) return m.courriel;
    let valeur = null; let vie = VIE_MS;
    try {
      if (!sourcesFiche?.annuaire) throw new Error('Annuaire non configuré');
      let minuteur;
      const delai = new Promise((_, rejeter) => { minuteur = setTimeout(() => rejeter(new Error('Annuaire : délai dépassé')), DELAI_MS); });
      try {
        const r = await Promise.race([sourcesFiche.annuaire({ code_insee: codeInsee }), delai]);
        valeur = r?.champs?.email ?? null;
      } finally { clearTimeout(minuteur); }
    } catch (e) {
      console.error(`invitation, adresse de la mairie : ${e.message}`);
      vie = VIE_PANNE_MS;
    }
    if (memoire.size >= TAILLE) memoire.delete(memoire.keys().next().value);
    memoire.set(codeInsee, { courriel: valeur, expire: maintenant() + vie });
    return valeur;
  }

  // { courriel, page, depuis } : courriel = null ⇒ pas de bouton, la phrase seule.
  return async function invitation(codeInsee, depuis) {
    return { courriel: await courriel(codeInsee), page: urlPage, depuis: depuis ?? null };
  };
}
