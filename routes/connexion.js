// Connexion des admins par lien e-mail (décision 0006, T07), relative à l’adresse.
//
//   GET  /connexion             formulaire (adresse e-mail)
//   POST /connexion/demande     → même réponse que l’adresse soit connue ou non
//                                 (la page de saisie du code) ; 429 au-delà de
//                                 5 demandes par heure et par adresse e-mail
//                                 (ou 30 par IP)
//   POST /connexion/code        code à 6 chiffres du mail, saisi dans la page
//                               de la demande (décision 0061) : la session
//                               s’ouvre dans CE navigateur ; 5 essais au plus
//   GET  /connexion/lien?jeton  page de confirmation : un GET ne consomme RIEN
//                               (les antivirus de messagerie ouvrent les liens)
//   POST /connexion/lien        consomme le lien (15 min, usage unique, cette
//                               adresse seulement) et ouvre la session
//   POST /connexion/fin         révoque la session
//   GET  /admin                 console (connecté) ou renvoi vers la connexion ;
//                               ?console=commune|territoire choisit la console
//                               sur l’adresse d’une commune (décision 0061) ;
//                               ?contrat=lire ouvre le contrat de sous-traitance,
//                               montré d’office tant que la mairie ne l’a pas
//                               accepté (décision 0095) ;
//                               le super-admin y entre en contrôle (décision 0071)
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import express, { Router } from 'express';
import { avantContexte, withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { QUALITES, etatContrat, htmlContrat, preuve } from '../lib/contrat.js';
import {
  COOKIE, COOKIE_CONTRAT, CONSOLES, cookieConsole, cookieContratPlusTard, cookieSession, cookieEfface, empreinte, lireCookie, nouveauJeton,
} from '../lib/session.js';

const RACINE = join(import.meta.dirname, '..');
const PAGE = readFileSync(join(RACINE, 'gabarits', 'page.html'), 'utf8');
const M = JSON.parse(readFileSync(join(RACINE, 'i18n', 'fr.json'), 'utf8')).connexion;
const SCRIPT_CONSOLE = readFileSync(join(RACINE, 'public', 'console.js'));
const SCRIPT_CONTRAT = readFileSync(join(RACINE, 'public', 'contrat.js'));
const SCRIPT_GESTION = readFileSync(join(RACINE, 'public', 'gestion.js'));
const ONGLETS = {
  // La Vue générale d’abord, puis le quotidien, puis le paramétrage — fait une
  // fois — (porteur, 25 décembre 2026 ; décision 0089). « Mise en service » et
  // « Anomalie » sont ajoutées à la fin.
  admin_commune: ['tableau', 'actualites', 'signalements', 'idees', 'objets-trouves', 'mel', 'conseil', 'marches', 'annuaire', 'transports', 'mairie', 'apparence', 'notifications'].map((id) => [id, M.onglets[id]]),
  admin_territoire: ['territoire-actualites', 'territoire-tableau', 'services', 'sorties', 'territoire-mel', 'carburants', 'dechetteries', 'communes'].map((id) => [id, M.onglets[id]]),
  super_admin: ['plateforme-tableau', 'anomalies', 'supervision', 'territoires', 'mairies', 'plu'].map((id) => [id, M.onglets[id]]),
};

// Console d’une commune : deux groupes d’onglets, une couleur chacun, toujours
// doublée de son titre (décision 0089). Tout onglet absent du 1ᵉʳ groupe est du
// paramétrage. Les autres consoles gardent une seule rangée.
const QUOTIDIEN = new Set(['tableau', 'actualites', 'signalements', 'idees', 'objets-trouves', 'mel']);
const groupeDe = (role, id) => (role === 'admin_commune' ? (QUOTIDIEN.has(id) ? 'quotidien' : 'parametrage') : null);

// Icônes des onglets, comme l’administration de MAT (décoratives : CSS, texte de remplacement vide).
const ICONES = {
  tableau: '📊', 'territoire-tableau': '📊', 'plateforme-tableau': '📊', actualites: '🔔', signalements: '🚨', idees: '💡', 'objets-trouves': '🔑', mairie: '🏛️', apparence: '🎨', notifications: '✉️', mel: '👩‍💼', arrivee: '🧭', anomalie: '🪲',
  communes: '🏘️', 'territoire-actualites': '📣', services: '🏢', 'territoire-mel': '👩‍💼', marches: '🧺', carburants: '⛽', sorties: '🎭', transports: '🚌', annuaire: '🤝', conseil: '🏛️', dechetteries: '♻️', anomalies: '🪲', supervision: '🧪', territoires: '🗺️', mairies: '🔍', plu: '🏘️',
};

// Bouton d’anomalie (T19, BF-50) : dans chaque espace admin. La capture
// passe par le stockage de la commune : proposée dans un espace communal.
const formulaireAnomalie = (admin) => `<h2>${echapper(M.anomalie_titre)}</h2>
<p>${echapper(M.anomalie_texte)}</p>
<form id="anomalie" novalidate>
<label for="anomalie-type">${echapper(M.anomalie_type)}</label>
<select id="anomalie-type" name="type"><option value="bug">${echapper(M.anomalie_bug)}</option><option value="amelioration">${echapper(M.anomalie_amelioration)}</option></select>
<label for="anomalie-page">${echapper(M.anomalie_page)}</label>
<input id="anomalie-page" name="page" type="text" maxlength="300">
<label for="anomalie-description">${echapper(M.anomalie_description)}</label>
<textarea id="anomalie-description" name="description" rows="5" maxlength="4000"></textarea>
${admin.commune_id ? `<label for="anomalie-capture">${echapper(M.anomalie_capture)}</label>
<input id="anomalie-capture" name="capture" type="file" accept="image/png,image/jpeg,image/webp">` : ''}
<button type="submit">${echapper(M.anomalie_envoyer)}</button>
<p id="anomalie-etat" role="status"></p>
</form>
<script src="console.js" defer></script>`;
const echapper = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}$/;

