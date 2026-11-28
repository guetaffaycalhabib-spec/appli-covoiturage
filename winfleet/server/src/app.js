import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { authentifier, routesAuth } from './core/auth.js';
import { openDb } from './core/db.js';
import { creerStockage } from './core/fichiers.js';
import { HttpError } from './core/http.js';
import { journaliser } from './core/journal.js';
import { creerMailer } from './core/mailer.js';
import { routesAdmin } from './modules/rh/admin.js';
import { routesRh } from './modules/rh/routes.js';
import { routesPlanning } from './modules/planning/routes.js';
import { routesEspaceSousTraitant, routesOffresPubliques, routesSousTraitance } from './modules/sous_traitance/routes.js';

export function createApp({ db = openDb(), mailer = creerMailer(), stockage = creerStockage() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  Object.assign(app.locals, { db, mailer, stockage });

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', routesAuth(db));

  // Téléchargement d'un scan par lien temporaire signé (sans en-tête d'authentification)
  app.get('/api/rh/fichiers/:id', (req, res) => {
    const acces = stockage.verifierJeton(req.query.jeton, req.params.id);
    if (!acces) throw new HttpError(403, 'Lien expiré ou invalide');
    const f = db.prepare('SELECT * FROM fichiers WHERE id = ?').get(req.params.id);
    if (!f) throw new HttpError(404, 'Fichier introuvable');
    journaliser(db, { utilisateur: { id: acces.utilisateur_id }, action: 'telechargement', objet: 'fichier', objet_id: f.id });
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(f.nom)}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(stockage.lire(f));
  });

  // Réponse des sous-traitants aux offres par lien sécurisé (sans connexion)
  app.use('/api/offres', routesOffresPubliques(db, { mailer }));

  const auth = authentifier(db);
  // Un compte sous-traitant n'a accès qu'à son espace (§ 2 : aucun accès aux salariés ni au planning interne)
  const interne = (req, _res, next) => {
    if (req.user.profil_code === 'sous_traitant') throw new HttpError(403, 'Espace réservé au personnel du transporteur');
    next();
  };
  app.use('/api/rh', auth, interne, routesRh(db, { mailer, stockage }));
  app.use('/api/admin', auth, interne, routesAdmin(db, { mailer }));
  app.use('/api/planning', auth, interne, routesPlanning(db, { mailer }));
  app.use('/api/sous-traitance', auth, interne, routesSousTraitance(db, { mailer, stockage }));
  app.use('/api/st', auth, routesEspaceSousTraitant(db, { mailer, stockage }));
  // Les autres modules WinFleet (flotte, exploitation, facturation…) se brancheront ici.

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Route inconnue' }));

  const dist = fileURLToPath(new URL('../../client/dist', import.meta.url));
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(`${dist}/index.html`));
  }

  app.use((err, _req, res, _next) => {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
    if (/UNIQUE constraint failed: salaries\.matricule/.test(err.message)) return res.status(409).json({ error: 'Ce matricule est déjà utilisé' });
    if (/UNIQUE constraint failed: utilisateurs\.email/.test(err.message)) return res.status(409).json({ error: 'Cet e-mail est déjà utilisé' });
    if (/FOREIGN KEY constraint failed/.test(err.message)) return res.status(400).json({ error: 'Référence inconnue (site, poste, salarié…)' });
    if (err instanceof SyntaxError) return res.status(400).json({ error: 'JSON invalide' });
    console.error(err);
    res.status(500).json({ error: 'Erreur interne' });
  });

  return app;
}
