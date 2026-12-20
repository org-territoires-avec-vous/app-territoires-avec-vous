// « C’est mon entreprise / mon association » et « Mon association n’y est pas »
// (T31, décision 0068). SIRET et n° RNA sont publics : la preuve est un code à
// 6 chiffres, envoyé à l’adresse déjà vérifiée de la fiche, sinon à celle
// que la fiche porte (site de la commune), sinon à celle que la personne
// saisit (db/migrations/0047_annuaire_interesses.sql). Dans ce dernier cas un
// retrait n’est qu’un masque, que la mairie lève en un clic ; chaque geste lui
// est nommé dans un mail quotidien. Rien n’attend sa validation.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { avantContexte, withContext } from '../db/contexte.js';

const EMAIL = /^[^\s@,]{1,64}@[^\s@,]{1,253}\.[^\s@,]+$/;
const CLE = /^(siret:[0-9]{14}|nom:[a-z0-9 ]{1,200}|rna:W[0-9A-Z]{9})$/;
const TELEPHONE = /^[0-9+ .()-]{6,30}$/;
export const ACTIONS = ['completer', 'retirer', 'declarer'];

export const empreinte = (s) => createHash('sha256').update(s).digest();
export const nouveauCode = () => String(randomInt(0, 1e6)).padStart(6, '0');
export const nouvelleDemande = () => randomBytes(24).toString('base64url');

const texte = (v, max) => {
  if (v === undefined || v === null) return { v: '' };
  if (typeof v !== 'string') return { erreur: true };
  const t = v.trim();
  return t.length > max ? { erreur: true } : { v: t };
};

// Lit et vérifie une demande. Renvoie { erreur } ou la demande normalisée.
export function lireDemande(b) {
  const genre = b?.genre;
  const action = b?.action;
  if (!['association', 'entreprise'].includes(genre) || !ACTIONS.includes(action)) return { erreur: 'demande inconnue' };
  if (action === 'declarer' && genre !== 'association') return { erreur: 'seule une association se déclare' };
  const identifiant = String(b?.identifiant ?? '').replace(/\s/g, '').toUpperCase();
  if (genre === 'entreprise' && !/^[0-9]{14}$/.test(identifiant)) return { erreur: 'numéro SIRET attendu (14 chiffres)' };
  if (genre === 'association' && !/^W[0-9A-Z]{9}$/.test(identifiant)) return { erreur: 'numéro RNA attendu (W suivi de 9 caractères)' };
  const email = String(b?.email ?? '').trim().toLowerCase();
  if (email && (email.length > 254 || !EMAIL.test(email))) return { erreur: 'adresse e-mail invalide' };
  const cle = action === 'declarer' ? `rna:${identifiant}` : String(b?.cle ?? '');
  if (!CLE.test(cle)) return { erreur: 'fiche inconnue' };

  const donnees = {};
  if (action !== 'retirer') {
    const champs = {
      description: texte(b?.description, 1000), telephone: texte(b?.telephone, 30),
      email: texte(b?.email_public, 254), site: texte(b?.site, 500),
    };
    if (Object.values(champs).some((c) => c.erreur)) return { erreur: 'champ trop long' };
    if (champs.telephone.v && !TELEPHONE.test(champs.telephone.v)) return { erreur: 'téléphone invalide' };
    if (champs.email.v && !EMAIL.test(champs.email.v)) return { erreur: 'adresse e-mail publique invalide' };
    if (champs.site.v && !/^https:\/\/[^\s]+$/.test(champs.site.v)) return { erreur: 'site attendu en https' };
    for (const [k, c] of Object.entries(champs)) if (c.v) donnees[k] = c.v;
    if (action === 'declarer') {
      const nom = texte(b?.nom, 200);
      const activite = texte(b?.activite, 200);
      if (nom.erreur || !nom.v || activite.erreur) return { erreur: 'nom de l’association attendu (200 caractères au plus)' };
      donnees.nom = nom.v;
      if (activite.v) donnees.activite = activite.v;
    } else if (!Object.keys(donnees).length) {
      return { erreur: 'au moins un renseignement à ajouter' };
    }
  }
  return { genre, action, cle, identifiant, email, donnees };
}

const VERBES = {
  completer: 'compléter la fiche', retirer: 'retirer la fiche', declarer: 'publier la fiche',
};