function page(res, statut, titre, contenu) {
  res.status(statut).type('text/html; charset=utf-8').set('Cache-Control', 'no-store')
    .set('Referrer-Policy', 'no-referrer').send(PAGE.replaceAll('{{titre}}', echapper(titre)).replace('{{contenu}}', contenu));
}

const formulaireEmail = (base) => `<form method="post" action="${echapper(base)}connexion/demande">
<label for="email">${echapper(M.email_libelle)}</label>
<input id="email" name="email" type="email" autocomplete="email" required>
<button type="submit">${echapper(M.demander)}</button>
</form>`;

// Saisie du code : la page de la demande porte son jeton (champ caché) ; le
// code ne vaut qu’avec lui, donc que dans ce navigateur.
const formulaireCode = (base, demande, erreur = '') => `${erreur}<form method="post" action="${echapper(base)}connexion/code">
<input type="hidden" name="demande" value="${echapper(demande)}">
<label for="code">${echapper(M.code_libelle)}</label>
<input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required>
<button type="submit">${echapper(M.code_valider)}</button>
</form>
<p class="aide">${echapper(M.code_aide)}</p>`;

// Les consoles de l’admin (décision 0061) : celles de cette adresse s’ouvrent
// sans nouvelle connexion ; une autre adresse demande de s’y connecter une fois.
function consoles(req, rows, hotePlateforme) {
  const a = req.adresse;
  const ici = req.admin;
  const proto = req.protocol;
  const liste = [];
  for (const r of rows) {
    if (r.role === 'super_admin') {
      if (a.plateforme) liste.push({ libelle: M.console_plateforme, href: `${a.base}admin`, actuelle: ici.role === 'super_admin' });
      else if (hotePlateforme) liste.push({ libelle: M.console_plateforme, href: `${proto}://${hotePlateforme}/admin` });
      continue;
    }
    const choix = r.role === 'admin_commune' ? 'commune' : 'territoire';
    const libelle = (r.role === 'admin_commune' ? M.console_commune : M.console_territoire).replace('{nom}', r.nom ?? '');
    const iciMeme = !a.plateforme && r.territoire_id === a.territoire_id
      && (r.role === 'admin_territoire' || r.commune_id === a.commune_id);
    if (iciMeme) {
      liste.push({ libelle, href: `${a.base}admin?console=${choix}`, actuelle: ici.role === r.role });
    } else if (r.hote) {
      liste.push({ libelle, href: `${proto}://${r.hote}${r.chemin}admin${choix === 'territoire' ? '?console=territoire' : ''}` });
    }
  }
  if (liste.length < 2) return '';
  const items = liste.map((c) => `<li><a href="${echapper(c.href)}"${c.actuelle ? ' aria-current="page"' : ''}>${echapper(c.libelle)}</a></li>`).join('');
  return `<nav class="consoles" aria-label="${echapper(M.consoles_titre)}"><p>${echapper(M.consoles_titre)}</p><ul>${items}</ul></nav>`;
}

