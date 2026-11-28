// Moteur de conformité : calcule si un salarié peut travailler à une date donnée (CDC § 3, 4 et 7.1).
// Fonctions pures, sans accès à la base : faciles à tester et à appeler depuis le planning (lot 2).

import { addDays, addMonths, diffDays } from '../../lib/dates.js';

export const TYPES_DOCUMENT = {
  titre_sejour: 'Titre de séjour',
  recepisse: 'Récépissé de demande de renouvellement',
  apt: 'Autorisation provisoire de travail (APT)',
  piece_identite: "Pièce d'identité",
  visite_medicale: 'Visite médicale',
  permis: 'Permis de conduire',
  fimo: 'FIMO',
  fco: 'FCO',
  carte_conducteur: 'Carte conducteur',
  autre: 'Autre document',
};

export const TYPES_TITRE = {
  cst: 'Carte de séjour temporaire',
  pluriannuelle: 'Carte de séjour pluriannuelle',
  resident: 'Carte de résident',
  cra: 'Certificat de résidence algérien',
  vls_ts: 'VLS-TS',
  recepisse: 'Récépissé',
};

const fmtH = (h) => `${String(Math.round(h * 10) / 10).replace('.', ',')} h`;
const fmtD = (iso) => iso.split('-').reverse().join('/');

const estValide = (d, date) => (!d.date_debut || d.date_debut <= date) && (!d.date_fin || d.date_fin >= date);
const dernier = (docs) => [...docs].sort((a, b) => (b.date_fin || '9999').localeCompare(a.date_fin || '9999'))[0];

/** Le titre ouvre-t-il droit au maintien de 3 mois après expiration (§ 4.2, 2e ligne) ? */
function maintienDeDroit(titre) {
  return titre.titre_type === 'resident'
    || (titre.titre_type === 'pluriannuelle' && Number(titre.titre_duree_ans) === 4)
    || Boolean(titre.convention_plus_un_an);
}

export function contratActif(contrats, date) {
  return contrats.find((c) => c.date_debut <= date && (!c.date_fin || c.date_fin >= date)) || null;
}

export function aptRequise(salarie, params) {
  return Boolean(salarie.apt_requise)
    || (Boolean(salarie.etudiant) && params.nationalites_apt_etudiant.includes(salarie.nationalite));
}

export function soumisTitre(salarie, params) {
  return !params.pays_sans_titre.includes(salarie.nationalite);
}

/** Période de décompte du plafond étudiant : 12 mois glissants depuis le début du titre (paramètre, § 4.3). */
export function periodeEtudiant(titre, date) {
  let debut = titre?.date_debut;
  if (!debut || debut > date) return { debut: addDays(addMonths(date, -12), 1), fin: date };
  while (addMonths(debut, 12) <= date) debut = addMonths(debut, 12);
  return { debut, fin: addDays(addMonths(debut, 12), -1) };
}

/**
 * Évalue la conformité d'un salarié à une date.
 * @param {object} p
 * @param {object} p.salarie   fiche salarié
 * @param {object} p.poste     poste du salarié ({ fait_tournees })
 * @param {Array}  p.contrats  contrats du salarié
 * @param {Array}  p.documents documents du salarié (vérifiés ou non)
 * @param {object} p.params    paramètres (voir parametres.js)
 * @param {string} p.date      date ISO
 * @param {Function} [p.heures] (debut, fin) => heures planifiées + pointées sur la période (lot 2/3)
 */
