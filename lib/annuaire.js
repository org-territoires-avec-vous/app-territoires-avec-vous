// Annuaire des entreprises et des associations (T31, décision 0068) :
// publié SANS relecture, lu dans des sources que d’autres tiennent à jour.
//
//   • associations : page du site communal (lib/annuaire-site.js) ;
//   • entreprises : Sirene filtré par activité (lib/annuaire-sirene.js).
//
// Garde-fous, dans cet ordre :
//   1. source en panne ⇒ RIEN n’est retiré, l’état nomme la panne ;
//   2. page lue sans aucune association reconnue = ÉCHEC, jamais « 0 » ;
//   3. une lecture qui perd plus de la moitié des fiches (4 au moins avant)
//      n’est pas appliquée : une refonte du site se lit comme une panne,
//      pas comme 30 dissolutions ;
//   4. sinon la lecture REMPLACE la précédente (la source fait foi).
// Les cas 1 à 3 alertent la supervision (une fois par jour et par commune),
// sauf une commune qui n’a jamais eu de liste : rien n’a régressé.
import { avantContexte, withContext } from '../db/contexte.js';
import { creerScanner, RefusScan } from './scan-site.js';
import { choisirPage, extraireAssociations, lienAssociations, cleNom, liensPagination, fusionnerPages, MAX_PAGES_LISTE } from './annuaire-site.js';
import { lireEntreprises } from './annuaire-sirene.js';
import { alerter, lireConfig } from './supervision.js';
import { heureDeParis } from './dechetteries.js';

export const GENRES = ['association', 'entreprise'];
const COLONNES = { association: 'associations', entreprise: 'entreprises' }; // noms de colonnes : liste fermée
export const RELIRE_MS = 7 * 24 * 3600_000; // une lecture par semaine
export const RETENTER_MS = 24 * 3600_000; // un échec est retenté le lendemain
export const SEUIL_CHUTE = 4;
// Communes lues par genre à chaque tour : 10, pour qu’un territoire de 25
// communes soit lu en trois tours (à 3, il fallait neuf heures).
const PAR_TOUR = 10;

const ctxSysteme = (c) => ({ role: 'systeme', territoire: c.territoire_id, commune: c.commune_id });

// Note l’état (et la tentative) ; `applique` avance aussi la date de lecture.
async function noter(q, c, genre, etat, { applique = false, url } = {}) {
  const col = COLONNES[genre];
  await q.query(
    `INSERT INTO commune_preference (commune_id, territoire_id) VALUES ($1, $2) ON CONFLICT (commune_id) DO NOTHING`,
    [c.commune_id, c.territoire_id],
  );
  await q.query(
    `UPDATE commune_preference SET ${col}_etat = $2, ${col}_essai_le = now()
            ${applique ? `, ${col}_le = now()` : ''}${url !== undefined ? ', associations_url = $3' : ''}
      WHERE commune_id = $1`,
    [c.commune_id, etat.slice(0, 300), ...(url !== undefined ? [url] : [])],
  );
}

// Écrit une lecture complète, ou la refuse (garde-fou 3). Les associations
// déclarées par elles-mêmes (source « declaration ») ne viennent d’aucune
// lecture : ni comptées, ni retirées par elle. Dans une transaction
// verrouillée : deux instances n’écrivent pas la même liste en même temps.
export async function appliquer(pool, c, genre, fiches, { source, sourceUrl = null, libelle }) {
  return withContext(pool, ctxSysteme(c), async (q) => {
    const { rows: [v] } = await q.query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok', [`annuaire:${c.commune_id}:${genre}`]);
    if (!v.ok) return { ok: false, occupe: true, etat: 'lecture déjà en cours' };
    const { rows: [n] } = await q.query(`SELECT count(*)::int AS n FROM annuaire_fiche WHERE commune_id = $1 AND genre = $2 AND source <> 'declaration'`, [c.commune_id, genre]);
    if (n.n >= SEUIL_CHUTE && fiches.length < n.n / 2) {
      const etat = `anomalie : ${fiches.length} ${libelle} lue(s) contre ${n.n} à la lecture précédente — liste précédente gardée`;
      await noter(q, c, genre, etat);
      return { ok: false, chute: true, etat, avant: n.n };
    }
    for (const f of fiches) {
      await q.query(
        `INSERT INTO annuaire_fiche (territoire_id, commune_id, genre, cle, nom, activite, description, adresse, telephone, email, site, source, source_url, lu_le)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())
         ON CONFLICT (commune_id, genre, cle) DO UPDATE SET nom = EXCLUDED.nom, activite = EXCLUDED.activite,
           description = EXCLUDED.description, adresse = EXCLUDED.adresse, telephone = EXCLUDED.telephone,
           email = EXCLUDED.email, site = EXCLUDED.site, source_url = EXCLUDED.source_url, lu_le = now()`,
        [c.territoire_id, c.commune_id, genre, f.cle, f.nom, f.activite ?? null, f.description ?? null, f.adresse ?? null,
          f.telephone ?? null, f.email ?? null, f.site ?? null, source, sourceUrl],
      );
    }
    const { rowCount: retirees } = await q.query(
      `DELETE FROM annuaire_fiche WHERE commune_id = $1 AND genre = $2 AND source <> 'declaration' AND NOT (cle = ANY($3))`,
      [c.commune_id, genre, fiches.map((f) => f.cle)],
    );
    return { ok: true, ecrites: fiches.length, retirees };
  }).then(async (r) => {
    if (!r.ok) return r;
    const etat = `${r.ecrites} ${libelle} publiée(s)${r.retirees ? `, ${r.retirees} retirée(s) de la source` : ''}`;
    return { ok: true, ecrites: r.ecrites, retirees: r.retirees, etat };
  });
}

