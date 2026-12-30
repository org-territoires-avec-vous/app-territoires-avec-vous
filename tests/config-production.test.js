// Contrôle de la configuration de production au démarrage (décision 0081).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifierConfigProduction as verifier } from '../lib/config-production.js';

// Texte du contrat supposé validé : son statut a son propre test.
const verifierConfigProduction = (env) => verifier(env, { projet: false });

const COMPLETE = {
  APP_ENV: 'production', TRUST_PROXY: '1', DATABASE_URL: 'postgres://tav_app@base/tav',
  SMTP_URL: 'smtp://smtp.exemple.test:587', MAIL_FROM: 'Mairie <ne-pas-repondre@exemple.test>',
  VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:contact@exemple.test',
  S3_ENDPOINT: 'https://s3.exemple.test', S3_REGION: 'fr-par', S3_BUCKET: 'b', S3_ACCESS_KEY: 'a', S3_SECRET_KEY: 's',
  PLATFORM_ADMIN_HOST: 'plateforme.exemple.test', HEBERGEUR_NOM: 'Hébergeur', HEBERGEUR_ADRESSE: '1 rue, Paris',
  EXPLOITANT_NOM: 'Exploitant', EXPLOITANT_ADRESSE: '1 rue, Paris', EXPLOITANT_REPRESENTANT: 'Camille Essai',
};

test('hors production : rien n’est exigé', () => {
  assert.deepEqual(verifierConfigProduction({ APP_ENV: 'recette' }), { erreurs: [], avertissements: [] });
});

test('production complète : aucune erreur', () => {
  assert.deepEqual(verifierConfigProduction(COMPLETE).erreurs, []);
});

test('chaque variable obligatoire manquante est nommée, sans sa valeur', () => {
  for (const nom of ['SMTP_URL', 'MAIL_FROM', 'VAPID_PRIVATE_KEY', 'S3_BUCKET', 'PLATFORM_ADMIN_HOST', 'HEBERGEUR_NOM', 'EXPLOITANT_NOM', 'TRUST_PROXY']) {
    const { erreurs } = verifierConfigProduction({ ...COMPLETE, [nom]: '' });
    assert.equal(erreurs.length, 1, nom);
    assert.match(erreurs[0], new RegExp(`^${nom} `), nom);
  }
  const { erreurs } = verifierConfigProduction({ ...COMPLETE, S3_SECRET_KEY: '' });
  assert.doesNotMatch(erreurs.join(' '), /priv|pub\b/);
});

test('base : DATABASE_URL, ou de quoi la déduire', () => {
  assert.equal(verifierConfigProduction({ ...COMPLETE, DATABASE_URL: '' }).erreurs.length, 1);
  assert.deepEqual(verifierConfigProduction({ ...COMPLETE, DATABASE_URL: '', DATABASE_MIGRATOR_URL: 'postgres://m@base/tav', DATABASE_APP_PASSWORD: 'x' }).erreurs, []);
});

test('formes refusées : S3 sans https, SMTP mal formé, variables de recette recopiées', () => {
  assert.match(verifierConfigProduction({ ...COMPLETE, S3_ENDPOINT: 'http://s3.exemple.test' }).erreurs.join(), /https/);
  assert.match(verifierConfigProduction({ ...COMPLETE, SMTP_URL: 'smtp.exemple.test' }).erreurs.join(), /smtp:\/\//);
  assert.match(verifierConfigProduction({ ...COMPLETE, RECETTE_SIREN: '200000000' }).erreurs.join(), /RECETTE_/);
});

test('TRUST_PROXY=true refusée : le client choisirait son adresse (décision 0094)', () => {
  assert.match(verifierConfigProduction({ ...COMPLETE, TRUST_PROXY: 'true' }).erreurs.join(), /TRUST_PROXY=true refusée/);
});

test('fonctions annexes éteintes : avertissement, pas de refus', () => {
  const { erreurs, avertissements } = verifierConfigProduction(COMPLETE);
  assert.deepEqual(erreurs, []);
  assert.ok(avertissements.some((a) => a.startsWith('MISTRAL_API_KEY')));
  assert.ok(avertissements.some((a) => a.startsWith('SUPERVISION_EMAIL')));
  const avecCle = verifierConfigProduction({ ...COMPLETE, MISTRAL_API_KEY: 'k' }).avertissements;
  assert.ok(avecCle.some((a) => /budget ou prix Mistral/.test(a)));
});

test('contrat encore au statut « projet » : la production refuse de démarrer (décision 0095)', () => {
  const { erreurs } = verifier(COMPLETE, { projet: true });
  assert.equal(erreurs.length, 1);
  assert.match(erreurs[0], /statut « projet »/);
});
