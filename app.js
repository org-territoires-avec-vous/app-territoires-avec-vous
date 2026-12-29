// Construit l’application Express, sans écouter : testable (pattern MAT, ADR-0006 backend).
//
// Dépendances injectées (remplacées en test) :
//   • pool : connexions du rôle tav_app (créé à la première requête sinon) ;
//   • authentifier(req) → { utilisateur_id, role, territoire_id, commune_id } | null :
//     par défaut, la session par lien e-mail (lib/session.js) ;
//   • envoyerMail({ a, sujet, texte }) : SMTP (lib/mail.js) ;
//   • recupererEpci(siren) : référentiel geo.api.gouv.fr ;
//   • stockage : fichiers S3 (lib/s3.js), null si non configuré ;
//   • envoyerPush(abonnement, charge) : Web Push VAPID (lib/push.js), null si non configuré ;
//   • fetchAgenda : lecture des agendas iCal et OpenAgenda ; cleOpenAgenda : clé de lecture d’OpenAgenda ;
//   • sourcesFiche : sources du préremplissage de la fiche (lib/sources-fiche.js) ;
//   • sourceDechetteries : import des déchetteries depuis Publidata (lib/publidata.js) ;
//   • scannerSite : lecture du site de la commune pour proposer une FAQ (lib/scan-site.js) ;
//   • fetchAnnuaire, lookupAnnuaire : lecture de l’annuaire (site communal, Sirene ; T31) — tests ;
//   • sourcesEnvironnement : météo, vigilance, risques, eau (lib/environnement.js) ;
//   • hotePlateforme : adresse de la console du super-admin (PLATFORM_ADMIN_HOST).
import compression from 'compression';
import express from 'express';
import { creerPool } from './db/contexte.js';
import { identifier } from './lib/acces.js';
import { resoudreAdresse } from './lib/adresse.js';
import { authentifierSession, renouvelerSession } from './lib/session.js';
import { creerEnvoyeur } from './lib/mail.js';
import { creerResolveur } from './lib/resolution.js';
import { recupererEpci as recupererEpciGeo } from './lib/geo.js';
import { creerSources } from './lib/sources-fiche.js';
import { creerScanner } from './lib/scan-site.js';
import { creerSourceDechetteries } from './lib/publidata.js';
import { configS3, creerStockage } from './lib/s3.js';
import { creerEnvoyeurPush } from './lib/push.js';
import { routesHabitant } from './routes/habitant.js';
import { creerSourcesEnvironnement } from './lib/environnement.js';
import { creerMistral } from './lib/mel.js';
import { suivi } from './lib/supervision.js';
import { routesAdmin } from './routes/admin.js';
import { routesCommune, introuvable } from './routes/commune.js';
import { routesConnexion } from './routes/connexion.js';
import { routeTls } from './routes/tls.js';
import { entetesSecurite } from './lib/securite.js';

export function lireTrustProxy(v) {
  if (!v) return 'loopback';
  if (v === 'true') return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

export function construireApp({
  pool = null,
  authentifier = null,
  envoyerMail = creerEnvoyeur(),
  recupererEpci = recupererEpciGeo,
  sourcesFiche = creerSources(),
  sourceDechetteries = creerSourceDechetteries(),
  scannerSite = creerScanner(),
  stockage = configS3() && creerStockage(configS3()),
  envoyerPush = creerEnvoyeurPush(),
  clePush = process.env.VAPID_PUBLIC_KEY || null,
  fetchAgenda = fetch,
  cleOpenAgenda = process.env.OPENAGENDA_API_KEY || null,
  fetchAnnuaire = null,
  lookupAnnuaire = null,
  limiteAnnuaire,
  hotePlateforme = process.env.PLATFORM_ADMIN_HOST || null,
  limitesConnexion,
  limiteSignalements,
  sourcesEnvironnement = creerSourcesEnvironnement(),
  ia = creerMistral(),
  limiteMel,
  trouverCommune,
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Derrière le proxy TLS local (Caddy) : protocole et IP du client lus dans ses
  // en-têtes. Chez un hébergeur à proxy externe (Render), TRUST_PROXY le dit
  // (un NOMBRE de sauts ou une liste d’adresses, syntaxe Express). ⛔ « true » croit
  // l’adresse écrite par le client : les limites de débit se contournent (décision 0094).
  app.set('trust proxy', lireTrustProxy(process.env.TRUST_PROXY));
  // En-têtes de sécurité (décision 0078) : CSP, nosniff, cadre interdit, HSTS en HTTPS.
  app.use(entetesSecurite({ stockage }));
  // Compression par NOUS (décision 0094) : en recette le proxy de Render la fait,
  // rien ne le garantit ailleurs ; coquille.js pèse 178 Ko sans elle, ≈ 50 avec.
  app.use(compression());
  let poolCourant = pool;
  const obtenirPool = () => (poolCourant ??= creerPool());
  const resoudre = creerResolveur(obtenirPool);
  app.locals.resoudre = resoudre;

  // Hors adresse : sonde de santé et proxy TLS.
  app.get('/sante', (_req, res) => {
    res.json({ ok: true });
  });
  // Réglage de TRUST_PROXY (décision 0094) : `sauts` = nombre d’adresses que les
  // proxys ont ajoutées, soit la valeur à donner ; `ip` = l’adresse retenue, qui
  // doit être la vôtre. Chacun n’y voit que sa propre requête.
  app.get('/sante/proxy', (req, res) => {
    const sauts = (req.get('x-forwarded-for') ?? '').split(',').filter((x) => x.trim()).length;
    res.set('Cache-Control', 'no-store').json({ ip: req.ip, sauts });
  });
  app.get('/tls/autorise', routeTls(obtenirPool));

  // Tout le reste : l’adresse (plateforme ou commune), retirée du chemin.
  app.use(resoudreAdresse(resoudre, { hotePlateforme }));
  app.use(identifier(authentifier ?? authentifierSession(obtenirPool)));
  app.use(renouvelerSession);
  app.use(express.json({ limit: '100kb' }));
  app.use(routesConnexion(obtenirPool, { envoyerMail, hotePlateforme, ...(limitesConnexion && { limites: limitesConnexion }) }));
  app.use(routesAdmin(obtenirPool, { hotePlateforme, recupererEpci, envoyerMail, sourcesFiche, sourceDechetteries, scannerSite, stockage, envoyerPush, fetchAgenda, cleOpenAgenda, fetchAnnuaire, sourcesEnvironnement, lookupAnnuaire, ...(limiteAnnuaire && { limiteAnnuaire }) }));
  app.use(routesHabitant(obtenirPool, { stockage, clePush, envoyerMail, sourcesEnvironnement, sourcesFiche, ia, ...(limiteSignalements && { limiteSignalements }), ...(limiteMel && { limiteMel }), ...(trouverCommune && { trouverCommune }) }));
  app.use(routesCommune(obtenirPool, { stockage }));
  app.use((_req, res) => introuvable(res));

  // Erreur : jamais de détail technique vers le client.
  app.use((err, _req, res, _next) => {
    console.error(err);
    suivi.noterErreur(); // compté pour la supervision (T19)
    res.status(500).json({ erreur: 'erreur interne' });
  });

  return app;
}