// Page du contrat de sous-traitance (décision 0095) : le texte, puis la preuve
// s’il est accepté, sinon le formulaire. Le super-admin en contrôle lit seulement.
function pageContrat(c, { base, nom, controle, message }) {
  const C = M.contrat;
  const pdf = `<a href="api/admin/contrat/pdf">${echapper(C.pdf)}</a>`;
  const plusTard = `<a href="${echapper(base)}admin?contrat=plus-tard">${echapper(C.plus_tard)}</a>`;
  const console_ = `<a href="${echapper(base)}admin">${echapper(C.ouvrir_console)}</a>`;
  const projet = c.projet ? `<p class="controle" role="note">${echapper(C.projet)}</p>` : '';
  const texte = `<div class="contrat-texte">${htmlContrat(c.texte)}</div>`;
  let tete; let pied = '';
  if (c.acceptation) {
    tete = `${message ? `<p role="status" class="contrat-ok">${echapper(message)}</p>` : ''}
<h2>${echapper(C.accepte_titre)}</h2>
<dl class="contrat-preuve">${preuve(c.acceptation).map(([k, v]) => `<dt>${echapper(k)}</dt><dd>${echapper(v)}</dd>`).join('')}</dl>
<p class="contrat-liens">${console_} ${pdf}</p>`;
  } else if (controle) {
    tete = `<p>${echapper(C.controle)}</p><p class="contrat-liens">${console_} ${pdf}</p>`;
  } else {
    tete = `<p>${echapper(C.pourquoi.replace('{commune}', c.commune))}</p>
<p>${echapper(C.qui)}</p>
<p class="contrat-liens"><a href="#contrat-accepter">${echapper(C.aller)}</a> ${pdf} ${plusTard}</p>`;
    pied = `<form id="contrat-accepter" class="carte" data-version="${echapper(c.version)}" data-empreinte="${echapper(c.empreinte)}" aria-labelledby="contrat-form-titre">
<h2 id="contrat-form-titre">${echapper(C.form_titre)}</h2>
<label for="contrat-nom">${echapper(C.nom)}</label>
<input id="contrat-nom" name="nom" type="text" autocomplete="name" minlength="2" maxlength="200" required value="${echapper(nom)}">
<label for="contrat-qualite">${echapper(C.qualite)}</label>
<select id="contrat-qualite" name="qualite" required><option value="">${echapper(C.choisir)}</option>${Object.entries(QUALITES).map(([k, v]) => `<option value="${k}">${echapper(v)}</option>`).join('')}</select>
<div id="contrat-habilitation-bloc" hidden><label for="contrat-habilitation">${echapper(C.habilitation)}</label>
<p class="aide" id="contrat-habilitation-aide">${echapper(C.habilitation_aide)}</p>
<input id="contrat-habilitation" name="habilitation" type="text" minlength="3" maxlength="300" aria-describedby="contrat-habilitation-aide"></div>
<label class="option" for="contrat-lu"><input id="contrat-lu" name="lu" type="checkbox" required><span>${echapper(C.lu.replace('{version}', c.version))}</span></label>
<label class="option" for="contrat-habilite"><input id="contrat-habilite" name="habilite" type="checkbox" required><span>${echapper(C.habilite.replace('{commune}', c.commune))}</span></label>
<p class="aide">${echapper(C.preuve)}</p>
<button type="submit">${echapper(C.accepter)}</button>
<p id="contrat-etat" role="status"></p>
</form>
<p class="contrat-liens">${plusTard}</p>
<script type="module" src="contrat.js"></script>`;
  }
  return `<div class="console contrat">${projet}${tete}\n${texte}\n${pied}</div>`;
}

