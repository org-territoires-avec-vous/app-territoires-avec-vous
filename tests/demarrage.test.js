// Démarrage de l’image (T21, décision 0032) : adresse de tav_app déduite,
// proxy de confiance, configuration de la recette, e-mails sans SMTP en recette.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urlApplicative } from '../db/preparer.js';
import { lireTrustProxy } from '../app.js';
import { lireConfigRecette } from '../lib/recette.js';
import { creerEnvoyeur } from '../lib/mail.js';

test('adresse de tav_app : même hôte et même base, autre utilisateur', () => {
  const u = new URL(urlApplicative('postgres://proprietaire:secret-essai@base.essai.invalid:5432/tav?sslmode=require', 'a/b@c'));
  assert.equal(u.username, 'tav_app');
  assert.equal(decodeURIComponent(u.password), 'a/b@c');
  assert.equal(u.host, 'base.essai.invalid:5432');
  assert.equal(u.pathname, '/tav');
  assert.equal(u.searchParams.get('sslmode'), 'require');
});

test('proxy de confiance : local par défaut, sinon celui de l’hébergeur', () => {
  assert.equal(lireTrustProxy(undefined), 'loopback');
  assert.equal(lireTrustProxy('true'), true);
  assert.equal(lireTrustProxy('2'), 2);
  assert.equal(lireTrustProxy('10.0.0.0/8'), '10.0.0.0/8');
});

test('recette : configuration lue seulement en recette, et vérifiée', () => {
  assert.equal(lireConfigRecette({ APP_ENV: 'production', RECETTE_SIREN: '999000851' }), null);
  assert.equal(lireConfigRecette({ APP_ENV: 'recette' }), null);
  assert.throws(() => lireConfigRecette({ APP_ENV: 'recette', RECETTE_SIREN: '123', PLATFORM_ADMIN_HOST: 'h' }), /9 chiffres/);
  assert.throws(() => lireConfigRecette({ APP_ENV: 'recette', RECETTE_SIREN: '999000851' }), /PLATFORM_ADMIN_HOST/);
  assert.deepEqual(lireConfigRecette({ APP_ENV: 'recette', RECETTE_SIREN: '999000851', PLATFORM_ADMIN_HOST: 'Recette.Essai.Invalid', RECETTE_COMMUNES: ' a, B ,' }),
    { siren: '999000851', hote: 'recette.essai.invalid', communes: ['a', 'b'], adminTerritoire: '', dechetteries: '' });
  const avec = { APP_ENV: 'recette', RECETTE_SIREN: '999000851', PLATFORM_ADMIN_HOST: 'h' };
  assert.equal(lireConfigRecette({ ...avec, RECETTE_DECHETTERIES: ' https://widgets.publidata.io/X/waste_collections/253615/facilities/ ' }).dechetteries,
    'https://widgets.publidata.io/X/waste_collections/253615/facilities/');
  assert.throws(() => lireConfigRecette({ ...avec, RECETTE_DECHETTERIES: 'https://exemple.invalid/' }), /RECETTE_DECHETTERIES/);
});

test('e-mails sans SMTP : écrits au journal en recette, refusés ailleurs', async () => {
  const lignes = [];
  await creerEnvoyeur({ smtpUrl: '', expediteur: '', environnement: 'recette', journal: (l) => lignes.push(l) })({ a: 'x@essai.invalid', sujet: 'S', texte: 'Lien' });
  assert.match(lignes[0], /^\[recette\][\s\S]*x@essai\.invalid[\s\S]*Lien$/);
  await assert.rejects(creerEnvoyeur({ smtpUrl: '', expediteur: '', environnement: 'production' })({ a: 'x', sujet: 'S', texte: 'T' }), /SMTP_URL/);
});
