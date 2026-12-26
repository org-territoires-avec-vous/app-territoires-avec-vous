// Mesures techniques de la plateforme (décision 0092) : fichiers du stockage,
// plus grosses tables, mémoire de l’instance, dernière sauvegarde vérifiée,
// un relevé par jour de la base et des fichiers.
// Rien d’inventé : une mesure absente vaut null et s’écrit comme telle.
import { totalmem } from 'node:os';
import { withContext } from '../db/contexte.js';
import { heureDeParis } from './dechetteries.js';

const CTX = { role: 'super_admin' };
const JOUR = 86400_000;

// Limite : celle du conteneur si elle existe. Sans conteneur limité, Node rend 0
// ou un nombre démesuré : on dit alors « limite inconnue », jamais un pourcentage faux.
export function lireMemoire({ rss = process.memoryUsage.rss(), contrainte = process.constrainedMemory(), machine = totalmem() } = {}) {
  const limite = contrainte > 0 && contrainte <= machine ? contrainte : null;
  return { octets: rss, limite, part: limite ? rss / limite : null };
}

// Un seul relevé par jour, même à plusieurs instances. Vrai si c’est le nôtre.
export async function releverTechnique(pool, maintenant = new Date()) {
  const { rowCount } = await withContext(pool, CTX, (q) => q.query(
    `INSERT INTO releve_technique (jour, base_octets, fichiers_octets, fichiers_nombre)
     SELECT $1::date, pg_database_size(current_database()), coalesce(sum(taille_octets), 0), count(*) FROM media
     ON CONFLICT (jour) DO NOTHING`, [heureDeParis(maintenant).date],
  ));
  return rowCount === 1;
}

export async function lireMesures(q, maintenant = new Date()) {
  // Taille déclarée en base à l’envoi (relue sur l’objet) : pas d’inventaire du bucket.
  const { rows: parCommune } = await q.query(
    `SELECT m.commune_id, coalesce(c.nom, t.nom) AS nom, sum(m.taille_octets)::float8 AS octets, count(*)::int AS nombre
       FROM media m JOIN territoire t ON t.id = m.territoire_id LEFT JOIN commune c ON c.id = m.commune_id
      GROUP BY m.territoire_id, m.commune_id, c.nom, t.nom ORDER BY octets DESC, nom`,
  );
  const { rows: tables } = await q.query(
    `SELECT c.relname AS nom, pg_total_relation_size(c.oid)::float8 AS octets
       FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
      WHERE c.relkind = 'r' AND s.nspname = 'public' ORDER BY 2 DESC, 1 LIMIT 10`,
  );
  const { rows: [sauvegarde] } = await q.query('SELECT le, lignes::float8 AS lignes FROM sauvegarde ORDER BY le DESC LIMIT 1');
  const { rows: releves } = await q.query(
    `SELECT jour::text AS jour, base_octets::float8 AS base, fichiers_octets::float8 AS fichiers, fichiers_nombre AS nombre
       FROM releve_technique WHERE jour > $1::date - 30 ORDER BY jour`, [heureDeParis(maintenant).date],
  );
  const somme = (k) => parCommune.reduce((n, l) => n + l[k], 0);
  return {
    fichiers: { octets: somme('octets'), nombre: somme('nombre'), par_commune: parCommune },
    tables,
    memoire: lireMemoire(),
    sauvegarde: sauvegarde ? { ...sauvegarde, jours: joursDepuis(sauvegarde.le, maintenant) } : null,
    releves,
  };
}

// Jours de calendrier à Paris, pas une durée (hier 23 h ⇒ 1).
export function joursDepuis(le, maintenant = new Date()) {
  const jour = (d) => Date.parse(heureDeParis(new Date(d)).date);
  return Math.round((jour(maintenant) - jour(le)) / JOUR);
}

const nombre = (n, decimales = 0) => new Intl.NumberFormat('fr-FR', { minimumFractionDigits: decimales, maximumFractionDigits: decimales }).format(n);
export const mo = (octets) => `${nombre(octets / 1024 / 1024, 1)} Mo`;
const signe = (octets) => (octets < 0 ? `− ${mo(-octets)}` : `+ ${mo(octets)}`);
const dateFr = (d) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }).format(new Date(d));
const quand = (jours) => (jours <= 0 ? 'aujourd’hui' : jours === 1 ? 'hier' : `il y a ${jours} jours`);

// Du plus ancien au plus récent relevé gardé ; un seul relevé n’est pas une tendance.
export function tendance(releves) {
  if (releves.length < 2) return null;
  const [a, b] = [releves[0], releves.at(-1)];
  return { depuis: a.jour, base: b.base - a.base, fichiers: b.fichiers - a.fichiers };
}

// Phrases communes au mail et à la console.
export function textesMesures(m) {
  const t = tendance(m.releves);
  return {
    fichiers: `${mo(m.fichiers.octets)}, ${nombre(m.fichiers.nombre)} fichier(s)`,
    memoire: `${mo(m.memoire.octets)}${m.memoire.limite === null ? ' (limite inconnue)' : ` sur ${mo(m.memoire.limite)} (${Math.round(m.memoire.part * 100)} %)`}`,
    sauvegarde: m.sauvegarde
      ? `${quand(m.sauvegarde.jours)} (${dateFr(m.sauvegarde.le)} à ${heureDeParis(new Date(m.sauvegarde.le)).heure}), ${nombre(m.sauvegarde.lignes)} lignes`
      : 'aucune enregistrée',
    tendance: t ? `base ${signe(t.base)}, fichiers ${signe(t.fichiers)} depuis le ${dateFr(`${t.depuis}T12:00:00Z`)}` : 'pas encore mesurable (deux relevés quotidiens au moins)',
  };
}
