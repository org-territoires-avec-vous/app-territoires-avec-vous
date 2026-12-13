// Archive GTFS fabriquée pour les tests (T30) : forme des vraies archives de
// la Région (cars Rémi : zones d’arrêt « StopPlace » et quais « Quay »,
// girouette lisible) et de la SNCF (girouette = numéro du train, horaires
// au-delà de 24:00). Positions autour de (47.8, 1.7), la mairie des tests.
import { deflateRawSync, crc32 } from 'node:zlib';

// Zip minimal (compression « deflate ») : en-têtes locaux, répertoire central, fin.
export function zip(fichiers) {
  const locaux = []; const central = []; let decalage = 0;
  for (const [nom, contenu] of Object.entries(fichiers)) {
    const brut = Buffer.from(contenu, 'utf8');
    const comp = deflateRawSync(brut);
    const n = Buffer.from(nom, 'utf8');
    const crc = crc32(brut);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8);
    l.writeUInt32LE(crc, 14); l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(brut.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(brut.length, 24); c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(decalage, 42);
    locaux.push(l, n, comp); central.push(c, n);
    decalage += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(central.length / 2, 8); fin.writeUInt16LE(central.length / 2, 10);
  fin.writeUInt32LE(cd.length, 12); fin.writeUInt32LE(decalage, 16);
  return Buffer.concat([...locaux, cd, fin]);
}

const jour = (j, n) => { const d = new Date(`${j}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const g = (j) => j.replaceAll('-', '');

// Cars : ligne « 8 », zones « Mairie » (deux quais), « Le Hameau » (1,5 km),
// « La Croix » (5 km), « Bout du monde » (≈ 50 km, hors rayon).
export function archiveCars(aujourdhui, { couvreJusqu = jour(aujourdhui, 60) } = {}) {
  const demain = jour(aujourdhui, 1);
  return zip({
    'agency.txt': 'agency_id,agency_name,agency_url,agency_timezone\nR,Cars fictifs,https://essai.invalid,Europe/Paris\n',
    'stops.txt': [
      'stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type,parent_station',
      'R:SP:1,,Mairie,47.800500,1.700500,1,',
      'R:Q:1a,M1,Mairie,47.800500,1.700400,0,R:SP:1',
      'R:Q:1b,M2,Mairie,47.800600,1.700600,0,R:SP:1',
      'R:SP:2,,Le Hameau,47.813500,1.700000,1,',
      'R:Q:2,H1,Le Hameau,47.813500,1.700000,0,R:SP:2',
      'R:SP:3,,"La Croix, carrefour",47.845000,1.700000,1,',
      'R:Q:3,C1,"La Croix, carrefour",47.845000,1.700000,0,R:SP:3',
      'R:Q:9,B1,Bout du monde,48.250000,1.700000,0,',
    ].join('\n'),
    'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_type,route_color,route_text_color\n"R:L:8",R,8,"Ville A - Ville B",3,1D4ED8,FFFFFF\n',
    'calendar.txt': `service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nTOUS,1,1,1,1,1,1,1,${g(jour(aujourdhui, -10))},${g(couvreJusqu)}\n`,
    // Le service « SAUF_DEMAIN » ne roule pas demain (exception), « DEMAIN_SEUL » roule demain seulement.
    'calendar_dates.txt': `service_id,date,exception_type\nTOUS,${g(demain)},2\n${couvreJusqu < aujourdhui ? '' : `DEMAIN_SEUL,${g(demain)},1\n`}`,
    'trips.txt': [
      'route_id,service_id,trip_id,trip_headsign,direction_id',
      '"R:L:8",TOUS,T1,"Ville A ->",0',
      '"R:L:8",TOUS,T2,Ville B,1',
      '"R:L:8",TOUS,TNUIT,Ville A,0',
      '"R:L:8",DEMAIN_SEUL,T3,Ville A,0',
    ].join('\n'),
    'stop_times.txt': [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type',
      // T1 : Hameau 06:40 → Mairie 06:44 → Croix 06:50 → Bout du monde (terminus).
      'T1,06:40:00,06:40:00,R:Q:2,1,0,1', 'T1,06:44:00,06:44:00,R:Q:1a,2,0,0', 'T1,06:50:00,06:50:00,R:Q:3,3,0,0', 'T1,07:40:00,07:40:00,R:Q:9,4,0,0',
      // T2 : Bout du monde → Croix (descente seule) → Mairie (terminus) : aucun départ.
      'T2,17:00:00,17:00:00,R:Q:9,1,0,0', 'T2,18:00:00,18:00:00,R:Q:3,2,1,0', 'T2,18:08:00,18:08:00,R:Q:1b,3,0,0',
      // Service de nuit : 24:10 appartient au lendemain.
      'TNUIT,24:10:00,24:10:00,R:Q:1a,1,0,0', 'TNUIT,25:00:00,25:00:00,R:Q:9,2,0,0',
      'T3,09:26:00,09:26:00,R:Q:1a,1,0,0', 'T3,10:30:00,10:30:00,R:Q:9,2,0,0',
    ].join('\n'),
    'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nS,47.8,1.7,1\n',
  });
}

// Trains : trois gares à 4, 7 et 9 km (les deux plus proches sont choisies
// automatiquement), un car de substitution (type 3) ; girouette numérique.
export function archiveTrains(aujourdhui) {
  return zip({
    'stops.txt': [
      'stop_id,stop_name,stop_desc,stop_lat,stop_lon,zone_id,stop_url,location_type,parent_station',
      'StopArea:G1,Gare fictive,,47.836000,1.700000,,,1,',
      'StopPoint:G1,Gare fictive,,47.836000,1.700000,,,0,StopArea:G1',
      'StopArea:G2,Gare deux,,47.863000,1.700000,,,1,',
      'StopPoint:G2,Gare deux,,47.863000,1.700000,,,0,StopArea:G2',
      'StopArea:G3,Gare trois,,47.881000,1.700000,,,1,',
      'StopPoint:G3,Gare trois,,47.881000,1.700000,,,0,StopArea:G3',
      'StopArea:G9,Grande Ville,,48.800000,2.300000,,,1,',
      'StopPoint:G9,Grande Ville,,48.800000,2.300000,,,0,StopArea:G9',
    ].join('\n'),
    'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_url,route_color,route_text_color\nK,1,K16,Ligne fictive,,2,,,\n',
    'calendar_dates.txt': `service_id,date,exception_type\n${Array.from({ length: 30 }, (_, i) => `S1,${g(jour(aujourdhui, i - 1))},1`).join('\n')}\n`,
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id\nK,S1,TR1,860201,0\n',
    'stop_times.txt': [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,stop_headsign,pickup_type,drop_off_type,shape_dist_traveled',
      'TR1,07:00:00,07:00:00,StopPoint:G3,0,,0,1,', 'TR1,07:05:00,07:05:00,StopPoint:G2,1,,0,0,',
      'TR1,07:10:00,07:10:00,StopPoint:G1,2,,0,0,', 'TR1,08:30:00,08:30:00,StopPoint:G9,3,,0,0,',
    ].join('\n'),
  });
}
