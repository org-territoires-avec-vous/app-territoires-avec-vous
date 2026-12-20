// Contrôle sur le catalogue des clés étrangères (T03, décision 0018).
//
// ⛔ Une FK simple ignore la RLS : `REFERENCES media` laisse un signalement de A
// pointer la photo de B. Toute FK vers une donnée communale porte donc la commune
// dans la clé, et toute FK vers une donnée du territoire porte le territoire.
//
// Règles, pour chaque FK d’un schéma :
//   • vers une table exemptée (référentiel de la plateforme) ou vers territoire : libre ;
//   • vers commune : la table qui porte territoire_id doit l’inclure
//     (commune_id, territoire_id) → commune (id, territoire_id) ;
//   • vers une table qui porte commune_id : la clé inclut commune_id → commune_id ;
//   • sinon, vers une table qui porte territoire_id : la clé inclut territoire_id.
// Et : toute table qui porte territoire_id ET commune_id référence
// commune (id, territoire_id), sans quoi une ligne pourrait se dire de A et de T2.
import { EXEMPTEES } from './rls.js';

// FK dont la cible est en partie hors commune ; chaque exception dit ce qu’elle exige.
export const EXCEPTIONS_FK = new Map([
  ['territoire.logo_media+id', { exige: null, raison: 'média du territoire : (logo_media, id) → media (id, territoire_id)' }],
  ['publication_cible.publication_id', { exige: 'territoire', raison: 'publication du territoire (commune_id NULL)' }],
  ['publication_relai.publication_id', { exige: 'territoire', raison: 'publication du territoire (commune_id NULL)' }],
  ['mel_question.faq_id', { exige: null, raison: 'FAQ de la commune, du territoire ou de la plateforme (NULL)' }],
  ['faq_proposition.entree_id', { exige: 'territoire', raison: 'entrée de la FAQ du territoire (commune_id NULL), T28 : (entree_id, territoire_id) → faq_entree (id, territoire_id)' }],
  ['anomalie.capture_media', { exige: null, raison: 'capture privée, lue par le seul super-admin' }],
  ['signalement.push_abonnement+commune_origine_id', { exige: null, raison: 'abonnement de la commune d’ORIGINE, composite sur elle : (push_abonnement, commune_origine_id) → push_abonnement (id, commune_id), décision 0056 (test : signalement-territoire)' }],
]);

export async function defautsFk(client, schema = 'public', { exemptees = EXEMPTEES, exceptions = EXCEPTIONS_FK } = {}) {
  const { rows: fks } = await client.query(
    `SELECT l.relname AS locale, r.relname AS cible,
            array_agg(la.attname::text ORDER BY k.i) AS cols_locales,
            array_agg(ra.attname::text ORDER BY k.i) AS cols_cibles
       FROM pg_constraint co
       JOIN pg_class l ON l.oid = co.conrelid
       JOIN pg_class r ON r.oid = co.confrelid
       JOIN pg_namespace n ON n.oid = l.relnamespace
       CROSS JOIN LATERAL unnest(co.conkey, co.confkey) WITH ORDINALITY AS k(lk, rk, i)
       JOIN pg_attribute la ON la.attrelid = co.conrelid AND la.attnum = k.lk
       JOIN pg_attribute ra ON ra.attrelid = co.confrelid AND ra.attnum = k.rk
      WHERE co.contype = 'f' AND n.nspname = $1
      GROUP BY co.oid, l.relname, r.relname
      ORDER BY l.relname, co.conname`,
    [schema],
  );
  const { rows: cols } = await client.query(
    `SELECT c.relname AS table, a.attname AS col
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
        AND a.attname IN ('territoire_id', 'commune_id')`,
    [schema],
  );
  const porte = (table, col) => cols.some((x) => x.table === table && x.col === col);
  const inclut = (fk, col) => fk.cols_locales.some((lc, i) => lc === col && fk.cols_cibles[i] === col);

  const defauts = [];
  for (const fk of fks) {
    if (exemptees.has(fk.cible) || fk.cible === 'territoire') continue;
    const nom = `${fk.locale}.${fk.cols_locales.filter((c) => c !== 'commune_id' && c !== 'territoire_id').join('+') || fk.cols_locales.join('+')}`;
    let exige;
    if (exceptions.has(nom)) exige = exceptions.get(nom).exige;
    else if (fk.cible === 'commune') exige = porte(fk.locale, 'territoire_id') ? 'territoire' : null;
    else if (porte(fk.cible, 'commune_id')) exige = 'commune';
    else if (porte(fk.cible, 'territoire_id')) exige = 'territoire';
    else exige = null;

    if (exige === 'commune' && !inclut(fk, 'commune_id')) defauts.push(`${nom} → ${fk.cible} : FK simple, la clé doit inclure commune_id`);
    if (exige === 'territoire' && !inclut(fk, 'territoire_id')) defauts.push(`${nom} → ${fk.cible} : la clé doit inclure territoire_id`);
  }

  const doubles = [...new Set(cols.map((x) => x.table))]
    .filter((tb) => tb !== 'commune' && porte(tb, 'commune_id') && porte(tb, 'territoire_id'));
  for (const tb of doubles) {
    const ok = fks.some((fk) => fk.locale === tb && fk.cible === 'commune'
      && fk.cols_locales.length === 2
      && fk.cols_locales.some((lc, i) => lc === 'commune_id' && fk.cols_cibles[i] === 'id')
      && inclut(fk, 'territoire_id'));
    if (!ok) defauts.push(`${tb} : aucune FK (commune_id, territoire_id) → commune (id, territoire_id)`);
  }
  return defauts.sort();
}
