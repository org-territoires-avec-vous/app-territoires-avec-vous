// Hors du territoire (décision 0088) : page que l’habitant peut montrer à sa
// mairie. Une commune seule y trouve MAT, une intercommunalité y trouve TAV.
// Surchargeable (PAGE_PROPOSER_URL) ; une adresse hors https n’est pas reprise.
export const PAGE_PROPOSER = 'https://mairie-mezieres.github.io/mat-communes/proposer.html';

export function pageProposer(page = process.env.PAGE_PROPOSER_URL || PAGE_PROPOSER) {
  return /^https:\/\/[^\s]+$/.test(page ?? '') ? page : null;
}
