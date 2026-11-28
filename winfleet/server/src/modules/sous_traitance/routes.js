// API de la sous-traitance : côté transporteur (/api/sous-traitance), espace sous-traitant (/api/st)
// et réponse aux offres par lien sécurisé (/api/offres, sans connexion).

import express, { Router } from 'express';
import { chargerUtilisateur, hacherMotDePasse } from '../../core/auth.js';
import { tx } from '../../core/db.js';
import { HttpError, inserer, modifier, nettoyer } from '../../core/http.js';
import { journaliser } from '../../core/journal.js';
import { addDays, debutSemaine, today } from '../../lib/dates.js';
import { droit, peut } from '../rh/droits.js';
import { lireParametres } from '../rh/parametres.js';
import { surSite } from '../planning/service.js';
import { TYPES_DOCUMENT_ST } from './schema.js';
import {
  chauffeurAffectable, creerNotifieur, eligibilite, estVerrouillee, lireOffre, offreParJeton, plafond, proposer, refuserConfiee,
  repartir, repondreOffre, salariesDisponibles, STATUTS_ACTIFS, verrouillage,
} from './service.js';

const fmtD = (iso) => iso.split('-').reverse().join('/');

/** Statistiques de suivi d'un sous-traitant (§ 6.2 : pourvues à l'heure limite, annulations). */
function statistiques(db, stId) {
  const params = lireParametres(db);
  const passees = db.prepare(`SELECT * FROM st_tournees WHERE sous_traitant_id = ? AND date <= ? AND statut IN ${STATUTS_ACTIFS}`).all(stId, addDays(today(), 7))
    .filter((t) => estVerrouillee(t.date, params));
  const pourvues = passees.filter((t) => t.chauffeur_id).length;
  const n = (sql) => db.prepare(sql).get(stId).n;
  return {
    tournees_verrouillees: passees.length,
    taux_pourvues: passees.length ? Math.round((pourvues / passees.length) * 1000) / 10 : null,
    annulations: n("SELECT COUNT(*) n FROM st_tournees WHERE sous_traitant_id = ? AND annulee_par = 'sous_traitant'"),
    refus_hausses: n("SELECT COUNT(*) n FROM st_tournees WHERE sous_traitant_id = ? AND annulee_par IN ('refus', 'sans_reponse')"),
    offres_recues: n('SELECT COUNT(*) n FROM offres_destinataires WHERE sous_traitant_id = ? AND envoye_le IS NOT NULL'),
    offres_acceptees: n('SELECT COUNT(*) n FROM offres WHERE gagnant_id = ?'),
  };
}

function documentsAvecEtat(db, stId, chauffeurId = undefined) {
  const filtre = chauffeurId === undefined ? '' : chauffeurId === null ? ' AND chauffeur_id IS NULL' : ' AND chauffeur_id = ?';
  const args = chauffeurId ? [stId, chauffeurId] : [stId];
  const j = today();
  return db.prepare(`SELECT * FROM st_documents WHERE sous_traitant_id = ?${filtre} ORDER BY type, date_fin DESC`).all(...args).map((d) => ({
    ...d, libelle: TYPES_DOCUMENT_ST[d.type] || d.type,
    etat: !d.verifie_le ? 'a_verifier' : d.date_fin && d.date_fin < j ? 'expire' : 'valide',
  }));
}

function chauffeursAvecEtat(db, stId, date = today()) {
  return db.prepare('SELECT * FROM st_chauffeurs WHERE sous_traitant_id = ? ORDER BY actif DESC, nom').all(stId).map((c) => {
    const a = chauffeurAffectable(db, c, date);
    return { ...c, affectable: a.ok, motif: a.motif || null, documents: documentsAvecEtat(db, stId, c.id) };
  });
}

