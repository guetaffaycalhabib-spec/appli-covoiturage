// Sous-traitance (CDC § 6.2 et 6.6) : éligibilité, plafond par donneur d'ordre, offres « premier qui accepte »,
// tournées confiées, affectation des chauffeurs du sous-traitant, verrouillage et demandes de modification.

import { randomBytes } from 'node:crypto';
import { chargerUtilisateur } from '../../core/auth.js';
import { tx } from '../../core/db.js';
import { HttpError } from '../../core/http.js';
import { addDays, debutSemaine, today } from '../../lib/dates.js';
import { lireParametres } from '../rh/parametres.js';
import { contratActif } from '../rh/conformite.js';
import { chargerContrats } from '../rh/depot.js';
import { cleAnomalie, dureeContrat, REFUS_IMMEDIAT } from '../planning/regles.js';
import { analyserSalarie, heuresPlanifiees, surSite } from '../planning/service.js';
import { DOCUMENTS_CHAUFFEUR_OBLIGATOIRES, DOCUMENTS_SOCIETE_OBLIGATOIRES, TYPES_DOCUMENT_ST } from './schema.js';

const ACTIVES = "('confiee', 'a_confirmer')";
const fmtD = (iso) => iso.split('-').reverse().join('/');
const maintenant = () => new Date();

// ------------------------------------------------------------------ Documents et éligibilité

function documentValide(docs, type, date) {
  return docs.some((d) => d.type === type && d.verifie_le && (!d.date_debut || d.date_debut <= date) && (!d.date_fin || d.date_fin >= date));
}

/** Le sous-traitant peut-il recevoir une tournée de ce donneur d'ordre, sur ce site, à cette date ? */
export function eligibilite(db, st, { donneur_ordre_id, site_id, date }) {
  const motifs = [];
  if (st.statut !== 'actif') motifs.push('Sous-traitant inactif');
  const docs = db.prepare('SELECT * FROM st_documents WHERE sous_traitant_id = ? AND chauffeur_id IS NULL').all(st.id);
  for (const type of DOCUMENTS_SOCIETE_OBLIGATOIRES) {
    if (!documentValide(docs, type, date)) motifs.push(`${TYPES_DOCUMENT_ST[type]} expirée, absente ou non vérifiée`);
  }
  const habilite = db.prepare('SELECT 1 FROM st_habilitations WHERE sous_traitant_id = ? AND donneur_ordre_id = ? AND site_id = ?')
    .get(st.id, donneur_ordre_id, site_id);
  if (!habilite) motifs.push("Non habilité pour ce donneur d'ordre et cette zone");
  return { eligible: motifs.length === 0, motifs, documents_expires: motifs.some((m) => /expirée/.test(m)) };
}

/** Un chauffeur du sous-traitant est affectable s'il est actif et a ses documents obligatoires vérifiés et valides. */
export function chauffeurAffectable(db, chauffeur, date) {
  if (!chauffeur?.actif) return { ok: false, motif: 'Chauffeur désactivé' };
  const docs = db.prepare('SELECT * FROM st_documents WHERE chauffeur_id = ?').all(chauffeur.id);
  for (const type of DOCUMENTS_CHAUFFEUR_OBLIGATOIRES) {
    if (!documentValide(docs, type, date)) return { ok: false, motif: `${TYPES_DOCUMENT_ST[type]} expiré, absent ou non vérifié` };
  }
  return { ok: true };
}

// ------------------------------------------------------------------ Plafond de sous-traitance (§ 6.2)

