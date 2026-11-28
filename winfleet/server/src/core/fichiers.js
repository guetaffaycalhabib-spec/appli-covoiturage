// Stockage chiffré des scans et photos (AES-256-GCM) et liens d'accès temporaires (CDC § 14.1 et 14.3).
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function creerStockage({ dossier = process.env.WINFLEET_FICHIERS || 'fichiers', cle = process.env.WINFLEET_CLE_FICHIERS } = {}) {
  mkdirSync(dossier, { recursive: true });
  let key;
  if (cle) {
    key = Buffer.from(cle, 'hex');
  } else {
    // Développement uniquement : clé générée et conservée à côté des fichiers.
    const f = join(dossier, '.cle-dev');
    if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString('hex'), { mode: 0o600 });
    key = Buffer.from(readFileSync(f, 'utf8').trim(), 'hex');
  }
  if (key.length !== 32) throw new Error('WINFLEET_CLE_FICHIERS doit faire 32 octets (64 caractères hexadécimaux)');
  const signer = (txt) => createHmac('sha256', key).update(txt).digest('base64url');

  return {
    ecrire(contenu) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const chiffre = Buffer.concat([c.update(contenu), c.final()]);
      const chemin = `${Date.now()}-${randomBytes(8).toString('hex')}.bin`;
      writeFileSync(join(dossier, chemin), chiffre);
      return { chemin, iv: iv.toString('hex'), tag: c.getAuthTag().toString('hex') };
    },
    lire({ chemin, iv, tag }) {
      const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
      d.setAuthTag(Buffer.from(tag, 'hex'));
      return Buffer.concat([d.update(readFileSync(join(dossier, chemin))), d.final()]);
    },
    /** Jeton valable `secondes` pour télécharger un fichier, lié à l'utilisateur. */
    jeton(fichierId, utilisateurId, secondes = 300) {
      const exp = Math.floor(Date.now() / 1000) + secondes;
      const base = `${fichierId}.${utilisateurId}.${exp}`;
      return `${base}.${signer(base)}`;
    },
    verifierJeton(jeton, fichierId) {
      const [id, uid, exp, sig] = String(jeton).split('.');
      if (!sig || Number(id) !== Number(fichierId) || Number(exp) < Date.now() / 1000) return null;
      const attendu = Buffer.from(signer(`${id}.${uid}.${exp}`));
      const recu = Buffer.from(sig);
      if (attendu.length !== recu.length || !timingSafeEqual(attendu, recu)) return null;
      return { utilisateur_id: Number(uid) };
    },
  };
}
