// Urbanisme (BF-28, BF-33 ; T17, décision 0013).
//
// La tuile affiche la zone du Géoportail de l’Urbanisme au point demandé (la
// mairie par défaut), le lien vers le document officiel et le contact de la
// mairie. Les règles par zone sont des DONNÉES (`plu_regle`), saisies par le
// super-admin seul (RLS), jamais du code. Commune sans PLU (RNU) ⇒ message dédié.
// Rien d’inventé : une source en panne ⇒ zone « indisponible ».

// La partition GPU d’une autre commune (DU_<insee> ≠ le nôtre) : ses règles ne
// sont pas celles de la commune. Une partition intercommunale (SIREN) est admise.
function horsCommune(zone, codeInsee) {
  const m = /^DU_(\d[\dAB]\d{3})$/.exec(zone?.partition ?? '');
  return Boolean(m && m[1] !== codeInsee);
}

// `base(fn)` ouvre une transaction courte (fn reçoit q) : le Géoportail est
// interrogé ENTRE deux transactions, jamais dedans (décision 0094).
export async function urbanisme(base, sources, communeId, point = null) {
  const { rows: [c] } = await base((q) => q.query(
    `SELECT c.code_insee, c.latitude::float8 AS latitude, c.longitude::float8 AS longitude,
            f.sans_plu, f.plu_lien, f.telephone, f.email, f.urbanisme_contact
       FROM commune c LEFT JOIN commune_fiche f ON f.commune_id = c.id WHERE c.id = $1`, [communeId],
  ));
  if (!c) return null;
  const contact = { telephone: c.telephone ?? null, email: c.email ?? null, urbanisme: c.urbanisme_contact ?? null };
  if (c.sans_plu) return { sans_plu: true, document: null, contact, zone: null };

  const ici = point ?? (c.latitude !== null && c.longitude !== null ? { latitude: c.latitude, longitude: c.longitude } : null);
  let zone;
  if (!ici) {
    zone = { etat: 'indisponible', motif: 'point inconnu' };
  } else {
    try {
      const z = await sources.zoneAuPoint(ici);
      zone = !z ? { etat: 'aucune' }
        : horsCommune(z, c.code_insee) ? { etat: 'hors_commune', code: z.code, libelle: z.libelle, lien: z.lien }
          : { etat: 'ok', code: z.code, libelle: z.libelle, lien: z.lien };
    } catch {
      zone = { etat: 'indisponible' };
    }
  }
  // Règles de la zone : la version la plus récemment approuvée.
  let regles = null;
  if (zone.etat === 'ok' && zone.code) {
    const { rows: [r] } = await base((q) => q.query(
      `SELECT zone, regles, document_url, approuve_le::text FROM plu_regle
        WHERE commune_id = $1 AND zone = $2 ORDER BY approuve_le DESC LIMIT 1`, [communeId, zone.code],
    ));
    regles = r ?? null;
  }
  return {
    sans_plu: c.sans_plu ?? null, // null : fiche non renseignée (inconnu, pas « non »)
    document: regles?.document_url ?? zone.lien ?? c.plu_lien ?? null,
    contact, zone, point: ici, regles,
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Saisie du super-admin : { commune_id, zone, regles: [{ titre, texte }], document_url, approuve_le }.
export function lireRegle(b = {}) {
  const zone = typeof b.zone === 'string' ? b.zone.trim() : '';
  if (!UUID.test(String(b.commune_id ?? ''))) return { erreur: 'commune attendue' };
  if (!zone || zone.length > 20) return { erreur: 'zone attendue (son code, tel que le Géoportail le donne)' };
  if (!Array.isArray(b.regles) || !b.regles.length || b.regles.length > 50
    || !b.regles.every((r) => typeof r?.titre === 'string' && r.titre.trim() && r.titre.length <= 100 && typeof r?.texte === 'string' && r.texte.trim() && r.texte.length <= 4000)) {
    return { erreur: 'règles : [{titre, texte}]' };
  }
  if (!/^https:\/\/\S{1,500}$/.test(b.document_url ?? '')) return { erreur: 'document_url : adresse https du document officiel' };
  if (!DATE.test(b.approuve_le ?? '') || Number.isNaN(Date.parse(b.approuve_le))) return { erreur: 'approuve_le : AAAA-MM-JJ' };
  return {
    regle: {
      commune_id: b.commune_id, zone, document_url: b.document_url, approuve_le: b.approuve_le,
      regles: b.regles.map((r) => ({ titre: r.titre.trim(), texte: r.texte.trim() })),
    },
  };
}