/** Lignes du planning d'un site pour la semaine : part de sous-traitance et lignes « confié / pourvu » (§ 6.1 et 6.2). */
export function semaineSousTraitance(db, siteId, debutDemande, { donneurId = null } = {}) {
  const params = lireParametres(db);
  const debut = debutSemaine(debutDemande, 0);
  const fin = addDays(debut, 6);
  const jours = Array.from({ length: 7 }, (_, i) => addDays(debut, i));
  const donneurs = db.prepare('SELECT donneur_ordre_id FROM entrepots WHERE site_id = ?').all(siteId).map((e) => e.donneur_ordre_id)
    .filter((d) => !donneurId || d === Number(donneurId));
  const plafonds = donneurs.map((d) => plafond(db, d, siteId, debut, params));
  const tournees = db.prepare(`SELECT t.*, c.nom AS ch_nom, c.prenom AS ch_prenom, s.raison_sociale FROM st_tournees t
    JOIN sous_traitants s ON s.id = t.sous_traitant_id LEFT JOIN st_chauffeurs c ON c.id = t.chauffeur_id
    WHERE t.site_id = ? AND t.date BETWEEN ? AND ? AND t.statut IN ${STATUTS_ACTIFS} ORDER BY s.raison_sociale, t.date`).all(siteId, debut, fin)
    .filter((t) => !donneurId || t.donneur_ordre_id === Number(donneurId));
  const parSt = new Map();
  for (const t of tournees) {
    if (!parSt.has(t.sous_traitant_id)) parSt.set(t.sous_traitant_id, { sous_traitant_id: t.sous_traitant_id, nom: t.raison_sociale, tournees: [] });
    parSt.get(t.sous_traitant_id).tournees.push(t);
  }
  const lignes = [...parSt.values()].map((l) => {
    const parJour = Object.fromEntries(jours.map((d) => {
      const ts = l.tournees.filter((t) => t.date === d);
      const confiees = ts.length;
      const pourvues = ts.filter((t) => t.chauffeur_id).length;
      return [d, { confiees, pourvues, a_confirmer: ts.filter((t) => t.statut === 'a_confirmer').length,
        couleur: !confiees ? 'neutre' : pourvues === confiees ? 'vert' : pourvues < confiees ? 'rouge' : 'orange' }];
    }));
    const chauffeurs = new Map();
    for (const t of l.tournees.filter((x) => x.chauffeur_id)) {
      if (!chauffeurs.has(t.chauffeur_id)) {
        const c = db.prepare('SELECT * FROM st_chauffeurs WHERE id = ?').get(t.chauffeur_id);
        chauffeurs.set(t.chauffeur_id, { chauffeur_id: t.chauffeur_id, nom: `${t.ch_prenom} ${t.ch_nom}`, controle: chauffeurAffectable(db, c, t.date), tournees: [] });
      }
      chauffeurs.get(t.chauffeur_id).tournees.push(t);
    }
    return { ...l, jours: parJour, chauffeurs: [...chauffeurs.values()] };
  });
  const offres = db.prepare('SELECT id FROM offres WHERE site_id = ? AND date BETWEEN ? AND ? ORDER BY id DESC').all(siteId, debut, fin)
    .map((o) => lireOffre(db, o.id)).filter((o) => !donneurId || o.donneur_ordre_id === Number(donneurId));
  return { plafonds, lignes, offres, verrouillage: verrouillage(debut, params).toISOString(), verrouillee: estVerrouillee(debut, params) };
}

/** Ajoute la sous-traitance à la vue du planning ; un plafond dépassé bloque la publication (§ 6.2). */
export function enrichirVue(db, v, options = {}) {
  v.sous_traitance = semaineSousTraitance(db, v.site_id, v.debut, options);
  const depasses = v.sous_traitance.plafonds.filter((p) => p.depasse);
  v.resume.bloquants += depasses.length;
  v.resume.plafonds_depasses = depasses.map((p) => `Part sous-traitance ${p.nom} : ${p.pct} % pour un plafond de ${p.taux} %`);
  return v;
}

