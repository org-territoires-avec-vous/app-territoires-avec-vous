// Mail de correction de MEL (BF-55 ; T18). Quotidien, aux admins de la
// commune, et seulement s’il y a eu des questions : d’abord celles restées
// sans réponse, puis les réponses de l’IA « à vérifier », puis un résumé des
// réponses de l’arbre. « Valider » et « Corriger » se font dans la console ;
// la correction crée (ou modifie) l’entrée de FAQ de la commune, que MEL
// utilise dès la question suivante.
// Sûr à plusieurs instances : les questions sont marquées envoyées par une
// seule requête (UPDATE … RETURNING) ; une instance concurrente n’en reçoit aucune.
import { avantContexte, withContext } from '../db/contexte.js';

const CHAMPS_QUESTION = 'id, question, reponse, origine, a_verifier, cree_le';

export function texteCorrection(commune, adresse, questions) {
  const sans = questions.filter((q) => q.origine === 'aucune');
  const ia = questions.filter((q) => (q.origine === 'ia' || q.origine === 'cache') && q.a_verifier);
  const arbre = questions.filter((q) => q.origine === 'arbre');
  if (!sans.length && !ia.length && !arbre.length) return null;
  const lien = adresse ? `https://${adresse}admin#mel` : 'la console d’administration';
  const l = [`Questions posées à MEL à ${commune}`, ''];
  l.push(`1. Sans réponse (${sans.length})`);
  for (const q of sans) l.push(`   • ${q.question}`);
  l.push('', `2. Réponses de l’IA à vérifier (${ia.length})`);
  for (const q of ia) l.push(`   • ${q.question}`, `     Réponse donnée : ${q.reponse}`);
  l.push('', `3. Réponses de l’arbre (${arbre.length})`);
  for (const q of arbre) l.push(`   • ${q.question}`);
  l.push('', `Pour valider ou corriger une réponse : ${lien}`,
    'Une correction devient une réponse de la FAQ de la commune, utilisée par MEL dès la question suivante.',
    'Une question contenant des données personnelles peut y être supprimée.',
    'Les questions sont effacées au bout de 30 jours.');
  return l.join('\n');
}

export async function envoyerCorrections(pool, envoyerMail) {
  const { rows: communes } = await avantContexte(pool, (q) => q.query('SELECT territoire_id, commune_id FROM app.mel_communes_a_signaler()'));
  const resultats = [];
  for (const c of communes) {
    const ctx = { role: 'systeme', territoire: c.territoire_id, commune: c.commune_id };
    const lot = await withContext(pool, ctx, async (q) => {
      const { rows: questions } = await q.query(
        `UPDATE mel_question SET envoyee_le = now()
          WHERE commune_id = $1 AND envoyee_le IS NULL
            AND cree_le < (date_trunc('day', now() AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris')
         RETURNING ${CHAMPS_QUESTION}`, [c.commune_id],
      );
      questions.sort((x, y) => x.cree_le - y.cree_le);
      const { rows: [co] } = await q.query('SELECT nom FROM commune WHERE id = $1', [c.commune_id]);
      const { rows: [d] } = await q.query(
        `SELECT hote || chemin AS adresse FROM domaine WHERE commune_id = $1 ORDER BY (type = 'provisoire'), cree_le LIMIT 1`, [c.commune_id],
      );
      const { rows: admins } = await q.query(
        `SELECT DISTINCT u.email FROM role_attribution r JOIN utilisateur u ON u.id = r.utilisateur_id
          WHERE r.role = 'admin_commune' AND r.commune_id = $1 AND u.actif`, [c.commune_id],
      );
      return { questions, commune: co?.nom ?? '', adresse: d?.adresse ?? null, emails: admins.map((x) => x.email) };
    });
    const texte = texteCorrection(lot.commune, lot.adresse, lot.questions);
    if (!texte || !lot.emails.length || !envoyerMail) {
      resultats.push({ commune_id: c.commune_id, envoye: false, questions: lot.questions.length });
      continue;
    }
    try {
      await envoyerMail({ a: lot.emails.join(', '), sujet: `MEL : questions à vérifier (${lot.commune})`, texte });
      resultats.push({ commune_id: c.commune_id, envoye: true, questions: lot.questions.length });
    } catch (e) {
      // Mail perdu : les questions redeviennent « à envoyer » pour le passage suivant.
      await withContext(pool, ctx, (q) => q.query('UPDATE mel_question SET envoyee_le = NULL WHERE id = ANY($1)', [lot.questions.map((x) => x.id)]));
      console.error(`MEL : mail de correction non envoyé (${e.message})`);
      resultats.push({ commune_id: c.commune_id, envoye: false, erreur: e.message });
    }
  }
  return resultats;
}

export const purgerQuestions = (pool) => avantContexte(pool, (q) => q.query('SELECT app.purger_mel() AS n')).then((r) => r.rows[0].n);

// Correction : crée l’entrée de FAQ de la commune, ou modifie celle qu’une
// correction précédente de la même question a créée.
export function lireCorrection(b) {
  const reponse = typeof b?.reponse === 'string' ? b.reponse.trim() : '';
  const question = typeof b?.question === 'string' ? b.question.trim() : null;
  if (!reponse || reponse.length > 2000) return { erreur: 'réponse attendue (2000 caractères au plus)' };
  if (question !== null && (question.length < 3 || question.length > 500)) return { erreur: 'question : 3 à 500 caractères' };
  return { reponse, question };
}
