// Sessions des admins (décision 0006, T07).
//
// Jetons aléatoires de 32 octets ; seule leur empreinte SHA-256 est en base.
// Cookie `tav_session` : HttpOnly, Secure, SameSite=Lax, limité au chemin de
// l’adresse (deux communes sur une adresse partagée ont deux sessions).
import { createHash, randomBytes } from 'node:crypto';
import { avantContexte } from '../db/contexte.js';

export const COOKIE = 'tav_session';
export const DUREE_SESSION_S = 30 * 24 * 3600;

export const nouveauJeton = () => randomBytes(32).toString('base64url');
export const empreinte = (jeton) => createHash('sha256').update(String(jeton)).digest();

export function lireCookie(req, nom = COOKIE) {
  for (const morceau of (req.get('cookie') ?? '').split(';')) {
    const i = morceau.indexOf('=');
    if (i > 0 && morceau.slice(0, i).trim() === nom) return morceau.slice(i + 1).trim();
  }
  return null;
}

export function cookieSession(jeton, base) {
  return `${COOKIE}=${jeton}; Path=${base}; Max-Age=${DUREE_SESSION_S}; HttpOnly; Secure; SameSite=Lax`;
}

export function cookieEfface(base) {
  return `${COOKIE}=; Path=${base}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

// Choix de la console sur l’adresse d’une commune (décision 0061) : l’admin de
// la commune qui l’est aussi de l’intercommunalité choisit laquelle ouvrir. Le
// cookie ne fait qu’ordonner des rôles détenus : il n’en donne aucun.
export const COOKIE_CONSOLE = 'tav_console';
export const CONSOLES = { commune: 'admin_commune', territoire: 'admin_territoire' };
export function consoleChoisie(req) {
  const choix = lireCookie(req, COOKIE_CONSOLE);
  return choix && Object.hasOwn(CONSOLES, choix) ? CONSOLES[choix] : null;
}
export function cookieConsole(choix, base) {
  return `${COOKIE_CONSOLE}=${choix}; Path=${base}; Max-Age=${365 * 24 * 3600}; HttpOnly; Secure; SameSite=Lax`;
}

// Authentificateur de l’application : session valide sur CETTE adresse ⇒
// { utilisateur_id, role, territoire_id, commune_id }, sinon null.
export function authentifierSession(obtenirPool) {
  return async (req) => {
    const jeton = lireCookie(req);
    const a = req.adresse;
    if (!jeton || !a || jeton.length > 100) return null;
    return avantContexte(obtenirPool(), (q) => q.query(
      'SELECT utilisateur_id, role, territoire_id, commune_id FROM app.session_admin($1, $2, $3, $4, $5, $6)',
      [empreinte(jeton), a.cle, a.territoire_id, a.commune_id, a.plateforme, consoleChoisie(req)],
    ).then((r) => r.rows[0] ?? null));
  };
}