/** Part de sous-traitance d'un donneur d'ordre sur un entrepôt, pour la semaine de planning qui contient `date`. */
export function plafond(db, donneurId, siteId, date, params = lireParametres(db)) {
  const debut = debutSemaine(date, 0);
  const fin = addDays(debut, 6);
  const d = db.prepare('SELECT * FROM donneurs_ordre WHERE id = ?').get(donneurId);
  const taux = d?.taux_max_sous_traitance ?? 0;
  const prevues = db.prepare('SELECT COALESCE(SUM(tournees), 0) n FROM previsions WHERE donneur_ordre_id = ? AND site_id = ? AND date BETWEEN ? AND ?')
    .get(donneurId, siteId, debut, fin).n;
  const confiees = db.prepare(`SELECT COUNT(*) n FROM st_tournees WHERE donneur_ordre_id = ? AND site_id = ? AND date BETWEEN ? AND ? AND statut IN ${ACTIVES}`)
    .get(donneurId, siteId, debut, fin).n;
  const offres = db.prepare("SELECT COUNT(*) n FROM offres WHERE donneur_ordre_id = ? AND site_id = ? AND date BETWEEN ? AND ? AND statut = 'ouverte'")
    .get(donneurId, siteId, debut, fin).n;
  const max = Math.floor((taux * prevues) / 100 + 1e-9);
  const pct = prevues ? Math.round((confiees / prevues) * 1000) / 10 : 0;
  const parJour = {};
  for (let i = 0; i < 7; i++) {
    const j = addDays(debut, i);
    const p = db.prepare('SELECT COALESCE(SUM(tournees), 0) n FROM previsions WHERE donneur_ordre_id = ? AND site_id = ? AND date = ?').get(donneurId, siteId, j).n;
    const c = db.prepare(`SELECT COUNT(*) n FROM st_tournees WHERE donneur_ordre_id = ? AND site_id = ? AND date = ? AND statut IN ${ACTIVES}`).get(donneurId, siteId, j).n;
    parJour[j] = { prevues: p, confiees: c, pct: p ? Math.round((c / p) * 1000) / 10 : null };
  }
  const couleur = pct > taux ? 'rouge' : pct >= (taux * params.st_seuil_orange_pct_plafond) / 100 && confiees > 0 ? 'orange' : 'vert';
  return {
    donneur_ordre_id: donneurId, nom: d?.nom, taux, prevues, confiees, offres_ouvertes: offres, max,
    restantes: max - confiees - offres, pct, couleur, depasse: pct > taux, par_jour: parJour,
  };
}

function verifierPlafond(db, donneurId, siteId, date, ajout, { horsOffre = 0 } = {}) {
  const p = plafond(db, donneurId, siteId, date);
  const disponibles = p.restantes + horsOffre;
  if (ajout > disponibles) {
    throw Object.assign(new HttpError(409, `Plafond de sous-traitance de ${p.taux} % atteint pour ${p.nom} : `
      + `${Math.max(0, disponibles)} tournée(s) encore confiable(s) cette semaine (${p.confiees} sur ${p.prevues} prévues)`), { code: 'PLAFOND_SOUS_TRAITANCE' });
  }
  return p;
}

// ------------------------------------------------------------------ Priorité aux salariés (§ 6.7)

/** Salariés chauffeurs du site, sous leur volume, qui pourraient prendre ce créneau sans enfreindre une règle. */
export function salariesDisponibles(db, { site_id, date, heure_debut, heure_fin, donneur_ordre_id }) {
  const debut = debutSemaine(date, 0);
  const ids = db.prepare(`SELECT DISTINCT s.id, s.prenom, s.nom FROM salaries s JOIN postes p ON p.id = s.poste_id
    LEFT JOIN salaries_sites ss ON ss.salarie_id = s.id
    WHERE p.fait_tournees = 1 AND s.statut IN ('actif', 'essai') AND (s.site_id = ? OR ss.site_id = ?)`).all(site_id, site_id);
  const out = [];
  for (const s of ids) {
    const cible = dureeContrat(contratActif(chargerContrats(db, s.id), date));
    if (!cible) continue;
    const planifie = heuresPlanifiees(db, s.id, debut, addDays(debut, 6));
    if (planifie >= cible) continue;
    const essai = { id: -1, salarie_id: s.id, date, heure_debut, heure_fin, pause_min: 0, type: 'tournee', site_id, donneur_ordre_id };
    const avant = new Set(analyserSalarie(db, s.id, addDays(date, -7), addDays(date, 7)).map(cleAnomalie));
    const apres = analyserSalarie(db, s.id, addDays(date, -7), addDays(date, 7), { simuler: (cs) => [...cs, essai] });
    if (apres.some((a) => a.niveau === 'bloquant' && REFUS_IMMEDIAT.includes(a.code) && !avant.has(cleAnomalie(a)))) continue;
    out.push({ salarie_id: s.id, nom: `${s.prenom} ${s.nom}`, manque_h: Math.round((cible - planifie) / 6) / 10 });
  }
  return out.sort((a, b) => b.manque_h - a.manque_h);
}