// ======================================================================= Côté transporteur
export function routesSousTraitance(db, { mailer, stockage }) {
  const r = Router();
  const lecture = (req) => {
    if (!peut(req.user, 'sous_traitance')) throw new HttpError(403, 'Accès refusé');
  };
  const admin = (req) => {
    if (!peut(req.user, 'parametrer', 'ecriture')) throw new HttpError(403, "Réservé à l'administrateur");
  };
  const verificateur = (req) => {
    if (!peut(req.user, 'documents_identite', 'ecriture') && !peut(req.user, 'parametrer', 'ecriture')) {
      throw new HttpError(403, "Seuls la DRH et l'administrateur vérifient les documents des sous-traitants");
    }
  };
  const stOu404 = (id) => {
    const st = db.prepare('SELECT * FROM sous_traitants WHERE id = ?').get(id);
    if (!st) throw new HttpError(404, 'Sous-traitant introuvable');
    return st;
  };
  const SCHEMA_ST = {
    raison_sociale: { required: true }, siret: {}, email: { required: true }, telephone: {}, adresse: {},
    statut: { enum: ['actif', 'inactif'], defaut: 'actif' }, prefere: { type: 'bool' },
    delai_annulation_h: { type: 'int', defaut: 24 }, delai_prevenance_baisse_h: { type: 'int', defaut: 24 },
  };

  r.get('/referentiels', (_req, res) => res.json({ types_document: TYPES_DOCUMENT_ST }));

  r.get('/sous-traitants', (req, res) => {
    lecture(req);
    res.json(db.prepare('SELECT * FROM sous_traitants ORDER BY raison_sociale').all().map((st) => ({
      ...st,
      documents_manquants: eligibilite(db, st, { donneur_ordre_id: -1, site_id: -1, date: today() }).motifs.filter((m) => /expirée/.test(m)),
      habilitations: db.prepare('SELECT * FROM st_habilitations WHERE sous_traitant_id = ?').all(st.id),
      stats: statistiques(db, st.id),
    })));
  });

  r.post('/sous-traitants', (req, res) => {
    admin(req);
    const data = nettoyer(req.body, SCHEMA_ST);
    const id = inserer(db, 'sous_traitants', data);
    journaliser(db, { utilisateur: req.user, action: 'creation', objet: 'sous_traitant', objet_id: id, apres: data });
    res.status(201).json(stOu404(id));
  });

  r.put('/sous-traitants/:id', (req, res) => {
    admin(req);
    const avant = stOu404(req.params.id);
    const data = nettoyer(req.body, SCHEMA_ST, { partiel: true });
    modifier(db, 'sous_traitants', avant.id, data);
    if (Array.isArray(req.body?.habilitations)) {
      tx(db, () => {
        db.prepare('DELETE FROM st_habilitations WHERE sous_traitant_id = ?').run(avant.id);
        for (const h of req.body.habilitations) {
          db.prepare('INSERT INTO st_habilitations (sous_traitant_id, donneur_ordre_id, site_id) VALUES (?, ?, ?)').run(avant.id, Number(h.donneur_ordre_id), Number(h.site_id));
        }
      });
    }
    const apres = stOu404(avant.id);
    journaliser(db, { utilisateur: req.user, action: 'modification', objet: 'sous_traitant', objet_id: avant.id, avant, apres: { ...apres, habilitations: req.body?.habilitations } });
    res.json(apres);
  });

  r.get('/sous-traitants/:id', (req, res) => {
    lecture(req);
    const st = stOu404(req.params.id);
    res.json({
      sous_traitant: st,
      habilitations: db.prepare('SELECT * FROM st_habilitations WHERE sous_traitant_id = ?').all(st.id),
      documents: documentsAvecEtat(db, st.id, null),
      chauffeurs: chauffeursAvecEtat(db, st.id),
      comptes: db.prepare("SELECT id, email, actif FROM utilisateurs WHERE sous_traitant_id = ? AND profil_code = 'sous_traitant'").all(st.id),
      revisions: db.prepare('SELECT * FROM st_revisions WHERE sous_traitant_id = ? ORDER BY id DESC LIMIT 50').all(st.id),
      demandes: db.prepare('SELECT * FROM st_demandes WHERE sous_traitant_id = ? ORDER BY id DESC LIMIT 50').all(st.id),
      annulations: db.prepare("SELECT * FROM st_tournees WHERE sous_traitant_id = ? AND annulee_par = 'sous_traitant' ORDER BY annulee_le DESC").all(st.id),
      stats: statistiques(db, st.id),
    });
  });

  r.post('/sous-traitants/:id/comptes', (req, res) => {
    admin(req);
    const st = stOu404(req.params.id);
    const d = nettoyer(req.body, { email: { required: true }, mot_de_passe: { required: true } });
    if (d.mot_de_passe.length < 10) throw new HttpError(400, 'Mot de passe de 10 caractères minimum');
    const id = inserer(db, 'utilisateurs', { email: d.email, mot_de_passe: hacherMotDePasse(d.mot_de_passe), profil_code: 'sous_traitant', sous_traitant_id: st.id });
    journaliser(db, { utilisateur: req.user, action: 'creation', objet: 'utilisateur', objet_id: id, apres: { email: d.email, sous_traitant: st.raison_sociale } });
    res.status(201).json({ id, email: d.email });
  });

  r.post('/documents/:id/verifier', (req, res) => {
    verificateur(req);
    const d = db.prepare('SELECT * FROM st_documents WHERE id = ?').get(req.params.id);
    if (!d) throw new HttpError(404, 'Document introuvable');
    if (!d.fichier_id) throw new HttpError(400, 'Le document doit être déposé (scan) avant vérification');
    db.prepare('UPDATE st_documents SET verifie_le = ?, verifie_par = ? WHERE id = ?').run(new Date().toISOString(), req.user.id, d.id);
    journaliser(db, { utilisateur: req.user, action: 'verification', objet: 'st_document', objet_id: d.id });
    res.json(db.prepare('SELECT * FROM st_documents WHERE id = ?').get(d.id));
  });

  r.get('/documents/:id/lien', (req, res) => {
    lecture(req);
    const d = db.prepare('SELECT * FROM st_documents WHERE id = ?').get(req.params.id);
    if (!d?.fichier_id) throw new HttpError(404, 'Aucun fichier');
    journaliser(db, { utilisateur: req.user, action: 'consultation_scan', objet: 'st_document', objet_id: d.id });
    res.json({ url: `/api/rh/fichiers/${d.fichier_id}?jeton=${stockage.jeton(d.fichier_id, req.user.id)}` });
  });

  // Vue de la semaine pour le planning
  r.get('/semaine', (req, res) => {
    lecture(req);
    res.json(semaineSousTraitance(db, Number(req.query.site_id), req.query.debut || today(), { donneurId: req.query.donneur_ordre_id }));
  });

  // Salariés disponibles sous leur volume (priorité aux salariés, § 6.7)
  r.get('/disponibles', (req, res) => {
    lecture(req);
    const { site_id, date, heure_debut, heure_fin, donneur_ordre_id } = req.query;
    res.json(salariesDisponibles(db, { site_id: Number(site_id), date, heure_debut, heure_fin: heure_fin || heure_debut, donneur_ordre_id: Number(donneur_ordre_id) }));
  });

  r.post('/proposer', async (req, res) => {
    const d = nettoyer(req.body, {
      donneur_ordre_id: { type: 'int', required: true }, site_id: { type: 'int', required: true }, cycle_id: { type: 'int', defaut: 0 },
      date: { type: 'date', required: true }, tournee: {}, lieu: {}, heure_prise_en_charge: {}, colis: { type: 'int' },
      prix: { type: 'num', required: true }, delai_min: { type: 'int' }, nombre: { type: 'int', defaut: 1 }, motif_priorite: {},
    });
    if (d.nombre < 1) throw new HttpError(400, 'Au moins une tournée');
    const offres = await proposer(db, req.user, mailer, d);
    journaliser(db, { utilisateur: req.user, action: 'offre', objet: 'offre', objet_id: offres[0].id, apres: { ...d, offres: offres.map((o) => o.id) } });
    res.status(201).json(offres);
  });

  r.get('/offres/:id', (req, res) => {
    lecture(req);
    const o = lireOffre(db, req.params.id);
    if (!o) throw new HttpError(404, 'Offre introuvable');
    res.json(o);
  });

  r.post('/offres/:id/relancer', async (req, res) => {
    const o = lireOffre(db, req.params.id);
    if (!o) throw new HttpError(404, 'Offre introuvable');
    if (o.statut === 'attribuee') throw new HttpError(409, 'Offre déjà attribuée');
    if (o.statut === 'ouverte') db.prepare("UPDATE offres SET statut = 'annulee' WHERE id = ?").run(o.id);
    const [nouvelle] = await proposer(db, req.user, mailer, {
      donneur_ordre_id: o.donneur_ordre_id, site_id: o.site_id, cycle_id: o.cycle_id, date: o.date, tournee: o.tournee, lieu: o.lieu,
      heure_prise_en_charge: o.heure_prise_en_charge, colis: o.colis, prix: req.body?.prix ?? o.prix_propose, delai_min: req.body?.delai_min,
      motif_priorite: o.motif_priorite || req.body?.motif_priorite, relance_de: o.id,
    });
    res.status(201).json(nouvelle);
  });

  r.post('/offres/:id/annuler', (req, res) => {
    const o = lireOffre(db, req.params.id);
    if (!o || !surSite(req.user, 'sous_traitance', o.site_id)) throw new HttpError(403, 'Accès refusé');
    if (o.statut !== 'ouverte') throw new HttpError(409, 'Offre close');
    db.prepare("UPDATE offres SET statut = 'annulee' WHERE id = ?").run(o.id);
    res.json(lireOffre(db, o.id));
  });

  r.put('/repartition', async (req, res) => {
    const d = nettoyer(req.body, {
      sous_traitant_id: { type: 'int', required: true }, donneur_ordre_id: { type: 'int', required: true }, site_id: { type: 'int', required: true },
      cycle_id: { type: 'int', defaut: 0 }, date: { type: 'date', required: true }, nombre: { type: 'int', required: true },
      motif_priorite: {}, motif_prevenance: {},
    });
    if (d.nombre < 0) throw new HttpError(400, 'Nombre positif attendu');
    const out = await repartir(db, req.user, mailer, d);
    journaliser(db, { utilisateur: req.user, action: 'repartition', objet: 'sous_traitance', apres: d });
    res.json(out);
  });

  // Après le verrouillage, seul le dispatcher ou le manager retire une affectation (§ 6.2)
  r.delete('/tournees/:id', (req, res) => {
    const t = db.prepare('SELECT * FROM st_tournees WHERE id = ?').get(req.params.id);
    if (!t || !surSite(req.user, 'sous_traitance', t.site_id)) throw new HttpError(403, 'Accès refusé');
    db.prepare("UPDATE st_tournees SET statut = 'annulee', annulee_le = CURRENT_TIMESTAMP, annulee_par = 'transporteur' WHERE id = ?").run(t.id);
    journaliser(db, { utilisateur: req.user, action: 'retrait', objet: 'st_tournee', objet_id: t.id, avant: t });
    res.status(204).end();
  });

  // Demandes de modification après verrouillage
  r.get('/demandes', (req, res) => {
    lecture(req);
    res.json(db.prepare(`SELECT d.*, s.raison_sociale, t.date, t.site_id, t.tournee, t.donneur_ordre_id, c.prenom || ' ' || c.nom AS chauffeur_propose
      FROM st_demandes d JOIN sous_traitants s ON s.id = d.sous_traitant_id LEFT JOIN st_tournees t ON t.id = d.st_tournee_id
      LEFT JOIN st_chauffeurs c ON c.id = d.chauffeur_propose_id ORDER BY (d.statut = 'ouverte') DESC, d.id DESC LIMIT 200`).all()
      .filter((d) => !d.site_id || surSite(req.user, 'sous_traitance', d.site_id, 'lecture')));
  });

  r.post('/demandes/:id/traiter', async (req, res) => {
    const d = db.prepare('SELECT * FROM st_demandes WHERE id = ?').get(req.params.id);
    if (!d) throw new HttpError(404, 'Demande introuvable');
    const t = d.st_tournee_id ? db.prepare('SELECT * FROM st_tournees WHERE id = ?').get(d.st_tournee_id) : null;
    if (t && !surSite(req.user, 'sous_traitance', t.site_id)) throw new HttpError(403, 'Accès refusé');
    if (d.statut !== 'ouverte') throw new HttpError(409, 'Demande déjà traitée');
    const { action, reponse = null } = req.body || {};
    if (!['appliquer', 'refuser'].includes(action)) throw new HttpError(400, 'Action : appliquer ou refuser');
    if (action === 'appliquer' && t) {
      if (d.chauffeur_propose_id) {
        const c = db.prepare('SELECT * FROM st_chauffeurs WHERE id = ? AND sous_traitant_id = ?').get(d.chauffeur_propose_id, d.sous_traitant_id);
        const a = chauffeurAffectable(db, c, t.date);
        if (!a.ok) throw new HttpError(409, `Chauffeur proposé non affectable : ${a.motif}`);
        db.prepare('UPDATE st_tournees SET chauffeur_id = ?, chauffeur_valide = 1 WHERE id = ?').run(c.id, t.id);
      } else {
        db.prepare("UPDATE st_tournees SET statut = 'annulee', annulee_le = CURRENT_TIMESTAMP, annulee_par = 'demande' WHERE id = ?").run(t.id);
      }
    }
    db.prepare('UPDATE st_demandes SET statut = ?, reponse = ?, traite_par = ?, traite_le = CURRENT_TIMESTAMP WHERE id = ?')
      .run(action === 'appliquer' ? 'appliquee' : 'refusee', reponse, req.user.id, d.id);
    const st = db.prepare('SELECT * FROM sous_traitants WHERE id = ?').get(d.sous_traitant_id);
    await creerNotifieur(db, mailer)({
      cle: `st_demande:${d.id}`, palier: action, email: st.email, role: 'sous_traitant',
      sujet: `[WinFleet] Demande de modification ${action === 'appliquer' ? 'appliquée' : 'refusée'}`,
      texte: `Votre demande « ${d.message} » a été ${action === 'appliquer' ? 'appliquée' : 'refusée'}.${reponse ? `\nRéponse : ${reponse}` : ''}`,
    });
    journaliser(db, { utilisateur: req.user, action: `demande_${action}`, objet: 'st_demande', objet_id: d.id });
    res.json(db.prepare('SELECT * FROM st_demandes WHERE id = ?').get(d.id));
  });

  return r;
}

