// Service du planning : agenda unique, contrôles à l'enregistrement, vue de la semaine, publication.

import { HttpError } from '../../core/http.js';
import { addDays, debutSemaine, today } from '../../lib/dates.js';
import { contratActif, evaluerConformite } from '../rh/conformite.js';
import { chargerContrats, chargerDocuments, chargerSalarie, definirFournisseurHeures } from '../rh/depot.js';
import { droit, peut } from '../rh/droits.js';
import { lireParametres } from '../rh/parametres.js';
import { analyserAgenda, cleAnomalie, dureeContrat, dureeTravail, REFUS_IMMEDIAT, TYPES_TRAVAIL } from './regles.js';

export const TYPES_CRENEAU = { tournee: 'Tournée', poste: 'Poste fixe', repos: 'Repos', ecole: "Jour d'école" };
export const STATUTS_SEMAINE = {
  brouillon: 'Brouillon', soumis: 'Soumis au manager', publie: 'Publié', renvoye: 'Renvoyé en brouillon', modifie: 'Modifié après publication',
};

// Les heures planifiées alimentent le plafond étudiant de la fiche salarié (lot 1)
definirFournisseurHeures((db, id, debut, fin) => heuresPlanifiees(db, id, debut, fin) / 60);

export function heuresPlanifiees(db, salarieId, debut, fin) {
  return db.prepare('SELECT * FROM creneaux WHERE salarie_id = ? AND date BETWEEN ? AND ?').all(salarieId, debut, fin)
    .reduce((s, c) => s + dureeTravail(c), 0);
}

/** Le droit `fonction` de l'utilisateur couvre-t-il ce site ? */
export function surSite(user, fonction, siteId, niveau = 'ecriture') {
  if (!peut(user, fonction, niveau)) return false;
  const { perimetre } = droit(user, fonction);
  return perimetre === 'tous' || user.sites.includes(Number(siteId));
}

function contexteSalarie(db, salarieId, params) {
  const salarie = chargerSalarie(db, salarieId);
  if (!salarie) throw new HttpError(404, 'Salarié introuvable');
  const poste = salarie.poste_id ? db.prepare('SELECT * FROM postes WHERE id = ?').get(salarie.poste_id) : null;
  const types = Object.fromEntries(db.prepare('SELECT code, temps_partiel FROM types_contrat').all().map((t) => [t.code, t.temps_partiel]));
  const contrats = chargerContrats(db, salarieId).map((c) => ({ ...c, type_temps_partiel: Boolean(types[c.type_code]) }));
  const documents = chargerDocuments(db, salarieId);
  // Conformité sans les heures planifiées : le plafond étudiant est cumulé créneau par créneau par le moteur
  const conformite = (date) => evaluerConformite({ salarie, poste, contrats, documents, params, date, heures: () => 0 });
  return { salarie, poste, contrats, contrat: (d) => contratActif(contrats, d), conformite };
}

/**
 * Anomalies d'un salarié sur une période, à partir de son agenda (tous sites).
 * `simuler(creneaux)` permet d'évaluer une modification avant de l'enregistrer.
 */
export function analyserSalarie(db, salarieId, debut, fin, { params = lireParametres(db), simuler, ctx } = {}) {
  const c = ctx || contexteSalarie(db, salarieId, params);
  const recul = 7 * Math.max(params.moyenne_nb_semaines, 2) + 7;
  let creneaux = db.prepare('SELECT * FROM creneaux WHERE salarie_id = ? AND date BETWEEN ? AND ? ORDER BY date, heure_debut')
    .all(salarieId, addDays(debut, -recul), addDays(fin, 7));
  if (simuler) creneaux = simuler(creneaux);
  const sites = Object.fromEntries(db.prepare('SELECT id, nom FROM sites').all().map((s) => [s.id, s.nom]));
  const trajets = db.prepare('SELECT * FROM trajets_sites').all();
  const trajet = (a, b) => trajets.find((t) => (t.site_a === a && t.site_b === b) || (t.site_a === b && t.site_b === a))?.minutes
    ?? params.trajet_defaut_min;
  return analyserAgenda({
    salarie: c.salarie, poste: c.poste, contrat: c.contrat, creneaux, conformite: c.conformite, params, trajet,
    nomSite: (id) => sites[id] || `site ${id}`, periode: { debut, fin },
  });
}

export function semaine(db, siteId, debut) {
  db.prepare('INSERT OR IGNORE INTO semaines (site_id, debut) VALUES (?, ?)').run(siteId, debut);
  return db.prepare('SELECT * FROM semaines WHERE site_id = ? AND debut = ?').get(siteId, debut);
}

