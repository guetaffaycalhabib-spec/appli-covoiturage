// Droits d'accès par fonction et par périmètre (CDC § 2).
// Un droit = { niveau: 'lecture' | 'ecriture', perimetre: 'soi' | 'equipe' | 'site' | 'tous' }.

const E = (perimetre) => ({ niveau: 'ecriture', perimetre });
const L = (perimetre) => ({ niveau: 'lecture', perimetre });

const COMMUN = { voir_soi: E('soi'), demande_absence: E('soi') };

export const FONCTIONS = {
  voir_soi: 'Voir son planning, ses heures, ses documents',
  demande_absence: "Saisir une demande d'absence",
  voir_salaries: 'Voir la liste des salariés et leur statut autorisé / bloqué',
  preparer_planning: 'Préparer le planning',
  publier_planning: 'Valider et publier le planning',
  debloquer_tournee: 'Débloquer un démarrage de tournée',
  valider_absence: 'Valider une absence',
  dossiers: 'Gérer contrats et titres de séjour',
  declarer_incident: 'Déclarer un incident',
  voir_classement: 'Voir le classement des chauffeurs',
  exporter_paie: 'Exporter la paie',
  parametrer: 'Paramétrer règles, seuils et droits',
  sous_traitance: 'Gérer les sous-traitants et leur confier des tournées',
};

export const PROFILS_DEFAUT = {
  salarie: { nom: 'Salarié', droits: { ...COMMUN, declarer_incident: E('soi'), voir_classement: L('soi') } },
  chef_equipe: {
    nom: "Chef d'équipe",
    droits: { ...COMMUN, voir_salaries: L('equipe'), valider_absence: E('equipe'), declarer_incident: E('equipe'), voir_classement: L('site') },
  },
  chef_parc: {
    nom: 'Chef de parc',
    droits: { ...COMMUN, voir_salaries: L('site'), declarer_incident: E('site'), voir_classement: L('site') },
  },
  dispatcher: {
    nom: 'Dispatcher',
    droits: {
      ...COMMUN, voir_salaries: L('site'), preparer_planning: E('site'), debloquer_tournee: E('site'),
      declarer_incident: E('site'), voir_classement: L('site'), sous_traitance: E('site'),
    },
  },
  manager: {
    nom: 'Manager',
    droits: {
      ...COMMUN, voir_salaries: L('site'), preparer_planning: E('site'), publier_planning: E('site'),
      debloquer_tournee: E('site'), valider_absence: E('site'), dossiers: L('site'),
      declarer_incident: E('site'), voir_classement: L('site'), sous_traitance: E('site'),
    },
  },
  drh: {
    nom: 'DRH',
    droits: {
      ...COMMUN, voir_salaries: L('tous'), valider_absence: E('tous'), dossiers: E('tous'),
      voir_classement: L('tous'), exporter_paie: E('tous'), voir_nir: L('tous'), documents_identite: E('tous'),
      sous_traitance: L('tous'),
    },
  },
  // Accès externe (§ 2) : limité à sa propre session, sans aucun droit sur les salariés
  sous_traitant: { nom: 'Sous-traitant', droits: { espace_sous_traitant: E('soi') } },
  admin: {
    nom: 'Administrateur',
    droits: Object.fromEntries([...Object.keys(FONCTIONS), 'documents_identite'].map((f) => [f, E('tous')])),
  },
};

// Profils qui doivent utiliser la double authentification (CDC § 14.3)
export const PROFILS_MFA = ['drh', 'admin'];

// Types de documents d'identité et de séjour : visibles par la DRH, l'administrateur et le salarié seulement
export const DOCUMENTS_IDENTITE = ['titre_sejour', 'apt', 'recepisse', 'piece_identite'];


/** Droit effectif d'un utilisateur pour une fonction (profil + droits spécifiques à la personne). */
export function droit(user, fonction) {
  return user.droits_specifiques?.[fonction] ?? user.droits?.[fonction] ?? null;
}

export function peut(user, fonction, niveau = 'lecture') {
  const d = droit(user, fonction);
  if (!d) return false;
  return niveau === 'lecture' || d.niveau === 'ecriture';
}

/**
 * Le salarié `s` est-il dans le périmètre de l'utilisateur pour cette fonction ?
 * `s` doit porter site_id, chef_equipe_id, manager_id et sites (ids des sites autorisés).
 */
export function dansPerimetre(user, fonction, s, niveau = 'lecture') {
  if (!peut(user, fonction, niveau)) return false;
  const { perimetre } = droit(user, fonction);
  if (user.salarie_id && s.id === user.salarie_id) return true;
  if (perimetre === 'tous') return true;
  if (perimetre === 'site') {
    const sitesSalarie = new Set([s.site_id, ...(s.sites || [])]);
    return user.sites.some((id) => sitesSalarie.has(id));
  }
  if (perimetre === 'equipe') {
    return user.salarie_id != null && (s.chef_equipe_id === user.salarie_id || s.manager_id === user.salarie_id);
  }
  return false;
}


/** Peut-on voir le contenu des documents d'identité et de séjour de ce salarié ? */
export function voitDocumentsIdentite(user, salarieId) {
  return peut(user, 'documents_identite') || (user.salarie_id != null && user.salarie_id === salarieId);
}
