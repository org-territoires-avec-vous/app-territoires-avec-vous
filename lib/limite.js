// Limite de débit en mémoire, par clé (adresse IP et commune) : borne les
// envois anonymes (signalements, photos) d’un même client. Par instance : une
// protection contre l’abus, pas un quota exact.
export function creerLimite({ max, fenetreMs }) {
  const vus = new Map();
  return (cle, maintenant = Date.now()) => {
    const recents = (vus.get(cle) ?? []).filter((t) => maintenant - t < fenetreMs);
    if (recents.length >= max) { vus.set(cle, recents); return false; }
    recents.push(maintenant);
    vus.set(cle, recents);
    if (vus.size > 10_000) for (const [k, v] of vus) if (!v.some((t) => maintenant - t < fenetreMs)) vus.delete(k);
    return true;
  };
}
