// Contrat de sous-traitance (article 28 du RGPD) accepté dans la console par la
// mairie (décision 0095).
//
// Le texte vit dans data/contrats/sous-traitance.md : une seule source pour
// l’écran, le PDF et la relecture du DPO. Sa 1ʳᵉ ligne porte sa version, son
// statut (« projet » tant qu’il n’est pas validé) et sa date.
// ⛔ Changer le texte = changer la version : l’écran redemande l’acceptation.
// Sans exploitant désigné (EXPLOITANT_*), aucun contrat n’est proposé : on
// n’accepte pas un contrat sans cocontractant.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';

export const QUALITES = { maire: 'Maire', adjoint: 'Adjoint(e) au maire', autre: 'Autre personne habilitée' };

export function lireGabarit(source) {
  const m = /^<!-- version: (\S+) \| statut: (projet|valide) \| date: (\d{4}-\d{2}-\d{2}) -->\n/.exec(source);
  if (!m) throw new Error('contrat : 1ʳᵉ ligne « version | statut | date » attendue');
  return { version: m[1], projet: m[2] === 'projet', date: m[3], gabarit: source.slice(m[0].length).trim() };
}
export const CONTRAT = Object.freeze(lireGabarit(readFileSync(join(import.meta.dirname, '..', 'data', 'contrats', 'sous-traitance.md'), 'utf8')));

// Valeur insérée dans le texte : une ligne, sans signe de mise en forme.
const net = (s) => String(s ?? '').replace(/[*|<>{}]/g, ' ').replace(/\s+/g, ' ').trim();

// Le contrat proposé par cette installation, ou null.
export function contratCourant(env = process.env) {
  const nom = net(env.EXPLOITANT_NOM); const adresse = net(env.EXPLOITANT_ADRESSE); const representant = net(env.EXPLOITANT_REPRESENTANT);
  if (!nom || !adresse || !representant) return null;
  const siren = net(env.EXPLOITANT_SIREN);
  return { ...CONTRAT, exploitant: `${nom}, ${adresse}${siren ? `, SIREN ${siren}` : ''}, représenté par ${representant}` };
}

export function texteContrat(contrat, { commune, adresse }) {
  const valeurs = { commune: net(commune), commune_adresse: net(adresse) || 'adresse de la mairie', exploitant: contrat.exploitant };
  return contrat.gabarit.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!Object.hasOwn(valeurs, k)) throw new Error(`contrat : champ inconnu ${k}`);
    return valeurs[k];
  });
}
export const empreinteTexte = (texte) => createHash('sha256').update(texte, 'utf8').digest('hex');