async function noterSeul(pool, c, genre, etat, options) {
  await withContext(pool, ctxSysteme(c), (q) => noter(q, c, genre, etat, options));
}

// Les pages suivantes de la liste (« 2 », « 3 », « Suivant »), de proche en
// proche, MAX_PAGES_LISTE au plus. Une page de la suite qui ne répond pas est
// une PANNE : une liste à moitié lue retirerait les associations des pages
// manquantes.
async function lireSuite(scanner, choisie) {
  const vues = new Set([choisie.url]);
  const file = liensPagination(choisie.html ?? '', choisie.url);
  const listes = [];
  let lues = 0;
  while (file.length) {
    const url = file.shift();
    if (vues.has(url)) continue;
    if (lues + 1 >= MAX_PAGES_LISTE) return { listes, lues, tronquee: true };
    vues.add(url);
    const { pages, erreurs } = await scanner(url);
    if (!pages.length) throw new Error(`page ${lues + 2} de la liste injoignable (${url})${erreurs.length ? ` : ${erreurs[0]}` : ''}`);
    lues += 1;
    for (const p of pages) {
      vues.add(p.url);
      listes.push(extraireAssociations(p.html, p.url));
      for (const l of liensPagination(p.html, p.url)) if (!vues.has(l)) file.push(l);
    }
  }
  return { listes, lues, tronquee: false };
}

// Les associations d’une commune, depuis la page de son site.
export async function importerAssociations(pool, c, { fetch: f = globalThis.fetch, lookup } = {}) {
  const depart = c.associations_page ?? c.site_internet;
  if (!depart) {
    const etat = 'aucune page à lire : renseignez le site de la mairie (fiche mairie) ou l’adresse de la page des associations';
    await noterSeul(pool, c, 'association', etat);
    return { ok: false, sansSource: true, etat };
  }
  const page = Boolean(c.associations_page);
  const scanner = creerScanner({ fetch: f, ...(lookup && { lookup }), garderHtml: true, maxPages: page ? 1 : 15, prioritaire: lienAssociations });
  let choisie; let pagination;
  try {
    const { pages, erreurs } = await scanner(depart);
    // Aucune page lue : le site ne répond pas — une panne, pas une absence.
    if (!pages.length) throw new Error(`site injoignable (${depart})${erreurs.length ? ` : ${erreurs[0]}` : ''}`);
    if (page) {
      choisie = { url: pages[0].url, html: pages[0].html, associations: extraireAssociations(pages[0].html, pages[0].url) };
    } else {
      choisie = choisirPage(pages);
      if (!choisie) {
        const etat = `aucune page « associations » trouvée sur le site (${pages.length} page(s) lue(s)) : indiquez son adresse`;
        await noterSeul(pool, c, 'association', etat);
        return { ok: false, sansPage: true, etat };
      }
    }
    pagination = await lireSuite(creerScanner({ fetch: f, ...(lookup && { lookup }), garderHtml: true, maxPages: 1 }), choisie);
  } catch (e) {
    const etat = `indisponible : ${e instanceof RefusScan ? e.message : e.message || 'site injoignable'}`;
    await noterSeul(pool, c, 'association', etat);
    return { ok: false, panne: true, etat };
  }
  if (!choisie.associations.length) {
    const etat = `échec : page lue (${choisie.url}), aucune association reconnue — liste précédente gardée`;
    await noterSeul(pool, c, 'association', etat, { url: choisie.url });
    return { ok: false, vide: true, etat, url: choisie.url };
  }
  const fiches = fusionnerPages([choisie.associations, ...pagination.listes]).map((a) => ({ ...a, cle: cleNom(a.nom) })).filter((a) => a.cle);
  const r = await appliquer(pool, c, 'association', fiches, { source: 'site_commune', sourceUrl: choisie.url, libelle: 'association(s)' });
  const suite = pagination.lues ? ` sur ${pagination.lues + 1} pages${pagination.tronquee ? ` (liste tronquée : plus de ${MAX_PAGES_LISTE} pages)` : ''}` : '';
  const etat = r.ok ? `${r.etat}${suite}` : r.etat;
  if (r.ok) await noterSeul(pool, c, 'association', etat, { applique: true, url: choisie.url });
  return { ...r, etat, url: choisie.url, pages: pagination.lues + 1 };
}

