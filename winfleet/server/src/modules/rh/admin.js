// Administration : sites, postes, types de contrat, paramètres, profils, utilisateurs, journal, tâches.

import { Router } from 'express';
import { hacherMotDePasse } from '../../core/auth.js';
import { HttpError, inserer, modifier, nettoyer } from '../../core/http.js';
import { journaliser } from '../../core/journal.js';
import { today } from '../../lib/dates.js';
import { peut } from './droits.js';
import { envoyerAlertes, recalculerStatuts } from './echeances.js';
import { lireParametres, PARAMETRES_DEFAUT } from './parametres.js';

export function routesAdmin(db, { mailer }) {
  const r = Router();
  const admin = (req) => {
    if (!peut(req.user, 'parametrer', 'ecriture')) throw new HttpError(403, "Réservé à l'administrateur");
  };

  // Référentiels simples paramétrables sans développement
  const referentiel = (table, schema, cle = 'id') => {
    r.get(`/${table}`, (_req, res) => res.json(db.prepare(`SELECT * FROM ${table}`).all()));
    r.post(`/${table}`, (req, res) => {
      admin(req);
      const data = nettoyer(req.body, schema);
      const id = inserer(db, table, data);
      journaliser(db, { utilisateur: req.user, action: 'creation', objet: table, objet_id: Number(id) || null, apres: data });
      res.status(201).json(db.prepare(`SELECT * FROM ${table} WHERE rowid = ?`).get(id));
    });
    r.put(`/${table}/:id`, (req, res) => {
      admin(req);
      const avant = db.prepare(`SELECT * FROM ${table} WHERE ${cle} = ?`).get(req.params.id);
      if (!avant) throw new HttpError(404, 'Introuvable');
      const data = nettoyer(req.body, schema, { partiel: true });
      delete data[cle];
      const k = Object.keys(data);
      if (k.length) db.prepare(`UPDATE ${table} SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE ${cle} = ?`).run(...k.map((x) => data[x]), req.params.id);
      const apres = db.prepare(`SELECT * FROM ${table} WHERE ${cle} = ?`).get(req.params.id);
      journaliser(db, { utilisateur: req.user, action: 'modification', objet: table, avant, apres });
      res.json(apres);
    });
  };

  referentiel('sites', {
    nom: { required: true }, adresse: {}, latitude: { type: 'num' }, longitude: { type: 'num' },
    rayon_pointage_m: { type: 'int' }, actif: { type: 'bool' },
  });
  referentiel('postes', {
    nom: { required: true }, fait_tournees: { type: 'bool' }, pointage_geolocalise: { type: 'bool' }, note_classement: { type: 'bool' },
  });
  referentiel('types_contrat', {
    code: { required: true }, nom: { required: true }, temps_partiel: { type: 'bool' }, a_date_fin: { type: 'bool' }, champs: { type: 'json', defaut: [] },
  }, 'code');

  // Paramètres de règles, avec historique dans le journal
  r.get('/parametres', (req, res) => {
    admin(req);
    res.json({ valeurs: lireParametres(db), defaut: PARAMETRES_DEFAUT, meta: db.prepare('SELECT cle, date_effet, modifie_par, modifie_le FROM parametres').all() });
  });
  r.put('/parametres/:cle', (req, res) => {
    admin(req);
    if (!(req.params.cle in PARAMETRES_DEFAUT)) throw new HttpError(404, 'Paramètre inconnu');
    const avant = lireParametres(db)[req.params.cle];
    const valeur = req.body?.valeur;
    if (valeur === undefined || typeof valeur !== typeof PARAMETRES_DEFAUT[req.params.cle]) {
      throw new HttpError(400, 'Valeur absente ou de type incorrect');
    }
    db.prepare(`INSERT INTO parametres (cle, valeur, date_effet, modifie_par, modifie_le) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur, date_effet = excluded.date_effet, modifie_par = excluded.modifie_par, modifie_le = CURRENT_TIMESTAMP`)
      .run(req.params.cle, JSON.stringify(valeur), req.body.date_effet || today(), req.user.id);
    journaliser(db, { utilisateur: req.user, action: 'modification', objet: `parametre:${req.params.cle}`, avant, apres: valeur });
    recalculerStatuts(db, mailer, today()).catch(console.error);
    res.json({ cle: req.params.cle, valeur });
  });

  // Profils de droits
  r.get('/profils', (_req, res) => res.json(db.prepare('SELECT * FROM profils').all().map((p) => ({ ...p, droits: JSON.parse(p.droits) }))));
  r.put('/profils/:code', (req, res) => {
    admin(req);
    const avant = db.prepare('SELECT * FROM profils WHERE code = ?').get(req.params.code);
    if (!avant) throw new HttpError(404, 'Profil inconnu');
    db.prepare('UPDATE profils SET droits = ? WHERE code = ?').run(JSON.stringify(req.body?.droits || {}), req.params.code);
    journaliser(db, { utilisateur: req.user, action: 'modification', objet: `profil:${req.params.code}`, avant: JSON.parse(avant.droits), apres: req.body?.droits });
    res.json({ code: req.params.code, droits: req.body?.droits });
  });

  // Comptes utilisateurs
  const sansSecret = (u) => ({ ...u, mot_de_passe: undefined, totp_secret: undefined, droits_specifiques: JSON.parse(u.droits_specifiques || '{}') });
  r.get('/utilisateurs', (req, res) => {
    admin(req);
    res.json(db.prepare('SELECT * FROM utilisateurs ORDER BY email').all().map(sansSecret));
  });
  r.post('/utilisateurs', (req, res) => {
    admin(req);
    const data = nettoyer(req.body, {
      email: { required: true }, mot_de_passe: { required: true }, profil_code: { required: true },
      salarie_id: { type: 'int' }, droits_specifiques: { type: 'json' },
    });
    if (data.mot_de_passe.length < 10) throw new HttpError(400, 'Mot de passe de 10 caractères minimum');
    data.mot_de_passe = hacherMotDePasse(data.mot_de_passe);
    const id = inserer(db, 'utilisateurs', data);
    journaliser(db, { utilisateur: req.user, action: 'creation', objet: 'utilisateur', objet_id: id, apres: { email: data.email, profil_code: data.profil_code } });
    res.status(201).json(sansSecret(db.prepare('SELECT * FROM utilisateurs WHERE id = ?').get(id)));
  });
  r.put('/utilisateurs/:id', (req, res) => {
    admin(req);
    const avant = db.prepare('SELECT * FROM utilisateurs WHERE id = ?').get(req.params.id);
    if (!avant) throw new HttpError(404, 'Introuvable');
    const data = nettoyer(req.body, {
      email: {}, mot_de_passe: {}, profil_code: {}, salarie_id: { type: 'int' }, droits_specifiques: { type: 'json' }, actif: { type: 'bool' },
    }, { partiel: true });
    if (data.mot_de_passe) data.mot_de_passe = hacherMotDePasse(data.mot_de_passe);
    if (req.body?.reinitialiser_mfa) Object.assign(data, { totp_secret: null, totp_actif: 0 });
    modifier(db, 'utilisateurs', avant.id, data);
    const apres = db.prepare('SELECT * FROM utilisateurs WHERE id = ?').get(avant.id);
    journaliser(db, { utilisateur: req.user, action: 'modification', objet: 'utilisateur', objet_id: avant.id, avant: sansSecret(avant), apres: sansSecret(apres) });
    res.json(sansSecret(apres));
  });

  // Journal et historique des alertes
  r.get('/journal', (req, res) => {
    if (!peut(req.user, 'documents_identite')) throw new HttpError(403, 'Accès refusé');
    const where = [];
    const p = [];
    for (const k of ['objet', 'action']) if (req.query[k]) { where.push(`j.${k} = ?`); p.push(req.query[k]); }
    if (req.query.objet_id) { where.push('j.objet_id = ?'); p.push(req.query.objet_id); }
    res.json(db.prepare(`SELECT j.*, u.email AS utilisateur FROM journal j LEFT JOIN utilisateurs u ON u.id = j.utilisateur_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY j.id DESC LIMIT 500`).all(...p));
  });
  r.get('/alertes', (req, res) => {
    if (!peut(req.user, 'documents_identite')) throw new HttpError(403, 'Accès refusé');
    res.json(db.prepare('SELECT * FROM alertes_envoyees ORDER BY id DESC LIMIT 500').all());
  });

  // Lancement manuel des tâches planifiées (tests, rattrapage)
  r.post('/taches/:nom', async (req, res) => {
    admin(req);
    const date = req.body?.date || today();
    if (req.params.nom === 'alertes') return res.json(await envoyerAlertes(db, mailer, date));
    if (req.params.nom === 'recalcul') return res.json({ changements: await recalculerStatuts(db, mailer, date) });
    throw new HttpError(404, 'Tâche inconnue');
  });

  return r;
}