export function mailCode(commune, nom, action, code) {
  const lisible = `${code.slice(0, 3)} ${code.slice(3)}`;
  return {
    sujet: `Votre code : ${lisible} (annuaire de ${commune})`,
    texte: [
      `Une demande a été faite pour ${VERBES[action]} « ${nom} » dans l’annuaire de l’application de ${commune}.`,
      '', `Code à saisir dans l’application : ${lisible}`, '',
      'Ce code est valable 15 minutes. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message : rien ne change sans le code.',
    ].join('\n'),
  };
}

const LIBELLES = {
  completer: 'Fiches complétées', retirer: 'Retraits demandés (fiches masquées)', declarer: 'Associations déclarées',
};

export function texteRecap(commune, adresse, evenements) {
  if (!evenements.length) return null;
  const lien = adresse ? `https://${adresse}admin#onglet-annuaire` : 'la console d’administration';
  const l = [`Annuaire de ${commune} : modifications faites par les entreprises et les associations`, ''];
  for (const action of ACTIONS) {
    const lot = evenements.filter((e) => e.action === action);
    if (!lot.length) continue;
    l.push(`${LIBELLES[action]} (${lot.length})`);
    for (const e of lot) l.push(`   • ${e.nom} (${e.genre}) — par ${e.par_email}`);
    l.push('');
  }
  l.push('Rien n’est à valider : ces modifications sont déjà publiées.',
    `Pour masquer une fiche, ou rétablir une fiche retirée à tort (« Afficher à nouveau ») : ${lien}`);
  return l.join('\n');
}

// Mail quotidien à la mairie : les gestes d’avant aujourd’hui (heure de Paris),
// marqués envoyés par une seule requête (sûr à plusieurs instances) ; remis à
// envoyer si le mail échoue.
export async function envoyerRecapAnnuaire(pool, envoyerMail) {
  const { rows: communes } = await avantContexte(pool, (q) => q.query('SELECT territoire_id, commune_id FROM app.annuaire_communes_a_signaler()'));
  const resultats = [];
  for (const c of communes) {
    const ctx = { role: 'systeme', territoire: c.territoire_id, commune: c.commune_id };
    const lot = await withContext(pool, ctx, async (q) => {
      const { rows: evenements } = await q.query(
        `UPDATE annuaire_evenement SET notifie_le = now()
          WHERE commune_id = $1 AND notifie_le IS NULL
            AND le < (date_trunc('day', now() AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris')
         RETURNING id, genre, nom, action, par_email, le`, [c.commune_id],
      );
      evenements.sort((x, y) => x.le - y.le);
      const { rows: [co] } = await q.query('SELECT nom FROM commune WHERE id = $1', [c.commune_id]);
      const { rows: [d] } = await q.query(
        `SELECT hote || chemin AS adresse FROM domaine WHERE commune_id = $1 ORDER BY (type = 'provisoire'), cree_le LIMIT 1`, [c.commune_id],
      );
      const { rows: admins } = await q.query(
        `SELECT DISTINCT u.email FROM role_attribution r JOIN utilisateur u ON u.id = r.utilisateur_id
          WHERE r.role = 'admin_commune' AND r.commune_id = $1 AND u.actif`, [c.commune_id],
      );
      return { evenements, commune: co?.nom ?? '', adresse: d?.adresse ?? null, emails: admins.map((x) => x.email) };
    });
    const corps = texteRecap(lot.commune, lot.adresse, lot.evenements);
    if (!corps || !lot.emails.length || !envoyerMail) {
      resultats.push({ commune_id: c.commune_id, envoye: false, evenements: lot.evenements.length });
      continue;
    }
    try {
      await envoyerMail({ a: lot.emails.join(', '), sujet: `Annuaire : modifications des intéressés (${lot.commune})`, texte: corps });
      resultats.push({ commune_id: c.commune_id, envoye: true, evenements: lot.evenements.length });
    } catch (e) {
      await withContext(pool, ctx, (q) => q.query('UPDATE annuaire_evenement SET notifie_le = NULL WHERE id = ANY($1)', [lot.evenements.map((x) => x.id)]));
      console.error(`Annuaire : récapitulatif non envoyé (${e.message})`);
      resultats.push({ commune_id: c.commune_id, envoye: false, erreur: e.message });
    }
  }
  return resultats;
}