function exigerMotifPriorite(db, creneau, motif) {
  if (motif) return;
  const dispo = salariesDisponibles(db, creneau);
  if (dispo.length) {
    throw Object.assign(new HttpError(409, `Salarié(s) disponible(s) sous leur volume : ${dispo.slice(0, 3).map((d) => `${d.nom} (${d.manque_h} h à compléter)`).join(', ')}. `
      + 'Confier la tournée à un sous-traitant demande un motif.'), { code: 'MOTIF_REQUIS', details: dispo });
  }
}

// ------------------------------------------------------------------ Verrouillage du planning du sous-traitant (§ 6.6)

/** Date et heure de verrouillage du planning des sous-traitants pour la semaine qui contient `date`. */
export function verrouillage(date, params) {
  const debut = debutSemaine(date, 0);
  const d = new Date(`${debut}T00:00:00`);
  d.setHours(d.getHours() - params.st_verrouillage_h_avant);
  return d;
}
export const estVerrouillee = (date, params, now = maintenant()) => now >= verrouillage(date, params);

// ------------------------------------------------------------------ Notifications

export function creerNotifieur(db, mailer) {
  return async function notifier({ cle, palier, email, role, sujet, texte, sms = false }) {
    if (!email) return;
    const ins = db.prepare(`INSERT OR IGNORE INTO alertes_envoyees (echeance_cle, palier, salarie_id, destinataire, role, canal, sujet, corps)
      VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`);
    const r = ins.run(cle, palier, email, role, 'email', sujet, texte);
    if (!r.changes) return;
    await mailer.envoyer({ a: email, sujet, texte });
    ins.run(cle, palier, email, role, 'notification', sujet, texte);
    if (sms) ins.run(cle, palier, email, role, 'sms', sujet, texte); // SMS mis en file pour le prestataire d'envoi
  };
}

function comptesDuSite(db, siteId, fonctions) {
  return db.prepare('SELECT id FROM utilisateurs WHERE actif = 1').all()
    .map(({ id }) => chargerUtilisateur(db, id))
    .filter((u) => u && fonctions.some((f) => surSite(u, f, siteId)));
}
const comptesDrhAdmin = (db) => db.prepare("SELECT email, profil_code FROM utilisateurs WHERE actif = 1 AND profil_code IN ('admin', 'drh')").all();
const nomDonneur = (db, id) => db.prepare('SELECT nom FROM donneurs_ordre WHERE id = ?').get(id)?.nom;
const nomSite = (db, id) => db.prepare('SELECT nom FROM sites WHERE id = ?').get(id)?.nom;

// ------------------------------------------------------------------ Offres « premier qui accepte » (§ 6.2)

const urlPublique = () => process.env.WINFLEET_URL || 'http://localhost:5173';

/**
 * Crée une offre par tournée et l'envoie aux sous-traitants éligibles.
 * Les sous-traitants « préférés » la reçoivent en premier ; les autres après le délai paramétré.
 */
