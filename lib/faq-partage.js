// FAQ de MEL partagée (T28, décision 0057) : rapprochement des entrées des
// communes par leurs MOTS PORTEURS (le moteur de MEL, lib/mel.js), pour dire à
// l’intercommunalité qui a déjà sa propre réponse, et repérer les candidates.
import { motsSignificatifs } from './mel.js';

// Deux questions sont « la même » si les mots porteurs de l’une sont tous dans
// l’autre (deux mots au moins), dans un sens ou dans l’autre.
export function memeQuestion(a, b) {
  const ma = motsSignificatifs(a); const mb = motsSignificatifs(b);
  const inclus = (x, y) => x.length >= 2 && x.every((m) => y.includes(m));
  return inclus(ma, mb) || inclus(mb, ma);
}

// Communes (autres que l’origine) qui ont une entrée active à la même question.
export function communesAyantReponse(question, entrees, communeOrigine) {
  const noms = new Set();
  for (const e of entrees) {
    if (e.commune_id && e.commune_id !== communeOrigine && e.active && memeQuestion(question, e.question)) noms.add(e.commune);
  }
  return [...noms].sort((x, y) => x.localeCompare(y, 'fr'));
}

// Suggestions : groupes d’entrées proches présentes dans au moins deux communes,
// sans entrée du territoire à la même question ni proposition en attente.
export function suggestions(entrees, { territoire = [], enAttente = [] } = {}) {
  const libres = entrees.filter((e) => e.commune_id && e.active
    && !territoire.some((t) => memeQuestion(t.question, e.question))
    && !enAttente.some((p) => memeQuestion(p.question, e.question)));
  const groupes = [];
  for (const e of libres) {
    const g = groupes.find((x) => x.some((y) => memeQuestion(y.question, e.question)));
    if (g) g.push(e); else groupes.push([e]);
  }
  return groupes
    .map((g) => ({ question: g[0].question, communes: [...new Set(g.map((e) => e.commune))].sort((x, y) => x.localeCompare(y, 'fr')) }))
    .filter((s) => s.communes.length >= 2);
}

const texte = (v) => (typeof v === 'string' ? v.trim() : '');

export function lireProposition(b = {}) {
  const commentaire = texte(b.commentaire);
  if (commentaire.length > 500) return { erreur: 'commentaire : 500 caractères au plus' };
  return { commentaire: commentaire || null };
}

export function lireValidation(b = {}) {
  const question = texte(b.question); const reponse = texte(b.reponse);
  if (!question || question.length > 300 || !reponse || reponse.length > 2000) return { erreur: 'question (300 caractères) et réponse (2000) attendues' };
  return { question, reponse };
}

export function lireRefus(b = {}) {
  const motif = texte(b.motif);
  if (!motif || motif.length > 500) return { erreur: 'motif du refus obligatoire (500 caractères au plus)' };
  return { motif };
}
