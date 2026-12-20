// Flux GTFS-RT fabriqués pour les tests (décision 0063) : un encodeur
// protobuf minimal (varint, longueur préfixée), et des flux à la forme des
// vrais (SNCF : retards par arrêt, suppressions, alertes ciblées).
const varint = (n) => {
  let v = BigInt.asUintN(64, BigInt(n)); const o = [];
  do { let b = Number(v & 0x7fn); v >>= 7n; if (v) b |= 0x80; o.push(b); } while (v);
  return Buffer.from(o);
};
const cle = (n, type) => varint((n << 3) | type);

// Un message : liste de [numéro, valeur] ; valeur = nombre (varint), chaîne,
// Buffer (message déjà encodé) ou tableau (message à encoder).
export function message(champs) {
  return Buffer.concat(champs.filter(([, v]) => v !== undefined && v !== null).map(([n, v]) => {
    if (typeof v === 'number' || typeof v === 'bigint') return Buffer.concat([cle(n, 0), varint(v)]);
    const b = Buffer.isBuffer(v) ? v : Array.isArray(v) ? message(v) : Buffer.from(String(v), 'utf8');
    return Buffer.concat([cle(n, 2), varint(b.length), b]);
  }));
}

const g = (j) => j.replaceAll('-', '');
const texte = (t) => [[1, [[1, t], [2, 'fr']]]];

export function trajetMaj({ trajet, jour, supprime = false, retard = null, arrets = [] }) {
  return [[3, [
    [1, [[1, trajet], [3, jour ? g(jour) : null], [4, supprime ? 3 : 0]]],
    ...arrets.map((a) => [2, [[1, a.seq], [4, a.quai], [5, a.saute ? 1 : a.sansDonnee ? 2 : 0],
      [3, a.retard !== undefined || a.heure !== undefined ? [[1, a.retard], [2, a.heure]] : null]]]),
    [5, retard],
  ]]];
}

export function alerte({ entete, description, route, quai, trajet, debut, fin, url, effet = 6 }) {
  return [[5, [
    [1, [[1, debut], [2, fin]]],
    [5, [[2, route], [4, trajet ? [[1, trajet]] : null], [5, quai]]],
    [7, effet],
    [8, url ? texte(url) : null],
    [10, entete ? texte(entete) : null],
    [11, description ? texte(description) : null],
  ]]];
}

/** Un flux : entités = [[id, champs de l’entité]]. */
export function flux(entites, { horodatage = Math.floor(Date.now() / 1000) } = {}) {
  return message([
    [1, [[1, '2.0'], [2, 0], [3, horodatage]]],
    ...entites.map(([id, e]) => [2, [[1, id], ...e]]),
  ]);
}
