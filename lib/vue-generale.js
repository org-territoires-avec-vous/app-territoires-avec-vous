// Vue générale de l’intercommunalité et de la plateforme (porteur, 19 décembre
// 2026) : les chiffres de la Vue générale d’une commune, commune par commune,
// avec leurs totaux. Lue sous la RLS du contexte : l’intercommunalité voit ses
// communes, le super-admin toutes. Aucun identifiant d’habitant : des compteurs.
const AUJOURDHUI = `(now() AT TIME ZONE 'Europe/Paris')::date`;

export async function vueGenerale(q) {
  const communes = (await q.query(
    `SELECT c.id, c.territoire_id, t.nom AS territoire, c.nom, c.statut::text AS statut, c.population,
            coalesce(v.mois, 0)::int AS visites, coalesce(v.precedent, 0)::int AS visites_precedent,
            coalesce(i.nombre, 0)::int AS installations,
            coalesce(a.ma_commune, 0)::int AS abonnes, coalesce(a.mon_territoire, 0)::int AS abonnes_territoire,
            (SELECT count(*) FROM signalement s WHERE s.commune_id = c.id AND s.cree_le > now() - interval '30 days')::int AS signalements,
            (SELECT count(*) FROM signalement s WHERE s.commune_id = c.id AND s.statut::text IN ('recu', 'en_cours')
                AND s.cree_le < now() - interval '7 days')::int AS attente,
            (SELECT count(*) FROM idee x WHERE x.commune_id = c.id AND x.cree_le > now() - interval '30 days')::int AS idees,
            (SELECT count(*) FROM mel_question m WHERE m.commune_id = c.id AND m.cree_le > now() - interval '30 days')::int AS mel,
            (SELECT count(*) FROM publication p WHERE p.commune_id = c.id AND p.canal = 'commune' AND p.statut = 'publiee'
                AND p.publie_le > now() - interval '30 days')::int AS publications
       FROM commune c
       JOIN territoire t ON t.id = c.territoire_id
       LEFT JOIN (SELECT commune_id, sum(valeur) FILTER (WHERE jour > ${AUJOURDHUI} - 30) AS mois,
                         sum(valeur) FILTER (WHERE jour <= ${AUJOURDHUI} - 30) AS precedent
                    FROM statistique_jour WHERE cle = 'visite' AND jour > ${AUJOURDHUI} - 60 GROUP BY commune_id) v ON v.commune_id = c.id
       LEFT JOIN commune_installation i ON i.commune_id = c.id
       LEFT JOIN app.abonnes_par_commune() a ON a.commune_id = c.id
      WHERE c.statut::text IN ('active', 'en_arrivee')
      ORDER BY visites DESC, c.nom`,
  )).rows;
  const jours = (await q.query(
    `SELECT j::date::text AS jour, coalesce(sum(s.valeur), 0)::int AS visites
       FROM generate_series(${AUJOURDHUI} - 29, ${AUJOURDHUI}, interval '1 day') j
       LEFT JOIN statistique_jour s ON s.jour = j::date AND s.cle = 'visite'
      GROUP BY j ORDER BY j`,
  )).rows;
  const ecrans = (await q.query(
    `SELECT substr(cle, 7) AS ecran, sum(valeur)::int AS ouvertures FROM statistique_jour
      WHERE cle LIKE 'ecran:%' AND jour > ${AUJOURDHUI} - 30 GROUP BY cle ORDER BY 2 DESC LIMIT 8`,
  )).rows;
  const somme = (lignes, k) => lignes.reduce((t, l) => t + (l[k] ?? 0), 0);
  const CHAMPS = ['visites', 'visites_precedent', 'installations', 'abonnes', 'abonnes_territoire', 'signalements', 'attente', 'idees', 'mel', 'publications', 'population'];
  const totaux = (lignes) => Object.fromEntries([...CHAMPS.map((k) => [k, somme(lignes, k)]), ['communes', lignes.length]]);
  const parTerritoire = new Map();
  for (const c of communes) {
    if (!parTerritoire.has(c.territoire_id)) parTerritoire.set(c.territoire_id, { id: c.territoire_id, nom: c.territoire, lignes: [] });
    parTerritoire.get(c.territoire_id).lignes.push(c);
  }
  return {
    totaux: totaux(communes),
    jours,
    ecrans,
    communes: communes.map(({ territoire_id: _t, ...c }) => c),
    territoires: [...parTerritoire.values()].map(({ lignes, ...t }) => ({ ...t, ...totaux(lignes) })).sort((a, b) => b.visites - a.visites),
  };
}