function historiser(db, semaineId, action, user, commentaire = null) {
  db.prepare('INSERT INTO semaines_historique (semaine_id, action, utilisateur_id, commentaire) VALUES (?, ?, ?, ?)')
    .run(semaineId, action, user?.id ?? null, commentaire);
}

/** Peut-on encore modifier ce planning ? Un planning soumis est verrouillé pour le dispatcher (§ 6.3). */
function verifierModifiable(db, user, siteId, date) {
  if (!surSite(user, 'preparer_planning', siteId) && !surSite(user, 'publier_planning', siteId)) {
    throw new HttpError(403, "Vous ne pouvez pas modifier le planning de ce site");
  }
  const s = semaine(db, siteId, debutSemaine(date, 0));
  if (s.statut === 'soumis' && !surSite(user, 'publier_planning', siteId)) {
    throw new HttpError(423, 'Planning soumis au manager : il est verrouillé');
  }
  return s;
}

function apresModification(db, user, s) {
  if (s.statut === 'publie') {
    db.prepare("UPDATE semaines SET statut = 'modifie' WHERE id = ?").run(s.id);
    historiser(db, s.id, 'modification_apres_publication', user);
  }
}

const nomCourt = (s) => `${s.prenom} ${s.nom.charAt(0)}.`;
const hhmm = (t) => {
  const [h, m] = t.split(':').map(Number);
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
};

/**
 * Contrôle puis enregistre un créneau (création si `existant` est absent).
 * Refus (409) si un contrôle bloquant apparaît ; motif obligatoire (409, code MOTIF_REQUIS) pour un avertissement.
 */
export function enregistrerCreneau(db, user, data, existant = null, motif = null) {
  const params = lireParametres(db);
  if (existant && existant.site_id !== data.site_id) verifierModifiable(db, user, existant.site_id, existant.date);
  const s = verifierModifiable(db, user, data.site_id, data.date);
  if (existant && existant.date !== data.date) verifierModifiable(db, user, existant.site_id, existant.date);
  const ctx = contexteSalarie(db, data.salarie_id, params);
  const debut = addDays(data.date, -7);
  const fin = addDays(data.date, 7);
  const NOUVEAU = -1;
  const simuler = (cs) => [...cs.filter((c) => c.id !== existant?.id), { ...data, id: existant?.id ?? NOUVEAU }];
  const avant = new Set(analyserSalarie(db, data.salarie_id, debut, fin, { params, ctx }).map(cleAnomalie));
  const apres = analyserSalarie(db, data.salarie_id, debut, fin, { params, ctx, simuler });
  const nouvelles = apres.filter((a) => !avant.has(cleAnomalie(a)));

  const refus = nouvelles.filter((a) => a.niveau === 'bloquant' && REFUS_IMMEDIAT.includes(a.code));
  if (refus.length) {
    const messages = refus.map((a) => {
      if (a.code !== 'CHEVAUCHEMENT') return a.message;
      const autre = a.creneaux.map((id) => db.prepare('SELECT c.*, u.email FROM creneaux c LEFT JOIN utilisateurs u ON u.id = c.cree_par WHERE c.id = ?').get(id)).find(Boolean);
      if (!autre || autre.cree_par === user.id) return a.message;
      const site = db.prepare('SELECT nom FROM sites WHERE id = ?').get(autre.site_id)?.nom;
      return `${nomCourt(ctx.salarie)} est déjà affecté à ${site} de ${hhmm(autre.heure_debut)} à ${hhmm(autre.heure_fin)} par ${autre.email || 'un autre planificateur'}`;
    });
    throw Object.assign(new HttpError(409, messages.join(' · ')), { code: 'BLOQUANT', details: refus });
  }

  const avertissements = nouvelles.filter((a) => a.niveau === 'avertissement');
  // Délai de prévenance des temps partiels pour un planning déjà publié (§ 6.3)
  const c = ctx.contrat(data.date);
  const publie = s.version > 0;
  if (publie && c && ctx.contrats.find((x) => x.id === c.id)?.type_temps_partiel
    && data.date < addDays(today(), params.delai_prevenance_temps_partiel_jours)) {
    avertissements.push({ niveau: 'avertissement', code: 'PREVENANCE', date: data.date, message: `Temps partiel : modification à moins de ${params.delai_prevenance_temps_partiel_jours} jours (délai de prévenance)` });
  }
  if (avertissements.length && !motif) {
    throw Object.assign(new HttpError(409, avertissements.map((a) => a.message).join(' · ')), { code: 'MOTIF_REQUIS', details: avertissements });
  }

  const champs = { ...data, motif: avertissements.length ? motif : (motif || null), modifie_par: user.id };
  let id;
  if (existant) {
    const k = Object.keys(champs);
    db.prepare(`UPDATE creneaux SET ${k.map((x) => `${x} = ?`).join(', ')}, modifie_le = CURRENT_TIMESTAMP WHERE id = ?`).run(...k.map((x) => champs[x]), existant.id);
    id = existant.id;
  } else {
    const k = Object.keys(champs);
    id = Number(db.prepare(`INSERT INTO creneaux (${k.join(', ')}, cree_par) VALUES (${k.map(() => '?').join(', ')}, ?)`).run(...k.map((x) => champs[x]), user.id).lastInsertRowid);
  }
  apresModification(db, user, s);
  if (existant && existant.site_id !== data.site_id) apresModification(db, user, semaine(db, existant.site_id, debutSemaine(existant.date, 0)));
  return {
    creneau: db.prepare('SELECT * FROM creneaux WHERE id = ?').get(id),
    anomalies: apres.filter((a) => a.creneaux.includes(existant?.id ?? NOUVEAU)).map((a) => ({ ...a, creneaux: a.creneaux.map((x) => (x === NOUVEAU ? id : x)) })),
  };
}

