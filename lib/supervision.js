// Supervision (BF-51, BF-52 ; T19, décision 0028).
//
// • Mail quotidien au super-admin (à partir de 7 h, Paris ; un seul par jour,
//   même à plusieurs instances) : erreurs, disponibilité, tests, coût de
//   Mistral et taille de la base face à leur budget, mesures techniques
//   (lib/mesures.js, décision 0092), usage par commune,
//   signalements en attente depuis plus de 7 jours, anomalies remontées.
// • Alertes immédiates : base injoignable, erreurs en rafale, Mistral à 80 %
//   du budget, base à 90 % de sa limite. Une clé par alerte : elle ne part
//   qu’une fois (table alerte_envoyee), sauf base injoignable (mémoire, 1 par heure).
// Rien d’inventé : une mesure absente ou non configurée est dite telle.
import { avantContexte, withContext } from '../db/contexte.js';
import { heureDeParis } from './dechetteries.js';
import { lireMesures, mo as enMo, textesMesures } from './mesures.js';

const nombreOuNull = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function lireConfig(env = process.env) {
  return {
    budgetMistral: nombreOuNull(env.MISTRAL_BUDGET_MENSUEL_EUR),
    limiteBaseMo: nombreOuNull(env.SUPERVISION_BASE_LIMITE_MO),
    email: env.SUPERVISION_EMAIL || null,
    depot: env.SUPERVISION_DEPOT || null,
    jetonGithub: env.GITHUB_TOKEN || null,
  };
}

// Compteurs de l’instance : erreurs 500 et contrôles de disponibilité.
export function creerSuivi(debut = Date.now()) {
  const erreurs = []; const controles = [];
  const garder = (liste, maintenant) => { while (liste.length && maintenant - liste[0].t > 2 * 86400_000) liste.shift(); };
  return {
    debut,
    noterErreur(maintenant = Date.now()) { erreurs.push({ t: maintenant }); garder(erreurs, maintenant); },
    erreursDepuis: (ms, maintenant = Date.now()) => erreurs.filter((e) => maintenant - e.t <= ms).length,
    noterControle(ok, maintenant = Date.now()) { controles.push({ t: maintenant, ok }); garder(controles, maintenant); },
    controlesDepuis(ms, maintenant = Date.now()) {
      const l = controles.filter((c) => maintenant - c.t <= ms);
      return { total: l.length, echecs: l.filter((c) => !c.ok).length };
    },
  };
}
export const suivi = creerSuivi();

// Derniers tests de la branche principale (GitHub Actions), si le dépôt est configuré.
export async function etatTests({ depot, jetonGithub }, f = globalThis.fetch) {
  if (!depot) return { etat: 'non_configure' };
  try {
    const r = await f(`https://api.github.com/repos/${depot}/actions/runs?branch=main&per_page=1`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'territoires-avec-vous', ...(jetonGithub && { authorization: `Bearer ${jetonGithub}` }) },
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return { etat: 'indisponible', motif: `HTTP ${r.status}` };
    const run = (await r.json())?.workflow_runs?.[0];
    if (!run) return { etat: 'indisponible', motif: 'aucune exécution' };
    const etat = run.status !== 'completed' ? 'en_cours' : run.conclusion === 'success' ? 'ok' : 'echec';
    return { etat, conclusion: run.conclusion ?? null, le: run.updated_at ?? null, lien: run.html_url ?? null };
  } catch (e) {
    return { etat: 'indisponible', motif: e.message };
  }
}

const JOUR = 86400_000;
const CTX_SUPERVISION = { role: 'super_admin' }; // lecture transversale, sans utilisateur

