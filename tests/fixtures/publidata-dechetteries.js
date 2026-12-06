// Réponse de l’API Publidata (forme réelle, données fictives) : trois sites,
// l’un sans saisons, l’un saisonnier, l’un dont un horaire est illisible.
const service = { metas: { accepted_waste: ['Gravats', 'Déchets verts', 'Déchets toxiques (bricolage/décoration/chauffage/entretien maison/entretien piscine)'] } };
const site = (id, name, schedules) => ({
  _source: {
    id, name, address: `${id} rue fictive, 99000 Ville fictive`, location: { lat: 47.8 + id / 1000, lon: 1.7 }, facility_type: { name: 'Déchetterie' }, services: [service], schedules,
  },
});
export const REPONSE = {
  hits: {
    hits: [
      site(1, 'Déchetterie fictive A', [
        { schedule_type: 'public_holiday', end_at: '2099-12-31T00:00:00Z', opening_hours: 'PH off', name: 'Toute l’année' },
        { schedule_type: 'default', end_at: '2099-12-31T00:00:00Z', opening_hours: 'Mo,Tu,Sa 09:00-12:00,14:00-18:00', name: 'Toute l’année' },
      ]),
      site(2, 'Déchetterie fictive B', [
        { schedule_type: 'regular', end_at: '2020-08-14T00:00:00Z', opening_hours: '2020 Aug 12-14 Mo-Sa 07:00-13:00', name: 'Chaleur' },
        { schedule_type: 'closing_exception', end_at: '2099-02-01T00:00:00Z', opening_hours: '2099 Jan 10-2099 Feb 01 off', name: 'Travaux' },
        { schedule_type: 'regular', end_at: '2099-03-31T00:00:00Z', opening_hours: 'Jan-Mar,Oct-Dec Mo,We-Sa 10:00-12:00,14:00-17:00', name: 'Hiver' },
        { schedule_type: 'default', end_at: '2099-09-30T00:00:00Z', opening_hours: 'Apr-Sep Mo,We-Sa 09:00-12:00,14:00-18:00', name: 'Été' },
        { schedule_type: 'default', end_at: '2099-09-30T00:00:00Z', opening_hours: 'Apr-Sep We 09:00-12:00', name: 'Été mercredi' },
      ]),
      site(3, 'Déchetterie fictive C', [
        { schedule_type: 'default', end_at: '2099-12-31T00:00:00Z', opening_hours: 'sunrise-sunset', name: 'Illisible' },
      ]),
      { _source: { id: 4, name: 'Point d’apport fictif', facility_type: { name: 'Borne' } } },
    ],
  },
};