export function supprimerCreneau(db, user, creneau) {
  const s = verifierModifiable(db, user, creneau.site_id, creneau.date);
  db.prepare('DELETE FROM creneaux WHERE id = ?').run(creneau.id);
  apresModification(db, user, s);
}

/** Salariés affichés dans le planning d'un site : rattachés ou autorisés, ou déjà affectés sur ce site. */
function salariesDuSite(db, siteId, debut, fin) {
  return db.prepare(`SELECT DISTINCT s.id FROM salaries s
    LEFT JOIN salaries_sites ss ON ss.salarie_id = s.id
    WHERE s.statut != 'sorti' AND (s.site_id = ? OR ss.site_id = ?
      OR s.id IN (SELECT salarie_id FROM creneaux WHERE site_id = ? AND date BETWEEN ? AND ?))`).all(siteId, siteId, siteId, debut, fin).map((r) => r.id);
}

export function previsionsSemaine(db, siteId, debut, cycleId = null) {
  const fin = addDays(debut, 6);
  const donneurs = db.prepare(`SELECT d.*, e.id AS entrepot_id FROM donneurs_ordre d JOIN entrepots e ON e.donneur_ordre_id = d.id
    WHERE e.site_id = ? AND d.actif = 1 ORDER BY d.nom`).all(siteId);
  return donneurs.map((d) => {
    const cycles = db.prepare('SELECT * FROM cycles WHERE entrepot_id = ? ORDER BY ordre, heure_debut').all(d.entrepot_id);
    const jours = {};
    for (let i = 0; i < 7; i++) {
      const date = addDays(debut, i);
      const filtre = cycleId ? ' AND cycle_id = ?' : '';
      const args = cycleId ? [d.id, siteId, date, Number(cycleId)] : [d.id, siteId, date];
      const p = db.prepare(`SELECT COALESCE(SUM(tournees), 0) t, SUM(colis) c, SUM(initiale) i, COUNT(*) n,
        GROUP_CONCAT(id) ids FROM previsions WHERE donneur_ordre_id = ? AND site_id = ? AND date = ?${filtre}`).get(...args);
      const internes = db.prepare(`SELECT COUNT(*) n FROM creneaux WHERE type = 'tournee' AND donneur_ordre_id = ? AND site_id = ? AND date = ?${filtre}`)
        .get(...args).n;
      // L'écart est global : tournées affectées en interne + tournées confiées aux sous-traitants (§ 6.2)
      const sousTraitees = db.prepare(`SELECT COUNT(*) n FROM st_tournees WHERE statut IN ('confiee', 'a_confirmer') AND donneur_ordre_id = ? AND site_id = ? AND date = ?${filtre}`)
        .get(...args).n;
      const affectees = internes + sousTraitees;
      const revisions = p.ids ? db.prepare(`SELECT COUNT(*) n FROM previsions_versions WHERE prevision_id IN (${p.ids}) AND ancienne IS NOT NULL`).get().n : 0;
      const ecart = affectees - p.t;
      const parCycle = Object.fromEntries(db.prepare('SELECT id, cycle_id, tournees, colis FROM previsions WHERE donneur_ordre_id = ? AND site_id = ? AND date = ?')
        .all(d.id, siteId, date).map((x) => [x.cycle_id, x]));
      jours[date] = {
        prevues: p.n ? p.t : null, initiales: p.n ? p.i : null, colis: p.c, affectees, internes, sous_traitees: sousTraitees, ecart: p.n ? ecart : null, revisee: revisions > 0,
        couleur: !p.n ? 'neutre' : ecart === 0 ? 'vert' : ecart < 0 ? 'rouge' : 'orange',
        prevision_ids: p.ids ? String(p.ids).split(',').map(Number) : [],
        par_cycle: parCycle,
      };
    }
    return { donneur_ordre_id: d.id, nom: d.nom, taux_max_sous_traitance: d.taux_max_sous_traitance, cycles, jours, fin };
  });
}