export async function rapport(pool, { config = lireConfig(), suivi: s = suivi, fetch: f = globalThis.fetch, maintenant = Date.now(), fictives = false } = {}) {
  const donnees = await withContext(pool, CTX_SUPERVISION, async (q) => {
    const { rows: [b] } = await q.query('SELECT pg_database_size(current_database())::float8 AS octets, app.mel_cout_du_mois()::float8 AS cout');
    const { rows: communes } = await q.query(
      `SELECT c.id, c.nom, t.nom AS territoire,
              (SELECT count(*) FROM mel_question m WHERE m.commune_id = c.id AND m.cree_le > now() - interval '1 day')::int AS questions_mel,
              (SELECT count(*) FROM signalement s WHERE s.commune_id = c.id AND s.cree_le > now() - interval '1 day')::int AS signalements,
              (SELECT count(*) FROM signalement s WHERE s.commune_id = c.id AND s.statut IN ('recu', 'en_cours')
                  AND s.cree_le < now() - interval '7 days')::int AS signalements_attente_7j,
              (SELECT count(*) FROM push_abonnement p WHERE p.commune_id = c.id AND p.echec_le IS NULL)::int AS abonnes_push
         FROM commune c JOIN territoire t ON t.id = c.territoire_id
        WHERE c.statut = 'active' AND (NOT c.fictive OR $1)
        ORDER BY t.nom, c.nom`, [fictives],
    );
    const { rows: anomalies } = await q.query(
      `SELECT a.type, a.page, a.description, a.cree_le, c.nom AS commune, a.capture_media IS NOT NULL AS capture
         FROM anomalie a LEFT JOIN commune c ON c.id = a.commune_id
        WHERE a.statut = 'ouverte' ORDER BY a.cree_le DESC LIMIT 50`,
    );
    return { base: b, communes, anomalies, mesures: await lireMesures(q, new Date(maintenant)) };
  });
  const mo = donnees.base.octets / 1024 / 1024;
  return {
    le: new Date(maintenant).toISOString(),
    erreurs_24h: s.erreursDepuis(JOUR, maintenant),
    disponibilite: { depuis: new Date(s.debut).toISOString(), ...s.controlesDepuis(JOUR, maintenant) },
    tests: await etatTests(config, f),
    mistral: { cout_mois_eur: donnees.base.cout, budget_eur: config.budgetMistral, part: config.budgetMistral ? donnees.base.cout / config.budgetMistral : null },
    base: { taille_mo: mo, limite_mo: config.limiteBaseMo, part: config.limiteBaseMo ? mo / config.limiteBaseMo : null },
    mesures: donnees.mesures,
    communes: donnees.communes,
    anomalies: donnees.anomalies,
  };
}

const pc = (x) => (x === null ? 'budget non configuré' : `${Math.round(x * 100)} %`);
const LIBELLE_TESTS = { ok: 'réussis', echec: 'en échec', en_cours: 'en cours', indisponible: 'état indisponible', non_configure: 'dépôt non configuré' };

export function texteRapport(r) {
  const attente = r.communes.filter((c) => c.signalements_attente_7j > 0);
  const m = textesMesures(r.mesures);
  const l = [
    `Supervision du ${heureDeParis(new Date(r.le)).date}`, '',
    '1. Santé technique',
    `   • Erreurs serveur (24 h, cette instance) : ${r.erreurs_24h}`,
    `   • Contrôles de disponibilité (24 h) : ${r.disponibilite.total - r.disponibilite.echecs}/${r.disponibilite.total} réussis — instance démarrée le ${r.disponibilite.depuis}`,
    `   • Tests de la branche principale : ${LIBELLE_TESTS[r.tests.etat]}${r.tests.lien ? ` — ${r.tests.lien}` : ''}`,
    `   • Mémoire du serveur (cette instance) : ${m.memoire}`,
    `   • Dernière sauvegarde vérifiée : ${m.sauvegarde}`,
    '', '2. Consommation face au budget',
    `   • Mistral : ${r.mistral.cout_mois_eur.toFixed(2)} € ce mois${r.mistral.budget_eur === null ? ' (budget non configuré)' : ` sur ${r.mistral.budget_eur} € (${pc(r.mistral.part)})`}`,
    `   • Base de données : ${r.base.taille_mo.toFixed(1)} Mo${r.base.limite_mo === null ? ' (limite non configurée)' : ` sur ${r.base.limite_mo} Mo (${pc(r.base.part)})`}`,
    `   • Photos, vidéos et documents : ${m.fichiers}`,
    `   • Tendance : ${m.tendance}`,
    `   • Plus grosses tables : ${r.mesures.tables.slice(0, 5).map((t) => `${t.nom} ${enMo(t.octets)}`).join(', ')}`,
    '', '3. Usage par commune (24 h)',
    ...(r.communes.length ? r.communes.map((c) => `   • ${c.nom} (${c.territoire}) : ${c.questions_mel} question(s) à MEL, ${c.signalements} signalement(s), ${c.abonnes_push} abonné(s) aux notifications`)
      : ['   • Aucune commune active.']),
    '', `4. Signalements en attente depuis plus de 7 jours (${attente.reduce((n, c) => n + c.signalements_attente_7j, 0)})`,
    ...attente.map((c) => `   • ${c.nom} : ${c.signalements_attente_7j}`),
    '', `5. Anomalies ouvertes (${r.anomalies.length})`,
    ...r.anomalies.map((a) => `   • [${a.type === 'bug' ? 'Bug' : 'Amélioration'}] ${a.commune ?? 'territoire ou plateforme'} — ${a.page} : ${a.description}`),
  ];
  return l.join('\n');
}

export async function destinataires(pool, config = lireConfig()) {
  const { rows: [r] } = await avantContexte(pool, (q) => q.query('SELECT app.emails_super_admins() AS emails'));
  return [...new Set([...r.emails, ...(config.email ? [config.email] : [])])];
}