// Mise en forme admise : titres, paragraphes, listes, tableaux, **gras**.
export function blocs(texte) {
  const sortie = [];
  const ajouter = (type, element) => {
    const dernier = sortie.at(-1);
    if (dernier?.type === type) dernier.lignes.push(element); else sortie.push({ type, lignes: [element] });
  };
  for (const l of texte.split('\n')) {
    let m;
    if (!l.trim()) sortie.push({ type: 'vide' });
    else if ((m = /^(#{1,2}) (.+)$/.exec(l))) sortie.push({ type: m[1].length === 1 ? 'h1' : 'h2', lignes: [m[2]] });
    else if ((m = /^- (.+)$/.exec(l))) ajouter('ul', m[1]);
    else if ((m = /^\d+\. (.+)$/.exec(l))) ajouter('ol', m[1]);
    else if (/^\|[\s|-]+\|$/.test(l)) continue;
    else if (l.startsWith('|')) ajouter('table', l.slice(1, -1).split('|').map((c) => c.trim()));
    else sortie.push({ type: 'p', lignes: [l] });
  }
  return sortie.filter((b) => b.type !== 'vide');
}

const echapper = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const enligne = (s) => echapper(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
// Le titre du contrat est un h2 : la page de la console a déjà son h1.
export function htmlContrat(texte) {
  return blocs(texte).map((b) => {
    const [un] = b.lignes;
    if (b.type === 'h1') return `<h2>${enligne(un)}</h2>`;
    if (b.type === 'h2') return `<h3>${enligne(un)}</h3>`;
    if (b.type === 'p') return `<p>${enligne(un)}</p>`;
    if (b.type === 'table') {
      // Au clavier, un tableau qui défile doit pouvoir prendre le focus.
      return `<div class="tableau" tabindex="0" role="region" aria-label="${echapper(`Tableau : ${un.join(', ')}`)}"><table><thead><tr>${un.map((c) => `<th scope="col">${enligne(c)}</th>`).join('')}</tr></thead><tbody>${b.lignes.slice(1).map((r) => `<tr>${r.map((c, i) => (i ? `<td>${enligne(c)}</td>` : `<th scope="row">${enligne(c)}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    return `<${b.type}>${b.lignes.map((x) => `<li>${enligne(x)}</li>`).join('')}</${b.type}>`;
  }).join('\n');
}

export const dateHeure = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(new Date(d));

// Les lignes de preuve, communes à l’écran et au PDF.
export function preuve(a) {
  return [
    ['Accepté par', a.nom],
    ['En qualité de', QUALITES[a.qualite] ?? a.qualite],
    ...(a.habilitation ? [['Habilitation', a.habilitation]] : []),
    ['Adresse e-mail', a.email],
    ['Date et heure', `${dateHeure(a.accepte_le)} (heure de Paris)`],
    ['Version du contrat', `${a.version}${a.projet ? ' (projet, acceptation d’essai)' : ''}`],
    ['Empreinte SHA-256 du texte', a.empreinte],
  ];
}

// PDF du texte, suivi de la preuve ; sans acceptation, il le dit.
export function pdfContrat({ texte, version, projet, commune, acceptation = null }) {
  return new Promise((ok, ko) => {
    const doc = new PDFDocument({
      size: 'A4', margin: 56, bufferPages: true, lang: 'fr-FR', displayTitle: true,
      info: { Title: `Contrat de sous-traitance — ${commune}`, Subject: `Version ${version}` },
    });
    const morceaux = [];
    doc.on('data', (m) => morceaux.push(m));
    doc.on('end', () => ok(Buffer.concat(morceaux)));
    doc.on('error', ko);
    const largeur = doc.page.width - 112;
    const riche = (s, x = 56) => {
      const parts = s.split(/\*\*/).map((t, i) => ({ t, gras: i % 2 === 1 })).filter((p) => p.t);
      parts.forEach((p, i) => {
        doc.font(p.gras ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
        const options = { width: largeur - (x - 56), continued: i < parts.length - 1, lineGap: 2 };
        if (i) doc.text(p.t, options); else doc.text(p.t, x, doc.y, options);
      });
    };
    const titre = (s, taille) => {
      if (doc.y > doc.page.height - 170) doc.addPage();
      doc.moveDown(0.8).font('Helvetica-Bold').fontSize(taille).text(s, 56, doc.y, { width: largeur }).moveDown(0.4);
    };
    const tableau = (lignes, colonnes) => {
      doc.font('Helvetica').fontSize(8.5);
      doc.x = 56;
      doc.table({
        columnStyles: colonnes, defaultStyle: { border: 0.5, borderColor: '#888888', padding: 4 },
        data: lignes.map((r, i) => r.map((c) => ({ text: c.replaceAll('**', ''), ...(i === 0 && { font: { src: 'Helvetica-Bold' }, type: 'TH' }) }))),
      });
      doc.x = 56;
      doc.moveDown(0.6);
    };
    if (projet) doc.font('Helvetica-Bold').fontSize(10).text('PROJET : texte en attente de validation, sans valeur contractuelle.').moveDown(0.5);
    for (const b of blocs(texte)) {
      const [un] = b.lignes;
      if (b.type === 'h1') titre(un, 17);
      else if (b.type === 'h2') titre(un, 12.5);
      else if (b.type === 'p') { riche(un); doc.moveDown(0.5); } else if (b.type === 'table') tableau(b.lignes, un.map(() => largeur / un.length));
      else {
        b.lignes.forEach((l, i) => {
          if (doc.y > doc.page.height - 85) doc.addPage();
          const y = doc.y;
          doc.font('Helvetica').fontSize(10).text(b.type === 'ol' ? `${i + 1}.` : '•', 60, y, { lineBreak: false });
          doc.y = y;
          riche(l, 80);
          doc.moveDown(0.25);
        });
        doc.moveDown(0.3);
      }
    }
    doc.addPage();
    titre('Preuve d’acceptation', 14);
    if (acceptation) tableau([['Élément', 'Valeur'], ['Commune', commune], ...preuve(acceptation)], [150, largeur - 150]);
    else riche(`Contrat **non accepté** à ce jour par la commune de ${commune}. Il s’accepte dans la console de la mairie, par le maire ou une personne habilitée.`);
    const { count } = doc.bufferedPageRange();
    for (let i = 0; i < count; i += 1) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0; // le pied de page ne crée pas de page
      doc.font('Helvetica').fontSize(8).text(`${commune} — contrat de sous-traitance, version ${version} — page ${i + 1} / ${count}`, 56, doc.page.height - 36, { width: largeur, align: 'center' });
    }
    doc.end();
  });
}

// Ce que la mairie envoie en acceptant.
export function lireAcceptation(b) {
  const texte = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
  const nom = texte(b?.nom); const habilitation = texte(b?.habilitation);
  if (nom.length < 2 || nom.length > 200) return { erreur: 'nom et prénom attendus' };
  if (!Object.hasOwn(QUALITES, String(b?.qualite))) return { erreur: 'qualité attendue' };
  if (b.qualite !== 'maire' && (habilitation.length < 3 || habilitation.length > 300)) return { erreur: 'indiquez la délégation ou la délibération qui vous habilite' };
  if (b.lu !== true || b.habilite !== true) return { erreur: 'les deux cases sont à cocher' };
  return { donnees: { nom, qualite: b.qualite, habilitation: b.qualite === 'maire' ? null : habilitation, version: texte(b.version), empreinte: texte(b.empreinte) } };
}

// Texte proposé à la commune, et acceptation de CETTE version avec CET exploitant.
export async function etatContrat(q, communeId, contrat = contratCourant()) {
  if (!contrat) return null;
  const { rows: [c] } = await q.query(
    'SELECT c.nom, f.adresse_mairie, f.email FROM commune c LEFT JOIN commune_fiche f ON f.commune_id = c.id WHERE c.id = $1', [communeId],
  );
  if (!c) return null;
  const { rows: [acceptation] } = await q.query(
    `SELECT version, projet, texte, empreinte, nom, qualite, habilitation, email, accepte_le FROM contrat_accepte
      WHERE commune_id = $1 AND version = $2 AND projet = $3 AND exploitant = $4`,
    [communeId, contrat.version, contrat.projet, contrat.exploitant],
  );
  // Accepté : on montre le texte gardé, pas celui qu’on fabriquerait aujourd’hui.
  const texte = acceptation?.texte ?? texteContrat(contrat, { commune: c.nom, adresse: c.adresse_mairie });
  return { version: contrat.version, projet: contrat.projet, exploitant: contrat.exploitant, commune: c.nom, email_mairie: c.email ?? null, texte, empreinte: empreinteTexte(texte), acceptation: acceptation ?? null };
}
