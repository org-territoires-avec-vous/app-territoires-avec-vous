// Contenu de l’e-mail de transmission à l’intercommunalité (T25) : rien de
// l’habitant, une absence nommée, la pièce jointe annoncée sans lien.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lireTransmission, messageTransmission, nomPiece, reponseParDefaut } from '../lib/transmission.js';
import { creerEnvoyeur } from '../lib/mail.js';

const S = { commune: 'Mairie X', territoire: 'CC Y', categorie: 'Voirie', cree_le: new Date('2026-12-12T09:30:00Z'),
  description: '', latitude: null, longitude: null, photo: false, email_mairie: null, telephone_mairie: null, type_photo: 'image/jpeg' };

test('absences nommées : description, position, photo ; aucun lien de carte sans position', () => {
  const m = messageTransmission(S);
  assert.match(m.texte, /Description : aucune/);
  assert.match(m.texte, /Position : non indiquée/);
  assert.match(m.texte, /Photo : aucune/);
  assert.doesNotMatch(m.texte, /geoportail|Message de la mairie/);
  assert.match(m.texte, /12 décembre 2026 à 10:30/);
  assert.equal(m.sujet, 'Signalement transmis par la mairie de Mairie X : Voirie');
  assert.equal(nomPiece(S), 'signalement-2026-12-12.jpg');
});

test('validation : message et réponse plafonnés, confirmation explicite seulement', () => {
  assert.deepEqual(lireTransmission({}).donnees, { message: null, reponse: null, confirmer: false });
  assert.equal(lireTransmission({ confirmer: 'oui' }).donnees.confirmer, false);
  assert.ok(lireTransmission({ message: 'x'.repeat(2001) }).erreur);
  assert.ok(lireTransmission({ message: 12 }).erreur);
  assert.equal(reponseParDefaut('CC Y'), 'Votre signalement relève de CC Y : nous le lui avons transmis.');
});

test('recette sans SMTP : les pièces jointes sont nommées dans le journal', async () => {
  const lignes = [];
  const envoyer = creerEnvoyeur({ smtpUrl: '', expediteur: '', environnement: 'recette', journal: (t) => lignes.push(t) });
  await envoyer({ a: 'x@essai.invalid', sujet: 's', texte: 't', pieces: [{ nom: 'p.jpg', type: 'image/jpeg', contenu: Buffer.from('a') }] });
  assert.match(lignes[0], /Pièces jointes : p\.jpg/);
});