export function routesConnexion(obtenirPool, { envoyerMail, hotePlateforme = null, limites = { email: 5, ip: 30 } }) {
  const router = Router();
  const formulaire = express.urlencoded({ extended: false, limit: '2kb' });

  router.get('/connexion', (req, res) => page(res, 200, M.titre, formulaireEmail(req.adresse.base)));

  router.post('/connexion/demande', formulaire, async (req, res, next) => {
    try {
      const a = req.adresse;
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const jeton = nouveauJeton();
      // Jeton de la demande et code : tirés pour toute demande, connue ou non,
      // pour que la page rendue ne trahisse rien.
      const demande = nouveauJeton();
      const code = String(randomInt(0, 1e6)).padStart(6, '0');
      const decision = EMAIL.test(email)
        ? await avantContexte(obtenirPool(), (q) => q.query(
          'SELECT app.demander_lien($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) AS d',
          [email, req.ip, a.cle, a.territoire_id, a.commune_id, a.plateforme, empreinte(jeton), limites.email, limites.ip,
            empreinte(demande), code],
        ).then((r) => r.rows[0].d))
        : 'rien';
      if (decision === 'limite') return page(res, 429, M.titre, `<p role="alert">${echapper(M.limite)}</p>`);
      if (decision === 'envoyer') {
        const lien = `${req.protocol}://${req.get('host')}${a.base}connexion/lien?jeton=${jeton}`;
        // Pas d’attente : le temps de réponse ne doit pas trahir une adresse connue.
        const codeLisible = `${code.slice(0, 3)} ${code.slice(3)}`;
        envoyerMail({ a: email, sujet: M.mail_sujet.replace('{code}', codeLisible), texte: M.mail_texte.replace('{lien}', lien).replace('{code}', codeLisible) })
          .catch((e) => console.error(`connexion : envoi du lien impossible (${e.message})`));
      }
      page(res, 202, M.titre, `<p role="status">${echapper(M.envoye)}</p>
${formulaireCode(a.base, demande)}`);
    } catch (e) {
      next(e);
    }
  });

  router.post('/connexion/code', formulaire, async (req, res, next) => {
    try {
      const a = req.adresse;
      const demande = String(req.body?.demande ?? '');
      const code = String(req.body?.code ?? '').replace(/\s/g, '');
      const session = nouveauJeton();
      const u = demande && demande.length <= 100 && /^[0-9]{6}$/.test(code)
        ? await avantContexte(obtenirPool(), (q) => q.query('SELECT app.consommer_code($1, $2, $3, $4) AS u',
          [empreinte(demande), code, a.cle, empreinte(session)]).then((r) => r.rows[0].u))
        : null;
      if (!u) {
        return page(res, 400, M.titre, formulaireCode(a.base, demande.slice(0, 100), `<p role="alert">${echapper(M.code_invalide)}</p>`)
          + `\n<a href="${echapper(a.base)}connexion">${echapper(M.nouveau_lien)}</a>`);
      }
      res.set('Set-Cookie', cookieSession(session, a.base)).redirect(303, `${a.base}admin`);
    } catch (e) {
      next(e);
    }
  });

  router.get('/connexion/lien', (req, res) => {
    const jeton = String(req.query.jeton ?? '');
    page(res, 200, M.confirmer_titre, `<form method="post" action="${echapper(req.adresse.base)}connexion/lien">
<input type="hidden" name="jeton" value="${echapper(jeton)}">
<button type="submit">${echapper(M.confirmer)}</button>
</form>`);
  });

  router.post('/connexion/lien', formulaire, async (req, res, next) => {
    try {
      const a = req.adresse;
      const jeton = String(req.body?.jeton ?? '');
      const session = nouveauJeton();
      const u = jeton && jeton.length <= 100
        ? await avantContexte(obtenirPool(), (q) => q.query('SELECT app.consommer_lien($1, $2, $3) AS u',
          [empreinte(jeton), a.cle, empreinte(session)]).then((r) => r.rows[0].u))
        : null;
      if (!u) {
        return page(res, 400, M.titre, `<p role="alert">${echapper(M.lien_invalide)}</p>
<a href="${echapper(a.base)}connexion">${echapper(M.nouveau_lien)}</a>`);
      }
      res.set('Set-Cookie', cookieSession(session, a.base)).redirect(303, `${a.base}admin`);
    } catch (e) {
      next(e);
    }
  });

  router.post('/connexion/fin', async (req, res, next) => {
    try {
      const jeton = lireCookie(req, COOKIE);
      if (jeton && jeton.length <= 100) {
        await avantContexte(obtenirPool(), (q) => q.query('SELECT app.revoquer_session($1)', [empreinte(jeton)]));
      }
      res.set('Set-Cookie', cookieEfface(req.adresse.base)).redirect(303, `${req.adresse.base}connexion`);
    } catch (e) {
      next(e);
    }
  });

  router.get('/admin', async (req, res, next) => {
    const base = req.adresse.base;
    const choix = String(req.query.console ?? '');
    if (!req.adresse.plateforme && Object.hasOwn(CONSOLES, choix)) {
      // Le choix est retenu même avant connexion : le lien « console de
      // l’intercommunalité » mène à la bonne console une fois connecté.
      return res.set('Set-Cookie', cookieConsole(choix, base)).redirect(303, `${base}admin`);
    }
    if (!req.admin) return res.redirect(303, `${base}connexion`);
    const a = req.admin;
    let mesConsoles = '';
    let rappelContrat = '';
    try {
      // Contrat de sous-traitance (décision 0095) : d’abord lui, tant que la
      // mairie ne l’a pas accepté ; « continuer sans accepter » vaut un jour.
      if (a.role === 'admin_commune') {
        const vue = String(req.query.contrat ?? '');
        if (vue === 'plus-tard') return res.append('Set-Cookie', cookieContratPlusTard(base)).redirect(303, `${base}admin`);
        const [c, u] = await withContext(obtenirPool(), contexteAdmin(a), async (q) => [
          await etatContrat(q, a.commune_id), (await q.query('SELECT nom FROM utilisateur WHERE id = $1', [a.utilisateur_id])).rows[0]]);
        const du = c && !c.acceptation;
        if (c && (vue || (du && !a.controle && !lireCookie(req, COOKIE_CONTRAT)))) {
          const message = vue === 'accepte' ? M.contrat.merci : vue === 'accepte-sans-mail' ? M.contrat.merci_sans_mail : '';
          return page(res, 200, M.contrat.titre, pageContrat(c, { base, nom: u?.nom ?? '', controle: a.controle === true, message }));
        }
        if (du) rappelContrat = `<p class="controle" role="note">${echapper(M.contrat.rappel)} <a href="${echapper(base)}admin?contrat=lire">${echapper(M.contrat.lire)}</a></p>`;
      }
      const jeton = lireCookie(req, COOKIE);
      const { rows } = await avantContexte(obtenirPool(), (q) => q.query(
        'SELECT role, territoire_id, commune_id, nom, hote, chemin FROM app.mes_consoles($1, $2)', [empreinte(jeton), req.adresse.cle]));
      mesConsoles = consoles(req, rows, hotePlateforme);
    } catch (e) {
      return next(e);
    }
    // Onglets selon le rôle (décision 0036) ; le serveur et la base revérifient tout.
    const liste = [
      ...(ONGLETS[a.role] ?? []),
      ...(a.role === 'admin_commune' ? [['arrivee', M.onglets.arrivee, '<section id="arrivee" aria-labelledby="arrivee-titre"></section>']] : []),
      // Le super-admin reçoit les anomalies : il ne s’en envoie pas (onglet « Anomalies »),
      // pas même depuis la console d’une commune (décision 0071).
      ...(a.role === 'super_admin' || a.controle ? [] : [['anomalie', M.onglets.anomalie, formulaireAnomalie(a)]]),
    ];
    const bouton = ([id, libelle], i) => {
      const g = groupeDe(a.role, id);
      return `<button type="button" role="tab" id="tab-${id}" aria-controls="onglet-${id}" aria-selected="${i === 0}"${g ? ` aria-describedby="groupe-${g}"` : ''}${i ? ' tabindex="-1"' : ''}${ICONES[id] ? ` data-icone="${ICONES[id]}"` : ''}>${echapper(libelle)}</button>`;
    };
    const boutons = liste.map((o, i) => ({ g: groupeDe(a.role, o[0]), html: bouton(o, i) }));
    // Le titre d’un groupe est affiché par le CSS (un « tablist » ne contient que
    // des onglets) et lu avec chaque onglet par aria-describedby.
    const groupes = [...new Set(boutons.map((b) => b.g))].filter(Boolean);
    const onglets = groupes.length
      ? groupes.map((g) => `<div role="presentation" class="groupe" data-groupe="${g}" data-titre="${echapper(M.onglets_groupes[g])}">${boutons.filter((b) => b.g === g).map((b) => b.html).join('')}</div>`).join('')
      : boutons.map((b) => b.html).join('');
    const descriptions = groupes.map((g) => `<span id="groupe-${g}" hidden>${echapper(M.onglets_groupes[g])}</span>`).join('');
    const panneaux = liste.map(([id, , contenu], i) => {
      const g = groupeDe(a.role, id);
      return `<section id="onglet-${id}" role="tabpanel" aria-labelledby="tab-${id}"${g ? ` data-groupe="${g}"` : ''}${i ? ' hidden' : ''}>${contenu ?? `<p>${echapper(M.chargement)}</p>`}</section>`;
    }).join('\n');
    page(res, 200, M.console_titre, `<div class="console">
<div class="barre"><p class="role">${echapper(M.roles[a.role] ?? a.role)}</p>
<div class="actions"><a href="${echapper(base)}">${echapper(M.voir_application)}</a>
<form method="post" action="${echapper(base)}connexion/fin"><button type="submit" class="secondaire">${echapper(M.deconnexion)}</button></form></div>
${a.controle ? `<p class="controle" role="note">${echapper(M.controle_aide)}</p>`
    : M.roles_aide[a.role] ? `<p class="aide">${echapper(M.roles_aide[a.role])}</p>` : ''}
${rappelContrat}${mesConsoles}</div>
<div role="tablist" aria-label="${echapper(M.onglets.titre)}">${onglets}</div>${descriptions}
${panneaux}
</div>
<script type="module" src="gestion.js"></script>`);
  });

  router.get('/console.js', (_req, res) => {
    res.type('text/javascript; charset=utf-8').set('Cache-Control', 'no-cache').send(SCRIPT_CONSOLE);
  });
  router.get('/contrat.js', (_req, res) => {
    res.type('text/javascript; charset=utf-8').set('Cache-Control', 'no-cache').send(SCRIPT_CONTRAT);
  });
  router.get('/gestion.js', (_req, res) => {
    res.type('text/javascript; charset=utf-8').set('Cache-Control', 'no-cache').send(SCRIPT_GESTION);
  });

  return router;
}
