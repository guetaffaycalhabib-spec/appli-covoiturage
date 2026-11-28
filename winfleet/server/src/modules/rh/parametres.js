// Paramètres modifiables par l'administrateur (jamais de valeurs en dur dans les règles).
// Les valeurs ci-dessous sont les valeurs de départ du cahier des charges.

export const PARAMETRES_DEFAUT = {
  // § 4.1 – pays dont les ressortissants n'ont pas besoin de titre de séjour (UE, EEE, Suisse)
  pays_sans_titre: [
    'FR', 'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV',
    'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'CH',
  ],
  // § 4.2 – maintien des droits après expiration du titre (point juridique n° 1)
  maintien_droits_mois: 3,
  // Départements où la règle de maintien s'applique aussi aux autres cartes pluriannuelles
  departements_maintien_pluriannuelle: [],
  // § 4.3 – plafonds étudiants (points juridiques n° 2 et 3)
  etudiant_plafond_annuel_h: 964,
  etudiant_algerien_part_duree_reference: 0.5,
  duree_annuelle_reference_branche_h: 1700,
  nationalites_apt_etudiant: ['DZ'],
  etudiant_periode_decompte: '12_mois_glissants_titre',
  etudiant_seuils_pct: { orange: 80, rouge: 95, blocage: 100 },
  // § 5 – paliers d'alerte (jours avant l'échéance), par type d'échéance
  paliers_alertes: {
    titre_sejour: [30, 14, 2, 0],
    apt: [14, 2, 0],
    recepisse: [14, 2, 0],
    maintien_droits: [30, 14, 2, 0],
    fin_contrat: [14, 2, 0],
    fin_periode_essai: [14, 2, 0],
    visite_medicale: [14, 2, 0],
    permis: [14, 2, 0],
    fimo_fco: [14, 2, 0],
    carte_conducteur: [14, 2, 0],
  },
  recapitulatif_horizon_jours: 30,
  // § 14.1 – tâches planifiées (heure locale du serveur)
  heure_envoi_alertes: '06:00',
  heure_recalcul_nuit: '01:00',

  // § 7.1 – règles de temps de travail du planning (points juridiques n° 5 à 9 : valeurs à confirmer)
  repos_hebdo_jours: 2,
  repos_hebdo_min_h: 35,
  repos_quotidien_h: 11,
  amplitude_max_roulant_h: 12,
  amplitude_depassement_autorise: false,
  amplitude_depassement_max_h: 13,
  temps_service_max_roulant_h: 12,
  duree_quotidienne_max_sedentaire_h: 10,
  duree_hebdo_max_h: 48,
  moyenne_nb_semaines: 12,
  moyenne_plafond_h: 44,
  seuil_avertissement_pct: 90,
  conduite: { continue_h: 4.5, pause_min: 45, jour_h: 9, jour_etendu_h: 10, extensions_semaine: 2, semaine_h: 56, deux_semaines_h: 90 },
  // Jour de début de la semaine légale pour les plafonds (1 = lundi) ; le planning commence le dimanche (§ 17)
  debut_semaine_legale: 1,
  trajet_defaut_min: 30,
  delai_prevenance_temps_partiel_jours: 7,
  // § 6.3 – délai de publication : jour (0 = dimanche … 4 = jeudi) et heure de la semaine précédente
  publication_jour: 4,
  publication_heure: '18:00',
  // § 6.2 – ordre de retrait proposé en cas de baisse des prévisions
  ordre_retrait: ['au_dela_contrat', 'MISSION', 'CDD'],

  // § 6.2 et 6.6 – sous-traitance
  offre_delai_reponse_min: 120,
  offre_vague_preferes_min: 30,
  st_delai_reponse_hausse_min: 120,
  st_verrouillage_h_avant: 24,
  st_rappels_h_avant_verrouillage: [48, 6],
  st_seuil_orange_pct_plafond: 90,
};

export function lireParametres(db) {
  const out = { ...PARAMETRES_DEFAUT };
  for (const row of db.prepare('SELECT cle, valeur FROM parametres').all()) {
    out[row.cle] = JSON.parse(row.valeur);
  }
  return out;
}
