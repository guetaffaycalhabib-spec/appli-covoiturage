// Envoi des e-mails. Par défaut les messages sont seulement écrits dans la console :
// l'historique complet est conservé dans la table alertes_envoyees.
// En production, définir SMTP_URL (ex. smtps://user:pass@smtp.exemple.fr) et installer nodemailer.

export function creerMailer({ transport = process.env.SMTP_URL ? 'smtp' : 'console', silencieux = false } = {}) {
  let smtp;
  return {
    envoyes: [],
    async envoyer({ a, sujet, texte }) {
      this.envoyes.push({ a, sujet, texte });
      if (transport === 'smtp') {
        if (!smtp) {
          const nodemailer = await import('nodemailer');
          smtp = nodemailer.createTransport(process.env.SMTP_URL);
        }
        await smtp.sendMail({ from: process.env.SMTP_FROM || 'WinFleet <no-reply@winfleet.local>', to: a, subject: sujet, text: texte });
      } else if (!silencieux) {
        console.log(`[e-mail] à ${a} — ${sujet}`);
      }
    },
  };
}
