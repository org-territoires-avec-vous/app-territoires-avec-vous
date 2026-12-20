// Envoi des e-mails (SMTP standard, fournisseur UE en production).
// SMTP_URL absente : l’envoi échoue (journalisé), jamais en silence. En
// recette seulement (données fictives, décision 0032), le message est écrit
// dans le journal du serveur : les liens de connexion s’y lisent sans SMTP.
import nodemailer from 'nodemailer';

export function creerEnvoyeur({ smtpUrl = process.env.SMTP_URL, expediteur = process.env.MAIL_FROM, environnement = process.env.APP_ENV, journal = console.log } = {}) {
  let transport = null;
  // `pieces` (facultatif) : [{ nom, type, contenu (Buffer) }] — pièces jointes.
  return async ({ a, sujet, texte, pieces = [] }) => {
    if ((!smtpUrl || !expediteur) && environnement === 'recette') {
      const pj = pieces.length ? `\n\nPièces jointes : ${pieces.map((x) => x.nom).join(', ')}` : '';
      journal(`[recette] e-mail non envoyé (SMTP non configuré)\nÀ : ${a}\nSujet : ${sujet}\n\n${texte}${pj}`);
      return;
    }
    if (!smtpUrl || !expediteur) throw new Error('SMTP_URL ou MAIL_FROM manquante : e-mail non envoyé');
    transport ??= nodemailer.createTransport(smtpUrl);
    await transport.sendMail({
      from: expediteur, to: a, subject: sujet, text: texte,
      ...(pieces.length && { attachments: pieces.map((x) => ({ filename: x.nom, contentType: x.type, content: x.contenu })) }),
    });
  };
}
