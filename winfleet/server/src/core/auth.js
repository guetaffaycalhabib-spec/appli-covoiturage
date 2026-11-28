// Authentification : mot de passe, session, double authentification obligatoire DRH / administrateurs.

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { PROFILS_MFA } from '../modules/rh/droits.js';
import { HttpError } from './http.js';
import { journaliser } from './journal.js';
import { genererSecret, uriTotp, verifierTotp } from './totp.js';

const DUREE_SESSION_H = 12;

export function hacherMotDePasse(mdp) {
  const sel = randomBytes(16).toString('hex');
  return `${sel}:${scryptSync(mdp, sel, 64).toString('hex')}`;
}

function verifierMotDePasse(mdp, hache) {
  const [sel, h] = hache.split(':');
  const a = scryptSync(mdp, sel, 64);
  return timingSafeEqual(a, Buffer.from(h, 'hex'));
}

export function chargerUtilisateur(db, id) {
  const u = db.prepare('SELECT * FROM utilisateurs WHERE id = ? AND actif = 1').get(id);
  if (!u) return null;
  const profil = db.prepare('SELECT * FROM profils WHERE code = ?').get(u.profil_code);
  let sites = [];
  if (u.salarie_id) {
    const s = db.prepare('SELECT site_id FROM salaries WHERE id = ?').get(u.salarie_id);
    sites = [s?.site_id, ...db.prepare('SELECT site_id FROM salaries_sites WHERE salarie_id = ?').all(u.salarie_id).map((r) => r.site_id)]
      .filter((x) => x != null);
  }
  return {
    id: u.id,
    email: u.email,
    profil_code: u.profil_code,
    profil_nom: profil?.nom,
    salarie_id: u.salarie_id,
    sous_traitant_id: u.sous_traitant_id ?? null,
    droits: JSON.parse(profil?.droits || '{}'),
    droits_specifiques: JSON.parse(u.droits_specifiques || '{}'),
    sites,
    mfa_obligatoire: PROFILS_MFA.includes(u.profil_code),
    totp_actif: Boolean(u.totp_actif),
  };
}

/** Middleware : charge l'utilisateur de la session ; exige la double authentification si nécessaire. */
export function authentifier(db) {
  return (req, _res, next) => {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    const session = token && db.prepare('SELECT * FROM sessions WHERE token = ? AND expire_le > ?').get(token, new Date().toISOString());
    if (!session) throw new HttpError(401, 'Session absente ou expirée');
    const user = chargerUtilisateur(db, session.utilisateur_id);
    if (!user) throw new HttpError(401, 'Compte désactivé');
    user.mfa_ok = Boolean(session.mfa_ok);
    req.session = session;
    req.user = user;
    const routeMfa = req.originalUrl.startsWith('/api/auth/');
    if (user.mfa_obligatoire && !user.mfa_ok && !routeMfa) {
      throw Object.assign(new HttpError(401, 'Double authentification requise'), { code: 'MFA_REQUISE' });
    }
    next();
  };
}

export function routesAuth(db) {
  const r = Router();

  r.post('/connexion', (req, res) => {
    const { email, mot_de_passe } = req.body || {};
    const u = email && db.prepare('SELECT * FROM utilisateurs WHERE lower(email) = lower(?) AND actif = 1').get(String(email).trim());
    if (!u || !verifierMotDePasse(String(mot_de_passe || ''), u.mot_de_passe)) {
      throw new HttpError(401, 'Identifiant ou mot de passe incorrect');
    }
    const token = randomBytes(32).toString('hex');
    const expire = new Date(Date.now() + DUREE_SESSION_H * 3600e3).toISOString();
    const mfa = PROFILS_MFA.includes(u.profil_code) ? (u.totp_actif ? 'requise' : 'a_configurer') : 'non_requise';
    db.prepare('INSERT INTO sessions (token, utilisateur_id, mfa_ok, expire_le) VALUES (?, ?, ?, ?)')
      .run(token, u.id, mfa === 'non_requise' ? 1 : 0, expire);
    journaliser(db, { utilisateur: u, action: 'connexion', objet: 'utilisateur', objet_id: u.id });
    res.json({ token, mfa });
  });

  const auth = authentifier(db);

  r.get('/moi', auth, (req, res) => res.json(req.user));

  r.post('/mfa/configurer', auth, (req, res) => {
    if (req.user.totp_actif) throw new HttpError(409, 'Double authentification déjà configurée');
    const secret = genererSecret();
    db.prepare('UPDATE utilisateurs SET totp_secret = ? WHERE id = ?').run(secret, req.user.id);
    res.json({ secret, uri: uriTotp(secret, req.user.email) });
  });

  r.post('/mfa/verifier', auth, (req, res) => {
    const { totp_secret } = db.prepare('SELECT totp_secret FROM utilisateurs WHERE id = ?').get(req.user.id);
    if (!totp_secret || !verifierTotp(totp_secret, req.body?.code || '')) throw new HttpError(401, 'Code incorrect');
    db.prepare('UPDATE utilisateurs SET totp_actif = 1 WHERE id = ?').run(req.user.id);
    db.prepare('UPDATE sessions SET mfa_ok = 1 WHERE token = ?').run(req.session.token);
    journaliser(db, { utilisateur: req.user, action: 'double_authentification', objet: 'utilisateur', objet_id: req.user.id });
    res.json({ ok: true });
  });

  r.post('/deconnexion', auth, (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(req.session.token);
    res.status(204).end();
  });

  return r;
}