export async function proposer(db, user, mailer, data) {
  const params = lireParametres(db);
  const notifier = creerNotifieur(db, mailer);
  const { donneur_ordre_id, site_id, date, nombre = 1, exclure = [] } = data;
  if (!surSite(user, 'sous_traitance', site_id) && user.id !== 0) throw new HttpError(403, 'Vous ne pouvez pas proposer de tournée sur ce site');
  verifierPlafond(db, donneur_ordre_id, site_id, date, nombre);
  const cycle = data.cycle_id ? db.prepare('SELECT * FROM cycles WHERE id = ?').get(data.cycle_id) : null;
  const heure = data.heure_prise_en_charge || cycle?.heure_debut;
  if (!heure) throw new HttpError(400, 'Heure de prise en charge obligatoire');
  if (data.origine !== 'relance_auto') {
    exigerMotifPriorite(db, { site_id, date, heure_debut: heure, heure_fin: cycle?.heure_fin || heure, donneur_ordre_id }, data.motif_priorite);
  }

  const tous = db.prepare('SELECT * FROM sous_traitants ORDER BY prefere DESC, raison_sociale').all().filter((s) => !exclure.includes(s.id));
  const eligibles = [];
  for (const st of tous) {
    const e = eligibilite(db, st, { donneur_ordre_id, site_id, date });
    if (e.eligible) eligibles.push(st);
    else if (e.documents_expires && st.statut === 'actif') {
      for (const u of comptesDrhAdmin(db)) {
        await notifier({
          cle: `st_docs:${st.id}:${today()}`, palier: 'documents', email: u.email, role: u.profil_code,
          sujet: `[WinFleet] ${st.raison_sociale} ne reçoit plus les offres`,
          texte: `${st.raison_sociale} n'a pas reçu une offre de tournée : ${e.motifs.join(' ; ')}.`,
        });
      }
    }
  }
  if (!eligibles.length) throw new HttpError(409, "Aucun sous-traitant éligible (documents à jour et habilité pour ce donneur d'ordre et cette zone)");
  const preferes = eligibles.some((s) => s.prefere);
  const expire = new Date(Date.now() + (data.delai_min || params.offre_delai_reponse_min) * 60000).toISOString();

  const ids = tx(db, () => Array.from({ length: nombre }, (_, i) => {
    const id = Number(db.prepare(`INSERT INTO offres (donneur_ordre_id, site_id, cycle_id, date, tournee, lieu, heure_prise_en_charge, colis, prix_propose,
      expire_le, motif_priorite, origine, relance_de, cree_par) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      donneur_ordre_id, site_id, data.cycle_id || 0, date, nombre > 1 && data.tournee ? `${data.tournee}-${i + 1}` : data.tournee || null,
      data.lieu || nomSite(db, site_id), heure, data.colis ?? null, data.prix, expire, data.motif_priorite || null,
      data.origine || 'dispatcher', data.relance_de || null, user.id || null,
    ).lastInsertRowid);
    for (const st of eligibles) {
      db.prepare('INSERT INTO offres_destinataires (offre_id, sous_traitant_id, jeton, vague) VALUES (?, ?, ?, ?)')
        .run(id, st.id, randomBytes(24).toString('base64url'), preferes && !st.prefere ? 2 : 1);
    }
    return id;
  }));
  for (const id of ids) await envoyerVague(db, mailer, id, 1);
  return ids.map((id) => lireOffre(db, id));
}

export async function envoyerVague(db, mailer, offreId, vague) {
  const notifier = creerNotifieur(db, mailer);
  const o = db.prepare('SELECT * FROM offres WHERE id = ?').get(offreId);
  const dests = db.prepare(`SELECT d.*, s.email, s.raison_sociale FROM offres_destinataires d JOIN sous_traitants s ON s.id = d.sous_traitant_id
    WHERE offre_id = ? AND vague = ? AND envoye_le IS NULL`).all(offreId, vague);
  for (const d of dests) {
    db.prepare('UPDATE offres_destinataires SET envoye_le = CURRENT_TIMESTAMP WHERE offre_id = ? AND sous_traitant_id = ?').run(offreId, d.sous_traitant_id);
    await notifier({
      cle: `offre:${offreId}`, palier: 'envoi', email: d.email, role: 'sous_traitant', sms: true,
      sujet: `[WinFleet] Tournée proposée — ${nomDonneur(db, o.donneur_ordre_id)}, ${fmtD(o.date)} à ${o.heure_prise_en_charge}`,
      texte: `Bonjour,\n\nUne tournée vous est proposée :\n  Donneur d'ordre : ${nomDonneur(db, o.donneur_ordre_id)}\n  Date : ${fmtD(o.date)}\n`
        + `  Prise en charge : ${o.lieu} à ${o.heure_prise_en_charge}\n${o.colis ? `  Colis prévus : ${o.colis}\n` : ''}  Prix proposé : ${o.prix_propose} € HT\n\n`
        + `La tournée est attribuée au premier qui accepte. Répondre avant ${new Date(o.expire_le).toLocaleString('fr-FR')} :\n${urlPublique()}/offre/${d.jeton}`,
    });
  }
  return dests.length;
}

export function lireOffre(db, id) {
  const o = db.prepare('SELECT * FROM offres WHERE id = ?').get(id);
  if (!o) return null;
  o.destinataires = db.prepare(`SELECT d.sous_traitant_id, d.vague, d.envoye_le, d.reponse, d.repondu_le, s.raison_sociale
    FROM offres_destinataires d JOIN sous_traitants s ON s.id = d.sous_traitant_id WHERE offre_id = ? ORDER BY d.vague, s.raison_sociale`).all(id);
  o.gagnant = o.gagnant_id ? db.prepare('SELECT raison_sociale FROM sous_traitants WHERE id = ?').get(o.gagnant_id)?.raison_sociale : null;
  o.donneur = nomDonneur(db, o.donneur_ordre_id);
  return o;
}

/** Vue publique d'une offre à partir du lien sécurisé reçu par le sous-traitant. */
export function offreParJeton(db, jeton) {
  const d = db.prepare('SELECT * FROM offres_destinataires WHERE jeton = ?').get(String(jeton || ''));
  if (!d || !d.envoye_le) throw new HttpError(404, 'Offre introuvable');
  const o = lireOffre(db, d.offre_id);
  const expiree = o.statut === 'ouverte' && new Date(o.expire_le) < maintenant();
  return {
    offre: {
      donneur: o.donneur, site: nomSite(db, o.site_id), date: o.date, tournee: o.tournee, lieu: o.lieu, heure_prise_en_charge: o.heure_prise_en_charge,
      colis: o.colis, prix_propose: o.prix_propose, expire_le: o.expire_le,
      statut: expiree ? 'expiree' : o.statut,
    },
    destinataire: { sous_traitant_id: d.sous_traitant_id, reponse: d.reponse, gagnant: o.gagnant_id === d.sous_traitant_id },
    dest: d,
    o,
  };
}

/** « J'accepte » : le premier enregistré par le serveur gagne (mise à jour conditionnelle atomique). */
export async function repondreOffre(db, mailer, jeton, accepte) {
  const notifier = creerNotifieur(db, mailer);
  const { dest, o } = offreParJeton(db, jeton);
  if (dest.reponse) throw new HttpError(409, dest.reponse === 'accepte' && o.gagnant_id === dest.sous_traitant_id ? 'Vous avez déjà accepté cette tournée' : 'Vous avez déjà répondu');
  if (!accepte) {
    db.prepare("UPDATE offres_destinataires SET reponse = 'refuse', repondu_le = CURRENT_TIMESTAMP WHERE jeton = ?").run(jeton);
    return { statut: 'refusee' };
  }
  if (o.statut !== 'ouverte') throw new HttpError(409, o.statut === 'attribuee' ? 'Tournée déjà attribuée' : 'Offre close');
  if (new Date(o.expire_le) < maintenant()) throw new HttpError(409, 'Délai de réponse dépassé');
  const st = db.prepare('SELECT * FROM sous_traitants WHERE id = ?').get(dest.sous_traitant_id);
  const e = eligibilite(db, st, o);
  if (!e.eligible) throw new HttpError(409, `Vous ne pouvez plus accepter cette tournée : ${e.motifs.join(' ; ')}`);
  const params = lireParametres(db);

  const gagne = tx(db, () => {
    const r = db.prepare("UPDATE offres SET statut = 'attribuee', gagnant_id = ?, accepte_le = CURRENT_TIMESTAMP, prix_final = prix_propose WHERE id = ? AND statut = 'ouverte'")
      .run(st.id, o.id);
    if (!r.changes) return false;
    // L'offre ouverte était déjà comptée dans le plafond : elle devient une tournée confiée
    verifierPlafond(db, o.donneur_ordre_id, o.site_id, o.date, 1, { horsOffre: 0 });
    db.prepare("UPDATE offres_destinataires SET reponse = 'accepte', repondu_le = CURRENT_TIMESTAMP WHERE jeton = ?").run(jeton);
    db.prepare(`INSERT INTO st_tournees (sous_traitant_id, donneur_ordre_id, site_id, cycle_id, date, tournee, heure_debut, prix, origine, offre_id, apres_verrouillage, cree_par)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'offre', ?, ?, NULL)`).run(st.id, o.donneur_ordre_id, o.site_id, o.cycle_id, o.date, o.tournee,
      o.heure_prise_en_charge, o.prix_propose, o.id, estVerrouillee(o.date, params) ? 1 : 0);
    return true;
  });
  if (!gagne) throw new HttpError(409, 'Tournée déjà attribuée');

  await notifier({
    cle: `offre:${o.id}`, palier: 'attribution', email: st.email, role: 'sous_traitant',
    sujet: `[WinFleet] Tournée attribuée — ${o.donneur}, ${fmtD(o.date)}`,
    texte: `Vous avez obtenu la tournée ${o.tournee || ''} du ${fmtD(o.date)} (${o.donneur}).\nPrise en charge : ${o.lieu} à ${o.heure_prise_en_charge}.\n`
      + `Prix : ${o.prix_propose} € HT.\nAffectez un chauffeur depuis votre espace WinFleet.`,
  });
  for (const d of o.destinataires.filter((x) => x.sous_traitant_id !== st.id && x.envoye_le)) {
    const s = db.prepare('SELECT email FROM sous_traitants WHERE id = ?').get(d.sous_traitant_id);
    await notifier({
      cle: `offre:${o.id}`, palier: 'close', email: s.email, role: 'sous_traitant',
      sujet: `[WinFleet] Offre close — ${o.donneur}, ${fmtD(o.date)}`, texte: 'La tournée qui vous a été proposée a été attribuée. Merci de votre réponse.',
    });
  }
  return { statut: 'attribuee' };
}

/** Tâche périodique : seconde vague d'envoi, offres expirées, confirmations non reçues, rappels et verrouillage. */
export async function tacheSousTraitance(db, mailer, now = maintenant()) {
  const params = lireParametres(db);
  const notifier = creerNotifieur(db, mailer);

  for (const o of db.prepare("SELECT * FROM offres WHERE statut = 'ouverte'").all()) {
    if (new Date(o.expire_le) < now) {
      db.prepare("UPDATE offres SET statut = 'expiree' WHERE id = ?").run(o.id);
      for (const u of comptesDuSite(db, o.site_id, ['sous_traitance', 'publier_planning'])) {
        await notifier({
          cle: `offre:${o.id}`, palier: 'expiree', email: u.email, role: 'planification',
          sujet: `[WinFleet] Aucun sous-traitant pour la tournée du ${fmtD(o.date)}`,
          texte: `L'offre ${o.tournee || ''} (${nomDonneur(db, o.donneur_ordre_id)}, ${fmtD(o.date)}) n'a été acceptée par personne. Vous pouvez la relancer, modifier le prix ou la couvrir en interne.`,
        });
      }
    } else if (now - new Date(`${o.cree_le.replace(' ', 'T')}Z`) >= params.offre_vague_preferes_min * 60000) {
      await envoyerVague(db, mailer, o.id, 2);
    }
  }

  // Hausse non confirmée dans le délai : proposée aux autres sous-traitants
  for (const t of db.prepare("SELECT * FROM st_tournees WHERE statut = 'a_confirmer' AND reponse_avant < ?").all(now.toISOString())) {
    await refuserConfiee(db, mailer, t, 'sans_reponse');
  }

  // Rappels avant verrouillage et alerte au verrouillage
  const semaines = db.prepare(`SELECT DISTINCT sous_traitant_id, site_id, date FROM st_tournees WHERE statut = 'confiee' AND chauffeur_id IS NULL AND date >= ?`).all(today());
  const vues = new Set();
  for (const { sous_traitant_id, site_id, date } of semaines) {
    const debut = debutSemaine(date, 0);
    const cle = `${sous_traitant_id}:${site_id}:${debut}`;
    if (vues.has(cle)) continue;
    vues.add(cle);
    const verrou = verrouillage(date, params);
    const st = db.prepare('SELECT * FROM sous_traitants WHERE id = ?').get(sous_traitant_id);
    const manquantes = db.prepare(`SELECT COUNT(*) n FROM st_tournees WHERE sous_traitant_id = ? AND site_id = ? AND date BETWEEN ? AND ?
      AND statut = 'confiee' AND chauffeur_id IS NULL AND apres_verrouillage = 0`).get(sous_traitant_id, site_id, debut, addDays(debut, 6)).n;
    if (!manquantes) continue;
    const heures = (verrou - now) / 3600000;
    if (heures > 0) {
      for (const h of params.st_rappels_h_avant_verrouillage) {
        if (heures <= h) {
          await notifier({
            cle: `st_rappel:${cle}`, palier: `H-${h}`, email: st.email, role: 'sous_traitant',
            sujet: `[WinFleet] ${manquantes} tournée(s) sans chauffeur — verrouillage le ${verrou.toLocaleString('fr-FR')}`,
            texte: `Votre planning de la semaine du ${fmtD(debut)} (${nomSite(db, site_id)}) sera verrouillé le ${verrou.toLocaleString('fr-FR')}. `
              + `${manquantes} tournée(s) confiée(s) n'ont pas encore de chauffeur.`,
          });
          break;
        }
      }
    } else {
      for (const u of comptesDuSite(db, site_id, ['sous_traitance', 'publier_planning'])) {
        await notifier({
          cle: `st_verrou:${cle}`, palier: 'verrouillage', email: u.email, role: 'planification',
          sujet: `[WinFleet] ${st.raison_sociale} : ${manquantes} tournée(s) sans chauffeur au verrouillage`,
          texte: `Au verrouillage du planning de la semaine du ${fmtD(debut)}, ${st.raison_sociale} n'a pas affecté de chauffeur à ${manquantes} tournée(s) `
            + `sur ${nomSite(db, site_id)}. Reprenez-les en interne ou proposez-les à un autre sous-traitant.`,
        });
      }
    }
  }
  return true;
}

// ------------------------------------------------------------------ Répartition saisie par le dispatcher

/** Fixe le nombre de tournées confiées à un sous-traitant pour un jour (hausse : à confirmer par le sous-traitant). */
export async function repartir(db, user, mailer, { sous_traitant_id, donneur_ordre_id, site_id, cycle_id = 0, date, nombre, motif_priorite, motif_prevenance }) {
  const params = lireParametres(db);
  const notifier = creerNotifieur(db, mailer);
  if (!surSite(user, 'sous_traitance', site_id)) throw new HttpError(403, 'Vous ne pouvez pas confier de tournées sur ce site');
  const st = db.prepare('SELECT * FROM sous_traitants WHERE id = ?').get(sous_traitant_id);
  if (!st) throw new HttpError(404, 'Sous-traitant introuvable');
  const actuelles = db.prepare(`SELECT * FROM st_tournees WHERE sous_traitant_id = ? AND donneur_ordre_id = ? AND site_id = ? AND cycle_id = ? AND date = ?
    AND statut IN ${ACTIVES} ORDER BY (chauffeur_id IS NOT NULL), id DESC`).all(sous_traitant_id, donneur_ordre_id, site_id, cycle_id, date);
  const n = actuelles.length;
  if (nombre === n) return { nombre };
  const cycle = cycle_id ? db.prepare('SELECT * FROM cycles WHERE id = ?').get(cycle_id) : null;
  const verrou = estVerrouillee(date, params);

  if (nombre > n) {
    const e = eligibilite(db, st, { donneur_ordre_id, site_id, date });
    if (!e.eligible) throw new HttpError(409, `${st.raison_sociale} ne peut pas recevoir de tournée : ${e.motifs.join(' ; ')}`);
    verifierPlafond(db, donneur_ordre_id, site_id, date, nombre - n);
    exigerMotifPriorite(db, { site_id, date, heure_debut: cycle?.heure_debut || '06:00', heure_fin: cycle?.heure_fin || '13:00', donneur_ordre_id }, motif_priorite);
    const avant = new Date(Date.now() + params.st_delai_reponse_hausse_min * 60000).toISOString();
    tx(db, () => {
      for (let i = n; i < nombre; i++) {
        db.prepare(`INSERT INTO st_tournees (sous_traitant_id, donneur_ordre_id, site_id, cycle_id, date, heure_debut, origine, statut, reponse_avant,
          apres_verrouillage, motif_priorite, cree_par) VALUES (?, ?, ?, ?, ?, ?, 'repartition', 'a_confirmer', ?, ?, ?, ?)`)
          .run(sous_traitant_id, donneur_ordre_id, site_id, cycle_id, date, cycle?.heure_debut || null, avant, verrou ? 1 : 0, motif_priorite || null, user.id);
      }
    });
  } else {
    // Baisse : délai minimal de prévenance du contrat du sous-traitant
    const debutTournee = new Date(`${date}T${cycle?.heure_debut || '00:00'}:00`);
    if ((debutTournee - Date.now()) / 3600000 < st.delai_prevenance_baisse_h && !motif_prevenance) {
      throw Object.assign(new HttpError(409, `Baisse à moins de ${st.delai_prevenance_baisse_h} h : délai de prévenance du contrat de ${st.raison_sociale}. Indiquez un motif.`),
        { code: 'MOTIF_REQUIS' });
    }
    const retirer = actuelles.slice(0, n - nombre);
    tx(db, () => {
      for (const t of retirer) {
        db.prepare("UPDATE st_tournees SET statut = 'annulee', annulee_le = CURRENT_TIMESTAMP, annulee_par = 'baisse' WHERE id = ?").run(t.id);
      }
    });
  }
  const rev = Number(db.prepare(`INSERT INTO st_revisions (sous_traitant_id, donneur_ordre_id, site_id, cycle_id, date, ancienne, nouvelle, utilisateur_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(sous_traitant_id, donneur_ordre_id, site_id, cycle_id, date, n, nombre, user.id).lastInsertRowid);
  await notifier({
    cle: `st_rev:${rev}`, palier: nombre > n ? 'hausse' : 'baisse', email: st.email, role: 'sous_traitant',
    sujet: `[WinFleet] ${nombre > n ? 'Tournées supplémentaires à confirmer' : 'Tournées retirées'} — ${nomDonneur(db, donneur_ordre_id)}, ${fmtD(date)}`,
    texte: nombre > n
      ? `${nombre - n} tournée(s) supplémentaire(s) vous sont confiées le ${fmtD(date)} (${nomSite(db, site_id)}). Acceptez ou refusez dans votre espace avant ${params.st_delai_reponse_hausse_min} min.`
      : `${n - nombre} tournée(s) vous sont retirées le ${fmtD(date)} (${nomSite(db, site_id)}). ${verrou ? '' : 'Retirez les chauffeurs en trop de votre planning.'}`,
  });
  return { nombre, revision_id: rev };
}

/** Refus (ou absence de réponse) d'une hausse : la tournée est proposée aux autres sous-traitants. */
export async function refuserConfiee(db, mailer, t, raison = 'refus') {
  db.prepare("UPDATE st_tournees SET statut = 'annulee', annulee_le = CURRENT_TIMESTAMP, annulee_par = ? WHERE id = ?").run(raison, t.id);
  db.prepare("UPDATE st_revisions SET reponse = ?, repondu_le = CURRENT_TIMESTAMP WHERE sous_traitant_id = ? AND date = ? AND reponse IS NULL AND nouvelle > ancienne")
    .run(raison, t.sous_traitant_id, t.date);
  try {
    await proposer(db, { id: 0 }, mailer, {
      donneur_ordre_id: t.donneur_ordre_id, site_id: t.site_id, cycle_id: t.cycle_id, date: t.date, heure_prise_en_charge: t.heure_debut || '06:00',
      prix: t.prix || 0, origine: 'relance_auto', exclure: [t.sous_traitant_id],
    });
  } catch {
    // Aucun autre sous-traitant éligible ou plafond atteint : l'écart reste visible au planning
  }
}

export const STATUTS_ACTIFS = ACTIVES;
export { verifierPlafond };
