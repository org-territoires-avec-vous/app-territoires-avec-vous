// Alertes météo sur le téléphone (décision 0093, reprise de MAT :
// sendWeatherPush et weatherAlertSignature de lib/meteo.js). La vigilance
// Météo-France du département est envoyée aux abonnés dont le niveau choisi est
// atteint. Une alerte (niveau, phénomène, fin) part une seule fois ; l’heure de
// DÉBUT n’en fait pas partie : Météo-France l’avance au fil de l’alerte.
import { avantContexte, withContext } from '../db/contexte.js';
import { envoyerA } from './push.js';

const ICONES = { 2: '🟡', 3: '🟠', 4: '🔴' };
const quand = (iso) => {
  const d = new Date(iso ?? NaN);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
};

export const signatureVigilance = (v) => [v.level, v.phenomenon_id, v.end ?? ''].join('|');

export function chargeVigilance(v, departement, maintenant = new Date()) {
  const debut = Date.parse(v.start ?? '') > maintenant.getTime() ? quand(v.start) : null;
  const fin = quand(v.end);
  const phenomene = v.phenomenon_label.charAt(0).toUpperCase() + v.phenomenon_label.slice(1);
  return {
    titre: `${ICONES[v.level] ?? '⚠️'} Vigilance ${v.color_label} — ${departement}`,
    corps: [phenomene, debut && `Début ${debut}`, fin && `Fin ${fin}`].filter(Boolean).join(' · '),
    ecran: 'meteo',
  };
}

export async function tacheVigilance(pool, envoyerPush, sources, { maintenant = new Date() } = {}) {
  if (!envoyerPush || !sources?.alertesVigilance) return [];
  const { rows } = await avantContexte(pool, (q) => q.query('SELECT territoire_id, departement FROM app.vigilance_a_suivre()'));
  const resultats = [];
  for (const departement of new Set(rows.map((r) => r.departement))) {
    try {
      const v = await sources.vigilanceMat({ departement });
      if (!v || !(v.level >= 2)) continue;
      // Destinataires lus AVANT de réserver : une panne de la base ici laisse l’alerte à retenter.
      const groupes = [];
      for (const { territoire_id: territoire } of rows.filter((r) => r.departement === departement)) {
        const ctx = { role: 'systeme', territoire, commune: null };
        const { rows: abonnes } = await withContext(pool, ctx, (q) => q.query(
          `SELECT a.id, a.endpoint, a.cle_p256dh, a.cle_auth
             FROM push_abonnement a JOIN commune c ON c.id = a.commune_id
            WHERE a.territoire_id = $1 AND btrim(c.departement) = $2 AND a.vigilance_min <= $3 AND a.echec_le IS NULL`,
          [territoire, departement, v.level]));
        if (abonnes.length) groupes.push({ ctx, abonnes });
      }
      const nom = await sources.departement(departement).catch(() => `département ${departement}`);
      const { rows: [r] } = await avantContexte(pool, (q) => q.query('SELECT app.reserver_vigilance($1, $2) AS ok', [departement, signatureVigilance(v)]));
      if (!r.ok) continue;
      const charge = chargeVigilance(v, nom, maintenant);
      for (const g of groupes) resultats.push({ departement, niveau: v.level, ...(await envoyerA(pool, envoyerPush, g.ctx, g.abonnes, charge)) });
    } catch (e) {
      // Un département en panne ne prive pas les autres de leur alerte.
      console.error(`alertes météo (${departement}) : ${e.message}`);
    }
  }
  return resultats;
}
