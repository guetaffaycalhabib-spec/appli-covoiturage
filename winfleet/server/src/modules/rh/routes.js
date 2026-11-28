// API du module RH – Lot 1 « Dossier et conformité ».

import express, { Router } from 'express';
import { tx } from '../../core/db.js';
import { HttpError, inserer, modifier, nettoyer } from '../../core/http.js';
import { journaliser } from '../../core/journal.js';
import { addDays, today } from '../../lib/dates.js';
import { controlerAffectation, TYPES_DOCUMENT, TYPES_TITRE } from './conformite.js';
import { chargerContrats, chargerDocuments, chargerSalarie, conformiteSalarie } from './depot.js';
import { dansPerimetre, DOCUMENTS_IDENTITE, FONCTIONS, peut, voitDocumentsIdentite } from './droits.js';
import { echeancesSalarie, LIBELLES_ECHEANCE, recalculerStatuts } from './echeances.js';
import { lireParametres } from './parametres.js';

const STATUTS = ['actif', 'essai', 'suspendu', 'sorti'];
const CODES_CONFIDENTIELS = ['SANS_TITRE', 'TITRE_EXPIRE', 'FIN_MAINTIEN', 'APT', 'NON_VERIFIE', 'VERIF_PREFECTURE'];
const ECHEANCES_CONFIDENTIELLES = ['titre_sejour', 'recepisse', 'apt', 'maintien_droits'];
const MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp'];

const SCHEMA_SALARIE = {
  matricule: { required: true },
  nom: { required: true },
  prenom: { required: true },
  date_naissance: { type: 'date' },
  nationalite: { required: true },
  email: {},
  telephone: {},
  adresse: {},
  departement: {},
  nir: {},
  poste_id: { type: 'int' },
  site_id: { type: 'int' },
  chef_equipe_id: { type: 'int' },
  manager_id: { type: 'int' },
  statut: { enum: STATUTS, defaut: 'actif' },
  categories_permis: {},
  donneurs_ordre: {},
  soumis_fimo_fco: { type: 'bool' },
  soumis_carte_conducteur: { type: 'bool' },
  etudiant: { type: 'bool' },
  duree_etudes_mois: { type: 'int' },
  heures_autres_employeurs: { type: 'num', defaut: 0 },
  apt_requise: { type: 'bool' },
  verif_prefecture_demande_le: { type: 'date' },
  verif_prefecture_reponse: { enum: ['conforme', 'non_conforme', 'sans_reponse'] },
  verif_prefecture_reponse_le: { type: 'date' },
};

const SCHEMA_CONTRAT = {
  type_code: { required: true },
  date_debut: { type: 'date', required: true },
  date_fin: { type: 'date' },
  fin_periode_essai: { type: 'date' },
  duree_hebdo_h: { type: 'num' },
  duree_mensuelle_h: { type: 'num' },
  plafond_heures_compl_h: { type: 'num' },
  plafond_mensuel_h: { type: 'num' },
  details: { type: 'json' },
  avenant_de: { type: 'int' },
  fichier_id: { type: 'int' },
};

const SCHEMA_DOCUMENT = {
  type: { required: true, enum: Object.keys(TYPES_DOCUMENT) },
  numero: {},
  date_debut: { type: 'date' },
  date_fin: { type: 'date' },
  titre_type: { enum: Object.keys(TYPES_TITRE) },
  titre_mention: {},
  titre_duree_ans: { type: 'int' },
  convention_plus_un_an: { type: 'bool' },
  apt_volume_heures: { type: 'num' },
  apt_employeur: {},
  renouvellement_depose_le: { type: 'date' },
  renouvellement_preuve_id: { type: 'int' },
  fichier_id: { type: 'int' },
};

// Champs dont la modification annule la vérification DRH
const CHAMPS_VERIFIES = Object.keys(SCHEMA_DOCUMENT);