export function evaluerConformite({ salarie, poste, contrats, documents, params, date, heures = () => 0 }) {
  const motifs = [];
  const limites = [];
  const limitesTournees = [];
  const bloque = (code, message) => motifs.push({ code, gravite: 'blocage', message });
  const alerte = (code, message) => motifs.push({ code, gravite: 'alerte', message });
  const verifies = documents.filter((d) => d.verifie_le);
  const parType = (types, liste = verifies) => liste.filter((d) => types.includes(d.type));
  let maintien = null;

  // 1. Statut administratif du salarié
  if (salarie.statut === 'suspendu') bloque('SUSPENDU', 'Salarié suspendu');
  if (salarie.statut === 'sorti') bloque('SORTI', 'Salarié sorti des effectifs');

  // 2. Contrat en cours (§ 3 : plus planifiable après la date de fin)
  const contrat = contratActif(contrats, date);
  if (!contrat) {
    const futur = contrats.filter((c) => c.date_debut > date).sort((a, b) => a.date_debut.localeCompare(b.date_debut))[0];
    const passe = dernier(contrats.filter((c) => c.date_fin && c.date_fin < date));
    if (futur) bloque('HORS_CONTRAT', `Hors contrat : le contrat commence le ${fmtD(futur.date_debut)}`);
    else if (passe) bloque('HORS_CONTRAT', `Hors contrat : contrat terminé le ${fmtD(passe.date_fin)}`);
    else bloque('SANS_CONTRAT', 'Aucun contrat enregistré');
  } else if (contrat.date_fin) {
    limites.push(contrat.date_fin);
  }

  // 3. Titre de séjour (§ 4.2)
  if (soumisTitre(salarie, params)) {
    const sejour = parType(['titre_sejour', 'recepisse']);
    const valide = dernier(sejour.filter((d) => estValide(d, date)));
    if (valide) {
      if (valide.date_fin) limites.push(valide.date_fin);
    } else {
      const nonVerifie = parType(['titre_sejour', 'recepisse'], documents).find((d) => !d.verifie_le && estValide(d, date));
      if (nonVerifie) alerte('NON_VERIFIE', 'Un titre saisi attend la vérification de la DRH : il ne lève pas le blocage');
      const titre = dernier(parType(['titre_sejour']).filter((d) => d.date_fin && d.date_fin < date));
      if (!titre) {
        bloque('SANS_TITRE', 'Aucun titre de séjour vérifié par la DRH');
      } else {
        const depot = titre.renouvellement_depose_le;
        const departement = params.departements_maintien_pluriannuelle.includes(salarie.departement);
        const eligible = depot && (maintienDeDroit(titre)
          || (titre.titre_type === 'pluriannuelle' && depot <= titre.date_fin && departement));
        if (eligible) {
          const fin = addMonths(titre.date_fin, params.maintien_droits_mois);
          if (date <= fin) {
            maintien = { titre_expire_le: titre.date_fin, jusqu_au: fin, jours_restants: diffDays(date, fin) };
            limites.push(fin);
          } else {
            bloque('FIN_MAINTIEN', `Maintien des droits terminé le ${fmtD(fin)} (titre expiré le ${fmtD(titre.date_fin)})`);
          }
        } else if (depot && titre.titre_type === 'pluriannuelle') {
          bloque('TITRE_EXPIRE', `Carte pluriannuelle expirée le ${fmtD(titre.date_fin)} : maintien des droits non applicable`);
        } else {
          bloque('TITRE_EXPIRE', `Titre de séjour expiré le ${fmtD(titre.date_fin)} sans demande de renouvellement`);
        }
      }
    }
    if (!salarie.verif_prefecture_demande_le) {
      alerte('VERIF_PREFECTURE', "Vérification du titre auprès de la préfecture non enregistrée");
    }
  }

  // 4. Autorisation provisoire de travail
  const aptValide = dernier(parType(['apt']).filter((d) => estValide(d, date)));
  if (aptRequise(salarie, params)) {
    if (aptValide) {
      if (aptValide.date_fin) limites.push(aptValide.date_fin);
    } else {
      const expiree = dernier(parType(['apt']).filter((d) => d.date_fin && d.date_fin < date));
      bloque('APT', expiree ? `APT expirée le ${fmtD(expiree.date_fin)}` : 'APT exigée et absente (ou non vérifiée)');
    }
  }

  // 5. Plafond d'heures des étudiants étrangers (§ 4.3)
  let plafond = null;
  if (salarie.etudiant && soumisTitre(salarie, params)) {
    const opco = contrat?.type_code === 'APPRENTISSAGE' && contrat.details?.valide_opco;
    if (opco) {
      alerte('ETUDIANT_APPRENTI', "Apprentissage validé par l'OPCO ou la DREETS : pas de plafond étudiant");
    } else {
      const mois = Math.min(12, Number(salarie.duree_etudes_mois) || 12);
      let plafondH = (params.etudiant_plafond_annuel_h * mois) / 12;
      if (params.nationalites_apt_etudiant.includes(salarie.nationalite)) {
        plafondH = params.etudiant_algerien_part_duree_reference * params.duree_annuelle_reference_branche_h;
        if (aptValide?.apt_volume_heures != null) plafondH = Math.min(plafondH, Number(aptValide.apt_volume_heures));
      }
      const titreRef = dernier(parType(['titre_sejour']).filter((d) => d.date_debut && d.date_debut <= date));
      const periode = periodeEtudiant(titreRef, date);
      const utilise = Number(heures(periode.debut, periode.fin) || 0) + Number(salarie.heures_autres_employeurs || 0);
      const pct = plafondH > 0 ? (utilise / plafondH) * 100 : 100;
      const s = params.etudiant_seuils_pct;
      const niveau = pct >= s.blocage ? 'bloque' : pct >= s.rouge ? 'rouge' : pct >= s.orange ? 'orange' : 'ok';
      plafond = {
        plafond_h: Math.round(plafondH * 10) / 10,
        utilise_h: Math.round(utilise * 10) / 10,
        restant_h: Math.max(0, Math.round((plafondH - utilise) * 10) / 10),
        pct: Math.round(pct * 10) / 10,
        niveau,
        periode,
      };
      if (niveau === 'bloque') bloque('PLAFOND_ETUDIANT', `Plafond étudiant atteint (${fmtH(utilise)} / ${fmtH(plafondH)})`);
      else if (niveau !== 'ok') alerte('PLAFOND_ETUDIANT', `Plafond étudiant à ${plafond.pct} % (${fmtH(plafond.restant_h)} restantes)`);
    }
  }

  // 6. Documents de conduite : bloquent seulement les tournées (§ 3)
  if (poste?.fait_tournees) {
    const exiger = (types, code, libelle) => {
      const ok = dernier(parType(types).filter((d) => estValide(d, date)));
      if (ok) {
        if (ok.date_fin) limitesTournees.push(ok.date_fin);
      } else {
        motifs.push({ code, gravite: 'blocage_tournees', message: `${libelle} expiré(e), absent(e) ou non vérifié(e) : tournées bloquées` });
      }
    };
    exiger(['permis'], 'PERMIS', 'Permis de conduire');
    if (salarie.soumis_fimo_fco) exiger(['fimo', 'fco'], 'FIMO_FCO', 'FIMO / FCO');
    if (salarie.soumis_carte_conducteur) exiger(['carte_conducteur'], 'CARTE_CONDUCTEUR', 'Carte conducteur');
  }

  // 7. Alertes sans blocage
  const visite = dernier(parType(['visite_medicale']));
  if (!visite) alerte('VISITE', 'Aucune visite médicale enregistrée');
  else if (visite.date_fin && visite.date_fin < date) alerte('VISITE', `Visite médicale à refaire depuis le ${fmtD(visite.date_fin)}`);
  if (contrat?.fin_periode_essai && contrat.fin_periode_essai >= date) {
    alerte('ESSAI', `Période d'essai jusqu'au ${fmtD(contrat.fin_periode_essai)}`);
  }

  const bloqueTotal = motifs.some((m) => m.gravite === 'blocage');
  const statut = bloqueTotal ? 'bloque' : maintien ? 'maintien_droits' : 'autorise';
  const min = (l) => (l.length ? [...l].sort()[0] : null);
  return {
    date,
    statut,
    planifiable: !bloqueTotal,
    tournees_autorisees: !bloqueTotal && !motifs.some((m) => m.gravite === 'blocage_tournees'),
    date_limite: bloqueTotal ? null : min(limites),
    date_limite_tournees: min([...limites, ...limitesTournees]),
    maintien,
    plafond_etudiant: plafond,
    contrat_actif: contrat ? { id: contrat.id, type_code: contrat.type_code, date_debut: contrat.date_debut, date_fin: contrat.date_fin } : null,
    motifs,
  };
}

/**
 * Contrôle d'une affectation demandée par le planning (lot 2).
 * @param {object} conformite résultat de evaluerConformite pour le jour du créneau
 * @param {{ duree_h: number, tournee?: boolean }} creneau
 */
export function controlerAffectation(conformite, { duree_h, tournee = false }) {
  const refus = conformite.motifs
    .filter((m) => m.gravite === 'blocage' || (tournee && m.gravite === 'blocage_tournees'))
    .map((m) => m.message);
  const p = conformite.plafond_etudiant;
  if (p && !refus.length && p.utilise_h + duree_h > p.plafond_h) {
    refus.push(`Plafond étudiant : ${fmtH(p.restant_h)} restantes, ${tournee ? 'tournée' : 'créneau'} de ${fmtH(duree_h)} impossible`);
  }
  return { autorise: refus.length === 0, motifs: refus };
}
