// Conseil municipal (T32, décision 0070) : ordre d’affichage, saisies de la
// mairie, reprise du Répertoire national des élus, présentation à l’habitant.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FONCTION_SANS_FONCTION, elusDuRne, lireCommission, lireElu, ordonner, presenterConseil, rang } from '../lib/conseil.js';

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('ordre : maire, adjoints dans leur ordre, délégués, puis les autres par nom', () => {
  const e = (fonction, nom) => ({ prenom: 'X', nom, fonction });
  const liste = ordonner([
    e('Conseillère municipale', 'Bernard'), e('3e adjointe', 'Zola'), e('Conseiller délégué', 'Durand'),
    e('1er adjoint au maire', 'Martin'), e('Maire', 'Petit'), e('Deuxième adjoint', 'Aubert'),
    e(FONCTION_SANS_FONCTION, 'Arnaud'), e('10e adjoint', 'Roux'),
  ]);
  assert.deepEqual(liste.map((x) => x.nom), ['Petit', 'Martin', 'Aubert', 'Zola', 'Roux', 'Durand', 'Arnaud', 'Bernard']);
  assert.ok(rang('Maire') < rang('1re adjointe'));
  assert.ok(rang('Maire délégué') === 0, 'commune nouvelle : le maire délégué reste en tête');
  assert.ok(rang('Adjoint') > rang('9e adjoint'), 'adjoint sans numéro : après les adjoints numérotés');
});

test('élu : prénom, nom et fonction requis ; délégation facultative ; espaces normalisés', () => {
  assert.match(lireElu({ nom: 'Petit', fonction: 'Maire' }).erreur, /prénom/);
  assert.match(lireElu({ prenom: 'Léa', nom: 'Petit' }).erreur, /fonction/);
  assert.match(lireElu({ prenom: 'Léa', nom: 'Petit', fonction: 'Maire', delegation: 'x'.repeat(201) }).erreur, /délégation/);
  const ok = lireElu({ prenom: '  Léa ', nom: 'Petit', fonction: 'Maire', delegation: '  Finances   et achats ' });
  assert.deepEqual(ok.donnees, { prenom: 'Léa', nom: 'Petit', fonction: 'Maire', delegation: 'Finances et achats',
    photo_media: null, vignette_media: null, photo_accord: false });
});

test('photo : jamais sans l’accord de l’élu, portrait et vignette ensemble', () => {
  const base = { prenom: 'Léa', nom: 'Petit', fonction: 'Maire' };
  assert.match(lireElu({ ...base, photo_media: U(1), vignette_media: U(2) }).erreur, /accord/);
  assert.match(lireElu({ ...base, photo_media: U(1), photo_accord: true }).erreur, /ensemble/);
  assert.match(lireElu({ ...base, photo_media: 'pas-un-uuid', vignette_media: U(2), photo_accord: true }).erreur, /ensemble/);
  assert.match(lireElu({ ...base, photo_accord: 'oui' }).erreur, /accord/);
  assert.equal(lireElu({ ...base, photo_media: U(1), vignette_media: U(2), photo_accord: true }).donnees.photo_media, U(1));
});

test('commission : nom requis, élus connus, rôle de la liste, un élu une fois', () => {
  const connus = new Set([U(1), U(2)]);
  assert.match(lireCommission({ membres: [] }, connus).erreur, /nom/);
  assert.match(lireCommission({ nom: 'Finances', membres: [{ elu_id: U(9), role: 'membre' }] }, connus).erreur, /inconnu/);
  assert.match(lireCommission({ nom: 'Finances', membres: [{ elu_id: U(1), role: 'chef' }] }, connus).erreur, /rôle/);
  assert.match(lireCommission({ nom: 'Finances', membres: [{ elu_id: U(1), role: 'membre' }, { elu_id: U(1), role: 'president' }] }, connus).erreur, /deux fois/);
  assert.deepEqual(lireCommission({ nom: ' Finances ', membres: [{ elu_id: U(1), role: 'president' }] }, connus).donnees,
    { nom: 'Finances', membres: [{ elu_id: U(1), role: 'president' }] });
});

test('RNE : ajoute les absents seulement (accents et casse ignorés), sans fonction ⇒ libellé neutre', () => {
  const rne = [
    { prenom: 'Élodie', nom: 'FRANÇOIS', fonction: null },
    { prenom: 'Romuald', nom: 'GENTY', fonction: 'Maire' },
    { prenom: 'Léane', nom: 'FARINA-JAVOY', fonction: null },
    { prenom: 'Léane', nom: 'Farina Javoy', fonction: null },
    { prenom: '', nom: 'SANS PRENOM' },
  ];
  const nouveaux = elusDuRne(rne, [{ prenom: 'Elodie', nom: 'François' }]);
  assert.deepEqual(nouveaux, [
    { prenom: 'Romuald', nom: 'GENTY', fonction: 'Maire' },
    { prenom: 'Léane', nom: 'FARINA-JAVOY', fonction: FONCTION_SANS_FONCTION },
  ]);
  assert.deepEqual(elusDuRne(null, []), []);
});

test('habitant : élus ordonnés, commissions rangées par rôle, rien d’inventé', () => {
  const elus = [
    { id: U(1), prenom: 'Ana', nom: 'Zed', fonction: 'Conseillère municipale', delegation: null, photo_media: null, vignette_media: null },
    { id: U(2), prenom: 'Léa', nom: 'Petit', fonction: 'Maire', delegation: 'Finances', photo_media: U(10), vignette_media: U(11) },
  ];
  const commissions = [{ id: U(20), nom: 'Urbanisme' }, { id: U(21), nom: 'Finances' }];
  const membres = [
    { commission_id: U(20), elu_id: U(2), role: 'membre' }, { commission_id: U(21), elu_id: U(2), role: 'president' },
    { commission_id: U(20), elu_id: U(1), role: 'membre' },
  ];
  const r = presenterConseil(elus, commissions, membres, (id) => `https://s3.essai.invalid/${id}`);
  assert.deepEqual(r.elus.map((e) => e.nom), ['Petit', 'Zed']);
  assert.deepEqual(r.elus[0].commissions, { president: ['Finances'], membre: ['Urbanisme'] });
  assert.equal(r.elus[0].vignette, `https://s3.essai.invalid/${U(11)}`);
  assert.equal(r.elus[1].photo, null);
  assert.equal(r.elus[1].delegation, null);
  assert.deepEqual(r.elus[1].commissions, { membre: ['Urbanisme'] });
});