// Alerte à clé : envoyée une fois ; remise en attente si l’envoi échoue.
export async function alerter(pool, envoyerMail, config, cle, sujet, texte) {
  const { rows: [r] } = await avantContexte(pool, (q) => q.query('SELECT app.alerte_a_envoyer($1) AS nouvelle', [cle]));
  if (!r.nouvelle) return false;
  try {
    const a = await destinataires(pool, config);
    if (!a.length || !envoyerMail) throw new Error('aucun destinataire ou e-mail non configuré');
    await envoyerMail({ a: a.join(', '), sujet: `Alerte : ${sujet}`, texte });
    return true;
  } catch (e) {
    await avantContexte(pool, (q) => q.query('SELECT app.alerte_annuler($1)', [cle]));
    console.error(`supervision : alerte « ${cle} » non envoyée (${e.message})`);
    return false;
  }
}

export async function envoyerRapport(pool, envoyerMail, options = {}) {
  const maintenant = options.maintenant ?? Date.now();
  const p = heureDeParis(new Date(maintenant));
  if (p.heure < '07:00') return null;
  const config = options.config ?? lireConfig();
  const { rows: [r] } = await avantContexte(pool, (q) => q.query('SELECT app.alerte_a_envoyer($1) AS nouvelle', [`rapport:${p.date}`]));
  if (!r.nouvelle) return null;
  try {
    const contenu = await rapport(pool, { ...options, config, maintenant });
    const a = await destinataires(pool, config);
    if (!a.length || !envoyerMail) throw new Error('aucun destinataire ou e-mail non configuré');
    await envoyerMail({ a: a.join(', '), sujet: `Supervision du ${p.date}`, texte: texteRapport(contenu) });
    return contenu;
  } catch (e) {
    await avantContexte(pool, (q) => q.query('SELECT app.alerte_annuler($1)', [`rapport:${p.date}`]));
    throw e;
  }
}

// Contrôle toutes les 5 minutes. Base injoignable : on ne peut ni lire les
// super-admins ni noter l’alerte ⇒ adresse SUPERVISION_EMAIL et derniers
// destinataires connus, une alerte par heure et par instance.
export function creerVerificateur({ envoyerMail, config = lireConfig(), suivi: s = suivi } = {}) {
  let connus = config.email ? [config.email] : [];
  let derniereAlerteBase = -Infinity;
  return async function verifier(pool, maintenant = Date.now()) {
    const alertes = [];
    try {
      await avantContexte(pool, (q) => q.query('SELECT 1'));
      s.noterControle(true, maintenant);
      connus = await destinataires(pool, config);
    } catch (e) {
      s.noterControle(false, maintenant);
      if (maintenant - derniereAlerteBase >= 3600_000 && connus.length && envoyerMail) {
        derniereAlerteBase = maintenant;
        await envoyerMail({ a: connus.join(', '), sujet: 'Alerte : base de données injoignable', texte: `La base de données ne répond pas (${e.message}). Le service est indisponible pour les habitants et les mairies.` })
          .then(() => alertes.push('base-injoignable'), (x) => console.error(`supervision : alerte non envoyée (${x.message})`));
      }
      return alertes;
    }
    const p = heureDeParis(new Date(maintenant));
    const erreurs = s.erreursDepuis(5 * 60_000, maintenant);
    if (erreurs >= 10 && await alerter(pool, envoyerMail, config, `erreurs:${p.date}T${p.heure.slice(0, 2)}`, 'erreurs en rafale',
      `${erreurs} erreurs serveur en 5 minutes sur une instance. Consultez les journaux du service.`)) alertes.push('erreurs');
    const { rows: [m] } = await withContext(pool, CTX_SUPERVISION, (q) => q.query('SELECT pg_database_size(current_database())::float8 AS octets, app.mel_cout_du_mois()::float8 AS cout'));
    if (config.budgetMistral !== null && m.cout >= 0.8 * config.budgetMistral
      && await alerter(pool, envoyerMail, config, `mistral-80:${p.date.slice(0, 7)}`, 'Mistral à 80 % du budget',
        `Coût de Mistral ce mois : ${m.cout.toFixed(2)} € sur ${config.budgetMistral} €. Au budget, MEL ne répondra plus que par la FAQ et l’arbre.`)) alertes.push('mistral');
    const mo = m.octets / 1024 / 1024;
    if (config.limiteBaseMo !== null && mo >= 0.9 * config.limiteBaseMo
      && await alerter(pool, envoyerMail, config, `base-90:${p.date}`, 'base proche de sa limite',
        `Base de données : ${mo.toFixed(1)} Mo sur ${config.limiteBaseMo} Mo.`)) alertes.push('base');
    return alertes;
  };
}