/** Vue complète de la semaine d'un site, pour l'écran de planning. */
export function vueSemaine(db, user, siteId, debutDemande, { cycleId = null, donneurId = null } = {}) {
  const params = lireParametres(db);
  const debut = debutSemaine(debutDemande, 0);
  const fin = addDays(debut, 6);
  const s = semaine(db, siteId, debut);
  const jours = Array.from({ length: 7 }, (_, i) => addDays(debut, i));
  const sites = Object.fromEntries(db.prepare('SELECT id, nom FROM sites').all().map((x) => [x.id, x.nom]));
  const lignes = [];
  let bloquants = 0;
  let avertissements = 0;
  const sousVolume = [];

  for (const id of salariesDuSite(db, siteId, debut, fin)) {
    const ctx = contexteSalarie(db, id, params);
    const { salarie, poste } = ctx;
    const creneaux = db.prepare('SELECT * FROM creneaux WHERE salarie_id = ? AND date BETWEEN ? AND ? ORDER BY date, heure_debut').all(id, debut, fin)
      .map((c) => ({ ...c, site_nom: sites[c.site_id], modifiable: c.site_id === Number(siteId) }));
    const anomalies = analyserSalarie(db, id, debut, fin, { params, ctx });
    const ici = new Set(creneaux.filter((c) => c.modifiable).map((c) => c.id));
    const pertinentes = anomalies.filter((a) => !a.creneaux.length || a.creneaux.some((x) => ici.has(x)));
    bloquants += pertinentes.filter((a) => a.niveau === 'bloquant').length;
    avertissements += pertinentes.filter((a) => a.niveau === 'avertissement').length;
    const statuts = Object.fromEntries(jours.map((d) => {
      const cf = ctx.conformite(d);
      return [d, { statut: cf.statut, tournees: cf.tournees_autorisees, jours_maintien: cf.maintien?.jours_restants ?? null }];
    }));
    const planifie = creneaux.reduce((t, c) => t + dureeTravail(c), 0);
    const cible = dureeContrat(ctx.contrat(debut) || ctx.contrat(fin));
    const bloqueSemaine = jours.every((d) => statuts[d].statut === 'bloque');
    if (cible && planifie < cible && !bloqueSemaine) sousVolume.push({ salarie_id: id, nom: `${salarie.prenom} ${salarie.nom}`, manque_h: Math.round((cible - planifie) / 6) / 10 });
    lignes.push({
      salarie: { id, nom: salarie.nom, prenom: salarie.prenom, matricule: salarie.matricule, poste: poste?.nom, site_id: salarie.site_id },
      bloc: poste?.fait_tournees ? 'chauffeurs' : 'hors_tournee',
      statuts,
      bloque_semaine: bloqueSemaine,
      creneaux: donneurId ? creneaux.filter((c) => !c.modifiable || c.type !== 'tournee' || c.donneur_ordre_id === Number(donneurId)) : creneaux,
      anomalies,
      heures: { planifiees: Math.round(planifie / 6) / 10, contrat: cible ? Math.round(cible / 6) / 10 : null },
    });
  }
  lignes.sort((a, b) => a.bloc.localeCompare(b.bloc) || a.salarie.nom.localeCompare(b.salarie.nom));

  const [jl, hl] = [params.publication_jour, params.publication_heure];
  const limite = `${addDays(debut, -7 + jl)}T${hl}`;
  const derniere = db.prepare('SELECT version, publie_le FROM publications WHERE semaine_id = ? ORDER BY version DESC LIMIT 1').get(s.id);
  return {
    site_id: Number(siteId),
    debut, fin, jours,
    semaine: { ...s, libelle_statut: STATUTS_SEMAINE[s.statut], derniere_publication: derniere || null, date_limite_publication: limite },
    historique: db.prepare('SELECT h.*, u.email FROM semaines_historique h LEFT JOIN utilisateurs u ON u.id = h.utilisateur_id WHERE semaine_id = ? ORDER BY h.id DESC LIMIT 20').all(s.id),
    previsions: previsionsSemaine(db, siteId, debut, cycleId).filter((p) => !donneurId || p.donneur_ordre_id === Number(donneurId)),
    lignes,
    resume: { bloquants, avertissements, sous_volume: sousVolume },
    droits: {
      preparer: surSite(user, 'preparer_planning', siteId),
      publier: surSite(user, 'publier_planning', siteId),
      modifiable: (surSite(user, 'preparer_planning', siteId) && s.statut !== 'soumis') || surSite(user, 'publier_planning', siteId),
    },
  };
}

export { TYPES_TRAVAIL };
