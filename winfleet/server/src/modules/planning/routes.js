// API du planning – Lot 2 (CDC § 6.1, 6.2, 6.3, 6.5, 7 et 13).

import { Router } from 'express';
import { chargerUtilisateur } from '../../core/auth.js';
import { tx } from '../../core/db.js';
import { HttpError, inserer, nettoyer } from '../../core/http.js';
import { journaliser } from '../../core/journal.js';
import { addDays, debutSemaine, today } from '../../lib/dates.js';
import { dureeContrat, dureeTravail } from './regles.js';
import { enrichirVue } from '../sous_traitance/routes.js';
import { chargerContrats } from '../rh/depot.js';
import { contratActif } from '../rh/conformite.js';
import { peut } from '../rh/droits.js';
import { lireParametres } from '../rh/parametres.js';
import {
  analyserSalarie, enregistrerCreneau, heuresPlanifiees, previsionsSemaine, STATUTS_SEMAINE, supprimerCreneau,
  surSite, TYPES_CRENEAU, vueSemaine,
} from './service.js';

const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SCHEMA_CRENEAU = {
  salarie_id: { type: 'int', required: true },
  date: { type: 'date', required: true },
  heure_debut: { required: true },
  heure_fin: { required: true },
  pause_min: { type: 'int', defaut: 0 },
  type: { required: true, enum: Object.keys(TYPES_CRENEAU) },
  site_id: { type: 'int', required: true },
  donneur_ordre_id: { type: 'int' },
  cycle_id: { type: 'int' },
  tournee: {},
  vehicule: {},
  poste_libelle: {},
};

const fmtD = (iso) => iso.split('-').reverse().join('/');