// ======================================================================= Réponse aux offres (lien sécurisé)
export function routesOffresPubliques(db, { mailer }) {
  const r = Router();
  r.get('/:jeton', (req, res) => {
    const { offre, destinataire } = offreParJeton(db, req.params.jeton);
    res.json({ offre, reponse: destinataire.reponse, gagnant: destinataire.gagnant });
  });
  r.post('/:jeton/accepter', async (req, res) => res.json(await repondreOffre(db, mailer, req.params.jeton, true)));
  r.post('/:jeton/refuser', async (req, res) => res.json(await repondreOffre(db, mailer, req.params.jeton, false)));
  return r;
}

// ======================================================================= Espace sous-traitant (§ 6.6)
export function routesEspaceSousTraitant(db, { mailer, stockage }) {
  const r = Router();
  r.use((req, _res, next) => {
    if (req.user.profil_code !== 'sous_traitant' || !req.user.sous_traitant_id || !droit(req.user, 'espace_sous_traitant')) {
      throw new HttpError(403, 'Espace réservé aux sous-traitants');
    }
    req.st = db.prepare('SELECT * FROM sous_traitants WHERE id = ?').get(req.user.sous_traitant_id);
    if (!req.st) throw new HttpError(403, 'Sous-traitant introuvable');
    next();
  });
  const params = () => lireParametres(db);
  const maTournee = (req, id) => {
    const t = db.prepare('SELECT * FROM st_tournees WHERE id = ? AND sous_traitant_id = ?').get(id, req.st.id);
    if (!t) throw new HttpError(404, 'Tournée introuvable');
    return t;
  };
  const monChauffeur = (req, id) => {
    const c = db.prepare('SELECT * FROM st_chauffeurs WHERE id = ? AND sous_traitant_id = ?').get(id, req.st.id);
    if (!c) throw new HttpError(404, 'Chauffeur introuvable');
    return c;
  };
  /** Le sous-traitant peut-il encore modifier cette tournée lui-même ? */
  const modifiable = (t) => !estVerrouillee(t.date, params()) || (t.apres_verrouillage && !t.chauffeur_valide);

  r.get('/moi', (req, res) => {
    res.json({
      sous_traitant: req.st,
      documents: documentsAvecEtat(db, req.st.id, null),
      eligibilite_documents: eligibilite(db, req.st, { donneur_ordre_id: -1, site_id: -1, date: today() }).motifs.filter((m) => /expirée/.test(m)),
      stats: statistiques(db, req.st.id),
      types_document: TYPES_DOCUMENT_ST,
    });
  });

  // Planning du sous-traitant : uniquement ses lignes
  r.get('/planning', (req, res) => {
    const debut = debutSemaine(req.query.debut || today(), 0);
    const fin = addDays(debut, 6);
    const p = params();
    const tournees = db.prepare(`SELECT t.*, d.nom AS donneur, s.nom AS site, cy.nom AS cycle FROM st_tournees t
      JOIN donneurs_ordre d ON d.id = t.donneur_ordre_id JOIN sites s ON s.id = t.site_id LEFT JOIN cycles cy ON cy.id = t.cycle_id
      WHERE t.sous_traitant_id = ? AND t.date BETWEEN ? AND ? AND t.statut IN ${STATUTS_ACTIFS} ORDER BY t.date, t.heure_debut, t.id`).all(req.st.id, debut, fin)
      .map((t) => ({ ...t, modifiable: Boolean(modifiable(t)) }));
    const lignes = {};
    for (const t of tournees) {
      const k = `${t.donneur} — ${t.site}`;
      lignes[k] ||= {};
      lignes[k][t.date] ||= { confiees: 0, pourvues: 0 };
      lignes[k][t.date].confiees++;
      if (t.chauffeur_id) lignes[k][t.date].pourvues++;
    }
    res.json({
      debut, fin, jours: Array.from({ length: 7 }, (_, i) => addDays(debut, i)),
      verrouillage: verrouillage(debut, p).toISOString(), verrouillee: estVerrouillee(debut, p),
      lignes, tournees, chauffeurs: chauffeursAvecEtat(db, req.st.id, debut).filter((c) => c.actif),
    });
  });

  r.post('/tournees/confirmer', async (req, res) => {
    const { ids = [], accepte } = req.body || {};
    for (const id of ids) {
      const t = maTournee(req, id);
      if (t.statut !== 'a_confirmer') continue;
      if (accepte) {
        db.prepare("UPDATE st_tournees SET statut = 'confiee' WHERE id = ?").run(t.id);
        db.prepare("UPDATE st_revisions SET reponse = 'acceptee', repondu_le = CURRENT_TIMESTAMP WHERE sous_traitant_id = ? AND date = ? AND reponse IS NULL").run(req.st.id, t.date);
      } else {
        await refuserConfiee(db, mailer, t, 'refus');
      }
    }
    res.json({ ok: true });
  });

  r.put('/tournees/:id/chauffeur', (req, res) => {
    const t = maTournee(req, req.params.id);
    if (t.statut !== 'confiee') throw new HttpError(409, 'Confirmez d\'abord la tournée');
    if (!modifiable(t)) throw new HttpError(423, 'Planning verrouillé : envoyez une demande de modification');
    let chauffeurId = null;
    if (req.body?.chauffeur_id) {
      const c = monChauffeur(req, req.body.chauffeur_id);
      const a = chauffeurAffectable(db, c, t.date);
      if (!a.ok) throw new HttpError(409, `${c.prenom} ${c.nom} n'est pas affectable : ${a.motif}`);
      const deja = db.prepare(`SELECT 1 FROM st_tournees WHERE chauffeur_id = ? AND date = ? AND cycle_id = ? AND id != ? AND statut IN ${STATUTS_ACTIFS}`)
        .get(c.id, t.date, t.cycle_id, t.id);
      if (deja) throw new HttpError(409, `${c.prenom} ${c.nom} a déjà une tournée sur ce cycle ce jour-là`);
      chauffeurId = c.id;
    }
    db.prepare('UPDATE st_tournees SET chauffeur_id = ? WHERE id = ?').run(chauffeurId, t.id);
    res.json(maTournee(req, t.id));
  });

  // Une tournée confiée après verrouillage reste modifiable jusqu'à ce que le sous-traitant valide son chauffeur
  r.post('/tournees/:id/valider', (req, res) => {
    const t = maTournee(req, req.params.id);
    if (!t.chauffeur_id) throw new HttpError(400, 'Affectez un chauffeur avant de valider');
    db.prepare('UPDATE st_tournees SET chauffeur_valide = 1 WHERE id = ?').run(t.id);
    res.json(maTournee(req, t.id));
  });

  r.post('/tournees/:id/annuler', async (req, res) => {
    const t = maTournee(req, req.params.id);
    if (t.statut !== 'confiee') throw new HttpError(409, 'Tournée non confiée');
    const limite = new Date(`${t.date}T${t.heure_debut || '00:00'}:00`);
    limite.setHours(limite.getHours() - req.st.delai_annulation_h);
    if (new Date() > limite) throw new HttpError(409, `Annulation impossible à moins de ${req.st.delai_annulation_h} h : envoyez une demande de modification`);
    await refuserConfiee(db, mailer, t, 'sous_traitant');
    journaliser(db, { utilisateur: req.user, action: 'annulation', objet: 'st_tournee', objet_id: t.id });
    res.json({ ok: true });
  });

  // Chauffeurs du sous-traitant
  const SCHEMA_CH = { nom: { required: true }, prenom: { required: true }, telephone: {}, categories_permis: {}, immatriculation: {}, actif: { type: 'bool' } };
  r.get('/chauffeurs', (req, res) => res.json(chauffeursAvecEtat(db, req.st.id)));
  r.post('/chauffeurs', (req, res) => {
    const id = inserer(db, 'st_chauffeurs', { ...nettoyer(req.body, SCHEMA_CH), sous_traitant_id: req.st.id });
    res.status(201).json(monChauffeur(req, id));
  });
  r.put('/chauffeurs/:id', (req, res) => {
    const c = monChauffeur(req, req.params.id);
    modifier(db, 'st_chauffeurs', c.id, nettoyer(req.body, SCHEMA_CH, { partiel: true }));
    res.json(monChauffeur(req, c.id));
  });

  // Dépôt d'un scan (PDF ou photo), chiffré comme les documents des salariés
  r.post('/fichiers', express.raw({ type: () => true, limit: '15mb' }), (req, res) => {
    const mime = String(req.headers['content-type'] || '').split(';')[0];
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp'].includes(mime)) throw new HttpError(400, 'Format accepté : PDF ou photo');
    if (!req.body?.length) throw new HttpError(400, 'Fichier vide');
    const nom = decodeURIComponent(String(req.headers['x-nom-fichier'] || 'document'));
    const f = stockage.ecrire(req.body);
    const id = inserer(db, 'fichiers', { nom, mime, taille: req.body.length, ...f, depose_par: req.user.id });
    res.status(201).json({ id, nom });
  });

  // Documents : déposés par le sous-traitant, pris en compte après vérification par le transporteur
  r.post('/documents', async (req, res) => {
    const d = nettoyer(req.body, {
      type: { required: true, enum: Object.keys(TYPES_DOCUMENT_ST) }, chauffeur_id: { type: 'int' }, numero: {},
      date_debut: { type: 'date' }, date_fin: { type: 'date' }, fichier_id: { type: 'int', required: true },
    });
    if (d.chauffeur_id) monChauffeur(req, d.chauffeur_id);
    const id = inserer(db, 'st_documents', { ...d, sous_traitant_id: req.st.id });
    for (const u of db.prepare("SELECT email, profil_code FROM utilisateurs WHERE actif = 1 AND profil_code IN ('admin', 'drh')").all()) {
      await creerNotifieur(db, mailer)({
        cle: `st_doc:${id}`, palier: 'depot', email: u.email, role: u.profil_code,
        sujet: `[WinFleet] ${req.st.raison_sociale} a déposé un document à vérifier`,
        texte: `${TYPES_DOCUMENT_ST[d.type]}${d.date_fin ? ` valable jusqu'au ${fmtD(d.date_fin)}` : ''}. À vérifier dans la fiche du sous-traitant.`,
      });
    }
    res.status(201).json(db.prepare('SELECT * FROM st_documents WHERE id = ?').get(id));
  });

  // Offres reçues
  r.get('/offres', (req, res) => {
    res.json(db.prepare(`SELECT o.*, d.jeton, d.reponse, dn.nom AS donneur, s.nom AS site FROM offres_destinataires d JOIN offres o ON o.id = d.offre_id
      JOIN donneurs_ordre dn ON dn.id = o.donneur_ordre_id JOIN sites s ON s.id = o.site_id
      WHERE d.sous_traitant_id = ? AND d.envoye_le IS NOT NULL ORDER BY o.id DESC LIMIT 50`).all(req.st.id)
      .map((o) => ({ ...o, statut: o.statut === 'ouverte' && new Date(o.expire_le) < new Date() ? 'expiree' : o.statut, gagne: o.gagnant_id === req.st.id, gagnant_id: undefined })));
  });

  // Demandes de modification après verrouillage
  r.get('/demandes', (req, res) => res.json(db.prepare('SELECT * FROM st_demandes WHERE sous_traitant_id = ? ORDER BY id DESC').all(req.st.id)));
  r.post('/demandes', async (req, res) => {
    const d = nettoyer(req.body, { st_tournee_id: { type: 'int', required: true }, message: { required: true }, chauffeur_propose_id: { type: 'int' } });
    const t = maTournee(req, d.st_tournee_id);
    if (d.chauffeur_propose_id) monChauffeur(req, d.chauffeur_propose_id);
    const id = inserer(db, 'st_demandes', { ...d, sous_traitant_id: req.st.id });
    const notifier = creerNotifieur(db, mailer);
    const comptes = db.prepare('SELECT id FROM utilisateurs WHERE actif = 1').all();
    for (const { id: uid } of comptes) {
      const u = chargerUtilisateur(db, uid);
      if (u && u.profil_code !== 'sous_traitant' && surSite(u, 'sous_traitance', t.site_id)) {
        await notifier({
          cle: `st_demande:${id}`, palier: 'creation', email: u.email, role: 'planification',
          sujet: `[WinFleet] Demande de modification de ${req.st.raison_sociale} — ${fmtD(t.date)}`,
          texte: `${req.st.raison_sociale} demande : « ${d.message} » (tournée du ${fmtD(t.date)}). À traiter dans l'écran Sous-traitants.`,
        });
      }
    }
    res.status(201).json(db.prepare('SELECT * FROM st_demandes WHERE id = ?').get(id));
  });

  return r;
}
