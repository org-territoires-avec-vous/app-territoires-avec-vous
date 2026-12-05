// Envoi des e-mails (SMTP standard, fournisseur UE en production).
// SMTP_URL absente : l’envoi échoue (journalisé), jamais en silence.
import nodemailer from 'nodemailer';

export function creerEnvoyeur({ smtpUrl = process.env.SMTP_URL, expediteur = process.env.MAIL_FROM } = {}) {
  let transport = null;
  return async ({ a, sujet, texte }) => {
    if (!smtpUrl || !expediteur) throw new Error('SMTP_URL ou MAIL_FROM manquante : e-mail non envoyé');
    transport ??= nodemailer.createTransport(smtpUrl);
    await transport.sendMail({ from: expediteur, to: a, subject: sujet, text: texte });
  };
}