export function routesPlanning(db, { mailer }) {
  const r = Router();

  async function notifier({ cle, palier, salarie = null, email, role, sujet, texte, application = false }) {
    if (!email) return;
    const deja = db.prepare('SELECT 1 FROM alertes_envoyees WHERE echeance_cle = ? AND palier = ? AND destinataire = ? AND canal = ?')
      .get(cle, palier, email, 'email');
    if (deja) return;
    await mailer.envoyer({ a: email, sujet, texte });
    const ins = db.prepare(`INSERT OR IGNORE INTO alertes_envoyees (echeance_cle, palier, salarie_id, destinataire, role, canal, sujet, corps)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    ins.run(cle, palier, salarie, email, role, 'email', sujet, texte);
    if (application) ins.run(cle, palier, salarie, email, role, 'notification', sujet, texte);
  }

  /** Comptes d'un site ayant un droit donné (pour prévenir dispatchers et managers). */
  function comptesDuSite(siteId, fonction) {
    return db.prepare('SELECT id FROM utilisateurs WHERE actif = 1').all()
      .map(({ id }) => chargerUtilisateur(db, id))
      .filter((u) => u && surSite(u, fonction, siteId));
  }

  const lireCreneau = (id) => {
    const c = db.prepare('SELECT * FROM creneaux WHERE id = ?').get(id);
    if (!c) throw new HttpError(404, 'Créneau introuvable');
    return c;
  };

  function validerCreneau(data) {
    if (!HEURE.test(data.heure_debut) || !HEURE.test(data.heure_fin)) throw new HttpError(400, 'Heures au format HH:MM');
    if (data.type === 'tournee' && !data.donneur_ordre_id) throw new HttpError(400, "Donneur d'ordre obligatoire pour une tournée");
    if (data.cycle_id) {
      const cy = db.prepare('SELECT e.donneur_ordre_id, e.site_id FROM cycles c JOIN entrepots e ON e.id = c.entrepot_id WHERE c.id = ?').get(data.cycle_id);
      if (!cy || cy.site_id !== data.site_id || (data.donneur_ordre_id && cy.donneur_ordre_id !== data.donneur_ordre_id)) {
        throw new HttpError(400, "Ce cycle n'appartient pas à cet entrepôt");
      }
    }
    // Sites autorisés du salarié (§ 6.7)
    const s = db.prepare('SELECT site_id FROM salaries WHERE id = ?').get(data.salarie_id);
    if (!s) throw new HttpError(404, 'Salarié introuvable');
    const autorises = [s.site_id, ...db.prepare('SELECT site_id FROM salaries_sites WHERE salarie_id = ?').all(data.salarie_id).map((x) => x.site_id)];
    if (!autorises.includes(data.site_id)) throw new HttpError(400, "Ce salarié n'est pas autorisé sur ce site");
  }

  // ------------------------------------------------------------ Référentiels du planning
  r.get('/referentiels', (_req, res) => {
    res.json({
      types_creneau: TYPES_CRENEAU,
      statuts_semaine: STATUTS_SEMAINE,
      donneurs_ordre: db.prepare('SELECT * FROM donneurs_ordre WHERE actif = 1 ORDER BY nom').all(),
      entrepots: db.prepare('SELECT * FROM entrepots').all(),
      cycles: db.prepare('SELECT c.*, e.donneur_ordre_id, e.site_id FROM cycles c JOIN entrepots e ON e.id = c.entrepot_id ORDER BY c.ordre, c.heure_debut').all(),
      modeles: db.prepare('SELECT * FROM modeles_horaires ORDER BY type, heure_debut').all(),
    });
  });

  // ------------------------------------------------------------ Semaine
  r.get('/semaine', (req, res) => {
    const siteId = Number(req.query.site_id);
    if (!siteId) throw new HttpError(400, 'site_id obligatoire');
    if (!surSite(req.user, 'preparer_planning', siteId, 'lecture') && !surSite(req.user, 'publier_planning', siteId, 'lecture')
      && !surSite(req.user, 'voir_salaries', siteId, 'lecture')) {
      throw new HttpError(403, "Vous n'avez pas accès au planning de ce site");
    }
    res.json(enrichirVue(db, vueSemaine(db, req.user, siteId, req.query.debut || today(), { cycleId: req.query.cycle_id, donneurId: req.query.donneur_ordre_id }),
      { donneurId: req.query.donneur_ordre_id }));
  });

  const semaineOu404 = (id) => {
    const s = db.prepare('SELECT * FROM semaines WHERE id = ?').get(id);
    if (!s) throw new HttpError(404, 'Semaine introuvable');
    return s;
  };
  const historiser = (s, action, user, commentaire = null) => db.prepare(
    'INSERT INTO semaines_historique (semaine_id, action, utilisateur_id, commentaire) VALUES (?, ?, ?, ?)',
  ).run(s.id, action, user.id, commentaire);

  r.post('/semaines/:id/soumettre', async (req, res) => {
    const s = semaineOu404(req.params.id);
    if (!surSite(req.user, 'preparer_planning', s.site_id)) throw new HttpError(403, 'Vous ne pouvez pas soumettre ce planning');
    if (!['brouillon', 'renvoye', 'modifie'].includes(s.statut)) throw new HttpError(409, `Planning ${STATUTS_SEMAINE[s.statut].toLowerCase()} : rien à soumettre`);
    db.prepare("UPDATE semaines SET statut = 'soumis' WHERE id = ?").run(s.id);
    historiser(s, 'soumission', req.user);
    const site = db.prepare('SELECT nom FROM sites WHERE id = ?').get(s.site_id).nom;
    for (const u of comptesDuSite(s.site_id, 'publier_planning')) {
      await notifier({
        cle: `planning:sem${s.id}:soumission:${Date.now()}`, palier: 'soumission', email: u.email, role: 'manager',
        sujet: `[WinFleet] Planning ${site} du ${fmtD(s.debut)} à valider`,
        texte: `Le planning de ${site} pour la semaine du ${fmtD(s.debut)} a été soumis par ${req.user.email}. Il attend votre validation.`,
      });
    }
    res.json(enrichirVue(db, vueSemaine(db, req.user, s.site_id, s.debut)));
  });

  r.post('/semaines/:id/renvoyer', (req, res) => {
    const s = semaineOu404(req.params.id);
    if (!surSite(req.user, 'publier_planning', s.site_id)) throw new HttpError(403, 'Seul un manager renvoie un planning');
    const commentaire = String(req.body?.commentaire || '').trim();
    if (!commentaire) throw new HttpError(400, 'Commentaire obligatoire pour renvoyer le planning');
    if (s.statut !== 'soumis') throw new HttpError(409, "Seul un planning soumis peut être renvoyé");
    db.prepare("UPDATE semaines SET statut = 'renvoye', commentaire = ? WHERE id = ?").run(commentaire, s.id);
    historiser(s, 'renvoi', req.user, commentaire);
    res.json(enrichirVue(db, vueSemaine(db, req.user, s.site_id, s.debut)));
  });

  r.post('/semaines/:id/publier', async (req, res) => {
    const s = semaineOu404(req.params.id);
    if (!surSite(req.user, 'publier_planning', s.site_id)) throw new HttpError(403, 'Seul un manager peut valider et publier le planning');
    if (s.statut === 'publie') throw new HttpError(409, 'Planning déjà publié');
    const vue = enrichirVue(db, vueSemaine(db, req.user, s.site_id, s.debut));
    if (vue.resume.bloquants > 0) {
      throw new HttpError(409, `Publication impossible : ${vue.resume.bloquants} erreur(s) bloquante(s) à corriger${vue.resume.plafonds_depasses.length ? ` (${vue.resume.plafonds_depasses.join(' ; ')})` : ''}`);
    }
    if (vue.resume.sous_volume.length && !req.body?.confirme_sous_volume) {
      throw Object.assign(new HttpError(409, `${vue.resume.sous_volume.length} salarié(s) sous leur durée contractuelle : confirmez avant de publier`),
        { code: 'SOUS_VOLUME', details: vue.resume.sous_volume });
    }
    const contenu = db.prepare('SELECT * FROM creneaux WHERE site_id = ? AND date BETWEEN ? AND ? ORDER BY salarie_id, date, heure_debut')
      .all(s.site_id, s.debut, addDays(s.debut, 6));
    const precedente = db.prepare('SELECT contenu FROM publications WHERE semaine_id = ? ORDER BY version DESC LIMIT 1').get(s.id);
    const version = s.version + 1;
    const signature = (liste, id) => JSON.stringify(liste.filter((c) => c.salarie_id === id)
      .map(({ date, heure_debut, heure_fin, pause_min, type, donneur_ordre_id, cycle_id, tournee, vehicule, poste_libelle }) => [date, heure_debut, heure_fin, pause_min, type, donneur_ordre_id, cycle_id, tournee, vehicule, poste_libelle]));
    const avant = precedente ? JSON.parse(precedente.contenu) : [];
    const concernes = [...new Set([...contenu, ...avant].map((c) => c.salarie_id))]
      .filter((id) => !precedente || signature(avant, id) !== signature(contenu, id));
    tx(db, () => {
      db.prepare("UPDATE semaines SET statut = 'publie', version = ?, commentaire = NULL WHERE id = ?").run(version, s.id);
      db.prepare('INSERT INTO publications (semaine_id, version, contenu, publie_par) VALUES (?, ?, ?, ?)').run(s.id, version, JSON.stringify(contenu), req.user.id);
      historiser(s, version === 1 ? 'publication' : 'publication_modification', req.user, req.body?.confirme_sous_volume ? 'Salariés sous leur volume vus et confirmés' : null);
    });
    journaliser(db, { utilisateur: req.user, action: 'publication', objet: 'planning', objet_id: s.id, apres: { version, concernes } });
    const site = db.prepare('SELECT nom FROM sites WHERE id = ?').get(s.site_id).nom;
    for (const id of concernes) {
      const sal = db.prepare('SELECT id, prenom, email FROM salaries WHERE id = ?').get(id);
      const lignes = contenu.filter((c) => c.salarie_id === id)
        .map((c) => `  ${fmtD(c.date)} : ${TYPES_CRENEAU[c.type]} ${c.heure_debut}-${c.heure_fin}${c.tournee ? ` (tournée ${c.tournee})` : ''}${c.poste_libelle ? ` — ${c.poste_libelle}` : ''}`);
      await notifier({
        cle: `planning:sem${s.id}:v${version}`, palier: 'publication', salarie: id, email: sal?.email, role: 'salarie', application: true,
        sujet: `[WinFleet] ${version === 1 ? 'Votre planning' : 'Planning modifié'} — ${site}, semaine du ${fmtD(s.debut)}`,
        texte: `Bonjour ${sal?.prenom},\n\n${lignes.length ? lignes.join('\n') : 'Aucun créneau sur ce site cette semaine.'}\n\nMerci de confirmer la lecture dans l'application.`,
      });
    }
    res.json({ ...enrichirVue(db, vueSemaine(db, req.user, s.site_id, s.debut)), notifies: concernes.length });
  });

  r.get('/semaines/:id/lectures', (req, res) => {
    const s = semaineOu404(req.params.id);
    if (!surSite(req.user, 'publier_planning', s.site_id, 'lecture') && !surSite(req.user, 'preparer_planning', s.site_id, 'lecture')) throw new HttpError(403, 'Accès refusé');
    const pub = db.prepare('SELECT * FROM publications WHERE semaine_id = ? ORDER BY version DESC LIMIT 1').get(s.id);
    if (!pub) return res.json([]);
    const ids = [...new Set(JSON.parse(pub.contenu).map((c) => c.salarie_id))];
    res.json(ids.map((id) => {
      const sal = db.prepare('SELECT id, nom, prenom FROM salaries WHERE id = ?').get(id);
      const lu = db.prepare('SELECT lu_le FROM lectures WHERE salarie_id = ? AND semaine_id = ? AND version = ?').get(id, s.id, pub.version);
      return { ...sal, lu_le: lu?.lu_le || null };
    }));
  });

  // ------------------------------------------------------------ Créneaux
  r.post('/creneaux', (req, res) => {
    const data = nettoyer(req.body, SCHEMA_CRENEAU);
    validerCreneau(data);
    const out = tx(db, () => enregistrerCreneau(db, req.user, data, null, req.body?.motif));
    journaliser(db, { utilisateur: req.user, action: 'creation', objet: 'creneau', objet_id: out.creneau.id, apres: out.creneau });
    res.status(201).json(out);
  });

  r.put('/creneaux/:id', (req, res) => {
    const avant = lireCreneau(req.params.id);
    const data = { ...Object.fromEntries(Object.keys(SCHEMA_CRENEAU).map((k) => [k, avant[k]])), ...nettoyer(req.body, SCHEMA_CRENEAU, { partiel: true }) };
    validerCreneau(data);
    const out = tx(db, () => enregistrerCreneau(db, req.user, data, avant, req.body?.motif));
    journaliser(db, { utilisateur: req.user, action: 'modification', objet: 'creneau', objet_id: avant.id, avant, apres: out.creneau });
    res.json(out);
  });

  r.delete('/creneaux/:id', (req, res) => {
    const avant = lireCreneau(req.params.id);
    supprimerCreneau(db, req.user, avant);
    journaliser(db, { utilisateur: req.user, action: 'suppression', objet: 'creneau', objet_id: avant.id, avant });
    res.status(204).end();
  });

  // Contrôle sans enregistrement (aperçu dans le formulaire)
  r.get('/salaries/:id/anomalies', (req, res) => {
    const debut = req.query.debut || debutSemaine(today(), 0);
    res.json(analyserSalarie(db, Number(req.params.id), debut, req.query.fin || addDays(debut, 6)));
  });

  // ------------------------------------------------------------ Prévisions des donneurs d'ordre (§ 6.2)
  async function enregistrerPrevision(user, { donneur_ordre_id, site_id, cycle_id = 0, date, tournees, colis = null, source = null }) {
    if (!surSite(user, 'preparer_planning', site_id)) throw new HttpError(403, 'Vous ne pouvez pas saisir les prévisions de ce site');
    if (!db.prepare('SELECT 1 FROM entrepots WHERE donneur_ordre_id = ? AND site_id = ?').get(donneur_ordre_id, site_id)) {
      throw new HttpError(400, "Ce donneur d'ordre n'a pas d'entrepôt sur ce site");
    }
    const existante = db.prepare('SELECT * FROM previsions WHERE donneur_ordre_id = ? AND site_id = ? AND cycle_id = ? AND date = ?')
      .get(donneur_ordre_id, site_id, cycle_id, date);
    if (existante && existante.tournees === tournees && (colis == null || existante.colis === colis)) return existante;
    const id = tx(db, () => {
      let pid = existante?.id;
      if (existante) db.prepare('UPDATE previsions SET tournees = ?, colis = COALESCE(?, colis) WHERE id = ?').run(tournees, colis, pid);
      else pid = inserer(db, 'previsions', { donneur_ordre_id, site_id, cycle_id, date, tournees, colis, initiale: tournees });
      db.prepare('INSERT INTO previsions_versions (prevision_id, ancienne, nouvelle, colis, source, utilisateur_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run(pid, existante ? existante.tournees : null, tournees, colis, source, user.id);
      return pid;
    });
    // Hausse en cours de semaine : dispatcher et manager du site sont prévenus
    if (existante && tournees > existante.tournees) {
      const jour = previsionsSemaine(db, site_id, debutSemaine(date, 0)).find((p) => p.donneur_ordre_id === donneur_ordre_id)?.jours[date];
      const nom = db.prepare('SELECT nom FROM donneurs_ordre WHERE id = ?').get(donneur_ordre_id).nom;
      for (const u of [...comptesDuSite(site_id, 'preparer_planning'), ...comptesDuSite(site_id, 'publier_planning')]) {
        await notifier({
          cle: `prevision:${id}:v${Date.now()}`, palier: 'hausse', email: u.email, role: 'planification',
          sujet: `[WinFleet] Prévision en hausse — ${nom}, ${fmtD(date)}`,
          texte: `${nom} annonce ${tournees} tournées le ${fmtD(date)} (au lieu de ${existante.tournees}).\nTournées affectées : ${jour?.affectees ?? '?'} — écart ${jour?.ecart ?? '?'}.${source ? `\nSource : ${source}` : ''}`,
        });
      }
    }
    return db.prepare('SELECT * FROM previsions WHERE id = ?').get(id);
  }

  r.put('/previsions', async (req, res) => {
    const d = nettoyer(req.body, {
      donneur_ordre_id: { type: 'int', required: true }, site_id: { type: 'int', required: true }, cycle_id: { type: 'int', defaut: 0 },
      date: { type: 'date', required: true }, tournees: { type: 'int', required: true }, colis: { type: 'int' }, source: {},
    });
    if (d.tournees < 0) throw new HttpError(400, 'Nombre de tournées positif attendu');
    const p = await enregistrerPrevision(req.user, { ...d, cycle_id: d.cycle_id ?? 0 });
    journaliser(db, { utilisateur: req.user, action: 'prevision', objet: 'prevision', objet_id: p.id, apres: d });
    res.json(p);
  });

  r.get('/previsions/:id/versions', (req, res) => {
    res.json(db.prepare(`SELECT v.*, u.email FROM previsions_versions v LEFT JOIN utilisateurs u ON u.id = v.utilisateur_id
      WHERE prevision_id = ? ORDER BY v.id`).all(req.params.id));
  });

  // Import CSV : date;donneur d'ordre;cycle;tournées;colis (séparateur ; ou ,)
  r.post('/previsions/import', async (req, res) => {
    const { site_id, csv, source = 'import fichier' } = req.body || {};
    if (!site_id || !csv) throw new HttpError(400, 'site_id et csv obligatoires');
    const lignes = String(csv).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const erreurs = [];
    let importees = 0;
    for (const [i, l] of lignes.entries()) {
      const [date, donneur, cycle, tournees, colis] = l.split(/[;,\t]/).map((x) => x?.trim());
      if (i === 0 && !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue; // en-tête
      const d = db.prepare('SELECT id FROM donneurs_ordre WHERE lower(nom) = lower(?)').get(donneur || '');
      const cy = cycle ? db.prepare(`SELECT c.id FROM cycles c JOIN entrepots e ON e.id = c.entrepot_id
        WHERE lower(c.nom) = lower(?) AND e.site_id = ? AND e.donneur_ordre_id = ?`).get(cycle, site_id, d?.id ?? -1) : null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !d || !/^\d+$/.test(tournees || '') || (cycle && !cy)) {
        erreurs.push(`Ligne ${i + 1} ignorée : ${l}`);
        continue;
      }
      await enregistrerPrevision(req.user, {
        donneur_ordre_id: d.id, site_id: Number(site_id), cycle_id: cy?.id ?? 0, date, tournees: Number(tournees),
        colis: colis ? Number(colis) : null, source,
      });
      importees++;
    }
    res.json({ importees, erreurs });
  });

  // Baisse : affectations proposées au retrait, dans l'ordre paramétré (§ 6.2)
  r.get('/previsions/retraits', (req, res) => {
    const { donneur_ordre_id, site_id, date } = req.query;
    if (!surSite(req.user, 'preparer_planning', Number(site_id), 'lecture')) throw new HttpError(403, 'Accès refusé');
    const params = lireParametres(db);
    const jour = previsionsSemaine(db, Number(site_id), debutSemaine(date, 0)).find((p) => p.donneur_ordre_id === Number(donneur_ordre_id))?.jours[date];
    const surplus = jour && jour.prevues != null ? Math.max(0, jour.affectees - jour.prevues) : 0;
    const debut = debutSemaine(date, 0);
    const candidats = db.prepare(`SELECT c.*, s.nom, s.prenom FROM creneaux c JOIN salaries s ON s.id = c.salarie_id
      WHERE c.type = 'tournee' AND c.donneur_ordre_id = ? AND c.site_id = ? AND c.date = ?`).all(donneur_ordre_id, site_id, date).map((c) => {
      const contrat = contratActif(chargerContrats(db, c.salarie_id), date);
      const cible = dureeContrat(contrat) || 0;
      const planifie = heuresPlanifiees(db, c.salarie_id, debut, addDays(debut, 6));
      const apres = planifie - dureeTravail(c);
      const categorie = planifie > cible ? 'au_dela_contrat' : contrat?.type_code;
      const rang = params.ordre_retrait.indexOf(categorie);
      return {
        creneau_id: c.id, salarie: `${c.prenom} ${c.nom}`, tournee: c.tournee, contrat: contrat?.type_code, categorie,
        rang: rang < 0 ? params.ordre_retrait.length : rang,
        passe_sous_contrat: cible > 0 && apres < cible,
        heures_apres: Math.round(apres / 6) / 10,
      };
    }).sort((a, b) => a.rang - b.rang);
    res.json({ surplus, propositions: candidats.slice(0, Math.max(surplus, 0)), candidats });
  });

  // ------------------------------------------------------------ Planning du salarié (application)
  r.get('/mon-planning', (req, res) => {
    if (!req.user.salarie_id) throw new HttpError(404, "Ce compte n'est pas rattaché à un salarié");
    const debut = debutSemaine(req.query.debut || today(), 0);
    const semaines = [debut, addDays(debut, 7)].map((d) => {
      const pubs = db.prepare(`SELECT s.id AS semaine_id, s.site_id, si.nom AS site, p.version, p.contenu, p.publie_le FROM semaines s
        JOIN sites si ON si.id = s.site_id
        JOIN publications p ON p.semaine_id = s.id AND p.version = s.version
        WHERE s.debut = ? AND s.version > 0`).all(d);
      const creneaux = [];
      const aLire = [];
      for (const p of pubs) {
        const miens = JSON.parse(p.contenu).filter((c) => c.salarie_id === req.user.salarie_id);
        if (!miens.length) continue;
        creneaux.push(...miens.map((c) => ({ ...c, site_nom: p.site })));
        const lu = db.prepare('SELECT lu_le FROM lectures WHERE salarie_id = ? AND semaine_id = ? AND version = ?').get(req.user.salarie_id, p.semaine_id, p.version);
        aLire.push({ semaine_id: p.semaine_id, version: p.version, site: p.site, publie_le: p.publie_le, lu_le: lu?.lu_le || null });
      }
      creneaux.sort((a, b) => (a.date + a.heure_debut).localeCompare(b.date + b.heure_debut));
      const travail = creneaux.reduce((t, c) => t + (['tournee', 'poste'].includes(c.type) ? (() => {
        const [a, b] = [c.heure_debut, c.heure_fin].map((x) => x.split(':').reduce((h, m) => h * 60 + Number(m)));
        return (b > a ? b - a : b + 1440 - a) - (c.pause_min || 0);
      })() : 0), 0);
      return { debut: d, creneaux, publications: aLire, heures: Math.round(travail / 6) / 10 };
    });
    const donneurs = Object.fromEntries(db.prepare('SELECT id, nom FROM donneurs_ordre').all().map((x) => [x.id, x.nom]));
    res.json({ semaines, donneurs });
  });

  r.post('/mon-planning/lu', (req, res) => {
    if (!req.user.salarie_id) throw new HttpError(404, "Ce compte n'est pas rattaché à un salarié");
    for (const { semaine_id, version } of req.body?.publications || []) {
      db.prepare('INSERT OR IGNORE INTO lectures (salarie_id, semaine_id, version) VALUES (?, ?, ?)').run(req.user.salarie_id, semaine_id, version);
    }
    res.json({ ok: true });
  });

  // ------------------------------------------------------------ Administration du planning
  const admin = (req) => {
    if (!peut(req.user, 'parametrer', 'ecriture')) throw new HttpError(403, "Réservé à l'administrateur");
  };
  const crudSimple = (table, schema) => {
    r.get(`/admin/${table}`, (_req, res) => res.json(db.prepare(`SELECT * FROM ${table}`).all()));
    r.post(`/admin/${table}`, (req, res) => {
      admin(req);
      const data = nettoyer(req.body, schema);
      const id = inserer(db, table, data);
      journaliser(db, { utilisateur: req.user, action: 'creation', objet: table, objet_id: Number(id), apres: data });
      res.status(201).json(db.prepare(`SELECT * FROM ${table} WHERE rowid = ?`).get(id));
    });
    r.put(`/admin/${table}/:id`, (req, res) => {
      admin(req);
      const avant = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(req.params.id);
      if (!avant) throw new HttpError(404, 'Introuvable');
      const data = nettoyer(req.body, schema, { partiel: true });
      const k = Object.keys(data);
      if (k.length) db.prepare(`UPDATE ${table} SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => data[x]), avant.id);
      const apres = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(avant.id);
      journaliser(db, { utilisateur: req.user, action: 'modification', objet: table, objet_id: avant.id, avant, apres });
      res.json(apres);
    });
    r.delete(`/admin/${table}/:id`, (req, res) => {
      admin(req);
      db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(req.params.id);
      journaliser(db, { utilisateur: req.user, action: 'suppression', objet: table, objet_id: Number(req.params.id) });
      res.status(204).end();
    });
  };
  crudSimple('donneurs_ordre', { nom: { required: true }, taux_max_sous_traitance: { type: 'num', defaut: 0 }, contacts: {}, actif: { type: 'bool' } });
  crudSimple('entrepots', { donneur_ordre_id: { type: 'int', required: true }, site_id: { type: 'int', required: true } });
  crudSimple('cycles', { entrepot_id: { type: 'int', required: true }, nom: { required: true }, heure_debut: { required: true }, heure_fin: { required: true }, ordre: { type: 'int', defaut: 0 } });
  crudSimple('modeles_horaires', {
    nom: { required: true }, type: { enum: ['tournee', 'poste'], defaut: 'poste' }, heure_debut: { required: true }, heure_fin: { required: true },
    pause_min: { type: 'int', defaut: 0 }, poste_libelle: {},
  });
  r.get('/admin/trajets', (_req, res) => res.json(db.prepare('SELECT * FROM trajets_sites').all()));
  r.put('/admin/trajets', (req, res) => {
    admin(req);
    const d = nettoyer(req.body, { site_a: { type: 'int', required: true }, site_b: { type: 'int', required: true }, minutes: { type: 'int', required: true } });
    const [a, b] = [d.site_a, d.site_b].sort((x, y) => x - y);
    db.prepare('INSERT INTO trajets_sites (site_a, site_b, minutes) VALUES (?, ?, ?) ON CONFLICT(site_a, site_b) DO UPDATE SET minutes = excluded.minutes').run(a, b, d.minutes);
    journaliser(db, { utilisateur: req.user, action: 'modification', objet: 'trajets_sites', apres: d });
    res.json({ site_a: a, site_b: b, minutes: d.minutes });
  });

  return r;
}
