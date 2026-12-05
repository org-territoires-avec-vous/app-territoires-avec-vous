// Lecture d’un agenda iCal (RFC 5545), juste ce qu’il faut pour l’import en
// lecture seule (BF-10, T13) : VEVENT, UID, SUMMARY, DESCRIPTION, LOCATION,
// DTSTART, DTEND. Heures « flottantes » ou avec TZID : heure de Paris par défaut
// (un agenda de mairie française) ; TZID inconnu ⇒ heure de Paris aussi.
// Un événement sans UID ou sans début est ignoré (rien d’inventé).

// Lignes repliées : une ligne qui commence par une espace ou une tabulation
// continue la précédente.
function deplier(texte) {
  return texte.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

const desechapper = (v) => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();

// Décalage (en minutes) d’un fuseau à un instant donné, via Intl.
function decalage(fuseau, instant) {
  const parties = new Intl.DateTimeFormat('en-US', {
    timeZone: fuseau, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(instant);
  const v = Object.fromEntries(parties.map((p) => [p.type, Number(p.value)]));
  return (Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second) - instant.getTime()) / 60_000;
}

function fuseauValide(f) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: f }); return true; } catch { return false; }
}

// Heure murale d’un fuseau → instant UTC (deux passes : traverse les changements d’heure).
function versUtc(a, mo, j, h, mi, s, fuseau) {
  const naif = Date.UTC(a, mo - 1, j, h, mi, s);
  let t = naif - decalage(fuseau, new Date(naif)) * 60_000;
  t = naif - decalage(fuseau, new Date(t)) * 60_000;
  return new Date(t);
}

export function lireDate(valeur, params = {}, fuseauDefaut = 'Europe/Paris') {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(valeur.trim());
  if (!m) return null;
  const [, a, mo, j, h, mi, s, z] = m;
  if (h === undefined) return { date: `${a}-${mo}-${j}`, journee: true, instant: versUtc(+a, +mo, +j, 0, 0, 0, fuseauDefaut) };
  if (z) return { journee: false, instant: new Date(Date.UTC(+a, +mo - 1, +j, +h, +mi, +s)) };
  const fuseau = params.TZID && fuseauValide(params.TZID) ? params.TZID : fuseauDefaut;
  return { journee: false, instant: versUtc(+a, +mo, +j, +h, +mi, +s, fuseau) };
}

export function lireIcal(texte) {
  if (typeof texte !== 'string' || !texte.includes('BEGIN:VCALENDAR')) throw new Error('iCal : calendrier attendu');
  const evenements = [];
  let courant = null;
  for (const ligne of deplier(texte)) {
    if (ligne === 'BEGIN:VEVENT') { courant = {}; continue; }
    if (ligne === 'END:VEVENT') {
      if (courant?.uid && courant.debut) evenements.push(courant);
      courant = null;
      continue;
    }
    if (!courant) continue;
    const deuxPoints = ligne.indexOf(':');
    if (deuxPoints < 0) continue;
    const [nom, ...p] = ligne.slice(0, deuxPoints).split(';');
    const params = Object.fromEntries(p.map((x) => x.split('=')).map(([k, v]) => [k.toUpperCase(), (v ?? '').replace(/^"|"$/g, '')]));
    const valeur = ligne.slice(deuxPoints + 1);
    switch (nom.toUpperCase()) {
      case 'UID': courant.uid = valeur.trim().slice(0, 300); break;
      case 'SUMMARY': courant.titre = desechapper(valeur).slice(0, 200); break;
      case 'DESCRIPTION': courant.description = desechapper(valeur).slice(0, 5000); break;
      case 'LOCATION': courant.lieu = desechapper(valeur).slice(0, 300); break;
      case 'DTSTART': courant.debut = lireDate(valeur, params); break;
      case 'DTEND': courant.fin = lireDate(valeur, params); break;
      default:
    }
  }
  return evenements;
}
