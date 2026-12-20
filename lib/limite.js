// Limite de débit, par clé (adresse IP et commune) : borne les envois anonymes
// (signalements, photos, questions…) d’un même client.
//
// Le compteur est EN BASE (décision 0078, migration 0059) : partagé par toutes
// les instances. En mémoire, chaque instance avait le sien, et la limite était
// multipliée par le nombre d’instances (jusqu’à trois aux pics, décision 0053).
// La base ne garde qu’une empreinte salée de la clé, jamais l’adresse IP.
//
// creerLimite({ nom, max, fenetreMs }) → async (q, cle) → vrai si la demande
// passe (et elle est comptée), faux si la limite est atteinte.
//   • q : l’exécuteur d’un withContext déjà ouvert (le contrôle se fait dans la
//     transaction de la route, sans prendre une seconde connexion au pool) ;
//   • nom : sépare deux limites qui partageraient la même clé.
import { avantContexte } from '../db/contexte.js';

export function creerLimite({ nom, max, fenetreMs }) {
  if (!nom) throw new TypeError('creerLimite : nom attendu');
  if (!Number.isInteger(max) || max < 1) throw new TypeError('creerLimite : max entier ≥ 1 attendu');
  const secondes = Math.max(1, Math.ceil(fenetreMs / 1000));
  return async (q, cle) => {
    const { rows: [r] } = await q.query('SELECT app.limite_debit($1, $2, $3) AS ok', [`${nom}|${cle}`, max, secondes]);
    return r.ok === true;
  };
}

// Hors d’une transaction ouverte (route qui n’a pas encore de contexte) : le
// contrôle prend sa propre transaction, courte. La fonction d’entrée est
// SECURITY DEFINER : aucun contexte n’est nécessaire.
export function limiteHorsContexte(obtenirPool, limite) {
  return (cle) => avantContexte(obtenirPool(), (q) => limite(q, cle));
}

// Tâche horaire : efface les fenêtres finies.
export async function purgerLimites(pool) {
  const { rows: [r] } = await avantContexte(pool, (q) => q.query('SELECT app.limite_debit_purger() AS n'));
  return r.n;
}
