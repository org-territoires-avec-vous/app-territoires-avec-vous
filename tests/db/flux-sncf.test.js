// Info trafic (décision 0063, migration 0061) : les adresses des flux SNCF sont
// celles relevées sur transport.data.gouv.fr. L’ancienne (« sncf-all-… »)
// répondait 404 : jamais lue en recette.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connecter, urlBase } from './aide.js';

const url = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url ? false : 'base absente' };

test('flux SNCF : adresses relevées, pas l’ancienne en 404', opts, async () => {
  const c = await connecter(url);
  try {
    const { rows } = await c.query(`SELECT id, url FROM transport_flux WHERE source = 'sncf' ORDER BY id`);
    assert.deepEqual(rows, [
      { id: 'sncf-alertes', url: 'https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-service-alerts' },
      { id: 'sncf-retards', url: 'https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-trip-updates' },
    ]);
  } finally {
    await c.end();
  }
});