export function routesRh(db, { mailer, stockage }) {
  const r = Router();
  const params = () => lireParametres(db);
  const recalculer = (id) => recalculerStatuts(db, mailer, today(), [id]).catch((e) => console.error(e));

  const salarieOu404 = (id) => {
    const s = chargerSalarie(db, id);
    if (!s) throw new HttpError(404, 'Salarié introuvable');
    return s;
  };
  const exiger = (cond, msg = 'Accès refusé') => {
    if (!cond) throw new HttpError(403, msg);
  };
  const peutVoir = (u, s) => dansPerimetre(u, 'voir_salaries', s) || dansPerimetre(u, 'dossiers', s);
  const peutEcrire = (u, s) => dansPerimetre(u, 'dossiers', s, 'ecriture');

  /** Ce que voit un utilisateur sans accès aux documents d'identité : statut et date limite seulement. */
  function conformitePour(u, s, conf) {
    if (voitDocumentsIdentite(u, s.id)) return conf;
    let masque = false;
    const motifs = conf.motifs.filter((m) => {
      if (!CODES_CONFIDENTIELS.includes(m.code)) return true;
      masque = true;
      return false;
    });
    if (masque && conf.statut === 'bloque') motifs.unshift({ code: 'ADMINISTRATIF', gravite: 'blocage', message: 'Situation administrative non conforme (voir la DRH)' });
    return { ...conf, motifs, maintien: conf.maintien ? { jusqu_au: conf.maintien.jusqu_au, jours_restants: conf.maintien.jours_restants } : null };
  }

  function salariePour(u, s) {
    const out = { ...s };
    if (!peut(u, 'voir_nir')) delete out.nir;
    if (!voitDocumentsIdentite(u, s.id)) {
      for (const k of ['nationalite', 'departement', 'verif_prefecture_demande_le', 'verif_prefecture_reponse', 'verif_prefecture_reponse_le']) delete out[k];
    }
    return out;
  }

  // ---------------------------------------------------------------- Référentiels
  r.get('/referentiels', (_req, res) => {
    res.json({
      postes: db.prepare('SELECT * FROM postes ORDER BY id').all(),
      sites: db.prepare('SELECT * FROM sites WHERE actif = 1 ORDER BY nom').all(),
      types_contrat: db.prepare('SELECT * FROM types_contrat').all().map((t) => ({ ...t, champs: JSON.parse(t.champs) })),
      types_document: TYPES_DOCUMENT,
      types_titre: TYPES_TITRE,
      documents_identite: DOCUMENTS_IDENTITE,
      echeances: LIBELLES_ECHEANCE,
      statuts: STATUTS,
      fonctions: FONCTIONS,
      salaries: db.prepare("SELECT id, nom, prenom FROM salaries WHERE statut != 'sorti' ORDER BY nom").all(),
    });
  });

  // ---------------------------------------------------------------- Salariés
  r.get('/salaries', (req, res) => {
    const date = req.query.date || today();
    const p = params();
    const lignes = [];
    for (const { id } of db.prepare('SELECT id FROM salaries ORDER BY nom, prenom').all()) {
      const s = chargerSalarie(db, id);
      if (!peutVoir(req.user, s)) continue;
      if (req.query.site_id && s.site_id !== Number(req.query.site_id) && !s.sites.includes(Number(req.query.site_id))) continue;
      if (req.query.poste_id && s.poste_id !== Number(req.query.poste_id)) continue;
      if (req.query.statut && s.statut !== req.query.statut) continue;
      if (!req.query.statut && s.statut === 'sorti') continue;
      const conf = conformitePour(req.user, s, conformiteSalarie(db, id, date, p));
      if (req.query.conformite && conf.statut !== req.query.conformite) continue;
      lignes.push({
        id: s.id, matricule: s.matricule, nom: s.nom, prenom: s.prenom, poste_id: s.poste_id, site_id: s.site_id,
        statut: s.statut, etudiant: s.etudiant,
        conformite: {
          statut: conf.statut, date_limite: conf.date_limite, tournees_autorisees: conf.tournees_autorisees,
          maintien: conf.maintien, plafond: conf.plafond_etudiant, nb_alertes: conf.motifs.length,
        },
      });
    }
    res.json(lignes);
  });

  r.post('/salaries', (req, res) => {
    exiger(peut(req.user, 'dossiers', 'ecriture'));
    const { sites = [], ...body } = req.body || {};
    const data = nettoyer(body, SCHEMA_SALARIE);
    data.nationalite = data.nationalite.toUpperCase();
    if (!data.statut) data.statut = 'actif';
    exiger(peutEcrire(req.user, { ...data, id: -1, sites }), 'Ce site ne fait pas partie de votre périmètre');
    const id = tx(db, () => {
      const nid = inserer(db, 'salaries', data);
      for (const sid of sites) db.prepare('INSERT INTO salaries_sites (salarie_id, site_id) VALUES (?, ?)').run(nid, sid);
      return nid;
    });
    journaliser(db, { utilisateur: req.user, action: 'creation', objet: 'salarie', objet_id: id, apres: { ...data, nir: data.nir ? '***' : null, sites } });
    recalculer(id);
    res.status(201).json(chargerSalarie(db, id));
  });

  r.get('/salaries/:id', (req, res) => {
    const s = salarieOu404(req.params.id);
    exiger(peutVoir(req.user, s));
    const date = req.query.date || today();
    const complet = dansPerimetre(req.user, 'dossiers', s) || req.user.salarie_id === s.id;
    const identite = voitDocumentsIdentite(req.user, s.id);
    const documents = complet ? chargerDocuments(db, s.id).filter((d) => identite || !DOCUMENTS_IDENTITE.includes(d.type)) : [];
    if (identite && req.user.salarie_id !== s.id && documents.some((d) => DOCUMENTS_IDENTITE.includes(d.type))) {
      journaliser(db, { utilisateur: req.user, action: 'consultation', objet: 'documents_identite', objet_id: s.id });
    }
    res.json({
      salarie: salariePour(req.user, s),
      acces: { complet, identite, ecriture: peutEcrire(req.user, s), verification: peut(req.user, 'documents_identite', 'ecriture') },
      conformite: conformitePour(req.user, s, conformiteSalarie(db, s.id, date)),
      contrats: complet ? chargerContrats(db, s.id) : [],
      documents,
      echeances: echeancesSalarie(db, s.id, date)
        .filter((e) => identite || !ECHEANCES_CONFIDENTIELLES.includes(e.type)),
    });
  });

  r.put('/salaries/:id', (req, res) => {
    const avant = salarieOu404(req.params.id);
    exiger(peutEcrire(req.user, avant));
    const { sites, ...body } = req.body || {};
    const data = nettoyer(body, SCHEMA_SALARIE, { partiel: true });
    if (data.nationalite) data.nationalite = data.nationalite.toUpperCase();
    if ('nir' in data && !peut(req.user, 'voir_nir')) delete data.nir;
    tx(db, () => {
      modifier(db, 'salaries', avant.id, data);
      if (Array.isArray(sites)) {
        db.prepare('DELETE FROM salaries_sites WHERE salarie_id = ?').run(avant.id);
        for (const sid of sites) db.prepare('INSERT INTO salaries_sites (salarie_id, site_id) VALUES (?, ?)').run(avant.id, sid);
      }
    });
    const apres = chargerSalarie(db, avant.id);
    journaliser(db, { utilisateur: req.user, action: 'modification', objet: 'salarie', objet_id: avant.id, avant: { ...avant, nir: undefined }, apres: { ...apres, nir: undefined } });
    recalculer(avant.id);
    res.json(apres);
  });

  r.get('/salaries/:id/conformite', (req, res) => {
    const s = salarieOu404(req.params.id);
    exiger(peutVoir(req.user, s));
    res.json(conformitePour(req.user, s, conformiteSalarie(db, s.id, req.query.date || today())));
  });

  // Contrôle appelé par le planning (lot 2) avant d'enregistrer une affectation
  r.post('/salaries/:id/controle-affectation', (req, res) => {
    const s = salarieOu404(req.params.id);
    exiger(dansPerimetre(req.user, 'preparer_planning', s) || dansPerimetre(req.user, 'dossiers', s));
    const { date, duree_h, tournee } = nettoyer(req.body, {
      date: { type: 'date', required: true }, duree_h: { type: 'num', required: true }, tournee: { type: 'bool' },
    });
    const conf = conformitePour(req.user, s, conformiteSalarie(db, s.id, date));
    res.json(controlerAffectation(conf, { duree_h, tournee: Boolean(tournee) }));
  });

  r.get('/salaries/:id/alertes', (req, res) => {
    const s = salarieOu404(req.params.id);
    exiger(voitDocumentsIdentite(req.user, s.id) && peut(req.user, 'dossiers'));
    res.json(db.prepare('SELECT * FROM alertes_envoyees WHERE salarie_id = ? ORDER BY envoye_le DESC, id DESC').all(s.id));
  });

  // Droit d'accès RGPD : le salarié exporte ses propres données (§ 14.4)
  r.get('/salaries/:id/export', (req, res) => {
    const s = salarieOu404(req.params.id);
    exiger(req.user.salarie_id === s.id || peut(req.user, 'documents_identite'));
    journaliser(db, { utilisateur: req.user, action: 'export_rgpd', objet: 'salarie', objet_id: s.id });
    res.setHeader('Content-Disposition', `attachment; filename="mes-donnees-${s.matricule}.json"`);
    res.json({ salarie: s, contrats: chargerContrats(db, s.id), documents: chargerDocuments(db, s.id) });
  });

  // ---------------------------------------------------------------- Contrats
  function validerContrat(data) {
    const t = db.prepare('SELECT * FROM types_contrat WHERE code = ?').get(data.type_code);
    if (!t) throw new HttpError(400, 'Type de contrat inconnu');
    if (t.a_date_fin && !data.date_fin) throw new HttpError(400, `Date de fin obligatoire pour un ${t.nom}`);
    if (data.date_fin && data.date_fin < data.date_debut) throw new HttpError(400, 'La date de fin précède la date de début');
    if (t.temps_partiel && !data.duree_hebdo_h && !data.duree_mensuelle_h) {
      throw new HttpError(400, 'Durée contractuelle hebdomadaire ou mensuelle obligatoire pour un temps partiel');
    }
  }

  r.post('/salaries/:id/contrats', (req, res) => {
    const s = salarieOu404(req.params.id);
    exiger(peutEcrire(req.user, s));
    const data = nettoyer(req.body, SCHEMA_CONTRAT);
    validerContrat(data);
    const id = inserer(db, 'contrats', { ...data, salarie_id: s.id });
    journaliser(db, { utilisateur: req.user, action: 'creation', objet: 'contrat', objet_id: id, apres: data });
    recalculer(s.id);
    res.status(201).json(db.prepare('SELECT * FROM contrats WHERE id = ?').get(id));
  });

  const contratOu404 = (id) => {
    const c = db.prepare('SELECT * FROM contrats WHERE id = ?').get(id);
    if (!c) throw new HttpError(404, 'Contrat introuvable');
    return c;
  };

  r.put('/contrats/:id', (req, res) => {
    const avant = contratOu404(req.params.id);
    exiger(peutEcrire(req.user, salarieOu404(avant.salarie_id)));
    const data = nettoyer(req.body, SCHEMA_CONTRAT, { partiel: true });
    validerContrat({ ...avant, ...data });
    modifier(db, 'contrats', avant.id, data);
    const apres = contratOu404(avant.id);
    journaliser(db, { utilisateur: req.user, action: 'modification', objet: 'contrat', objet_id: avant.id, avant, apres });
    recalculer(avant.salarie_id);
    res.json(apres);
  });

  r.delete('/contrats/:id', (req, res) => {
    const avant = contratOu404(req.params.id);
    exiger(peutEcrire(req.user, salarieOu404(avant.salarie_id)));
    db.prepare('DELETE FROM contrats WHERE id = ?').run(avant.id);
    journaliser(db, { utilisateur: req.user, action: 'suppression', objet: 'contrat', objet_id: avant.id, avant });
    recalculer(avant.salarie_id);
    res.status(204).end();
  });

  // ---------------------------------------------------------------- Documents
  const documentOu404 = (id) => {
    const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
    if (!d) throw new HttpError(404, 'Document introuvable');
    return d;
  };
  /** Écriture d'un document : la DRH dans son périmètre, ou le salarié qui dépose son propre document. */
  const peutEcrireDocument = (u, s, type) => {
    if (u.salarie_id === s.id) return true;
    if (DOCUMENTS_IDENTITE.includes(type)) return peut(u, 'documents_identite', 'ecriture');
    return peutEcrire(u, s);
  };

  function validerDocument(d) {
    if (d.date_debut && d.date_fin && d.date_fin < d.date_debut) throw new HttpError(400, "La date de fin précède la date de début");
    if (['titre_sejour', 'apt', 'recepisse'].includes(d.type) && (!d.numero || !d.date_debut || !d.date_fin)) {
      throw new HttpError(400, 'Numéro, date de début et date de fin obligatoires');
    }
    if (d.type === 'titre_sejour' && !d.titre_type) throw new HttpError(400, 'Type de titre obligatoire');
    if (d.titre_type === 'pluriannuelle' && !d.titre_duree_ans) throw new HttpError(400, 'Durée de la carte pluriannuelle obligatoire');
  }

  r.post('/salaries/:id/documents', (req, res) => {
    const s = salarieOu404(req.params.id);
    const data = nettoyer(req.body, SCHEMA_DOCUMENT);
    exiger(peutEcrireDocument(req.user, s, data.type));
    validerDocument(data);
    const id = inserer(db, 'documents', { ...data, salarie_id: s.id, cree_par: req.user.id });
    journaliser(db, { utilisateur: req.user, action: 'creation', objet: 'document', objet_id: id, apres: data });
    res.status(201).json(documentOu404(id));
  });

  r.put('/documents/:id', (req, res) => {
    const avant = documentOu404(req.params.id);
    const s = salarieOu404(avant.salarie_id);
    const data = nettoyer(req.body, SCHEMA_DOCUMENT, { partiel: true });
    exiger(peutEcrireDocument(req.user, s, data.type || avant.type) && (req.user.salarie_id !== s.id || !avant.verifie_le || peut(req.user, 'documents_identite', 'ecriture')),
      'Un document vérifié ne peut être modifié que par la DRH');
    validerDocument({ ...avant, ...data });
    const change = CHAMPS_VERIFIES.some((k) => k in data && String(data[k] ?? '') !== String(avant[k] ?? ''));
    if (change && avant.verifie_le) Object.assign(data, { verifie_le: null, verifie_par: null });
    modifier(db, 'documents', avant.id, data);
    const apres = documentOu404(avant.id);
    journaliser(db, { utilisateur: req.user, action: 'modification', objet: 'document', objet_id: avant.id, avant, apres });
    recalculer(s.id);
    res.json(apres);
  });

  r.post('/documents/:id/verifier', (req, res) => {
    const avant = documentOu404(req.params.id);
    exiger(peut(req.user, 'documents_identite', 'ecriture'), 'Seule la DRH ou un administrateur vérifie un document');
    if (['titre_sejour', 'apt', 'recepisse'].includes(avant.type) && !avant.fichier_id) {
      throw new HttpError(400, 'Le scan du document est obligatoire avant vérification');
    }
    if (avant.renouvellement_depose_le && !avant.renouvellement_preuve_id) {
      throw new HttpError(400, 'La preuve de dépôt du renouvellement est obligatoire avant vérification');
    }
    db.prepare('UPDATE documents SET verifie_le = ?, verifie_par = ? WHERE id = ?').run(new Date().toISOString(), req.user.id, avant.id);
    const apres = documentOu404(avant.id);
    journaliser(db, { utilisateur: req.user, action: 'verification', objet: 'document', objet_id: avant.id, avant, apres });
    recalculer(avant.salarie_id);
    res.json(apres);
  });

  r.delete('/documents/:id', (req, res) => {
    const avant = documentOu404(req.params.id);
    exiger(peut(req.user, 'documents_identite', 'ecriture'));
    db.prepare('DELETE FROM documents WHERE id = ?').run(avant.id);
    journaliser(db, { utilisateur: req.user, action: 'suppression', objet: 'document', objet_id: avant.id, avant });
    recalculer(avant.salarie_id);
    res.status(204).end();
  });

  // ---------------------------------------------------------------- Fichiers (scans)
  r.post('/fichiers', express.raw({ type: () => true, limit: '15mb' }), (req, res) => {
    const mime = String(req.headers['content-type'] || '').split(';')[0];
    if (!MIMES.includes(mime)) throw new HttpError(400, 'Format accepté : PDF ou photo (JPEG, PNG, HEIC, WebP)');
    if (!req.body?.length) throw new HttpError(400, 'Fichier vide');
    const nom = decodeURIComponent(String(req.headers['x-nom-fichier'] || 'document'));
    const { chemin, iv, tag } = stockage.ecrire(req.body);
    const id = inserer(db, 'fichiers', { nom, mime, taille: req.body.length, chemin, iv, tag, depose_par: req.user.id });
    res.status(201).json({ id, nom, mime, taille: req.body.length });
  });

  // Lien temporaire (5 min) vers le scan d'un document
  r.get('/documents/:id/lien', (req, res) => {
    const d = documentOu404(req.params.id);
    const s = salarieOu404(d.salarie_id);
    const identite = DOCUMENTS_IDENTITE.includes(d.type);
    exiger(identite ? voitDocumentsIdentite(req.user, s.id) : (dansPerimetre(req.user, 'dossiers', s) || req.user.salarie_id === s.id));
    const fichierId = req.query.champ === 'preuve' ? d.renouvellement_preuve_id : d.fichier_id;
    if (!fichierId) throw new HttpError(404, 'Aucun fichier');
    journaliser(db, { utilisateur: req.user, action: 'consultation_scan', objet: 'document', objet_id: d.id });
    res.json({ url: `/api/rh/fichiers/${fichierId}?jeton=${stockage.jeton(fichierId, req.user.id)}`, expire_dans_s: 300 });
  });

  // ---------------------------------------------------------------- Échéances et tableau de bord
  function echeancesVisibles(u, query) {
    const date = query.date || today();
    const horizon = Number(query.horizon || 60);
    const p = params();
    const out = [];
    for (const { id } of db.prepare("SELECT id FROM salaries WHERE statut != 'sorti'").all()) {
      const s = chargerSalarie(db, id);
      if (!peutVoir(u, s)) continue;
      if (query.site_id && s.site_id !== Number(query.site_id)) continue;
      if (query.poste_id && s.poste_id !== Number(query.poste_id)) continue;
      const conf = conformiteSalarie(db, id, date, p);
      if (query.statut && conf.statut !== query.statut) continue;
      const identite = voitDocumentsIdentite(u, s.id);
      for (const e of echeancesSalarie(db, id, date, p)) {
        if (e.jours > horizon || e.jours < -30) continue;
        if (query.type && e.type !== query.type) continue;
        const confidentiel = !identite && ECHEANCES_CONFIDENTIELLES.includes(e.type);
        out.push({
          ...e, type: confidentiel ? 'administratif' : e.type, libelle: confidentiel ? 'Échéance administrative' : e.libelle,
          salarie: `${s.prenom} ${s.nom}`, matricule: s.matricule, site_id: s.site_id, poste_id: s.poste_id, statut_conformite: conf.statut,
        });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }

  r.get('/echeances', (req, res) => {
    exiger(peut(req.user, 'voir_salaries') || peut(req.user, 'dossiers'));
    res.json(echeancesVisibles(req.user, req.query));
  });

  r.get('/tableau-de-bord', (req, res) => {
    exiger(peut(req.user, 'voir_salaries') || peut(req.user, 'dossiers'));
    const date = today();
    const p = params();
    const compte = { autorise: 0, maintien_droits: 0, bloque: 0, tournees_bloquees: 0, plafond_etudiant: 0 };
    for (const { id } of db.prepare("SELECT id FROM salaries WHERE statut != 'sorti'").all()) {
      const s = chargerSalarie(db, id);
      if (!peutVoir(req.user, s)) continue;
      const c = conformiteSalarie(db, id, date, p);
      compte[c.statut]++;
      if (c.statut !== 'bloque' && !c.tournees_autorisees) compte.tournees_bloquees++;
      if (c.plafond_etudiant && c.plafond_etudiant.niveau !== 'ok') compte.plafond_etudiant++;
    }
    const ech = echeancesVisibles(req.user, { horizon: 30 }).filter((e) => e.jours >= 0);
    res.json({ date, ...compte, echeances_30j: ech.length, prochaines: ech.slice(0, 10), fin_horizon: addDays(date, 30) });
  });

  return r;
}
