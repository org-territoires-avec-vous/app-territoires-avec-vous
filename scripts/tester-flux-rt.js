// Tester un flux GTFS-RT AVANT de l’ajouter (décision 0063) : le flux se
// lit-il, est-il frais, et ses trajets sont-ils ceux des horaires GTFS de la
// source ? Un flux dont aucun trajet ne se retrouve dans les horaires ne
// donnerait jamais aucun retard, sans la moindre erreur : c’est ce taux de
// rapprochement qui décide.
//
//   node scripts/tester-flux-rt.js <adresse du flux> [<adresse de l’archive GTFS>]
//
// Exemple (Rémi, si la Région publie un flux) :
//   node scripts/tester-flux-rt.js https://…/remi-trip-updates.pb \
//     https://fr.ftp.opendatasoft.com/centrevaldeloire/OKINAGTFS/GTFS_AO/REMI.zip
//
// Rien n’est écrit en base. Si le flux convient, l’ajouter par une ligne :
//   INSERT INTO transport_flux (id, source, libelle, url)
//   VALUES ('remi-retards', 'remi', 'Rémi — retards et suppressions', '<adresse>');
import { lireFlux } from '../lib/gtfs-rt.js';
import { lireArchive } from '../lib/gtfs.js';
import { telechargerFlux } from '../lib/transports-rt.js';
import { telecharger } from '../lib/transports.js';

const [urlFlux, urlGtfs] = process.argv.slice(2);
if (!urlFlux || !/^https:\/\//.test(urlFlux)) {
  console.error('Usage : node scripts/tester-flux-rt.js <adresse https du flux> [<adresse https de l’archive GTFS>]');
  process.exit(2);
}

const flux = lireFlux(await telechargerFlux(urlFlux));
const age = Math.round((Date.now() - Date.parse(flux.horodatage)) / 60_000);
const supprimes = flux.trajets.filter((t) => t.supprime).length;
const avecRetard = flux.trajets.filter((t) => t.retard_s !== null || t.arrets.some((a) => a.retard_s !== null || a.heure_s)).length;
console.log(`Flux lu : horodaté ${flux.horodatage} (il y a ${age} min)${age > 30 ? ' ⚠️ FIGÉ : la plateforme le refuserait' : ''}.`);
console.log(`Trajets : ${flux.trajets.length} (${avecRetard} avec retard ou heure, ${supprimes} supprimés). Alertes : ${flux.alertes.length}.`);
console.log(`Exemples de trajets : ${flux.trajets.slice(0, 5).map((t) => `${t.trajet} (${t.service_le ?? 'jour ?'})`).join(', ') || 'aucun'}`);
for (const a of flux.alertes.slice(0, 3)) console.log(`Alerte : ${a.entete ?? a.description} — cibles : ${a.cibles.map((c) => c.route ?? c.quai ?? c.trajet).join(', ') || 'réseau entier (non gardée)'}`);

if (urlGtfs) {
  const lire = await lireArchive(await telecharger(urlGtfs));
  const trajets = new Set(); const routes = new Set(); const arrets = new Set();
  for await (const t of lire('trips.txt')) { trajets.add(t.trip_id); routes.add(t.route_id); }
  for await (const s of lire('stops.txt')) arrets.add(s.stop_id);
  const reconnus = flux.trajets.filter((t) => trajets.has(t.trajet)).length;
  const quais = flux.trajets.flatMap((t) => t.arrets.map((a) => a.quai).filter(Boolean));
  const quaisReconnus = quais.filter((q) => arrets.has(q)).length;
  const cibles = flux.alertes.flatMap((a) => a.cibles);
  const ciblesReconnues = cibles.filter((c) => (c.route && routes.has(c.route)) || (c.quai && arrets.has(c.quai)) || (c.trajet && trajets.has(c.trajet))).length;
  const pc = (a, b) => (b ? `${Math.round((100 * a) / b)} %` : '—');
  console.log(`Rapprochement avec les horaires : trajets ${reconnus}/${flux.trajets.length} (${pc(reconnus, flux.trajets.length)}), arrêts ${quaisReconnus}/${quais.length} (${pc(quaisReconnus, quais.length)}), cibles d’alertes ${ciblesReconnues}/${cibles.length} (${pc(ciblesReconnues, cibles.length)}).`);
  if (flux.trajets.length && reconnus === 0) {
    console.log('⛔ Aucun trajet du flux n’existe dans les horaires : identifiants différents, ce flux n’afficherait jamais rien.');
    process.exit(1);
  }
}
