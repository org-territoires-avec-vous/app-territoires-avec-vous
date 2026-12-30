// Contrat de sous-traitance, côté mairie (décision 0095) : accepter, et
// télécharger le PDF. L’écran lui-même est rendu par routes/connexion.js.
import { withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { QUALITES, etatContrat, lireAcceptation, pdfContrat } from '../lib/contrat.js';
import { journaliser } from '../lib/intervention.js';

const SANS_CONTRAT = { statut: 409, corps: { erreur: 'aucun contrat proposé : l’exploitant de la plateforme n’est pas encore désigné' } };
const PERIME = { statut: 409, corps: { erreur: 'le contrat a changé depuis son affichage : rechargez la page et relisez-le' } };

export const ROUTES_CONTRAT = [
  {
    methode: 'post', chemin: '/api/admin/contrat/accepter',
    roles: ['admin_commune'],
    executer: async (req, { pool, envoyerMail }) => {
      const a = req.admin;
      // Le super-admin en contrôle a le rôle de la mairie, pas le pouvoir de l’engager.
      if (a.controle) return { statut: 403, corps: { erreur: 'seule la mairie peut accepter son contrat' } };
      const l = lireAcceptation(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const d = l.donnees;
      const r = await withContext(pool, contexteAdmin(a), async (q) => {
        const c = await etatContrat(q, a.commune_id);
        if (!c) return SANS_CONTRAT;
        if (c.acceptation) return { statut: 409, corps: { erreur: 'contrat déjà accepté' } };
        // On n’enregistre que ce que la personne a eu sous les yeux.
        if (d.version !== c.version || d.empreinte !== c.empreinte) return PERIME;
        const { rows: [u] } = await q.query('SELECT email FROM utilisateur WHERE id = $1', [a.utilisateur_id]);
        const { rows: [acceptation] } = await q.query(
          `INSERT INTO contrat_accepte (territoire_id, commune_id, version, projet, exploitant, texte, empreinte, nom, qualite, habilitation, email, utilisateur_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT DO NOTHING
           RETURNING version, projet, texte, empreinte, nom, qualite, habilitation, email, accepte_le`,
          [a.territoire_id, a.commune_id, c.version, c.projet, c.exploitant, c.texte, c.empreinte, d.nom, d.qualite, d.habilitation, u.email, a.utilisateur_id],
        );
        if (!acceptation) return { statut: 409, corps: { erreur: 'contrat déjà accepté' } };
        await q.query(
          `INSERT INTO arrivee_etape (commune_id, territoire_id, etape, par) VALUES ($1, $2, 'contrat', $3)
           ON CONFLICT (commune_id, etape) DO UPDATE SET faite_le = now(), par = EXCLUDED.par`, [a.commune_id, a.territoire_id, a.utilisateur_id],
        );
        await journaliser(q, a, a.commune_id, { action: 'contrat.accepter', detail: { version: c.version, projet: c.projet, qualite: d.qualite } });
        return { c: { ...c, acceptation } };
      });
      if (!r.c) return r;
      // Après la transaction : l’acceptation tient même si le mail échoue (PDF dans la console).
      const { c } = r;
      const destinataires = [...new Set([c.acceptation.email, c.email_mairie].filter(Boolean).map((e) => e.toLowerCase()))];
      let envoye = false;
      try {
        if (!envoyerMail) throw new Error('envoi non configuré');
        await envoyerMail({
          a: destinataires.join(', '),
          sujet: `${c.projet ? '[Essai] ' : ''}Contrat de sous-traitance accepté : ${c.commune}`,
          texte: `Bonjour,\n\nLe contrat de sous-traitance de données personnelles (version ${c.version}) a été accepté pour la commune de ${c.commune} par ${c.acceptation.nom}, ${QUALITES[c.acceptation.qualite].toLowerCase()}.\n\nLa copie jointe porte la preuve de cette acceptation : gardez-la avec le registre des traitements de la commune.\n\nSi cette acceptation vous surprend, prévenez aussitôt l’exploitant de la plateforme.`,
          pieces: [{ nom: 'contrat-sous-traitance.pdf', type: 'application/pdf', contenu: await pdfContrat(c) }],
        });
        envoye = true;
      } catch (e) {
        console.error(`contrat : copie non envoyée (${e.message})`);
      }
      return { statut: 201, corps: { accepte: true, email: envoye, destinataires } };
    },
  },
  {
    methode: 'get', chemin: '/api/admin/contrat/pdf',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const c = await withContext(pool, contexteAdmin(req.admin), (q) => etatContrat(q, req.admin.commune_id));
      if (!c) return SANS_CONTRAT;
      return { statut: 200, fichier: { nom: 'contrat-sous-traitance.pdf', type: 'application/pdf', contenu: await pdfContrat(c) } };
    },
  },
];
