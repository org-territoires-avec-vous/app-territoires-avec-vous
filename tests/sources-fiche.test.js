// Sources du préremplissage (T10) : lecture des formats, aucun appel réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliserAnnuaire, normaliserRne, normaliserGpu, creerSources } from '../lib/sources-fiche.js';
import { interroger } from '../lib/preremplissage.js';
import { ANNUAIRE, RNE, GPU_COMMUNE, GPU_COMMUNE_RNU, GPU_ZONE, sourcesFictives } from './fixtures/sources-fiche.js';

const COMMUNE = { id: 'x', code_insee: '99601', latitude: 47.8, longitude: 1.7 };

test('annuaire : la mairie (pas la mairie déléguée), adresse physique, horaires', () => {
  const { champs } = normaliserAnnuaire(ANNUAIRE);
  assert.equal(champs.adresse_mairie, '1 place de la Mairie, 99600 Fictive');
  assert.equal(champs.telephone, '01 00 00 00 01');
  assert.equal(champs.site_internet, 'https://www.commune-fictive.invalid/');
  assert.equal(champs.email, 'mairie@essai.invalid');
  assert.deepEqual(champs.horaires, [
    { du: 'Lundi', au: 'Vendredi', plages: [{ debut: '08:30', fin: '12:00' }, { debut: '14:00', fin: '17:30' }], commentaire: null },
    { du: 'Samedi', au: 'Samedi', plages: [{ debut: '09:00', fin: '12:00' }], commentaire: 'Sauf en août' },
  ]);
});

test('annuaire : aucune mairie ⇒ aucun champ ; réponse mal formée ⇒ erreur', () => {
  assert.deepEqual(normaliserAnnuaire({ results: [] }), { champs: {} });
  assert.throws(() => normaliserAnnuaire({}), /mal formée/);
});

test('RNE : nom, prénom, fonction seulement, le maire d’abord, quelle que soit l’apostrophe', () => {
  const { champs } = normaliserRne(RNE);
  assert.deepEqual(champs.elus, [
    { nom: 'EXEMPLE', prenom: 'Maire', fonction: 'Maire' },
    { nom: 'ESSAI', prenom: 'Adjointe', fonction: '1er adjoint' },
    { nom: 'FICTIF', prenom: 'Conseiller', fonction: null },
  ]);
  assert.ok(!JSON.stringify(champs).includes('1970'), 'aucune date de naissance');
});

test('Géoportail de l’Urbanisme : zone au point de la mairie, ou commune au RNU', () => {
  assert.deepEqual(normaliserGpu(GPU_COMMUNE, GPU_ZONE).champs, {
    sans_plu: false, plu_zone_mairie: 'UA — Zone urbaine ancienne', plu_lien: 'https://essai.invalid/reglement-ua.pdf',
  });
  assert.deepEqual(normaliserGpu(GPU_COMMUNE_RNU, null).champs, { sans_plu: true });
  assert.deepEqual(normaliserGpu({ features: [] }, null).champs, {});
  assert.throws(() => normaliserGpu({}, null), /mal formée/);
});

test('sources réelles : adresses appelées, RNE non configuré sans RNE_API_URL', async () => {
  const appels = [];
  const fauxFetch = async (url) => {
    appels.push(url);
    const corps = url.includes('lannuaire') ? ANNUAIRE : url.includes('municipality') ? GPU_COMMUNE : url.includes('zone-urba') ? GPU_ZONE : RNE;
    return { ok: true, status: 200, json: async () => corps };
  };
  const s = creerSources({ fetch: fauxFetch, env: {} });
  await s.annuaire(COMMUNE);
  await s.gpu(COMMUNE);
  assert.ok(appels[0].startsWith('https://api-lannuaire.service-public.fr/'));
  assert.ok(decodeURIComponent(appels[0]).includes('code_insee_commune = "99601"'));
  assert.equal(appels[1], 'https://apicarto.ign.fr/api/gpu/municipality?insee=99601');
  assert.ok(decodeURIComponent(appels[2]).includes('"coordinates":[1.7,47.8]'));
  await assert.rejects(s.rne(COMMUNE), (e) => e.nonConfiguree === true);

  const s2 = creerSources({ fetch: fauxFetch, env: { RNE_API_URL: 'https://rne.essai.invalid/data?commune={insee}' } });
  assert.equal((await s2.rne(COMMUNE)).champs.elus.length, 3);
  assert.equal(appels.at(-1), 'https://rne.essai.invalid/data?commune=99601');
});

test('sources réelles : sans coordonnées de mairie, pas de zone (rien d’inventé)', async () => {
  const fauxFetch = async (url) => ({ ok: true, json: async () => (url.includes('zone-urba') ? assert.fail('zone demandée') : GPU_COMMUNE) });
  const r = await creerSources({ fetch: fauxFetch, env: {} }).gpu({ ...COMMUNE, latitude: null, longitude: null });
  assert.deepEqual(r.champs, { sans_plu: false });
});

test('HTTP en erreur ⇒ la source lève', async () => {
  const s = creerSources({ fetch: async () => ({ ok: false, status: 503 }), env: {} });
  await assert.rejects(s.annuaire(COMMUNE), /annuaire : HTTP 503/);
});

test('interroger : une source en panne est nommée, les autres remplissent', async () => {
  const { rapport, champs } = await interroger(sourcesFictives({ enPanne: ['rne'] }), COMMUNE);
  const etat = Object.fromEntries(rapport.map((r) => [r.source, r.etat]));
  assert.deepEqual(etat, { annuaire: 'ok', rne: 'indisponible', gpu: 'ok' });
  assert.equal(rapport.find((r) => r.source === 'rne').libelle, 'Répertoire national des élus');
  assert.ok(!('elus' in champs));
  assert.equal(champs.horaires.source, 'annuaire');
  assert.equal(champs.plu_zone_mairie.source, 'gpu');
});

test('zone au point (T17) : adresse apicarto, partition gardée, réponse vide ⇒ aucune zone', async () => {
  const { normaliserZone } = await import('../lib/sources-fiche.js');
  let appel;
  const f = async (u) => { appel = u; return { ok: true, json: async () => GPU_ZONE }; };
  const z = await creerSources({ fetch: f, env: {} }).zoneAuPoint({ latitude: 47.8, longitude: 1.8 });
  assert.match(appel, /^https:\/\/apicarto\.ign\.fr\/api\/gpu\/zone-urba\?geom=/);
  assert.deepEqual(JSON.parse(decodeURIComponent(appel.split('geom=')[1])), { type: 'Point', coordinates: [1.8, 47.8] });
  assert.deepEqual(z, { code: 'UA', libelle: 'Zone urbaine ancienne', type: 'U', lien: 'https://essai.invalid/reglement-ua.pdf', partition: null });
  assert.equal(normaliserZone({ type: 'FeatureCollection', features: [] }), null);
  assert.throws(() => normaliserZone({}), /mal formée/);
});

test('RNE : une réponse sur plusieurs pages est refusée, jamais tronquée en silence', () => {
  const ligne = { "Nom de l'élu": 'PETIT', "Prénom de l'élu": 'Léa', 'Libellé de la fonction': 'Maire' };
  assert.throws(() => normaliserRne({ data: [ligne], links: { next: 'https://rne.essai.invalid/page/2' } }), /incomplète/);
  assert.throws(() => normaliserRne({ data: [ligne], meta: { total: 29 } }), /incomplète/);
  assert.equal(normaliserRne({ data: [ligne], links: { next: null }, meta: { total: 1 } }).champs.elus.length, 1);
});