// La mairie change (ou efface) l’adresse de la page des associations : la
// liste lue sur l’ancienne page n’a plus de source. Elle est retirée, et la
// lecture est remise à zéro — sans quoi le garde-fou de chute refuserait la
// nouvelle page, plus courte qu’une mauvaise page bien remplie. Les
// associations déclarées par elles-mêmes et les masques restent.
export async function oublierAssociationsLues(pool, c, motif = 'adresse de la page changée') {
  return withContext(pool, ctxSysteme(c), async (q) => {
    const { rowCount } = await q.query(`DELETE FROM annuaire_fiche WHERE commune_id = $1 AND genre = 'association' AND source = 'site_commune'`, [c.commune_id]);
    await q.query(
      `UPDATE commune_preference SET associations_le = NULL, associations_essai_le = NULL, associations_url = NULL,
              associations_etat = $2 WHERE commune_id = $1`,
      [c.commune_id, rowCount ? `${motif} : ${rowCount} association(s) lue(s) retirée(s), nouvelle lecture à venir` : null],
    );
    return rowCount;
  });
}

// Les entreprises d’une commune, depuis Sirene.
export async function importerEntreprises(pool, c, { fetch: f = globalThis.fetch, pauseMs } = {}) {
  let lus;
  try {
    lus = await lireEntreprises(c.code_insee, { fetch: f, ...(pauseMs !== undefined && { pauseMs }) });
  } catch (e) {
    const etat = `indisponible : ${e.message}`;
    await noterSeul(pool, c, 'entreprise', etat);
    return { ok: false, panne: true, etat };
  }
  const r = await appliquer(pool, c, 'entreprise', lus.fiches, { source: 'sirene', libelle: 'entreprise(s)' });
  if (r.ok) {
    const etat = lus.tronquee ? `${r.etat} (liste tronquée : plus de 1 000 entreprises dans Sirene)` : r.etat;
    await noterSeul(pool, c, 'entreprise', etat, { applique: true });
    return { ...r, etat, tronquee: lus.tronquee };
  }
  return r;
}

// À relire : jamais lue, lue il y a plus d’une semaine, et pas d’essai depuis un jour.
export function aRelire(le, essai, maintenant) {
  if (essai && maintenant - essai < RETENTER_MS && (!le || essai > le)) return false;
  return !le || maintenant - le >= RELIRE_MS;
}

// Tâche horaire : quelques communes par tour, les plus anciennes d’abord.
// communes : restreint le tour à ces identifiants (relance ciblée, tests).
export async function tacheAnnuaire(pool, { envoyerMail = null, config = lireConfig(), maintenant = new Date(), communes = null, ...options } = {}) {
  const { rows: toutes } = await avantContexte(pool, (q) => q.query('SELECT * FROM app.annuaires_a_lire()'));
  const rows = communes ? toutes.filter((c) => communes.includes(c.commune_id)) : toutes;
  const resultats = [];
  const jour = heureDeParis(maintenant).date;
  for (const genre of GENRES) {
    const col = COLONNES[genre];
    const dues = rows.filter((c) => aRelire(c[`${col}_le`], c[`${col}_essai_le`], maintenant))
      .sort((a, b) => (a[`${col}_le`] ?? 0) - (b[`${col}_le`] ?? 0)).slice(0, PAR_TOUR);
    for (const c of dues) {
      const r = genre === 'association' ? await importerAssociations(pool, c, options) : await importerEntreprises(pool, c, options);
      // Alerte : une régression (panne, page vide, chute) d’une liste qui a existé.
      if (!r.ok && !r.occupe && !r.sansSource && c[`${col}_le`]) {
        r.alerte = await alerter(pool, envoyerMail, config, `annuaire:${genre}:${c.commune_id}:${jour}`,
          `annuaire des ${col} de ${c.nom} non mis à jour`,
          `La lecture des ${col} de ${c.nom} a échoué : ${r.etat}. Les habitants voient la liste précédente.`);
      }
      resultats.push({ commune_id: c.commune_id, genre, ...r });
    }
  }
  return resultats;
}
